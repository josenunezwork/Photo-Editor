# RH1 implementation report — 2026-09-09

Implementation is committed on `codex/rh1`, based on the clean `ff15e7f8` worktree. Cleanup
is implemented; four generated diagnostic roots now use `.artifacts/`. Both build roots stay
at the repository root. **No deploy was executed or verified.** Runtime, build, and byte-parity
acceptance remain with the orchestrator under the explicit BR1/TSP5c scheduling restriction.

## Final path decisions

| Old root | Final root | Reason |
|---|---|---|
| `coverage` | `.artifacts/coverage` | Vitest's explicit report directory; parallel config inherits it |
| `test-results` | `.artifacts/test-results` | All seven Playwright configs change together; suite suffixes stay intact |
| `playwright-report` | `.artifacts/playwright-report` | CI HTML reporter and CI upload change together |
| `ai-treatment-runs` | `.artifacts/ai-treatment-runs` | CLI default and current approval-file examples change together |
| `dist` | `dist` | Literal Netlify/Cloudflare deploy contract, inspectors, build identity and emitted maps |
| `dist-agentic` | `dist-agentic` | A deeper Rollup output directory changes emitted sourcemap source-path bytes |

`npm run agentic:build` still writes `dist` unless explicitly overridden. The agentic browser
config selects `dist-agentic` for its isolated build and preview; mode alone does not select it.

All six legacy roots and `.artifacts` were absent at the initial `ls -ld` check. No generated
directory was moved or deleted, and no 209 MB saving is claimed. All six legacy roots contain
zero tracked files and are ignored. `experiments/` contains 46 tracked files and is untouched.

The spec's approximate 108 references is not used as a completion oracle. A reproducible
baseline `git grep -n -w -e dist ff15e7f8 -- ':!package-lock.json' ':!.codex/**'` has 425
matching lines in 67 files, including variables, command names, fixtures and math. The
[raw candidate census](baseline-candidates.txt) preserves 486 lines for the five output names
plus path-shaped coverage matches, including false positives. It is an audit backstop, not a
claim of 486 filesystem consumers. Source math, dependency `node_modules/**/dist`, temporary
fixture directories, command IDs and public URL segments are not repository output roots.

## Reconciled inventory and provenance

The tables below are the final old → new inventory. The linked category inventories provide
every baseline file/line, literal/expression and inherited reader, including retained rows.
**This report supersedes their first-wave candidate mappings and completeness claims.** For
every linked `dist` or `dist-agentic` row the final mapping is old → identical old; for every
historical/fixture/source-name row it is also old → identical old. The one corrected historical
location, the header-doc typo and all newly discovered rows are explicit below. No provisional
`.artifacts/dist` or `.artifacts/dist-agentic` suggestion was implemented.

Eighteen subagents contributed: ten category auditors, five independent second-wave verifiers
(each checked categories it had not audited), `deploy_surface`, `clean_builder`, and
`review_clean`. Root reconciled the union and made the
relocation edits. Auditors/verifiers owned separate evidence files. No subagent ran a build or
test suite. No agent checked its own category in wave two.

| Category | First-wave discoverer and complete recorded rows | Independent second wave / additions | Final disposition |
|---|---|---|---|
| `scripts/**` | `audit_scripts`: [scripts.md](scripts.md) | `verify_scripts_sw`: [verify-scripts-sw.md](verify-scripts-sw.md) | Only AI Treatment default/example changes; all `dist` readers and diagnostics retain their paths |
| `.github/workflows/**` | `audit_workflows`: [workflows.md](workflows.md) | `verify_workflows_root`: [verify-workflows-root.md](verify-workflows-root.md); dedicated `deploy_surface` below | Two CI diagnostic roots change; both deploy workflows retain all paths |
| Seven Playwright configs | `audit_playwright`: [playwright.md](playwright.md) | `verify_configs`: [verify-configs.md](verify-configs.md) | Seven result roots and one HTML report root change; agentic build/preview root stays |
| Vite/Vitest | `audit_vite`: [vite-vitest.md](vite-vitest.md) | `verify_configs`: [verify-configs.md](verify-configs.md) | Only coverage `reportsDirectory` changes; no Vite change |
| Service-worker build | `audit_sw`: [service-worker.md](service-worker.md) | `verify_scripts_sw`: [verify-scripts-sw.md](verify-scripts-sw.md) | Caller-selected disk roots and every scope-relative URL retain their paths |
| `docs/**`, root Markdown | `audit_docs`: [docs.md](docs.md) | `verify_docs_tests`: [verify-docs-tests.md](verify-docs-tests.md) | Two current diagnostic examples change; header typo corrected; build and evidence paths retained |
| `tests/**`, all `*.test.*` | `audit_tests`: [tests.md](tests.md) | `verify_docs_tests`: [verify-docs-tests.md](verify-docs-tests.md) | One output comment changes; dynamic output paths inherit configs; build readers and assertions stay |
| Netlify and other root config | `audit_root_config`: [root-config.md](root-config.md) | `verify_workflows_root`: [verify-workflows-root.md](verify-workflows-root.md) | Three additive ESLint exclusions; Netlify stays `dist` |
| npm scripts and script index | `audit_package`: [package.md](package.md) | `verify_package_dotfiles`: [verify-package-dotfiles.md](verify-package-dotfiles.md) | Existing scripts unchanged; additive `clean` only |
| Ignore/tooling dotfiles and `.codex` | `audit_dotfiles`: [dotfiles.md](dotfiles.md) | `verify_package_dotfiles`: [verify-package-dotfiles.md](verify-package-dotfiles.md), [exact historical census](dotfiles-baseline.txt) | Legacy rules retained, exact new variants added; provenance/launch-time paths retained |

