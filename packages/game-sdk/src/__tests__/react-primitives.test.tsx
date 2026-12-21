// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { VisibilityDocumentLike } from '../loop.js';
import {
  ArcadeButtons,
  HiDpiCanvas,
  type HiDpiCanvasSize,
  TouchDPad,
  useGameLoop,
} from '../react/index.js';
import type { GameAction } from '../types.js';

afterEach(() => {
  cleanup();
});

interface LoopHarnessProps {
  readonly paused?: boolean;
  readonly onTick: (dtMs: number) => void;
  readonly visibilityDocument: VisibilityDocumentLike;
  readonly requestFrame: (cb: (ts: number) => void) => number;
  readonly cancelFrame: (id: number) => void;
  readonly onVisibilityPause: (paused: boolean) => void;
}

function LoopHarness({
  paused = false,
  onTick,
  visibilityDocument,
  requestFrame,
  cancelFrame,
  onVisibilityPause,
}: LoopHarnessProps) {
  useGameLoop(onTick, {
    paused,
    fixedDeltaMs: 16,
    maxDeltaMs: 64,
    visibilityDocument,
    requestFrame,
    cancelFrame,
    onVisibilityPause,
  });
  return <div data-testid="loop-active" />;
}

describe('useGameLoop', () => {
  it('auto-pauses on visibilityState=hidden and disposes cleanly on unmount', () => {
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
    const cancelFrame = vi.fn((id: number) => {
      frames.delete(id);
    });
    const requestFrame = vi.fn((cb: (ts: number) => void) => {
      const id = nextId++;
      frames.set(id, cb);
      return id;
    });

    const onTick = vi.fn();
    const onVisibilityPause = vi.fn();

    const flushFrame = (ts: number) => {
      const entries = [...frames.entries()];
      frames.clear();
      for (const [, cb] of entries) {
        cb(ts);
      }
    };

    const { unmount } = render(
      <LoopHarness
        onTick={onTick}
        visibilityDocument={visibilityDocument}
        requestFrame={requestFrame}
        cancelFrame={cancelFrame}
        onVisibilityPause={onVisibilityPause}
      />,
    );
    expect(listeners.size).toBe(1);

    flushFrame(0);
    flushFrame(32);
    expect(onTick).toHaveBeenCalledTimes(2);

    // Tab goes hidden -> loop pauses and cancels pending rAF
    visibilityState = 'hidden';
    for (const listener of listeners) {
      listener();
    }
    expect(onVisibilityPause).toHaveBeenLastCalledWith(true);
    expect(frames.size).toBe(0);

    // Tab becomes visible again -> resumes scheduling
    visibilityState = 'visible';
    for (const listener of listeners) {
      listener();
    }
    expect(onVisibilityPause).toHaveBeenLastCalledWith(false);
    expect(frames.size).toBe(1);

    unmount();
    expect(frames.size).toBe(0);
    expect(listeners.size).toBe(0);
    expect(cancelFrame).toHaveBeenCalled();
  });
});

describe('<HiDpiCanvas />', () => {
  it('scales backing store by window.devicePixelRatio via ResizeObserver with zero overflow', () => {
    const originalDpr = window.devicePixelRatio;
    const originalRO = globalThis.ResizeObserver;

    Object.defineProperty(window, 'devicePixelRatio', {
      configurable: true,
      value: 2,
    });

    let observerCallback: ResizeObserverCallback | null = null;
    const disconnect = vi.fn();
    class MockResizeObserver {
      constructor(cb: ResizeObserverCallback) {
        observerCallback = cb;
      }
      observe = vi.fn();
      unobserve = vi.fn();
      disconnect = disconnect;
    }
    globalThis.ResizeObserver = MockResizeObserver as unknown as typeof ResizeObserver;

    const resizes: HiDpiCanvasSize[] = [];
    const { unmount } = render(
      <HiDpiCanvas
        data-testid="arcade-canvas"
        scale2dContext={false}
        onResize={(size) => resizes.push(size)}
      />,
    );

    const canvas = screen.getByTestId('arcade-canvas') as HTMLCanvasElement;
    expect(canvas.style.maxWidth).toBe('100%');
    expect(canvas.style.touchAction).toBe('none');

    const triggerResize = observerCallback as ResizeObserverCallback | null;
    expect(triggerResize).not.toBeNull();
    triggerResize?.(
      [
        {
          contentRect: { width: 320, height: 240 } as DOMRectReadOnly,
          target: canvas.parentElement as Element,
        } as ResizeObserverEntry,
      ],
      {} as ResizeObserver,
    );

    expect(canvas.width).toBe(640);
    expect(canvas.height).toBe(480);
    expect(canvas.style.width).toBe('320px');
    expect(canvas.style.height).toBe('240px');
    expect(resizes).toEqual([
      { cssWidth: 320, cssHeight: 240, pixelWidth: 640, pixelHeight: 480, dpr: 2 },
    ]);

    unmount();
    expect(disconnect).toHaveBeenCalledTimes(1);

    Object.defineProperty(window, 'devicePixelRatio', {
      configurable: true,
      value: originalDpr,
    });
    globalThis.ResizeObserver = originalRO;
  });
});

