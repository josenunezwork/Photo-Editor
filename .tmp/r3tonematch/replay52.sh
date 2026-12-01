#!/bin/bash
set -euo pipefail
workspace="$PWD"
proof="$workspace/.tmp/r3tonematch"
script='.tmp/r3tonematch/replay52Arm.ts'
prepared='/Users/josenunez/.gimpshop-worktrees/cx-idcheck/.tmp/idcheck/rehearsal-inputs'
fixtures="$workspace/scripts/engine-eval/rehearsal-sam-fixtures"
image=$(docker --context colima-gimpshop-image-agent image inspect --format '{{.Id}}' gimpshop/general-image-worker:cx-p23merge-main-40bf5141d)
[[ "$image" =~ ^sha256:[0-9a-f]{64}$ ]]
cd "$proof/main-snapshot"
npx --no-install vite-node --script "$script" replay "$prepared" "$fixtures" "$image" "$proof/removal-main.json" main &
base_arm=$!
cd "$workspace"
npx --no-install vite-node --script "$script" replay "$prepared" "$fixtures" "$image" "$proof/removal-candidate.json" candidate &
candidate_arm=$!
status=0
wait "$base_arm" || status=1
wait "$candidate_arm" || status=1
if [[ "$status" != 0 ]]; then exit "$status"; fi
npx --no-install vite-node --script "$script" compare "$proof/removal-main.json" "$proof/removal-candidate.json" "$proof/removal-identity.json" 60e72296fe709d487f6a0390d8837f85fa8fd9b9 "$(git rev-parse 90a66911a)" "$image"
