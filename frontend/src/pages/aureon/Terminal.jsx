import {useAssetQuote} from '@/hooks/useAssetQuote';
import {TechnicalIndicators} from '@/components/aureon/terminal/TechnicalIndicators';
import {WatchlistPicker} from '@/components/aureon/terminal/WatchlistPicker';
import {AureonChat} from '@/components/aureon/AureonChat';
import ConciseAnalysis from '@/components/aureon/ConciseAnalysis';
import {useAssetAnalysis} from '@/hooks/useAssetAnalysis';
import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { useNavigate, useParams, useLocation } from 'react-router-dom';
import { apiService } from '@/api/apiService';
import { useFmtMoney } from '@/hooks/useFmtMoney';
import { useAureonData } from '@/hooks/useAureonData';
import { useApp } from '@/components/aureon/store';
import { TerminalChart } from '@/components/aureon/terminal/TerminalChart';
import { isFutures } from '@/components/aureon/utils';

const CLASS_LABEL = {
    stocks: 'Equity', funds: 'Fund / ETF', bonds: 'Bond',
    crypto: 'Crypto', retirement: 'Retirement scheme', index: 'Market Index',
};

/* ── Inline icons ──────────────────────────────────────────────────────────── */
const Spin   = ({ sz = 12 }) => <svg width={sz} height={sz} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" style={{ animation: 'tSpin 1s linear infinite', flexShrink: 0, display: 'block' }}><circle cx="12" cy="12" r="9" strokeDasharray="40 80" /></svg>;
const Alert  = ({ sz = 12 }) => <svg width={sz} height={sz} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0 }}><path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z" /><line x1="12" y1="9" x2="12" y2="13" /><circle cx="12" cy="17" r=".5" fill="currentColor" /></svg>;
const Refresh = ({ sz = 11 }) => <svg width={sz} height={sz} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0 }}><polyline points="23 4 23 10 17 10" /><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10" /></svg>;
const Zap    = ({ sz = 12 }) => <svg width={sz} height={sz} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0 }}><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2" /></svg>;
const Send   = ({ sz = 12 }) => <svg width={sz} height={sz} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0 }}><line x1="22" y1="2" x2="11" y2="13" /><polygon points="22 2 15 22 11 13 2 9 22 2" /></svg>;
const Clock  = ({ sz = 10 }) => <svg width={sz} height={sz} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0 }}><circle cx="12" cy="12" r="9" /><path d="M12 7v5l4 2" /></svg>;
const ChevDown = ({ up = false }) => <svg width={10} height={10} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ transform: up ? 'rotate(180deg)' : 'none', transition: 'transform 140ms', flexShrink: 0 }}><polyline points="6 9 12 15 18 9" /></svg>;

/* ── PanelSection: loading / error / ok shell ─────────────────────────────── */
const PanelSection = ({ label, status, retry, action, error, pb = 14, children }) => (
    <div style={{ marginBottom: pb }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 7, gap: 6 }}>
            <span style={{ fontSize: 9.5, letterSpacing: '0.14em', textTransform: 'uppercase', color: 'var(--ink-40)', fontWeight: 600 }}>{label}</span>
            {action}
        </div>
        <div style={{ borderTop: '1px solid rgba(255,255,255,0.05)', paddingTop: 9 }}>
            {status === 'loading' && (
                <div style={{ display: 'flex', alignItems: 'center', gap: 7, color: 'var(--ink-40)', fontSize: 11.5, padding: '3px 0' }}>
                    <Spin sz={11} /> Loading…
                </div>
            )}
            {status === 'error' && (
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '7px 10px', background: 'rgba(209,107,107,0.04)', border: '1px solid rgba(209,107,107,0.12)', borderRadius: 7, gap: 8 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 5, color: 'var(--crimson-500)', fontSize: 11.5 }}><Alert sz={11} /> {error || 'Failed to load'}</div>
                    {retry && <button onClick={retry} style={{ display: 'inline-flex', alignItems: 'center', gap: 4, height: 22, padding: '0 8px', borderRadius: 4, cursor: 'pointer', background: 'transparent', border: '1px solid rgba(209,107,107,0.25)', color: 'var(--crimson-500)', fontSize: 10.5, fontFamily: 'var(--font-ui)' }}><Refresh sz={10} /> Retry</button>}
                </div>
            )}
            {status === 'ok' && children}
        </div>
    </div>
);

/* ── RangeMeter ──────────────────────────────────────────────────────────── */
const RangeMeter = ({ label, low, high, value, fmt }) => {
    const pct = Math.max(0, Math.min(100, ((value - low) / ((high - low) || 1)) * 100));
    return (
        <div style={{ marginTop: 10 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 5 }}>
                <span style={{ fontSize: 9.5, color: 'var(--ink-40)', letterSpacing: '0.06em' }}>{label}</span>
                <span style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--ink-20)' }}>{fmt(value)}</span>
            </div>
            <div style={{ position: 'relative', height: 4, borderRadius: 999, background: 'rgba(255,255,255,0.07)' }}>
                <div style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: `${pct}%`, borderRadius: 999, background: 'var(--aurum-500)', opacity: 0.65 }} />
                <div style={{ position: 'absolute', left: `${pct}%`, top: '50%', width: 8, height: 8, borderRadius: 999, background: 'var(--ink-00)', border: '1.5px solid var(--canvas)', transform: 'translate(-50%,-50%)', boxShadow: '0 0 0 1px rgba(201,168,106,0.4)' }} />
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 4 }}>
                <span style={{ fontFamily: 'var(--font-mono)', fontSize: 9.5, color: 'var(--ink-40)' }}>{fmt(low)}</span>
                <span style={{ fontFamily: 'var(--font-mono)', fontSize: 9.5, color: 'var(--ink-40)' }}>{fmt(high)}</span>
            </div>
        </div>
    );
};

/* ═══════════════════════════════════════════════════════════════════════════
   LEFT PANEL
   ═══════════════════════════════════════════════════════════════════════════ */

function QuotePanel({ quote, quoteStatus, quoteRetry, fmtPrice }) {
    const updatedAt = quote?.last_updated
        ? new Date(quote.last_updated).toLocaleString('en-US', {month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'})
        : null;
    const action = updatedAt != null && (
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontFamily: 'var(--font-mono)', fontSize: 9.5, color: 'var(--ink-40)' }}>
            <span style={{ width: 4, height: 4, borderRadius: 999, background: 'var(--ink-40)', flexShrink: 0 }} />{quote?.price_kind === 'previous_close' ? 'Previous close · ' : ''}{updatedAt}
        </span>
    );
    return (
        <PanelSection label="Quote" error={quote?.error} status={quoteStatus} retry={quoteRetry} action={action}>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '7px 14px' }}>
                {[
                    ['Open',   quote?.open           != null ? fmtPrice(quote.open)           : '—'],
                    ['Prev',   quote?.previous_close  != null ? fmtPrice(quote.previous_close)  : '—'],
                    ['High',   quote?.high            != null ? fmtPrice(quote.high)            : '—'],
                    ['Low',    quote?.low             != null ? fmtPrice(quote.low)             : '—'],
                    ['Bid',    '—'],
                    ['Ask',    '—'],
                ].map(([k, v]) => (
                    <div key={k}>
                        <div style={{ fontSize: 9.5, color: 'var(--ink-40)', textTransform: 'uppercase', letterSpacing: '0.10em', fontWeight: 600 }}>{k}</div>
                        <div style={{ fontFamily: 'var(--font-mono)', fontSize: 13, color: 'var(--ink-00)', marginTop: 3 }}>{v}</div>
                    </div>
                ))}
            </div>
            {quote?.high != null && quote?.low != null && (
                <RangeMeter label="Day range" low={quote.low} high={quote.high} value={quote.last_price ?? quote.open ?? quote.high} fmt={fmtPrice} />
            )}
            {quote?.high_52w != null && quote?.low_52w != null && (
                <RangeMeter label="52-week" low={quote.low_52w} high={quote.high_52w} value={quote.last_price ?? quote.previous_close ?? quote.high_52w} fmt={fmtPrice} />
            )}
        </PanelSection>
    );
}

