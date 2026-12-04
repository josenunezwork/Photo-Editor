READY 1d21c9717cef96200ad185d30dc7befc40729394

## Pre-mortem and outcome

Recorded before the focus implementation in the conversation; expanded here against each programme risk. This is a Hub focus change, with no engine or photographic-output change. Start: clean `cx/famwindowr2`, 94 GiB available; merge `8239d744c` incorporates main `9fb0ebd5c`.

1. Previously correct output changes: cannot happen through pixels here; only an already-focused matching grouped search photo skips Back. Caught for other navigation by real-Hub project-result and flat-mode controls, plus all inherited window tests.
2. Offline proof misses the changed step: caught by real ProjectHub + ProjectDetail activation, draining three animation frames, and actual mouse/keyboard in Chromium. No saved provider inputs apply. This was the prior lane's actual failure and the new regression reproduces it.
3. A guard disables ordinary input: caught by unfiltered, filtered, empty-state, late-mount, project-result and flat-mode cases. The guard preserves existing focus; it cannot disable reveal, selection or navigation. Engine replay counts do not apply.
4. Adversarial neighbour pixels change: cannot happen; no image algorithm, preview, document publication or Keep code changes.
5. Bundled ideas hide losses: cannot happen in this continuation; one six-line focus handoff, separate from inherited reveal/drag commits. Timings compare the inherited windowing change too and are not attributed to these six lines.
6. Predicted numbers become pass bars: prevented by using regression assertions and paired differences, never the card's estimates.
7. Model judgment fails: cannot happen; no model/provider/judge call.
8. Noisy measurements are overclaimed: caught by alternating five pairs, raw receipts and paired 90% intervals. An interval spanning zero is inconclusive. Shared-machine load and Event Timing censoring are disclosed.
9. Added latency or size limit: no provider seconds, new asynchronous operation, packed-worker bytes or dependency. The added work is one active-element read and, only for a matching document hit, one attribute read and three ancestor queries in an existing animation frame; wall-time improvement is not claimed for it.
10. Verdict or report is lost: caught by verdict-first committed Markdown/JSON, exact source SHAs and retained local logs.
11. Held-out exposure (including 11b–11d): prevented by explicit source paths and `git grep`; no photo/fixture directory is enumerated or opened. Browser inputs are generated metadata/JPEGs.
12. A green guard never reaches changed code: caught by two actual Hub activations, each logging one matching grouped-ancestor check inside `focusResultDetail`; reveal counters and buffered-shape apply counters are positive. Four regression cases failed before the fix.
13. Scope exceeds the lane: one focus item is committed before timing; source scope remains Hub and its new test only. The named production-timing task is treated as overriding the older integrator-only timing split.
14. Ports collide: prevented by ephemeral free-port allocation and `--strictPort`; started servers and Chromium are closed in `finally`.
15. Paid receipts are lost: cannot happen; zero paid calls and $0 spent.
16. An opt-in route is mislabeled: prevented by measuring the ordinary production Projects route. Grouped view is explicitly selected as required; no Ask/catalogue-engine speed claim follows.
17. Landing type errors: caught by `npm run typecheck` and `npm run typecheck:scripts`, both exit 0 on Node 26.12.1. Node 24 was absent at the checked Homebrew path.
18. Photo artifacts are committed: prevented by placing all screenshots/generated images under ignored `.tmp/famwindowr2`; committed receipts contain text/numbers only.
19. Saved-Look capability pin drift: caught by `methodLocalCatalog.test.ts`, 15/15; no digest is changed.
20. Tests enumerate photo folders: prevented by explicit test-file selection; `projectMethodShare` and `methodLocalCapabilityParity` are not run and remain integrator-only.
21. Weekly authority accidentally enables spend: cannot happen; this specific brief is $0 and only local UI/build/test work is performed.
22. Lint/gate enumerate fixture folders: prevented by not running lint, pins, gate or their repository walkers.

Observed issues: the initial mouse fixture used click, while Hub activates on mousedown; the fixture was corrected before the recorded four-failure baseline. The baseline archive initially named an absent tsconfig.node.json, so archive creation was rerun without that nonexistent path before the build. Neither issue changes product code. Native dragstart fires but the automated drag payload remains unavailable; do not interpret that as a browser drag pass.

The initial agentic production attempt hit a baseline module-initialization error before a timing sample. Both ordinary standalone smoke runs succeeded with 300 real thumbnail decodes and no console/page/network errors. The standalone mode is the corrected brief's normal production build; agentic diagnostics are retained separately and the smoke samples are excluded from the paired result.

## Changed path and commits

- `8239d744c` merges `origin/main` as it stood at `9fb0ebd5c070e0f16f54e8732e77e2bfd12dec12` before implementation. Later origin/main activity is not substituted into this paired comparison.
- `1d21c9717cef96200ad185d30dc7befc40729394` fixes the handoff in `src/ui/hub/ProjectHub.tsx:430`. If the requested photo already owns focus in the requested project's grouped grid, the delayed Hub callback preserves it; otherwise the previous Back handoff runs unchanged.
- `src/ui/hub/ProjectHub.familyWindow.test.tsx:122` activates actual Hub search with mousedown or Enter and drains three frames. Seven cases cover unfiltered mouse/keyboard activation, active/empty filters, project-result navigation, flat mode and lazy grouped mounting.

