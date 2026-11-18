import {useState} from 'react';
import {useQueryClient} from '@tanstack/react-query';
import {usePortfolio} from '@/contexts/PortfolioContext';
import {apiService} from '@/api/apiService';

const LIMIT=10*1024*1024;
export default function RetirementStatementImport({source}) {
    const {activePortfolioId}=usePortfolio();
    const cache=useQueryClient();
    const [items,setItems]=useState([]);
    const [password,setPassword]=useState('');
    const [busy,setBusy]=useState(false);
    const [error,setError]=useState('');
    const label=source.toUpperCase();
    const update=(id,change)=>setItems(old=>old.map(item=>item.id===id?{...item,...change}:item));
    const choose=files=>{
        const incoming=Array.from(files || []);
        if(incoming.some(file=>file.size>LIMIT)){setError('Each statement must be 10 MB or smaller.');return;}
        if(items.length+incoming.length>30){setError('Select up to 30 statements per batch.');return;}
        setError('');
        setItems(old=>[...new Map([...old,...incoming.map(file=>({id:`${file.name}-${file.size}-${file.lastModified}`,file}))].map(item=>[item.id,item])).values()]);
    };
    const call=(item,preview)=>source==='nps'
        ? apiService.importNPS(activePortfolioId,item.file,password||null,preview)
        : apiService.importEPF(activePortfolioId,item.file,password||null,preview);
    const preview=async()=>{
        setBusy(true);setError('');
        for(const item of items) {
            if(item.result)continue;
            update(item.id,{status:'Reading…',error:null});
            try{update(item.id,{preview:await call(item,true),status:'Ready to review'});}
            catch(e){update(item.id,{preview:null,status:'Needs attention',error:e.message?.includes('PDF_PASSWORD')?'Enter the correct PDF password, then preview again.':e.message||'Could not read statement'});}
        }
        setBusy(false);
    };
    const commit=async()=>{
        setBusy(true);setError('');
        const ordered=items.filter(item=>!item.result).sort((a,b)=>(a.preview.observation_dates[0]||'').localeCompare(b.preview.observation_dates[0]||''));
        for(const item of ordered) {
            update(item.id,{status:'Importing…',error:null});
            try{update(item.id,{result:await call(item,false),status:'Imported'});}
            catch(e){update(item.id,{status:'Import failed',error:e.message||'Import failed'});}
        }
        await cache.invalidateQueries({queryKey:['portfolio',activePortfolioId]});
        setBusy(false);
    };
    const ready=items.length>0 && items.every(item=>item.preview) && items.some(item=>!item.result);
    const newKeys=new Set(items.flatMap(item=>item.preview?.transaction_keys?.filter(row=>!row.duplicate).map(row=>row.key)||[]));
    return <section aria-label={`${label} statement history`}>
        <h3>{label} statement history</h3>
        <p className="research-note">Add previous financial years and your latest statement together. Preview first; importing adds missing records, skips duplicates and preserves newer account balances.</p>
        <p className="research-note">{source==='nps'?'Use scheme-wise NPS transaction statements (CSV preferred, Excel or readable PDF).':'Use detailed EPFO passbooks for every member ID and financial year. EPS pension contributions remain separate from EPF balances.'}</p>
        <label className="research-details" style={{display:'block'}}>
            <strong>Select one or more {label} statements</strong>
            <input aria-label={`Select ${label} statements`} type="file" multiple disabled={busy} accept={source==='nps'?'.csv,.xlsx,.pdf':'.pdf'} onChange={e=>{choose(e.target.files);e.target.value='';}} style={{display:'block',marginTop:12,maxWidth:'100%'}}/>
            <span className="research-note">Up to 30 files · 10 MB each</span>
        </label>
        <label className="research-note">PDF password, if required <input aria-label={`${label} PDF password`} className="research-field" type="password" autoComplete="off" value={password} disabled={busy} onChange={e=>setPassword(e.target.value)}/></label>
        {error&&<p role="alert">{error}</p>}
        {!!items.length&&<div className="research-table-wrap" style={{marginTop:16}}><table className="research-table"><thead><tr><th>Statement</th><th>History dates</th><th>Rows</th><th>Status</th><th/></tr></thead><tbody>{items.map(item=><tr key={item.id}>
            <td style={{overflowWrap:'anywhere'}}>{item.file.name}{item.preview&&<p className="research-note">Balance observed: {item.preview.observation_dates.join(', ')||'Not supplied'} · Checks: {item.preview.summary?.reconciliation?.status||'Not available'}</p>}</td>
            <td>{item.preview ? `${item.preview.first_date||'No transaction rows'}${item.preview.last_date?' → '+item.preview.last_date:''}`:'Preview required'}</td>
            <td>{item.result?`${item.result.transactions_committed} added · ${item.result.transactions_skipped} duplicates · ${item.result.older_snapshots_skipped} older balances preserved${item.result.transferred_accounts_closed?` · ${item.result.transferred_accounts_closed} transferred accounts closed`:""}`:item.preview?`${item.preview.transactions_parsed} read · ${item.preview.transactions_skipped} already saved`:'—'}</td>
            <td><span role="status">{item.status||'Selected'}</span>{item.error&&<p role="alert" style={{maxWidth:320}}>{item.error}</p>}{item.preview?.warnings?.length>0&&<details><summary>Statement notes</summary>{item.preview.warnings.map((note,index)=><p key={index} className="research-note">{note}</p>)}</details>}</td>
            <td><button className="du3-cta ghost" disabled={busy} aria-label={`Remove ${item.file.name}`} onClick={()=>setItems(old=>old.filter(row=>row.id!==item.id))}>Remove</button></td>
        </tr>)}</tbody></table></div>}
        {!!items.length&&<p className="research-note">{items.length} files selected · {newKeys.size} distinct new transaction rows in the preview. Overlapping files are checked again on import. Uploaded dates show coverage, not proof that every month is complete.</p>}
        <div className="research-toolbar"><button disabled={busy||!items.length} onClick={preview}>{busy?'Processing statements…':'Preview statements'}</button><button disabled={busy||!ready} onClick={commit}>Import reviewed history</button></div>
        <details className="research-details"><summary>Where to download statements</summary>{source==='nps'?<p className="research-note">Sign in to your CRA account, open Transaction Statement and select each financial year and Tier. Download the detailed CSV using the Excel/export option, including the current financial year. <a href="https://www.npscra.proteantech.in/subscribers-corner-knowledge-centre.php" target="_blank" rel="noreferrer">Protean CRA guidance</a></p>:<p className="research-note">Sign in to the EPFO Passbook portal using your UAN. Select each member ID, choose each available year, and download the detailed passbook PDF. Include previous employers and the latest year; a balance screenshot does not contain transaction history. <a href="https://passbook.epfindia.gov.in/" target="_blank" rel="noreferrer">EPFO Passbook portal</a></p>}</details>
    </section>;
}
