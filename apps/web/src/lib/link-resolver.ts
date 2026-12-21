import { isTelegramMiniApp, type TelegramWebApp } from '@/lib/telegram';

const MAX_STARTAPP_LENGTH = 64;
const STARTAPP_SAFE_RE = /^[A-Za-z0-9_-]{1,64}$/;
const ROOM_CODE_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{2,14}[A-Za-z0-9])$/;
const GAME_SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const GAME_MODE_RE = /^[a-z0-9]+(?:[-_][a-z0-9]+)*$/;
const CHALLENGE_ID_RE = /^[A-Za-z0-9_-]{1,48}$/;
const USERNAME_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{1,31}$/;

const FALLBACK_HOME: ResolvedLinkTarget = {
  kind: 'home',
  path: '/',
};

export type ResolvedLinkTarget =
  | { readonly kind: 'home'; readonly path: '/' }
  | { readonly kind: 'join'; readonly code: string; readonly path: string }
  | {
      readonly kind: 'game';
      readonly slug: string;
      readonly mode?: string;
      readonly challenge?: string;
      readonly path: string;
    }
  | { readonly kind: 'daily'; readonly path: '/daily' }
  | { readonly kind: 'user'; readonly username: string; readonly path: string };

export interface ShareUrlEnv {
  readonly isTelegramMiniApp?: boolean;
  readonly origin?: string;
  readonly telegramBotUsername?: string;
  readonly telegramAppShortName?: string;
}

function isValidRoomCode(code: string): boolean {
  return ROOM_CODE_RE.test(code) && !code.includes('--');
}

function isValidGameSlug(slug: string): boolean {
  return slug.length <= 48 && GAME_SLUG_RE.test(slug);
}

function isValidGameMode(mode: string): boolean {
  return mode.length <= 32 && GAME_MODE_RE.test(mode) && !mode.includes('__');
}

function isValidChallengeId(id: string): boolean {
  return CHALLENGE_ID_RE.test(id);
}

function isValidUsername(username: string): boolean {
  return USERNAME_RE.test(username);
}

function isSafeRelativeWebPath(rawPath: string): boolean {
  const trimmed = rawPath.trim();
  if (!trimmed.startsWith('/') || trimmed.startsWith('//')) {
    return false;
  }
  return !/[\r\n\0]/.test(trimmed);
}

export function parseStartAppParam(startParam: string | null | undefined): ResolvedLinkTarget {
  if (typeof startParam !== 'string') {
    return FALLBACK_HOME;
  }

  const trimmed = startParam.trim();
  if (!STARTAPP_SAFE_RE.test(trimmed)) {
    return FALLBACK_HOME;
  }

  if (trimmed === 'd') {
    return { kind: 'daily', path: '/daily' };
  }

  if (trimmed.startsWith('j_')) {
    const code = trimmed.slice(2);
    if (!isValidRoomCode(code)) {
      return FALLBACK_HOME;
    }
    return {
      kind: 'join',
      code,
      path: `/join/${code}`,
    };
  }

  if (trimmed.startsWith('g_')) {
    const rest = trimmed.slice(2);
    const separatorIndex = rest.indexOf('__');
    if (separatorIndex === -1) {
      if (!isValidGameSlug(rest)) {
        return FALLBACK_HOME;
      }
      return {
        kind: 'game',
        slug: rest,
        path: `/games/${rest}`,
      };
    }

    const slug = rest.slice(0, separatorIndex);
    const mode = rest.slice(separatorIndex + 2);
    if (!isValidGameSlug(slug) || !isValidGameMode(mode)) {
      return FALLBACK_HOME;
    }
    return {
      kind: 'game',
      slug,
      mode,
      path: `/games/${slug}?mode=${encodeURIComponent(mode)}`,
    };
  }

  if (trimmed.startsWith('c_')) {
    const rest = trimmed.slice(2);
    const separatorIndex = rest.indexOf('__');
    if (separatorIndex === -1) {
      return FALLBACK_HOME;
    }

    const slug = rest.slice(0, separatorIndex);
    const challenge = rest.slice(separatorIndex + 2);
    if (!isValidGameSlug(slug) || !isValidChallengeId(challenge)) {
      return FALLBACK_HOME;
    }
    return {
      kind: 'game',
      slug,
      challenge,
      path: `/games/${slug}?challenge=${encodeURIComponent(challenge)}`,
    };
  }

  if (trimmed.startsWith('u_')) {
    const username = trimmed.slice(2);
    if (!isValidUsername(username)) {
      return FALLBACK_HOME;
    }
    return {
      kind: 'user',
      username,
      path: `/u/${username}`,
    };
  }

  return FALLBACK_HOME;
}

