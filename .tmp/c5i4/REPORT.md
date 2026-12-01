# Comparable product views and finishes

## Pre-mortem

| Failure | Prevention and proof |
| --- | --- |
| 1. Previously good photos change | A sidecar is required to alter subject grouping. The saved-look and role-program checks compare 60 rendered outputs against pinned digests. The legacy CLI test compares the report, prepare and fix artifacts for both existing tone scopes. |
| 2. Replay skips the changed step | The saved removal bank is an isolation check. It contains no comparable-view metadata. Planted catalogue inputs go through the actual sidecar loader, measurement, planner and render paths and are checked at each boundary. |
| 3. Admission rejects ordinary peers | Four paired roles reach the core subject planner. The CLI controls exercise known singleton and missing-role rows separately from ordinary pairs. Missing subject evidence cannot cancel an eligible paper correction. |
| 4. A correction reaches a neighbour | Native and working-size masks require overlap-free subject and backdrop coverage. A same-colour witness covers opaque subject, a one-byte matte edge, an excluded pixel and a non-clean pixel. The archive test verifies exact RGB outside the saved mask and exact alpha everywhere. |
| 5. A bundled trial hides causation | Only explicit view and finish grouping changes admission. Comparisons hold the input photos and shared paper target fixed. |
| 6. A predicted score becomes a gate | Use measured EV error, material contrast, unchanged paper targets and pinned hashes. There is no predicted live pass threshold. |
| 7. A judge cannot see or reverses a preference | All comparisons are deterministic. No judge or model is invoked. |
| 8. Noise dominates the result | The planted lighting and mask tests use numeric ground truth. The real-photo pass checks appearance and reports its measured outputs without assigning a live rubric gain. |
| 9. The first draft or worker program stalls | No model turn or packed worker character is added. The previous packing receipt left 3,621–3,623 characters. Ordinary standalone tone stays on its existing render path. Opt-in masked tone performs one local matte analysis for measurement and repeats it on the verified source bytes when applying an adjustment. |
| 10. The report loses provenance | Pin the base and source commit, retain the test counts and record the exact native and replay reach. |
| 11. Reserved photos are opened | Use only the prepared development banks and exact previously registered source names. Refuse reserved lexical and canonical paths. No fixtures-root walk. Two unrelated brand-mark suites that scan additional fixture directories are outside the folder run. |
| 12. A green check never reaches the code | Assertions count the groups and actual emitted subject adjustments in the core planner, CLI prepare, consistency fix and WebGL tone. The removal and packing checks prove isolation and are not credited with reaching the opt-in route. |
| 13. Work expands beyond the item | The sidecar applies to this run's inputs and outputs. Saved methods, worker contracts and unrelated catalogue stages are outside this item. |

## Scope

Use `--comparable-views FILE` with `catalogue:prepare` when the presentation has `stages.tone` set to `match`, with `catalogue:consistency`, or with `catalogue:tone --cohere`. The file is a JSON array of rows such as `{"path":"SKU_01.jpg","view":"front","finish":"matte"}`. Paths refer to the actual input files and use forward slashes. View and finish use lowercase hyphenated labels. In a marked product group, a photo with a missing key or without an eligible same-view, same-finish peer keeps its subject tone. The paper match continues independently. `catalogue:fix` reads the annotations from its measure report.

The change was pinned to source commit `c82de1c27325785c1d6f76f80e3c2ff6218cbf8b` on `c40d7015329bd5d2d669f9bddcb10ab06a456f06`. The first regression failed on unmodified code at one group versus four. Both core tone test files passed in the first focused run with 16 tests.

## Implementation checks

- `npm run typecheck` passed on the implementation and after the renderer fix. A strict TypeScript check limited to the touched CLI scripts and their imports also passed.
- The consistency process test rejected duplicate assignments, a missing finish, inconsistent capitalization and an unknown input. Two admitted view pairs produced four subject corrections through consistency/fix and through the catalogue prepare runner. The two unpaired inputs received zero subject exposure correction. The independent backdrop target was exactly equal to the unannotated control.
- The first WebGL process run attempted to upload an adjustment mask before the adjustment layer had a GPU resource. All five image renders failed. Commit `36398bb5e` initializes the resource before the upload. The subsequent folder run passed all three `catalogueTone/run.process.test.ts` tests, including four subject corrections, two eligible pairs, independent editable backdrop and subject masks, and exact zero-coverage RGB and alpha preservation on the singleton.
- The landing guard replayed 52 planted v1, 28 v2 and 14 retained removal cases through both arms, with one changed native Keep case in each. It found zero unexpected differences with an empty allow-list, in 578.68 seconds. This receipt binds `c82de1c27` to `c40d70153`. Later work on the standalone CLI mask resource is outside the removal path.
- The legacy CLI comparison passed against all pinned report, fix and prepare digests in 184.46 seconds. The first folder run hit the 180, 90 and 30 second time limits on three E15 tests before checking their final claims. It also hit the 30 second limit on an existing replacement-logo CLI test.
- Folder run with two workers reported `Test Files 2 failed | 47 passed (49)` and `Tests 4 failed | 375 passed (379)`. The four failures were the time limits listed above. The two omitted brand-mark suites are unrelated to tone and enumerate additional fixture directories.
- The packing and delivery wire guard reported `Test Files 2 passed (2)` and `Tests 11 passed | 10 skipped (21)` in 6.68 seconds. It covers the worker contract and adds no reach claim for the catalogue code. The current merged packing receipt reported 12,796 free characters. This item adds zero packed characters and zero model turns.

