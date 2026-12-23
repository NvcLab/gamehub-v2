export type GamePlatform = 'web' | 'pwa' | 'tg_miniapp';
export type GameLocale = 'en' | 'ru';
export type GameTheme = 'dark' | 'light';
export type GameDevice = 'desktop' | 'mobile';
export type ColorblindPalette = 'none' | 'protanopia' | 'deuteranopia' | 'tritanopia';
export type MobileControlsLayout = 'dpad_right' | 'dpad_left' | 'swipe_only';

export const GAME_ACTIONS = [
  'up',
  'down',
  'left',
  'right',
  'primary',
  'secondary',
  'rotate_cw',
  'rotate_ccw',
  'hard_drop',
  'hold',
  'pause',
  'restart',
] as const;

export type GameAction = (typeof GAME_ACTIONS)[number];

export type KeyBindings = Partial<Record<GameAction, readonly string[]>>;

export interface DailyContext {
  readonly date: string;
  readonly seed: string;
  readonly isArchive: boolean;
}

export interface ChallengeContext {
  readonly runId: string;
  readonly targetScore: number;
  readonly seed: string;
  readonly challengerName: string;
}

export interface GameHintLimits {
  readonly enabled: boolean;
  readonly free?: number;
  readonly rewarded?: number;
}

export interface GameEnv {
  readonly platform: GamePlatform;
  readonly locale: GameLocale;
  readonly theme: GameTheme;
  readonly device: GameDevice;
  readonly isFullscreen: boolean;
  readonly reducedMotion: boolean;
  readonly colorblindPalette: ColorblindPalette;
  readonly mobileControlsLayout?: MobileControlsLayout;
  readonly hintLimits?: GameHintLimits;
  readonly daily: DailyContext | null;
  readonly challenge: ChallengeContext | null;
  readonly initialRoomCode: string | null;
}

export interface GameUser {
  readonly id: string;
  readonly username: string;
  readonly displayName: string;
  readonly avatarUrl?: string;
  readonly level: number;
}

export interface GameAuth {
  readonly isGuest: boolean;
  readonly user: GameUser | null;
  promptSignIn: (reason?: string) => void;
}

export interface GameFormat {
  time: (ms: number) => string;
  number: (n: number) => string;
  compact: (n: number) => string;
}

export interface HudMetric {
  readonly label: string;
  readonly value: string | number;
}

export interface UnlockedAchievementSummary {
  readonly id: string;
  readonly tier?: number;
  readonly xpReward: number;
  readonly icon: string;
  readonly title: string;
}

export interface GameSummaryPayload {
  readonly score: number;
  readonly formattedScore?: string;
  readonly isNewBest?: boolean;
  readonly outcome?: 'win' | 'loss' | 'draw' | 'finished';
  readonly rank?: number | null;
  readonly totalPlayers?: number | null;
  readonly xpGained?: number;
  readonly unlockedAchievements?: readonly UnlockedAchievementSummary[];
  readonly metrics?: readonly HudMetric[];
  readonly challengeSeed?: string;
  readonly runId?: string | null;
}

export interface GameHud {
  setScore: (score: number, formatted?: string) => void;
  setMetrics: (items: readonly HudMetric[]) => void;
  setPlaying: (active: boolean) => void;
  toast: (message: string, kind?: 'info' | 'success' | 'warning') => void;
  onPauseChange: (cb: (paused: boolean) => void) => () => void;
  onRestart: (cb: () => void) => () => void;
  showSummary: (summary: GameSummaryPayload) => void;
}

export interface GameSettings {
  get: <T extends Record<string, unknown>>() => T;
  update: <T extends Record<string, unknown>>(patch: Partial<T>) => void;
}

export interface GameAssets {
  url: (relativePath: string) => string;
}

export interface RunStartResult {
  readonly runToken: string | null;
  readonly seed: string;
}

export interface RunFinishPayload {
  readonly runToken: string | null;
  readonly modeId?: string;
  readonly score: number;
  readonly durationMs: number;
  readonly replay?: Uint8Array;
  readonly metadata?: Record<string, unknown>;
}

export interface RunResult {
  readonly runId: string;
  readonly score: number;
  readonly isNewBest: boolean;
  readonly rank: number | null;
  readonly totalPlayers: number | null;
  readonly xpGained: number;
  readonly anticheatStatus: 'verified' | 'flagged' | 'rejected';
  readonly unlockedAchievements: readonly UnlockedAchievementSummary[];
}

