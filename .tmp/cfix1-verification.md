# Carbon finding 1 verification

## Pre-mortem

- Use pinned catalogue renders to catch default output drift. Count reader calls in the sampling regression so a guard cannot pass by bypassing the changed path.
- Exercise qualifying and insufficient evidence on the stratified grid, then test both sides of the full-frame threshold. Preserve the legitimate full scan for an ambiguous median.
- Keep the measurement offline and read-only. Check input hashes around the matte-aware full pass, and compare legacy removal outputs separately.
- Use exact measurements and named development fixtures. Run a 1440 × 900 Chromium comparison on a private port and terminate the server when finished.
- Bind the results to the source revision and track timing failures separately from digest or pixel differences.

## Revisions

- Base `733b7ff9432d18528209fb382f7ca334befeee56`
- Source `0bb0d46093fe61055d58f4945429391e2460b412`

## Sampler

The focused baseline run reported 23 passed and four failed. A one-pixel shift changed the Carbon fixture from identity to subject-neutral with a neutral point of `[1.0717210519200602, 0.9815326503641596, 0.9467462977157798]` and selected a full scan. The direct tests also reproduced unnecessary resampling and insufficient-evidence admission.

The same run at the source revision passed all 27 tests. The Carbon fixture reports identity on both phases, with legacy and stratified passes respectively. Three direct cases count 204,800 reads each and two full-scan controls count 729,088 each. The full pass rejects 381 eligible pixels and accepts 384. The shifted fixture still measures the white highlight percentile.

## Browser

At 1440 × 900, Chromium ran the production tone functions against both phases and the 4000 × 4000 Studio Neat development pair. The planted fixture reproduced on main and passed with the fix. The first real photo matched against the second yielded the same native RGBA SHA-256 in both versions, `11b1b6c020c2f21ac146a893cb0abd02f255031841617a0c7972d3c35a6ab0fd`. The fit-to-view images looked the same. The browser comparison is a local tone-rendering probe. The Vite server stopped after the run.

## Catalogue defaults

All eight pinned CLI digests matched. All 30 saved-look and 30 role-program digests matched on the ten named E15 development photos over three repeats. The isolated catalogue reruns passed one CLI test in 373.92 s and four E15 tests in 833.94 s, including seeded escalation and browser-only fallback.

The original invocation timed out in all five catalogue tests. The original CLI test, retried alone, stopped in the default-match child process. The successful copies changed only test deadlines and, for CLI children, the process deadline. The assertions, fixtures, and digest references stayed intact. Both temporary copies were removed.

## Static and scoped checks

Typecheck passed on Node 26.12.1. The filtered packing and wire parity check passed 11 tests, with 12 skipped by the filter. The source and script conflict-marker scan and Git diff whitespace check passed.

The marketplace folder plus the Ask and catalogue tone tests initially passed 221 of 226 tests across 21 files. Five brand-mark tests hit deadlines, and the runner reported one worker update timeout. The isolated branch retry passed the learned-set digest and shuffle cases and timed out in the high-resolution template, replacement-logo, and review-construction cases.

The same isolation command on the archived base reproduced all three remaining deadlines. It also timed out in the learned-set digest, which passed in a standalone run on the base. The isolated branch summary was two passed, three timed out, and 33 skipped. The base summary was one passed, four timed out, and 33 skipped.

## Fast landing identity

The landing guard compared 94 routed removal outputs per arm across the retained, historical, and physics banks. It found zero unexpected differences with an empty allow-list in 1,246.64 s. The native Keep witness `v2-native-3` also matched at `d4d899d08851d2b18ec66bfe76d5f2260a201b0dcce3e765096a5a8b54718788`. This replay checks removal identity. The sampler regression and reader counts establish coverage of the changed calculation.

The raw local receipt is `.tmp/cfix1-landing-identity.json` with SHA-256 `fe4ce794cc380302a07441cbecb223769b3650b314abf33651843a948b3f1d7c`.

## Final integration

The lane merged updated `origin/main` at `97b39babb7dcacecd9dcd1670717979f878471e9` in `505fb84c4207cfbeb33b03f110d7a26009a281e7`. The sampler, catalogue, and offline engine paths match the source revision used for the earlier proofs. The merge contains upstream recovery and preload work.

Typecheck passed after the final merge. The four focused files passed 33 tests in 30.61 s. The conflict-marker and diff whitespace scans passed again. Verification used development data and local services with zero paid calls.
