/* eslint-disable react-refresh/only-export-components */
/* Aureon — global app state (recs, activity, search, drawer, toast). */
import React, {createContext, useCallback, useContext, useEffect, useMemo, useRef, useState} from 'react';
import {useQuery, useQueryClient} from '@tanstack/react-query';
import {apiService} from '../../api/apiService';

import {usePortfolio} from '../../contexts/PortfolioContext';

const AppContext = createContext(null);

export const useApp = () => {
    const context = useContext(AppContext);
    if (!context) {
        return {
            allRecs: [],
            active: [],
            applied: [],
            dismissed: [],
            apply: async () => {},
            applyBatch: async () => {},
            dismiss: async () => {},
            undo: async () => {},
            activity: [],
            drawer: null,
            setDrawer: () => {},
            search: '',
            setSearch: () => {},
            toast: null,
            setToast: () => {},
            hydrated: false,
            profile: {
                email: '',
                first: '',
                last: '',
                phone: '',
                bio: '',
                riskProfile: 'Balanced',
                annualTarget: '',
                monthlySavings: '',
                swingTrading: false,
                workingArea: ''
            },
            saveProfile: () => {}
        };
    }
    return context;
};

// Map an API rec (v1 snake_case or legacy shape) → FE shape used by Aureon UI primitives.
const apiRecToFE = (r) => ({
    id: r.ext_id,
    status: r.status,
    strength: r.strength || null,
    provisional: !!r.explanation?.rules_matched?.limited_evidence,
    missingInputs: r.explanation?.rules_matched?.missing_inputs || [],
    action: r.action || r.recommendation_state || null,
    scope: r.scope || (r.symbol ? { kind: 'asset', ref: r.symbol, type: 'equity' } : null),
    title: r.title || (r.recommendation_state && r.symbol ? `${r.recommendation_state} ${r.symbol}` : null),
    impactOneLine: r.impactOneLine || r.impact_one_line || null,
    // confidence_score comes off the wire as a 0-1 fraction; every consumer
    // (ConfidenceIndicator, band()/bandLabel()) expects a 0-100 scale.
    confidence: r.confidence ?? (r.confidence_score != null ? r.confidence_score * 100 : null),
    horizon: r.horizon || null,
    change: r.change || null,
    impact: r.impact || null,
    reasoning: r.reasoning || (r.explanation?.reasoning ? {Rationale: r.explanation.reasoning} : null),
    conflictsWith: r.conflictsWith || r.conflicts_with || [],
    signalIds: r.signalIds || r.signal_ids || [],
    createdAt: r.createdAt || r.created_at || null,
});

