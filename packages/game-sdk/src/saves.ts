import type {
  GameSaves,
  SaveConflict,
  SaveConflictResolution,
  SaveLoadResult,
  SaveRecord,
} from './types.js';

export const DEFAULT_SAVE_SYNC_DEBOUNCE_MS = 30_000;
const DEFAULT_IDB_NAME = 'gamehub_saves_v1';
const DEFAULT_IDB_STORE = 'saves';
const DEFAULT_LOCAL_STORAGE_PREFIX = 'gamehub:save:';

export interface SaveLocalStore {
  get: <T>(key: string) => Promise<SaveRecord<T> | null>;
  set: <T>(key: string, record: SaveRecord<T>) => Promise<void>;
  delete: (key: string) => Promise<void>;
}

export interface CloudSavePayload<T = unknown> {
  readonly schemaVersion: number;
  readonly revision: number;
  readonly deviceLabel: string;
  readonly updatedAt: string;
  readonly elapsedSec: number;
  readonly data: T;
}

export interface CloudSavePutRequest<T = unknown> {
  readonly schemaVersion: number;
  readonly expectedRevision: number;
  readonly deviceLabel: string;
  readonly data: T;
  readonly force?: boolean;
}

export type CloudSavePutResponse<T = unknown> =
  | {
      readonly status: 'ok';
      readonly revision: number;
      readonly updatedAt: string;
      readonly elapsedSec?: number;
    }
  | {
      readonly status: 'conflict';
      readonly remote: SaveRecord<T>;
      readonly elapsedSec?: number;
    };

export interface SaveCloudAdapter {
  get: <T>(slug: string) => Promise<CloudSavePayload<T> | null>;
  put: <T>(slug: string, req: CloudSavePutRequest<T>) => Promise<CloudSavePutResponse<T>>;
  delete: (slug: string) => Promise<void>;
}

export class SaveConflictError<T = unknown> extends Error {
  public readonly status = 409 as const;
  public readonly remote: SaveRecord<T>;
  public readonly elapsedSec?: number;

  constructor(
    remote: SaveRecord<T>,
    elapsedSec?: number,
    message = 'Cloud save revision conflict',
  ) {
    super(message);
    this.name = 'SaveConflictError';
    this.remote = remote;
    this.elapsedSec = elapsedSec;
  }
}

function clonePayload<T>(value: T): T {
  if (value === null || value === undefined || typeof value !== 'object') {
    return value;
  }
  if (typeof structuredClone === 'function') {
    try {
      return structuredClone(value);
    } catch {
      // Fall through to JSON snapshot for plain game state objects.
    }
  }
  return JSON.parse(JSON.stringify(value)) as T;
}

function computeLocalElapsedSec(updatedAtIso: string, nowMs: number): number {
  const parsed = Date.parse(updatedAtIso);
  if (!Number.isFinite(parsed)) {
    return 0;
  }
  return Math.max(0, Math.floor((nowMs - parsed) / 1000));
}

export class MemorySaveStore implements SaveLocalStore {
  private readonly records = new Map<string, SaveRecord<unknown>>();

  public async get<T>(key: string): Promise<SaveRecord<T> | null> {
    const entry = this.records.get(key);
    return entry ? (clonePayload(entry) as SaveRecord<T>) : null;
  }

  public async set<T>(key: string, record: SaveRecord<T>): Promise<void> {
    this.records.set(key, clonePayload(record));
  }

  public async delete(key: string): Promise<void> {
    this.records.delete(key);
  }
}

export class LocalStorageSaveStore implements SaveLocalStore {
  private readonly storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
  private readonly prefix: string;

  constructor(
    storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>,
    prefix = DEFAULT_LOCAL_STORAGE_PREFIX,
  ) {
    this.storage = storage;
    this.prefix = prefix;
  }

  public async get<T>(key: string): Promise<SaveRecord<T> | null> {
    try {
      const raw = this.storage.getItem(`${this.prefix}${key}`);
      if (!raw) {
        return null;
      }
      const parsed = JSON.parse(raw) as SaveRecord<T>;
      if (
        typeof parsed !== 'object' ||
        parsed === null ||
        typeof parsed.schemaVersion !== 'number' ||
        typeof parsed.revision !== 'number'
      ) {
        return null;
      }
      return parsed;
    } catch {
      return null;
    }
  }

