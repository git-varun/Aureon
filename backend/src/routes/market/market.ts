import {assetHistoryStatus} from "../../lib/market/historyJobs";
import {dispatchJob} from "../../lib/settings/jobDispatch";
import {getMarketCoverage,getMarketServiceStatus} from "../../lib/market/marketStatus";
import {getCatalogPage} from "../../lib/market/catalog";
import {Router} from "express";
import {integerQuery, requireQueryParam, requireUuidParam} from "../../lib/validation";
import {
  getAssetFeatures,
  getAssetSnapshot,
  getIndices,
  getMovers,
  searchMarket,
  triggerBackfill,
} from "../../lib/market/market";
import {getCryptoContext} from "../../lib/marketProviders/coingecko";
import {getFxRatesForClient} from "../../lib/fx";

export const marketRouter = Router();

// Single FX source of truth for the client — see lib/fx.ts. The frontend
// consumes this instead of fetching open.er-api.com directly, so its
// client-side conversions use the same rate the backend snapshot did.
marketRouter.get("/fx-rates", async (_req, res) => {
  res.json(await getFxRatesForClient());
});

// Port of MarketService.get_asset_snapshot (GET /market/assets/{asset_id}/snapshot).
marketRouter.get("/assets/:assetId/snapshot", async (req, res) => {
  requireUuidParam(req.params.assetId, "asset_id");
  res.json(await getAssetSnapshot(req.params.assetId));
});

// Port of MarketService.get_asset_features (GET /market/assets/{asset_id}/features).
marketRouter.get("/assets/:assetId/features", async (req, res) => {
  requireUuidParam(req.params.assetId, "asset_id");
  res.json(await getAssetFeatures(req.params.assetId));
});

// Port of MarketService.get_indices.
marketRouter.get("/indices", async (_req, res) => {
  res.json(await getIndices());
});

// Port of MarketService.get_movers.
marketRouter.get("/movers", async (req, res) => {
  res.json(await getMovers(typeof req.query.region === "string" ? req.query.region : "ALL"));
});

// Port of MarketService.search (GET /market/search). Python declares `q` as
// `Query(...)` (required) — absent (not just empty) 422s, matching FastAPI.
marketRouter.get("/search", async (req, res) => {
  const q = requireQueryParam(req.query.q, "q");
  res.json(await searchMarket(q));
});

// Port of MarketService.get_universe (GET /market/universe). Python's
// `live` query param is accepted but unused by get_universe(search=search)
// — same no-op here, not implemented differently.
marketRouter.get("/universe", async (req, res) => {
  const search = typeof req.query.search === "string" ? req.query.search : undefined;
  res.json(await getCatalogPage({search,region:typeof req.query.region === "string" ? req.query.region : "ALL",exchange:typeof req.query.exchange === "string" ? req.query.exchange : undefined,category:typeof req.query.category === "string" ? req.query.category : undefined,sector:typeof req.query.sector === "string" ? req.query.sector : undefined,page:integerQuery(req.query.page,"page",1,1,1000000),pageSize:integerQuery(req.query.page_size,"page_size",10,1,50),sort:String(req.query.sort || "sym"),direction:String(req.query.direction || "asc")}));
});

marketRouter.get("/context", async (req,res) => {res.json(await getMarketCoverage(String(req.query.region || "ALL")));});
marketRouter.get("/status", async (_req,res) => {res.json(await getMarketServiceStatus());});

// Market-wide crypto context (trending coins, global cap/dominance) — new,
// not a Python port. Redis-cached 5min server-side; the two CoinGecko calls
// behind this consume the entire 2-calls/60s budget for that provider.
marketRouter.get("/crypto-context", async (_req, res) => {
    res.json(await getCryptoContext());
});

// Port of the POST /market/refresh Celery dispatch.
marketRouter.post("/refresh", async (_req, res) => {
  res.status(202).json({status:"queued",task_id:await dispatchJob("refresh_market_data"),job_name:"refresh_market_data"});
});

// Port of POST /market/symbols/{symbol}/backfill (market.py:142). Cut over
// as part of Task 10's route audit — deferred since Task 1, now ported so
// vite.config.js can stop routing it to Python before backend/ is deleted.
marketRouter.post("/symbols/:symbol/backfill", async (req, res) => {
  res.json(await triggerBackfill(req.params.symbol));
});

marketRouter.get('/symbols/:symbol/backfill/:taskId',async(req,res)=>{
 requireUuidParam(req.params.taskId,'task_id');
 res.json(await assetHistoryStatus(req.params.symbol,req.params.taskId));
});
