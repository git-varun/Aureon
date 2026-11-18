// frontend/src/pages/aureon/Dashboard.jsx
import React, { useCallback, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useApp } from '@/components/aureon/store';
import { SectionHead } from '@/components/aureon/ui';
import { PortfolioDecisionUnit, ActionConfirmationModal, EmptyDecisions } from '@/components/aureon/flow';
import { useAureonData } from '@/hooks/useAureonData';
import { usePortfolio } from '@/contexts/PortfolioContext';
import { apiService } from '@/api/apiService';

import { PortfolioSummaryHero }     from '@/components/aureon/dashboard/PortfolioSummaryHero';
import { PortfolioHealthCard }      from '@/components/aureon/dashboard/PortfolioHealthCard';
import { DiversificationCard }      from '@/components/aureon/dashboard/DiversificationCard';
import { ConcentrationCard }         from '@/components/aureon/dashboard/ConcentrationCard';
import { AllocationDriftCard }       from '@/components/aureon/dashboard/AllocationDriftCard';
import { PortfolioProgress }         from '@/components/aureon/dashboard/PortfolioProgress';
import { MarketFreshnessSection }    from '@/components/aureon/dashboard/MarketFreshnessSection';
import { LifecycleStrip }           from '@/components/aureon/dashboard/LifecycleStrip';
import { CashDeploymentCard }        from '@/components/aureon/dashboard/CashDeploymentCard';
import { GoalProgress }             from '@/components/aureon/dashboard/GoalProgress';
import { TopHoldingsRow }           from '@/components/aureon/dashboard/TopHoldingsRow';
import { SupportingStrip }          from '@/components/aureon/dashboard/SupportingStrip';
import { WiredDecisionUnit }        from '@/components/aureon/dashboard/WiredDecisionUnit';

