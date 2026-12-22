import type { BootstrapResponse, MeResponse } from '@gamehub/api-client';
import { create } from 'zustand';
import { fetchBootstrap, fetchMe } from '@/lib/api';
import {
  type AuthAdapter,
  type AuthMode,
  type AuthUser,
  createAuthAdapter,
  type GuestIdentity,
  getOrCreateGuestIdentity,
  hasExplicitOidcClientIdOverride,
  type LogoutOptions,
} from '@/lib/auth-adapter';

export type AuthStatus =
  'idle' | 'initializing' | 'authenticating' | 'authenticated' | 'guest' | 'error';

const BOOTSTRAP_TIMEOUT_MS = 2_500;
const ME_SYNC_TIMEOUT_MS = 4_000;

export interface AuthState {
  readonly mode: AuthMode;
  readonly status: AuthStatus;
  readonly accessToken: string | null;
  readonly user: AuthUser | null;
  readonly serverProfile: MeResponse | null;
  readonly bootstrap: BootstrapResponse | null;
  readonly guest: GuestIdentity;
  readonly error: string | null;
  readonly initialized: boolean;
  initialize: (adapterOverride?: AuthAdapter) => Promise<void>;
  syncRuntimeOidcBootstrap: (
    loader?: (signal?: AbortSignal) => Promise<BootstrapResponse>,
  ) => Promise<BootstrapResponse | null>;
  syncServerProfile: (
    loader?: (signal?: AbortSignal, accessTokenOverride?: string | null) => Promise<MeResponse>,
  ) => Promise<MeResponse | null>;
  login: (returnTo?: string) => Promise<string>;
  loginWithOidc: (returnTo?: string) => Promise<string>;
  handleOidcCallback: (search: string) => Promise<string>;
  refreshSession: () => Promise<string | null>;
  logout: (options?: LogoutOptions) => Promise<void>;
  clearError: () => void;
  setGuestDisplayName: (displayName: string) => void;
  getAccountManagementUrl: () => string;
  getAdapterForTesting: () => AuthAdapter;
  resetForTesting: (adapterOverride?: AuthAdapter) => void;
}

let activeAdapter: AuthAdapter | null = null;
let initializeInFlight: Promise<void> | null = null;
let oidcBootstrapInFlight: Promise<BootstrapResponse | null> | null = null;
let oidcBootstrapResolved = false;
let hasCustomAdapterOverride = false;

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

async function runWithTimeout<T>(
  timeoutMs: number,
  task: (signal?: AbortSignal) => Promise<T>,
): Promise<T> {
  if (typeof AbortController === 'undefined') {
    return task(undefined);
  }
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort();
  }, timeoutMs);

  try {
    return await task(controller.signal);
  } finally {
    clearTimeout(timer);
  }
}

