import '@testing-library/jest-dom/vitest';
import { createGameSdkRuntime, parseGameManifest, ReplayRecorder } from '@gamehub/game-sdk';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import manifestJson from '../../game.json';
import {
  ACTION_DOWN,
  ACTION_FINISH,
  ACTION_LEFT,
  ACTION_RIGHT,
  ACTION_UP,
  FallbackSnakeEngine,
  SNAKE_ENGINE_VERSION,
  simulateSnakeReplay,
} from '../engine-bridge.js';
import SnakeGame from '../Game.js';
import { ReplayView } from '../ReplayView.js';

afterEach(() => {
  cleanup();
});

describe('Snake manifest & deterministic engine', () => {
  it('validates games/snake/game.json against GameManifestSchema', () => {
    const parsed = parseGameManifest(manifestJson);
    expect(parsed.slug).toBe('snake');
    expect(parsed.engineVersion).toBe(1);
    expect(parsed.anticheat.strategy).toBe('deterministic_replay');
    expect(parsed.modes.map((m) => m.id)).toEqual(['classic', 'wrap']);
    expect(parsed.achievements.length).toBeGreaterThanOrEqual(3);
  });

  it('produces identical deterministic food spawns for identical seeds', () => {
    const a = new FallbackSnakeEngine('classic', 'snake-determinism-v1');
    const b = new FallbackSnakeEngine('classic', 'snake-determinism-v1');
    const c = new FallbackSnakeEngine('classic', 'snake-determinism-v2');

    expect(a.snapshot().food).toEqual(b.snapshot().food);
    expect(a.snapshot().food).not.toBeNull();
    expect(a.snapshot().food).not.toEqual(c.snapshot().food);
  });

  it('enforces wall collision in classic mode and toroidal survival in wrap mode', () => {
    const classic = new FallbackSnakeEngine('classic', 'wall-vs-wrap');
    const wrap = new FallbackSnakeEngine('wrap', 'wall-vs-wrap');

    for (let i = 0; i < 15; i += 1) {
      classic.stepTick();
      wrap.stepTick();
    }

    expect(classic.isGameOver()).toBe(true);
    expect(classic.snapshot().game_over_reason).toBe('wall_collision');
    expect(wrap.isGameOver()).toBe(false);
    expect(wrap.snapshot().game_over_reason).toBeNull();
  });

  it('prevents 180-degree self-reversal within a single tick via input buffering', () => {
    const engine = new FallbackSnakeEngine('classic', 'no-reverse');
    expect(engine.snapshot().direction).toBe('right');

    expect(engine.queueDirection(ACTION_LEFT)).toBe(false);
    expect(engine.queueDirection(ACTION_UP)).toBe(true);
    expect(engine.queueDirection(ACTION_LEFT)).toBe(true);

    expect(engine.stepTick()).toBe(true);
    expect(engine.snapshot().direction).toBe('up');
    expect(engine.isGameOver()).toBe(false);

    expect(engine.stepTick()).toBe(true);
    expect(engine.snapshot().direction).toBe('left');
    expect(engine.isGameOver()).toBe(false);
  });

  it('reproduces interactive gameplay identically via simulateSnakeReplay', () => {
    const seed = 'snake-replay-parity-2026';
    const engine = new FallbackSnakeEngine('wrap', seed);
    const events: { tick: number; action: number }[] = [];

    const turns = [
      { tick: 2, action: ACTION_UP },
      { tick: 6, action: ACTION_LEFT },
      { tick: 11, action: ACTION_DOWN },
      { tick: 15, action: ACTION_RIGHT },
    ];
    let turnIdx = 0;

    for (let step = 0; step < 30 && !engine.isGameOver(); step += 1) {
      const nextTurn = turns[turnIdx];
      if (nextTurn && nextTurn.tick === engine.tick()) {
        if (engine.queueDirection(nextTurn.action)) {
          events.push({ tick: engine.tick(), action: nextTurn.action });
        }
        turnIdx += 1;
      }
      engine.stepTick();
    }
    events.push({ tick: engine.tick(), action: ACTION_FINISH });

    const replayed = simulateSnakeReplay('wrap', seed, events);
    expect(replayed).toEqual(engine.snapshot());
  });
});

