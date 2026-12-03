READY 17084daf7

## Pre-mortem

Written before code or runs. This item adds only a containment guard for product-only framing on the default catalogue Fix route. It preserves the baseline frame and PNG bytes, requires review, and records the number of non-mark foreground pixels whose visible footprint would be reduced; it does not add a caption classifier or change brand framing rules.

1. Already-good photos change: caught by no-mark identity, unchanged-candidate identity for guard passes, baseline PNG identity for guard refusals, mailbox35 and locker73 controls, and all 141 comparable saved development rows.
2. Offline misses the changed step: caught by real worker transport/triage tests and the default catalogue consistency/Fix replay using the exact archived source manifest. This is a local CLI path, not a provider/planner or Ask/Keep path.
3. Guard disables ordinary inputs: caught by per-row checked/clipped counts and review reasons; ordinary mark-only fixtures must pass unchanged. Review every additional refusal and count the actual 141-row bank (the unrelated 52-case engine bank does not exercise this function).
4. Neighbour content is lost: caught by adversarial detached side/top/bottom content, thin/partially visible components, and boundary rounding tests. Compare baseline-visible source pixel footprints before rendering; retain baseline bytes on refusal. Existing mark/product pixel tests and replay oracle cover native output. There is no preview/Keep stage on this CLI path.
5. Bundled ideas: cannot happen because this item only guards the transform; mark detection, native extraction, tone, and enlargement algorithms are unchanged.
6. Predictions become gates: cannot happen because acceptance uses paired exact inputs and zero regressions, with no predicted gain threshold.
7. Model judge fails: cannot happen because no model judges or provider calls qualify this deterministic CLI operation.
8. Measurement noise: caught by deterministic pixel identity, transformed containment counts and full native browser comparisons. No stochastic score or throughput win is claimed.
9. Latency/packing: no packed worker program or provider call changes. One linear foreground scan plus a second cheap layout plan is added only on admitted marked rows; expected added seconds are unknown until measured. No extra rendering on refusal; record replay wall times.
10. Lost verdict: caught by a verdict-first committed report, explicit-path commits and numeric receipts. No photo-derived image is committed.
11. Held-out exposure: cannot happen through the harness because it accepts only exact development filenames from the prior archive and rejects paths containing holdout/heldout. No fixture directory is listed; staged inputs live under this worktree's .tmp and are deleted after verification.
12. Guards never execute: caught by explicit frame-check evidence (checked foreground pixels and newly clipped pixels) in the actual worker outputs, asserted in tests and summed in the replay receipt.
13. Scope grows: one containment/fallback item; decoder changes remain with the separate lane. Locker59 is explicitly excluded from the 141-row identity gate.
14. Port collisions: caught by a dynamically allocated port with strictPort, one final browser script, one page, and finally-block cleanup.
15. Receipts lost: numeric receipts and scripts are committed; temporary photographic evidence is not. No paid responses are produced.
16. Wrong route: caught by recording the actual default catalogue CLI commands; no Ask or paid-engine gain is claimed.
17. Type/pin failures: caught by both typechecks and methodLocalCatalog.test.ts before READY. Fixture-enumerating tests, gates and lint:imports remain integrator-only.
18. Disk exhaustion: caught by free-space checks before staging/runs and cleanup; initial free space 16.38 GiB, stop under 1.5 GiB.

## Pre-mortem outcomes

Failure 3 actually occurred in the first implementation: treating all nonzero sweep analysis-alpha values as foreground refused 25 mailbox rows for one or two pale background pixels beside the mark. The final guard uses the existing raw foreground mask before component cleanup, with an explicit test distinguishing it from uncertain field/shadow alpha; it admits every previously completed mailbox row. No filename, task wording, learned threshold, caption classifier or new mask heuristic was added to the sweep route.

Failure 17 occurred while extracting the frame planner: scripts typecheck lost TypeScript's null narrowing from the old local `plainField` alias. Testing `sweep` directly restored narrowing without changing runtime behavior; both final typechecks pass. Failure 9 exposed a small timing-budget miss, disclosed below and handled as a delegated product decision rather than weakening containment. No held-out path/name was listed or read; no disk threshold was approached.

## Implementation and commits

- `322b2ae33`: failing-first side-content and worker-triage tests, plus the pre-code pre-mortem.
- `d154f15d3`: frame containment guard and baseline-byte fallback.
- `17084daf7`: avoids the pixel scan when scale, translation and canvas are exactly unchanged. This is the verified source revision.

`scripts/catalogue/consistency.ts:614` extracts the existing frame planner without changing its decisions. At line 659, an admitted mark's product-only plan is compared against the original plan before rendering; any newly clipped non-mark foreground returns to the original measurement and frame, disables mark relocation for that row and requires review. Only the original baseline is rendered on refusal, so tone, product pixels, captions and logo bytes all remain identical to baseline.

