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

## 1. Experience-tied bundle guards (ADR 0162)

Rather than five tight constant aggregate JavaScript byte sums, `scripts/check-bundle-budget.ts`
enforces perceptual ceilings, per-change growth alarms against the merge base (`GATE_BASE`, default
`origin/main`), per-chunk and static-closure caps on first-use features, and fail-closed structural
guards ([ADR 0162](../adr/0162-experience-tied-bundle-guards.md)):

| Surface / Metric | Hard Ceiling (exit 1) | Per-Change Alarm vs Merge Base | Soft Warning (exit 0) |
|---|---:|---:|---:|
| **Entry JS (`assets/index-*.js`)** | **450 kB** gzip | **+10 kB** gzip | — |
| **Boot JS (entry + `<link rel="modulepreload">`)** | **950 kB** gzip | **+15 kB** gzip | — |
| **Install precache JS (`assets/*.js`)** | **2,500 kB** gzip | **+35 kB** gzip | — |
| **Install precache total storage (all manifest URLs)** | **10.0 MB** raw *(skipped in hosted)* | — | — |
| **First-use chunk (own gzip size)** | **425 kB** gzip | — *(no aggregate cap)* | **> 150 kB** gzip |
| **First-use unprecached static closure** | **1,500 kB** gzip *(any mode)* | — | **> 750 kB** standalone/hosted<br>**> 1,150 kB** agentic |

- **Start-up (`entry` and `boot`):** paid on every cold open. Ceilings are derived from Profile (b)
  (`4x CPU, 20 Mbps / 40 ms RTT`, `50.71 ms / 100 kB` boot, `13.86 ms / 100 kB` entry V8 eval) to
  keep cold usable Project Hub under `950 ms` (`<= ~62 ms` isolated entry eval).
- **Install precache:** paid once at offline installation. Ceilings keep cold time-to-offline-ready
  under `2.0 s` on Profile (b) and Cache Storage under `10.0 MB`. Hosted builds skip the raw storage
  check because they ship a kill-switch service worker with no `precache-manifest.json`, while still
  enforcing the `2,500 kB` `assets/` JS ceiling.
- **First-use chunks (`*-lazy/`):** no aggregate cap. Independent lazy features cost `0 B` at boot
  and install; each chunk is bounded on its own gzip size (`425 kB` ceiling, `407 ms` cold Ask open
  on Profile b derived from measurements near the `400 ms` Doherty reference) and its transitive
  static-import closure not already loaded before click (`1,500 kB` backstop against chains of
  chunks; excludes install-precached `assets/` in standalone/agentic and excludes only boot +
  startup-resident chunks in hosted). `AGENT_ON_DEMAND_JS_ROOTS` and `NON_AGENT_ON_DEMAND_JS_ROOTS`
  stay as reviewed root-classification lists (`unknownOnDemandRoots === 0`) and informational
  report totals.
- **Baselines and one-shot growth allowances:** `scripts/bundle-baseline.json` (refreshed by
  `npm run pins`) stores logical chunks and VLQ sourcemap-attributed per-source gzip maps. Every
  check compares against `<mergeBase>:scripts/bundle-baseline.json` via `git show` and prints the
  top 15 changed contributors per group (degrading cleanly to chunk-level attribution with a note
  when sourcemaps are absent). Intentional growth above an alarm delta adds a single-base entry to
  `scripts/bundle-growth-allowances.json` (`{ baseCommit, date, group, maxGrowthGzipBytes, reason }`),
  keyed to the exact 40-hex `mergeBase`. Wildcard groups, structural-guard exemptions, placeholder
  reasons (`n/a`, `todo`, `wip`), and requests exceeding the remaining distance to the hard ceiling
  fail closed. Once `origin/main` advances past `baseCommit`, the entry grants `0 B` and
  `npm run pins` prunes it.
- **Nightly timed browser check:** `scripts/check-startup-timing.ts` runs in
  `.github/workflows/nightly.yml` only (5 cold loads under Profile (b), asserting median usable Hub
  `<= 1,400 ms` CI estimate / `<= 950 ms` local) and never runs in the ordinary landing gate.
- **Structural guards (unchanged, never waivable):** entry/boot/shipped source-shape prefixes,
  modulepreload lazy-prefix bans, startup-residency accounting (`AutomationRoot`, `EditorChrome`),
  precache manifest exclusions, precache -> first-use static-import fence, worker routing, WASM
  SHA-256 + byte allowlists (`19,100 kB` raw / `5,850 kB` gzip; `0 B` `raw-wasm/`), LiteRT runtime
  allowlist, remote-model pins, companion absence, and `scripts/check-chunk-evaluation.ts`.

To inspect a non-default build output such as the agentic build, pass the output directory:

```
npx vite-node scripts/check-bundle-budget.ts dist-agentic
```

Changing a hard ceiling or per-chunk cap requires a new ADR backed by fresh 7-run measurements from
the reproducible harnesses in `scripts/bundleMeasure/` (`measure-startup-and-offline.mjs`,
`measure-first-use.mjs`, `analyze-bundle.mjs`). Never nudge a hard ceiling to clear a single feature.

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

### 1.3 Baseline pin refresh, timing, and verification tolerances

- **`npm run pins`** takes about **`33 s`** (`33.04 s` measured) because it runs a full production
  build before regenerating `scripts/bundle-baseline.json` and pruning consumed entries from
  `scripts/bundle-growth-allowances.json`.
