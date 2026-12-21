import type { GameAudio, SoundCue } from './types.js';

export interface AudioContextLike {
  readonly state: AudioContextState;
  readonly currentTime: number;
  readonly destination: AudioNode;
  resume: () => Promise<void>;
  close: () => Promise<void>;
  createOscillator: () => OscillatorNode;
  createGain: () => GainNode;
  createBufferSource: () => AudioBufferSourceNode;
  decodeAudioData: (audioData: ArrayBuffer) => Promise<AudioBuffer>;
}

export interface WebAudioManagerOptions {
  readonly muted?: boolean;
  readonly masterVolume?: number;
  readonly sfxVolume?: number;
  readonly musicVolume?: number;
  readonly createContext?: () => AudioContextLike | null;
  readonly fetcher?: typeof fetch;
}

interface CueNote {
  readonly freq: number;
  readonly durationMs: number;
  readonly delayMs?: number;
  readonly wave?: OscillatorType;
  readonly gain?: number;
}

const SOUND_CUES: Record<SoundCue, readonly CueNote[]> = {
  click: [{ freq: 620, durationMs: 28, wave: 'triangle', gain: 0.25 }],
  move: [{ freq: 240, durationMs: 24, wave: 'sine', gain: 0.18 }],
  rotate: [{ freq: 440, durationMs: 36, wave: 'triangle', gain: 0.22 }],
  drop: [{ freq: 140, durationMs: 65, wave: 'sawtooth', gain: 0.28 }],
  score: [
    { freq: 523.25, durationMs: 60, wave: 'triangle', gain: 0.28 },
    { freq: 659.25, durationMs: 90, delayMs: 55, wave: 'triangle', gain: 0.3 },
  ],
  combo: [
    { freq: 523.25, durationMs: 55, wave: 'triangle', gain: 0.26 },
    { freq: 659.25, durationMs: 55, delayMs: 50, wave: 'triangle', gain: 0.28 },
    { freq: 783.99, durationMs: 110, delayMs: 100, wave: 'triangle', gain: 0.32 },
  ],
  level_up: [
    { freq: 440, durationMs: 70, wave: 'triangle', gain: 0.28 },
    { freq: 554.37, durationMs: 70, delayMs: 65, wave: 'triangle', gain: 0.3 },
    { freq: 659.25, durationMs: 70, delayMs: 130, wave: 'triangle', gain: 0.32 },
    { freq: 880, durationMs: 150, delayMs: 195, wave: 'triangle', gain: 0.35 },
  ],
  hit: [{ freq: 180, durationMs: 90, wave: 'square', gain: 0.28 }],
  win: [
    { freq: 523.25, durationMs: 80, wave: 'triangle', gain: 0.3 },
    { freq: 659.25, durationMs: 80, delayMs: 80, wave: 'triangle', gain: 0.3 },
    { freq: 783.99, durationMs: 80, delayMs: 160, wave: 'triangle', gain: 0.32 },
    { freq: 1046.5, durationMs: 200, delayMs: 240, wave: 'triangle', gain: 0.35 },
  ],
  game_over: [
    { freq: 392, durationMs: 120, wave: 'sawtooth', gain: 0.26 },
    { freq: 329.63, durationMs: 120, delayMs: 110, wave: 'sawtooth', gain: 0.26 },
    { freq: 261.63, durationMs: 220, delayMs: 220, wave: 'sawtooth', gain: 0.28 },
  ],
  error: [
    { freq: 210, durationMs: 70, wave: 'square', gain: 0.22 },
    { freq: 170, durationMs: 110, delayMs: 70, wave: 'square', gain: 0.22 },
  ],
};

function clampVolume(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return Math.min(1, Math.max(0, value));
}

function defaultCreateContext(): AudioContextLike | null {
  if (typeof globalThis === 'undefined') {
    return null;
  }
  const ctor =
    globalThis.AudioContext ??
    (globalThis as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!ctor) {
    return null;
  }
  try {
    return new ctor();
  } catch {
    return null;
  }
}

