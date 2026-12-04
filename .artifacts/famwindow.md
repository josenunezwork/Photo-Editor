BLOCKED — grouped Hub search requires a ProjectDetail guard amendment; native drag continuity during scan regroup remains unqualified.

## Pre-mortem and outcome

Recorded before implementation in the lane conversation. This is a partial implementation receipt, not landing approval.

1. Changes previously correct photos: prevented at the model boundary. Grouping, scanner, thumbnail component, source refs and image operations remain unchanged. Synthetic full-order and metadata identity assertions pass. Real-photo appearance is not qualified.
2. Offline replay misses the changed step: the mounted React grid runs the changed layout/window functions. The final probes count 84/258 calls to `selectProductFamilyRows`; there is no planner/model step here.
3. Guard disables ordinary inputs: no image guard added. Unmeasured views bootstrap at 96 tiles; tests cover 0/1/96/97/1000, and measured views render visible plus pinned rows. These are synthetic tests, not the engine's 52-case bank.
4. Product pixels damaged: no pixel/Keep path changed and synthetic photo records remain identical. No real photo-derived bytes or native Keep output was inspected; zero image damage is not established by a visual comparison.
5. Bundled ideas hide a loss: one item only, grouped-row windowing and its required interaction continuity. No engine or export change.
6. Predictions treated as facts: the historical thresholds are distinguished from actual samples below. Timing drift occurred, and no production speedup or confidence interval is claimed.
7. Model judgment fails: cannot arise in this lane; no model judge or paid run.
8. Noisy measurement: occurred. Same final test geometry, but host contention and test instrumentation make successive timings vary. Raw batch samples are preserved in JSON; a stable paired browser result remains outstanding.
9. Latency/size limit: no new provider latency or packed worker bytes. Only mounted tile render work changes. Full grouping and all family landmarks still scale with project size.
10. Lost/misread report: verdict first; explicit source commits and this numeric receipt. This branch is not READY.
11. Held-out exposure: no fixture/photo folder was enumerated, no held-out data was opened. Browser work used generated metadata and placeholder tiles, not a photo bank.
12. Green guard never executes changed code: final render probes execute the window selector 84/258 times. Deliberate family writes injected into `readWindow` fail the no-write assertion; passing a mounted subset to range selection fails the full-list assertion. Both mutations were removed and the final 48 tests pass.
13. Oversized lane: scope was held to the assigned row-window card. The unresolved source guard and native drag regroup qualification prevent a completed card; no adjacent item was attempted.
14. Browser collision: a free port was allocated. The shared browser invocation remained queued and was terminated; the expressly authorized direct headless fallback completed and stopped Chromium and Vite.
15–22. No paid calls/receipts or image commits; no saved-Look implementation changes. `methodLocalCatalog` passes 15/15. Both typechecks pass. Forbidden fixture-enumerating suites, lint:imports, pins and gate were not run.

## Source and decisions

Baseline: `597b5afd5dff24df9fd5964ffbc9a630570c1618`, already after expnames. Candidate source: `7e47764df`.

- `bae85de89`: failing-first render-count and End/Home tests. Baseline existing grid 9/9 plus scanner 1/1 passed; new cases then failed 3/3 as expected.
- `1a3de48bd`: pure wrapped-row layout, selection/pins, fallback and reveal math.
- `7e47764df`: measured family-body windowing, bounded rendering, focus/menu/drag/drop pins, reveal registration, arrows/Home/End, finding reveal, and interaction tests. The original nine test bodies and scanner test are unchanged.

`ProjectProductFamiliesGrid.tsx` owns layout/window state near 251, the reveal path near 351, and positioned tile rendering near 869. `productFamilyWindow.ts` owns the pure model. The grid test appends the replay/interaction coverage under `describe('famwindow')`.

**Decisions:** Keep every family landmark and the complete projection; only invoke tile rendering for selected wrapped rows. Tiles are keyed siblings within each family, rather than children of row wrappers, to preserve their DOM nodes when wrapping changes.

**Conflict with the plan:** 1024 px fits five 168 px tiles with 8 px gaps, not six; six require 1048 px. The probe retained the stated 1024 px geometry and tested the actual column boundary rather than changing tile size to obtain six.

