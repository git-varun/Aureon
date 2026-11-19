import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {randomUUID} from 'node:crypto';
import {prisma} from '../../prisma';
import {getCurrentUser} from '../users';
import {createResearchBasket} from './createBasket';
import {getCustomThemesForUser} from './themes';
const assetId=randomUUID(),symbol=('BASKET-'+assetId.slice(0,8)).toUpperCase(),created:string[]=[];let userId:string;
beforeAll(async()=>{userId=(await getCurrentUser()).id;const now=new Date();await prisma.asset.create({data:{id:assetId,symbol,name:'Basket flow test',assetClass:'equity',createdAt:now,updatedAt:now}});});
afterAll(async()=>{await prisma.theme_weights.deleteMany({where:{theme_id:{in:created}}});await prisma.market_themes.deleteMany({where:{theme_id:{in:created}}});await prisma.asset.deleteMany({where:{id:assetId}});});
describe('reviewed research basket creation',()=>{
 it('saves a sector-style source and all weights atomically without inventing a return',async()=>{
  const result=await createResearchBasket({name:'Sector copy',source_id:'sector-research',weights:{[symbol]:1}},userId);created.push(result.id);
  expect(result.ret1m).toBeNull();expect(result.weights[symbol]).toBe(1);expect(await prisma.theme_weights.count({where:{theme_id:result.id}})).toBe(1);
  expect((await getCustomThemesForUser(userId))[result.id].ret1m).toBeNull();
 });
 it('rejects missing assets, invalid totals and duplicate normalized symbols before writing',async()=>{
  const before=await prisma.market_themes.count();
  for(const weights of [{UNKNOWN_BASKET_SYMBOL:1},{[symbol]:.5},{[symbol]:.5,[symbol.toLowerCase()]:.5}])await expect(createResearchBasket({name:'Invalid basket',weights},userId)).rejects.toThrow();
  expect(await prisma.market_themes.count()).toBe(before);
 });
});
