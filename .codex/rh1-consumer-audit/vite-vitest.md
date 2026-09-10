# RH1 consumer audit — Vite, Vitest, and adjacent Playwright configs

Auditor: `audit_vite`
Date: 2026-09-09
Scope: `vite.config.ts`, `vitest.config.ts`, `vitest.parallel.config.ts`, and the seven root
Playwright configs named by the assignment. No build, test, typecheck, or verification command was
run.

## Evidence and method

Commands run:

```sh
sed -n '1,240p' .codex/rh1-repo-root-hygiene.md
sed -n '1,220p' docs/agents/moving-files.md
sed -n '1,180p' docs/agents/spec-authoring.md
rg --files -g 'vite.config.ts' -g 'vitest*.config.ts' -g 'playwright*.config.ts'
rg -n -C 2 "coverage|dist-agentic|dist|test-results|ai-treatment-runs|playwright-report|sourcemap|reportsDirectory|outputDir|root:|resolve|process\.env|ARTIFACT|VITE" vite.config.ts vitest*.config.ts playwright*.config.ts experiments/*/playwright*.ts
nl -ba vite.config.ts ...; nl -ba vitest.config.ts ...; nl -ba vitest.parallel.config.ts
```

The `rg --files` result contains seven root configs: `playwright.config.ts`,
`playwright.agent.config.ts`, `playwright.agent-live.config.ts`,
`playwright.agent-colocation.config.ts`, `playwright.agentic.config.ts`,
`playwright.docs.config.ts`, and `playwright.shipped-agent-run.config.ts`. It also found two
experiment configs; those use absolute `/private/tmp/...` evidence directories and are outside the
root-artifact relocation scope. There are no generated-directory path consumers in
`vitest.parallel.config.ts`; it inherits the complete base config through
`withTwoSourceWorkerProjects(base)`.

## Consumer inventory