The brief's `src/ui/projects/ProjectHub.tsx` path does not exist; the actual authorized Hub module is `src/ui/hub/ProjectHub.tsx`. No ProjectDetail or family-grid source was changed in this continuation. Inherited commits `bae85de89`, `1a3de48bd`, `7e47764df`, `d30a28881`, and `fb2bd2ea2` remain in ancestry.

## Verification

Both `npm run typecheck` and `npm run typecheck:scripts` exit 0 on Node 26.12.1. The Homebrew Node 24 path checked is unavailable. Commands run through the shared test limiter.

Failing-first on merged baseline `8239d744c`: **4 failed, 3 passed (7)**, 2.86 s. The four failures all show the actual Hub overriding the photo focus with Back; the mouse fixture had already been corrected to use mousedown.

Final test command:

```text
npx vitest run src/ui/hub/ProjectHub.familyWindow.test.tsx src/ui/hub/ProjectHub.search.test.tsx src/ui/projects/families-lazy/ProjectProductFamiliesGrid.test.tsx src/ui/projects/families-lazy/productFamilyWindow.test.ts src/ui/projects/families-lazy/projectFamilyScan.test.tsx src/ui/projects/ProjectDetail.familyWindow.test.tsx src/ui/projects/ProjectDetail.gridWindow.test.tsx src/lib/automation/generalImage/methodLocalCatalog.test.ts

Test Files  8 passed (8)
     Tests  105 passed (105)
  Duration  7.07s
```

Per-file counts: Hub family focus 7; existing Hub search 19; family grid 30; family geometry 9; scan 1; grouped ProjectDetail 7; flat ProjectDetail 17; method catalog 15. Every required inherited test is green. No test or eslint-disable comment was removed.

Execution evidence: the two real Hub activation cases each report `FAMWINDOW_HUB_REVEALS 1 FAMWINDOW_HUB_FOCUS_HANDOFFS 1`; the latter counts the matching tile's ancestor query inside `focusResultDetail`. Inherited tests report `FAMWINDOW_STORE_REVEALS 1` and `FAMWINDOW_BUFFERED_APPLIES 1`. The continuation does not change a consent, spending, recipient, credential, document-publication or stored-data guard, so a destructive guard mutation is not required.

The current generated-metadata render tests keep at most 25 tiles after updates, 25 focus renders, and 950/3125 scan renders at 300/1000 photos with 38/125 updates. They retain their order/membership and no-passive-write assertions. Bootstrap is still 96 tiles before geometry, as disclosed by the previous receipt. The previous same-session main/candidate jsdom comparison is preserved in the JSON, not presented as a new timing run.

## Browser findings

One private dev server on free port 63716; real Hub and ProjectDetail, headless Chromium, generated metadata. At **1440 × 900 and 1280 × 720**, all six search cases (unfiltered, active title filter and empty filter result) reveal and focus `ref-999`, clear the filter and make zero family writes. Zero page errors and zero external requests. The screenshot visibly shows focus on the target. The development fixture has placeholder thumbnails; it establishes focus/layout only, not image quality.

Native dragstart fires once at each size, but Chromium supplies no intercepted payload, so holding the native drag across regroup/drop remains **not exercised**. There are zero observed source removals and zero overrides in those attempts; that is not a drag pass. The inherited j1–j3 deterministic source-identity/drop/Undo/fallback tests pass.

## Paired production measurements

All durations below are **milliseconds**. Five alternating A/B pairs per size, plus five paired cold opens at 1000 photos: **30 runs completed**, 20 actual scans and 10 cold opens. Each scan decoded exactly its 300/1000 unique generated 400 × 300 JPEG thumbnails. Every run used a fresh page/context and the actual production scanner. **Zero console/page errors and zero external requests** in the standalone run.

| Photos | Measure | Main median | Candidate median | Paired difference, 90% interval | Interpretation |
| ---: | --- | ---: | ---: | --- | --- |
| 300 | Scan wall time | 2,674.6 | 1,182.4 | [-1,568.1, -1,426.7] | candidate lower |
| 300 | Long-task overlap | 0 | 0 | [0, 0] | inconclusive |
| 300 | ArrowRight median | 24 | <16 | [-24, -8] | candidate lower |
| 300 | ArrowRight p95 | 24 | 16 | [-24, -8] | candidate lower |
| 1000 | Scan wall time | 23,646.7 | 5,651.8 | [-18,464.1, -17,907.5] | candidate lower |
| 1000 | Long-task overlap | 13,960 | 259 | [-13,943, -13,601] | candidate lower |
| 1000 | ArrowRight median | 80 | <16 | [-80, -64] | candidate lower |
| 1000 | ArrowRight p95 | 104 | 16 | [-128, -80] | candidate lower |
| 1000 | Cold grouped open | 607.3 | 118.8 | [-489.6, -483.7] | candidate lower |

