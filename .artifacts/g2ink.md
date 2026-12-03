BLOCKED G5 native red-print competition coverage


## Before you build or run anything: pre-mortem (required, first section of your report)

Assume this change shipped and went wrong. Before writing code or starting a run, list the specific ways it fails, then design so each cannot happen or is caught by a test BEFORE any expensive run. Start from the failures this programme has already had, and add the ones specific to your change:

1. It helps the target photos and quietly changes photos that already worked. -> New behaviour runs only on measured evidence that the current path falls short; everywhere else the output is byte-identical to main, proven by a test on saved inputs.
2. It passes offline and fails live because the offline replay does not exercise the step you changed (repair ladder, ranking, planner, wire format). -> Name which saved live inputs exercise your step; if none do, add them as fixtures first.
3. A safety fix disables the thing it was guarding (a "do not run if unsure" rule that fires on ordinary inputs). -> Count how often each new guard fires on the 52 replay cases and the saved live inputs; a guard that fires on ordinary cases is a bug.
4. A quality fix writes product pixels on an adversarial neighbour (same colour touching the mark, protected part, excluded region, scope edge, native-resolution rounding). -> Construct those neighbours yourself before a reviewer does; assert 0 pixels at preview AND native Keep.
5. Two ideas tested as a bundle, so a real gain is thrown out with an unrelated loss. -> One idea per measurement; ablate each item.
6. A predicted number used as a pass bar. -> Gates are relative to main on identical inputs; predictions are reported, never gated.
7. The model step fails for a reason unrelated to the idea (asked an absolute question, position bias, cannot see the difference, declines). -> Relative questions, order-balanced asks, amplified difference views, pixel-math dedupe; on disagreement the result equals main's.
8. The measurement is too noisy to read. Measured 2026-11-30 (docs/engine-loop/instrument.md on cx/instrument): identical main code swung 17 checks of 234 between two 3-pass runs; an interleaved A/B on the 24-request set detects only about 7.4 checks/pass at 3 passes, 5.2 at 6, 3.7 at 12; one request (T4) carries 59% of pass-to-pass variance; five requests are saturated. -> Decide safety, scope, neighbour and one-or-two-photo fixes on deterministic offline measures (truth error on planted marks, engine:guards, identity, saved-draft replay). Use a live run only for planner/routing/broad-quality changes: fresh interleaved arms, per-pass isolated judge caches, order-balanced pairwise judging with 3 repeats, a 1:1 look at every loss, and report the result on one line with its 90% interval AND the smallest detectable difference. Never call a rubric difference smaller than that a win or a loss.
9. Latency or a size limit bites (model calls in front of the first draft; the packed worker program near 32,768 characters; a deadline). -> State added seconds and remaining headroom before the run.
10. The report is lost or misread (steered after finishing, verdict buried). -> Verdict first; commit receipts.

For each: "cannot happen because ..." or "caught by test ...". If you cannot say either for one of them, fix the design before you run. Then, in your report, say which of these (or a new one) actually happened.

11. Held-out data touched by accident (a recursive walk, glob or dimension scan over tests/fixtures/photos/smb reaches holdout-fixtures; a heldout/ folder is listed). -> Never walk a fixtures root. Enumerate the named development folders explicitly (for smb: lockers-1000, mailboxes, and others named in your brief), and make every script you write refuse a path containing "holdout" or "heldout". If it happens anyway, stop, say exactly what was opened and whether any content influenced code or numbers.

12. A guard is green because it never runs the code you changed (2026-11-30: the neighbour-attack matrix reported 0 failing cells on a branch with six real findings — its cells disabled the removal competition, never enabled mask completion, and used shapes the new shadow solver rejects before running). -> For every guard you rely on, show that it EXECUTES your changed code path: name the function, and count how many cells or cases reach it (a counter or log line, not an assumption). If the count is zero, add cells that reach it before quoting the guard as evidence.

13. The lane is too big to finish (2026-11-30: lanes ran two to three hours and returned "partial" or "unverified" while the orchestrator waited). -> Deliver ONE item end to end within about 90 minutes: build it, prove it with the cheapest sufficient evidence (the touched test files with their real summary lines, `npm run engine:guards -- packing`, identity in fast mode when available), commit, and report. List the remaining items as follow-ups instead of attempting them all. A small landed change beats a large unverified one.

