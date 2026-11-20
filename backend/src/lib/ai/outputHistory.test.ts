import {afterEach,describe,it,expect,vi} from 'vitest';
import {randomUUID} from 'node:crypto';
const {complete}=vi.hoisted(()=>({complete:vi.fn()}));
vi.mock('./providers/claudeQueue',()=>({queuedClaudeCompletion:complete}));
vi.mock('./contextBuilder',()=>({buildQaContext:async()=> 'OUTPUT_HISTORY_FIXTURE',buildGlobalContext:async()=>JSON.stringify({assets:[],marker:'OUTPUT_HISTORY_FIXTURE'})}));
import {prisma} from '../../prisma';
import {generateBriefing,explainRecommendation} from './aiService';
import {ensureAssetExists} from '../assets';
const recId=randomUUID(),symbol='HISTORY-'+randomUUID().slice(0,8);let assetId:string;
afterEach(async()=>{vi.unstubAllEnvs();await prisma.ai_generations.deleteMany({where:{prompt_text:{contains:'OUTPUT_HISTORY_FIXTURE'}}});await prisma.recommendations.deleteMany({where:{id:recId}});if(assetId){await prisma.assetSnapshot.deleteMany({where:{assetId}});await prisma.asset.deleteMany({where:{id:assetId}});}});
describe('rejected AI generation history',()=>{
 it('marks a malformed explanation rejected and never saves an explanation',async()=>{
  vi.stubEnv('AI_PROVIDER','claude_cli');assetId=await prisma.$transaction(tx=>ensureAssetExists(tx,symbol));
  await prisma.recommendations.create({data:{id:recId,asset_id:assetId,recommendation_state:'HOLD',status:'pending',confidence_score:.5,version:'v2.2.0',created_at:new Date(),updated_at:new Date()}});
  complete.mockResolvedValue([JSON.stringify({reasoning:''}),{}]);
  await expect(explainRecommendation(recId,null)).rejects.toThrow('invalid recommendation explanation');
  expect((await prisma.ai_generations.findFirstOrThrow({where:{feature_name:'recommendation_explanation',prompt_text:{contains:'OUTPUT_HISTORY_FIXTURE'}}})).error_message).toBe('INVALID_EXPLANATION_SCHEMA');
  expect(await prisma.recommendation_explanations.count({where:{recommendation_id:recId}})).toBe(0);
 });
 it('validates new briefings against the bounded model contract',async()=>{
  vi.stubEnv('AI_PROVIDER','claude_cli');complete.mockResolvedValue([JSON.stringify({market_vibe:'Missing required gaps',directives:[],confidence_score:.5}),{}]);
  await expect(generateBriefing('global',null)).rejects.toThrow('invalid briefing');
  const gen=await prisma.ai_generations.findFirstOrThrow({where:{feature_name:'global',prompt_text:{contains:'OUTPUT_HISTORY_FIXTURE'}}});
  expect(gen.error_message).toBe('INVALID_BRIEFING_SCHEMA');expect(await prisma.ai_briefings.count({where:{content:{path:['generation_id'],equals:gen.id}}})).toBe(0);
 });
});
