BLOCKED by the production read-count gate, one scroll p95 sample, and a pre-existing Undo All fixture failure.

## Pre-mortem

[Recorded before changing or running the lane](pre-mortem.md). Production startup succeeded after merging main. A first agentic replay snapshot and a first candidate scroll snapshot captured in-flight IndexedDB requests. The corrected harness recorded settled reads and reran comparable arms. An initial paired run also needed the project's Back to all projects control when switching replay sizes. The valid runs then exposed more intermediate scroll reads, a 25.1 ms narrow-viewport p95, and a test fixture predating the coordinator provider dependency.

## Source and decisions

- Baseline main `40a5d0f31`, merged in `3bab335ba`. Failing-first checkpoint `69620902a`. Candidate `e10374a6d`. The Review source and its existing test are the only product/test files changed.
- The corrected card and judge's file guards govern the change. The lane implemented just the prepared/pending body boundary and left geometric windowing outside scope.
- Focused cards and cards with a current message, refusal, or accepted Keep/Undo operation retain their bodies. An unpinned card's local Detail choice and open notes remount on return, with the section comparison choice retained. That follows the planned component lifetime.
- All shells, the full selection and footer state survive the viewport change. The candidate read loader keeps its serial near-or-focused admission and release behavior. Its added lifetime check skips comparison preparation after Review is unmounted.
- The paired benchmark uses the standalone production build, the default desktop Projects → Review route and the same persisted 300- and 1,000-row records in both arms. Main's two production modes already passed the replay startup precondition. A paid or planner comparison has no place in this UI-only change.

## Browser measurements

Three alternating pairs per viewport. Times in ms. A 0 opening-task value means PerformanceObserver reported no task of at least 50 ms. Retained candidate-store counts include background native raster work and comparison reads. The raw receipt records candidate keys and timestamps; the browser probe does not attribute each request to a caller.

| Viewport | Pair | 300 comparisons, main → candidate | 300 reads, main → candidate | 1,000 warm opening longest task, main → candidate | 1,000 scroll p95, main → candidate | 1,000 scroll reads, main → candidate |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 1440 × 900 | 1 | 625.9 → 521.3 | 17 → 17 | 155 → 0 | 25.0 → 24.9 | 32 → 37 |
| 1440 × 900 | 2 | 609.7 → 514.1 | 17 → 17 | 156 → 0 | 25.0 → 25.0 | 31 → 41 |
| 1440 × 900 | 3 | 635.5 → 514.4 | 17 → 17 | 157 → 0 | 25.0 → 25.0 | 31 → 41 |
| 1280 × 720 | 1 | 492.1 → 410.3 | 14 → 14 | 157 → 0 | 25.0 → 25.0 | 32 → 37 |
| 1280 × 720 | 2 | 497.7 → 403.2 | 14 → 14 | 155 → 0 | 17.0 → 25.1 | 33 → 38 |
| 1280 × 720 | 3 | 483.2 → 403.2 | 14 → 14 | 159 → 0 | 17.7 → 25.0 | 32 → 37 |

300-row comparison medians were **625.9 → 514.4** and **492.1 → 403.2**. Cold 1,000-row opening maxima were 99–106 ms on main and no recorded long task on the candidate. 1,000-row warm opening reads were 21 → 21/17/17 at 1440 × 900 and 14 → 14 in all pairs at 1280 × 720. All 12 arms kept the complete projected membership and rendered complete visible comparisons. There were zero page errors, console errors, missing settled candidate records, or external requests. The 300-row projection used 54 validated candidate records; the 1,000-row projection used 199.

The candidate made 5–10 more candidate-store reads during each paced scroll. The 1440 × 900 first pair ended with the same 12 visible prepared IDs and one additional repeated request in each arm. The candidate served five more unique ordinals along the way. The measurements fail the read budget regardless of their effect on visible completeness. The screenshots inspected locally at both sizes showed the same paired photo contents and controls, with a 26 px difference in the sampled scroll position. Raw intervals, task timings, ordered read keys and scratch screenshot paths are in [production-pairs.json](production-pairs.json).

## Focused checks

