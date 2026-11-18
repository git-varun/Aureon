import React, {useEffect, useMemo, useState, useCallback} from 'react';
import {useNavigate} from 'react-router-dom';
import {Sparkline} from '@/components/aureon/ui';
import {ErrorState} from '../../components/aureon/ds';
import {apiService} from '@/api/apiService';
import {useFmtMoney} from '@/hooks/useFmtMoney';

/* ── Skeleton primitives ─────────────────────────────────────── */
const SkeletonBar = ({w = '100%', h = 12, r = 4, style = {}}) => (
    <div style={{
        width: w, height: h, borderRadius: r, flexShrink: 0,
        background: 'rgba(255,255,255,0.055)',
        animation: 'skelPulse 1.5s ease-in-out infinite alternate',
        ...style,
    }}/>
);
const SkeletonCard = ({h = 96}) => (
    <div style={{
        borderRadius: 8, background: 'rgba(255,255,255,0.025)',
        border: '1px solid rgba(255,255,255,0.05)',
        padding: '14px 16px', height: h,
        display: 'flex', flexDirection: 'column', gap: 10, justifyContent: 'space-between',
    }}>
        <SkeletonBar w="55%" h={10}/>
        <SkeletonBar w="75%" h={22}/>
        <SkeletonBar w="38%" h={10}/>
    </div>
);

/* ── Section wrapper ─────────────────────────────────────────── */
const MktSection = ({eyebrow, title, meta, action, children, mb = 24}) => (
    <section style={{marginBottom: mb}}>
        <div style={{display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 16, margin: '0 0 12px'}}>
            <div>
                {eyebrow && (
                    <div style={{fontSize: 10.5, letterSpacing: '0.14em', textTransform: 'uppercase', color: 'var(--ink-40)', fontWeight: 600, marginBottom: 3}}>
                        {eyebrow}
                    </div>
                )}
                <h2 style={{margin: 0, fontFamily: 'var(--font-heading)', fontSize: 18, fontWeight: 600, color: 'var(--ink-00)', letterSpacing: '-0.01em'}}>
                    {title}
                </h2>
            </div>
            <div style={{display: 'flex', alignItems: 'center', gap: 12, flexShrink: 0}}>
                {meta && <span style={{fontFamily: 'var(--font-mono)', fontSize: 11, color: 'var(--ink-40)'}}>{meta}</span>}
                {action}
            </div>
        </div>
        {children}
    </section>
);

/* ── Section empty state ─────────────────────────────────────── */
const MktEmpty = ({msg, onClear}) => (
    <div style={{
        padding: '32px 24px', textAlign: 'center',
        border: '1px dashed rgba(255,255,255,0.08)', borderRadius: 10,
        background: 'rgba(255,255,255,0.01)',
    }}>
        <div style={{fontSize: 13, color: 'var(--ink-20)', fontFamily: 'var(--font-heading)', fontWeight: 600, marginBottom: 4}}>Nothing here</div>
        <div style={{fontSize: 12, color: 'var(--ink-40)', marginBottom: onClear ? 14 : 0}}>{msg}</div>
        {onClear && (
            <button onClick={onClear} className="du3-cta ghost" style={{height: 28, padding: '0 14px', fontSize: 11.5}}>Clear filters</button>
        )}
    </div>
);

/* ── Chip style ──────────────────────────────────────────────── */
const chipStyle = (on) => ({
    padding: '5px 11px', fontSize: 11.5, borderRadius: 999, cursor: 'pointer',
    whiteSpace: 'nowrap', fontFamily: 'var(--font-ui)',
    background: on ? 'rgba(201,168,106,0.14)' : 'rgba(255,255,255,0.03)',
    border: '1px solid ' + (on ? 'rgba(201,168,106,0.35)' : 'rgba(255,255,255,0.07)'),
    color: on ? 'var(--aurum-100)' : 'var(--ink-30)',
    fontWeight: on ? 500 : 400,
    transition: 'border-color 100ms, color 100ms, background 100ms',
});

const CLASS_LABEL = {stocks: 'Stocks', crypto: 'Crypto', bonds: 'Bonds', etf: 'ETFs', funds: 'Mutual funds', insurance: 'Insurance', commodity: 'Commodities'};

const REGIONS = [['IN', 'India'], ['US', 'United States'], ['EU', 'Europe'], ['AS', 'Asia'], ['ALL', 'All regions']];

/* ── MarketClock ─────────────────────────────────────────────── */
const MARKET_SESSIONS = {
    IN:  {tz: 'Asia/Kolkata',     label: 'NSE/BSE',     abbr: 'IST', open: 555,  close: 930},
    US:  {tz: 'America/New_York', label: 'NYSE/NASDAQ', abbr: 'ET',  open: 570,  close: 960},
    EU:  {tz: 'Europe/London',    label: 'LSE',         abbr: 'GMT', open: 480,  close: 990},
    AS:  {tz: 'Asia/Tokyo',       label: 'TSE',         abbr: 'JST', open: 540,  close: 900},
};

const _hhmm = (m) => String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');

const _sessionState = (date, s) => {
    const parts = new Intl.DateTimeFormat('en-GB', {
        timeZone: s.tz, hour: '2-digit', minute: '2-digit', hour12: false, weekday: 'short',
    }).formatToParts(date);
    const get = (t) => (parts.find(p => p.type === t) || {}).value || '';
    const hh = parseInt(get('hour'), 10), mm = parseInt(get('minute'), 10), wd = get('weekday');
    const mins = hh * 60 + mm;
    const isOpen = !['Sat', 'Sun'].includes(wd) && mins >= s.open && mins <= s.close;
    return {open: isOpen, now: _hhmm(mins), opensAt: _hhmm(s.open), closesAt: _hhmm(s.close)};
};

const MarketClock = ({region}) => {
    const [now, setNow] = useState(new Date());
    useEffect(() => {
        const t = setInterval(() => setNow(new Date()), 30000);
        return () => clearInterval(t);
    }, []);

    if (region === 'ALL') {
        const openCount = Object.values(MARKET_SESSIONS).filter(s => _sessionState(now, s).open).length;
        return (
            <div style={{display: 'flex', alignItems: 'center', gap: 8, fontFamily: 'var(--font-mono)', fontSize: 11, color: 'var(--ink-30)'}}>
                <span style={{width: 6, height: 6, borderRadius: 999,
                    background: openCount > 0 ? 'var(--sage-500)' : 'var(--ink-40)',
                    boxShadow: openCount > 0 ? '0 0 0 3px rgba(111,174,136,0.16)' : 'none'}}/>
                {openCount} of {Object.keys(MARKET_SESSIONS).length} sessions open
            </div>
        );
    }
    const s = MARKET_SESSIONS[region] || MARKET_SESSIONS.IN;
    const st = _sessionState(now, s);
    return (
        <div style={{display: 'flex', alignItems: 'center', gap: 8, fontFamily: 'var(--font-mono)', fontSize: 11, color: 'var(--ink-30)'}}>
            <span style={{width: 6, height: 6, borderRadius: 999,
                background: st.open ? 'var(--sage-500)' : 'var(--ink-40)',
                boxShadow: st.open ? '0 0 0 3px rgba(111,174,136,0.16)' : 'none'}}/>
            <span style={{color: st.open ? 'var(--sage-500)' : 'var(--ink-40)'}}>{s.label} {st.open ? 'open' : 'closed'}</span>
            <span style={{color: 'var(--ink-50)'}}>·</span>
            <span>{st.now} {s.abbr}</span>
            <span style={{color: 'var(--ink-50)'}}>·</span>
            <span>{st.open ? `closes ${st.closesAt}` : `opens ${st.opensAt}`}</span>
        </div>
    );
};

