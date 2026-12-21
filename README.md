# GameHub v2

Modular browser gaming platform rebuilt from scratch for the NvcLab ecosystem.

## Architecture
- **Auth & Profiles:** `idwick` OIDC (`@idwick/sdk` on web + `idwick` Rust SDK on API + one-time 15s `ws_ticket` for `/ws`) — Passkeys, 2FA, SSO, zero custom password/OAuth code.
- **Backend & Shared Engines (Rust + WASM):** Rust (`Axum` + `Tokio` + `SQLx` + `fred`/Valkey 8 + `utoipa` + `ts-rs` + PostgreSQL 17) for API, single multiplexed WebSocket (`/ws`), Valkey `ZSET` leaderboards, presence, matchmaking, and anti-cheat.
- **Self-Contained Games (`games/<slug>/`):** 1 folder = entire game (`game.json`, `locales/{en,ru}.json`, optional Rust `engine/` compiled to per-game lazy **WASM** + native server validator/AI, and thin React/Canvas/PixiJS `ui/`) with zero-touch auto-discovery on both frontend and backend.
- **Ops:** Single multi-stage Docker image (`cargo-chef` + `wasm-pack` + Vite SPA) deployed via Komodo from GHCR behind unified `infra-ingress` (Cloudflare Tunnel + Caddy), secrets via Infisical, telemetry via GlitchTip.

## Docs
- [Design Specification](docs/DESIGN.md)
- [MVP Implementation Plan](docs/MVP_PLAN.md)
