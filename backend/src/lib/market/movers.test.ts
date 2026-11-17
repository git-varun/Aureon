import {describe,it,expect,vi} from 'vitest';
import {prisma} from '../../prisma';
import {getMovers} from './market';
describe('regional mover classification',()=>{
 it('selects positive and negative returns separately within each country',async()=>{
  vi.spyOn(prisma,"$queryRaw").mockResolvedValue([{symbol:'GAIN.NS',name:'Indian gain',price:110,previous:100,updatedAt:new Date(),provider:'test',assetClass:'equity',metadata:{}},{symbol:'LOSS.NS',name:'Indian loss',price:90,previous:100,updatedAt:new Date(),provider:'test',assetClass:'equity',metadata:{}},{symbol:'USGAIN',name:'US gain',price:200,previous:100,updatedAt:new Date(),provider:'test',assetClass:'equity',metadata:{}}]);
  const r=await getMovers('IN');expect(r.gainers.map(a=>a.sym)).toEqual(['GAIN.NS']);expect(r.losers.map(a=>a.sym)).toEqual(['LOSS.NS']);
 });
});
