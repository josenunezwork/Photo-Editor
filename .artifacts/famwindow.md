BLOCKED — actual unfiltered Hub search reveals the photo but ProjectHub moves focus to Back; its focus handoff is outside the authorized edits.

## Pre-mortem and outcome

The pre-mortem was recorded in the conversation before implementation or tests. Source baseline `fc309e688` was clean on `cx/famwindowr`; the starting disk check showed 91 GiB free. Both requested implementation items are committed, but the integrated browser requirement is not met.

1. Previously correct photos change: cannot happen through image processing here because no image operator, scanner algorithm, grouping algorithm or stored photo field changes. The matched main/candidate probes assert identical full order, membership and serialized metadata. No photographic pixel-identity claim is made.
2. Offline tests miss the changed step: caught by mounting the real ProjectDetail and grid, then exercising the actual Hub in Chromium. This risk **occurred**: the isolated ProjectDetail tests pass, while the Hub's later focus handoff overrides an unfiltered hit. No saved provider inputs apply to this UI-only change.
3. A guard disables ordinary input: caught by offscreen, filtered, empty-state, late-mount, absent-hit and project-switch tests. The only new search guard skips the flat handler in grouped mode. There is no new image guard and the 52 engine replay cases are not applicable.
4. Protected neighbour pixels change: cannot arise from this path because no pixels or Keep operation are changed. Browser data were generated metadata, not photographic evidence.
5. Bundled ideas obscure a loss: caught by separate Item A and Item B commits and separate failing-first runs. The browser search failure is identified independently from drag continuity.
6. Predictions become pass bars: prevented by gating render counts and identity only. Single-sample timings below are descriptive; none of the card's predicted wall times is a gate.
7. Model judgment fails: cannot arise; no model/provider call or judge runs.
8. Noisy measurements are overinterpreted: prevented by making no speed claim. This run has one matched synthetic sample per arm and size, no 90% interval and no smallest-detectable-difference estimate. Production performance is inconclusive until the integrator's paired experiment.
9. Latency or size limits: no model calls, added provider seconds or packed-worker bytes. The new synchronous work is a store-hit check and a map assignment during a drag; timing samples are below. The production bundle was not built in this lane.
10. Report is lost or misread: prevented by verdict-first committed Markdown and JSON receipts, plus per-item source SHAs. The prior famwindow JSON is preserved under `previousFamwindowReceipt`.
11. Held-out exposure: prevented by tracked-code searches and exact named paths. No fixture/photo folder was listed, globbed, walked or opened; rules 11b–11d were followed. No held-out input influenced code or numbers.
12. Green tests never reach changed code: caught by `FAMWINDOW_STORE_REVEALS 1`, `FAMWINDOW_BUFFERED_APPLIES 1`, and 84/258 window-selection calls. Removing progress buffering deliberately made j1 fail on `source.isConnected`; restoration precedes the final green run.
13. Lane outgrows its budget: both bounded items are committed. Work stops at the demonstrated out-of-scope Hub handoff instead of expanding into it.
14. Port collision: prevented by binding an ephemeral port before starting private Vite with `--strictPort`. One Chromium script ran through the browser slot; Vite and Chromium stopped in `finally`.
15. Paid receipts lost: cannot arise; no paid calls or provider artifacts.
16. Opt-in gains presented as defaults: prevented by labeling the matched jsdom harness and testing the actual desktop Hub. No Ask/image-engine or production speed improvement is claimed.
17. Landing type errors: caught by both `npm run typecheck` and `npm run typecheck:scripts`, exit 0. Callback-assigned nullable test variables use explicit nullable assertions.
18. Photo artifacts committed: prevented by retaining all screenshots under ignored `.tmp/famwindowr/`; only numeric/text receipts are committed.
19. Saved-Look digest drift: caught by `methodLocalCatalog.test.ts`, 15/15. No digest was changed.
20. Fixture-enumerating tests: not run. `projectMethodShare` and `methodLocalCapabilityParity` remain integrator-only and are not affected by the UI path changed here.
21. Unintended weekly-authority spend: cannot arise; the explicit $0 brief governs, and no live engine result path changed.
22. Repository-walking lint/gate: not run; integrator-owned.

