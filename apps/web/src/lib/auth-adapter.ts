import {
  buildAuthorizationUrl,
  type DiscoveryDocument,
  exchangeAuthorizationCode,
  type FetchLike,
  fetchDiscovery,
  fetchUserInfo,
  generatePkcePair,
  generateRandomNonce,
  generateRandomState,
  IdwickClient,
  type OidcHttpOptions,
  type TokenResponse,
  type UserInfoResponse,
} from '@idwick/sdk';
import { getTelegramWebApp, isTelegramMiniApp, type TelegramWebApp } from '@/lib/telegram';

export type AuthMode = 'guest' | 'oidc' | 'telegram_miniapp';
export type AuthRole = 'user' | 'moderator' | 'admin';

export interface AuthUser {
  readonly id: string;
  readonly username: string;
  readonly displayName: string;
  readonly avatarUrl?: string;
  readonly email?: string;
  readonly locale?: string;
  readonly zoneinfo?: string;
  readonly role: AuthRole;
}

export interface GuestIdentity {
  readonly id: string;
  readonly displayName: string;
}

export interface AuthSession {
  readonly mode: 'oidc' | 'telegram_miniapp';
  readonly accessToken: string;
  readonly expiresAtMs: number | null;
  readonly refreshToken?: string;
  readonly idToken?: string;
  readonly user: AuthUser;
}

export interface OidcSdkDependencies {
  readonly fetchDiscovery: (
    issuer: string,
    options?: OidcHttpOptions,
  ) => Promise<DiscoveryDocument>;
  readonly generatePkcePair: typeof generatePkcePair;
  readonly generateRandomState: typeof generateRandomState;
  readonly generateRandomNonce: typeof generateRandomNonce;
  readonly buildAuthorizationUrl: typeof buildAuthorizationUrl;
  readonly exchangeAuthorizationCode: typeof exchangeAuthorizationCode;
  readonly fetchUserInfo: typeof fetchUserInfo;
}

export interface AuthAdapterConfig {
  readonly issuer?: string;
  readonly clientId?: string;
  readonly redirectUri?: string;
  readonly scope?: string;
  readonly apiBaseUrl?: string;
  readonly fetch?: FetchLike;
  readonly storage?: Storage | null;
  readonly sessionStorage?: Storage | null;
  readonly navigate?: (url: string) => void;
  readonly getTelegramWebApp?: () => TelegramWebApp | null;
  readonly idwickClient?: Pick<IdwickClient, 'fetchDiscovery'>;
  readonly oidcSdk?: Partial<OidcSdkDependencies>;
  readonly now?: () => number;
}

export interface StartOidcLoginOptions {
  readonly returnTo?: string;
  readonly prompt?: string;
}

export interface CompleteOidcCallbackResult {
  readonly session: AuthSession;
  readonly returnTo: string;
}

export interface LogoutOptions {
  readonly redirectToProvider?: boolean;
}

export interface RuntimeOidcConfig {
  readonly issuer?: string;
  readonly clientId?: string;
}

export interface AuthAdapter {
  readonly issuer: string;
  readonly clientId: string;
  readonly redirectUri: string;
  configureOidc?(config: RuntimeOidcConfig): void;
  detectEnvironmentMode(): 'telegram_miniapp' | 'browser';
  getGuestIdentity(): GuestIdentity;
  setGuestDisplayName(displayName: string): GuestIdentity;
  exchangeTelegramMiniApp(initDataOverride?: string): Promise<AuthSession>;
  startOidcLogin(options?: StartOidcLoginOptions): Promise<string>;
  completeOidcCallback(search: string): Promise<CompleteOidcCallbackResult>;
  refreshAccessToken(): Promise<string | null>;
  getAccessToken(): string | null;
  getSession(): AuthSession | null;
  logout(options?: LogoutOptions): Promise<void>;
  getAccountManagementUrl(): string;
}

interface StoredPkceTransaction {
  readonly state: string;
  readonly codeVerifier: string;
  readonly nonce: string;
  readonly returnTo: string;
  readonly createdAt: number;
}

interface TelegramExchangeUserPayload {
  readonly id?: string;
  readonly sub?: string;
  readonly username?: string;
  readonly display_name?: string;
  readonly displayName?: string;
  readonly avatar_url?: string | null;
  readonly avatarUrl?: string | null;
  readonly role?: string;
}

