import {v5 as uuidv5} from 'uuid';
import {prisma} from '../../prisma';
import {SEED_UNIVERSES} from './seedUniverses';
import {inferExchangeRegion} from '../currency';
/** Existing curated research universes, not a complete exchange directory. */
export function regionalCatalog() {
 return [...new Set([...SEED_UNIVERSES.europe_stoxx100,...SEED_UNIVERSES.japan_topix100,...SEED_UNIVERSES.hongkong_hsi])].map(symbol=>({symbol,name:symbol,assetClass:'equity',metadata:{...inferExchangeRegion(symbol),catalog_source:'curated_regional_universe'}}));
}
export async function ensureRegionalCatalog(){
 const now=new Date();
 return prisma.asset.createMany({data:regionalCatalog().map(a=>({...a,id:uuidv5(a.symbol,uuidv5.DNS),isTracked:false,createdAt:now,updatedAt:now})),skipDuplicates:true});
}
