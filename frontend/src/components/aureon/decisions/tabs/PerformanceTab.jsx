import React from 'react';
import {useQuery} from '@tanstack/react-query';
import {apiService} from '@/api/apiService';
export default function PerformanceTab() {
  const q = useQuery({queryKey: ['ai-usage'], queryFn: apiService.getAIUsage});
  if (q.isPending) return <p>Loading AI activity…</p>;
  if (q.error) return <div role="alert">{q.error.message}<button onClick={() => q.refetch()}>Retry</button></div>;
  const d = q.data;
  return <section className="layer-1" style={{padding:24}}><h2>AI Usage</h2><p>Recorded generations: {d.total_generations ?? '—'} · Tokens: {d.total_tokens ?? 'Not reported'}</p><p>Operational usage across all portfolios. This measures recorded requests, not investment accuracy or all failed attempts.</p>
    {!d.by_model?.length ? <p>No AI generations recorded. Run an asset analysis or portfolio briefing first.</p> : <table style={{width:'100%',textAlign:'left'}}><thead><tr><th>Provider / model</th><th>Requests</th><th>Tokens</th><th>Average latency</th></tr></thead><tbody>{d.by_model.map(m => <tr key={`${m.provider}-${m.model}`}><td>{m.provider} / {m.model}</td><td>{m.generation_count}</td><td>{m.total_tokens ?? '—'}</td><td>{m.avg_latency_ms == null ? '—' : `${(m.avg_latency_ms/1000).toFixed(1)}s`}</td></tr>)}</tbody></table>}
  </section>;
}
