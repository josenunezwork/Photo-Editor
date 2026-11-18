# RH1 independent verification: docs and tests consumers

Status: **FAIL for audit completeness; no product edit proposed.** Independent verification on
2026-09-09 against baseline `ff15e7f8` (`codex/rh1`) found omissions in both `audit_docs` and
`audit_tests`. The omissions are listed below with exact baseline file and line locations. This
report is the only file changed by this verification lane.

## Scope and method

I read `.codex/rh1-repo-root-hygiene.md`, `docs/agents/moving-files.md`, the relevant AGENTS.md
session-hygiene/guardrail sections, `docs/agents/spec-authoring.md`, `docs/DEPLOYMENT.md`,
`netlify.toml`, and the three workflow files. I then independently searched the baseline tree for
	all six artifact names and path forms in `docs/**`, root Markdown, `tests/**`, and every
`*.test.*` file. Baseline path claims were checked with `git grep`/`git show` at `ff15e7f8`;
working-tree `rg` searches were supplementary and are identified below where they encountered
turn-owned new files. I also searched every `testInfo.outputPath(...)` call because those outputs
are descendants of Playwright's configured result root even when the root name is absent from the
test.

Commands run (read-only except for creating this report):

```sh
git status --short --branch
git grep -n 'dist-agentic' ff15e7f8 -- tests '*.test.*'
git grep -n 'test-results' ff15e7f8 -- tests '*.test.*'
git grep -n 'outputPath' ff15e7f8 -- tests '*.test.*'
git show ff15e7f8:scripts/clean.test.ts >/dev/null 2>&1
git grep -n -E 'dist/|dist-agentic|test-results|ai-treatment-runs|playwright-report|coverage/|\\./coverage' ff15e7f8 -- docs README.md AGENTS.md CLAUDE.md GIMP_ALGORITHMS.md PLAN.md CHANGELOG.md
rg -n -e 'dist-agentic' -e 'test-results' -e 'ai-treatment-runs' -e 'playwright-report' -e 'dist/' -e 'coverage/' -e './coverage' tests --glob '!tests/runner/**'
rg -n -e 'dist-agentic' -e 'test-results' -e 'ai-treatment-runs' -e 'playwright-report' -e 'dist/' -e 'coverage/' -e './coverage' --glob '*.test.*' --glob '!node_modules/**' --glob '!tests/runner/**' .
rg -n '\bdist\b|dist-agentic|test-results|ai-treatment-runs|playwright-report|coverage/' tests --glob '!tests/runner/**'
rg -n '\bdist\b|dist-agentic|test-results|ai-treatment-runs|playwright-report|coverage/' --glob '*.test.*' --glob '!node_modules/**' --glob '!tests/runner/**' .
rg -n 'outputPath' tests --glob '!tests/runner/**'
rg -n 'outputPath' --glob '*.test.*' --glob '!node_modules/**' --glob '!tests/runner/**' .
```

No build, test suite, typecheck, docs check, `npm run verify`, deploy, or artifact manifest
comparison was run. The commands above produced the baseline line references used below.

## Documentation and root-Markdown inventory

The original `audit_docs` rows were independently confirmed, with the following exact
old-to-new treatment if a relocation is later adopted. Current instructions are live consumers;
plan/ADR/changelog evidence is historical and should retain its original receipt spelling unless
the evidence itself is deliberately relocated.

### Current documentation consumers