`scripts/catalogue/consistencyMarks.ts:208` compares source-pixel footprints retained by the baseline against the candidate canvas, including fractional and partially visible edge pixels. Sweep checks use the uncleaned foreground mask; actual cutouts use visible alpha; retained bounds routes also protect visible colour differences from the measured background even when cleaned alpha omitted a component. Only admitted padded mark boxes are excluded. No component-size or caption-specific filter is used.

The shared review-reason predicate at `scripts/catalogue/consistencyMarks.ts:9` makes the new reason work through the existing `consistencyIO.ts:180` triage, including the hardware-tone early return. The reason is `vendor mark framing would clip non-mark content: baseline frame kept for review`; the mark outcome is `clips-content`, with checked and newly-clipped pixel counts. The CLI cache policy moves to `native-corner-marks-v2` so resume cannot reuse an output computed before this guard.

No production edit was needed in consistencyIO.ts because it already consumes the shared predicate. No changes were made to mark detection, native extraction, cutout(), brandMarks.ts, methodLocalRunner.ts, enlargement policy, saved-Look digests, provider paths, Keep or spending.

## Verification

Failing first on inherited fixmark code:

```text
npx vitest run scripts/catalogue/consistency.test.ts scripts/catalogue/consistencyIO.test.ts -t 'side.content|hardware-tone early'
Test Files  2 failed (2)
Tests       3 failed | 44 skipped (47)
Duration    2.95s
```

The pure correction test failed on the missing review/fallback; the actual worker integration returned completed instead of review; the toneAnchors early return also ignored the new reason. These were reproduced before product code changed, not inferred from an untested baseline.

Final frozen checks, with Vitest through the shared test slot:

```text
npx vitest run scripts/catalogue/consistency.test.ts scripts/catalogue/consistencyIO.test.ts src/lib/automation/generalImage/methodLocalCatalog.test.ts
Test Files  3 passed (3)
Tests       60 passed (60)
Duration    11.36s
npm run typecheck                 exit 0
npm run typecheck:scripts         exit 0
```

The additional containment tests start at consistency.test.ts:541 and execute all four edges, fractional clipping, partially visible baseline pixels, already-outside content, preserved native mark exclusions, translucent alpha, cleaned-out bounds content, uncertain sweep field pixels and the exact-transform shortcut. The actual worker test at consistencyIO.test.ts:381 transports learned marks through three real corrections, verifies three review rows and compares their PNG hashes against unmarked baseline correction. The existing adversarial mark/product tests remain green. All ten saved-Look capability tests pass with no pin or digest change because saved-Look execution and holds do not use this CLI correction.

There is no remaining broken or unrepairable spec file. No paid-image runtime/worker files, delivery, Stop, Keep, reservation or consent behavior changed, so their full suites are not the affected path. Fixture-enumerating projectMethodShare.test.ts and methodLocalCapabilityParity.test.ts remain integrator-only, as do lint:imports, lint, pins, build and gates. No additional process test suite was run; the real default CLI replay exercised the worker processes.

## Exact development replay

Baseline is `816b912734aa367b4db0331d988b32232621b3ef`, the original fixmark comparison baseline. Exact filenames and hashes come from the inherited archive's inputs.json, not a fixture-folder listing. The bank contains 43 mailboxes and 98 lockers. Locker 59, `59-High_School_3_Tier.jpg`, is explicitly excluded from staging, decoding and identity: the prior report records the same CMYK failure in both arms, and a separate lane owns it; it was not rerun here.

Both baseline and candidate ran `catalogue:consistency` then default `catalogue:fix` at 1000 × 1000 and margin 0.075. Final Fix was rerun after the guard correction using the unchanged report inputs. The frozen source replay then confirmed all 141 output hashes equal the browser-reviewed/pixel-audited revision; its only new evidence is ten identical-transform shortcuts. All eight first-pass stages and later Fix replays ran through the shared test limiter and an OS output-only write sandbox, with zero actual outside writes and zero denied outside attempts for this 141-row bank.

| Default catalogue result | Mailboxes | Lockers |
| --- | ---: | ---: |
| Completed | 24 | 29 |
| Review | 19 | 69 |
| Failed | 0 | 0 |
| New clipping refusals | 0 | 12 |

The containment function executes on 91 admitted marked rows: 81 pixel scans covering 20,862,045 baseline-visible foreground pixels and 10 exact-transform proofs. It refuses 12 rows, with 188,932 foreground source pixels that would be newly clipped. All 12 refused outputs are byte-identical to baseline. The remaining 129 outputs are byte-identical to inherited fixmark.

