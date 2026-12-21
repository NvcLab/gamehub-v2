# GameHub v2

Modular browser gaming platform rebuilt from scratch for the NvcLab ecosystem.

## Architecture
- **Auth & Profiles:** `idwick` OIDC (`@idwick/sdk` on web + `idwick` Rust SDK on API + one-time 15s `ws_ticket` for `/ws`) — Passkeys, 2FA, SSO, zero custom password/OAuth code.
- **Backend & Shared Engines (Rust + WASM):** Rust (`Axum` + `Tokio` + `SQLx` + `fred`/Valkey 9 + `utoipa` + `ts-rs` + PostgreSQL 18) for API, single multiplexed WebSocket (`/ws`), Valkey `ZSET` leaderboards, presence, matchmaking, and anti-cheat.
- **Self-Contained Games (`games/<slug>/`):** 1 folder = entire game (`game.json`, `locales/{en,ru}.json`, optional Rust `engine/` compiled to per-game lazy **WASM** + native server validator/AI, and thin React/Canvas/PixiJS `ui/`) with zero-touch auto-discovery on both frontend and backend.
- **Ops:** Single multi-stage Docker image (`cargo-chef` + `wasm-pack` + Vite SPA) deployed via Komodo from GHCR behind unified `infra-ingress` (Cloudflare Tunnel + Caddy), secrets via Infisical, telemetry via GlitchTip.

## Architecture Docs
- [Design Specification](docs/DESIGN.md) — product vision, core architecture, progression, GameSDK v2, Dual-Launch (Web/PWA + Telegram Mini App) & v2.1+ roadmap
- [Database & Valkey 9](docs/DATABASE.md) — PostgreSQL 18 DDL (`uuidv7()`), indexes, migrations 0001–0005 & Valkey 9 key/TTL map
- [API & WebSocket Protocol](docs/API_PROTOCOL.md) — REST catalog, error envelope, multiplexed `/ws` (`v: 1`) & Dual-Launch link resolver
- [Game Authoring Guide](docs/GAME_AUTHORING.md) — `games/<slug>/game.json` schema, Rust WASM/native engine contract & GameSDK UI patterns
- [UI System & UX](docs/UI_SYSTEM.md) — Modern Arcade / Clean-Contrast tokens, responsive App Shell, GamePlayer HUD, `<RoomShell />` & Telegram Mini App UX
- [Infrastructure & Ops](docs/INFRA.md) — multi-stage GHCR image, Komodo `compose.yaml` (PG 18 + Valkey 9), `infra-ingress` Caddy, Infisical secrets & runbooks
- [MVP Implementation Plan](docs/MVP_PLAN.md) — step-by-step Phases 0–6 with Definition of Done
- [Contributing, Issues, PR & Agent Workflow](docs/CONTRIBUTING.md) & [AGENTS.md](AGENTS.md) — branch naming, Conventional Commits, Issue/PR templates & autonomous merge rules