function SignalsPanel({ sym, signal, signalStatus, signalRetry }) {
    const sevMap = {
        HIGH:   { col: 'var(--crimson-500)', bg: 'rgba(209,107,107,0.10)', label: 'High' },
        MEDIUM: { col: 'var(--aurum-100)',   bg: 'rgba(201,168,106,0.10)', label: 'Med'  },
        LOW:    { col: 'var(--ink-30)',       bg: 'rgba(255,255,255,0.05)', label: 'Low'  },
    };

    return (
        <PanelSection label="Active signals" error={signal?.error} status={signalStatus} retry={signalRetry} pb={0}>
            {!signal?.signal_type ? (
                <div style={{ fontSize: 12, color: 'var(--ink-40)' }}>No active signals for {sym}</div>
            ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
                    {[signal].map((s, i) => {
                        const riskKey = (s.risk_level || 'LOW').toUpperCase();
                        const sv = sevMap[riskKey] || sevMap.LOW;
                        return (
                            <div key={i} style={{ display: 'flex', alignItems: 'flex-start', gap: 8, padding: '8px 10px', background: 'rgba(255,255,255,0.02)', border: '1px solid rgba(255,255,255,0.06)', borderRadius: 8 }}>
                                <span style={{ padding: '1px 6px', borderRadius: 3, fontSize: 9, fontWeight: 600, letterSpacing: '0.08em', textTransform: 'uppercase', color: sv.col, background: sv.bg, flexShrink: 0, marginTop: 2 }}>{sv.label}</span>
                                <div style={{ flex: 1, minWidth: 0 }}>
                                    <div style={{ fontSize: 11.5, color: 'var(--ink-10)', lineHeight: 1.45 }}>{s.rationale || s.signal_type}</div>
                                    <div style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--ink-40)', marginTop: 3 }}>
                                        {s.signal_type} · {s.created_at ? new Date(s.created_at).toLocaleDateString() : '—'}
                                    </div>
                                </div>
                            </div>
                        );
                    })}
                </div>
            )}
        </PanelSection>
    );
}

