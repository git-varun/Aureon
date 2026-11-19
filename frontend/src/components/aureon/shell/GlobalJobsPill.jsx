import React, {useEffect, useRef, useState} from 'react';
import {useV4} from '../../../contexts/V4Context';
import {I} from './icons.jsx';
import s from './GlobalJobsPill.module.css';

export const GlobalJobsPill = () => {
    const {running} = useV4();
    const [open, setOpen] = useState(false);
    const ref = useRef(null);

    useEffect(() => {
        if (!open) return;
        const onDoc = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
        const onKey=e=>{if(e.key==='Escape'){setOpen(false);ref.current?.querySelector('button')?.focus();}};
        document.addEventListener('keydown',onKey);
        document.addEventListener('mousedown', onDoc);
        return()=>{document.removeEventListener('mousedown',onDoc);document.removeEventListener('keydown',onKey);};
    }, [open]);

    if (running.length === 0) return null;

    return (
        <div ref={ref} style={{position: 'relative'}}>
            <button onClick={() => setOpen(o => !o)} aria-haspopup="true" aria-expanded={open} className={s.pill}>
                <span className={s.spinner}>{I.spinnerSm}</span>
                <span>{running.length} running</span>
            </button>

            {open && (
                <div className={s.dropdown}>
                    <div className={s.dropdownLabel}>Running jobs</div>
                    {running.map(r => (
                        <div key={r.runId} className={s.jobRow}>
                            <div className={s.jobMeta}>
                                <span className={s.jobDot}/>
                                <span className={s.jobName}>
                                    {r.name}
                                    {r.ticker && (
                                        <span style={{fontFamily: 'var(--font-mono)', color: 'var(--ink-40)', marginLeft: 6}}>
                                            · {r.ticker}
                                        </span>
                                    )}
                                </span>
                                <span className={s.jobPct}>Working…</span>
                            </div>
                            <div className={s.jobScreen}>{r.screen}</div>
                        </div>
                    ))}
                </div>
            )}
        </div>
    );
};
