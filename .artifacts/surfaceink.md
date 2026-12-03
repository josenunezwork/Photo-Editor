BLOCKED — both isolated implementations fail the corrected card's quality gates; no production changes retained.

## Pre-mortem

Recorded before implementation in the lane conversation. The resulting checks and outcomes are recorded here so this receipt stands alone.

1. Previously good photographs change: caught by identical-bank, per-row comparisons. **Occurred:** illumination changed 154/184 route rows; both ideas exceeded the allowed subject-error rise.
2. Offline replay misses the changed path: caught by real `fit: 'mark'` execution, exported-helper tests, and production replay. Worker-backed Ask removal is a different path; no worker-backed/live benefit is claimed.
3. A safety guard suppresses ordinary cases: caught by no-op tests, restoration activation, and unchanged surface-detection totals. Full per-guard activation census was not completed after rejection; the three-case inspection reached the grain helper four times and restored twice.
4. Neighbouring product pixels change: caught by exterior byte checks, protected masks, native replay, and deliberate clamp mutation. **Caught:** broken intersection changed 138 exterior pixels, including 30 pixels in the column two pixels outside permission; restored code changed zero.
5. One idea hides the other's regression: caught by independent illumination-only and grain-only runs against one bank. The ideas were never treated as one measured gain.
6. Predictions become pass evidence: caught by same-input baseline comparisons. **Occurred:** predicted TEST improvement did not appear; a mistaken real-crop metric included partially transparent edges and was corrected to opaque interior error before this report.
7. Model judging fails or disagrees: cannot affect this result because no model judge or paid score ran. All decisions here use deterministic pixels and a manual crop look.
8. Noisy measurements become a gain claim: caught by deterministic same-bank comparisons. No rubric gain, interval, or detectable-difference claim is made; no live rubric experiment ran.
9. Latency/packing limits regress: caught by the packing check; no model call or worker program was added. Added native-image CPU time was not qualified because both changes were rejected.
10. The verdict is buried: caught by the first line, committed numeric evidence, and permanent raw archive.
11. Held-out data is exposed: prevented by named development files and the bank's forbidden-path checks. No fixture directories or engine-baseline directory were listed; no held-out data was opened.
12. A guard never executes the new code: caught by direct helper tests, real output changes, mutation failure, and inspection counters. Grain tests actively restored both donor and match-ring replays, reached both paid decisions, and separately verified no-op worker/paid routes.
13. The lane grows without a complete result: caught by stopping after deterministic acceptance failure. The deliverable is a rejected-card receipt, not a partially qualified feature.
14. Browser ports collide: prevented by an ephemeral free port with strict binding. One Vite server and one Chromium script were used and stopped.
15. Worktree pruning destroys evidence: prevented by cloning raw logs, packets, crops, source snapshots, and rejected patches to the permanent archive. No images are committed.
16. Opt-in results are called default results: caught by explicit route labels. The bank covers its `ask-default` and `catalogue-default` local paths; it does not establish worker-backed Ask or paid planner behaviour.
17. Types or saved-Look pins drift: caught by both typechecks and methodLocalCatalog.test.ts. Final production files equal the starting revision, so no digest or pin change remains.
18. Provider decisions/spend change: caught by pre-restoration argument spies and no-op paid/worker tests; actual provider calls cannot occur because the $0 gate failed before any paid submission.

## Baseline, scope and plan conflicts

- Worktree: `/Users/josenunez/.gimpshop-worktrees/cx-surfaceink`; branch: `cx/surfaceink`; initially clean.
- Baseline: `bd433bca0989d97fe938a38929ae066c66635390`. The planning document used older `9726d017c` references.
- Read the planning artifact, planning final message, judge guards, AGENTS.md, engine lessons and ledger, and relevant verification playbooks.
- The corrected card requires no-ring grain scale `0.3`, cap `±0.008`; the plan proposes `0.7` on uniform materials to preserve existing tests. The corrected card won. The resulting texture regression is measured below; the existing assertions were not weakened.
- The plan's $0-only instruction is superseded by the lane's conditional $1 authorization, but the prerequisite failed and no paid run was submitted.
- Lane-specific instructions prohibit verify:quick's lint and integrated gates. Ran the required individual checks instead; no lint, pins, build, gate, ADR, changelog, or PLAN changes.
- Experimental files were limited to logoPlacement.ts/test, assetSource.ts/test and rehearseInsertionBlend.ts. All are restored byte-for-byte to baseline. Only this report and surfaceink-evidence.json are committed.

## Mechanisms tried

