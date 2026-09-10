# RH1 adversarial verification — Playwright, Vite, and Vitest configs

Verifier: `verify_configs`
Date: 2026-09-09
Baseline: `ff15e7f8495b51830dce60f4eca5f9363a45720a` (`ff15e7f8`)
Scope: every root `playwright*.config.ts`, the three experiment Playwright configs, `vite.config.ts`,
`vitest.config.ts`, and `vitest.parallel.config.ts`.

This is a second-wave, adversarial pass over `.codex/rh1-consumer-audit/playwright.md` and
`.codex/rh1-consumer-audit/vite-vitest.md`. I inspected the files and installed Rollup/Vitest sources
directly. I ran no build, test, Playwright, typecheck, `docs:check`, or deploy command.

## Commands and method

The read-only commands were:

```sh
git status --short
git rev-parse --short HEAD
git show -s --format='%H %s' ff15e7f8
rg --files --hidden -g 'playwright*.config.ts' -g 'vite.config.ts' -g 'vitest*.config.ts' -g '!node_modules/**' -g '!.git/**'
rg -n --hidden -g 'playwright*.config.ts' -g 'vite.config.ts' -g 'vitest*.config.ts' -g '!node_modules/**' -g '!.git/**' 'coverage|dist-agentic|dist|test-results|ai-treatment-runs|playwright-report|reportsDirectory|outputDir|outputFolder|GIMPSHOP_BUILD_OUT_DIR|outDir|sourcemap|sourceRoot|sourcesContent|process\.env|--outDir|reporter|webServer|command:'
nl -ba playwright*.config.ts vite.config.ts vitest*.config.ts
nl -ba experiments/cp10/playwright.cp10.config.ts experiments/cp19-rollback/playwright.cp19-artifacts.config.ts experiments/cp19-rollback/playwright.cp19-rollback.config.ts
nl -ba node_modules/rollup/dist/es/shared/node-entry.js | sed -n '20711,20749p;20829,20865p;20988,21006p'
nl -ba node_modules/vitest/dist/chunks/defaults.B7q_naMc.js | sed -n '5,12p;20,47p;77,103p'
```

The worktree was already dirty from the implementation lanes (`package.json`, `scripts/clean.mjs`,
`scripts/clean.test.ts`, and the audit directory). This verifier changed only this report.

## Reconciled consumer inventory

Every first-wave config row was found again by `verify_configs`, except where the table below marks a
correction. Rows marked `audit_playwright` or `audit_vite` were also present in the corresponding
first-wave report. The `verify_configs` label records this independent pass. There were no config
references found only by the first wave that this pass could not confirm.

### Playwright root configs

The seven root configs and all generated output/report paths are:

| baseline file:line | exact literal or expression | old → new under the current proposed split | found by |
|---|---|---|---|
| `playwright.config.ts:12` | `outputDir: 'test-results'` | `test-results` → `.artifacts/test-results` | `verify_configs`, `audit_playwright`, `audit_vite` |
| `playwright.config.ts:38` | `outputFolder: 'playwright-report'` in the `CI` HTML reporter | `playwright-report` → `.artifacts/playwright-report` | `verify_configs`, `audit_playwright`, `audit_vite` |
| `playwright.agent.config.ts:8` | `outputDir: 'test-results/agent-run'` | `test-results/agent-run` → `.artifacts/test-results/agent-run` | `verify_configs`, `audit_playwright`, `audit_vite` |
| `playwright.agent-live.config.ts:44` | `outputDir: 'test-results/agent-run-live'` | `test-results/agent-run-live` → `.artifacts/test-results/agent-run-live` | `verify_configs`, `audit_playwright`, `audit_vite` |
| `playwright.agent-colocation.config.ts:10` | `outputDir: 'test-results/agent-colocation'` | `test-results/agent-colocation` → `.artifacts/test-results/agent-colocation` | `verify_configs`, `audit_playwright`, `audit_vite` |
| `playwright.agentic.config.ts:13` | `const outDir = 'dist-agentic'` | `dist-agentic` → `dist-agentic` (keep) | `verify_configs`, `audit_playwright`, `audit_vite` |
| `playwright.agentic.config.ts:18` | `outputDir: 'test-results/agentic'` | `test-results/agentic` → `.artifacts/test-results/agentic` | `verify_configs`, `audit_playwright`, `audit_vite` |
| `playwright.agentic.config.ts:43` | `GIMPSHOP_BUILD_OUT_DIR=${outDir}` | `dist-agentic` → `dist-agentic` (keep; remains coupled to `outDir`) | `verify_configs`, `audit_playwright`, `audit_vite` |
| `playwright.agentic.config.ts:44` | `npm run preview -- --outDir ${outDir}` | `dist-agentic` → `dist-agentic` (keep; remains coupled to the build override) | `verify_configs`, `audit_playwright`, `audit_vite` |
| `playwright.docs.config.ts:10` | `outputDir: 'test-results/docs-screenshots'` | `test-results/docs-screenshots` → `.artifacts/test-results/docs-screenshots` | `verify_configs`, `audit_playwright`, `audit_vite` |
| `playwright.shipped-agent-run.config.ts:10` | `outputDir: 'test-results/shipped-agent-run'` | `test-results/shipped-agent-run` → `.artifacts/test-results/shipped-agent-run` | `verify_configs`, `audit_playwright`, `audit_vite` |

