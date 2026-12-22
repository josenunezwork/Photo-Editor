#!/usr/bin/env bash
# Builds fill.wasm (patch search and join passes of the full-size texture fill with wasm SIMD) and prints its sha256.
# Same toolchain and pattern as native/filters-wasm/build.sh: rust-toolchain.toml pins the channel and the
# wasm32-unknown-unknown target; the crate has no dependencies, and Cargo.lock is committed (--locked).
#
# Usage: native/fill-wasm/build.sh [output.wasm]   (default: fill.wasm next to this script)
# Build products go to $CARGO_TARGET_DIR (default <repo>/.tmp/fill-wasm-target), never into the crate folder.
set -euo pipefail
crate="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
repo="$(cd "$crate/../.." && pwd)"
out="${1:-$crate/fill.wasm}"
case "$out" in /*) ;; *) out="$PWD/$out" ;; esac
if ! command -v cargo >/dev/null 2>&1 && command -v brew >/dev/null 2>&1; then
  PATH="$(brew --prefix rustup)/bin:$PATH"
fi
export CARGO_TARGET_DIR="${CARGO_TARGET_DIR:-$repo/.tmp/fill-wasm-target}"
cd "$crate"
sysroot="$(rustc --print sysroot)"
# Remap every absolute path the compiler could embed, so the bytes do not depend on who builds or where.
# The encoded form takes a separator byte, because a checkout path may hold a space.
sep=$'\x1f'
export CARGO_ENCODED_RUSTFLAGS="-Ctarget-feature=+simd128${sep}--remap-path-prefix=$crate=/fill-wasm${sep}--remap-path-prefix=$sysroot=/rust"
export SOURCE_DATE_EPOCH=0
cargo build --release --locked --target wasm32-unknown-unknown
cp "$CARGO_TARGET_DIR/wasm32-unknown-unknown/release/fill_wasm.wasm" "$out"
shasum -a 256 "$out" | cut -d' ' -f1
