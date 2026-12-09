# q5-escalrecall report (Opus)

## Pre-mortem

1. The recomputed decision differs from what main's flow actually does (wrong inputs: core, donorRefused, nativeSize,
   trigger matte, runner veto). -> The script calls main's own functions (`evaluateRemovalFloorTrigger`,
   `measureRemovalDraftDefects`/`shouldEscalateRemoval`, `interiorBlotchDominates`, `measuredRemovalNeedsPaidPatch`)
   unchanged, reproduces the flow's `needsPaid` OR and runner veto from layerProgramFlow.ts:2706-2729, and labels every
   input the bank lacks as SIMULATED in the output (core = matte alpha, donorRefused = no donor draft in the bank,
   nativeSize = working size, live/people/admission gates assumed open).
2. The proposed trigger change is overfit to the bank. -> Chosen on a tune half split by sourceSha256 (hash parity),
   reported on the disjoint check half; photos never straddle halves (caught by test "split keeps every photo on one side").
3. Recall/false-escalation arithmetic wrong (denominators, multi-frame cases, no-draft cases). -> Pure core tested on
   synthetic rows with hand-computed counts (paidEscalationRecall.test.ts); multi-frame cases (no view) are excluded and
   counted.
4. Script touches held-out data. -> Reads only the manifest-named cases of an exact bank path via `loadDraftChoiceDump`
   (developmentPath refuses holdout/heldout); the CLI refuses those names in its own args too (test).
5. Product behaviour changes. -> Cannot happen: only two new files under scripts/engine-eval; no src edit.

## What changed

New `scripts/engine-eval/paidEscalationRecall.ts` (pure core + thin CLI) and its test. No src edit; flow untouched.
CLI: `npx vite-node scripts/engine-eval/paidEscalationRecall.ts --bank <dump> --out <dir> [--clause 'f>=t'] [--rows <rows.json>]`.
Outputs in `~/.gimpshop-tools/engine-captures/dev/q5-escal/` (`<bank>.rows.json`, `.report.md`, `.report.json`).

## Bank choice

Primary: `choicebank-fresh` (revision c33f58b9, the newest; complete; 160 cases on 40 distinct photos, no seeded
re-plants). Replication: `choicebank-v3` (a08c604a, complete, 395 cases on 32 photos incl. -v*-s* variants; 0 photos
shared with fresh, so it is an independent check). `q1-bank-mainref` is incomplete (4 cases); choicebank-v2 superseded.

## Inputs: bank-provided vs simulated

Bank provides: before raster, matte roi/alpha/band/reliable/edge, every draft raster (digest-checked), truth loss per
draft, mainChoice (delivered draft), recorded physical features. Recomputed with main's functions at 1987a8c7:
`evaluateRemovalFloorTrigger`, `measureRemovalDraftDefects` + `shouldEscalateRemoval`, `interiorBlotchDominates`,
`measuredRemovalNeedsPaidPatch` (its 4-reason split re-read with the same calls; agrees with the function on
488/488 and 1195/1195 drafts). SIMULATED: core = matte alpha; trigger matte = bank matte; donorRefused = no donor
draft in the case; nativeSize = working size; runners = all non-delivered drafts; people/isLive/reliable/admission/
allowPaidRemoval gates assumed open.

## Results (unfixable = no draft with truth loss <= 5)