function LeftPanel({ sym, picked, fmtPrice, quote, quoteStatus, quoteRetry, signal, signalStatus, signalRetry, watchlists, onToggleWatchlist, onCreateWatchlist }) {
    return (
        <div style={{ position: 'sticky', top: 14, maxHeight: 'calc(100vh - 110px)', overflowY: 'auto', scrollbarWidth: 'none' }}>
            {/* Identity card */}
            <div style={{ padding: '13px 14px', borderRadius: 10, background: 'rgba(255,255,255,0.025)', border: '1px solid rgba(255,255,255,0.07)', marginBottom: 14 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 9, marginBottom: 11 }}>
                    <div style={{ width: 32, height: 32, borderRadius: 7, background: 'rgba(255,255,255,0.05)', border: '1px solid rgba(255,255,255,0.08)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontFamily: 'var(--font-mono)', fontSize: 9.5, fontWeight: 600, color: 'var(--ink-00)', flexShrink: 0 }}>
                        {sym.slice(0, 4)}
                    </div>
                    <div style={{ minWidth: 0 }}>
                        <div style={{ fontFamily: 'var(--font-mono)', fontSize: 14, fontWeight: 600, color: 'var(--ink-00)', letterSpacing: '0.04em' }}>{sym}</div>
                        <div style={{ fontSize: 10.5, color: 'var(--ink-40)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{picked.name}</div>
                    </div>
                </div>
                <div style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}>
                    <span style={{ fontFamily: 'var(--font-mono)', fontSize: 20, fontWeight: 500, color: 'var(--ink-00)', letterSpacing: '-0.015em' }}>{fmtPrice(quote?.last_price ?? picked.price)}</span>
                    <span style={{ fontFamily: 'var(--font-mono)', fontSize: 12, color: (isFutures(picked) || picked.dayPct == null) ? 'var(--ink-40)' : picked.dayPct >= 0 ? 'var(--sage-500)' : 'var(--crimson-500)' }}>
                        {(isFutures(picked) || picked.dayPct == null) ? '—' : `${picked.dayPct >= 0 ? '▲' : '▼'} ${(Math.abs(picked.dayPct) * 100).toFixed(2)}%`}
                    </span>
                </div>
                <div style={{ fontSize: 10.5, color: 'var(--ink-40)', marginTop: 4 }}>
                    {CLASS_LABEL[picked.class] || picked.class} · {picked.sector}
                </div>
            </div>

            <div style={{ paddingLeft: 2, paddingRight: 2 }}>
                <QuotePanel sym={sym} quote={quote} quoteStatus={quoteStatus} quoteRetry={quoteRetry} fmtPrice={fmtPrice} />
                <WatchlistPicker symbol={sym} lists={watchlists} onToggle={onToggleWatchlist} onCreate={onCreateWatchlist} />
                <SignalsPanel sym={sym} signal={signal} signalStatus={signalStatus} signalRetry={signalRetry} />
            </div>
        </div>
    );
}

/* ═══════════════════════════════════════════════════════════════════════════
   CENTER PANEL
   ═══════════════════════════════════════════════════════════════════════════ */

const REC_COLOR = {
    BUY:       { col: 'var(--sage-500)',    bg: 'rgba(111,174,136,0.08)',  bdr: 'rgba(111,174,136,0.22)' },
    'AVG DOWN':{ col: 'var(--sage-500)',    bg: 'rgba(111,174,136,0.06)',  bdr: 'rgba(111,174,136,0.18)' },
    SELL:      { col: 'var(--crimson-500)', bg: 'rgba(209,107,107,0.08)',  bdr: 'rgba(209,107,107,0.22)' },
    HOLD:      { col: 'var(--ink-30)',      bg: 'rgba(255,255,255,0.04)',  bdr: 'rgba(255,255,255,0.09)' },
    // Prototype aliases
    ADD:       { col: 'var(--sage-500)',    bg: 'rgba(111,174,136,0.08)',  bdr: 'rgba(111,174,136,0.22)' },
    REDUCE:    { col: 'var(--crimson-500)', bg: 'rgba(209,107,107,0.08)',  bdr: 'rgba(209,107,107,0.22)' },
};

function CenterPanel({sym,picked,refreshTick,nativeCurrency,onTechnicalUpdated}) {
    return <div>
        <TerminalChart key={`${sym}-${refreshTick}`} sym={sym} dayPct={picked.dayPct} currency={nativeCurrency}/>
        <TechnicalIndicators symbol={sym} revision={refreshTick} onCalculated={onTechnicalUpdated}/>
    </div>;
}

/* ═══════════════════════════════════════════════════════════════════════════
   RIGHT PANEL
   ═══════════════════════════════════════════════════════════════════════════ */

function AIAnalysisPanel({ sym, aiData, aiStatus, aiError, onRun, onRetry }) {
    const action = aiData?.generatedAt
        ? <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontFamily: 'var(--font-mono)', fontSize: 9.5, color: 'var(--ink-40)' }}>
            <Clock sz={9} />{new Date(aiData.generatedAt).toLocaleString('en-US', {month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'})}
          </span>
        : null;

    const rec   = aiData?.recommended_action || aiData?.rec;
    const recCfg = (REC_COLOR[rec] || REC_COLOR.HOLD);
    const conf  = aiData?.confidence != null
        ? (aiData.confidence > 1 ? aiData.confidence : Math.round(aiData.confidence * 100))
        : null;

    return (
        <div style={{ marginBottom: 14 }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 7, gap: 6 }}>
                <span style={{ fontSize: 9.5, letterSpacing: '0.14em', textTransform: 'uppercase', color: 'var(--ink-40)', fontWeight: 600 }}>AI analysis</span>
                {action}
            </div>
            <div style={{ borderTop: '1px solid rgba(255,255,255,0.05)', paddingTop: 10 }}>
                {(aiStatus === 'idle' || aiStatus === 'loading') && (
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: 14, color: 'var(--ink-40)', fontSize: 12.5, background: 'rgba(201,168,106,0.025)', border: '1px solid rgba(201,168,106,0.10)', borderRadius: 10 }}>
                        {aiStatus === 'loading'
                            ? <><Spin sz={12} /> Analyzing <span style={{ fontFamily: 'var(--font-mono)', color: 'var(--ink-20)', marginLeft: 4 }}>{sym}</span>…</>
                            : <><Clock sz={12} /> No AI analysis yet — click Run to generate</>}
                    </div>
                )}
                {aiStatus === 'error' && (
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '8px 10px', background: 'rgba(209,107,107,0.04)', border: '1px solid rgba(209,107,107,0.12)', borderRadius: 7, gap: 8 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 5, color: 'var(--crimson-500)', fontSize: 11.5 }}><Alert sz={11} /> {aiError?.message || 'Analysis failed'}</div>
                        <button onClick={onRetry} style={{ display: 'inline-flex', alignItems: 'center', gap: 4, height: 22, padding: '0 8px', borderRadius: 4, cursor: 'pointer', background: 'transparent', border: '1px solid rgba(209,107,107,0.25)', color: 'var(--crimson-500)', fontSize: 10.5, fontFamily: 'var(--font-ui)' }}><Refresh sz={10} /> Retry</button>
                    </div>
                )}
                {aiStatus === 'ok' && aiData && (
                    <div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 14, paddingBottom: 14, borderBottom: '1px solid rgba(255,255,255,0.06)' }}>
                            <div>
                                <div style={{ fontSize: 9, letterSpacing: '0.14em', textTransform: 'uppercase', color: 'var(--ink-40)', fontWeight: 600, marginBottom: 5 }}>Recommendation</div>
                                <span style={{ display: 'inline-flex', alignItems: 'center', padding: '5px 14px', borderRadius: 7, background: recCfg.bg, border: `1px solid ${recCfg.bdr}`, color: recCfg.col, fontFamily: 'var(--font-mono)', fontSize: 15, fontWeight: 700, letterSpacing: '0.06em' }}>
                                    {rec}
                                </span>
                            </div>
                            <div style={{ width: 1, height: 42, background: 'rgba(255,255,255,0.06)', flexShrink: 0 }} />
                            <div style={{ flex: 1 }}>
                                <div style={{ fontSize: 9, letterSpacing: '0.14em', textTransform: 'uppercase', color: 'var(--ink-40)', fontWeight: 600, marginBottom: 6 }}>Confidence</div>
                                <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
                                    {conf != null && (
                                        <div style={{ display: 'flex', gap: 2 }}>
                                            {Array.from({ length: 10 }, (_, i) => (
                                                <span key={i} style={{ width: 9, height: 4, borderRadius: 2, background: i < Math.round(conf / 10) ? recCfg.col : 'rgba(255,255,255,0.07)' }} />
                                            ))}
                                        </div>
                                    )}
                                    <span style={{ fontFamily: 'var(--font-mono)', fontSize: 16, fontWeight: 600, color: 'var(--ink-00)', letterSpacing: '-0.02em' }}>{conf != null ? `${conf}%` : '—'}</span>
                                </div>
                            </div>
                        </div>

                        {(aiData.take || aiData.summary || aiData.explanation) && (
                            <div style={{ fontSize: 12.5, color: 'var(--ink-20)', lineHeight: 1.6, marginBottom: 13, padding: '10px 12px', background: 'rgba(255,255,255,0.02)', borderRadius: 8, borderLeft: '2px solid rgba(201,168,106,0.28)' }}>
                                <ConciseAnalysis text={aiData.take || aiData.summary || aiData.explanation}/>
                            </div>
                        )}

                        {!!aiData.missing_data?.length && <details style={{padding: 10, fontSize: 12}}><summary>Data gaps ({aiData.missing_data.length})</summary>{aiData.missing_data.map(item => <div key={item}>{item}</div>)}</details>}
                        {/* Bull / Bear cases */}
                        {(aiData.bull_case || aiData.bear_case) && (
                            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginBottom: 12 }}>
                                {aiData.bull_case && (
                                    <div style={{ padding: '9px 10px', borderRadius: 7, background: 'rgba(111,174,136,0.06)', border: '1px solid rgba(111,174,136,0.12)' }}>
                                        <div style={{ fontSize: 9, letterSpacing: '0.12em', textTransform: 'uppercase', color: 'var(--sage-500)', fontWeight: 600, marginBottom: 5 }}>Bull case</div>
                                        <div style={{ fontSize: 11.5, color: 'var(--ink-20)', lineHeight: 1.45 }}>{aiData.bull_case}</div>
                                    </div>
                                )}
                                {aiData.bear_case && (
                                    <div style={{ padding: '9px 10px', borderRadius: 7, background: 'rgba(209,107,107,0.04)', border: '1px solid rgba(209,107,107,0.12)' }}>
                                        <div style={{ fontSize: 9, letterSpacing: '0.12em', textTransform: 'uppercase', color: 'var(--crimson-500)', fontWeight: 600, marginBottom: 5 }}>Bear case</div>
                                        <div style={{ fontSize: 11.5, color: 'var(--ink-20)', lineHeight: 1.45 }}>{aiData.bear_case}</div>
                                    </div>
                                )}
                            </div>
                        )}

                        {/* Reasoning bullets (legacy field) */}
                        {aiData.reasoning?.length > 0 && (
                            <div style={{ marginBottom: 11 }}>
                                <div style={{ fontSize: 9, letterSpacing: '0.14em', textTransform: 'uppercase', color: 'var(--ink-40)', fontWeight: 600, marginBottom: 8 }}>Reasoning</div>
                                {aiData.reasoning.map((r, i) => (
                                    <div key={i} style={{ display: 'flex', gap: 8, alignItems: 'flex-start', marginBottom: i < aiData.reasoning.length - 1 ? 6 : 0 }}>
                                        <span style={{ width: 4, height: 4, borderRadius: 999, background: 'var(--aurum-500)', opacity: 0.7, flexShrink: 0, marginTop: 6 }} />
                                        <span style={{ fontSize: 12, color: 'var(--ink-10)', lineHeight: 1.5 }}>{r}</span>
                                    </div>
                                ))}
                            </div>
                        )}

                        <button onClick={onRun} style={{ display: 'inline-flex', alignItems: 'center', gap: 5, height: 24, padding: '0 10px', borderRadius: 5, background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.08)', color: 'var(--ink-30)', fontSize: 11, fontFamily: 'var(--font-ui)', cursor: 'pointer' }}>
                            <Refresh sz={10} /> Re-run
                        </button>
                    </div>
                )}
                {aiStatus === 'ok' && !aiData && (
                    <div style={{ padding: '18px', textAlign: 'center' }}>
                        <div style={{ fontSize: 13, color: 'var(--ink-30)', marginBottom: 12 }}>No AI analysis available for {sym}</div>
                        <button onClick={onRun} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, height: 30, padding: '0 14px', borderRadius: 7, background: 'rgba(201,168,106,0.08)', border: '1px solid rgba(201,168,106,0.25)', color: 'var(--aurum-100)', fontSize: 11.5, fontFamily: 'var(--font-ui)', cursor: 'pointer' }}>
                            <Zap sz={11} /> Run analysis
                        </button>
                    </div>
                )}
            </div>
        </div>
    );
}