All six non-ordinary root configs use `reporter: 'list'` and therefore have no additional report
directory. The ordinary config's HTML reporter is conditional on `CI`; its `outputFolder` is the
single `playwright-report` consumer. `CI` only selects the reporter/retry/server-reuse behavior and
does not introduce another artifact root. The local-AI, Agent Run, and MCP environment entries in
`playwright.agent.config.ts:36-44` are execution switches, not generated-path overrides.

### Vite and Vitest configs

| baseline file:line | exact literal or expression | old → new under the current proposed split | found by |
|---|---|---|---|
| `vite.config.ts:70` | `process.env.GIMPSHOP_BUILD_OUT_DIR ?? 'dist'` | `dist` → `dist` (keep deploy contract; explicit override remains supported) | `verify_configs`, `audit_vite` |
| `vite.config.ts:108` | `resolve(import.meta.dirname, buildOutDir)` | selected `buildOutDir` → selected `buildOutDir` | `verify_configs`, `audit_vite` |
| `vite.config.ts:112` | `resolve(dist, '_headers')` | `dist/_headers` → selected `buildOutDir/_headers` | `verify_configs`, `audit_vite` |
| `vite.config.ts:123` | `resolve(dist, 'manifest.webmanifest')` | `dist/manifest.webmanifest` → selected `buildOutDir/manifest.webmanifest` | `verify_configs`, `audit_vite` |
| `vite.config.ts:124` | `resolve(dist, 'sw.js')` | `dist/sw.js` → selected `buildOutDir/sw.js` | `verify_configs`, `audit_vite` |
| `vite.config.ts:131-133` | `resolve(dist, 'sw.js')` | `dist/sw.js` → selected `buildOutDir/sw.js` | `verify_configs`, `audit_vite` |
| `vite.config.ts:152-153` | `resolve(dist, 'assets')`, `resolve(dist, 'litert-wasm')` | `dist/{assets,litert-wasm}` → selected `buildOutDir/{assets,litert-wasm}` | `verify_configs`, `audit_vite` |
| `vite.config.ts:157-191` | `resolve(dist, 'agent-lazy')` and every listed `*-lazy` root | `dist/<lazy-root>` → selected `buildOutDir/<lazy-root>` | `verify_configs`, `audit_vite` |
| `vite.config.ts:194` | `resolve(dist, 'precache-manifest.json')` | `dist/precache-manifest.json` → selected `buildOutDir/precache-manifest.json` | `verify_configs`, `audit_vite` |
| `vite.config.ts:882` | `outDir: buildOutDir` | `dist` → `dist` (keep as default; override remains the one source of truth) | `verify_configs`, `audit_vite` |
| `vite.config.ts:887` | `sourcemap: 'hidden'` | `dist/**/*.map` → selected `buildOutDir/**/*.map` | `verify_configs`, `audit_vite` |
| `vite.config.ts:894` | `sourcemapExcludeSources: true` | unchanged | `verify_configs`, `audit_vite` |
| `vitest.config.ts:55` | `reportsDirectory: './coverage'` | `coverage` → `.artifacts/coverage` | `verify_configs`, `audit_vite` |
| `vitest.config.ts:91` | `reporter: ['text-summary', 'html']` | the HTML report inherits `reportsDirectory`; no second literal | `verify_configs` (first-wave reports listed the base directory but did not call out this inherited reporter) |
| `vitest.parallel.config.ts:1-6` | `withTwoSourceWorkerProjects(base)` | inherits `coverage` → inherited `.artifacts/coverage` | `verify_configs`, `audit_vite` |

`vite.config.ts:39-44` also stamps the current git SHA into the build, and `vite.config.ts:133`
derives the service-worker cache version from that SHA. Those facts matter to an artifact comparison:
the orchestrator must hold the build identity constant (or use its planned patch-overlay comparison)
when comparing manifests. This verifier did not test byte parity.

The `PORT` reads at `vite.config.ts:876` and `:879` affect dev/preview ports only. `VITE_AGENTIC_BUILD`
selects the CSP/artifact mode but does not select a directory. `GIMPSHOP_BUILD_OUT_DIR` is the only
Vite output-directory environment override. In `playwright.agentic.config.ts`, the same `outDir`
variable is passed to both `GIMPSHOP_BUILD_OUT_DIR` and `vite preview --outDir`; changing one without
the other would build one directory and serve another.

No owned config references `ai-treatment-runs`. No owned config directly writes the root `dist`
directory outside the selected `buildOutDir`; the source-like `dist` substring in
`vite.config.ts:513` is part of `distinctness.ts`, not an artifact path.

## Corrections and unique findings

