import React from 'react';
import {useQuery} from '@tanstack/react-query';
import {apiService} from '@/api/apiService';
export default function DecisionHistoryTab(){
 const q=useQuery({queryKey:['decision-history'],queryFn:apiService.getDecisionHistory,refetchInterval:15000});
 if(q.isPending)return <p>Loading history…</p>;
 if(q.error)return <div role="alert">{q.error.message}<button onClick={()=>q.refetch()}>Retry</button></div>;
 return <section className="layer-1" style={{padding:24}}><h2>Decision & AI History</h2><p>Recorded research and recommendation events across all portfolios.</p>{!q.data.length?<p>No recorded activity. Run an analysis, briefing or recommendation generation to begin.</p>:q.data.map(e=><article key={`${e.kind}-${e.id}`} style={{padding:'12px 0',borderBottom:'1px solid #333'}}><strong>{e.label}</strong> · {e.status} · {new Date(e.created_at).toLocaleString()}{e.summary&&<p>{e.summary}</p>}</article>)}</section>;
}