export default function Dashboard() {
  const navigate = useNavigate();
  const { allRecs, active, apply, undo } = useApp();
  const {
    holdings, netWorth, dayDelta, valuationCoverage,
    portfolioRec, freshness, loading, error,
  } = useAureonData();
  const { activePortfolioId } = usePortfolio();
  const [modal, setModal] = useState(null);
  const qc = useQueryClient();
  const handleRefresh = useCallback(() => qc.invalidateQueries(), [qc]);

  // 90-day net-worth reconstruction, see PortfolioService.get_history — only
  // this page renders it, so it's kept out of the shared useAureonData hook
  // (every other consumer of that hook was firing this fetch and discarding it).
  const historyQuery = useQuery({
    queryKey: ["portfolio", activePortfolioId, "history", 90],
    queryFn: () => apiService.fetchPortfolioHistory(activePortfolioId, 90),
    enabled: !!activePortfolioId,
    staleTime: 60000,
  });
  const historyData = historyQuery.data;
  const historySnapshots = useMemo(() => historyData?.snapshots || [], [historyData]);
  const historyLoading = historyQuery.isPending;
  const historyError = historyQuery.error;

  // Portfolio summary state derived from backend data only — no local snapshot generation
  const portfolioSummaryState = useMemo(() => {
    if (loading || historyLoading) return { status: 'loading', data: null, error: null, refetch: handleRefresh };
    if (historyError) return { status: 'error', data: null, error: historyError.message || 'Failed to load history', refetch: handleRefresh };
    if (!netWorth && netWorth !== 0) return { status: 'empty', data: null, error: null, refetch: handleRefresh };
    return {
      status: 'ready',
      error: null,
      refetch: handleRefresh,
      data: {
        value:       netWorth,
        dayDelta:    dayDelta?.dollars ?? null,
        dayDeltaPct: dayDelta?.pct ?? null,
        lastUpdated: freshness?.refresh_prices ?? null,
        valuationCoverage,
        snapshots:   historySnapshots,
      },
    };
  }, [netWorth, dayDelta, loading, historySnapshots, historyLoading, historyError, handleRefresh, freshness?.refresh_prices, valuationCoverage]);

  const recs     = useMemo(() => allRecs.filter(r => active.includes(r.id)), [allRecs, active]);
  const dashRecs = recs.filter(r => r.confidence >= 50).slice(0, 3);

  const openModal   = (rec, onConfirm) => setModal({ rec, onConfirm });
  const closeModal  = () => setModal(null);
  const confirmModal = () => { modal?.onConfirm?.(); setModal(null); };

  if (!loading && !error && !historyError && (!activePortfolioId || !historyLoading) && !holdings.length && !netWorth && !historySnapshots.some(s => Number(s.value) > 0)) return (
    <section className="layer-1" style={{padding:28}}>
      <h2>Start your portfolio</h2>
      <p style={{color:'var(--ink-30)',lineHeight:1.6}}>Import holdings or record your first transaction to see portfolio value, performance and risk. You can explore markets without adding a holding.</p>
      <div style={{display:'flex',gap:10,flexWrap:'wrap'}}>
        <button className="du3-cta" onClick={()=>navigate('/settings#import-data')}>Import holdings</button>
        <button className="du3-cta ghost" onClick={()=>navigate('/portfolio')}>Record a transaction</button>
        <button className="du3-cta ghost" onClick={()=>navigate('/markets')}>Explore markets</button>
      </div>
    </section>
  );

  return (
    <>
      {/* 1 · Portfolio summary hero */}
      <PortfolioSummaryHero
        data={portfolioSummaryState.data}
        status={portfolioSummaryState.status}
        error={portfolioSummaryState.error}
        refetch={portfolioSummaryState.refetch}
      />

      {/* 3 · Portfolio progress chart */}
      <PortfolioProgress
        summData={portfolioSummaryState.data}
        summStatus={portfolioSummaryState.status}
      />

      {/* 8 · Active recommendations */}
      <SectionHead
        eyebrow="Decisions · what should you do next"
        title="Active recommendations"
        meta={`${active.length} active`}
        action={
          <button className="du3-cta ghost" onClick={() => navigate('/decisions?tab=recommendations')}>
            Review all →
          </button>
        }
      />
      {(() => {
        const showPortRec = portfolioRec && active.includes(portfolioRec.id);
        const hasAnything = showPortRec || dashRecs.length > 0;
        if (!hasAnything) return <EmptyDecisions onReviewSignals={() => navigate('/decisions?tab=signals')} />;
        return (
          <>
            {showPortRec && (
              <div style={{ marginBottom: 14 }}>
                <PortfolioDecisionUnit
                  rec={portfolioRec}
                  onCommit={() => apply(portfolioRec.id)}
                  onUndo={() => undo(portfolioRec.id)}
                  openModal={openModal}
                />
              </div>
            )}
            {dashRecs.length > 0 && (
              <div style={{ display: 'grid', gap: 10 }}>
                {dashRecs.map(rec => (
                  <WiredDecisionUnit key={rec.id} rec={rec} openModal={openModal} />
                ))}
              </div>
            )}
          </>
        );
      })()}

      {/* 9 · Top positions */}
      <SectionHead
        eyebrow="Portfolio · holdings at a glance"
        title="Top positions"
        meta={`${holdings.filter(h => h.tier !== 'passive').length} active · ${holdings.filter(h => h.tier === 'passive').length} passive`}
        action={
          <button className="du3-cta ghost" onClick={() => navigate('/portfolio')}>
            Open portfolio →
          </button>
        }
      />
      <TopHoldingsRow holdings={holdings} />

      <details className="research-details"><summary>Portfolio health, allocation and goals</summary>
      {/* 2 · Health · Diversification · Concentration · Allocation Drift */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(210px,1fr))', gap: 12, marginBottom: 16 }}>
        <PortfolioHealthCard />
        <DiversificationCard />
        <ConcentrationCard />
        <AllocationDriftCard onNavigatePortfolio={() => navigate('/portfolio')} />
      </div>

      {/* 4 · Market freshness */}
      <MarketFreshnessSection freshness={freshness} onRefresh={handleRefresh} />

      {/* 5 · Lifecycle strip */}
      <LifecycleStrip />

      {/* 6 · Cash deployment */}
      <CashDeploymentCard />

      {/* 7 · Goal progress */}
      <GoalProgress onNavigateSettings={() => navigate('/settings')} />

      </details>
      {/* 10 · Supporting strip */}
      <SupportingStrip onNavigate={route => navigate('/' + route)} />

      <div style={{ height: 32 }} />
      {modal && <ActionConfirmationModal rec={modal.rec} onCancel={closeModal} onConfirm={confirmModal} />}
    </>
  );
}
