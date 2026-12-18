import { ProfileData, SessionEntries } from './contracts';
import { Contracts } from '@/lib/profiles';

export const assertIsUnlocked = (locked: boolean) => {
    if (locked) {
        throw new Error('Extension is locked, please unlock!');
    }
};

export const assertHasWallet = (profile: Contracts.IProfile | null) => {
    assertHasProfile(profile);

    if (profile!.wallets().count() === 0) {
        throw new Error('There is no available wallet to connect!');
    }
};

export const getActiveSession = ({
    domain,
    profile,
}: {
    domain: string;
    profile: Contracts.IProfile | null;
}) => {
    if (!profile) {
        return false;
    }

    const sessions = profile.settings().get(ProfileData.Sessions) as SessionEntries;

    if (!sessions) {
        return false;
    }

    const primaryWallet = profile
        .wallets()
        .values()
        .find((wallet) => wallet.isPrimary());

    const session = Object.values(sessions).find((session) => {
        return session.domain === domain && session.walletId === primaryWallet?.id();
    });

    return session === undefined ? false : session;
};

export const assertIsConnected = ({
    domain,
    profile,
}: {
    domain: string;
    profile: Contracts.IProfile | null;
}) => {
    if (getActiveSession({ domain, profile })) {
        throw new Error('Your domain is already connected!');
    }
};

export const assertIsNotConnected = ({
    domain,
    profile,
}: {
    domain: string;
    profile: Contracts.IProfile | null;
}) => {
    const activeSession = getActiveSession({ domain, profile });

    if (!activeSession) {
        throw new Error('Your domain is not connected!');
    }

    return activeSession;
};

export const assertHasProfile = (profile: Contracts.IProfile | null) => {
    if (!profile) {
        throw new Error('Profile is not initialized!');
    }
};
