import {useQueryClient} from '@tanstack/react-query';
import {EmptyState,ErrorState} from '@/components/aureon/ds';
/* Aureon — Assets index (grouped by class). */
import React, {useMemo} from 'react';
import {useNavigate} from 'react-router-dom';
import {useApp} from '@/components/aureon/store';
import {Sparkline, Eyebrow, TierChip, MiniBar} from '@/components/aureon/ui';
import {valueOf, valueOfBase, plOf, plPctOf} from '@/components/aureon/utils';
import {useAureonData} from '@/hooks/useAureonData';
import {useFmtMoney} from '@/hooks/useFmtMoney';
import {useV4} from '@/contexts/V4Context';

export default function AssetsIndex() {
    const navigate = useNavigate();
    const fmt = useFmtMoney();
    const queryClient=useQueryClient();
    const {fxRates} = useV4();
    const {allRecs, active} = useApp();
    const {loading,error,holdings, classLabel, classTarget, classTargetsUsingDefaults, netWorth, allocByClass} = useAureonData();

    const grouped = useMemo(() => {
        const g = {};
        holdings.forEach(h => {
            (g[h.class] = g[h.class] || []).push(h);
        });
        return g;
    }, [holdings]);

    const recsByAsset = useMemo(() => {
        const m = {};
        allRecs.filter(r => active.some(item => item.id === r.id)).forEach(r => {
            if (r.scope?.kind === 'asset') m[r.scope.ref] = r;
        });
        return m;
    }, [allRecs, active]);

    const order = ['stocks', 'crypto', 'funds', 'bonds', 'real_estate', 'retirement', 'insurance'];

    if(loading)return <p role="status">Loading held assets…</p>;
    if(error)return <ErrorState title="Could not load held assets" body={error.message} actions={<button className="du3-cta" onClick={()=>queryClient.invalidateQueries()}>Retry held assets</button>}/>;
    if(!holdings.length)return <EmptyState title="No held assets yet" body="Import your holdings or record a transaction. The market catalog is available for research before you invest." actions={<><button className="du3-cta primary" onClick={()=>navigate('/settings#import-data')}>Import holdings</button><button className="du3-cta ghost" onClick={()=>navigate('/markets')}>Explore markets</button></>}/>;
    return (
        <>
            <h1>Held assets</h1>
            <div style={{padding: '8px 0 18px', borderBottom: '1px solid rgba(255,255,255,0.05)', marginBottom: 18}}>
                <Eyebrow>Asset classes</Eyebrow>
                <div style={{
                    fontFamily: 'var(--font-heading)',
                    fontSize: 24,
                    fontWeight: 600,
                    color: 'var(--ink-00)',
                    letterSpacing: '-0.015em',
                    marginTop: 6
                }}>
                    {Object.keys(grouped).length} classes · {fmt(netWorth, 'INR', {dp: 0})} under management
                </div>
                <div style={{fontSize: 12, color: 'var(--ink-30)', marginTop: 6, maxWidth: 680}}>
                    Active assets receive real-time signals and recommendations. Semi-active receive low-frequency
                    recommendations. Passive (real estate, retirement, insurance) are tracked for net worth and
                    allocation only.
                </div>
            </div>

            {[...new Set([...order,...Object.keys(grouped)])].map(cls => {
                const items = grouped[cls] || [];
                if (!items.length) return null;
                const value = items.reduce((s, h) => s + valueOfBase(h, fxRates), 0);
                const tier = items[0].tier;
                return (
                    <section key={cls} style={{marginBottom: 24}}>
                        <div style={{
                            display: 'flex',
                            alignItems: 'baseline',
                            justifyContent: 'space-between',
                            marginBottom: 10
                        }}>
                            <div style={{display: 'flex', alignItems: 'baseline', gap: 14}}>
                                <h3 style={{
                                    margin: 0,
                                    fontFamily: 'var(--font-heading)',
                                    fontSize: 18,
                                    fontWeight: 600,
                                    color: 'var(--ink-00)',
                                    letterSpacing: '-0.01em'
                                }}>{classLabel[cls] || cls.replaceAll('_',' ')}</h3>
                                <TierChip tier={tier}/>
                                <span style={{fontFamily: 'var(--font-mono)', fontSize: 12, color: 'var(--ink-30)'}}>
                  {fmt(value, 'INR', {dp: 0})} · {netWorth > 0 ? ((value / netWorth) * 100).toFixed(1) : '0.0'}% · {classTarget[cls] == null ? 'Target unavailable' : `${classTargetsUsingDefaults ? 'Suggested' : 'Target'} ${(classTarget[cls] * 100).toFixed(0)}%`}
                </span>
                            </div>
                            <div style={{display: 'flex', alignItems: 'center', gap: 14}}>
                                <div style={{width: 120}}>
                                    <MiniBar value={(allocByClass[cls] || 0)} target={classTarget[cls]} max={0.5}/>
                                </div>
                                <span style={{
                                    fontFamily: 'var(--font-mono)',
                                    fontSize: 11,
                                    color: 'var(--ink-40)'
                                }}>{items.length} {items.length === 1 ? 'holding' : 'holdings'}</span>
                            </div>
                        </div>
                        <div style={{
                            display: 'grid',
                            gridTemplateColumns: 'repeat(auto-fill, minmax(240px, 1fr))',
                            gap: 10
                        }}>
                            {items.map(h => (
                                <button key={h.id || h.ticker} onClick={() => navigate('/assets/' + h.ticker)} style={{
                                    textAlign: 'left',
                                    cursor: 'pointer',
                                    padding: '12px 14px',
                                    borderRadius: 10,
                                    background: 'rgba(255,255,255,0.025)',
                                    border: '1px solid rgba(255,255,255,0.06)',
                                    color: 'inherit',
                                }}>
                                    <div style={{
                                        display: 'flex',
                                        alignItems: 'center',
                                        justifyContent: 'space-between',
                                        marginBottom: 8
                                    }}>
                                        <span style={{
                                            fontFamily: 'var(--font-mono)',
                                            fontSize: 13,
                                            fontWeight: 600,
                                            color: 'var(--ink-00)',
                                            letterSpacing: '0.04em'
                                        }}>{h.name || h.ticker}</span>
                                        {recsByAsset[h.ticker] && (
                                            <span style={{
                                                fontSize: 9.5,
                                                padding: '2px 6px',
                                                borderRadius: 999,
                                                letterSpacing: '0.10em',
                                                textTransform: 'uppercase',
                                                fontWeight: 600,
                                                background: 'rgba(201,168,106,0.14)',
                                                color: 'var(--aurum-100)'
                                            }}>Rec</span>
                                        )}
                                    </div>
                                    <div style={{
                                        fontSize: 11.5,
                                        color: 'var(--ink-30)',
                                        marginBottom: 10,
                                        whiteSpace: 'nowrap',
                                        overflow: 'hidden',
                                        textOverflow: 'ellipsis'
                                    }}>{h.ticker}</div>
                                    <div style={{
                                        display: 'flex',
                                        alignItems: 'flex-end',
                                        justifyContent: 'space-between',
                                        gap: 8
                                    }}>
                                        <div>
                                            <div style={{
                                                fontFamily: 'var(--font-mono)',
                                                fontSize: 16,
                                                color: 'var(--ink-00)',
                                                fontWeight: 500
                                            }}>{fmt(valueOf(h), h.currency || 'USD', {dp: 0})}</div>
                                            <div style={{
                                                fontFamily: 'var(--font-mono)',
                                                fontSize: 11,
                                                color: plOf(h) >= 0 ? 'var(--sage-500)' : 'var(--crimson-500)'
                                            }}>
                                                {h.price != null && h.cost > 0 && !['statement','cost_basis','imported','unavailable','epf_estimated'].includes(h.priceSource) ? <>{plOf(h) >= 0 ? '+' : '−'}{(Math.abs(plPctOf(h)) * 100).toFixed(1)}% all-time</> : 'Return unavailable'}
                                            </div>
                                        </div>
                                        {h.tier !== 'passive' && h.spark?.length > 1 &&
                                            <Sparkline data={h.spark} w={70}
                                                       h={22}/>}
                                    </div>
                                </button>
                            ))}
                        </div>
                    </section>
                );
            })}
            <div style={{height: 24}}/>
        </>
    );
}