| file:line | exact literal / expression | role | recommendation | old → new (pending root verdict) | found-by |
|---|---|---|---|---|---|
| `vite.config.ts:70` | `process.env.GIMPSHOP_BUILD_OUT_DIR ?? 'dist'` | Vite build output default, with an explicit environment override used by agentic verification | Keep `dist` unless the deploy contract is deliberately migrated; if moving, make the default and all deploy/readers agree | `dist` → `dist` (recommended pending central verdict) | `audit_vite` |
| `vite.config.ts:108` | `resolve(import.meta.dirname, buildOutDir)` | closeBundle root for post-build rewrites; follows `GIMPSHOP_BUILD_OUT_DIR` | Must remain derived from the same output variable; do not hard-code a second artifact root | `buildOutDir` → `buildOutDir` | `audit_vite` |
| `vite.config.ts:112` | `resolve(dist, '_headers')` | rewrites emitted CSP header in the selected output | No independent move; follows selected build output | `dist/_headers` → `selected buildOutDir/_headers` | `audit_vite` |
| `vite.config.ts:123` | `resolve(dist, 'manifest.webmanifest')` | hosted-mode cleanup in selected output | No independent move; follows selected build output | `dist/manifest.webmanifest` → `selected buildOutDir/manifest.webmanifest` | `audit_vite` |
| `vite.config.ts:124` | `resolve(dist, 'sw.js')` | hosted-mode worker replacement in selected output | No independent move; follows selected build output | `dist/sw.js` → `selected buildOutDir/sw.js` | `audit_vite` |
| `vite.config.ts:131-133` | `resolve(dist, 'sw.js')` | standalone service-worker version rewrite | No independent move; follows selected build output | `dist/sw.js` → `selected buildOutDir/sw.js` | `audit_vite` |
| `vite.config.ts:152-153` | `resolve(dist, 'assets')`, `resolve(dist, 'litert-wasm')` | emitted runtime files used to generate precache manifest | No independent move; preserve relative paths inside whichever output root is selected | `dist/{assets,litert-wasm}` → `selected buildOutDir/{assets,litert-wasm}` | `audit_vite` |
| `vite.config.ts:157-191` | `resolve(dist, 'agent-lazy')` and all listed `*-lazy` roots | emitted lazy chunks used to generate precache manifest | No independent move; preserve child directory names and manifest semantics | `dist/<lazy-root>` → `selected buildOutDir/<lazy-root>` | `audit_vite` |
| `vite.config.ts:194` | `resolve(dist, 'precache-manifest.json')` | writes standalone precache manifest | No independent move; output root must match Vite's `outDir` | `dist/precache-manifest.json` → `selected buildOutDir/precache-manifest.json` | `audit_vite` |
| `vite.config.ts:882` | `outDir: buildOutDir` | Vite's authoritative output directory | Keep the one source of truth; relocation, if approved, changes only the default/consumer contract | `dist` → `dist` (recommended pending central verdict) | `audit_vite` |
| `vite.config.ts:887` | `sourcemap: 'hidden'` | emits `.map` files without `sourceMappingURL` in deployed JS | No root relocation implication; hidden maps are still output bytes and must follow the selected output directory | `dist/**/*.map` → `selected buildOutDir/**/*.map` | `audit_vite` |
| `vite.config.ts:894` | `sourcemapExcludeSources: true` | excludes `sourcesContent` from maps | No change; preserves artifact byte/security policy | unchanged | `audit_vite` |
| `vitest.config.ts:55` | `reportsDirectory: './coverage'` | V8 coverage report output | Relocate to the central artifact parent if deliverable 2 proceeds | `coverage` → `.artifacts/coverage` | `audit_vite` |
| `vitest.config.ts:44-45` | `configDefaults.exclude.filter(...)` | retains Vitest defaults, including default `dist` exclusion and dot-directory exclusion | If `dist` moves, verify whether the default glob still excludes the new directory; explicit exclusion may be needed. Do not remove the existing `dist` exclusion casually | default `dist` exclusion → explicit destination exclusion if required | `audit_vite` |
| `vitest.parallel.config.ts:1-6` | `withTwoSourceWorkerProjects(base)` | alternate runner inherits base coverage output and exclusions | No direct path edit; central change belongs in `vitest.config.ts` and is inherited here | inherited `coverage` → inherited `.artifacts/coverage` | `audit_vite` |
| `playwright.config.ts:12` | `outputDir: 'test-results'` | ordinary Playwright test artifacts | Relocate to central artifact parent if deliverable 2 proceeds | `test-results` → `.artifacts/test-results` | `audit_vite` |
| `playwright.config.ts:38` | `outputFolder: 'playwright-report'` | CI HTML report output | Relocate to central artifact parent if deliverable 2 proceeds | `playwright-report` → `.artifacts/playwright-report` | `audit_vite` |
| `playwright.agent.config.ts:8` | `outputDir: 'test-results/agent-run'` | Agent Run Playwright output | Relocate under the same central parent; retain the suffix to avoid collisions | `test-results/agent-run` → `.artifacts/test-results/agent-run` | `audit_vite` |
| `playwright.agent-live.config.ts:44` | `outputDir: 'test-results/agent-run-live'` | live Agent Run output | Relocate under the same central parent; retain suffix | `test-results/agent-run-live` → `.artifacts/test-results/agent-run-live` | `audit_vite` |
| `playwright.agent-colocation.config.ts:10` | `outputDir: 'test-results/agent-colocation'` | Agent colocation output | Relocate under the same central parent; retain suffix | `test-results/agent-colocation` → `.artifacts/test-results/agent-colocation` | `audit_vite` |
| `playwright.agentic.config.ts:13` | `const outDir = 'dist-agentic'` | agentic build output root, separate from standalone `dist` | Relocate if central artifact move is approved; this is not the deploy `dist` contract | `dist-agentic` → `.artifacts/dist-agentic` | `audit_vite` |
| `playwright.agentic.config.ts:18` | `outputDir: 'test-results/agentic'` | agentic Playwright output | Relocate under central parent; retain suffix | `test-results/agentic` → `.artifacts/test-results/agentic` | `audit_vite` |
| `playwright.agentic.config.ts:43-44` | `GIMPSHOP_BUILD_OUT_DIR=${outDir}`, `--outDir ${outDir}` | passes agentic output root to build and preview | Must update as one pair with `outDir`; changing only one breaks build/preview parity | `dist-agentic` → `.artifacts/dist-agentic` | `audit_vite` |
| `playwright.docs.config.ts:10` | `outputDir: 'test-results/docs-screenshots'` | docs screenshot test output | Relocate under central parent; retain suffix | `test-results/docs-screenshots` → `.artifacts/test-results/docs-screenshots` | `audit_vite` |
| `playwright.shipped-agent-run.config.ts:10` | `outputDir: 'test-results/shipped-agent-run'` | shipped Agent Run output | Relocate under central parent; retain suffix | `test-results/shipped-agent-run` → `.artifacts/test-results/shipped-agent-run` | `audit_vite` |

## Findings and risks

`dist` is an output contract in this config, not merely a directory spelling. The default is
selected at `vite.config.ts:70`, passed to `build.outDir` at line 882, and also controls every
closeBundle rewrite and precache scan. `GIMPSHOP_BUILD_OUT_DIR` is an intentional override, and
the agentic Playwright config uses it in both the build command and preview command. A central move
must therefore preserve the variable's absolute/relative resolution semantics and update the
deploy consumers audited by other lanes.

The service-worker closeBundle code excludes `.map` files from the precache manifest (`vite.config.ts:138-147`) while Vite still emits hidden maps. A relocation must move the complete output tree,
including hidden maps, without adding them to the runtime precache list. `sourcemapExcludeSources`
also remains part of the artifact policy; changing output location must not be treated as permission
to change source-map contents.

Vitest's explicit `reportsDirectory` is the only direct coverage output path in these configs.
`vitest.parallel.config.ts` inherits it, so editing both would risk divergence. The base config's
default exclusion logic explicitly preserves Vitest's `dist` exclusion; a new `.artifacts` parent is
already a dot-directory and may be covered by the default dot-directory pattern, but this should be
checked by the orchestrator's verification rather than inferred from the comment.

The seven root Playwright configs have eight root-artifact literals: one ordinary `test-results`
root, five named `test-results/...` roots, one agentic `dist-agentic` root, and one CI-only
`playwright-report` folder. The two experiment configs found by the file-list search write to
absolute `/private/tmp/...` paths and are deliberately not candidates for `.artifacts` relocation.

No source files were moved and no source-pin command was needed for this config-only audit. No
deployment, build, test suite, typecheck, `docs:check`, or artifact manifest comparison was run.
