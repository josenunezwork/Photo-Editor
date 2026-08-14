# Playbook: bundle measurement & budget work

For any agent measuring, attributing, or budgeting the production bundle. The enforcement lives in
[`scripts/check-bundle-budget.ts`](../../scripts/check-bundle-budget.ts); this playbook is the
method behind it.

## 0. Units and quoting

- **kB = 1000 bytes** everywhere (matching vite's own report and the budget script). A silent
  /1024 has published wrong numbers into PLAN.md before.
- **Always quote the gate's own output** rather than recomputing by hand:

```
npm run build
npx vite-node scripts/check-bundle-budget.ts
```

## 1. The four budgets answer different questions

- **ENTRY** — the entry chunk alone (`assets/index-*.js`): fences the hub's cold boot.
- **BOOT** — entry `<script>` **plus every `<link rel="modulepreload">`** in `dist/index.html`:
  the figure a user actually waits for. ENTRY alone misses a regression that merely shuffles
  weight into a preloaded vendor chunk.
- **INSTALL PRECACHE** — every JavaScript chunk the standalone service worker installs. It catches
  mandatory offline cost, including chunks not loaded before first paint.
- **ON-DEMAND** — JavaScript under a reviewed first-use path such as `agent-lazy/`. It is excluded
  from install precache but still fenced so lazy loading cannot become an unlimited budget.

Plus the **shape guard**: the entry chunk's sourcemap must contain no sources under the
`ENTRY_FORBIDDEN_SOURCE_PREFIXES` (the graphs IMP13 evicted). Byte budgets cannot see one careless
static import re-pinning a split subsystem while staying under the cap; the sourcemap can.

Changing the constants requires written justification in the file — that demand is itself part of
the contract (see the AGENTS.md guardrail).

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

## 3. Physics: what splitting can and cannot do

- **Splitting relocates parse/execute off the boot path; it cannot shrink the byte sum.** IMP13
  Lanes A+B moved ~95 kB gzip out of entry while the full chunk sum grew 943 → 954 kB
  (per-chunk overhead).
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

## 5. Reporting

Quote the gate line verbatim (entry / boot / install-precache / on-demand / shape-guard status), give the before→after
delta per budget, name the boundary you drew and its measured cost, and state explicitly whether
the total moved — and why that is expected.
