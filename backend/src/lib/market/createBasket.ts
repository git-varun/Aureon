import {randomUUID} from 'node:crypto';
import * as z from 'zod';
import {prisma} from '../../prisma';
import {resolveAssetIdentities} from './assetIdentity';
import {NotFoundError,RequestValidationError} from '../errors';

const inputSchema=z.object({name:z.string().trim().min(1).max(80),description:z.string().max(2000).optional(),source_id:z.string().max(40).optional(),weights:z.record(z.string().min(1).max(40),z.number().finite().positive())}).strict();
/** Save an explicitly reviewed research basket atomically; no trades or AI calls. */
export async function validateResearchBasket(input:unknown){
 const checked=inputSchema.safeParse(input);
 if(!checked.success)throw new RequestValidationError('Enter a name and positive weights for catalog symbols up to 40 characters.');
 const value=checked.data,entries=Object.entries(value.weights);
 if(!entries.length||entries.length>100||Math.abs(entries.reduce((sum,[,weight])=>sum+weight,0)-1)>.00011)throw new RequestValidationError('Use 1–100 distinct assets with weights totaling 100%.');
 const identities=await resolveAssetIdentities(entries.map(([symbol])=>symbol));
 const weights=new Map<string,number>();
 for(const [raw,weight] of entries) {
   const asset=identities.get(raw)!;
   if(asset instanceof NotFoundError)throw new RequestValidationError('Every basket asset must exist in the catalog. Refresh the catalog or remove unknown symbols.');
   if(asset instanceof Error)throw asset;
   if(weights.has(asset.symbol))throw new RequestValidationError('Use distinct assets. Two basket entries identify the same catalog asset.');
   weights.set(asset.symbol,weight);
 }
 return {...value,weights:Object.fromEntries(weights)};
}
export async function createResearchBasket(input:unknown,userId:string){
 const value=await validateResearchBasket(input),entries=Object.entries(value.weights);
 const id='custom-'+randomUUID().replaceAll('-','').slice(0,16),now=new Date();
 await prisma.$transaction(async tx=>{
  await tx.market_themes.create({data:{id:randomUUID(),theme_id:id,name:value.name,desc:value.description || '',symbols:entries.map(([symbol])=>symbol),ret1m:0,owner_id:userId,forked_from:value.source_id??null,inception_date:now.toISOString().slice(0,10),is_public:false,created_at:now,updated_at:now}});
  for(const [symbol,weight] of entries)await tx.theme_weights.create({data:{id:randomUUID(),theme_id:id,symbol,weight,effective_date:now.toISOString().slice(0,10),created_at:now}});
 });
 // The legacy non-null DB cache starts at zero; it is not an observed return.
 return {id,name:value.name,symbols:entries.map(([symbol])=>symbol),weights:Object.fromEntries(entries),ret1m:null,disclosure:'Research basket saved. Performance requires dated constituent prices; no holding or trade was created.'};
}