| Baseline location | Literal and role | Old → new if relocated | Found by |
|---|---|---|---|
| `README.md:466` | `dist/`, static publish directory | `dist/` → `.artifacts/dist/` | `audit_docs`, `verify_docs_tests` |
| `README.md:522` | `dist/`, `npm run build` output | `dist/` → `.artifacts/dist/` | `audit_docs`, `verify_docs_tests` |
| `docs/DEPLOYMENT.md:8,21,30,32,39,42,70,105` | `dist/` and `dist/manifest.webmanifest`/`dist/public/_headers`, current deployment instructions | corresponding `.artifacts/dist/...` | `audit_docs`, `verify_docs_tests` |
| `docs/DEPLOYMENT.md:65` | `npx wrangler pages deploy dist` | `dist` → `.artifacts/dist` | `verify_docs_tests` only; omitted by `audit_docs` |
| `docs/DEPLOYMENT.md:67` | Netlify `publish = "dist"` wording | `dist` → `.artifacts/dist` | `verify_docs_tests` only; omitted by `audit_docs` |
| `docs/HOSTED_DEPLOYMENT.md:26` | Mermaid `static dist/` label | `dist/` → `.artifacts/dist/` | `audit_docs`, `verify_docs_tests` |
| `docs/AUTOMATION.md:1231` | `./ai-treatment-runs/<run>/approval.json`, operator input | `ai-treatment-runs/` → `.artifacts/ai-treatment-runs/` | `audit_docs`, `verify_docs_tests` |
| `docs/AUTOMATION.md:1250` | built `dist/` inspected by privacy gates | `dist/` → `.artifacts/dist/` if the build output moves | `audit_docs`, `verify_docs_tests` |
| `docs/agents/e2e-discipline.md:16,33,117` | `dist-agentic`, build/preview output | `dist-agentic` → `.artifacts/dist-agentic` | `audit_docs`, `verify_docs_tests` |
| `docs/agents/e2e-discipline.md:251` | `test-results/agent-run/`, documented cleanup target | `test-results/agent-run/` → `.artifacts/test-results/agent-run/` | `audit_docs`, `verify_docs_tests` |
| `docs/agents/bundle-audit.md:21,50` | `dist/index.html`, `dist/assets/index-*.js.map` | corresponding `.artifacts/dist/...` | `audit_docs`, `verify_docs_tests` |
| `docs/adr/0015-mcp-companion-endpoint.md:212` | `dist` inspection seam for shipped artifacts | `dist` → `.artifacts/dist` if the inspected output moves | `verify_docs_tests` only; omitted by `audit_docs` |

The `docs/DEPLOYMENT.md:65,67` and `docs/adr/0015-mcp-companion-endpoint.md:212` rows are
real path/artifact consumers, not generic uses of the word “dist”. They were absent from the
original documentation audit because its search concentrated on `dist/` and did not catch bare
`dist` command arguments or a bare inspection-root mention.

The baseline also contains a factual documentation mismatch at `docs/DEPLOYMENT.md:70`: it says
`dist/public/_headers`, while baseline `vite.config.ts:112` writes
`resolve(dist, '_headers')`. This is a dated deviation to hand to the root agent; it is separate
from relocation and should be corrected or explicitly retained as a known documentation defect.

### Historical documentation and evidence references

These are complete old-to-new records for the scoped historical rows. They should remain
unchanged when only the physical output location moves; changing a receipt's path text would
damage provenance.

| Baseline location | Literal and role | Treatment | Found by |
|---|---|---|---|
| `docs/AUTOMATION.md:1011` | `ai-treatment-runs/agentic-harness-live/.../` live evidence receipt | retain historical spelling | `audit_docs`, `verify_docs_tests` |
| `docs/adr/0004-agent-runs.md:277` | same `ai-treatment-runs/...` receipt | retain historical spelling | `audit_docs`, `verify_docs_tests` |
| `CHANGELOG.md:704` | same `ai-treatment-runs/...` receipt | retain; lane forbids CHANGELOG edits | `audit_docs`, `verify_docs_tests` |
| `docs/agents/agent-ux-a11y-audit.md:67` | `dist/assets/index-*.css`, recorded built stylesheet | retain historical evidence spelling | `audit_docs`, `verify_docs_tests` |
| `docs/plan/05-improvement-i400-i489-and-r6.md:784` | historical `dist/` GitHub Pages publish | retain historical statement | `audit_docs`, `verify_docs_tests` |
| `docs/plan/07-imp-rounds-1-47-and-agent-run.md:246,247,882` | `dist/sw.js`, `dist/precache-manifest.json`, and `dist/assets/index-*.js.map` | retain historical evidence spelling | `audit_docs`, `verify_docs_tests` |
| `docs/plan/08-creative-studio-and-designer-team.md:253,288,298` | `dist/assets/` emitted chunks | retain historical evidence spelling | `audit_docs`, `verify_docs_tests` |
| `docs/plan/09-imp-rounds-48-61-and-frontier-agency.md:683` | `dist/assets/index-*.js.map` | retain historical evidence spelling | `audit_docs`, `verify_docs_tests` |
| `docs/plan/09-imp-rounds-48-61-and-frontier-agency.md:1214` | standalone `dist/` build output | retain historical evidence spelling | `audit_docs`, `verify_docs_tests` |
| `docs/plan/09-imp-rounds-48-61-and-frontier-agency.md:1217` | agentic `dist-agentic` build output | retain historical evidence spelling | `verify_docs_tests` only as an exact line; `audit_docs` mentioned it under line 1214 |
| `docs/plan/09-imp-rounds-48-61-and-frontier-agency.md:1247-1248` | “standalone dist” and “agentic dist” in a recorded gate sweep | retain historical evidence spelling | `verify_docs_tests` only; omitted by `audit_docs` |
| `docs/plan/09-imp-rounds-48-61-and-frontier-agency.md:1779` | gate reads `dist/` | retain historical evidence spelling | `audit_docs`, `verify_docs_tests` |
| `docs/plan/10-agent-experience-ax.md:63,677-678,768,815` | `dist/assets/`, `dist/index.html`, and `dist/precache-manifest.json` | retain historical evidence spelling | `audit_docs`, `verify_docs_tests` |
| `docs/plan/12-imp31r-imp62-and-navigation-rounds.md:56` | “byte-identical dist files” in a recorded comparison | retain historical evidence spelling | `verify_docs_tests` only; omitted by `audit_docs` |

