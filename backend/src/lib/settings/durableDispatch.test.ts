import { randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { QueueEvents, Worker } from "bullmq";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {lockPersonalDataWrites} from "./destructiveWrite";
import { prisma, operationEpoch } from "../../prisma";
import { dispatchJob, dispatchPortfolioJob } from "./jobDispatch";
import { requestContext } from "../requestContext";
import { scheduledJobsQueue, bulkJobsQueue, bullmqConnection, SCHEDULED_JOBS_QUEUE_NAME } from "../jobs/queues";
import { processScheduledJob, startScheduledJobsWorker, startBulkJobsWorker } from "../../queue";
import { sweepStaleRunningJobs } from "../jobs/config";

const bulkTask = vi.hoisted(() => vi.fn());
vi.mock("../../jobs/seedPriceHistory", () => ({seedPriceHistoryTask: bulkTask}));

vi.mock("../jobs/queues", async importOriginal => {
  const actual = await importOriginal<typeof import("../jobs/queues")>();
  const { Queue } = await import("bullmq");
  const name = "dispatch-test-" + crypto.randomUUID();
  const bulkName = name + "-bulk";
  return {...actual, SCHEDULED_JOBS_QUEUE_NAME: name, scheduledJobsQueue: new Queue(name, {connection: actual.bullmqConnection}),
    BULK_JOBS_QUEUE_NAME: bulkName, bulkJobsQueue: new Queue(bulkName, {connection:actual.bullmqConnection})};
});

const run = promisify(execFile);
const requestId = randomUUID();
let events: QueueEvents;
let worker: Worker | undefined;
const logs = new Set<number>();
let previousRun: Date | null;

beforeAll(async () => {
  previousRun = (await prisma.jobConfig.findUniqueOrThrow({where: {jobName: "validate_data_quality"}})).lastRunAt;
  events = new QueueEvents(SCHEDULED_JOBS_QUEUE_NAME, {connection: bullmqConnection});
  await events.waitUntilReady();
});
afterEach(async () => {
  vi.restoreAllMocks();
  await worker?.close();
  worker = undefined;
  // This randomly named queue exists only for this test file.
  await scheduledJobsQueue.obliterate({force: true});
  await bulkJobsQueue.obliterate({force:true});
  await prisma.jobLog.deleteMany({where: {id: {in: [...logs]}}});
  logs.clear();
});
afterAll(async () => {
  await prisma.jobConfig.update({where: {jobName: "validate_data_quality"}, data: {lastRunAt: previousRun}});
  await events?.close();
  await scheduledJobsQueue.close();
  await bulkJobsQueue.close();
});

async function rememberTask(taskId: string) {
  const log = await prisma.jobLog.findFirstOrThrow({where: {taskId}});
  logs.add(log.id);
  return log;
}
async function createLog(jobName: string, status: "PENDING" | "RUNNING" | "SUCCESS", startedAt = new Date()) {
  const log = await prisma.jobLog.create({data: {jobName, taskId: randomUUID(), status, startedAt}});
  logs.add(log.id);
  return log;
}

describe("durable manual dispatch", () => {
  it("accepts a job while the worker is down and executes after the dispatching process exits", async () => {
    // Use the production dispatcher in an independent process bound to this suite's queue.
    const source = `
      import {mock} from "bun:test";
      import {Queue} from "bullmq";
      const queues = await import("./src/lib/jobs/queues.ts");
      const q = new Queue(process.env.FIXTURE_QUEUE, {connection: queues.bullmqConnection});
      mock.module("./src/lib/jobs/queues.ts", () => ({...queues, scheduledJobsQueue:q}));
      const {dispatchJob} = await import("./src/lib/settings/jobDispatch.ts");
      const {requestContext} = await import("./src/lib/requestContext.ts");
      const id = await requestContext.run({requestId:process.env.FIXTURE_REQUEST}, () => dispatchJob("validate_data_quality"));
      console.log("ACCEPTED=" + id); process.exit(0);
    `;
    const {stdout} = await run("bun", ["-e", source], {timeout: 10000, env: {...process.env,
      DATABASE_URL: process.env.TEST_DATABASE_URL || process.env.DATABASE_URL,
      VITEST: "true", FIXTURE_QUEUE: SCHEDULED_JOBS_QUEUE_NAME, FIXTURE_REQUEST: requestId}});
    const taskId = stdout.match(/ACCEPTED=([\da-f-]+)/)?.[1];
    expect(taskId).toBeTruthy();
    const log = await rememberTask(taskId!);
    expect(log.status).toBe("PENDING");
    const job = await scheduledJobsQueue.getJob(taskId!);
    expect(job?.data).toMatchObject({logId: log.id, requestId});
    worker = startScheduledJobsWorker();
    await job!.waitUntilFinished(events, 6000);
    expect((await prisma.jobLog.findUniqueOrThrow({where: {id: log.id}})).status).toBe("SUCCESS");
    const completed = await prisma.jobConfig.findUniqueOrThrow({where: {jobName: "validate_data_quality"}});
    await processScheduledJob(job!);
    expect((await prisma.jobConfig.findUniqueOrThrow({where: {jobName: "validate_data_quality"}})).lastRunAt).toEqual(completed.lastRunAt);
  }, 15000);

  it("atomically reserves one pending run across concurrent callers and preserves market refresh coalescing", async () => {
    const attempts = await Promise.allSettled([dispatchJob("validate_data_quality"), dispatchJob("validate_data_quality")]);
    const accepted = attempts.find(r => r.status === "fulfilled");
    expect(accepted?.status).toBe("fulfilled");
    if (accepted?.status !== "fulfilled") throw new Error("No accepted run");
    expect((await rememberTask(accepted.value)).status).toBe("PENDING");
    expect(attempts.filter(r => r.status === "rejected")).toHaveLength(1);
    expect(await scheduledJobsQueue.getWaitingCount()).toBe(1);
    const markets = await Promise.all([dispatchJob("refresh_market_data"), dispatchJob("refresh_market_data")]);
    await rememberTask(markets[0]);
    expect(markets[0]).toBe(markets[1]);
    expect(await scheduledJobsQueue.getWaitingCount()).toBe(1);
    expect(await bulkJobsQueue.getWaitingCount()).toBe(1);
  });

  it("keeps provider rejection in history and preserves the portfolio ID on a durable backfill", async () => {
    await expect(dispatchJob("backfill_binance_spot")).rejects.toThrow("requires a portfolio_id");
    const portfolioId = randomUUID();
    // Scope the provider toggle to the isolated test fixture and restore it in finally.
    const config = await prisma.providerConfig.findUnique({where: {providerName: "binance"}});
    if (!config) throw new Error("Missing seeded test provider");
    try {
      await prisma.providerConfig.update({where: {id: config.id}, data: {enabled: false}});
      await expect(dispatchPortfolioJob("backfill_binance_spot", portfolioId)).rejects.toThrow(/not configured/);
      const failure = await prisma.jobLog.findFirstOrThrow({where: {jobName: "backfill_binance_spot"}, orderBy: {id: "desc"}});
      logs.add(failure.id);
      expect(failure.status).toBe("FAILED");
      await prisma.providerConfig.update({where: {id: config.id}, data: {enabled: true, status: "ACTIVE"}});
      const task = await requestContext.run({requestId}, () => dispatchPortfolioJob("backfill_binance_spot", portfolioId));
      const log = await rememberTask(task);
      expect(log.resultSummary).toMatchObject({portfolio_id: portfolioId,queue:"bulk"});
      expect((await bulkJobsQueue.getJob(task))?.data).toMatchObject({logId: log.id, portfolioId, requestId});
    } finally {
      await prisma.providerConfig.update({where: {id: config.id}, data: {enabled: config.enabled, status: config.status}});
    }
  });

  it("republishes a legacy pending reservation only to its original queue",async()=>{
    const log=await createLog("refresh_market_data","PENDING");
    expect(await dispatchJob("refresh_market_data")).toBe(log.taskId);
    expect(await scheduledJobsQueue.getJob(log.taskId!)).toBeTruthy();
    expect(await bulkJobsQueue.getJob(log.taskId!)).toBeFalsy();
  });

  it("runs a scheduled occurrence while the bulk worker is waiting, and retains active bulk logs",async()=>{
    let release!:()=>void;
    const wait=new Promise<void>(resolve=>{release=resolve;});
    bulkTask.mockImplementationOnce(async(logId:number)=>{
      await wait;
      await prisma.jobLog.update({where:{id:logId},data:{status:"SUCCESS",endedAt:new Date()}});
    });
    const bulkConfig=await prisma.jobConfig.findUniqueOrThrow({where:{jobName:"seed_price_history"}});
    const periodicConfig=await prisma.jobConfig.findUniqueOrThrow({where:{jobName:"refresh_prices"}});
    const bulkWorker=startBulkJobsWorker();
    worker=startScheduledJobsWorker();
    try {
      await prisma.jobConfig.update({where:{id:bulkConfig.id},data:{enabled:true}});
      await prisma.jobConfig.update({where:{id:periodicConfig.id},data:{enabled:false}});
      const task=await dispatchJob("seed_price_history"),log=await rememberTask(task);
      await vi.waitFor(()=>expect(bulkTask).toHaveBeenCalledOnce());
      const first=await scheduledJobsQueue.upsertJobScheduler("fixture-periodic",{every:3600000},{name:"refreshPrices"});
      await first.waitUntilFinished(events,5000);
      expect((await rememberTask(first.id!)).status).toBe("SKIPPED");
      expect(await bulkJobsQueue.getJobState(task)).toBe("active");
      // A runner can overwrite its original summary with partial progress.
      const partial=await prisma.jobLog.update({where:{id:log.id},data:{startedAt:new Date(Date.now()-7200000),resultSummary:{processed:1}}});
      vi.spyOn(prisma.jobLog,"findMany").mockResolvedValueOnce([partial]);
      await sweepStaleRunningJobs(300);
      expect((await prisma.jobLog.findUniqueOrThrow({where:{id:log.id}})).status).toBe("RUNNING");
    }finally{
      release();
      await scheduledJobsQueue.removeJobScheduler("fixture-periodic");
      await bulkWorker.close();
      await prisma.jobConfig.update({where:{id:periodicConfig.id},data:{enabled:periodicConfig.enabled}});
      await prisma.jobConfig.update({where:{id:bulkConfig.id},data:{enabled:bulkConfig.enabled}});
    }
  });

  it("rejects a queued legacy or old-epoch backfill before loading broker credentials",async()=>{
    const epoch=await operationEpoch();
    await prisma.$transaction(lockPersonalDataWrites);
    for(const suppliedEpoch of [undefined,epoch]){
      const log=await createLog("backfill_binance_spot","PENDING");
      const portfolioId=randomUUID();
      await expect(processScheduledJob({name:"backfillBinanceSpot",id:log.taskId!,repeatJobKey:undefined,
        data:{epoch:suppliedEpoch,logId:log.id,portfolioId}})).rejects.toThrow("Personal data changed");
      expect((await prisma.jobLog.findUniqueOrThrow({where:{id:log.id}})).status).toBe("FAILED");
      expect(await prisma.binance_backfill_progress.count({where:{portfolio_id:portfolioId}})).toBe(0);
    }
  });

  it("distinguishes a missing queue entry from an accepted job whose acknowledgment was lost", async () => {
    const add = scheduledJobsQueue.add.bind(scheduledJobsQueue);
    vi.spyOn(scheduledJobsQueue, "add").mockRejectedValueOnce(new Error("fixture unavailable"));
    await expect(dispatchJob("validate_data_quality")).rejects.toThrow("could not be queued");
    const failed = await prisma.jobLog.findFirstOrThrow({where: {jobName: "validate_data_quality"}, orderBy: {id: "desc"}});
    logs.add(failed.id);
    expect(failed.status).toBe("FAILED");
    vi.mocked(scheduledJobsQueue.add).mockImplementationOnce(async (...args) => { await add(...args); throw new Error("lost reply"); });
    const taskId = await dispatchJob("validate_data_quality");
    expect((await rememberTask(taskId)).status).toBe("PENDING");
    expect(await scheduledJobsQueue.getJob(taskId)).toBeDefined();
  });

  it("keeps uncertain acceptance pending when Redis cannot confirm the outcome", async () => {
    vi.spyOn(scheduledJobsQueue, "add").mockRejectedValueOnce(new Error("redis disconnected"));
    vi.spyOn(scheduledJobsQueue, "getJob").mockRejectedValueOnce(new Error("redis unavailable"));
    await expect(dispatchJob("validate_data_quality")).rejects.toThrow("could not be confirmed");
    const uncertain = await prisma.jobLog.findFirstOrThrow({where: {jobName: "validate_data_quality"}, orderBy: {id: "desc"}});
    logs.add(uncertain.id);
    expect(uncertain.status).toBe("PENDING");
  });

  it("fails a job recovered after a worker crash without rerunning its side effects", async () => {
    const task = await dispatchJob("validate_data_quality"), log = await rememberTask(task);
    const source = `
      import {mock} from "bun:test";
      import {Worker} from "bullmq";
      mock.module("./src/jobs/validateDataQuality.ts", () => ({validateDataQualityTask: async () => process.exit(17)}));
      const {processScheduledJob} = await import("./src/queue.ts");
      const {bullmqConnection} = await import("./src/lib/jobs/queues.ts");
      new Worker(process.env.FIXTURE_QUEUE, processScheduledJob, {connection:bullmqConnection, lockDuration:400, stalledInterval:200});
    `;
    await expect(run("bun", ["-e", source], {timeout: 10000, env: {...process.env,
      DATABASE_URL: process.env.TEST_DATABASE_URL || process.env.DATABASE_URL, VITEST: "true", FIXTURE_QUEUE: SCHEDULED_JOBS_QUEUE_NAME}})).rejects.toMatchObject({code: 17});
    expect((await prisma.jobLog.findUniqueOrThrow({where: {id: log.id}})).status).toBe("RUNNING");
    const job = await scheduledJobsQueue.getJob(task);
    worker = new Worker(SCHEDULED_JOBS_QUEUE_NAME, processScheduledJob, {connection: bullmqConnection, lockDuration: 400, stalledInterval: 200});
    await expect(job!.waitUntilFinished(events, 8000)).rejects.toThrow(/interrupted/);
    expect(await prisma.jobLog.findUniqueOrThrow({where: {id: log.id}})).toMatchObject({status: "FAILED", errorMessage: expect.stringContaining("interrupted")});
  }, 20000);

  it("keeps queued/live jobs and finalizes missing jobs with guarded sweep updates", async () => {
    const old = new Date(Date.now() - 7200000);
    const waiting = await createLog("fixture", "PENDING", old), active = await createLog("fixture", "RUNNING", old);
    const missing = await createLog("fixture", "RUNNING", old);
    vi.spyOn(prisma.jobLog, "findMany").mockResolvedValueOnce([waiting, active, missing]);
    vi.spyOn(scheduledJobsQueue, "getJobState").mockResolvedValueOnce("waiting").mockResolvedValueOnce("active").mockResolvedValueOnce("unknown");
    expect(await sweepStaleRunningJobs(300)).toBe(1);
    const rows = await prisma.jobLog.findMany({where: {id: {in: [waiting.id, active.id, missing.id]}}, orderBy: {id: "asc"}});
    expect(rows.map(row => row.status)).toEqual(["PENDING", "RUNNING", "FAILED"]);
  });
  it('records periodic occurrences by queue identity and never replays their terminal result',async()=>{
    const taskId=randomUUID();
    // A disabled periodic job exercises reservation/claim/terminal handling without providers.
    const cfg=await prisma.jobConfig.findUniqueOrThrow({where:{jobName:'refresh_prices'}});
    try{
      await prisma.jobConfig.update({where:{id:cfg.id},data:{enabled:false}});
      const occurrence={id:taskId,name:'refreshPrices',repeatJobKey:'fixture-repeat',data:undefined};
      await processScheduledJob(occurrence);
      const log=await rememberTask(taskId);expect(log.status).toBe('SKIPPED');
      await processScheduledJob(occurrence);
      expect(await prisma.jobLog.count({where:{taskId}})).toBe(1);
      expect((await prisma.jobLog.findUniqueOrThrow({where:{id:log.id}})).status).toBe('SKIPPED');
      await expect(processScheduledJob({id:randomUUID(),name:'refreshPrices',data:undefined})).rejects.toThrow('valid run log');
    }finally{await prisma.jobConfig.update({where:{id:cfg.id},data:{enabled:cfg.enabled}});}
  });

});
