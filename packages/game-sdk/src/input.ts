import { GAME_ACTIONS, type GameAction, type GameInput, type KeyBindings } from './types.js';

/**
 * KeyF is permanently reserved by the GameHub platform for toggling Fullscreen.
 * Games and custom keybindings must never intercept or bind KeyF.
 */
export const RESERVED_FULLSCREEN_CODE = 'KeyF' as const;

export const DEFAULT_KEY_BINDINGS: Readonly<Record<GameAction, readonly string[]>> = {
  up: ['ArrowUp', 'KeyW'],
  down: ['ArrowDown', 'KeyS'],
  left: ['ArrowLeft', 'KeyA'],
  right: ['ArrowRight', 'KeyD'],
  primary: ['Space', 'Enter'],
  secondary: ['ShiftLeft', 'ShiftRight', 'KeyX'],
  rotate_cw: ['ArrowUp', 'KeyE'],
  rotate_ccw: ['KeyZ', 'KeyQ'],
  hard_drop: ['Space'],
  hold: ['KeyC'],
  pause: ['Escape', 'KeyP'],
  restart: ['KeyR'],
};

export interface KeyboardLikeEvent {
  readonly code: string;
  readonly repeat?: boolean;
  readonly ctrlKey?: boolean;
  readonly metaKey?: boolean;
  readonly altKey?: boolean;
  readonly target?: EventTarget | null;
  preventDefault?: () => void;
}

export interface InputManagerOptions {
  readonly bindings?: KeyBindings;
  readonly preventDefaultOnMatch?: boolean;
  readonly allowRepeat?: boolean;
  readonly onFullscreenShortcut?: () => void;
}

export function isReservedKeyCode(code: string): boolean {
  return code === RESERVED_FULLSCREEN_CODE;
}

function isEditableTarget(target: EventTarget | null | undefined): boolean {
  if (!target || typeof target !== 'object') {
    return false;
  }
  const candidate = target as { tagName?: unknown; isContentEditable?: unknown };
  if (candidate.isContentEditable === true) {
    return true;
  }
  if (typeof candidate.tagName === 'string') {
    const tag = candidate.tagName.toUpperCase();
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
  }
  return false;
}

function cloneBindings(
  source: Readonly<Record<GameAction, readonly string[]>>,
): Record<GameAction, string[]> {
  const result = {} as Record<GameAction, string[]>;
  for (const action of GAME_ACTIONS) {
    result[action] = [...source[action]];
  }
  return result;
}

export class InputManager implements GameInput {
  private bindings: Record<GameAction, string[]>;
  private readonly codeToActions = new Map<string, GameAction[]>();
  private readonly listeners = new Set<(action: GameAction, pressed: boolean) => void>();
  private readonly pressedActions = new Set<GameAction>();
  private readonly preventDefaultOnMatch: boolean;
  private readonly allowRepeat: boolean;
  private readonly onFullscreenShortcut?: () => void;
  private detachFn: (() => void) | null = null;

  constructor(options: InputManagerOptions = {}) {
    this.preventDefaultOnMatch = options.preventDefaultOnMatch ?? true;
    this.allowRepeat = options.allowRepeat ?? false;
    this.onFullscreenShortcut = options.onFullscreenShortcut;
    this.bindings = cloneBindings(DEFAULT_KEY_BINDINGS);
    if (options.bindings) {
      this.setBindings(options.bindings);
    } else {
      this.rebuildLookup();
    }
  }

  public getBindings(): Readonly<Record<GameAction, readonly string[]>> {
    return cloneBindings(this.bindings);
  }

  public setBindings(patch: KeyBindings): void {
    const next = cloneBindings(this.bindings);
    for (const action of GAME_ACTIONS) {
      const codes = patch[action];
      if (!codes) {
        continue;
      }
      const sanitized: string[] = [];
      for (const code of codes) {
        if (isReservedKeyCode(code)) {
          throw new Error(
            `Cannot bind reserved key code "${RESERVED_FULLSCREEN_CODE}" to action "${action}"`,
          );
        }
        if (code.length > 0 && !sanitized.includes(code)) {
          sanitized.push(code);
        }
      }
      next[action] = sanitized;
    }
    this.bindings = next;
    this.rebuildLookup();
  }

