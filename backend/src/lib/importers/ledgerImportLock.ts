import type { Prisma } from "../../generated/prisma";

/** Imports from different brokers can rebuild the same portfolio position. */
export async function lockLedgerImport(tx: Prisma.TransactionClient, portfolioId: string) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${portfolioId}), hashtext('portfolio_ledger_import'))`;
}
