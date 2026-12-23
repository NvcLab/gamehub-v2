import type { GameLocale } from '@gamehub/game-sdk';
import en from '../locales/en.json';
import ru from '../locales/ru.json';

type LocaleDict = typeof en;

const LOCALES: Record<GameLocale, LocaleDict> = { en, ru };

function lookupPath(dict: Record<string, unknown>, key: string): string {
  const parts = key.split('.');
  let current: unknown = dict;
  for (const part of parts) {
    if (typeof current !== 'object' || current === null || !(part in current)) {
      return key;
    }
    current = (current as Record<string, unknown>)[part];
  }
  return typeof current === 'string' ? current : key;
}

export function createMahjongTranslator(locale: GameLocale) {
  const dict = LOCALES[locale] ?? LOCALES.en;
  return (key: string, params?: Record<string, string | number>): string => {
    let text = lookupPath(dict as unknown as Record<string, unknown>, key);
    if (params) {
      for (const [paramKey, paramValue] of Object.entries(params)) {
        text = text.replaceAll(`{{${paramKey}}}`, String(paramValue));
      }
    }
    return text;
  };
}