### Every changed or extended consumer

Locations in this table are baseline `ff15e7f8` locations, so documentation insertions do not
invalidate the evidence. A `+` means retain the old rule and add the new one.

| Baseline location | Exact old → final new | Found by |
|---|---|---|
| `scripts/ai-treatment-run.ts:112` | `./ai-treatment-runs` → `./.artifacts/ai-treatment-runs` | `audit_scripts`, `audit_package`, `verify_scripts_sw`, `verify_package_dotfiles` |
| `scripts/ai-treatment-run.ts:145` | `./ai-treatment-runs/<run>/approval.json` → `./.artifacts/ai-treatment-runs/<run>/approval.json` | `audit_scripts`, `audit_package`, `verify_scripts_sw`, `verify_package_dotfiles` |
| `vitest.config.ts:55` | `./coverage` → `./.artifacts/coverage` | `audit_vite`, `audit_tests`, `audit_package`, `verify_configs`, `verify_docs_tests`, `deploy_surface` |
| `playwright.config.ts:12` | `test-results` → `.artifacts/test-results` | `audit_playwright`, `audit_vite`, `audit_tests`, `verify_configs`, `verify_docs_tests`, `deploy_surface` |
| `playwright.config.ts:38` | `playwright-report` → `.artifacts/playwright-report` | Same discoverers as preceding row |
| `playwright.agent.config.ts:8` | `test-results/agent-run` → `.artifacts/test-results/agent-run` | Same discoverers as preceding row |
| `playwright.agent-live.config.ts:44` | `test-results/agent-run-live` → `.artifacts/test-results/agent-run-live` | `audit_playwright`, `audit_tests`, `verify_configs`, `verify_docs_tests`, `verify_package_dotfiles` |
| `playwright.agent-colocation.config.ts:10` | `test-results/agent-colocation` → `.artifacts/test-results/agent-colocation` | Same discoverers as preceding row |
| `playwright.agentic.config.ts:18` | `test-results/agentic` → `.artifacts/test-results/agentic` | `audit_playwright`, `audit_vite`, `audit_tests`, `audit_package`, `verify_configs`, `verify_docs_tests` |
| `playwright.docs.config.ts:10` | `test-results/docs-screenshots` → `.artifacts/test-results/docs-screenshots` | `audit_playwright`, `audit_tests`, `verify_configs`, `verify_docs_tests`, `verify_package_dotfiles` |
| `playwright.shipped-agent-run.config.ts:10` | `test-results/shipped-agent-run` → `.artifacts/test-results/shipped-agent-run` | Same discoverers as preceding row |
| `.github/workflows/ci.yml:142` | `playwright-report` → `.artifacts/playwright-report` | `audit_workflows`, `verify_workflows_root`, `deploy_surface` |
| `.github/workflows/ci.yml:143` | `test-results` → `.artifacts/test-results` | Same discoverers as preceding row |
| `.github/workflows/ci.yml` upload `with` block | implicit `include-hidden-files: false` → explicit `true`, scoped to those two paths | `deploy_surface`, root integration |
| `.gitignore:3-6` | Existing rules retained + `/.artifacts/coverage/`, `/.artifacts/playwright-report/`, `/.artifacts/test-results/`, `/.artifacts/ai-treatment-runs/` | `audit_dotfiles`, `verify_package_dotfiles`, root `git check-ignore` |
| `eslint.config.js:29,31-32` | Existing `coverage/**`, `playwright-report/**`, `test-results/**` + their `.artifacts/` counterparts | `audit_root_config`, `verify_workflows_root`, `verify_package_dotfiles` |
| `.vscode/settings.json:7-9` | Existing `coverage/**`, `test-results/**`, `playwright-report/**` + their `.artifacts/` counterparts | `verify_package_dotfiles`, root census |
| `docs/AUTOMATION.md:1231` | `./ai-treatment-runs/<run>/approval.json` → `./.artifacts/ai-treatment-runs/<run>/approval.json` | `audit_docs`, `verify_docs_tests` |
| `docs/agents/e2e-discipline.md:251` | `test-results/agent-run/` → `.artifacts/test-results/agent-run/` | `audit_docs`, `verify_docs_tests` |
| `tests/e2e/cr8-critic-calibration.editor-canary.spec.ts:80` | Comment `test-results/` → `.artifacts/test-results/` | `audit_tests`, `verify_docs_tests` |
| `docs/DEPLOYMENT.md:70` | Incorrect `dist/public/_headers` → actual `dist/_headers` | `audit_docs` recorded old literal; `verify_docs_tests` and root identified the mismatch |
| New npm/script/docs entries | Absent → `clean` = `node scripts/clean.mjs`, fixed owned-path lists, README useful-script row and script-index row | `clean_builder`, `review_clean`, root documentation |