`docs/plan/09:1217` was partially represented by the original audit row, but its exact line was
wrong/incomplete. The additional `docs/plan/09:1247-1248` and `docs/plan/12:56` references are
historical artifact claims and therefore must be visible to the central reconciliation even though
they are not rewrite targets.

### Documentation exclusions

The following are not generated-root consumers and remain unchanged: coverage as a domain/math
term throughout manuals and plans; `docs/plan/03:46`, `docs/plan/05:535`, and
`docs/plan/07:207` where `coverage` is product/math vocabulary; the third-party
`docs/agents/agent-ux-a11y-audit.md:549` path under `node_modules/.../dist`; and script-name
mentions such as `privacy:inspect:dist`, `hosted:inspect:dist`, and `agentic:inspect:dist` where
the name itself is not a filesystem path. Those script names remain named contracts, while their
implementation consumers must be reconciled by the scripts/config lane.

## Tests and `*.test.*` inventory

All original direct rows in `tests.md` were confirmed:

| Baseline location | Literal and role | Old → new if relocated | Found by |
|---|---|---|---|
| `vitest.config.ts:55` | `reportsDirectory: './coverage'` | `coverage` → `.artifacts/coverage` | `audit_tests`, `verify_docs_tests` |
| `playwright.config.ts:12,38` | `outputDir: 'test-results'`, reporter `outputFolder: 'playwright-report'` | `test-results`/`playwright-report` → matching `.artifacts/` roots | `audit_tests`, `verify_docs_tests` |
| `playwright.shipped-agent-run.config.ts:10` | `test-results/shipped-agent-run` | `.artifacts/test-results/shipped-agent-run` | `audit_tests`, `verify_docs_tests` |
| `playwright.agent.config.ts:8` | `test-results/agent-run` | `.artifacts/test-results/agent-run` | `audit_tests`, `verify_docs_tests` |
| `playwright.agent-live.config.ts:44` | `test-results/agent-run-live` | `.artifacts/test-results/agent-run-live` | `audit_tests`, `verify_docs_tests` |
| `playwright.agent-colocation.config.ts:10` | `test-results/agent-colocation` | `.artifacts/test-results/agent-colocation` | `audit_tests`, `verify_docs_tests` |
| `playwright.agentic.config.ts:13,43-44` | `dist-agentic`; `GIMPSHOP_BUILD_OUT_DIR=${outDir}`, `--outDir ${outDir}` | `dist-agentic` → `.artifacts/dist-agentic`, producer and preview together | `audit_tests`, `verify_docs_tests` |
| `playwright.agentic.config.ts:18` | `test-results/agentic` | `.artifacts/test-results/agentic` | `audit_tests`, `verify_docs_tests` |
| `playwright.docs.config.ts:10` | `test-results/docs-screenshots` | `.artifacts/test-results/docs-screenshots` | `audit_tests`, `verify_docs_tests` |
| `tests/e2e/agent-run.shipped.browser.spec.ts:436,468` | `join(process.cwd(), 'dist')` and `dist/precache-manifest.json` | `dist` → `.artifacts/dist` and manifest child path | `audit_tests`, `verify_docs_tests` |
| `tests/e2e/agent-run.agentic.browser.spec.ts:723,728,731` | `dist-agentic` read and diagnostics | `dist-agentic` → `.artifacts/dist-agentic` | `audit_tests`, `verify_docs_tests` |
| `tests/e2e/geometry-lazy.agent-run.agentic.browser.spec.ts:431` | `join(process.cwd(), 'dist-agentic')` | `.artifacts/dist-agentic` | `audit_tests`, `verify_docs_tests` |
| `tests/e2e/cr8-critic-calibration.editor-canary.spec.ts:80` | comment naming `test-results/` | update to `.artifacts/test-results/` if the documented root moves | `audit_tests`, `verify_docs_tests` |

The following direct or comment references were missed by `audit_tests` and found only by
`verify_docs_tests`:

