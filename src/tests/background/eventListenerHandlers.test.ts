import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Runtime } from 'webextension-polyfill';
import type { RequestPayload } from '@/lib/background/eventListenerHandlers';
import { ProfileData } from '@/lib/background/contracts';
import { Contracts } from '@/lib/profiles';

const sendMessage = vi.fn();

// The global setup mocks webextension-polyfill without `tabs`, and a file-level
// vi.mock does not override it, so the handlers are re-imported against this mock.
const loadHandlers = async () => {
    vi.resetModules();
    vi.doMock('webextension-polyfill', () => ({
        runtime: { sendMessage: vi.fn() },
        tabs: { sendMessage, get: vi.fn(), onUpdated: { addListener: vi.fn() } },
        windows: { create: vi.fn(), update: vi.fn(), onRemoved: { addListener: vi.fn() } },
    }));

    const { longLivedConnectionHandlers } = await import('@/lib/background/eventListenerHandlers');

    return longLivedConnectionHandlers;
};

const TRUSTED_DOMAIN = 'https://trusted-dapp.example';
const ATTACKER_ORIGIN = 'https://attacker.example';

const wallet = {
    id: () => 'wallet-1',
    isPrimary: () => true,
    address: () => 'ADDRESS',
};

const profile = {
    settings: () => ({
        get: (key: string) =>
            key === ProfileData.Sessions
                ? {
                      'session-1': {
                          id: 'session-1',
                          domain: TRUSTED_DOMAIN,
                          walletId: 'wallet-1',
                      },
                  }
                : undefined,
    }),
    wallets: () => ({
        count: () => 1,
        values: () => [wallet],
        findById: () => wallet,
    }),
} as unknown as Contracts.IProfile;

const makePayload = (origin: string): RequestPayload<object> => ({
    type: 'GET_ADDRESS',
    data: { domain: TRUSTED_DOMAIN },
    sender: { origin, tabId: 1, port: {} as Runtime.Port },
});

describe('longLivedConnectionHandlers', () => {
    beforeEach(() => {
        sendMessage.mockClear();
    });

    it('ignores a domain spoofed in the page payload', async () => {
        const handlers = await loadHandlers();

        await handlers.GET_ADDRESS(makePayload(ATTACKER_ORIGIN), profile, false);

        expect(sendMessage).toHaveBeenCalledWith(1, {
            type: 'GET_ADDRESS_REJECT',
            data: {
                status: 'failed',
                domain: ATTACKER_ORIGIN,
                message: 'Your domain is not connected!',
                tabId: 1,
            },
        });
    });

    it('resolves for the connected origin', async () => {
        const handlers = await loadHandlers();

        await handlers.GET_ADDRESS(makePayload(TRUSTED_DOMAIN), profile, false);

        expect(sendMessage).toHaveBeenCalledWith(1, {
            type: 'GET_ADDRESS_RESOLVE',
            data: {
                status: 'success',
                address: 'ADDRESS',
                domain: TRUSTED_DOMAIN,
                tabId: 1,
            },
        });
    });
});
