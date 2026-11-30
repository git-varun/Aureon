import {useHistoryBackfill} from '@/hooks/useHistoryBackfill';
import {useChatContextLabel} from '@/components/aureon/shared/ChatContext';
/* Aureon — Asset Detail page.
   Sections: Overview · Quote · Fundamentals · Technical · Analyst Signals · AI Take · News · Related Themes
   Each section loads independently with loading / empty / error / retry states.
   Header actions: Generate Signal, Refresh Market Data, Trigger Historical Backfill.
   Backend rules: never fabricate data; all missing fields render as "—". */
import React, {useCallback, useEffect, useState} from 'react';
import {useQuery, useMutation, useQueryClient} from '@tanstack/react-query';
import {toast} from 'react-hot-toast';
import {useNavigate, useParams} from 'react-router-dom';
import {useApp} from '@/components/aureon/store';
import {CostBasisBadge, Empty, EpfEstimateBadge, Eyebrow, PriceChart, TierChip} from '@/components/aureon/ui';
import {ActionConfirmationModal, DecisionUnit} from '@/components/aureon/flow';
import {apiService} from '@/api/apiService';
import {isFutures, plOf, plPctOf, valueOf, valueOfBase} from '@/components/aureon/utils';
import {useAureonData} from '@/hooks/useAureonData';
import {useV4} from '@/contexts/V4Context';
import {useAssetQuote} from '@/hooks/useAssetQuote';
import {useAssetAnalysis} from '@/hooks/useAssetAnalysis';
import {useFmtMoney} from '@/hooks/useFmtMoney';

/* ── State helpers (Markets.jsx pattern — never sync setState in effect body) ── */
const mkL = () => ({loading: true, data: null, error: null});
const mkD = (data) => ({loading: false, data, error: null});
const mkE = (err) => ({loading: false, data: null, error: typeof err === 'string' ? err : (err?.message || 'Failed to load')});

/* ── Icon components ─────────────────────────────────────────── */
const IcoSpin = ({sz = 12}) => (
    <svg width={sz} height={sz} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
         strokeLinecap="round" style={{animation: 'spin 1s linear infinite', flexShrink: 0, display: 'block'}}>
        <circle cx="12" cy="12" r="9" strokeDasharray="40 80"/>
    </svg>
);
const IcoAlert = ({sz = 13}) => (
    <svg width={sz} height={sz} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7"
         strokeLinecap="round" strokeLinejoin="round" style={{flexShrink: 0}}>
        <path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z"/>
        <line x1="12" y1="9" x2="12" y2="13"/><circle cx="12" cy="17" r="0.5" fill="currentColor"/>
    </svg>
);
const IcoRefresh = ({sz = 13}) => (
    <svg width={sz} height={sz} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7"
         strokeLinecap="round" strokeLinejoin="round" style={{flexShrink: 0}}>
        <polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/>
    </svg>
);
const IcoZap = ({sz = 13}) => (
    <svg width={sz} height={sz} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7"
         strokeLinecap="round" strokeLinejoin="round" style={{flexShrink: 0}}>
        <polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/>
    </svg>
);
const IcoHistory = ({sz = 13}) => (
    <svg width={sz} height={sz} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7"
         strokeLinecap="round" strokeLinejoin="round" style={{flexShrink: 0}}>
        <path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/>
        <path d="M3 3v5h5"/><path d="M12 7v5l4 2"/>
    </svg>
);
const IcoChevron = ({sz = 11, up = false}) => (
    <svg width={sz} height={sz} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
         strokeLinecap="round" strokeLinejoin="round"
         style={{transform: up ? 'rotate(180deg)' : 'none', transition: 'transform 150ms', flexShrink: 0}}>
        <polyline points="6 9 12 15 18 9"/>
    </svg>
);
const IcoExternal = ({sz = 10}) => (
    <svg width={sz} height={sz} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"
         strokeLinecap="round" strokeLinejoin="round" style={{flexShrink: 0}}>
        <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>
        <polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/>
    </svg>
);