function RecommendationPanel({ sym, recs }) {
    const rec = recs.find(r => {
        const ref = r.scope?.ref || r.scope?.ticker || r.asset_symbol || r.symbol;
        return ref === sym || ref === sym.replace(/\.NS$/, '');
    });
    const status = 'ok';
    const r = rec ? (REC_COLOR[rec.action] || REC_COLOR.HOLD) : null;
    return (
        <PanelSection label="Recommendation" status={status} pb={14}>
            {!rec ? (
                <div style={{ fontSize: 12, color: 'var(--ink-40)', lineHeight: 1.5 }}>
                    No active recommendation for <span style={{ fontFamily: 'var(--font-mono)', color: 'var(--ink-20)' }}>{sym}</span>
                </div>
            ) : (
                <div style={{ padding: '10px 12px', borderRadius: 8, background: r.bg, border: `1px solid ${r.bdr}` }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6, flexWrap: 'wrap' }}>
                        <span style={{ fontFamily: 'var(--font-mono)', fontSize: 12, fontWeight: 700, color: r.col, letterSpacing: '0.06em' }}>{rec.action}</span>
                        {rec.confidence != null && (
                            <span style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--ink-40)' }}>
                                conf {rec.confidence > 1 ? Math.round(rec.confidence) : Math.round(rec.confidence * 100)}%
                            </span>
                        )}
                        {rec.createdAt && (
                            <span style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--ink-50)', marginLeft: 'auto' }}>{rec.createdAt}</span>
                        )}
                    </div>
                    {rec.title && (
                        <div style={{ fontSize: 12, color: 'var(--ink-10)', lineHeight: 1.45 }}>{rec.title}</div>
                    )}
                </div>
            )}
        </PanelSection>
    );
}

function NewsPanel({ sym, news, newsStatus, newsRetry }) {
    const [refreshing,setRefreshing]=useState(false);
    const [refreshError,setRefreshError]=useState(null);
    const refresh=async()=>{setRefreshing(true);setRefreshError(null);try{await apiService.refreshNewsForSymbol(sym);newsRetry();}catch(e){setRefreshError(e.message);}finally{setRefreshing(false);}};
    const sc = { positive: 'var(--sage-500)', negative: 'var(--crimson-500)', neutral: 'var(--ink-40)' };
    return (
        <PanelSection label="News" status={newsStatus} retry={newsRetry} pb={14}>
            <button className="du3-cta ghost" style={{fontSize:10.5,height:26,marginBottom:8}} disabled={refreshing} onClick={refresh}>{refreshing?'Fetching news…':'Refresh news'}</button>
            {refreshError && <p role="alert" style={{fontSize:11}}>{refreshError}</p>}
            {!news?.length ? (
                <div style={{ fontSize: 11.5, color: 'var(--ink-50)', lineHeight: 1.5 }}>No stored news for {sym}. Refresh to check providers.</div>
            ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 9 }}>
                    {news.slice(0, 5).map((n, i) => {
                        const sentiment = n.sentiment || n.s || 'neutral';
                        const dotCol = sc[sentiment] || sc.neutral;
                        const ago = n.published_at
                            ? (() => { const d = Math.round((Date.now() - new Date(n.published_at).getTime()) / 3600000); return d < 24 ? `${d}h` : `${Math.round(d / 24)}d`; })()
                            : n.ago;
                        return (
                            <div key={i} style={{ display: 'flex', alignItems: 'flex-start', gap: 8 }}>
                                <span style={{ width: 5, height: 5, borderRadius: 999, background: dotCol, flexShrink: 0, marginTop: 5 }} />
                                <div style={{ minWidth: 0 }}>
                                    <div style={{ fontSize: 11.5, color: 'var(--ink-10)', lineHeight: 1.4, marginBottom: 2 }}>{n.title || n.headline}</div>
                                    <div style={{ fontSize: 10.5, color: 'var(--ink-50)' }}>{n.source || n.src} · {ago} ago</div>
                                </div>
                            </div>
                        );
                    })}
                </div>
            )}
        </PanelSection>
    );
}

