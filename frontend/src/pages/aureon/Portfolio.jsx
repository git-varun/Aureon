// frontend/src/pages/aureon/Portfolio.jsx
import React, {useState} from 'react';
import {useNavigate} from 'react-router-dom';
import {useQuery, useQueryClient} from '@tanstack/react-query';
import {useAureonData} from '@/hooks/useAureonData';
import {useFmtMoney} from '@/hooks/useFmtMoney';
import {usePortfolio} from '@/contexts/PortfolioContext';
import {apiService} from '@/api/apiService';
import {LogTradeModal} from '@/components/aureon/portfolio';
import {PortfolioHealthCard} from '@/components/aureon/dashboard/PortfolioHealthCard';
import {DiversificationCard} from '@/components/aureon/dashboard/DiversificationCard';
import {PfFreshnessBar} from '@/components/aureon/portfolio/PfFreshnessBar';
import {PfSummaryHero} from '@/components/aureon/portfolio/PfSummaryHero';
import {PfPerformanceChart} from '@/components/aureon/portfolio/PfPerformanceChart';
import {PfAllocationSection} from '@/components/aureon/portfolio/PfAllocationSection';
import {PfHoldingsTable} from '@/components/aureon/portfolio/PfHoldingsTable';
import {PfActivityFeed} from '@/components/aureon/portfolio/PfActivityFeed';
import {ManualAssetModal} from '@/components/aureon/portfolio/ManualAssetModal';
import {PfConcentrationSection} from '@/components/aureon/portfolio/PfConcentrationSection';
import {PfTrendChart} from '@/components/aureon/portfolio/PfTrendChart';
import {Cerr, Sk} from '@/components/aureon/ui';
import {toast} from 'react-hot-toast';

const PfSection = ({ eyebrow, title, action, children }) => (
  <section id={title ? `portfolio-${title.toLowerCase().replaceAll(" ", "-")}` : undefined} className="research-section" style={{ marginBottom: 32 }}>
    {(eyebrow || title || action) && (
      <div style={{ display:'flex', alignItems:'flex-end', justifyContent:'space-between', gap:12, marginBottom:16 }}>
        <div>
          {eyebrow && <div style={{ fontSize:10.5, letterSpacing:'0.14em', textTransform:'uppercase', color:'var(--ink-40)', fontWeight:600 }}>{eyebrow}</div>}
          {title && <h2 style={{ margin:'4px 0 0', fontFamily:'var(--font-heading)', fontSize:18, fontWeight:600, color:'var(--ink-00)', letterSpacing:'-0.01em' }}>{title}</h2>}
        </div>
        {action}
      </div>
    )}
    {children}
  </section>
);

const RECENT_ACTIVITY_LIMIT = 25;

