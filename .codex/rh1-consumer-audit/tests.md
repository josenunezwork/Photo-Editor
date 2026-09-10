# RH1 test consumer audit

Audit lane: `audit_tests`; baseline `ff15e7f8` (`codex/rh1`), 2026-09-09. Read-only
inspection with `rg`, `sed`, and `git`; no test/build/verify command was run.

The table covers literal generated-directory consumers in test files and test-runner
configuration, plus test code that reads the deploy artifact. `testInfo.outputPath(...)`
entries are classified as dynamic descendants of the configured Playwright `outputDir`;
their basename is a fixture/artifact name and does not independently name `test-results`.

| file:line | exact literal / symbol | role | old → new | recommendation | found-by |
|---|---|---|---|---|---|
| `vitest.config.ts:55` | `reportsDirectory: './coverage'` | Vitest generated coverage root | `coverage` → proposed artifacts coverage root | Rewrite if coverage is relocated; keep `coverage` if root is retained | audit_tests |
| `playwright.config.ts:12` | `outputDir: 'test-results'` | default Playwright generated result root | `test-results` → proposed artifacts test-results root | Rewrite together with all Playwright configs | audit_tests |
| `playwright.config.ts:38` | `outputFolder: 'playwright-report'` | HTML reporter output root | `playwright-report` → proposed artifacts report root | Rewrite if report is relocated | audit_tests |
| `playwright.shipped-agent-run.config.ts:10` | `outputDir: 'test-results/shipped-agent-run'` | shipped Agent Run result subtree | `test-results/shipped-agent-run` → proposed root/subtree | Rewrite with parent output root; preserve suffix | audit_tests |
| `playwright.agent.config.ts:8` | `outputDir: 'test-results/agent-run'` | Agent Run result subtree | `test-results/agent-run` → proposed root/subtree | Rewrite with parent output root; preserve suffix | audit_tests |
| `playwright.agent-live.config.ts:44` | `outputDir: 'test-results/agent-run-live'` | live Agent Run result subtree | `test-results/agent-run-live` → proposed root/subtree | Rewrite with parent output root; preserve suffix | audit_tests |
| `playwright.agent-colocation.config.ts:10` | `outputDir: 'test-results/agent-colocation'` | colocation result subtree | `test-results/agent-colocation` → proposed root/subtree | Rewrite with parent output root; preserve suffix | audit_tests |
| `playwright.agentic.config.ts:18` | `outputDir: 'test-results/agentic'` | agentic result subtree | `test-results/agentic` → proposed root/subtree | Rewrite with parent output root; preserve suffix | audit_tests |
| `playwright.docs.config.ts:10` | `outputDir: 'test-results/docs-screenshots'` | docs screenshot result subtree | `test-results/docs-screenshots` → proposed root/subtree | Rewrite with parent output root; preserve suffix | audit_tests |
| `playwright.agentic.config.ts:13` | `const outDir = 'dist-agentic'` | agentic build directory consumed by Playwright web server | `dist-agentic` → proposed agentic artifact root | Rewrite only with the agentic build producer and webServer command | audit_tests |
| `tests/e2e/agent-run.shipped.browser.spec.ts:436` | `join(process.cwd(), 'dist')` | shipped browser test scans built deploy artifact | `dist` → proposed deploy artifact root | Rewrite only if `dist` moves; this is a deploy-surface coupling | audit_tests |
| `tests/e2e/agent-run.shipped.browser.spec.ts:468` | `join(process.cwd(), 'dist', 'precache-manifest.json')` | shipped browser test reads deploy manifest | `dist/precache-manifest.json` → proposed deploy artifact path | Rewrite only if `dist` moves; retain manifest suffix | audit_tests |
| `tests/e2e/agent-run.agentic.browser.spec.ts:723` | `join(process.cwd(), 'dist-agentic')` | agentic browser test reads built artifact | `dist-agentic` → proposed agentic artifact root | Rewrite with agentic producer/config | audit_tests |
| `tests/e2e/agent-run.agentic.browser.spec.ts:728` | `'dist-agentic/index.html ...'` | assertion message naming artifact | `dist-agentic/index.html` → proposed agentic artifact path | Update diagnostic text with path move | audit_tests |
| `tests/e2e/agent-run.agentic.browser.spec.ts:731` | `'dist-agentic/_headers ...'` | assertion message naming artifact | `dist-agentic/_headers` → proposed agentic artifact path | Update diagnostic text with path move | audit_tests |
| `tests/e2e/geometry-lazy.agent-run.agentic.browser.spec.ts:431` | `join(process.cwd(), 'dist-agentic')` | agentic browser test reads built artifact | `dist-agentic` → proposed agentic artifact root | Rewrite with agentic producer/config | audit_tests |
| `tests/e2e/cr8-critic-calibration.editor-canary.spec.ts:80` | `` `test-results/` `` | documentation comment describing Playwright output | `test-results/` → proposed result root | Update comment if relocated; not runtime | audit_tests |

