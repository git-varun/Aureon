import React from 'react';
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
            onClick={() => navigate(path)}
            className={`${s.navItem}${active ? ' ' + s.navItemActive : ''}`}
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

    return (
        <aside className={s.sidebar}>
            <button onClick={() => navigate(ROUTES.DASHBOARD)} className={s.logoBtn}>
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

            {activePortfolio && <button className={s.userBtn} onClick={()=>navigate('/settings#portfolio-mgmt')} title="Manage active portfolio" style={{marginBottom:12,fontSize:11}}>{activePortfolio.name}</button>}

            <SidebarLabel first>Daily</SidebarLabel>
            <SidebarItem path={ROUTES.DASHBOARD}  label="Dashboard"  icon={I.dash}/>
            <SidebarItem path={ROUTES.DECISIONS}  label="Decisions"  icon={I.recs}     badge={active.length || null} badgeGold/>

            <SidebarLabel>Markets</SidebarLabel>
            <SidebarItem path={ROUTES.MARKETS}    label="Markets"    icon={I.markets}/>
            <SidebarItem path={ROUTES.WATCHLIST} label="Watchlist" icon={I.watchlist}/>
            <SidebarItem path={ROUTES.TERMINAL}   label="Terminal"   icon={I.terminal}/>

            <SidebarLabel>You</SidebarLabel>
            <SidebarItem path={ROUTES.PORTFOLIO}  label="Portfolio"  icon={I.portfolio} badge={portfolioCount ?? null}/>
            <SidebarItem path={ROUTES.TRANSACTIONS} label="Transactions" icon={I.activity} badge={transactionCount}/>

            <div className={s.spacer}/>

            <SidebarItem path={ROUTES.SETTINGS} label="Settings" icon={I.gear}/>

        </aside>
    );
};
