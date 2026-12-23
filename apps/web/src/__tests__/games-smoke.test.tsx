import { createGameSdkRuntime } from '@gamehub/game-sdk';
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadDiscoveredGameModule } from '@/features/player/game-module-loader';
import { getCatalogGames, getGameTranslations } from '@/lib/game-catalog';

const RAW_KEY_PATTERNS = [
  /\bhud\.(score|best|next|merges|topFruit|moves|time|mistakes|hints|remaining)\b/,
  /\bmodes\.(classic|turbo|easy|medium|hard|expert|daily|endless|draw1|draw3)\b/,
  /\bfruits\.\d+\b/,
  /\bactions\.(hint|undo|rules|newDeal|playAgain)\b/,
  /\bcontrols\.(hintDesktop|hintMobile)\b/,
];

describe('All discovered games smoke & playability audit', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  const games = getCatalogGames();

  it('discovers all 20 games', () => {
    expect(games.length).toBe(20);
  });

  for (const game of games) {
    it(`mounts "${game.slug}" cleanly in RU without infinite restart loops or leaked translation keys`, async () => {
      const mod = await loadDiscoveredGameModule(game.slug);
      expect(mod?.default).toBeTypeOf('function');
      if (!mod?.default) {
        throw new Error(`Missing default export for ${game.slug}`);
      }
      const GameComponent = mod.default;

      const startSpy = vi.fn(async () => ({
        runToken: `tok-${game.slug}`,
        seed: `smoke-seed-${game.slug}-42`,
      }));
      const finishSpy = vi.fn(async () => null);

      const dict = getGameTranslations(game.slug, 'ru');
      const runtime = createGameSdkRuntime({
        slug: game.slug,
        modeId: game.modes[0]?.id ?? 'classic',
        translations: dict,
        env: {
          platform: 'web',
          locale: 'ru',
          theme: 'dark',
          device: 'mobile',
          isFullscreen: false,
          reducedMotion: true,
          colorblindPalette: 'none',
          hintLimits: { enabled: true, free: 2, rewarded: 3 },
        },
        runs: {
          start: startSpy,
          finish: finishSpy,
        },
      });

      const { container, unmount } = render(<GameComponent sdk={runtime.sdk} />);

      // Allow initial effects, async run start, and state updates to settle
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 60));
      });

      // Must NOT enter an infinite restart loop
      expect(startSpy.mock.calls.length).toBeLessThanOrEqual(2);

      // Must render non-empty content
      const text = container.textContent ?? '';
      expect(text.trim().length).toBeGreaterThan(0);

      // Must NOT leak raw translation keys in RU UI
      for (const pattern of RAW_KEY_PATTERNS) {
        expect(text).not.toMatch(pattern);
      }

      // Must NOT stay stuck on a loading screen (e.g. Sudoku generation hang)
      expect(text).not.toMatch(/Генерация сетки|Generating puzzle/i);

      unmount();
      await runtime.dispose();
    });
  }
});
