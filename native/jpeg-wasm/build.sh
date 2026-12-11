#!/usr/bin/env bash
# Builds jpeg_encoder.wasm (the CLI JPEG exports' encoder) and prints its sha256.
#
# Toolchain (installed 2026-12-10 with Homebrew's rustup, no curl-pipe-sh):
#   brew install rustup                                   # rustup 1.29.3, keg-only
#   "$(brew --prefix rustup)/bin/rustup" set profile minimal
#   "$(brew --prefix rustup)/bin/rustup" default stable   # rustc/cargo 1.100.1
#   "$(brew --prefix rustup)/bin/rustup" target add wasm32-unknown-unknown
# rust-toolchain.toml pins the channel (1.100.1) and the target; Cargo.lock pins every crate (--locked).
#
# Usage: native/jpeg-wasm/build.sh [output.wasm]   (default: jpeg_encoder.wasm next to this script)
# Build products go to $CARGO_TARGET_DIR (default <repo>/.tmp/jpeg-wasm-target), never into the crate folder.
set -euo pipefail
crate="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
repo="$(cd "$crate/../.." && pwd)"
out="${1:-$crate/jpeg_encoder.wasm}"
# Resolve a relative output path against the caller's directory before changing into the crate.
case "$out" in /*) ;; *) out="$PWD/$out" ;; esac
if ! command -v cargo >/dev/null 2>&1 && command -v brew >/dev/null 2>&1; then
  PATH="$(brew --prefix rustup)/bin:$PATH"
fi
export CARGO_TARGET_DIR="${CARGO_TARGET_DIR:-$repo/.tmp/jpeg-wasm-target}"
cd "$crate"
sysroot="$(rustc --print sysroot)"
registry="${CARGO_HOME:-$HOME/.cargo}/registry/src"
# Remap every absolute path the compiler could embed, so the bytes do not depend on who builds or where.
export RUSTFLAGS="--remap-path-prefix=$crate=/jpeg-wasm --remap-path-prefix=$registry=/registry --remap-path-prefix=$sysroot=/rust"
export SOURCE_DATE_EPOCH=0
cargo build --release --locked --target wasm32-unknown-unknown
cp "$CARGO_TARGET_DIR/wasm32-unknown-unknown/release/jpeg_wasm.wasm" "$out"
shasum -a 256 "$out" | cut -d' ' -f1
