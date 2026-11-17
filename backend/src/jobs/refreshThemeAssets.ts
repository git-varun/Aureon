import {prisma} from '../prisma';
import {refreshAssetData} from '../lib/market/refreshAssetData';
import {getCustomThemesForUser,resolveTheme} from '../lib/market/themes';
import {DEFAULT_USER_ID} from '../lib/users';
import {wrapJobExecution,skipIfDisabled} from '../lib/jobs/wrapJobExecution';
export async function refreshThemeAssetsTask(logId:number|null=null){
 if(!logId)throw new Error('Basket refresh requires its logged theme ID');
 if(await skipIfDisabled('refresh_theme_assets',logId))return;
 const log=await prisma.jobLog.findUnique({where:{id:logId}});
 const meta=log?.resultSummary as {theme_id?:string}|null;
 await wrapJobExecution('refresh_theme_assets',logId,async()=>{
  const theme=resolveTheme(meta?.theme_id || '',await getCustomThemesForUser(DEFAULT_USER_ID));
  if(!theme)throw new Error('Basket not found');
  const results=[];
  for(const symbol of theme.symbols){
   try{results.push(await refreshAssetData(symbol));}catch(e){results.push({symbol,error:e instanceof Error?e.message:String(e)});}
   await prisma.jobLog.update({where:{id:logId},data:{resultSummary:JSON.parse(JSON.stringify({theme_id:theme.id,total:theme.symbols.length,processed:results.length,results}))}});
  }
  return {theme_id:theme.id,total:theme.symbols.length,processed:results.length,results};
 });
}
