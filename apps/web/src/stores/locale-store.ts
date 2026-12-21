import type { GameLocale } from '@gamehub/game-sdk';
import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import en from '@/locales/en.json';
import ru from '@/locales/ru.json';

export type LocaleKey = keyof typeof en;
export type TranslationParams = Readonly<Record<string, string | number>>;

const DICTIONARIES: Readonly<Record<GameLocale, Readonly<Record<LocaleKey, string>>>> = {
  en,
  ru,
};

const PLACEHOLDER_REGEX = /\{\{(\w+)\}\}/g;

export function translate(locale: GameLocale, key: LocaleKey, params?: TranslationParams): string {
  const dictionary = DICTIONARIES[locale] ?? DICTIONARIES.en;
  const template = dictionary[key] ?? DICTIONARIES.en[key];
  if (!params) {
    return template;
  }
  return template.replace(PLACEHOLDER_REGEX, (match, name: string) => {
    const value = params[name];
    return value === undefined ? match : String(value);
  });
}

interface LocaleState {
  readonly locale: GameLocale;
  readonly setLocale: (locale: GameLocale) => void;
  readonly toggleLocale: () => void;
}

export const useLocaleStore = create<LocaleState>()(
  persist(
    (set) => ({
      locale: 'en',
      setLocale: (locale) => set({ locale }),
      toggleLocale: () =>
        set((state) => ({
          locale: state.locale === 'en' ? 'ru' : 'en',
        })),
    }),
    {
      name: 'gamehub-locale',
    },
  ),
);

export function useI18n() {
  const locale = useLocaleStore((state) => state.locale);
  const setLocale = useLocaleStore((state) => state.setLocale);
  const toggleLocale = useLocaleStore((state) => state.toggleLocale);

  return {
    locale,
    setLocale,
    toggleLocale,
    t: (key: LocaleKey, params?: TranslationParams) => translate(locale, key, params),
  };
}