describe('SnakeGame UI component', () => {
  it('renders canvas stage, starts on user action, and updates SDK HUD', async () => {
    const user = userEvent.setup();
    const onScoreChange = vi.fn();
    const onMetricsChange = vi.fn();
    const onPlayingChange = vi.fn();

    const runtime = createGameSdkRuntime({
      slug: 'snake',
      modeId: 'classic',
      env: { locale: 'en', device: 'desktop' },
      hud: {
        onScoreChange,
        onMetricsChange,
        onPlayingChange,
      },
      runs: {
        async start() {
          return { runToken: null, seed: 'ui-test-seed' };
        },
        async finish() {
          return null;
        },
      },
      autoAttachListeners: false,
    });

    render(<SnakeGame sdk={runtime.sdk} />);

    expect(await screen.findByTestId('snake-ready-overlay')).toBeInTheDocument();
    expect(screen.getByTestId('snake-canvas')).toBeInTheDocument();
    expect(onScoreChange).toHaveBeenCalledWith(0, '0');
    expect(onMetricsChange).toHaveBeenCalled();

    await user.click(screen.getByTestId('snake-start-button'));

    await waitFor(() => {
      expect(screen.queryByTestId('snake-ready-overlay')).not.toBeInTheDocument();
    });
    expect(onPlayingChange).toHaveBeenCalledWith(true);

    await runtime.dispose();
  });

  it('renders mobile TouchDPad on mobile devices when enabled and supports Russian locale', async () => {
    const runtime = createGameSdkRuntime({
      slug: 'snake',
      modeId: 'wrap',
      env: { locale: 'ru', device: 'mobile', mobileControlsLayout: 'dpad_right' },
      runs: {
        async start() {
          return { runToken: null, seed: 'ru-mobile-seed' };
        },
        async finish() {
          return null;
        },
      },
      autoAttachListeners: false,
    });

    render(<SnakeGame sdk={runtime.sdk} />);

    expect(await screen.findByTestId('snake-mobile-dpad')).toBeInTheDocument();
    expect(screen.getByTestId('snake-start-button')).toHaveTextContent('Начать забег');

    await runtime.dispose();
  });
});

describe('Snake ReplayView component', () => {
  it('decodes replay binary blob, supports speed toggles and tick scrubber', async () => {
    const user = userEvent.setup();
    const seed = 'replay-view-seed';
    const recorder = new ReplayRecorder({ engineVersion: SNAKE_ENGINE_VERSION });
    recorder.start(seed, SNAKE_ENGINE_VERSION);
    recorder.record(1, ACTION_UP, 0);
    recorder.record(4, ACTION_LEFT, 0);
    recorder.record(12, ACTION_FINISH, 0);
    const blob = recorder.encode();

    const runtime = createGameSdkRuntime({
      slug: 'snake',
      modeId: 'classic',
      env: { locale: 'en', device: 'desktop' },
      autoAttachListeners: false,
    });

    render(<ReplayView sdk={runtime.sdk} blob={blob} seed={seed} modeId="classic" />);

    expect(screen.getByTestId('snake-replay-view')).toBeInTheDocument();
    expect(screen.getByTestId('snake-replay-canvas')).toBeInTheDocument();
    expect(screen.getByTestId('snake-replay-tick')).toHaveTextContent('Tick 0 / 12');

    // Toggle speed to 4x
    const speed4x = screen.getByTestId('snake-replay-speed-4x');
    await user.click(speed4x);
    expect(speed4x).toHaveAttribute('aria-pressed', 'true');

    // Scrub to tick 6
    const scrubber = screen.getByTestId('snake-replay-scrubber');
    fireEvent.change(scrubber, { target: { value: '6' } });
    expect(screen.getByTestId('snake-replay-tick')).toHaveTextContent('Tick 6 / 12');

    // Restart resets tick back to 0
    await user.click(screen.getByTestId('snake-replay-restart'));
    expect(screen.getByTestId('snake-replay-tick')).toHaveTextContent('Tick 0 / 12');

    await runtime.dispose();
  });

  it('renders graceful fallback message when replay blob is corrupted', async () => {
    const runtime = createGameSdkRuntime({
      slug: 'snake',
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

    expect(screen.getByTestId('snake-replay-invalid')).toBeInTheDocument();
    await runtime.dispose();
  });
});
