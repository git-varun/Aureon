import GenerationFeedback from '@/components/aureon/decisions/GenerationFeedback';
import styles from './Decisions.module.css';
/* Aureon — Decisions hub (thin orchestrator). */
import {apiService} from '@/api/apiService';
import React, {useMemo, useState} from 'react';
import {useLocation, useNavigate} from 'react-router-dom';
import {useQueryClient} from '@tanstack/react-query';
import {useApp} from '@/components/aureon/store';
import {useAureonData} from '@/hooks/useAureonData';
import {ActionConfirmationModal} from '@/components/aureon/flow';
import {ErrorState} from '@/components/aureon/ds';
import {
    RecommendationsFeed,
    ExplainPanel,
    AIBriefings,
    DecisionHistoryTab,
    OutcomesTab,
    PerformanceTab,
    AccuracyTab,
    DismissReasonModal,
} from '@/components/aureon/decisions';
import SignalsTab from '@/components/aureon/decisions/tabs/SignalsTab';
import DecisionLineageDrawer from '@/components/aureon/decisions/DecisionLineageDrawer';
import {getRecStatus} from '@/components/aureon/decisions/utils/recommendation';

/* ─── Tab definitions ─── */
const DECISION_TABS = [
    { id: 'recommendations', label: 'Recommendations', getBadge: (s) => s.active.length },
    { id: 'signals',         label: 'Signals',          getBadge: (s) => s.signals?.length ?? 0 },
    { id: 'briefings',       label: 'Briefings',        getBadge: null },
    { id: 'outcomes',        label: 'Outcomes',         getBadge: null },
    { id: 'ai-performance',  label: 'AI Usage',   getBadge: null },
    { id: 'accuracy',        label: 'Historical Accuracy', getBadge: null },
    { id: 'history',         label: 'History',          getBadge: null },
];

const TAB_INIT_MAP = {
    recommendations: 'recommendations',
    signals: 'signals',
    briefings: 'briefings',
    outcomes: 'outcomes',
    'ai-performance': 'ai-performance',
    accuracy: 'accuracy',
    history: 'history',
    activity: 'history', // legacy alias
};

/* ─── Skeleton for recommendations loading state ─── */
const RecsSkeleton = () => (
    <div style={{display: 'grid', gap: 10}}>
        {[0, 1, 2].map(i => (
            <div key={i} className="layer-1" style={{
                height: 120, borderRadius: 12, border: '1px solid rgba(255,255,255,0.06)',
                animation: 'pulse-shimmer 1.8s ease-in-out infinite', opacity: 0.5,
            }}/>
        ))}
    </div>
);