**Guard conflict, unchanged:** the allowed ProjectDetail search-effect body cannot declare the required component-level ref or supply `onRevealChange` at the JSX invocation. An asynchronous request for those two minimal additions received no amendment during this run. No ProjectDetail line was changed and no global event/DOM workaround was introduced.

## Measured checks

Node `v26.12.1` (not the requested Node 24.20.0). `npm run typecheck` and `npm run typecheck:scripts`: exit 0.

Final slot-limited command:

```
npx vitest run src/ui/projects/families-lazy/ProjectProductFamiliesGrid.test.tsx src/ui/projects/families-lazy/productFamilyWindow.test.ts src/ui/projects/families-lazy/projectFamilyScan.test.tsx src/lib/automation/generalImage/methodLocalCatalog.test.ts
```

4 files passed; 48 tests passed: grid 23, pure geometry 9, scan 1, catalog 15. Duration 7.16 s. `git diff --check` passed.

| Sample | 300 baseline | 300 candidate | 1000 baseline | 1000 candidate |
| --- | ---: | ---: | ---: | ---: |
| Mounted tiles | 300 | 25 | 1000 | 25 |
| Batch callbacks | 38 | 38 | 125 | 125 |
| Tile renders across callbacks | 11400 | 950 | 125000 | 3125 |
| Batch sum, ms | 1789.89 | 456.70 | 21763.34 | 1588.87 |
| Median batch, ms | 46.67 | 11.71 | 172.56 | 12.02 |
| Focus, ms | 51.92 | 9.55 | 205.75 | 11.32 |
| Focus tile renders | 300 | 25 | 1000 | 25 |

Candidate bootstrap maximum: 96, separately counted. Final candidate meets the numerical ceilings in this single run; earlier candidate runs did not consistently do so. Baseline 1000 timings and both baseline focus samples exceed the historical envelope. This is a reconstructed synthetic probe, not the original pmscale experiment, and is not a statistical speedup qualification. The probe lacks the specified sticky/floating inset geometry; browser checks exercised a sticky header separately.

Browser: one private headless Chromium script, real mouse clicks and keyboard input, at 1440×900 and 1280×720. End, Home, Shift+End selecting all 1000, square-mode change and reveal-last passed; 26/20 tiles mounted at the final positions, 2 family landmarks retained, 0 page errors and 0 external requests. Screenshots were inspected and remain in ignored `.tmp/famwindow/`; they show placeholder tiles, not real product photos. Vite and Chromium stopped. No Hub search, real-image detail or native-drag regroup proof was obtained in this browser run.

## Preservation and remaining work

Passive synthetic scan/focus/scroll: 0 family writes. Drag to an offscreen family: 1 expected override plus 1 inverse Undo call, no batch write; input photo JSON unchanged. Full synthetic order/membership assertions pass, including Not grouped and finding jump. New acceptance decisions, provider calls, image writes and spend: 0 by unchanged code-path scope; this does not qualify historical image results or real product-detail appearance.

The independent review found that a native drag source can still remount when a scan moves it to a different family. Ordinary row rewrap preserves the node, both menu types reopen across tested regrouping, and focus restoration is guarded against intentional blur, but native-drag continuity across changing family membership requires its own fix/proof.

To complete this card:

1. Amend the ProjectDetail guard to allow a project-scoped reveal/pending-hit ref near `groupedOrderRef`, `onRevealChange` registration at the grid invocation, and the existing 805–810 search dispatch. Add an actual grouped Hub-search/reset/lazy-registration test; a grid reveal-handle test is not a substitute.
2. Prove/fix native drag continuity through cross-family regroup without freezing the full projection. Extend touch long-press/menu and multi-family scroll lifecycle coverage.
3. Supply a named development-photo manifest for real-thumbnail/detail inspection; complete a full scroll traversal and paired browser timings on the final source under Node 24.20.0.
4. Integrator runs pins, lint, build, bundle checks and gate. The fixture-enumerating `projectMethodShare.test.ts` and `methodLocalCapabilityParity.test.ts` were not run and are not required by this UI-only diff.

No ADR, CHANGELOG, PLAN or docs-index edits. No push. No paid live check: this UI-only path cannot affect an image-engine result on the default Ask/catalogue route.
