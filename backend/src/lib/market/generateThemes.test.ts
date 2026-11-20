import {describe, it, expect, vi, afterEach} from 'vitest';
vi.mock('../jobs/queues', async importOriginal => ({...await importOriginal<typeof import('../jobs/queues')>(),scheduledJobsQueue:{add:vi.fn().mockResolvedValue({})}}));
vi.mock('../ai/aiService', async importOriginal => ({...await importOriginal<typeof import('../ai/aiService')>(),executeCompletionJson: vi.fn()}));
import {validateBaskets, generateThematicBaskets} from './generateThemes';
import {testPrisma} from '../../testUtils/testPrisma';
import {v4 as uuid} from 'uuid';
import {scheduledJobsQueue} from '../jobs/queues';
import {executeCompletionJson} from '../ai/aiService';
const allowed = new Set(['AAPL', 'MSFT', 'NVDA']);
const draft = () => ({baskets: ['Infrastructure', 'Platforms', 'Compute'].map(name => ({name, description: 'Research basket based on business exposure.', thesis: 'Possible shared structural demand.', risk: 'Concentration and valuation uncertainty.', constituents: [...allowed].map(symbol => ({symbol, weight: 1/3, reason: 'Public business exposure'}))}))});
describe('AI basket validation', () => {
  it('accepts complete baskets with catalog symbols and normalized weights', () => expect(validateBaskets(draft(), allowed).baskets).toHaveLength(3));
  it('rejects hallucinated symbols', () => { const d = draft(); d.baskets[0].constituents[0].symbol = 'INVENTED'; expect(() => validateBaskets(d, allowed)).toThrow(); });
  it('rejects repeated constituents', () => { const d = draft(); d.baskets[0].constituents[0].symbol = 'MSFT'; expect(() => validateBaskets(d, allowed)).toThrow(); });
  it('rejects weights that do not sum to one', () => { const d = draft(); d.baskets[0].constituents[0].weight = 0.8; expect(() => validateBaskets(d, allowed)).toThrow(); });
  it('rejects duplicate names', () => { const d = draft(); d.baskets[0].name = d.baskets[1].name; expect(() => validateBaskets(d, allowed)).toThrow(); });
});

describe('basket persistence', () => {
  const userId = uuid(), generationId = uuid();
  let themeIds: string[] = [];
  const assetIds = [...allowed].map(() => uuid());
  afterEach(async () => {
    await testPrisma.jobLog.deleteMany({where:{jobName:'refresh_theme_assets',OR:themeIds.map(id=>({resultSummary:{path:['theme_id'],equals:id}}))}});
    await testPrisma.theme_weights.deleteMany({where: {theme_id: {in: themeIds}}});
    await testPrisma.market_themes.deleteMany({where: {theme_id: {in: themeIds}}});
    await testPrisma.ai_briefings.deleteMany({where: {content: {path: ['generation_id'], equals: generationId}}});
    await testPrisma.asset.deleteMany({where: {id: {in: assetIds}}});
    await testPrisma.ai_generations.deleteMany({where:{id:generationId}});
    await testPrisma.user.deleteMany({where: {id: userId}});
    await testPrisma.jobLog.deleteMany({where: {jobName: 'generate_thematic_baskets'}});
  });
  it('saves generated names, rationale, constituents and normalized weights atomically', async () => {
    const now = new Date();
    await testPrisma.user.create({data: {id: userId, email: `${userId}@test.local`, isActive: true, createdAt: now, updatedAt: now}});
    await testPrisma.asset.createMany({data: [...allowed].map((symbol, i) => ({id: assetIds[i], symbol, name: symbol, assetClass: 'equity', isTracked: true, createdAt: now, updatedAt: now})), skipDuplicates: true});
    vi.mocked(executeCompletionJson).mockResolvedValue({parsed: draft(), generationId});
    const result = await generateThematicBaskets(userId);
    themeIds = result.theme_ids;
    expect(themeIds).toHaveLength(3);
    expect(scheduledJobsQueue.add).toHaveBeenCalledTimes(3);
    expect(result.warning).toBeNull();
    const rows = await testPrisma.market_themes.findMany({where: {theme_id: {in: themeIds}}});
    expect(rows.map(r => r.name).sort()).toEqual(['Compute', 'Infrastructure', 'Platforms']);
    expect(rows.every(r => r.desc === 'Research basket based on business exposure.')).toBe(true);
    const weights = await testPrisma.theme_weights.findMany({where: {theme_id: themeIds[0]}});
    expect(weights.reduce((n, w) => n + Number(w.weight), 0)).toBeCloseTo(1);
    expect(await testPrisma.ai_briefings.count({where: {content: {path: ['generation_id'], equals: generationId}}})).toBe(3);
  });
  it('marks rejected provider output invalid without saving baskets',async()=>{
    const now=new Date();
    await testPrisma.user.create({data:{id:userId,email:`${userId}@test.local`,isActive:true,createdAt:now,updatedAt:now}});
    await testPrisma.asset.createMany({data:[...allowed].map((symbol,i)=>({id:assetIds[i],symbol,name:symbol,assetClass:'equity',isTracked:true,createdAt:now,updatedAt:now})),skipDuplicates:true});
    await testPrisma.ai_generations.create({data:{id:generationId,feature_name:'thematic_baskets',provider:'fixture',model:'fixture',prompt_text:'',response_text:'',generation_parameters:{},payload_retention_state:'metadata_only',created_at:now,updated_at:now}});
    vi.mocked(executeCompletionJson).mockResolvedValue({parsed:{baskets:[]},generationId});
    await expect(generateThematicBaskets(userId)).rejects.toThrow('AI returned invalid thematic baskets');
    expect((await testPrisma.ai_generations.findUniqueOrThrow({where:{id:generationId}})).error_message).toBe('INVALID_THEMATIC_BASKETS');
    expect(await testPrisma.market_themes.count({where:{owner_id:userId}})).toBe(0);
  });

});