Additional outcomes: the initial j2 fixture attempted to drag an offscreen loose tile and failed in setup; revealing that tile before drag repaired the fixture. The actual j1 baseline and mutation both failed on a disconnected source node. Chromium emitted `dragstart` but never the intercepted payload needed to hold and drop across a regroup; that attempt is not a browser pass.

## Commits and changed path

Kept inherited commits `bae85de89`, `1a3de48bd`, `7e47764df` and receipt `fc309e688`.

- `d30a28881` — Item A. `ProjectProductFamiliesGrid.tsx:141` reads the store hit; `:392` consumes each projected hit once and uses the existing pending reveal/focus guard. The external `onRevealChange` prop is removed. `ProductFamilyReveal` is internal to the grid; its orphaned export is removed from `productFamilyWindow.ts`.
- `d30a28881` — `ProjectDetail.tsx:807` adds only the comment and grouped-mode return inside `scrollToHit`. Its clear, frame scheduling, flat query/scroll/reveal code and eslint-disable remain byte-identical. No fallback ref/prop edit was needed.
- `d30a28881` — new `ProjectDetail.familyWindow.test.tsx:116` covers h1–h5 (seven parameterized cases); `ProjectProductFamiliesGrid.test.tsx:814` covers hit deduplication and projection arrival.
- `fb2bd2ea2` — Item B. `ProjectProductFamiliesGrid.tsx:172` owns drag refs/listeners/flush; `:239` buffers progress and final maps while the drag lasts. Abort/photos changes discard pending maps; project changes/unmount remove listeners. The existing context-menu MutationObserver and re-dispatch are unchanged.
- `fb2bd2ea2` — `ProjectProductFamiliesGrid.test.tsx:948` adds j1–j5 (seven parameterized cases): source identity, one drop/inverse Undo, zero batch/passive writes, missing dragend fallbacks and stale-buffer invalidation.

Decisions: grouped search hits are revealed by the grid from the store; onRevealChange removed. The pending reveal path still refuses to steal focus once focus has moved.

Scan regroups are deferred during a family drag. Photo-prop updates are not frozen; only scan maps wait for drag completion or the zero-button pointer fallback.

## Verification

Node **26.12.1** was used; Node 24.20.0 was not present at the standard Homebrew path checked. Both typechecks exit 0. No eslint-disable comment was removed.

Failing first on `fc309e688`: Item A **7 failed / 7**. Item B initially **6 failed, 1 passed, 23 skipped**; j2's setup failure is distinguished above from j1's actual remount failure. Progress-buffer mutation: **1 failed, 29 skipped**, exit 1, then restored.

The final test command ran through `~/.gimpshop-tools/scheduler/slot run --class test --`:

```text
npx vitest run src/ui/projects/families-lazy/ProjectProductFamiliesGrid.test.tsx src/ui/projects/families-lazy/productFamilyWindow.test.ts src/ui/projects/families-lazy/projectFamilyScan.test.tsx src/ui/projects/ProjectDetail.familyWindow.test.tsx src/ui/projects/ProjectDetail.gridWindow.test.tsx src/lib/automation/generalImage/methodLocalCatalog.test.ts

✓ productFamilyWindow.test.ts (9 tests)
✓ methodLocalCatalog.test.ts (15 tests)
✓ projectFamilyScan.test.tsx (1 test)
✓ ProjectDetail.familyWindow.test.tsx (7 tests)
✓ ProjectProductFamiliesGrid.test.tsx (30 tests)
✓ ProjectDetail.gridWindow.test.tsx (17 tests)
Test Files  6 passed (6)
     Tests  79 passed (79)
  Duration  6.52s
```

