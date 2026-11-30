import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it } from "vitest";
import { prisma } from "../../prisma";
import type { Prisma } from "../../generated/prisma";
import { checkTransactionIntegrity } from "./reconciliation";

const now = new Date();
const portfolioId = randomUUID(), otherPortfolio = randomUUID(), assetId = randomUUID();
const symbol = "PRIVATE-" + randomUUID().slice(0, 8);
const sourceRef = "private-source-" + randomUUID();
const runId = randomUUID(), foreignRun = randomUUID();
const base = { portfolioId, symbol, assetId, wallet: "spot", quantity: 2, price: 5, transactionType: "BUY",
  transactionDate: now, broker: "binance", brokerReference: sourceRef, fees: 0, taxes: 0, createdAt: now, updatedAt: now };
const txn = (kind: string, extra: Partial<Prisma.TransactionUncheckedCreateInput> = {}) =>
  ({ ...base, id: randomUUID(), kind, ...extra });
const pos = (wallet: string, quantity: number, extra: Partial<Prisma.PositionUncheckedCreateInput> = {}) =>
  ({ portfolioId, symbol, wallet, quantity, assetId, avgBuyPrice: 5, id: randomUUID(), createdAt: now, updatedAt: now, ...extra });
const run = { source: "csv", filename: "private-fixture.csv", status: "SUCCESS", rows_committed: 0,
  rows_skipped: 0, started_at: now, duration_ms: 0, created_at: now, updated_at: now };
const count = (r: Awaited<ReturnType<typeof checkTransactionIntegrity>>, code: string) =>
  r.findings.find(f => f.code === code)?.count ?? 0;

beforeAll(async () => {
  await prisma.portfolio.createMany({ data: [portfolioId, otherPortfolio].map(id => ({ id, name: symbol, createdAt: now, updatedAt: now })) });
  await prisma.asset.create({ data: { id: assetId, symbol, name: symbol, assetClass: "equity", createdAt: now, updatedAt: now } });
  await prisma.assetSnapshot.create({ data: { assetId, createdAt: now, updatedAt: now } });
  await prisma.import_runs.createMany({ data: [{ ...run, id: runId, portfolio_id: portfolioId }, { ...run, id: foreignRun, portfolio_id: otherPortfolio }] });
});
afterAll(async () => {
  await prisma.transaction.deleteMany({ where: { portfolioId: { in: [portfolioId, otherPortfolio] } } });
  await prisma.portfolio.deleteMany({ where: { id: { in: [portfolioId, otherPortfolio] } } });
  await prisma.latestQuote.deleteMany({ where: { symbol } });
  await prisma.assetSnapshot.deleteMany({ where: { assetId } });
  await prisma.asset.deleteMany({ where: { id: assetId } });
});

it("distinguishes source legs, portfolios, wallets and same-file split fills before flagging repeated events", async () => {
  const before = await checkTransactionIntegrity();
  const rows = [
    txn("broker_income"), txn("broker_income", { transactionType: "COMMISSION" }),
    txn("broker_income", { wallet: "futures_usdm" }), txn("broker_income", { portfolioId: otherPortfolio }),
    txn("broker_trade"), txn("broker_trade", { price: 6 }), txn("broker_trade", { broker: "other" }),
    txn("trade", { importRunId: runId }), txn("trade", { importRunId: runId }),
  ];
  await prisma.transaction.createMany({ data: rows });
  expect(count(await checkTransactionIntegrity(), "duplicate_group")).toBe(count(before, "duplicate_group"));
  await prisma.transaction.create({ data: txn("broker_income") });
  const flagged = await checkTransactionIntegrity();
  expect(flagged.status).toBe("review_needed");
  expect(count(flagged, "duplicate_group")).toBe(count(before, "duplicate_group") + 1);
  expect(JSON.stringify(flagged)).not.toContain(sourceRef);
  expect(JSON.stringify(flagged)).not.toContain(symbol);
  expect(JSON.stringify(flagged)).not.toContain(portfolioId);
});

