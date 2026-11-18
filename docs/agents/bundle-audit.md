# Playbook: bundle measurement & budget work

For any agent measuring, attributing, or budgeting the production bundle. The executable limits
and shape guards live in [`scripts/check-bundle-budget.ts`](../../scripts/check-bundle-budget.ts);
this playbook explains how to measure and report them without inventing a causal byte claim.

## 0. Units and quoting

- **kB = 1000 bytes** everywhere (matching vite's own report and the budget script). A silent
  /1024 has published wrong numbers into PLAN.md before.
- **Always quote the gate's own output** rather than recomputing by hand:

```
npm run build
npx vite-node scripts/check-bundle-budget.ts
```

Record the Node version and `process.versions.zlib` with the result. The checker
uses that runtime's `gzipSync`; different compressor builds can put identical
artifacts on opposite sides of a tight limit. Compare revisions with the same
runtime and dependencies. If changing only the checker runtime changes the result,
report both outcomes and retain the failure for the required runtime; a passing
alternative does not qualify the failing environment.

## 1. The four budgets answer different questions

- **ENTRY** — the entry chunk alone (`assets/index-*.js`): fences the hub's cold boot.
- **BOOT** — entry `<script>` **plus every `<link rel="modulepreload">`** in `dist/index.html`.
  ENTRY alone misses a regression that merely shuffles weight into a preloaded vendor chunk.
  BOOT is the fenced part of the cold load, **not all of it** — see § 1.1.
- **INSTALL PRECACHE** — every JavaScript chunk the standalone service worker installs. It catches
  mandatory offline cost, including chunks not loaded before first paint.
- **ON-DEMAND** — JavaScript under a reviewed first-use path such as `agent-lazy/`. It is excluded
  from install precache but still fenced so lazy loading cannot become an unlimited budget. It is
  **two** aggregates, not one: the Agent family (`AGENT_ON_DEMAND_JS_ROOTS`) and everything else
  (`NON_AGENT_ON_DEMAND_JS_ROOTS`), because an Ask fetch and an editor-menu fetch are paid
  by different people at different moments.

The install-precache limit is **1555 kB** for offline artifacts ([ADR 0153](../adr/0153-budgets-for-methods-and-library-scale.md)). The current
JavaScript gzip limits are:

| Artifact | Entry | Boot | Install precache | On-demand Agent family | Non-Agent on-demand |
|---|---:|---:|---:|---:|---:|
| `standalone` | **320 kB** | **695 kB** | **1555 kB** | **470 kB** | **930 kB** |
| `hosted` | **320 kB** | **695 kB** | Not enforced | **470 kB** | **930 kB** |
| `agentic` | **320 kB** | **695 kB** | **1555 kB** | **730 kB** | **935 kB** |

`optionalAggregateBudgetForMode` in `scripts/check-bundle-budget.ts` selects these limits from
the built artifact's classified mode, not ambient build variables. The executable constants
(`ON_DEMAND_JS_GZIP_BUDGET_BYTES`, `NON_AGENT_ON_DEMAND_JS_GZIP_BUDGET_BYTES`, and their
`AGENTIC_` counterparts) carry the measured rationale for each reprice. These are acceptance
limits, not measurements of the current bundle or its remaining headroom.
The earlier 2026-11-14 Agent-family reprice follows [ADR 0101](../adr/0101-ask-only-ai-surface.md):
retiring the legacy reviewed-run workspace, Autopilot grants and procedure UI leaves
**333.85 kB** in standalone and **652.00 kB** in agentic. The latter retains the optional
image engine. Each ceiling is measured size plus about 12%, rounded to the nearest 5 kB:
**375 kB** and **730 kB**, leaving **41.15 kB (12.33%)** and **78.00 kB (11.96%)**.
This accommodates the on-device Ask operations and wording in flight plus build variation;
the per-change escalation rule still applies. Entry, boot, install, non-Agent, privacy,
routing and authority limits do not change. Exact runtime, measurements, previous limits
and validation are in [fence history section 21](../plan/18-bundle-fence-history.md#21-ask-only-retirement-reprice--2026-11-14).

The later planning-session decision under the owner's delegation on 2026-11-14
sets install precache to **1510 kB**, using the larger offline build's measured
**1457.739 kB × 1.03**, rounded up to 10 kB. Standalone measures **1456.116 kB**.
The non-Agent limits apply measured size × 1.04, rounded to the nearest 5 kB:
**536.971 → 560 kB** standalone/hosted and **543.103 → 565 kB** agentic. Hosted
shares the standalone policy and was not rebuilt for this decision. Retryable
surfaces, crop presets, the native Shadows-Highlights effect, shared subject
cutout and canvas fit insets supply the requested on-device capability. The
planning audit reports no unreachable code worth evicting; splitting only
relocates bytes. The fresh inventory and qualification are in
[fence history section 22](../plan/18-bundle-fence-history.md#22-on-device-capability-install-and-non-agent-reprice--2026-11-14).

Install precache is the **total JavaScript download charged to first installation**,
including deferred editor chunks, rather than the first-paint payload. It is not
the full PWA transfer: HTML, CSS, images and other assets are outside this JavaScript
gate. Increasing its ceiling by **44 kB** permits at most another **44,000 × 8 /
1,500,000 = 0.2347 seconds** of payload transfer at **1.5 Mbit/s**, before latency
and protocol overhead. A ceiling change itself adds no bytes. Every future raise
still needs a measured argument, with this install cost weighed explicitly.

Plus the **shape guard**: the entry chunk's sourcemap must contain no sources under the
`ENTRY_FORBIDDEN_SOURCE_PREFIXES` (the graphs IMP13 evicted). Byte budgets cannot see one careless
static import re-pinning a split subsystem while staying under the cap; the sourcemap can.

Changing the constants requires written justification in the file — that demand is itself part of
the contract (see the AGENTS.md guardrail).

### 1.1 What BOOT does not count: startup residency

BOOT's input is `dist/index.html` — the entry `<script>` and the `<link rel="modulepreload">` set.
So it counts what the **static** entry graph pulls, and nothing else. A chunk reached by `import()`
appears in neither, and **`lazy()` plus an unconditional render is exactly that**: the initial tree
mounts it on the first render pass with no condition that can fail, so every cold load fetches it
while BOOT reports zero for it.

Measured on the 2026-09-11 standalone build, quoting the gate's own figures:

| | gzip | chunks |
|---|---:|---:|
| BOOT, as fenced | 533.15 kB | 13 |
| `+` `AutomationRoot`'s static closure (`AppShell.tsx:108`, rendered ungated at `:811`) | +140.13 kB | +15 |
| `+` `prefetchEditorChrome`'s idle warm (`AppShell.tsx:127`, called at `:572` from a bare `useEffect(…, [])`) | +130.77 kB | +9 |
| **fetched on every cold load** | **804.04 kB** | **37** |

That is **+50.8 % over the fenced figure, and 104.04 kB above the 700 kB BOOT cap itself**. An idle
callback is a scheduling choice, not a condition: `requestIdleCallback` with a 2000 ms timeout
fallback still runs on every load.

Trust these to the kilobyte, not the hundredth. Two builds of the *same* source on the same day gave
533.16 / 804.07 and 533.15 / 804.04 — content-hash strings are themselves bundled bytes, so every
rebuild moves the last digit. The gate prints the current figure on every run; quote that, not this
table, when a number has to be exact.

**What bounds those bytes is INSTALL PRECACHE, not BOOT.** All 37 chunks are under `assets/`, so the
whole 804.04 kB sits inside the 1111.69 / 1126 kB install figure — the tightest fence in the file.
There is therefore **no startup byte budget**, deliberately: a fence with ~46 kB of headroom can
never fire before one with 14.31 kB, and a fence that cannot fire first is decoration that still
demands a reprice argument on every merge. What exists instead is an **inventory**
(`STARTUP_RESIDENT_DYNAMIC_ROOTS` + `summarizeStartupResidency`), printed on every gate run, plus
four fail-closed arms in `evaluateStartupResidency` that keep it honest — the load-bearing one being
that a startup-resident chunk may not live under a first-use root, which is the single case where
neither BOOT nor PRECACHE nor the on-demand aggregates price it correctly.

**The rule, and the reason any of this is written down: `lazy()` on an unconditionally rendered root
is a chunk boundary, not a deferral.** It moves parse off the critical path, which is a real win, and
it buys BOOT headroom the user never receives. It is not a way to fit new startup work under the cap.
Make the render conditional, or accept the work as startup cost and justify it as startup cost.
"It stayed under BOOT" is not the same claim as "it did not slow the cold load".

**Deriving the figure by hand** (the gate does this for you; this is the method, for auditing it or
for a root not yet declared). No new tooling is needed — `scripts/check-bundle-budget.ts` already
ships every piece:

1. Parse **static** chunk-to-chunk edges from every emitted `.js` in `dist` — `import … from "./x.js"`,
   bare `import "./x.js"`, `export … from "./x.js"`. Exclude `import("./x.js")`: a dynamic edge is the
   whole point of a first-use root. (`parseStaticImportSpecifiers`.)
2. Resolve each specifier against the **importing chunk's own directory**, not the dist root — Vite
   writes them relative to the emitting chunk. (`resolveEmittedReference`.)
3. Seed with the boot set, take the transitive closure, then add each unconditionally-mounted
   `lazy()` root's chunk and re-close. Each root's **marginal** contribution is what it adds that the
   sets before it did not already hold; sum the chunks' gzip sizes from the report, do not recompute
   them.
4. Cross-check that the boot closure equals the boot set index.html lists. It did on every build
   measured so far (13 = 13, 0 extra) — that equality is what makes the reported BOOT number complete
   for static edges, and arm 4 of `evaluateStartupResidency` fails if it ever stops holding.

### 1.2 Production module evaluation

Byte and import-shape checks do not evaluate JavaScript. A top-level read of an imported
constant can pass them and still throw before that constant initializes in a chunk cycle.
After building, run `npx vite-node scripts/check-chunk-evaluation.ts` (or pass `dist-agentic`
for the engine artifact). The bundle gate and build-backed engine browser suite run it
against their existing build; it does not rebuild.

Vite's manifest supplies every application JavaScript chunk, including shared chunks. Each
is imported first on a fresh Chromium page and again after the application entry on another
fresh page. Preload links and service workers cannot warm the module registry; browser
contexts isolate local data, and requests outside the probe's origin are blocked. Import
rejections and page errors fail the check, including temporal-dead-zone errors in cycles.
The script prints elapsed time and import-order count. This checks module evaluation,
not rendered behavior, separate worker builds, or every permutation of feature interactions.
Browser journeys remain necessary for those paths.

## 2. Attribution method (where do the bytes come from?)

Parse the entry chunk's sourcemap and group its `sources[]` by path prefix to
map the module graph. Production maps deliberately omit `sourcesContent` or
emit only empty entries; use the referenced checkout files when source-size
ranking is needed:

- `dist/assets/index-*.js.map` → `sources[]` (repo-relative after stripping `../` prefixes).
- Resolve each source path against the same commit and sum those file lengths per
  directory/file prefix. This is *pre-minification* weight, so treat it as a
  ranking, not a gzip prediction — but the ranking reliably names the
  next-largest eviction candidate.

A dynamic import in a public canvas gateway is still a production root even when no mounted
UI calls that gateway member. Before concluding every emitted source is needed, trace each
gateway callback to its callers. Removing an uncalled predecessor callback can remove its
exclusive graph from the bundle; retain shared contracts and independent guard tests.
[ADR 0130](../adr/0130-retire-unused-creative-session-gateway.md) records this case.

## 3. Physics: what splitting can and cannot do

- **Splitting relocates parse/execute off the boot path; it cannot shrink the byte sum.** IMP13
  Lanes A+B moved ~95 kB gzip out of entry while the full chunk sum grew 943 → 954 kB
  (per-chunk overhead). The 2026-09-05 eviction lane is the same physics on the install fence:
  install-precache fell 102.91 kB while the non-Agent aggregate rose 108.05, so the sum grew
  5.14 kB of framing for two new roots.
- Therefore: an install-precache overage is fixed by removing code, moving a genuinely optional
  graph behind a reviewed first-use boundary, or repricing a newly proven mandatory cost with exact
  measurements. ENTRY/BOOT overages are what lazy boundaries are for.
- **The barrel-lazy pattern**: N `lazy()` consts each resolving a different named export from
  **one** barrel module → Rollup emits a single shared chunk for the group
  (`src/ui/layout/EditorChrome.tsx` is the exemplar). Pair it with a `requestIdleCallback`
  prefetch (timeout fallback) so the chunk is warm before the user needs it.
- **A path name is a product contract, not a substring heuristic.** Rollup may name a shared chunk
  after any module inside it, so `agentRun*` once mislabeled a boot-reachable Jobs graph as
  Agent-Run-only. `isAgentRunOnDemandChunkName` uses reviewed exact names; unknown chunks stay on
  the offline-safe, precached side until their reachability is proven.
- **Precaching makes mandatory splits free offline.** First-use paths are the deliberate exception:
  the service worker runtime-caches them only after a controlled page requests them. A warm-offline
  test must wait for service-worker control before opening the feature; a cold first open may
  honestly degrade without making the boot shell depend on that optional chunk.

## 4. When adding a forbidden prefix (shape-guard changes)

Treat the guard's first dry run as a **design review of the guard**, not a pass/fail: a blanket
directory ban will usually contradict the shipped shape (in IMP13, `src/lib/automation/{agent,
core,spatial}` legitimately serve canvas ops from entry). Ban the *evicted graphs*, not the
directory, and record why each prefix is listed.

## 5. The AX per-lane byte contract

Binding for every Agent Experience (AX) lane; other programs are welcome to it. The reserved
machinery lives in AX3's registration points (`scripts/chunk-policy.ts`, `vite.config.ts`,
`scripts/sw-build.ts`, `scripts/check-bundle-budget.ts`); this section is the contract a lane
quotes to know how to measure its own cost and which root its bytes belong in.

1. **Measure, twice, and quote the gate.** `npm run build` then
   `npx vite-node scripts/check-bundle-budget.ts`, before your first edit and after your last
   (the build does NOT run the gate — there is no npm alias for it). Report all five numbers —
   entry / boot / install-precached / on-demand Agent Run / non-Agent on-demand — and the delta
   on each. "I did not add much" is not a measurement.
2. **The program's arithmetic, stated once.** Headroom is measured, never remembered — quote the
   gate's own line, then divide by the lanes still to land. The following are historical
   measurements, not current limits or headroom (current limits are in §1). Measured 2026-09-03
   by the Canvas Reply fence lane, after both reprices and the `whole-layer-filters` move: **Agent on-demand 89.87 kB**
   (340.13 / 430.00), **non-Agent on-demand 2.88 kB** (229.12 / 232.00), **install-precache
   15.19 kB** (1110.81 / 1126.00), **boot 14.66 kB** (509.34 / 524.00). Superseded by the
   2026-09-05 eviction lane, measured on the cr8 union: **Agent 35.99 kB** (394.01 / 430.00),
   **non-Agent 2.57 kB** (345.43 / 348.00), **install-precache 105.49 kB** (1020.51 / 1126.00),
   **boot 8.15 kB** (515.85 / 524.00) — install-precache had room in that tree, and boot was
   the tight fence. Two cautions on the older line.
   It was taken on a tree that does **not** yet include cr3b's rail, which the orchestrator measured
   at 350.81 kB for the Agent family — so treat the Agent figure as a floor and re-measure. The
   non-Agent 2.88 kB was the whole aggregate's remaining room, too small for `editor-coach-lazy`;
   that root got its own decision on 2026-09-04 rather than this headroom — a read-only attribution
   found no eviction set above 1 kB, so the fence was repriced 232 → **240 kB** against a measured
   7.62 kB root (north-star §11.31, argument on the constant). Re-measure all five before quoting
   any of these. Note which fence binds *your* program: a program that edits eager files
   (`CanvasView.tsx`, `AppShell.tsx`, `CanvasActionsContext.tsx`) is fenced by **boot**, and no
   precache eviction buys boot a single byte. Most lanes must be byte-neutral or negative. A lane
   measuring **more than 2 kB** stops and escalates to the orchestrator before landing; it does not
   raise a fence, and it does not quietly spend a neighbour's share.
3. **Choose your root by who fetches the module, never by which lane you are.**
   - Reached only after Ask opens, and internal to it → `agent-lazy/`.
   - Reached only after the workspace is open, but belonging to a family → the family root:
     intake `agent-brief-lazy/`, decision `agent-review-lazy/`, project scale
     `agent-project-lazy/`, learning `agent-learn-lazy/`, Canvas Reply's Look `agent-look-lazy/`.
     All six roots are ONE family summed against the ONE Agent fence for the artifact's mode
     (**470 kB** in standalone/hosted; **730 kB** in agentic)
     (`AGENT_ON_DEMAND_JS_ROOTS`) — your root's growth can red-gate a lane that only touched
     `agent-lazy`, which is contention by design. The earlier 355 → 430 kB decision on
     2026-09-03 and subsequent reprices are recorded on the executable constants in
     `check-bundle-budget.ts`. The current limit does **not** relax rule 2's 2 kB per-lane stop.
   - **Rendered by the Project Hub before Ask opens** (a queued-brief badge, a review-inbox
     count, an assignment row) → install-precache-charged, where headroom was measured at
     **0.26 kB** on 2026-08-27. The default answer is *do not add a module there*: read
     hub-visible state through storage the precached graph already carries, or fetch the surface
     behind `await import()` from the gesture that opens it. If neither works, escalate — never
     raise the fence.
   - **Reached from the editor's own menus or canvas, with Ask closed** → an
     editor-side first-use root, charged to the non-Agent aggregate
     (`NON_AGENT_ON_DEMAND_JS_ROOTS`): `whole-layer-filters-lazy/` (the 22 CPU filters behind
     Image > Filters), `editor-coach-lazy/` (CR8's Guard), `project-automation-lazy/` (the AI
     Treatment / Full Project Request / Local Region Cleanup workspace, evicted from install
     precache 2026-09-05), `agent-provider-lazy/` (the OpenAI-shaped provider seat, same lane —
     charged here and NOT to the Agent family, because the fetcher is the Automation panel's
     harness, even though Ask can be a second fetcher of the same protocol),
     `lut-lazy/`, `provenance-lazy/`, `segmentation-lazy/`, `cull-lazy/`, `creative-studio-lazy/`,
     `performance-lazy/`, `history-recorder-lazy/`, `project-mission-lazy/`,
     `text-format-lazy/` (selected-word formatting), `color-comparison-lazy/` (captured
     color comparison) and the five
     `design-*-lazy/` roots.
     The same contention rule applies: they share ONE fence.
   - `assets/` for a new heavy or optional surface → never (the AGENTS.md guardrail).
4. **The static-import boundary is one-directional and load-bearing.** A precached chunk may
   never statically `import` from an on-demand root; it must `await import()`. On-demand →
   precached is fine. Enforced by `evaluatePrecacheStaticImportBoundary`; the byte fences and the
   boot shape guard are both blind to this regression, which is why that guard exists.
5. **A chunk name is a product contract, not a substring heuristic** (§3 above). Rollup names a
   shared chunk after any module inside it. Bind your modules to a reserved family by **exact**
   `MANUAL_CHUNK_SOURCE_PINS` path in `vite.config.ts` at the moment those files exist — never by
   prefix guesswork, and never before the file exists: `evaluateSourcePathPinExistence` fails a
   dead pin, which is why AX3 reserved the roots without writing any pin. **And pin the whole
   graph, not its doors**: Rollup does not follow a manual chunk's exclusive dependencies into it.
   Measured 2026-09-05 — pinning the six entry modules of a 44-module dynamic-import chunk moved
   63.48 kB and left the other 38 in install precache; the 35 with no precached importer had to be
   named one per line. The remaining nine stayed unpinned on purpose, because a module a precached
   chunk statically imports must stay precached or rule 4's boundary reds.
6. **The registration points are the orchestrator's files, not yours.** A lane needing a **new**
   root must stop and escalate: reserving one touches `chunk-policy.ts`, `vite.config.ts`,
   `sw-build.ts`, `check-bundle-budget.ts` and all four registration tests —
   `scripts/chunk-policy.test.ts` (the exact-name registries and mappers),
   `scripts/sw-build.test.ts` (the precache filter), `scripts/check-bundle-budget.test.ts` (the
   root and segment lists) and `scripts/vite.config.chunk-policy.test.ts` (the chunk-name →
   emitted-root map, added by Canvas Reply because nothing covered the step that actually turns a
   reserved name into a `*-lazy/` directory). Every one is an exact list that two lanes cannot
   edit in parallel without conflicting.
7. **When a fence goes red, the fix order is fixed.** (i) Move the module behind a real first-use
   gesture. (ii) Delete duplication — the tool-metadata and `recipes.ts` precedents both found
   bytes shipping twice. (iii) Escalate with the measurement. **Never (iv) raise the number.**
   Splitting relocates bytes and never shrinks the sum (§3); if a total must grow, that is an
   owner-level decision with a written measured argument in `check-bundle-budget.ts` itself, not a
   lane's convenience.

## 6. Reporting

Quote the gate line verbatim (entry / boot / install-precache / on-demand / shape-guard status), give the before→after
delta per budget, name the boundary you drew and its measured cost, and state explicitly whether
the total moved — and why that is expected.