  public rebind(action: GameAction, codes: readonly string[]): void {
    this.setBindings({ [action]: codes });
  }

  public resetBindings(): void {
    this.bindings = cloneBindings(DEFAULT_KEY_BINDINGS);
    this.rebuildLookup();
  }

  public onAction(cb: (action: GameAction, pressed: boolean) => void): () => void {
    this.listeners.add(cb);
    return () => {
      this.listeners.delete(cb);
    };
  }

  public isActionPressed(action: GameAction): boolean {
    return this.pressedActions.has(action);
  }

  public triggerAction(action: GameAction, pressed: boolean): void {
    if (pressed) {
      this.pressedActions.add(action);
    } else {
      this.pressedActions.delete(action);
    }
    for (const listener of this.listeners) {
      listener(action, pressed);
    }
  }

  public releaseAll(): void {
    if (this.pressedActions.size === 0) {
      return;
    }
    const active = [...this.pressedActions];
    this.pressedActions.clear();
    for (const action of active) {
      for (const listener of this.listeners) {
        listener(action, false);
      }
    }
  }

  public handleKeyDown = (event: KeyboardLikeEvent): void => {
    if (event.ctrlKey || event.metaKey || event.altKey) {
      return;
    }
    if (isEditableTarget(event.target)) {
      return;
    }

    const code = event.code;
    if (isReservedKeyCode(code)) {
      if (!event.repeat) {
        this.onFullscreenShortcut?.();
      }
      return;
    }

    const actions = this.codeToActions.get(code);
    if (!actions || actions.length === 0) {
      return;
    }

    if (this.preventDefaultOnMatch) {
      event.preventDefault?.();
    }
    if (event.repeat && !this.allowRepeat) {
      return;
    }

    for (const action of actions) {
      if (!this.allowRepeat && this.pressedActions.has(action)) {
        continue;
      }
      this.triggerAction(action, true);
    }
  };

  public handleKeyUp = (event: KeyboardLikeEvent): void => {
    const code = event.code;
    if (isReservedKeyCode(code)) {
      return;
    }

    const actions = this.codeToActions.get(code);
    if (!actions || actions.length === 0) {
      return;
    }

    for (const action of actions) {
      if (this.pressedActions.has(action)) {
        this.triggerAction(action, false);
      }
    }
  };

  public attach(
    target: Pick<EventTarget, 'addEventListener' | 'removeEventListener'> | null = typeof window !==
    'undefined'
      ? window
      : null,
  ): () => void {
    this.detach();
    if (!target) {
      return () => {};
    }

    const onKeyDown = (event: Event) => {
      this.handleKeyDown(event as unknown as KeyboardLikeEvent);
    };
    const onKeyUp = (event: Event) => {
      this.handleKeyUp(event as unknown as KeyboardLikeEvent);
    };
    const onBlur = () => {
      this.releaseAll();
    };

    target.addEventListener('keydown', onKeyDown);
    target.addEventListener('keyup', onKeyUp);
    target.addEventListener('blur', onBlur);

    const detach = () => {
      target.removeEventListener('keydown', onKeyDown);
      target.removeEventListener('keyup', onKeyUp);
      target.removeEventListener('blur', onBlur);
      this.releaseAll();
      this.detachFn = null;
    };

    this.detachFn = detach;
    return detach;
  }

  public detach(): void {
    this.detachFn?.();
  }

  private rebuildLookup(): void {
    this.codeToActions.clear();
    for (const action of GAME_ACTIONS) {
      for (const code of this.bindings[action]) {
        if (isReservedKeyCode(code)) {
          continue;
        }
        const existing = this.codeToActions.get(code);
        if (existing) {
          existing.push(action);
        } else {
          this.codeToActions.set(code, [action]);
        }
      }
    }
  }
}
