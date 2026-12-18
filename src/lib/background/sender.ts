import { Runtime } from 'webextension-polyfill';
import { RequestSender } from './eventListenerHandlers';

export const getSenderOrigin = (sender: Runtime.MessageSender | undefined): string | null => {
    // `origin` is set by Chromium but missing from the polyfill's types.
    const source = (sender as { origin?: string } | undefined)?.origin ?? sender?.url;

    if (!source) {
        return null;
    }

    try {
        const url = new URL(source);

        return url.protocol === 'https:' ? url.origin : null;
    } catch {
        return null;
    }
};

export const getRequestSender = (
    port: Runtime.Port,
    pageFavicon?: unknown,
): RequestSender | null => {
    const origin = getSenderOrigin(port.sender);
    const tabId = port.sender?.tab?.id;

    if (!origin || tabId === undefined) {
        return null;
    }

    return {
        origin,
        favicon:
            port.sender?.tab?.favIconUrl ||
            (typeof pageFavicon === 'string' ? pageFavicon : undefined),
        tabId,
        windowId: port.sender?.tab?.windowId,
        port,
    };
};
