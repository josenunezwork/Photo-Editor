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

## 1. The three budgets answer different questions

- **ENTRY** — the entry chunk alone (`assets/index-*.js`): fences the hub's cold boot.
- **BOOT** — entry `<script>` **plus every `<link rel="modulepreload">`** in `dist/index.html`:
  the figure a user actually waits for. ENTRY alone misses a regression that merely shuffles
  weight into a preloaded vendor chunk.
- **TOTAL** — every `dist/assets/*.js` combined: catches runaway dependency growth, nothing else.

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
  Lanes A+B moved ~95 kB gzip out of entry while *total* grew 943 → 954 kB (per-chunk overhead).
- Therefore: a TOTAL overage is **dead code or a mispriced constant** — never fixable by
  `lazy()`. An ENTRY/BOOT overage is what lazy boundaries are for.
- **The barrel-lazy pattern**: N `lazy()` consts each resolving a different named export from
  **one** barrel module → Rollup emits a single shared chunk for the group
  (`src/ui/layout/EditorChrome.tsx` is the exemplar). Pair it with a `requestIdleCallback`
  prefetch (timeout fallback) so the chunk is warm before the user needs it.
- **Splits are free offline**: `vite.config.ts` emits `precache-manifest.json` for every asset
  except sourcemaps and the service worker warms them all at install. A new chunk adds no network
  dependency for an offline user.

## 4. When adding a forbidden prefix (shape-guard changes)

Treat the guard's first dry run as a **design review of the guard**, not a pass/fail: a blanket
directory ban will usually contradict the shipped shape (in IMP13, `src/lib/automation/{agent,
core,spatial}` legitimately serve canvas ops from entry). Ban the *evicted graphs*, not the
directory, and record why each prefix is listed.

## 5. Reporting

Quote the gate line verbatim (entry / boot / total / shape-guard status), give the before→after
delta per budget, name the boundary you drew and its measured cost, and state explicitly whether
the total moved — and why that is expected.
