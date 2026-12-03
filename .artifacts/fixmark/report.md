BLOCKED — six accepted-worse rows; strict replay also misses one CMYK source.

## Pre-mortem

This is the required pre-mortem, restated from the pre-code discussion with the final outcomes. The protections below are bounded evidence, not claims that untested photos cannot fail.

1. **Already-good photos change.** Caught by no-mark PNG identity tests, the 142 source hashes, mailbox35 and locker73 controls, and paired rendering. Outcome: all 11 unmarked rows byte-identical; controls remain right; six other accepted rows nevertheless become visibly worse because captions are clipped.
2. **Offline replay misses the changed step.** The named census run.json binds the exact default CLI consistency/Fix path. Both the worker integration test and real replay execute learning, detection, correction, native placement and manifest triage; Ask/Method do not call this change. No paid live experiment could qualify this CLI-only mechanism.
3. **A guard disables ordinary inputs.** Count every guard by row and diagnostic. Outcome: early redundant JPEG and exterior rules over-refused ordinary logos; those were corrected using the general detector evidence and source-frame clipping, with regression tests. Final refusal counts remain high and are disclosed below, not presented as a universal quality win.
4. **A neighbouring product is erased.** Caught by tests for translucent support, tiny coloured pieces removed by component cleanup, diagonal components, thin connections, enclosed pale areas, source-edge rounding and the padded antialias ring. The final audit finds0 differing product pixels across17,139,839 comparisons. This CLI has no preview/Keep stage; the audit uses its actual 1000 px output. Outcome: the product mask oracle misses captions outside the product mask, which caused the six visible losses.
5. **Two ideas bundled.** The only product idea is native corner-mark handling; no enlargement ceiling, caption removal or tone algorithm change was added. Hardware-tone handling preserves the same native mark while the existing product adjustment runs. No independent gain is claimed for support changes.
6. **Predictions become gates.** Gates use identical saved sources and baseline rendering;25–31 predicted flips are not a pass bar. Outcome:18 sample rows become overall visually right under the corrected card's criteria;26 have mark/framing fixed if existing low-resolution enlargement is ignored.
7. **A model judge fails for unrelated reasons.** Cannot happen in this measurement because no model judges or provider calls run. Native byte comparisons and human-visible browser comparisons decide the result.
8. **Noise hides the result.** Pixel measures are deterministic, and the timing ratio is only the observed run including scheduler acquisition. No rubric delta, confidence interval or model-quality win is claimed. Outcome: ratios1.09 and1.27 satisfy the observed1.3 ceiling, but are not a throughput benchmark.
9. **Latency or packing limits bite.** No worker prompt or packed model program changes. Learning adds one sequential decode pass; measured Fix overhead is1.84s for mailboxes and6.10s for lockers. No extra provider latency or paid reservation is introduced.
10. **The verdict is lost.** The report and receipt begin BLOCKED and record the implementation revision. Photo-derived artifacts are archived outside Git; numerical receipts are committed.
11. **Held-out data is exposed.** Exact named development originals came from the prior census metadata; no fixture-root listing, recursive scan, held-out name or held-out content was used. Replay paths reject holdout/heldout. All142 original and staged hashes remain unchanged.
12. **A green guard never reaches the implementation.** Audit counters record141 detectConsistencyMarks,130 prepareConsistencyMarks and130 planConsistencyMarks calls. Unit and real worker tests cover placed, touch, collision, does-not-fit, full-frame, empty cohort and hardware-tone paths. Outcome: these counters prove execution, not coverage of non-product caption clipping; that missing adversarial case must be added.
13. **The lane grows beyond its bounded delivery.** The single card was kept, but repeated correctness and sandbox work exceeded the requested approximately 90-minute target. The candidate is committed as unready rather than asserting a passed gate; unrelated decoder or caption-classification work was not silently added.
14. **Browser ports collide.** The sole final browser script acquired a free port, used strictPort and one Chromium page at 1440×900, and exercised mouse and keyboard navigation. The browser and server were stopped; the port is closed.
15. **Receipts vanish with a worktree.** Sources, baseline/candidate images, native references, browser sheets, commands, numerical audits and logs are copied with cp -cR to the permanent archive named below. No photos are committed, and there are no paid provider responses to retain.
16. **An opt-in result is presented as the default.** The measured product code is the default catalogue CLI route with its normal four workers. The output-containment harness changes npm/Vite scratch locations and denies outside writes; that qualification limitation is explicit. Ask and Method/ZIP gains are zero.
17. **Type or saved-Look pins are stale.** Both typechecks and the capability digest test pass. Pinned Method files, brandMarks.ts, cutout() and all saved-Look digests remain unchanged. The fixture-enumerating capability parity/share tests are integrator-only.

