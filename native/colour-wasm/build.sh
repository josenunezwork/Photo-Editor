#!/usr/bin/env bash
# Builds colour.wasm (CLI decode helpers) and/or icc_transform.wasm (slim browser ICC-only moxcms + SIMD)
# and prints their sha256.
#
# Toolchain (installed 2026-12-10 with Homebrew's rustup, no curl-pipe-sh):
#   brew install rustup                                   # rustup 1.29.3, keg-only
#   "$(brew --prefix rustup)/bin/rustup" set profile minimal
#   "$(brew --prefix rustup)/bin/rustup" default stable   # rustc/cargo 1.100.1
#   "$(brew --prefix rustup)/bin/rustup" target add wasm32-unknown-unknown
# rust-toolchain.toml pins the channel (1.100.1) and the target; Cargo.lock pins every crate (--locked).
#
# Usage:
#   native/colour-wasm/build.sh                        # builds both colour.wasm and icc_transform.wasm
#   native/colour-wasm/build.sh --icc [output.wasm]    # builds icc_transform.wasm only (default: icc_transform.wasm)
#   native/colour-wasm/build.sh [output.wasm]          # builds colour.wasm only to output.wasm
# Build products go to $CARGO_TARGET_DIR (default <repo>/.tmp/colour-wasm-target), never into the crate folder.
set -euo pipefail
crate="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
repo="$(cd "$crate/../.." && pwd)"
if ! command -v cargo >/dev/null 2>&1 && command -v brew >/dev/null 2>&1; then
  PATH="$(brew --prefix rustup)/bin:$PATH"
fi
caller_pwd="$PWD"
export CARGO_TARGET_DIR="${CARGO_TARGET_DIR:-$repo/.tmp/colour-wasm-target}"
cd "$crate"
sysroot="$(rustc --print sysroot)"
registry="${CARGO_HOME:-$HOME/.cargo}/registry/src"
# Remap every absolute path the compiler could embed, so the bytes do not depend on who builds or where.
base_flags="--remap-path-prefix=$crate=/colour-wasm --remap-path-prefix=$registry=/registry --remap-path-prefix=$sysroot=/rust"
export SOURCE_DATE_EPOCH=0

resolve_out() {
  case "$1" in /*) printf '%s\n' "$1" ;; *) printf '%s\n' "$caller_pwd/$1" ;; esac
}

build_colour() {
  local out="$1"
  RUSTFLAGS="$base_flags" cargo build --release --locked --target wasm32-unknown-unknown
  cp "$CARGO_TARGET_DIR/wasm32-unknown-unknown/release/colour_wasm.wasm" "$out"
  shasum -a 256 "$out" | cut -d' ' -f1
}

build_icc() {
  local out="$1"
  RUSTFLAGS="-C target-feature=+simd128 -C opt-level=z $base_flags" cargo build --release --locked --no-default-features --target wasm32-unknown-unknown
  cp "$CARGO_TARGET_DIR/wasm32-unknown-unknown/release/colour_wasm.wasm" "$out"
  shasum -a 256 "$out" | cut -d' ' -f1
}

if [ "$#" -eq 0 ]; then
  colour_sha="$(build_colour "$crate/colour.wasm")"
  icc_sha="$(build_icc "$crate/icc_transform.wasm")"
  printf 'colour.wasm %s\n' "$colour_sha"
  printf 'icc_transform.wasm %s\n' "$icc_sha"
elif [ "$1" = "--icc" ]; then
  out="${2:-$crate/icc_transform.wasm}"
  build_icc "$(resolve_out "$out")"
else
  build_colour "$(resolve_out "$1")"
fi
