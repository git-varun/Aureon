import {describe,it,expect} from 'vitest';
import {parseUSMovers} from './usMovers';
describe('US provider mover snapshots',()=>{
 it('normalizes real percentage units and never puts losers in gainers',()=>{const body={finance:{result:[{quotes:[{symbol:'UP',regularMarketPrice:100,regularMarketChangePercent:5,regularMarketTime:Date.now()/1000},{symbol:'DOWN',regularMarketPrice:100,regularMarketChangePercent:-5,regularMarketTime:Date.now()/1000}]}]}};expect(parseUSMovers(body,'day_gainers')[0]?.day_change_basis).toMatchObject({interval:'provider_reported',prior_as_of:null,prior_source:null});expect(parseUSMovers(body,'day_gainers').map(r=>[r.sym,r.dayPct])).toEqual([['UP',0.05]]);expect(parseUSMovers(body,'day_losers').map(r=>r.sym)).toEqual(['DOWN']);});
 it('rejects missing or stale prices rather than inventing zero',()=>{expect(parseUSMovers({finance:{result:[{quotes:[{symbol:'OLD',regularMarketPrice:100,regularMarketChangePercent:5,regularMarketTime:1}]}]}},'day_gainers')).toEqual([]);});
});