Illumination: OLS-initialized Tukey IRLS plane, median chromaticity exclusion at 0.045, luma residual/MAD exclusion, inlier-only blurs, plane fallback below 0.85 consistency, and the corrected 0.3/±0.008 grain rule. This is intended for opaque artwork over printed or scratched surfaces generally, without photo-specific thresholds.

Local plate grain: an exported helper measures an allowed exterior ring and interior four-neighbour luma residuals, then uses computePhotoPhysicsProfile/applyExteriorRingGrain only when expected RMS is at least 1 and observed/expected is below 0.55. It copies the selected local plate, intersects oldMark with permission, and runs after paid selection; the native replay and rehearsal mirror call the same helper. This is intended for oversmoothed donor/match-ring repairs on textured substrates generally.

## Deterministic results

Bank SHA-256: `37b2d2cd7db608d19e569a515d676811cb307c569afb357687c438ffe2df7c23`.

The bank generated 92 cases using 108 admitted path checks and zero rejected paths. Each replay contains 184 route rows: 92 Ask-local and 92 catalogue-local. Values below are catalogue rows; the detailed JSON includes both routes.

| Measure | Baseline | Illumination only | Grain only | Card requirement |
| --- | ---: | ---: | ---: | --- |
| FIT markReplacePass | 16/20 | 16/20 | 20/20 | 20/20 |
| TEST markReplacePass | 17/20 | 17/20 | 17/20 | at least 18/20 |
| FIT oldOnlyPass | 16/20 | 16/20 | 20/20 | 20/20 |
| TEST oldOnlyPass | 18/20 | 18/20 | 18/20 | at least 19/20 |
| FIT surface-add native MAE | 0.3555967 | 0.5475692 | 0.3555967 | within 0.05 of baseline |
| TEST surface-add native MAE | 1.4374598 | 1.5103861 | 1.4374598 | within 0.05 of baseline |
| Maximum subject p95 rise on passing rows | — | 0.1668613 | 0.5849421 | at most 0.15 |
| Previously passing rows becoming failed | — | 0 | 0 | 0 |
| Changed native route rows | — | 154/184 | 14/184 | report actual scope |

All three runs retain FIT surface detection `sga=20, mr=20`, TEST `sga=17, mr=18`, flat-control `0/12`, maximum outside/protected/alpha delta `0`, and `92/92` Keep/cold matches per route. Neither candidate crosses subject p95 2.0 on previously passing rows. These preservation results do not cancel the quality failures.

The grain-only subject-rise failures are development cases `00-default-mark-replace-2`, `02-default-mark-replace-0`, and `05-default-mark-replace-1` on both routes. TEST case `10-default-mark-replace-0` retains its old-only grain failure unchanged; the other TEST failures involve placement and subject fidelity outside this card's scope.

Raw rehearsals used --allow-dirty. The current runner labels an uncommitted candidate “main” when HEAD has not moved; **these are rejected source-snapshot experiments, not commit-bound landing proofs**. The evidence JSON assigns the correct experiment labels and preserves source hashes. No combined candidate was promoted or scored after the isolated failures.

## Real photos and browser look

Named inputs only:

- `smb/mailboxes/05-vertical-mailbox-3-doors-surface-mounted-usps-access.jpg`: 1000×1000 source; crop `(300,400,400,340)`.
- `stores/eatfishwife.com/albacore-tuna-with-soy-ginger-1-pack-1.jpg`: 4000×4000 source; crop `(1450,1450,720,420)`.

Both were run through real fit:mark and direct surface placement before changing illumination. The mailbox seam reproduced under the cream label on fit:mark: mean BT.709 seam contrast fell from **19.5221 to 12.0706**, failing the required 1.5. The stripe remains visible in the browser image.

Fishwife's opaque interior p95 improved **92→0**, meeting 3. The initially reported all-changed-pixel p95 of 101→43 included translucent bilinear edge coverage and is not the opaque-ink metric. The corrected interior excludes `ceil(max(projectedWidth/assetWidth, projectedHeight/assetHeight)/2)+1 = 7 px`; 62,280 fully interior pixels remain. The corrected receipt records this explicitly.

One 1440×900 Chromium session used real click/keyboard input to view Fishwife, mailbox, two tilted lockers, and a flat control at 1:1. The inspection gallery shows the computed artifacts; it is **not** an end-to-end Ask UI qualification. No layout was changed, so no 1280×720 run was needed. The Vite server and browser were stopped.

Crops are under `~/.gimpshop-tools/paid-receipts/surface-ink-fidelity/` and cloned into the lane archive. The grain inspection executes six route cases, checks local plate grain four times, and restores twice; its four mark-replace gates pass. Full-bank per-guard activation counts were not rerun after rejection.

## Tests and failures

