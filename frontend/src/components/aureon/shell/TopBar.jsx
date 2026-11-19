import React, {useEffect, useMemo, useState} from 'react';
import {useLocation, Link} from 'react-router-dom';
import {CurrencyMenu} from './CurrencyMenu';
import {RunMenu} from './RunMenu';
import {GlobalJobsPill} from './GlobalJobsPill';
import {CommandPalette} from './CommandPalette';
import {I} from './icons.jsx';
import s from './TopBar.module.css';

const TITLE_MAP = {
  dashboard:       'Dashboard',
  portfolio:       'Portfolio',
  markets:         'Markets',
  terminal:        'Asset terminal',
  watchlist:       'Watchlist',
  assets:          'Asset',
  decisions:       'Decisions',
  signals:         'Decisions',
  recommendations: 'Decisions',
  activity:        'Transactions',
  briefings:       'Decisions',
  notifications:   'Notifications',
  settings:        'Settings',
  theme:           'Theme detail',
  sector:          'Sector detail',
  transactions:    'Transactions',
  index:           'Index analysis',
};

const SUBTITLE_MAP = {
  dashboard:       'Your portfolio and research',
  portfolio:       'Holdings, performance and allocation',
  markets:         'Discover assets across global markets',
  terminal:        'Charts, evidence and AI research',
  theme:           'AI-curated basket · performance · signals',
  sector:          'Performance · stocks · technical · AI take',
  watchlist:       'Follow assets and price alerts',
  assets:          'Holding detail · signals · activity',
  decisions:       'Recommendations · signals · activity · briefings',
  signals:         'Inputs feeding your recommendations',
  recommendations: 'Decision feed · active and historical',
  activity:        'Decision log · applied & dismissed · reversible',
  briefings:       'Daily AI briefing history',
  notifications:   'Alerts and updates',
  settings:        'Profile, providers, jobs',
  transactions:    'Trades, contributions and source records',
  index:           'Constituents · technical · AI take',
};

export const TopBar = ({unreadCount = 0}) => {
    const {pathname} = useLocation();
    const [now, setNow] = useState(() => new Date());
    const [paletteOpen, setPaletteOpen] = useState(false);

    useEffect(() => {
        const t = setInterval(() => setNow(new Date()), 60000);
        return () => clearInterval(t);
    }, []);

    useEffect(() => {
        const onKey = (e) => {
            if ((e.metaKey || e.ctrlKey) && e.key === 'k') {
                e.preventDefault();
                setPaletteOpen(o => !o);
            }
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, []);

    const istTime = now.toLocaleTimeString('en-IN', {hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata', hour12: false});
    const [istHour, istMinute] = istTime.split(':').map(Number);
    const istDay = now.toLocaleDateString('en-US', {weekday:'short',timeZone:'Asia/Kolkata'});
    const sessionMinute = istHour * 60 + istMinute;
    const marketOpen = !['Sat','Sun'].includes(istDay) && sessionMinute >= 555 && sessionMinute < 930;

    const routeName = pathname.split('/')[1] || 'dashboard';
    const screenForRunMenu = useMemo(() => {
        if (['dashboard', 'portfolio', 'watchlist', 'signals', 'markets', 'terminal'].includes(routeName)) return routeName;
        if (pathname.startsWith('/assets/')) return 'assets';
        return null;
    }, [routeName, pathname]);
    const ticker = pathname.startsWith('/assets/') ? pathname.split('/')[2] : null;

    return (
        <>
            <header className={s.header}>
                <div className={s.titleBlock}>
                    <div className={s.title}>{TITLE_MAP[routeName] || 'Aureon'}</div>
                    <div className={s.subtitle}>{SUBTITLE_MAP[routeName]}</div>
                </div>

                <div className={s.searchWrap}>
                    <div className={s.searchBar}>
                        <span className={s.searchIcon}>{I.search}</span>
                        <input
                            readOnly
                            aria-label="Search all assets"
                            onClick={() => setPaletteOpen(true)}
                            onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") setPaletteOpen(true); }}
                            placeholder="Search assets and app actions…"
                            className={s.searchInput}
                            aria-haspopup="dialog"
                            aria-expanded={paletteOpen}
                        />
                        <span className={s.searchKbd}>⌘K</span>
                    </div>
                </div>

                <div className={s.actions}>
                    <Link to="/notifications" aria-label={`Notifications${unreadCount ? ` (${unreadCount} unread)` : ''}`} className="du3-cta ghost" style={{display:'inline-flex',alignItems:'center',gap:5,textDecoration:'none'}}>{I.bell}{unreadCount > 0 && <span>{unreadCount}</span>}</Link>
                    <GlobalJobsPill/>
                    {screenForRunMenu && <RunMenu screen={screenForRunMenu} ticker={ticker}/>}
                    <CurrencyMenu/>
                    <span className={s.divider}/>
                    <div className={s.marketStatus}>
                        <span className={`${s.marketDot} ${marketOpen ? s.marketDotOpen : s.marketDotClosed}`}/>
                        {marketOpen ? `NSE open · ${istTime} IST` : `NSE closed · ${istTime} IST`}
                    </div>
                </div>
            </header>

            {paletteOpen && <CommandPalette onClose={() => setPaletteOpen(false)}/>}
        </>
    );
};
