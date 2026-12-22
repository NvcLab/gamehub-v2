# GameHub v2

Browser and Telegram arcade for solo daily seeds, verified leaderboards, and live PvP rooms.

## Architecture

The backend is a Rust workspace (`Axum`, `Tokio`, `SQLx`, `fred`, `utoipa`, `ts-rs`) backed by PostgreSQL 18 and Valkey 9. It exposes the REST API, a single multiplexed `/ws` endpoint, Valkey `ZSET` leaderboards, presence, matchmaking, and replay verification. Sign-in uses `idwick` OIDC (`@idwick/sdk` on the frontend and `idwick` in Rust) with one-time 15-second `ws_ticket` tokens for WebSocket auth, so passkeys, 2FA, and SSO stay outside the app.

Each game lives in one directory under `games/<slug>/` containing `game.json`, `locales/{en,ru}.json`, an optional Rust `engine/` compiled to lazy per-game WASM plus native server validation/AI, and a React/Canvas/PixiJS `ui/` entry. Both the frontend and backend discover games from that layout without manual wiring. Production ships as a single multi-stage Docker image (`cargo-chef`, `wasm-pack`, Vite SPA) published to GHCR, deployed via Komodo behind `infra-ingress` (Cloudflare Tunnel and Caddy), with secrets from Infisical and error reporting in GlitchTip.

## Documentation

- [Design specification](docs/DESIGN.md) — core architecture, progression, GameSDK v2, Dual-Launch (Web/PWA and Telegram Mini App), and post-MVP roadmap
- [Database and Valkey 9](docs/DATABASE.md) — PostgreSQL 18 schema (`uuidv7()`), indexes, migrations 0001–0005, and Valkey 9 key/TTL map
- [API and WebSocket protocol](docs/API_PROTOCOL.md) — REST endpoints, error envelope, multiplexed `/ws` (`v: 1`), and Dual-Launch link resolver
- [Game authoring guide](docs/GAME_AUTHORING.md) — `games/<slug>/game.json` schema, Rust WASM/native engine contract, and GameSDK UI patterns
- [UI system and UX](docs/UI_SYSTEM.md) — Clean-Contrast tokens, responsive App Shell, GamePlayer HUD, `<RoomShell />`, and Telegram Mini App layout
- [Infrastructure and operations](docs/INFRA.md) — multi-stage GHCR image, Komodo `compose.yaml` (PG 18 and Valkey 9), `infra-ingress` Caddy, Infisical secrets, and runbooks
- [MVP implementation plan](docs/MVP_PLAN.md) — Phases 0–6 with Definition of Done
- [Contributing and agent workflow](docs/CONTRIBUTING.md) and [AGENTS.md](AGENTS.md) — branch naming, Conventional Commits, Issue/PR templates, and merge rules