- Failing-first illumination run: 29 passed, 3 failed of 32. Two failures are the actual new regressions (printed-panel p95 103; stripe ghost 98.8857); the third was initial capture of surface-less SHA expectations, subsequently pinned and passing.
- Illumination candidate: new p95/ghost tests both 0, tilted-gradient test passed, three surface-less hashes unchanged. Three existing assertions fail: grain covariance 0.6594 rather than >1; dark-metal contrast 2 rather than >2; the deliberately contaminated box control improves to 120 rather than >150. Existing assertions were not loosened.
- Failing-first grain run: 4 failed because the helper did not exist. Grain candidate and grain-only source: **26/26 passed**. The nominal 0.15 fixture quantizes to measured 0.19894 and restores to 0.99645; zero exterior writes and no mutation. Both local replay variants actively restore and match exactly. Both paid-decision argument spies execute; accepted paid and worker plates stay unchanged.
- Deliberate live-source clamp break: **1 failed**, 138 exterior pixels changed. Restored test passes. An isolated identical mutation probe establishes 30 changed pixels in the column two pixels outside permission, versus zero intact.
- logoPlacement.test.ts + methodLocalCatalog.test.ts + rehearseInsertionBlend.test.ts with illumination restored: **42/42 passed** across 3 files.
- `npm run typecheck`: passed. `npm run typecheck:scripts`: passed.
- `npm run engine:guards -- packing`: **11 passed, 14 skipped**, 2 files. No worker program or paid hold was changed.
- Mandatory entire runtime and worker folders: **205 files passed, 1 failed; 2808 tests passed, 1 failed, 5 skipped** (2814 total), 112.11 s.
- The failure is `service.stopSettlement.process.test.ts`, S2, initial task admission: HTTP 409 instead of 200 at line 169. Isolated candidate file: **16/16 passed**, 8.60 s; unchanged baseline file: **16/16 passed**, 9.49 s. The broad-sweep failure did not reproduce alone on either revision; cause is unestablished. It was not weakened, fixed outside ownership, or called a confirmed flake.
- `projectMethodShare.test.ts` and `methodLocalCapabilityParity.test.ts` are integrator-only and were not run because their fixture enumeration is forbidden in a lane.

Commands were run from this worktree through `~/.gimpshop-tools/scheduler/slot run --class test --`, except the single browser script through class browser. Main commands:

```text
/opt/homebrew/bin/python3.11 scripts/engine-eval/insertionBlendTruthBank.py --default-route --out .tmp/surfaceink-gate/bank
npx --no-install vite-node --script scripts/engine-eval/rehearseInsertionBlend.ts .tmp/surfaceink-gate/bank <receipt> --allow-dirty
npx vitest run src/lib/automation/generalImage/sources/assetSource.test.ts
npx vitest run src/lib/automation/generalImage/logoPlacement.test.ts src/lib/automation/generalImage/methodLocalCatalog.test.ts scripts/engine-eval/rehearseInsertionBlend.test.ts
npx vitest run src/automationRuntime/generalImage scripts/generalImageWorker
npx vitest run scripts/generalImageWorker/service.stopSettlement.process.test.ts
npm run typecheck
npm run typecheck:scripts
npm run engine:guards -- packing
```

## Decisions, remaining work and spec corrections

The full card is rejected because both isolated ideas fail its preservation/quality requirements. Restore the original implementation rather than land a FIT-only improvement or weaken thresholds.

No ADR, changelog, PLAN, saved-Look digest, source pin, provider default, or spending hold change is needed because no implementation remains. The integrator can record the failed experiment from this receipt.

The read-only plan needs its uniform-grain exception reconciled with the corrected card, its claimed TEST gains removed until observed, and its real-crop metric specified as opaque interior rather than partially transparent edge coverage. A future general design must solve mailbox seam rejection without suppressing ordinary substrate texture and must prevent local grain from increasing already-passing subject error; changing photo-specific thresholds is not justified by this experiment.

No live planner/provider check, fresh held-out qualification, full gate, integrated build, or full-photo native latency qualification ran. Paid checks were not submitted because the prerequisite $0 gate failed; actual spend and provider requests are zero. There are no running lane processes.

Hygiene incident: an argument-printing process inspection unexpectedly echoed an inherited session messaging token into tool output. No credential file was opened, no token was copied to source or archived receipts, and that inspection method was stopped.

Permanent archive: `~/.gimpshop-tools/paid-receipts/surfaceink/` contains source snapshots/rejected patches, bank packets, raw and comparison receipts, complete test logs, browser receipt/screenshots, and a cloned `surface-ink-fidelity/` crop folder. Only numeric JSON and this Markdown report are committed.

Co-Authored-By: Codex <noreply@openai.com>
