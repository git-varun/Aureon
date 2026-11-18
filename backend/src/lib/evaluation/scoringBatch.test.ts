import {afterEach,beforeEach,describe,it,expect,vi} from 'vitest';
import {randomUUID} from 'node:crypto';
const refresh=vi.hoisted(()=>vi.fn().mockResolvedValue(undefined));
vi.mock('../ai/intelligence',()=>({updateFinancialIntelligencePipeline:refresh}));
import {prisma} from '../../prisma';
import {materializeForAsset} from './scoring';
let id:string;
beforeEach(async()=>{
 id=randomUUID();const now=new Date();refresh.mockClear();
 await prisma.asset.create({data:{id,symbol:'BATCH-'+id,name:'Batch fixture',assetClass:'equity',createdAt:now,updatedAt:now}});
 await prisma.assetSnapshot.create({data:{assetId:id,createdAt:now,updatedAt:now}});
 await prisma.asset_features.create({data:{asset_id:id,price:100,momentum_score:.8,volatility_score:.2,sentiment_score:null,created_at:now,updated_at:now}});
 await prisma.assetScore.create({data:{assetId:id,modelVersion:'fixture',qualityScore:.8,valuationScore:.8,unavailableInputs:[],generatedAt:now}});
});
afterEach(async()=>{await prisma.recommendations.deleteMany({where:{asset_id:id}});await prisma.assetSnapshot.delete({where:{assetId:id}});await prisma.asset.delete({where:{id}});});
describe('batched recommendation analytics',()=>{
 it('can persist an asset assessment without rebuilding every portfolio',async()=>{
  await materializeForAsset(id,false);expect(await prisma.recommendations.count({where:{asset_id:id}})).toBe(1);expect(refresh).not.toHaveBeenCalled();
 });
 it('retains portfolio analytics refresh for default single-asset callers',async()=>{await materializeForAsset(id);expect(refresh).toHaveBeenCalledTimes(1);});
});
