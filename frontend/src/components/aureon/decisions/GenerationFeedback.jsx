import {Link} from 'react-router-dom';
import {useHistoryBackfill} from '@/hooks/useHistoryBackfill';
function CoverageRow({item}) {
 const history=useHistoryBackfill(item.symbol);
 return <li style={{marginBottom:10}}><strong>{item.name||item.symbol}</strong><span className="research-note"> · {item.symbol}</span><p className="research-note" style={{margin:'3px 0'}}>{item.reason}</p>{item.code==='history_missing'&&<button className="du3-cta ghost" disabled={history.pending} onClick={history.start}>{history.pending?'Updating history…':'Update price history'}</button>} {history.result&&<span className="research-note">{history.result.daily_observations} daily closes available.</span>} <Link to={`/assets/${encodeURIComponent(item.symbol)}`}>Open asset analysis</Link></li>;
}
export default function GenerationFeedback({result}) {
 if(!result)return null;
 if(result.error)return <p role="alert">{result.error}</p>;
 const skipped=result.skipped||[],tracked=result.tracked||[],technical=result.technical_only||[];
 return <section aria-label="Assessment coverage" style={{marginTop:14}}>
  <p role="status">{result.count} assessments · {Math.max(0,result.count-(result.limited_count??0))} fully covered · {result.limited_count??0} provisional · {result.signals_count??0} technical signals · {skipped.length} need data</p>
  <p className="research-note">Rule-based assessments use available observations. Provisional items have missing context; asset AI analysis and Briefings remain available.</p>
  {skipped.length>0&&<details className="research-details"><summary>Data needs attention ({skipped.length})</summary><ul style={{maxHeight:320,overflow:'auto',paddingLeft:20}}>{skipped.map(item=><CoverageRow item={item} key={item.symbol}/>)}</ul></details>}
  {technical.length>0&&<details className="research-details"><summary>Technical signals only ({technical.length})</summary><ul>{technical.map(item=><li key={item.symbol}>{item.name||item.symbol}: {item.reason}</li>)}</ul></details>}
  {tracked.length>0&&<details className="research-details"><summary>Portfolio tracking ({tracked.length})</summary><ul>{tracked.map(item=><li key={item.symbol}>{item.name||item.symbol}: {item.reason}</li>)}</ul></details>}
 </section>;
}