interface TelegramExchangeResponsePayload {
  readonly access_token?: string;
  readonly token?: string;
  readonly expires_in?: number;
  readonly expires_in_sec?: number;
  readonly user?: TelegramExchangeUserPayload;
}

export const DEFAULT_IDWICK_ISSUER = 'https://id.nvclab.com';
export const DEFAULT_IDWICK_CLIENT_ID = 'gamehub-dev';
export const DEFAULT_OIDC_SCOPE = 'openid profile email';

export function hasExplicitOidcClientIdOverride(
  env: Readonly<Pick<ImportMetaEnv, 'VITE_IDWICK_CLIENT_ID'>> = import.meta.env,
): boolean {
  return (
    typeof env.VITE_IDWICK_CLIENT_ID === 'string' && env.VITE_IDWICK_CLIENT_ID.trim().length > 0
  );
}
export const GUEST_ID_STORAGE_KEY = 'gamehub.guest_id';
export const GUEST_NAME_STORAGE_KEY = 'gamehub.guest_name';
const OIDC_TX_STORAGE_KEY = 'gamehub.oidc.pkce_tx';
const OIDC_SESSION_STORAGE_KEY = 'gamehub.oidc.session.v1';
const PKCE_TX_MAX_AGE_MS = 10 * 60 * 1_000;
const TOKEN_REFRESH_SKEW_MS = 30 * 1_000;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function getDefaultLocalStorage(): Storage | null {
  if (typeof window === 'undefined') {
    return null;
  }
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function getDefaultSessionStorage(): Storage | null {
  if (typeof window === 'undefined') {
    return null;
  }
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

function generateUuidV4(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }

  const bytes = new Uint8Array(16);
  if (typeof globalThis.crypto?.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;

  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function normalizeRole(role?: string, roles?: readonly string[]): AuthRole {
  const candidates = [role, ...(roles ?? [])]
    .filter((value): value is string => typeof value === 'string')
    .map((value) => value.toLowerCase());

  if (candidates.includes('admin')) {
    return 'admin';
  }
  if (candidates.includes('moderator')) {
    return 'moderator';
  }
  return 'user';
}

function sanitizeReturnTo(returnTo?: string): string {
  if (!returnTo) {
    return '/';
  }
  const trimmed = returnTo.trim();
  if (
    !trimmed.startsWith('/') ||
    trimmed.startsWith('//') ||
    trimmed.startsWith('/auth/callback')
  ) {
    return '/';
  }
  return trimmed;
}

function defaultGuestName(guestId: string): string {
  return `Guest-${guestId.slice(0, 4).toUpperCase()}`;
}

export function getOrCreateGuestIdentity(storage?: Storage | null): GuestIdentity {
  const resolvedStorage = storage === undefined ? getDefaultLocalStorage() : storage;

  let guestId = '';
  let storedName = '';

  if (resolvedStorage) {
    try {
      const existingId = resolvedStorage.getItem(GUEST_ID_STORAGE_KEY)?.trim() ?? '';
      if (UUID_RE.test(existingId)) {
        guestId = existingId;
      }
      storedName = resolvedStorage.getItem(GUEST_NAME_STORAGE_KEY)?.trim() ?? '';
    } catch {
      // Storage unavailable (private browsing / restricted iframe).
    }
  }

  if (!guestId) {
    guestId = generateUuidV4();
    if (resolvedStorage) {
      try {
        resolvedStorage.setItem(GUEST_ID_STORAGE_KEY, guestId);
      } catch {
        // Ignore persistence failure when storage is read-only.
      }
    }
  }

  return {
    id: guestId,
    displayName: storedName.length > 0 ? storedName : defaultGuestName(guestId),
  };
}

export function persistGuestDisplayName(
  displayName: string,
  storage?: Storage | null,
): GuestIdentity {
  const resolvedStorage = storage === undefined ? getDefaultLocalStorage() : storage;
  const current = getOrCreateGuestIdentity(resolvedStorage);
  const trimmed = displayName.trim().slice(0, 32);
  const nextName = trimmed.length > 0 ? trimmed : defaultGuestName(current.id);

  if (resolvedStorage) {
    try {
      resolvedStorage.setItem(GUEST_NAME_STORAGE_KEY, nextName);
    } catch {
      // Ignore persistence failure.
    }
  }

  return {
    id: current.id,
    displayName: nextName,
  };
}

function mapUserInfoToAuthUser(info: UserInfoResponse): AuthUser {
  const username =
    (typeof info.preferred_username === 'string' && info.preferred_username.trim()) ||
    (typeof info.name === 'string' && info.name.trim()) ||
    info.sub;
  const displayName =
    (typeof info.name === 'string' && info.name.trim()) ||
    (typeof info.preferred_username === 'string' && info.preferred_username.trim()) ||
    username;

  return {
    id: info.sub,
    username,
    displayName,
    avatarUrl:
      typeof info.picture === 'string' && info.picture.length > 0 ? info.picture : undefined,
    email: typeof info.email === 'string' && info.email.length > 0 ? info.email : undefined,
    locale:
      typeof info.locale === 'string' && info.locale.trim().length > 0
        ? info.locale.trim()
        : undefined,
    zoneinfo:
      typeof info.zoneinfo === 'string' && info.zoneinfo.trim().length > 0
        ? info.zoneinfo.trim()
        : undefined,
    role: normalizeRole(info.role, info.roles),
  };
}

function mapTelegramResponseToUser(
  payloadUser: TelegramExchangeUserPayload | undefined,
  tgWebApp: TelegramWebApp | null,
): AuthUser {
  const tgUser = tgWebApp?.initDataUnsafe?.user;
  const id = payloadUser?.id ?? payloadUser?.sub ?? (tgUser ? `tg:${tgUser.id}` : 'telegram-user');
  const username =
    payloadUser?.username ?? tgUser?.username ?? (tgUser ? `tg_${tgUser.id}` : 'telegram');
  const tgFullName = tgUser
    ? [tgUser.first_name, tgUser.last_name].filter(Boolean).join(' ').trim()
    : '';
  const displayName =
    payloadUser?.display_name ?? payloadUser?.displayName ?? (tgFullName || username);
  const avatarUrl =
    payloadUser?.avatar_url ?? payloadUser?.avatarUrl ?? tgUser?.photo_url ?? undefined;

  return {
    id,
    username,
    displayName,
    avatarUrl: avatarUrl || undefined,
    role: normalizeRole(payloadUser?.role),
  };
}

function defaultNavigate(url: string): void {
  if (typeof window !== 'undefined') {
    window.location.assign(url);
  }
}

export function createAuthAdapter(config: AuthAdapterConfig = {}): AuthAdapter {
  let currentIssuer = (
    config.issuer ??
    import.meta.env.VITE_IDWICK_ISSUER ??
    DEFAULT_IDWICK_ISSUER
  ).replace(/\/+$/, '');
  let currentClientId = (
    config.clientId ??
    import.meta.env.VITE_IDWICK_CLIENT_ID ??
    DEFAULT_IDWICK_CLIENT_ID
  ).trim();
  const origin =
    typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin.replace(/\/+$/, '')
      : 'http://localhost:5173';
  const redirectUri = config.redirectUri ?? `${origin}/auth/callback`;
  const scope = config.scope ?? DEFAULT_OIDC_SCOPE;
  const apiBaseUrl = (config.apiBaseUrl ?? import.meta.env.VITE_API_BASE_URL ?? '').replace(
    /\/+$/,
    '',
  );
  const fetchImpl: FetchLike = config.fetch ?? ((...args) => globalThis.fetch(...args));
  const localStore = config.storage === undefined ? getDefaultLocalStorage() : config.storage;
  const sessionStore =
    config.sessionStorage === undefined ? getDefaultSessionStorage() : config.sessionStorage;
  const navigate = config.navigate ?? defaultNavigate;
  const getTg = config.getTelegramWebApp ?? (() => getTelegramWebApp());
  const now = config.now ?? (() => Date.now());

  function buildIdwickClient(
    issuerUrl: string,
    audience: string,
  ): Pick<IdwickClient, 'fetchDiscovery'> {
    return (
      config.idwickClient ??
      new IdwickClient({
        baseUrl: issuerUrl,
        audience,
        fetch: fetchImpl,
        now,
      })
    );
  }

  let idwickClient: Pick<IdwickClient, 'fetchDiscovery'> = buildIdwickClient(
    currentIssuer,
    currentClientId,
  );

  const oidc: OidcSdkDependencies = {
    fetchDiscovery: config.oidcSdk?.fetchDiscovery ?? (async () => idwickClient.fetchDiscovery()),
    generatePkcePair: config.oidcSdk?.generatePkcePair ?? generatePkcePair,
    generateRandomState: config.oidcSdk?.generateRandomState ?? generateRandomState,
    generateRandomNonce: config.oidcSdk?.generateRandomNonce ?? generateRandomNonce,
    buildAuthorizationUrl: config.oidcSdk?.buildAuthorizationUrl ?? buildAuthorizationUrl,
    exchangeAuthorizationCode:
      config.oidcSdk?.exchangeAuthorizationCode ?? exchangeAuthorizationCode,
    fetchUserInfo: config.oidcSdk?.fetchUserInfo ?? fetchUserInfo,
  };

  function readPersistedOidcSession(): AuthSession | null {
    if (!localStore) {
      return null;
    }
    try {
      const raw = localStore.getItem(OIDC_SESSION_STORAGE_KEY);
      if (!raw) {
        return null;
      }
      const parsed = JSON.parse(raw) as Partial<AuthSession> | null;
      if (
        parsed?.mode !== 'oidc' ||
        typeof parsed.accessToken !== 'string' ||
        parsed.accessToken.length === 0 ||
        !parsed.user ||
        typeof parsed.user.id !== 'string'
      ) {
        localStore.removeItem(OIDC_SESSION_STORAGE_KEY);
        return null;
      }
      const expiresAtMs =
        typeof parsed.expiresAtMs === 'number' && Number.isFinite(parsed.expiresAtMs)
          ? parsed.expiresAtMs
          : null;
      // Drop expired sessions that have no refresh token.
      if (expiresAtMs !== null && now() >= expiresAtMs && !parsed.refreshToken) {
        localStore.removeItem(OIDC_SESSION_STORAGE_KEY);
        return null;
      }
      return {
        mode: 'oidc',
        accessToken: parsed.accessToken,
        refreshToken: typeof parsed.refreshToken === 'string' ? parsed.refreshToken : undefined,
        idToken: typeof parsed.idToken === 'string' ? parsed.idToken : undefined,
        expiresAtMs,
        user: parsed.user,
      };
    } catch {
      return null;
    }
  }

  function persistOidcSession(session: AuthSession | null): void {
    if (!localStore) {
      return;
    }
    try {
      if (session?.mode !== 'oidc') {
        localStore.removeItem(OIDC_SESSION_STORAGE_KEY);
      } else {
        localStore.setItem(OIDC_SESSION_STORAGE_KEY, JSON.stringify(session));
      }
    } catch {
      // Ignore storage write errors in restricted browsing contexts.
    }
  }

  let inMemorySession: AuthSession | null = readPersistedOidcSession();
  let cachedDiscovery: DiscoveryDocument | null = null;

  async function resolveDiscovery(): Promise<DiscoveryDocument> {
    if (cachedDiscovery) {
      return cachedDiscovery;
    }
    const doc = await oidc.fetchDiscovery(currentIssuer, { fetch: fetchImpl });
    cachedDiscovery = doc;
    return doc;
  }

  function writePkceTx(tx: StoredPkceTransaction): void {
    if (!sessionStore) {
      throw new Error('sessionStorage is required for OIDC PKCE login flow');
    }
    sessionStore.setItem(OIDC_TX_STORAGE_KEY, JSON.stringify(tx));
  }

  function consumePkceTx(): StoredPkceTransaction | null {
    if (!sessionStore) {
      return null;
    }
    const raw = sessionStore.getItem(OIDC_TX_STORAGE_KEY);
    sessionStore.removeItem(OIDC_TX_STORAGE_KEY);
    if (!raw) {
      return null;
    }
    try {
      const parsed = JSON.parse(raw) as Partial<StoredPkceTransaction>;
      if (
        typeof parsed.state === 'string' &&
        typeof parsed.codeVerifier === 'string' &&
        typeof parsed.nonce === 'string' &&
        typeof parsed.createdAt === 'number'
      ) {
        return {
          state: parsed.state,
          codeVerifier: parsed.codeVerifier,
          nonce: parsed.nonce,
          returnTo: sanitizeReturnTo(parsed.returnTo),
          createdAt: parsed.createdAt,
        };
      }
      return null;
    } catch {
      return null;
    }
  }

  function clearPkceTx(): void {
    try {
      sessionStore?.removeItem(OIDC_TX_STORAGE_KEY);
    } catch {
      // Ignore storage error during cleanup.
    }
  }

  function isTokenFresh(session: AuthSession): boolean {
    if (session.expiresAtMs === null) {
      return true;
    }
    return now() + TOKEN_REFRESH_SKEW_MS < session.expiresAtMs;
  }

  async function refreshOidcToken(current: AuthSession): Promise<string | null> {
    if (!current.refreshToken) {
      return null;
    }

    const discovery = await resolveDiscovery();
    const body = new URLSearchParams({
      grant_type: 'refresh_token',
      client_id: currentClientId,
      refresh_token: current.refreshToken,
    });

    const response = await fetchImpl(discovery.token_endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
      },
      body,
    });

    if (!response.ok) {
      inMemorySession = null;
      persistOidcSession(null);
      return null;
    }

    const tokens = (await response.json()) as Partial<TokenResponse>;
    if (typeof tokens.access_token !== 'string' || tokens.access_token.length === 0) {
      inMemorySession = null;
      persistOidcSession(null);
      return null;
    }

    const expiresAtMs =
      typeof tokens.expires_in === 'number' && Number.isFinite(tokens.expires_in)
        ? now() + tokens.expires_in * 1_000
        : current.expiresAtMs;

    inMemorySession = {
      ...current,
      accessToken: tokens.access_token,
      refreshToken: tokens.refresh_token ?? current.refreshToken,
      idToken: tokens.id_token ?? current.idToken,
      expiresAtMs,
    };
    persistOidcSession(inMemorySession);

    return inMemorySession.accessToken;
  }

  const adapter: AuthAdapter = {
    get issuer() {
      return currentIssuer;
    },
    get clientId() {
      return currentClientId;
    },
    redirectUri,

    configureOidc(next: RuntimeOidcConfig) {
      const normalizedIssuer = next.issuer?.trim().replace(/\/+$/, '');
      const normalizedClientId = next.clientId?.trim();
      let changed = false;

      if (normalizedIssuer && normalizedIssuer !== currentIssuer) {
        currentIssuer = normalizedIssuer;
        cachedDiscovery = null;
        changed = true;
      }
      if (normalizedClientId && normalizedClientId !== currentClientId) {
        currentClientId = normalizedClientId;
        changed = true;
      }
      if (changed) {
        idwickClient = buildIdwickClient(currentIssuer, currentClientId);
      }
    },

    detectEnvironmentMode() {
      const tg = getTg();
      if (tg && typeof tg.initData === 'string' && tg.initData.trim().length > 0) {
        return 'telegram_miniapp';
      }
      if (!config.getTelegramWebApp && isTelegramMiniApp()) {
        return 'telegram_miniapp';
      }
      return 'browser';
    },

    getGuestIdentity() {
      return getOrCreateGuestIdentity(localStore);
    },

    setGuestDisplayName(displayName: string) {
      return persistGuestDisplayName(displayName, localStore);
    },

    async exchangeTelegramMiniApp(initDataOverride?: string): Promise<AuthSession> {
      const tg = getTg();
      const initData = (initDataOverride ?? tg?.initData ?? '').trim();
      if (!initData) {
        throw new Error('Telegram Mini App initData is missing');
      }

      const response = await fetchImpl(`${apiBaseUrl}/api/v1/auth/telegram-miniapp`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({ init_data: initData }),
      });

      const payload = (await response.json().catch(() => null)) as
        | TelegramExchangeResponsePayload
        | { readonly error?: { readonly message?: string } }
        | null;

      if (!response.ok) {
        const message =
          payload && 'error' in payload && typeof payload.error?.message === 'string'
            ? payload.error.message
            : `Telegram Mini App auth failed with HTTP ${response.status}`;
        throw new Error(message);
      }

      const data = payload as TelegramExchangeResponsePayload | null;
      const accessToken = (data?.access_token ?? data?.token ?? '').trim();
      if (!accessToken) {
        throw new Error('Telegram Mini App auth response did not include an access token');
      }

      const rawExpiresIn = data?.expires_in_sec ?? data?.expires_in;
      const expiresAtMs =
        typeof rawExpiresIn === 'number' && Number.isFinite(rawExpiresIn)
          ? now() + rawExpiresIn * 1_000
          : null;

      const session: AuthSession = {
        mode: 'telegram_miniapp',
        accessToken,
        expiresAtMs,
        user: mapTelegramResponseToUser(data?.user, tg),
      };

      inMemorySession = session;
      return session;
    },

    async startOidcLogin(options: StartOidcLoginOptions = {}): Promise<string> {
      const discovery = await resolveDiscovery();
      const pkce = await oidc.generatePkcePair();
      const state = oidc.generateRandomState();
      const nonce = oidc.generateRandomNonce();
      const returnTo = sanitizeReturnTo(options.returnTo);

      writePkceTx({
        state,
        codeVerifier: pkce.codeVerifier,
        nonce,
        returnTo,
        createdAt: now(),
      });

      const url = oidc.buildAuthorizationUrl({
        authorizationEndpoint: discovery.authorization_endpoint,
        clientId: currentClientId,
        redirectUri,
        scope,
        state,
        nonce,
        codeChallenge: pkce.codeChallenge,
        prompt: options.prompt,
      });

      navigate(url);
      return url;
    },

    async completeOidcCallback(search: string): Promise<CompleteOidcCallbackResult> {
      const params = new URLSearchParams(search.startsWith('?') ? search : `?${search}`);
      const oauthError = params.get('error');
      if (oauthError) {
        clearPkceTx();
        const description = params.get('error_description');
        throw new Error(description ? `${oauthError}: ${description}` : oauthError);
      }

      const code = params.get('code')?.trim() ?? '';
      const returnedState = params.get('state')?.trim() ?? '';
      const tx = consumePkceTx();

      if (!tx) {
        throw new Error('Missing or already consumed OIDC PKCE transaction');
      }
      if (now() - tx.createdAt > PKCE_TX_MAX_AGE_MS) {
        throw new Error('OIDC login session expired; please sign in again');
      }
      if (!code) {
        throw new Error('Missing authorization code in OIDC callback');
      }
      if (!returnedState || returnedState !== tx.state) {
        throw new Error('OIDC state mismatch');
      }

      const discovery = await resolveDiscovery();
      const tokens = await oidc.exchangeAuthorizationCode(
        {
          tokenEndpoint: discovery.token_endpoint,
          clientId: currentClientId,
          redirectUri,
          code,
          codeVerifier: tx.codeVerifier,
        },
        { fetch: fetchImpl },
      );

      if (!tokens.access_token) {
        throw new Error('OIDC token response did not include an access_token');
      }

      const userInfo = await oidc.fetchUserInfo(discovery.userinfo_endpoint, tokens.access_token, {
        fetch: fetchImpl,
      });

      const expiresAtMs =
        typeof tokens.expires_in === 'number' && Number.isFinite(tokens.expires_in)
          ? now() + tokens.expires_in * 1_000
          : null;

      const session: AuthSession = {
        mode: 'oidc',
        accessToken: tokens.access_token,
        refreshToken: tokens.refresh_token,
        idToken: tokens.id_token,
        expiresAtMs,
        user: mapUserInfoToAuthUser(userInfo),
      };

      inMemorySession = session;
      persistOidcSession(session);
      return {
        session,
        returnTo: tx.returnTo,
      };
    },

    async refreshAccessToken(): Promise<string | null> {
      if (!inMemorySession) {
        return null;
      }
      if (isTokenFresh(inMemorySession)) {
        return inMemorySession.accessToken;
      }
      if (inMemorySession.mode === 'oidc') {
        return refreshOidcToken(inMemorySession);
      }
      try {
        const refreshed = await adapter.exchangeTelegramMiniApp();
        return refreshed.accessToken;
      } catch {
        inMemorySession = null;
        return null;
      }
    },

    getAccessToken(): string | null {
      if (!inMemorySession) {
        return null;
      }
      if (inMemorySession.expiresAtMs !== null && now() >= inMemorySession.expiresAtMs) {
        return null;
      }
      return inMemorySession.accessToken;
    },

    getSession(): AuthSession | null {
      return inMemorySession;
    },

    async logout(options: LogoutOptions = {}): Promise<void> {
      const previous = inMemorySession;
      inMemorySession = null;
      persistOidcSession(null);
      clearPkceTx();

      if (options.redirectToProvider && previous?.mode === 'oidc') {
        const discovery = await resolveDiscovery();
        if (discovery.end_session_endpoint) {
          const endSessionUrl = new URL(discovery.end_session_endpoint);
          endSessionUrl.searchParams.set('client_id', currentClientId);
          endSessionUrl.searchParams.set('post_logout_redirect_uri', `${origin}/`);
          if (previous.idToken) {
            endSessionUrl.searchParams.set('id_token_hint', previous.idToken);
          }
          navigate(endSessionUrl.toString());
        }
      }
    },

    getAccountManagementUrl(): string {
      return `${currentIssuer}/profile`;
    },
  };

  return adapter;
}

export { fetchDiscovery };
