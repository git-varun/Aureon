import React, {useRef, useState} from 'react';
import {ModalShell} from '../ds';

/** Confirmation stays open on failure and cannot be submitted twice. */
export default function ConfirmActionDialog({title, children, confirmLabel='Confirm', cancelLabel='Cancel', danger=false, onConfirm, onClose}) {
    const [busy,setBusy]=useState(false);
    const [error,setError]=useState('');
    const pending=useRef(false);
    const close=()=>{if(!pending.current)onClose();};
    const confirm=async()=>{
        if(pending.current)return;
        pending.current=true;setBusy(true);setError('');
        try {await onConfirm();onClose();}
        catch(e){setError(e.message || 'The action could not be completed. Try again.');}
        finally {pending.current=false;setBusy(false);}
    };
    return <ModalShell open title={title} onClose={close} width="460px" busy={busy} footer={<div style={{display:'flex',justifyContent:'flex-end',gap:10,flexWrap:'wrap'}}>
        <button data-initial-focus className="du3-cta ghost" disabled={busy} onClick={close}>{cancelLabel}</button>
        <button className="du3-cta primary" disabled={busy} onClick={confirm} style={danger?{background:'var(--crimson-500)',color:'var(--ink-00)'}:undefined}>{busy?'Working…':confirmLabel}</button>
    </div>}>
        <div style={{fontSize:13,lineHeight:1.65,color:'var(--ink-20)'}}>{children}</div>
        {error&&<p role="alert" style={{color:'var(--crimson-500)',lineHeight:1.6}}>{error} Your selection is kept. You can retry or cancel.</p>}
    </ModalShell>;
}
