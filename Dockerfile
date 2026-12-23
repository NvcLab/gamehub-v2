# ==============================================================================
# Stage 1: cargo-chef base (Rust 1.89+ on Debian Bookworm)
# ==============================================================================
FROM lukemathwalker/cargo-chef:latest-rust-1-bookworm AS chef
WORKDIR /workspace

# ==============================================================================
# Stage 2: Dependency recipe planner
# ==============================================================================
FROM chef AS planner
COPY . .
RUN cargo chef prepare --recipe-path recipe.json

# ==============================================================================
# Stage 3: Rust native API + WASM engines builder
# ==============================================================================
FROM chef AS rust-builder

ARG WASM_PACK_VERSION=0.13.1
ARG TARGETARCH

RUN apt-get update \
    && apt-get install -y --no-install-recommends binaryen curl ca-certificates \
    && rm -rf /var/lib/apt/lists/* \
    && rustup target add wasm32-unknown-unknown \
    && ARCH="${TARGETARCH:-$(dpkg --print-architecture)}" \
    && case "${ARCH}" in \
        amd64) WASM_PACK_ARCH="x86_64-unknown-linux-musl" ;; \
        arm64) WASM_PACK_ARCH="aarch64-unknown-linux-musl" ;; \
        *) echo "Unsupported architecture: ${ARCH}" >&2; exit 1 ;; \
       esac \
    && curl -fsSL "https://github.com/rustwasm/wasm-pack/releases/download/v${WASM_PACK_VERSION}/wasm-pack-v${WASM_PACK_VERSION}-${WASM_PACK_ARCH}.tar.gz" \
        | tar -xz --strip-components=1 -C /usr/local/bin "wasm-pack-v${WASM_PACK_VERSION}-${WASM_PACK_ARCH}/wasm-pack" \
    && wasm-pack --version \
    && wasm-opt --version

COPY --from=planner /workspace/recipe.json recipe.json

# Cook native release dependencies (panic = "unwind", SQLX_OFFLINE = true)
ENV SQLX_OFFLINE=true
RUN CARGO_PROFILE_RELEASE_LTO=thin \
    CARGO_PROFILE_RELEASE_CODEGEN_UNITS=1 \
    CARGO_PROFILE_RELEASE_OPT_LEVEL=s \
    cargo chef cook --release --recipe-path recipe.json

# Copy workspace sources (filtered by .dockerignore)
COPY . .

# Build native Axum API server binary (release profile keeps panic = "unwind")
RUN CARGO_PROFILE_RELEASE_LTO=thin \
    CARGO_PROFILE_RELEASE_CODEGEN_UNITS=1 \
    CARGO_PROFILE_RELEASE_OPT_LEVEL=s \
    cargo build --release --locked -p gamehub-api --bin gamehub-api \
    && strip --strip-all /workspace/target/release/gamehub-api

# Build shared game-core WASM package and any self-contained games/*/engine WASM packages
RUN set -eu; \
    build_wasm_crate() { \
      crate_dir="$1"; \
      CARGO_PROFILE_RELEASE_OPT_LEVEL=z \
      CARGO_PROFILE_RELEASE_LTO=true \
      CARGO_PROFILE_RELEASE_CODEGEN_UNITS=1 \
      CARGO_PROFILE_RELEASE_PANIC=abort \
      wasm-pack build --target web --release --no-opt --out-dir pkg "$crate_dir" -- --features wasm; \
      for wasm_file in "$crate_dir/pkg"/*.wasm; do \
        [ -f "$wasm_file" ] || continue; \
        wasm-opt -Oz --all-features -o "${wasm_file}.opt" "$wasm_file"; \
        mv "${wasm_file}.opt" "$wasm_file"; \
      done; \
    }; \
    mkdir -p /out/games /out/games-wasm /out/games-src /out/games-manifests; \
    build_wasm_crate crates/game-core; \
    if [ -d games ]; then \
      cp -a games/. /out/games-src/; \
      for pkg_json in games/*/package.json; do \
        [ -f "$pkg_json" ] || continue; \
        slug="$(basename "$(dirname "$pkg_json")")"; \
        mkdir -p "/out/games-manifests/$slug"; \
        cp "$pkg_json" "/out/games-manifests/$slug/package.json"; \
      done; \
      for engine_dir in games/*/engine; do \
        [ -f "$engine_dir/Cargo.toml" ] || continue; \
        slug="$(basename "$(dirname "$engine_dir")")"; \
        build_wasm_crate "$engine_dir"; \
        mkdir -p "/out/games-wasm/$slug/engine"; \
        cp -a "$engine_dir/pkg" "/out/games-wasm/$slug/engine/pkg"; \
      done; \
      for manifest in games/*/game.json; do \
        [ -f "$manifest" ] || continue; \
        slug="$(basename "$(dirname "$manifest")")"; \
        mkdir -p "/out/games/$slug"; \
        cp "$manifest" "/out/games/$slug/game.json"; \
      done; \
    fi

# ==============================================================================
# Stage 4: Frontend Vite SPA builder + static pre-compression (.br / .gz)
# ==============================================================================
FROM node:22-bookworm-slim AS web-builder
WORKDIR /workspace

ARG VITE_GLITCHTIP_DSN=""
ENV VITE_GLITCHTIP_DSN="${VITE_GLITCHTIP_DSN}"

RUN apt-get update \
    && apt-get install -y --no-install-recommends brotli gzip \
    && rm -rf /var/lib/apt/lists/* \
    && corepack enable

# Copy workspace manifests first for layer caching
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY apps/web/package.json apps/web/package.json
COPY packages/api-client/package.json packages/api-client/package.json
COPY packages/game-sdk/package.json packages/game-sdk/package.json
COPY --from=rust-builder /out/games-manifests ./games

RUN pnpm install --frozen-lockfile

# Copy frontend packages, apps/web, and compiled WASM packages
COPY packages ./packages
COPY apps/web ./apps/web
COPY --from=rust-builder /workspace/crates/game-core/pkg ./crates/game-core/pkg
COPY --from=rust-builder /out/games-src ./games
COPY --from=rust-builder /out/games-wasm ./_games_wasm

# Merge any built games/*/engine/pkg into games/ if self-contained games exist
RUN set -eu; \
    if [ -d _games_wasm ]; then \
      for slug_dir in _games_wasm/*; do \
        [ -d "$slug_dir" ] || continue; \
        slug="$(basename "$slug_dir")"; \
        mkdir -p "games/$slug/engine"; \
        cp -a "$slug_dir/engine/pkg" "games/$slug/engine/pkg"; \
      done; \
      rm -rf _games_wasm; \
    fi

RUN pnpm build

# Pre-compress static assets into .br (brotli quality 11) and .gz (gzip -9)
# so Axum ServeDir::precompressed_br/gzip serves them with 0% runtime CPU overhead.
RUN find apps/web/dist -type f \( \
        -name '*.js' -o -name '*.css' -o -name '*.wasm' \
        -o -name '*.svg' -o -name '*.json' -o -name '*.html' \
    \) -print0 \
    | xargs -0 -r -I{} sh -c 'brotli -f -k -q 11 "$1" && gzip -f -k -9 "$1"' _ {}

# ==============================================================================
# Stage 5: Minimal hardened runtime image (Debian Bookworm Slim, non-root)
# ==============================================================================
FROM debian:bookworm-slim AS runtime

RUN DEBIAN_FRONTEND=noninteractive apt-get update \
    && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends ca-certificates fonts-dejavu-core \
    && rm -rf /var/lib/apt/lists/* /usr/share/doc/* /usr/share/man/* /usr/share/info/* \
    && groupadd --gid 10001 appuser \
    && useradd --uid 10001 --gid 10001 --no-create-home --shell /usr/sbin/nologin appuser \
    && mkdir -p /app/static /app/games \
    && chown -R 10001:10001 /app

WORKDIR /app

COPY --from=rust-builder --chown=10001:10001 /workspace/target/release/gamehub-api /app/gamehub-api
COPY --from=rust-builder --chown=10001:10001 /out/games /app/games
COPY --from=web-builder --chown=10001:10001 /workspace/apps/web/dist /app/static

ARG APP_VERSION=""
ARG GIT_SHA=""
ARG BUILD_TIMESTAMP=""

ENV APP_ENV=production \
    HOST=0.0.0.0 \
    PORT=8080 \
    STATIC_DIR=/app/static \
    RUST_LOG=info \
    APP_VERSION="${APP_VERSION}" \
    GIT_SHA="${GIT_SHA}" \
    BUILD_TIMESTAMP="${BUILD_TIMESTAMP}"

EXPOSE 8080

USER 10001:10001

HEALTHCHECK --interval=15s --timeout=5s --start-period=15s --retries=3 \
    CMD ["/app/gamehub-api", "--healthcheck"]

CMD ["/app/gamehub-api"]