  public async set<T>(key: string, record: SaveRecord<T>): Promise<void> {
    this.storage.setItem(`${this.prefix}${key}`, JSON.stringify(record));
  }

  public async delete(key: string): Promise<void> {
    this.storage.removeItem(`${this.prefix}${key}`);
  }
}

export class IndexedDbSaveStore implements SaveLocalStore {
  private readonly dbName: string;
  private readonly storeName: string;
  private readonly factory: IDBFactory;
  private dbPromise: Promise<IDBDatabase> | null = null;

  constructor(factory: IDBFactory, dbName = DEFAULT_IDB_NAME, storeName = DEFAULT_IDB_STORE) {
    this.factory = factory;
    this.dbName = dbName;
    this.storeName = storeName;
  }

  private openDb(): Promise<IDBDatabase> {
    if (this.dbPromise) {
      return this.dbPromise;
    }

    this.dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
      const req = this.factory.open(this.dbName, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(this.storeName)) {
          db.createObjectStore(this.storeName);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => {
        this.dbPromise = null;
        reject(req.error ?? new Error('Failed to open IndexedDB saves store'));
      };
    });

    return this.dbPromise;
  }

  public async get<T>(key: string): Promise<SaveRecord<T> | null> {
    const db = await this.openDb();
    return new Promise<SaveRecord<T> | null>((resolve, reject) => {
      const tx = db.transaction(this.storeName, 'readonly');
      const req = tx.objectStore(this.storeName).get(key);
      req.onsuccess = () => {
        const val = req.result as SaveRecord<T> | undefined;
        resolve(val ? clonePayload(val) : null);
      };
      req.onerror = () => reject(req.error ?? new Error('IndexedDB get failed'));
    });
  }

  public async set<T>(key: string, record: SaveRecord<T>): Promise<void> {
    const db = await this.openDb();
    const snapshot = clonePayload(record);
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(this.storeName, 'readwrite');
      tx.objectStore(this.storeName).put(snapshot, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('IndexedDB put failed'));
    });
  }

  public async delete(key: string): Promise<void> {
    const db = await this.openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(this.storeName, 'readwrite');
      tx.objectStore(this.storeName).delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('IndexedDB delete failed'));
    });
  }
}

class ResilientLocalSaveStore implements SaveLocalStore {
  private readonly primary: SaveLocalStore;
  private readonly fallback: SaveLocalStore;
  private useFallback = false;

  constructor(primary: SaveLocalStore, fallback: SaveLocalStore) {
    this.primary = primary;
    this.fallback = fallback;
  }

  public async get<T>(key: string): Promise<SaveRecord<T> | null> {
    if (this.useFallback) {
      return this.fallback.get<T>(key);
    }
    try {
      return await this.primary.get<T>(key);
    } catch {
      this.useFallback = true;
      return this.fallback.get<T>(key);
    }
  }

  public async set<T>(key: string, record: SaveRecord<T>): Promise<void> {
    if (this.useFallback) {
      await this.fallback.set(key, record);
      return;
    }
    try {
      await this.primary.set(key, record);
    } catch {
      this.useFallback = true;
      await this.fallback.set(key, record);
    }
  }

  public async delete(key: string): Promise<void> {
    if (this.useFallback) {
      await this.fallback.delete(key);
      return;
    }
    try {
      await this.primary.delete(key);
    } catch {
      this.useFallback = true;
      await this.fallback.delete(key);
    }
  }
}

function tryGetLocalStorage(): Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const probeKey = '__gamehub_probe__';
      window.localStorage.setItem(probeKey, '1');
      window.localStorage.removeItem(probeKey);
      return window.localStorage;
    }
  } catch {
    // Restricted iframe / private mode / SSR.
  }
  return null;
}

/**
 * Selects IndexedDB first, gracefully falling back to localStorage and then in-memory storage.
 */