function ThemeExposurePanel({ sym, themes, themesStatus, themesRetry }) {
    const tc = { up: 'var(--sage-500)', neutral: 'var(--ink-40)', down: 'var(--crimson-500)' };
    return (
        <PanelSection label="Theme exposure" status={themesStatus} retry={themesRetry} pb={0}>
            {!themes?.length ? (
                <div style={{ fontSize: 11.5, color: 'var(--ink-50)', lineHeight: 1.5 }}>No theme exposure data for {sym}</div>
            ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    {themes.slice(0, 3).map(t => {
                        const rel = t.weight;
                        const trend = t.trend || 'neutral';
                        return (
                            <div key={t.id || t.name} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                                <div style={{ flex: 1, minWidth: 0 }}>
                                    <a href={'/markets/themes/'+encodeURIComponent(t.id)} style={{fontSize:12,color:'var(--ink-10)',fontWeight:500}}>{t.name}</a><div title={t.correlation_method} style={{fontSize:10,color:'var(--ink-40)',marginTop:3}}>Correlation {t.correlation == null ? 'unavailable' : t.correlation.toFixed(2)} · {t.samples || 0} matched returns</div>
                                    <div style={{ height: 3, borderRadius: 999, background: 'rgba(255,255,255,0.06)', marginTop: 5 }}>
                                        <div style={{ width: `${rel == null ? '—' : `${Math.round(rel * 100)}% weight`}`, height: '100%', borderRadius: 'inherit', background: 'var(--aurum-500)', opacity: 0.6 }} />
                                    </div>
                                </div>
                                <span style={{ fontFamily: 'var(--font-mono)', fontSize: 10.5, color: tc[trend] || 'var(--ink-40)', flexShrink: 0, minWidth: 28, textAlign: 'right' }}>
                                    {rel == null ? '—' : `${Math.round(rel * 100)}% weight`}
                                </span>
                            </div>
                        );
                    })}
                </div>
            )}
        </PanelSection>
    );
}

function AskAureonPanel({sym}) { return <AureonChat contextType="signal" contextId={sym} title={`Ask about ${sym}`}/>; }

function AnalysisHistoryPanel({ history }) {
    const [open, setOpen] = useState(false);
    const rc = { ADD: 'var(--sage-500)', BUY: 'var(--sage-500)', REDUCE: 'var(--crimson-500)', SELL: 'var(--crimson-500)', HOLD: 'var(--ink-30)' };
    return (
        <div>
            <button onClick={() => setOpen(o => !o)} style={{ width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'space-between', background: 'none', border: 'none', cursor: 'pointer', padding: 0, marginBottom: 7, gap: 8 }}>
                <span style={{ fontSize: 9.5, letterSpacing: '0.14em', textTransform: 'uppercase', color: 'var(--ink-40)', fontWeight: 600 }}>Analysis history</span>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <span style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--ink-40)' }}>{history.length} run{history.length !== 1 ? 's' : ''}</span>
                    <ChevDown up={open} />
                </div>
            </button>
            <div style={{ borderTop: '1px solid rgba(255,255,255,0.05)', paddingTop: 9 }}>
                {history.length === 0 ? (
                    <div style={{ fontSize: 12, color: 'var(--ink-40)' }}>No runs this session.</div>
                ) : open ? (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                        {history.slice().reverse().map(h => (
                            <div key={h.id} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '8px 10px', background: 'rgba(255,255,255,0.02)', border: '1px solid rgba(255,255,255,0.06)', borderRadius: 7 }}>
                                <span style={{ fontFamily: 'var(--font-mono)', fontSize: 11, fontWeight: 700, color: rc[h.rec] || 'var(--ink-30)', minWidth: 44 }}>{h.rec}</span>
                                <div style={{ flex: 1, minWidth: 0 }}>
                                    <div style={{ display: 'flex', gap: 2, marginBottom: 2 }}>
                                        {Array.from({ length: 10 }, (_, i) => (
                                            <span key={i} style={{ width: 7, height: 3, borderRadius: 1, background: i < Math.round(h.conf / 10) ? rc[h.rec] || 'var(--ink-30)' : 'rgba(255,255,255,0.07)' }} />
                                        ))}
                                    </div>
                                    <div style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--ink-40)' }}>{h.conf}%</div>
                                </div>
                                <span style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--ink-40)', flexShrink: 0 }}>{h.ts}</span>
                            </div>
                        ))}
                    </div>
                ) : (
                    <div style={{ display: 'flex', gap: 7, flexWrap: 'wrap' }}>
                        {history.slice(-3).reverse().map(h => (
                            <span key={h.id} style={{ fontFamily: 'var(--font-mono)', fontSize: 10.5, padding: '3px 8px', borderRadius: 4, background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.07)', color: rc[h.rec] || 'var(--ink-30)' }}>{h.rec} · {h.conf}%</span>
                        ))}
                        {history.length > 3 && <span style={{ fontSize: 10.5, color: 'var(--ink-40)', alignSelf: 'center' }}>+{history.length - 3} more</span>}
                    </div>
                )}
            </div>
        </div>
    );
}

function Divider() {
    return <div style={{ height: 1, background: 'rgba(255,255,255,0.05)', margin: '2px 0 14px' }} />;
}

function RightPanel({ sym, quote, aiData, aiStatus, aiError, onRunAI, aiHistory, recs, news, newsStatus, newsRetry, themes, themesStatus, themesRetry }) {
    return (
        <div style={{ position: 'sticky', top: 14, maxHeight: 'calc(100vh - 110px)', overflowY: 'auto', scrollbarWidth: 'none' }}>
            <div style={{ paddingLeft: 2, paddingRight: 2 }}>
                <AIAnalysisPanel sym={sym} aiData={aiData} aiStatus={aiStatus} aiError={aiError} onRun={onRunAI} onRetry={onRunAI} />
                <Divider />
                <RecommendationPanel sym={sym} recs={recs} />
                <Divider />
                <NewsPanel sym={sym} news={news} newsStatus={newsStatus} newsRetry={newsRetry} />
                <Divider />
                <ThemeExposurePanel sym={sym} themes={themes} themesStatus={themesStatus} themesRetry={themesRetry} />
                <Divider />
                <AskAureonPanel sym={sym} assetId={quote?.asset_id} />
                <Divider />
                <AnalysisHistoryPanel history={aiHistory} />
            </div>
        </div>
    );
}

/* ═══════════════════════════════════════════════════════════════════════════
   ASSET VIEW — 3-panel orchestrator
   ═══════════════════════════════════════════════════════════════════════════ */
