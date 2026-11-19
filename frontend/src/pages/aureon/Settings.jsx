import ConfirmActionDialog from '@/components/aureon/shared/ConfirmActionDialog';
import {formatDuration} from '@/components/aureon/shared/format';
import {useInfiniteQuery, useQuery, useQueryClient} from '@tanstack/react-query';
import React, {useState, useRef, useCallback, useEffect, useMemo} from 'react';
import {useNavigate, useLocation} from 'react-router-dom';
import {toast} from 'react-hot-toast';
import {PageHeader,ModalShell} from '../../components/aureon/ds';
import UserProfile from '@/components/aureon/profile/UserProfile';
import ProviderConfig, {EpfRateEditor} from '@/components/aureon/profile/ProviderConfig';
import JobConfig, {JOB_LABELS, JobErrorDetail} from '@/components/aureon/profile/JobConfig';
import {PfImportCenter} from '@/components/aureon/portfolio/PfImportCenter';
import {apiService} from '@/api/apiService';
import {useApp} from '@/components/aureon/store';
import {usePortfolio} from '@/contexts/PortfolioContext';
import {useAureonData} from '@/hooks/useAureonData';
import {AllocationDriftCard} from '@/components/aureon/dashboard/AllocationDriftCard';
import s from './Settings.module.css';

// ── Shared design primitives ──────────────────────────────────────────────────
const settingInputStyle = {
    width: '100%', padding: '9px 12px', borderRadius: 7,
    background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.07)',
    color: 'var(--ink-10)', fontSize: 13, fontFamily: 'var(--font-ui)', outline: 'none',
    transition: 'border-color 120ms var(--ease-std)', boxSizing: 'border-box',
};

const SettingField = ({label, hint, full, children}) => (
    <label style={{display: 'flex', flexDirection: 'column', gap: 5, gridColumn: full ? '1/-1' : 'auto'}}>
        <span style={{fontSize: 10.5, letterSpacing: '0.12em', textTransform: 'uppercase', color: 'var(--ink-30)', fontWeight: 600}}>{label}</span>
        {hint && <span style={{fontSize: 11, color: 'var(--ink-40)', marginTop: -2, lineHeight: 1.4}}>{hint}</span>}
        {children}
    </label>
);

const SettingSectionHead = ({icon, title, desc, action}) => (
    <div style={{display: 'flex', alignItems: 'flex-start', gap: 14, paddingBottom: 18, marginBottom: 20, borderBottom: '1px solid rgba(255,255,255,0.05)'}}>
        {icon && (
            <div style={{width: 38, height: 38, borderRadius: 9, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'linear-gradient(135deg,rgba(231,211,161,0.12),rgba(180,146,79,0.06))', border: '1px solid rgba(201,168,106,0.20)', color: 'var(--aurum-300)', flexShrink: 0}}>
                {icon}
            </div>
        )}
        <div style={{flex: 1, minWidth: 0}}>
            <div style={{fontFamily: 'var(--font-heading)', fontSize: 15, fontWeight: 600, color: 'var(--ink-00)', letterSpacing: '-0.01em'}}>{title}</div>
            {desc && <div style={{fontSize: 12, color: 'var(--ink-40)', marginTop: 2}}>{desc}</div>}
        </div>
        {action && <div style={{flexShrink: 0}}>{action}</div>}
    </div>
);