export class WebAudioManager implements GameAudio {
  private ctx: AudioContextLike | null = null;
  private muted: boolean;
  private masterVolume: number;
  private sfxVolume: number;
  private musicVolume: number;
  private unlocked = false;
  private readonly createContext: () => AudioContextLike | null;
  private readonly fetcher: typeof fetch | undefined;
  private readonly bufferCache = new Map<string, AudioBuffer>();
  private readonly pendingDecodes = new Map<string, Promise<AudioBuffer | null>>();
  private activeMusicSource: AudioBufferSourceNode | null = null;
  private activeMusicGain: GainNode | null = null;
  private activeMusicBaseVolume = 1;
  private unlockCleanup: (() => void) | null = null;

  constructor(options: WebAudioManagerOptions = {}) {
    this.muted = options.muted ?? false;
    this.masterVolume = clampVolume(options.masterVolume ?? 1);
    this.sfxVolume = clampVolume(options.sfxVolume ?? 0.8);
    this.musicVolume = clampVolume(options.musicVolume ?? 0.5);
    this.createContext = options.createContext ?? defaultCreateContext;
    this.fetcher = options.fetcher ?? (typeof fetch === 'function' ? fetch : undefined);
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    this.syncMusicGain();
  }

  public getMasterVolume(): number {
    return this.masterVolume;
  }

  public setMasterVolume(volume: number): void {
    this.masterVolume = clampVolume(volume);
    this.syncMusicGain();
  }

  public getSfxVolume(): number {
    return this.sfxVolume;
  }

  public setSfxVolume(volume: number): void {
    this.sfxVolume = clampVolume(volume);
  }

  public getMusicVolume(): number {
    return this.musicVolume;
  }

  public setMusicVolume(volume: number): void {
    this.musicVolume = clampVolume(volume);
    this.syncMusicGain();
  }

  public isUnlocked(): boolean {
    return this.unlocked;
  }

  public getEffectiveSfxVolume(scale = 1): number {
    if (this.muted) {
      return 0;
    }
    return clampVolume(this.masterVolume * this.sfxVolume * clampVolume(scale));
  }

  public getEffectiveMusicVolume(scale = 1): number {
    if (this.muted) {
      return 0;
    }
    return clampVolume(this.masterVolume * this.musicVolume * clampVolume(scale));
  }

  public async unlock(): Promise<boolean> {
    const ctx = this.ensureContext();
    if (!ctx) {
      return false;
    }
    try {
      if (ctx.state === 'suspended') {
        await ctx.resume();
      }
      this.unlocked = ctx.state === 'running';
      return this.unlocked;
    } catch {
      return false;
    }
  }

  public attachGestureUnlock(
    target: Pick<EventTarget, 'addEventListener' | 'removeEventListener'> | null = typeof window !==
    'undefined'
      ? window
      : null,
  ): () => void {
    this.unlockCleanup?.();
    if (!target) {
      return () => {};
    }

    const events = ['pointerdown', 'keydown', 'touchstart'] as const;
    const onGesture = () => {
      void this.unlock().then((ok) => {
        if (ok) {
          cleanup();
        }
      });
    };

    const cleanup = () => {
      for (const eventName of events) {
        target.removeEventListener(eventName, onGesture);
      }
      this.unlockCleanup = null;
    };

    for (const eventName of events) {
      target.addEventListener(eventName, onGesture, { passive: true });
    }

    this.unlockCleanup = cleanup;
    return cleanup;
  }

  public playBeep(freq: number, durationMs = 80, wave: OscillatorType = 'sine'): void {
    this.scheduleTone(freq, durationMs, wave, 0.3, 0);
  }

  public playCue(cue: SoundCue): void {
    const notes = SOUND_CUES[cue];
    for (const note of notes) {
      this.scheduleTone(
        note.freq,
        note.durationMs,
        note.wave ?? 'triangle',
        note.gain ?? 0.25,
        note.delayMs ?? 0,
      );
    }
  }

  public playSfx(url: string, volume = 1): void {
    const gainLevel = this.getEffectiveSfxVolume(volume);
    if (gainLevel <= 0) {
      return;
    }
    const ctx = this.ensureContext();
    if (!ctx) {
      return;
    }

    void this.loadBuffer(ctx, url).then((buffer) => {
      if (!buffer || this.muted) {
        return;
      }
      const source = ctx.createBufferSource();
      const gainNode = ctx.createGain();
      source.buffer = buffer;
      gainNode.gain.setValueAtTime(this.getEffectiveSfxVolume(volume), ctx.currentTime);
      source.connect(gainNode);
      gainNode.connect(ctx.destination);
      source.start();
    });
  }

