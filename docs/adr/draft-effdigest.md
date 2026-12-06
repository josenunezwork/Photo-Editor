# ADR draft — Saved-Look digest changes are declared, not hashed, and the list covers output code only

Status: draft (effdigest lane).

## Decision

A lane that changes a file the saved-Look digest covers writes `scripts/methodLocalDigest/entries/declare/<lane>.json` (`files`, `kind`: equivalent or identity-change, `reason`), never a hash. The landing settle step hashes the merged bytes into `entries/accepted.json` (equivalent) or bumps the digest and adds a requalify entry (identity change), then deletes the declarations. An undeclared change to a covered or pinned file is still refused. Old-style equivalent entries and lane-wide identity-change files still settle.

Only `--settle` writes `accepted.json`: the check compares it with the merge-base copy and accepts a difference only when the settle receipt's declarations replay to it exactly. Every identity change bumps an epoch mixed into the digest, so the digest always moves.

`LOCAL_METHOD_IMPLEMENTATION_FILES` keeps only code that determines output pixels, mattes, tones, holds, stored method data or the recorded proof. Removed:

- `src/automationRuntime/AutomationJobCoordinatorProvider.tsx`: React provider that submits and controls jobs; no pixel, matte or proof code.
- `src/lib/automation/project/jobs/projectMethodCoverage.ts`: counts kept and prepared photos for the project screens.
- `src/lib/automation/project/jobs/projectMethodStaleResult.ts`: stale-Look copy strings and a UI check that reads a stored failure receipt.
- `src/ui/projects/project-methods-lazy/projectMethodSamConnection.ts`: pairing transport to the local SAM server; masks are checked by the protocol and runner files, which stay listed.

Kept when unsure: `methodLearning.ts` (it decides which observations the stored sidecar keeps), pools and workers that compute witnesses, source decoding and head files, method library and sidecar bytes, recipe protocol screening, the Python runtime locator and every file in the source-closure graph.

## Why

An equivalent entry held the sha256 of one lane's whole file, so two lanes editing different parts of one covered file merged cleanly in source and were refused at landing. About 38% of recent merges tripped the digest, and five of nine running lanes had to write an entry.

**No requalification.** Removing the four files does not move the digest. Their rows stay frozen in `accepted.json` as retired until the next identity change, so the digest stays `cf041150…a3d9` and no saved Look is qualified again for this change.
