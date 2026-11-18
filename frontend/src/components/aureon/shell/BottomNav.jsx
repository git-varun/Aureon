import React from 'react';
import {useNavigate,useLocation} from 'react-router-dom';
import {I} from './icons.jsx';
import s from './BottomNav.module.css';
import {ROUTES} from '@/routes';
const items=[
 [ROUTES.DASHBOARD,I.dash,'Home'],[ROUTES.DECISIONS,I.recs,'Decisions'],
 [ROUTES.MARKETS,I.markets,'Markets'],[ROUTES.WATCHLIST,I.watchlist,'Watchlist'],
 [ROUTES.TERMINAL,I.terminal,'Terminal'],[ROUTES.PORTFOLIO,I.portfolio,'Portfolio'],
 [ROUTES.TRANSACTIONS,I.activity,'Transactions'],[ROUTES.NOTIFICATIONS,I.bell,'Notifications'],
 [ROUTES.SETTINGS,I.gear,'Settings'],
];
export function BottomNav({unreadCount,signalCount}){
 const navigate=useNavigate(),{pathname}=useLocation();
 const renderItem=([path,icon,label])=>{
  const active=pathname===path||pathname.startsWith(path+'/');
  const count=path===ROUTES.DECISIONS?signalCount:path===ROUTES.NOTIFICATIONS?unreadCount:0;
  return <button key={path} onClick={()=>navigate(path)} aria-current={active?'page':undefined} className={`${s.tab}${active?' '+s.tabActive:''}`}><span className={s.tabIcon}>{icon}</span><span className={s.tabLabel}>{label}</span>{count>0&&<span className={s.badge}>{count}</span>}</button>;
 };
 return <nav className={s.bottomNav} aria-label="Mobile navigation"><div className={s.navLinks}>{items.slice(0,-1).map(renderItem)}</div>{renderItem(items.at(-1))}</nav>;
}
