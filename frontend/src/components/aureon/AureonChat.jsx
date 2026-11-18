import React, {useContext, useEffect, useState, useCallback} from 'react';
import {useLocation} from 'react-router-dom';
import Markdown from 'react-markdown';
import {apiService} from '@/api/apiService';

import {ChatContext} from './shared/ChatContext';
const STORAGE_KEY = 'aureon-research-chat-v1';
export function AureonChatProvider({children}) {
    const [labels, setLabels] = useState({});
    const registerLabel = useCallback((key, name) => setLabels(old => old[key] === name ? old : {...old, [key]:name}), []);
    const [conversations, setConversations] = useState(() => {
        try {
            const saved=JSON.parse(sessionStorage.getItem(STORAGE_KEY)||'{}');
            return {shared:Array.isArray(saved?.shared)?saved.shared.filter(t=>t&&typeof t.question==='string'&&typeof t.answer==='string').slice(-30).map(t=>({question:t.question,answer:t.answer,...Object.fromEntries(['context','contextLabel','generationId','receivedAt','requestId'].filter(k=>typeof t[k]==='string').map(k=>[k,t[k]]))})):[]};
        } catch { return {shared:[]}; }
    });
    useEffect(() => { try { sessionStorage.setItem(STORAGE_KEY, JSON.stringify(conversations)); } catch { /* Session storage can be disabled. */ } }, [conversations]);
    return <ChatContext.Provider value={{conversations, setConversations, labels, registerLabel}}>{children}</ChatContext.Provider>;
}
const contextName = (context, labels) => labels[context] || (context?.startsWith('theme:') ? 'Basket research' : context?.startsWith('sector:') ? 'Sector research' : context?.startsWith('signal:') ? context.slice(7) : 'Portfolio');
function ChatAnswer({answer}) {
    const markdown = text => <Markdown skipHtml allowedElements={['p','strong','em','ul','ol','li','code','pre','blockquote','a','br','h1','h2','h3','h4','hr']} unwrapDisallowed>{text}</Markdown>;
    const long = answer.length > 650;
    return <>{markdown(long ? answer.slice(0,600).replace(/\s+\S*$/, '') + '…' : answer)}{long && <details><summary>Read full reply</summary>{markdown(answer)}</details>}</>;
}
export function AureonChat({contextType = 'global', contextId = 'global', title = 'Ask Aureon', suggestions = []}) {
    const {conversations, setConversations, labels} = useContext(ChatContext);
    const key = 'shared';
    const turns = conversations[key] || [];
    const [input, setInput] = useState('');
    const [activity,setActivity]=useState(null);
    const pending=activity?.status==='pending';
    const [error, setError] = useState(null);
    const send = async () => {
        const question = input.trim();
        if (!question || pending) return;
        const requestId=crypto.randomUUID(),started=Date.now();
        setActivity({requestId,status:'pending'});setError(null);setInput('');
        const history = turns.flatMap(t => [{role: 'user', content: t.question}, {role: 'assistant', content: t.answer.slice(0,8000)}]).slice(-12);
        try {
            const result = await apiService.askAboutContext(contextType, contextId, question, history,requestId);
            setConversations(old => ({...old, [key]: [...(old[key] || []), {question, answer: result.response, context: `${contextType}:${contextId}`, contextLabel: contextName(`${contextType}:${contextId}`, labels), generationId: result.generation_id, requestId, receivedAt:new Date().toISOString()}].slice(-30)}));
            setActivity({requestId,status:'completed',durationMs:Date.now()-started});
        } catch (e) {setError(e.message || 'Could not reach Aureon. Try again.');setInput(question);setActivity({requestId,status:'failed',durationMs:Date.now()-started});}
    };
    return <section className="layer-1" style={{padding: 16}}>
        <div style={{display: 'flex', justifyContent: 'space-between', gap: 12}}><strong>{title}</strong><button className="du3-cta ghost" onClick={() => setConversations(old => ({...old, [key]: []}))} disabled={pending}>Clear</button></div>
        <p style={{fontSize: 12, color: 'var(--ink-40)'}}>Answers use stored observations for this context. Conversation stays available during this browser session.</p>
        <div className="chat-scroll" aria-live="polite" style={{maxHeight: 360, overflowY: 'auto'}}>{turns.map((t, i) => <div key={i} style={{marginBottom: 18}}><small>{t.contextLabel || contextName(t.context, labels)} · Saved reply{t.receivedAt ? ` · ${new Date(t.receivedAt).toLocaleString()}` : ''}</small><br/><strong>You: {t.question}</strong><div data-testid="aureon-answer" style={{lineHeight: 1.6, overflowWrap:'anywhere'}}><ChatAnswer answer={t.answer}/></div>{t.requestId && <details className="research-note"><summary>Reply references</summary><p>Request: <code>{t.requestId}</code><br/>Generation: <code>{t.generationId || 'Unavailable'}</code></p></details>}</div>)}{pending && <p role="status">Waiting for the AI reply…</p>}</div>
        {activity && <details style={{fontSize:11,color:'var(--ink-40)',margin:'8px 0',overflowWrap:'anywhere'}}><summary>Request {activity.status}{activity.durationMs != null ? ` · ${(activity.durationMs/1000).toFixed(1)}s` : ''}</summary><p>Reference: <code>{activity.requestId}</code></p><p>Use this reference to find context loading, provider execution and completion events in the application logs.</p></details>}
        {!turns.length && suggestions.map(q => <button key={q} className="du3-cta ghost" onClick={() => setInput(q)} style={{margin: '4px 4px 8px 0'}}>{q}</button>)}
        {error && <p role="alert" style={{color: 'var(--crimson-500)'}}>{error}</p>}
        <form onSubmit={e => {e.preventDefault(); send();}} style={{display: 'flex', gap: 8}}><input aria-label="Question for Aureon" value={input} onChange={e => setInput(e.target.value)} maxLength={4000} placeholder="Ask about evidence, risks or missing data…" style={{flex: 1, minWidth: 0, padding: 10, color: 'var(--ink-10)', background: 'var(--canvas)', border: '1px solid var(--ink-50)', borderRadius: 6}}/><button className="du3-cta" disabled={pending || !input.trim()}>Send</button></form>
    </section>;
}
export function GlobalAureonChat() {
    const {pathname} = useLocation();
    const {labels} = useContext(ChatContext);
    const [open, setOpen] = useState(false);
    const [scope, setScope] = useState('page');
    useEffect(()=>{const show=()=>{setScope('page');setOpen(true);};window.addEventListener('aureon:open-chat',show);return()=>window.removeEventListener('aureon:open-chat',show);},[]);
    useEffect(()=>{if(!open)return;const close=e=>{if(e.key==='Escape')setOpen(false);};window.addEventListener('keydown',close);return()=>window.removeEventListener('keydown',close);},[open]);
    const match = pathname.match(/^\/(terminal|assets|markets\/themes|markets\/sectors)\/([^/]+)/);
    const type = match ? ({terminal: 'signal', assets: 'signal', 'markets/themes': 'theme', 'markets/sectors': 'sector'})[match[1]] : 'global';
    const contextType = scope === 'global' ? 'global' : type;
    const contextId = contextType === 'global' ? 'global' : decodeURIComponent(match[2]);
    return <div className="chat-drawer" data-open={open}>
        {open && <div style={{background: 'var(--canvas)', border: '1px solid var(--ink-50)', borderRadius: 10, boxShadow: '0 12px 40px #0006'}}><div style={{padding: '10px 16px', display: 'flex', gap: 8}}><button className="du3-cta ghost" onClick={() => setScope('page')} aria-pressed={scope === 'page'}>This page</button><button className="du3-cta ghost" onClick={() => setScope('global')} aria-pressed={scope === 'global'}>Portfolio</button></div><AureonChat contextType={contextType} contextId={contextId} title={contextType === 'global' ? 'Ask Aureon · portfolio' : `Ask Aureon · ${contextName(`${contextType}:${contextId}`, labels)}`}/></div>}
        <button className="du3-cta" style={{float: 'right', marginTop: 8}} onClick={() => setOpen(!open)} aria-expanded={open}>{open ? 'Close Aureon' : 'Ask Aureon'}</button>
    </div>;
}
