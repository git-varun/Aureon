import RetirementStatementImport from './RetirementStatementImport';
import React, { useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { ManualAssetModal } from './ManualAssetModal';
import { apiService } from '@/api/apiService';

export function PfImportCenter({ initialTab = 'csv' } = {}) {
  const queryClient = useQueryClient();
  const [tab, setTab]          = useState(initialTab);
  const [csvState, setCsvSt]   = useState('idle'); // idle | over | processing | done | error
  const [csvError, setCsvErr]  = useState('');
  const [csvResult, setCsvRes] = useState(null);
  const [csvBroker, setCsvBroker] = useState(''); // '' = auto-detect from column headers
  const [casFile, setCasFile]  = useState(null);
  const [casState, setCasSt]   = useState('idle'); // idle | processing | done | error | password
  const [casError, setCasErr]  = useState('');
  const [casResult, setCasRes] = useState(null);
  const [casPassword, setCasPw] = useState('');
  const [ocrPreview,setOcrPreview] = useState(null);
  const [ocrError,setOcrError] = useState('');
  const [ocrRunning,setOcrRunning] = useState(false);
  const [ocrResult,setOcrResult] = useState(null);
  const [ocrProgress,setOcrProgress] = useState('');
  const [ocrChecks,setOcrChecks] = useState(null);
  const [showManual, setShowM] = useState(null);
  const casInputRef = useRef(null);
  const TABS = [['csv','CSV Import'],['cas','CAS Import'],['nps','NPS Import'],['epf','EPF Import'],['manual','Manual Asset']];

  const MAX_IMPORT_BYTES = 10 * 1024 * 1024;

  // A 23-byte test file previously showed "0.0 KB" — toFixed(1) on bytes/1024
  // rounds anything under ~50 bytes to 0.0 regardless of its real size.
  const formatFileSize = (bytes) => {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  };

  const handleCsvFile = async (file) => {
    if (!file) return;
    if (file.size > MAX_IMPORT_BYTES) {
      setCsvErr(`File is ${(file.size / (1024 * 1024)).toFixed(1)}MB — max is 10MB`);
      setCsvSt('error');
      return;
    }
    setCsvSt('processing');
    setCsvErr('');
    try {
      const result = await apiService.importTransactions(null, file, csvBroker || null);
      setCsvRes(result);
      setCsvSt('done');
    } catch (err) {
      setCsvErr(err?.response?.data?.detail || err.message || 'Import failed');
      setCsvSt('error');
    }
  };

  // CSV had client-side size guidance (line above); CAS/NPS/EPF didn't — a
  // large CAS PDF used to upload fully before the backend rejected it.
  const casSelect = (f) => {
    if(ocrRunning || casState==='processing')return;
    if (f.size > MAX_IMPORT_BYTES) { setCasErr(`File is ${formatFileSize(f.size)} — max is 10MB`); setCasSt('error'); return; }
    setCasFile(f); setCasSt('idle');setCasErr('');setCasRes(null);setOcrPreview(null);setOcrError('');setOcrResult(null);
  };
  const handleCasImport = async () => {
    if (!casFile) return;
    setCasSt('processing');
    setCasErr('');
    try {
      const result = await apiService.importCAS(null, casFile, casPassword || null);
      setCasRes(result);
      setCasSt('done');
    } catch (err) {
      const msg = err?.response?.data?.detail || err.message || 'CAS import failed';
      if (msg === 'PDF_PASSWORD_REQUIRED' || msg === 'PDF_PASSWORD_INCORRECT') {
        setCasErr(msg === 'PDF_PASSWORD_INCORRECT' ? 'Incorrect password — try again.' : 'This PDF is password-protected. Enter the password to continue.');
        setCasSt('password');
      } else {
        setCasErr(msg);
        setCasSt('error');
      }
    }
  };

  const handleOcrPreview = async () => {
    if(!casFile || ocrRunning)return;
    setOcrRunning(true);setOcrError('');setOcrPreview(null);setOcrResult(null);setOcrChecks(null);
    let nextPage=1;
    const combined={pages:[],generation_ids:[],total_pages:0};
    try {
      do {
        setOcrProgress(`Reading source pages ${nextPage} onward with Claude CLI…`);
        const batch=await apiService.previewCasOCR(null,casFile,casPassword||null,nextPage);
        combined.pages.push(...batch.pages);combined.generation_ids.push(batch.generation_id);combined.total_pages=batch.total_pages;
        setOcrPreview({...combined,pages:[...combined.pages],generation_ids:[...combined.generation_ids]});
        nextPage=batch.next_page;
      } while(nextPage);
      setOcrChecks(await apiService.commitCasAIReview(null,combined.generation_ids,casFile.name,true));
      setOcrProgress('All source pages extracted. Review before adding history.');
    } catch(e) {
      const message=e.message || 'Statement extraction failed';
      setOcrError(message.includes('PDF_PASSWORD')?'Enter the correct CAS PDF password and retry.':message);
      setOcrProgress('Incomplete extraction. Retry resumes saved page batches.');
    } finally { setOcrRunning(false); }
  };
  const handleAiHistoryImport=async()=>{
    if(!ocrPreview || ocrRunning || ocrPreview.pages.length!==ocrPreview.total_pages)return;
    setOcrRunning(true);setOcrError('');
    try {
      setOcrResult(await apiService.commitCasAIReview(null,ocrPreview.generation_ids,casFile.name));
      await queryClient.invalidateQueries({queryKey:['portfolio']});
    } catch(e) {setOcrError(e.message || 'Could not store reviewed history');}
    finally {setOcrRunning(false);}
  };


  return (
    <>
      <div style={{ borderRadius:12, background:'rgba(255,255,255,0.02)', border:'1px solid rgba(255,255,255,0.06)', overflow:'hidden' }}>
        <div style={{ display:'flex', alignItems:'center', padding:'0 20px', borderBottom:'1px solid rgba(255,255,255,0.05)' }}>
          {TABS.map(([k,l]) => (
            <button disabled={ocrRunning || casState==='processing'} key={k} onClick={() => setTab(k)} style={{ padding:'13px 16px', background:'none', border:'none', cursor:'pointer', fontSize:13, color:tab===k?'var(--ink-00)':'var(--ink-40)', fontWeight:tab===k?600:400, borderBottom:`2px solid ${tab===k?'var(--aurum-500)':'transparent'}`, marginBottom:-1 }}>{l}</button>
          ))}
        </div>
        <div style={{ padding:'22px' }}>
          {tab === 'csv' && (
            <div style={{ display:'flex', flexDirection:'column', gap:16 }}>
              <p style={{ margin:0, fontSize:13, color:'var(--ink-30)', lineHeight:1.6, maxWidth:540 }}>
                Import trades and holdings from a broker-exported CSV or Excel file. Aureon normalises column names automatically across supported brokers.
              </p>
              <label style={{ display:'flex', alignItems:'center', gap:10, fontSize:12.5, color:'var(--ink-30)' }}>
                Source
                <select
                  value={csvBroker}
                  onChange={e => setCsvBroker(e.target.value)}
                  style={{ height:30, padding:'0 10px', borderRadius:6, background:'rgba(255,255,255,0.03)', border:'1px solid rgba(255,255,255,0.1)', color:'var(--ink-10)', fontSize:12.5 }}
                >
                  <option value="">Auto-detect from file</option>
                  <option value="zerodha">Zerodha</option>
                  <option value="groww">Groww (transactions)</option>
                  <option value="groww_mf">Groww (mutual funds)</option>
                  <option value="binance">Binance</option>
                </select>
                <span style={{ fontSize:11, color:'var(--ink-50)' }}>Tags every imported row with this broker — fixes misdetection and lets Data Gaps track this account's history.</span>
              </label>
              <div
                onDragOver={e => { e.preventDefault(); setCsvSt('over'); }}
                onDragLeave={() => setCsvSt(s => s === 'over' ? 'idle' : s)}
                onDrop={e => { e.preventDefault(); handleCsvFile(e.dataTransfer.files[0]); }}
                style={{ border:`2px dashed ${csvState==='over'?'var(--aurum-500)':csvState==='done'?'var(--sage-500)':csvState==='error'?'rgba(255,80,80,0.4)':'rgba(255,255,255,0.12)'}`, borderRadius:10, padding:'32px 20px', textAlign:'center', cursor:'pointer', background:csvState==='over'?'rgba(201,168,106,0.05)':csvState==='done'?'rgba(111,174,136,0.04)':'transparent', transition:'all 160ms' }}>
                {csvState === 'processing'
                  ? <div style={{ display:'inline-block', width:22, height:22, border:'2px solid rgba(201,168,106,0.2)', borderTopColor:'var(--aurum-500)', borderRadius:999, animation:'spin 0.8s linear infinite' }}/>
                  : csvState === 'done'
                    ? <><div style={{ fontSize:22, marginBottom:6, color:'var(--sage-500)' }}>✓</div><div style={{ fontSize:13, color:'var(--sage-500)', fontWeight:500 }}>Imported — {csvResult?.committed ?? 0} rows committed, {csvResult?.skipped ?? 0} skipped{csvResult?.errors?.length ? `, ${csvResult.errors.length} failed` : ''}</div>{csvResult?.warnings?.map((warning,index)=><p key={index} role="status" style={{fontSize:12,color:'var(--dusk-500)',marginTop:8}}>{warning}</p>)}{csvResult?.errors?.length > 0 && <div style={{ fontSize:11.5, color:'var(--ink-40)', marginTop:4 }}>{csvResult.errors.slice(0, 5).join('; ')}{csvResult.errors.length > 5 ? ` — and ${csvResult.errors.length - 5} more` : ''}</div>}</>
                    : csvState === 'error'
                      ? <><div style={{ fontSize:13, color:'rgba(255,80,80,0.9)', fontWeight:500, marginBottom:4 }}>Import failed</div><div style={{ fontSize:12, color:'var(--ink-40)' }}>{csvError}</div><button onClick={() => setCsvSt('idle')} style={{ marginTop:8, fontSize:11, color:'var(--aurum-300)', background:'none', border:'none', cursor:'pointer', textDecoration:'underline' }}>Try again</button></>
                      : <>
                          <div style={{ marginBottom:10, opacity:0.25 }}>
                            <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>
                          </div>
                          <div style={{ fontSize:13, color:'var(--ink-20)', marginBottom:6 }}>Drag &amp; drop your CSV or Excel file here</div>
                          <div style={{ fontSize:11.5, color:'var(--ink-50)' }}>or <label style={{ color:'var(--aurum-300)', cursor:'pointer', textDecoration:'underline' }}>browse<input type="file" accept=".csv,.xlsx,.xls" style={{ display:'none' }} onChange={e => handleCsvFile(e.target.files[0])}/></label></div>
                        </>
                }
              </div>
              <div style={{ display:'flex', alignItems:'center', gap:8, flexWrap:'wrap' }}>
                <span style={{ fontSize:11.5, color:'var(--ink-50)' }}>Supported:</span>
                {['Zerodha','Groww','Coinbase','IBKR','Aureon template'].map(b => (
                  <span key={b} style={{ padding:'2px 8px', borderRadius:4, border:'1px solid rgba(255,255,255,0.07)', fontSize:11.5, color:'var(--ink-40)' }}>{b}</span>
                ))}
                <span style={{ fontSize:11.5, color:'var(--ink-50)', marginLeft:'auto' }}>Max 10MB</span>
              </div>
            </div>
          )}
          {tab === 'cas' && (
            <div style={{ display:'flex', flexDirection:'column', gap:14 }}>
              <p style={{ margin:0, fontSize:13, color:'var(--ink-30)', lineHeight:1.6, maxWidth:540 }}>
                Upload a text-based CDSL CAS for supported holdings import. Image-based CAS files can be read with Claude CLI, then reviewed and added as audit history. Priced broker exports remain the source for quantities and cost-basis reconciliation.
              </p>
              <div
                onDragOver={e => e.preventDefault()}
                onDrop={e => { e.preventDefault(); const f = e.dataTransfer.files[0]; if (f) casSelect(f); }}
                onClick={() => casInputRef.current?.click()}
                style={{ border:'2px dashed rgba(255,255,255,0.12)', borderRadius:10, padding:'28px 20px', textAlign:'center', cursor:'pointer', background:'rgba(255,255,255,0.01)', transition:'all 160ms' }}>
                <input aria-label="Select CAS statement" disabled={ocrRunning} ref={casInputRef} type="file" accept=".pdf" style={{ display:'none' }} onChange={e => { const f = e.target.files[0]; if (f) casSelect(f); e.target.value = ''; }}/>
                {casFile
                  ? <><div style={{ fontSize:13, color:'var(--ink-20)', fontWeight:500, marginBottom:4 }}>{casFile.name}</div><div style={{ fontSize:11.5, color:'var(--ink-50)' }}>{formatFileSize(casFile.size)} — click to replace</div></>
                  : <><div style={{ fontSize:13, color:'var(--ink-20)', marginBottom:4 }}>Drag &amp; drop PDF or click to browse</div><div style={{ fontSize:11.5, color:'var(--ink-50)' }}>CDSL / NSDL CAS statement (.pdf) — max 10MB</div></>
                }
              </div>
              {casState === 'done' && <div style={{ fontSize:13, color:'var(--sage-500)', fontWeight:500 }}>✓ Imported — {casResult?.imported_holdings ?? 0} holdings processed</div>}
              {(casState === 'error' || casState === 'password') && <div style={{ fontSize:13, color:'rgba(255,80,80,0.9)' }}>{casError}</div>}
              {casFile && (
                <input
                  type="password"
                  data-initial-focus
                  aria-label="CAS PDF password" autoComplete="off" disabled={ocrRunning}
                  placeholder="CAS PDF password"
                  value={casPassword}
                  onChange={e => setCasPw(e.target.value)}
                  onKeyDown={e => { if (e.key === 'Enter' && casPassword) handleOcrPreview(); }}
                  style={{ padding:'10px 12px', borderRadius:8, border:'1px solid rgba(255,255,255,0.12)', background:'rgba(255,255,255,0.02)', color:'var(--ink-10)', fontSize:13 }}
                />
              )}
              <div style={{ display:'flex', gap:8 }}>
                <button
                  disabled={!casFile || ocrRunning || casState === 'processing' || (casState === 'password' && !casPassword)}
                  onClick={handleCasImport}
                  className="du3-cta"
                  style={{ flex:1, background:'rgba(201,168,106,0.14)', border:'1px solid rgba(201,168,106,0.35)', color:'var(--aurum-100)', opacity:(casFile && casState !== 'processing' && (casState !== 'password' || casPassword))?1:0.45 }}>
                  {casState === 'processing' ? 'Importing…' : casState === 'password' ? 'Unlock & import' : 'Import CAS statement'}
                </button>
                <button onClick={() => { setCasFile(null); setCasSt('idle'); setCasErr(''); setCasRes(null); setCasPw(''); setOcrPreview(null); setOcrChecks(null); setOcrResult(null); setOcrError(''); setOcrProgress(''); }} disabled={!casFile || ocrRunning} className="du3-cta ghost" style={{ opacity:casFile?1:0.4 }}>Clear</button>
              </div>
            </div>
          )}
          {tab === 'cas' && <section className="research-details">
            <h3>Claude CLI · statement extraction</h3>
            <p className="research-note">Rendered pages are sent through your existing Anthropic connection. The password stays local. All extracted rows are saved with page evidence; uncertain rows remain in review. Explicitly priced trades can be added as audit history without replacing broker holdings.</p>
            <div className="research-toolbar"><button disabled={!casFile||ocrRunning||casState==='processing'} onClick={handleOcrPreview}>{ocrRunning?'Processing statement…':'Parse statement with Claude CLI'}</button><button disabled={!ocrPreview||ocrRunning||!!ocrError||ocrPreview.pages.length!==ocrPreview.total_pages||!ocrChecks||ocrChecks.reconciliation?.status==='mismatch'||!!ocrResult} onClick={handleAiHistoryImport}>Store reviewed history</button></div>
            {ocrProgress&&<p role="status" className="research-note">{ocrProgress}</p>}
            {ocrError&&<p role="alert">{ocrError}</p>}
            {ocrChecks&&<p className="research-note">Reconciliation: {ocrChecks.reconciliation.status} · {ocrChecks.ready_trades} priced trade rows · {ocrChecks.rows_retained_for_review} rows retained for review{ocrChecks.reconciliation.expected!=null?` · Stated ${ocrChecks.reconciliation.expected}, extracted ${ocrChecks.reconciliation.observed}`:''}</p>}
            {ocrResult&&<p role="status">{ocrResult.rows_imported} trade rows added · {ocrResult.duplicates} duplicates skipped · {ocrResult.rows_retained_for_review} rows retained in structured review.</p>}
            {ocrPreview&&<div><p className="research-note">{ocrPreview.pages.length} of {ocrPreview.total_pages} source pages extracted · {ocrPreview.pages.reduce((n,page)=>n+page.rows.length,0)} rows preserved</p>
              {ocrPreview.pages.map(page=><details key={page.page} className="research-details"><summary>Page {page.page} · {page.page_type} · {page.rows.length} rows</summary>
                {page.warnings.map((warning,index)=><p key={index} className="research-note">{warning}</p>)}
                {!!page.rows.length&&<div className="research-table-wrap"><table className="research-table"><thead><tr><th>Asset / ISIN</th><th>Date / type</th><th>Quantity / price</th><th>Review</th></tr></thead><tbody>{page.rows.map((row,index)=><tr key={index}><td>{row.asset_name||'Not supplied'}<br/><small>{row.isin||'ISIN missing'}</small></td><td>{row.date||'Date missing'}<br/>{row.action||row.record_type}</td><td>{row.quantity??'Not supplied'}<br/>{row.unit_price==null?'Price not supplied':`${row.currency||''} ${row.unit_price}`}</td><td>{row.import_issue||'Eligible priced trade'}</td></tr>)}</tbody></table></div>}
                <details><summary>Source transcription and references</summary><pre style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere',maxHeight:420,overflow:'auto',fontSize:12}}>{page.text}</pre><p className="research-note">Saved generation references: {ocrPreview.generation_ids.join(', ')}</p></details>
              </details>)}
            </div>}
          </section>}
          {tab === 'nps' && <RetirementStatementImport key="nps" source="nps"/>}
          {tab === 'epf' && <RetirementStatementImport key="epf" source="epf"/>}
          {tab === 'manual' && (
            <div style={{ display:'flex', flexDirection:'column', gap:14 }}>
              <p style={{ margin:0, fontSize:13, color:'var(--ink-30)', lineHeight:1.6, maxWidth:540 }}>
                Add assets not tracked by any broker — real estate, private investments, retirement accounts, or insurance. Manual assets appear as first-class holdings and contribute to your net worth.
              </p>
              <div style={{ display:'grid', gridTemplateColumns:'repeat(3,1fr)', gap:10 }}>
                {[
                  ['real_estate','Real Estate','Property · land · REITs'],
                  ['retirement','Retirement','401k · IRA · NPS · EPF'],
                  ['insurance','Insurance','Policies with cash value'],
                  ['stocks','Unlisted Stock','Private equity · ESOPs'],
                  ['crypto','Other Crypto','Unlisted tokens · vaults'],
                  ['other','Other','Any asset class'],
                ].map(([assetCls, label, desc]) => (
                  <button key={label} onClick={() => setShowM(assetCls)} style={{ padding:'14px', borderRadius:8, border:'1px dashed rgba(255,255,255,0.09)', background:'rgba(255,255,255,0.02)', cursor:'pointer', textAlign:'left', transition:'border-color 160ms, background 160ms' }}
                    onMouseEnter={e => { e.currentTarget.style.borderColor='rgba(201,168,106,0.32)'; e.currentTarget.style.background='rgba(201,168,106,0.04)'; }}
                    onMouseLeave={e => { e.currentTarget.style.borderColor='rgba(255,255,255,0.09)'; e.currentTarget.style.background='rgba(255,255,255,0.02)'; }}>
                    <div style={{ fontSize:13, fontWeight:600, color:'var(--ink-10)', marginBottom:4 }}>{label}</div>
                    <div style={{ fontSize:11.5, color:'var(--ink-50)', lineHeight:1.45 }}>{desc}</div>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
      {showManual && <ManualAssetModal defaultCls={showManual} onClose={(success) => {
        setShowM(null);
        if (success) queryClient.invalidateQueries({ queryKey: ['portfolio'] });
      }}/>}
    </>
  );
}
