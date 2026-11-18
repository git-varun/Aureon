import React, {useEffect} from 'react';
import {useQuery} from '@tanstack/react-query';
import {apiService} from '@/api/apiService';

export function TechnicalIndicators({symbol,revision,onCalculated}) {
    const q=useQuery({queryKey:['asset-technicals',symbol,revision],queryFn:()=>apiService.getAssetTechnicals(symbol),staleTime:60000,retry:false});
    useEffect(()=>{if(q.dataUpdatedAt)onCalculated?.();},[q.dataUpdatedAt,onCalculated]);
    const d=q.data, number=(value,dp=2)=>value==null||!Number.isFinite(value)?'—':value.toLocaleString(undefined,{maximumFractionDigits:dp});
    const rows=d?[
        ['RSI · 14',number(d.rsi,1),d.rsi==null?d.unavailable?.rsi:d.rsi>70?'Overbought':d.rsi<30?'Oversold':'Neutral'],
        ['MACD · 12/26/9',number(d.macd,4),d.unavailable?.macd || `Signal ${number(d.macd_signal,4)}`],
        ['MACD histogram',number(d.macd_histogram,4),d.unavailable?.macd || 'MACD minus signal'],
        ['SMA · 20',number(d.sma_20),d.unavailable?.sma_20 || '20 daily closes'],
        ['SMA · 50',number(d.sma_50),d.unavailable?.sma_50 || '50 daily closes'],
        ['SMA · 200',number(d.sma_200),d.unavailable?.sma_200 || '200 daily closes'],
        ['EMA · 20',number(d.ema_20),d.unavailable?.ema_20 || 'Existing EMA algorithm'],
        ['Bollinger · 20',d.bollinger?`${number(d.bollinger.lower)} – ${number(d.bollinger.upper)}`:'—',d.unavailable?.bollinger || `Middle ${number(d.bollinger?.middle)} · ±2σ`],
        ['ATR · 14',number(d.atr),d.unavailable?.atr || 'Wilder smoothing · actual OHLC'],
        ['Daily volatility',d.volatility==null?'—':`${number(d.volatility*100)}%`,d.unavailable?.volatility || 'Sample standard deviation of daily returns'],
    ]:[];
    return <section aria-label="Calculated technical indicators" className="layer-1" style={{padding:'12px 14px',marginTop:10}}>
        <div style={{display:'flex',justifyContent:'space-between',gap:8,alignItems:'center'}}><h3 style={{margin:0,fontSize:12,fontWeight:600}}>Technical indicators</h3><button className="du3-cta ghost" style={{height:26,padding:'0 8px',fontSize:10.5}} disabled={q.isFetching} onClick={()=>q.refetch()}>{q.isFetching?'Calculating…':'Recalculate'}</button></div>
        {q.isPending && <p role="status" style={{fontSize:11}}>Calculating from available daily prices and OHLC…</p>}
        {q.error && <p role="alert" style={{fontSize:11}}>{q.error.message} Refresh asset data to obtain missing history, then retry.</p>}
        {d && <>
            <p style={{margin:'6px 0 8px',fontSize:10,color:'var(--ink-40)',lineHeight:1.4}}>{d.sample_size} daily closes · {d.as_of ? new Date(d.as_of).toLocaleDateString() : 'Date unavailable'} · Native units</p>
            <dl style={{margin:0}}>{rows.map(([label,value,note])=><div key={label} title={note || undefined} style={{display:'flex',justifyContent:'space-between',alignItems:'baseline',gap:12,padding:'5px 0',borderBottom:'1px solid rgba(255,255,255,0.04)'}}><dt style={{fontSize:10.5,color:'var(--ink-30)'}}>{label}{label==='RSI · 14' && note && <span style={{marginLeft:6,fontSize:9,color:'var(--ink-40)'}}>{note}</span>}</dt><dd style={{margin:0,fontFamily:'var(--font-mono)',fontSize:11.5,textAlign:'right',overflowWrap:'anywhere'}}>{value}</dd></div>)}</dl>
            <details style={{marginTop:8,fontSize:10,color:'var(--ink-40)',lineHeight:1.5}}><summary style={{cursor:'pointer'}}>Calculation details</summary>
                <p>Calculated in Aureon. Daily indicators are independent of the chart timeframe. Price-based values use native units.</p>
                {rows.map(([label,,note])=>note && <div key={label}><strong>{label}:</strong> {note}</div>)}
                {d.atr_as_of && <p>ATR OHLC bar date: {new Date(d.atr_as_of).toLocaleDateString()}</p>}
                <p>{d.methodology || d.cadence}</p>
            </details>
        </>}
    </section>;
}
