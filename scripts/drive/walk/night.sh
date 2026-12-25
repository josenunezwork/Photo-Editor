#!/bin/zsh
# A night of walking: scripts/drive/walk/night.sh <hours> [output folder [walk options, such as --load 60]]
# Starts its own server on port 7758, changes seed, window, theme and photo size with every walk, starts again when the
# walk itself falls over, stops by itself, and leaves one report.md. Nothing here schedules it.
set -u
hours=${1:-}
if [[ ! $hours =~ '^[0-9]+(\.[0-9]+)?$' ]] || (( hours <= 0 || hours > 24 )); then
  print -u2 'Usage: scripts/drive/walk/night.sh <hours, up to 24> [output folder [walk options]]'
  exit 2
fi
cd "${0:A:h}/../../.."
out=${2:-.tmp/walk/night-$(date +%Y-%m-%d-%H%M)}
mkdir -p "$out"
integer end=$(( $(date +%s) + hours * 3600 ))
integer failures=0 code=0
child=
stopping=

# Ends what a walk that died left running: only the server and the browser it wrote down in `running`.
sweep() {
  [[ -f "$out/running" ]] || return 0
  local -a left=("${(@f)$(<"$out/running")}")
  local server=${left[1]:-} profile=${left[2]:-} pid
  if [[ -n $server && $(ps -o command= -p $server 2>/dev/null) == *vite* ]]; then kill -TERM -- -$server 2>/dev/null; fi
  if [[ $profile == *app-drive-profile-* ]]; then
    for pid in $(pgrep -f "user-data-dir=$profile"); do kill -KILL $pid 2>/dev/null; done
    sleep 1
    rm -rf -- "$profile"
  fi
  rm -f "$out/running"
}

trap 'stopping=1; [[ -n $child ]] && kill -TERM $child 2>/dev/null' INT TERM
# Keeps the Mac awake for as long as this script runs, and no longer.
caffeinate -i -w $$ &
while [[ -z $stopping ]] && (( $(date +%s) < end - 60 && failures < 20 )); do
  minutes=$(( (end - $(date +%s)) / 60.0 ))
  # The seed goes on from state.json when there is one, so a new start never walks the same way again.
  WALK_FELL_OVER=$failures node_modules/.bin/vite-node scripts/drive/walk/cli.ts --vary --minutes $minutes --seed $(( $(date +%s) % 1000000 )) --out "$out" "${@:3}" >> "$out/night.log" 2>&1 &
  child=$!
  renice -n 10 -p $child > /dev/null
  # Shortening the last fault may take two minutes more; a walk that is still there after ten hangs.
  while kill -0 $child 2>/dev/null; do
    sleep 2
    if (( $(date +%s) > end + 600 )); then
      print "$(date +%T) the walk did not end by itself; ending it" >> "$out/night.log"
      kill -TERM $child 2>/dev/null; sleep 20; kill -KILL $child 2>/dev/null
    fi
  done
  wait $child
  code=$?
  child=
  sweep
  (( code == 0 || code == 1 )) && break
  [[ -n $stopping ]] && break
  failures+=1
  print "$(date +%T) the walk fell over (exit $code); starting again" >> "$out/night.log"
  sleep 10
done
if [[ -f "$out/report.md" ]]; then print "report: $out/report.md"; else print -u2 "No walk could start; see $out/night.log"; exit 2; fi