11b. Never list or walk ~/.gimpshop-tools/engine-baselines, the smb fixture root, or any directory that may contain heldout/holdout folders, even depth-limited: a listing alone exposes held-out names and stops the lane. Use named development folders by explicit path only.

14. Browser ports: never assume a fixed port (6321 and 5173 collide across lanes and Opus agents). Pick a free one: PORT=$(python3 -c "import socket;s=socket.socket();s.bind((\"127.0.0.1\",0));print(s.getsockname()[1])") and pass --strictPort. If no shared browser slot is free, run your own headless Chromium via Playwright directly instead of waiting.

11c. Never list, glob, ls-tree or find inside any photo or fixture folder (tests/fixtures/photos/**, smb/**), even git-tracked metadata; get photos only through named files, the bank runners, or the explicit folders your brief names, by exact path.
11d. Search code only with `git grep` (it skips the untracked, git-ignored photo folders). Never run `grep -r`, `rg`, or `find` over `tests/` or the repo root; if you must, pass `--exclude-dir=fixtures --exclude-dir=.tmp`.
15. Paid lanes: at the end, copy every raw provider response, crop and receipt you produced into ~/.gimpshop-tools/paid-receipts/<lane>/ (cp -cR). Lane worktrees get pruned; that folder is permanent.
16. Every claimed gain states whether it holds on the DEFAULT route a person gets from Ask or the catalogue; numbers from opt-in or oracle routes are labelled as such. Offline worker rehearsals run Docker at production memory (512m), not more.
17. Before reporting READY, run both `npm run typecheck` AND `npm run typecheck:scripts`; the landing gate runs both and tests/scripts errors block landing. Declare variables assigned inside callbacks as `let x = null as T | null` so TypeScript does not narrow them to null.

18. Never commit photo-derived images (crops, sources, results, mattes, screenshots of shop photos) into the repository: the shop fixtures are git-ignored and main is pushed. Save them under `~/.gimpshop-tools/paid-receipts/<lane>/` (or your worktree's git-ignored `.tmp/`; `.artifacts/` is NOT ignored) and commit only numeric receipts (JSON/MD) that name the paths.

19. If your diff touches any file listed in `LOCAL_METHOD_IMPLEMENTATION_FILES` (src/lib/automation/generalImage/methodLocalCatalog.ts) or the extra source pins in methodLocalCatalog.test.ts, run that test before READY and settle the saved-Look digest yourself: re-pin only if no saved Look can produce different output or holds (cite the evidence), otherwise bump `LOCAL_METHOD_IMPLEMENTATION_DIGEST`, add the old digest to the requires-fresh-qualification cases, and say which saved-Look behaviour changed. Landings run this test and refuse a stale pin.

20. Two existing tests list photo-fixture folders themselves (`projectMethodShare.test.ts`, `methodLocalCapabilityParity.test.ts`, and any test whose loader calls `readdir` on tests/fixtures/photos). Do not run them in a lane (rule 11c); name them as integrator-only in your report if your change touches what they cover.

### Item 2 design checks

1. The successful first dispatch keeps its existing payload and decode. A first-success test and G1 byte comparisons catch drift. Count guarded changes per saved case.
2. G1 calls the actual worker entry with each saved crop and grounding mask. G2 exercises refused inputs at full frame. The dispatcher tests exercise the wire and G4 exercises captured ranking and protect through the layer runner.
3. Tests cover a refused crop, a full-size first request, native ROI, oversized frames and transport errors. G2 records both recoveries and refusals, with no second retry.
4. Synthetic plates touching the matte edge must remain protected. An inverted in-gamut chromatic label must remain byte-identical even inside the stroke. G1 checks exterior bytes, G3 counts guard execution, and G4 checks preview and native execution where captured.
5. Measure Python output changes, context retry and frozen parity separately.
6. Apply the judge's deterministic guards. Treat estimated call counts and rubric changes as estimates.
7. No model judge or provider runs in this lane. Capture ranking is replayed, with a test for fallback after a refusal.
8. Compare identical saved bytes in one worker image environment. Report deterministic metrics and independently inspect 1:1 crops.
9. Additional worker latency applies only after a refusal and must be at most 2 s per retry in G2. Measure packing against 32,768 before replay. Clamp the four-pixel dilation slice and pass iterations by name.
10. Keep numeric evidence and the crop paths in this receipt. Keep images in the ignored scratch tree.
11. Open only explicit development paths or named capture banks. Replay scripts reject held-out markers before opening paths.
12. Count entry and return for the opaque-ink predicate in the chromatic neighbour. Test the retry with exact wire dimensions and mask offset. Count actual worker calls and output deltas for protected and union shapes.
13. Keep all changes on the corrected card and its guarded paths. Use the lane image at 512 MiB.
14. Use a free loopback port for browser verification.
15. All actions are offline at $0.
16. Separate production dispatcher and catalogue paths from frozen evaluation.
17. Run both typechecks.
18. Commit no images.
19. Judge's guarded files are expected outside the saved-Look digest. Check the source list before reporting.
20. Use named tests and exact fixture paths. Omit folder-discovery tests.

A capture stores the final admitted matte, which cannot reconstruct the underlying independent protect segmentation. The replay registers captured coverage as a bound and keeps the captured matte as the write source. Tests include excluded pixels with no worker writes.

## Implementation and test receipts

- Base `38e122b73`. Dispatch adds the context retry only after a refusal and skips a redundant retry if the padded crop already covers the frame. The first request's build and decode path is preserved. Tests cover success, a refused crop followed by an accepted or refused full frame, 1.56 MP, native ROI, already-full input and transport failure.
- The measured worker exempts a neutral, in-gamut inferred plate inside a sufficiently chromatic stroke only after the existing opaque-ink test finds a mismatch. Dilation uses the area around each connected component to check contact at the matte boundary.
- Frozen replay canonicalizes captured array picks into unions before the existing parser and uses the recorded write coverage for protected patches. The refusal fallback reacts to the real execution stage and then offers captured source preferences to offline competition. The runner's parser, scope code and layer publication were outside the judge's file guards.
- Failing-first evidence: 2 dispatcher failures against base, four frozen-solver cases failed against base, the final synthetic fixture protected all 480 interior plate pixels against base. After the changes the dispatcher passed 14/14, the frozen solver 11/11 and the sandbox Python removal suite 31/31.
- Both `npm run typecheck` and `npm run typecheck:scripts` exited 0. The whole runtime and worker Vitest folders passed 205/205 files and 2,757/2,757 tests. Packing passed 11 selected tests. The largest packed measured-removal request was 26,041 of 32,768 characters (6,727 headroom, +47 characters versus base).
- G3, worker neighbour audit: 451 cells on each arm, with the same 13 violations and identical violation spans. Three cells reached opaque-ink protection. The new chromatic label reached and fired it once, with 7,920 edited stroke pixels and zero protected, excluded, exterior or alpha changes. In a scratch-only replay, removing the chroma check changed all 480 protected label pixels.
- In the 512 MiB worker image, the T4 red40 count went from 1,985 to 1,176, T5-grounded from 267 to zero and T5-tight from 1,715 to 996. The previous T4 and T5-tight literals disagreed with both measured arms. The updated fixture assertions still check exact counts. The only remaining fixture failure is T3-colors (contrast 166.75892 against 168). R12 passes.
- The 4,000 × 4,000 Studio Neat adapter development photo with a planted translucent mark was tested through its native-size crop. Both arms used measured removal and kept the same bytes. This verifies an unaffected photo, not an improvement on 16 MP data.
- The guarded code files are outside the saved-Look implementation digest. The editor source pin for the dispatcher goes to the integrator.

## G2, full-frame refusals

Replayed 44 recorded refusal rows with 20 distinct sets of source, crop and mask bytes in the 512 MiB, one-CPU offline sandbox. Of those rows, 12 accepted through measured unmix, covering five of the eight target line-runs (C06 B1/B2/B3 and C07 B1/B2). Accepted fit MAE ranged from 1.503 to 2.377. There were zero outside-mask writes, alpha changes or OOMs. The C03 B2, C08 B2/B3, C09 A3 and C10 B1/B2/B3 recorded refusals stayed refused.

The first timing pass exceeded 2 seconds on six distinct inputs. Its slowest retry, C03 B2 call 4, took 4.4871 s wall time (2.3646 s process CPU including the metric scan). This fails the card's timing threshold even though the recovery count matches the forecast.

The archived C09 B3 receipt has no refused remove-mark request. Its captured winner is LaMa. A separate ranking-off run of that captured program sent one 527 × 471 mark-removal crop, returned measured pixels with MAE 2.589 and made no full-frame retry. Use the archived C09 A3 refusal as the reproducible negative control.

## G4, frozen solver

All 54 development captures completed at 512 MiB. Recorded native ROI changes are below. Every hard-set output had zero changes outside its evaluation boxes. Each of the 14 canaries (C11–C24) was byte-identical between the two worker revisions and matched its archived live output exactly. The canaries have 289 changes outside their evaluation boxes in both arms.

| Capture | C04 ROI Δ | C05 ROI Δ | C09 ROI Δ |
| --- | ---: | ---: | ---: |
| B1 | 70,473 | 71,179 | 49,041 |
| B2 | 99,540 | 71,129 | 21,937 |
| B3 | 84,680 | 71,652 | 48,326 |
| abrun3 | 70,518 | 71,061 | 57,889 |

The comparison arm used the repaired frozen harness with the base worker helper shipped by the packer, which isolates the helper change from the harness correction. Per-task red35, ROI, outside-box and digest results are in the numeric summary.

## G1, saved successful calls

Replayed 134 records containing 133 distinct crop/mask inputs. All retained their archived measurement method. Exactly 36 outputs changed. Each had a strict red35 reduction. There were zero accepted-worse calls, zero outside-mask writes and zero alpha changes. C09 and C10 stayed byte-identical. The saved-success bank has no C01, C02 or C08 calls.

| Case | Calls changed | Interior stamps removed | Protected-pixel reduction |
| --- | ---: | ---: | ---: |
| C03 | 4 | 1,710 of 5,831 px | 29.3% |
| C04 | 5 | 4,567 of 5,663 px | 80.6% |
| C05 | 7 | 12,771 of 14,020 px | 91.1% |
| C06 | 18 | 619 of 619 px | 100% |
| C07 | 2 | 54 of 54 px | 100% |

Interior stamps removed on C04 and C05: 17,338 of 19,683 px. These are summed call masks, so a photo can contribute the same physical pixel from different archived passes.

## Photo inspection

Chromium at 1440 × 900 displayed six source/main/lane crop sheets at 1:1 with mouse clicks and keyboard activation. The comparator made zero off-origin requests. The separate U.S. MAIL close-ups show a partly tinted C04 plate and preserved dark print on the C05 plate. The C06 and C07 retry sheets show recovered lettering with visible texture and tone ghosts left behind. The white backdrop and stroke fringes still have ghosts, the C03 bronze stamps remain, and C10 Colors still refused. No target-gone changes are claimed.

## Additional verification

- The isolated timing repeat covered the same 20 distinct refusal inputs after all other lane jobs finished. It recovered the same 12 request rows across 5 of 8 line-runs and a maximum of 1.7425 s wall time. The parallel combined replay had peaked at 7.4869 s. The observed latency is sensitive to concurrent load.
- The fixed frozen replay also preserved C01, C02, C08, C09 and C10 byte-for-byte on abrun3 against the base helper.
- The catalogue saved comparison used the existing replay with an isolated launcher capped at 512 MiB. The checked-in launcher starts at 1,024 MiB. At both the default local scope and the supplied cohort scope, every changed byte in the final RGB output was part of a red reduction inside the independent saved mask. The six pairs changed 1,334 pixels in total, 557 on the default local scope and 777 with supplied cohort support. They recorded zero preview, native, or alpha writes outside the mask.
- The passing runtime and worker suite totals break down to 727 tests across 52 runtime files and 2,030 tests across 153 worker files.

## G5 native red-print guard

Red-print 1 and 3 passed the existing competition guard. They kept all 4 and 8 protected pixels respectively. On native red-print 2, both the base and fix produced only one passing candidate (LaMa). The existing gate requires at least two. The audited output preserved all 4 protected product pixels, and both variants recorded one preview, one native audit and one native replay with zero outside writes. This reproduces the pre-existing coverage failure at 512 MiB. The fixed worker's measured-removal candidates refused before opaque-ink protection could qualify them.

The specification needs a native control that produces at least two passing candidates at the lane's 512 MiB cap and still contains independently marked red print. Retain the candidate-count and protected-pixel assertions. The C09 refusal control should point to A3. The fixture note for T5-tight should name the measured 996 count.

The pre-mortem caught cases 9 and 12. Retry latency exceeded the threshold with the other local jobs running and passed its isolated repeat. The native catalogue case proved preservation for one delivered candidate and failed its coverage requirement. Held-out paths were not opened. Provider calls and spend were zero.

Numeric results are in `g2ink-replay.json`. Photo artifacts are under `/Users/josenunez/.gimpshop-tools/paid-receipts/g2ink/e0680ef01/visual`. The lane leaves source pins and live smoke qualification to the integrator.
