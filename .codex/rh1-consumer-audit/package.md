# RH1 package and script-index audit

Audit lane: `audit_package`
Baseline: `ff15e7f8` (`codex/rh1`)
Date: 2026-09-09
Mode: read-only discovery except this audit note

## Findings

`package.json` contains no direct output-directory assignment for the six RH1 artifact
directories. Its relevant consumers are command aliases and dependency wiring:

| File:line | Exact literal / command | Role | Old → candidate new | Found by |
|---|---|---|---|---|
| `package.json:16` | `npm run test:coverage` and `privacy:inspect:dist` in `verify:full` | aggregate acceptance; coverage writes through Vitest, privacy inspector defaults to `dist` | `coverage` → `.artifacts/coverage`; `dist` → `dist` pending deploy-surface verdict | audit_package |
| `package.json:21` | `vitest run --coverage --no-file-parallelism` | canonical coverage producer; output is configured by `vitest.config.ts` | `coverage` → `.artifacts/coverage` if relocated | audit_package |
| `package.json:24` | `playwright test` | default Playwright producer; output is configured by `playwright.config.ts` | `test-results` / `playwright-report` → `.artifacts/test-results` / `.artifacts/playwright-report` if relocated | audit_package |
| `package.json:25` | `playwright test --config=playwright.agent.config.ts` | Agent Run Playwright producer | `test-results/agent-run` → `.artifacts/test-results/agent-run` if relocated | audit_package |
| `package.json:28` | `playwright test --config=playwright.agentic.config.ts` | agentic build and browser producer; config owns `dist-agentic` and `test-results/agentic` | `dist-agentic` → `.artifacts/dist-agentic`; `test-results/agentic` → `.artifacts/test-results/agentic` if relocated | audit_package |
| `package.json:30` | `vite-node scripts/check-docs.ts` | documentation gate; its script index requires script rows | no artifact path | audit_package |
| `package.json:40-44` | `hosted:inspect:dist`, `privacy:inspect:dist`, `hosted:build`, `agentic:build`, `agentic:inspect:dist` | build inspection aliases; inspectors consume `dist` unless environment override is supplied | `dist` → `dist` pending deploy-surface verdict; agentic inspector currently follows `GIMPSHOP_PRIVACY_DIST` and has no package-level default override | audit_package |
| `package.json:58` | `vite-node scripts/ai-treatment-run.ts` | AI Treatment producer; script default is `./ai-treatment-runs` | `ai-treatment-runs` → `.artifacts/ai-treatment-runs` if relocated | audit_package |
| `package.json:96` | `vitest run --changed` | fast test producer; inherits Vitest coverage/report configuration only when coverage is requested | no direct path; inherited `coverage` → `.artifacts/coverage` if relocated | audit_package |

The dependency `@vitest/coverage-v8` at `package.json:130` is not itself a path consumer.

## Script index consumers

`scripts/README.md` is the maintained script index and has these artifact-related rows:

| File:line | Exact literal / alias | Role | Old → candidate new | Found by |
|---|---|---|---|---|
| `scripts/README.md:23` | `verify:full` | documents coverage, browser suites, privacy and bundle checks | inherited outputs as above; wording has no literal directory | audit_package |
| `scripts/README.md:27` | `test:coverage` | documents Vitest coverage output indirectly | `coverage` → `.artifacts/coverage` if relocated | audit_package |
| `scripts/README.md:30` | `test:e2e` and Agent Run aliases | documents Playwright producers indirectly | `test-results` / `playwright-report` → `.artifacts/...` if relocated | audit_package |
| `scripts/README.md:32` | `hosted:build`, `agentic:build` | documents artifact build compositions indirectly | `dist` remains pending; `dist-agentic` → `.artifacts/dist-agentic` if relocated | audit_package |
| `scripts/README.md:58` | `privacy:inspect:dist`, `agentic:inspect:dist` | documents privacy inspector aliases | `dist` remains pending; agentic target follows its environment/config path | audit_package |
| `scripts/README.md:66` | `hosted:inspect:dist` | documents hosted inspector | `dist` remains pending deploy-surface verdict | audit_package |
| `scripts/README.md:94` | `automation:ai-treatment-run` | documents AI Treatment producer | `ai-treatment-runs` → `.artifacts/ai-treatment-runs` if relocated | audit_package |

## Inherited defaults and CLI paths

- `vitest.config.ts:55` sets `reportsDirectory: './coverage'`; this is the actual coverage
  path behind `package.json:21` and `:96`.
- `scripts/ai-treatment-run.ts:112` defaults `outDir` to `./ai-treatment-runs`; `:145` embeds
  `./ai-treatment-runs/<run>/approval.json` in help text; `:151`, `:1054`, and `:1218` resolve
  and create run roots. The CLI `--out-dir` remains an explicit override and should continue to
  work after any default relocation.
- `scripts/inspect-client-privacy-dist.ts:171` defaults to `resolve(root, 'dist')`, overridable
  with `GIMPSHOP_PRIVACY_DIST`; package aliases do not provide a second default.
- `scripts/inspect-hosted-dist.ts:7` hard-codes `resolve(root, 'dist')`; relocation would require
  a source edit, not only package-script changes.
- `playwright.agentic.config.ts:13` sets `outDir = 'dist-agentic'`; `:18` writes
  `test-results/agentic`; `:43-44` passes both paths to build and preview. This is a coupled
  generated artifact and browser-serving path.
- `vite.config.ts:70` defaults `GIMPSHOP_BUILD_OUT_DIR` to `dist`; package build aliases inherit
  this. `vite.config.ts:108-194` reads and rewrites files under the selected output directory.

## Recommendation and risks

No npm alias needs removal or rewiring. A safe additive `clean` alias may own the six generated
directories, but it must not delete `node_modules`, follow symlinks, or broaden into arbitrary
user-selected `--out-dir` values. `dist` remains a deploy-contract candidate and should be decided
only after reconciliation with `netlify.toml`, all workflows, and every other consumer. The
agentic path is coupled to a Playwright web server and privacy/build inspection; relocating it
requires coordinated config, test, and ignore updates. The package/script-index audit alone does
not prove any relocation safe.

## Evidence commands

```sh
nl -ba package.json | sed -n '1,260p'
nl -ba scripts/README.md | sed -n '1,100p'
rg -n --hidden --glob '!node_modules/**' --glob '!*.test.ts' --glob '!*.spec.ts' \
  '(ai-treatment-runs|dist-agentic|test-results|playwright-report|coverage|GIMPSHOP_.*DIST|reportsDirectory|outputDir|outDir)' \
  scripts package.json playwright*.config.ts vitest*.config.ts vite.config.ts .gitignore
```

Not run by instruction: builds, test suites, `npm run verify`, `typecheck`, `docs:check`, deploys,
or artifact manifest comparisons.