/* ── SectionCard ─────────────────────────────────────────────── */
function SectionCard({id, eyebrow, title, status, retry, meta, action, children}) {
    const ready = status === 'ok';
    return (
        <section id={id} className="layer-1 research-section" style={{marginBottom: 14, overflow: 'hidden'}}>
            <div style={{
                display: 'flex', alignItems: 'center', gap: 12, padding: '13px 18px',
                borderBottom: ready ? '1px solid rgba(255,255,255,0.05)' : 'none',
            }}>
                <div style={{flex: 1, minWidth: 0}}>
                    {eyebrow && (
                        <div style={{fontSize: 10, letterSpacing: '0.14em', textTransform: 'uppercase', color: 'var(--ink-40)', fontWeight: 600}}>
                            {eyebrow}
                        </div>
                    )}
                    {title && (
                        <div style={{fontFamily: 'var(--font-heading)', fontSize: 15.5, fontWeight: 600, color: 'var(--ink-00)', marginTop: eyebrow ? 3 : 0, letterSpacing: '-0.01em'}}>
                            {title}
                        </div>
                    )}
                </div>
                {meta && <div style={{flexShrink: 0}}>{meta}</div>}
                {action && <div style={{flexShrink: 0}}>{action}</div>}
            </div>

            {status === 'loading' && (
                <div style={{padding: '26px 18px', display: 'flex', alignItems: 'center', gap: 9, color: 'var(--ink-40)', fontSize: 12.5}}>
                    <IcoSpin sz={13}/> Loading…
                </div>
            )}
            {status === 'error' && (
                <div style={{padding: '15px 18px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, background: 'rgba(209,107,107,0.03)', borderTop: '1px solid rgba(209,107,107,0.10)'}}>
                    <div style={{display: 'flex', alignItems: 'center', gap: 8, color: 'var(--crimson-500)', fontSize: 12.5}}>
                        <IcoAlert sz={13}/>
                        <span>Unable to load {(title || 'this section').toLowerCase()}</span>
                    </div>
                    {retry && (
                        <button onClick={retry} style={{
                            display: 'inline-flex', alignItems: 'center', gap: 5, flexShrink: 0,
                            height: 27, padding: '0 11px', borderRadius: 6, cursor: 'pointer',
                            background: 'transparent', border: '1px solid rgba(209,107,107,0.28)',
                            color: 'var(--crimson-500)', fontSize: 11.5, fontFamily: 'var(--font-ui)',
                        }}>
                            <IcoRefresh sz={11}/> Retry
                        </button>
                    )}
                </div>
            )}
            {status === 'empty' && (
                <div style={{padding: '22px 18px'}}>
                    <Empty>No data available for {(title || 'this section').toLowerCase()}.</Empty>
                </div>
            )}
            {status === 'ok' && (
                <div style={{padding: '14px 18px'}}>{children}</div>
            )}
        </section>
    );
}

/* ── QuoteSection ─────────────────────────────────────────────── */
function QuoteSection({ticker, price}) {
    const query = useAssetQuote(ticker, false);
    const retry = query.refetch;
    const status = query.isPending ? 'loading' : query.error ? 'error' : 'ok';
    const rawQuote = query.data;
    const q = rawQuote ? {...rawQuote, prevClose: rawQuote.previous_close, dayLow: rawQuote.low, dayHigh: rawQuote.high, wk52Low: rawQuote.low_52w, wk52High: rawQuote.high_52w, avgVol: rawQuote.avg_volume} : null;
    const fmt = useFmtMoney();
    const fp = (n) => fmt(n, q?.currency || 'INR', {dp:2});
    const fv = (n) => n == null ? '—' : n >= 1_000_000 ? (n / 1_000_000).toFixed(1) + 'M' : (n / 1000).toFixed(0) + 'K';

    const cells = [
        ['Bid', fp(q?.bid)], ['Ask', fp(q?.ask)],
        ['Open', fp(q?.open)], ['Prev close', fp(q?.prevClose)],
        ['Day low', fp(q?.dayLow)], ['Day high', fp(q?.dayHigh)],
        ['52w low', fp(q?.wk52Low)], ['52w high', fp(q?.wk52High)],
        ['Volume', fv(q?.volume)], ['Avg vol', fv(q?.avgVol)],
    ];

    const livePrice = q?.price ?? price;
    const rangePct = (q?.wk52Low != null && q?.wk52High != null && q.wk52High !== q.wk52Low && livePrice != null)
        ? Math.min(100, Math.max(0, (livePrice - q.wk52Low) / (q.wk52High - q.wk52Low) * 100))
        : 50;

    const freshChip = (
        <span style={{display: 'inline-flex', alignItems: 'center', gap: 5, fontFamily: 'var(--font-mono)', fontSize: 10.5, color: 'var(--ink-40)'}}>
            <span style={{width: 5, height: 5, borderRadius: 999, background: 'var(--ink-40)', flexShrink: 0}}/>
            {q?.last_updated ? `${q.source || 'Stored quote'}${q.price_kind === 'previous_close' ? ' · Previous close' : ''} · ${new Date(q.last_updated).toLocaleString()}` : 'Not yet available'}
        </span>
    );

    return (
        <SectionCard id="section-quote" eyebrow="Market" title="Quote" status={status} retry={retry} meta={freshChip}>
            <div style={{display: 'grid', gridTemplateColumns: 'repeat(5,1fr)', gap: '14px 20px'}}>
                {cells.map(([k, v]) => (
                    <div key={k}>
                        <div style={{fontSize: 10, letterSpacing: '0.13em', textTransform: 'uppercase', color: 'var(--ink-40)', fontWeight: 600}}>{k}</div>
                        <div style={{fontFamily: 'var(--font-mono)', fontSize: 15, fontWeight: 500, color: v === '—' ? 'var(--ink-40)' : 'var(--ink-00)', marginTop: 4}}>{v}</div>
                    </div>
                ))}
            </div>
            <div style={{marginTop: 18, paddingTop: 14, borderTop: '1px solid rgba(255,255,255,0.05)'}}>
                <div style={{display: 'flex', justifyContent: 'space-between', fontSize: 10.5, color: 'var(--ink-40)', marginBottom: 7}}>
                    <span>52-week range</span>
                    <span style={{fontFamily: 'var(--font-mono)', color: 'var(--ink-20)'}}>{fp(q?.wk52Low)} — {fp(q?.wk52High)}</span>
                </div>
                <div style={{position: 'relative', height: 5, borderRadius: 999, background: 'rgba(255,255,255,0.06)'}}>
                    <div style={{position: 'absolute', left: 0, width: `${rangePct}%`, height: '100%', borderRadius: 'inherit', background: 'var(--aurum-500)', opacity: 0.65}}/>
                    <div style={{position: 'absolute', left: `${rangePct}%`, top: -4, bottom: -4, width: 2, background: 'var(--aurum-100)', borderRadius: 1, transform: 'translateX(-1px)'}}/>
                </div>
            </div>
        </SectionCard>
    );
}

// Fields with no backing source anywhere in Aureon today — see the BACKLOG
// comment on get_fundamentals (backend/app/modules/market/services/assets.py)
// for what each would need. Always rendered as "Unavailable", never a value,
// regardless of what the API response contains for them.
// vol_30d and graham_number are derived, not provider-supplied — no source
// in this wave. eps/beta/high_52w/low_52w are now real (Finnhub /stock/metric).
const FUNDAMENTALS_UNSUPPORTED = new Set(['vol_30d', 'graham_number']);

/* ── FundamentalsSection ─────────────────────────────────────── */
function FundamentalsSection({ticker, onRefreshed}) {
    const qc = useQueryClient();
    const key = ['asset-fundamentals', ticker];
    const query = useQuery({queryKey: key, queryFn: () => apiService.getAssetFundamentals(ticker)});
    const refresh = useMutation({
        mutationFn: () => apiService.refreshAssetData(ticker),
        onSuccess: response => { qc.invalidateQueries({queryKey:['asset-quote',ticker]}); qc.invalidateQueries({queryKey:['asset-chart',ticker]}); qc.setQueryData(key, response.fundamentals); qc.invalidateQueries({queryKey: ['asset-analysis', ticker]}); onRefreshed?.(); },
    });
    const d = query.data;
    const retry = query.refetch;
    const status = query.isPending ? 'loading' : query.error ? 'error' : 'ok';
    const coverage = d?.coverage || {};
    const fieldKeys = ['trailing_pe', 'price_to_book', 'roe', 'debt_to_equity', 'eps', 'dividend_yield', 'beta', 'vol_30d', 'high_52w', 'low_52w', 'graham_number', 'market_cap', 'rsi', 'momentum_score', 'volatility_score', 'sentiment_score', 'quality_score', 'valuation_score', 'current_ratio', 'quick_ratio', 'gross_margin', 'operating_margin'];

    const fmcap = (n) => {
        if (n == null) return '—';
        if (n >= 1e12) return (n / 1e12).toFixed(2) + 'T';
        if (n >= 1e9)  return (n / 1e9).toFixed(1) + 'B';
        if (n >= 1e6)  return (n / 1e6).toFixed(1) + 'M';
        return n.toLocaleString();
    };
    const fpct = (n) => n != null ? (n * 100).toFixed(1) + '%' : '—';
    const fn2  = (n) => n != null ? n.toFixed(2) : '—';
    const val  = (key, formatted) => FUNDAMENTALS_UNSUPPORTED.has(key) ? 'Unavailable' : formatted;

    const cells = [
        ['P/E ratio',    d?.pe_ratio != null ? d.pe_ratio.toFixed(1) : '—'],
        ['P/B ratio',    fn2(d?.pb_ratio)],
        ['ROE',          fpct(d?.roe)],
        ['D/E ratio',    fn2(d?.de_ratio)],
        ['EPS',          val('eps', fn2(d?.eps))],
        ['Div yield',    fpct(d?.dividend_yield)],
        ['Beta',         val('beta', fn2(d?.beta))],
        ['Vol 30d (ann.)', val('vol_30d', d?.vol_30d != null ? `${d.vol_30d}%` : '—')],
        ['52W high',     val('high_52w', fn2(d?.high_52w))],
        ['52W low',      val('low_52w', fn2(d?.low_52w))],
        ['Graham #',     val('graham_number', fn2(d?.graham_number))],
        ['Market cap',   fmcap(d?.market_cap)],
        ['RSI · 14d',    d?.rsi != null ? d.rsi.toFixed(1) : '—'],
        ['Momentum',     fpct(d?.momentum_score)],
        ['Volatility',   fpct(d?.volatility_score)],
        ['Sentiment',    fn2(d?.sentiment_score)],
        ['Quality',      fpct(d?.quality_score)],
        ['Valuation',    fpct(d?.valuation_score)],
        ['Current ratio', fn2(d?.current_ratio)],
        ['Quick ratio',   fn2(d?.quick_ratio)],
        ['Gross margin',  fpct(d?.gross_margin)],
        ['Op. margin',    fpct(d?.operating_margin)],
    ];

    const [statement, setStatement] = useState(null);
    const [statementLoading, setStatementLoading] = useState(false);
    const loadStatement = useCallback(() => {
        setStatementLoading(true);
        apiService.getAssetStatement(ticker, 'income_statement')
            .then(d => setStatement(d))
            .catch(() => setStatement(null))
            .finally(() => setStatementLoading(false));
    }, [ticker]);

    return (
        <SectionCard id="section-fundamentals" eyebrow="Financials" title="Fundamentals" status={status} retry={retry}>
            <div style={{marginBottom: 16}}>
                <button onClick={() => refresh.mutate()} disabled={refresh.isPending}>{refresh.isPending ? 'Refreshing asset data…' : 'Refresh missing data'}</button>
                {(refresh.error || d?.last_refresh_error) && <p role="alert">{refresh.error?.message || d.last_refresh_error}</p>}
                {refresh.data?.steps && <div role="status" style={{fontSize: 12, marginTop: 8}}>{Object.entries(refresh.data.steps).map(([part, outcome]) => <div key={part}>{part}: {outcome.status}{outcome.error ? ` — ${outcome.error}` : ''}</div>)}</div>}
                <p style={{fontSize: 12, color: 'var(--ink-30)'}}>Provider: {d?.provider || 'Unavailable'} · Last attempt: {d?.last_refresh_at ? new Date(d.last_refresh_at).toLocaleString() : 'Not refreshed'}</p>
            </div>
            <div style={{display: 'grid', gridTemplateColumns: 'repeat(3,1fr)', gap: '18px 28px'}}>
                {cells.map(([k, v], index) => (
                    <div key={k}>
                        <div style={{fontSize: 10, letterSpacing: '0.13em', textTransform: 'uppercase', color: 'var(--ink-40)', fontWeight: 600}}>{k}</div>
                        <div style={{fontFamily: 'var(--font-mono)', fontSize: 19, fontWeight: 500, color: v === '—' ? 'var(--ink-40)' : 'var(--ink-00)', marginTop: 5, letterSpacing: '-0.015em'}}>{coverage[fieldKeys[index]]?.state === 'not_applicable' ? 'Not applicable' : v}</div>
                        {coverage[fieldKeys[index]] && <div style={{fontSize: 10.5, color: 'var(--ink-30)', marginTop: 4}}>{coverage[fieldKeys[index]].state} · {coverage[fieldKeys[index]].source || 'No source'}{coverage[fieldKeys[index]].retrieved_at ? ` · retrieved ${new Date(coverage[fieldKeys[index]].retrieved_at).toLocaleString()}` : ''}</div>}
                    </div>
                ))}
            </div>
                {(d?.circulating_supply != null || d?.ath != null) && (
                    <div style={{display: 'grid', gridTemplateColumns: 'repeat(3,1fr)', gap: '18px 28px', marginTop: 18}}>
                        <div>
                            <div style={{fontSize: 10, letterSpacing: '0.13em', textTransform: 'uppercase', color: 'var(--ink-40)', fontWeight: 600}}>Circulating supply</div>
                            <div style={{fontFamily: 'var(--font-mono)', fontSize: 19, fontWeight: 500, marginTop: 5}}>{d?.circulating_supply != null ? fmcap(d.circulating_supply) : '—'}</div>
                        </div>
                        <div>
                            <div style={{fontSize: 10, letterSpacing: '0.13em', textTransform: 'uppercase', color: 'var(--ink-40)', fontWeight: 600}}>All-time high</div>
                            <div style={{fontFamily: 'var(--font-mono)', fontSize: 19, fontWeight: 500, marginTop: 5}}>{fn2(d?.ath)}</div>
                        </div>
                        <div>
                            <div style={{fontSize: 10, letterSpacing: '0.13em', textTransform: 'uppercase', color: 'var(--ink-40)', fontWeight: 600}}>All-time low</div>
                            <div style={{fontFamily: 'var(--font-mono)', fontSize: 19, fontWeight: 500, marginTop: 5}}>{fn2(d?.atl)}</div>
                        </div>
                    </div>
                )}
                {d?.pe_ratio != null && ( // equity-only affordance
                    <div style={{marginTop: 18}}>
                        {!statement && (
                            <button onClick={loadStatement} disabled={statementLoading} style={{fontSize: 12, padding: '6px 12px'}}>
                                {statementLoading ? 'Loading…' : 'Load income statement'}
                            </button>
                        )}
                        {statement?.annualReports?.[0] && (
                            <div style={{fontSize: 13, marginTop: 8}}>
                                <div>Revenue: {statement.annualReports[0].totalRevenue}</div>
                                <div>Gross profit: {statement.annualReports[0].grossProfit}</div>
                                <div>Net income: {statement.annualReports[0].netIncome}</div>
                            </div>
                        )}
                    </div>
                )}
        </SectionCard>
    );
}

/* ── TechnicalSection ─────────────────────────────────────────── */
function TechnicalSection({ticker, allRecs, onNavigateRecs}) {
    const [state, setState] = useState(mkL());
    const [techState, setTechState] = useState(mkL());
    const [attempt, setAttempt] = useState(0);
    const [generating, setGenerating] = useState(false);
    const [expandedId, setExpandedId] = useState(null);

    useEffect(() => {
        let cancelled=false;
        (async()=>{
            try{const technicals=await apiService.getAssetTechnicals(ticker);if(!cancelled)setTechState(mkD(technicals));}
            catch(e){if(!cancelled)setTechState(mkE(e));}
            try{const signal=await apiService.getAssetSignal(ticker);if(!cancelled)setState(mkD(signal || null));}
            catch(e){if(!cancelled)setState(mkE(e));}
        })();
        return()=>{cancelled=true;};
    }, [ticker, attempt]);

    const retry = useCallback(() => setAttempt(a => a + 1), []);

    const handleGenerate = useCallback(() => {
        if (generating) return;
        setGenerating(true);
        apiService.generateAssetSignal(ticker)
            .then(() => setAttempt(a => a + 1))
            .catch(() => setAttempt(a => a + 1))
            .finally(() => setGenerating(false));
    }, [ticker, generating]);

    const sig = state.data;
    const isEmpty = !sig || !sig.signal_type;
    const status = state.loading ? 'loading' : state.error ? 'error' : isEmpty ? 'empty' : 'ok';

    const act = sig?.signal_type || 'HOLD';
    const bs = {
        BUY:  {bg: 'rgba(111,174,136,0.10)', border: 'rgba(111,174,136,0.25)', col: 'var(--sage-500)'},
        SELL: {bg: 'rgba(209,107,107,0.10)', border: 'rgba(209,107,107,0.25)', col: 'var(--crimson-500)'},
        HOLD: {bg: 'rgba(255,255,255,0.06)', border: 'rgba(255,255,255,0.12)', col: 'var(--ink-40)'},
    }[act] || {bg: 'rgba(255,255,255,0.06)', border: 'rgba(255,255,255,0.12)', col: 'var(--ink-40)'};

    const rsi  = sig?.rsi_14 ?? null;
    const conf = rsi != null ? Math.round(Math.min(100, Math.max(0, rsi))) : 50;
    const filled = Math.round(conf / 10);

    const genBtn = (
        <button disabled={generating} onClick={handleGenerate} style={{
            display: 'inline-flex', alignItems: 'center', gap: 6, height: 28, padding: '0 12px', borderRadius: 6,
            background: generating ? 'transparent' : 'rgba(201,168,106,0.08)',
            border: '1px solid rgba(201,168,106,0.22)',
            color: generating ? 'var(--ink-40)' : 'var(--aurum-100)',
            fontSize: 11.5, fontFamily: 'var(--font-ui)', cursor: generating ? 'default' : 'pointer',
        }}>
            {generating ? <IcoSpin sz={11}/> : <IcoZap sz={12}/>}
            {generating ? 'Generating…' : 'Generate Signal'}
        </button>
    );

    const linked = sig?.linkedRec ? allRecs.find(r => r.id === sig.linkedRec) : null;
    const isOpen = expandedId === 'main';

    const fmtTs = (ts) => {
        if (!ts) return '';
        const d = new Date(ts);
        return d.toLocaleDateString('en-US', {month: 'short', day: 'numeric'}) + ' · ' + d.toLocaleTimeString('en-US', {hour: '2-digit', minute: '2-digit'});
    };

    return (
        <SectionCard
            id="section-technical" eyebrow="Analysis" title="Technical Analysis"
            status={status} retry={retry}
            meta={!isEmpty && status === 'ok' ? <span style={{fontFamily: 'var(--font-mono)', fontSize: 10.5, color: 'var(--ink-40)'}}>1 signal</span> : null}
            action={genBtn}
        >
            <div style={{display: 'flex', flexDirection: 'column'}}>
                <div style={{borderBottom: '1px solid rgba(255,255,255,0.04)'}}>
                    <div style={{display: 'grid', gridTemplateColumns: 'auto 1fr auto', gap: 10, padding: '11px 0', alignItems: 'start'}}>
                        <span style={{
                            padding: '2px 7px', borderRadius: 4, marginTop: 2,
                            background: bs.bg, border: `1px solid ${bs.border}`,
                            color: bs.col, fontFamily: 'var(--font-mono)', fontSize: 9.5, fontWeight: 600, letterSpacing: '0.08em', flexShrink: 0,
                        }}>{act}</span>
                        <div>
                            <div style={{fontSize: 12.5, color: 'var(--ink-10)', lineHeight: 1.5}}>{sig?.rationale || `RSI ${rsi != null ? rsi.toFixed(1) : '—'} — ${act} signal`}</div>
                            <div style={{display: 'flex', alignItems: 'center', gap: 8, marginTop: 5}}>
                                <div style={{display: 'flex', gap: 2}}>
                                    {Array.from({length: 10}, (_, i) => (
                                        <span key={i} style={{width: 8, height: 3, borderRadius: 1, background: i < filled ? 'var(--aurum-500)' : 'rgba(255,255,255,0.08)'}}/>
                                    ))}
                                </div>
                                <span style={{fontFamily: 'var(--font-mono)', fontSize: 10.5, color: 'var(--ink-40)'}}>{conf}%</span>
                                <span style={{fontSize: 10, color: 'var(--ink-40)', padding: '1px 5px', border: '1px solid rgba(255,255,255,0.08)', borderRadius: 3, letterSpacing: '0.06em', textTransform: 'uppercase'}}>RSI</span>
                            </div>
                        </div>
                        <div style={{display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0}}>
                            <span style={{fontFamily: 'var(--font-mono)', fontSize: 11, color: 'var(--ink-40)'}}>{fmtTs(sig?.created_at)}</span>
                            {linked && (
                                <button onClick={() => setExpandedId(isOpen ? null : 'main')}
                                    style={{background: 'none', border: 'none', cursor: 'pointer', padding: 3, color: 'var(--ink-40)'}}>
                                    <IcoChevron sz={11} up={isOpen}/>
                                </button>
                            )}
                        </div>
                    </div>
                    {isOpen && linked && (
                        <div style={{marginLeft: 38, marginBottom: 9, padding: '9px 12px', background: 'rgba(201,168,106,0.06)', borderLeft: '2px solid rgba(201,168,106,0.22)', borderRadius: '0 6px 6px 0', display: 'flex', alignItems: 'center', gap: 10}}>
                            <div style={{flex: 1, minWidth: 0}}>
                                <div style={{fontSize: 12, color: 'var(--ink-10)', fontWeight: 500}}>{linked.title}</div>
                                <div style={{fontSize: 11, color: 'var(--aurum-100)', marginTop: 2, fontFamily: 'var(--font-mono)'}}>{linked.action} · {linked.impactOneLine}</div>
                            </div>
                            <button onClick={onNavigateRecs} className="du3-cta ghost" style={{padding: '0 10px', height: 26, fontSize: 11, flexShrink: 0}}>Apply →</button>
                        </div>
                    )}
                </div>
            </div>
            {techState.data && (
                // RSI is deliberately omitted here — the badge above already shows
                // RSI from sig.rsi_14 (the job-cached AssetSnapshot value). Showing
                // both would put two differently-derived RSI numbers in one card;
                // MACD/signal/volatility have no existing display, so only those
                // are new here.
                <div style={{
                    display: 'flex',
                    gap: 16,
                    padding: '10px 0',
                    borderTop: '1px solid rgba(255,255,255,0.05)',
                    fontSize: 11.5,
                    fontFamily: 'var(--font-mono)',
                    color: 'var(--ink-40)'
                }}>
                    <span>MACD <span
                        style={{color: 'var(--ink-10)'}}>{techState.data.macd != null ? techState.data.macd.toFixed(3) : '—'}</span></span>
                    <span>Signal <span
                        style={{color: 'var(--ink-10)'}}>{techState.data.macd_signal != null ? techState.data.macd_signal.toFixed(3) : '—'}</span></span>
                    <span>Volatility <span
                        style={{color: 'var(--ink-10)'}}>{techState.data.volatility != null ? (techState.data.volatility * 100).toFixed(2) + '%' : '—'}</span></span>
                </div>
            )}
            {techState.error && (
                <div style={{
                    padding: '10px 0',
                    borderTop: '1px solid rgba(255,255,255,0.05)',
                    fontSize: 11,
                    color: 'var(--ink-40)'
                }}>
                    Technicals unavailable: {techState.error}
                </div>
            )}
            <div style={{paddingTop: 10, marginTop: 2, borderTop: '1px solid rgba(255,255,255,0.05)', fontSize: 11, color: 'var(--ink-40)'}}>
                Signals are inputs only — decisions surface in{' '}
                <button onClick={onNavigateRecs} className="du3-cta ghost" style={{padding: '0 4px', height: 'auto', fontSize: 11}}>Recommendations →</button>
            </div>
        </SectionCard>
    );
}

/* ── AnalystSection ───────────────────────────────────────────── */
// Third-party Yahoo analyst consensus — distinct from AITakeSection's
// Aureon-generated narrative below. Not every symbol has analyst coverage
// (e.g. crypto, small-caps) — an empty response is a normal, non-error state.
function AnalystSection({ticker}) {
    const [state, setState] = useState(mkL());
    const [attempt, setAttempt] = useState(0);

    useEffect(() => {
        apiService.getAssetAnalystSignals(ticker)
            .then(d => setState(mkD(d)))
            .catch(e => setState(mkE(e)));
    }, [ticker, attempt]);

    const retry = useCallback(() => setAttempt(a => a + 1), []);
    const d = state.data;
    const latestTrend = d?.recommendation_trend?.[0];
    const hasCoverage = d && (latestTrend || d.upgrade_downgrade_history?.length || d.target_price_mean != null);
    const status = state.loading ? 'loading' : state.error ? 'error' : !hasCoverage ? 'empty' : 'ok';

    const fp = (n, dp = 2) => n != null ? Number(n).toLocaleString(undefined, {
        minimumFractionDigits: dp,
        maximumFractionDigits: dp
    }) : '—';
    const fmtDate = (iso) => iso ? new Date(iso).toLocaleDateString('en-US', {
        month: 'short',
        day: 'numeric',
        year: 'numeric'
    }) : '—';

    const targetCells = [
        ['Target low', fp(d?.target_price_low)],
        ['Target mean', fp(d?.target_price_mean)],
        ['Target high', fp(d?.target_price_high)],
        ['Recommendation', d?.recommendation_key ? d.recommendation_key.toUpperCase() : '—'],
        ['Analysts', d?.analyst_count ?? '—'],
    ];

    const trendCells = latestTrend ? [
        ['Strong buy', latestTrend.strong_buy], ['Buy', latestTrend.buy], ['Hold', latestTrend.hold],
        ['Sell', latestTrend.sell], ['Strong sell', latestTrend.strong_sell],
    ] : [];

    return (
        <SectionCard id="section-analyst" eyebrow="Consensus" title="Analyst Signals" status={status} retry={retry}>
            <div style={{display: 'grid', gridTemplateColumns: 'repeat(5,1fr)', gap: '14px 20px'}}>
                {targetCells.map(([k, v]) => (
                    <div key={k}>
                        <div style={{
                            fontSize: 10,
                            letterSpacing: '0.13em',
                            textTransform: 'uppercase',
                            color: 'var(--ink-40)',
                            fontWeight: 600
                        }}>{k}</div>
                        <div style={{
                            fontFamily: 'var(--font-mono)',
                            fontSize: 15,
                            fontWeight: 500,
                            color: v === '—' ? 'var(--ink-40)' : 'var(--ink-00)',
                            marginTop: 4
                        }}>{v}</div>
                    </div>
                ))}
            </div>

            {trendCells.length > 0 && (
                <div style={{marginTop: 16, paddingTop: 14, borderTop: '1px solid rgba(255,255,255,0.05)'}}>
                    <div style={{
                        fontSize: 10.5,
                        letterSpacing: '0.1em',
                        textTransform: 'uppercase',
                        color: 'var(--ink-40)',
                        marginBottom: 8
                    }}>Recommendation trend (current)
                    </div>
                    <div style={{display: 'flex', gap: 18, fontFamily: 'var(--font-mono)', fontSize: 12.5}}>
                        {trendCells.map(([k, v]) => (
                            <span key={k} style={{color: 'var(--ink-10)'}}>{v ?? '—'} <span
                                style={{color: 'var(--ink-40)', fontSize: 10.5}}>{k}</span></span>
                        ))}
                    </div>
                </div>
            )}

            {d?.upgrade_downgrade_history?.length > 0 && (
                <div style={{marginTop: 16, paddingTop: 14, borderTop: '1px solid rgba(255,255,255,0.05)'}}>
                    <div style={{
                        fontSize: 10.5,
                        letterSpacing: '0.1em',
                        textTransform: 'uppercase',
                        color: 'var(--ink-40)',
                        marginBottom: 8
                    }}>Recent rating changes
                    </div>
                    <div style={{display: 'flex', flexDirection: 'column', gap: 7}}>
                        {d.upgrade_downgrade_history.slice(0, 8).map((h, i) => (
                            <div key={i} style={{display: 'flex', alignItems: 'baseline', gap: 10, fontSize: 12}}>
                                <span style={{
                                    fontFamily: 'var(--font-mono)',
                                    fontSize: 10.5,
                                    color: 'var(--ink-40)',
                                    width: 80,
                                    flexShrink: 0
                                }}>{fmtDate(h.date)}</span>
                                <span style={{color: 'var(--ink-10)', flexShrink: 0}}>{h.firm || 'Unknown firm'}</span>
                                <span
                                    style={{color: 'var(--ink-40)'}}>{h.from_grade || '—'} → {h.to_grade || '—'}</span>
                                {h.current_price_target ? <span style={{
                                    marginLeft: 'auto',
                                    fontFamily: 'var(--font-mono)',
                                    fontSize: 11,
                                    color: 'var(--ink-40)'
                                }}>${fp(h.current_price_target, 0)}</span> : null}
                            </div>
                        ))}
                    </div>
                </div>
            )}
        </SectionCard>
    );
}

/* ── AITakeSection ────────────────────────────────────────────── */
function AITakeSection({ticker, rec, active, apply, openModal}) {
    const {undo}=useApp();
    const navigate=useNavigate();
    const analysis = useAssetAnalysis(ticker);
    const d = analysis.data;
    return (
        <section id="section-ai" className="layer-1" style={{padding: 22, marginBottom: 20}}>
            <div style={{display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12}}>
                <h2 style={{margin: 0}}>AI Analysis</h2>
                <button className="du3-cta primary" onClick={analysis.run} disabled={analysis.pending}>
                    {analysis.pending ? 'Analyzing…' : 'Run AI analysis'}
                </button>
            </div>
            {analysis.pending && <p role="status">Analysis {analysis.status === 'running' ? 'running' : 'queued'}. You can leave this page and return.</p>}
            {analysis.error && <p role="alert" style={{color: 'var(--crimson-500)'}}>{analysis.error.message}</p>}
            {!!analysis.warnings.length && <p role="status" className="research-note">Some older analysis records need a schema review. Their source records are kept; valid saved analysis remains available.</p>}
            {analysis.loading && <p>Loading saved analysis…</p>}
            {!analysis.loading && !d && !analysis.pending && <p>No saved analysis yet. Run analysis using the available asset data.</p>}
            {d && <>
                <small>Saved research snapshot; prices and indicators may have changed since generation. Run analysis for updated evidence.{d.price_snapshot && <span> Price used: {d.price_snapshot.value} {d.price_snapshot.currency} · {d.price_snapshot.source || 'Unknown source'} · {d.price_snapshot.as_of ? new Date(d.price_snapshot.as_of).toLocaleString() : 'Observation date unknown'}.</span>}</small>
                <p style={{lineHeight: 1.6, whiteSpace: 'pre-wrap'}}>{d.take.split(/\s+/).slice(0, 70).join(' ')}{d.take.split(/\s+/).length > 70 ? '…' : ''}</p>
                {d.take.split(/\s+/).length > 70 && <details><summary>Read full analysis</summary><p style={{whiteSpace: 'pre-wrap'}}>{d.take}</p></details>}
                <div style={{fontSize: 12, color: 'var(--ink-30)'}}>
                    {d.recommended_action ? `Research view: ${d.recommended_action}` : 'Insufficient evidence for a directional recommendation'}
                    {d.generated_at && ` · ${new Date(d.generated_at).toLocaleString()}`} {d.model && ` · ${d.model}`}
                </div>
                {!!d.missing_data?.length && <details style={{marginTop: 12}}><summary>Data gaps ({d.missing_data.length})</summary><ul>{d.missing_data.map(item => <li key={item}>{item}</li>)}</ul></details>}
                {!!d.evidence_refs?.length && <div style={{fontSize: 12, marginTop: 8}}>Evidence: {d.evidence_refs.join(', ')}</div>}
            </>}
            {analysis.history.length > 1 && <details style={{marginTop: 14}}><summary>Saved analysis history ({analysis.history.length})</summary>{analysis.history.slice(1).map(entry => <div key={entry.generation_id} style={{marginTop: 12}}><small>{new Date(entry.generated_at).toLocaleString()}</small><p>{entry.take}</p></div>)}</details>}
            {rec && <div style={{marginTop: 16}}><DecisionUnit rec={rec} activeIds={active} onCommit={apply} onUndo={undo} onResolveConflict={() => navigate('/decisions?tab=recommendations')} openModal={openModal} /></div>}
        </section>
    );
}

/* ── NewsSection ──────────────────────────────────────────────── */
function NewsSection({ticker}) {
    const [refreshing,setRefreshing]=useState(false);
    const [refreshError,setRefreshError]=useState(null);
    const refresh=async()=>{setRefreshing(true);setRefreshError(null);try{const r=await apiService.refreshNewsForSymbol(ticker);setState(mkD(r.items));}catch(e){setRefreshError(e.message);}finally{setRefreshing(false);}};
    const [state, setState] = useState(mkL());
    const [attempt, setAttempt] = useState(0);

    useEffect(() => {
        apiService.fetchNewsForSymbol(ticker)
            .then(d => setState(mkD(Array.isArray(d) ? d : [])))
            .catch(e => setState(mkE(e)));
    }, [ticker, attempt]);

    const retry = useCallback(() => setAttempt(a => a + 1), []);
    const items = state.data || [];
    const isEmpty = !state.loading && !state.error && items.length === 0;
    const status = state.loading ? 'loading' : state.error ? 'error' : isEmpty ? 'empty' : 'ok';

    const sentCol = {
        positive: 'var(--sage-500)',
        negative: 'var(--crimson-500)',
        neutral: 'var(--ink-40)',
    };

    const getSentiment = (score) => {
        if (score == null) return 'unassessed';
        if (score > 0.1)  return 'positive';
        if (score < -0.1) return 'negative';
        return 'neutral';
    };

    const fmtAgo = (ts) => {
        if (!ts) return '';
        return new Date(ts).toLocaleDateString('en-US', {month: 'short', day: 'numeric'});
    };

    return (
        <SectionCard
            id="section-news" eyebrow="Market" title="News" status={status} retry={retry}
            action={<div><button className="du3-cta ghost" disabled={refreshing} onClick={refresh}>{refreshing?'Fetching news…':'Refresh news'}</button>{refreshError && <p role="alert">{refreshError}</p>}</div>}
            meta={status === 'ok' ? <span style={{fontFamily: 'var(--font-mono)', fontSize: 10.5, color: 'var(--ink-40)'}}>{items.length} article{items.length !== 1 ? 's' : ''}</span> : null}
        >
            <div style={{display: 'flex', flexDirection: 'column'}}>
                {items.map((item, i) => {
                    const sent = getSentiment(item.sentiment_score);
                    return (
                        <div key={item.id || i} style={{padding: '12px 0', borderBottom: i < items.length - 1 ? '1px solid rgba(255,255,255,0.04)' : 'none', display: 'flex', alignItems: 'flex-start', gap: 12}}>
                            <div style={{flex: 1, minWidth: 0}}>
                                <div style={{display: 'flex', alignItems: 'center', gap: 6, marginBottom: 5, flexWrap: 'wrap'}}>
                                    {item.source && <span style={{fontSize: 11, color: 'var(--ink-40)'}}>{item.source} · {fmtAgo(item.published_at)}</span>}
                                </div>
                                <div style={{fontSize: 13, color: 'var(--ink-10)', lineHeight: 1.5, letterSpacing: '-0.005em'}}>{item.title}</div>
                                {item.summary && (
                                    <div style={{fontSize: 11.5, color: 'var(--ink-30)', marginTop: 4, lineHeight: 1.5}}>{item.summary}</div>
                                )}
                            </div>
                            <span
                                title={sent === 'unassessed' ? 'Sentiment not assessed' : undefined}
                                style={sent === 'unassessed'
                                    ? {width: 6, height: 6, borderRadius: 999, flexShrink: 0, marginTop: 6, background: 'transparent', border: '1px solid var(--ink-40)', boxSizing: 'border-box'}
                                    : {width: 6, height: 6, borderRadius: 999, flexShrink: 0, marginTop: 6, background: sentCol[sent]}}
                            />
                        </div>
                    );
                })}
            </div>
        </SectionCard>
    );
}

/* ── ThemesSection ────────────────────────────────────────────── */
function ThemesSection({ticker, navigate}) {
    const [state, setState] = useState(mkL());
    const [attempt, setAttempt] = useState(0);

    useEffect(() => {
        apiService.getThemesForSymbol(ticker)
            .then(d => setState(mkD(Array.isArray(d) ? d : [])))
            .catch(e => setState(mkE(e)));
    }, [ticker, attempt]);

    const retry = useCallback(() => setAttempt(a => a + 1), []);
    const themes = state.data || [];
    const isEmpty = !state.loading && !state.error && themes.length === 0;
    const status = state.loading ? 'loading' : state.error ? 'error' : isEmpty ? 'empty' : 'ok';

    return (
        <SectionCard
            id="section-themes" eyebrow="Context" title="Related Themes" status={status} retry={retry}
            meta={<span style={{fontFamily: 'var(--font-mono)', fontSize: 10.5, color: 'var(--ink-40)'}}>{themes.length} related</span>}
        >
            <div style={{display: 'flex', flexDirection: 'column'}}>
                {themes.map((t, i) => {
                    const ret = t.ret1m;
                    const trendCol = ret > 0 ? 'var(--sage-500)' : ret < 0 ? 'var(--crimson-500)' : 'var(--ink-40)';
                    const trendGlyph = ret > 0 ? '↑' : ret < 0 ? '↓' : '→';
                    return (
                        <button key={t.id} onClick={() => navigate('/markets/themes/' + t.id)}
                            style={{display: 'flex', alignItems: 'center', gap: 14, padding: '11px 0', background: 'none', border: 'none', cursor: 'pointer', textAlign: 'left', borderBottom: i < themes.length - 1 ? '1px solid rgba(255,255,255,0.04)' : 'none', width: '100%', transition: 'opacity 120ms'}}
                            onMouseEnter={e => e.currentTarget.style.opacity = '0.70'}
                            onMouseLeave={e => e.currentTarget.style.opacity = '1'}>
                            <div style={{flex: 1, minWidth: 0}}>
                                <div style={{fontSize: 13.5, color: 'var(--ink-00)', fontWeight: 500}}>{t.name}</div>
                                {t.desc && <div style={{fontSize: 11.5, color: 'var(--ink-40)', marginTop: 2}}>{t.desc}</div>}<small title={t.correlation_method}>Correlation: {t.correlation == null ? 'unavailable' : t.correlation.toFixed(2)} · {t.samples || 0} matched returns</small>
                            </div>
                            <span style={{fontSize: 11, color: trendCol, fontFamily: 'var(--font-mono)', width: 60, textAlign: 'right', flexShrink: 0}}>
                                {ret == null ? (t.weight == null ? '—' : `${(t.weight * 100).toFixed(1)}% weight`) : `${trendGlyph} ${(Math.abs(ret)*100).toFixed(1)}%`}
                            </span>
                            <IcoExternal sz={10}/>
                        </button>
                    );
                })}
            </div>
        </SectionCard>
    );
}

/* ── Period map ───────────────────────────────────────────────── */
const PERIOD_DAYS = {'1D': 1, '1W': 7, '1M': 30, '3M': 90, '1Y': 365, 'ALL': 1825};

/* ── AssetDetail (main) ───────────────────────────────────────── */
export default function AssetDetail() {
    const fmt = useFmtMoney();
    const {ticker} = useParams();
    const headerAnalysis = useAssetAnalysis(ticker);
    const canonicalQuote = useAssetQuote(ticker);
    const qc = useQueryClient();
    const navigate = useNavigate();
    const {allRecs, active, apply} = useApp();
    const {holdings, classLabel, netWorth, loading: holdingsLoading} = useAureonData();
    const v4 = useV4();
    const [modal, setModal] = useState(null);
    const [period, setPeriod] = useState('1M');
    const chartQuery = useQuery({queryKey:['asset-chart',ticker,period],queryFn:()=>apiService.fetchChartData(ticker,PERIOD_DAYS[period] ?? 30),staleTime:30000});
    const chartSeries = chartQuery.data?.length ? chartQuery.data.map(c=>c.close) : null;
    const [assetState, setAssetState] = useState(mkL());
    const [refreshing, setRefreshing] = useState(false);
    const [refreshRevision, setRefreshRevision] = useState(0);
    const historyBackfill=useHistoryBackfill(ticker);
    const backfilling=historyBackfill.pending;
    const historyRevision=historyBackfill.status==='SUCCESS'?historyBackfill.taskId:'';
    const generating = headerAnalysis.pending;

    const h = holdings.find(x => x.ticker === ticker);

    /* Load main asset data */
    useEffect(() => {
        apiService.fetchAureonAsset(ticker)
            .then(d => setAssetState(d ? mkD(d) : mkE('Asset not found')))
            .catch(e => setAssetState(mkE(e)));
    }, [ticker, refreshRevision, historyRevision]);

    const currency = canonicalQuote.data?.currency || h?.currency || assetState.data?.currency || 'USD';

    /* Derive display asset: prefer portfolio holding, then API data */
    const raw = assetState.data;
    const baseDisplayAsset = h
        ? h
        : raw
        ? {
            ticker: raw.ticker || ticker,
            name:   raw.name   || ticker,
            class:  raw.class  || 'stocks',
            tier:   null,
            price:  raw.currentPrice ?? raw.price ?? 0,
            dayPct: raw.dayPct ?? null,
            sector: raw.sector || null,
            cost: 0, qty: 0, beta: null, spark: raw.spark || [],
          }
        : null;

    const displayAsset = baseDisplayAsset && canonicalQuote.data?.price != null && !['manual','epf_estimated','statement'].includes(h?.priceSource)
        ? {...baseDisplayAsset, price:canonicalQuote.data.price, dayPct:canonicalQuote.data.day_change_pct ?? null} : baseDisplayAsset;

    useChatContextLabel('signal', ticker, displayAsset?.name);

    /* Page-level loading / not-found states */
    if (assetState.loading && !h && (holdingsLoading || !displayAsset)) {
        return (
            <>
                <div style={{display: 'flex', alignItems: 'center', gap: 8, fontSize: 11.5, color: 'var(--ink-40)', marginBottom: 14, opacity: 0.4}}>
                    <span>Assets</span><span>/</span><span>···</span>
                </div>
                <div style={{display: 'flex', alignItems: 'center', gap: 14, paddingBottom: 20, borderBottom: '1px solid rgba(255,255,255,0.05)', marginBottom: 22}}>
                    <div style={{width: 48, height: 48, borderRadius: 10, background: 'rgba(255,255,255,0.06)'}}/>
                    <div style={{display: 'flex', flexDirection: 'column', gap: 10}}>
                        <div style={{width: 180, height: 18, borderRadius: 4, background: 'rgba(255,255,255,0.07)', animation: 'pulse 1.2s ease-in-out infinite'}}/>
                        <div style={{width: 280, height: 13, borderRadius: 4, background: 'rgba(255,255,255,0.04)', animation: 'pulse 1.2s ease-in-out infinite 0.15s'}}/>
                    </div>
                </div>
                <style>{`@keyframes pulse{0%,100%{opacity:1}50%{opacity:0.4}}`}</style>
            </>
        );
    }

    if (!displayAsset) {
        return (
            <div style={{padding: 40, color: 'var(--ink-30)'}}>
                Asset not found.{' '}
                <button className="du3-cta ghost" onClick={() => navigate('/assets')}>Back to assets</button>
            </div>
        );
    }

    const series = chartSeries;
    const v      = h ? valueOf(h) : 0;
    const pl     = h ? plOf(h) : 0;
    const plPct  = h ? plPctOf(h) : 0;
    // cost_basis positions have price === avg cost by construction — their P/L
    // is a fabricated 0.0%, not a real flat return. Suppress it (value/text and
    // the gain/loss colouring below).
    const plHidden = !h || h.cost <= 0 || ['cost_basis','statement','epf_estimated'].includes(h.priceSource);
    // netWorth is INR-normalized (useAureonData); v is in h's native currency,
    // so the weight ratio needs v converted to the same base before dividing.
    const wt     = h && netWorth > 0 ? valueOfBase(h, v4?.fxRates) / netWorth : 0;
    const rec    = allRecs.find(r => r.scope?.kind === 'asset' && r.scope.ref === ticker && active.includes(r.id));
    const openModal = (r, onConfirm) => setModal({rec: r, onConfirm});

    const handleGenerateSignal = headerAnalysis.run;
    const handleRefresh = () => {
        if (refreshing) return;
        setRefreshing(true);
        apiService.refreshAssetData(ticker).then(response => {
            qc.setQueryData(['asset-fundamentals', ticker], response.fundamentals);
            qc.invalidateQueries({queryKey: ['portfolio']});
            qc.invalidateQueries({queryKey:['asset-quote',ticker]});
            qc.invalidateQueries({queryKey:['asset-chart',ticker]});
            setRefreshRevision(r => r + 1);
            qc.invalidateQueries({queryKey: ['asset-analysis', ticker]});
            const failures = Object.entries(response.steps).filter(([, result]) => result.status === 'error' || result.status === 'unavailable');
            if (failures.length) toast.error(`Some asset data remains unavailable: ${failures.map(([name]) => name).join(', ')}`);
            else toast.success('Asset data refreshed');
        }).catch(err => toast.error(err.message)).finally(() => setRefreshing(false));
    };

    const handleBackfill = historyBackfill.start;

    /* ── Header action buttons ─────────────────────────────────── */
    const headerActions = (
        <div style={{display: 'flex', flexDirection: 'column', gap: 6, minWidth: 208}}>
            <button disabled={generating} onClick={handleGenerateSignal}
                style={{display: 'inline-flex', alignItems: 'center', gap: 7, height: 32, padding: '0 14px', borderRadius: 7, width: '100%', justifyContent: 'flex-start', background: generating ? 'transparent' : 'rgba(201,168,106,0.08)', border: '1px solid rgba(201,168,106,0.22)', color: generating ? 'var(--ink-40)' : 'var(--aurum-100)', fontSize: 12.5, fontFamily: 'var(--font-ui)', cursor: generating ? 'default' : 'pointer', fontWeight: 500}}>
                {generating ? <IcoSpin sz={12}/> : <IcoZap sz={13}/>}
                {generating ? 'Analyzing…' : 'Run AI analysis'}
            </button>
            <button disabled={refreshing} onClick={handleRefresh}
                style={{display: 'inline-flex', alignItems: 'center', gap: 7, height: 32, padding: '0 14px', borderRadius: 7, width: '100%', justifyContent: 'flex-start', background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(255,255,255,0.10)', color: refreshing ? 'var(--ink-40)' : 'var(--ink-20)', fontSize: 12.5, fontFamily: 'var(--font-ui)', cursor: refreshing ? 'default' : 'pointer', fontWeight: 500}}>
                {refreshing ? <IcoSpin sz={12}/> : <IcoRefresh sz={13}/>}
                {refreshing ? 'Refreshing…' : 'Refresh Market Data'}
            </button>
            <button disabled={backfilling} onClick={handleBackfill}
                style={{display: 'inline-flex', alignItems: 'center', gap: 7, height: 32, padding: '0 14px', borderRadius: 7, width: '100%', justifyContent: 'flex-start', background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(255,255,255,0.10)', color: backfilling ? 'var(--ink-40)' : 'var(--ink-20)', fontSize: 12.5, fontFamily: 'var(--font-ui)', cursor: backfilling ? 'default' : 'pointer', fontWeight: 500}}>
                {backfilling ? <IcoSpin sz={12}/> : <IcoHistory sz={13}/>}
                {backfilling ? 'Updating history…' : 'Update price history'}
            </button>
        </div>
    );

    return (
        <>
            {/* ── Breadcrumb ─────────────────────────────────────── */}
            <div style={{display: 'flex', alignItems: 'center', gap: 8, fontSize: 11.5, color: 'var(--ink-40)', marginBottom: 14}}>
                <button onClick={() => navigate('/assets')} className="du3-cta ghost" style={{padding: '2px 6px', height: 'auto', fontSize: 11.5}}>Assets</button>
                <span>/</span>
                <button onClick={() => navigate('/assets')} className="du3-cta ghost" style={{padding: '2px 6px', height: 'auto', fontSize: 11.5}}>{classLabel[displayAsset.class] || displayAsset.class}</button>
                <span>/</span>
                <span style={{color: 'var(--ink-10)', fontFamily: 'var(--font-mono)'}}>{displayAsset.ticker}</span>
            </div>

            <nav className="research-tabs" aria-label="Asset research sections">{[['quote','Overview'],['fundamentals','Financials'],['technical','Technicals'],['analyst','Analysts'],['ai','AI analysis'],['news','News']].map(([id,label])=><a key={id} href={`#section-${id}`}>{label}</a>)}</nav>
            {/* ── Asset header ───────────────────────────────────── */}
            <div style={{display: 'flex', alignItems: 'flex-start', gap: 24, paddingBottom: 20, borderBottom: '1px solid rgba(255,255,255,0.05)', marginBottom: 22, flexWrap: 'wrap'}}>
                <div style={{display: 'flex', alignItems: 'center', gap: 14, minWidth: 0}}>
                    <div style={{
                        width: 48, height: 48, borderRadius: 10, flexShrink: 0,
                        display: 'flex', alignItems: 'center', justifyContent: 'center',
                        background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(255,255,255,0.08)',
                        fontFamily: 'var(--font-mono)', fontSize: 13, fontWeight: 600, color: 'var(--ink-00)', letterSpacing: '0.04em',
                    }}>{displayAsset.ticker.slice(0, 4)}</div>
                    <div style={{minWidth: 0}}>
                        <div style={{display: 'flex', alignItems: 'baseline', gap: 10, flexWrap: 'wrap'}}>
                            <span style={{fontFamily: 'var(--font-mono)', fontSize: 22, fontWeight: 600, color: 'var(--ink-00)', letterSpacing: '0.04em'}}>{displayAsset.name || displayAsset.ticker}</span>
                            <TierChip tier={displayAsset.tier}/>
                            {!h && (
                                <span style={{display: 'inline-block', background: 'rgba(122,168,212,0.10)', border: '1px solid rgba(122,168,212,0.25)', borderRadius: 999, padding: '3px 10px', color: 'var(--azure-500,#7AA8D4)', fontSize: 11, fontWeight: 600, letterSpacing: '0.10em', textTransform: 'uppercase'}}>Not in portfolio</span>
                            )}
                        </div>
                        {displayAsset.name !== displayAsset.ticker && (
                            <div style={{fontFamily: 'var(--font-heading)', fontSize: 18, fontWeight: 600, color: 'var(--ink-10)', letterSpacing: '-0.01em', marginTop: 2}}>{displayAsset.ticker}</div>
                        )}
                        <div style={{fontSize: 11.5, color: 'var(--ink-40)', marginTop: 4}}>
                            {classLabel[displayAsset.class] || displayAsset.class}{displayAsset.sector ? ` · ${displayAsset.sector}` : ''}
                        </div>
                    </div>
                </div>
                <div style={{flex: 1, minWidth: 80}}/>
                <div style={{textAlign: 'left'}}>
                    <div style={{display: 'flex', alignItems: 'center', gap: 8}}>
                        <Eyebrow>Last price</Eyebrow>
                        {displayAsset.priceSource === 'epf_estimated' && <EpfEstimateBadge basis={displayAsset.epfEstimateBasis}/>}
                        {displayAsset.priceSource === 'cost_basis' && <CostBasisBadge/>}
                    </div>
                    <div style={{fontFamily: 'var(--font-mono)', fontSize: 36, fontWeight: 500, color: 'var(--ink-00)', marginTop: 6, lineHeight: 1, letterSpacing: '-0.015em'}}>
                        <span data-testid="asset-current-price">{fmt(displayAsset.price, currency, {dp: 2})}</span>
                    </div>
                    <div style={{fontFamily: 'var(--font-mono)', fontSize: 13, color: (isFutures(displayAsset) || displayAsset.dayPct == null) ? 'var(--ink-50)' : displayAsset.dayPct >= 0 ? 'var(--sage-500)' : 'var(--crimson-500)', marginTop: 6}}>
                        {(isFutures(displayAsset) || displayAsset.dayPct == null) ? '—' : `${displayAsset.dayPct >= 0 ? '▲' : '▼'} ${(Math.abs(displayAsset.dayPct) * 100).toFixed(2)}% change`}
                    </div>
                </div>
                <div style={{display: 'flex', flexDirection: 'column', gap: 8, alignSelf: 'flex-start', minWidth: 150}}>
                    {headerActions}
                </div>
            </div>

            {/* ── Overview ─────────────────────────────────────────── */}
            <div style={{marginBottom: 20}}>
                <Eyebrow>Overview</Eyebrow>

                {displayAsset.tier !== 'passive' && (
                    <section className="layer-1" style={{padding: '14px 18px 4px', marginTop: 10}}>
                        <div style={{display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6}}>
                            <div>
                                <div style={{fontFamily: 'var(--font-heading)', fontSize: 14, fontWeight: 600, color: 'var(--ink-00)'}}>Price · {period} · {currency}</div>
                            </div>
                            <div style={{display: 'flex', gap: 0}}>
                                {['1D', '1W', '1M', '3M', '1Y', 'ALL'].map(p => (
                                    <button key={p} onClick={() => setPeriod(p)} style={{padding: '4px 10px', fontSize: 11, fontFamily: 'var(--font-mono)', background: p === period ? 'rgba(201,168,106,0.12)' : 'transparent', color: p === period ? 'var(--aurum-100)' : 'var(--ink-30)', border: 'none', cursor: 'pointer', borderRadius: 4}}>{p}</button>
                                ))}
                            </div>
                        </div>
                        {chartQuery.isPending ? <p>Loading chart…</p> : chartQuery.error ? <p role="alert">Chart unavailable. <button onClick={()=>chartQuery.refetch()}>Retry chart</button></p> : series ? <><PriceChart series={series} height={200}/>{chartQuery.data?.at(-1)?.time && <small>Latest chart observation: {new Date(chartQuery.data.at(-1).time*1000).toLocaleString()} · native {currency}</small>}</> : <p>No observations in this period.</p>}
                    </section>
                )}

                {h ? (
                    <section className="layer-1" style={{padding: '14px 18px', marginTop: 12}}>
                        <Eyebrow>Position</Eyebrow>
                        <div style={{display: 'grid', gridTemplateColumns: 'repeat(5,1fr)', gap: 24, marginTop: 12}}>
                            {[
                                ['Quantity',   h.qty.toLocaleString(undefined, {maximumFractionDigits: 4})],
                                ['Avg cost',   fmt(h.cost, currency, {dp: 2})],
                                ['Value',      fmt(v, currency, {dp: 0})],
                                ['Unreal P/L', !plHidden ? (pl >= 0 ? '+' : '−') + fmt(Math.abs(pl), currency, {dp: 0}) + ' · ' + (plPct >= 0 ? '+' : '−') + (Math.abs(plPct) * 100).toFixed(1) + '%' : '—'],
                                ['Weight',     netWorth > 0 ? (wt * 100).toFixed(2) + '%' : '—'],
                            ].map(([k, val], i) => (
                                <div key={k}>
                                    <div style={{fontSize: 10, letterSpacing: '0.13em', textTransform: 'uppercase', color: 'var(--ink-40)', fontWeight: 600}}>{k}</div>
                                    <div style={{fontFamily: 'var(--font-mono)', fontSize: 18, fontWeight: 500, color: i === 3 && !plHidden && pl < 0 ? 'var(--crimson-500)' : i === 3 && !plHidden && pl >= 0 ? 'var(--sage-500)' : 'var(--ink-00)', marginTop: 5, letterSpacing: '-0.01em'}}>{val}</div>
                                </div>
                            ))}
                        </div>
                    </section>
                ) : (
                    <section className="layer-1" style={{padding: '13px 18px', marginTop: 12, display: 'flex', alignItems: 'center', gap: 10}}>
                        <div style={{flex: 1, fontSize: 13, color: 'var(--ink-30)'}}>This asset is not in your portfolio.</div>
                        <button className="du3-cta ghost">Add to Watchlist</button>
                        <button onClick={() => navigate('/transactions')} style={{height: 32, padding: '0 14px', borderRadius: 6, cursor: 'pointer', fontSize: 13, fontFamily: 'var(--font-ui)', fontWeight: 500, background: 'rgba(201,168,106,0.14)', border: '1px solid rgba(201,168,106,0.35)', color: 'var(--aurum-100)'}}>Record transaction</button>
                    </section>
                )}
            </div>

            <div style={{height: 1, background: 'rgba(255,255,255,0.04)', marginBottom: 20}}/>

            {/* ── Independent section cards (key=ticker forces remount on navigation) ── */}
            <QuoteSection key={'q-' + ticker + refreshRevision + historyRevision} ticker={ticker} price={displayAsset.price}/>
            <FundamentalsSection key={'f-' + ticker} ticker={ticker} onRefreshed={() => { setRefreshRevision(r => r + 1); qc.invalidateQueries({queryKey: ['portfolio']}); }}/>
            <TechnicalSection
                key={'t-' + ticker + refreshRevision + historyRevision}
                ticker={ticker}
                allRecs={allRecs}
                onNavigateRecs={() => navigate('/recommendations')}
            />
            <AnalystSection key={'an-' + ticker + refreshRevision + historyRevision} ticker={ticker}/>
            <AITakeSection
                key={'ai-' + ticker}
                ticker={ticker}
                rec={rec}
                active={active}
                apply={apply}
                openModal={openModal}
            />
            <NewsSection key={'n-' + ticker + refreshRevision + historyRevision} ticker={ticker}/>
            <ThemesSection key={'th-' + ticker} ticker={ticker} navigate={navigate}/>

            <div style={{height: 40}}/>

            {modal && (
                <ActionConfirmationModal
                    rec={modal.rec}
                    onCancel={() => setModal(null)}
                    onConfirm={() => { modal.onConfirm?.(); setModal(null); }}
                />
            )}
        </>
    );
}
