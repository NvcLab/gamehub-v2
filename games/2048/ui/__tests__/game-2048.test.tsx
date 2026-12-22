import '@testing-library/jest-dom/vitest';
import { createGameSdkRuntime, parseGameManifest, ReplayRecorder } from '@gamehub/game-sdk';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import manifestJson from '../../game.json';
import {
  ACTION_DOWN,
  ACTION_FINISH,
  ACTION_LEFT,
  ACTION_RIGHT,
  ACTION_UP,
  ENGINE_2048_VERSION,
  Fallback2048Engine,
  simulate2048Replay,
} from '../engine-bridge.js';
import Game2048 from '../Game.js';
import { ReplayView } from '../ReplayView.js';

afterEach(() => {
  cleanup();
});

describe('2048 manifest & deterministic engine', () => {
  it('validates games/2048/game.json against GameManifestSchema', () => {
    const parsed = parseGameManifest(manifestJson);
    expect(parsed.slug).toBe('2048');
    expect(parsed.engineVersion).toBe(1);
    expect(parsed.category).toBe('puzzle');
    expect(parsed.accent).toBe('amber');
    expect(parsed.anticheat.strategy).toBe('deterministic_replay');
    expect(parsed.saves.enabled).toBe(true);
    expect(parsed.daily?.enabled).toBe(true);
    expect(parsed.daily?.defaultModeId).toBe('classic');
    expect(parsed.modes.map((m) => m.id)).toEqual(['classic', 'big']);
    expect(parsed.achievements).toHaveLength(3);
  });

  it('produces identical deterministic initial spawns for matching seeds across 4x4 and 5x5', () => {
    const a4 = new Fallback2048Engine('classic', '2048-determinism-seed');
    const b4 = new Fallback2048Engine('classic', '2048-determinism-seed');
    const c4 = new Fallback2048Engine('classic', '2048-determinism-seed-other');

    expect(a4.snapshot().board).toEqual(b4.snapshot().board);
    expect(a4.snapshot().board).not.toEqual(c4.snapshot().board);
    expect(a4.snapshot().board).toHaveLength(16);
    expect(a4.snapshot().board.filter((v) => v > 0)).toHaveLength(2);

    const a5 = new Fallback2048Engine('big', '2048-big-seed');
    const b5 = new Fallback2048Engine('big', '2048-big-seed');
    expect(a5.snapshot().size).toBe(5);
    expect(a5.snapshot().board).toHaveLength(25);
    expect(a5.snapshot().board).toEqual(b5.snapshot().board);
    expect(a5.snapshot().board.filter((v) => v > 0)).toHaveLength(2);
  });

  it('reproduces interactive 4x4 and 5x5 gameplay identically via simulate2048Replay', () => {
    const actions = [ACTION_LEFT, ACTION_DOWN, ACTION_RIGHT, ACTION_UP];

    for (const mode of ['classic', 'big'] as const) {
      const seed = `2048-replay-parity-${mode}`;
      const engine = new Fallback2048Engine(mode, seed);
      const events: { tick: number; action: number }[] = [];

      for (let i = 0; i < 40 && !engine.isGameOver(); i += 1) {
        const action = actions[i % actions.length] ?? ACTION_LEFT;
        if (engine.applyMove(action)) {
          events.push({ tick: engine.moves(), action });
        }
      }
      events.push({ tick: engine.moves(), action: ACTION_FINISH });

      const replayed = simulate2048Replay(mode, seed, events);
      expect(replayed).toEqual(engine.snapshot());
      expect(replayed.moves).toBeGreaterThan(0);

      // Mid-replay scrubbing parity
      const midMove = Math.floor(replayed.moves / 2);
      const midSnap = simulate2048Replay(mode, seed, events, midMove);
      expect(midSnap.moves).toBe(midMove);
    }
  });
});

