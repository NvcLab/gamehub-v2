import { type DecodedReplay, decodeReplayBinary } from '@gamehub/game-sdk';

export interface ReplayWorkerRequest {
  readonly id: number;
  readonly buffer: ArrayBuffer;
}

export type ReplayWorkerResponse =
  | {
      readonly id: number;
      readonly ok: true;
      readonly decoded: DecodedReplay;
      readonly byteLength: number;
      readonly lastTick: number;
    }
  | {
      readonly id: number;
      readonly ok: false;
      readonly error: string;
    };

/**
 * Isolated Web Worker entry point for decoding replay payloads off the main UI thread.
 */
self.onmessage = (event: MessageEvent<ReplayWorkerRequest>) => {
  const { id, buffer } = event.data;
  try {
    const bytes = new Uint8Array(buffer);
    const decoded = decodeReplayBinary(bytes);
    const lastEvent = decoded.events[decoded.events.length - 1];
    const response: ReplayWorkerResponse = {
      id,
      ok: true,
      decoded,
      byteLength: bytes.byteLength,
      lastTick: lastEvent ? lastEvent.tick : 0,
    };
    self.postMessage(response);
  } catch (err) {
    const response: ReplayWorkerResponse = {
      id,
      ok: false,
      error: err instanceof Error ? err.message : 'Failed to decode replay payload',
    };
    self.postMessage(response);
  }
};
