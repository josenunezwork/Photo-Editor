# RH1 adversarial scripts and service-worker consumer verification

Verification date: 2026-09-09. Verifier: `verify_scripts_sw`. Baseline: `ff15e7f8495b51830dce60f4eca5f9363a45720a` (the working tree also contains an untracked `scripts/clean.mjs` from another lane; it was excluded from baseline conclusions). Scope: baseline `scripts/**`, excluding `*.test.*`, with `scripts/sw-build.ts` checked separately. This is a read-only audit; no product or source files were changed.

## Method and result

I independently searched the baseline for all six generated-directory names, exact `dist` path spellings, path construction (`resolve`, `join`, `relative`, `outDir`, `distPath`, and environment defaults), and service-worker output/manifest paths. The searches were:

```sh
git rev-parse HEAD
git grep -n -I -E '(coverage|dist-agentic|(^|[^[:alnum:]_-])dist([^[:alnum:]_-]|$)|test-results|ai-treatment-runs|playwright-report)' ff15e7f8 -- scripts ':!scripts/*.test.*' ':!scripts/sw-build.ts'
git grep -n -I -E '(coverage|dist-agentic|(^|[^[:alnum:]_-])dist([^[:alnum:]_-]|$)|test-results|ai-treatment-runs|playwright-report)' ff15e7f8 -- scripts/sw-build.ts
rg -n -S --glob '!*.test.*' --glob '!sw-build.ts' '(resolve\([^\n]*(dist|coverage|test-results|playwright-report|ai-treatment-runs|dist-agentic)|join\([^\n]*(dist|coverage|test-results|playwright-report|ai-treatment-runs|dist-agentic)|(?:outDir|outputDir|reportsDirectory|coverageDirectory|reportDir|reporter|GIMPSHOP_[A-Z_]+|PLAYWRIGHT_[A-Z_]+|VITEST_[A-Z_]+))' scripts
rg -n -S --glob '!*.test.*' '(dist/|coverage/|test-results/|playwright-report/|ai-treatment-runs/|dist-agentic/|\.\/dist|\.\/coverage|\.\/test-results|\.\/playwright-report|\.\/ai-treatment-runs|\.\/dist-agentic)' scripts
```

The baseline contains no `coverage`, `dist-agentic`, `test-results`, or `playwright-report` path in a non-test script. It contains the two `ai-treatment-runs` paths already listed by `audit_scripts`, and the `dist` consumers listed below. No executable generated-output consumer was missed. Two path-bearing documentation comments were absent from the first audit's row ranges; they are recorded as additions below. The additions do not introduce a new runtime consumer, but they must be included in a complete textual inventory.

## Original audit rows independently confirmed

The table preserves the original audit locations so the reconciliation can identify who found each reference. `audit_scripts` and `audit_sw` refer to `.codex/rh1-consumer-audit/scripts.md` and `service-worker.md` respectively. Every listed original row was found again by `verify_scripts_sw`.

