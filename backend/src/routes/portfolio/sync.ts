import {requireUuidParam} from "../../lib/validation";
import { Router } from "express";
import { prisma } from "../../prisma";
import { dispatchJob, dispatchPortfolioJob } from "../../lib/settings/jobDispatch";
import { getAllProviders } from "../../lib/settings/providers";
import { getJobLogs, getLastSuccessfulRun } from "../../lib/jobs/config";
import { countBrokerPositions, getBinanceBackfillStatus } from "../../lib/broker/brokerSync";
import { NotFoundError, ValidationError } from "../../lib/errors";

export const syncRouter = Router();

// Port of PortfolioService.sync_brokers (POST /sync). broker -> job_name.
// Python fell back to a "sync_portfolio" job for the no-broker case; that job
// never had a Node runner (pure _DEFAULT_JOBS roadmap leftover) and was
// retired 2026-09-07 — see docs/audits/job-inventory-review-2026-09-07.md.
// A missing/unknown broker now rejects explicitly (400) rather than
// dispatching a job that always 400s anyway. A portfolio-wide snapshot
// refresh with no broker selected is still an unimplemented feature, not a
// regression from this change.
syncRouter.post("/sync", async (req, res) => {
  const broker = String(req.body?.broker ?? "").toLowerCase();
  const jobName = ({ zerodha: "sync_zerodha", binance: "sync_binance", groww: "sync_groww" } as Record<string, string>)[broker];
  if (!jobName) throw new ValidationError(`Unknown or missing broker '${broker}' — specify one of: zerodha, binance, groww`);
  const taskId = await dispatchJob(jobName);
  res.json({ status: "queued", message: `${broker} sync queued`, task_id: taskId });
});

// Shared Run menu: dispatch only enabled, credentialed supported brokers.
syncRouter.post("/sync/configured", async (_req, res) => {
  const providers = (await getAllProviders()).filter(p=>p.provider_type === "broker" && p.enabled);
  const queued: Array<{provider:string;task_id:string}> = [];
  const skipped: Array<{provider:string;reason:string}> = [];
  for (const provider of providers) {
    const name=String(provider.provider_name);
    if (!["binance","groww"].includes(name)) {skipped.push({provider:name,reason:"Live sync is not supported; import a statement instead."});continue;}
    const keys=provider.keys_status as Record<string,boolean>;
    if (!keys.api_key || !keys.api_secret) {skipped.push({provider:name,reason:"Required credentials are missing."});continue;}
    try {queued.push({provider:name,task_id:await dispatchJob(`sync_${name}`)});}
    catch (error) {skipped.push({provider:name,reason:error instanceof Error?error.message:"Dispatch failed"});}
  }
  res.status(queued.length?202:200).json({status:queued.length?"queued":"not_queued",queued,skipped,message:queued.length?"Configured broker syncs queued.":"No enabled broker could be queued. Check Connections and Automation in Settings."});
});

// provider_name -> (job_name, keys required to consider it "connected")
const SYNCABLE_BROKERS: Record<string, { jobName: string; requiredKeys: string[] }> = {
  zerodha: { jobName: "sync_zerodha", requiredKeys: ["access_token"] },
  binance: { jobName: "sync_binance", requiredKeys: ["api_key", "api_secret"] },
  groww: { jobName: "sync_groww", requiredKeys: ["api_key", "api_secret"] },
};

// Port of PortfolioService.get_sync_status (GET /sync/status).
syncRouter.get("/sync/status", async (_req, res) => {
  const providers = (await getAllProviders()).filter((p) => p.provider_type === "broker");

  const results = [];
  for (const provider of providers) {
    const name = provider.provider_name;
    const syncable = SYNCABLE_BROKERS[name];
    if (!syncable) continue; // no sync implementation yet for this broker

    const { jobName, requiredKeys } = syncable;
    const hasToken = requiredKeys.every((k) => Boolean((provider.keys_status as Record<string, boolean>)[k]));
    const logs = await getJobLogs(jobName, 1, 0);
    const lastLog = logs[0] ?? null;
    const lastSuccess = await getLastSuccessfulRun(jobName);

    let status: string;
    let error: string | null;
    if (!hasToken) {
      status = "auth_required";
      error = null;
    } else if (lastLog && lastLog.status === "FAILED" && (lastLog.errorMessage ?? "").includes("AUTH_REQUIRED")) {
      status = "auth_required";
      error = lastLog.errorMessage;
    } else if (lastLog && lastLog.status === "FAILED") {
      status = "error";
      error = lastLog.errorMessage;
    } else if (lastLog && lastLog.status === "SUCCESS") {
      status = "ok";
      error = null;
    } else {
      status = "idle";
      error = null;
    }

    const positionsCount = await countBrokerPositions(name);

    results.push({
      provider: name,
      status,
      // last time this job actually succeeded, regardless of whether a later
      // attempt failed — a FAILED-most-recent run must not mask a real
      // recent success (see getLastSuccessfulRun docstring).
      last_synced_at: lastSuccess ? lastSuccess.ended_at : null,
      positions_count: positionsCount,
      error,
    });
  }

  res.json(results);
});

// Port of PortfolioService.backfill_binance_spot's route
// (POST /portfolios/{id}/sync/binance/backfill). One-time, user-triggered
// full-history Spot trade backfill — not part of regular sync cadence.
// Resumable: an interrupted run continues from its per-symbol checkpoint on
// the next call. Spot only.
syncRouter.post("/portfolios/:id/sync/binance/backfill", async (req, res) => {
  requireUuidParam(req.params.id,"portfolio_id");
  const portfolio = await prisma.portfolio.findUnique({ where: { id: req.params.id } });
  if (!portfolio) throw new NotFoundError("Portfolio not found");

  const taskId = await dispatchPortfolioJob("backfill_binance_spot", req.params.id);
  res.json({
    status: "queued",
    task_id: taskId,
    scope: "spot_only",
    message:
      "Binance Spot trade-history backfill queued — walks full account history via fromId pagination, resumable if interrupted. Spot only: Futures trade history is not backfilled (Binance API limitation). Poll GET /portfolios/{id}/sync/binance/backfill/status for progress.",
  });
});

syncRouter.get("/portfolios/:id/sync/binance/backfill/status", async (req, res) => {
  requireUuidParam(req.params.id,"portfolio_id");
  const portfolio = await prisma.portfolio.findUnique({ where: { id: req.params.id } });
  if (!portfolio) throw new NotFoundError("Portfolio not found");

  res.json(await getBinanceBackfillStatus(req.params.id));
});
