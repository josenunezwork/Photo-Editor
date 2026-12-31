#!/bin/sh
# The tests of cg itself. Without the desk's Python they are skipped and say so; with PYDESK_REQUIRED=1 that is a failure.
set -eu
here=$(cd "$(dirname "$0")" && pwd)
env=$("$here/setup.sh" --where)
if [ ! -f "$env/desk-is-ready" ]; then
  if [ "${PYDESK_REQUIRED:-}" = 1 ]; then echo 'The desk has no Python on this Mac, and PYDESK_REQUIRED=1 asks for it. Run desktop/python/setup.sh.' >&2; exit 1; fi
  echo 'SKIPPED: the desk has no Python on this Mac. Run desktop/python/setup.sh.' >&2
  exit 0
fi
exec "$env/bin/python" -B -m unittest discover -s "$here"
