import { describe, expect, it, vi } from 'vitest';
import { createDisabledAdsAdapter } from '../ads.js';
import { type AudioContextLike, WebAudioManager } from '../audio.js';
import { HapticsManager } from '../haptics.js';
import { createGameLoop, type VisibilityDocumentLike } from '../loop.js';
import { createGameSdkRuntime } from '../runtime.js';
import type { GameAction } from '../types.js';

function createMockAudioContext() {
  let state: AudioContextState = 'suspended';
  const oscCalls: Array<{ freq: number; wave: OscillatorType }> = [];

  const mockGain = {
    gain: {
      setValueAtTime: vi.fn(),
      exponentialRampToValueAtTime: vi.fn(),
    },
    connect: vi.fn(),
    disconnect: vi.fn(),
  };

  const ctx: AudioContextLike = {
    get state() {
      return state;
    },
    currentTime: 1,
    destination: {} as AudioNode,
    resume: vi.fn(async () => {
      state = 'running';
    }),
    close: vi.fn(async () => {
      state = 'closed';
    }),
    createOscillator: vi.fn(() => {
      const osc = {
        type: 'sine' as OscillatorType,
        frequency: {
          setValueAtTime: vi.fn((freq: number) => {
            oscCalls.push({ freq, wave: osc.type });
          }),
        },
        connect: vi.fn(),
        start: vi.fn(),
        stop: vi.fn(),
      };
      return osc as unknown as OscillatorNode;
    }),
    createGain: vi.fn(() => mockGain as unknown as GainNode),
    createBufferSource: vi.fn(
      () =>
        ({
          buffer: null,
          loop: false,
          connect: vi.fn(),
          disconnect: vi.fn(),
          start: vi.fn(),
          stop: vi.fn(),
        }) as unknown as AudioBufferSourceNode,
    ),
    decodeAudioData: vi.fn(async () => ({}) as AudioBuffer),
  };

  return { ctx, oscCalls };
}

describe('createDisabledAdsAdapter', () => {
  it('always reports unavailable and resolves with disabled reason', async () => {
    const ads = createDisabledAdsAdapter();
    expect(ads.isRewardedAvailable('continue')).toBe(false);
    expect(ads.isRewardedAvailable('boost')).toBe(false);
    await expect(ads.showRewarded('continue')).resolves.toEqual({
      rewarded: false,
      reason: 'disabled',
    });
  });
});

describe('WebAudioManager', () => {
  it('manages volume clamping, mute state, unlock, and synth beeps/cues', async () => {
    const { ctx, oscCalls } = createMockAudioContext();
    const audio = new WebAudioManager({
      masterVolume: 0.5,
      sfxVolume: 0.8,
      musicVolume: 0.4,
      createContext: () => ctx,
    });

    expect(audio.isMuted()).toBe(false);
    expect(audio.isUnlocked()).toBe(false);
    expect(audio.getEffectiveSfxVolume()).toBeCloseTo(0.4);
    expect(audio.getEffectiveMusicVolume()).toBeCloseTo(0.2);

    audio.setMasterVolume(1.5);
    expect(audio.getMasterVolume()).toBe(1);
    audio.setSfxVolume(-0.2);
    expect(audio.getSfxVolume()).toBe(0);
    audio.setSfxVolume(0.75);

    const unlocked = await audio.unlock();
    expect(unlocked).toBe(true);
    expect(audio.isUnlocked()).toBe(true);
    expect(ctx.resume).toHaveBeenCalledTimes(1);

    audio.playBeep(440, 60, 'triangle');
    audio.playCue('combo');
    expect(oscCalls.length).toBe(4);
    expect(oscCalls[0]).toEqual({ freq: 440, wave: 'triangle' });

    audio.setMuted(true);
    expect(audio.getEffectiveSfxVolume()).toBe(0);
    audio.playBeep(880, 50);
    expect(oscCalls.length).toBe(4);

    await audio.dispose();
    expect(ctx.close).toHaveBeenCalledTimes(1);
    expect(audio.isUnlocked()).toBe(false);
  });
});