## Implementation and limits

Implementation commit: `4a0297fdb`; failing-first commit: `842fa9901`; baseline: `816b912734aa367b4db0331d988b32232621b3ef`.

- `scripts/catalogue/consistencyMarks.ts:48`: existing learned/detached detection; padded masks, connected-component neighbour guards, native extraction, same-corner placement and evidence. Native placement is all-or-none for multiple marks and never moves the product to create clearance.
- `scripts/catalogue/consistency.ts:497`: measure product geometry/background samples without the admitted marks. At614, correct blanks padded mark pixels before resampling and restores only native ink afterwards; touch refusal preserves baseline PNG bytes. The cutout function body is unchanged.
- `scripts/catalogue/consistencyIO.ts:445`: learn from at least three successfully decoded, hash-verified sources before workers. The worker receives the set, emits mark evidence and includes the learning identity in its cache configuration. At180, mark reasons require review before the toneAnchors early return.
- `scripts/catalogue/consistency.test.ts:303` and `scripts/catalogue/consistencyIO.test.ts:243`: failing-first and adversarial regression coverage, including real worker transport and nonidentity hardware-tone adjustments.

The corrected card and judge guards take precedence over older plan/Method suggestions: there is no cutout change, no edit to methodLocalRunner.ts or brandMarks.ts, no enlargement ceiling and no caption-removal feature. Brand learning uses existing exports; the corrected card's native placement rule is the only product change. No dependency was added.

## Failed release gate

Browser sheets10–11 show that locker80,82,84,86,88 and90 are completed while their existing side captions are newly clipped at the canvas edge. This is **6 accepted-worse rows**, not0. Product-mask and native-ink checks both pass on these rows, demonstrating why those checks alone cannot establish visual acceptance. Captions are outside the requested feature, but the newly introduced clipping is still this candidate's regression.

Required repair: add an adversarial side-content fixture to `scripts/catalogue/consistency.test.ts`, prove it fails on this candidate, and reject or retain the original frame when the new product-only transform would clip non-mark source content that baseline preserved. Exercise the same decision in `scripts/catalogue/consistencyIO.test.ts` so a written candidate cannot stay completed. Use a general transformed-content containment rule, not a caption classifier or task-specific filename rule, then rerun the exact development gate. No existing spec/test is left failing; this is a missing acceptance assertion and product guard.

A separate qualification limitation affects locker59, `59-High_School_3_Tier.jpg`: its existing CMYK fallback launches Chromium, which attempts Crashpad/profile/socket work outside --out. The strict OS sandbox denies those writes and decoding fails in both baseline and candidate. The candidate's parent learner also makes one denied Node cache-cleanup attempt. The replay prevents actual outside writes, but does not prove that an ordinary unsandboxed invocation has none. The decoder/runtime must be contained without changing source pixels before the complete 142-row gate can be claimed.

## Measured default CLI results

| Brand | Completed | Review | Failed | Baseline Fix | Candidate Fix | Ratio |
|---|---:|---:|---:|---:|---:|---:|
| Mailboxes |24|19|0|19.946s|21.788s|1.092|
| Lockers |35|63|1|22.569s|28.668s|1.270|

- 141 comparable baseline PNGs match the archived census hashes exactly; final candidate uses those same report inputs. An earlier candidate ran both report and Fix stages, while the frozen final replay reran Fix only because report semantics did not change. This is disclosed rather than called a second complete frozen two-stage run.
- 56 completed marked rows:473,365 retained native ink pixels compared,0 differing pixels (all RGBA bytes, including retained antialias fringe).
- 11 rows without a detected mark:0 changed PNG bytes.
- 17,139,839 product pixels compared with the unchanged baseline renderer forced to the candidate transform:0 differences. There are0 differences outside declared source-removal/native-target regions. This comparator deliberately does not prove that choosing the transform preserves captions; the browser found the counterexample.
- 142/142 original source hashes and142/142 staged hashes unchanged.0 actual writes outside --out under enforced denial;1 denied Node attempt on final locker Fix, plus denied native decoder attempts.
- Mailbox35 remains visually right and its native ink is exact. Locker73 remains byte-identical and visually right.
- 57 rows inspected in the browser: all56 changed completed rows plus locker73;12 sheets, whole-image overviews and native centre/lower/corner crops.0 new product-detail loss observed in those comparisons, but6 caption-clipping regressions.
- The exact seed20261203 baseline sample has 30 passes per brand. **18 flip to overall visually right:16 mailboxes and2 lockers.** Another 8 sampled lockers have their native mark fixed but remain visibly enlarged from 320/420 px sources; they are not counted as overall-right gains. The predicted25–31 is not met and is not used as a gate.
- The sample's other completed defects include the existing mailbox03 overlay and the three sampled caption regressions80,86,90. Refused rows are review, not right images.

