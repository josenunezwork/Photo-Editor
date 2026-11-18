# RH1 scripts consumer audit

Audit date: 2026-09-09. Scope: `scripts/**`, excluding `scripts/sw-build.ts` and all `*.test.*` files. Auditor: `audit_scripts`.

## Concrete generated-path references

| File:line | Exact literal / path expression | Role | Old -> new / disposition | Found by |
|---|---|---|---|---|
| `scripts/ai-treatment-run.ts:112` | `outDir: './ai-treatment-runs'` | producer default | `./ai-treatment-runs` -> pending root verdict (candidate `.artifacts/ai-treatment-runs`) | found-by audit_scripts |
| `scripts/ai-treatment-run.ts:145` | `./ai-treatment-runs/<run>/approval.json` | user-facing consumer/example | same as above | found-by audit_scripts |
| `scripts/agent-colocation-output.mjs:30` | `join(canonicalRoot, '.tmp', 'agent-colocation-dist')` | producer default | retain: this is a nested temporary canary output, not root `dist` | found-by audit_scripts |
| `scripts/check-command-palette-boundary.ts:4` | `resolve(process.cwd(), 'dist')` | consumer default | `dist` -> retain pending root verdict; deploy artifact boundary | found-by audit_scripts |
| `scripts/check-command-palette-boundary.ts:10` | `resolve(distPath, 'manifest.webmanifest')` | consumer | relative to chosen dist root; no independent root path | found-by audit_scripts |
| `scripts/check-command-palette-boundary.ts:13-15,19` | `assets`, `precache-manifest.json`, diagnostic strings `dist/assets`, `dist/precache-manifest.json` | consumer/diagnostics | retain path semantics if `dist` stays; otherwise update diagnostics with destination | found-by audit_scripts |
| [`scripts/check-project-mission-boundary.ts` (lines 4)](https://github.com/josenunezwork/Photo-Editor/blob/ff15e7f8495b51830dce60f4eca5f9363a45720a/scripts/check-project-mission-boundary.ts#L4) | `resolve(process.cwd(), 'dist')` | consumer default | `dist` -> retain pending root verdict; deploy artifact boundary | found-by audit_scripts |
| [`scripts/check-project-mission-boundary.ts` (lines 19-20,43,45)](https://github.com/josenunezwork/Photo-Editor/blob/ff15e7f8495b51830dce60f4eca5f9363a45720a/scripts/check-project-mission-boundary.ts#L19-L20) | `project-mission-lazy`, `assets`, `index.html`, `precache-manifest.json` under `distPath` | consumer | relative to chosen dist root | found-by audit_scripts |
| `scripts/check-segmentation-lazy-boundary.ts:4` | `resolve(process.cwd(), 'dist')` | consumer default | `dist` -> retain pending root verdict; deploy artifact boundary | found-by audit_scripts |
| `scripts/check-segmentation-lazy-boundary.ts:7,45-46,92,96` | `segmentation-lazy`, `assets`, `index.html`, `precache-manifest.json` under `distPath` | consumer | relative to chosen dist root | found-by audit_scripts |
| `scripts/inspect-hosted-dist.ts:7` | `resolve(root, 'dist')` | consumer default | `dist` -> retain pending root verdict; hosted deploy artifact | found-by audit_scripts |
| `scripts/inspect-hosted-dist.ts:11,37,58,60` | `resolve(dist, path)`, `manifest.webmanifest`, passed `dist`, `filesBelow(dist)` | consumer | relative to chosen dist root | found-by audit_scripts |
| `scripts/inspect-client-privacy-dist.ts:93-101,107,109,117,120,123,126,129,131,133,137,148` | `dist` parameter and relative artifact diagnostics; `_headers`, `index.html` | consumer API and diagnostics | parameterized; caller default below is root `dist` | found-by audit_scripts |
| `scripts/inspect-client-privacy-dist.ts:171` | `resolve(root, process.env.GIMPSHOP_PRIVACY_DIST ?? 'dist')` | consumer default/env override | `dist` -> retain pending root verdict; preserve `GIMPSHOP_PRIVACY_DIST` override | found-by audit_scripts |
| `scripts/check-bundle-budget.ts:45,156,210-211,1063,1289,1385,1397,1408,1433,1457,1505,1525,1529,1535,1653,1660,1819,1831` | `dist/assets/*.js`, `dist/assets/index-*.js.map`, `dist/index.html`, `dist/precache-manifest.json`, `dist/assets`, and diagnostics mentioning `dist` | comments/diagnostics/spec narrative | update only if root artifact moves; otherwise retain | found-by audit_scripts |
| `scripts/check-bundle-budget.ts:1848-2053` | `dist` function parameters and `resolve(dist, ...)` readers for `assets`, `index.html`, manifests, `litert-wasm`, recursive artifact scans | consumer implementation | parameterized readers; top-level default below determines root | found-by audit_scripts |
| `scripts/check-bundle-budget.ts:2072-2074` | `resolve(repoRoot, 'dist')` and `dist/ not found` | consumer default/diagnostic | `dist` -> retain pending root verdict; bundle gate contract | found-by audit_scripts |
| `scripts/check-bundle-budget.ts:2077-2113,2164` | passes `dist` to all report/evaluator readers; `dist/precache-manifest.json` diagnostic | consumer implementation/diagnostic | follows top-level default | found-by audit_scripts |
| `scripts/chunk-policy.ts:54` | `dist/assets/` | comment documenting output boundary | retain or update with destination | found-by audit_scripts |
| `scripts/chunk-policy.ts:61` | ``dist-854c5249`` | historical baseline label | retain: immutable historical evidence label, not a live directory | found-by audit_scripts |
| `scripts/README.md:58,66` | command names `privacy:inspect:dist`, `agentic:inspect:dist`, `hosted:inspect:dist` | script index/command names | retain: command IDs, not filesystem paths | found-by audit_scripts |

## Non-path matches / false positives

`coverage` in `scripts/README.md:23,27,29`, `scripts/check-hosted-readiness.ts:398`, and `scripts/check-architecture-map.ts:21` refers to coverage mode or prose, not a `coverage/` directory. `scripts/check-hosted-readiness.ts:295,322,352,376` refers to the `inspect-hosted-dist` script and npm command names, not an artifact path. `scripts/inspect-hosted-dist.ts:4` is an import basename. `scripts/ai-treatment-run.ts`'s `--approved-artifact` option is a caller-supplied file under the run directory, covered by the default above. No `test-results`, `playwright-report`, or `dist-agentic` filesystem references were found in the in-scope scripts after excluding tests and `sw-build.ts`.

## Evidence and limits

Commands run (read-only):

```sh
rg --files scripts | sort
rg -n -S --glob '!sw-build.ts' --glob '!*.test.*' '(coverage|dist-agentic|dist|test-results|ai-treatment-runs|playwright-report)' scripts
rg -n -S --glob '!*.test.*' '(outDir|outputDir|reportsDirectory|reporter|coverageDirectory|GIMPSHOP_.*(DIST|DIR)|PLAYWRIGHT|VITEST)' scripts
```

No build, test, typecheck, docs check, deploy, or generated-artifact comparison was run. This is a read-only consumer inventory; the parent must reconcile it with other category audits and decide whether `dist` remains the deploy contract.
