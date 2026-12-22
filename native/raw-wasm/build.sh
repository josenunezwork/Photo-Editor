#!/usr/bin/env bash
# Builds raw_decoder.wasm (the camera RAW decoder) and prints its sha256.
#
# Toolchain (installed 2026-12-10 with Homebrew's rustup, no curl-pipe-sh):
#   brew install rustup                                   # rustup 1.29.3, keg-only
#   "$(brew --prefix rustup)/bin/rustup" set profile minimal
#   "$(brew --prefix rustup)/bin/rustup" default stable   # rustc/cargo 1.100.1
#   "$(brew --prefix rustup)/bin/rustup" target add wasm32-unknown-unknown
# rust-toolchain.toml pins the channel (1.100.1) and the target; Cargo.lock pins every crate (--locked).
#
# Usage: native/raw-wasm/build.sh [output.wasm]   (default: raw_decoder.wasm next to this script)
# Build products go to $CARGO_TARGET_DIR (default <repo>/.tmp/raw-wasm-target), never into the crate folder.
set -euo pipefail
crate="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
repo="$(cd "$crate/../.." && pwd)"
out="${1:-$crate/raw_decoder.wasm}"
# Resolve a relative output path against the caller's directory before changing into the crate.
case "$out" in /*) ;; *) out="$PWD/$out" ;; esac
if ! command -v cargo >/dev/null 2>&1 && command -v brew >/dev/null 2>&1; then
  PATH="$(brew --prefix rustup)/bin:$PATH"
fi
export CARGO_TARGET_DIR="${CARGO_TARGET_DIR:-$repo/.tmp/raw-wasm-target}"
cd "$crate"
sysroot="$(rustc --print sysroot)"
registry="${CARGO_HOME:-$HOME/.cargo}/registry/src"
# Remap every absolute path the compiler could embed, so the bytes do not depend on who builds or where.
# The flags are separated by 0x1f, not spaces, so a checkout path with a space still builds.
sep=$'\x1f'
export CARGO_ENCODED_RUSTFLAGS="-C${sep}target-feature=+simd128${sep}--remap-path-prefix=$crate=/raw-wasm${sep}--remap-path-prefix=$registry=/registry${sep}--remap-path-prefix=$sysroot=/rust"
export SOURCE_DATE_EPOCH=0
cargo build --release --locked --target wasm32-unknown-unknown
cp "$CARGO_TARGET_DIR/wasm32-unknown-unknown/release/raw_wasm.wasm" "$out"
shasum -a 256 "$out" | cut -d' ' -f1