1. The first-wave `playwright.md:46-47` says the seven root configs account for “6 `test-results`
   consumers (one root plus five subdirectories).” This is false. The baseline has **7** consumers:
   one root plus **six** subdirectories (`agent-run`, `agent-run-live`, `agent-colocation`, `agentic`,
   `docs-screenshots`, and `shipped-agent-run`). The first-wave tables already list
   `playwright.agent-colocation.config.ts:10` and `playwright.shipped-agent-run.config.ts:10`; this
   is an arithmetic/prose correction, not a uniquely discovered reference. `verify_configs`
   independently recomputed the count, and both first-wave reports repeat the undercount in prose.
2. The first-wave `vite-vitest.md:81-83` says there are eight root-artifact literals, including five
   named `test-results` roots. The literal count is **nine** if each config literal is counted:
   seven `test-results` literals, one `dist-agentic` literal, and one `playwright-report` literal.
   The first-wave inventory table already contains the shipped-agent-run row; this is a count
   correction, not a reference found only by `verify_configs`.
3. `vitest.config.ts:91` selects the HTML reporter, which writes below the explicit
   `reportsDirectory` at `:55`; this is an inherited output behavior rather than another root
   literal. `verify_configs` recorded it so a move cannot update the directory while overlooking
   the reporter that consumes it.
4. The installed Vitest defaults at
   `node_modules/vitest/dist/chunks/defaults.B7q_naMc.js:6-12` exclude `**/dist/**`, but the generic
   test-runner exclusion is only `**/.{idea,git,cache,output,temp}/**`; a new `.artifacts` directory
   is not covered by that exact test-file exclusion. The repository's explicit test `include` list
   still does not collect artifact files, and the installed coverage defaults at `:20-27` exclude
   generic dot directories. This is a static finding; no test command was run.

The remaining config rows in both first-wave inventories were independently confirmed. No reference
was found by only one first-wave auditor and contradicted by this pass. The count corrections were
independently recomputed, while the unique additions from `verify_configs` are the Vitest HTML-report
inheritance row, the installed-defaults qualification, and the Rollup source-map evidence below.

## Why `dist-agentic` and `dist` should stay

The installed Rollup implementation confirms that relocating an output root one level deeper changes
source-map path bytes even when application sources remain unchanged:

- `node_modules/rollup/dist/es/shared/node-entry.js:20829-20842` resolves the generated map file from
  the configured output directory and file name.
- `:20711-20719` resolves each source against the original module directory.
- `:20733-20747` rewrites each map source with `relative(directory, source)` and removes only
  `sourcesContent` when `sourcemapExcludeSources` is enabled.
- `:20988-21005` shows that `sourcemap: 'hidden'` suppresses the JavaScript comment but still emits
  the map asset.

For example, a map under `dist-agentic/assets/` whose source is relative to `src/` gains one `../`
segment when the same output is moved under `.artifacts/dist-agentic/assets/`. The JS and runtime
relative imports may remain structurally valid, but the `.map` bytes and their hashes change. The
same applies to `dist`; it also has the deploy contract documented by the lane. Keeping both output
roots avoids a source-map rewrite and preserves the deploy/default path contract. The four remaining
generated roots in this config scope can use the central parent:

```text
coverage          → .artifacts/coverage
test-results      → .artifacts/test-results (including all six named subdirectories)
playwright-report → .artifacts/playwright-report
dist-agentic      → dist-agentic
dist              → dist
ai-treatment-runs → no config consumer found; its script consumer is outside this scope
```

This is a static dependency finding, not artifact parity proof. The orchestrator must perform the
before/after SHA-256 manifest comparison and the clean round-trip requested by the RH1 spec.

## Review of the implementation diff

The current config diff matches the chosen four-root mapping:

- Seven Playwright `outputDir` values now point under `.artifacts/test-results`, including the
  ordinary root and all six named subdirectories.
- The conditional ordinary Playwright HTML reporter now points at `.artifacts/playwright-report`.
- `vitest.config.ts:55` now points at `./.artifacts/coverage`.
- `vite.config.ts`, `vitest.parallel.config.ts`, all three experiment configs, and the agentic
  `dist-agentic` build/preview coupling are unchanged, as expected when `dist` and `dist-agentic`
  remain in place.

The read-only `git diff --stat -- playwright*.config.ts vite.config.ts vitest*.config.ts` showed
eight changed config files and nine line additions/deletions, exactly the seven Playwright files plus
the base Vitest config. No config diff changes a deploy output path or breaks the agentic build/preview
pair by inspection. Runtime behavior remains unverified.

## Verification status and risks

Status: **PASS for the assigned read-only config audit; blocked from runtime verification by the
lane scheduling rule.**

This verifier edited no source or config file; the implementation diff above was made by the owning
lane and only inspected here. No deployment was executed or verified. Builds, test suites,
Playwright runs, `npm run verify`, `npm run typecheck`, and `npm run docs:check` remain unverified and
are deferred to the orchestrator. Source-map byte identity, output-directory existence after a clean,
and the behavior of the relocated coverage/Playwright reporters also remain unverified until the
orchestrator's allowed verification window.