describe('HapticsManager', () => {
  it('prefers Telegram HapticFeedback when present and falls back to navigator.vibrate', () => {
    const impactOccurred = vi.fn();
    const notificationOccurred = vi.fn();
    const vibrateFn = vi.fn(() => true);

    const tgHaptics = new HapticsManager({
      getTelegramHaptics: () => ({ impactOccurred, notificationOccurred }),
      vibrateFn,
    });

    tgHaptics.vibrate('tap');
    tgHaptics.vibrate('success');
    tgHaptics.vibrate('error');
    tgHaptics.vibrate([10, 20]);

    expect(impactOccurred).toHaveBeenCalledWith('light');
    expect(notificationOccurred).toHaveBeenCalledWith('success');
    expect(notificationOccurred).toHaveBeenCalledWith('error');
    expect(impactOccurred).toHaveBeenCalledWith('medium');
    expect(vibrateFn).not.toHaveBeenCalled();

    const webHaptics = new HapticsManager({
      getTelegramHaptics: () => null,
      vibrateFn,
    });
    webHaptics.vibrate('tap');
    webHaptics.vibrate('error');
    expect(vibrateFn).toHaveBeenNthCalledWith(1, 12);
    expect(vibrateFn).toHaveBeenNthCalledWith(2, [30, 40, 30, 40, 45]);

    webHaptics.setEnabled(false);
    webHaptics.vibrate('success');
    expect(vibrateFn).toHaveBeenCalledTimes(2);
  });
});

describe('createGameLoop', () => {
  it('runs fixed-timestep updates and auto-pauses when document becomes hidden', () => {
    let visibilityState: DocumentVisibilityState = 'visible';
    const listeners = new Set<() => void>();
    const visibilityDocument: VisibilityDocumentLike = {
      get visibilityState() {
        return visibilityState;
      },
      addEventListener: (_type, listener) => listeners.add(listener),
      removeEventListener: (_type, listener) => listeners.delete(listener),
    };

    const frames = new Map<number, (ts: number) => void>();
    let nextId = 1;
    const onUpdate = vi.fn();
    const onRender = vi.fn();
    const onVisibilityPause = vi.fn();

    const loop = createGameLoop({
      fixedDeltaMs: 16,
      maxDeltaMs: 64,
      onUpdate,
      onRender,
      onVisibilityPause,
      visibilityDocument,
      requestFrame: (cb) => {
        const id = nextId++;
        frames.set(id, cb);
        return id;
      },
      cancelFrame: (id) => {
        frames.delete(id);
      },
    });

    loop.start();
    expect(loop.isRunning()).toBe(true);
    expect(loop.isPaused()).toBe(false);
    expect(frames.size).toBe(1);

    const runNextFrame = (ts: number) => {
      const entry = [...frames.entries()][0];
      if (!entry) {
        return;
      }
      frames.delete(entry[0]);
      entry[1](ts);
    };

    // First frame establishes baseline timestamp
    runNextFrame(1000);
    expect(onUpdate).toHaveBeenCalledTimes(0);

    // 40ms elapsed => 2 fixed steps of 16ms + 8ms remainder (alpha = 0.5)
    runNextFrame(1040);
    expect(onUpdate).toHaveBeenCalledTimes(2);
    expect(onUpdate).toHaveBeenNthCalledWith(1, 16);
    expect(onRender).toHaveBeenLastCalledWith(0.5);

    // Tab goes hidden => pauses automatically and cancels pending RAF
    visibilityState = 'hidden';
    for (const listener of listeners) {
      listener();
    }
    expect(loop.isPaused()).toBe(true);
    expect(onVisibilityPause).toHaveBeenLastCalledWith(true);
    expect(frames.size).toBe(0);

    // Tab returns visible => resumes cleanly without giant delta spike
    visibilityState = 'visible';
    for (const listener of listeners) {
      listener();
    }
    expect(loop.isPaused()).toBe(false);
    expect(onVisibilityPause).toHaveBeenLastCalledWith(false);
    expect(frames.size).toBe(1);

    runNextFrame(5000);
    expect(onUpdate).toHaveBeenCalledTimes(2);

    loop.dispose();
    expect(loop.isRunning()).toBe(false);
    expect(listeners.size).toBe(0);
  });
});

