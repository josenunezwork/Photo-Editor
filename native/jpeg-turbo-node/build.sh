#!/bin/bash
# Builds the libjpeg-turbo JPEG decode add-on (turbo_decode.c) that scripts/marketplaceBatch/jpegTurboNative.ts loads.
# Output: <repo>/.tmp/native/turbo_decode.node (git-ignored, never committed), or the path given as $1.
# Needs clang, Node's headers (node_api.h) and libjpeg-turbo 3's static libturbojpeg.a (Homebrew: brew install jpeg-turbo).
# The library is linked statically, so the .node depends on nothing but the Node process that loads it. Without the
# add-on the CLI decodes with mozjpeg WASM, which gives the same pixels about 4x slower.
# Env: JPEG_TURBO_PREFIX overrides the libjpeg-turbo prefix; NODE_INCLUDE the directory holding node_api.h.
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
root="$(cd "$here/../.." && pwd)"
out="${1:-$root/.tmp/native/turbo_decode.node}"

prefix="${JPEG_TURBO_PREFIX:-}"
if [ -z "$prefix" ] && command -v brew >/dev/null 2>&1; then prefix="$(brew --prefix jpeg-turbo 2>/dev/null || true)"; fi
if [ -z "$prefix" ] || [ ! -f "$prefix/lib/libturbojpeg.a" ] || [ ! -f "$prefix/include/turbojpeg.h" ]; then
  echo "build.sh: libjpeg-turbo 3 not found (set JPEG_TURBO_PREFIX or brew install jpeg-turbo)" >&2
  exit 2
fi

node_include="${NODE_INCLUDE:-$(node -p 'require("path").resolve(process.execPath, "../../include/node")')}"
if [ ! -f "$node_include/node_api.h" ]; then
  echo "build.sh: node_api.h not found under $node_include (set NODE_INCLUDE)" >&2
  exit 2
fi

mkdir -p "$(dirname "$out")"
tmp="$out.$$.tmp"
cc="${CC:-clang}"
flags=(-O2 -fPIC -Wall -Wextra -Werror -std=c11 -I"$node_include" -I"$prefix/include")
case "$(uname -s)" in
  Darwin) "$cc" "${flags[@]}" -bundle -undefined dynamic_lookup "$here/turbo_decode.c" "$prefix/lib/libturbojpeg.a" -o "$tmp" ;;
  *) "$cc" "${flags[@]}" -shared "$here/turbo_decode.c" "$prefix/lib/libturbojpeg.a" -o "$tmp" ;;
esac
# Renamed into place so a process loading the add-on never sees a half-written file.
mv -f "$tmp" "$out"
echo "$out"