The original nine grid test bodies, the scan test and the flat-grid test file remain unchanged. Neither source edit touches the paid engine, spending, consent, delivery or Keep path; those entire folders were not run.

Matched jsdom probe: main source `31172dee6128734edfc1d1728a504facd535b973` was copied by exact git path into ignored scratch space and run against the same helpers and generated metadata as candidate `fb2bd2ea2`, in the same session. The scanner/grouping helpers have no main/candidate diff. All four probe cases passed; full membership/order and serialized metadata matched, and passive writes were zero.

| One synthetic sample | Main 300 | Candidate 300 | Main 1000 | Candidate 1000 |
| --- | ---: | ---: | ---: | ---: |
| Progress callbacks | 38 | 38 | 125 | 125 |
| Maximum tiles after updates | 300 | 25 | 1000 | 25 |
| Bootstrap tiles | 300 | 96 | 1000 | 96 |
| Tile renders during scan | 11400 | 950 | 125000 | 3125 |
| Focus tile renders | 300 | 25 | 1000 | 25 |
| Update total, ms | 2008.29 | 224.13 | 20567.78 | 802.47 |
| Median update, ms | 54.80 | 5.53 | 162.21 | 6.24 |
| Focus transition, ms | 65.67 | 6.96 | 174.54 | 5.18 |

These are synthetic render-work receipts, not paired production-browser timings or a speed claim. No interval was calculated from one sample. Under the corrected brief, the integrator owns production builds, at least five alternating pairs at each size, long-task and key latency measures, and 90% paired-difference intervals; overlapping intervals must be reported as **inconclusive**.

## Real browser result and exact blocker

One private Vite, port 62011, headless Chromium script; **1440 × 900 and 1280 × 720**, real mouse/keyboard activation through the actual `ProjectHub` and `ProjectDetail`. Generated metadata only; thumbnails displayed placeholders, so there is no real-photo quality claim. Browser scanner callbacks were controlled rather than an actual image-decode workload.

At **both sizes**:

- Unfiltered Hub search for offscreen `Product 999`: tile mounted and visible, but **focus ended on Back to all projects**.
- Active `Product 0` title filter: filter cleared, `Product 999` mounted and focused.
- Empty-state `no such photo` title filter: filter cleared, `Product 999` mounted and focused.
- Zero page errors, zero external requests, zero search writes.
- Native drag: `dragstart = 1`, intercepted payload absent, source removals 0, override writes 0. **Drag not exercised across regroup/drop**; j1–j3 are the available continuity proof, not browser success.

The code contradicts the corrected brief's assumption that the grid alone can own the final focus: `src/ui/hub/ProjectHub.tsx:415–435` still schedules `back.focus({ preventScroll: true })` for document hits as well as project results. Fix the document-result handoff there so it does not supersede the grid-owned photo focus (preserving project-result navigation and flat-mode behavior), then test actual Hub activation without filters and rerun the desktop browser check. This needs an extra authorized edit outside the ProjectDetail 807–810 guard and the grid path; neither the pre-approved fallback nor changing pendingReveal's focus-protection rule repairs that parent handoff correctly.

No spec file was edited outside the worktree. The external corrected brief's unfiltered browser-focus requirement remains unmet; no tests were weakened to conceal it. Native drag payload interception also remains unqualified. No lint, pins, build, gate, full suite, production timing or paid run was performed. All started processes are stopped; no push occurred.

Raw current numeric receipts, source hashes and the previous famwindow receipt are in `.artifacts/famwindow.json`. Local logs and generated screenshots remain under ignored `.tmp/famwindowr/`; the one browser script is named in the JSON. The prior lane report was read from `/Users/josenunez/.gimpshop-tools/scheduler/out/famwindow.last-message.md`.

Co-Authored-By: Codex <noreply@openai.com>