export const useAuthStore = create<AuthState>()((set, get) => ({
  mode: 'guest',
  status: 'idle',
  accessToken: null,
  user: null,
  serverProfile: null,
  bootstrap: null,
  guest: getOrCreateGuestIdentity(),
  error: null,
  initialized: false,

  syncRuntimeOidcBootstrap: async (loader) => {
    if (oidcBootstrapResolved && !loader) {
      return get().bootstrap;
    }

    if (oidcBootstrapInFlight && !loader) {
      return oidcBootstrapInFlight;
    }

    const runBootstrap = async (): Promise<BootstrapResponse | null> => {
      try {
        const payload = await runWithTimeout(BOOTSTRAP_TIMEOUT_MS, (signal) =>
          (loader ?? fetchBootstrap)(signal),
        );
        if (!hasExplicitOidcClientIdOverride() && payload.oidc) {
          resolveAdapter().configureOidc?.({
            issuer: payload.oidc.issuer,
            clientId: payload.oidc.client_id,
          });
        }
        oidcBootstrapResolved = true;
        set({ bootstrap: payload });
        return payload;
      } catch {
        return null;
      } finally {
        oidcBootstrapInFlight = null;
      }
    };

    const promise = runBootstrap();
    oidcBootstrapInFlight = promise;
    return promise;
  },

  syncServerProfile: async (loader) => {
    const { mode, accessToken } = get();
    if ((mode !== 'oidc' && mode !== 'telegram_miniapp') || !accessToken) {
      return null;
    }

    try {
      const me = await runWithTimeout(ME_SYNC_TIMEOUT_MS, (signal) =>
        (loader ?? fetchMe)(signal, accessToken),
      );
      if (get().accessToken !== accessToken) {
        return null;
      }
      const currentUser = get().user;
      const nextUser: AuthUser | null = currentUser
        ? {
            ...currentUser,
            username: me.username || currentUser.username,
            displayName: me.display_name || currentUser.displayName,
            avatarUrl: me.avatar_url ?? currentUser.avatarUrl,
            role: me.role,
          }
        : null;
      set({
        serverProfile: me,
        user: nextUser,
      });
      return me;
    } catch {
      return null;
    }
  },

  initialize: async (adapterOverride) => {
    if (adapterOverride) {
      activeAdapter = adapterOverride;
      hasCustomAdapterOverride = true;
      initializeInFlight = null;
      oidcBootstrapInFlight = null;
      oidcBootstrapResolved = false;
    }

    if (get().initialized && !adapterOverride) {
      return;
    }

    if (initializeInFlight) {
      return initializeInFlight;
    }

    const currentStatus = get().status;
    if (
      !adapterOverride &&
      (currentStatus === 'authenticating' || currentStatus === 'authenticated')
    ) {
      return;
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
            serverProfile: null,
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
            serverProfile: null,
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
      serverProfile: null,
      guest,
      error: null,
      initialized: true,
    });

    if (!adapterOverride && !hasExplicitOidcClientIdOverride()) {
      void get().syncRuntimeOidcBootstrap();
    }
  },

  login: (returnTo) => get().loginWithOidc(returnTo),

  loginWithOidc: async (returnTo) => {
    if (!oidcBootstrapResolved && !hasCustomAdapterOverride && !hasExplicitOidcClientIdOverride()) {
      await get().syncRuntimeOidcBootstrap();
    } else if (oidcBootstrapInFlight) {
      await oidcBootstrapInFlight;
    }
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
    if (!oidcBootstrapResolved && !hasCustomAdapterOverride && !hasExplicitOidcClientIdOverride()) {
      await get().syncRuntimeOidcBootstrap();
    } else if (oidcBootstrapInFlight) {
      await oidcBootstrapInFlight;
    }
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
        serverProfile: null,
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
        serverProfile: null,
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
          serverProfile: null,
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
        serverProfile: null,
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
      serverProfile: null,
      guest,
      error: null,
      initialized: true,
    });
  },

  clearError: () => {
    set((state) => ({
      error: null,
      status:
        state.status === 'error'
          ? state.mode === 'guest'
            ? 'guest'
            : 'authenticated'
          : state.status,
    }));
  },

  setGuestDisplayName: (displayName) => {
    const adapter = resolveAdapter();
    const guest = adapter.setGuestDisplayName(displayName);
    set({ guest });
  },

  getAccountManagementUrl: () => {
    return resolveAdapter().getAccountManagementUrl();
  },

  getAdapterForTesting: () => {
    return resolveAdapter();
  },

  resetForTesting: (adapterOverride) => {
    initializeInFlight = null;
    oidcBootstrapInFlight = null;
    oidcBootstrapResolved = false;
    hasCustomAdapterOverride = Boolean(adapterOverride);
    activeAdapter = adapterOverride ?? null;
    const guest = adapterOverride ? adapterOverride.getGuestIdentity() : getOrCreateGuestIdentity();
    set({
      mode: 'guest',
      status: 'idle',
      accessToken: null,
      user: null,
      serverProfile: null,
      bootstrap: null,
      guest,
      error: null,
      initialized: false,
    });
  },
}));
