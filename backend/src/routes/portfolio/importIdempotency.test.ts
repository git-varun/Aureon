import { randomUUID } from "node:crypto";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import express from "express";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { importsRouter } from "./imports";
import { errorHandler } from "../../lib/errorHandler";
import { prisma } from "../../prisma";
import { importBrokerIncome, importBrokerTrades, syncBinanceHoldings } from "../../lib/broker/brokerSync";
import type { BinanceSyncData } from "../../lib/broker/binance/client";

const portfolioId = randomUUID(), otherPortfolio = randomUUID();
const prefix = "IMP" + randomUUID().slice(0, 8).toUpperCase();
const symbols = new Set<string>();
function symbol(suffix: string) {
  const name = prefix + suffix;
  symbols.add(name);
  return name;
}
let server: Server;
let base: string;

beforeAll(async () => {
  const now = new Date();
  await prisma.portfolio.createMany({data: [portfolioId, otherPortfolio].map(id => ({id, name: "Tradebook test", createdAt: now, updatedAt: now}))});
  const app = express();
  app.use(importsRouter);
  app.use(errorHandler);
  server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => {
  if (server) await new Promise<void>(resolve => server.close(() => resolve()));
  await prisma.portfolio.deleteMany({where: {id: {in: [portfolioId, otherPortfolio]}}});
  const assets = await prisma.asset.findMany({where: {symbol: {in: [...symbols]}}, select: {id: true}});
  await prisma.assetSnapshot.deleteMany({where: {assetId: {in: assets.map(a => a.id)}}});
  await prisma.asset.deleteMany({where: {id: {in: assets.map(a => a.id)}}});
});

async function upload(csv: string, filename = "trades.csv", broker = "fixture", portfolio = portfolioId) {
  const form = new FormData();
  form.append("broker", broker);
  form.append("file", new Blob([csv], {type: "text/csv"}), filename);
  const response = await fetch(`${base}/${portfolio}/import`, {method: "POST", body: form});
  const result = await response.json();
  expect(response.status, JSON.stringify(result)).toBe(200);
  return result as {committed: number; skipped: number; warnings: string[]};
}
const csv = (headers: string, ...rows: string[]) => [headers, ...rows].join("\n");

describe("ledger import identity and concurrency", () => {
  it("serializes overlapping tradebooks and preserves distinct split fills under one order", async () => {
    const sym = symbol("FILLS");
    const head = "date,symbol,type,quantity,price,trade id,order id";
    const fill = (id: string) => `2026-01-01,${sym},buy,2,10,${id},ORDER`;
    const sheet = csv(head, fill("F1"), fill("F2"), fill("F1"));
    const results = await Promise.all([upload(sheet), upload(sheet)]);
    expect(results.map(r => r.committed).sort()).toEqual([0, 2]);
    expect(results.map(r => r.skipped).sort()).toEqual([1, 3]);
    expect((await upload(csv("date,symbol,type,quantity,price,order id,trade id",
      `2026-01-01,${sym},buy,2,10,ORDER,F2`), "overlap.csv")).skipped).toBe(1);
    const rows = await prisma.transaction.findMany({where: {portfolioId, symbol: sym}});
    expect(rows.map(r => r.brokerReference).sort()).toEqual(["F1", "F2"]);
    const conflict=await upload(csv(head,`2026-01-01,${sym},buy,99,10,F1,ORDER`));expect(conflict).toMatchObject({committed:0,skipped:1});expect(conflict.warnings.join(" ")).toContain("changed trade details");
    expect(Number((await prisma.position.findFirstOrThrow({where: {portfolioId, symbol: sym}})).quantity)).toBe(4);
  });

  it("preserves equal order-only and unidentified fills, skips exact replays, and warns about changed files", async () => {
    const sym = symbol("NOID");
    const head = "date,symbol,type,quantity,price,order id";
    const order = `2026-01-01,${sym},buy,1,10,O`;
    const noId = `2026-01-01,${sym},buy,1,10,`;
    const sheet = csv(head, order, order, noId, noId);
    const first = await upload(sheet);
    expect(first.committed).toBe(4);
    expect(first.warnings[0]).toMatch(/different file/);
    expect(await upload(sheet, "renamed.csv")).toMatchObject({committed: 0, skipped: 4});
    expect(await upload(csv(head, order), "potential-overlap.csv")).toMatchObject({committed: 1, skipped: 0});
  });

  it("keeps a legacy order reference and matches it only once across replays", async () => {
    const sym = symbol("LEGACY"), now = new Date(), runId = randomUUID(), legacyId = randomUUID();
    await prisma.import_runs.create({data: {id: runId, portfolio_id: portfolioId, source: "fixture",
      filename: "legacy.csv", status: "SUCCESS", rows_committed: 1, rows_skipped: 0, started_at: now,
      duration_ms: 1, created_at: now, updated_at: now}});
    await prisma.transaction.create({data: {id: legacyId, portfolioId, symbol: sym, broker: "fixture",
      brokerReference: "ORDER", kind: "trade", transactionType: "BUY", quantity: 1, price: 10, fees: 0, taxes: 0,
      importRunId: runId, transactionDate: new Date("2026-01-01"), createdAt: now, updatedAt: now}});
    const head = "date,symbol,type,quantity,price,trade id,order id";
    const fill = (id: string) => `2026-01-01,${sym},buy,1,10,${id},ORDER`;
    expect(await upload(csv(head, fill("A"), fill("B")), "legacy.csv")).toMatchObject({committed: 1, skipped: 1});
    expect(await upload(csv(head, fill("B"), fill("A"), fill("C")), "legacy.csv")).toMatchObject({committed: 1, skipped: 2});
    expect(await upload(csv(head, fill("A")), "renamed.csv")).toMatchObject({committed: 0, skipped: 1});
    expect(await prisma.transaction.findUniqueOrThrow({where: {id: legacyId}})).toMatchObject({brokerReference: "ORDER", importRunId: runId});
    expect(await prisma.transaction.count({where: {portfolioId, symbol: sym}})).toBe(3);
  });

  it("keeps matching fill IDs from two brokers and serializes their shared position rebuild", async () => {
    const sym = symbol("BROKERS");
    const sheet = csv("date,symbol,type,quantity,price,trade id", `2026-01-01,${sym},buy,2,10,F1`);
    const result = await Promise.all([upload(sheet, "a.csv", "broker-a"), upload(sheet, "b.csv", "broker-b")]);
    expect(result.map(row => row.committed)).toEqual([1, 1]);
    const positions = await prisma.position.findMany({where: {portfolioId, symbol: sym}});
    expect(positions.map(row => Number(row.quantity))).toEqual([4]);
  });

  it("creates one shared asset across portfolios and retains an existing catalog ID", async () => {
    for (const preexisting of [false, true]) {
      const sym = symbol(preexisting ? "CATALOG" : "NEW"), now = new Date(), catalogId = randomUUID();
      if (preexisting) await prisma.asset.create({data: {id: catalogId, symbol: sym, name: "Canonical asset",
        assetClass: "equity", createdAt: now, updatedAt: now}});
      const sheet = csv("date,symbol,type,quantity,price,trade id", `2026-01-01,${sym},buy,1,10,F1`);
      const results = await Promise.all([portfolioId, otherPortfolio].map(id => upload(sheet, "shared.csv", "fixture", id)));
      expect(results.map(r => r.committed)).toEqual([1, 1]);
      const asset = await prisma.asset.findUniqueOrThrow({where: {symbol: sym}});
      if (preexisting) expect(asset.id).toBe(catalogId);
      const ledger = await prisma.transaction.findMany({where: {symbol: sym, portfolioId: {in: [portfolioId, otherPortfolio]}}});
      expect(ledger.map(t => t.assetId)).toEqual([asset.id, asset.id]);
      expect(await prisma.assetSnapshot.count({where: {assetId: asset.id}})).toBe(1);
    }
  });

  it("preserves distinct income legs sharing a reference and refuses to use an order ID as a fill ID", async () => {
    const coin = prefix + "INCOME";
    symbols.add(coin + "-USD");
    const income = {asset: coin, tranId: 42, time: Date.UTC(2026, 0, 1), income: 2};
    const legs = ["REALIZED_PNL", "COMMISSION"].map(incomeType => ({...income, incomeType}));
    const result = await Promise.all([1, 2].map(() =>
      prisma.$transaction(tx => importBrokerIncome(tx, portfolioId, "binance", legs, "futures_usdm"))));
    expect(result.sort()).toEqual([0, 2]);
    await expect(prisma.$transaction(tx => importBrokerTrades(tx, portfolioId, "binance",
      [{symbol: coin + "USDT", orderId: 100}], "spot"))).rejects.toThrow(/fill ID/);
    expect(await prisma.transaction.count({where: {portfolioId, symbol: coin + "-USD", kind: "broker_trade"}})).toBe(0);
  });

  it("deduplicates an overlapping Binance sync and backfill page under the same ledger lock", async () => {
    const coin = prefix + "COIN";
    symbols.add(coin + "-USD");
    const fill = {symbol: coin + "USDT", id: 10, orderId: 2, qty: 1, price: 10, time: Date.UTC(2026, 0, 1), isBuyer: true};
    const holdings = {spot: [{asset: coin, free: "1", locked: "0"}], trades: {spot: [fill], futures_usdm: [], futures_coinm: []}} as unknown as BinanceSyncData;
    const [sync, backfill] = await Promise.all([
      prisma.$transaction(tx => syncBinanceHoldings(tx, portfolioId, holdings, new Map())),
      prisma.$transaction(tx => importBrokerTrades(tx, portfolioId, "binance", [fill], "spot")),
    ]);
    expect((sync.imported_trades ?? 0) + backfill).toBe(1);
    expect(await prisma.transaction.count({where: {portfolioId, symbol: coin + "-USD", kind: "broker_trade"}})).toBe(1);
  });
});
