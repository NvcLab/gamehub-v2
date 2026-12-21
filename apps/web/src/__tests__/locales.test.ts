import { describe, expect, it } from 'vitest';
import en from '@/locales/en.json';
import ru from '@/locales/ru.json';
import { translate } from '@/stores/locale-store';

function extractPlaceholders(value: string): string[] {
  const matches = value.matchAll(/\{\{(\w+)\}\}/g);
  return Array.from(matches, (match) => match[1] ?? '').sort();
}

describe('i18n locale parity (en.json vs ru.json)', () => {
  const enEntries = Object.entries(en) as Array<[keyof typeof en, string]>;
  const ruRecord = ru as Record<string, string>;

  it('has 100% key parity between en.json and ru.json', () => {
    const enKeys = Object.keys(en).sort();
    const ruKeys = Object.keys(ru).sort();
    expect(ruKeys).toEqual(enKeys);
  });

  it('has 100% {{placeholder}} parity and non-empty strings for every key', () => {
    for (const [key, enValue] of enEntries) {
      const ruValue = ruRecord[key];
      expect(enValue.trim().length, `en.${key} should be non-empty`).toBeGreaterThan(0);
      expect(ruValue?.trim().length ?? 0, `ru.${key} should be non-empty`).toBeGreaterThan(0);

      expect(extractPlaceholders(ruValue ?? ''), `Placeholder mismatch for key "${key}"`).toEqual(
        extractPlaceholders(enValue),
      );
    }
  });

  it('interpolates placeholders cleanly in both languages', () => {
    expect(translate('en', 'health.polling.active', { seconds: 15 })).toBe('Polling every 15s');
    expect(translate('ru', 'health.polling.active', { seconds: 15 })).toBe('Опрос каждые 15 с');
  });
});
