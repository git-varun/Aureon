import {afterEach,describe,it,expect,vi} from 'vitest';
vi.mock('../ai/providers/claudeQueue',()=>({aiProviderStatus:async()=>({provider:'gemini_groq',worker_connected:false})}));
vi.mock('./scheduleHealth',()=>({checkScheduledJobsHealth:async()=> 'healthy'}));
vi.mock('../jobs/queues',()=>({quotesQueue:{getWorkers:async()=>[{}]},watchlistAlertsQueue:{getWorkers:async()=>[{}]}}));
import {prisma} from '../../prisma';
import {getAggregateHealth} from './monitoring';
afterEach(()=>vi.restoreAllMocks());
describe('optional worker health',()=>{
 it('keeps a non-CLI provider without an unnecessary worker healthy',async()=>{
  vi.spyOn(prisma,'$queryRaw').mockResolvedValue([{value:1}]);vi.spyOn(prisma.provider,'findMany').mockResolvedValue([]);
  expect(await getAggregateHealth()).toMatchObject({status:'UP',dependencies:{ai_worker:'not required'}});
 });
});
