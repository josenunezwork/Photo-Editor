#!/bin/sh
# The Python tests of the desk, in parts that run side by side, four at most: each test_*.py is one, and the checks of a picture are four, which together take every case.
# `test.sh` runs them all, `test.sh --list` names them, `test.sh PART` runs one (scripts/pydesk/cgTests.test.ts runs each as a test of its own).
# Without the desk's Python they are skipped and say so; with PYDESK_REQUIRED=1 that is a failure.
set -eu
here=$(cd "$(dirname "$0")" && pwd)
checks=4
list() {
  n=0
  while [ $n -lt $checks ]; do n=$((n + 1)); echo "checks-$n"; done
  cd "$here" && ls test_*.py
}
if [ "${1:-}" = --list ]; then list; exit 0; fi
env=$("$here/setup.sh" --where)
if [ ! -f "$env/desk-is-ready" ]; then
  if [ "${PYDESK_REQUIRED:-}" = 1 ]; then echo 'The desk has no Python on this Mac, and PYDESK_REQUIRED=1 asks for it. Run desktop/python/setup.sh.' >&2; exit 1; fi
  echo 'SKIPPED: the desk has no Python on this Mac. Run desktop/python/setup.sh.' >&2
  exit 0
fi
# `exec`, so that whoever stops this stops the Python. A part without a test fails: unittest says so itself.
case "${1:-}" in
  '') ;;
  checks-*) export CHECK_PART=$((${1#checks-} - 1))/$checks; exec "$env/bin/python" -B -m unittest discover -s "$here/tests/check" ;;
  *) exec "$env/bin/python" -B -m unittest discover -s "$here" -p "$1" ;;
esac
said=$(mktemp -d)
trap 'rm -r "$said"' EXIT
failed=0
list | xargs -n 1 -P 4 sh -c 'sh "$0" "$2" >"$1/$2" 2>&1' "$here/test.sh" "$said" || failed=1
cat "$said"/* >&2
exit $failed
