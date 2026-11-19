import React, {useCallback, useEffect, useState} from 'react';
import ConfirmActionDialog from '@/components/aureon/shared/ConfirmActionDialog';

export function useConfirmClose({dirty,busy=false,onClose}) {
    const [confirm,setConfirm]=useState(false);
    const requestClose=useCallback(()=>{
        if(busy)return;
        if(dirty)setConfirm(true);else onClose();
    },[busy,dirty,onClose]);
    useEffect(()=>{
        if(!dirty)return;
        const warn=event=>{event.preventDefault();event.returnValue='';};
        window.addEventListener('beforeunload',warn);
        return()=>window.removeEventListener('beforeunload',warn);
    },[dirty]);
    const discardDialog=confirm?<ConfirmActionDialog title="Discard unsaved changes?" confirmLabel="Discard changes" cancelLabel="Keep editing" danger onClose={()=>setConfirm(false)} onConfirm={onClose}>Your unsaved changes will be lost. Saved records will stay unchanged.</ConfirmActionDialog>:null;
    return {requestClose,discardDialog};
}