export function resolveStartAppParam(startParam: string | null | undefined): string {
  return parseStartAppParam(startParam).path;
}

export function encodeStartAppParam(webPath: string): string | null {
  if (!isSafeRelativeWebPath(webPath)) {
    return null;
  }

  let parsed: URL;
  try {
    parsed = new URL(webPath, 'https://gamehub.invalid');
  } catch {
    return null;
  }

  if (parsed.origin !== 'https://gamehub.invalid') {
    return null;
  }

  const normalizedPathname =
    parsed.pathname.length > 1 ? parsed.pathname.replace(/\/+$/, '') : parsed.pathname;
  const segments = normalizedPathname.split('/').filter(Boolean);

  let encoded: string | null = null;

  if (segments.length === 1 && segments[0] === 'daily') {
    encoded = 'd';
  } else if (segments.length === 2 && segments[0] === 'join') {
    const code = segments[1] ?? '';
    if (isValidRoomCode(code)) {
      encoded = `j_${code}`;
    }
  } else if (segments.length === 2 && segments[0] === 'games') {
    const slug = segments[1] ?? '';
    if (isValidGameSlug(slug)) {
      const challenge = parsed.searchParams.get('challenge');
      const mode = parsed.searchParams.get('mode');
      if (challenge !== null) {
        if (isValidChallengeId(challenge)) {
          encoded = `c_${slug}__${challenge}`;
        }
      } else if (mode !== null) {
        if (isValidGameMode(mode)) {
          encoded = `g_${slug}__${mode}`;
        }
      } else {
        encoded = `g_${slug}`;
      }
    }
  } else if (segments.length === 2 && segments[0] === 'u') {
    const username = segments[1] ?? '';
    if (isValidUsername(username)) {
      encoded = `u_${username}`;
    }
  }

  if (!encoded || encoded.length > MAX_STARTAPP_LENGTH || !STARTAPP_SAFE_RE.test(encoded)) {
    return null;
  }

  return encoded;
}

export function buildShareUrl(target: string, env: ShareUrlEnv = {}): string {
  const safePath = isSafeRelativeWebPath(target) ? target.trim() : '/';
  const inTelegram = env.isTelegramMiniApp ?? isTelegramMiniApp();
  const botUsername = (env.telegramBotUsername ?? import.meta.env.VITE_TELEGRAM_BOT_USERNAME ?? '')
    .trim()
    .replace(/^@/, '');
  const appShortName = (
    env.telegramAppShortName ??
    import.meta.env.VITE_TELEGRAM_APP_SHORT_NAME ??
    ''
  ).trim();

  if (inTelegram && botUsername.length > 0 && appShortName.length > 0) {
    const baseTelegramUrl = `https://t.me/${encodeURIComponent(botUsername)}/${encodeURIComponent(appShortName)}`;
    const startApp = encodeStartAppParam(safePath);
    if (startApp) {
      return `${baseTelegramUrl}?startapp=${startApp}`;
    }
    if (safePath === '/') {
      return baseTelegramUrl;
    }
  }

  const rawOrigin = env.origin ?? (typeof window !== 'undefined' ? window.location.origin : '');
  const normalizedOrigin = rawOrigin.replace(/\/+$/, '');
  return `${normalizedOrigin}${safePath}`;
}

export function extractStartAppParam(
  locationSearch?: string | null,
  tgWebApp?: Pick<TelegramWebApp, 'initDataUnsafe'> | null,
): string | null {
  const initDataStartParam = tgWebApp?.initDataUnsafe?.start_param?.trim();
  if (initDataStartParam && initDataStartParam.length > 0) {
    return initDataStartParam;
  }

  const search =
    locationSearch === undefined
      ? typeof window !== 'undefined'
        ? window.location.search
        : ''
      : (locationSearch ?? '');

  if (!search) {
    return null;
  }

  const params = new URLSearchParams(search.startsWith('?') ? search : `?${search}`);
  const fromQuery = (params.get('tgWebAppStartParam') ?? params.get('startapp') ?? '').trim();
  return fromQuery.length > 0 ? fromQuery : null;
}
