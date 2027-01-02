#!/bin/sh
# The Python tests of the desk, in parts that run side by side: each test_*.py is one, and the checks of a picture are seven, one per case group, which together take every case.
# None of these loads a large model. `test.sh` runs them all, `test.sh --list` names them, `test.sh PART` runs one (scripts/pydesk/cgTests.test.ts runs each as a test of its own).
# Without the desk's Python they are skipped and say so; with PYDESK_REQUIRED=1 that is a failure.
set -eu
here=$(cd "$(dirname "$0")" && pwd)
checks=7
list() {
  # Longest-running parts first so parallel workers stay full instead of trailing on one file.
  for slow in test_clearing.py test_clearing_ground.py test_clearing_model.py test_clearing_beside.py test_groundfill.py test_clearing_shadow.py test_clearing_lines.py test_finer_edge.py; do
    [ -f "$here/$slow" ] && echo "$slow"
  done
  n=0
  while [ $n -lt $checks ]; do n=$((n + 1)); echo "checks-$n"; done
  cd "$here" && for f in test_*.py; do
    case "$f" in
      test_clearing.py|test_clearing_ground.py|test_clearing_model.py|test_clearing_beside.py|test_groundfill.py|test_clearing_shadow.py|test_clearing_lines.py|test_finer_edge.py) ;;
      *) echo "$f" ;;
    esac
  done
}
if [ "${1:-}" = --list ]; then list; exit 0; fi
env=$("$here/setup.sh" --where)
if [ ! -f "$env/desk-is-ready" ]; then
  if [ "${PYDESK_REQUIRED:-}" = 1 ]; then echo 'The desk has no Python on this Mac, and PYDESK_REQUIRED=1 asks for it. Run desktop/python/setup.sh.' >&2; exit 1; fi
  echo 'SKIPPED: the desk has no Python on this Mac. Run desktop/python/setup.sh.' >&2
  exit 0
fi
# Cap inner library threads per worker so OpenCV/BLAS do not oversubscribe cores when parts run side by side.
export OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=1 VECLIB_MAXIMUM_THREADS=1
run_unit='import cv2, runpy, sys; cv2.setNumThreads(1); sys.argv = ["unittest", *sys.argv[1:]]; runpy.run_module("unittest", run_name="__main__")'
# `exec`, so that whoever stops this stops the Python. A part without a test fails: unittest says so itself.
case "${1:-}" in
  '') ;;
  checks-*) export CHECK_PART=$((${1#checks-} - 1))/$checks; exec "$env/bin/python" -B -c "$run_unit" discover -s "$here/tests/check" ;;
  *) exec "$env/bin/python" -B -c "$run_unit" discover -s "$here" -p "$1" ;;
esac
cores=$(sysctl -n hw.ncpu 2>/dev/null || nproc 2>/dev/null || echo 4)
prio=$(ps -o nice= -p $$ 2>/dev/null | tr -d ' ' || echo 0)
workers=4
if [ "$cores" -ge 16 ] && [ "${prio:-0}" -le 5 ] 2>/dev/null; then workers=8; fi
said=$(mktemp -d)
trap 'rm -r "$said"' EXIT
failed=0
list | xargs -n 1 -P "$workers" sh -c 'sh "$0" "$2" >"$1/$2" 2>&1' "$here/test.sh" "$said" || failed=1
cat "$said"/* >&2
exit $failed