export interface GameRuns {
  start: (modeId?: string) => Promise<RunStartResult>;
  finish: (payload: RunFinishPayload) => Promise<RunResult | null>;
}

export interface GameReplay {
  start?: (seed: string, engineVersion?: number) => void;
  stop?: () => void;
  reset: () => void;
  record: (tick: number, actionBits: number, payload?: number) => void;
  encode: () => Uint8Array;
  toBinary?: () => Uint8Array;
}

export type SaveConflictResolution = 'use_local' | 'use_server';

export interface SaveRecord<T> {
  readonly schemaVersion: number;
  readonly revision: number;
  readonly deviceLabel: string;
  readonly updatedAt: string;
  readonly data: T;
}

export interface SaveConflict<T = unknown> {
  readonly local: SaveRecord<T>;
  readonly remote: SaveRecord<T>;
  readonly remoteElapsedSec?: number;
}

export interface SaveLoadResult<T> {
  readonly data: T;
  readonly elapsedSec: number;
  readonly revision?: number;
}

export interface GameSaves {
  load: <T>(schemaVersion?: number) => Promise<SaveLoadResult<T> | null>;
  save: <T>(data: T, schemaVersion?: number) => void;
  flush: () => Promise<void>;
  flushNow: () => Promise<void>;
  reset: () => Promise<void>;
  resolveConflict?: <T = unknown>(
    resolution: SaveConflictResolution,
  ) => Promise<SaveLoadResult<T> | null>;
  onConflict?: <T = unknown>(cb: (conflict: SaveConflict<T>) => void) => () => void;
}

export interface GameRoom {
  connect: (code: string) => Promise<void>;
  leave: () => void;
  sendAction: <A>(action: A) => void;
  sendEmoji: (emojiId: string) => void;
  sendChat: (text: string) => void;
  voteRematch: () => void;
  onState: <S>(cb: (projectedState: S) => void) => () => void;
}

export type SoundCue =
  | 'click'
  | 'move'
  | 'rotate'
  | 'drop'
  | 'score'
  | 'combo'
  | 'level_up'
  | 'hit'
  | 'win'
  | 'game_over'
  | 'error';

export interface GameAudio {
  playBeep: (freq: number, durationMs?: number, wave?: OscillatorType) => void;
  playCue?: (cue: SoundCue) => void;
  playSfx: (url: string, volume?: number) => void;
  playMusic: (url: string, opts?: { loop?: boolean; volume?: number }) => void;
  stopMusic: () => void;
}

export type HapticPattern = 'tap' | 'success' | 'error' | number | number[];

export interface GameHaptics {
  vibrate: (pattern: HapticPattern) => void;
}

export interface GameInput {
  onAction: (cb: (action: GameAction, pressed: boolean) => void) => () => void;
  getBindings: () => Readonly<Record<GameAction, readonly string[]>>;
  setBindings: (patch: KeyBindings) => void;
  rebind: (action: GameAction, codes: readonly string[]) => void;
  resetBindings: () => void;
  triggerAction?: (action: GameAction, pressed: boolean) => void;
  isActionPressed?: (action: GameAction) => boolean;
}

export type RewardedAdReason = 'disabled' | 'adblock' | 'dismissed' | 'cooldown';

export interface RewardedAdResult {
  readonly rewarded: boolean;
  readonly claimToken?: string;
  readonly reason?: RewardedAdReason;
}

export interface GameAds {
  isRewardedAvailable: (placement: string) => boolean;
  showRewarded: (placement: string) => Promise<RewardedAdResult>;
}

export interface GameSDK {
  readonly slug: string;
  readonly modeId: string;
  readonly env: GameEnv;
  readonly auth: GameAuth;
  t: (key: string, params?: Record<string, string | number>) => string;
  readonly format: GameFormat;
  readonly hud: GameHud;
  readonly settings: GameSettings;
  readonly assets: GameAssets;
  readonly runs: GameRuns;
  readonly replay: GameReplay;
  readonly saves: GameSaves;
  readonly room: GameRoom;
  readonly audio: GameAudio;
  readonly haptics: GameHaptics;
  readonly input: GameInput;
  readonly ads: GameAds;
}

export interface GameComponentProps {
  readonly sdk: GameSDK;
}

export interface ReplayViewProps {
  readonly sdk: GameSDK;
  readonly blob: Uint8Array;
  readonly seed: string;
  readonly modeId: string;
}

export interface GameModule<TComponent = (props: GameComponentProps) => unknown> {
  readonly default: TComponent;
  readonly ReplayView?: (props: ReplayViewProps) => unknown;
}