describe('<TouchDPad />', () => {
  it('emits directional actions on pointerDown/pointerUp/pointerCancel with haptics and touch-action: none', () => {
    const events: Array<{ action: GameAction; pressed: boolean }> = [];
    const vibrate = vi.fn();

    render(
      <TouchDPad
        onAction={(action, pressed) => events.push({ action, pressed })}
        haptics={{ vibrate }}
      />,
    );

    const upButton = screen.getByRole('button', { name: 'Up' });
    const leftButton = screen.getByRole('button', { name: 'Left' });
    expect(upButton.style.touchAction).toBe('none');

    fireEvent.pointerDown(upButton, { pointerId: 1 });
    expect(upButton.getAttribute('aria-pressed')).toBe('true');
    fireEvent.pointerUp(upButton, { pointerId: 1 });
    expect(upButton.getAttribute('aria-pressed')).toBe('false');

    fireEvent.pointerDown(leftButton, { pointerId: 2 });
    fireEvent.pointerCancel(leftButton, { pointerId: 2 });

    expect(vibrate).toHaveBeenCalledTimes(2);
    expect(vibrate).toHaveBeenCalledWith('tap');
    expect(events).toEqual([
      { action: 'up', pressed: true },
      { action: 'up', pressed: false },
      { action: 'left', pressed: true },
      { action: 'left', pressed: false },
    ]);
  });
});

describe('<ArcadeButtons />', () => {
  it('renders configurable tactile presets with aria-labels and handles pointerDown/pointerUp', () => {
    const events: Array<{ action: GameAction; pressed: boolean }> = [];
    const vibrate = vi.fn();

    render(
      <ArcadeButtons
        buttons={['rotate', 'drop', 'hold', 'action', 'pause']}
        onAction={(action, pressed) => events.push({ action, pressed })}
        haptics={{ vibrate }}
      />,
    );

    const rotateBtn = screen.getByRole('button', { name: 'Rotate' });
    const dropBtn = screen.getByRole('button', { name: 'Drop' });
    const holdBtn = screen.getByRole('button', { name: 'Hold' });
    const actionBtn = screen.getByRole('button', { name: 'Action' });
    const pauseBtn = screen.getByRole('button', { name: 'Pause' });

    expect(rotateBtn.style.touchAction).toBe('none');
    expect(holdBtn.getAttribute('data-action')).toBe('hold');
    expect(actionBtn.getAttribute('data-action')).toBe('primary');
    expect(pauseBtn.getAttribute('data-action')).toBe('pause');

    fireEvent.pointerDown(rotateBtn, { pointerId: 10 });
    fireEvent.pointerUp(rotateBtn, { pointerId: 10 });

    fireEvent.pointerDown(dropBtn, { pointerId: 11 });
    fireEvent.pointerCancel(dropBtn, { pointerId: 11 });

    expect(vibrate).toHaveBeenCalledTimes(2);
    expect(events).toEqual([
      { action: 'rotate_cw', pressed: true },
      { action: 'rotate_cw', pressed: false },
      { action: 'hard_drop', pressed: true },
      { action: 'hard_drop', pressed: false },
    ]);
  });
});
