import {randomUUID} from 'node:crypto';
import {describe,it,expect} from 'vitest';
import {prisma} from '../../prisma';
import {getMovers} from './market';

describe('regional mover classification',()=>{
 it('selects positive and negative returns separately within each country',async()=>{
  const prefix='MOVE'+randomUUID().slice(0,6),symbols=[prefix+'GAIN.NS',prefix+'LOSS.NS',prefix+'US'],ids=symbols.map(()=>randomUUID());
  const now=new Date(),prior=new Date(now.getTime()-86400000);
  try {
   await prisma.asset.createMany({data:symbols.map((symbol,i)=>({id:ids[i],symbol,name:symbol,assetClass:'equity',createdAt:now,updatedAt:now}))});
   await prisma.latestQuote.createMany({data:symbols.map((symbol,i)=>({symbol,assetId:ids[i],price:i===1?1:10000,provider:'fixture',createdAt:now,updatedAt:now}))});
   await prisma.priceHistory.createMany({data:symbols.map((symbol,i)=>({id:randomUUID(),symbol,assetId:ids[i],price:100,timestamp:prior}))});
   const r=await getMovers('IN');
   expect(r.gainers.map(a=>a.sym)).toContain(symbols[0]);expect(r.losers.map(a=>a.sym)).toContain(symbols[1]);
   expect(r.gainers.map(a=>a.sym)).not.toContain(symbols[2]);
  } finally {
   await prisma.latestQuote.deleteMany({where:{symbol:{in:symbols}}});await prisma.asset.deleteMany({where:{id:{in:ids}}});
  }
 });
});