it("checks only comparable quantities and supported valuation inputs across wallets", async () => {
  const before = await checkTransactionIntegrity();
  // Snapshot sets units, trade history in this wallet supplies cost basis only.
  await prisma.transaction.createMany({ data: [
    txn("broker_snapshot", { wallet: "earn_flexible", quantity: 7 }), txn("broker_trade", { wallet: "earn_flexible", quantity: 25 }),
    txn("broker_snapshot", { wallet: "demat", quantity: 2 }), txn("broker_snapshot", { wallet: "futures_usdm", quantity: 100 }),
    txn("trade", { wallet: "split-wallet", transactionType: "SPLIT" }),
  ] });
  const saved = pos("earn_flexible", 7);
  await prisma.position.createMany({ data: [saved, pos("futures_usdm", -3, { leverage: 2, unrealizedPnl: 0 }), pos("split-wallet", 7)] });
  const noPrices = await checkTransactionIntegrity();
  expect(noPrices.verification_metrics.quantity_groups_checked - before.verification_metrics.quantity_groups_checked).toBe(2);
  expect(noPrices.verification_metrics.positions_with_quantity_basis - before.verification_metrics.positions_with_quantity_basis).toBe(1);
  expect(count(noPrices, "quantity_difference") - count(before, "quantity_difference")).toBe(1);
  expect(count(noPrices, "missing_valuation") - count(before, "missing_valuation")).toBe(2);
  // A real quote equal to cost is still an available price.
  await prisma.latestQuote.create({ data: { symbol, assetId, price: 5, updatedAt: now, createdAt: now } });
  await prisma.position.update({ where: { id: saved.id }, data: { quantity: 4 } });
  const result = await checkTransactionIntegrity();
  expect(count(result, "quantity_difference") - count(before, "quantity_difference")).toBe(2);
  expect(count(result, "missing_valuation")).toBe(count(before, "missing_valuation"));
});

it("validates exact catalog identity, import ownership and saved review evidence without disclosing contents", async () => {
  const before = await checkTransactionIntegrity();
  await prisma.transaction.createMany({ data: [
    txn("statement_trade", { importRunId: foreignRun, symbol: symbol.toLowerCase() }),
    txn("statement_trade", { importRunId: null, brokerReference: null }),
    txn("statement_trade", { assetId: null, importRunId: runId }),
  ] });
  await prisma.import_runs.createMany({ data: [
    { ...run, id: randomUUID(), portfolio_id: portfolioId, source: "cdsl_ai_history", review_payload: { generation_ids: ["private-malformed"] } },
    { ...run, id: randomUUID(), portfolio_id: portfolioId, source: "cdsl_ai_history", error_summary: '{"generation_ids":[]}' },
  ] });
  const result = await checkTransactionIntegrity();
  for (const code of ["identity_conflict", "missing_identity", "import_scope", "missing_import", "missing_reference", "statement_evidence", "legacy_evidence"]) {
    expect(count(result, code) - count(before, code), code).toBe(1);
  }
  for (const finding of result.findings) {
    expect(finding.sample_ids.length).toBeLessThanOrEqual(2);
    for (const id of finding.sample_ids) expect(id).toMatch(/^[0-9a-f-]{36}$/i);
  }
  expect(JSON.stringify(result)).not.toMatch(/private-fixture|private-malformed|generation_ids/);
});

it("prefers a dated NPS snapshot to trade quantities and requires an EPF statement balance for EPF valuations", async () => {
  const npsSymbol = symbol + "-NPS", epfSymbol = symbol + "-EPF";
  const npsId = randomUUID(), epfId = randomUUID();
  const ids = [npsId, epfId];
  const before = await checkTransactionIntegrity();
  try {
    await prisma.asset.createMany({ data: [[npsId,npsSymbol,"nps"],[epfId,epfSymbol,"epf"]].map(([id,sym,assetClass]) =>
      ({id,symbol:sym,name:sym,assetClass,createdAt:now,updatedAt:now})) });
    await prisma.assetSnapshot.createMany({ data: ids.map(id => ({assetId:id,createdAt:now,updatedAt:now})) });
    const nps = {assetId:npsId,symbol:npsSymbol,broker:"nps",importRunId:runId};
    const epf = {assetId:epfId,symbol:epfSymbol,broker:"epf",importRunId:runId};
    await prisma.transaction.createMany({ data: [txn("broker_snapshot",{...nps,quantity:4}),txn("trade",{...nps,quantity:30})] });
    await prisma.position.createMany({ data: [pos("spot",4,{assetId:npsId,symbol:npsSymbol}),pos("spot",1,{assetId:epfId,symbol:epfSymbol})] });
    const pending = await checkTransactionIntegrity();
    expect(count(pending,"quantity_difference")).toBe(count(before,"quantity_difference"));
    expect(count(pending,"missing_valuation") - count(before,"missing_valuation")).toBe(2);
    await prisma.transaction.create({ data: txn("broker_snapshot",{...epf,quantity:1,price:1000}) });
    await prisma.latestQuote.create({data:{assetId:npsId,symbol:npsSymbol,provider:"nps_statement",price:5,createdAt:now,updatedAt:now}});
    const completed = await checkTransactionIntegrity();
    expect(count(completed,"missing_valuation")).toBe(count(before,"missing_valuation"));
    expect(count(completed,"quantity_difference")).toBe(count(before,"quantity_difference"));
  } finally {
    await prisma.position.deleteMany({where:{portfolioId,assetId:{in:ids}}});
    await prisma.transaction.deleteMany({where:{portfolioId,assetId:{in:ids}}});
    await prisma.latestQuote.deleteMany({where:{assetId:{in:ids}}});
    await prisma.assetSnapshot.deleteMany({where:{assetId:{in:ids}}});
    await prisma.asset.deleteMany({where:{id:{in:ids}}});
  }
});