The six previously completed losses — lockers 80, 82, 84, 86, 88, 90 — now retain their full side captions and require review. The same general guard also protects lockers 81, 83, 85, 87, 89, 91, which already required review for native mark/product overlap; they are now baseline-identical too. No ordinary completed mailbox is newly refused.

- 141/141 baseline PNGs match the original archived census hashes.
- 141/141 original and staged source hashes are unchanged, checked again before deleting staging copies.
- 11 unmarked rows: zero PNG-byte changes.
- 50 completed marked rows: 372,128 native mark pixels compared, zero differing pixels.
- 14,989,464 product pixels compared with the original renderer at the chosen transform: zero differences; zero differences outside declared mark-removal/native-target regions.
- Mailbox 35 remains right and identical to inherited fixmark; locker 73 remains byte-identical to baseline.
- Zero accepted-worse after visual inspection of every changed completed row at 1:1.

Native mark/product counts are smaller than fixmark's previous totals because the six now-reviewed rows no longer apply native mark relocation. Their entire baseline PNG, including product and mark, is instead exact; this is a fallback, not a claim that native relocation passed on those rows.

## Browser evidence

One private Vite server, one Playwright script and one Chromium page generated 63 before/after pairs at viewport 1440 × 900, with each output displayed at native 1000 × 1000 and full-page captures. Navigation used actual button clicks and keyboard input. Two read-only reviewers inspected all 50 changed completed pairs and the locker73 control; the root inspected the 12 fallback rows, including all six reported caption regressions.

All 126 native screenshot regions were independently compared against their corresponding output PNGs: 126,000,000 pixels, zero differences. A reviewer's initial concern about mailbox41's displayed logo position cleared on reopening the exact retained screenshot, and the capture-identity audit confirms the retained screenshot corresponds to the output. Final revision PNG identity binds these captures and the numerical pixel audit to `17084daf7` without another browser session.

The bank is real photography, but the named sources top out at 2.68 MP; no 12 MP or held-out visual/generalization qualification is claimed. Existing low-resolution enlargement softness and the mailbox03 overlay remain outside this correction. The completed rows are zero newly worse; they are not all asserted to be perfect photographs.

## Timing and remaining limits

| Observation | Baseline | Candidate | Ratio |
| --- | ---: | ---: | ---: |
| Mailbox first pair, including slot acquisition | 18.495s | 22.366s | 1.209× |
| Locker first pair, including slot acquisition | 22.253s | 29.158s | 1.310× |
| Locker repeat, timed inside the slot | 22.047s | 28.714s | 1.302× |

The final shortcut revision ran in 21.739s for mailboxes and 28.901s for lockers inside the acquired slot (21.845s/29.001s including slot acquisition). These are observed command times, not a throughput win. The former fixmark 1.30× timing ceiling was not met in every paired observation; no rounding turns the repeat's 1.302× into a pass. There is no provider latency, packing change, spending or additional image render on refusal.

## Decisions for the integrator

When product-only framing would discard foreground that baseline retained, preserve the exact baseline output and require review, instead of relaxing the brand's framing rules. This is a general containment decision for detached captions, panels and components, not a photo-specific exception.

Uncertain sweep analysis-alpha pixels are not themselves evidence of foreground; use the existing uncleaned foreground mask before component pruning. The first replay demonstrated why treating field/shadow alpha as content would disable native mark handling on ordinary inputs, and the distinction now has regression coverage.

Under the brief's delegated decision rule for non-kept constraints, retain this correctness repair despite the small deviation from the inherited 1.30× batch timing budget. The observed locker ratios are 1.302–1.310×, are disclosed without claiming the ceiling passed, and do not justify reintroducing accepted content loss; the integrator should record this budget decision once with the other lane decisions.

Invalidate the catalogue CLI's pre-guard cached corrections through its mark-policy version. Saved Looks and their compatibility digests remain unchanged because their execution path is unchanged and all ten capability checks pass.

## Cleanup and receipts

All 141 staged originals were deleted by their exact manifest paths after final source/hash verification; the staging input directory is gone. Browser and Vite are closed, the allocated port is closed, all started checks and CLI workers have exited, and final free disk is over 15 GiB. Nothing was pushed, no credentials were read, no provider calls ran, and spend is $0.

Committed files under .artifacts/fixmarkr contain only this report, source-name/hash metadata, numerical audit/run/browser/capture receipts. Text test logs remain under .tmp/fixmarkr. Photo-derived outputs and screenshots remain git-ignored under .tmp/fixmarkr; the new output bytes are recoverable from the pre-existing permanent fixmark archive because each is either an inherited candidate or an original baseline PNG. No image, crop, matte or photographic screenshot is committed.

Co-Authored-By: Codex <noreply@openai.com>
