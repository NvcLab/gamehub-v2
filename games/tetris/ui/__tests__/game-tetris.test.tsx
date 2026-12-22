import {
  createGameSdkRuntime,
  decodeReplayBinary,
  encodeReplayBase64,
  GameManifestSchema,
  ReplayRecorder,
} from '@gamehub/game-sdk';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import manifestJson from '../../game.json';
import enLocale from '../../locales/en.json';
import ruLocale from '../../locales/ru.json';
import {
  ACTION_FINISH,
  ACTION_HARD_DROP,
  ACTION_HOLD,
  ACTION_MOVE_LEFT,
  ACTION_MOVE_RIGHT,
  ACTION_ROTATE_CCW,
  ACTION_ROTATE_CW,
  ACTION_SOFT_DROP,
  FallbackTetrisEngine,
  type PieceKind,
  SPRINT_TARGET_LINES,
  simulateTetrisReplay,
  TETRIS_ENGINE_VERSION,
  TICK_MS,
} from '../engine-bridge.js';
import TetrisGame, { ReplayView } from '../index.js';

function flattenKeys(source: Record<string, unknown>, prefix = ''): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(source)) {
    const nextKey = prefix ? `${prefix}.${key}` : key;
    if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
      Object.assign(out, flattenKeys(value as Record<string, unknown>, nextKey));
    } else if (typeof value === 'string') {
      out[nextKey] = value;
    }
  }
  return out;
}

