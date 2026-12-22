import { type DecodedReplay, decodeReplayBinary } from '@gamehub/game-sdk';
import type { ReplayWorkerRequest, ReplayWorkerResponse } from './replay-worker';

export interface DecodedReplaySummary {
  readonly decoded: DecodedReplay;
  readonly byteLength: number;
  readonly eventCount: number;
  readonly lastTick: number;
  readonly decodedInWorker: boolean;
}

export interface DecodeReplayOptions {
  readonly signal?: AbortSignal;
  readonly timeoutMs?: number;
}

const DEFAULT_DECODE_TIMEOUT_MS = 5_000;
let nextRequestId = 1;

function decodeReplayInline(bytes: Uint8Array): DecodedReplaySummary {
  const decoded = decodeReplayBinary(bytes);
  const lastEvent = decoded.events[decoded.events.length - 1];
  return {
    decoded,
    byteLength: bytes.byteLength,
    eventCount: decoded.events.length,
    lastTick: lastEvent ? lastEvent.tick : 0,
    decodedInWorker: false,
  };
}

/**
 * Decodes a binary replay payload inside an isolated Web Worker when available,
 * falling back cleanly to inline decoding in environments without Worker support (e.g. jsdom).
 */
export async function decodeReplayInWorker(
  bytes: Uint8Array,
  options: DecodeReplayOptions = {},
): Promise<DecodedReplaySummary> {
  if (options.signal?.aborted) {
    throw new DOMException('Replay decode aborted', 'AbortError');
  }

  if (typeof Worker === 'undefined') {
    return decodeReplayInline(bytes);
  }

  let worker: Worker;
  try {
    worker = new Worker(new URL('./replay-worker.ts', import.meta.url), { type: 'module' });
  } catch {
    return decodeReplayInline(bytes);
  }

  const requestId = nextRequestId;
  nextRequestId += 1;
  const timeoutMs = options.timeoutMs ?? DEFAULT_DECODE_TIMEOUT_MS;

  return new Promise<DecodedReplaySummary>((resolve, reject) => {
    let settled = false;

    const cleanup = () => {
      if (timer !== undefined) {
        clearTimeout(timer);
      }
      options.signal?.removeEventListener('abort', handleAbort);
      worker.terminate();
    };

    const handleAbort = () => {
      if (settled) {
        return;
      }
      settled = true;
      cleanup();
      reject(new DOMException('Replay decode aborted', 'AbortError'));
    };

    const timer = setTimeout(() => {
      if (settled) {
        return;
      }
      settled = true;
      cleanup();
      reject(new Error('Replay decode timed out'));
    }, timeoutMs);

    options.signal?.addEventListener('abort', handleAbort, { once: true });

    worker.onmessage = (event: MessageEvent<ReplayWorkerResponse>) => {
      const payload = event.data;
      if (!payload || payload.id !== requestId || settled) {
        return;
      }
      settled = true;
      cleanup();
      if (payload.ok) {
        resolve({
          decoded: payload.decoded,
          byteLength: payload.byteLength,
          eventCount: payload.decoded.events.length,
          lastTick: payload.lastTick,
          decodedInWorker: true,
        });
      } else {
        reject(new Error(payload.error));
      }
    };

    worker.onerror = () => {
      if (settled) {
        return;
      }
      settled = true;
      cleanup();
      try {
        resolve(decodeReplayInline(bytes));
      } catch (err) {
        reject(err instanceof Error ? err : new Error('Failed to decode replay payload'));
      }
    };

    // Transfer a cloned ArrayBuffer so the caller's Uint8Array stays intact for ReplayView.
    const transferCopy = bytes.slice();
    const request: ReplayWorkerRequest = {
      id: requestId,
      buffer: transferCopy.buffer,
    };
    worker.postMessage(request, [transferCopy.buffer]);
  });
}