export default function Portfolio() {
  const navigate = useNavigate();
  const qc       = useQueryClient();
  const fmt      = useFmtMoney();
  const { activePortfolioId } = usePortfolio();
    const {
        holdings,
        netWorth,
        valuationCoverage,
        investedValue,
        unrealizedPnl,
        realizedPnl,
        dayDelta,
        loading,
        error,
        allocByClass,
        classTarget,
        classTargetsLoading,
        classTargetsError,
        classTargetsUsingDefaults,
        cashNotTracked,
        freshness
    } = useAureonData();
  const [showTrade,  setShowTrade]  = useState(false);
  const [showManual, setShowManual] = useState(false);
  // Bumped by handleRefresh so the useCardData-based sections (Performance,
  // Concentration, Trend) — which react-query's cache doesn't reach — refetch too.
  const [refreshTick, setRefreshTick] = useState(0);

  // Separate from useAureonData's `activity` (which the sidebar's transaction
  // count badge needs unbounded) — this feeds only the "Recent transactions"
  // card, so it fetches a slice instead of the whole ledger. The key extends
  // useAureonData's transactions key so create/edit/delete invalidation still
  // cascades to it.
  const { data: recentActivity } = useQuery({
    queryKey: ['portfolio', activePortfolioId, 'transactions', 'recent', RECENT_ACTIVITY_LIMIT],
    queryFn: () => apiService.listTransactions(activePortfolioId, { limit: RECENT_ACTIVITY_LIMIT, exclude_snapshots: true }),
    enabled: !!activePortfolioId,
    staleTime: 10000,
  });

  const handleRefresh = () => {
    qc.invalidateQueries({ queryKey: ['portfolio', activePortfolioId] });
    setRefreshTick(t => t + 1);
  };

  // A failed /positions, /snapshot or /transactions query must not fall through
  // to each section's genuine-empty copy ("Import your holdings", "No holdings
  // yet") — that reads as "you own nothing" during an API outage. Render the
  // same <Cerr> unavailable state the useCardData sections (Performance,
  // Concentration, Trend) already use.
  const sectionError = error
    ? <Cerr msg={error?.message || 'Unable to reach the portfolio API'} retry={handleRefresh} />
    : null;

  const handleSnapshot = async () => {
    try {
      await apiService.generatePortfolioSnapshot(activePortfolioId);
      qc.invalidateQueries({ queryKey: ['portfolio', activePortfolioId] });
    } catch (e) {
      toast.error(e?.response?.data?.detail || e?.message || 'Failed to take snapshot');
    }
  };

  return (
    <>
      <nav className="research-tabs" aria-label="Portfolio sections">{[['holdings','Holdings'],['performance','Performance'],['allocation','Allocation'],['portfolio-activity','Activity'],['import-data','Import']].map(([id,label])=><a key={id} href={`#portfolio-${id}`}>{label}</a>)}</nav>
      {!loading && !sectionError && !holdings.length && <section className="layer-1" style={{padding:24,marginBottom:20}}><h2>Start your portfolio</h2><p className="research-note">Import your holdings or record a transaction to see positions and investment performance.</p><div className="research-toolbar"><button onClick={()=>navigate('/settings#import-data')}>Import holdings</button><button onClick={()=>setShowTrade(true)}>Record transaction</button><button onClick={()=>setShowManual(true)}>Add manual asset</button></div></section>}
      {/* 1 · Freshness bar */}
      <PfFreshnessBar freshness={freshness} onRefresh={handleRefresh} />

      {/* 2 · Summary hero */}
      {sectionError
        ? <PfSection>{sectionError}</PfSection>
        : <PfSummaryHero
            netWorth={netWorth}
            valuationCoverage={valuationCoverage}
            investedValue={investedValue}
            unrealizedPnl={unrealizedPnl}
            realizedPnl={realizedPnl}
            dayDelta={dayDelta}
            loading={loading}
            fmt={fmt}
            onSnapshot={handleSnapshot}
            onLogTrade={() => setShowTrade(true)}
          />}

      {/* 3 · Performance chart */}
      {(loading || !!holdings.length || !!netWorth) && <PfSection eyebrow="History" title="Performance">
        <PfPerformanceChart refreshTick={refreshTick} />
      </PfSection>}
      {!loading && !holdings.length && !netWorth && <details className="research-details" id="portfolio-performance"><summary>Performance history</summary><p className="research-note">Previous valuations remain available here, including after all positions are closed.</p><PfPerformanceChart refreshTick={refreshTick}/></details>}

      {/* 4 · Allocation */}
      <PfSection eyebrow="Breakdown" title="Allocation">
        {sectionError || (loading ? (
          // allocByClass is derived from `holdings`, which is already populated
          // with placeholder (unclassified) data before /assets/batch resolves —
          // render a skeleton instead of a briefly-wrong allocation breakdown.
          <div style={{ borderRadius:12, background:'rgba(255,255,255,0.02)', border:'1px solid rgba(255,255,255,0.06)', padding:20, display:'flex', gap:20, alignItems:'center' }}>
            <div style={{ flexShrink:0 }}><Sk h={148} w={148} r={74} /></div>
            <div style={{ flex:1, display:'flex', flexDirection:'column', gap:10 }}>
              <Sk h={12} w="90%" /><Sk h={12} w="75%" /><Sk h={12} w="60%" />
            </div>
          </div>
        ) : (
          <PfAllocationSection
            holdings={holdings}
            allocByClass={allocByClass}
            classTarget={classTarget}
            classTargetsLoading={classTargetsLoading}
            classTargetsError={classTargetsError}
            classTargetsUsingDefaults={classTargetsUsingDefaults}
            cashNotTracked={cashNotTracked}
          />
        ))}
      </PfSection>

      {/* 5 · Holdings */}
      <PfSection
        eyebrow="Positions"
        title="Holdings"
        action={<button onClick={() => setShowTrade(true)} className="du3-cta ghost" style={{ fontSize:12, padding:'0 12px', height:28 }}>+ Record transaction</button>}
      >
        {sectionError || (
          <PfHoldingsTable
            holdings={holdings}
            loading={loading}
            fmt={fmt}
            onLogTrade={() => setShowTrade(true)}
            onAddManual={() => setShowManual(true)}
          />
        )}
      </PfSection>

      {/* 6 · Activity feed */}
      <PfSection eyebrow="Ledger" title="Portfolio Activity">
        {sectionError || <PfActivityFeed txns={recentActivity} onViewAll={() => navigate('/transactions')} />}
      </PfSection>

      {/* 7 · Health section — Allocation Drift dropped here: it's the same
          per-class drift already shown above in Breakdown > Allocation, and
          its "Rebalance →" link would just navigate to this same page. Still
          used standalone on Dashboard, where both are real value-adds. */}
      <PfSection eyebrow="Intelligence" title="Portfolio Health">
        <div style={{ display:'grid', gridTemplateColumns:'1fr 1fr', gap:14 }}>
          <PortfolioHealthCard />
          <DiversificationCard />
        </div>
      </PfSection>

      {/* 8 · Concentration (separate section) */}
      <PfSection eyebrow="Risk" title="Concentration">
        <PfConcentrationSection refreshTick={refreshTick} />
      </PfSection>

      {/* 9 · Trend Analysis */}
      <PfSection eyebrow="Intelligence" title="Portfolio Trend Analysis">
        <PfTrendChart refreshTick={refreshTick} />
      </PfSection>

      {/* 11 · Import shortcut */}
      <PfSection eyebrow="Import" title="Import Data">
        <div style={{ display:'flex', alignItems:'center', justifyContent:'space-between', gap:12, padding:'16px 20px', borderRadius:12, background:'rgba(255,255,255,0.02)', border:'1px solid rgba(255,255,255,0.06)' }}>
          <div style={{ fontSize:13, color:'var(--ink-30)', lineHeight:1.5 }}>
            Import transactions and holdings via CSV, CAS, NPS, EPF, or add a manual asset from Settings.
          </div>
          <button onClick={() => navigate('/settings#import-data')} className="du3-cta" style={{ fontSize:12.5, padding:'0 14px', height:32, whiteSpace:'nowrap' }}>Go to Import Center →</button>
        </div>
      </PfSection>

      <div style={{ height: 24 }} />

      {showTrade  && <LogTradeModal onClose={refresh => { setShowTrade(false); if (refresh) qc.invalidateQueries(); }} />}
      {showManual && <ManualAssetModal onClose={refresh => { setShowManual(false); if (refresh) qc.invalidateQueries(); }} />}
    </>
  );
}
