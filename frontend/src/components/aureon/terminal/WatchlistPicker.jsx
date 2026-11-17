import React, {useEffect, useId, useRef, useState} from 'react';
import {createPortal} from 'react-dom';

export function WatchlistPicker({symbol, lists, onToggle, onCreate}) {
    const [open,setOpen]=useState(false), [name,setName]=useState('');
    const [busy,setBusy]=useState(false), [error,setError]=useState(null);
    const dialog=useRef(null), trigger=useRef(null), titleId=useId();
    const contains=list=>(list.symbols || []).some(item=>(item.symbol || item).toUpperCase()===symbol.toUpperCase());
    const members=lists.filter(contains);
    useEffect(()=>{
        if(!open)return;
        const previous=document.activeElement;
        dialog.current?.querySelector('button,input')?.focus();
        const key=e=>{
            if(e.key==='Escape'){e.preventDefault();setOpen(false);}
            if(e.key==='Tab'){
                const controls=[...dialog.current.querySelectorAll('button:not(:disabled),input:not(:disabled)')];
                const first=controls[0],last=controls.at(-1);
                if(e.shiftKey && document.activeElement===first){e.preventDefault();last?.focus();}
                else if(!e.shiftKey && document.activeElement===last){e.preventDefault();first?.focus();}
            }
        };
        document.addEventListener('keydown',key);
        return()=>{document.removeEventListener('keydown',key);previous?.focus();};
    },[open]);
    const perform=async action=>{
        setBusy(true);setError(null);
        try{await action();}catch(e){setError(e.message || 'Could not update the watchlist. Try again.');}
        finally{setBusy(false);}
    };
    return <section style={{paddingBottom:14,borderBottom:'1px solid var(--ink-50)',marginBottom:14}}>
        <div style={{fontSize:10,letterSpacing:'.1em',textTransform:'uppercase',color:'var(--ink-40)',marginBottom:10}}>Watchlists</div>
        <div role="status" style={{fontSize:12,lineHeight:1.6,marginBottom:10}}>{members.length ? `Saved in ${members.map(l=>l.name).join(', ')}` : 'Not on any watchlist'}</div>
        <button ref={trigger} className="du3-cta ghost" onClick={()=>{setError(null);setOpen(true);}}>{members.length ? 'Manage watchlists' : 'Add to watchlist'}</button>
        {open && createPortal(<div style={{position:'fixed',inset:0,zIndex:200,background:'#0009',display:'grid',placeItems:'center',padding:20}}>
            <section ref={dialog} role="dialog" aria-modal="true" aria-labelledby={titleId} style={{width:'min(440px,100%)',maxHeight:'85vh',overflowY:'auto',background:'var(--canvas)',color:'var(--ink-10)',border:'1px solid var(--ink-50)',borderRadius:12,padding:22,boxShadow:'0 24px 64px #0008'}}>
                <div style={{display:'flex',justifyContent:'space-between',gap:12,alignItems:'center'}}><h2 id={titleId} style={{fontSize:18,margin:0}}>Watchlists for {symbol}</h2><button className="du3-cta ghost" onClick={()=>setOpen(false)} aria-label="Close watchlists">Close</button></div>
                <p style={{fontSize:12,color:'var(--ink-30)'}}>Choose lists below. Each change is saved when the server confirms it.</p>
                {error && <p role="alert" style={{color:'var(--crimson-500)',lineHeight:1.5}}>{error}</p>}
                <div style={{display:'grid',gap:8,marginBottom:20}}>
                    {!lists.length && <p>No lists yet. Create your first one below.</p>}
                    {lists.map(list=><label key={list.id} style={{display:'flex',gap:12,alignItems:'center',padding:12,border:'1px solid var(--ink-50)',borderRadius:8,cursor:busy?'wait':'pointer'}}><input type="checkbox" checked={contains(list)} disabled={busy} onChange={()=>perform(()=>onToggle(list.id,symbol,!contains(list)))}/><span style={{flex:1}}>{list.name}</span><small>{list.symbols?.length || 0} assets</small></label>)}
                </div>
                <form onSubmit={e=>{e.preventDefault();if(!name.trim() || busy)return;perform(async()=>{await onCreate(name.trim(),symbol);setName('');});}} style={{borderTop:'1px solid var(--ink-50)',paddingTop:16}}>
                    <label style={{display:'block',fontSize:12,marginBottom:8}} htmlFor={`${titleId}-name`}>New watchlist name</label>
                    <input id={`${titleId}-name`} value={name} onChange={e=>setName(e.target.value)} maxLength={120} disabled={busy} placeholder="e.g. Indian indices" style={{boxSizing:'border-box',width:'100%',padding:11,borderRadius:7,border:'1px solid var(--ink-50)',background:'var(--canvas)',color:'var(--ink-10)',marginBottom:12}}/>
                    <button className="du3-cta" disabled={busy || !name.trim()}>{busy?'Saving…':'Create list & add asset'}</button>
                </form>
            </section>
        </div>,document.body)}
    </section>;
}