Every `testInfo.outputPath` descendant is listed with exact call-site lines in
[verify-docs-tests.md](verify-docs-tests.md#dynamic-playwright-output-consumers); those calls
automatically receive the new parent and keep their basenames. Vitest's HTML reporter at
`:91` and the parallel config also inherit the new report parent. CLI/environment override
destinations remain explicit operator inputs and are neither rewritten nor cleaned.

### Retained deploy surface — complete direct path list

`deploy_surface` independently found and reviewed every row below. The other named auditors
record the same baseline locations in their linked category inventories.

| Baseline location | Old → new | Additional discoverers / role |
|---|---|---|
| `netlify.toml:14,19` | `dist/` / `publish = "dist"` → identical | `audit_root_config`, `verify_workflows_root`; publish root and comment |
| `.github/workflows/deploy.yml:93` | `find dist -type f -name '*.map' -delete` → identical | `audit_workflows`, `verify_workflows_root`; recursive hosted map stripping |
| `.github/workflows/deploy.yml:151` | `pages deploy dist` → identical | Same; hosted Cloudflare publisher |
| `.github/workflows/deploy-static.yml:64` | `dist/index.html` → identical | Same; offline/hosted mode guard |
| `.github/workflows/deploy-static.yml:78-79` | `dist/manifest.webmanifest` → identical | Same; file check and error message |
| `.github/workflows/deploy-static.yml:89` | `pages deploy dist` → identical | Same; standalone Cloudflare publisher |
| `.github/workflows/ci.yml:103` | `~/.cache/ms-playwright` → identical | Same; external browser cache, outside cleanup |

The indirect deploy contracts are also unchanged: `vite.config.ts:70,108,882` selects `dist`;
`:112-124,131-195` resolves `_headers`, `manifest.webmanifest`, `sw.js`, `assets`, `litert-wasm`,
all 18 enumerated optional/Agent roots, and `precache-manifest.json` below the selected output.
The exact enumeration is in [verify-configs.md](verify-configs.md#vite-and-vitest-configs) and
[service-worker.md](service-worker.md). Privacy defaults to `dist` at
`scripts/inspect-client-privacy-dist.ts:171`; hosted inspection hard-codes `dist` at
`scripts/inspect-hosted-dist.ts:7`; the bundle gate hard-codes it at
`scripts/check-bundle-budget.ts:2072`. Every child reader/diagnostic is retained as listed in
[verify-scripts-sw.md](verify-scripts-sw.md). Discoverers are `audit_vite`, `audit_sw`,
`audit_scripts`, `audit_package`, their assigned verifiers, and `deploy_surface`.

Workflow invocations retain their script names: CI `:70,115,118,127,130,133`; hosted deploy
`:81,84,87,96`; static deploy `:54,57,60`. Coverage and Playwright inherit the relocated diagnostic
paths; all build/inspect/budget commands inherit retained `dist`. None of the three workflows
changes working directory or sets an output-directory override. Hosted deployment rebuilds the
CI-verified SHA rather than downloading CI's build. Only hosted deployment strips maps; static
Cloudflare and Netlify retain the baseline hidden-map artifacts. No publishing behavior changed.

### References found by only one subagent, and reconciled disagreements

“Only” means one subagent discovered that exact baseline location, before root reconciliation;
it does not mean the reference remains unchecked. The raw historical list names every additional
historical location, with its intersection/provenance documented in the verifier report.

| Reference | Sole subagent discoverer | Final handling |
|---|---|---|
| `.vscode/settings.json:4-5,7-9` | `verify_package_dotfiles` | Retain both build exclusions; add three relocated diagnostic exclusions |
| `scripts/check-bundle-budget.ts:2196` (`dist/`) | `verify_scripts_sw` | Retain comment |
| `vitest.config.ts:91` HTML reporter inheritance | `verify_configs` | Inherits relocated `reportsDirectory` |
| `docs/DEPLOYMENT.md:65,67` (`pages deploy dist`, `publish = "dist"`) | `verify_docs_tests` | Retain current deploy instructions |
| `docs/adr/0015-mcp-companion-endpoint.md:212` (`dist` inspection seam) | `verify_docs_tests` | Retain |
| `docs/plan/09-imp-rounds-48-61-and-frontier-agency.md:1247-1248` | `verify_docs_tests` | Retain dated build evidence |
| `docs/plan/12-imp31r-imp62-and-navigation-rounds.md:56` | `verify_docs_tests` | Retain dated byte-comparison evidence |
| `tests/e2e/agent-run.shipped.browser.spec.ts:27` | `verify_docs_tests` | Retain `dist/` comment |
| `tests/e2e/library-offline.agent-run.shipped.browser.spec.ts:14` | `verify_docs_tests` | Retain `dist/` comment |
| `tests/e2e/agent-run.agentic.browser.spec.ts:20` | `verify_docs_tests` | Retain `dist-agentic/` comment |
| `tests/e2e/cr8-critic-calibration.editor-canary.spec.ts:489` | `verify_docs_tests` | Dynamic output inherits relocated result root |
| `tests/e2e/cc5-visual-correction.agent-run.agentic.browser.spec.ts:169,173` | `verify_docs_tests` | Dynamic outputs inherit relocated agentic result root |
| `scripts/check-bundle-budget.test.ts:877,889,926,999,1014` | `verify_docs_tests` | Retain path-sensitive expected diagnostics |
| `package.json:26,27,37` | `verify_package_dotfiles` | Retain shipped/live/docs script aliases; their configs relocate outputs |
| Additional `.codex` references individually enumerated in [dotfiles-baseline.txt](dotfiles-baseline.txt), excluding the explicit first-wave intersection in [verify-package-dotfiles.md](verify-package-dotfiles.md#historical-codex-references) | `verify_package_dotfiles` | Old → identical old; evidence, launch-time planning, source names, or command IDs |
| Hidden-parent upload behavior (not a literal baseline path) | `deploy_surface` | Fixed with scoped `include-hidden-files: true`; final diff confirmed |

Cross-category reconciliation matters: `library-offline...:272` and `cc5...:11` were absent
from `audit_tests` but **were already found by `audit_sw`**, then confirmed by the test verifier.
ESLint exclusions were absent from the dotfiles audit but already found by `audit_root_config`.
The omitted `scripts/sw-build.ts:6` comment was found by `verify_scripts_sw` and also by
`deploy_surface`; its `dist/sw.js` path is retained.
CI browser invocations were absent from the workflow audit but also traced by `deploy_surface`.
These are not globally single-discoverer references. Likewise the Playwright table already listed
all seven output roots: its prose tally of six was wrong, not its complete table. The historical
agentic reference in `docs/plan/09...` is at `:1217`, not the first audit's grouped `:1214`.
The new cleaner/test were excluded from the baseline census; their provenance is
`clean_builder` plus `review_clean`, with current paths `scripts/clean.mjs` and
`scripts/clean.process.test.ts`.

`audit_sw` initially suggested whole-directory relocation could preserve maps. That is true
for moving already-built bytes, but does not establish fresh-build parity: `verify_configs` and
root read Rollup's output-relative source mapping and rejected a deeper `dist-agentic` build.
No source-map normalizer, public-URL prefix or build-identity override was introduced.

## Cleanup command and safety

```sh
npm run clean
# package.json expands this exactly to:
node scripts/clean.mjs
```

The fixed allowlist contains six legacy root names and exactly four `.artifacts` children:
`coverage`, `test-results`, `playwright-report`, `ai-treatment-runs`. `dist` and `dist-agentic`
are cleaned only at the repository root. No arguments, environment-selected destinations or
glob deletion are accepted. The root is derived from the real script path, independent of the
caller directory. Missing directories are no-ops; ordinary files at directory slots are refused.
Leaf/nested symlinks are unlinked without traversing targets, and a symlinked `.artifacts` parent
is refused. The script never deletes `.artifacts` as a whole, `node_modules`, source files or
unrelated children. It is an ordinary local cleanup command: stop output writers before running;
it is not a filesystem sandbox against malicious concurrent directory replacement.

`review_clean` found no material issue after reviewing the final four-root scope. Nine isolated
process tests cover deletion/preservation, repeated cleanup, absent roots, non-repository cwd,
both kinds of leaf symlink, nested symlinks, redirected parent, ordinary files and arguments.
These tests are **written, not executed**. Save retained run evidence before cleaning; custom
`--out-dir` destinations and external evidence archives are outside the cleaner's ownership.

## Verification and orchestrator handoff

Completed lightweight checks: independent audits and cross-checks; final config/deploy/clean
source review; `git diff --check`; zero diff in forbidden paths; all ten legacy/current owned
paths ignored by `git check-ignore -v`; `.artifacts/keep/probe` not ignored. Old ignore rules
stay intact. The four explicit new Git rules are redundant with the original any-depth basename
rules and do not broaden the ignored surface. ESLint/VS Code retain old exclusions plus only the
corresponding new diagnostic paths. No `.artifacts/**` blanket ignore was introduced.

Process polls continued to show BR1's Playwright, private server, worker and Chromium processes
active. No permitted quiet verification window was established. **Not run:** the cleaner or its
tests, typecheck, typecheck:scripts, lint, docs:check, any test suite, build, preview, privacy/bundle
inspection, `npm run verify`, artifact SHA-256 comparison, clean/rebuild round-trip, workflow,
or deployment. This is an implementation handoff, not a green-gate claim.

The orchestrator should run its declared acceptance, including the new clean process test,
coverage and Playwright output checks, docs:check, privacy/bundle gates, and agentic mode
(`npm run agentic:build`, the actual alias). Inspect CI diagnostic upload contents on its first
workflow run. Compare **all files, including maps**, before/after and after cleanup/rebuild.
Hold Git HEAD and build environment fixed in an isolated patch-overlay comparison: Vite stamps
the current SHA into JS and the service worker, so different committed HEADs cannot give equal
manifests even for docs-only changes. Do not normalize away differing files or modify product
identity code. No byte-identity result is claimed by this lane.

BR1/TSP5c are independent live worktrees. This audit covers `ff15e7f8` plus RH1, not their future
files. At integration retain the new result parents when merging BR1's config/server changes and
the scoped CI upload block when merging TSP5c's workflow edits. `.codex/br1-agent-suite-sharding.md:61`
keeps the launch-time `test-results/` inventory example; its executable default is now
`.artifacts/test-results/` in RH1. Peer timing receipts and historical paths were not rewritten.

## Files and commits

- `3cf7fdce` — `docs(rh1): verify workflow artifact consumers` (independent evidence slice).
- `2d7e509a` — `chore: add bounded generated-artifact cleanup` (script, process tests, additive
  package alias and the two required README indexes).
- `342adf88` — `chore: group diagnostic outputs under artifacts` (four roots and consumers).
- Final evidence/spec commit follows this report; its SHA is supplied in the final handoff.

Implementation files: `package.json`; `scripts/clean.mjs`; `scripts/clean.process.test.ts`;
`scripts/ai-treatment-run.ts`; `README.md`; `scripts/README.md`; `vitest.config.ts`; all seven
root Playwright configs; `.github/workflows/ci.yml`; `.gitignore`; `.vscode/settings.json`;
`eslint.config.js`; `docs/AUTOMATION.md`; `docs/DEPLOYMENT.md`; `docs/agents/e2e-discipline.md`;
and the comment in `tests/e2e/cr8-critic-calibration.editor-canary.spec.ts`.
Evidence files: the binding `.codex/rh1-repo-root-hygiene.md` and this `rh1-consumer-audit/`
packet. `src/**`, `package-lock.json`, `experiments/**`, `tests/runner/**`, `PLAN.md`,
`.codex/README.md`, and `CHANGELOG.md` have zero diff. Netlify, both deploy workflows, Vite,
service-worker generation, and artifact inspectors also have zero diff. Nothing was pushed.