fresh: 107/160 unfixable. Flow route overall recall 93/107 (86.9%), false escalation 16/53 (30.2%); witness alone
95/107 vs 21/53; floor trigger 1/107; runner veto removes 2 hits and 5 false escalations. measuredRemovalNeedsPaidPatch
route: recall 1/107 (only donor-refused seam), FE 0/53.
v3: 273/395 unfixable. Flow recall 159/273 (58.2%), FE 42/122 (34.4%); floor trigger 15/273; paidPatch route 8/273
(broken flux 7, donor seam 1), FE 0.
Misses (flow, unfixable, not escalated): fresh = badge 7, periodic 4, diagonal 1, emboss 1, shadow 1 (12 clean, 2
runner-veto); v3 = shadow 35, opaque 18, tight-shadow-stack 16, badge 10, uniform 8, native 7, emboss 6, periodic 6,
diagonal 3, dms 2, wide 2, caption 1 (107 clean, 7 runner-veto). Per-trigger tables in the report files.
Reading: on these banks the flow's trigger is not where reach is lost on fresh (87%); on v3 it loses 42%, mostly
"clean" verdicts on shadow/opaque/tight-shadow-stack. The asset-source route (`measuredRemovalNeedsPaidPatch`)
almost never fires (1-3% recall); its retained-contour and residual-ink-chroma reasons fired 0 times on 1683 drafts.
If NB3's reach loss is real on the default route, it lies in the unsimulated gates (people, admission, reliable) or in
the grounded core, not in the flow trigger on fresh.

## Proposed trigger change (one clause, photo-grouped tune/check by sourceSha256)

Chosen on fresh tune: needsPaid ||= `witness.chromaSeamStep >= 2.91` (an absolute (a*,b*) seam bar beside the
existing `chromaStep >= 1.8*chromaFloor + 3`). fresh tune 47->50/52 hits, FE 6/28 unchanged; fresh check 46->48/55,
FE 10/25 unchanged (HOLDS). Frozen and replayed on v3 (independent photos): 159->178/273 (+19), FE 42/122 unchanged;
v3 tune +11, v3 check +8, FE unchanged on both. v3's own tune-best (`interiorHighPassStd >= 2.46`) did NOT hold on
its check half (+4 FE), so it is not proposed. New hits are badge/opaque/native/shadow surfaces.
Not implemented (src not in OWNS): follow-up lane to add the clause in removalFloorTrigger.ts seam branch, with a
saved-input identity test and a guard census.

## Failing-first evidence

Mutation: dropped the `!draft.sameAsDelivered` skip in `flowDecision`'s runner veto -> `lane check --expect-fail`
recorded "Tests 1 failed | 10 passed" (flowDecision > is vetoed by a clean runner...); restored byte-identical.

## Checks

- `npx vitest run scripts/engine-eval/paidEscalationRecall.test.ts`: 11 passed (recorded).
- `npx vitest run src/lib/automation/generalImage/methodLocalCatalog.test.ts`: 30 passed (recorded).
- Bank runs: fresh 63 s, v3 ~4 min, local node, no Docker, $0.

## Pre-mortem outcome

None of 1-5 happened. Item 1 remains the main caveat: simulated inputs (core = matte alpha in particular) are labelled.

## Fix round 1

Tests added in `scripts/engine-eval/paidEscalationRecall.test.ts`; 9 failed on 483d65ce4b30 (recorded red), all 19 pass now (green, with draftChoiceEval.test.ts).

1. [high] hardChecks: `DraftSignals.hardChecks` recorded from the bank; `flowDecision` veto needs a hard-check-passing runner; `measureCase` computes best loss over hard-check-passing drafts only. Tests: "is not vetoed by a runner that failed the hard checks", "does not count a draft that failed the hard checks as a local solution". Old rows without the field count as passed.
2. [high] `splitSide` now calls the shared `developmentSplit` (throws on a non-sha256). Test replaces the self-comparing one: equals `developmentSplit` over 200 hashes and no check photo lands in tune (it can fail now).
3. [medium] Guard widened to `hold[-_ ]?out|held[-_ ]?out`; `--bank`, `--rows` and `--out` go through `developmentPath` (realpath, symlinks resolved); `--label` must be one plain file name (`safeLabel`). Tests: spellings, label, symlinked `--rows` and `--out` via exported `main`.
4. [low] `parseClause` accepts `\d+.?\d*|.\d+` with `e[+-]?\d+`, and throws on a non-finite threshold. Tests: `1.2.3`, `.` rejected; `1e+3`, `1E-3`, `.5` accepted.