export function createDefaultLocalSaveStore(): SaveLocalStore {
  const memory = new MemorySaveStore();
  const storage = tryGetLocalStorage();
  const secondary: SaveLocalStore = storage
    ? new ResilientLocalSaveStore(new LocalStorageSaveStore(storage), memory)
    : memory;

  try {
    if (typeof globalThis !== 'undefined' && 'indexedDB' in globalThis && globalThis.indexedDB) {
      return new ResilientLocalSaveStore(new IndexedDbSaveStore(globalThis.indexedDB), secondary);
    }
  } catch {
    // Restricted environment without IndexedDB access.
  }

  return secondary;
}

export interface HttpSaveCloudAdapterOptions {
  readonly baseUrl?: string;
  readonly getAuthHeaders?: () => Record<string, string>;
  readonly fetcher?: typeof fetch;
}

interface ApiSaveGetBody<T> {
  readonly schema_version: number;
  readonly revision: number;
  readonly device_label?: string;
  readonly payload_json: T;
  readonly updated_at: string;
  readonly elapsed_sec: number;
}

interface ApiSavePutOkBody {
  readonly revision: number;
  readonly updated_at: string;
  readonly elapsed_sec?: number;
}

interface ApiSaveConflictBody<T> {
  readonly error?: {
    readonly code?: string;
    readonly details?: {
      readonly server_revision?: number;
      readonly server_schema_version?: number;
      readonly server_device?: string;
      readonly server_updated_at?: string;
      readonly server_payload_json?: T;
      readonly elapsed_sec?: number;
    };
  };
}

/**
 * REST adapter matching `GET/PUT/DELETE /api/v1/games/{slug}/save`.
 */
export function createHttpSaveCloudAdapter(
  options: HttpSaveCloudAdapterOptions = {},
): SaveCloudAdapter {
  const baseUrl = (options.baseUrl ?? '/api/v1').replace(/\/+$/, '');
  const fetcher = options.fetcher ?? fetch;

  const buildHeaders = (withJson = false): Record<string, string> => ({
    ...(withJson ? { 'Content-Type': 'application/json' } : {}),
    ...(options.getAuthHeaders ? options.getAuthHeaders() : {}),
  });

  return {
    async get<T>(slug: string): Promise<CloudSavePayload<T> | null> {
      const res = await fetcher(`${baseUrl}/games/${encodeURIComponent(slug)}/save`, {
        method: 'GET',
        headers: buildHeaders(false),
      });
      if (res.status === 404) {
        return null;
      }
      if (!res.ok) {
        throw new Error(`Failed to fetch cloud save (${res.status})`);
      }
      const body = (await res.json()) as ApiSaveGetBody<T>;
      return {
        schemaVersion: body.schema_version,
        revision: body.revision,
        deviceLabel: body.device_label ?? 'Cloud',
        updatedAt: body.updated_at,
        elapsedSec: Number.isFinite(body.elapsed_sec) ? Math.max(0, body.elapsed_sec) : 0,
        data: body.payload_json,
      };
    },

    async put<T>(slug: string, req: CloudSavePutRequest<T>): Promise<CloudSavePutResponse<T>> {
      const res = await fetcher(`${baseUrl}/games/${encodeURIComponent(slug)}/save`, {
        method: 'PUT',
        headers: buildHeaders(true),
        body: JSON.stringify({
          schema_version: req.schemaVersion,
          expected_revision: req.expectedRevision,
          device_label: req.deviceLabel,
          payload_json: req.data,
          force: req.force ?? false,
        }),
      });

      if (res.status === 409) {
        const body = (await res.json()) as ApiSaveConflictBody<T>;
        const details = body.error?.details;
        const remote: SaveRecord<T> = {
          schemaVersion: details?.server_schema_version ?? req.schemaVersion,
          revision: details?.server_revision ?? req.expectedRevision + 1,
          deviceLabel: details?.server_device ?? 'Other device',
          updatedAt: details?.server_updated_at ?? new Date().toISOString(),
          data: (details?.server_payload_json ?? req.data) as T,
        };
        return {
          status: 'conflict',
          remote,
          elapsedSec: details?.elapsed_sec,
        };
      }

      if (!res.ok) {
        throw new Error(`Failed to sync cloud save (${res.status})`);
      }

      const body = (await res.json()) as ApiSavePutOkBody;
      return {
        status: 'ok',
        revision: body.revision,
        updatedAt: body.updated_at,
        elapsedSec: body.elapsed_sec,
      };
    },

    async delete(slug: string): Promise<void> {
      const res = await fetcher(`${baseUrl}/games/${encodeURIComponent(slug)}/save`, {
        method: 'DELETE',
        headers: buildHeaders(false),
      });
      if (!res.ok && res.status !== 404) {
        throw new Error(`Failed to reset cloud save (${res.status})`);
      }
    },
  };
}

