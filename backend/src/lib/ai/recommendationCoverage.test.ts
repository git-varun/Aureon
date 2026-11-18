import {afterEach,describe,it,expect} from 'vitest';
import {randomUUID} from 'node:crypto';
import {prisma} from '../../prisma';
import {scoreAndMaterialize} from './recommendation';
import {recommendationPolicy} from './recommendationPolicy';
const ids:string[]=[];
async function asset(assetClass:string){const id=randomUUID();ids.push(id);const now=new Date();await prisma.asset.create({data:{id,symbol:'COVERAGE-'+id,name:'Coverage fixture',assetClass,createdAt:now,updatedAt:now}});await prisma.assetSnapshot.create({data:{assetId:id,createdAt:now,updatedAt:now}});return id;}
afterEach(async()=>{await prisma.recommendations.deleteMany({where:{asset_id:{in:ids}}});await prisma.assetSnapshot.deleteMany({where:{assetId:{in:ids}}});await prisma.asset.deleteMany({where:{id:{in:ids.splice(0)}}});});
const technical={momentum_score:.8,volatility_score:.2,sentiment_score:null};
const fundamental={quality_score:.8,valuation_score:.8};
describe('asset-specific recommendation coverage',()=>{
 it('keeps retirement/stablecoins out of trading checks while preserving derivative technicals',()=>{
  expect(recommendationPolicy('nps','NPS-EXAMPLE')).toMatchObject({signals:false,recommendations:false});
  expect(recommendationPolicy('epf')).toMatchObject({signals:false});
  expect(recommendationPolicy('stablecoin')).toMatchObject({signals:false});
  expect(recommendationPolicy('crypto_futures')).toMatchObject({signals:true,recommendations:false,fundamentals:false});
 });
 it('retains a provisional equity HOLD without inventing missing sentiment or emitting BUY',async()=>{
  const rec=await scoreAndMaterialize(await asset('equity'),technical,fundamental);
  expect(rec?.recommendation_state).toBe('HOLD');expect(Number(rec?.confidence_score)).toBeCloseTo(.64);
  const explanation=await prisma.recommendation_explanations.findUniqueOrThrow({where:{recommendation_id:rec!.id}});
  expect(explanation.rules_matched).toMatchObject({limited_evidence:true,missing_inputs:['news_sentiment'],evidence:{sentiment:null}});
 });
 it('uses applicable price factors for a fund without company valuation',async()=>{
  const rec=await scoreAndMaterialize(await asset('mutual_fund'),{...technical,momentum_score:.2,volatility_score:.8},{quality_score:null,valuation_score:null});
  expect(rec?.recommendation_state).toBe('REDUCE');
  const explanation=await prisma.recommendation_explanations.findUniqueOrThrow({where:{recommendation_id:rec!.id}});
  expect(explanation.reasoning).not.toContain('quality unavailable');expect(explanation.reasoning).toContain('news sentiment');
 });
 it('does not create a derivative recommendation that could record a spot trade',async()=>expect(await scoreAndMaterialize(await asset('crypto_futures'),technical,fundamental)).toBeNull());
 it('still requires actual momentum and volatility',async()=>expect(await scoreAndMaterialize(await asset('crypto'),{...technical,volatility_score:null},fundamental)).toBeNull());
 it('can use a real weak-sentiment rule without unrelated missing valuation',async()=>{
  expect((await scoreAndMaterialize(await asset('equity'),{momentum_score:.2,volatility_score:.8,sentiment_score:.2},{quality_score:null,valuation_score:null}))?.recommendation_state).toBe('AVOID');
 });
 it('records changed evidence as a new assessment without rewriting history',async()=>{
  const id=await asset('equity');const first=await scoreAndMaterialize(id,technical,fundamental);const repeat=await scoreAndMaterialize(id,technical,fundamental);
  expect(repeat?.id).toBe(first?.id);
  const next=await scoreAndMaterialize(id,{...technical,sentiment_score:.4},fundamental);expect(next?.id).not.toBe(first?.id);
  const saved=await prisma.recommendation_explanations.findUniqueOrThrow({where:{recommendation_id:first!.id}});expect(saved.rules_matched).toMatchObject({evidence:{sentiment:null}});
 });
});
