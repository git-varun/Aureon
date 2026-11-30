import {randomUUID} from "node:crypto";
import express from "express";
import {requestOperation} from "../httpMiddleware";
import {upload} from "../uploadMiddleware";
import type {AddressInfo} from "node:net";
import {afterAll, beforeAll, expect, it, vi} from "vitest";
import {prisma, recoveryDatabase, withOperationEpoch, withQueuedEpoch, operationEpoch} from "../../prisma";
import {BinanceClient} from "../broker/binance/client";
import {backfillBinanceSpot} from "../broker/brokerSync";
import {generatePortfolioSnapshot} from "../snapshot";
import {getFxRates} from "../fx";
import {errorHandler} from "../errorHandler";
import {lockPersonalDataWrites} from "./destructiveWrite";
import {cachePortfolioSnapshot, getCachedPortfolioSnapshot} from "../portfolioCache";

vi.mock("../fx",async original=>({...await original<typeof import("../fx")>(),getFxRates:vi.fn()}));

const id = randomUUID();
const data = {id, name:"Fence fixture", createdAt:new Date(), updatedAt:new Date()};
const db = recoveryDatabase(prisma);
function gate() {
  let release!: () => void;
  const promise = new Promise<void>(resolve => { release=resolve; });
  return {release,promise};
}
const advance = () => db.$transaction(lockPersonalDataWrites);
beforeAll(async()=>{await db.portfolio.create({data});});
afterAll(async()=>{await db.portfolio.deleteMany({where:{id}});});

it("holds the epoch across the complete ordinary transaction, including rollback",async()=>{
  const writing=gate(), release=gate();
  const writer=withOperationEpoch(()=>prisma.$transaction(async tx=>{
    await tx.portfolio.update({where:{id},data:{name:"first write"}});
    writing.release();
    await release.promise;
  }));
  await writing.promise;
  let committed=false;
  const reset=advance().then(()=>{committed=true;});
  try{
    await new Promise(resolve=>setTimeout(resolve,75));
    expect(committed).toBe(false);
  }finally{release.release();await writer;await reset;}
  const before=await operationEpoch();
  await expect(db.$transaction(async tx=>{await lockPersonalDataWrites(tx);throw Error("fixture rollback");})).rejects.toThrow("fixture rollback");
  expect(await operationEpoch()).toBe(before);
});

it("retains the standalone guard on the mutation connection until the write finishes",async()=>{
  const locked=gate(),release=gate();
  const blocker=db.$transaction(async tx=>{
    await tx.$executeRaw`LOCK TABLE portfolio.portfolios IN SHARE MODE`;
    locked.release();await release.promise;
  });
  await locked.promise;
  const write=withOperationEpoch(()=>prisma.portfolio.update({where:{id},data:{name:"waiting"}}));
  try{
    await vi.waitFor(async()=>{
      const [row]=await db.$queryRaw<{blocked:boolean}[]>`SELECT EXISTS (
        SELECT 1 FROM pg_locks WHERE relation='portfolio.portfolios'::regclass AND mode='RowExclusiveLock' AND NOT granted
      ) AS blocked`;
      expect(row.blocked).toBe(true);
    });
    await expect(db.$transaction(tx=>tx.$queryRaw`SELECT epoch FROM system.personal_data_epoch FOR UPDATE NOWAIT`))
      .rejects.toMatchObject({meta:expect.objectContaining({code:"55P03"})});
  }finally{release.release();await blocker;await write;}
});

