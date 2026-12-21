import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  type CloudSavePayload,
  type CloudSavePutRequest,
  type CloudSavePutResponse,
  createHttpSaveCloudAdapter,
  DEFAULT_SAVE_SYNC_DEBOUNCE_MS,
  IndexedDbSaveStore,
  LocalStorageSaveStore,
  MemorySaveStore,
  type SaveCloudAdapter,
  SaveConflictError,
  SaveManager,
} from '../saves.js';
import type { SaveConflict, SaveRecord } from '../types.js';

interface IdleGameState {
  readonly gold: number;
  readonly level: number;
}

function createMockCloudAdapter() {
  const get = vi.fn<SaveCloudAdapter['get']>();
  const put = vi.fn<SaveCloudAdapter['put']>();
  const del = vi.fn<SaveCloudAdapter['delete']>(async () => {});
  return {
    adapter: { get, put, delete: del } as SaveCloudAdapter,
    get,
    put,
    del,
  };
}

describe('SaveManager', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('persists and loads locally using fallback store and computes elapsedSec when offline', async () => {
    let clock = Date.parse('2026-12-21T10:00:00.000Z');
    const localStore = new MemorySaveStore();
    const manager = new SaveManager({
      slug: 'idle-factory',
      userId: 'user-1',
      localStore,
      now: () => clock,
    });

    manager.save<IdleGameState>({ gold: 250, level: 3 }, 1);

    clock += 125_000;
    const loaded = await manager.load<IdleGameState>(1);

    expect(loaded).toEqual({
      data: { gold: 250, level: 3 },
      elapsedSec: 125,
      revision: 0,
    });
    expect(manager.isDirty()).toBe(true);
  });

  it('coalesces rapid saves into a single cloud PUT after the 30s debounce window', async () => {
    const localStore = new MemorySaveStore();
    const { adapter, put } = createMockCloudAdapter();
    put.mockResolvedValue({
      status: 'ok',
      revision: 1,
      updatedAt: '2026-12-21T10:00:30.000Z',
    });

    const manager = new SaveManager({
      slug: 'idle-factory',
      userId: 'user-1',
      deviceLabel: 'Desktop Chrome',
      localStore,
      cloud: adapter,
    });

    expect(DEFAULT_SAVE_SYNC_DEBOUNCE_MS).toBe(30_000);

    manager.save<IdleGameState>({ gold: 10, level: 1 }, 1);
    await vi.advanceTimersByTimeAsync(15_000);
    expect(put).not.toHaveBeenCalled();

    manager.save<IdleGameState>({ gold: 42, level: 2 }, 1);
    await vi.advanceTimersByTimeAsync(29_999);
    expect(put).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1);
    expect(put).toHaveBeenCalledTimes(1);
    expect(put).toHaveBeenCalledWith('idle-factory', {
      schemaVersion: 1,
      expectedRevision: 0,
      deviceLabel: 'Desktop Chrome',
      data: { gold: 42, level: 2 },
      force: false,
    });
    expect(manager.getRevision()).toBe(1);
    expect(manager.isDirty()).toBe(false);
  });

  it('propagates server-computed elapsedSec on cloud load and caches locally', async () => {
    const localStore = new MemorySaveStore();
    const { adapter, get } = createMockCloudAdapter();
    const cloudPayload: CloudSavePayload<IdleGameState> = {
      schemaVersion: 2,
      revision: 7,
      deviceLabel: 'iPhone Safari',
      updatedAt: '2026-12-21T08:00:00.000Z',
      elapsedSec: 3600,
      data: { gold: 9001, level: 14 },
    };
    get.mockResolvedValue(cloudPayload);

    const manager = new SaveManager({
      slug: 'idle-factory',
      userId: 'user-1',
      localStore,
      cloud: adapter,
    });

    const loaded = await manager.load<IdleGameState>(2);
    expect(loaded).toEqual({
      data: { gold: 9001, level: 14 },
      elapsedSec: 3600,
      revision: 7,
    });
    expect(manager.getRevision()).toBe(7);

    const cached = await localStore.get<IdleGameState>('user:user-1:idle-factory');
    expect(cached?.revision).toBe(7);
    expect(cached?.data).toEqual({ gold: 9001, level: 14 });
  });

  it('surfaces 409 Conflict without losing local data and supports use_local resolution', async () => {
    const localStore = new MemorySaveStore();
    const { adapter, put } = createMockCloudAdapter();

    const remoteRecord: SaveRecord<IdleGameState> = {
      schemaVersion: 1,
      revision: 4,
      deviceLabel: 'Pixel Chrome',
      updatedAt: '2026-12-21T11:00:00.000Z',
      data: { gold: 500, level: 5 },
    };

    put
      .mockResolvedValueOnce({
        status: 'conflict',
        remote: remoteRecord,
        elapsedSec: 420,
      } satisfies CloudSavePutResponse<IdleGameState>)
      .mockResolvedValueOnce({
        status: 'ok',
        revision: 5,
        updatedAt: '2026-12-21T11:05:00.000Z',
      });

    const conflicts: SaveConflict<IdleGameState>[] = [];
    const manager = new SaveManager({
      slug: 'idle-factory',
      userId: 'user-1',
      deviceLabel: 'Mac Safari',
      syncDebounceMs: 5000,
      localStore,
      cloud: adapter,
    });
    manager.onConflict<IdleGameState>((conflict) => conflicts.push(conflict));

    manager.save<IdleGameState>({ gold: 777, level: 6 }, 1);
    await manager.flush();

    expect(conflicts).toHaveLength(1);
    expect(conflicts[0]?.local.data).toEqual({ gold: 777, level: 6 });
    expect(conflicts[0]?.remote).toEqual(remoteRecord);
    expect(conflicts[0]?.remoteElapsedSec).toBe(420);

    // Local data must still be preserved in the local store while conflict is unresolved.
    const preserved = await localStore.get<IdleGameState>('user:user-1:idle-factory');
    expect(preserved?.data).toEqual({ gold: 777, level: 6 });

    const resolved = await manager.resolveConflict<IdleGameState>('use_local');
    expect(resolved).toEqual({
      data: { gold: 777, level: 6 },
      elapsedSec: 0,
      revision: 5,
    });
    expect(put).toHaveBeenLastCalledWith('idle-factory', {
      schemaVersion: 1,
      expectedRevision: 4,
      deviceLabel: 'Mac Safari',
      data: { gold: 777, level: 6 },
      force: true,
    } satisfies CloudSavePutRequest<IdleGameState>);
    expect(manager.getRevision()).toBe(5);
    expect(manager.getPendingConflict()).toBeNull();
    expect(manager.isDirty()).toBe(false);
  });

  it('supports use_server conflict resolution and propagates remote elapsedSec', async () => {
    const localStore = new MemorySaveStore();
    const { adapter, put } = createMockCloudAdapter();

    const remoteRecord: SaveRecord<IdleGameState> = {
      schemaVersion: 1,
      revision: 9,
      deviceLabel: 'iPad',
      updatedAt: '2026-12-21T12:00:00.000Z',
      data: { gold: 12000, level: 18 },
    };

    put.mockRejectedValueOnce(new SaveConflictError(remoteRecord, 980));

    const onConflict = vi.fn();
    const manager = new SaveManager({
      slug: 'idle-factory',
      userId: 'user-2',
      localStore,
      cloud: adapter,
      onConflict,
    });

    manager.save<IdleGameState>({ gold: 300, level: 2 }, 1);
    await manager.flush();
    expect(onConflict).toHaveBeenCalledTimes(1);

    const resolved = await manager.resolveConflict<IdleGameState>('use_server');
    expect(resolved).toEqual({
      data: { gold: 12000, level: 18 },
      elapsedSec: 980,
      revision: 9,
    });
    expect(manager.getRevision()).toBe(9);
    expect(manager.isDirty()).toBe(false);

    const persisted = await localStore.get<IdleGameState>('user:user-2:idle-factory');
    expect(persisted).toEqual(remoteRecord);
  });

  it('resets both local and cloud saves and cancels pending debounced syncs', async () => {
    const localStore = new MemorySaveStore();
    const { adapter, put, del } = createMockCloudAdapter();

    const manager = new SaveManager({
      slug: 'idle-factory',
      userId: 'user-1',
      localStore,
      cloud: adapter,
      syncDebounceMs: 1000,
    });

    manager.save<IdleGameState>({ gold: 50, level: 1 }, 1);
    await manager.reset();

    await vi.advanceTimersByTimeAsync(2000);
    expect(put).not.toHaveBeenCalled();
    expect(del).toHaveBeenCalledWith('idle-factory');
    expect(await localStore.get('user:user-1:idle-factory')).toBeNull();
    expect(manager.getRevision()).toBe(0);
    expect(manager.isDirty()).toBe(false);
  });

  it('supports LocalStorageSaveStore, IndexedDbSaveStore, and HTTP 409 conflict adapter', async () => {
    const backing = new Map<string, string>();
    const ls = new LocalStorageSaveStore({
      getItem: (k) => backing.get(k) ?? null,
      setItem: (k, v) => {
        backing.set(k, v);
      },
      removeItem: (k) => {
        backing.delete(k);
      },
    });
    await ls.set('k1', {
      schemaVersion: 1,
      revision: 2,
      deviceLabel: 'Web',
      updatedAt: '2026-12-21T00:00:00.000Z',
      data: { gold: 10 },
    });
    expect((await ls.get<{ gold: number }>('k1'))?.data.gold).toBe(10);
    await ls.delete('k1');
    expect(await ls.get('k1')).toBeNull();

    // Minimal mock IDBFactory to verify IndexedDbSaveStore operations.
    const idbData = new Map<string, unknown>();
    const fakeFactory = {
      open: () => {
        const req: Record<string, unknown> = {};
        const db = {
          objectStoreNames: { contains: () => true },
          createObjectStore: vi.fn(),
          transaction: () => {
            const tx: Record<string, unknown> = {
              objectStore: () => ({
                get: (key: string) => {
                  const getReq: Record<string, unknown> = {};
                  queueMicrotask(() => {
                    getReq.result = idbData.get(key);
                    (getReq.onsuccess as (() => void) | undefined)?.();
                  });
                  return getReq;
                },
                put: (val: unknown, key: string) => {
                  idbData.set(key, val);
                  queueMicrotask(() => {
                    (tx.oncomplete as (() => void) | undefined)?.();
                  });
                },
                delete: (key: string) => {
                  idbData.delete(key);
                  queueMicrotask(() => {
                    (tx.oncomplete as (() => void) | undefined)?.();
                  });
                },
              }),
            };
            return tx;
          },
        };
        queueMicrotask(() => {
          req.result = db;
          (req.onsuccess as (() => void) | undefined)?.();
        });
        return req as unknown as IDBOpenDBRequest;
      },
    } as unknown as IDBFactory;

    const idb = new IndexedDbSaveStore(fakeFactory);
    await idb.set('slot', {
      schemaVersion: 1,
      revision: 3,
      deviceLabel: 'IDB',
      updatedAt: '2026-12-21T00:00:00.000Z',
      data: { gold: 99 },
    });
    expect((await idb.get<{ gold: number }>('slot'))?.data.gold).toBe(99);
    await idb.delete('slot');
    expect(await idb.get('slot')).toBeNull();

    const mockFetch = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          error: {
            code: 'save_revision_conflict',
            details: {
              server_revision: 12,
              server_device: 'iPhone Safari',
              server_updated_at: '2026-12-21T16:10:00Z',
              server_payload_json: { gold: 4000, level: 9 },
              elapsed_sec: 180,
            },
          },
        }),
        { status: 409, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    const httpCloud = createHttpSaveCloudAdapter({
      baseUrl: '/api/v1',
      getAuthHeaders: () => ({ Authorization: 'Bearer token-123' }),
      fetcher: mockFetch,
    });
    const res = await httpCloud.put<IdleGameState>('idle-factory', {
      schemaVersion: 1,
      expectedRevision: 10,
      deviceLabel: 'Desktop',
      data: { gold: 2000, level: 7 },
    });

    expect(res.status).toBe('conflict');
    if (res.status === 'conflict') {
      expect(res.remote.revision).toBe(12);
      expect(res.remote.deviceLabel).toBe('iPhone Safari');
      expect(res.remote.data).toEqual({ gold: 4000, level: 9 });
      expect(res.elapsedSec).toBe(180);
    }
  });
});
