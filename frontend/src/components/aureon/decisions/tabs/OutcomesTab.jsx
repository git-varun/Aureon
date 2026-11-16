import React from 'react';
import {useQuery} from '@tanstack/react-query';
import {apiService} from '@/api/apiService';
export default function OutcomesTab() {
 const q=useQuery({queryKey:['decision-metrics'],queryFn:apiService.getDecisionMetrics});
 if(q.isPending)return <p>Loading outcomes…</p>;
 if(q.error)return <div role="alert">{q.error.message}<button onClick={()=>q.refetch()}>Retry</button></div>;
 return <section className="layer-1" style={{padding:24}}><h2>Decision Outcomes</h2><p>{q.data.scope}. Hypothetical asset returns; no execution or realized profit implied.</p>{!q.data.rows.length?<p>No recorded recommendations. Generate recommendations for held assets first; future windows fill as dated prices accumulate.</p>:<table style={{width:'100%',textAlign:'left'}}><thead><tr><th>Asset</th><th>Decision</th><th>Recorded</th><th>30d</th><th>90d</th><th>180d</th></tr></thead><tbody>{q.data.rows.map(r=><tr key={r.id}><td>{r.symbol}</td><td>{r.action}</td><td>{r.created_at?new Date(r.created_at).toLocaleDateString():'—'}</td>{[30,90,180].map(d=><td key={d}>{r.windows[d].asset_return==null?r.windows[d].status.replaceAll('_',' '):`${(r.windows[d].asset_return*100).toFixed(2)}%`}</td>)}</tr>)}</tbody></table>}</section>;
}
