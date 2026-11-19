import React, { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useApp } from '../store';
import { useAureonData } from '@/hooks/useAureonData';
import { Sk, SectionHead } from '../ui';
import s from './Dashboard.module.css';

export function SupportingStrip({ onNavigate }) {
  const { notifications, active, hydrated } = useApp();
  const unread = (notifications || []).filter(n => !n.read).length;
  const { signals, loading } = useAureonData();
  const [refreshing, setRefreshing] = useState(false);
  const qc = useQueryClient();

  const status = (loading || !hydrated) ? 'loading' : 'ready';

  const handleRefresh = () => {
    setRefreshing(true);
    qc.invalidateQueries().finally(() => setRefreshing(false));
  };

  const sigCount = status === 'loading' ? null : signals.length;
  const sigHigh  = status === 'loading' ? null : signals.filter(s => s.severity === 'high').length;
  const recCount = status === 'loading' ? null : active.length;

  const cards = [
    { k: 'signals', title: 'Active signals',           n: sigCount,  sub: sigCount == null ? null : sigHigh != null ? `${sigHigh} high severity` : 'signals active',      route: 'decisions?tab=signals'         },
    { k: 'recs',    title: 'Recommendations to review',  n: recCount,  sub: recCount == null ? null : recCount === 0 ? 'No pending reviews' : `${recCount} to act`,              route: 'decisions?tab=recommendations' },
    { k: 'notifs',  title: 'Notifications',            n: unread,    sub: unread === 0 ? 'All read' : `${unread} unread`,                                                 route: 'notifications'                 },
  ];

  const navigate = (route) => {
    if (refreshing) return;
    if (onNavigate) onNavigate(route);
  };

  return (
    <div style={{ marginBottom: 16 }}>
      <SectionHead
        title="Research activity"
        action={
          <button onClick={handleRefresh} disabled={refreshing} className="du3-cta ghost" style={{ height: 26, fontSize: 11.5, padding: '0 10px' }}>
            {refreshing ? 'Refreshing…' : 'Refresh'}
          </button>
        }
      />
      <div className={s.activityGrid}>
        {cards.map(c => (
          <button key={c.k}
            onClick={() => navigate(c.route)}
            className={s.activityItem} disabled={refreshing}
          >
            <span className={s.activityLabel}>{c.title}</span>
            {(refreshing || status === 'loading') ? (
              <div style={{ marginTop: 8 }}>
                <Sk h={28} w={44} />
                <div style={{ marginTop: 6 }}><Sk h={11} w={90} /></div>
              </div>
            ) : (
              <>
                <span className={s.activityValue}>
                  {c.n != null ? c.n : '—'}
                </span>
                {c.sub != null && <div style={{ fontSize: 11.5, color: 'var(--ink-30)', marginTop: 3 }}>{c.sub}</div>}
              </>
            )}
          </button>
        ))}
      </div>
    </div>
  );
}