export interface SaveManagerOptions {
  readonly slug: string;
  readonly userId?: string | null;
  readonly schemaVersion?: number;
  readonly deviceLabel?: string;
  readonly syncDebounceMs?: number;
  readonly localStore?: SaveLocalStore;
  readonly cloud?: SaveCloudAdapter | null;
  readonly onConflict?: <T = unknown>(conflict: SaveConflict<T>) => void;
  readonly onSyncError?: (error: unknown) => void;
  readonly now?: () => number;
}

export class SaveManager implements GameSaves {
  private readonly slug: string;
  private readonly storageKey: string;
  private readonly defaultSchemaVersion: number;
  private readonly deviceLabel: string;
  private readonly syncDebounceMs: number;
  private readonly localStore: SaveLocalStore;
  private readonly cloud: SaveCloudAdapter | null;
  private readonly onSyncError?: (error: unknown) => void;
  private readonly now: () => number;
  private readonly conflictListeners = new Set<(conflict: SaveConflict<unknown>) => void>();

  private currentRevision = 0;
  private dirty = false;
  private writeGeneration = 0;
  private latestLocal: SaveRecord<unknown> | null = null;
  private pendingLocalWrite: Promise<void> = Promise.resolve();
  private debounceTimer: ReturnType<typeof setTimeout> | null = null;
  private pendingConflict: SaveConflict<unknown> | null = null;
  private inFlightFlush: Promise<void> | null = null;
  private disposed = false;

  constructor(options: SaveManagerOptions) {
    this.slug = options.slug;
    const scope = options.userId ? `user:${options.userId}` : 'guest';
    this.storageKey = `${scope}:${options.slug}`;
    this.defaultSchemaVersion = options.schemaVersion ?? 1;
    this.deviceLabel = options.deviceLabel ?? 'Web';
    this.syncDebounceMs = Math.max(0, options.syncDebounceMs ?? DEFAULT_SAVE_SYNC_DEBOUNCE_MS);
    this.localStore = options.localStore ?? createDefaultLocalSaveStore();
    this.cloud = options.cloud ?? null;
    this.onSyncError = options.onSyncError;
    this.now = options.now ?? (() => Date.now());
    if (options.onConflict) {
      this.conflictListeners.add(options.onConflict as (conflict: SaveConflict<unknown>) => void);
    }
  }

  public getRevision(): number {
    return this.currentRevision;
  }

  public isDirty(): boolean {
    return this.dirty;
  }

  public getPendingConflict<T = unknown>(): SaveConflict<T> | null {
    return this.pendingConflict ? (clonePayload(this.pendingConflict) as SaveConflict<T>) : null;
  }

  public onConflict<T = unknown>(cb: (conflict: SaveConflict<T>) => void): () => void {
    const listener = cb as (conflict: SaveConflict<unknown>) => void;
    this.conflictListeners.add(listener);
    return () => {
      this.conflictListeners.delete(listener);
    };
  }

