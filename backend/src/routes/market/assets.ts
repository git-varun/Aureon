import {logger} from "../../lib/logger";
import {calculateAtr} from "../../lib/market/technicalCalculations";
import {inferCurrency} from "../../lib/currency";
import {computeDayPct} from "../../lib/marketProviders/sectors";
import {saveQuote} from "../../lib/jobs/ingestionRepo";
import {Router} from "express";
import {resolveAssetIdentity} from "../../lib/market/assetIdentity";
import {prisma} from "../../prisma";
import {ValidationError,RequestValidationError} from "../../lib/errors";
import {skipQuoteIngestion, yahooCanServeCryptoSymbol} from "../../lib/marketProviders/routing";
import {getChart} from "../../lib/marketProviders/chart";
import {evaluateStoredAsset} from "../../lib/market/evaluateAsset";
import {refreshAssetData} from "../../lib/market/refreshAssetData";
import {getFundamentals} from "../../lib/marketProviders/fundamentals";
import {getStatement, type StatementType} from "../../lib/marketProviders/alphavantage";
import {getMarketChart, getAnalystSignals} from "../../lib/marketProviders/yahoo";
import {getAureonAsset, getBatch, getSignal, getTechnicalsFromHistory, searchAssets} from "../../lib/market/assets";
import {requireQueryParam, requireUuidParam} from "../../lib/validation";
import {toPythonIsoString} from "../../lib/tz";

export const assetsRouter = Router();
for (const parameter of ["symbol", "ticker"]) assetsRouter.param(parameter, async (req, _res, next, raw: string) => {
  try { req.params[parameter] = (await resolveAssetIdentity(raw)).symbol; next(); }
  catch (error) { next(error); }
});

// Port of AssetsService.search (GET /assets). Python declares `search` as
// `Query(...)` (required) — absent (not just empty) 422s, matching FastAPI.
assetsRouter.get("/assets", async (req, res) => {
  const search = requireQueryParam(req.query.search, "search");
  res.json(await searchAssets(search));
});

// Port of AssetsService.get_batch (GET /assets/batch). Python declares
// `symbols` as `Query(...)` (required) — absent (not just empty) 422s.
assetsRouter.get("/assets/batch", async (req, res) => {
  const symbolsParam = requireQueryParam(req.query.symbols, "symbols");
  const symbolList = symbolsParam.split(",").filter((s) => s.trim());
  if(symbolList.length>100 || symbolList.some(s=>s.length>100))throw new RequestValidationError("Use at most 100 symbols of up to 100 characters");
  res.json({ data: await getBatch(symbolList) });
});

// Resolve a dated provider quote, persist it monotonically, and return the
// canonical DB observation shared by asset details, holdings and AI evidence.
assetsRouter.get("/assets/:symbol/quote", async (req, res) => {
  const identity = await resolveAssetIdentity(req.params.symbol);
  const symbol = identity.symbol;
  let quote = await prisma.latestQuote.findUnique({ where: { symbol } });
  let price = quote ? Number(quote.price) : null;

  const fundamentals = await prisma.assetFundamentals.findUnique({where: {assetId: identity.id}});
  const asset = identity;
  const config = await prisma.providerConfig.findUnique({where: {providerName: "yahoo"}});
  let session: Awaited<ReturnType<typeof getMarketChart>>["quote"] | null = null;
  if (asset && config?.enabled !== false && !skipQuoteIngestion(symbol, asset.assetClass) && asset.assetClass !== "crypto_futures"
    && (!["crypto", "stablecoin"].includes(asset.assetClass) || yahooCanServeCryptoSymbol(symbol))) {
    try { session = (await getMarketChart(symbol, 1)).quote; } catch(err) {logger.warn({event:"market.quote_fallback",provider:"yahoo",symbol,err},"Live session unavailable; returning stored observation");}
  }
  if (session?.price != null) {
    if(session.last_updated) {
      await saveQuote("yahoo",{symbol,provider:"yahoo",price:session.price,currency:session.currency,volume:session.volume,timestamp:new Date(session.last_updated)});
      quote = await prisma.latestQuote.findUnique({where:{symbol}});
      price = quote ? Number(quote.price) : null;
    }
  }
  if(session?.last_updated && quote && new Date(session.last_updated).toISOString().slice(0,10) !== quote.updatedAt.toISOString().slice(0,10)) session = null;
  const latestAsset = await prisma.asset.findUnique({where:{id:identity.id}});
  const provenance = (latestAsset?.metadata as Record<string,unknown> | null)?.market_observation as Record<string,unknown> | undefined;
  res.json({
    symbol,
    asset_id: identity.id,
    price,
    last_price: price,
    day_change_pct: await computeDayPct(identity.id),
    open: session?.open ?? null,
    previous_close: session?.previous_close ?? null,
    high: session?.high ?? null,
    low: session?.low ?? null,
    high_52w: fundamentals?.high52w == null ? null : Number(fundamentals.high52w),
    low_52w: fundamentals?.low52w == null ? null : Number(fundamentals.low52w),
    volume: quote?.volume == null ? session?.volume ?? null : Number(quote.volume),
    source: quote?.provider ?? null,
    currency: session?.currency ?? inferCurrency(identity.assetClass,symbol,identity.metadata),
    last_updated: quote?.provider?.endsWith('_import') ? null : quote?.updatedAt ? toPythonIsoString(quote.updatedAt) : null,
    timestamp_basis: quote?.provider?.endsWith('_import') ? 'Undated import; observation time unknown' : provenance?.timestamp_basis ?? 'provider_observation',
    retrieved_at: provenance?.retrieved_at ?? null,
    price_kind: provenance?.price_kind ?? null,
    session_as_of: session?.last_updated ?? null,
  });
});