export const AppProvider = ({children}) => {
    const queryClient = useQueryClient();
    const {activePortfolioId} = usePortfolio();

    const {data: recsData, isSuccess: recsSuccess} = useQuery({
        queryKey: ["recommendations"],
        queryFn: () => apiService.listRecommendations(),
        staleTime: 15000,
    });

    const {data: activityData, isSuccess: activitySuccess} = useQuery({
        queryKey: ["portfolio", activePortfolioId, "transactions"],
        queryFn: () => apiService.listTransactions(activePortfolioId),
        enabled: !!activePortfolioId,
        staleTime: 10000,
    });

    const isSuccess = recsSuccess && (!activePortfolioId || activitySuccess);
    const hydrated = isSuccess;

    const s = useMemo(() => {
        if (!recsData) return null;
        
        const mappedRecs = recsData.map(r => ({
            ...r,
            ext_id: r.ext_id || r.id,
            impact: r.impact || {
                ret: {
                    delta: r.outcome?.predicted_impact ?? r.predicted_impact,
                    horizon: r.horizon
                }
            }
        }));

        const activeRecs = mappedRecs.filter(r => r.status === 'active');
        const appliedRecs = mappedRecs.filter(r => r.status === 'applied');
        const dismissedRecs = mappedRecs.filter(r => r.status === 'dismissed');

        const fmtTs = (d) => d.toLocaleDateString() + ' · ' + d.toLocaleTimeString('en-US', {hour: '2-digit', minute: '2-digit'});

        // Recommendation-derived entries carry real outcome data (predicted/realized
        // impact, dismiss reason) and must win over the generic transaction row the
        // apply creates — the transaction has no outcome fields at all.
        const recActivity = [
            ...appliedRecs.map(r => {
                const d = r.outcome?.action_taken_at ? new Date(r.outcome.action_taken_at) : null;
                const settleDays = (r.impact_one_line || '').includes('realized') ? 2 : 5;
                return {
                    id: 'ra-' + r.ext_id,
                    extId: r.ext_id,
                    refId: r.ext_id,
                    ext_id: r.ext_id,
                    _ts: d,
                    ts: d ? fmtTs(d) : '',
                    kind: 'applied',
                    action: r.recommendation_state,
                    asset: r.symbol,
                    detail: r.impact_one_line || r.title || '',
                    predicted: r.outcome?.predicted_impact ?? null,
                    realized: r.outcome?.realized_impact ?? null,
                    pending: (r.outcome?.realized_impact ?? null) == null,
                    settleDays
                };
            }),
            ...dismissedRecs.map(r => {
                const d = r.outcome?.action_taken_at ? new Date(r.outcome.action_taken_at) : null;
                const reason = r.outcome?.dismiss_reason || 'User dismissed';
                return {
                    id: 'rd-' + r.ext_id,
                    extId: r.ext_id,
                    refId: r.ext_id,
                    ext_id: r.ext_id,
                    _ts: d,
                    ts: d ? fmtTs(d) : '',
                    kind: 'dismissed',
                    action: r.recommendation_state,
                    asset: r.symbol,
                    detail: `declined — ${reason.toLowerCase()}`,
                    predicted: null,
                    realized: null,
                    pending: false,
                    settleDays: 0
                };
            })
        ];

        // Transactions created by applying a recommendation carry a real
        // recommendation_id FK (see PortfolioService.apply_recommendation) —
        // those are already represented above via recActivity, so exclude them
        // here rather than re-deriving 'applied'/'dismissed' from t.kind (which
        // is always a real ledger kind like 'trade'/'broker_trade', never the
        // synthetic values recActivity uses).
        const txnActivity = (activityData || [])
            .filter(t => !t.recommendation_id)
            .map(t => {
                const d = new Date(t.transaction_date);
                return {
                    id: t.id,
                    extId: null,
                    refId: null,
                    _ts: d,
                    ts: fmtTs(d),
                    kind: t.kind,
                    action: t.transaction_type,
                    asset: t.symbol,
                    detail: `${t.transaction_type} ${t.quantity} ${t.symbol} @ $${t.price}`,
                    predicted: null,
                    realized: null,
                    pending: false,
                    settleDays: 0
                };
            });

        const mappedActivity = [...recActivity, ...txnActivity]
            .sort((a, b) => (b._ts?.getTime() || 0) - (a._ts?.getTime() || 0));

        return {
            recommendations: {
                active: activeRecs,
                applied: appliedRecs,
                dismissed: dismissedRecs
            },
            activity: mappedActivity
        };
    }, [recsData, activityData]);

    const [allRecs, setAllRecs] = useState([]);
    const [active, setActive] = useState([]);
    const [applied, setApplied] = useState([]);
    const [dismissed, setDismissed] = useState([]);
    const [activity, setActivity] = useState([]);
    const [drawer, setDrawer] = useState(null);
    const [search, setSearch] = useState('');
    const [toast, setToast] = useState(null);
    const toastTimerRef = useRef(null);

    // H8: profile + goal live in shared, persisted state so edits survive tab switches
    // and the dashboard GoalProgress reads the same source the Settings form writes.
    const PROFILE_DEFAULT = {
        email: '', first: '', last: '', phone: '',
        bio: '',
        riskProfile: 'Balanced', annualTarget: '', monthlySavings: '', swingTrading: false,
        workingArea: '',
    };
    const [profile, setProfile] = useState(() => {
        try {
            const raw = localStorage.getItem('aureon.profile');
            if (raw) return { ...PROFILE_DEFAULT, ...JSON.parse(raw) };
        } catch { /* ignore */ }
        return PROFILE_DEFAULT;
    });
    const [profileError,setProfileError]=useState(null);
    const [profileLoading,setProfileLoading]=useState(true);
    const [profileTick,setProfileTick]=useState(0);
    const [profileDraft,setProfileDraft]=useState(null);
    const retryProfile=useCallback(()=>{setProfileLoading(true);setProfileTick(t=>t+1);},[]);
    const saveProfile = useCallback(async (next) => {
        const payload = {
            first_name: next.first,
            last_name: next.last,
            phone: next.phone,
            bio: next.bio,
            risk_profile: next.riskProfile?.toLowerCase(),
            working_area: next.workingArea,
            target_profit_pct: next.annualTarget !== '' ? parseFloat(next.annualTarget) : null,
            monthly_saving: next.monthlySavings !== '' ? parseFloat(next.monthlySavings) : null,
            swing_trading_enabled: next.swingTrading,
        };
        // Returned so callers (UserProfile.jsx) can tell persistence actually
        // failed instead of always showing a success toast once local state
        // and localStorage are updated.
        const saved = await apiService.updateCurrentUserProfile(payload);
        const persisted = {...next, annualTarget: saved.target_profit_pct == null ? '' : String(saved.target_profit_pct), monthlySavings: saved.monthly_saving == null ? '' : String(saved.monthly_saving)};
        setProfile(persisted);
        try { localStorage.setItem('aureon.profile', JSON.stringify(persisted)); } catch { /* optional cache */ }
        return saved;
    }, []);

    useEffect(() => {
        apiService.getCurrentUserProfile()
            .then(data => {
                setProfileError(null);
                if (data) {
                    setProfile(curr => ({
                        email: data.email || curr.email,
                        first: data.first_name || curr.first,
                        last: data.last_name || curr.last,
                        phone: data.phone || curr.phone,
                        bio: data.bio || curr.bio,
                        riskProfile: data.risk_profile ? (data.risk_profile.charAt(0).toUpperCase() + data.risk_profile.slice(1)) : curr.riskProfile,
                        annualTarget: data.target_profit_pct != null ? String(data.target_profit_pct) : '',
                        monthlySavings: data.monthly_saving != null ? String(data.monthly_saving) : '',
                        swingTrading: data.swing_trading_enabled ?? curr.swingTrading,
                        workingArea: data.working_area || curr.workingArea,
                    }));
                }
            })
            .catch(error=>setProfileError(error.message || 'Could not load the saved profile.'))
            .finally(()=>setProfileLoading(false));
    }, [hydrated,profileTick]);

    useEffect(() => {
        if (!s) return;
        const recs = s?.recommendations;
        if (!recs) return;
        const all = [
            ...(recs.active || []),
            ...(recs.applied || []),
            ...(recs.dismissed || []),
        ].map(apiRecToFE);
        // Synchronize the existing optimistic recommendation state with a fresh API snapshot.
        // eslint-disable-next-line react-hooks/set-state-in-effect
        setAllRecs(all);
        setActive((recs.active || []).map(r => r.ext_id));
        setApplied((recs.applied || []).map(r => ({
            id: r.ext_id,
            ts: r.outcome?.action_taken_at ? new Date(r.outcome.action_taken_at).toLocaleTimeString('en-US', {hour: '2-digit', minute: '2-digit'}) : '',
            predicted: r.outcome?.predicted_impact ?? null,
            realized: r.outcome?.realized_impact ?? null,
            pending: (r.outcome?.realized_impact ?? null) == null,
            settleDays: (r.impact_one_line || '').includes('realized') ? 2 : 5,
        })));
        setDismissed((recs.dismissed || []).map(r => ({
            id: r.ext_id,
            ts: r.outcome?.action_taken_at ? new Date(r.outcome.action_taken_at).toLocaleTimeString('en-US', {hour: '2-digit', minute: '2-digit'}) : '',
            reason: r.outcome?.dismiss_reason || 'User dismissed',
        })));
        if (Array.isArray(s.activity) && s.activity.length) setActivity(s.activity);
    }, [s]);

    const recById = useCallback((id) => allRecs.find(r => r.id === id), [allRecs]);

    // C3: clear toast only if it matches the scheduled key to avoid overlapping overlap bugs
    const _showToast = useCallback((t) => {
        if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
        setToast(t);
        if (t) {
            const toastKey = t.key || 'toast-' + Date.now();
            toastTimerRef.current = setTimeout(() => {
                setToast(curr => (curr && (curr.key === toastKey || curr.text === t.text)) ? null : curr);
            }, 5500);
        }
    }, []);

    const undo = useCallback((id) => {
        const prevActive = active;
        const prevApplied = applied;
        const prevDismissed = dismissed;
        const prevActivity = activity;
        setActive(a => a.includes(id) ? a : [...a, id]);
        setApplied(a => a.filter(x => x.id !== id));
        setDismissed(d => d.filter(x => x.id !== id));
        // C4: remove the exact ledger row this apply/dismiss created (extId or refId is id)
        setActivity(act => act.filter(a => a.extId !== id && a.refId !== id));
        _showToast(null);
        if (!hydrated) return;
        apiService.undoRecommendation(id)
            .then(() => {
                queryClient.invalidateQueries({ queryKey: ["recommendations"] });
            })
            .catch(err => {
                setActive(prevActive);
                setApplied(prevApplied);
                setDismissed(prevDismissed);
                setActivity(prevActivity);
                _showToast({text: `Undo failed: ${err?.message || 'network error'}`});
            });
    }, [active, applied, dismissed, activity, hydrated, queryClient, _showToast]);

    const apply = useCallback((id, opts = {}) => {
        const r = recById(id);
        if (!r) return;
        const ts = new Date().toLocaleTimeString('en-US', {hour: '2-digit', minute: '2-digit'});
        const prevActive = active;
        const prevApplied = applied;
        const prevActivity = activity;
        
        // H3 & L1: freshly-applied outcome starts as pending so calibration stays honest
        const settleDays = (r.impact?.ret?.horizon || '').includes('realized') ? 2 : 5;
        
        setActive(a => a.filter(x => x !== id));
        setApplied(a => [...a, {id, ts, predicted: r.impact?.ret?.delta, realized: null, pending: true, settleDays}]);
        setActivity(act => [{
            id: 'a-' + Date.now(), extId: id, ts: `today · ${ts}`, kind: 'applied', refId: id,
            action: r.action, asset: r.scope?.ref || 'PORT',
            detail: r.impactOneLine,
            predicted: r.impact?.ret?.delta, realized: null, pending: true, settleDays
        }, ...act]);
        
        if (!opts.silent) {
            const toastKey = 'ap-' + Date.now();
            _showToast({key: toastKey, text: `${r.action} ${r.scope?.ref || ''} applied`, undoId: id});
        }
        
        if (!hydrated) return;
        apiService.applyRecommendation(id, activePortfolioId)
            .then(() => {
                queryClient.invalidateQueries({ queryKey: ["recommendations"] });
                queryClient.invalidateQueries({ queryKey: ["portfolio", activePortfolioId, "transactions"] });
            })
            .catch(err => {
                setActive(prevActive);
                setApplied(prevApplied);
                setActivity(prevActivity);
                _showToast({text: `Apply failed: ${err?.response?.data?.message || err?.message || 'network error'}`});
            });
    }, [active, applied, activity, hydrated, activePortfolioId, recById, queryClient, _showToast]);

    // C6: applyBatch commits staged basket and fires a single toast
    const applyBatch = useCallback((ids) => {
        const valid = (ids || []).filter(id => recById(id));
        if (!valid.length) return;
        
        const prevActive = active;
        const prevApplied = applied;
        const prevActivity = activity;
        const ts = new Date().toLocaleTimeString('en-US', {hour: '2-digit', minute: '2-digit'});
        
        setActive(a => a.filter(x => !valid.includes(x)));
        
        const newApplied = valid.map(id => {
            const r = recById(id);
            const settleDays = (r.impact?.ret?.horizon || '').includes('realized') ? 2 : 5;
            return { id, ts, predicted: r.impact?.ret?.delta, realized: null, pending: true, settleDays };
        });
        setApplied(a => [...a, ...newApplied]);
        
        const newActivity = valid.map(id => {
            const r = recById(id);
            const settleDays = (r.impact?.ret?.horizon || '').includes('realized') ? 2 : 5;
            return {
                id: 'a-' + Date.now() + '-' + id, extId: id, ts: `today · ${ts}`, kind: 'applied', refId: id,
                action: r.action, asset: r.scope?.ref || 'PORT',
                detail: r.impactOneLine,
                predicted: r.impact?.ret?.delta, realized: null, pending: true, settleDays
            };
        });
        setActivity(act => [...newActivity, ...act]);
        
        const toastKey = 'batch-' + Date.now();
        _showToast({ key: toastKey, text: `${valid.length} ${valid.length === 1 ? 'decision' : 'decisions'} applied`, undoId: null });
        
        if (!hydrated) return;
        Promise.all(valid.map(id => apiService.applyRecommendation(id, activePortfolioId)))
            .then(() => {
                queryClient.invalidateQueries({ queryKey: ["recommendations"] });
                queryClient.invalidateQueries({ queryKey: ["portfolio", activePortfolioId, "transactions"] });
            })
            .catch(err => {
                setActive(prevActive);
                setApplied(prevApplied);
                setActivity(prevActivity);
                _showToast({ text: `Batch apply failed: ${err?.message || 'network error'}` });
            });
    }, [active, applied, activity, hydrated, activePortfolioId, recById, queryClient, _showToast]);

    const dismiss = useCallback((id, reason = 'User dismissed') => {
        const r = recById(id);
        if (!r) return;
        const ts = new Date().toLocaleTimeString('en-US', {hour: '2-digit', minute: '2-digit'});
        const prevActive = active;
        const prevDismissed = dismissed;
        const prevActivity = activity;
        setActive(a => a.filter(x => x !== id));
        setDismissed(d => [...d, {id, ts, reason}]);
        setActivity(act => [{
            id: 'a-' + Date.now(), extId: id, ts: `today · ${ts}`, kind: 'dismissed', refId: id,
            action: r.action, asset: r.scope?.ref || 'PORT',
            detail: `declined — ${reason.toLowerCase()}`,
        }, ...act]);
        if (!hydrated) return;
        apiService.dismissRecommendation(id, reason)
            .then(() => {
                queryClient.invalidateQueries({ queryKey: ["recommendations"] });
            })
            .catch(err => {
                setActive(prevActive);
                setDismissed(prevDismissed);
                setActivity(prevActivity);
                _showToast({text: `Dismiss failed: ${err?.message || 'network error'}`});
            });
    }, [active, dismissed, activity, hydrated, recById, queryClient, _showToast]);

    const value = useMemo(() => ({
        allRecs, active, applied, dismissed,
        apply, applyBatch, dismiss, undo,
        activity,
        drawer, setDrawer,
        search, setSearch,
        toast, setToast: _showToast,
        hydrated,
        profile, saveProfile, profileError, profileLoading, retryProfile, profileDraft, setProfileDraft,
    }), [allRecs, active, applied, dismissed, activity, drawer, search, toast, hydrated, apply, applyBatch, dismiss, undo, _showToast, profile, saveProfile, profileError, profileLoading, retryProfile, profileDraft]);

    return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
};