Differences are **candidate minus main**. The interval uses the exact percentile bootstrap of the paired median (all 5^5 resamples); any interval spanning zero is **inconclusive**. This is a small, generated-input sample, not a release-wide speed claim.

Arrow measures use 30 real keydowns **after the scan** in each run. Event Timing omits durations below 16 ms; omitted events are bounded in [0,16), not assigned zero, and their uncertainty is included in the paired interval. Cold open measures the card-click event to the first tile commit plus two animation-frame turns, a paint proxy rather than a browser presentation timestamp. Long-task totals clip every >50 ms task to its overlap with the scan interval; raw entries and the original start-in-interval totals are retained.

The machine was shared, not certified idle: the one-minute load average ranged from 3.31 to 8.33 on 18 logical CPUs. The task forbids the gate walker, so `gate --check-jobs` was not run. These are local standalone production measurements under that observed load; a strictly quiet-machine release qualification remains integrator-owned. All four production builds (main/candidate, agentic/standalone) completed through the build limiter; standalone Vite reported 42.02 s main and 42.30 s candidate. Build time is not a performance claim.

These are generated-input measurements of the normal **standalone Projects → By Product** UI. They are not measurements of Ask, the catalogue engine, real-photo quality, or the default flat grid, and no speed gain is attributed to the six-line focus correction. Main/candidate include the inherited family-windowing changes. No card prediction is a pass bar.

The direct continuation task requests this paired measurement; it supersedes the older corrected file's integrator-only assignment and the general no-build lane boilerplate for these isolated builds. Both source snapshots remain inside the assigned worktree. Main's source was exported by explicit `src`, `scripts` and configuration paths, without enumerating the photo fixtures; dependencies were copied, not symlinked. Public build assets were read from the same worktree. The exported baseline has no separate .git directory, so its embedded build label inherits the enclosing checkout; the explicit source SHA and seven verified source/configuration hashes in the receipt identify the measured baseline, not that UI label.

## Other findings, decisions and remaining limits

**Separate baseline failure, left outside this focus-only scope:** the agentic production artifact reaches the app error boundary on both main and candidate, before a valid timing sample. Both report `ReferenceError: Cannot access 'Qs' before initialization` in `agent-lazy/agent-image-task-QWwTLXXO.js:2:49760`. That emitted chunk is byte-identical in both arms (SHA-256 `41df3afd4299bdc8fdccf7d51e44dc4968a99a02f6884ace95fe14c3e9a35d9d`). The failure was reproduced on main before comparing the candidate; ordinary standalone production passed all 30 runs.

The failing function maps to `src/lib/automation/generalImage/operationRegistry.ts:31`: `toneParameter()` eagerly reads `CREATIVE_ASSIGNMENT_CP2_FIELD_RANGES_V1`, imported from `assignmentValidation.ts` and initialized there at line 123. `GENERAL_IMAGE_LOCAL_SKILL_VARIANTS` calls it during module initialization. The integrator needs to remove that eager module/chunk initialization cycle (for example, make the field-range data an acyclic shared dependency), then qualify agentic production startup before claiming that artifact works. No engine, registry or chunk-policy edit is authorized here, and those files are unchanged from the baseline. Both failed agentic smoke arms had zero external requests; no model call was attempted.

Decisions: preserve the grid's completed photo-focus handoff only when the active photo, requested hit and requested project all match. Project results, flat mode and destinations which have not already focused the grouped photo retain the existing Back behavior.

Inherited decisions remain: grouped search hits are revealed by the grid from the store; `onRevealChange` is removed. Scan regroups are deferred during a family drag.

No ADR, CHANGELOG, PLAN, docs index or pin was changed. No spec file requires a source-contract repair for the focus change; the external corrected brief's older timing ownership and outdated Hub path were interpreted using this task's newer instructions rather than edited outside the worktree. `projectMethodShare.test.ts` and `methodLocalCapabilityParity.test.ts` remain integrator-only because their loaders enumerate fixture directories; this focus path does not change their behavior.

No lint, pins, gate, whole suite, paid engine run, provider call or photographic-output evaluation was performed. The full generalImage runtime/worker suites are not required by this UI-only diff. The production builds are measurement artifacts, not a bundle-budget or landing-gate qualification. All started Vite/preview/Chromium processes are stopped. No push occurred and no other checkout was edited.

Raw numeric data and inherited history are in `.artifacts/famwindow.json`. Logs, generated screenshots and build artifacts are under ignored `.tmp/famwindowr2/`. The one browser script (functional and production modes) is `/private/tmp/claude-501/-Users-josenunez--claude-spares-spare-HM34va/9338108a-b2be-4bf6-b52f-720f3f41bf21/scratchpad/cx-famwindowr2/check.cjs`.

Co-Authored-By: Codex <noreply@openai.com>
