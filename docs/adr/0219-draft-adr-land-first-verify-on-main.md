# ADR 0219 — Draft ADR: land first, verify on main

Status: draft (lane adr-landverify), 2026-12-06. Decided by the owner.

## Context

Every landing ran the full landing gate (`npm run gate`) on the combined tree before merging. One green gate
took about 38 minutes; a red train was bisected by halves with a full gate per half, so a landing took
1.5 to 3 hours. Most reds came from slow test files timing out on a busy machine, not from broken code.
The owner prefers landing quickly and testing afterwards over holding work in a queue.

## Decisions

1. **Before merge, a landing runs fast deterministic checks only:** both typechecks, lint on the changed
   files, `docs:check`, the production build with the bundle budget, the changed test files, the test files
   next to changed source files, and the gate's mandatory guard tests. These take minutes.
2. **The full landing gate runs after merge, on `main`**, covering everything merged since the last green
   run. A red run is attributed by rerunning only the failing test files over the merges since the last
   green commit. When the culprit merge fails twice and its parent passes twice, a revert of that merge is
   queued for landing like any other branch, and the owner of the reverted work fixes and re-lands it.
   A red run that cannot be attributed this way is reported, not reverted.
3. **Changes that touch spending, consent, recipients, credentials, what leaves the device, deleting
   data, hosted code or a changed default keep the full gate before merge**, and land one at a time.
   The proof rules for those changes in AGENTS.md are unchanged.
4. **Release tags still require `npm run gate:full`** on the tagged commit.

## Consequences

- `main` can be red for the time between a bad merge and its revert (one post-merge gate plus the blame
  run). Work based on such a `main` may see unrelated failures; rerun after the revert lands.
- The landing gate described in CLAUDE.md under "Verify a completed slice" is now the post-merge gate.
  Lanes still run `npm run verify:quick` and the focused suites their change touches before handing in.
- The pre-merge full gate can be restored for every landing at any time without code changes.
