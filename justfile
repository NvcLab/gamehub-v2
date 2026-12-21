set shell := ["bash", "-euo", "pipefail", "-c"]

# List available recipes
default:
    @just --list

# Start local dev environment (infra + backend + frontend)
dev:
    @echo "Starting GameHub v2 dev stack..."
    @if [ -f compose.yaml ]; then docker compose up -d postgres valkey; fi
    @if [ -d apps/api ] && [ -d apps/web ]; then \
        trap 'kill 0' EXIT; \
        (cargo run -p gamehub-api) & \
        (pnpm --filter @gamehub/web dev) & \
        wait; \
    elif [ -d apps/web ]; then \
        pnpm --filter @gamehub/web dev; \
    elif [ -d apps/api ]; then \
        cargo run -p gamehub-api; \
    else \
        echo "No apps/api or apps/web initialized yet."; \
    fi

# Build all game WASM engines (profile wasm-release + wasm-opt -Oz)
wasm:
    @if [ -x scripts/build-wasm.sh ]; then \
        ./scripts/build-wasm.sh; \
    elif [ -f scripts/build-wasm.py ]; then \
        python3 scripts/build-wasm.py; \
    else \
        for dir in games/*/engine; do \
            if [ -f "$$dir/Cargo.toml" ]; then \
                echo "Building WASM for $$dir..."; \
                wasm-pack build "$$dir" --target web --profile wasm-release -- --features wasm; \
            fi; \
        done; \
    fi

# Export Rust ts-rs types and OpenAPI schema, then regenerate TS clients
codegen:
    pnpm run codegen:ts
    pnpm run codegen:api

# Update SQLx offline query cache (.sqlx/) against running PostgreSQL
sqlx-prepare:
    cargo sqlx prepare --workspace -- --all-targets

# Scaffold a new self-contained game under games/<slug>/
new-game slug template="arcade":
    @if [ -f scripts/new-game.py ]; then \
        python3 scripts/new-game.py "{{slug}}" --template "{{template}}"; \
    elif [ -x scripts/new-game.sh ]; then \
        ./scripts/new-game.sh "{{slug}}" "{{template}}"; \
    else \
        echo "scripts/new-game is not installed yet (planned in scripts/)."; \
        exit 1; \
    fi

# Run all static checks (Rust fmt/clippy + TS typecheck + Biome + project invariant script)
check:
    @if [ -f Cargo.toml ]; then \
        cargo fmt --all -- --check; \
        cargo clippy --workspace --all-targets -- -D warnings; \
    fi
    pnpm typecheck
    pnpm exec biome check .
    @if [ -f scripts/check-project.py ]; then \
        python3 scripts/check-project.py; \
    fi

# Run all unit & integration tests (Rust + JS/TS)
test:
    @if [ -f Cargo.toml ]; then \
        if command -v cargo-nextest >/dev/null 2>&1; then \
            cargo nextest run --workspace; \
        else \
            cargo test --workspace; \
        fi; \
    fi
    pnpm test

# Build workspace artifacts (WASM + Rust release + JS/TS packages & web app)
build:
    just wasm
    @if [ -f Cargo.toml ]; then \
        cargo build --workspace --release; \
    fi
    pnpm build
