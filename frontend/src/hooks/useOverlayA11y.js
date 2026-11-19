import {useEffect, useRef} from 'react';

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
const overlays = [];
let previousOverflow;

/** Only the top dialog handles Escape/Tab; nested dialogs preserve scroll lock. */
export const useOverlayA11y = (open, onClose, panelRef) => {
    const closeRef = useRef(onClose);
    useEffect(() => { closeRef.current = onClose; }, [onClose]);
    useEffect(() => {
        if (!open) return;
        const panel=panelRef.current;
        const entry = {panelRef, returnFocus: document.activeElement};
        if (!overlays.length) {
            previousOverflow = document.body.style.overflow;
            document.body.style.overflow = 'hidden';
        }
        overlays.push(entry);
        const focusable = () => Array.from(panelRef.current?.querySelectorAll(FOCUSABLE) || [])
            .filter(el => el.getClientRects().length && !el.closest('[hidden],[inert]'));
        (panelRef.current?.querySelector('[data-initial-focus]') || panelRef.current)?.focus();
        const onKey = event => {
            if (overlays.at(-1) !== entry) return;
            if (event.key === 'Escape') {
                event.preventDefault();
                event.stopImmediatePropagation();
                closeRef.current?.();
            }
            if (event.key !== 'Tab') return;
            const items = focusable(), first = items[0], last = items.at(-1);
            if (!items.length) {event.preventDefault(); panelRef.current?.focus(); return;}
            const active = document.activeElement;
            if (!items.includes(active) || (event.shiftKey && active === first) || (!event.shiftKey && active === last)) {
                event.preventDefault();
                (event.shiftKey ? last : first).focus();
            }
        };
        document.addEventListener('keydown', onKey, true);
        return () => {
            document.removeEventListener('keydown', onKey, true);
            const wasTop = overlays.at(-1) === entry;
            const index = overlays.indexOf(entry);
            if (index !== -1) {
                for(const child of overlays.slice(index+1))if(panel?.contains(child.returnFocus))child.returnFocus=entry.returnFocus;
                overlays.splice(index, 1);
            }
            if (!overlays.length) document.body.style.overflow = previousOverflow;
            if (wasTop) {
                const parent = overlays.at(-1)?.panelRef.current;
                const target = entry.returnFocus;
                if (target instanceof HTMLElement && target.isConnected && (!parent || parent.contains(target))) target.focus();
                else parent?.focus();
            }
        };
    }, [open, panelRef]);
};
