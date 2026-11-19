import React from 'react';
import {useQuery} from '@tanstack/react-query';
import {apiService} from '@/api/apiService';
export default function AccuracyTab() {
 const q = useQuery({queryKey:['decision-metrics'],queryFn:apiService.getDecisionMetrics});
 if(q.isPending) return <p>Loading historical accuracy…</p>;
 if(q.error) return <div role="alert">{q.error.message}<button onClick={()=>q.refetch()}>Retry</button></div>;
 if(!q.data.rows?.length) return <section className="layer-1" style={{padding:24}}><h2>Historical Accuracy</h2><p>No recorded recommendations to evaluate. Accuracy will appear as recommendations and dated prices accumulate.</p></section>;
 if(!q.data.accuracy?.some(window=>window.samples > 0)) return <section className="layer-1" style={{padding:24}}><h2>Historical Accuracy</h2><p>Saved recommendations exist, but no directional outcomes have been evaluated yet. Accuracy will appear once eligible recommendations have sufficient dated prices.</p></section>;
 return <section className="layer-1" style={{padding:24}}><h2>Historical Accuracy</h2><p>{q.data.scope}</p><table style={{width:'100%',textAlign:'left'}}><thead><tr><th>Window</th><th>Directional hit rate</th><th>Evaluated</th><th>Pending</th><th>Missing prices</th></tr></thead><tbody>{q.data.accuracy.map(a=><tr key={a.days}><td>{a.days} days</td><td>{a.hit_rate==null?'Awaiting evaluated decisions':`${(a.hit_rate*100).toFixed(1)}%`}</td><td>{a.samples}</td><td>{a.pending}</td><td>{a.missing_prices}</td></tr>)}</tbody></table><p>{q.data.methodology}</p>{q.data.legacy_excluded>0&&<p>{q.data.legacy_excluded} legacy records excluded because their past actions were mutable.</p>}</section>;
}
