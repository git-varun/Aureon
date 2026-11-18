import {useQuery} from '@tanstack/react-query';
import {apiService} from '@/api/apiService';
export default function StatementReviewHistory({portfolioId,runId}) {
 const query=useQuery({queryKey:['portfolio',portfolioId,'statement-review',runId],queryFn:()=>apiService.getStatementReview(portfolioId,runId)});
 if(query.isPending)return <p role="status">Loading saved statement review…</p>;
 if(query.error)return <p role="alert">{query.error.message} <button onClick={()=>query.refetch()}>Retry review</button></p>;
 const {manifest,pages}=query.data;
 return <section style={{padding:18}}><h4>Saved source review</h4><p className="research-note">{manifest.rows_extracted} rows extracted · {manifest.rows_retained_for_review} retained for reconciliation. Source records below remain available even when a price or transaction type is missing.</p>{pages.map(page=><details className="research-details" key={page.page}><summary>Page {page.page} · {page.rows.length} source rows</summary>{page.rows.map((row,index)=><p className="research-note" key={index}><strong>{row.asset_name||row.isin||row.record_type}</strong> · {row.date||'Date missing'} · {row.action||row.record_type} · Quantity {row.quantity??'not supplied'} · Price {row.unit_price??'not supplied'}<br/>{row.import_issue||'Priced trade eligible for audit history'}</p>)}<details><summary>Source transcription</summary><pre style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere',maxHeight:360,overflow:'auto'}}>{page.text}</pre></details></details>)}</section>;
}
