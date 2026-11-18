import {randomUUID} from 'node:crypto';
import { describe, it, expect } from "vitest";
import { normalizeNewsTitle } from "./news";

describe("normalizeNewsTitle", () => {
  it("matches the same story re-syndicated under a different vendor URL", () => {
    // Real audit pair: Finnhub id 220 / Yahoo id 224, byte-identical headline.
    const finnhub = "FSS or TSLA: Which Is the Better Value Stock Right Now?";
    const yahoo = "FSS or TSLA: Which Is the Better Value Stock Right Now?";
    expect(normalizeNewsTitle(finnhub)).toBe(normalizeNewsTitle(yahoo));
  });

  it("is insensitive to case, punctuation and whitespace differences", () => {
    expect(normalizeNewsTitle("Apple’s New CEO — Day 1")).toBe(normalizeNewsTitle("apples new ceo day 1"));
  });

  it("does NOT collapse two genuinely different headlines for the same symbol", () => {
    expect(normalizeNewsTitle("Tesla stock jumps 5% on delivery beat")).not.toBe(
      normalizeNewsTitle("Tesla recalls 200,000 vehicles over software bug"),
    );
  });
});

import {prisma} from '../../prisma';
import {getRecentNews,fetchAndStore,linkNewsAssets} from './news';
import {vi} from 'vitest';
import * as yahoo from '../marketProviders/yahoo';
import * as finnhub from '../marketProviders/finnhub';

it('associates a shared URL with each provider-confirmed exact ticker',async()=>{
 const url=`https://example.test/shared-${Date.now()}`;
 const asset=await prisma.asset.create({data:{id:randomUUID(),symbol:'NEWSFIXTURE.NS',name:'Fixture',assetClass:'equity',createdAt:new Date(),updatedAt:new Date()}});
 const partial=await prisma.asset.create({data:{id:randomUUID(),symbol:'FIXTURE.NS',name:'Other fixture',assetClass:'equity',createdAt:new Date(),updatedAt:new Date()}});
 const row=await prisma.news.create({data:{title:'Shared fixture headline',url,source:'fixture',symbols:'OTHER.NS',published_at:new Date()}});
 const y=vi.mocked(yahoo.getNews).mockResolvedValue([{provider:'yahoo',title:row.title,url,publishedAt:new Date()}]);
 const f=vi.mocked(finnhub.getNews).mockResolvedValue([]);
 try{
  await fetchAndStore('NEWSFIXTURE.NS');
  expect((await getRecentNews('NEWSFIXTURE.NS')).some(n=>n.id===row.id)).toBe(true);
  expect((await getRecentNews('FIXTURE.NS')).some(n=>n.id===row.id)).toBe(false);
  expect(await prisma.news_assets.count({where:{news_id:row.id,asset_id:asset.id}})).toBe(1);
  await linkNewsAssets('FIXTURE.NS');
  expect(await prisma.news_assets.count({where:{news_id:row.id,asset_id:partial.id}})).toBe(0);
 }finally{y.mockRestore();f.mockRestore();await prisma.news_assets.deleteMany({where:{news_id:row.id}});await prisma.news.delete({where:{id:row.id}});await prisma.asset.deleteMany({where:{id:{in:[asset.id,partial.id]}}});}
});

vi.mock('../marketProviders/yahoo',()=>({getNews:vi.fn()}));
vi.mock('../marketProviders/finnhub',()=>({getNews:vi.fn()}));
