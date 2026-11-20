import {getApiActivity} from '../../lib/monitoring/apiActivity';
import {RequestValidationError} from "../../lib/errors";
import { Router } from "express";
import {integerQuery,dateQuery,requireQueryParam, requireUuidParam } from "../../lib/validation";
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

// Local dependency checks and durable execution/audit history.
export const monitoringRouter = Router();

monitoringRouter.get("/api-activity",(_req,res)=>res.json(getApiActivity()));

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
        taskName: q.task_name===undefined?undefined:requireQueryParam(q.task_name,"task_name"),
        status: q.status===undefined?undefined:requireQueryParam(q.status,"status"),
        action: q.action===undefined?undefined:requireQueryParam(q.action,"action"),
        since: dateQuery(q.since,"since"),
        until: dateQuery(q.until,"until"),
        limit: integerQuery(q.limit,"limit",50,1,100),
        offset: integerQuery(q.offset,"offset",0),
      }),
    );
  } catch (e) {
    if (e instanceof RangeError) {
      throw new RequestValidationError(e.message);
    }
    next(e);
  }
});