  public async load<T>(
    schemaVersion = this.defaultSchemaVersion,
  ): Promise<SaveLoadResult<T> | null> {
    await this.pendingLocalWrite;
    const storedLocal = await this.localStore.get<T>(this.storageKey);
    const local = storedLocal && storedLocal.schemaVersion === schemaVersion ? storedLocal : null;

    let remote: CloudSavePayload<T> | null = null;
    if (this.cloud) {
      try {
        const fetched = await this.cloud.get<T>(this.slug);
        if (fetched && fetched.schemaVersion === schemaVersion) {
          remote = fetched;
        }
      } catch (error) {
        this.onSyncError?.(error);
      }
    }

    if (!local && !remote) {
      return null;
    }

    if (remote && !local) {
      const record: SaveRecord<T> = {
        schemaVersion: remote.schemaVersion,
        revision: remote.revision,
        deviceLabel: remote.deviceLabel,
        updatedAt: remote.updatedAt,
        data: clonePayload(remote.data),
      };
      this.currentRevision = record.revision;
      this.latestLocal = record;
      this.dirty = false;
      await this.localStore.set(this.storageKey, record);
      return {
        data: clonePayload(record.data),
        elapsedSec: Math.max(0, remote.elapsedSec),
        revision: record.revision,
      };
    }

    if (local && !remote) {
      this.currentRevision = local.revision;
      this.latestLocal = local;
      return {
        data: clonePayload(local.data),
        elapsedSec: computeLocalElapsedSec(local.updatedAt, this.now()),
        revision: local.revision,
      };
    }

    // Both local and remote exist with matching schemaVersion.
    const localRecord = local as SaveRecord<T>;
    const remotePayload = remote as CloudSavePayload<T>;
    const remoteRecord: SaveRecord<T> = {
      schemaVersion: remotePayload.schemaVersion,
      revision: remotePayload.revision,
      deviceLabel: remotePayload.deviceLabel,
      updatedAt: remotePayload.updatedAt,
      data: clonePayload(remotePayload.data),
    };

    if (remotePayload.revision > localRecord.revision) {
      if (this.dirty) {
        this.latestLocal = localRecord;
        this.currentRevision = localRecord.revision;
        this.emitConflict({
          local: localRecord,
          remote: remoteRecord,
          remoteElapsedSec: Math.max(0, remotePayload.elapsedSec),
        });
        return {
          data: clonePayload(localRecord.data),
          elapsedSec: Math.max(0, remotePayload.elapsedSec),
          revision: localRecord.revision,
        };
      }

      this.currentRevision = remoteRecord.revision;
      this.latestLocal = remoteRecord;
      await this.localStore.set(this.storageKey, remoteRecord);
      return {
        data: clonePayload(remoteRecord.data),
        elapsedSec: Math.max(0, remotePayload.elapsedSec),
        revision: remoteRecord.revision,
      };
    }

    this.currentRevision = Math.max(localRecord.revision, remoteRecord.revision);
    this.latestLocal = localRecord;
    return {
      data: clonePayload(localRecord.data),
      elapsedSec: Math.max(0, remotePayload.elapsedSec),
      revision: this.currentRevision,
    };
  }

  public save<T>(data: T, schemaVersion = this.defaultSchemaVersion): void {
    if (this.disposed) {
      return;
    }

    const record: SaveRecord<T> = {
      schemaVersion,
      revision: this.currentRevision,
      deviceLabel: this.deviceLabel,
      updatedAt: new Date(this.now()).toISOString(),
      data: clonePayload(data),
    };

    this.latestLocal = record;
    this.dirty = true;
    this.writeGeneration += 1;

    const persist = this.pendingLocalWrite
      .catch(() => {})
      .then(() => this.localStore.set(this.storageKey, record))
      .catch((error) => {
        this.onSyncError?.(error);
      });
    this.pendingLocalWrite = persist;

    if (this.cloud && !this.pendingConflict) {
      this.scheduleCloudSync();
    }
  }

  public async flush(): Promise<void> {
    this.clearDebounceTimer();
    await this.pendingLocalWrite;

    if (!this.cloud || !this.dirty || !this.latestLocal || this.pendingConflict) {
      return;
    }

    if (this.inFlightFlush) {
      await this.inFlightFlush;
      return;
    }

    const flushTask = this.performCloudFlush();
    this.inFlightFlush = flushTask;
    try {
      await flushTask;
    } finally {
      this.inFlightFlush = null;
    }
  }

  public flushNow(): Promise<void> {
    return this.flush();
  }