it("fences model and raw writes, batch operations, and a new interactive transaction after a simulated provider wait",async()=>{
  await withOperationEpoch(async()=>{
    const original=await operationEpoch();
    await prisma.portfolio.update({where:{id},data:{name:"before"}});
    const results=await prisma.$transaction([prisma.portfolio.update({where:{id},data:{name:"batch"}}),prisma.portfolio.count({where:{id}})]);
    expect(results[1]).toBe(1);
    await expect(prisma.$transaction([
      prisma.portfolio.update({where:{id},data:{name:"must roll back"}}),
      prisma.portfolio.create({data}),
    ])).rejects.toMatchObject({code:"P2002"});
    expect((await db.portfolio.findUniqueOrThrow({where:{id}})).name).toBe("batch");
    await advance();
    const update = () => prisma.portfolio.update({where:{id},data:{name:"stale"}});
    const staleError={code:"P2010",meta:expect.objectContaining({code:"AU001"})};
    await expect(update()).rejects.toMatchObject(staleError);
    await expect(prisma.$executeRaw`UPDATE portfolio.portfolios SET name='stale' WHERE id=${id}::uuid`).rejects.toMatchObject(staleError);
    await expect(prisma.$queryRaw`UPDATE portfolio.portfolios SET name='stale' WHERE id=${id}::uuid RETURNING id`).rejects.toMatchObject(staleError);
    await expect(prisma.$transaction([update()])).rejects.toMatchObject(staleError);
    await expect(prisma.$transaction(tx=>tx.portfolio.update({where:{id},data:{name:"stale"}}))).rejects.toMatchObject(staleError);
    expect((await db.portfolio.findUniqueOrThrow({where:{id}})).name).toBe("batch");
    await cachePortfolioSnapshot(id,{name:"stale"});
    await expect(withQueuedEpoch(original,()=>{throw Error("should not enter worker");})).rejects.toThrow("Personal data changed");
    expect(await withOperationEpoch(()=>getCachedPortfolioSnapshot(id))).toBeNull();
  });
});

it("rejects stale snapshot valuation and backfill progress after delayed fixture replies",async()=>{
  const valuing=gate(), fetching=gate(), reply=gate();
  vi.mocked(getFxRates).mockImplementationOnce(async()=>{valuing.release();await reply.promise;return {INR:1,USD:80};});
  const client=new BinanceClient("test","test");
  vi.spyOn(client,"getBalances").mockResolvedValue([{asset:"BTC"}]);
  vi.spyOn(client,"getEarnFlexiblePositions").mockResolvedValue([]);
  vi.spyOn(client,"getEarnLockedPositions").mockResolvedValue([]);
  vi.spyOn(client,"getCandidateSpotSymbols").mockResolvedValue(["BTCUSDT"]);
  vi.spyOn(client,"getSpotTradesPage").mockImplementationOnce(async()=>{fetching.release();await reply.promise;return [];});
  const snapshot=withOperationEpoch(()=>generatePortfolioSnapshot(id));
  const backfill=withOperationEpoch(()=>backfillBinanceSpot(id,client));
  await Promise.all([valuing.promise,fetching.promise]);
  try{await advance();}finally{reply.release();}
  for(const result of await Promise.allSettled([snapshot,backfill])){
    expect(result).toMatchObject({status:"rejected",reason:{meta:expect.objectContaining({code:"AU001"})}});
  }
  expect(await db.snapshots.count({where:{portfolio_id:id}})).toBe(0);
  expect(await db.snapshot_history.count({where:{portfolio_id:id}})).toBe(0);
  expect((await db.binance_backfill_progress.findUniqueOrThrow({where:{portfolio_id_symbol:{portfolio_id:id,symbol:"BTCUSDT"}}})).done).toBe(false);
});

it("returns a retryable HTTP conflict when slow work resumes after a committed boundary",async()=>{
  const read=gate(),release=gate();
  const app=express();
  app.use(requestOperation);
  app.post("/delayed",upload.single("file"),async (_req,res)=>{
    await prisma.portfolio.findUniqueOrThrow({where:{id}});
    read.release();await release.promise;
    await prisma.portfolio.update({where:{id},data:{name:"stale provider result"}});
    res.sendStatus(200);
  });
  app.use(errorHandler);
  const server=app.listen(0,"127.0.0.1");
  await new Promise<void>(resolve=>server.once("listening",resolve));
  try{
    const body=new FormData();
    body.append("file",new Blob(["synthetic upload"]),"fixture.txt");
    const response=fetch("http://127.0.0.1:"+(server.address() as AddressInfo).port+"/delayed",{method:"POST",body});
    await read.promise;await advance();release.release();
    const rejected=await response;
    expect(rejected.status).toBe(409);
    expect(await rejected.json()).toMatchObject({code:"DATA_CHANGED",retryable:true});
  }finally{release.release();server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()));}
});
