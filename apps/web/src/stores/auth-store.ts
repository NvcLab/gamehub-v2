import { create } from 'zustand';
import {
  type AuthAdapter,
  type AuthMode,
  type AuthUser,
  createAuthAdapter,
  type GuestIdentity,
  getOrCreateGuestIdentity,
  type LogoutOptions,
} from '@/lib/auth-adapter';

export type AuthStatus =
  'idle' | 'initializing' | 'authenticating' | 'authenticated' | 'guest' | 'error';

export interface AuthState {
  readonly mode: AuthMode;
  readonly status: AuthStatus;
  readonly accessToken: string | null;
  readonly user: AuthUser | null;
  readonly guest: GuestIdentity;
  readonly error: string | null;
  readonly initialized: boolean;
  initialize: (adapterOverride?: AuthAdapter) => Promise<void>;
  login: (returnTo?: string) => Promise<string>;
  loginWithOidc: (returnTo?: string) => Promise<string>;
  handleOidcCallback: (search: string) => Promise<string>;
  refreshSession: () => Promise<string | null>;
  logout: (options?: LogoutOptions) => Promise<void>;
  setGuestDisplayName: (displayName: string) => void;
  getAccountManagementUrl: () => string;
  resetForTesting: (adapterOverride?: AuthAdapter) => void;
}

let activeAdapter: AuthAdapter | null = null;
let initializeInFlight: Promise<void> | null = null;

function resolveAdapter(override?: AuthAdapter): AuthAdapter {
  if (override) {
    activeAdapter = override;
    return override;
  }
  if (!activeAdapter) {
    activeAdapter = createAuthAdapter();
  }
  return activeAdapter;
}

function getErrorMessage(err: unknown): string {
  return err instanceof Error ? err.message : 'Authentication failed';
}

export const useAuthStore = create<AuthState>()((set, get) => ({
  mode: 'guest',
  status: 'idle',
  accessToken: null,
  user: null,
  guest: getOrCreateGuestIdentity(),
  error: null,
  initialized: false,

  initialize: async (adapterOverride) => {
    if (adapterOverride) {
      activeAdapter = adapterOverride;
      initializeInFlight = null;
    }

    if (get().initialized && !adapterOverride) {
      return;
    }

    if (initializeInFlight) {
      return initializeInFlight;
    }

    const adapter = resolveAdapter(adapterOverride);
    const guest = adapter.getGuestIdentity();

    if (adapter.detectEnvironmentMode() === 'telegram_miniapp') {
      set({
        status: 'initializing',
        guest,
        error: null,
      });

      initializeInFlight = (async () => {
        try {
          const session = await adapter.exchangeTelegramMiniApp();
          set({
            mode: 'telegram_miniapp',
            status: 'authenticated',
            accessToken: session.accessToken,
            user: session.user,
            guest,
            error: null,
            initialized: true,
          });
        } catch (err) {
          set({
            mode: 'guest',
            status: 'error',
            accessToken: null,
            user: null,
            guest,
            error: getErrorMessage(err),
            initialized: true,
          });
        } finally {
          initializeInFlight = null;
        }
      })();

      return initializeInFlight;
    }

    set({
      mode: 'guest',
      status: 'guest',
      accessToken: null,
      user: null,
      guest,
      error: null,
      initialized: true,
    });
  },

  login: (returnTo) => get().loginWithOidc(returnTo),

  loginWithOidc: async (returnTo) => {
    const adapter = resolveAdapter();
    set({ status: 'authenticating', error: null });
    try {
      return await adapter.startOidcLogin({ returnTo });
    } catch (err) {
      set({
        mode: 'guest',
        status: 'error',
        error: getErrorMessage(err),
      });
      throw err;
    }
  },

  handleOidcCallback: async (search) => {
    const adapter = resolveAdapter();
    const guest = adapter.getGuestIdentity();
    set({ status: 'authenticating', error: null });
    try {
      const { session, returnTo } = await adapter.completeOidcCallback(search);
      set({
        mode: 'oidc',
        status: 'authenticated',
        accessToken: session.accessToken,
        user: session.user,
        guest,
        error: null,
        initialized: true,
      });
      return returnTo;
    } catch (err) {
      set({
        mode: 'guest',
        status: 'error',
        accessToken: null,
        user: null,
        guest,
        error: getErrorMessage(err),
        initialized: true,
      });
      throw err;
    }
  },

  refreshSession: async () => {
    const adapter = resolveAdapter();
    try {
      const token = await adapter.refreshAccessToken();
      if (!token) {
        set({
          mode: 'guest',
          status: 'guest',
          accessToken: null,
          user: null,
        });
        return null;
      }

      const session = adapter.getSession();
      set({
        mode: session?.mode ?? get().mode,
        status: 'authenticated',
        accessToken: token,
        user: session?.user ?? get().user,
        error: null,
      });
      return token;
    } catch (err) {
      set({
        mode: 'guest',
        status: 'error',
        accessToken: null,
        user: null,
        error: getErrorMessage(err),
      });
      return null;
    }
  },

  logout: async (options) => {
    const adapter = resolveAdapter();
    const guest = adapter.getGuestIdentity();
    await adapter.logout(options);
    set({
      mode: 'guest',
      status: 'guest',
      accessToken: null,
      user: null,
      guest,
      error: null,
      initialized: true,
    });
  },

  setGuestDisplayName: (displayName) => {
    const adapter = resolveAdapter();
    const guest = adapter.setGuestDisplayName(displayName);
    set({ guest });
  },

  getAccountManagementUrl: () => {
    return resolveAdapter().getAccountManagementUrl();
  },

  resetForTesting: (adapterOverride) => {
    initializeInFlight = null;
    activeAdapter = adapterOverride ?? null;
    const guest = adapterOverride ? adapterOverride.getGuestIdentity() : getOrCreateGuestIdentity();
    set({
      mode: 'guest',
      status: 'idle',
      accessToken: null,
      user: null,
      guest,
      error: null,
      initialized: false,
    });
  },
}));
