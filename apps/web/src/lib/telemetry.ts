/**
 * Lightweight GlitchTip / Sentry-compatible error reporter for client-side crashes.
 * Active only when `VITE_GLITCHTIP_DSN` is configured at build time.
 */

interface ParsedDsn {
  readonly endpoint: string;
  readonly publicKey: string;
}

function parseDsn(raw: string | undefined): ParsedDsn | null {
  if (!raw) return null;
  try {
    const url = new URL(raw.trim());
    const publicKey = url.username;
    const projectId = url.pathname.replace(/^\/+|\/+$/g, '');
    if (!publicKey || !projectId) return null;
    return {
      endpoint: `${url.protocol}//${url.host}/api/${projectId}/envelope/`,
      publicKey,
    };
  } catch {
    return null;
  }
}

const parsedDsn = parseDsn(import.meta.env.VITE_GLITCHTIP_DSN as string | undefined);
let installed = false;

export function captureClientError(error: unknown, context?: Record<string, unknown>): void {
  if (!parsedDsn) return;
  const err = error instanceof Error ? error : new Error(String(error));
  const eventId = crypto.randomUUID().replace(/-/g, '');
  const header = JSON.stringify({
    event_id: eventId,
    sent_at: new Date().toISOString(),
    dsn: import.meta.env.VITE_GLITCHTIP_DSN,
  });
  const itemHeader = JSON.stringify({ type: 'event' });
  const payload = JSON.stringify({
    event_id: eventId,
    timestamp: Date.now() / 1000,
    platform: 'javascript',
    level: 'error',
    environment: import.meta.env.MODE,
    exception: {
      values: [
        {
          type: err.name || 'Error',
          value: err.message || 'Unknown client error',
        },
      ],
    },
    extra: context,
    request: {
      url: window.location.origin + window.location.pathname,
    },
  });

  const body = `${header}\n${itemHeader}\n${payload}`;
  try {
    const url = `${parsedDsn.endpoint}?sentry_key=${encodeURIComponent(parsedDsn.publicKey)}&sentry_version=7`;
    if (navigator.sendBeacon) {
      navigator.sendBeacon(url, body);
    } else {
      void fetch(url, { method: 'POST', body, keepalive: true }).catch(() => {});
    }
  } catch {
    // Telemetry must never break the app.
  }
}

export function initClientTelemetry(): void {
  if (installed || !parsedDsn) return;
  installed = true;

  window.addEventListener('error', (event) => {
    captureClientError(event.error ?? event.message, {
      source: 'window.onerror',
    });
  });

  window.addEventListener('unhandledrejection', (event) => {
    captureClientError(event.reason, {
      source: 'window.unhandledrejection',
    });
  });
}
