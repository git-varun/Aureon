import {useEffect,useRef} from 'react';
import {useMutation,useQuery,useQueryClient} from '@tanstack/react-query';
import {toast} from 'react-hot-toast';
import {apiService} from '@/api/apiService';
export function useHistoryBackfill(symbol) {
 const client=useQueryClient(),notified=useRef(null);
 const mutation=useMutation({mutationFn:async()=>{
  const response=await apiService.triggerBackfill(symbol);
  if(!response.task_id)throw new Error('Price-history job was not queued. Retry from the asset page.');
  return response;
 },onError:error=>toast.error(error.message)});
 const taskId=mutation.data?.task_id;
 const query=useQuery({queryKey:['history-job',symbol,taskId],queryFn:()=>apiService.getBackfillStatus(symbol,taskId),enabled:!!taskId,retry:1,refetchInterval:q=>['SUCCESS','FAILED','SKIPPED'].includes(q.state.data?.status)?false:2000});
 const status=query.data?.status;
 useEffect(()=>{
  if(!taskId||notified.current===taskId)return;
  if(query.error){notified.current=taskId;toast.error('Could not read history progress. Check Run History or retry.');return;}
  if(status==='FAILED'||status==='SKIPPED'){notified.current=taskId;toast.error(query.data.error||'History could not be updated.');}
  if(status==='SUCCESS') {
   notified.current=taskId;
   const result=query.data.result;
   toast.success(`${result.daily_observations} daily observations available${result.signal_ready?' · indicators ready':` · RSI needs ${result.required_daily_closes} closes with movement`}`);
   client.invalidateQueries({queryKey:['assets-batch']});client.invalidateQueries({queryKey:['asset-chart',symbol]});client.invalidateQueries({queryKey:['portfolio']});client.invalidateQueries({queryKey:['recommendations']});
  }
 },[taskId,status,query.data,query.error,client,symbol]);
 return {start:()=>mutation.mutate(),taskId,status,result:query.data?.result,error:mutation.error||query.error,pending:mutation.isPending||!!(taskId&&!query.error&&!['SUCCESS','FAILED','SKIPPED'].includes(status))};
}