  public playMusic(url: string, opts: { loop?: boolean; volume?: number } = {}): void {
    const ctx = this.ensureContext();
    if (!ctx) {
      return;
    }
    const loop = opts.loop ?? true;
    const volume = clampVolume(opts.volume ?? 1);

    this.stopMusic();
    this.activeMusicBaseVolume = volume;

    void this.loadBuffer(ctx, url).then((buffer) => {
      if (!buffer) {
        return;
      }
      const source = ctx.createBufferSource();
      const gainNode = ctx.createGain();
      source.buffer = buffer;
      source.loop = loop;
      gainNode.gain.setValueAtTime(this.getEffectiveMusicVolume(volume), ctx.currentTime);
      source.connect(gainNode);
      gainNode.connect(ctx.destination);
      source.start();
      this.activeMusicSource = source;
      this.activeMusicGain = gainNode;
    });
  }

  public stopMusic(): void {
    if (this.activeMusicSource) {
      try {
        this.activeMusicSource.stop();
      } catch {
        // Ignore already-stopped source errors.
      }
      this.activeMusicSource.disconnect();
      this.activeMusicSource = null;
    }
    if (this.activeMusicGain) {
      this.activeMusicGain.disconnect();
      this.activeMusicGain = null;
    }
  }

  public async dispose(): Promise<void> {
    this.unlockCleanup?.();
    this.stopMusic();
    this.bufferCache.clear();
    this.pendingDecodes.clear();
    const ctx = this.ctx;
    this.ctx = null;
    this.unlocked = false;
    if (ctx) {
      try {
        await ctx.close();
      } catch {
        // Ignore context close errors on teardown.
      }
    }
  }

  private ensureContext(): AudioContextLike | null {
    if (!this.ctx) {
      this.ctx = this.createContext();
    }
    if (this.ctx && this.ctx.state === 'running') {
      this.unlocked = true;
    }
    return this.ctx;
  }

  private syncMusicGain(): void {
    if (!this.activeMusicGain || !this.ctx) {
      return;
    }
    this.activeMusicGain.gain.setValueAtTime(
      this.getEffectiveMusicVolume(this.activeMusicBaseVolume),
      this.ctx.currentTime,
    );
  }

  private scheduleTone(
    freq: number,
    durationMs: number,
    wave: OscillatorType,
    noteGain: number,
    delayMs: number,
  ): void {
    const level = this.getEffectiveSfxVolume(noteGain);
    if (level <= 0 || freq <= 0 || durationMs <= 0) {
      return;
    }
    const ctx = this.ensureContext();
    if (!ctx) {
      return;
    }

    const startTime = ctx.currentTime + Math.max(0, delayMs) / 1000;
    const endTime = startTime + durationMs / 1000;

    const osc = ctx.createOscillator();
    const gainNode = ctx.createGain();
    osc.type = wave;
    osc.frequency.setValueAtTime(freq, startTime);

    gainNode.gain.setValueAtTime(0.0001, startTime);
    gainNode.gain.exponentialRampToValueAtTime(Math.max(0.0001, level), startTime + 0.006);
    gainNode.gain.exponentialRampToValueAtTime(0.0001, endTime);

    osc.connect(gainNode);
    gainNode.connect(ctx.destination);
    osc.start(startTime);
    osc.stop(endTime + 0.01);
  }

  private loadBuffer(ctx: AudioContextLike, url: string): Promise<AudioBuffer | null> {
    const cached = this.bufferCache.get(url);
    if (cached) {
      return Promise.resolve(cached);
    }
    const pending = this.pendingDecodes.get(url);
    if (pending) {
      return pending;
    }
    if (!this.fetcher) {
      return Promise.resolve(null);
    }

    const request = this.fetcher(url)
      .then((res) => {
        if (!res.ok) {
          return null;
        }
        return res.arrayBuffer();
      })
      .then((data) => (data ? ctx.decodeAudioData(data) : null))
      .then((buffer) => {
        if (buffer) {
          this.bufferCache.set(url, buffer);
        }
        return buffer;
      })
      .catch(() => null)
      .finally(() => {
        this.pendingDecodes.delete(url);
      });

    this.pendingDecodes.set(url, request);
    return request;
  }
}
