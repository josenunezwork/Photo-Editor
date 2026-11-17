# Boot and install size qualification

Source worktree: `cx/bootcut3`, implementation commits `2e60fb9f6`, `6bd526fd3`; fixture repair `0b660885d`. No push, dependency change, budget-constant edit, provider request, ADR, changelog, PLAN or index edit.

## Measurements

All sizes use decimal kB and the checker's gzip implementation: Node **24.20.0**, zlib **1.3.2.1-motley-42c2f19**. Both comparison revisions were built from isolated archives inside this worktree with copied dependencies; no sibling checkout was read or changed. The qualified artifact was built from the source subsequently committed as `6bd526fd3`, before its commit; its build-SHA stamp is `2e60fb9f6`. Later changes are test/evidence only.

| Budget | `43ae80a37` | Starting HEAD `209cc77a9` | Qualified | Delta from starting HEAD | Requested target |
|---|---:|---:|---:|---:|---:|
| Entry | 280.423 | 284.876 | 284.097 | -0.779 | unchanged or lower |
| Boot | 693.335 | 683.229 | 627.783 | -55.446 | 688 |
| Install precache | 1493.735 | 1512.930 | 1484.791 | -28.139 | 1488 |
| Agent on-demand | 359.305 | 399.010 | 421.802 | +22.792 | 450 (unchanged fence) |
| Non-Agent on-demand | 746.656 | 790.826 | 767.721 | -23.105 | 772 |

Gate output, verbatim:

```text
Bundle-size budget OK: entry index-BaRW_Q6m.js 284.10 kB, boot 627.78 kB, install-precached 1484.79 kB, on-demand Agent Run 421.80 kB [agent-lazy 386.49 kB, agent-brief-lazy 2.06 kB, agent-review-lazy 0.63 kB, agent-project-lazy 29.92 kB, agent-learn-lazy 2.71 kB], non-Agent on-demand 767.72 kB gzip (budgets: entry <= 320.00 kB, boot <= 695.00 kB, install-precached <= 1495.00 kB, on-demand Agent Run <= 450.00 kB, non-Agent on-demand <= 780.00 kB gzip); shape guard clean.
```

Total measured JavaScript fell **28.452 kB**, from 2702.766 to 2674.314 kB. Startup residency remains a distinct inventory: **1018.39 kB**, including the unconditional automation host and editor chrome; BOOT is only its static-entry portion. No startup work was moved to an optional root to hide it from that inventory.

## Source attribution

`source-attribution.csv` contains **2087 source/budget rows** for boot and precache, including removed sources and unmapped framing. It compares `43ae80a37`, starting HEAD, and the qualified artifact. Every generated UTF-8 byte in each measured chunk is assigned through its production sourcemap segment, with an explicit unmapped bucket and an exact sum assertion. The gzip-share columns are **proportional attribution estimates**, not independently compressible source sizes: gzip cannot be exactly divided by source. Per-chunk and aggregate gzip measurements come from the budget checker. `attribute.mjs` retains the procedure; the underlying local dist/report snapshots remain under this evidence directory.

The largest positive generated-byte changes from the baseline include blend GLSL (15009), agent raster transforms (9423), export metadata residency (8894), Selection (7440), canvas interaction (7098), compositor readback (5775), CanvasView (5366), raw texture snapshots (5171), masked fill GLSL (4211), and selection-drag overlay (4098). Precache also includes new project-management execution (11557) and contracts (10455), capability metadata (13571), and bounded geometry (6286). The CSV accounts for all remaining increases, decreases and redistribution.

## What moved and first use

- **31 renderer sources** now load with the existing document-opening `rendererFirstUse` boundary. This includes GL resources/programs, compositor readback, effect execution, render shaders and draft-render helpers. No asynchronous import was added to a stroke, frame, or Undo; the entire renderer is initialized before document creation/open resolves.
- **79 automation-host sources** are co-located in the existing installed `AutomationRoot` unit. The 78 substantive sources were already in its unconditional static closure; `recipes.ts` is their re-export namespace. This removes chunk interfaces and repeated compression without adding startup feature work.
- **Native capture leases and subject GPU refinement** now share the independent `creativePartnerGpuProof` Agent first-use chunk. Shader interpolation reads renderer bindings on first call; the GLSL text and algorithms are unchanged.
- **Two existing first-use workers** (`pixelPreparation.worker`, `subjectCutoutFull.worker`) now use `agent-lazy/`, because their actual consumers are the engine and Ask. Their transfer was already deferred; this corrects the budget family.
- **Snapshot tab identity** stays installed outside the optional snapshot dialog. Its resident observer needs synchronous identity checks; the initial static import into `library-snapshot-open-lazy` was a real offline-boundary failure.