const SettingStatus = ({state, msg}) => {
    if (!state || state === 'idle') return null;
    const map = {
        loading: {bg: 'rgba(255,255,255,0.03)', bdr: 'rgba(255,255,255,0.08)', col: 'var(--ink-30)', icon: <svg width="13" height="13" viewBox="0 0 24 24" style={{animation: 'spin 1s linear infinite', flexShrink: 0}}><circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" strokeWidth="2" strokeDasharray="40 80" strokeLinecap="round"/></svg>},
        success: {bg: 'rgba(111,174,136,0.07)', bdr: 'rgba(111,174,136,0.25)', col: 'var(--sage-500)', icon: <span>✓</span>},
        error:   {bg: 'rgba(209,107,107,0.07)', bdr: 'rgba(209,107,107,0.25)', col: 'var(--crimson-500)', icon: <span>⚠</span>},
        empty:   {bg: 'rgba(255,255,255,0.02)', bdr: 'rgba(255,255,255,0.07)', col: 'var(--ink-40)', icon: null},
    };
    const c = map[state] || map.empty;
    return (
        <div style={{display: 'flex', alignItems: 'center', gap: 8, padding: '9px 13px', borderRadius: 7, background: c.bg, border: `1px solid ${c.bdr}`, color: c.col, fontSize: 12.5, marginBottom: 16, animation: 'cardEnter 200ms var(--ease-decel)'}}>
            {c.icon}{msg || state}
        </div>
    );
};

const SettingDivider = ({label}) => (
    <div style={{fontSize: 10, letterSpacing: '0.13em', textTransform: 'uppercase', color: 'var(--ink-40)', fontWeight: 600, paddingTop: 18, paddingBottom: 10, marginTop: 6, borderTop: '1px solid rgba(255,255,255,0.05)'}}>{label}</div>
);

const SettingEmpty = ({icon, title, message, action}) => (
    <div style={{padding: '32px 20px', border: '1px dashed rgba(255,255,255,0.09)', borderRadius: 10, background: 'rgba(255,255,255,0.01)', textAlign: 'center'}}>
        {icon && <div style={{fontSize: 24, marginBottom: 10, opacity: 0.35}}>{icon}</div>}
        {title && <div style={{fontFamily: 'var(--font-heading)', fontSize: 14, fontWeight: 600, color: 'var(--ink-30)', marginBottom: 5}}>{title}</div>}
        {message && <div style={{fontSize: 12.5, color: 'var(--ink-40)', maxWidth: 280, margin: '0 auto', lineHeight: 1.6}}>{message}</div>}
        {action && <div style={{marginTop: 14}}>{action}</div>}
    </div>
);

// ── Nav config ────────────────────────────────────────────────────────────────
const SETTINGS_NAV = [
    {group: 'User', items: [
        {id: 'profile',        label: 'Profile',        icon: <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>},
    ]},
    {group: 'Portfolio', items: [
        {id: 'import-data',    label: 'Import Data',    icon: <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>},
        {id: 'portfolio-mgmt', label: 'Management',     icon: <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><rect x="2" y="7" width="20" height="14" rx="2"/><path d="M16 7V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v2"/></svg>},
        {id: 'alloc-targets',  label: 'Allocation',     icon: <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d="M21.21 15.89A10 10 0 1 1 8 2.83"/><path d="M22 12A10 10 0 0 0 12 2v10z"/></svg>},
        {id: 'retirement-rates', label: 'Retirement rates', icon: null},
    ]},
    {group: 'Connections', items: [
        {id: 'provider-list',  label: 'Connections',  icon: <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><rect x="2" y="2" width="20" height="8" rx="2"/><rect x="2" y="14" width="20" height="8" rx="2"/><line x1="6" y1="6" x2="6.01" y2="6"/><line x1="6" y1="18" x2="6.01" y2="18"/></svg>},
    ]},
    {group: 'Automation', items: [
        {id: 'job-status',     label: 'Automation',      icon: <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>},
        {id: 'job-history',    label: 'History',        icon: <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><polyline points="12 8 12 12 14 14"/><path d="M3.05 11a9 9 0 1 1 .5 4m-.5 5v-5h5"/></svg>},
    ]},
    {group: 'Backup', items: [
        {id: 'export',         label: 'Export',         icon: <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>},
        {id: 'restore',        label: 'Restore',        icon: <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>},
    ]},
    {group: 'Advanced', items: [
        {id: 'monitoring',     label: 'Monitoring',     icon: <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d="M22 12h-4l-3 9L9 3l-3 9H2"/></svg>},
    ]},
    {group: 'Danger Zone', items: [
        {id: 'danger-zone',    label: 'Data Reset',     icon: <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z"/><line x1="12" y1="9" x2="12" y2="13"/><circle cx="12" cy="17" r=".5" fill="currentColor"/></svg>},
    ]},
];

// Backward compat: old tab hash → new section id
const HASH_COMPAT = {providers: 'provider-list', jobs: 'job-status', security: 'password', backup: 'export'};
const ALL_SECTION_IDS = SETTINGS_NAV.flatMap(g => g.items.map(i => i.id));

// ── Section: Profile ──────────────────────────────────────────────────────────
// UserProfile renders its own layer-1 card; ProfileSection manages form state.
function ProfileSection({onDirtyChange}) {
    const {profile,profileDraft,setProfileDraft} = useApp() || {};
    const [form,setForm]=useState(profileDraft || null);
    const [dirty,setDirty]=useState(!!profileDraft);
    const updateForm=updater=>{const next=typeof updater==='function'?updater(form):updater;setForm(next);setProfileDraft(next);};
    const updateDirty=value=>{setDirty(value);onDirtyChange?.(value);if(!value)setProfileDraft(null);};

    useEffect(() => {
        // Re-sync from the store's profile whenever it changes (e.g. once the
        // async /users/me fetch resolves with real data after this mounted
        // with defaults) — but never while the user has unsaved edits, so a
        // background refresh can't clobber in-progress input.
        if (profile && !dirty) {
            // eslint-disable-next-line react-hooks/set-state-in-effect
            setForm({
                first_name: profile.first || '',
                last_name: profile.last || '',
                phone: profile.phone || '',
                bio: profile.bio || '',
                risk_profile: profile.riskProfile?.toLowerCase() || '',
                working_area: profile.workingArea || '',
                target_profit_pct: profile.annualTarget != null ? String(profile.annualTarget) : '',
                monthly_saving: profile.monthlySavings != null ? String(profile.monthlySavings) : '',
                swing_trading_enabled: profile.swingTrading || false,
            });
        }
    }, [profile, dirty]);

    return <UserProfile form={form} setForm={updateForm} isDirty={dirty} setIsDirty={updateDirty}/>;
}

function RetirementRatesSection() {
 const client=useQueryClient();
 const q=useQuery({queryKey:['retirement-rates'],queryFn:apiService.getProviders});
 if(q.isPending)return <p>Loading retirement rates…</p>;
 if(q.error)return <p role="alert">{q.error.message}</p>;
 const provider=q.data.providers.find(p=>p.provider_name==='epf_interest_rates');
 return <section className="layer-1" style={{padding:24}}><h2>Retirement interest rates</h2><p>Manually maintained published EPF rates by financial year, used by retirement valuation estimates.</p>{provider&&<EpfRateEditor provider={provider} onSaveConfig={async config=>{await apiService.updateProvider('epf_interest_rates',{config});await client.invalidateQueries({queryKey:['retirement-rates']});}}/>}</section>;
}

// ── Job helpers ───────────────────────────────────────────────────────────────
const fmtTs = (iso) => {
    if (!iso) return '—';
    try { return new Date(iso).toLocaleString('en-IN', {dateStyle: 'medium', timeStyle: 'short'}); }
    catch { return iso; }
};

// ── Section: Job History ──────────────────────────────────────────────────────
const JOB_HISTORY_PAGE_SIZE = 50;

function JobHistorySection() {
    const [filter, setFilter] = useState('all');
    const [search, setSearch] = useState('');
    const query = useInfiniteQuery({
        queryKey: ['job-history', filter],
        initialPageParam: 0,
        queryFn: ({pageParam}) => apiService.getAllJobLogs(JOB_HISTORY_PAGE_SIZE, pageParam, filter),
        getNextPageParam: (last, pages) => {
            const count = pages.reduce((n, page) => n + page.logs.length, 0);
            return count < last.total ? count : undefined;
        },
        refetchInterval: 5000,
    });
    const entries = [...new Map((query.data?.pages.flatMap(page => page.logs) || []).map(entry => [entry.id, entry])).values()];
    const total = query.data?.pages[0]?.total || 0;
    const visible = entries.filter(entry => `${JOB_LABELS[entry.job_name]?.label || entry.job_name} ${JSON.stringify(entry.result_summary || {})}`.toLowerCase().includes(search.toLowerCase()));

    return (
        <section className="layer-1" style={{padding:24}}>
            <h2>Run History</h2>
            <p className="research-note">Task execution, including asset AI analysis. Completed work and missing prerequisites are reported separately.</p>
            <div className="research-tabs" aria-label="Run status">
                {['all','success','failed','pending','running','skipped'].map(state => (
                    <button aria-pressed={filter === state} key={state} onClick={() => setFilter(state)}>{state}</button>
                ))}
            </div>
            <label className="research-note">Search loaded runs by job or asset <input className="research-field" value={search} onChange={event => setSearch(event.target.value)} placeholder="Job or symbol…"/></label>
            <p className="research-note">Status filters apply to all runs. Text search covers the loaded pages; load more to search earlier runs.</p>
            {query.error && <p role="alert">{query.error.message} <button onClick={() => query.refetch()}>Retry</button></p>}
            {query.isFetching && !entries.length ? <p>Loading runs…</p> : !visible.length && !query.error ? <p>No matching runs recorded.</p> : (
                <div className="research-table-wrap">
                    <table className="research-table">
                        <thead><tr><th>Job</th><th>Status</th><th>Started</th><th>Elapsed</th><th>Details</th></tr></thead>
                        <tbody>{visible.map(entry => (
                            <tr key={entry.id}>
                                <td><strong>{JOB_LABELS[entry.job_name]?.label || entry.job_name}</strong></td>
                                <td><span className="research-status" data-state={entry.status?.toUpperCase()}>{entry.status}</span></td>
                                <td>{fmtTs(entry.started_at)}</td>
                                <td>{formatDuration(entry.duration_ms)}</td>
                                <td>
                                    {entry.error_message && <JobErrorDetail message={entry.error_message}/>}
                                    {entry.result_summary && <details><summary>Result details</summary><pre style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere',maxWidth:440}}>{JSON.stringify(entry.result_summary,null,2)}</pre></details>}
                                </td>
                            </tr>
                        ))}</tbody>
                    </table>
                </div>
            )}
            <p className="research-note">{visible.length} shown · {entries.length} loaded of {total}</p>
            {query.hasNextPage && <button className="du3-cta ghost" disabled={query.isFetching} onClick={() => query.fetchNextPage()}>{query.isFetching ? 'Loading…' : 'Load more'}</button>}
        </section>
    );
}

// ── Section: Import Data ──────────────────────────────────────────────────────
const IMPORT_CENTER_TABS = new Set(['csv', 'cas', 'nps', 'epf', 'manual']);

function ImportDataSection() {
    const location = useLocation();
    const requestedTab = new URLSearchParams(location.search).get('importTab');
    const initialTab = IMPORT_CENTER_TABS.has(requestedTab) ? requestedTab : 'csv';
    return (
        <section className="layer-1" style={{padding: 0}}>
            <div style={{padding: 24}}>
                <SettingSectionHead
                    icon={<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>}
                    title="Import Data"
                    desc="Import transactions and holdings via CSV, CAS, NPS, EPF, or add a manual asset"
                />
                <PfImportCenter initialTab={initialTab}/>
            </div>
        </section>
    );
}

// ── Section: Export ───────────────────────────────────────────────────────────
function ExportSection() {
    const [exporting, setExporting] = useState(false);
    const [status, setStatus] = useState('idle');
    const [statusMsg, setStatusMsg] = useState('');
    const [lastBackup, setLastBackup] = useState(() => localStorage.getItem('aureon.lastBackup'));

    const doExport = async () => {
        setExporting(true);
        setStatus('loading'); setStatusMsg('Preparing export…');
        try {
            await apiService.exportBackupJSON();
            const now = new Date().toISOString();
            localStorage.setItem('aureon.lastBackup', now);
            setLastBackup(now);
            setStatus('success'); setStatusMsg(`Export downloaded — aureon-${now.slice(0, 10)}.json`);
            setTimeout(() => { setStatus('idle'); setStatusMsg(''); }, 4000);
        } catch (e) {
            setStatus('error'); setStatusMsg(e?.response?.data?.detail || e.message || 'Export failed');
        } finally {
            setExporting(false);
        }
    };

    return (
        <section className="layer-1" style={{padding: 0}}>
            <div style={{padding: 24}}>
                <SettingSectionHead
                    icon={<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>}
                    title="Export"
                    desc="Download a full JSON backup of your portfolio — assets, transactions, valuations, and ledger entries"
                />
                <SettingStatus state={status} msg={statusMsg}/>

                {lastBackup && (
                    <div style={{fontSize: 11.5, color: 'var(--ink-40)', marginBottom: 14, display: 'flex', alignItems: 'center', gap: 6}}>
                        <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>
                        Last export: <span style={{color: 'var(--ink-20)'}}>
                            {new Date(lastBackup).toLocaleString('en-IN', {day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit'})}
                        </span>
                    </div>
                )}

                <div style={{display: 'flex', alignItems: 'center', gap: 12}}>
                    <button onClick={doExport} disabled={exporting} className="du3-cta primary" style={{height: 34, padding: '0 18px', display: 'inline-flex', alignItems: 'center', gap: 7}}>
                        {exporting && <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" style={{animation: 'spin 1s linear infinite'}}><circle cx="12" cy="12" r="9" strokeDasharray="40 80"/></svg>}
                        {exporting ? 'Exporting…' : 'Export JSON backup'}
                    </button>
                    <span style={{fontSize: 11.5, color: 'var(--ink-40)'}}>JSON · Full portfolio · All assets</span>
                </div>
            </div>
        </section>
    );
}

// ── Section: Restore ──────────────────────────────────────────────────────────
function RestoreSection() {
    const [step, setStep] = useState('idle');
    const [file, setFile] = useState(null);
    const [summary, setSummary] = useState(null);
    const [fileMeta, setFileMeta] = useState(null);
    const [importError, setImportError] = useState(null);
    const [dragOver, setDragOver] = useState(false);
    const [confirmOpen, setConfirmOpen] = useState(false);
    const [confirmText, setConfirmText] = useState('');
    const [confirmAck, setConfirmAck] = useState(false);
    const fileInputRef = useRef(null);

    const reset = useCallback(() => {
        setStep('idle'); setFile(null); setSummary(null); setFileMeta(null); setImportError(null);
        if (fileInputRef.current) fileInputRef.current.value = '';
    }, []);

    const processFile = useCallback(async (selectedFile) => {
        if (!selectedFile) return;
        if (!selectedFile.name.endsWith('.json')) {
            setImportError('Only .json files exported by Aureon are supported.');
            setStep('error');
            return;
        }
        setFile(selectedFile); setStep('validating'); setImportError(null);
        try {
            const text = await selectedFile.text();
            const parsed = JSON.parse(text);
            setFileMeta({version: parsed.version || '?', exportedAt: parsed.exported_at || null, userEmail: parsed.user_email || null});
        } catch { /* non-fatal: backend will give authoritative error */ }
        try {
            const res = await apiService.restoreBackupJSON(selectedFile, false);
            // The dry-run endpoint returns flat `<name>_count` fields, not a
            // nested `summary` object — map them to what the preview renders.
            if (!res || res.status !== 'dry_run') {
                setImportError('Unexpected response from the server while previewing this backup.');
                setStep('error');
                return;
            }
            setSummary({
                transactions: res.transactions_count ?? 0,
                portfolios: res.portfolios_count ?? 0,
                watchlists: res.watchlists_count ?? 0,
                ai_generations: res.ai_generations_count ?? 0,
                recommendations: res.recommendations_count ?? 0,
                market_themes: res.market_themes_count ?? 0,
                portfoliosToReplace: res.portfolios_to_replace ?? [],
                existingTransactionsToDelete: res.existing_transactions_to_delete ?? 0,
            });
            setStep('preview');
        } catch (e) {
            setImportError(e?.response?.data?.detail || e.message || 'Invalid or corrupted backup file.');
            setStep('error');
        }
    }, []);

    const handleRestore = async () => {
        if (!file) return;
        setConfirmOpen(false); setConfirmText(''); setConfirmAck(false); setStep('importing');
        try {
            await apiService.restoreBackupJSON(file, true);
            setStep('success');
            setTimeout(() => window.location.reload(), 2200);
        } catch (e) {
            setImportError(e?.response?.data?.detail || e.message || 'Restore failed. Your data was not modified.');
            setStep('error');
        }
    };

    const fmtDate = iso => {
        try { return new Date(iso).toLocaleString('en-IN', {day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit'}); }
        catch { return iso; }
    };

    return (
        <section className="layer-1" style={{padding: 0}}>
            <div style={{padding: 24}}>
                <SettingSectionHead
                    icon={<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>}
                    title="Restore"
                    desc="Restore portfolio data from a previous backup file"
                />

                {(step === 'idle' || step === 'error') && (
                    <>
                        <div
                            onDragOver={e => { e.preventDefault(); setDragOver(true); }}
                            onDragLeave={() => setDragOver(false)}
                            onDrop={e => { e.preventDefault(); setDragOver(false); const f = e.dataTransfer.files[0]; if (f) processFile(f); }}
                            onClick={() => fileInputRef.current?.click()}
                            style={{marginBottom: 12, border: `1px dashed ${dragOver ? 'rgba(201,168,106,0.45)' : 'rgba(255,255,255,0.09)'}`, borderRadius: 10, padding: '28px 20px', textAlign: 'center', background: dragOver ? 'rgba(201,168,106,0.04)' : 'rgba(255,255,255,0.01)', cursor: 'pointer', transition: 'all 140ms'}}>
                            <div style={{fontSize: 13, color: 'var(--ink-20)', fontWeight: 500, marginBottom: 4}}>{dragOver ? 'Drop to upload' : 'Upload a backup file'}</div>
                            <div style={{fontSize: 11.5, color: 'var(--ink-40)', marginBottom: 12}}>Accepts .json exports from any Aureon account</div>
                            <label style={{cursor: 'pointer'}}>
                                <input ref={fileInputRef} type="file" accept=".json" onChange={e => { const f = e.target.files[0]; if (f) processFile(f); }} style={{display: 'none'}}/>
                                <span className="du3-cta" style={{display: 'inline-flex', alignItems: 'center', gap: 6, height: 30, padding: '0 14px', fontSize: 12.5}}>↑ Choose file</span>
                            </label>
                        </div>
                        {step === 'error' && (
                            <div style={{padding: '10px 14px', borderRadius: 8, background: 'rgba(209,107,107,0.08)', border: '1px solid rgba(209,107,107,0.22)', fontSize: 12.5, color: 'var(--crimson-400)'}}>
                                ⚠ {importError}
                            </div>
                        )}
                    </>
                )}

                {step === 'validating' && (
                    <div style={{display: 'flex', alignItems: 'center', gap: 10, padding: '18px 0', color: 'var(--ink-30)', fontSize: 13}}>
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" style={{animation: 'spin 1s linear infinite', flexShrink: 0}}><circle cx="12" cy="12" r="9" strokeDasharray="40 80"/></svg>
                        Validating <span style={{fontFamily: 'var(--font-mono)', color: 'var(--ink-20)', fontSize: 12, marginLeft: 4}}>{file?.name}</span>…
                    </div>
                )}

                {step === 'preview' && summary && (
                    <div style={{display: 'flex', flexDirection: 'column', gap: 14}}>
                        <div style={{display: 'flex', alignItems: 'center', gap: 6}}>
                            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="var(--sage-500)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="20 6 9 17 4 12"/></svg>
                            <span style={{fontSize: 11.5, color: 'var(--sage-500)', fontWeight: 600}}>Backup verified</span>
                            {fileMeta?.version && <span style={{fontSize: 11, color: 'var(--ink-40)', marginLeft: 8}}>v{fileMeta.version}</span>}
                            {fileMeta?.exportedAt && <span style={{fontSize: 11, color: 'var(--ink-40)'}}> · {fmtDate(fileMeta.exportedAt)}</span>}
                        </div>
                        <div style={{display: 'grid', gridTemplateColumns: 'repeat(4,1fr)', gap: 10}}>
                            {[['Transactions', summary.transactions], ['Portfolios', summary.portfolios], ['Watchlists', summary.watchlists], ['Recommendations', summary.recommendations]].map(([label, count]) => (
                                <div key={label} style={{padding: '12px 14px', borderRadius: 8, background: 'rgba(255,255,255,0.025)', border: '1px solid rgba(255,255,255,0.06)', textAlign: 'center'}}>
                                    <div style={{fontFamily: 'var(--font-mono)', fontSize: 22, fontWeight: 500, color: 'var(--ink-00)', marginBottom: 4}}>{count}</div>
                                    <div style={{fontSize: 10.5, letterSpacing: '0.10em', textTransform: 'uppercase', color: 'var(--ink-40)', fontWeight: 600}}>{label}</div>
                                </div>
                            ))}
                        </div>
                        <div style={{padding: '12px 14px', borderRadius: 8, background: 'rgba(209,107,107,0.08)', border: '1px solid rgba(209,107,107,0.22)', fontSize: 12.5, color: 'var(--crimson-300)', lineHeight: 1.55}}>
                            <strong style={{display: 'block', marginBottom: 4, color: 'var(--crimson-500)'}}>
                                {summary.existingTransactionsToDelete > 0
                                    ? `This replaces transactions & positions for ${summary.portfoliosToReplace.length} portfolio${summary.portfoliosToReplace.length === 1 ? '' : 's'}.`
                                    : 'This adds transactions & positions — no existing ones will be deleted.'}
                            </strong>
                            {summary.existingTransactionsToDelete > 0 ? (
                                <>
                                    {summary.existingTransactionsToDelete} existing transaction{summary.existingTransactionsToDelete === 1 ? '' : 's'} will be deleted and replaced with {summary.transactions} from this file, across: {summary.portfoliosToReplace.map(p => p.name || 'current portfolio').join(', ')}. This can't be undone.
                                </>
                            ) : (
                                <>{summary.transactions} transaction{summary.transactions === 1 ? '' : 's'} will be inserted for {summary.portfoliosToReplace.map(p => p.name || 'current portfolio').join(', ')}.</>
                            )}
                            {' '}Recommendations, AI history, watchlists, and theme data are always added to what you have — restoring the same file twice won't duplicate those.
                        </div>
                        <div style={{display: 'flex', gap: 10}}>
                            <button onClick={reset} className="du3-cta ghost" style={{flex: 1}}>Cancel</button>
                            <button onClick={() => setConfirmOpen(true)} className="du3-cta" style={{flex: 2, background: 'rgba(209,107,107,0.16)', border: '1px solid rgba(209,107,107,0.40)', color: 'var(--crimson-500)', fontWeight: 600}}>
                                Restore portfolio…
                            </button>
                        </div>
                    </div>
                )}

                {step === 'preview' && !summary && (
                    <div style={{padding: '10px 14px', borderRadius: 8, background: 'rgba(209,107,107,0.08)', border: '1px solid rgba(209,107,107,0.22)', fontSize: 12.5, color: 'var(--crimson-400)', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12}}>
                        <span>⚠ Could not read the preview for this backup — please try again.</span>
                        <button onClick={reset} className="du3-cta ghost" style={{height: 26, padding: '0 10px', fontSize: 11.5, flexShrink: 0}}>Start over</button>
                    </div>
                )}

                {step === 'importing' && (
                    <div style={{display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12, padding: '32px 0', textAlign: 'center'}}>
                        <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="var(--aurum-100)" strokeWidth="1.8" strokeLinecap="round" style={{animation: 'spin 1s linear infinite'}}><circle cx="12" cy="12" r="9" strokeDasharray="40 80"/></svg>
                        <div style={{fontSize: 15, fontWeight: 600, color: 'var(--ink-10)'}}>Restoring your portfolio…</div>
                        <div style={{fontSize: 12, color: 'var(--ink-40)', maxWidth: 300, lineHeight: 1.6}}>Replacing transactions & positions and adding AI/recommendation/watchlist history from the backup. Do not close this page.</div>
                    </div>
                )}

                {step === 'success' && (
                    <div style={{display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12, padding: '32px 0', textAlign: 'center'}}>
                        <div style={{width: 48, height: 48, borderRadius: 999, background: 'rgba(111,174,136,0.16)', display: 'flex', alignItems: 'center', justifyContent: 'center'}}>
                            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="var(--sage-500)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="20 6 9 17 4 12"/></svg>
                        </div>
                        <div style={{fontSize: 15, fontWeight: 600, color: 'var(--ink-00)'}}>Portfolio restored</div>
                        <div style={{fontSize: 12, color: 'var(--ink-40)'}}>Reloading the app with your restored data…</div>
                    </div>
                )}

                {confirmOpen && summary && (() => {
                    const names = summary.portfoliosToReplace.map(p => p.name || 'CURRENT PORTFOLIO');
                    const required = summary.existingTransactionsToDelete > 0
                        ? 'REPLACE ' + names.join(', ').toUpperCase()
                        : 'RESTORE';
                    const valid = confirmText === required && confirmAck;
                    const closeModal = () => { setConfirmOpen(false); setConfirmText(''); setConfirmAck(false); };
                    return (
                        <ModalShell open title="Restore from backup?" onClose={closeModal} width="440px">
                                <div style={{fontFamily: 'var(--font-heading)', fontSize: 17, fontWeight: 600, color: 'var(--ink-00)', marginBottom: 8}}>Restore from backup?</div>
                                <div style={{fontSize: 13, color: 'var(--ink-30)', marginBottom: 16, lineHeight: 1.5}}>
                                    {summary.existingTransactionsToDelete > 0
                                        ? `Transactions & positions for ${names.join(', ')} will be permanently replaced with this file's data. Recommendations, AI history, watchlists, and theme data will be added on top, not replaced.`
                                        : `Transactions & positions from this file will be added. Recommendations, AI history, watchlists, and theme data will be added on top too.`}
                                    {' '}Type <span style={{fontFamily: 'var(--font-mono)', color: 'var(--crimson-500)'}}>{required}</span> to confirm.
                                </div>
                                <input aria-label="Restore confirmation phrase" value={confirmText} onChange={e => setConfirmText(e.target.value)} placeholder={required}
                                    style={{...settingInputStyle, marginBottom: 12, fontFamily: 'var(--font-mono)'}}/>
                                <label style={{display: 'flex', alignItems: 'flex-start', gap: 9, marginBottom: 16, cursor: 'pointer'}}>
                                    <input type="checkbox" checked={confirmAck} onChange={e => setConfirmAck(e.target.checked)} style={{marginTop: 2, accentColor: 'var(--crimson-500)'}}/>
                                    <span style={{fontSize: 12.5, color: 'var(--ink-20)', lineHeight: 1.5}}>
                                        {summary.existingTransactionsToDelete > 0
                                            ? 'I understand the replaced transactions & positions cannot be recovered without a separate backup of the current data.'
                                            : 'I understand this will import the file\'s data into my portfolio.'}
                                    </span>
                                </label>
                                <div style={{display: 'flex', gap: 8}}>
                                    <button onClick={closeModal} className="du3-cta ghost" style={{flex: 1}}>Cancel</button>
                                    <button onClick={handleRestore} disabled={!valid} style={{flex: 1, height: 34, borderRadius: 7, cursor: valid ? 'pointer' : 'not-allowed', background: 'rgba(212,162,87,0.12)', border: '1px solid rgba(212,162,87,0.35)', color: 'var(--dusk-500)', fontSize: 13, fontFamily: 'var(--font-ui)', opacity: valid ? 1 : 0.5}}>
                                        Restore now
                                    </button>
                                </div>
                        </ModalShell>
                    );
                })()}
            </div>
        </section>
    );
}

// ── Section: Monitoring ────────────────────────────────────────────────────────
const StatusDot = ({ok}) => <span style={{width: 5, height: 5, borderRadius: 999, background: ok ? 'var(--sage-500)' : 'var(--crimson-500)', display: 'inline-block', marginRight: 6, flexShrink: 0}}/>;

const StatusRow = ({label, value, ok}) => (
    <div style={{display: 'grid', gridTemplateColumns: '1fr auto', gap: 16, padding: '10px 0', borderBottom: '1px solid rgba(255,255,255,0.03)', alignItems: 'center'}}>
        <span style={{fontSize: 13, color: 'var(--ink-10)'}}>{label}</span>
        <span style={{display: 'inline-flex', alignItems: 'center', fontSize: 11.5, fontFamily: 'var(--font-mono)', color: ok ? 'var(--sage-500)' : 'var(--crimson-500)'}}>
            <StatusDot ok={ok}/>{value}
        </span>
    </div>
);

function MonitoringSection() {
    const [data, setData] = useState(null);
    const [loading, setLoading] = useState(true);
    const [refreshing, setRefreshing] = useState(false);
    const [error, setError] = useState(null);

    const load = useCallback(async (isRefresh = false) => {
        if (isRefresh) setRefreshing(true); else setLoading(true);
        setError(null);
        try {
            const [deps, providers, failedIngestions, txnIntegrity, quoteIntegrity] = await Promise.all([
                apiService.getMonitoringDependencies(),
                apiService.getMonitoringProviders(),
                apiService.getFailedIngestions(20),
                apiService.getTransactionIntegrity(),
                apiService.getPositionQuoteIntegrity(),
            ]);
            setData({deps, providers, failedIngestions, txnIntegrity, quoteIntegrity});
        } catch {
            setError('Failed to load monitoring data');
            toast.error('Failed to load monitoring data');
        } finally { setLoading(false); setRefreshing(false); }
    }, []);

    // eslint-disable-next-line react-hooks/set-state-in-effect
    useEffect(() => { load(); }, [load]);

    const isHealthy = (v) => typeof v === 'string' && (v === 'healthy' || v.startsWith('healthy') || v.includes('eager'));

    return (
        <section className="layer-1" style={{padding: 0}}>
            <div style={{padding: 24}}>
                <SettingSectionHead
                    icon={<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M22 12h-4l-3 9L9 3l-3 9H2"/></svg>}
                    title="Monitoring"
                    desc={loading ? 'Loading…' : 'Backend dependency, provider, and data-integrity health'}
                    action={<button onClick={() => load(true)} disabled={refreshing} className="du3-cta ghost" style={{height: 28, padding: '0 10px', fontSize: 12}}>{refreshing ? '…' : 'Refresh'}</button>}
                />
                {loading ? (
                    <div style={{padding: '24px 0', textAlign: 'center', color: 'var(--ink-40)', fontSize: 13}}>Loading…</div>
                ) : error ? (
                    <SettingEmpty icon="⚠" title="Could not load" message={error}/>
                ) : (
                    <>
                        <SettingDivider label="Dependencies"/>
                        {Object.entries(data.deps).map(([name, status]) => (
                            <StatusRow key={name} label={name} value={status} ok={isHealthy(status)}/>
                        ))}

                        <SettingDivider label="Providers"/>
                        {data.providers.length === 0 ? (
                            <SettingEmpty title="No providers" message="No providers are configured."/>
                        ) : data.providers.map(p => (
                            <StatusRow key={p.provider_name} label={p.provider_name} value={p.status} ok={isHealthy(p.status)}/>
                        ))}

                        <SettingDivider label="Data Integrity"/>
                        <StatusRow label="Transaction table" value={data.txnIntegrity.status} ok={data.txnIntegrity.status !== 'error'}/>
                        <StatusRow label="Position/quote references" value={`${data.quoteIntegrity.quote_integrity_check} (${data.quoteIntegrity.orphan_positions_found} orphans)`} ok={data.quoteIntegrity.quote_integrity_check === 'passed'}/>

                        <SettingDivider label={`Recent Failed Ingestions${data.failedIngestions.length ? ` (${data.failedIngestions.length})` : ''}`}/>
                        {data.failedIngestions.length === 0 ? (
                            <SettingEmpty icon="✓" title="No failures" message="No recent ingestion failures."/>
                        ) : (
                            <div style={{maxHeight: 320, overflowY: 'auto'}}>
                                {data.failedIngestions.map(f => (
                                    <div key={f.id} style={{padding: '10px 0', borderBottom: '1px solid rgba(255,255,255,0.03)'}}>
                                        <div style={{display: 'flex', justifyContent: 'space-between', gap: 12, fontSize: 12}}>
                                            <span style={{color: 'var(--ink-10)', fontFamily: 'var(--font-mono)'}}>{f.provider}</span>
                                            <span style={{color: 'var(--ink-40)', flexShrink: 0}}>{fmtTs(f.created_at)}</span>
                                        </div>
                                        <div style={{fontSize: 11.5, color: 'var(--crimson-500)', marginTop: 3, lineHeight: 1.4}}>{f.error}</div>
                                        <div style={{fontSize: 10.5, color: 'var(--ink-40)', marginTop: 2}}>
                                            attempts: {f.attempts}{f.is_exhausted ? ' · exhausted' : ''}
                                        </div>
                                    </div>
                                ))}
                            </div>
                        )}
                    </>
                )}
            </div>
        </section>
    );
}

// ── Section: Danger Zone (data reset) ─────────────────────────────────────────
const RESET_SCOPES = [
    {id: 'portfolio',              label: 'Portfolio',             desc: 'Positions, manual assets, and the transaction ledger'},
    {id: 'watchlists',             label: 'Watchlists',            desc: 'All watchlists and the symbols tracked in them'},
    {id: 'ai_history',             label: 'AI history',            desc: 'AI analysis runs, signals, and chat history'},
    {id: 'recommendation_history', label: 'Recommendation history', desc: 'Applied, dismissed, and expired recommendations'},
    {id: 'custom_themes',          label: 'Custom themes',         desc: 'User-created market themes and their asset lists'},
];
const SCOPE_LABEL = Object.fromEntries(RESET_SCOPES.map(s => [s.id, s.label]));
const ALL_SCOPE_IDS = RESET_SCOPES.map(s => s.id);

const fieldLabel = (k) => k.replace(/_cleared$/, '').replace(/_/g, ' ').replace(/^./, c => c.toUpperCase());

const isInProgressMessage = (msg) => typeof msg === 'string' && msg.toLowerCase().includes('in progress');

const DZCountRow = ({label, value}) => (
    <div style={{display: 'flex', justifyContent: 'space-between', padding: '6px 0', borderBottom: '1px solid rgba(255,255,255,0.04)'}}>
        <span style={{fontSize: 12, color: 'var(--ink-30)'}}>{label}</span>
        <span style={{fontFamily: 'var(--font-mono)', fontSize: 12.5, fontWeight: 600, color: 'var(--ink-00)'}}>{value}</span>
    </div>
);

const DZWarning = ({children}) => (
    <div style={{display: 'flex', gap: 9, padding: '10px 12px', borderRadius: 8, background: 'rgba(212,162,87,0.08)', border: '1px solid rgba(212,162,87,0.28)', marginTop: 10}}>
        <span style={{color: 'var(--dusk-500)', flexShrink: 0, lineHeight: 1}}>⚠</span>
        <span style={{fontSize: 12, color: 'var(--dusk-500)', lineHeight: 1.5}}>{children}</span>
    </div>
);

const DZScopePicker = ({mode, scopes, setScopes, onCancel}) => (
    <div className="layer-1" style={{padding: '18px 20px', marginTop: 14, animation: 'cardEnter 180ms var(--ease-decel)'}}>
        <div style={{display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 14}}>
            <div style={{fontFamily: 'var(--font-heading)', fontSize: 14, fontWeight: 600, color: 'var(--ink-00)'}}>
                {mode === 'full' ? 'Full data wipe — all scopes' : 'Select scopes to clear'}
            </div>
            <button onClick={onCancel} className="du3-cta ghost" style={{height: 26, padding: '0 10px', fontSize: 11.5}}>Cancel</button>
        </div>
        <div style={{display: 'flex', flexDirection: 'column', gap: 8}}>
            {RESET_SCOPES.map(s => {
                const checked = scopes.includes(s.id);
                const disabled = mode === 'full';
                return (
                    <label key={s.id} style={{display: 'flex', alignItems: 'flex-start', gap: 10, padding: '10px 12px', borderRadius: 8, background: checked ? 'rgba(209,107,107,0.05)' : 'rgba(255,255,255,0.02)', border: '1px solid ' + (checked ? 'rgba(209,107,107,0.20)' : 'rgba(255,255,255,0.06)'), cursor: disabled ? 'default' : 'pointer'}}>
                        <input type="checkbox" checked={checked} disabled={disabled}
                            onChange={() => setScopes(sc => sc.includes(s.id) ? sc.filter(x => x !== s.id) : [...sc, s.id])}
                            style={{marginTop: 2, accentColor: 'var(--crimson-500)'}}/>
                        <div>
                            <div style={{fontSize: 13, color: 'var(--ink-10)', fontWeight: 500}}>{s.label}</div>
                            <div style={{fontSize: 11.5, color: 'var(--ink-40)', marginTop: 1}}>{s.desc}</div>
                        </div>
                    </label>
                );
            })}
        </div>
    </div>
);

const DZPreview = ({scopes, onReady}) => {
    const [status, setStatus] = useState('idle'); // idle | loading | ok | error
    const [data, setData] = useState(null);
    const [err, setErr] = useState(null);

    const run = () => {
        setStatus('loading'); setErr(null);
        apiService.previewReset(scopes)
            .then(res => { setData(res.counts); setStatus('ok'); onReady(res.counts); })
            .catch(e => { setErr(e.message); setStatus('error'); });
    };

    return (
        <div className="layer-1" style={{padding: '18px 20px', marginTop: 12}}>
            <div style={{display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12}}>
                <div style={{fontFamily: 'var(--font-heading)', fontSize: 14, fontWeight: 600, color: 'var(--ink-00)'}}>Step 1 · Preview impact</div>
                {status !== 'loading' && (
                    <button onClick={run} className="du3-cta" style={{height: 28, padding: '0 12px', fontSize: 12}}>
                        {status === 'ok' ? 'Refresh preview' : 'Preview impact'}
                    </button>
                )}
            </div>
            {status === 'idle' && <div style={{fontSize: 12.5, color: 'var(--ink-40)'}}>Fetch real row counts for the selected scopes before continuing. No placeholder numbers are shown.</div>}
            {status === 'loading' && <div style={{display: 'flex', alignItems: 'center', gap: 8, color: 'var(--ink-40)', fontSize: 12.5}}><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" style={{animation: 'spin 0.9s linear infinite'}}><circle cx="12" cy="12" r="9" strokeDasharray="40 80"/></svg>Fetching counts…</div>}
            {status === 'error' && (
                <div style={{padding: '10px 14px', borderRadius: 8, background: 'rgba(209,107,107,0.08)', border: '1px solid rgba(209,107,107,0.22)', fontSize: 12.5, color: 'var(--crimson-400)'}}>
                    ⚠ {isInProgressMessage(err) ? 'A reset is currently in progress — counts would be inaccurate. Try again shortly.' : err}
                </div>
            )}
            {status === 'ok' && data && (
                <div style={{display: 'flex', flexDirection: 'column', gap: 14}}>
                    {scopes.map(sc => (
                        <div key={sc}>
                            <div style={{fontSize: 11, letterSpacing: '0.10em', textTransform: 'uppercase', color: 'var(--ink-40)', fontWeight: 600, marginBottom: 4}}>{SCOPE_LABEL[sc]}</div>
                            {Object.entries(data[sc] || {}).filter(([k]) => k !== 'warning').map(([k, v]) => (
                                <DZCountRow key={k} label={fieldLabel(k)} value={v}/>
                            ))}
                            {sc === 'portfolio' && data[sc]?.warning && <DZWarning>{data[sc].warning}</DZWarning>}
                        </div>
                    ))}
                </div>
            )}
        </div>
    );
};

const DZBackup = ({onReceipt}) => {
    const [status, setStatus] = useState('idle'); // idle | loading | done | error
    const [info, setInfo] = useState(null);
    const [err, setErr] = useState(null);
    const [now, setNow] = useState(0);

    useEffect(() => {
        if (status !== 'done') return;
        // eslint-disable-next-line react-hooks/set-state-in-effect
        setNow(Date.now());
        const t = setInterval(() => setNow(Date.now()), 1000);
        return () => clearInterval(t);
    }, [status]);

    const run = () => {
        setStatus('loading'); setErr(null);
        apiService.exportBackupForReset()
            .then(res => { setInfo(res); setStatus('done'); onReceipt(res); })
            .catch(e => { setErr(e.message); setStatus('error'); });
    };

    const secsLeft = info && now ? Math.max(0, Math.round((info.expiresAt - now) / 1000)) : 600;
    const expired = info && secsLeft <= 0;

    return (
        <div className="layer-1" style={{padding: '18px 20px', marginTop: 12}}>
            <div style={{display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10}}>
                <div style={{fontFamily: 'var(--font-heading)', fontSize: 14, fontWeight: 600, color: 'var(--ink-00)'}}>Step 2 · Export backup (required)</div>
                {status !== 'done' && status !== 'loading' && <button onClick={run} className="du3-cta primary" style={{height: 28, padding: '0 12px', fontSize: 12}}>Export backup</button>}
            </div>
            <div style={{fontSize: 12.5, color: 'var(--ink-40)', marginBottom: status === 'idle' ? 0 : 10}}>Reset cannot proceed without a fresh backup receipt — there is no bypass.</div>
            {status === 'loading' && <div style={{display: 'flex', alignItems: 'center', gap: 8, color: 'var(--ink-40)', fontSize: 12.5}}><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" style={{animation: 'spin 0.9s linear infinite'}}><circle cx="12" cy="12" r="9" strokeDasharray="40 80"/></svg>Preparing backup…</div>}
            {status === 'error' && <div style={{padding: '10px 14px', borderRadius: 8, background: 'rgba(209,107,107,0.08)', border: '1px solid rgba(209,107,107,0.22)', fontSize: 12.5, color: 'var(--crimson-400)'}}>⚠ {err} <button onClick={run} className="du3-cta ghost" style={{height: 24, padding: '0 8px', fontSize: 11, marginLeft: 6}}>Retry</button></div>}
            {status === 'done' && info && (
                <div style={{display: 'flex', alignItems: 'center', gap: 10, padding: '9px 13px', borderRadius: 7, background: expired ? 'rgba(209,107,107,0.07)' : 'rgba(111,174,136,0.07)', border: '1px solid ' + (expired ? 'rgba(209,107,107,0.25)' : 'rgba(111,174,136,0.25)')}}>
                    <span style={{color: expired ? 'var(--crimson-500)' : 'var(--sage-500)'}}>{expired ? '⚠' : '✓'}</span>
                    <div style={{flex: 1, fontSize: 12.5, color: expired ? 'var(--crimson-400)' : 'var(--ink-10)'}}>
                        {expired ? 'Backup receipt expired — export again to continue.' : <>Backup downloaded — <span style={{fontFamily: 'var(--font-mono)'}}>{info.filename}</span></>}
                    </div>
                    {!expired && <span style={{fontFamily: 'var(--font-mono)', fontSize: 11, color: 'var(--ink-40)'}}>receipt expires in {Math.floor(secsLeft / 60)}:{String(secsLeft % 60).padStart(2, '0')}</span>}
                </div>
            )}
        </div>
    );
};

const DZConfirm = ({mode, scopes, onExecute, executing}) => {
    const [phrase, setPhrase] = useState('');
    const [ack, setAck] = useState(false);
    const required = mode === 'full' ? 'DELETE ALL DATA' : 'DELETE ' + scopes.map(s => SCOPE_LABEL[s].toUpperCase()).join(', ');
    const valid = phrase === required && ack;

    return (
        <div className="layer-1" style={{padding: '18px 20px', marginTop: 12, borderColor: 'rgba(209,107,107,0.22)'}}>
            <div style={{fontFamily: 'var(--font-heading)', fontSize: 14, fontWeight: 600, color: 'var(--ink-00)', marginBottom: 10}}>Step 3 · Confirm</div>
            <div style={{fontSize: 12.5, color: 'var(--ink-40)', marginBottom: 12, lineHeight: 1.55}}>
                Type <span style={{fontFamily: 'var(--font-mono)', color: 'var(--crimson-400)', fontWeight: 600}}>{required}</span> to confirm.
            </div>
            <input value={phrase} onChange={e => setPhrase(e.target.value)} placeholder={required}
                style={{...settingInputStyle, marginBottom: 12, borderColor: 'rgba(209,107,107,0.30)', fontFamily: 'var(--font-mono)'}}/>
            <label style={{display: 'flex', alignItems: 'flex-start', gap: 9, marginBottom: 16, cursor: 'pointer'}}>
                <input type="checkbox" checked={ack} onChange={e => setAck(e.target.checked)} style={{marginTop: 2, accentColor: 'var(--crimson-500)'}}/>
                <span style={{fontSize: 12.5, color: 'var(--ink-20)', lineHeight: 1.5}}>I understand this is irreversible and the selected data cannot be recovered without the exported backup.</span>
            </label>
            <button onClick={onExecute} disabled={!valid || executing} className="du3-cta"
                style={{height: 36, padding: '0 18px', background: valid ? 'rgba(209,107,107,0.16)' : 'rgba(255,255,255,0.04)', border: '1px solid ' + (valid ? 'rgba(209,107,107,0.45)' : 'rgba(255,255,255,0.08)'), color: valid ? 'var(--crimson-500)' : 'var(--ink-40)', fontWeight: 600, display: 'inline-flex', alignItems: 'center', gap: 8}}>
                {executing && <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" style={{animation: 'spin 0.9s linear infinite'}}><circle cx="12" cy="12" r="9" strokeDasharray="40 80"/></svg>}
                {executing ? 'Resetting…' : (mode === 'full' ? 'Execute full wipe' : 'Execute selective clear')}
            </button>
        </div>
    );
};

// Real POST /reset returns {status:"success", cleared:{scope:{..._cleared, warning?}}}
// on 200 only — a failure is a thrown error with no partial per-scope payload
// (the backend isn't atomic across scopes, but it also doesn't report which
// scope got applied before failing, so that limitation is disclosed via
// `nonAtomicNotice`, not fabricated as per-scope ok/fail).
const DZResult = ({result, error, nonAtomicNotice, onDone}) => (
    <div className="layer-1" style={{padding: '18px 20px', marginTop: 12}}>
        <div style={{fontFamily: 'var(--font-heading)', fontSize: 14, fontWeight: 600, color: 'var(--ink-00)', marginBottom: 12}}>Result</div>
        {error && (
            <div style={{padding: '12px 14px', borderRadius: 8, background: 'rgba(209,107,107,0.08)', border: '1px solid rgba(209,107,107,0.22)', fontSize: 12.5, color: 'var(--crimson-400)', marginBottom: 14}}>
                <div>⚠ {error}</div>
                {nonAtomicNotice && <div style={{marginTop: 6, color: 'var(--dusk-500)'}}>{nonAtomicNotice}</div>}
            </div>
        )}
        {result && (
            <>
                <div style={{display: 'flex', alignItems: 'center', gap: 9, padding: '9px 13px', borderRadius: 7, marginBottom: 14, background: 'rgba(111,174,136,0.07)', border: '1px solid rgba(111,174,136,0.25)'}}>
                    <span style={{color: 'var(--sage-500)'}}>✓</span>
                    <span style={{fontSize: 12.5, color: 'var(--ink-10)'}}>All selected scopes cleared successfully.</span>
                </div>
                <div style={{display: 'flex', flexDirection: 'column', gap: 10}}>
                    {Object.entries(result.cleared).map(([scope, c]) => (
                        <div key={scope} style={{padding: '12px 14px', borderRadius: 8, background: 'rgba(255,255,255,0.02)', border: '1px solid rgba(255,255,255,0.06)'}}>
                            <div style={{display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6}}>
                                <span style={{color: 'var(--sage-500)', fontSize: 12}}>✓</span>
                                <span style={{fontSize: 13, fontWeight: 600, color: 'var(--ink-00)'}}>{SCOPE_LABEL[scope]}</span>
                            </div>
                            {Object.entries(c).filter(([k]) => k !== 'warning').map(([k, v]) => (
                                <DZCountRow key={k} label={fieldLabel(k)} value={v}/>
                            ))}
                            {scope === 'portfolio' && c.warning && <DZWarning>{c.warning}</DZWarning>}
                        </div>
                    ))}
                </div>
            </>
        )}
        <button onClick={onDone} className="du3-cta ghost" style={{height: 32, padding: '0 14px', fontSize: 12.5, marginTop: 16}}>Done</button>
    </div>
);

function DangerZoneSection() {
    const [mode, setMode] = useState(null); // null | 'full' | 'selective'
    const [scopes, setScopes] = useState([]);
    const [previewCounts, setPreviewCounts] = useState(null);
    const [receiptState, setReceiptState] = useState(null); // {receipt, filename, expiresAt}
    const [executing, setExecuting] = useState(false);
    const [result, setResult] = useState(null);
    const [execError, setExecError] = useState(null);
    const [nonAtomicNotice, setNonAtomicNotice] = useState(null);

    const startFull = () => { reset(); setMode('full'); setScopes(ALL_SCOPE_IDS); };
    const startSelective = () => { reset(); setMode('selective'); setScopes([]); };
    const reset = () => {
        setMode(null); setScopes([]); setPreviewCounts(null); setReceiptState(null);
        setResult(null); setExecError(null); setNonAtomicNotice(null);
    };

    const execute = () => {
        setExecuting(true); setExecError(null); setNonAtomicNotice(null);
        apiService.executeReset(scopes, receiptState?.receipt)
            .then(res => setResult(res))
            .catch(e => {
                // A single-use receipt is consumed as soon as it's validated,
                // before the actual delete runs — so any failure past that
                // point means the receipt is dead either way. Force a fresh
                // export before letting the user retry.
                setReceiptState(null);
                const msg = e.message || '';
                // Scope validation and receipt checks both happen before any
                // delete runs, so those failures can't have partially cleared
                // anything — only surface the non-atomicity notice for errors
                // that could follow the point of no return (lock conflicts,
                // an actual failure mid-scope).
                const isPreDeleteError = /receipt|unknown reset scope/i.test(msg);
                if (isInProgressMessage(msg)) {
                    setExecError('A reset is already in progress — try again once it completes.');
                } else {
                    setExecError(msg);
                    if (!isPreDeleteError) {
                        setNonAtomicNotice('Scopes are cleared one at a time and this reset is not atomic — some may have already been cleared before this error. Re-run Preview to check current counts, then export a new backup to retry.');
                    }
                }
            })
            .finally(() => setExecuting(false));
    };

    return (
        <section className="layer-1" style={{padding: 0}}>
            <div style={{padding: 24}}>
                <SettingSectionHead
                    icon={<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z"/><line x1="12" y1="9" x2="12" y2="13"/><circle cx="12" cy="17" r=".5" fill="currentColor"/></svg>}
                    title="Danger Zone"
                    desc="Irreversible data resets — every path requires a fresh backup and typed confirmation"
                />

                <div style={{display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 14}}>
                    <div style={{padding: '16px 18px', borderRadius: 10, background: 'rgba(209,107,107,0.04)', border: '1px solid rgba(209,107,107,0.18)'}}>
                        <div style={{fontFamily: 'var(--font-heading)', fontSize: 14, fontWeight: 600, color: 'var(--ink-00)', marginBottom: 5}}>Full data wipe</div>
                        <div style={{fontSize: 12, color: 'var(--ink-40)', lineHeight: 1.55, marginBottom: 12}}>Clears all five scopes — portfolio, watchlists, AI history, recommendation history, and custom themes.</div>
                        <button onClick={startFull} className="du3-cta" style={{height: 32, padding: '0 14px', fontSize: 12.5, background: 'rgba(209,107,107,0.12)', border: '1px solid rgba(209,107,107,0.32)', color: 'var(--crimson-500)'}}>Start full wipe</button>
                    </div>
                    <div style={{padding: '16px 18px', borderRadius: 10, background: 'rgba(255,255,255,0.02)', border: '1px solid rgba(255,255,255,0.07)'}}>
                        <div style={{fontFamily: 'var(--font-heading)', fontSize: 14, fontWeight: 600, color: 'var(--ink-00)', marginBottom: 5}}>Selective clear</div>
                        <div style={{fontSize: 12, color: 'var(--ink-40)', lineHeight: 1.55, marginBottom: 12}}>Choose exactly which scopes to clear, leaving everything else untouched.</div>
                        <button onClick={startSelective} className="du3-cta ghost" style={{height: 32, padding: '0 14px', fontSize: 12.5}}>Start selective clear</button>
                    </div>
                </div>

                {mode && !result && (
                    <>
                        {mode === 'selective' && <DZScopePicker mode={mode} scopes={scopes} setScopes={setScopes} onCancel={reset}/>}
                        {mode === 'full' && (
                            <div className="layer-1" style={{padding: '14px 18px', marginTop: 14, display: 'flex', alignItems: 'center', justifyContent: 'space-between'}}>
                                <div style={{fontSize: 12.5, color: 'var(--ink-20)'}}>All scopes selected: {RESET_SCOPES.map(s => s.label).join(', ')}</div>
                                <button onClick={reset} className="du3-cta ghost" style={{height: 26, padding: '0 10px', fontSize: 11.5}}>Cancel</button>
                            </div>
                        )}

                        {scopes.length > 0 && <DZPreview key={`preview-${scopes.join(',')}`} scopes={scopes} onReady={setPreviewCounts}/>}
                        {previewCounts && <DZBackup key={`backup-${scopes.join(',')}`} onReceipt={setReceiptState}/>}
                        {previewCounts && receiptState && <DZConfirm mode={mode} scopes={scopes} onExecute={execute} executing={executing}/>}
                    </>
                )}

                {(result || execError) && <DZResult result={result} error={execError} nonAtomicNotice={nonAtomicNotice} onDone={reset}/>}
            </div>
        </section>
    );
}

// ── Sidebar nav item ──────────────────────────────────────────────────────────
function SettingNavItem({id, label, icon, active, onClick}) {
    const [hovered, setHovered] = useState(false);
    return (
        <button type="button" aria-current={active ? 'page' : undefined}
            onClick={() => onClick(id)}
            onMouseEnter={() => setHovered(true)}
            onMouseLeave={() => setHovered(false)}
            style={{
                display: 'flex', width:'100%', textAlign:'left', font:'inherit', alignItems: 'center', gap: 9, padding: '8px 12px',
                borderRadius: 7, cursor: 'pointer', marginBottom: 2,
                background: active ? 'rgba(201,168,106,0.09)' : hovered ? 'rgba(255,255,255,0.03)' : 'transparent',
                border: active ? '1px solid rgba(201,168,106,0.22)' : '1px solid transparent',
                color: active ? 'var(--aurum-100)' : hovered ? 'var(--ink-20)' : 'var(--ink-40)',
                transition: 'all 120ms var(--ease-std)',
            }}>
            {active && <span style={{width: 3, height: 3, borderRadius: 999, background: 'var(--aurum-500)', flexShrink: 0}}/>}
            {icon && <span style={{flexShrink: 0, opacity: active ? 1 : 0.6, lineHeight: 0}}>{icon}</span>}
            <span style={{fontSize: 13, fontFamily: 'var(--font-ui)', fontWeight: active ? 500 : 400, flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap'}}>{label}</span>
        </button>
    );
}

// ── Section: Portfolio Management ─────────────────────────────────────────────
// Typed-phrase + checkbox confirm for permanent delete — same friction pattern
// as DangerZoneSection's DZConfirm, scoped to a single portfolio's name instead
// of a reset-scope list.
const HardDeleteConfirm = ({portfolio, onCancel, onConfirm, executing}) => {
    const [phrase, setPhrase] = useState('');
    const [ack, setAck] = useState(false);
    const valid = phrase === portfolio.name && ack;

    return (
        <div style={{padding: '14px 16px', marginTop: 8, borderRadius: 8, background: 'rgba(209,107,107,0.05)', border: '1px solid rgba(209,107,107,0.22)'}}>
            <div style={{fontSize: 12.5, color: 'var(--ink-20)', marginBottom: 10, lineHeight: 1.55}}>
                This permanently deletes <strong>{portfolio.name}</strong> and every position, transaction, and
                snapshot under it. This cannot be undone. Type <span style={{fontFamily: 'var(--font-mono)', color: 'var(--crimson-400)', fontWeight: 600}}>{portfolio.name}</span> to confirm.
            </div>
            <input value={phrase} onChange={e => setPhrase(e.target.value)} placeholder={portfolio.name}
                style={{...settingInputStyle, marginBottom: 10, borderColor: 'rgba(209,107,107,0.30)', fontFamily: 'var(--font-mono)'}}/>
            <label style={{display: 'flex', alignItems: 'flex-start', gap: 8, marginBottom: 12, cursor: 'pointer'}}>
                <input type="checkbox" checked={ack} onChange={e => setAck(e.target.checked)} style={{marginTop: 2, accentColor: 'var(--crimson-500)'}}/>
                <span style={{fontSize: 12, color: 'var(--ink-20)', lineHeight: 1.5}}>I understand this is irreversible and cannot be recovered.</span>
            </label>
            <div style={{display: 'flex', gap: 8}}>
                <button onClick={onConfirm} disabled={!valid || executing} className="du3-cta"
                    style={{height: 30, padding: '0 14px', fontSize: 12, background: valid ? 'rgba(209,107,107,0.16)' : 'rgba(255,255,255,0.04)', border: '1px solid ' + (valid ? 'rgba(209,107,107,0.45)' : 'rgba(255,255,255,0.08)'), color: valid ? 'var(--crimson-500)' : 'var(--ink-40)', fontWeight: 600}}>
                    {executing ? 'Deleting…' : 'Delete permanently'}
                </button>
                <button onClick={onCancel} disabled={executing} className="du3-cta ghost" style={{height: 30, padding: '0 14px', fontSize: 12}}>Cancel</button>
            </div>
        </div>
    );
};

const PortfolioManagementRow = ({p, archivedRow, renamingId, renameValue, setRenameValue, saveRename, busyId, setRenamingId, startRename, handleArchive, handleUnarchive, confirmDeleteId, setConfirmDeleteId, handleHardDelete}) => (
        <div style={{padding: '11px 0', borderBottom: '1px solid rgba(255,255,255,0.04)'}}>
            <div style={{display: 'flex', alignItems: 'center', gap: 12}}>
                <div style={{flex: 1, minWidth: 0}}>
                    {renamingId === p.id ? (
                        <div style={{display: 'flex', gap: 6}}>
                            <input value={renameValue} onChange={e => setRenameValue(e.target.value)}
                                style={{...settingInputStyle, padding: '5px 9px', fontSize: 12.5}}/>
                            <button onClick={() => saveRename(p.id)} disabled={busyId === p.id} className="du3-cta ghost" style={{height: 28, padding: '0 10px', fontSize: 11.5}}>Save</button>
                            <button onClick={() => setRenamingId(null)} className="du3-cta ghost" style={{height: 28, padding: '0 10px', fontSize: 11.5}}>Cancel</button>
                        </div>
                    ) : (
                        <>
                            <div style={{fontSize: 13, color: 'var(--ink-10)', fontWeight: 500}}>{p.name}</div>
                            <div style={{fontSize: 11, color: 'var(--ink-40)', marginTop: 1}}>Created {new Date(p.created_at).toLocaleDateString()}</div>
                        </>
                    )}
                </div>
                {renamingId !== p.id && !archivedRow && (
                    <>
                        <button onClick={() => startRename(p)} className="du3-cta ghost" style={{height: 26, padding: '0 10px', fontSize: 11.5}}>Rename</button>
                        <button onClick={() => handleArchive(p.id)} disabled={busyId === p.id} className="du3-cta ghost" style={{height: 26, padding: '0 10px', fontSize: 11.5}}>Archive</button>
                    </>
                )}
                {archivedRow && confirmDeleteId !== p.id && (
                    <>
                        <button onClick={() => handleUnarchive(p.id)} disabled={busyId === p.id} className="du3-cta ghost" style={{height: 26, padding: '0 10px', fontSize: 11.5}}>Unarchive</button>
                        <button onClick={() => setConfirmDeleteId(p.id)} className="du3-cta ghost" style={{height: 26, padding: '0 10px', fontSize: 11.5, color: 'var(--crimson-500)'}}>Delete permanently…</button>
                    </>
                )}
            </div>
            {archivedRow && confirmDeleteId === p.id && (
                <HardDeleteConfirm portfolio={p} executing={busyId === p.id}
                    onCancel={() => setConfirmDeleteId(null)}
                    onConfirm={() => handleHardDelete(p.id)}/>
            )}
        </div>
    );


function PortfolioManagementSection() {
    const {refreshPortfolios,activePortfolioId,switchPortfolio} = usePortfolio();
    const [portfolios, setPortfolios] = useState(null);
    const [newName, setNewName] = useState('');
    const [creating, setCreating] = useState(false);
    const [renamingId, setRenamingId] = useState(null);
    const [renameValue, setRenameValue] = useState('');
    const [busyId, setBusyId] = useState(null);
    const [confirmDeleteId, setConfirmDeleteId] = useState(null);

    const load = () => apiService.listPortfolios(true).then(setPortfolios).catch(() => setPortfolios([]));
    useEffect(() => { load(); }, []);

    const afterMutate = () => { load(); refreshPortfolios(); };

    const handleCreate = async () => {
        if (!newName.trim() || creating) return;
        setCreating(true);
        try {
            await apiService.createPortfolio(newName.trim());
            setNewName('');
            afterMutate();
            toast.success('Portfolio created');
        } catch (e) {
            toast.error(e?.message || 'Failed to create portfolio');
        } finally {
            setCreating(false);
        }
    };

    const startRename = (p) => { setRenamingId(p.id); setRenameValue(p.name); };
    const saveRename = async (id) => {
        if (!renameValue.trim()) return;
        setBusyId(id);
        try {
            await apiService.updatePortfolio(id, renameValue.trim());
            setRenamingId(null);
            afterMutate();
            toast.success('Portfolio renamed');
        } catch (e) {
            toast.error(e?.message || 'Failed to rename portfolio');
        } finally {
            setBusyId(null);
        }
    };

    const handleArchive = async (id) => {
        setBusyId(id);
        try {
            await apiService.archivePortfolio(id);
            afterMutate();
            toast.success('Portfolio archived');
        } catch (e) {
            toast.error(e?.message || 'Failed to archive portfolio');
        } finally {
            setBusyId(null);
        }
    };

    const handleUnarchive = async (id) => {
        setBusyId(id);
        try {
            await apiService.unarchivePortfolio(id);
            afterMutate();
            toast.success('Portfolio unarchived');
        } catch (e) {
            toast.error(e?.message || 'Failed to unarchive portfolio');
        } finally {
            setBusyId(null);
        }
    };

    const handleHardDelete = async (id) => {
        setBusyId(id);
        try {
            await apiService.deletePortfolioPermanently(id);
            setConfirmDeleteId(null);
            afterMutate();
            toast.success('Portfolio permanently deleted');
        } catch (e) {
            toast.error(e?.message || 'Failed to delete portfolio');
        } finally {
            setBusyId(null);
        }
    };

    const active = (portfolios || []).filter(p => !p.is_archived);
    const archived = (portfolios || []).filter(p => p.is_archived);


    return (
        <section className="layer-1" style={{padding: 0}}>
            <div style={{padding: 24}}>
                <SettingSectionHead
                    icon={<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><rect x="2" y="7" width="20" height="14" rx="2"/><path d="M16 7V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v2"/></svg>}
                    title="Portfolio Management"
                    desc="Create, rename, and archive named portfolios"
                />
                <label style={{display:'block',fontSize:12,marginBottom:18}}>Active portfolio
                    <select aria-label="Active portfolio" value={activePortfolioId || ''} onChange={e=>switchPortfolio(e.target.value)} style={{...settingInputStyle,display:'block',width:'100%',marginTop:6}}>{(portfolios||[]).filter(p=>!p.is_archived).map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select>
                </label>

                <div style={{display: 'flex', gap: 8, marginBottom: 20}}>
                    <input value={newName} onChange={e => setNewName(e.target.value)} placeholder="New portfolio name"
                        onKeyDown={e => { if (e.key === 'Enter') handleCreate(); }}
                        style={{...settingInputStyle, flex: 1}}/>
                    <button onClick={handleCreate} disabled={!newName.trim() || creating} className="du3-cta primary" style={{height: 34, padding: '0 16px', fontSize: 12.5, flexShrink: 0}}>
                        {creating ? 'Creating…' : '+ Create'}
                    </button>
                </div>

                {portfolios === null ? (
                    <div style={{padding: '24px 0', textAlign: 'center', color: 'var(--ink-40)', fontSize: 13}}>Loading…</div>
                ) : (
                    <>
                        <div style={{fontSize: 10.5, letterSpacing: '0.12em', textTransform: 'uppercase', color: 'var(--ink-40)', fontWeight: 600, marginBottom: 8}}>Active ({active.length})</div>
                        {active.length === 0 ? (
                            <SettingEmpty title="No active portfolios" message="Create one above to get started."/>
                        ) : active.map(p => <PortfolioManagementRow renamingId={renamingId} renameValue={renameValue} setRenameValue={setRenameValue} saveRename={saveRename} busyId={busyId} setRenamingId={setRenamingId} startRename={startRename} handleArchive={handleArchive} handleUnarchive={handleUnarchive} confirmDeleteId={confirmDeleteId} setConfirmDeleteId={setConfirmDeleteId} handleHardDelete={handleHardDelete} key={p.id} p={p} archivedRow={false}/>)}

                        {archived.length > 0 && (
                            <>
                                <div style={{fontSize: 10.5, letterSpacing: '0.12em', textTransform: 'uppercase', color: 'var(--ink-40)', fontWeight: 600, marginTop: 22, marginBottom: 8}}>Archived ({archived.length})</div>
                                {archived.map(p => <PortfolioManagementRow renamingId={renamingId} renameValue={renameValue} setRenameValue={setRenameValue} saveRename={saveRename} busyId={busyId} setRenamingId={setRenamingId} startRename={startRename} handleArchive={handleArchive} handleUnarchive={handleUnarchive} confirmDeleteId={confirmDeleteId} setConfirmDeleteId={setConfirmDeleteId} handleHardDelete={handleHardDelete} key={p.id} p={p} archivedRow={true}/>)}
                            </>
                        )}
                    </>
                )}
            </div>
        </section>
    );
}

// ── Section: Allocation Targets ───────────────────────────────────────────────
const ASSET_CLASS_LABEL = {
    stocks: 'Stocks', crypto: 'Crypto', funds: 'Funds', bonds: 'Bonds',
    real_estate: 'Real estate', retirement: 'Retirement', insurance: 'Insurance',
    stablecoin: 'Stablecoin',
};

// Optional starting points — pre-fill the form, nothing is saved until the
// user hits Save on each row. All three sum to 100% across the 7 known classes.
const ALLOCATION_PRESETS = {
    conservative: {label: 'Conservative', pct: {stocks: 30, crypto: 2, funds: 20, bonds: 25, real_estate: 12, retirement: 9, insurance: 2}},
    balanced:     {label: 'Balanced',     pct: {stocks: 46, crypto: 7, funds: 16, bonds: 10, real_estate: 10, retirement: 9, insurance: 2}},
    aggressive:   {label: 'Aggressive',   pct: {stocks: 60, crypto: 15, funds: 10, bonds: 3, real_estate: 5, retirement: 5, insurance: 2}},
};

const bandInputStyle = {...settingInputStyle, width: 62, textAlign: 'right', fontFamily: 'var(--font-mono)', padding: '5px 8px', fontSize: 12};

function AllocationTargetsSection() {
    const [targets, setTargets] = useState(null); // {asset_class: {target_pct, band_low_pct, band_high_pct}} (fractions)
    const [edits, setEdits] = useState({});        // {asset_class: {target, bandLow, bandHigh}} (percent strings)
    const [savingClass, setSavingClass] = useState(null);

    const {allocByClass, classLabel} = useAureonData();

    const load = () => apiService.getAllocationTargetsDetail()
        .then(({targets: rows}) => {
            const byClass = {};
            (rows || []).forEach(r => { byClass[r.asset_class] = r; });
            setTargets(byClass);
            setEdits({});
        })
        .catch(e => { toast.error(e.message || 'Failed to load targets'); setTargets(null); });
    useEffect(() => { load(); }, []);

    const rows = targets ? [...new Set([...Object.keys(ASSET_CLASS_LABEL), ...Object.keys(targets)])].sort() : [];

    const fieldFor = (k) => {
        const saved = targets[k] || {};
        const e = edits[k] || {};
        return {
            target: e.target ?? String(Math.round((saved.target_pct || 0) * 10000) / 100),
            bandLow: e.bandLow ?? (saved.band_low_pct != null ? String(Math.round(saved.band_low_pct * 10000) / 100) : ''),
            bandHigh: e.bandHigh ?? (saved.band_high_pct != null ? String(Math.round(saved.band_high_pct * 10000) / 100) : ''),
        };
    };

    const setField = (k, field, value) => setEdits(prev => ({...prev, [k]: {...fieldFor(k), [field]: value}}));

    const isDirty = (k) => {
        const f = fieldFor(k);
        const saved = targets[k] || {};
        const savedTarget = String(Math.round((saved.target_pct || 0) * 10000) / 100);
        const savedLow = saved.band_low_pct != null ? String(Math.round(saved.band_low_pct * 10000) / 100) : '';
        const savedHigh = saved.band_high_pct != null ? String(Math.round(saved.band_high_pct * 10000) / 100) : '';
        return f.target !== savedTarget || f.bandLow !== savedLow || f.bandHigh !== savedHigh;
    };

    const sumPct = rows.reduce((s, k) => s + (parseFloat(fieldFor(k).target) || 0), 0);

    // Live preview target map (fractions) reflecting in-progress, unsaved edits —
    // fed into AllocationDriftCard so drift updates before Save is clicked.
    const targetsOverride = useMemo(() => {
        const out = {};
        rows.forEach(k => { out[k] = (parseFloat(fieldFor(k).target) || 0) / 100; });
        return out;
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [targets, edits]);

    const applyPreset = (presetKey) => {
        const preset = ALLOCATION_PRESETS[presetKey];
        if (!preset) return;
        setEdits(prev => {
            const next = {...prev};
            Object.keys(preset.pct).forEach(k => {
                next[k] = {...fieldFor(k), target: String(preset.pct[k])};
            });
            return next;
        });
        toast(`${preset.label} preset applied — review and Save each row`, {icon: '📋'});
    };

    const handleSave = async (assetClass) => {
        const f = fieldFor(assetClass);
        const pct = parseFloat(f.target);
        if (isNaN(pct) || pct < 0 || pct > 100) {
            toast.error('Enter a target between 0 and 100');
            return;
        }
        const low = f.bandLow === '' ? null : parseFloat(f.bandLow);
        const high = f.bandHigh === '' ? null : parseFloat(f.bandHigh);
        if (low != null && (isNaN(low) || low < 0 || low > 100)) {
            toast.error('Band low must be between 0 and 100');
            return;
        }
        if (high != null && (isNaN(high) || high < 0 || high > 100)) {
            toast.error('Band high must be between 0 and 100');
            return;
        }
        if (low != null && high != null && low > high) {
            toast.error('Band low cannot exceed band high');
            return;
        }
        setSavingClass(assetClass);
        try {
            await apiService.upsertAllocationTarget(assetClass, {
                target_pct: pct / 100,
                band_low_pct: low != null ? low / 100 : null,
                band_high_pct: high != null ? high / 100 : null,
            });
            await load();
            toast.success(`${ASSET_CLASS_LABEL[assetClass] || assetClass} target updated`);
        } catch (e) {
            toast.error(e?.message || 'Failed to update target');
        } finally {
            setSavingClass(null);
        }
    };

    return (
        <section className="layer-1" style={{padding: 0}}>
            <div style={{padding: 24}}>
                <SettingSectionHead
                    icon={<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M21.21 15.89A10 10 0 1 1 8 2.83"/><path d="M22 12A10 10 0 0 0 12 2v10z"/></svg>}
                    title="Allocation Targets"
                    desc="Target weight (and tolerance band) by asset class — drives the drift indicators on Portfolio and Dashboard"
                />

                <div style={{display: 'flex', alignItems: 'center', gap: 8, marginBottom: 20}}>
                    <span style={{fontSize: 11, color: 'var(--ink-40)', marginRight: 2}}>Presets:</span>
                    {Object.entries(ALLOCATION_PRESETS).map(([key, p]) => (
                        <button key={key} onClick={() => applyPreset(key)} className="du3-cta ghost" style={{height: 26, padding: '0 10px', fontSize: 11.5}}>
                            {p.label}
                        </button>
                    ))}
                </div>

                {targets === null ? (
                    <div style={{padding: '24px 0', textAlign: 'center', color: 'var(--ink-40)', fontSize: 13}}>Loading…</div>
                ) : rows.length === 0 ? (
                    <SettingEmpty title="No allocation targets configured"/>
                ) : (
                    <>
                        <div style={{display: 'grid', gridTemplateColumns: '108px 60px 1fr 62px 12px 62px 60px', gap: 10, padding: '0 0 6px', fontSize: 10, letterSpacing: '0.1em', textTransform: 'uppercase', color: 'var(--ink-40)', fontWeight: 600}}>
                            <span>Class</span><span>Current</span><span/><span style={{textAlign: 'right'}}>Band low</span><span/><span style={{textAlign: 'right'}}>Band high</span><span/>
                        </div>
                        {rows.map(k => {
                            const f = fieldFor(k);
                            const dirty = isDirty(k);
                            const currentPct = (allocByClass[k] || 0) * 100;
                            return (
                                <div key={k} style={{display: 'grid', gridTemplateColumns: '108px 60px 1fr 62px 12px 62px 60px', gap: 10, alignItems: 'center', padding: '10px 0', borderBottom: '1px solid rgba(255,255,255,0.04)'}}>
                                    <span style={{fontSize: 13, color: 'var(--ink-10)'}}>{classLabel?.[k] || ASSET_CLASS_LABEL[k] || k}</span>
                                    <span style={{fontFamily: 'var(--font-mono)', fontSize: 11.5, color: 'var(--ink-30)'}}>{currentPct.toFixed(1)}%</span>
                                    <div style={{display: 'flex', alignItems: 'center', gap: 6, justifySelf: 'end'}}>
                                        <input
                                            value={f.target}
                                            onChange={e => setField(k, 'target', e.target.value)}
                                            onKeyDown={e => { if (e.key === 'Enter') handleSave(k); }}
                                            style={{...settingInputStyle, width: 74, textAlign: 'right', fontFamily: 'var(--font-mono)'}}/>
                                        <span style={{fontSize: 12.5, color: 'var(--ink-40)'}}>%</span>
                                    </div>
                                    <input placeholder="—" value={f.bandLow} onChange={e => setField(k, 'bandLow', e.target.value)} style={bandInputStyle}/>
                                    <span style={{fontSize: 11, color: 'var(--ink-40)', textAlign: 'center'}}>–</span>
                                    <input placeholder="—" value={f.bandHigh} onChange={e => setField(k, 'bandHigh', e.target.value)} style={bandInputStyle}/>
                                    <button onClick={() => handleSave(k)} disabled={!dirty || savingClass === k} className="du3-cta ghost"
                                        style={{height: 28, padding: '0 12px', fontSize: 11.5, flexShrink: 0, opacity: dirty ? 1 : 0.4}}>
                                        {savingClass === k ? 'Saving…' : 'Save'}
                                    </button>
                                </div>
                            );
                        })}
                        <div style={{marginTop: 14, fontSize: 11.5, color: Math.abs(sumPct - 100) < 0.05 ? 'var(--ink-40)' : 'var(--dusk-500)'}}>
                            Targets sum to {sumPct.toFixed(1)}%{Math.abs(sumPct - 100) >= 0.05 ? ' — targets don\'t need to total 100%, but usually should' : ''}. Band low/high are optional per-class tolerance (e.g. target 46%, acceptable 40–52%) — leave blank to use the default ±1/±3pp drift coloring.
                        </div>

                        <div style={{marginTop: 24, paddingTop: 20, borderTop: '1px solid rgba(255,255,255,0.05)'}}>
                            <div style={{fontSize: 10.5, letterSpacing: '0.12em', textTransform: 'uppercase', color: 'var(--ink-40)', fontWeight: 600, marginBottom: 12}}>Live drift preview</div>
                            <AllocationDriftCard targetsOverride={targetsOverride}/>
                        </div>
                    </>
                )}
            </div>
        </section>
    );
}

// ── Main Settings component ───────────────────────────────────────────────────
export default function Settings() {
    const navigate = useNavigate();
    const location = useLocation();
    const {profileDraft,setProfileDraft}=useApp();
    const [profileDirty,setProfileDirty]=useState(false),[pendingSection,setPendingSection]=useState(null);

    const initSection = useMemo(() => {
        const hash = location.hash.replace('#', '');
        if (HASH_COMPAT[hash]) return HASH_COMPAT[hash];
        if (ALL_SECTION_IDS.includes(hash)) return hash;
        return 'profile';
    }, [location]);

    const [section, setSection] = useState(initSection);
    // eslint-disable-next-line react-hooks/set-state-in-effect
    useEffect(() => { setSection(initSection); }, [initSection]);

    const handleNav = id=>{if(section==='profile'&&(profileDirty||!!profileDraft)&&id!==section)setPendingSection(id);else navigate(`/settings#${id}`,{replace:true});};

    const renderSection = () => {
        switch (section) {
            case 'profile':        return <ProfileSection onDirtyChange={setProfileDirty}/>;
            case 'import-data':    return <ImportDataSection/>;
            case 'portfolio-mgmt': return <PortfolioManagementSection/>;
            case 'retirement-rates': return <RetirementRatesSection/>;
            case 'alloc-targets':  return <AllocationTargetsSection/>;
            case 'provider-list':  return <ProviderConfig onNavigate={handleNav}/>;
            case 'job-status':     return <JobConfig/>;
            case 'job-history':    return <JobHistorySection/>;
            case 'export':         return <ExportSection/>;
            case 'restore':        return <RestoreSection/>;
            case 'monitoring':     return <MonitoringSection/>;
            case 'danger-zone':    return <DangerZoneSection/>;
            default:               return <ProfileSection onDirtyChange={setProfileDirty}/>;
        }
    };

    return (
        <div style={{paddingBottom: 40}}>
            <PageHeader title="Settings" border={false}/>
                {pendingSection&&<ConfirmActionDialog title="Discard unsaved profile changes?" confirmLabel="Discard changes" cancelLabel="Keep editing" danger onClose={()=>setPendingSection(null)} onConfirm={()=>{setProfileDirty(false);setProfileDraft(null);navigate(`/settings#${pendingSection}`,{replace:true});}}>Your unsaved profile edits will be discarded. Saved preferences are kept.</ConfirmActionDialog>}
            <label className={s.mobileNavigation}>
                <span>Settings section</span>
                <select aria-label="Settings section" value={section} onChange={e=>handleNav(e.target.value)}>
                    {SETTINGS_NAV.map(({group,items})=><optgroup key={group} label={group}>{items.map(item=><option key={item.id} value={item.id}>{item.label}</option>)}</optgroup>)}
                </select>
            </label>
            <div className={s.layout}>
                <nav className={s.navigation} aria-label="Settings sections">
                    {SETTINGS_NAV.map(({group, items}) => (
                        <div key={group} style={{marginBottom: 18}}>
                            <div style={{fontSize: 10, letterSpacing: '0.13em', textTransform: 'uppercase', color: 'var(--ink-40)', fontWeight: 600, padding: '0 12px', marginBottom: 4}}>{group}</div>
                            {items.map(item => (
                                <SettingNavItem key={item.id} {...item} active={section === item.id} onClick={handleNav}/>
                            ))}
                        </div>
                    ))}
                </nav>
                <div key={section} className={s.content} style={{animation: 'cardEnter 180ms var(--ease-decel)'}}>
                    {renderSection()}
                </div>
            </div>
            <style>{`
                @keyframes cardEnter { from { opacity: 0; transform: translateY(4px); } to { opacity: 1; transform: none; } }
                @keyframes spin { to { transform: rotate(360deg); } }
            `}</style>
        </div>
    );
}
