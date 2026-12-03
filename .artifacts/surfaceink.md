READY d0c15680f76dcedbc5897ec924973ab3d5db7539 (code commit; this receipt is committed after it)

Surface ink fidelity, cut down to one item: local clean-plate grain, restored only where the replacement ink leaves the plate visible. The illumination half of the card stays rejected (evidence under `rejectedExperiments` in surfaceink-evidence.json). Built by Claude Opus 5.5, continuing an earlier lane that had rejected both halves.

## Pre-mortem

1. Photos that already work change: 14 of 184 route rows change (7 photos x 2 routes). 6 of those rows passed before. On them the subject p95 rise is at most 0.0043 and the gate result stays the same, but old-only RGB MAE rises 0.31 to 0.43 (random grain against real texture). This happened and is reported, not hidden.
2. Offline replay misses the step: the bank runs the real `executeMarkReplaceSandwich` on both default routes. Counters show 80 grain checks and 14 restorations. The native replay and the rehearsal mirror call the same exported helper, and Keep matched cold native in 92 of 92 cases per route.
3. A guard fires on ordinary cases: the trigger (expected ring RMS of at least 1.0, observed/expected below 0.55) fired 14 times in 80. It never fired on flat-control or surface-add rows.
4. Product pixels on a neighbour: caught by tests. Break-and-restore on the clamp: 138 outside pixels changed when broken, 30 of them two pixels outside the permission; 0 when restored. Break-and-restore on the ink exclusion: 1532 ink channel values changed when broken; 0 when restored. Bank maxOutside 0, maxProtected 0.
5. Ideas bundled: illumination is not shipped. Grain was measured alone.
6. A prediction used as a pass bar: the card's predicted TEST gains (mark-replace 17 to 18, old-only 18 to 19) did not happen. TEST stayed 17 and 18. Gates are relative to main: no TEST row got worse.
7. Model step: this change makes no model call. Paid-decision inputs are byte-identical (spy tests on measuredRemovalNeedsPaidPatch and evaluateGeneratedVsLocalDraft).
8. Noise: deterministic bank only, so the identical-input comparison has no noise.
9. Latency or size: no worker program change. It adds one ring and residual pass over the crop on local substrates only.
10. Lost verdict: the verdict is on the first line.
11. Held-out data: I listed no fixture directories. The bank was reused from the earlier lane's archive (sha 37b2d2cd…).
12. A guard that never runs the code: the counters above, plus helper tests that log their reach counts.
13. Too big: one item, landed. Illumination is a follow-up.
14. Browser: not used. No UI or layout change.
15. Receipts: archived to ~/.gimpshop-tools/paid-receipts/surfaceink/opus-visible-grain/.
16. Route: numbers come from the ask-default and catalogue-default local paths. Worker-backed Ask removal (remove-mark) is untouched.
17. Typechecks: both pass.

## What changed

- `src/lib/automation/generalImage/sources/assetSource.ts:189`: `restoreLocalCleanPlateGrain`, the earlier lane's helper unchanged. It measures exterior-ring grain against the plate interior, fires only when the plate is measurably too smooth, and is clamped to oldMark ∩ effectiveAllowed.
- `assetSource.ts:246`: new `restoreVisibleCleanPlateGrain`. It writes grain only on old-mark pixels where the projected result still equals the plate (the ink left the plate visible). The earlier attempt wrote grain into the plate before placement. That grain then reached the surface-light measurement under the new mark and printed noise into the ink, which caused the subject p95 rise of up to 0.585. Placement and shading now always read the smooth plate.
- `assetSource.ts:532`: the sandwich applies it only for `local-donor` and `local-match-ring`, after the paid decisions. The returned `cleanPlate` stays the smooth plate.
- `assetSource.ts:660`: `replayLocalMarkReplaceCrop` applies the same helper, so Keep equals cold native byte for byte.
- `scripts/engine-eval/rehearseInsertionBlend.ts:1024`: the mirror calls the same helper. Counters are at line 255.
- `assetSource.test.ts:90-235`: 9 grain tests: visible-only, ratio 0.199 to 0.996, no-op cases, clamp, donor and match-ring replay parity, remove-mark no-op, and paid spies for both winners.

