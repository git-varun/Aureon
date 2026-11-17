import {beforeAll, afterAll, describe, expect, it} from "vitest";
import {randomUUID} from "node:crypto";
import {prisma} from "../../prisma";
import {buildAssetEvidence, buildPortfolioEvidence} from "./assetEvidence";
import {buildQaContext} from "./contextBuilder";
const assetId = randomUUID(), active = randomUUID(), archived = randomUUID();
const symbol = 'EVIDENCE_TEST.NS';
describe('canonical investment evidence', () => {
    beforeAll(async () => {
        const now = new Date();
        await prisma.asset.create({data: {id: assetId, symbol, name: 'Evidence fixture', assetClass: 'equity', metadata: {currency: 'INR'}, createdAt: now, updatedAt: now}});
        await prisma.assetSnapshot.create({data: {assetId, createdAt: now, updatedAt: now}});
        await prisma.latestQuote.create({data: {symbol, assetId, price: 100, volume: 12345, provider: 'fixture', createdAt: now, updatedAt: now}});
        await prisma.priceHistory.createMany({data: [
            {id: randomUUID(), assetId, symbol, price: 98, volume: 1000, timestamp: new Date('2026-11-08T00:00:00Z')},
            {id: randomUUID(), assetId, symbol, price: 99, volume: 2000, timestamp: new Date('2026-11-17T00:00:00Z')},
            {id: randomUUID(), assetId, symbol, price: 100, volume: 3000, timestamp: new Date('2026-11-17T10:00:00Z')},
        ]});
        for (const [id, isArchived] of [[active, false], [archived, true]] as const) {
            await prisma.portfolio.create({data: {id, name: 'Evidence portfolio', isArchived, createdAt: now, updatedAt: now}});
            await prisma.position.create({data: {id: randomUUID(), portfolioId: id, symbol, assetId, quantity: 2, avgBuyPrice: 90, wallet: 'earn', createdAt: now, updatedAt: now}});
        }
    });
    afterAll(async () => {
        await prisma.portfolio.deleteMany({where: {id: {in: [active, archived]}}});
        await prisma.latestQuote.deleteMany({where: {symbol}});
        await prisma.assetSnapshot.deleteMany({where: {assetId}});
        await prisma.asset.deleteMany({where: {id: assetId}});
    });
    it('keeps currency/wallet identities and excludes archived holdings', async () => {
        const evidence = await buildAssetEvidence(symbol, active);
        expect(evidence.holdings).toHaveLength(1);
        expect(evidence.holdings[0]).toMatchObject({portfolio_id: active, wallet: 'earn', currency: 'INR', quantity: 2});
        expect(evidence.price).toMatchObject({source: 'fixture', state: 'available', currency: 'INR'});
        expect(evidence.missing_data).toContain('fundamentals.eps:missing');
    });
    it('includes the same evidence in asset Q&A', async () => {
        const context = await buildQaContext('signal', assetId);
        expect(context).toContain('"wallet":"earn"');
        expect(context).toContain('"currency":"INR"');
        expect(context).toContain('"missing_data"');
    });
    it('provides daily history and volume without diagnosing raw ticks as corruption', async () => {
        const evidence = await buildAssetEvidence(symbol);
        expect(evidence.price.volume).toBe(12345);
        expect(evidence.history).toHaveLength(2);
        expect(evidence.history[1]).toMatchObject({price: 100, volume: 3000});
        expect(evidence.history[0].date).toContain('2026-11-08');
        expect(evidence.history_scope.calendar_validation).toContain('do not establish corruption');
        const context = await buildQaContext('signal', symbol);
        expect(context).toContain('52-week low/high and range indicator');
        expect(context).toContain('quote including volume');
        expect(context).toContain('not proof of missing UI');
        expect(context).toContain('no single-portfolio filter');
    });
    it('refuses an archived portfolio as the active analysis scope', async () => {
        await expect(buildPortfolioEvidence(archived)).rejects.toThrow('Active portfolio not found');
    });
});
