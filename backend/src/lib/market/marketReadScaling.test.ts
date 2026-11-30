import {afterAll,beforeAll,describe,expect,it,vi} from 'vitest';
import {randomUUID} from 'node:crypto';
import {prisma} from '../../prisma';
import {getMarketCoverage} from './marketStatus';
import {getCatalogPage} from './catalog';
import {getSectors,getSectorDetail} from '../marketProviders/sectors';
import {loadBasketEvidence} from './generateThemes';
import {getThemeDetail,getThemeNav,getThemeSignals,listThemes,type CustomTheme} from './themes';

const observed=vi.hoisted(()=>({queries:[] as string[]}));
vi.mock('../../prisma',async()=>{
  const {PrismaClient}=await import('../../generated/prisma');
  const client=new PrismaClient({log:[{emit:'event',level:'query'}]});
  client.$on('query',event=>observed.queries.push(event.query));
  return {prisma:client};
});

const run=randomUUID().slice(0,8),prefix='!O04'+run,sector='Sector '+run;
const now=new Date(),day=86400000;
const symbols=[prefix+'01.NS',prefix+'02.NS',prefix+'03.NS',prefix+'coin',prefix+'UNVERIFIED',prefix+'000US'];
const ids=symbols.map(()=>randomUUID());
const us=Array.from({length:200},(_,i)=>prefix+'US'+String(i).padStart(3,'0'));
const usIds=us.map(()=>randomUUID()),newsIds:number[]=[];
let beforeIN:Awaited<ReturnType<typeof getMarketCoverage>>;
const theme=(members:string[]):CustomTheme=>({id:prefix,name:prefix,desc:'Fixture',symbols:members,
  weights:Object.fromEntries(members.map(s=>[s,1/members.length])),inception_date:null,ret1m:null,count:members.length,owner_id:run,forked_from:null});

async function countReads<T>(fn:()=>Promise<T>) {
  observed.queries.length=0;
  const result=await fn();
  return {result,reads:observed.queries.filter(q=>/^\s*(select|with)\b/i.test(q)).length};
}

beforeAll(async()=>{
  beforeIN=await getMarketCoverage('IN');
  const rows=[...symbols,...us].map((symbol,i)=>({id:[...ids,...usIds][i],symbol,name:symbol,
    assetClass:i===3?'crypto':'equity',isTracked:true,createdAt:now,updatedAt:now,
    metadata:i<3?{sector}:i>=5?{exchange:'NYSE'}:{}}));
  await prisma.asset.createMany({data:rows});
  await prisma.latestQuote.createMany({data:[0,1,3].map(i=>({assetId:ids[i],symbol:symbols[i],price:120,provider:prefix,createdAt:now,updatedAt:new Date(now.getTime()-(i===1?5:0)*day)}))});
  await prisma.priceHistory.createMany({data:[1,27].map(days=>({id:randomUUID(),assetId:ids[0],symbol:symbols[0],price:days===1?100:80,timestamp:new Date(now.getTime()-days*day)}))});
  for(const days of [null,3,2,1]) {
    const article=await prisma.news.create({data:{title:'Headline '+days,source:prefix,published_at:days===null?null:new Date(now.getTime()-days*day)}});
    newsIds.push(article.id);
    await prisma.news_assets.create({data:{asset_id:ids[5],news_id:article.id}});
  }
});
afterAll(async()=>{
  await prisma.news.deleteMany({where:{id:{in:newsIds}}});
  await prisma.latestQuote.deleteMany({where:{symbol:{in:symbols}}});
  await prisma.asset.deleteMany({where:{id:{in:[...ids,...usIds]}}});
  await prisma.$disconnect();
});

describe('market query scope and fan-out',()=>{
  it('counts quoted and unquoted regional identities in one query',async()=>{
    const {result:scoped,reads}=await countReads(()=>getMarketCoverage('IN'));
    expect(reads).toBe(1);
    const equityCount=(r:typeof scoped)=>r.catalog_categories.find(c=>c.category==='equity')?.count??0;
    expect(equityCount(scoped)-equityCount(beforeIN)).toBe(3);
    expect(scoped.quoted_assets-beforeIN.quoted_assets).toBe(2);
    expect(scoped.recent_quotes-beforeIN.recent_quotes).toBe(1);
    expect(scoped.stale_quotes-beforeIN.stale_quotes).toBe(1);
    expect(scoped.sources).toContain(prefix);
    expect((await getCatalogPage({search:symbols[3],region:'GLOBAL'})).items[0]?.region).toBe('GLOBAL');
    expect((await getCatalogPage({search:symbols[3],region:'US'})).total).toBe(0);
  });
  it('filters constituents in SQL and preserves unavailable day comparisons',async()=>{
    const {result:detail,reads}=await countReads(()=>getSectorDetail(sector.toLowerCase()));
    expect(reads).toBe(1);
    expect(detail.constituents).toMatchObject([
      {symbol:symbols[0],name:symbols[0],price:120,dayPct:0.2},
      {symbol:symbols[1],name:symbols[1],price:120,dayPct:null},
      {symbol:symbols[2],name:symbols[2],price:null,dayPct:null},
    ]);
    const summaries=await countReads(()=>getSectors());
    expect(summaries.reads).toBe(1);
    expect(summaries.result.find(r=>r.name===sector)?.dayPct).toBe(.2);
  });
  it('caps evidence at 180 verified candidates, two dated headlines and four database reads',async()=>{
    const {result:evidence,reads}=await countReads(()=>loadBasketEvidence('US'));
    expect(reads).toBe(4);
    expect(evidence).toHaveLength(180);
    expect(evidence.some(a=>a.symbol===symbols[4])).toBe(false);
    expect(evidence.some(a=>a.symbol===us.at(-1))).toBe(false);
    const first=evidence.find(a=>a.symbol===symbols[5]);
    expect(first?.news.map(n=>n.title)).toEqual(['Headline 1','Headline 2']);
    expect(first?.fundamentals).toBeNull();
    expect(first?.price).toBeNull();
  });
  it('keeps NAV, listing, details and technical read counts independent of constituent count',async()=>{
    for(const members of [[symbols[0]],symbols]) {
      const basket=theme(members),custom={[prefix]:basket};
      const nav=await countReads(()=>getThemeNav(prefix,30,custom));
      expect(nav.reads).toBe(1);
      expect(nav.result.nav).toEqual([100,125]);
      expect(nav.result.coverage_weight).toBeCloseTo(1/members.length);
      const listing=await countReads(()=>listThemes(custom,run));
      expect(listing.reads).toBe(1);
      expect(listing.result.mine[0].ret1m).toBe(.25);
      const detail=await countReads(()=>getThemeDetail(prefix,custom));
      expect(detail.reads).toBe(8);
      expect(detail.result.ret1m).toBe(.25);
      const signals=await countReads(()=>getThemeSignals(prefix,custom));
      expect(signals.reads).toBe(2);
      expect(signals.result.observations[0]).toMatchObject({sample_size:2,rsi:null});
    }
  });
});
