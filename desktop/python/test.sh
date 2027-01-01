#!/bin/sh
# The tests of cg itself in three groups by their names, and the checks of a picture in six parts, which together take every case, all side by side. Without the desk's Python they are skipped and say so; with PYDESK_REQUIRED=1 that is a failure.
set -eu
here=$(cd "$(dirname "$0")" && pwd)
env=$("$here/setup.sh" --where)
if [ ! -f "$env/desk-is-ready" ]; then
  if [ "${PYDESK_REQUIRED:-}" = 1 ]; then echo 'The desk has no Python on this Mac, and PYDESK_REQUIRED=1 asks for it. Run desktop/python/setup.sh.' >&2; exit 1; fi
  echo 'SKIPPED: the desk has no Python on this Mac. Run desktop/python/setup.sh.' >&2
  exit 0
fi
said=$(mktemp -d)
trap 'rm -r "$said"' EXIT
running=
for names in 'test_cl*.py' 'test_c[!l]*.py' 'test_[!c]*.py'; do
  "$env/bin/python" -B -m unittest discover -s "$here" -p "$names" >"$said/cg-$names" 2>&1 &
  running="$running $!"
done
for part in 0 1 2 3 4 5; do
  CHECK_PART=$part/6 "$env/bin/python" -B -m unittest discover -s "$here/tests/check" >"$said/checks-$part" 2>&1 &
  running="$running $!"
done
failed=0
for one in $running; do wait "$one" || failed=1; done
cat "$said"/* >&2
exit $failed