describe('createGameSdkRuntime', () => {
  it('assembles all GameSDK v2 namespaces, rejects KeyF remap, and disposes audio/loops/listeners', async () => {
    const { ctx } = createMockAudioContext();
    const listeners = new Map<string, Set<EventListenerOrEventListenerObject>>();
    const eventTarget = {
      addEventListener: vi.fn((type: string, listener: EventListenerOrEventListenerObject) => {
        const set = listeners.get(type) ?? new Set();
        set.add(listener);
        listeners.set(type, set);
      }),
      removeEventListener: vi.fn((type: string, listener: EventListenerOrEventListenerObject) => {
        listeners.get(type)?.delete(listener);
      }),
    };

    const onScoreChange = vi.fn();
    const onSettingsUpdate = vi.fn();
    const runtime = createGameSdkRuntime({
      slug: 'tetris',
      modeId: 'marathon',
      env: { locale: 'en', platform: 'web' },
      translations: { greeting: 'Hi {{name}}' },
      hud: { onScoreChange },
      defaultSettings: { ghostPiece: true },
      onSettingsUpdate,
      audio: { createContext: () => ctx },
      eventTarget,
    });

    const { sdk } = runtime;
    expect(sdk.slug).toBe('tetris');
    expect(sdk.modeId).toBe('marathon');
    expect(sdk.auth.isGuest).toBe(true);
    expect(sdk.t('greeting', { name: 'Alex' })).toBe('Hi Alex');
    expect(sdk.format.time(83_450)).toBe('01:23.45');
    expect(sdk.assets.url('/sfx/drop.ogg')).toBe('/assets/games/tetris/sfx/drop.ogg');
    expect(sdk.ads.isRewardedAvailable('continue')).toBe(false);

    sdk.hud.setScore(1500, '1,500');
    expect(onScoreChange).toHaveBeenCalledWith(1500, '1,500');

    sdk.settings.update({ ghostPiece: false });
    expect(sdk.settings.get<{ ghostPiece: boolean }>()).toEqual({ ghostPiece: false });
    expect(onSettingsUpdate).toHaveBeenCalledWith({ ghostPiece: false });

    const run = await sdk.runs.start();
    expect(run.runToken).toBeNull();
    expect(run.seed.length).toBeGreaterThan(0);

    // Key remapping via sdk.input rejects KeyF
    expect(() => sdk.input.setBindings({ hold: ['KeyF'] })).toThrow(/KeyF/);
    sdk.input.setBindings({ hold: ['KeyH'] });
    expect(sdk.input.getBindings().hold).toEqual(['KeyH']);

    const actions: Array<{ action: GameAction; pressed: boolean }> = [];
    sdk.input.onAction((action, pressed) => actions.push({ action, pressed }));
    for (const listener of listeners.get('keydown') ?? []) {
      if (typeof listener === 'function') {
        listener({ code: 'KeyH', preventDefault: vi.fn() } as unknown as Event);
      }
    }
    expect(actions).toEqual([{ action: 'hold', pressed: true }]);

    sdk.input.resetBindings();
    expect(sdk.input.getBindings().hold).toEqual(['KeyC']);

    // Register a loop and unlock audio, then verify dispose cleans up everything.
    await runtime.audio.unlock();
    const loop = createGameLoop({
      onUpdate: vi.fn(),
      requestFrame: () => 1,
      cancelFrame: vi.fn(),
      visibilityDocument: null,
    });
    loop.start();
    runtime.registerLoop(loop);

    const pauseSpy = vi.fn();
    sdk.hud.onPauseChange(pauseSpy);
    runtime.emitPauseChange(true);
    expect(pauseSpy).toHaveBeenCalledWith(true);

    expect(listeners.get('keydown')?.size).toBe(2); // input + audio gesture unlock (or 1 after unlock)

    await runtime.dispose();
    expect(runtime.isDisposed()).toBe(true);
    expect(loop.isRunning()).toBe(false);
    expect(ctx.close).toHaveBeenCalledTimes(1);
    expect(listeners.get('keydown')?.size ?? 0).toBe(0);
    expect(listeners.get('keyup')?.size ?? 0).toBe(0);
    expect(listeners.get('blur')?.size ?? 0).toBe(0);

    // Post-dispose events are no-ops
    runtime.emitPauseChange(false);
    expect(pauseSpy).toHaveBeenCalledTimes(1);
  });
});
