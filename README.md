# GameHub v2

Modular browser gaming platform rebuilt from scratch for the NvcLab ecosystem.

## Planned Architecture
- **Auth & Profiles:** `idwick` OIDC (`@idwick/sdk` + `idwick` Python SDK) — Passkeys, 2FA, SSO, zero custom password/OAuth code.
- **Backend:** Python (FastAPI) + SQLAlchemy 2 async + PostgreSQL + Valkey (universal WebSocket PvP rooms, presence, pub/sub) + plugin-based per-game anti-cheat validators.
- **Frontend:** React 19 + TypeScript + Vite + TanStack Router + TanStack Query + `shadcn/ui` + OpenAPI-generated typed client + lazy-loaded game bundles.
- **Games (`games/<slug>/`):** Strict separation between pure TypeScript `engine/` and thin React UI wrapper, bilingual EN/RU locales, cloud saves & leaderboards.
- **Ops:** Deployed via Komodo behind unified `infra-ingress` (Cloudflare Tunnel + Caddy), secrets via Infisical, telemetry via GlitchTip.
