import React, { useState, useCallback, useEffect } from 'react';
import { useCardData } from '@/hooks/useCardData';
import { apiService } from '@/api/apiService';
import { usePortfolio } from '@/contexts/PortfolioContext';
import { Sk, Cerr } from '@/components/aureon/ui';
import { EmptyState } from '@/components/aureon/ds.jsx';

const RANGES = [['1W',7],['1M',30],['3M',90],['6M',180],['1Y',365],['All',1825]];
const METRICS = [
  ['health', 'Health Score', 'investor_health_score', 'var(--sage-500)'],
  ['diversification', 'Diversification', 'diversification_score', 'var(--aurum-500)'],
];

export function PfTrendChart({ refreshTick }) {
  const { activePortfolioId } = usePortfolio();
  const [range, setRange] = useState(90);
  const [metric, setMetric] = useState('health');

  const health = useCardData(
    useCallback(() => apiService.getPortfolioHealthTrend(activePortfolioId, range), [activePortfolioId, range])
  );
  const div = useCardData(
    useCallback(() => apiService.getDiversificationTrend(activePortfolioId, range), [activePortfolioId, range])
  );

  const refetchBoth = () => { health.refetch(); div.refetch(); };
  // eslint-disable-next-line react-hooks/exhaustive-deps -- refetchBoth is recreated every render; only refreshTick should trigger this
  useEffect(() => { if (refreshTick) refetchBoth(); }, [refreshTick]);
  const active = metric === 'health' ? health : div;
  const [, , field, color] = METRICS.find(m => m[0] === metric);

  const rangeBar = (
    <div style={{ display:'flex', gap:2, padding:3, borderRadius:7, background:'rgba(255,255,255,0.04)', border:'1px solid rgba(255,255,255,0.06)' }}>
      {RANGES.map(([lbl,n]) => (
        <button key={lbl} onClick={() => setRange(n)} style={{ padding:'5px 11px', fontSize:11.5, borderRadius:5, border:'none', cursor:'pointer', fontFamily:'var(--font-ui)', background:range===n?'rgba(255,255,255,0.09)':'transparent', color:range===n?'var(--ink-00)':'var(--ink-40)' }}>{lbl}</button>
      ))}
    </div>
  );

  const metricBar = (
    <div style={{ display:'flex', gap:2, padding:3, borderRadius:7, background:'rgba(255,255,255,0.04)', border:'1px solid rgba(255,255,255,0.06)' }}>
      {METRICS.map(([key,label]) => (
        <button key={key} onClick={() => setMetric(key)} style={{ padding:'5px 11px', fontSize:11.5, borderRadius:5, border:'none', cursor:'pointer', fontFamily:'var(--font-ui)', background:metric===key?'rgba(255,255,255,0.09)':'transparent', color:metric===key?'var(--ink-00)':'var(--ink-40)' }}>{label}</button>
      ))}
    </div>
  );

  if (active.status === 'loading') return (
    <div style={{ borderRadius:12, background:'rgba(255,255,255,0.02)', border:'1px solid rgba(255,255,255,0.06)', padding:'16px 20px' }}>
      <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center', marginBottom:12 }}>
        {metricBar}{rangeBar}
      </div>
      <Sk h={190} />
    </div>
  );

  if (active.status === 'error') return (
    <div style={{ borderRadius:12, background:'rgba(255,255,255,0.02)', border:'1px solid rgba(255,255,255,0.06)', padding:'16px 20px' }}>
      <Cerr msg={active.error} retry={active.refetch} />
    </div>
  );

  const points = Array.isArray(active.data) ? active.data : [];
  const observations = points.flatMap((point, i) => Number.isFinite(point[field]) ? [{i, value: point[field]}] : []);
  const gapReason = points.find(p => p.unavailable_reason)?.unavailable_reason;
  if (!observations.length) return (
    <div style={{ borderRadius:12, background:'rgba(255,255,255,0.02)', border:'1px solid rgba(255,255,255,0.06)', padding:'16px 20px' }}>
      <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center', marginBottom:10 }}>
        {metricBar}{rangeBar}
      </div>
      <EmptyState
        title="Not enough history yet"
        body={gapReason || "Dated holdings and prices are required to calculate this trend."}
      />
    </div>
  );

  const w=900, h=190, pad={l:44,r:16,t:10,b:28};
  const vals = observations.map(p => p.value);
  const min=Math.min(...vals), max=Math.max(...vals), rng=max-min||1;
  const x=i=>pad.l+(i/(points.length-1||1))*(w-pad.l-pad.r);
  const y=v=>pad.t+(1-(v-min)/rng)*(h-pad.t-pad.b);
  const d = observations.map(({i, value}, n) =>
    (n && observations[n-1].i === i-1 ? 'L' : 'M') + x(i).toFixed(1) + ' ' + y(value).toFixed(1)).join(' ');
  const c = color;
  const delta = observations.length === points.length && observations.length > 1 ? vals.at(-1) - vals[0] : null;
  const ticks=[min,min+rng*0.5,max];
  const fd=dt=>new Date(dt).toLocaleDateString('en-US',{month:'short',day:'numeric'});
  return (
    <div style={{ borderRadius:12, background:'rgba(255,255,255,0.02)', border:'1px solid rgba(255,255,255,0.06)', padding:'16px 20px 10px' }}>
      <div style={{ display:'flex', alignItems:'center', justifyContent:'space-between', marginBottom:10, gap:10, flexWrap:'wrap' }}>
        <div style={{ display:'flex', alignItems:'center', gap:10 }}>
          {metricBar}
          {delta !== null && <span style={{ fontFamily:'var(--font-mono)', fontSize:13, color:delta>=0?'var(--sage-500)':'var(--crimson-500)', fontWeight:500 }}>{delta>=0?'▲':'▼'} {Math.abs(delta).toFixed(1)}</span>}
          <span style={{ fontSize:11.5, color:'var(--ink-50)' }}>{observations.length} of {points.length} days valued</span>
        </div>
        {rangeBar}
      </div>
      <svg viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" style={{ width:'100%', height:190, display:'block' }}>
        {ticks.map((t,i) => (<g key={i}><line x1={pad.l} x2={w-pad.r} y1={y(t)} y2={y(t)} stroke="rgba(255,255,255,0.04)"/><text x={pad.l-7} y={y(t)+4} textAnchor="end" fontSize="9.5" fontFamily="var(--font-mono)" fill="var(--ink-50)">{t.toFixed(0)}</text></g>))}
        <path d={d} fill="none" stroke={c} strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"/>
        {observations.filter((p,n) => n === observations.length-1 || (observations[n-1]?.i !== p.i-1 && observations[n+1]?.i !== p.i+1)).map(p => <circle key={p.i} cx={x(p.i)} cy={y(p.value)} r="3.5" fill={c}/>)}
        {points[0] && <text x={pad.l} y={h-5} fontSize="9.5" fontFamily="var(--font-mono)" fill="var(--ink-50)">{fd(points[0].date)}</text>}
        <text x={w-pad.r} y={h-5} textAnchor="end" fontSize="9.5" fontFamily="var(--font-mono)" fill="var(--ink-50)">{fd(points.at(-1).date)}</text>
      </svg>
      {gapReason && <p className="research-note">{gapReason}</p>}
      {points[0]?.methodology && <p className="research-note">{points[0].methodology}</p>}
    </div>
  );
}
