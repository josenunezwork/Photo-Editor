#!/bin/zsh
# A night of walking: scripts/drive/walk/night.sh <hours> [output folder]
# Starts its own server on port 7758, changes seed, window, theme and photo size with every walk, starts again when the
# walk itself falls over, stops by itself, and leaves one report.md. Nothing here schedules it.
set -u
hours=${1:-}
if [[ ! $hours =~ '^[0-9]+(\.[0-9]+)?$' ]] || (( hours <= 0 || hours > 24 )); then
  print -u2 'Usage: scripts/drive/walk/night.sh <hours, up to 24> [output folder]'
  exit 2
fi
cd "${0:A:h}/../../.."
out=${2:-.tmp/walk/night-$(date +%Y-%m-%d-%H%M)}
mkdir -p "$out"
integer end=$(( $(date +%s) + hours * 3600 ))
integer failures=0
child=
# Only the process this script started; the walk stops its own browser and server on this signal.
trap '[[ -n $child ]] && kill -TERM $child 2>/dev/null; wait; exit 130' INT TERM
while (( $(date +%s) < end - 60 && failures < 20 )); do
  minutes=$(( (end - $(date +%s)) / 60.0 ))
  # The seed goes on from state.json when there is one, so a new start never walks the same way again.
  node_modules/.bin/vite-node scripts/drive/walk/cli.ts --vary --minutes $minutes --seed $(( $(date +%s) % 1000000 )) --out "$out" >> "$out/night.log" 2>&1 &
  child=$!
  renice -n 10 -p $child > /dev/null
  wait $child
  code=$?
  child=
  (( code == 0 || code == 1 )) && break
  failures+=1
  print "$(date +%T) the walk fell over (exit $code); starting again" >> "$out/night.log"
  sleep 10
done
print "report: $out/report.md"
