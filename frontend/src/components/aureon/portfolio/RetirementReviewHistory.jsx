import {useQuery} from '@tanstack/react-query';
import {apiService} from '@/api/apiService';
const inr=value=>new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR',maximumFractionDigits:2}).format(value);
export default function RetirementReviewHistory({portfolioId,runId}) {
 const query=useQuery({queryKey:['portfolio',portfolioId,'retirement-review',runId],queryFn:()=>apiService.getRetirementReview(portfolioId,runId)});
 if(query.isPending)return <p role="status">Loading saved reconciliation…</p>;
 if(query.error)return <p role="alert">{query.error.message} <button onClick={()=>query.refetch()}>Retry review</button></p>;
 const {source,statement,transferred_accounts_closed}=query.data;
 const summary=statement.summary;
 return <section style={{padding:18}}>
  <h4>Statement reconciliation · {source.toUpperCase()}</h4>
  <p className="research-note">Checks: {summary.reconciliation?.status||'Not available'} · Reported statement values below are historical observations. Portfolio totals use the latest balance and exclude covered member transfers.</p>
  {statement.holdings.map(h=><p className="research-note" key={h.symbol}><strong>{h.name}</strong> · {h.as_of_date?.slice(0,10)} · {inr(h.current_value??h.quantity*h.current_nav)}{source==='nps'?` · ${h.quantity} units × NAV ${h.current_nav}`:''}</p>)}
  {source==='epf'&&<p className="research-note">Employee EPF {inr(summary.employee_balance)} + employer EPF {inr(summary.employer_balance)}. EPS pension {inr(summary.pension_balance)} is recorded separately and excluded from EPF valuation. {transferred_accounts_closed>0?`${transferred_accounts_closed} transferred accounts closed in this reconciliation.`:""}</p>}
  {!!statement.transfers?.length&&<p className="research-note">{statement.transfers.length} transfer observations retained. Transfers are not additional contributions.</p>}
  <details className="research-details"><summary>Preserved source text and rows</summary><pre style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere',maxHeight:360,overflow:'auto'}}>{statement.source_pages?.join('\n\n')||statement.source_rows?.map(row=>row.join(' | ')).join('\n')||'No source transcription supplied.'}</pre></details>
 </section>;
}