## Native development photos

The browser proof uses two named development sources from the previously registered `open/product` folder. Each is paired with a derived copy with a fixed exposure drift. They represent distinct material cohorts in one controlled group. Neither is evidence about natural front/back captures.

| Source | Native dimensions | Measured within-pair gap before | Measured within-pair gap after |
| --- | --- | ---: | ---: |
| Bottle and its −0.23 EV copy | 3,836 × 5,754 | 0.317 EV | 0.125 EV |
| Shoe and its −0.31 EV copy | 5,760 × 3,840 | 0.313 EV | 0.025 EV |

The hardware CLI fixed all four native files with two eligible pairs and four subject corrections. Mean contrast between the two material cohorts moved from 1.080 EV to 1.079 EV. There were zero newly clipped pixels. The local worker took 25.93–39.12 seconds per native fix with concurrent lanes. Neither pair had enough qualifying paper measurements for a backdrop target. Separate exact and WebGL controls exercise paper matching and singleton behaviour.


The first real-photo review caught a legacy mask leak. The drifted shoe's paper went from [232, 232, 232] to [238, 239, 240] with no paper correction planned. The old hardware mask applied the subject adjustment to clean paper when a single paper measurement supplied white-balance evidence. Commit `0152d5a4e` keeps the subject and paper masks independent even when no paper correction is available. The rerender kept the measured paper RGB identical in all four native candidates. The added odd-grid regression reaches `applyAnchorTone` with an active subject correction and a missing paper target, and asserts zero exterior or alpha byte writes.

Chromium at 1440 × 900 rendered the final four-photo contact sheet. Enter opened the measured details and a mouse click opened each of the two drifted native outputs. The bottle crop retained nut texture and the glass edge. The shoe crop retained its grain, stitching and separation between materials. The report's whole-set anchor-colour estimate went from 3.52 to 4.24 ΔE00 P90 over these dissimilar materials. This diagnostic is separate from the within-view EV improvement and backdrop measurements. The initial browser setup did not load the intended sheet, and port 6321 was busy on a retry. The final run served only the actual generated sheet from that port and shut down its private server.

The final focused run used `npx vitest run` on the two core tone suites, consistency, hardware tone and standalone catalogue tone. It reported `Test Files 5 passed (5)` and `Tests 26 passed (26)` in 181.08 seconds. The app and focused CLI TypeScript checks passed again on `0152d5a4e`.

## Default output parity

The catalogue-only identity comparison bound `36398bb5e` to `39944ca6e`. It replayed all ten named E15 development photos three times per entry point. All 30 saved-look and all 30 role-program SHA-256 digests matched both main and the checked-in pins. There were zero differences in 719.53 seconds.

The isolated Vitest command `npx vitest run scripts/catalogue/roleProgramParity.test.ts scripts/catalogue/methodRun.test.ts --maxWorkers=1 -t 'E15 30/30|round-trips asymmetric replacement-logo insets'` reported 2 failed, 3 passed and 48 skipped in both arms. The candidate took 322.35 seconds and the main snapshot at `fd3954c74` took 327.29 seconds. Both arms hit the two E15 test deadlines. The outlier and replacement-inset tests that timed out in the folder pass completed in both isolated arms. No committed test time limits or digest pins were adjusted.

## Final guard and saved method compatibility

The final removal replay pinned `0152d5a4e` to `6fcfc67bd`. It produced 94/94 working outputs on each arm and exercised the dedicated native Keep case. It reported zero unexpected differences with an empty allow-list in 418.32 seconds.

A later main merge added a qualified unannotated tone-raster regression at the location of the new comparable-view test. The merge retains both tests. The source qualification check binds this exact opt-in revision to the existing unannotated Look fingerprint. Existing Looks retain their qualified correction and raster digests without a runtime digest change.

After the merge, `npx vitest run src/lib/marketplace/toneMatch.test.ts src/lib/automation/generalImage/methodLocalCatalog.test.ts --maxWorkers=1` reported `Test Files 2 passed (2)` and `Tests 12 passed (12)` in 0.95 seconds on `0c4c1da6a`. It includes both the pinned unannotated tone-raster check and the installed Look fingerprint check. The separate app and CLI TypeScript check passed on the same code.

The final branch incorporates `origin/main` at `4b8dca6fd`. The intervening changes affected editor-only paths outside this lane. All evidence is from named development cases. Provider requests and spend were zero. Natural cross-view variation and held-out generalization remain unmeasured in this lane.
