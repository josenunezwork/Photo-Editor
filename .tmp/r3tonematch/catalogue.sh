#!/bin/bash
set -euo pipefail
workspace="$PWD"
proof="$workspace/.tmp/r3tonematch"
photos='/Users/josenunez/Projects/Photo Editor/tests/fixtures/photos'
script='.tmp/r3tonematch/catalogueArm.ts'
if [[ -s "$proof/identity.json" ]]; then
  echo 'The full identity receipt already includes catalogue results.'
  exit
fi
(cd "$proof/main-snapshot" && npx --no-install vite-node --script "$script" "$photos" "$proof/catalogue/main/arm.json")
npx --no-install vite-node --script "$script" "$photos" "$proof/catalogue/candidate/arm.json"
python3 - "$proof/catalogue" 60e72296fe709d487f6a0390d8837f85fa8fd9b9 "$(git rev-parse 90a66911a)" <<'PY'
import json
import pathlib
import sys
folder = pathlib.Path(sys.argv[1])
if any(word in str(folder.resolve()).lower() for word in ('holdout', 'heldout', 'held-out')):
    raise SystemExit('Only development evidence can be used.')
before = json.loads((folder / 'main' / 'arm.json').read_text())
after = json.loads((folder / 'candidate' / 'arm.json').read_text())
unexpected = sorted(key for key in before.keys() | after.keys() if before.get(key) != after.get(key))
totals = {name: sum(key.startswith(name + '/') for key in before) for name in ('saved-look', 'role-program')}
receipt = dict(base=sys.argv[2], candidate=sys.argv[3], totals=totals, unexpected=unexpected, before=before, after=after)
(folder / 'receipt.json').write_text(json.dumps(receipt, indent=2) + '\n')
print(f"{totals['saved-look']} saved-look and {totals['role-program']} role-program digests, {len(unexpected)} unexpected differences.")
if unexpected or any(count != 30 for count in totals.values()):
    raise SystemExit(1)
PY
