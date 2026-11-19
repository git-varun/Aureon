import '@/styles/aureon/usability.css';
/* Aureon shell — composes sidebar/topbar/router/pages. */
import React, {lazy, Suspense, useEffect, useRef} from 'react';
import {Routes, Route, Navigate, useLocation} from 'react-router-dom';
import {AppProvider} from '@/components/aureon/store';
import {V4Provider} from '@/contexts/V4Context';
import {Sidebar, TopBar, Toast, BottomNav} from '@/components/aureon/shell';
import {ErrorBoundary} from '@/components/aureon/ErrorBoundary';
import {useAureonData} from '@/hooks/useAureonData';
import {AureonChatProvider, GlobalAureonChat} from '@/components/aureon/AureonChat';
import {usePortfolio} from '@/contexts/PortfolioContext';
import NotFound from '@/pages/aureon/NotFound';
import {ROUTES} from '@/routes';

const Dashboard       = lazy(() => import('@/pages/aureon/Dashboard'));
const Decisions       = lazy(() => import('@/pages/aureon/Decisions'));
const Portfolio       = lazy(() => import('@/pages/aureon/Portfolio'));
const AssetsIndex     = lazy(() => import('@/pages/aureon/AssetsIndex'));
const AssetDetail     = lazy(() => import('@/pages/aureon/AssetDetail'));
const Transactions    = lazy(() => import('@/pages/aureon/Transactions'));
const Settings        = lazy(() => import('@/pages/aureon/Settings'));
const Notifications   = lazy(() => import('@/pages/aureon/Notifications'));
const Markets         = lazy(() => import('@/pages/aureon/Markets'));
const Terminal        = lazy(() => import('@/pages/aureon/Terminal'));
const Watchlist       = lazy(() => import('@/pages/aureon/Watchlist'));
const ThemeDetail     = lazy(() => import('@/pages/aureon/ThemeDetail'));

const PageSkeleton = () => (
    <div style={{flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--ink-40)', fontSize: 13}}>
        Loading…
    </div>
);

function AureonShellInner() {
    const {holdings, signals, activity, unreadCount} = useAureonData();
    const location = useLocation();
    const portfolioState=usePortfolio();
    const contentRef = useRef(null);
    useEffect(() => { contentRef.current?.scrollTo({top:0,left:0}); }, [location.pathname]);

    return (
        <div className="aureon-app" style={{display: 'flex', height: '100vh', overflow: 'hidden', background: 'var(--canvas)', color: 'var(--ink-10)'}}>
            <Sidebar
                portfolioCount={holdings.length || null}
                transactionCount={activity.length || null}
            />
            <main style={{flex: 1, display: 'flex', flexDirection: 'column', minWidth: 0, overflow: 'hidden'}}>
                <TopBar unreadCount={unreadCount}/>
                <div ref={contentRef} className="workspace-content" style={{flex: 1, overflowY: 'auto'}}>
                    {portfolioState.error && <div role="alert" className="flow-notice error">Could not load portfolios. {portfolioState.error} <button className="du3-cta ghost" onClick={portfolioState.refreshPortfolios}>Retry portfolios</button></div>}
                    {!portfolioState.loading && !portfolioState.error && !portfolioState.activePortfolioId && <div role="status" className="flow-notice">No active portfolio. <a href="/settings#portfolio-mgmt">Create or restore a portfolio in Settings</a>. Market research and AI remain available.</div>}
                    <div style={{maxWidth: 1280, width: '100%', margin: '0 auto'}}>
                        <ErrorBoundary resetKey={location.pathname}>
                            <Suspense fallback={<PageSkeleton/>}>
                                <Routes>
                                    <Route index element={<Navigate to={ROUTES.DASHBOARD} replace/>}/>
                                    <Route path="dashboard" element={<Dashboard/>}/>
                                    <Route path="decisions" element={<Decisions/>}/>
                                    <Route path="recommendations" element={<Navigate to="/decisions?tab=recommendations" replace/>}/>
                                    <Route path="signals" element={<Navigate to="/decisions?tab=signals" replace/>}/>
                                    <Route path="briefings" element={<Navigate to="/decisions?tab=briefings" replace/>}/>
                                    <Route path="portfolio" element={<Portfolio/>}/>
                                    <Route path="assets" element={<AssetsIndex/>}/>
                                    <Route path="assets/:ticker" element={<AssetDetail/>}/>
                                    <Route path="transactions" element={<Transactions/>}/>
                                    <Route path="activity" element={<Navigate to="/decisions?tab=activity" replace/>}/>
                                    <Route path="settings/*" element={<Settings/>}/>
                                    <Route path="notifications" element={<Notifications/>}/>
                                    <Route path="markets" element={<Markets/>}/>
                                    <Route path="terminal" element={<Terminal/>}/>
                                    <Route path="terminal/:sym" element={<Terminal/>}/>
                                    <Route path="watchlist" element={<Watchlist/>}/>
                                    <Route path="markets/themes/:themeId" element={<ThemeDetail/>}/>
                                    <Route path="markets/sectors/:sectorName" element={<ThemeDetail/>}/>
                                    <Route path="*" element={<NotFound/>}/>
                                </Routes>
                            </Suspense>
                        </ErrorBoundary>
                    </div>
                </div>
            </main>
            <BottomNav unreadCount={unreadCount} signalCount={signals.length}/>
            <Toast/>
            <GlobalAureonChat/>
        </div>
    );
}

export default function AureonShell() {
    // V4Provider must wrap AppProvider: store.jsx calls useV4() internally
    return (
        <V4Provider>
            <AppProvider>
                <AureonChatProvider><AureonShellInner/></AureonChatProvider>
            </AppProvider>
        </V4Provider>
    );
}