/* ── Sort header ─────────────────────────────────────────────── */
const SortHead = ({k, children, align, sort, onToggle}) => (
    <button onClick={() => onToggle(k)} style={{
        display: 'flex', alignItems: 'center', gap: 4,
        justifyContent: align === 'right' ? 'flex-end' : 'flex-start',
        background: 'none', border: 'none', padding: 0, cursor: 'pointer', font: 'inherit',
        fontSize: 10.5, letterSpacing: '0.12em', textTransform: 'uppercase', fontFamily: 'var(--font-ui)',
        color: sort.key === k ? 'var(--aurum-100)' : 'var(--ink-30)', fontWeight: 600,
    }}>
        {children}
        <span style={{fontSize: 9, opacity: sort.key === k ? 1 : 0.25}}>
            {sort.key === k ? (sort.dir === 'asc' ? '▲' : '▼') : '▼'}
        </span>
    </button>
);

/* ── Per-section state helpers ───────────────────────────────── */
const mkSection = (data) => ({loading: false, data, error: null});
const mkLoading = () => ({loading: true, data: null, error: null});
const mkError = (err) => ({loading: false, data: null, error: err?.message || 'Failed to load'});

/* ============================================================
   Markets page
   ============================================================ */
export default function Markets() {
    const fmt = useFmtMoney();
    const navigate = useNavigate();
    const [region, setRegion] = useState('IN');
    const [refreshing,setRefreshing] = useState(false);
    const [refreshMessage,setRefreshMessage] = useState(null);
    const [refreshTask,setRefreshTask] = useState(null);
    const [marketContext,setMarketContext] = useState(null);
    const [serviceStatus,setServiceStatus] = useState(null);

    const [indices,  setIndices]  = useState(mkLoading());
    const [movers,   setMovers]   = useState(mkLoading());
    const [sectors,  setSectors]  = useState(mkLoading());
    const [generatingBaskets, setGeneratingBaskets] = useState(false);
    const [basketError, setBasketError] = useState(null);
    const generateBaskets = async () => { setGeneratingBaskets(true); setBasketError(null); try { const result = await apiService.generateThematicBaskets(region === 'ALL' ? 'GLOBAL' : region); setBasketError(result.warning || null); fetchThemes(); } catch (e) { setBasketError(e.message); } finally { setGeneratingBaskets(false); } };
    const [themes,   setThemes]   = useState(mkLoading());
    const [universe, setUniverse] = useState(mkLoading());
    // Loads automatically through independently cached provider sections.
    const [cryptoCtx, setCryptoCtx] = useState(mkLoading());

    /* Asset Explorer state */
    const [search,       setSearch]       = useState('');
    const [assetClass,   setAssetClass]   = useState('all');
    const [sectorFilter, setSectorFilter] = useState('all');
    const [exchange, setExchange] = useState('all');
    const [page, setPage] = useState(1);
    const [sort,         setSort]         = useState({key: 'sym', dir: 'asc'});

    /* Retry handlers — called directly from onClick, no useEffect needed */
    const fetchIndices  = useCallback(() => { setIndices(mkLoading());  apiService.getMarketIndices().then(d => setIndices(mkSection(d))).catch(e => setIndices(mkError(e)));  },[]);
    const fetchMovers   = useCallback(() => { setMovers(mkLoading());   apiService.getMarketMovers(region).then(d => setMovers(mkSection(d))).catch(e => setMovers(mkError(e)));    },[region]);
    const fetchSectors  = useCallback(() => { setSectors(mkLoading());  apiService.getMarketSectors().then(d => setSectors(mkSection(d))).catch(e => setSectors(mkError(e)));  },[]);
    const fetchThemes   = useCallback(() => { setThemes(mkLoading());   apiService.getMarketThemes().then(d => setThemes(mkSection(d))).catch(e => setThemes(mkError(e)));    },[setThemes]);
    const fetchUniverse = useCallback(() => { setUniverse(mkLoading()); apiService.getMarketUniverse({search, region, category:assetClass, exchange, sector:sectorFilter, page, page_size:10, sort:sort.key, direction:sort.dir}).then(d => setUniverse(mkSection(d))).catch(e => setUniverse(mkError(e))); },[search,region,assetClass,exchange,sectorFilter,page,sort,setUniverse]);
    const fetchCryptoCtx = () => {
        setCryptoCtx(previous=>({...previous,loading:true,error:null}));
        apiService.getCryptoContext().then(d => setCryptoCtx(mkSection(d))).catch(e => setCryptoCtx(previous=>({...previous,loading:false,error:e.message})));
    };

    /* Initial load — no synchronous setState in effect body; initial mkLoading() set in useState */
    useEffect(() => {
        apiService.getMarketIndices().then(d => setIndices(mkSection(d))).catch(e => setIndices(mkError(e)));
        apiService.getMarketSectors().then(d => setSectors(mkSection(d))).catch(e => setSectors(mkError(e)));
        apiService.getMarketThemes().then(d => setThemes(mkSection(d))).catch(e => setThemes(mkError(e)));
        let cancelled=false;
        apiService.getCryptoContext().then(d=>{if(!cancelled)setCryptoCtx(mkSection(d));}).catch(e=>{if(!cancelled)setCryptoCtx(mkError(e));});
        return()=>{cancelled=true;};
    }, []);

    useEffect(() => {
        let cancelled = false;
        const timer = setTimeout(() => {
            apiService.getMarketUniverse({search, region, category:assetClass, exchange, sector:sectorFilter, page, page_size:10, sort:sort.key, direction:sort.dir}).then(d => { if (!cancelled) setUniverse(mkSection(d)); }).catch(e => { if (!cancelled) setUniverse(mkError(e)); });
        }, 250);
        return () => { cancelled = true; clearTimeout(timer); };
    }, [search, region, assetClass, exchange, sectorFilter, page, sort]);

    useEffect(() => { let cancelled=false; apiService.getMarketMovers(region).then(d=>{if(!cancelled)setMovers(mkSection(d));}).catch(e=>{if(!cancelled)setMovers(mkError(e));}); return ()=>{cancelled=true;}; }, [region]);

    useEffect(()=>{let cancelled=false; Promise.allSettled([apiService.getMarketContext(region),apiService.getMarketStatus()]).then(([context,status])=>{if(!cancelled){if(context.status==='fulfilled')setMarketContext(context.value);if(status.status==='fulfilled')setServiceStatus(status.value);}}).catch(()=>{}); return()=>{cancelled=true;};},[region,refreshTask]);
    useEffect(()=>{if(!refreshTask)return;let cancelled=false;const check=async()=>{try{const r=await apiService.getJobLogs('refresh_market_data',10);const log=(r.logs||r.data||r||[]).find(l=>l.task_id===refreshTask);if(!log||cancelled)return;const p=log.result_summary||{};setRefreshMessage(`${log.status} · ${p.processed||0}/${p.total||'?'} assets · ${p.updated||0} updated · ${p.failed||0} failed`);if(['SUCCESS','FAILED','SKIPPED'].includes(log.status)){setRefreshTask(null);setRefreshing(false);fetchIndices();fetchMovers();fetchSectors();fetchUniverse();}}catch(e){if(!cancelled)setRefreshMessage(e.message);}};check();const timer=setInterval(check,3000);return()=>{cancelled=true;clearInterval(timer);};},[refreshTask,fetchIndices,fetchMovers,fetchSectors,fetchUniverse]);

    /* Region change handler — resets filters inline to avoid setState-in-effect */
    const changeRegion = (k) => { if(k===region)return; setMovers(mkLoading()); setUniverse(mkLoading()); setMarketContext(null); setRegion(k); setAssetClass('all'); setSectorFilter('all'); setExchange('all'); setPage(1); };

    /* Derived data */
    const filteredIndices = useMemo(() =>
        (indices.data || []).filter(i => region === 'ALL' || i.region === region),
        [indices.data, region]
    );

    const gainers = useMemo(() => (movers.data?.gainers || []).filter(g => region === 'ALL' || g.region === region || g.region == null), [movers.data, region]);
    const losers  = useMemo(() => (movers.data?.losers  || []).filter(g => region === 'ALL' || g.region === region || g.region == null), [movers.data, region]);

    const allSectors = sectors.data || [];

    const filteredUniverse = useMemo(() =>
        (universe.data?.items || []),
        [universe.data]
    );

    const systemThemes = useMemo(() => {
        const d = themes.data;
        if (!d) return [];
        return (Array.isArray(d) ? d : (d.system || [])).filter(t=>t.count>0&&(region==='ALL'||t.region===region));
    }, [themes.data,region]);

    const myThemes = (themes.data?.mine || []).filter(t=>region==='ALL'||t.region===region);

    /* Asset Explorer derived */
    const assetClasses = useMemo(() =>
        ['stocks','etf','funds','crypto','bonds','insurance'],
        []
    );
    const sectors4filter = useMemo(() => {
        return universe.data?.filters?.sectors || [];
    }, [universe.data]);

    const screened = filteredUniverse;

    const toggleSort = (key) => setSort(s =>
        s.key === key ? {key, dir: s.dir === 'asc' ? 'desc' : 'asc'} : {key, dir: key === 'sym' ? 'asc' : 'desc'}
    );

    const fmtPrice = (u) => u.price == null ? '—' : u.class==='index' ? `${Number(u.price).toLocaleString()} pts` : fmt(u.price,u.currency || (u.region==='IN'?'INR':'USD'));

    return (
        <>
            <div style={{display:'flex',gap:12,alignItems:'center',marginBottom:18}}><button className="du3-cta primary" disabled={refreshing} onClick={async()=>{setRefreshing(true);setRefreshMessage(null);try{const r=await apiService.refreshMarket();setRefreshTask(r.task_id);setRefreshMessage('Queued · progress appears here and in Settings → Run History');}catch(e){setRefreshMessage(e.message);setRefreshing(false);}}}>{refreshing?'Refreshing market observations…':'Refresh market data'}</button><span role="status">{refreshMessage||'Refresh indices and tracked assets; missing values stay unavailable.'}</span></div>
            <style>{`
                @keyframes skelPulse { from { opacity:1 } to { opacity:0.35 } }
                .mkt-idx:hover  { border-color: rgba(201,168,106,0.30) !important; }
                .mkt-idx:hover .mkt-idx-go { opacity:1 !important; }
                .mkt-sec:hover  { border-color: rgba(201,168,106,0.25) !important; background: rgba(255,255,255,0.032) !important; }
                .mkt-theme:hover { border-color: rgba(201,168,106,0.25) !important; background: rgba(255,255,255,0.032) !important; }
                .mkt-row:hover  { background: rgba(255,255,255,0.028) !important; }
                .mkt-mover:hover { background: rgba(255,255,255,0.025) !important; }
            `}</style>

            <section className="layer-1" style={{padding:16,marginBottom:18}}><h3>Market context · {REGIONS.find(([code])=>code===region)?.[1] || region}</h3>{marketContext ? <><p>{marketContext.quoted_assets} assets with observations · {marketContext.recent_quotes} recent · {marketContext.stale_quotes} older than 3 days</p><p>Last observation: {marketContext.last_observation ? new Date(marketContext.last_observation).toLocaleString() : 'Unavailable'} · Sources: {marketContext.sources?.join(', ') || 'None'}</p><small>{marketContext.disclosure}</small></> : <p>Loading stored market coverage…</p>}{serviceStatus && <p>Workers: {serviceStatus.queues?.map(q=>`${q.name}: ${q.workers} online, ${q.active} active, ${q.waiting} waiting`).join(' · ')}</p>}</section>
            {/* ── Region strip + clock ──────────────────────────── */}
            <div style={{display: 'flex', alignItems: 'center', gap: 14, marginBottom: 22, paddingBottom: 14, borderBottom: '1px solid rgba(255,255,255,0.05)'}}>
                <div style={{display: 'flex', gap: 3, padding: 3, borderRadius: 8, background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.06)'}}>
                    {REGIONS.map(([k, l]) => (
                        <button key={k} onClick={() => changeRegion(k)} style={{
                            padding: '5px 13px', fontSize: 12, borderRadius: 6, border: 'none', cursor: 'pointer',
                            background: region === k ? 'rgba(201,168,106,0.14)' : 'transparent',
                            color: region === k ? 'var(--aurum-100)' : 'var(--ink-30)',
                            fontWeight: region === k ? 500 : 400,
                            transition: 'background 100ms,color 100ms',
                        }}>{l}</button>
                    ))}
                </div>
                <div style={{flex: 1}}/>
                <MarketClock region={region}/>
            </div>

            {/* ══════════════════════════════════════════
                § 1 · Indices
            ══════════════════════════════════════════ */}
            <MktSection eyebrow="Market overview" title="Indices"
                meta={!indices.loading && !indices.error ? `${filteredIndices.length} tracked` : undefined}>
                {indices.loading ? (
                    <div style={{display: 'grid', gridTemplateColumns: 'repeat(4,1fr)', gap: 10}}>
                        {[0, 1, 2, 3].map(i => <SkeletonCard key={i} h={90}/>)}
                    </div>
                ) : indices.error ? (
                    <ErrorState title="Could not load indices" body={indices.error}
                        actions={<button className="du3-cta ghost" style={{height: 28, padding: '0 14px', fontSize: 11.5}} onClick={fetchIndices}>Retry</button>}/>
                ) : filteredIndices.length === 0 ? (
                    <MktEmpty msg="No indices available for this region."/>
                ) : (
                    <div style={{display: 'grid', gridTemplateColumns: `repeat(${Math.min(filteredIndices.length, 4)},1fr)`, gap: 10}}>
                        {filteredIndices.slice(0, 4).map(idx => (
                            <button key={idx.sym} onClick={() => navigate('/terminal/' + encodeURIComponent(idx.symbol || idx.sym))}
                                className="layer-1 mkt-idx"
                                style={{padding: '14px 16px', textAlign: 'left', cursor: 'pointer', color: 'inherit',
                                    border: '1px solid rgba(255,255,255,0.06)', transition: 'border-color 120ms var(--ease-std)'}}>
                                <div style={{display: 'flex', alignItems: 'center', justifyContent: 'space-between'}}>
                                    <div style={{fontSize: 10.5, letterSpacing: '0.10em', textTransform: 'uppercase', color: 'var(--ink-40)', fontWeight: 600}}>{idx.sym}</div>
                                    <span className="mkt-idx-go" style={{fontSize: 10, color: 'var(--aurum-100)', opacity: 0, transition: 'opacity 120ms'}}>Analyze →</span>
                                </div>
                                <div style={{fontFamily: 'var(--font-mono)', fontSize: 22, fontWeight: 500, color: 'var(--ink-00)', marginTop: 6, letterSpacing: '-0.02em'}}>
                                    {(idx.value || 0).toLocaleString('en-IN', {maximumFractionDigits: 2})}
                                </div>
                                <div style={{display: 'flex', alignItems: 'center', gap: 8, marginTop: 5}}>
                                    <span style={{fontFamily: 'var(--font-mono)', fontSize: 12, color: idx.dayPct >= 0 ? 'var(--sage-500)' : 'var(--crimson-500)'}}>
                                        {idx.dayPct==null?'—':`${idx.dayPct >= 0 ? '▲' : '▼'} ${(Math.abs(idx.dayPct) * 100).toFixed(2)}%`}
                                    </span>
                                    <Sparkline data={idx.spark || []} w={68} h={18} fill={false}/>
                                </div>
                            </button>
                        ))}
                    </div>
                )}
            </MktSection>

            {/* ══════════════════════════════════════════
                § 2 · Movers
            ══════════════════════════════════════════ */}
            <MktSection eyebrow="Session activity" title="Movers">
                <div className="layer-1" style={{padding: '16px 20px'}}>
                    {movers.loading ? (
                        <div style={{display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 24}}>
                            {[0, 1].map(col => (
                                <div key={col} style={{display: 'flex', flexDirection: 'column', gap: 10}}>
                                    <SkeletonBar w="32%" h={9}/>
                                    {[0, 1, 2, 3, 4].map(i => (
                                        <div key={i} style={{display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8}}>
                                            <SkeletonBar w="40%" h={13}/>
                                            <div style={{display: 'flex', gap: 8, alignItems: 'center'}}>
                                                <SkeletonBar w={50} h={16} style={{borderRadius: 3}}/>
                                                <SkeletonBar w={44} h={13}/>
                                            </div>
                                        </div>
                                    ))}
                                </div>
                            ))}
                        </div>
                    ) : movers.error ? (
                        <ErrorState title="Could not load movers" body={movers.error}
                            actions={<button className="du3-cta ghost" style={{height: 28, padding: '0 14px', fontSize: 11.5}} onClick={fetchMovers}>Retry</button>}/>
                    ) : (
                        <div><p style={{fontSize:11,color:'var(--ink-40)'}}>{movers.data?.coverage?.source} · {movers.data?.coverage?.as_of ? new Date(movers.data.coverage.as_of).toLocaleString() : 'No dated observations'} {movers.data?.coverage?.warning}</p><div style={{display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 24}}>
                            {/* Gainers */}
                            <div>
                                <div style={{fontSize: 10.5, color: 'var(--sage-500)', fontWeight: 600, letterSpacing: '0.12em', textTransform: 'uppercase', marginBottom: 10}}>Gainers</div>
                                {gainers.length === 0 ? (
                                    <MktEmpty msg="No positive changes among this country’s eligible stored observations."/>
                                ) : gainers.map(g => (
                                    <button key={g.sym} className="mkt-mover" onClick={() => navigate('/terminal/' + encodeURIComponent(g.sym), {state: {asset: g}})}
                                        style={{display: 'flex', alignItems: 'center', justifyContent: 'space-between', width: '100%',
                                            padding: '8px 0', background: 'none', border: 'none',
                                            borderBottom: '1px solid rgba(255,255,255,0.04)',
                                            color: 'inherit', cursor: 'pointer', textAlign: 'left', transition: 'background 80ms', borderRadius: 4}}>
                                        <div>
                                            <span style={{fontFamily: 'var(--font-mono)', fontSize: 12.5, color: 'var(--ink-00)', fontWeight: 600}}>{g.sym}</span>
                                            {g.name && g.name !== g.sym && (
                                                <span style={{fontSize: 11, color: 'var(--ink-40)', marginLeft: 8, maxWidth: 140, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', display: 'inline-block', verticalAlign: 'middle'}}>{g.name}</span>
                                            )}
                                        </div>
                                        <div style={{display: 'flex', alignItems: 'center', gap: 10, flexShrink: 0}}>
                                            <Sparkline data={g.spark || []} w={52} h={18} fill={false}/>
                                            <span style={{fontFamily: 'var(--font-mono)', fontSize: 12, color: 'var(--sage-500)', minWidth: 52, textAlign: 'right'}}>
                                                +{(Math.abs(g.dayPct) * 100).toFixed(2)}%
                                            </span>
                                        </div>
                                    </button>
                                ))}
                            </div>
                            {/* Losers */}
                            <div>
                                <div style={{fontSize: 10.5, color: 'var(--crimson-500)', fontWeight: 600, letterSpacing: '0.12em', textTransform: 'uppercase', marginBottom: 10}}>Losers</div>
                                {losers.length === 0 ? (
                                    <MktEmpty msg="No negative changes among this country’s eligible stored observations."/>
                                ) : losers.map(g => (
                                    <button key={g.sym} className="mkt-mover" onClick={() => navigate('/terminal/' + encodeURIComponent(g.sym), {state: {asset: g}})}
                                        style={{display: 'flex', alignItems: 'center', justifyContent: 'space-between', width: '100%',
                                            padding: '8px 0', background: 'none', border: 'none',
                                            borderBottom: '1px solid rgba(255,255,255,0.04)',
                                            color: 'inherit', cursor: 'pointer', textAlign: 'left', transition: 'background 80ms', borderRadius: 4}}>
                                        <div>
                                            <span style={{fontFamily: 'var(--font-mono)', fontSize: 12.5, color: 'var(--ink-00)', fontWeight: 600}}>{g.sym}</span>
                                            {g.name && g.name !== g.sym && (
                                                <span style={{fontSize: 11, color: 'var(--ink-40)', marginLeft: 8, maxWidth: 140, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', display: 'inline-block', verticalAlign: 'middle'}}>{g.name}</span>
                                            )}
                                        </div>
                                        <div style={{display: 'flex', alignItems: 'center', gap: 10, flexShrink: 0}}>
                                            <Sparkline data={g.spark || []} w={52} h={18} fill={false}/>
                                            <span style={{fontFamily: 'var(--font-mono)', fontSize: 12, color: 'var(--crimson-500)', minWidth: 52, textAlign: 'right'}}>
                                                {(g.dayPct * 100).toFixed(2)}%
                                            </span>
                                        </div>
                                    </button>
                                ))}
                            </div>
                        </div></div>
                    )}
                </div>
            </MktSection>

            {/* ══════════════════════════════════════════
                § 2.5 · Crypto Context (market-wide, CoinGecko — trending +
                global cap/dominance; not tied to any single asset, so it
                lives here rather than on an asset detail page).
            ══════════════════════════════════════════ */}
            <MktSection eyebrow="Global crypto · CoinGecko" title="Crypto market context"
                        action={
                            <button className="du3-cta ghost" style={{height: 28, padding: '0 14px', fontSize: 11.5}}
                                    onClick={fetchCryptoCtx} disabled={cryptoCtx.loading}>Refresh</button>}>
                <div className="layer-1" style={{padding: '16px 20px'}}>
                    {cryptoCtx.loading && !cryptoCtx.data ? (
                        <div style={{display: 'grid', gridTemplateColumns: 'repeat(4,1fr)', gap: 10}}>
                            {[0, 1, 2, 3].map(i => <SkeletonCard key={i} h={82}/>)}
                        </div>
                    ) : cryptoCtx.error && !cryptoCtx.data ? (
                        <ErrorState title="Could not load crypto context" body={cryptoCtx.error}
                                    actions={<button className="du3-cta ghost"
                                                     style={{height: 28, padding: '0 14px', fontSize: 11.5}}
                                                     onClick={fetchCryptoCtx}>Retry</button>}/>
                    ) : (
                        <>
                            {cryptoCtx.error && <p role="alert" style={{fontSize:12,color:'var(--ink-30)'}}>Refresh failed: {cryptoCtx.error} Showing the previous observation.</p>}
                            {cryptoCtx.data?.warnings?.map(w=><p role="status" key={w} style={{fontSize:12,color:'var(--ink-30)'}}>{w}</p>)}
                            <p style={{fontSize:10.5,color:'var(--ink-40)',marginTop:0}}>Global data: {cryptoCtx.data?.global?.updated_at ? new Date(cryptoCtx.data.global.updated_at).toLocaleString() : 'Observation date unavailable'}{cryptoCtx.data?.coverage?.global?.stale?' · Last available snapshot':''} · Trending: {cryptoCtx.data?.coverage?.trending?.fetched_at?new Date(cryptoCtx.data.coverage.trending.fetched_at).toLocaleString():'Fetch date unavailable'}{cryptoCtx.data?.coverage?.trending?.stale?' · Last available snapshot':''}</p>
                            <div style={{
                                display: 'grid',
                                gridTemplateColumns: 'repeat(auto-fit,minmax(130px,1fr))',
                                gap: '14px 20px',
                                marginBottom: 20
                            }}>
                                {[
                                    ['BTC dominance', cryptoCtx.data?.global?.btc_dominance_pct != null ? cryptoCtx.data.global.btc_dominance_pct.toFixed(1) + '%' : '—'],
                                    ['ETH dominance', cryptoCtx.data?.global?.eth_dominance_pct != null ? cryptoCtx.data.global.eth_dominance_pct.toFixed(1) + '%' : '—'],
                                    ['Total market cap', cryptoCtx.data?.global?.total_market_cap_usd != null ? fmt(cryptoCtx.data.global.total_market_cap_usd,'USD',{compact:true}) : '—'],
                                    ['24h cap change', cryptoCtx.data?.global?.market_cap_change_pct_24h_usd != null ? cryptoCtx.data.global.market_cap_change_pct_24h_usd.toFixed(2) + '%' : '—'],
                                ].map(([k, v]) => (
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
                                            color: 'var(--ink-00)',
                                            marginTop: 4
                                        }}>{v}</div>
                                    </div>
                                ))}
                            </div>
                            <div style={{
                                fontSize: 10.5,
                                color: 'var(--ink-40)',
                                fontWeight: 600,
                                letterSpacing: '0.12em',
                                textTransform: 'uppercase',
                                marginBottom: 10
                            }}>Trending
                            </div>
                            {(!cryptoCtx.data?.trending || cryptoCtx.data.trending.length === 0) ? (
                                <MktEmpty msg="No trending coin data right now."/>
                            ) : (
                                <div style={{display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(170px,1fr))', gap: '4px 24px'}}>
                                    {cryptoCtx.data.trending.map(c => (
                                        <div key={c.id} style={{
                                            display: 'flex',
                                            alignItems: 'center',
                                            justifyContent: 'space-between',
                                            padding: '8px 0',
                                            borderBottom: '1px solid rgba(255,255,255,0.04)'
                                        }}>
                                            <div>
                                                <span style={{
                                                    fontFamily: 'var(--font-mono)',
                                                    fontSize: 12.5,
                                                    color: 'var(--ink-00)',
                                                    fontWeight: 600
                                                }}>{c.symbol}</span>
                                                {c.market_cap_rank != null && <span style={{
                                                    fontSize: 10.5,
                                                    color: 'var(--ink-40)',
                                                    marginLeft: 8
                                                }}>#{c.market_cap_rank}</span>}
                                            </div>
                                            <span style={{
                                                fontFamily: 'var(--font-mono)',
                                                fontSize: 12,
                                                color: c.price_change_pct_24h_usd >= 0 ? 'var(--sage-500)' : 'var(--crimson-500)'
                                            }}>
                                                {c.price_change_pct_24h_usd != null ? (c.price_change_pct_24h_usd >= 0 ? '+' : '') + c.price_change_pct_24h_usd.toFixed(1) + '%' : '—'}
                                            </span>
                                        </div>
                                    ))}
                                </div>
                            )}
                        </>
                    )}
                </div>
            </MktSection>

            {/* ══════════════════════════════════════════
                § 3 · Sectors
            ══════════════════════════════════════════ */}
            <MktSection eyebrow="Breakdown" title="Sectors"
                meta={!sectors.loading && !sectors.error ? `${allSectors.length} sectors` : undefined}>
                {sectors.loading ? (
                    <div style={{display: 'grid', gridTemplateColumns: 'repeat(4,1fr)', gap: 10}}>
                        {[0, 1, 2, 3, 4, 5, 6, 7].map(i => <SkeletonCard key={i} h={82}/>)}
                    </div>
                ) : sectors.error ? (
                    <ErrorState title="Could not load sectors" body={sectors.error}
                        actions={<button className="du3-cta ghost" style={{height: 28, padding: '0 14px', fontSize: 11.5}} onClick={fetchSectors}>Retry</button>}/>
                ) : allSectors.length === 0 ? (
                    <MktEmpty msg="No sector data available."/>
                ) : (
                    <div style={{display: 'grid', gridTemplateColumns: 'repeat(4,1fr)', gap: 10}}>
                        {allSectors.map(sec => {
                            const up = sec.dayPct >= 0;
                            return (
                                <button key={sec.name} onClick={() => navigate('/markets/sectors/' + encodeURIComponent(sec.name))}
                                    className="layer-1 mkt-sec"
                                    style={{padding: '12px 14px', textAlign: 'left', cursor: 'pointer', color: 'inherit',
                                        border: '1px solid rgba(255,255,255,0.06)', transition: 'border-color 120ms,background 120ms'}}>
                                    <div style={{display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 6, marginBottom: 7}}>
                                        <div style={{fontFamily: 'var(--font-heading)', fontSize: 13, fontWeight: 600, color: 'var(--ink-00)', lineHeight: 1.2}}>{sec.name}</div>
                                        <span style={{fontFamily: 'var(--font-mono)', fontSize: 12, color: up ? 'var(--sage-500)' : 'var(--crimson-500)', flexShrink: 0}}>
                                            {sec.dayPct==null?'—':`${up ? '+' : ''}${(sec.dayPct * 100).toFixed(2)}%`}
                                        </span>
                                    </div>
                                    <div style={{display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 7}}>
                                        <span style={{fontFamily: 'var(--font-mono)', fontSize: 10.5, color: 'var(--ink-50)'}}>{(sec.wt * 100).toFixed(1)}% of observed assets</span>
                                    </div>
                                    <div style={{height: 2, borderRadius: 999, background: 'rgba(255,255,255,0.06)'}}>
                                        <div style={{height: '100%', borderRadius: 'inherit',
                                            width: `${Math.min(100, (sec.wt / 0.342) * 100)}%`,
                                            background: up ? 'var(--sage-500)' : 'var(--crimson-500)', opacity: 0.55}}/>
                                    </div>
                                </button>
                            );
                        })}
                    </div>
                )}
            </MktSection>

            {/* ══════════════════════════════════════════
                § 4 · Themes
            ══════════════════════════════════════════ */}
            <MktSection eyebrow="Discovery · curated" title="Themes"
                meta={!themes.loading && !themes.error ? `${systemThemes.length} curated · ${myThemes.length} saved` : undefined}>
                <button className="du3-cta ghost" onClick={generateBaskets} disabled={generatingBaskets}>{generatingBaskets ? 'Generating AI baskets…' : `Generate ${region === 'ALL' ? 'global' : region} AI baskets`}</button>
                <p>Research baskets use this country’s catalog, dated stored financial observations and linked news. Missing evidence is disclosed; weights are suggestions, not optimized allocations.</p>
                {basketError && <p role="alert">{basketError}</p>}
                {themes.loading ? (
                    <div style={{display: 'grid', gridTemplateColumns: 'repeat(3,1fr)', gap: 10}}>
                        {[0, 1, 2, 3, 4, 5].map(i => <SkeletonCard key={i} h={128}/>)}
                    </div>
                ) : themes.error ? (
                    <ErrorState title="Could not load themes" body={themes.error}
                        actions={<button className="du3-cta ghost" style={{height: 28, padding: '0 14px', fontSize: 11.5}} onClick={fetchThemes}>Retry</button>}/>
                ) : systemThemes.length === 0 && myThemes.length === 0 ? (
                    <MktEmpty msg="No themes available right now."/>
                ) : (
                    <>
                        {myThemes.length > 0 && (
                            <div style={{marginBottom: 12}}>
                                <div style={{fontSize: 10.5, letterSpacing: '0.12em', textTransform: 'uppercase', color: 'var(--aurum-100)', fontWeight: 600, marginBottom: 8}}>My themes</div>
                                <div style={{display: 'grid', gridTemplateColumns: 'repeat(3,1fr)', gap: 10, marginBottom: 16}}>
                                    {myThemes.map(t => (
                                        <button key={t.id} onClick={() => navigate('/markets/themes/' + t.id)}
                                            className="layer-1 mkt-theme"
                                            style={{padding: '14px 16px', textAlign: 'left', cursor: 'pointer', color: 'inherit',
                                                background: 'rgba(201,168,106,0.04)', border: '1px solid rgba(201,168,106,0.12)', transition: 'border-color 120ms,background 120ms'}}>
                                            <div style={{display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 8, marginBottom: 5}}>
                                                <div style={{fontFamily: 'var(--font-heading)', fontSize: 13.5, fontWeight: 600, color: 'var(--ink-00)', letterSpacing: '-0.005em', lineHeight: 1.2}}>{t.name}</div>
                                                <span style={{fontFamily: 'var(--font-mono)', fontSize: 11.5, color: t.ret1m >= 0 ? 'var(--sage-500)' : 'var(--crimson-500)', flexShrink: 0}}>
                                                    {t.ret1m == null ? 'Unavailable' : `${t.ret1m >= 0 ? '+' : ''}${(t.ret1m * 100).toFixed(1)}%`}
                                                </span>
                                            </div>
                                            <div style={{fontSize: 11.5, color: 'var(--ink-30)', lineHeight: 1.45, marginBottom: 10, display: '-webkit-box', WebkitLineClamp: 3, WebkitBoxOrient: 'vertical', overflow: 'hidden'}}>{t.desc}</div>
                                            <div style={{paddingTop: 8, borderTop: '1px solid rgba(255,255,255,0.05)'}}>
                                                <div style={{display: 'flex', gap: 0, marginBottom: 4}}>
                                                    <div style={{flex: 1}}>
                                                        <div style={{fontSize: 9.5, letterSpacing: '0.11em', textTransform: 'uppercase', color: 'var(--ink-50)', fontWeight: 600, marginBottom: 3}}>Constituents</div>
                                                        <div style={{fontFamily: 'var(--font-mono)', fontSize: 13, color: 'var(--ink-10)', fontWeight: 500}}>{t.count}</div>
                                                    </div>
                                                </div>
                                                <div style={{fontSize: 9.5, color: 'var(--aurum-100)', opacity: 0.7, fontFamily: 'var(--font-mono)'}}>{t.forked_from === 'ai-generated' ? 'AI-generated' : 'Forked'} · View detail →</div>
                                            </div>
                                        </button>
                                    ))}
                                </div>
                            </div>
                        )}
                        <div style={{display: 'grid', gridTemplateColumns: 'repeat(3,1fr)', gap: 10}}>
                            {systemThemes.map(t => (
                                <button key={t.id} onClick={() => navigate('/markets/themes/' + t.id)}
                                    className="layer-1 mkt-theme"
                                    style={{padding: '14px 16px', textAlign: 'left', cursor: 'pointer', color: 'inherit',
                                        border: '1px solid rgba(255,255,255,0.06)', transition: 'border-color 120ms,background 120ms'}}>
                                    {/* Title + 1m perf */}
                                    <div style={{display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 8, marginBottom: 5}}>
                                        <div style={{fontFamily: 'var(--font-heading)', fontSize: 13.5, fontWeight: 600, color: 'var(--ink-00)', letterSpacing: '-0.005em', lineHeight: 1.2}}>{t.name}</div>
                                        <span style={{fontFamily: 'var(--font-mono)', fontSize: 11.5, color: t.ret1m >= 0 ? 'var(--sage-500)' : 'var(--crimson-500)', flexShrink: 0}}>
                                            {t.ret1m == null ? 'Unavailable' : `${t.ret1m >= 0 ? '+' : ''}${(t.ret1m * 100).toFixed(1)}%`}
                                        </span>
                                    </div>
                                    {/* Description */}
                                    <div style={{fontSize: 11.5, color: 'var(--ink-30)', lineHeight: 1.45, marginBottom: 10, display: '-webkit-box', WebkitLineClamp: 3, WebkitBoxOrient: 'vertical', overflow: 'hidden'}}>{t.desc}</div>
                                    {/* Stats row */}
                                    <div style={{paddingTop: 8, borderTop: '1px solid rgba(255,255,255,0.05)'}}>
                                        <div style={{display: 'flex', gap: 0, marginBottom: 8}}>
                                            <div style={{flex: 1}}>
                                                <div style={{fontSize: 9.5, letterSpacing: '0.11em', textTransform: 'uppercase', color: 'var(--ink-50)', fontWeight: 600, marginBottom: 3}}>Constituents</div>
                                                <div style={{fontFamily: 'var(--font-mono)', fontSize: 13, color: 'var(--ink-10)', fontWeight: 500}}>{t.count}</div>
                                            </div>
                                            {t.signals != null && (
                                                <div style={{flex: 1}}>
                                                    <div style={{fontSize: 9.5, letterSpacing: '0.11em', textTransform: 'uppercase', color: 'var(--ink-50)', fontWeight: 600, marginBottom: 3}}>Signals</div>
                                                    <div style={{fontFamily: 'var(--font-mono)', fontSize: 13, color: t.signals > 4 ? 'var(--aurum-100)' : 'var(--ink-10)', fontWeight: 500}}>{t.signals}</div>
                                                </div>
                                            )}
                                            {t.ret1w != null && (
                                                <div style={{flex: 1}}>
                                                    <div style={{fontSize: 9.5, letterSpacing: '0.11em', textTransform: 'uppercase', color: 'var(--ink-50)', fontWeight: 600, marginBottom: 3}}>1w perf</div>
                                                    <div style={{fontFamily: 'var(--font-mono)', fontSize: 13, color: t.ret1w >= 0 ? 'var(--sage-500)' : 'var(--crimson-500)', fontWeight: 500}}>
                                                        {t.ret1w >= 0 ? '+' : ''}{(t.ret1w * 100).toFixed(1)}%
                                                    </div>
                                                </div>
                                            )}
                                        </div>
                                        {/* AI intelligence row — only renders if fields are present */}
                                        {(t.confidence != null || t.aiCoverage != null || t.freshness) && (
                                            <div style={{display: 'flex', gap: 6, flexWrap: 'wrap', paddingTop: 6, borderTop: '1px solid rgba(255,255,255,0.04)'}}>
                                                {t.confidence != null && (
                                                    <span style={{
                                                        display: 'inline-flex', alignItems: 'center', gap: 5, padding: '2px 7px', borderRadius: 999, fontSize: 9.5, fontWeight: 600, letterSpacing: '0.07em',
                                                        background: t.confidence >= 80 ? 'rgba(111,174,136,0.10)' : t.confidence >= 65 ? 'rgba(201,168,106,0.10)' : 'rgba(255,255,255,0.04)',
                                                        border: t.confidence >= 80 ? '1px solid rgba(111,174,136,0.22)' : t.confidence >= 65 ? '1px solid rgba(201,168,106,0.20)' : '1px solid rgba(255,255,255,0.07)',
                                                        color: t.confidence >= 80 ? 'var(--sage-500)' : t.confidence >= 65 ? 'var(--aurum-100)' : 'var(--ink-40)',
                                                    }}>
                                                        <svg width="8" height="8" viewBox="0 0 48 48" style={{flexShrink: 0}}><path d="M24 6 L38 38 L31 38 L24 18 L17 38 L10 38 Z" fill="currentColor"/></svg>
                                                        AI {t.confidence}%
                                                    </span>
                                                )}
                                                {t.aiCoverage != null && (
                                                    <span style={{display: 'inline-flex', alignItems: 'center', gap: 4, padding: '2px 7px', borderRadius: 999, fontSize: 9.5, fontWeight: 600, letterSpacing: '0.07em',
                                                        background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(255,255,255,0.07)', color: 'var(--ink-40)'}}>
                                                        {t.aiCoverage}% covered
                                                    </span>
                                                )}
                                                {t.freshness && (
                                                    <span style={{fontSize: 9.5, color: 'var(--ink-50)', fontFamily: 'var(--font-mono)', marginLeft: 'auto'}}>{t.freshness}</span>
                                                )}
                                            </div>
                                        )}
                                    </div>
                                </button>
                            ))}
                        </div>
                    </>
                )}
            </MktSection>

            {/* ══════════════════════════════════════════
                § 5 · Asset Explorer
            ══════════════════════════════════════════ */}
            <MktSection eyebrow="Universe" title="Asset Explorer"
                meta={!universe.loading && !universe.error ? `${screened.length} of ${universe.data?.total || 0} · 10 per page` : undefined}
                action={
                    <div style={{position: 'relative'}}>
                        <span style={{position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)', color: 'var(--ink-40)', pointerEvents: 'none', display: 'inline-flex'}}>
                            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                                <circle cx="11" cy="11" r="7"/><path d="M21 21l-4.3-4.3"/>
                            </svg>
                        </span>
                        <input
                            value={search}
                            onChange={e => {setSearch(e.target.value); setPage(1);}}
                            placeholder="Search by name or ticker…"
                            style={{height: 32, padding: '0 28px 0 30px', boxSizing: 'border-box', borderRadius: 8, width: 220,
                                background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.08)',
                                color: 'var(--ink-00)', fontSize: 12, fontFamily: 'var(--font-ui)', outline: 'none'}}/>
                        {search && (
                            <button onClick={() => setSearch('')}
                                style={{position: 'absolute', right: 8, top: '50%', transform: 'translateY(-50%)',
                                    background: 'none', border: 'none', cursor: 'pointer', color: 'var(--ink-40)', padding: 2, display: 'inline-flex'}}>
                                <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
                                    <path d="M18 6L6 18M6 6l12 12"/>
                                </svg>
                            </button>
                        )}
                    </div>
                }
            >
                <div style={{display:'flex',gap:12,alignItems:'center',marginBottom:12}}>
                    <label>Market <select aria-label="Filter by market" value={exchange} onChange={e=>{setExchange(e.target.value);setPage(1);}}><option value="all">All markets</option>{(universe.data?.filters?.exchanges || []).map(x=><option key={x} value={x}>{x}</option>)}</select></label>
                    <span>Listing country/region: {REGIONS.find(([code])=>code===region)?.[1] || region} · Quoted and tracked assets first</span>
                </div>
                {/* Filter chips */}
                {!universe.loading && !universe.error && (
                    <div style={{display: 'flex', gap: 6, marginBottom: 12, flexWrap: 'wrap', alignItems: 'center'}}>
                        <div style={{display: 'flex', gap: 3, padding: 3, borderRadius: 7, background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.06)'}}>
                            <button onClick={() => { setAssetClass('all'); setSectorFilter('all'); setPage(1); }} style={chipStyle(assetClass === 'all')}>All</button>
                            {assetClasses.map(c => (
                                <button key={c} onClick={() => { setAssetClass(c); setSectorFilter('all'); setPage(1); }} style={chipStyle(assetClass === c)}>
                                    {CLASS_LABEL[c] || c}
                                </button>
                            ))}
                        </div>
                        {sectors4filter.length > 0 && (
                            <>
                                <div style={{width: 1, height: 18, background: 'rgba(255,255,255,0.07)', flexShrink: 0}}/>
                                <button onClick={() => {setSectorFilter('all'); setPage(1);}} style={chipStyle(sectorFilter === 'all')}>All sectors</button>
                                {sectors4filter.map(s => (
                                    <button key={s} onClick={() => {setSectorFilter(s); setPage(1);}} style={chipStyle(sectorFilter === s)}>{s}</button>
                                ))}
                            </>
                        )}
                    </div>
                )}

                {/* Table */}
                {universe.loading ? (
                    <div className="layer-1" style={{padding: '14px 20px', display: 'flex', flexDirection: 'column', gap: 14}}>
                        {[0, 1, 2, 3, 4, 5, 6].map(i => (
                            <div key={i} style={{display: 'grid', gridTemplateColumns: '1.4fr 0.6fr 1fr 0.8fr 1fr 0.7fr', gap: 12, alignItems: 'center'}}>
                                <div style={{display: 'flex', flexDirection: 'column', gap: 5}}><SkeletonBar w="55%" h={11}/><SkeletonBar w="78%" h={9}/></div>
                                <SkeletonBar w="38%" h={10}/>
                                <SkeletonBar w="60%" h={11}/>
                                <SkeletonBar w="48%" h={11}/>
                                <SkeletonBar w={80} h={18} style={{borderRadius: 3}}/>
                                <SkeletonBar w="42%" h={10}/>
                            </div>
                        ))}
                    </div>
                ) : universe.error ? (
                    <ErrorState title="Could not load asset universe" body={universe.error}
                        actions={<button className="du3-cta ghost" style={{height: 28, padding: '0 14px', fontSize: 11.5}} onClick={fetchUniverse}>Retry</button>}/>
                ) : (
                    <div className="layer-1" style={{overflow: 'hidden'}}>
                        {/* Header */}
                        <div style={{display: 'grid', gridTemplateColumns: '1.4fr 0.5fr 0.9fr 0.7fr 0.7fr 0.75fr 0.75fr 0.6fr', gap: 10, padding: '10px 18px', borderBottom: '1px solid rgba(255,255,255,0.06)'}}>
                            <SortHead k="sym" sort={sort} onToggle={toggleSort}>Symbol</SortHead>
                            <div style={{fontSize: 10.5, letterSpacing: '0.12em', textTransform: 'uppercase', color: 'var(--ink-30)', fontWeight: 600}}>Exch</div>
                            <SortHead k="price" sort={sort} onToggle={toggleSort}>Price</SortHead>
                            <div>Day Δ</div>
                            <div style={{fontSize: 10.5, letterSpacing: '0.12em', textTransform: 'uppercase', color: 'var(--ink-30)', fontWeight: 600}}>Signal</div>
                            <div style={{fontSize: 10.5, letterSpacing: '0.12em', textTransform: 'uppercase', color: 'var(--ink-30)', fontWeight: 600}}>AI Rating</div>
                            <div style={{fontSize: 10.5, letterSpacing: '0.12em', textTransform: 'uppercase', color: 'var(--ink-30)', fontWeight: 600}}>30d</div>
                            <div>M-cap</div>
                        </div>

                        {screened.length === 0 ? (
                            <div style={{padding: '14px'}}>
                                <MktEmpty
                                    msg={search ? `No assets match "${search}"${sectorFilter !== 'all' ? ` in ${sectorFilter}` : ''}` : 'No assets in this filter.'}
                                    onClear={() => { setSearch(''); setAssetClass('all'); setSectorFilter('all'); setPage(1); }}
                                />
                            </div>
                        ) : screened.map(u => (
                            <button key={u.sym} className="mkt-row" onClick={() => navigate('/terminal/' + encodeURIComponent(u.sym), {state: {asset: u}})}
                                style={{display: 'grid', gridTemplateColumns: '1.4fr 0.5fr 0.9fr 0.7fr 0.7fr 0.75fr 0.75fr 0.6fr', gap: 10,
                                    padding: '11px 18px', width: '100%', background: 'transparent', border: 'none',
                                    borderBottom: '1px solid rgba(255,255,255,0.04)', cursor: 'pointer',
                                    color: 'inherit', textAlign: 'left', alignItems: 'center', transition: 'background 80ms'}}>
                                <div>
                                    <div style={{fontFamily: 'var(--font-mono)', fontSize: 12.5, fontWeight: 600, color: 'var(--ink-00)', letterSpacing: '0.04em'}}>{u.sym}</div>
                                    <div style={{fontSize: 11.5, color: 'var(--ink-30)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: 260}}>{u.name}</div>
                                </div>
                                <span style={{fontSize: 10.5, letterSpacing: '0.09em', textTransform: 'uppercase', color: 'var(--ink-40)', fontWeight: 600}}>{u.ex}</span>
                                <div><span style={{fontFamily: 'var(--font-mono)', fontSize: 12.5, color: 'var(--ink-10)'}}>{fmtPrice(u)}</span><small style={{display:'block',color:'var(--ink-50)',fontSize:9}}>{u.price_as_of ? `${u.quote_source || 'Source'} · ${new Date(u.price_as_of).toLocaleDateString()}` : 'Catalog only'}</small></div>
                                <span style={{fontFamily: 'var(--font-mono)', fontSize: 12, color: u.dayPct == null ? 'var(--ink-50)' : u.dayPct >= 0 ? 'var(--sage-500)' : 'var(--crimson-500)'}}>
                                    {u.dayPct == null ? '—' : `${u.dayPct >= 0 ? '▲' : '▼'} ${(Math.abs(u.dayPct) * 100).toFixed(2)}%`}
                                </span>
                                {/* Signal — backend field u.signal, shows — when absent */}
                                {u.signal
                                    ? <span style={{fontSize: 9.5, fontWeight: 600, letterSpacing: '0.08em', textTransform: 'uppercase', padding: '2px 6px', borderRadius: 4,
                                        background: u.signal === 'Buy' || u.signal === 'Strong Buy' ? 'rgba(111,174,136,0.10)' : u.signal === 'Sell' ? 'rgba(209,107,107,0.10)' : 'rgba(255,255,255,0.05)',
                                        color: u.signal === 'Buy' || u.signal === 'Strong Buy' ? 'var(--sage-500)' : u.signal === 'Sell' ? 'var(--crimson-500)' : 'var(--ink-30)'}}>
                                        {u.signal}</span>
                                    : <span style={{fontSize: 11, color: 'var(--ink-50)'}}>—</span>
                                }
                                {/* AI Rating — backend field u.aiRating, shows — when absent */}
                                {u.aiRating
                                    ? <span style={{fontSize: 9.5, fontWeight: 600, letterSpacing: '0.06em', padding: '2px 7px', borderRadius: 999,
                                        background: 'rgba(201,168,106,0.10)', border: '1px solid rgba(201,168,106,0.20)', color: 'var(--aurum-100)'}}>
                                        {u.aiRating}</span>
                                    : <span style={{fontSize: 11, color: 'var(--ink-50)'}}>—</span>
                                }
                                <Sparkline data={u.spark || []} w={72} h={20}/>
                                <span style={{fontFamily: 'var(--font-mono)', fontSize: 11, color: 'var(--ink-40)', textAlign: 'right'}}>{u.mcap || '—'}</span>
                            </button>
                        ))}
                    </div>
                )}
            </MktSection>

            <div style={{display:'flex',gap:12,alignItems:'center',marginTop:12}}><button className="du3-cta ghost" disabled={page<=1 || universe.loading} onClick={()=>setPage(p=>p-1)}>Previous</button><span>Page {page} of {universe.data?.total_pages || 1}</span><button className="du3-cta ghost" disabled={page>=(universe.data?.total_pages || 1) || universe.loading} onClick={()=>setPage(p=>p+1)}>Next</button></div>
            <div style={{height: 32}}/>
        </>
    );
}