| Baseline file:line | Literal, expression, or role | Original auditor | Verification by `verify_scripts_sw` | Relocation disposition |
|---|---|---|---|---|
| `scripts/ai-treatment-run.ts:112` | `outDir: './ai-treatment-runs'` | `audit_scripts` | Confirmed | Generated output default; candidate `.artifacts/ai-treatment-runs` if relocated |
| `scripts/ai-treatment-run.ts:145` | `./ai-treatment-runs/<run>/approval.json` in rollout usage text | `audit_scripts` | Confirmed | Update together with the default only if this directory moves |
| `scripts/agent-colocation-output.mjs:30` | `join(canonicalRoot, '.tmp', 'agent-colocation-dist')` | `audit_scripts` | Confirmed | Retain; nested `.tmp` canary output, not root `dist` |
| `scripts/check-command-palette-boundary.ts:4` | `resolve(process.cwd(), 'dist')` | `audit_scripts` | Confirmed | Deploy-artifact default; follows the `dist` verdict |
| `scripts/check-command-palette-boundary.ts:10` | `resolve(distPath, 'manifest.webmanifest')` | `audit_scripts` | Confirmed | Relative to caller-supplied artifact root |
| `scripts/check-command-palette-boundary.ts:13-15,19` | `assets`, `precache-manifest.json`, and `dist/assets` / `dist/precache-manifest.json` diagnostics | `audit_scripts` | Confirmed | Relative readers and diagnostics; follow artifact-root decision |
| [`scripts/check-project-mission-boundary.ts` (lines 4)](https://github.com/josenunezwork/Photo-Editor/blob/ff15e7f8495b51830dce60f4eca5f9363a45720a/scripts/check-project-mission-boundary.ts#L4) | `resolve(process.cwd(), 'dist')` | `audit_scripts` | Confirmed | Deploy-artifact default; follows the `dist` verdict |
| [`scripts/check-project-mission-boundary.ts` (lines 19-20,43,45)](https://github.com/josenunezwork/Photo-Editor/blob/ff15e7f8495b51830dce60f4eca5f9363a45720a/scripts/check-project-mission-boundary.ts#L19-L20) | `project-mission-lazy`, `assets`, `index.html`, and `precache-manifest.json` beneath `distPath` | `audit_scripts` | Confirmed | Relative readers |
| `scripts/check-segmentation-lazy-boundary.ts:4` | `resolve(process.cwd(), 'dist')` | `audit_scripts` | Confirmed | Deploy-artifact default; follows the `dist` verdict |
| `scripts/check-segmentation-lazy-boundary.ts:7,45-46,92,96` | `segmentation-lazy`, `assets`, `index.html`, and `precache-manifest.json` beneath `distPath` | `audit_scripts` | Confirmed | Relative readers |
| `scripts/inspect-hosted-dist.ts:7` | `resolve(root, 'dist')` | `audit_scripts` | Confirmed | Hosted artifact default |
| `scripts/inspect-hosted-dist.ts:11,37,58,60` | `resolve(dist, path)`, `manifest.webmanifest`, passed `dist`, and `filesBelow(dist)` | `audit_scripts` | Confirmed | Relative readers and hosted inspection root |
| `scripts/inspect-client-privacy-dist.ts:93-101,107,109,117,120,123,126,129,131,133,137,148` | `dist` API parameter, `relative(dist, ...)`, `_headers`, and `index.html` readers/diagnostics | `audit_scripts` | Confirmed | Parameterized artifact reader; caller default below controls root |
| `scripts/inspect-client-privacy-dist.ts:171` | `resolve(root, process.env.GIMPSHOP_PRIVACY_DIST ?? 'dist')` | `audit_scripts` | Confirmed | Preserve env override; default follows `dist` verdict |
| `scripts/check-bundle-budget.ts:45,156,210-211,1063,1289,1385,1397,1408,1433,1457,1505,1525,1529,1535,1653,1660,1819,1831` | `dist/assets`, `dist/index.html`, `dist/precache-manifest.json`, relative-path documentation, and diagnostics | `audit_scripts` | Confirmed | Textual documentation and diagnostic paths follow artifact-root decision |
| `scripts/check-bundle-budget.ts:1848-2053` | `dist` function parameters and `resolve(dist, ...)` readers for assets, manifests, LiteRT, and recursive scans | `audit_scripts` | Confirmed | Parameterized readers |
| `scripts/check-bundle-budget.ts:2072-2074` | `resolve(repoRoot, 'dist')` and `dist/ not found` | `audit_scripts` | Confirmed | Bundle-gate default and diagnostic |
| `scripts/check-bundle-budget.ts:2077-2113,2164` | Passes `dist` into report/evaluator readers and reports `dist/precache-manifest.json` | `audit_scripts` | Confirmed | Follows bundle-gate default |
| `scripts/chunk-policy.ts:54` | `dist/assets/` in the chunk-policy comment | `audit_scripts` | Confirmed | Documentation path |
| `scripts/chunk-policy.ts:61` | Historical label ``dist-854c5249`` | `audit_scripts` | Confirmed | Retain; immutable historical evidence label, not a live directory |
| `scripts/README.md:58,66` | `privacy:inspect:dist`, `agentic:inspect:dist`, and `hosted:inspect:dist` | `audit_scripts` | Confirmed | Command IDs and script index entries, not filesystem paths |
| `scripts/sw-build.ts:49-60` (literal at `:50`) | `dist/precache-manifest.json` documentation | `audit_sw` | Confirmed | Generated manifest documentation; emitted URLs remain scope-relative |
| `scripts/sw-build.ts:64-127` | Asset normalization and `./…` precache URL construction | `audit_sw` | Confirmed | Scope-relative manifest entries; never prefix with `.artifacts/` |
| `scripts/sw-build.ts:319-346` | `assets/`, `litert-wasm/`, `agent-lazy/`, and optional lazy roots fed to the manifest | `audit_sw` | Confirmed | Public artifact-relative roots, independent of filesystem parent |
| `scripts/sw-build.test.ts:73-74` | Reads checked-in `public/sw.js` | `audit_sw` | Confirmed | Not a generated-output consumer; retain `public/sw.js` |
| `tests/e2e/agent-run.shipped.browser.spec.ts:468-469` | Reads `dist/precache-manifest.json` | `audit_sw` | Confirmed | Outside this verifier's scripts scope; requires the tests-lane reconciliation |
| `tests/e2e/library-offline.agent-run.shipped.browser.spec.ts:272-273` | `GIMPSHOP_BUILD_OUT_DIR ?? 'dist'` plus `precache-manifest.json` | `audit_sw` | Confirmed | Outside this verifier's scripts scope; requires the tests-lane reconciliation |
| `scripts/check-bundle-budget.ts:1402-1409,1523-1535,1989-2004,2164-2169` | Artifact mode, manifest, and `dist/` diagnostics | `audit_sw` | Confirmed (overlaps rows above) | Follows bundle-gate default |
| `scripts/check-command-palette-boundary.ts:10-19` | Manifest and `assets` beneath a supplied artifact path | `audit_sw` | Confirmed (overlaps rows above) | Relative fixture/reader boundary |
| [`scripts/check-project-mission-boundary.ts` (lines 45)](https://github.com/josenunezwork/Photo-Editor/blob/ff15e7f8495b51830dce60f4eca5f9363a45720a/scripts/check-project-mission-boundary.ts#L45) | `precache-manifest.json` beneath a supplied artifact path | `audit_sw` | Confirmed (overlaps rows above) | Relative fixture/reader boundary |
| `scripts/check-segmentation-lazy-boundary.ts:96` | `precache-manifest.json` beneath a supplied artifact path | `audit_sw` | Confirmed (overlaps rows above) | Relative fixture/reader boundary |

## Additions found only by `verify_scripts_sw`

These are the only baseline matches that the prior scripts/service-worker audit did not identify at the exact location. The first two are path-bearing documentation comments. The remaining entries are deliberately classified as conceptual or source-name matches, so they are not relocation consumers.

| Baseline file:line | Exact literal / expression | Classification | Why it matters | Found by |
|---|---|---|---|---|
| `scripts/sw-build.ts:6` | `emitted dist/sw.js` | Path-bearing documentation comment | Documents the emitted worker alongside the manifest; no filesystem operation in `sw-build.ts` uses this string | `verify_scripts_sw` only |
| `scripts/check-bundle-budget.ts:2196` | `without touching dist/ on disk` | Path-bearing documentation comment | Describes the pure evaluator boundary; no reader or default is added | `verify_scripts_sw` only |
| `scripts/check-bundle-budget.ts:17` | `Dist scanners` | Conceptual section label | “Dist” is shorthand for distribution, not a path literal; no change required | `verify_scripts_sw` only |
| `scripts/check-bundle-budget.ts:463` | `coverage preflight` | Conceptual coverage term | Refers to a verification phase, not `coverage/` output | `verify_scripts_sw` only |
| `scripts/design-eval.ts:117` | `renderModel: 'lab-coverage-model'` | Model identifier | Contains `coverage` as a model name; it is not a generated directory | `verify_scripts_sw` only |
| `scripts/provider-cassette-corpus-claims.ts:202` | `wire-shape coverage is unaffected` | Prose | Coverage is test-evidence terminology, not `coverage/` output | `verify_scripts_sw` only |
| `scripts/smoke-hosted-deployment.ts:9` | `scripts/inspect-hosted-dist.ts` | Source-name reference | Names an inspector source file; it does not name its `dist` output path | `verify_scripts_sw` only |
| `scripts/inspect-client-privacy-dist.ts:168` | `endsWith('inspect-client-privacy-dist.ts')` | Self-identifying source-name check | Identifies the script entrypoint; it is not a generated directory | `verify_scripts_sw` only |
| `scripts/check-docs.ts:791` | `'Distort'` | UI category name | The filter category is unrelated to the `dist` artifact directory | `verify_scripts_sw` only |

The broad search also found `distinct` and `distribution` words in comments/messages and `test:coverage` / `*:inspect:dist` command IDs in `scripts/README.md` and `check-hosted-readiness.ts`. These are conceptual strings or command names; the latter were already recorded by `audit_scripts` as non-path matches. `scripts/clean.mjs` currently appears in the working-tree search with all six names, but it is untracked and absent from baseline `ff15e7f8`; it is intentionally excluded from this consumer comparison.

## Reconciliation conclusion

`audit_scripts` and `audit_sw` found every executable baseline path consumer in their listed scope. `verify_scripts_sw` found two omitted path-bearing comments and several omitted non-path matches, but no additional runtime path construction or output directory default. The only references found by exactly one audit pass are the additions in the preceding table (the prior auditors did not list them); all executable consumers in the original tables were found by both the named auditor and this verifier.

No files were moved or rewritten by this verification. No build, test suite, typecheck, docs check, `npm run verify`, deploy, or artifact comparison was run. The `dist` decision, relocation edits, clean-script safety execution, and deploy-surface proof remain unverified here and belong to the orchestrator's later gate.
