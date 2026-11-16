import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {randomUUID} from 'node:crypto';
import {prisma} from '../../prisma';
import {scoreAndMaterialize} from './recommendation';
const id=randomUUID();
describe('immutable recommendation decisions',()=>{
 beforeAll(async()=>{const now=new Date();await prisma.asset.create({data:{id,symbol:'IMMUTABLE-FIXTURE',name:'test',assetClass:'equity',createdAt:now,updatedAt:now}});await prisma.assetSnapshot.create({data:{assetId:id,createdAt:now,updatedAt:now}});});
 afterAll(async()=>{await prisma.recommendations.deleteMany({where:{asset_id:id}});await prisma.assetSnapshot.deleteMany({where:{assetId:id}});await prisma.asset.deleteMany({where:{id}});});
 it('never rewrites an applied decision when the model changes',async()=>{
  const buy=await scoreAndMaterialize(id,{momentum_score:.8,volatility_score:.2,sentiment_score:.8},{quality_score:.8,valuation_score:.8});
  await prisma.recommendations.update({where:{id:buy!.id},data:{status:'applied'}});
  const next=await scoreAndMaterialize(id,{momentum_score:.2,volatility_score:.8,sentiment_score:.2},{quality_score:.2,valuation_score:.2});
  expect(next!.id).not.toBe(buy!.id);expect(next!.recommendation_state).toBe('AVOID');
  const saved=await prisma.recommendations.findUniqueOrThrow({where:{id:buy!.id}});expect(saved.recommendation_state).toBe('BUY');expect(saved.status).toBe('applied');
 });
});