Unique rows with each refusal reason (rows can appear under more than one reason):

| Reason | Mailboxes | Lockers |
|---|---:|---:|
| vendor mark touches product: kept in frame for review |3|36|
| vendor mark cannot stay at source scale: overlaps-product |16|9|
| vendor mark cannot stay at source scale: full-frame-resample |0|10|
| vendor mark cannot stay at source scale: does-not-fit |0|0|

The receipt also lists per-mark diagnostics and per-row evidence. Does-not-fit is exercised by the unit test rather than this corpus. There is no 52-case engine replay: that generic engine requirement is superseded here by the card's 142 exact catalogue sources; no engine function was changed.

## Verification and archival evidence

Final frozen command (through the shared test slot):

```text
npx vitest run scripts/catalogue/consistency.test.ts scripts/catalogue/consistencyIO.test.ts src/lib/automation/generalImage/methodLocalCatalog.test.ts scripts/catalogue/consistency.process.test.ts
Test Files  4 passed (4)
     Tests  70 passed (70)
Duration 264.49s
```

The initial failing-first run was6 failed,22 passed. `npm run typecheck` and `npm run typecheck:scripts` both exit0; `git diff --check` is clean. The10 methodLocalCatalog capability tests pass with no re-pin; no saved Look output or hold path was changed. No paid image runtime, consent, reservations, Stop, delivery or Keep files were edited, so the paid runtime/worker suites are not the affected path.

Archive: `/Users/josenunez/.gimpshop-tools/paid-receipts/fixmark/20261203-4a0297fdb/`.

- `audit.json`, `audit.ts`, `baselineCore.ts`: deterministic pixel oracle, execution counters and per-row image paths.
- `baseline-runs.json`, `final-runs.json`, `replay.py`, `audit.cjs`, `config.cjs`: actual argv, exits, wall times and containment harness.
- `frozen-tests.log`, `frozen-typecheck.log`, `frozen-typecheck-scripts.log`, `red.log`: final and failing-first check evidence.
- `browser/sheet-01.png` through `sheet-12.png`, `browser/receipt.json`, `proof.cjs`: actual browser review; sheets10–11 contain the release blocker.
- `inputs/`, `baseline/`, `final/`, `audit/`: exact development sources, rendered PNGs and native reference outputs. These images are outside Git.

The bound corpus is real photography but tops out at 2.68MP; none of the named142 originals is12MP. No fixture folder was searched for alternatives. Ordinary12MP visual qualification, fresh held-out generalization, a complete142-source strict replay and a zero-accepted-worse gate remain unverified. No build, lint, pins, full gate, projectMethodShare.test.ts or methodLocalCapabilityParity.test.ts ran; the last two have forbidden fixture-enumerating loaders and remain integrator-only.

No paid live check ran: the corrected card says Ask with Codex planner and Method/ZIP have no effect, and the paid default route cannot exercise this code. Spend is $0; no keys or credentials were read. All launched workers, the private Vite server and browser were stopped. Nothing was pushed.

## Decisions

Native mark pixels, including retained light antialias pixels in the two-pixel padded box, are restored at source scale while only exterior fill becomes background. This extends the small extraction pattern to preserve the very fringe that is blanked before resampling; adversarial tests and the pixel audit cover it.

The modified CLI cache includes the cohort learning identity, so a resumed run cannot silently reuse output planned before mark handling. This changes CLI work invalidation only and leaves saved Look digests and Method execution unchanged.

The candidate is not ready to land despite its green unit and type checks. The integrator must not treat the partial deterministic pass as overriding the six observed visual regressions or the missing CMYK row.

Co-Authored-By: Codex <noreply@openai.com>
