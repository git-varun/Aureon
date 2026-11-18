import {createContext, useContext, useEffect} from 'react';
export const ChatContext = createContext(null);
export function useChatContextLabel(type, id, name) {
    const {registerLabel} = useContext(ChatContext);
    useEffect(() => { if (id && name) registerLabel(`${type}:${id}`, name); }, [registerLabel, type, id, name]);
}

export function openResearchChat() { window.dispatchEvent(new Event('aureon:open-chat')); }