## $0 gate (same bank, merged main 35dc0a490 against candidate)

| split / family | before | after |
| --- | --- | --- |
| FIT mark-replace pass (both routes) | 16/20 | 20/20 |
| FIT old-only pass | 16/20 | 20/20 |
| TEST mark-replace pass | 17/20 | 17/20 (card predicted 18; not met) |
| TEST old-only pass | 18/20 | 18/20 (card predicted 19; not met) |
| surfaceDetected FIT sga/mr, TEST sga/mr | 20/20, 17/18 | unchanged |
| flat-control detected | 0/12 | 0/12 |
| sga native MAE FIT / TEST | 0.3556 / 1.4375 | identical |
| mark-replace native MAE FIT (catalogue) | 0.8163 | 0.8325 |
| maxOutside / maxProtected | 0 / 0 | 0 / 0 |
| keepVsCold exact | 92/92 per route | 92/92 per route |

- Rows that got worse: 0. Gains: 8 rows (02-1, 07-0, 07-1 and 07-2 on both routes; each failed oldOnlyGrainRatioError before).
- Maximum subject p95 rise on rows that passed before: 0.0043, against a limit of 0.15. None crosses 2.0.
- The 6 changed rows that already passed are 00-2, 02-0 and 05-1 on both routes. 02-0's grain error improves from 0.48 to 0.007. On 00-2 and 05-1 the gate's own grain measure is null.
- 1:1 look, at ~/.gimpshop-tools/paid-receipts/surface-ink-fidelity/opus-visible-grain/:
  - 07-1 (fine-grain card stock): the flat ghost patch where the old label was is gone.
  - 00-2 (regular vertical ribs): the flat patch becomes grain with broken rib fragments. Neither version matches the ribs, so I call it a wash on regular patterns.
- These are bank crops of development photos at 320x256. I did not look at a full-size 12 MP photo for the grain change.

## Tests

- `assetSource.test.ts`: 27/27 passed. With methodLocalCatalog.test.ts and rehearseInsertionBlend.test.ts: 41/41 across 3 files.
- `npx vitest run src/automationRuntime/generalImage scripts/generalImageWorker`: 206 files passed, 2809 tests passed, 5 skipped (2814 total).
- `npm run typecheck`: pass. `npm run typecheck:scripts`: pass. `npm run comments:check`: clean.
- methodLocalCatalog: assetSource.ts is not pinned and logoPlacement.ts is untouched, so there is no digest change (rule 19).
- Not run in the lane, per the brief: lint, build, pins, gate, `verify:quick` (its lint). Integrator-only: projectMethodShare.test.ts and methodLocalCapabilityParity.test.ts.

## Live check

I skipped it, and spent $0. The step is deterministic and runs after every model and paid decision, and paid inputs are byte-identical by test. Default Ask with the worker uses remove-mark, which is untouched. The bank already runs the exact local default-route code.

## Not verified

- Worker-backed donor inpaint (`ctx.runWorkerDonorInpaint` that yields `local-donor`) also takes the grain branch in preview. I did not trace that its native Keep re-runs the same sandwich.
- No full-size real photo, no held-out qualification, no worker or paid route measurement.

## Decisions

- The card's illumination fit (measureSurfaceLight) is not shipped. Both attempts failed the per-photo gate and did not fix the mailbox seam (19.5 to 12.1, against a required 1.5).
- Grain goes only where the ink leaves the plate visible, not into the plate before placement. This is a refinement of the card's "apply to the final plate only".

## Follow-ups

- Illumination: needs a design that removes print bleed without suppressing ordinary substrate texture.
- Regular rib and stripe substrates: needs structure-aware grain, not ring-statistics noise.