| Baseline location | Literal and role | Old → new if relocated |
|---|---|---|
| `tests/e2e/agent-run.shipped.browser.spec.ts:27` | comment: shipped config serves `dist/` | `dist/` → `.artifacts/dist/` |
| `tests/e2e/library-offline.agent-run.shipped.browser.spec.ts:14` | comment: shipped project builds/serves `dist/` | `dist/` → `.artifacts/dist/` |
| `tests/e2e/library-offline.agent-run.shipped.browser.spec.ts:272` | `GIMPSHOP_BUILD_OUT_DIR ?? 'dist'` used to read the built manifest | default `dist` → `.artifacts/dist` if the default build output moves; preserve env override semantics; found by `audit_sw` and `verify_docs_tests` |
| `tests/e2e/agent-run.agentic.browser.spec.ts:20` | comment naming `dist-agentic/` | `dist-agentic` → `.artifacts/dist-agentic` |
| `tests/e2e/cc5-visual-correction.agent-run.agentic.browser.spec.ts:11` | comment naming agentic `dist-agentic` | `dist-agentic` → `.artifacts/dist-agentic`; found by `audit_sw` and `verify_docs_tests` |
| `tests/e2e/cr8-critic-calibration.editor-canary.spec.ts:489` | `testInfo.outputPath(CORPUS_FILE)` | inherits configured `test-results` → `.artifacts/test-results`; no call-site basename rewrite |
| `tests/e2e/cc5-visual-correction.agent-run.agentic.browser.spec.ts:169,173` | screenshots through `testInfo.outputPath(...)` | inherits configured agentic `test-results/agentic` → `.artifacts/test-results/agentic`; no call-site basename rewrite |
| `scripts/check-bundle-budget.test.ts:877,889,926,999,1014` | expected diagnostics naming artifacts “in/from dist” and `dist/precache-manifest.json` | expected strings must follow the production inspector if `dist` moves; source-contract assertions |

The `check-bundle-budget.test.ts` rows are live source-contract expectations, not disposable
fixture text. The current `scripts/clean.process.test.ts` is turn-owned new work, not a baseline
omission; its current path contract was found by `clean_builder` and `review_clean` and is
reported separately below.

## Dynamic Playwright output consumers

Every call below inherits the configured `outputDir`. There is no independent root literal to
rewrite at the call site. The parent config mapping is:

```text
test-results                  → .artifacts/test-results
test-results/agent-run        → .artifacts/test-results/agent-run
test-results/agent-run-live   → .artifacts/test-results/agent-run-live
test-results/agent-colocation → .artifacts/test-results/agent-colocation
test-results/agentic          → .artifacts/test-results/agentic
test-results/shipped-agent-run → .artifacts/test-results/shipped-agent-run
test-results/docs-screenshots → .artifacts/test-results/docs-screenshots
```

Complete grouped inventory, including the two groups missed by `audit_tests`:

```text
tests/e2e/cc-resource-boundaries.agent-run.browser.spec.ts:145
tests/e2e/creative-regions.agent-run.browser.spec.ts:150,211,300
tests/e2e/cc-directions.agent-run.browser.spec.ts:61,109,139,162
tests/e2e/cc-local-continuity.agent-run.shipped.browser.spec.ts:90
tests/e2e/cc-first-correction.agent-run.browser.spec.ts:144,186,209,222,351
tests/e2e/cc-reference-continuity.agent-run.browser.spec.ts:97,105
tests/e2e/cc-instruments.agent-run.browser.spec.ts:85,167
tests/e2e/agent-run.agentic.browser.spec.ts:866,991,1476,1526
tests/e2e/geometry-lazy.agent-run.agentic.browser.spec.ts:522
tests/e2e/docs-screenshots.spec.ts:160,696
tests/e2e/rf2-text.editor-canary.spec.ts:333
tests/e2e/editor-canary.spec.ts:267,523,737,1042,1620,1663,1734,1768,1836
tests/e2e/rf2-geometry.editor-canary.spec.ts:154,563
tests/e2e/cp-acceptance-fixtures.ts:20
tests/e2e/cr8-critic-calibration.editor-canary.spec.ts:489       # verify_docs_tests only
tests/e2e/cc5-visual-correction.agent-run.agentic.browser.spec.ts:169,173  # verify_docs_tests only
```

`tests/e2e/cc5...:169,173` and `tests/e2e/cr8...:489` are output-path consumers even though
their artifact basenames are screenshots or a corpus JSON file. They remain centralized by the
config root and must not be treated as new root directories.

## Test fixtures and non-consumers retained

These matches were checked and intentionally excluded from the relocation inventory:

* `scripts/check-command-palette-boundary.test.ts:12-26`,
  `scripts/check-segmentation-lazy-boundary.test.ts:32-83`,
  [`scripts/check-project-mission-boundary.test.ts` (lines 9-46)](https://github.com/josenunezwork/Photo-Editor/blob/ff15e7f8495b51830dce60f4eca5f9363a45720a/scripts/check-project-mission-boundary.test.ts#L9-L46),
  `scripts/inspect-client-privacy-dist.test.ts:22-206`, and
  `scripts/check-bundle-budget.test.ts:172-190` use a local variable named `dist` for temporary
  directories under `tmpdir()`. They do not read the repository-root `dist`.
* `scripts/agent-colocation.contract.test.ts:56-66` uses `.tmp/*-dist` fixtures owned by that
  contract.
* `scripts/vite.config.chunk-policy.test.ts:140,297-308,430` names historical fixture paths,
  package-internal `node_modules/**/dist`, or the `dist` symbol in a source-text assertion; none
  is the repository artifact root.
* `scripts/inspect-client-privacy-dist.test.ts:118,130` names a dependency source-map path under
  `node_modules`, not the generated root.
* `src/lib/project/photoshop.test.ts:555`, `src/ui/canvas/pixelOps/*.test.ts`,
  `src/ui/canvas/hooks/useDrawableTarget.test.ts`, and similar source/math matches use package
  names or the `coverage` algorithm/module vocabulary. `src/lib/automation/project/aiTreatmentRun.test.ts:74-80`
  uses an explicit `/tmp/private-run/...` fixture path, not `ai-treatment-runs`.
* `scripts/clean.process.test.ts` is turn-owned and absent at baseline
  (`git show ff15e7f8:scripts/clean.test.ts` exited 128); it is a current clean-script path
  contract found by `clean_builder` and `review_clean`, not a baseline audit omission.

## Reconciliation result and risks

`audit_docs` and `audit_tests` each supplied valid rows, but each list was incomplete. References
found only by this verifier are:

```text
docs/DEPLOYMENT.md:65,67
docs/adr/0015-mcp-companion-endpoint.md:212
docs/plan/09-imp-rounds-48-61-and-frontier-agency.md:1217,1247-1248
docs/plan/12-imp31r-imp62-and-navigation-rounds.md:56
tests/e2e/agent-run.shipped.browser.spec.ts:27
tests/e2e/library-offline.agent-run.shipped.browser.spec.ts:14
tests/e2e/agent-run.agentic.browser.spec.ts:20
tests/e2e/cc5-visual-correction.agent-run.agentic.browser.spec.ts:169,173
tests/e2e/cr8-critic-calibration.editor-canary.spec.ts:489
scripts/check-bundle-budget.test.ts:877,889,926,999,1014
```

The highest-risk additions are `docs/DEPLOYMENT.md:65,67`, the shipped-library fallback at
`tests/e2e/library-offline...:272` (co-discovered by `audit_sw`), and the bundle-budget expected diagnostics. A future `dist`
move must update these together with the deploy/config/script surfaces; the historical rows must
remain receipts. The dynamic output list is complete as of baseline and is centralized under the
Playwright config mappings above.

## Mapping supplied to root reconciliation

The current root decision is to keep both deploy/build roots in place: `dist → dist` because it
is the Netlify/Cloudflare deploy contract, and `dist-agentic → dist-agentic` because changing
the agentic output location would alter the deeper output path and its emitted-map relationship.
The four non-deploy roots therefore have the actionable mapping:

```text
coverage         → .artifacts/coverage
test-results      → .artifacts/test-results
ai-treatment-runs → .artifacts/ai-treatment-runs
playwright-report → .artifacts/playwright-report
dist              → dist
dist-agentic      → dist-agentic
```

Under that decision, every `dist`/ `dist-agentic` row above is an intentional old → same
retention, while the `test-results` rows, `coverage` config row, and live
`ai-treatment-runs` operator row take the four-root relocation. Historical rows remain
unchanged regardless of the mapping.

## Files, commands, and verification boundary

Only `.codex/rh1-consumer-audit/verify-docs-tests.md` was created by this lane, via `apply_patch`.
No product source, test source, docs, workflow, config, lockfile, `PLAN.md`, `CHANGELOG.md`,
`experiments/**`, or `tests/runner/**` file was edited. No deploy was executed or verified. Builds,
test suites, typecheck, `docs:check`, and the before/after artifact hash comparison remain
unverified and are explicitly deferred to the orchestrator.

Conclusion: **audit verification fails completeness until the additions above are incorporated into
the central inventory; runtime status is blocked/unverified by the scheduling rule, not inferred
from this read-only search.**
