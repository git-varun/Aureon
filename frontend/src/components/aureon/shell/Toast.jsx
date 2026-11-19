import React from 'react';
import {useApp} from '../store';
import s from './Toast.module.css';

export const Toast = () => {
    const {toast, setToast, undo} = useApp();
    if (!toast) return null;
    const error=toast.tone==='error' || /failed|could not|partially|error/i.test(toast.text || '');
    return (
        <div className={s.toast} role={error?'alert':'status'} aria-live={error?'assertive':'polite'} style={error?{borderColor:'var(--crimson-500)'}:undefined}>
            <span className={s.icon} aria-hidden="true" style={error?{color:'var(--crimson-500)',background:'var(--ink-a06)'}:undefined}>{error?'!':'✓'}</span>
            <span className={s.text}>{toast.text}</span>
            {(toast.undo || toast.undoId != null) && (
                <button onClick={() => {
                    if (toast.undo) toast.undo();
                    else undo(toast.undoId);
                    setToast(null);
                }} className="du3-cta">Undo</button>
            )}
            <button aria-label="Dismiss notification" onClick={() => setToast(null)} className="du3-cta ghost" style={{padding: '0 8px'}}>✕</button>
        </div>
    );
};