// Port of AssetsService.get_chart.
assetsRouter.get("/assets/:symbol/chart", async (req, res) => {
  const days = req.query.days ? Number(req.query.days) : 365;
  if (!Number.isInteger(days) || days < 1 || days > 1825) throw new ValidationError("days must be an integer between 1 and 1825");
  const chart = await getChart(req.params.symbol, days);
  res.json(chart);
});

assetsRouter.post("/assets/:symbol/refresh", async (req, res) => {
  res.json(await refreshAssetData(String(req.params.symbol)));
});

// Port of AssetsService.get_fundamentals.
assetsRouter.get("/assets/:symbol/fundamentals", async (req, res) => {
  const refresh = req.query.refresh === "true";
  const fundamentals = await getFundamentals(req.params.symbol, refresh);
  res.json(fundamentals);
});

// Port of AssetsService.get_signal (GET /signals/{symbol}).
assetsRouter.get("/signals/:symbol", async (req, res) => {
  res.json(await getSignal(req.params.symbol));
});

// Local daily indicators use stored closes. The existing bounded chart adapter
// supplies genuine OHLC for ATR and enriches missing daily history when available.
assetsRouter.get("/assets/:symbol/technicals", async (req, res) => {
    let bars: Awaited<ReturnType<typeof getChart>> = [];
    let ohlcError: string | null = null;
    try { bars = await getChart(req.params.symbol,365); }
    catch(e) { ohlcError = e instanceof Error ? e.message : "OHLC source unavailable"; }
    const technicals = await getTechnicalsFromHistory(req.params.symbol);
    const atr = calculateAtr(bars);
    res.json({...technicals,atr,atr_as_of:atr==null?null:new Date(bars.at(-1)!.time*1000).toISOString(),
      unavailable:{...technicals.unavailable,...(atr==null?{atr:ohlcError || "Needs 15 consecutive valid daily high/low/close bars; close-only history cannot supply ATR"}:{})},
      methodology:"Computed in Aureon: RSI 14 and EMA-seeded MACD 12/26/9 reuse existing functions; SMA 20/50/200, EMA 20, Bollinger 20 ±2 population standard deviations, daily return sample volatility; Wilder ATR 14 uses actual OHLC only."});
});

// Real analyst-signal data: consensus recommendation trend, rating-change
// history, forward earnings estimates, target price — all free Yahoo
// endpoints. Live-only, like /fundamentals; not cached (Yahoo has no formal
// budget in this codebase, unlike the AlphaVantage/CoinGecko routes here).
assetsRouter.get("/assets/:symbol/analyst-signals", async (req, res) => {
    res.json(await getAnalystSignals(req.params.symbol.toUpperCase().trim()));
});

// Port of assets.py's generate_signal_for_symbol — this endpoint was never
// a real implementation in Python either (see its BACKLOG comment: it used
// to return a hardcoded {"signal": "BUY"} for any symbol, a fabricated
// investment recommendation, since removed as a no-fake-data violation).
// Real per-symbol signals exist at GET /signals/{symbol} above; the
// frontend does not call this endpoint (see TechnicalTab.jsx). Faithfully
// ported as the same 501, not a fabricated 200.
assetsRouter.post("/signals/generate/:symbol", async (req, res) => {
  await refreshAssetData(String(req.params.symbol));
  res.json(await evaluateStoredAsset(String(req.params.symbol)));
});

// Port of AssetsService.get_aureon_asset (GET /aureon/assets/{ticker}).
// portfolio_id is an explicit, optional query param — not "the first
// portfolio" — same fix as the manual-asset endpoints.
assetsRouter.get("/aureon/assets/:ticker", async (req, res) => {
  const portfolioIdRaw = req.query.portfolio_id;
  let portfolioId: string | null = null;
  if (typeof portfolioIdRaw === "string" && portfolioIdRaw.length > 0) {
    requireUuidParam(portfolioIdRaw, "portfolio_id");
    portfolioId = portfolioIdRaw;
  }
  res.json(await getAureonAsset(req.params.ticker, portfolioId));
});

// On-demand statement retrieval — explicitly user-triggered from the
// Fundamentals tab's financials panel, never auto-fetched on tab mount
// and never called from any job. See fundamentals.ts's equity chain for
// why: AlphaVantage's 25/day budget is shared globally and this is the
// most expensive path that touches it.
const VALID_STATEMENT_TYPES: Set<string> = new Set(["earnings", "income_statement", "balance_sheet", "cash_flow", "dividends", "splits"]);

assetsRouter.get("/assets/:symbol/statements/:type", async (req, res) => {
  const type = req.params.type;
  if (!VALID_STATEMENT_TYPES.has(type)) {
    throw new ValidationError(`Unknown statement type: ${type}`);
  }
  const data = await getStatement(req.params.symbol.toUpperCase().trim(), type as StatementType);
  res.json(data);
});
