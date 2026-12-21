import { describe, expect, it, vi } from 'vitest';
import { InputManager, isReservedKeyCode, RESERVED_FULLSCREEN_CODE } from '../input.js';
import type { GameAction } from '../types.js';

describe('InputManager', () => {
  it('maps KeyboardEvent.code (independent of layout/e.key) to abstract GameAction', () => {
    const input = new InputManager();
    const events: Array<{ action: GameAction; pressed: boolean }> = [];
    input.onAction((action, pressed) => events.push({ action, pressed }));

    const preventDefault = vi.fn();
    // Simulate Russian layout where physical KeyW produces e.key = "ц" (which is intentionally absent here)
    input.handleKeyDown({ code: 'KeyW', preventDefault });
    input.handleKeyUp({ code: 'KeyW' });

    expect(preventDefault).toHaveBeenCalledTimes(1);
    expect(events).toEqual([
      { action: 'up', pressed: true },
      { action: 'up', pressed: false },
    ]);
  });

  it('permanently reserves KeyF for Fullscreen and refuses binding it to game actions', () => {
    expect(RESERVED_FULLSCREEN_CODE).toBe('KeyF');
    expect(isReservedKeyCode('KeyF')).toBe(true);
    expect(isReservedKeyCode('KeyW')).toBe(false);

    const onFullscreenShortcut = vi.fn();
    const input = new InputManager({ onFullscreenShortcut });
    const actionSpy = vi.fn();
    input.onAction(actionSpy);

    expect(() => input.rebind('primary', ['KeyF'])).toThrow(/KeyF/);
    expect(() => input.setBindings({ pause: ['Escape', 'KeyF'] })).toThrow(/KeyF/);

    input.handleKeyDown({ code: 'KeyF' });
    input.handleKeyUp({ code: 'KeyF' });

    expect(actionSpy).not.toHaveBeenCalled();
    expect(onFullscreenShortcut).toHaveBeenCalledTimes(1);
  });

  it('supports custom rebinding and resetting to defaults', () => {
    const input = new InputManager();
    const seen: GameAction[] = [];
    input.onAction((action, pressed) => {
      if (pressed) {
        seen.push(action);
      }
    });

    input.rebind('primary', ['KeyJ']);
    input.handleKeyDown({ code: 'KeyJ' });
    input.handleKeyUp({ code: 'KeyJ' });
    expect(seen).toEqual(['primary']);

    input.resetBindings();
    input.handleKeyDown({ code: 'KeyJ' });
    expect(seen).toEqual(['primary']);
  });

  it('ignores repeat events by default, modifier chords, and editable inputs', () => {
    const input = new InputManager();
    const spy = vi.fn();
    input.onAction(spy);

    input.handleKeyDown({ code: 'ArrowLeft' });
    input.handleKeyDown({ code: 'ArrowLeft', repeat: true });
    expect(spy).toHaveBeenCalledTimes(1);

    input.handleKeyDown({ code: 'KeyR', ctrlKey: true });
    input.handleKeyDown({ code: 'KeyR', metaKey: true });
    input.handleKeyDown({ code: 'KeyR', target: { tagName: 'INPUT' } as unknown as EventTarget });
    input.handleKeyDown({
      code: 'KeyR',
      target: { isContentEditable: true } as unknown as EventTarget,
    });
    expect(spy).toHaveBeenCalledTimes(1);

    input.releaseAll();
    expect(spy).toHaveBeenLastCalledWith('left', false);
    expect(input.isActionPressed('left')).toBe(false);
  });
});
