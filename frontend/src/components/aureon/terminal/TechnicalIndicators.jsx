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
    return <section aria-label="Calculated technical indicators" className="layer-1" style={{padding:16,marginTop:12}}>
        <div style={{display:'flex',justifyContent:'space-between',gap:10,alignItems:'center'}}><h3 style={{margin:0,fontSize:14}}>Technical indicators</h3><button className="du3-cta ghost" disabled={q.isFetching} onClick={()=>q.refetch()}>{q.isFetching?'Calculating…':'Recalculate'}</button></div>
        {q.isPending && <p role="status">Calculating from available daily prices and OHLC…</p>}
        {q.error && <p role="alert">{q.error.message} Refresh asset data to obtain missing history, then retry.</p>}
        {d && <>
            <p style={{fontSize:11,color:'var(--ink-30)',lineHeight:1.6}}>Calculated in Aureon · {d.sample_size} daily closes · {d.as_of ? new Date(d.as_of).toLocaleString() : 'Date unavailable'}. Daily indicators are independent of the chart timeframe. Price-based values use native units.</p>
            <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(150px,1fr))',gap:10}}>{rows.map(([label,value,note])=><div key={label} style={{padding:12,border:'1px solid var(--ink-50)',borderRadius:8}}><div style={{fontSize:11,color:'var(--ink-30)'}}>{label}</div><div style={{fontFamily:'var(--font-mono)',fontSize:17,margin:'7px 0'}}>{value}</div><small style={{color:'var(--ink-30)',lineHeight:1.5}}>{note}</small></div>)}</div>
            {d.atr_as_of && <p style={{fontSize:11,color:'var(--ink-40)'}}>ATR OHLC bar date: {new Date(d.atr_as_of).toLocaleDateString()}</p>}
            <details style={{marginTop:10,fontSize:11,color:'var(--ink-30)'}}><summary>Calculation method</summary><p>{d.methodology || d.cadence}</p></details>
        </>}
    </section>;
}