- Failing-first on main source: `1 failed file, 7 failed, 3 passed, 116 skipped`. The scale tick called the real comparison component 25,000 times. The pending-body, offscreen Keep, height, stale-read and local-view lifetime checks also exposed the eager path.
- The candidate Review file passed **127/127**. The 1,000 prepared shells kept exact node identities, with 24 admitted bodies and 24 native-loader calls in the controlled tick. Real comparison invocations met the 60-call bound. The pending case changed actual job progress with 20 admitted shells. The zero-write case exercised ten visibility transitions and twenty resize callbacks. It saw zero Keep, Undo, publication, storage or IndexedDB writes. The independently mocked real comparison delegates covered actual preparation and generated canvas roles.
- Publication mutation: restrict the final Keep All dispatch to visible ordinals, run the full-set case alone, and observe `[[0]]` instead of `[[0, 2]]`. The exact original source was restored and the same test passed. The full focused Review file passed after restoration. The held, refused, kept and check rows in that test continue to participate in full-set Review accounting.
- Both typechecks exited 0 on Node 24.20.0. The catalogue digest passed **15/15**; no saved-Look re-pin was needed.
- Undo All collected **7 cases, 7 failed**, on untouched main source in isolation and on the candidate. `useProjectMethodRunControls` requires an AutomationJobCoordinator provider, which `ProjectMethodReview.undoAll.test.tsx` does not supply. The fixture needs the same `useAutomationJobCoordinator` test mock as `ProjectMethodReview.test.tsx`, or the real provider wrapper with an inert coordinator. This file is outside the corrected card's file list. The failure occurs before the assertions. No production provider requirement was weakened.

## Real 43-photo Keep, Undo and export

Each arm loaded a separate local clone of the same unseeded 43-photo mailbox job. Both reports contain the same 29 prepared IDs and 14 held records. A real mouse opened the same linked photo in the editor. In Review, J and K selected the same cards, four Tab presses reached Keep, and Escape returned Inspector focus to the opening card. Two earlier browser attempts stopped before Keep while resolving the project tile and the linked editor's Back control.

The visibility-only window made **0 IndexedDB writes** and preserved 43/43 document references and original file digests. Each arm kept ordinal 13 with one explicit click and one `Keep Method Result` History command. It then undid the same command and restored the exact canonical editor document content, revision, 1,000 × 1,000 composite and persisted original raster. The restored original also read back identically after a page reload. The command moved to Redo as expected. The other 42 document references and file digests stayed identical through all checkpoints. The 17 Keep writes and 7 subsequent writes were scoped to the selected job, ordinal, thumbnail, project row, or the two snapshots allocated by that action. Neither arm recorded an extra accepted ID, out-of-target document change, or different native/restore pixel sample.

Export Kept contained the same one selected photo with the same filename, dimensions and **50,460-byte JPEG** in both arms. The button disappeared after Undo. Main and candidate each had zero external requests and page errors. The cohort supplies the publication-equivalence proof at its actual dimensions. It does not supply an image-algorithm or 12 MP quality benchmark. [Hash and write receipt](real-43-photo.json)

## Runtime and worker suites

The required full folder run exited 0 on Node 24.20.0. Vitest reported **212 files passed, 1 skipped** and **2,911 tests passed, 6 skipped** in 79.12 s. Runtime accounted for 55 files, 828 passed and 5 skipped. Worker accounted for 157 passing files and one skipped file, with 2,083 passed and one skipped test. This includes the Keep-adjacent policy coverage.

## Production landing check and handoff

`npm run build` exited 0 with standalone Node 24.20.0. `npx vite-node scripts/check-chunk-evaluation.ts` exited 0 after **506 fresh-page import orders** in 53.75 s. The landing build embeds its current Git SHA. Its source tree was byte-identical to candidate `e10374a6d`; the timing and landing manifests are separate build receipts.

The browser proof used terminal jobs. Pause/Resume, offscreen Show result and pending progress were exercised by the Review tests. Live provider calls, mobile, and 12 MP image-quality qualification were outside this desktop UI card. The integrator-only checks remain outside this lane. No held-out directory was listed or opened. Provider spend was $0. All lane-launched servers and browsers exited. Only code, tests and numeric/text receipts are committed.
