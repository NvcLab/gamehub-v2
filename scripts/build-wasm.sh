#!/usr/bin/env bash
set -euo pipefail

# Builds crates/game-core and all games/*/engine Rust crates to WebAssembly
# using wasm-pack (--profile wasm-release) + wasm-opt (-Oz).

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"
WASM_PACK_VERSION="${WASM_PACK_VERSION:-0.13.1}"
USE_DOCKER=0

usage() {
  cat <<'EOF'
Usage: scripts/build-wasm.sh [OPTIONS]

Builds WebAssembly packages for crates/game-core and every games/*/engine crate
using the workspace `wasm-release` profile and `wasm-opt -Oz`.

Options:
  --docker    Run the WASM build inside a rust:1-bookworm Docker container
              (useful when wasm-pack / wasm32-unknown-unknown are not installed locally).
  -h, --help  Show this help message.
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --docker)
      USE_DOCKER=1
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "Unknown argument: $1" >&2
      usage >&2
      exit 2
      ;;
  esac
done

run_in_docker() {
  if ! command -v docker >/dev/null 2>&1; then
    echo "[build-wasm] Error: --docker requested, but 'docker' is not installed." >&2
    exit 1
  fi

  local host_arch wasm_arch
  host_arch="$(uname -m)"
  case "${host_arch}" in
    x86_64|amd64) wasm_arch="x86_64-unknown-linux-musl" ;;
    aarch64|arm64) wasm_arch="aarch64-unknown-linux-musl" ;;
    *)
      echo "[build-wasm] Unsupported host architecture: ${host_arch}" >&2
      exit 1
      ;;
  esac

  echo "[build-wasm] Running WASM build inside Docker (rust:1-bookworm)..."
  docker run --rm \
    -v "${REPO_ROOT}:/workspace" \
    -w /workspace \
    -e "WASM_PACK_VERSION=${WASM_PACK_VERSION}" \
    -e "WASM_PACK_ARCH=${wasm_arch}" \
    rust:1-bookworm \
    bash -euo pipefail -c '
      apt-get update -qq && apt-get install -y -qq --no-install-recommends binaryen curl ca-certificates >/dev/null
      rustup target add wasm32-unknown-unknown
      curl -fsSL "https://github.com/rustwasm/wasm-pack/releases/download/v${WASM_PACK_VERSION}/wasm-pack-v${WASM_PACK_VERSION}-${WASM_PACK_ARCH}.tar.gz" \
        | tar -xz --strip-components=1 -C /usr/local/bin "wasm-pack-v${WASM_PACK_VERSION}-${WASM_PACK_ARCH}/wasm-pack"
      ./scripts/build-wasm.sh
    '
}

if [[ "${USE_DOCKER}" -eq 1 ]]; then
  run_in_docker
  exit 0
fi

if ! command -v wasm-pack >/dev/null 2>&1; then
  cat >&2 <<'EOF'
[build-wasm] Error: `wasm-pack` is not installed in PATH.

Install local prerequisites:
  rustup target add wasm32-unknown-unknown
  cargo install wasm-pack
  # plus binaryen (provides `wasm-opt`) via your system package manager

Or build via Docker without installing local WASM toolchains:
  ./scripts/build-wasm.sh --docker
EOF
  exit 1
fi

HAS_WASM_OPT=0
if command -v wasm-opt >/dev/null 2>&1; then
  HAS_WASM_OPT=1
else
  echo "[build-wasm] Warning: 'wasm-opt' (binaryen) not found; skipping -Oz post-optimization." >&2
fi

build_crate() {
  local crate_dir="$1"
  local rel_dir="${crate_dir#"${REPO_ROOT}/"}"
  local out_dir="${crate_dir}/pkg"

  echo "[build-wasm] Building ${rel_dir} (opt-level=z, lto=true, panic=abort, target=web)..."
  CARGO_PROFILE_RELEASE_OPT_LEVEL=z \
  CARGO_PROFILE_RELEASE_LTO=true \
  CARGO_PROFILE_RELEASE_CODEGEN_UNITS=1 \
  CARGO_PROFILE_RELEASE_PANIC=abort \
  wasm-pack build \
    --target web \
    --release \
    --no-opt \
    --out-dir pkg \
    "${crate_dir}" \
    -- --features wasm

  if [[ "${HAS_WASM_OPT}" -eq 1 ]]; then
    local wasm_file
    for wasm_file in "${out_dir}"/*.wasm; do
      [[ -f "${wasm_file}" ]] || continue
      wasm-opt -Oz --all-features -o "${wasm_file}.opt" "${wasm_file}"
      mv "${wasm_file}.opt" "${wasm_file}"
      local size_bytes
      size_bytes="$(wc -c < "${wasm_file}")"
      echo "[build-wasm] Optimized ${wasm_file#"${REPO_ROOT}/"} (${size_bytes} bytes)"
    done
  fi
}

cd "${REPO_ROOT}"

built_count=0
if [[ -f "${REPO_ROOT}/crates/game-core/Cargo.toml" ]]; then
  build_crate "${REPO_ROOT}/crates/game-core"
  built_count=$((built_count + 1))
fi

shopt -s nullglob
for engine_dir in "${REPO_ROOT}"/games/*/engine; do
  if [[ -f "${engine_dir}/Cargo.toml" ]]; then
    build_crate "${engine_dir}"
    built_count=$((built_count + 1))
  fi
done
shopt -u nullglob

echo "[build-wasm] Done (${built_count} WASM package(s) built)."
