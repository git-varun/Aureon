import React, {useEffect, useState} from 'react';
import {useNavigate, useLocation} from 'react-router-dom';
import {useApp} from '../store';
import {I} from './icons.jsx';
import s from './Sidebar.module.css';
import {ROUTES} from '@/routes';
import {usePortfolio} from '@/contexts/PortfolioContext';

const SidebarItem = ({path, label, icon, badge, badgeGold}) => {
    const navigate = useNavigate();
    const {pathname} = useLocation();
    const active = pathname === path || pathname.startsWith(path + '/');
    return (
        <button
            aria-label={label}
            title={badge != null ? `${label} (${badge})` : label}
            onClick={() => navigate(path)}
            className={`${s.navItem}${active ? ' ' + s.navItemActive : ''}`}
            aria-current={active ? 'page' : undefined}
        >
            <span className={`${s.navIcon}${active ? ' ' + s.navIconActive : ''}`}>{icon}</span>
            <span className={s.navLabel}>{label}</span>
            {badge != null && (
                <span className={`${s.badge}${badgeGold ? ' ' + s.badgeGold : (active ? ' ' + s.badgeActive : '')}`}>
                    {badge}
                </span>
            )}
        </button>
    );
};

const SidebarLabel = ({children, first}) => (
    <div className={first ? s.sectionLabelFirst : s.sectionLabel}>{children}</div>
);

export const Sidebar = ({portfolioCount, transactionCount}) => {
    const navigate = useNavigate();
    const {active} = useApp();
    const {activePortfolio} = usePortfolio();
    const [collapsed,setCollapsed] = useState(()=>{
        try { return localStorage.getItem('aureon.sidebar.collapsed') === 'true'; }
        catch { return false; }
    });
    useEffect(()=>{
        try { localStorage.setItem('aureon.sidebar.collapsed',String(collapsed)); }
        catch { /* Navigation still works when browser storage is unavailable. */ }
    },[collapsed]);

    return (
        <aside id="aureon-navigation" aria-label="Main navigation" className={s.sidebar} data-collapsed={collapsed}>
            <div className={s.branding}>
            <button aria-label="Aureon" onClick={() => navigate(ROUTES.DASHBOARD)} className={s.logoBtn}>
                <svg width="22" height="22" viewBox="0 0 48 48">
                    <defs>
                        <linearGradient id="logo" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="0" stopColor="#E7D3A1"/>
                            <stop offset="1" stopColor="#B4924F"/>
                        </linearGradient>
                    </defs>
                    <path d="M24 6 L40 40 L33 40 L24 20 L15 40 L8 40 Z" fill="url(#logo)"/>
                    <circle cx="24" cy="30" r="2.2" fill="#0B0D10"/>
                </svg>
                <span className={s.logoText}>Aureon</span>
            </button>
            <button type="button" className={s.collapseButton} onClick={()=>setCollapsed(value=>!value)} aria-expanded={!collapsed} aria-controls="aureon-navigation" aria-label={collapsed?'Expand sidebar':'Collapse sidebar'} title={collapsed?'Expand sidebar':'Collapse sidebar'}>
                <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6"><rect x="3" y="4" width="18" height="16" rx="3"/><path d="M9 4v16"/><path d={collapsed?'m13 9 3 3-3 3':'m16 9-3 3 3 3'}/></svg>
            </button>
            </div>

            {activePortfolio && <button className={s.userBtn} onClick={()=>navigate('/settings#portfolio-mgmt')} title="Manage active portfolio" aria-label={activePortfolio.name} style={{marginBottom:12}}><span className={s.accountIcon} aria-hidden="true">{I.portfolio}</span><span className={s.accountText}><small>Active portfolio</small><strong>{activePortfolio.name}</strong></span>{I.chevronRight}</button>}

            <SidebarLabel first>Workspace</SidebarLabel>
            <SidebarItem path={ROUTES.DASHBOARD}  label="Dashboard"  icon={I.dash}/>
            <SidebarItem path={ROUTES.DECISIONS}  label="Decisions"  icon={I.recs}     badge={active.length || null} badgeGold/>

            <SidebarLabel>Research</SidebarLabel>
            <SidebarItem path={ROUTES.MARKETS}    label="Markets"    icon={I.markets}/>
            <SidebarItem path={ROUTES.WATCHLIST} label="Watchlist" icon={I.watchlist}/>
            <SidebarItem path={ROUTES.TERMINAL}   label="Terminal"   icon={I.terminal}/>

            <SidebarLabel>Your investments</SidebarLabel>
            <SidebarItem path={ROUTES.PORTFOLIO}  label="Portfolio"  icon={I.portfolio} badge={portfolioCount ?? null}/>
            <SidebarItem path={ROUTES.TRANSACTIONS} label="Transactions" icon={I.activity} badge={transactionCount}/>

            <div className={s.spacer}/>

            <SidebarItem path={ROUTES.SETTINGS} label="Settings" icon={I.gear}/>

        </aside>
    );
};