function extractPlaceholders(value: string): string[] {
  const matches = value.match(/\{\{\s*[A-Za-z0-9_.-]+\s*\}\}/g) ?? [];
  return [...new Set(matches.map((item) => item.replace(/\s+/g, '')))].sort();
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('Tetris manifest & locale contracts', () => {
  it('validates games/tetris/game.json against GameManifestSchema', () => {
    const parsed = GameManifestSchema.parse(manifestJson);
    expect(parsed.slug).toBe('tetris');
    expect(parsed.category).toBe('arcade');
    expect(parsed.accent).toBe('violet');
    expect(parsed.icon).toBe('Blocks');
    expect(parsed.anticheat.strategy).toBe('deterministic_replay');
    expect(parsed.anticheat.minDurationMs).toBe(5000);
    expect(parsed.anticheat.minScoreForXp).toBe(100);
    expect(parsed.saves.enabled).toBe(false);
    expect(parsed.modes.map((m) => m.id)).toEqual(['marathon', 'sprint']);
    expect(parsed.modes[0]?.sortOrder).toBe('desc');
    expect(parsed.modes[0]?.scoreUnit).toBe('points');
    expect(parsed.modes[1]?.sortOrder).toBe('asc');
    expect(parsed.modes[1]?.scoreUnit).toBe('time_ms');
    expect(parsed.achievements).toHaveLength(3);
  });

  it('maintains 100% EN/RU key & placeholder parity', () => {
    const enFlat = flattenKeys(enLocale as Record<string, unknown>);
    const ruFlat = flattenKeys(ruLocale as Record<string, unknown>);
    expect(Object.keys(ruFlat).sort()).toEqual(Object.keys(enFlat).sort());
    for (const [key, enVal] of Object.entries(enFlat)) {
      const ruVal = ruFlat[key] ?? '';
      expect(enVal.trim().length).toBeGreaterThan(0);
      expect(ruVal.trim().length).toBeGreaterThan(0);
      expect(extractPlaceholders(ruVal)).toEqual(extractPlaceholders(enVal));
    }
  });
});

describe('Deterministic Tetris engine (7-bag, SRS, Hold, Marathon & Sprint)', () => {
  it('generates deterministic 7-bag piece sequences with all 7 tetrominoes per bag', () => {
    const a = new FallbackTetrisEngine('marathon', 'tetris-bag-parity-seed');
    const b = new FallbackTetrisEngine('marathon', 'tetris-bag-parity-seed');

    const bag: PieceKind[] = [];
    for (let i = 0; i < 7; i += 1) {
      const snapA = a.snapshot();
      const snapB = b.snapshot();
      expect(snapA.active?.kind).toBe(snapB.active?.kind);
      expect(snapA.next).toEqual(snapB.next);
      if (snapA.active) {
        bag.push(snapA.active.kind);
      }
      a.applyAction(ACTION_HARD_DROP);
      b.applyAction(ACTION_HARD_DROP);
    }

    expect(bag).toHaveLength(7);
    expect(new Set(bag).size).toBe(7);
  });

  it('supports SRS wall kicks against both playfield walls', () => {
    const engine = new FallbackTetrisEngine('marathon', 'tetris-srs-kick-seed');
    expect(engine.applyAction(ACTION_ROTATE_CW)).toBe(true);
    for (let i = 0; i < 10; i += 1) {
      engine.applyAction(ACTION_MOVE_LEFT);
    }
    expect(engine.applyAction(ACTION_ROTATE_CW)).toBe(true);

    for (let i = 0; i < 10; i += 1) {
      engine.applyAction(ACTION_MOVE_RIGHT);
    }
    expect(engine.applyAction(ACTION_ROTATE_CCW)).toBe(true);
  });

  it('enforces single hold swap per locked piece and restores availability after lock', () => {
    const engine = new FallbackTetrisEngine('marathon', 'tetris-hold-seed');
    const firstKind = engine.snapshot().active?.kind;
    const nextKind = engine.snapshot().next[0];

    expect(engine.applyAction(ACTION_HOLD)).toBe(true);
    expect(engine.snapshot().hold).toBe(firstKind);
    expect(engine.snapshot().active?.kind).toBe(nextKind);
    expect(engine.snapshot().hold_used).toBe(true);

    // Second hold before lock is rejected
    expect(engine.applyAction(ACTION_HOLD)).toBe(false);

    // After locking, hold is available again
    expect(engine.applyAction(ACTION_HARD_DROP)).toBe(true);
    expect(engine.snapshot().hold_used).toBe(false);
    expect(engine.applyAction(ACTION_HOLD)).toBe(true);
    expect(engine.snapshot().active?.kind).toBe(firstKind);
  });

  it('matches live simulation 1:1 when replayed via simulateTetrisReplay', () => {
    const seed = 'tetris-replay-seed-v1';
    const live = new FallbackTetrisEngine('marathon', seed);
    const events: { tick: number; action: number }[] = [];

    const script: readonly [number, number][] = [
      [1, ACTION_MOVE_LEFT],
      [2, ACTION_ROTATE_CW],
      [3, ACTION_SOFT_DROP],
      [4, ACTION_HARD_DROP],
      [5, ACTION_HOLD],
      [6, ACTION_MOVE_RIGHT],
      [7, ACTION_ROTATE_CCW],
      [8, ACTION_HARD_DROP],
      [12, ACTION_MOVE_LEFT],
      [15, ACTION_HARD_DROP],
    ];

    for (const [tick, action] of script) {
      while (live.tick() < tick && !live.isGameOver()) {
        live.stepTick();
      }
      if (!live.isGameOver()) {
        live.applyAction(action);
        events.push({ tick, action });
      }
    }
    events.push({ tick: live.tick(), action: ACTION_FINISH });

    const replayed = simulateTetrisReplay('marathon', seed, events);
    const liveSnap = live.snapshot();
    expect(replayed.score).toBe(liveSnap.score);
    expect(replayed.lines).toBe(liveSnap.lines);
    expect(replayed.pieces_locked).toBe(liveSnap.pieces_locked);
    expect(replayed.tick).toBe(liveSnap.tick);
    expect(replayed.elapsed_ms).toBe(liveSnap.elapsed_ms);
    expect(replayed.board).toEqual(liveSnap.board);
  });

  it('tracks Sprint mode elapsed_ms at fixed 50ms ticks', () => {
    const sprint = new FallbackTetrisEngine('sprint', 'tetris-sprint-timing');
    for (let i = 0; i < 10; i += 1) {
      sprint.stepTick();
    }
    expect(sprint.tick()).toBe(10);
    expect(sprint.elapsedMs()).toBe(10 * TICK_MS);
    expect(SPRINT_TARGET_LINES).toBe(40);
  });
});

describe('TetrisGame UI & ReplayView', () => {
  it('renders desktop Marathon UI, responds to sdk.input actions, and records replay', async () => {
    const runtime = createGameSdkRuntime({
      slug: 'tetris',
      modeId: 'marathon',
      env: { locale: 'en', device: 'desktop', theme: 'dark' },
      runs: {
        async start() {
          return { runToken: null, seed: 'ui-marathon-seed' };
        },
        async finish() {
          return null;
        },
      },
      autoAttachListeners: false,
    });

    render(<TetrisGame sdk={runtime.sdk} />);

    await waitFor(() => {
      expect(screen.getByTestId('tetris-ready-overlay')).toBeTruthy();
    });

    expect(screen.getByTestId('tetris-hold-panel')).toBeTruthy();
    expect(screen.getByTestId('tetris-next-panel')).toBeTruthy();
    expect(screen.getByTestId('tetris-board-canvas')).toBeTruthy();

    // Triggering an action via sdk.input transitions from ready -> playing immediately
    // without passive-effect race conditions.
    act(() => {
      runtime.input.handleKeyDown({ code: 'ArrowLeft', preventDefault: () => {} });
      runtime.input.handleKeyUp({ code: 'ArrowLeft' });
      runtime.input.handleKeyDown({ code: 'Space', preventDefault: () => {} });
      runtime.input.handleKeyUp({ code: 'Space' });
    });

    await waitFor(() => {
      expect(screen.getByTestId('tetris-game-root').getAttribute('data-phase')).toBe('playing');
    });
    const decoded = decodeReplayBinary(runtime.replay.encode());
    expect(decoded.events.length).toBeGreaterThanOrEqual(2);
    await runtime.dispose();
  });

  it('renders Sprint 40 mode, mobile TouchDPad + ArcadeButtons, RU locale, and colorblind palette', async () => {
    const runtime = createGameSdkRuntime({
      slug: 'tetris',
      modeId: 'sprint',
      env: {
        locale: 'ru',
        device: 'mobile',
        theme: 'light',
        colorblindPalette: 'deuteranopia',
        mobileControlsLayout: 'dpad_right',
      },
      runs: {
        async start() {
          return { runToken: null, seed: 'ui-sprint-seed' };
        },
        async finish() {
          return null;
        },
      },
      autoAttachListeners: false,
    });

    render(<TetrisGame sdk={runtime.sdk} />);

    await waitFor(() => {
      expect(screen.getByTestId('tetris-ready-overlay')).toBeTruthy();
    });

    expect(screen.getByTestId('tetris-mobile-controls')).toBeTruthy();
    expect(screen.getByTestId('tetris-side-stat').textContent).toContain('0 / 40');
    expect(screen.getByText('Запас')).toBeTruthy();
    expect(screen.getByText('Далее')).toBeTruthy();

    fireEvent.click(screen.getByTestId('tetris-play-button'));
    await waitFor(() => {
      expect(screen.getByTestId('tetris-game-root').getAttribute('data-phase')).toBe('playing');
    });
    await runtime.dispose();
  });

  it('renders ReplayView for a valid encoded replay and falls back gracefully on corrupted blobs', async () => {
    const runtime = createGameSdkRuntime({
      slug: 'tetris',
      modeId: 'marathon',
      env: { locale: 'en', device: 'desktop' },
      autoAttachListeners: false,
    });

    const recorder = new ReplayRecorder({ engineVersion: TETRIS_ENGINE_VERSION });
    recorder.start('tetris-replay-ui-seed', TETRIS_ENGINE_VERSION);
    recorder.record(1, ACTION_MOVE_LEFT, 0);
    recorder.record(2, ACTION_HARD_DROP, 0);
    recorder.record(4, ACTION_HARD_DROP, 0);
    recorder.record(5, ACTION_FINISH, 0);
    const blob = recorder.encode();
    expect(encodeReplayBase64(blob).length).toBeGreaterThan(0);

    const { rerender } = render(
      <ReplayView sdk={runtime.sdk} blob={blob} seed="tetris-replay-ui-seed" modeId="marathon" />,
    );

    expect(screen.getByTestId('tetris-replay-view')).toBeTruthy();
    expect(screen.getByTestId('tetris-replay-canvas')).toBeTruthy();

    const scrubber = screen.getByTestId('tetris-replay-scrubber') as HTMLInputElement;
    fireEvent.change(scrubber, { target: { value: '5' } });
    expect(screen.getByTestId('tetris-replay-ticks').textContent).toContain('5 / 5');

    fireEvent.click(screen.getByTestId('tetris-replay-speed-4'));
    expect(screen.getByTestId('tetris-replay-speed-4').getAttribute('aria-pressed')).toBe('true');

    fireEvent.click(screen.getByTestId('tetris-replay-restart'));
    expect(screen.getByTestId('tetris-replay-ticks').textContent).toContain('0 / 5');

    // Corrupted blob fallback
    rerender(
      <ReplayView
        sdk={runtime.sdk}
        blob={new Uint8Array([1, 2, 3, 4])}
        seed="tetris-replay-ui-seed"
        modeId="marathon"
      />,
    );
    expect(screen.getByTestId('tetris-replay-invalid')).toBeTruthy();
    await runtime.dispose();
  });
});
