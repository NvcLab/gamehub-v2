import type { GameLocale, GameSDK } from '@gamehub/game-sdk';
import enLocale from '../locales/en.json';
import ruLocale from '../locales/ru.json';

const PLACEHOLDER_RE = /\{\{\s*([A-Za-z0-9_.-]+)\s*\}\}/g;

function flattenMessages(source: Record<string, unknown>, prefix = ''): Record<string, string> {
  const flat: Record<string, string> = {};
  for (const [key, value] of Object.entries(source)) {
    const nextKey = prefix ? `${prefix}.${key}` : key;
    if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
      Object.assign(flat, flattenMessages(value as Record<string, unknown>, nextKey));
    } else if (typeof value === 'string') {
      flat[nextKey] = value;
    }
  }
  return flat;
}

const LOCALE_MAPS: Readonly<Record<GameLocale, Readonly<Record<string, string>>>> = {
  en: flattenMessages(enLocale as Record<string, unknown>),
  ru: flattenMessages(ruLocale as Record<string, unknown>),
};

function interpolate(template: string, params?: Record<string, string | number>): string {
  if (!params) {
    return template;
  }
  return template.replace(PLACEHOLDER_RE, (match, name: string) => {
    const replacement = params[name];
    return replacement === undefined ? match : String(replacement);
  });
}

/**
 * Resolves game-scoped translations, preferring host-provided `sdk.t` overrides
 * and falling back to bundled `games/tetris/locales/{en,ru}.json`.
 */
export function createTetrisTranslator(
  sdk: Pick<GameSDK, 'env' | 't'>,
): (key: string, params?: Record<string, string | number>) => string {
  const localeMap = LOCALE_MAPS[sdk.env.locale] ?? LOCALE_MAPS.en;
  const fallbackMap = LOCALE_MAPS.en;

  return (key, params) => {
    const hostResult = sdk.t(key, params);
    if (hostResult && hostResult !== key) {
      return hostResult;
    }
    const localTemplate = localeMap[key] ?? fallbackMap[key];
    if (localTemplate) {
      return interpolate(localTemplate, params);
    }
    return key;
  };
}
