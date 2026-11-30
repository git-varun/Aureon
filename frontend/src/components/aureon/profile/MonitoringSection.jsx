import {useState} from 'react';
import {useQueries,useQuery} from '@tanstack/react-query';
import {apiService} from '@/api/apiService';
import './MonitoringSection.css';

const neutral=new Set(['empty','not required','disabled','not_applicable','configured','unknown','no_findings']);
function Status({value}){
    const text=value??'unknown';
    return <span className={`monitor-status ${text==='healthy'||text==='passed'?'ok':neutral.has(text)?'neutral':'warning'}`}>{text.replaceAll('_',' ')}</span>;
}
function ErrorReference({error}){return error?.requestId?<p className="monitor-note">Request ID: <code>{error.requestId}</code>{error.code?` · ${error.code}`:''}</p>:null;}
function Section({title,query,children}){
    return <section className="monitor-panel" aria-label={title}><h3>{title}</h3>
        {query.isPending?<p>Loading…</p>:query.isError?<div role="alert"><p>{title} unavailable. Other sections remain available.</p><ErrorReference error={query.error}/><button className="du3-cta ghost" onClick={()=>query.refetch()}>Retry {title.toLowerCase()}</button></div>:children(query.data)}
    </section>;
}
function Reconciliation({data}) {
    const metrics = data.verification_metrics;
    return <>
        <Status value={data.status}/><p>{data.message}</p>
        {metrics && data.status !== 'empty' && <>
            <p>Transactions {metrics.transaction_count} · Positions {metrics.position_count} · Imports {metrics.import_count}</p>
            <p className="monitor-note">Quantity groups checked · {metrics.quantity_groups_checked}<br/>
                Positions with a comparable quantity basis · {metrics.positions_with_quantity_basis} of {metrics.position_count}</p>
        </>}
        {data.findings?.length > 0 && <div className="monitor-events">{data.findings.map(finding =>
            <details key={finding.code}><summary>{finding.label} ({finding.count})</summary>
                <p>{finding.reason}</p>
                <small>Sample record IDs</small>{finding.sample_ids.map(id => <p key={id}><code>{id}</code></p>)}
            </details>
        )}</div>}
        <p className="monitor-note">Checks cover asset identity, source evidence, possible duplicates, valuation inputs and comparable quantities across all portfolios. Verifying actual account balances requires dated broker or statement evidence.</p>
    </>;
}
const time=value=>value?new Date(value).toLocaleString():'Unknown time';
export default function MonitoringSection(){
    const [through,setThrough]=useState(()=>new Date().toISOString());
    const [offset,setOffset]=useState(0),[filters,setFilters]=useState({status:'',task:'',action:''}),[draft,setDraft]=useState(filters);
    const {status,task,action}=filters;
    const queries=useQueries({queries:[
        {queryKey:['monitoring','dependencies'],queryFn:apiService.getMonitoringDependencies},
        {queryKey:['monitoring','providers'],queryFn:apiService.getMonitoringProviders},
        {queryKey:['monitoring','failures'],queryFn:()=>apiService.getFailedIngestions(20)},
        {queryKey:['monitoring','transactions'],queryFn:apiService.getTransactionIntegrity},
        {queryKey:['monitoring','quotes'],queryFn:apiService.getPositionQuoteIntegrity},
        {queryKey:['monitoring','api-activity'],queryFn:apiService.getApiActivity},
    ].map(q=>({...q,retry:false}))});
    const events=useQuery({queryKey:['monitoring','events',offset,status,task,action,through],queryFn:()=>apiService.getObservability({limit:20,offset,until:through,...(status?{status}:{}),...(task?{task_name:task}:{}),...(action?{action}: {})}),retry:false});
    const applyFilters=e=>{e.preventDefault();setFilters({status:draft.status,task:draft.task.trim(),action:draft.action.trim()});setOffset(0);setThrough(new Date().toISOString());};
    const refresh=()=>{queries.forEach(q=>q.refetch());setOffset(0);setThrough(new Date().toISOString());};
    return <section className="layer-1 monitoring-section">
        <header className="monitor-heading"><div><h2>Monitoring</h2><p>Dependency checks, recent API requests and saved execution history.</p></div><button className="du3-cta ghost" onClick={refresh} disabled={[...queries,events].some(q=>q.isFetching)}>Refresh</button></header>
        <div className="monitor-grid">
            <Section title="Dependencies" query={queries[0]}>{data=>Object.entries(data).map(([key,value])=><div className="monitor-row" key={key}><span>{key.replaceAll('_',' ')}</span><Status value={value}/></div>)}</Section>
            <Section title="Providers" query={queries[1]}>{data=><><p className="monitor-note">Recorded quote-provider state, not a fresh connection test. <a href="#provider-list">Manage connections</a>.</p>{data.length?data.map(p=><div className="monitor-row" key={p.provider_name}><span>{p.provider_name}</span><Status value={p.status}/></div>):<p>No quote-provider health records. Configure connections in Settings.</p>}</>}</Section>
            <Section title="Account reconciliation" query={queries[3]}>{data=><Reconciliation data={data}/>}</Section>
            <Section title="Position quote coverage" query={queries[4]}>{data=><><Status value={data.status}/><p>{data.message}</p></>}</Section>
        </div>
        <Section title="Recent API requests" query={queries[5]}>{data=><>
            <p className="monitor-note">Latest {data.retained} of up to {data.capacity} requests since this API process started ({time(data.capture_started_at)}). This sample resets on restart. Bodies, query values and credentials are excluded.</p>
            <p>{data.summary.failed} server failures · {data.summary.rejected} rejected · {data.summary.aborted} interrupted in this sample</p>
            {!data.events.length?<p>No requests captured yet.</p>:<div className="monitor-scroll"><table><thead><tr><th>Time</th><th>Request</th><th>Status</th><th>Duration</th><th>Request ID</th></tr></thead><tbody>{data.events.map(e=><tr key={e.request_id+e.timestamp}><td>{time(e.timestamp)}</td><td>{e.method} {e.route}</td><td>{e.aborted?'Interrupted':e.status}</td><td>{e.duration_ms} ms</td><td><code>{e.request_id}</code></td></tr>)}</tbody></table></div>}
        </>}</Section>
        <section className="monitor-panel" aria-label="Execution and audit history"><h3>Execution and audit history</h3><p className="monitor-note">Saved jobs, task runs and audit actions through {time(through)}. Refresh to include new events. API requests appear separately above. Filters combine; an action filter returns audit actions only.</p>
            <form className="monitor-filters" onSubmit={applyFilters}><label>Status<select value={draft.status} onChange={e=>setDraft({...draft,status:e.target.value})}><option value="">All statuses</option>{['PENDING','RUNNING','SUCCESS','FAILED','PARTIAL','SKIPPED'].map(s=><option key={s}>{s}</option>)}</select></label><label>Exact job / task name<input value={draft.task} onChange={e=>setDraft({...draft,task:e.target.value})} placeholder="e.g. refresh_prices"/></label><label>Exact audit action<input value={draft.action} onChange={e=>setDraft({...draft,action:e.target.value})} placeholder="e.g. update_provider"/></label><button className="du3-cta ghost" type="submit">Apply filters</button></form>
            {events.isPending?<p>Loading events…</p>:events.isError?<div role="alert"><p>Event history unavailable.</p><ErrorReference error={events.error}/><button className="du3-cta ghost" onClick={()=>events.refetch()}>Retry event history</button></div>:!events.data.events.length?<p>No saved events match these filters.</p>:<div className="monitor-events">{events.data.events.map(e=><details key={e.source+e.event_id}><summary><span>{e.summary}</span><small>{time(e.timestamp)} · {e.source.replaceAll('_',' ')}</small></summary><dl>{Object.entries(e.detail).filter(([key,value])=>['error_code','status','duration_ms','task_id','job_name','task_name','started_at','ended_at','action','entity_type'].includes(key)&&value!==null).map(([key,value])=><div key={key}><dt>{key.replaceAll('_',' ')}</dt><dd>{String(value)}</dd></div>)}</dl></details>)}</div>}
            <div className="monitor-pagination"><button className="du3-cta ghost" disabled={!offset||events.isFetching} onClick={()=>setOffset(n=>Math.max(0,n-20))}>Previous events</button><span>Page {Math.floor(offset/20)+1}</span><button className="du3-cta ghost" disabled={events.isError||!events.data?.pagination?.has_more||events.isFetching} onClick={()=>setOffset(n=>n+20)}>Next events</button></div>
        </section>
        <Section title="Recent failed ingestions" query={queries[2]}>{data=>data.length?<div className="monitor-events">{data.map(f=><div key={f.id}><strong>{f.provider}</strong><small>{time(f.created_at)} · {f.attempts} attempts{f.is_exhausted?' · exhausted':''}</small><p>Ingestion failed. Use the provider connection and job logs to investigate.</p></div>)}</div>:<p>No saved ingestion failures.</p>}</Section>
    </section>;
}