describe('Game2048 UI component', () => {
  it('renders 4x4 board, reacts to SDK actions, updates HUD, and persists saves', async () => {
    const onScoreChange = vi.fn();
    const onMetricsChange = vi.fn();
    const onPlayingChange = vi.fn();

    const runtime = createGameSdkRuntime({
      slug: '2048',
      modeId: 'classic',
      env: { locale: 'en', device: 'desktop' },
      hud: {
        onScoreChange,
        onMetricsChange,
        onPlayingChange,
      },
      runs: {
        async start() {
          return { runToken: 'tok-1', seed: 'ui-2048-seed-classic' };
        },
        async finish() {
          return null;
        },
      },
      autoAttachListeners: false,
    });

    render(<Game2048 sdk={runtime.sdk} />);

    const board = await screen.findByTestId('game-2048-board');
    expect(board).toHaveAttribute('data-board-size', '4');
    expect(onPlayingChange).toHaveBeenCalledWith(true);
    expect(onScoreChange).toHaveBeenCalledWith(0, '0');
    expect(onMetricsChange).toHaveBeenCalled();

    // Dispatch SDK directional actions via InputManager
    act(() => {
      runtime.sdk.input.triggerAction?.('left', true);
      runtime.sdk.input.triggerAction?.('down', true);
      runtime.sdk.input.triggerAction?.('right', true);
    });

    await waitFor(() => {
      expect(screen.getByTestId('game-2048-saved-indicator')).toBeInTheDocument();
    });

    await runtime.dispose();
  });

  it('renders 5x5 board with mobile touch D-Pad when enabled and Russian copy', async () => {
    const runtime = createGameSdkRuntime({
      slug: '2048',
      modeId: 'big',
      env: {
        locale: 'ru',
        device: 'mobile',
        colorblindPalette: 'deuteranopia',
        mobileControlsLayout: 'dpad_right',
      },
      runs: {
        async start() {
          return { runToken: null, seed: 'ui-2048-seed-big' };
        },
        async finish() {
          return null;
        },
      },
      autoAttachListeners: false,
    });

    render(<Game2048 sdk={runtime.sdk} />);

    const board = await screen.findByTestId('game-2048-board');
    expect(board).toHaveAttribute('data-board-size', '5');
    expect(screen.getByTestId('game-2048-mobile-dpad')).toBeInTheDocument();
    expect(screen.getByText('Большое 5×5')).toBeInTheDocument();

    await runtime.dispose();
  });
});

describe('2048 ReplayView component', () => {
  it('decodes replay binary blob, supports speed toggles, restart, and move scrubber', async () => {
    const user = userEvent.setup();
    const seed = '2048-replay-view-seed';
    const engine = new Fallback2048Engine('classic', seed);
    const recorder = new ReplayRecorder({ engineVersion: ENGINE_2048_VERSION });
    recorder.start(seed, ENGINE_2048_VERSION);

    const sequence = [ACTION_LEFT, ACTION_DOWN, ACTION_RIGHT, ACTION_UP, ACTION_LEFT, ACTION_DOWN];
    for (const action of sequence) {
      if (engine.applyMove(action)) {
        recorder.record(engine.moves(), action, 0);
      }
    }
    recorder.record(engine.moves(), ACTION_FINISH, 0);
    const totalMoves = engine.moves();
    const blob = recorder.encode();

    const runtime = createGameSdkRuntime({
      slug: '2048',
      modeId: 'classic',
      env: { locale: 'en', device: 'desktop' },
      autoAttachListeners: false,
    });

    render(<ReplayView sdk={runtime.sdk} blob={blob} seed={seed} modeId="classic" />);

    expect(screen.getByTestId('game-2048-replay-view')).toBeInTheDocument();
    expect(screen.getByTestId('game-2048-replay-board')).toBeInTheDocument();
    expect(screen.getByTestId('game-2048-replay-move')).toHaveTextContent(`Move 0 / ${totalMoves}`);

    const speed4x = screen.getByTestId('game-2048-replay-speed-4x');
    await user.click(speed4x);
    expect(speed4x).toHaveAttribute('aria-pressed', 'true');

    const scrubber = screen.getByTestId('game-2048-replay-scrubber');
    const target = Math.max(1, Math.min(2, totalMoves));
    fireEvent.change(scrubber, { target: { value: String(target) } });
    expect(screen.getByTestId('game-2048-replay-move')).toHaveTextContent(
      `Move ${target} / ${totalMoves}`,
    );

    await user.click(screen.getByTestId('game-2048-replay-restart'));
    expect(screen.getByTestId('game-2048-replay-move')).toHaveTextContent(`Move 0 / ${totalMoves}`);

    await runtime.dispose();
  });

  it('renders graceful fallback message when replay blob is corrupted', async () => {
    const runtime = createGameSdkRuntime({
      slug: '2048',
      modeId: 'classic',
      env: { locale: 'en', device: 'desktop' },
      autoAttachListeners: false,
    });

    render(
      <ReplayView
        sdk={runtime.sdk}
        blob={new Uint8Array([1, 2, 3, 4])}
        seed="corrupted"
        modeId="classic"
      />,
    );

    expect(screen.getByTestId('game-2048-replay-invalid')).toBeInTheDocument();
    await runtime.dispose();
  });
});