export default function Decisions() {
    const {search: urlSearch} = useLocation();
    const queryClient = useQueryClient();
    const {active, applied, dismissed, apply, dismiss} = useApp();
    const {signals, loading, error} = useAureonData();

    const initTab = useMemo(() => {
        const p = new URLSearchParams(urlSearch).get('tab');
        return TAB_INIT_MAP[p] || 'recommendations';
    }, [urlSearch]);

    const navigate = useNavigate();
    const tab = initTab;
    const setTab = id => navigate(`/decisions?tab=${id}`);
    const [generating,setGenerating] = useState(false);
    const [generationResult,setGenerationResult] = useState(null);
    const generate = async () => {
      setGenerating(true); setGenerationResult(null);
      try { const r=await apiService.generateRecommendations(); setGenerationResult(r); await Promise.all([queryClient.invalidateQueries({queryKey:['recommendations']}),queryClient.invalidateQueries({queryKey:['assets-batch']}),queryClient.invalidateQueries({queryKey:['portfolio']}),queryClient.invalidateQueries({queryKey:['decision-metrics']}),queryClient.invalidateQueries({queryKey:['decision-history']})]); }
      catch(e){setGenerationResult({error:e.message});} finally{setGenerating(false);}
    };
    const [explainRec, setExplainRec] = useState(null);
    const [explainOpen, setExplainOpen] = useState(false);
    const [lineageExtId, setLineageExtId] = useState(null);
    const [lineageOpen, setLineageOpen] = useState(false);
    const [modalRec, setModalRec] = useState(null);
    const [dismissTarget, setDismissTarget] = useState(null);
    const [tabStates] = useState({
        recommendations: 'ready',
        signals: 'ready',
        briefings: 'ready',
        outcomes: 'ready',
        'ai-performance': 'ready',
        accuracy: 'ready',
        history: 'ready',
    });

    const handleViewLineage = (extId) => {
        setLineageExtId(extId);
        setLineageOpen(true);
    };

    const handleRetry = () => queryClient.invalidateQueries({queryKey: ["recommendations"]});
    const view = DECISION_TABS.find(item=>item.id===tab);
    const descriptions = {
        recommendations:'Rule-based assessments from the available evidence. Review their inputs before recording a decision.',
        signals:'Explore the observations and technical indicators behind your assessments.',
        briefings:'Read saved AI research and generate a new portfolio briefing.',
        outcomes:'Review the recorded outcomes of your decisions.',
        'ai-performance':'See provider activity, generation history and AI usage.',
        accuracy:'Explore dated evaluation windows for rule-engine predictions.',
        history:'Find past recommendations and saved AI research.',
    };
    const handleTabKey = (event,index) => {
        const keys=['ArrowLeft','ArrowRight','Home','End'];
        if(!keys.includes(event.key))return;
        event.preventDefault();
        const next=event.key==='Home'?0:event.key==='End'?DECISION_TABS.length-1:(index+(event.key==='ArrowRight'?1:-1)+DECISION_TABS.length)%DECISION_TABS.length;
        setTab(DECISION_TABS[next].id);
        document.getElementById(`decision-tab-${DECISION_TABS[next].id}`)?.focus();
    };

    return (
        <>
            <header className={styles.header}>
                <div><h1>Decisions</h1><p>Review research and keep a record of your decisions.</p></div>
                <dl className={styles.counts}>
                    <div><dt>To review</dt><dd>{loading || error ? '—' : active.length}</dd></div>
                    <div><dt>Recorded</dt><dd>{loading || error ? '—' : applied.length}</dd></div>
                </dl>
            </header>
            <div role="tablist" aria-label="Decision views" className={styles.tabs}>
                {DECISION_TABS.map((t,index)=>{
                    const on=tab===t.id,badge=t.getBadge?.({active,signals});
                    return <button key={t.id} id={`decision-tab-${t.id}`} role="tab" aria-selected={on} aria-controls={`decision-panel-${t.id}`} tabIndex={on?0:-1} onKeyDown={event=>handleTabKey(event,index)} onClick={()=>setTab(t.id)} className={styles.tab}>
                        <span>{t.label}</span>{badge != null && <span className={styles.badge}>{badge}</span>}
                    </button>;
                })}
            </div>
            <section id={`decision-panel-${tab}`} role="tabpanel" aria-labelledby={`decision-tab-${tab}`} tabIndex={0} className={styles.panel}>
                <div className={styles.viewHeader}>
                    <div><h2>{view.label}</h2><p>{descriptions[tab]}</p></div>
                    {['recommendations','signals'].includes(tab)&&<button className="du3-cta primary" onClick={generate} disabled={generating}>{generating?'Evaluating held assets…':'Generate signals & recommendations'}</button>}
                </div>
                {['recommendations','signals'].includes(tab)&&<GenerationFeedback result={generationResult}/>}
                <p className={styles.note}>Recording a decision updates your history. It does not place a broker order.</p>
            {/* Tab content */}
            {tab === 'recommendations' && (
                error ? (
                    <div style={{padding: '24px 0'}}>
                        <ErrorState
                            title="Aureon is temporarily unavailable."
                            body="Recommendation analysis could not be completed."
                            actions={
                                <button onClick={handleRetry} style={{
                                    height: 36, padding: '0 20px', borderRadius: 8,
                                    background: 'var(--crimson-500)', border: 'none',
                                    color: 'var(--ink-00)', fontSize: 13, fontFamily: 'var(--font-ui)', fontWeight: 500,
                                    cursor: 'pointer'
                                }}>Retry</button>
                            }
                        />
                    </div>
                ) : loading ? (
                    <RecsSkeleton />
                ) : (
                    <RecommendationsFeed
                        tabState={tabStates.recommendations}
                        onRetry={handleRetry}
                        onExplain={(rec) => { setExplainRec(rec); setExplainOpen(true); }}
                        onViewLineage={handleViewLineage}
                        onOpenModal={(rec) => setModalRec(rec)}
                        onGoToBriefings={() => setTab('briefings')}
                        onGoToSignals={() => setTab('signals')}
                    />
                )
            )}
            {tab === 'signals'        && <SignalsTab />}
            {tab === 'briefings'      && <AIBriefings tabState={tabStates.briefings} onRetry={handleRetry} />}
            {tab === 'outcomes'       && <OutcomesTab tabState={tabStates.outcomes} onRetry={handleRetry} />}
            {tab === 'ai-performance' && <PerformanceTab tabState={tabStates['ai-performance']} onRetry={handleRetry} />}
            {tab === 'accuracy'       && <AccuracyTab tabState={tabStates.accuracy} onRetry={handleRetry} />}
            {tab === 'history'        && <DecisionHistoryTab tabState={tabStates.history} onRetry={handleRetry} />}

            </section>

            {explainOpen && explainRec && (
                <ExplainPanel
                    rec={explainRec}
                    status={getRecStatus(explainRec, active, applied, dismissed)}
                    signals={signals.filter(s => s.linkedRec === explainRec.id)}
                    onClose={() => { setExplainOpen(false); setExplainRec(null); }}
                    onApply={() => { apply(explainRec.id); setExplainOpen(false); setExplainRec(null); }}
                    onDismiss={() => setDismissTarget(explainRec)}
                />
            )}

            {modalRec && (
                <ActionConfirmationModal
                    rec={modalRec}
                    onCancel={() => setModalRec(null)}
                    onConfirm={() => { apply(modalRec.id); setModalRec(null); }}
                />
            )}

            {dismissTarget && (
                <DismissReasonModal
                    rec={dismissTarget}
                    onCancel={() => setDismissTarget(null)}
                    onConfirm={(reason) => {
                        dismiss(dismissTarget.id, reason);
                        setDismissTarget(null);
                        setExplainOpen(false);
                        setExplainRec(null);
                    }}
                />
            )}

            <DecisionLineageDrawer extId={lineageExtId} open={lineageOpen} onClose={() => setLineageOpen(false)} />
        </>
    );
}