  public async resolveConflict<T = unknown>(
    resolution: SaveConflictResolution,
  ): Promise<SaveLoadResult<T> | null> {
    const conflict = this.pendingConflict as SaveConflict<T> | null;
    if (!conflict) {
      return null;
    }

    this.clearDebounceTimer();

    if (resolution === 'use_server') {
      const chosen = clonePayload(conflict.remote);
      this.pendingConflict = null;
      this.currentRevision = chosen.revision;
      this.latestLocal = chosen;
      this.dirty = false;
      await this.localStore.set(this.storageKey, chosen);
      const elapsedSec =
        conflict.remoteElapsedSec ?? computeLocalElapsedSec(chosen.updatedAt, this.now());
      return {
        data: clonePayload(chosen.data),
        elapsedSec: Math.max(0, elapsedSec),
        revision: chosen.revision,
      };
    }

    // resolution === 'use_local'
    const localChoice = clonePayload(conflict.local);
    let nextRevision = Math.max(localChoice.revision, conflict.remote.revision);
    let updatedAt = new Date(this.now()).toISOString();

    if (this.cloud) {
      const response = await this.cloud.put(this.slug, {
        schemaVersion: localChoice.schemaVersion,
        expectedRevision: conflict.remote.revision,
        deviceLabel: this.deviceLabel,
        data: clonePayload(localChoice.data),
        force: true,
      });

      if (response.status === 'conflict') {
        this.emitConflict({
          local: localChoice,
          remote: response.remote,
          remoteElapsedSec: response.elapsedSec,
        });
        throw new SaveConflictError(response.remote, response.elapsedSec);
      }

      nextRevision = response.revision;
      updatedAt = response.updatedAt;
    }

    const persisted: SaveRecord<T> = {
      schemaVersion: localChoice.schemaVersion,
      revision: nextRevision,
      deviceLabel: localChoice.deviceLabel,
      updatedAt,
      data: clonePayload(localChoice.data),
    };

    this.pendingConflict = null;
    this.currentRevision = nextRevision;
    this.latestLocal = persisted;
    this.dirty = false;
    await this.localStore.set(this.storageKey, persisted);

    return {
      data: clonePayload(persisted.data),
      elapsedSec: 0,
      revision: persisted.revision,
    };
  }

  public async reset(): Promise<void> {
    this.clearDebounceTimer();
    await this.pendingLocalWrite;
    this.currentRevision = 0;
    this.dirty = false;
    this.latestLocal = null;
    this.pendingConflict = null;
    await this.localStore.delete(this.storageKey);
    if (this.cloud) {
      await this.cloud.delete(this.slug);
    }
  }

  public dispose(): void {
    this.disposed = true;
    this.clearDebounceTimer();
    this.conflictListeners.clear();
  }

  private scheduleCloudSync(): void {
    this.clearDebounceTimer();
    this.debounceTimer = setTimeout(() => {
      this.debounceTimer = null;
      void this.flush().catch((error) => {
        this.onSyncError?.(error);
      });
    }, this.syncDebounceMs);
  }

  private clearDebounceTimer(): void {
    if (this.debounceTimer !== null) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
  }

  private async performCloudFlush(): Promise<void> {
    if (!this.cloud || !this.latestLocal) {
      return;
    }

    const snapshot = clonePayload(this.latestLocal);
    const generationAtStart = this.writeGeneration;

    let response: CloudSavePutResponse<unknown>;
    try {
      response = await this.cloud.put(this.slug, {
        schemaVersion: snapshot.schemaVersion,
        expectedRevision: this.currentRevision,
        deviceLabel: this.deviceLabel,
        data: snapshot.data,
        force: false,
      });
    } catch (error) {
      if (error instanceof SaveConflictError) {
        this.emitConflict({
          local: snapshot,
          remote: error.remote,
          remoteElapsedSec: error.elapsedSec,
        });
        return;
      }
      this.onSyncError?.(error);
      throw error;
    }

    if (response.status === 'conflict') {
      this.emitConflict({
        local: snapshot,
        remote: response.remote,
        remoteElapsedSec: response.elapsedSec,
      });
      return;
    }

    this.currentRevision = response.revision;
    const syncedRecord: SaveRecord<unknown> = {
      ...snapshot,
      revision: response.revision,
      updatedAt: response.updatedAt,
    };

    if (this.writeGeneration === generationAtStart) {
      this.dirty = false;
      this.latestLocal = syncedRecord;
      await this.localStore.set(this.storageKey, syncedRecord);
    } else if (!this.disposed) {
      this.scheduleCloudSync();
    }
  }

  private emitConflict<T>(conflict: SaveConflict<T>): void {
    const frozenConflict = clonePayload(conflict) as SaveConflict<unknown>;
    this.pendingConflict = frozenConflict;
    this.clearDebounceTimer();
    for (const listener of this.conflictListeners) {
      listener(clonePayload(frozenConflict));
    }
  }
}
