import {ValidationError} from "../../lib/errors";
import { Router } from "express";
import {integerQuery,dateQuery, requireUuidParam } from "../../lib/validation";
import {
  getAssetHealth,
  getProviderHealth,
  getFailedIngestions,
  getDependenciesStatus,
  getAggregateHealth,
  checkTransactionIntegrity,
  checkPositionQuoteIntegrity,
  getObservability,
} from "../../lib/monitoring/monitoring";

// Port of app/api/v1/monitoring.py — mounted at /api/v1/monitoring (matches
// Python's app-level prefix). get_provider_health/get_aggregate_health only
// carry the quote-provider half (see monitoring.ts's getProviderHealth doc
// comment) and get_observability omits the error-fingerprint source (see its
// doc comment) — everything else is a full, direct port.
export const monitoringRouter = Router();

monitoringRouter.get("/assets/:assetId/health", async (req, res, next) => {
  try {
    requireUuidParam(req.params.assetId, "assetId");
    res.json(await getAssetHealth(req.params.assetId));
  } catch (e) {
    next(e);
  }
});

monitoringRouter.get("/providers", async (_req, res, next) => {
  try {
    res.json(await getProviderHealth());
  } catch (e) {
    next(e);
  }
});

monitoringRouter.get("/failed-ingestions", async (req, res, next) => {
  try {
    const limit = integerQuery(req.query.limit,"limit",50,1,100);
    const offset = integerQuery(req.query.offset,"offset",0);
    res.json(await getFailedIngestions(limit, offset));
  } catch (e) {
    next(e);
  }
});

monitoringRouter.get("/dependencies", async (_req, res, next) => {
  try {
    res.json(await getDependenciesStatus());
  } catch (e) {
    next(e);
  }
});

monitoringRouter.get("/health/aggregate", async (_req, res, next) => {
  try {
    res.json(await getAggregateHealth());
  } catch (e) {
    next(e);
  }
});

monitoringRouter.get("/transactions/integrity", async (_req, res, next) => {
  try {
    res.json(await checkTransactionIntegrity());
  } catch (e) {
    next(e);
  }
});

monitoringRouter.get("/positions/quote-integrity", async (_req, res, next) => {
  try {
    res.json(await checkPositionQuoteIntegrity());
  } catch (e) {
    next(e);
  }
});

monitoringRouter.get("/observability", async (req, res, next) => {
  try {
    const q = req.query;
    res.json(
      await getObservability({
        taskName: typeof q.task_name === "string" ? q.task_name : undefined,
        status: typeof q.status === "string" ? q.status : undefined,
        action: typeof q.action === "string" ? q.action : undefined,
        since: dateQuery(q.since,"since"),
        until: dateQuery(q.until,"until"),
        limit: integerQuery(q.limit,"limit",50,1,100),
        offset: integerQuery(q.offset,"offset",0),
      }),
    );
  } catch (e) {
    if (e instanceof RangeError) {
      throw new ValidationError(e.message);
    }
    next(e);
  }
});