function AssetView({ sym, picked, fmtPrice, watchlists, setWatchlists, recsActive }) {
    const navigate = useNavigate();

    // ── Data state ─────────────────────────────────────────────────
    const quoteQuery = useAssetQuote(sym);
    const quote = quoteQuery.error ? {...quoteQuery.data,error:quoteQuery.error.message} : quoteQuery.data;
    const quoteStatus = quoteQuery.isPending ? 'loading' : quoteQuery.error ? 'error' : 'ok';
    const [refreshingAsset,setRefreshingAsset]=useState(false);
    const [dataMessage,setDataMessage]=useState(null);

    const [signal,       setSignal]       = useState(null);
    const [signalStatus, setSignalStatus] = useState('loading');
    const [sigAttempt,   setSigAttempt]   = useState(0);
    const [sigGenState,  setSigGenState]  = useState('idle'); // idle|loading|ok|error

    const analysis = useAssetAnalysis(sym);
    const aiData = analysis.data ? {...analysis.data, generatedAt: analysis.data.generated_at} : null;
    const aiStatus = analysis.error ? 'error' : analysis.loading ? 'loading' : 'ok';
    const aiHistory = analysis.history.map(entry => ({id: entry.generation_id, rec: entry.recommended_action || 'Insufficient data', conf: entry.confidence == null ? null : Math.round(entry.confidence * 100), ts: new Date(entry.generated_at).toLocaleString()}));
    const aiLoading = analysis.pending;

    const [news,       setNews]       = useState(null);
    const [newsStatus, setNewsStatus] = useState('loading');
    const [newsAttempt, setNewsAttempt] = useState(0);

    const [themes,       setThemes]       = useState(null);
    const [themesStatus, setThemesStatus] = useState('loading');
    const [themesAttempt, setThemesAttempt] = useState(0);

    // ── Signal ─────────────────────────────────────────────────────
    useEffect(() => {
        let cancelled = false;
        apiService.getAssetSignal(sym)
            .then(res => { if (!cancelled) { setSignal(res || null); setSignalStatus('ok'); } })
            .catch(e => { if (!cancelled) {setSignal({error:e.message});setSignalStatus('error');} });
        return () => { cancelled = true; };
    }, [sym, sigAttempt]);

    // ── News ───────────────────────────────────────────────────────
    useEffect(() => {
        let cancelled = false;
        apiService.fetchNewsForSymbol(sym)
            .then(res => { if (!cancelled) { setNews(Array.isArray(res) ? res : (res?.data ?? [])); setNewsStatus('ok'); } })
            .catch(() => { if (!cancelled) setNewsStatus('error'); });
        return () => { cancelled = true; };
    }, [sym, newsAttempt]);

    // ── Themes ─────────────────────────────────────────────────────
    useEffect(() => {
        let cancelled = false;
        apiService.getThemesForSymbol(sym)
            .then(res => { if (!cancelled) { setThemes(Array.isArray(res) ? res : (res?.data ?? [])); setThemesStatus('ok'); } })
            .catch(() => { if (!cancelled) setThemesStatus('error'); });
        return () => { cancelled = true; };
    }, [sym, themesAttempt]);

    // ── Actions ────────────────────────────────────────────────────
    const handleRunAI = analysis.run;

    const handleGenerateSignal = useCallback(() => {
        setSigGenState(cur => {
            if (cur === 'loading') return cur;
            apiService.generateAssetSignal(sym)
                .then(res => { setSignal(res || null); setSigGenState('ok'); })
                .catch(() => setSigGenState('error'));
            return 'loading';
        });
    }, [sym]);

    const updateList = useCallback(updated=>setWatchlists(lists=>lists.map(list=>list.id===updated.id?updated:list)),[setWatchlists]);
    const handleToggleWatchlist = useCallback(async (id, symbol, add) => {
        const updated = add ? await apiService.addWatchlistSymbol(id,symbol) : await apiService.removeWatchlistSymbol(id,symbol);
        updateList(updated);
    }, [updateList]);
    const handleCreateWatchlist = useCallback(async (name,symbol) => {
        const created = await apiService.createWatchlist(name);
        setWatchlists(lists=>[...lists,created]);
        try { updateList(await apiService.addWatchlistSymbol(created.id,symbol)); }
        catch(e) { throw new Error(`List "${name}" was created, but the asset could not be added. Select the list to retry. ${e.message}`); }
    },[setWatchlists,updateList]);

    const handleTechnicalUpdated=useCallback(()=>setSigAttempt(a=>a+1),[]);

    return (
        <>
            <style>{`@keyframes tSpin{to{transform:rotate(360deg)}} @keyframes cardEnter{from{opacity:0;transform:translateY(-4px)}to{opacity:1;transform:none}}`}</style>

            {/* Action bar */}
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12, flexWrap: 'wrap' }}>
                <button
                    disabled={sigGenState === 'loading'}
                    onClick={handleGenerateSignal}
                    style={{ display: 'inline-flex', alignItems: 'center', gap: 6, height: 36, padding: '0 14px', borderRadius: 8, background: sigGenState === 'loading' ? 'transparent' : 'rgba(201,168,106,0.08)', border: '1px solid rgba(201,168,106,0.25)', color: sigGenState === 'loading' ? 'var(--ink-40)' : 'var(--aurum-100)', fontSize: 12.5, fontFamily: 'var(--font-ui)', cursor: sigGenState === 'loading' ? 'default' : 'pointer', fontWeight: 500 }}>
                    {sigGenState === 'loading' ? <Spin sz={12} /> : <Zap sz={13} />}
                    {sigGenState === 'loading' ? 'Generating…' : 'Generate Signal'}
                </button>
                <button
                    disabled={aiLoading}
                    onClick={handleRunAI}
                    style={{ display: 'inline-flex', alignItems: 'center', gap: 6, height: 36, padding: '0 14px', borderRadius: 8, background: aiLoading ? 'transparent' : 'rgba(255,255,255,0.04)', border: '1px solid rgba(255,255,255,0.10)', color: aiLoading ? 'var(--ink-40)' : 'var(--ink-20)', fontSize: 12.5, fontFamily: 'var(--font-ui)', cursor: aiLoading ? 'default' : 'pointer', fontWeight: 500 }}>
                    {aiLoading ? <Spin sz={12} /> : null}
                    {aiLoading ? 'Analyzing…' : 'Run AI'}
                </button>
                <div style={{ flex: 1 }} />
                {picked.class !== 'index' && (
                    <button onClick={() => navigate('/assets/' + sym)} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, height: 36, padding: '0 14px', borderRadius: 8, background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(255,255,255,0.10)', color: 'var(--ink-20)', fontSize: 12.5, fontFamily: 'var(--font-ui)', cursor: 'pointer', fontWeight: 500 }}>
                        Open full detail →
                    </button>
                )}
            </div>

            <div style={{display:'flex',gap:12,marginBottom:10}}><button className="du3-cta ghost" disabled={refreshingAsset} onClick={async()=>{setRefreshingAsset(true);setDataMessage(null);try{const r=await apiService.refreshAssetData(sym);setDataMessage(Object.entries(r.steps||{}).map(([name,step])=>`${name}: ${step.status}${step.error?' · '+step.error:''}`).join(' | '));quoteQuery.refetch();setSigAttempt(a=>a+1);setNewsAttempt(a=>a+1);setThemesAttempt(a=>a+1);}catch(e){setDataMessage(e.message);}finally{setRefreshingAsset(false);}}}>{refreshingAsset?'Refreshing asset…':'Refresh asset data'}</button>{dataMessage&&<small role="status">{dataMessage}</small>}</div>
            {/* Symbol strip */}
            <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '10px 14px', background: 'rgba(255,255,255,0.02)', border: '1px solid rgba(255,255,255,0.06)', borderRadius: 10, flexWrap: 'wrap', marginBottom: 14 }}>
                <div style={{ width: 32, height: 32, borderRadius: 8, background: 'rgba(255,255,255,0.05)', border: '1px solid rgba(255,255,255,0.08)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontFamily: 'var(--font-mono)', fontSize: 9.5, fontWeight: 600, color: 'var(--ink-00)', flexShrink: 0 }}>
                    {sym.slice(0, 4)}
                </div>
                <div>
                    <div style={{ fontFamily: 'var(--font-mono)', fontSize: 13.5, fontWeight: 600, color: 'var(--ink-00)', letterSpacing: '0.04em' }}>{sym}</div>
                    <div style={{ fontSize: 11, color: 'var(--ink-40)' }}>{picked.name} · {picked.sector}</div>
                </div>
                <div style={{ marginLeft: 'auto', display: 'flex', alignItems: 'baseline', gap: 12, flexWrap: 'wrap' }}>
                    <span style={{ fontFamily: 'var(--font-mono)', fontSize: 26, fontWeight: 500, color: 'var(--ink-00)', letterSpacing: '-0.02em' }}>{fmtPrice(quote?.last_price ?? picked.price)}</span>
                    <span style={{ fontFamily: 'var(--font-mono)', fontSize: 13, color: (isFutures(picked) || picked.dayPct == null) ? 'var(--ink-40)' : picked.dayPct >= 0 ? 'var(--sage-500)' : 'var(--crimson-500)' }}>
                        {(isFutures(picked) || picked.dayPct == null) ? '—' : `${picked.dayPct >= 0 ? '▲' : '▼'} ${(Math.abs(picked.dayPct) * 100).toFixed(2)}%`}
                    </span>
                    <span style={{ fontSize: 10.5, color: 'var(--ink-40)', padding: '2px 7px', background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(255,255,255,0.07)', borderRadius: 4 }}>
                        {picked.ex} · {picked.region}
                    </span>
                </div>
            </div>

            {/* 3-panel body */}
            <div style={{ display: 'grid', gridTemplateColumns: '224px 1fr 288px', gap: 14, alignItems: 'start' }}>
                <LeftPanel
                    sym={sym}
                    picked={picked}
                    fmtPrice={fmtPrice}
                    quote={quote}
                    quoteStatus={quoteStatus}
                    quoteRetry={quoteQuery.refetch}
                    signal={signal}
                    signalStatus={signalStatus === 'ok' ? 'ok' : signalStatus}
                    signalRetry={() => { setSignal(null); setSignalStatus('loading'); setSigAttempt(a => a + 1); }}
                    watchlists={watchlists}
                    onToggleWatchlist={handleToggleWatchlist}
                    onCreateWatchlist={handleCreateWatchlist}
                />
                <CenterPanel refreshTick={quoteQuery.dataUpdatedAt} nativeCurrency={picked.class==='index'?'index points':quote?.currency || picked.currency || 'native currency'}
                    sym={sym}
                    picked={picked}
                    onTechnicalUpdated={handleTechnicalUpdated}
                />
                <RightPanel
                    sym={sym}
                    picked={picked}
                    quote={quote}
                    aiData={aiData}
                    aiStatus={aiLoading ? 'loading' : aiStatus}
                    aiError={analysis.error}
                    onRunAI={handleRunAI}
                    aiHistory={aiHistory}
                    recs={recsActive}
                    news={news}
                    newsStatus={newsStatus}
                    newsRetry={() => { setNews(null); setNewsStatus('loading'); setNewsAttempt(a => a + 1); }}
                    themes={themes}
                    themesStatus={themesStatus}
                    themesRetry={() => { setThemes(null); setThemesStatus('loading'); setThemesAttempt(a => a + 1); }}
                />
            </div>
            <div style={{ height: 40 }} />
        </>
    );
}

/* ═══════════════════════════════════════════════════════════════════════════
   TERMINAL — page root
   ═══════════════════════════════════════════════════════════════════════════ */
export default function Terminal() {
    const navigate=useNavigate();
    const { sym: initialSym } = useParams();
    const {state: navigationState} = useLocation();
    const navigatedAsset = navigationState?.asset && navigationState.asset.sym === initialSym ? navigationState.asset : null;
    const [query,       setQuery]       = useState('');
    const [pickedSym,   setPickedSym]   = useState(() => initialSym ? initialSym.trim() : null);

    useEffect(() => {
        setPickedSym(initialSym?.trim() || null); // eslint-disable-line react-hooks/set-state-in-effect
    }, [initialSym]);

    const [universe,    setUniverse]    = useState([]);
    const [catalogTotal, setCatalogTotal] = useState(0);
    const [indices,     setIndices]     = useState([]);
    const [watchlists,  setWatchlists]  = useState([]);
    const [loading,     setLoading]     = useState(true);
    const { holdings } = useAureonData();
    const { allRecs, active: activeRecIds } = useApp();
    const recsActive = useMemo(() => allRecs.filter(r => activeRecIds.includes(r.id)), [allRecs, activeRecIds]);

    useEffect(() => {
        Promise.allSettled([
            apiService.getMarketUniverse(),
            apiService.getMarketIndices(),
            apiService.getWatchlists(),
        ]).then(([univR, idxR, wlR]) => {
            const payload = univR.status === 'fulfilled' ? univR.value : [];
            const univ = payload.items || payload;
            setUniverse(univ);
            setCatalogTotal(payload.total ?? univ.length);
            if (idxR.status === 'fulfilled') setIndices(idxR.value || []);
            if (wlR.status === 'fulfilled') setWatchlists(wlR.value || []);

        }).finally(() => setLoading(false));
    }, []);

    const fullUniverse = useMemo(() => {
        const seedSyms = new Set(universe.map(u => u.sym));
        const portfolioEntries = holdings
            .filter(h => !seedSyms.has(h.ticker))
            .map(h => ({ sym: h.ticker, name: h.name || h.ticker, ex: h.ticker.endsWith('.NS') ? 'NSE' : '', region: h.currency === 'INR' ? 'IN' : 'US', class: h.class, sector: h.sector || '', price: h.price, dayPct: h.dayPct, spark: h.spark, mcap: null, wallet: h.wallet }));
        const indexEntries = indices
            .filter(idx => !seedSyms.has(idx.symbol || idx.sym))
            .map(idx => ({ sym: idx.symbol || idx.sym, name: idx.sym, ex: idx.region === 'IN' ? 'NSE' : '', region: idx.region || 'IN', class: 'index', sector: 'Market Index', price: idx.value ?? null, dayPct: idx.dayPct ?? null, spark: idx.spark || [], mcap: null }));
        const entries = [...universe, ...portfolioEntries, ...indexEntries];
        return navigatedAsset && !entries.some(a => a.sym === navigatedAsset.sym) ? [...entries, navigatedAsset] : entries;
    }, [universe, holdings, indices, navigatedAsset]);

    const [remote,setRemote]=useState({query:'',items:[],error:null});
    const results=useMemo(()=>remote.query===query.trim()?remote.items:[],[remote,query]);
    useEffect(()=>{
        const q=query.trim();if(!q)return;
        let cancelled=false;
        const timer=setTimeout(()=>{apiService.searchGlobalSymbol(q).then(data=>{if(!cancelled)setRemote({query:q,items:Array.isArray(data)?data:[],error:null});}).catch(e=>{if(!cancelled)setRemote({query:q,items:[],error:e.message});});},300);
        return()=>{cancelled=true;clearTimeout(timer);};
    },[query]);

    const selectedExists=fullUniverse.some(u=>u.sym===pickedSym);
    useEffect(() => {
        if (!pickedSym || selectedExists) return;
        let cancelled = false;
        const canonical = pickedSym.toUpperCase().replace(/\.BS$/, '.BO').replace(/^([A-Z]{1,5})\.([ABC])$/, '$1-$2');
        apiService.searchGlobalSymbol(canonical).then(data => {
            if (cancelled || !Array.isArray(data)) return;
            const exact = data.find(a => a.sym.toUpperCase() === canonical);
            const aliases = data.filter(a => [canonical + '.NS', canonical + '.BO'].includes(a.sym.toUpperCase()));
            const asset = exact || (aliases.length === 1 ? aliases[0] : null);
            if (asset) {
                setUniverse(prev => prev.some(a => a.sym === asset.sym) ? prev : [...prev, asset]);
                setPickedSym(asset.sym);
            }
        }).catch(() => {});
        return () => { cancelled = true; };
    }, [pickedSym, selectedExists]);

    const fmt = useFmtMoney();
    const picked = fullUniverse.find(u => u.sym === pickedSym) || null;
    const fmtPrice = useCallback(n => n == null ? '—' : (picked?.class === 'index' || picked?.sym?.startsWith('^')) ? `${Number(n).toLocaleString()} pts` : fmt(n,picked?.currency || (picked?.region === 'IN'?'INR':'USD')), [picked?.region, picked?.class, picked?.sym, picked?.currency, fmt]);
    const selectSym = useCallback((sym) => { const selected = results.find(r=>r.sym===sym); if(selected) setUniverse(prev=>prev.some(a=>a.sym===sym)?prev:[...prev,selected]); setPickedSym(sym); setQuery(''); navigate('/terminal/'+encodeURIComponent(sym)); }, [results,navigate]);

    if (loading) return (
        <div style={{ padding: '64px 20px', textAlign: 'center', color: 'var(--ink-40)', fontSize: 13 }}>
            Loading universe…
        </div>
    );

    return (
        <>
            {/* Index pill strip */}
            {indices.length > 0 && (
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>
                    {indices.map(idx => (
                        <button key={idx.sym} onClick={() => selectSym(idx.symbol || idx.sym)} style={{ display: 'flex', alignItems: 'center', gap: 7, padding: '5px 11px', borderRadius: 20, background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(255,255,255,0.08)', color: 'inherit', cursor: 'pointer', fontSize: 11.5 }}>
                            <span style={{ fontFamily: 'var(--font-mono)', fontWeight: 600, color: 'var(--ink-10)' }}>{idx.sym}</span>
                            <span style={{ fontFamily: 'var(--font-mono)', fontSize: 10.5, color: (idx.dayPct ?? 0) >= 0 ? 'var(--sage-500)' : 'var(--crimson-500)' }}>
                                {idx.dayPct == null ? '—' : `${idx.dayPct >= 0 ? '▲' : '▼'} ${(Math.abs(idx.dayPct) * 100).toFixed(2)}%`}
                            </span>
                        </button>
                    ))}
                </div>
            )}

            {/* Symbol search */}
            <div style={{ position: 'relative', marginBottom: 14 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 12, height: 54, padding: '0 18px', borderRadius: 12, background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(201,168,106,0.20)' }}>
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="var(--aurum-100)" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
                        <circle cx="11" cy="11" r="7" /><path d="M21 21l-4.3-4.3" />
                    </svg>
                    <input
                        value={query}
                        onChange={e => setQuery(e.target.value)}
                        placeholder="Search symbol or company name…"
                        style={{ flex: 1, background: 'transparent', border: 'none', outline: 'none', color: 'var(--ink-00)', fontSize: 15, fontFamily: 'var(--font-ui)' }}
                    />
                    <span style={{ fontSize: 10.5, color: 'var(--ink-40)' }}>{catalogTotal.toLocaleString()} catalog symbols{query.trim() && ` · ${remote.query!==query.trim()?'Searching…':remote.error?'Search unavailable':results.length+' matches'}`}</span>
                </div>
                {results.length > 0 && (
                    <div className="layer-1" style={{ position: 'absolute', left: 0, right: 0, top: 60, zIndex: 10, padding: 6, maxHeight: 340, overflowY: 'auto', border: '1px solid rgba(255,255,255,0.08)', borderRadius: 12 }}>
                        {results.map(r => (
                            <button key={r.sym} onClick={() => selectSym(r.sym)} style={{ display: 'grid', gridTemplateColumns: '1.4fr 0.6fr 1fr 0.7fr', gap: 12, width: '100%', padding: '10px 12px', background: 'transparent', border: 'none', borderRadius: 8, cursor: 'pointer', color: 'inherit', textAlign: 'left' }}
                                onMouseEnter={e => e.currentTarget.style.background = 'rgba(255,255,255,0.04)'}
                                onMouseLeave={e => e.currentTarget.style.background = 'transparent'}>
                                <div>
                                    <div style={{ fontFamily: 'var(--font-mono)', fontSize: 12.5, color: 'var(--ink-00)', fontWeight: 600, letterSpacing: '0.04em' }}>{r.sym}</div>
                                    <div style={{ fontSize: 11, color: 'var(--ink-30)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{r.name}</div>
                                </div>
                                <span style={{ fontSize: 10, letterSpacing: '0.10em', textTransform: 'uppercase', color: 'var(--ink-40)', fontWeight: 600, alignSelf: 'center' }}>{r.ex}</span>
                                <span style={{ fontFamily: 'var(--font-mono)', fontSize: 12, color: 'var(--ink-10)', alignSelf: 'center' }}>{r.region === 'IN' ? fmt(r.price, 'INR') : fmt(r.price, 'USD')}</span>
                                <span style={{ fontFamily: 'var(--font-mono)', fontSize: 11, color: (r.dayPct ?? 0) >= 0 ? 'var(--sage-500)' : 'var(--crimson-500)', alignSelf: 'center', textAlign: 'right' }}>
                                    {r.dayPct == null ? '—' : `${r.dayPct >= 0 ? '+' : ''}${(r.dayPct * 100).toFixed(2)}%`}
                                </span>
                            </button>
                        ))}
                    </div>
                )}
            </div>

            {/* Empty state */}
            {fullUniverse.length === 0 && (
                <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 10, minHeight: '45vh', textAlign: 'center' }}>
                    <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="var(--ink-40)" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round"><circle cx="11" cy="11" r="7" /><path d="M21 21l-4.3-4.3" /></svg>
                    <div style={{ fontSize: 14, color: 'var(--ink-20)', fontWeight: 500 }}>No assets in universe</div>
                    <div style={{ fontSize: 12, color: 'var(--ink-40)', maxWidth: 300, lineHeight: 1.6 }}>
                        Run the data pipeline to populate the asset universe.
                    </div>
                </div>
            )}

            {!picked && fullUniverse.length > 0 && <p>Select an asset using search or an index above to open its dated market data.</p>}
            {/* Asset view */}
            {picked && (
                <AssetView
                    key={pickedSym}
                    sym={pickedSym}
                    picked={picked}
                    fmtPrice={fmtPrice}
                    watchlists={watchlists}
                    setWatchlists={setWatchlists}
                    recsActive={recsActive}
                />
            )}
        </>
    );
}
