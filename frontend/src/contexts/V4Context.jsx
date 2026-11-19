/* Aureon v4 — Currency layer + Jobs layer context. */
import React, { createContext, useContext, useState, useEffect, useMemo, useCallback } from 'react';
import { useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import {usePortfolio} from './PortfolioContext';
import {assetAnalysisKey, analysisInProgress} from '../hooks/useAssetAnalysis';
import { apiService } from '../api/apiService';
import { SUPPORTED_CURRENCIES, FX_PER_INR } from '../pages/aureon/marketData';

const V4Context = createContext(null);
// eslint-disable-next-line react-refresh/only-export-components -- Shared context hook is intentionally exported with its provider.
export const useV4 = () => useContext(V4Context);

/* ---------- Job definitions: which manual jobs surface per screen ---------- */
// eslint-disable-next-line react-refresh/only-export-components -- RunMenu consumes the same job definitions as its provider.
export const V4_JOB_DEFS = {
    dashboard: [
        { id: 'j-prices',    name: 'Refresh price data',       desc: 'Pull last close from connected providers',   duration: 1600 },
        { id: 'j-briefing',  name: 'Run AI briefing',          desc: 'Portfolio · macro · news synthesis',         duration: 2400 },
        { id: 'j-providers', name: 'Sync providers',           desc: 'Reconcile holdings across brokers',          duration: 2000 },
    ],
    portfolio: [
        { id: 'j-prices',    name: 'Refresh price data',       desc: 'Latest close across positions',              duration: 1600 },
        { id: 'j-analytics', name: 'Recompute analytics',      desc: 'Drift · attribution · risk metrics',         duration: 2200 },
        { id: 'j-providers', name: 'Sync providers',           desc: 'Pull fresh holdings from brokers',           duration: 2000 },
    ],
    assets: [
        { id: 'j-prices',    name: 'Refresh price',            desc: 'Latest close for this asset',                duration: 1200 },
        { id: 'j-ai',        name: 'Run AI analysis',          desc: 'On-demand AI take · appends below existing', duration: 2600 },
        { id: 'j-news',      name: 'Refresh sentiment & news', desc: 'Pull latest brokerage and news flow',        duration: 1800 },
    ],
    signals: [
        { id: 'j-signals',   name: 'Regenerate signals',       desc: 'Momentum · sentiment · allocation · vol',   duration: 2000 },
        { id: 'j-news',      name: 'Refresh sentiment',        desc: 'Recompute sentiment scores',                 duration: 1600 },
    ],
    watchlist: [
        { id: 'j-prices',    name: 'Refresh prices',           desc: 'Last close for watchlist symbols',           duration: 1400 },
        { id: 'j-alerts',    name: 'Re-evaluate alerts',       desc: 'Check armed thresholds against latest',      duration: 1200 },
    ],
    markets: [
        { id: 'j-market-data', name: 'Refresh market data',   desc: 'Pull indices, sectors, movers, and universe', duration: 2200 },
        { id: 'j-themes',    name: 'Generate AI baskets',           desc: 'Create named thematic research baskets with AI',          duration: 1800 },
    ],
    terminal: [
        { id: 'j-market-data', name: 'Populate universe',     desc: 'Pull asset universe from connected providers', duration: 2200 },
        { id: 'j-ai',        name: 'Run AI analysis',          desc: 'On-demand AI take for the selected asset',    duration: 2600 },
    ],
};

/* Map job IDs to the real API call that backs them. Module-level: doesn't
   close over any component state. */
const _jobApiCall = (jobId, portfolioId) => {
    switch (jobId) {
        case 'j-prices':   return apiService.refreshPrices();
        case 'j-briefing': return apiService.runGlobalAI();
        case 'j-providers':return apiService.syncConfiguredBrokers().then(result=>{if(!result.queued?.length)throw new Error(result.message);return result;});
        case 'j-signals':  return apiService.generateRecommendations();
        case 'j-news':     return apiService.analyzeNewsBatch();
        case 'j-analytics':return apiService.generatePortfolioSnapshot(portfolioId);
        case 'j-alerts':   return apiService.evaluateWatchlistAlerts().then(result=>{if(result.status==='partial'||result.results?.some(row=>row.status!=='evaluated'))throw new Error('Some alerts could not be evaluated. Check saved quotes and retry.');return result;});
        case 'j-ai':          return Promise.resolve(null); // handled separately below with polling
        case 'j-market-data': return apiService.refreshMarket();
        case 'j-themes':      return apiService.generateThematicBaskets();
        default:              return Promise.resolve(null);
    }
};

/* ============================================================
   V4Provider — currency state + jobs state
   ============================================================ */
export const V4Provider = ({ children }) => {
    const [currency, setCurrencyState] = useState(() => {
        const c = localStorage.getItem('aureon.currency');
        return SUPPORTED_CURRENCIES.includes(c) ? c : 'INR';
    });

    /* Live FX rates from the backend (GET /market/fx-rates) — the same rate
       source the snapshot's toInr conversion uses. Unavailable conversions
       stay unavailable rather than using fixed historical constants. */
    const fxQuery = useQuery({queryKey:['fx-rates'],queryFn:apiService.getFxRates,staleTime:60000,refetchInterval:300000});
    const fxRates = fxQuery.data?.rates ?? null;
    useEffect(() => { window.__aureonFxRates = fxRates; }, [fxRates]);

    useEffect(() => {
        window.__aureonCurrency = currency;
        try { localStorage.setItem('aureon.currency', currency); } catch { /* Storage may be unavailable in a restricted browser. */ }
    }, [currency]);

    const setCurrency = useCallback((c) => {
        if (SUPPORTED_CURRENCIES.includes(c)) setCurrencyState(c);
    }, []);

    const [running, setRunning] = useState([]);
    const [jobHistory, setJobHistory] = useState({});
    const queryClient = useQueryClient();
    const {activePortfolioId} = usePortfolio();
    const aiJobs = running.filter(job => job.jobId === 'j-ai' && job.taskId);
    const aiResults = useQueries({queries: aiJobs.map(job => ({
        queryKey: ['ai-job', job.taskId],
        queryFn: () => apiService.getAIJob(job.taskId),
        refetchInterval: query => analysisInProgress(query.state.data?.status) ? 1500 : false,
    }))});
    const completed = new Map(aiJobs.map((job, i) => [job.runId, aiResults[i].error ? {status: 'failed', error: aiResults[i].error.message} : aiResults[i].data]));
    const activeRuns = running.filter(job => !['completed', 'failed'].includes(completed.get(job.runId)?.status));
    const allJobHistory = {...jobHistory};
    for (const job of aiJobs) {
        const result = completed.get(job.runId);
        if (result && !analysisInProgress(result.status) && (allJobHistory[job.jobId]?.last ?? 0) <= job.startedAt) allJobHistory[job.jobId] = {last: job.startedAt, status: result.status === 'completed' ? 'ok' : 'error', error: result.error};
    }

    const effectiveRates = useMemo(() => {
        return fxRates || FX_PER_INR;
    }, [fxRates]);

    const runJob = useCallback(({ jobId, name, screen, ticker, durationMs }) => {
        const runId = 'r-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
        const dur = durationMs || 1800;
        const startedAt = Date.now();
        setRunning(rs => [...rs.filter(job => !['completed', 'failed'].includes(queryClient.getQueryData(['ai-job', job.taskId])?.status)), { runId, jobId, name, screen, ticker, startedAt, durationMs: dur }]);

        if (jobId === 'j-ai') {
            if (!ticker) {
                setRunning(rs => rs.filter(r => r.runId !== runId));
                return;
            }
            apiService.runSingleAI(ticker, activePortfolioId).then(response => {
                queryClient.setQueryData(assetAnalysisKey(ticker, activePortfolioId), response);
                if (response.status === 'completed') {
                    setJobHistory(prior => ({...prior, [jobId]: {last: Date.now(), status: 'ok'}}));
                    setRunning(rs => rs.filter(r => r.runId !== runId));
                } else {
                    setRunning(rs => rs.map(r => r.runId === runId ? {...r, taskId: response.job_id, ticker, portfolioId: activePortfolioId} : r));
                }
                queryClient.invalidateQueries({queryKey: assetAnalysisKey(ticker, activePortfolioId)});
            }).catch(err => {
                setJobHistory(prior => ({...prior, [jobId]: {last: Date.now(), status: 'error', error: err.message}}));
                setRunning(rs => rs.filter(r => r.runId !== runId));
            });
            return;
        }
        _jobApiCall(jobId, activePortfolioId).then(result => {
            const queued=result?.status==='queued'||result?.queued?.length>0;
            setJobHistory(h => ({...h, [jobId]: {last: Date.now(), status: queued?'queued':'ok'}}));
            queryClient.invalidateQueries();
        }).catch(err => {
            setJobHistory(h => ({...h, [jobId]: {last: Date.now(), status: 'error', error: err.message}}));
        }).finally(() => setRunning(rs => rs.filter(r => r.runId !== runId)));
    }, [queryClient, activePortfolioId]);

    const value = {currency, setCurrency, fxRates: effectiveRates, fxSource:fxQuery.data?.source ?? 'unavailable', running: activeRuns, jobHistory: allJobHistory, runJob};

    return (
        <V4Context.Provider value={value}>
            {children}
        </V4Context.Provider>
    );
};
