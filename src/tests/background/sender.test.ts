import { describe, expect, it } from 'vitest';
import { Runtime } from 'webextension-polyfill';
import { getRequestSender, getSenderOrigin } from '@/lib/background/sender';

const makePort = (sender: Record<string, unknown>): Runtime.Port =>
    ({ name: 'ark-content-script', sender }) as unknown as Runtime.Port;

describe('getSenderOrigin', () => {
    it('uses the sender origin', () => {
        expect(getSenderOrigin({ origin: 'https://dapp.example' } as Runtime.MessageSender)).toBe(
            'https://dapp.example',
        );
    });

    it('falls back to the sender url origin', () => {
        expect(getSenderOrigin({ url: 'https://dapp.example/path?q=1' })).toBe(
            'https://dapp.example',
        );
    });

    it('rejects non-https senders', () => {
        expect(getSenderOrigin({ url: 'http://dapp.example' })).toBeNull();
    });

    it('rejects a missing sender', () => {
        expect(getSenderOrigin(undefined)).toBeNull();
        expect(getSenderOrigin({})).toBeNull();
    });

    it('rejects an invalid url', () => {
        expect(getSenderOrigin({ url: 'ARK Connect' })).toBeNull();
    });
});

describe('getRequestSender', () => {
    it('builds the sender from the port', () => {
        const port = makePort({
            url: 'https://dapp.example/page',
            tab: { id: 7, windowId: 3, favIconUrl: 'https://dapp.example/favicon.ico' },
        });

        expect(getRequestSender(port, 'https://evil.example/logo.png')).toEqual({
            origin: 'https://dapp.example',
            favicon: 'https://dapp.example/favicon.ico',
            tabId: 7,
            windowId: 3,
            port,
        });
    });

    it('falls back to the page favicon when the tab has none', () => {
        const port = makePort({ url: 'https://dapp.example', tab: { id: 7 } });

        expect(getRequestSender(port, 'https://dapp.example/logo.png')?.favicon).toBe(
            'https://dapp.example/logo.png',
        );
    });

    it('falls back to the page favicon when the tab favicon is empty', () => {
        const port = makePort({ url: 'https://dapp.example', tab: { id: 7, favIconUrl: '' } });

        expect(getRequestSender(port, 'https://dapp.example/logo.png')?.favicon).toBe(
            'https://dapp.example/logo.png',
        );
    });

    it('returns null without a tab', () => {
        expect(getRequestSender(makePort({ url: 'https://dapp.example' }))).toBeNull();
    });

    it('returns null for a non-https page', () => {
        expect(
            getRequestSender(makePort({ url: 'http://dapp.example', tab: { id: 7 } })),
        ).toBeNull();
    });
});