- **`npm run pins -- --check`** takes about **`5 s`** (`5.05 s` measured) and **does not build**;
  it validates the baseline and allowance schemas and checks committed pins without rebuilding.
- **Baseline pin verification tolerances (`verifyBundleBaselinePin`, commit `914a8e980`):**
  - **Same revision and same Node + zlib runtime:** exact (`0 B` tolerance on every group total
    and every logical chunk).
  - **Across commit revisions on the same runtime:** `<= 64 B` per logical chunk and `<= 512 B`
    per group total (`BASELINE_PIN_REVISION_HASH_CHUNK_TOLERANCE_BYTES` /
    `BASELINE_PIN_REVISION_HASH_TOTAL_TOLERANCE_BYTES`).
  - **Across Node or zlib runtimes:** `<= 128 B` per logical chunk and `<= 1,024 B` per group
    total (`BASELINE_PIN_CROSS_RUNTIME_CHUNK_TOLERANCE_BYTES` /
    `BASELINE_PIN_CROSS_RUNTIME_TOTAL_TOLERANCE_BYTES`).
  - **Always required in every case:** identical logical chunk sets — any added or removed logical
    chunk stem fails closed regardless of byte delta.
  - **Why it exists:** Vite embeds `git rev-parse --short HEAD` (`__BUILD_SHA__`) into the build.
    Committing a refreshed pin advances `HEAD`, which rotates `__BUILD_SHA__` and shifts
    content-hash strings across emitted chunks, perturbing gzip output by ~1–15 B per chunk
    (~120 B total) even when `src/` is byte-identical. Tightly bounding post-commit and
    cross-runtime hash entropy keeps pin verification strict against real code changes without
    making the committed pin self-invalidate on the very commit that lands it.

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

## 5. Per-lane routing & growth-allowance contract

The chunk-routing registration points (`scripts/chunk-policy.ts`, `vite.config.ts`,
`scripts/sw-build.ts`, `scripts/check-bundle-budget.ts`) keep first-use features out of boot and
install precache. Follow these rules when adding code:

1. **Let the gate report the diff.** Run `npm run build` then
   `npx vite-node scripts/check-bundle-budget.ts` (or rely on the integrator's gate). Quote the
   printed entry, boot, install-precache, and largest first-use chunk/closure lines plus the top
   source contributors from section 3 of the report.
2. **Per-change alarms replace the old 2 kB per-lane stop.** Routine changes under the per-change
   alarms (`+10 kB` entry, `+15 kB` boot, `+35 kB` install-precache JS vs merge base) pass without
   extra ceremony. Independent first-use features under the `425 kB` per-chunk cap and `1,500 kB`
   closure cap add `0 B` to start-up and precache and pass with no aggregate limit.
3. **Choose your root by who fetches the module, never by which lane you are.**
   - Reached only after Ask opens → `agent-lazy/` or its family root (`agent-brief-lazy/`,
     `agent-review-lazy/`, `agent-project-lazy/`, `agent-learn-lazy/`, `agent-look-lazy/`).
   - Rendered by the Project Hub or required offline before any optional surface opens → `assets/`
     (counted toward boot / install precache).
   - Reached from the editor's own menus or canvas with Ask closed → the matching reviewed
     first-use root in `NON_AGENT_ON_DEMAND_JS_ROOTS`.
   - `assets/` for a new heavy or optional surface → never (`AGENTS.md` bundle rule).
4. **The static-import boundary is one-directional and load-bearing.** A precached chunk may
   never statically `import` from an on-demand root; it must `await import()`. On-demand →
   precached is fine. Enforced by `evaluatePrecacheStaticImportBoundary`.
5. **A chunk name is a product contract, not a substring heuristic** (§3 above). Bind modules to a
   reserved first-use root by exact `MANUAL_CHUNK_SOURCE_PINS` path in `vite.config.ts` once the
   files exist, and pin the exclusive graph without dragging precached modules into lazy roots.
6. **Adding a new first-use root is an integration-level edit.** Reserving a new root touches
   `chunk-policy.ts`, `vite.config.ts`, `sw-build.ts`, `check-bundle-budget.ts`, and their
   registration tests (`chunk-policy.test.ts`, `sw-build.test.ts`, `check-bundle-budget.test.ts`,
   `vite.config.chunk-policy.test.ts`).
7. **When a per-change alarm or ceiling goes red:**
   - **Per-change alarm tripped by an accidental eager import:** move the module behind a real
     first-use gesture or delete duplication.
   - **Per-change alarm tripped by intentional offline/boot work:** add one dated, single-base entry
     to `scripts/bundle-growth-allowances.json` keyed to the exact 40-hex `mergeBase` with a clear
     explanatory sentence (within the remaining distance to the hard ceiling), and run
     `npm run pins` at integration so `scripts/bundle-baseline.json` updates and stale allowances
     are pruned once `origin/main` advances.
   - **Hard ceiling, per-chunk cap, or closure cap tripped:** split or remove code; changing a hard
     ceiling requires fresh 7-run measurements (`scripts/bundleMeasure/`) and a new ADR.

## 6. Reporting

Quote the structured report from `npx vite-node scripts/check-bundle-budget.ts` (entry, boot,
install-precache storage & JS, largest first-use chunk/closure, top source contributors since the
merge base, and structural boundary status).
