import { Runtime, runtime, tabs, windows } from 'webextension-polyfill';
import {
    assertHasProfile,
    assertHasWallet,
    assertIsConnected,
    assertIsNotConnected,
    assertIsUnlocked,
    getActiveSession,
} from './assertions';
import constants from '@/constants';
import { Contracts } from '@/lib/profiles';
import { WalletNetwork } from '@/lib/store/wallet';
import { openSidepanel } from '@/lib/background/sidepanel';

export type EventPayload<T> = {
    type: keyof typeof longLivedConnectionHandlers;
    data: T & DefaultPayload;
};

type DefaultPayload = {
    domain: string;
    tabId: number;
    port: Runtime.Port;
    windowId?: number;
    network: WalletNetwork;
};

export type RequestSender = {
    origin: string;
    favicon?: string;
    tabId: number;
    windowId?: number;
    port: Runtime.Port;
};

export type RequestPayload<T> = {
    type: keyof typeof longLivedConnectionHandlers;
    data: T;
    sender: RequestSender;
};

let extensionWindowId: number | null = null;

let pendingSidepanelCallback: ((id?: number, sidepanelWasOpen?: boolean) => void) | null = null;

let pendingPopupCallback: (() => void) | null = null;

// Cached in memory so createExtensionWindow can check without an await,
// keeping the user-gesture context alive for chrome.sidePanel.open().
let sidepanelEnabled = false;

export const setSidepanelEnabled = (enabled: boolean): void => {
    sidepanelEnabled = enabled;
};

export const executePendingSidepanelCallback = (sidepanelWasOpen: boolean): void => {
    if (!pendingSidepanelCallback) {
        return;
    }

    const callback = pendingSidepanelCallback;
    pendingSidepanelCallback = null;

    callback(undefined, sidepanelWasOpen);
};

export const executePendingPopupCallback = (): void => {
    if (!pendingPopupCallback) {
        return;
    }

    const callback = pendingPopupCallback;
    pendingPopupCallback = null;

    callback();
};

const createExtensionWindow = async (
    tabId: number,
    windowId: number | undefined,
    onWindowReady: (id?: number, sidepanelWasOpen?: boolean) => void,
) => {
    if (sidepanelEnabled) {
        pendingSidepanelCallback = onWindowReady;

        // Open the side panel in the triggering window. chrome.sidePanel.open()
        // is called before any other await so the user-gesture context from the
        // content-script message is still active (Chrome 116+).
        if (windowId !== undefined) {
            await openSidepanel(windowId);
        }

        // Also notify an already-open panel so it re-processes without remounting.
        runtime.sendMessage({ type: 'SIDEPANEL_CHECK_PENDING' }).catch(() => {});

        return; // Never fall back to popup when side panel mode is enabled
    }

    // Check if a window is already open
    if (extensionWindowId !== null) {
        await windows.update(extensionWindowId, { focused: true });

        return;
    }

    const POPUP_WIDTH = 370;

    let left: number;
    let top: number;

    try {
        const lastFocused = await windows.getLastFocused();

        // Position window in top right corner of lastFocused window.
        top = lastFocused.top ?? 0;
        left = Math.max((lastFocused.left ?? 0) + ((lastFocused.width ?? 0) - POPUP_WIDTH), 0);
    } catch (_) {
        // The following properties are more than likely 0, due to being
        // opened from the background chrome process for the extension that
        // has no physical dimensions
        const { screenX, screenY, outerWidth } = window;

        top = Math.max(screenY, 0);
        left = Math.max(screenX + (outerWidth - POPUP_WIDTH), 0);
    }

    const newTab = await windows.create({
        url: `/${constants.POPUP_PAGE}`,
        type: 'popup',
        width: POPUP_WIDTH,
        height: 642,
        left,
        top,
    });

    if (!newTab || !newTab.id) return;

    // Store the window ID in the global variable
    extensionWindowId = newTab.id;

    const onUpdatedListener = async (id: number) => {
        const tab = await tabs.get(id);
        if (extensionWindowId !== tab.windowId || tab.status === 'loading') return;

        const capturedWindowId = extensionWindowId;
        pendingPopupCallback = () => onWindowReady(capturedWindowId ?? undefined);

        tabs.onUpdated.removeListener(onUpdatedListener);
    };

    tabs.onUpdated.addListener(onUpdatedListener);

    windows.onRemoved.addListener((removedWindowId) => {
        if (removedWindowId === extensionWindowId) {
            tabs.onUpdated.removeListener(onUpdatedListener);
            extensionWindowId = null; // Reset the global variable when the window is closed
        }
    });
};

const toUiData = <T>(payload: RequestPayload<T>) => ({
    ...payload.data,
    session: undefined,
    domain: payload.sender.origin,
    favicon: payload.sender.favicon,
    tabId: payload.sender.tabId,
    windowId: payload.sender.windowId,
});

const sendUiRequest = <T>(payload: RequestPayload<T>, extra: object = {}) =>
    createExtensionWindow(payload.sender.tabId, payload.sender.windowId, (id, sidepanelWasOpen) => {
        runtime.sendMessage({
            type: `${payload.type}_UI`,
            data: { ...toUiData(payload), ...extra, windowId: id, sidepanelWasOpen },
        });
    });

const resolve = <T>(payload: RequestPayload<T>, data: object) =>
    tabs.sendMessage(payload.sender.tabId, {
        type: `${payload.type}_RESOLVE`,
        data: {
            status: 'success',
            ...data,
            domain: payload.sender.origin,
            tabId: payload.sender.tabId,
        },
    });