Production timings below are **one cold localhost observation**, 1440 × 900, no artificial CPU/network throttling, service workers blocked, static server without HTTP compression. They are not Internet latency estimates or a benchmark distribution.

| Trigger | Observed time | Meaning |
|---|---:|---|
| Empty Hub → ready automation API | 231.7 ms | Existing unconditional host, now consolidated |
| Click layered sample → document and Ask shortcut ready | 592.8 ms | Includes new renderer fetch, initialization and first document render |
| Open Ask → composer visible | 89.1 ms | Real mouse input; no request submitted |
| Subject GPU import await | 18.4 ms | First-use module evaluation; actual GL warm/dispose succeeded |
| Engine preparation worker → first encode reply | 8.8 ms | Cold worker startup plus 1-pixel encode |
| Ask full-subject worker → first refinement reply | 30.7 ms | Cold worker startup plus 2-pixel refinement |

The renderer network resource took **3.2 ms** and the subject GPU resource **1.8 ms** on this local server. The renderer was absent from empty-Hub requests; no Agent chunk was fetched before Ask opened. Both production and the specified agentic dev server passed the real-input smoke: open document, choose Brush, paint, one History command, one Undo, open Ask; zero page errors. Screenshots were visually inspected. These are procedural layered samples; `tests/fixtures/photos/` contains only its README, and no 12 MP photo was available. This change makes no photographic-math claim.

## Why code remains resident

- Document/model/store invariants, History commands and tile-snapshot scheduling serve immediate document state, stroke settlement and exact Undo.
- Selection/block summaries, pointer geometry and CPU brush/smudge coverage must answer synchronous input, including the first stroke before optional GPU dabs arrive.
- Effect definitions, presets, curve math, blend-mode metadata and spatial-footprint planning drive synchronous controls and invalidation. The Gaussian pyramid planner and Shadows-Highlights radius helper stay with that metadata; their GPU programs move with rendering.
- `programWarmupRequest` is a small synchronous scheduling seam called by menu preview. Its calculation/program executor remains behind rendering; explicitly pinning the seam prevents a recipe barrel from pulling the automation host into boot.
- Shared codec/storage/public API contracts keep their existing synchronous callers. The batch automation bridge still publishes synchronous manifest, inventory and validation methods, so its already-unconditional code was consolidated, not hidden behind Ask.
- Masked fill and other saved adjustment shaders are ready when an existing project first renders. Deferring those until a new filter/Ask gesture would make saved documents render incompletely.

## Verification

- Node 24 `npm run build`: pass. Budget checker: pass, all requested targets met, shape/privacy/precache/worker routing guards clean.
- `check-chunk-evaluation.ts`: **384 fresh-page import orders, 39.36 s, pass**.
- `npm run typecheck`: pass, repeated after the fixture repair.
- Focused Vitest: **255 tests in 10 files, pass**, including both requested script files, chunk policy, renderer retry, readback first-use, subject shader first-call regression, capture lease, both preparation-worker modules and warmup scheduling.
- `E2E_PORT_BASE=38950 npx playwright test tests/e2e/mask-paint-history.editor-canary.spec.ts --project=chromium-desktop --workers=1`: repaired tree **8 passed, 47.8 s**. Original fixture failed all eight cases both here and on untouched `209cc77a9`, with the same “Selected-mask fixture has no raster resource bridge” error. The repair awaits the existing async document API before fixture uploads; stroke/coverage/History assertions remain intact.
- Production and agentic-development browser smoke at **1440 × 900**: pass. Layout was unchanged, so no 1280 × 720 run was performed. Renderer retry is covered by the focused test's failed-fetch/failed-construction cases; the GPU warmup catches import failure and the next subject request imports again. Worker fallback/retry behavior is unchanged and covered by focused tests.
- No full suites, lint, pins, census, gate, hosted/agentic production build, warm-offline journey, or provider request was run. The built shipped Ask/offline specs were not run: their existing config uses fixed port 4294 and rebuilds; the production script instead directly verified the changed first-use requests. No spec expectation remains known to need repair.

## Decisions for the integrator

1. Load renderer implementation through the existing awaited document-open boundary. Keep synchronous input, History and planning seams resident; rendering is fully available before the document appears.
2. Consolidate the already-unconditional automation host rather than change its synchronous API. Its separate startup inventory remains charged to installation.
3. Charge engine/Ask-only workers and native capture/refinement to the Agent first-use family. Ordinary editor workers and shared manual-cleanup graphs retain their original family.
4. Keep snapshot tab identity resident and await normal document creation in the mask-paint fixture. These repair a real offline static edge and an existing fixture assumption, respectively.

All launched servers and browser processes are stopped before handoff. Budget constants, command ids, persisted formats, consent, provider sharing and spending behavior are unchanged.