Dynamic Playwright output consumers found (no root literal to rewrite):

`tests/e2e/cc-resource-boundaries.agent-run.browser.spec.ts:145`,
`creative-regions.agent-run.browser.spec.ts:150,211,300`,
`cc-directions.agent-run.browser.spec.ts:61,109,139,162`,
`cc-local-continuity.agent-run.shipped.browser.spec.ts:90`,
`cc-first-correction.agent-run.browser.spec.ts:144,186,209,222,351`,
`cc-reference-continuity.agent-run.browser.spec.ts:97,105`,
`cc-instruments.agent-run.browser.spec.ts:85,167`,
`agent-run.agentic.browser.spec.ts:866,991,1476,1526`,
`geometry-lazy.agent-run.agentic.browser.spec.ts:522`,
`docs-screenshots.spec.ts:160,696`,
`rf2-text.editor-canary.spec.ts:333`, `editor-canary.spec.ts:267,523,737,1042,1620,1663,1734,1768,1836`,
`rf2-geometry.editor-canary.spec.ts:154,563`, and `cp-acceptance-fixtures.ts:20`.
These resolve under Playwright’s configured `outputDir`, so relocation is centralized in the
configs rather than in each basename.

Fixture/temp classifications (not generated root consumers):

`scripts/check-command-palette-boundary.test.ts:12-26` and
`scripts/check-segmentation-lazy-boundary.test.ts:32-83` use a local variable named `dist`
for `mkdtempSync(...)` temporary fixtures; it is not the repository `dist` directory and must
not be rewritten. `scripts/agent-colocation.contract.test.ts:56-66` uses `.tmp/*-dist`
fixtures owned by that contract, also unrelated. `tests/e2e/*` `testInfo.outputPath` basenames
are test artifacts under Playwright’s output root, not standalone root directories.

Adversarial cross-check performed by targeted searches:

* Exact generated-root search across `tests`, `scripts`, and `src` found the rows above plus
  the config rows; no additional test-owned literal for `coverage`, `test-results`,
  `playwright-report`, `dist-agentic`, or `ai-treatment-runs` was found.
* `ai-treatment-runs` has no test-file consumer; its only matching producer literal is
  `scripts/ai-treatment-run.ts`, outside this lane.
* `dist` has additional script/config/workflow/docs consumers outside this lane; this audit
  does not claim that list complete.

Evidence commands:

```sh
rg -n 'coverage|test-results|playwright-report|dist-agentic|ai-treatment-runs' --glob '*playwright*.config.ts' --glob 'vitest*.config.ts' --glob 'vite.config.ts' --glob 'package.json' --glob '.gitignore' .
rg -n "resolve[^\n]*['\"]dist['\"]|join[^\n]*['\"]dist['\"]|['\"]dist-agentic|['\"]test-results|['\"]playwright-report|['\"]coverage" --glob '*.{test,spec}.{ts,tsx}' --glob 'scripts/*.ts' --glob 'tests/**/*.ts' .
```

Risks and unknowns: Playwright may derive additional output locations from imported config
helpers or CLI flags not exposed by these literals; inspect each config’s complete `webServer`
and reporter sections before changing paths. No test suite, typecheck, docs check, build, artifact
manifest comparison, or deploy was run; all generated-path conclusions remain unverified at runtime.