const reject = <T>(payload: RequestPayload<T>, error: unknown) =>
    tabs.sendMessage(payload.sender.tabId, {
        type: `${payload.type}_REJECT`,
        data: {
            status: 'failed',
            domain: payload.sender.origin,
            message: error instanceof Error ? error.message : String(error),
            tabId: payload.sender.tabId,
        },
    });

export type ConnectData = {
    favicon: string;
};

export type SignMessageData = {
    type: 'signature';
    message: string;
};

export type SignTransactionData = {
    type: 'transfer';
    amount: number;
    fee?: number;
    receiverAddress: string;
};

export type SignVoteData = {
    type: 'vote' | 'unvote';
    amount: number;
    fee?: number;
    receiverAddress: string;
};

const handleOnConnect = async (
    payload: RequestPayload<ConnectData>,
    profile: Contracts.IProfile | null,
    isLocked: boolean,
) => {
    try {
        if (profile?.wallets().count() === 0) {
            void sendUiRequest(payload);

            throw new Error('No profile found. Please connect your wallet and try again.');
        }

        assertHasWallet(profile);

        if (!isLocked) {
            assertIsConnected({ domain: payload.sender.origin, profile });
        }

        void sendUiRequest(payload);
    } catch (error) {
        void reject(payload, error);
    }
};

const handleIsConnected = async (
    payload: RequestPayload<object>,
    profile: Contracts.IProfile | null,
    isLocked: boolean,
) => {
    try {
        assertIsUnlocked(isLocked);
        assertHasWallet(profile);

        void resolve(payload, {
            isConnected: !!getActiveSession({ domain: payload.sender.origin, profile }),
        });
    } catch (error) {
        void reject(payload, error);
    }
};

const handleDisconnect = async (
    payload: RequestPayload<object>,
    profile: Contracts.IProfile | null,
) => {
    try {
        assertHasWallet(profile);
        assertIsNotConnected({ domain: payload.sender.origin, profile });

        await sendUiRequest(payload);
    } catch (error) {
        void reject(payload, error);
    }
};

const handleGetAddress = async (
    payload: RequestPayload<object>,
    profile: Contracts.IProfile | null,
    isLocked: boolean,
) => {
    try {
        assertIsUnlocked(isLocked);
        assertHasWallet(profile);

        const activeSession = assertIsNotConnected({ domain: payload.sender.origin, profile });

        assertHasProfile(profile);

        const wallet = profile?.wallets().findById(activeSession.walletId);

        void resolve(payload, {
            address: wallet?.address(),
        });
    } catch (error) {
        void reject(payload, error);
    }
};

const handleGetNetwork = async (
    payload: RequestPayload<object>,
    profile: Contracts.IProfile | null,
    isLocked: boolean,
) => {
    try {
        assertIsUnlocked(isLocked);
        assertHasWallet(profile);

        const activeSession = assertIsNotConnected({ domain: payload.sender.origin, profile });

        assertHasProfile(profile);

        const wallet = profile?.wallets().findById(activeSession.walletId);

        void resolve(payload, {
            network: wallet?.network().name(),
        });
    } catch (error) {
        void reject(payload, error);
    }
};

const handleGetBalance = async (
    payload: RequestPayload<object>,
    profile: Contracts.IProfile | null,
    isLocked: boolean,
) => {
    try {
        assertIsUnlocked(isLocked);
        assertHasWallet(profile);

        const activeSession = assertIsNotConnected({ domain: payload.sender.origin, profile });

        const wallet = profile?.wallets().findById(activeSession.walletId);

        void resolve(payload, {
            balance: wallet?.balance().toFixed(),
        });
    } catch (error) {
        void reject(payload, error);
    }
};

const handleSignMessage = async (
    payload: RequestPayload<SignMessageData>,
    profile: Contracts.IProfile | null,
) => {
    try {
        assertHasWallet(profile);

        const activeSession = assertIsNotConnected({ domain: payload.sender.origin, profile });

        assertHasProfile(profile);

        const wallet = profile?.wallets().findById(activeSession.walletId);

        await sendUiRequest(payload, { session: { ...activeSession, wallet } });
    } catch (error) {
        void reject(payload, error);
    }
};

const handleSignTransaction = async (
    payload: RequestPayload<SignTransactionData>,
    profile: Contracts.IProfile | null,
) => {
    try {
        assertHasWallet(profile);

        const activeSession = assertIsNotConnected({ domain: payload.sender.origin, profile });

        assertHasProfile(profile);

        const wallet = profile?.wallets().findById(activeSession.walletId);

        await sendUiRequest(payload, { session: { ...activeSession, wallet } });
    } catch (error) {
        void reject(payload, error);
    }
};

const handleSignVote = async (
    payload: RequestPayload<SignVoteData>,
    profile: Contracts.IProfile | null,
) => {
    try {
        assertHasWallet(profile);

        const activeSession = assertIsNotConnected({ domain: payload.sender.origin, profile });

        assertHasProfile(profile);

        const wallet = profile?.wallets().findById(activeSession.walletId);

        await sendUiRequest(payload, { session: { ...activeSession, wallet } });
    } catch (error) {
        void reject(payload, error);
    }
};

export const longLivedConnectionHandlers = {
    CONNECT: handleOnConnect,
    IS_CONNECTED: handleIsConnected,
    DISCONNECT: handleDisconnect,
    GET_ADDRESS: handleGetAddress,
    GET_BALANCE: handleGetBalance,
    GET_NETWORK: handleGetNetwork,
    SIGN_MESSAGE: handleSignMessage,
    SIGN_TRANSACTION: handleSignTransaction,
    SIGN_VOTE: handleSignVote,
};
