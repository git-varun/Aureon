import {prisma} from '../prisma';
import {refreshMarket} from '../lib/market/market';
import {wrapJobExecution,skipIfDisabled} from '../lib/jobs/wrapJobExecution';
export async function refreshMarketDataTask(logId: number|null = null) {
  if(await skipIfDisabled('refresh_market_data',logId))return;
  const id=logId ?? (await prisma.jobLog.create({data:{jobName:'refresh_market_data',status:'RUNNING'}})).id;
  await wrapJobExecution('refresh_market_data',id,()=>refreshMarket(id));
}
