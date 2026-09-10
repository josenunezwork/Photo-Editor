# RH1 independent verification — workflows and root configuration

Audit lane: `verify_workflows_root`  
Date: 2026-09-09  
Baseline observed: `ff15e7f8` (the worktree had only the untracked audit directory before this report)  
Scope: `.github/workflows/**`, `netlify.toml`, root non-dot configuration files other than
`package.json`, Vite/Vitest/Playwright configs, and generated-output comments in `public/**`.

This is an independent adversarial pass over `workflows.md` and `root-config.md`. I searched the
six generated directory names (`coverage`, `dist`, `dist-agentic`, `test-results`,
`ai-treatment-runs`, `playwright-report`), then inspected workflow path controls and the root
configuration files directly. No build, test suite, `verify`, `docs:check`, or deploy was run.

## Reconciled inventory

The following rows in the first-wave audits were confirmed by this verifier. The `found by` field
records whether the row was already in the supplied audit or was independently found here.

| File:line | Exact literal or command | Role | Old → candidate new | Found by / consequence |
|---|---|---|---|---|
| `.github/workflows/ci.yml:103` | `~/.cache/ms-playwright` | Actions cache for browser binaries | unchanged (external to repo) | `audit_workflows` + `verify_workflows_root`; this is outside the six repo-root artifact directories and must not be moved under `.artifacts`. |
| `.github/workflows/ci.yml:114-115` | `npm run test:e2e` | Runs the default Playwright suite; its config writes `test-results` and, on CI, `playwright-report` | `test-results` → `.artifacts/test-results`; `playwright-report` → `.artifacts/playwright-report` if relocation is adopted | `verify_workflows_root` found this indirect output relationship; a missed config/output update can leave diagnostics at the old location or make the upload step empty. |
| `.github/workflows/ci.yml:117-118` | `npm run test:e2e:agent-run` | Runs the Agent Run Playwright suite; its config writes under `test-results/agent-run` | `test-results` → `.artifacts/test-results` if relocation is adopted | `verify_workflows_root` found this indirect output relationship; agent-run diagnostics must remain under the relocated output root. |
| `.github/workflows/ci.yml:69-70` | `npm run test:coverage` | Coverage-producing Vitest command; the actual `reportsDirectory` is owned by `vitest.config.ts` | `coverage` → `.artifacts/coverage` if relocation is adopted | `audit_workflows` + `verify_workflows_root`; no workflow-local directory literal, but the command is an indirect producer. |
| `.github/workflows/ci.yml:127` | `npm run build` | Produces the standalone `dist` artifact | `dist` → `.artifacts/dist` only if the deploy contract is changed atomically | `audit_workflows` + `verify_workflows_root`; downstream privacy, budget, and deploy steps depend on the build output. |
| `.github/workflows/ci.yml:130` | `npm run privacy:inspect:dist` | Reads the standalone build output | `dist` → `.artifacts/dist` if the script/build output moves | `audit_workflows` + `verify_workflows_root`; otherwise CI inspects a missing or stale directory. |
| `.github/workflows/ci.yml:142` | `playwright-report` | Upload-artifact path for HTML browser diagnostics | `playwright-report` → `.artifacts/playwright-report` if relocation is adopted | `audit_workflows` + `verify_workflows_root`; `if-no-files-found: ignore` at line 139 can silently hide an incomplete relocation. |
| `.github/workflows/ci.yml:143` | `test-results` | Upload-artifact path for Playwright results | `test-results` → `.artifacts/test-results` if relocation is adopted | `audit_workflows` + `verify_workflows_root`; same silent-empty-upload risk. |
| `.github/workflows/deploy.yml:81` | `npm run build` | Produces the hosted build artifact | `dist` → `.artifacts/dist` only if the hosted deploy contract is changed atomically | `audit_workflows` + `verify_workflows_root`; the hosted inspection and Pages upload must use the same output. |
| `.github/workflows/deploy.yml:87` | `npm run privacy:inspect:dist` | Reads hosted build output | `dist` → `.artifacts/dist` if the script/build output moves | `audit_workflows` + `verify_workflows_root`; privacy inspection otherwise targets the wrong path. |
| `.github/workflows/deploy.yml:93` | `find dist -type f -name '*.map' -delete` | Recursively strips hosted sourcemaps before publication | `dist` → `.artifacts/dist` if relocation is adopted | `audit_workflows` + `verify_workflows_root`; leaving this literal unchanged would strip nothing from the moved artifact and could publish sourcemaps. |
| `.github/workflows/deploy.yml:96` | `npm run hosted:inspect:dist` | Reads hosted artifact boundary | `dist` → `.artifacts/dist` if the script/build output moves | `audit_workflows` + `verify_workflows_root`; boundary inspection would otherwise inspect the wrong directory. |
| `.github/workflows/deploy.yml:151` | `command: pages deploy dist ...` | Hosted Cloudflare Pages publish root | `dist` → `.artifacts/dist` only with an atomic deploy-surface update | `audit_workflows` + `verify_workflows_root`; a stale literal publishes the wrong or missing artifact. No deploy was executed or verified. |
| `.github/workflows/deploy-static.yml:54` | `npm run build` | Produces the offline static artifact | `dist` → `.artifacts/dist` only with the static deploy guard and publish command | `audit_workflows` + `verify_workflows_root`; guard and publish must follow the same output. |
| `.github/workflows/deploy-static.yml:60` | `npm run privacy:inspect:dist` | Reads static build output | `dist` → `.artifacts/dist` if the script/build output moves | `audit_workflows` + `verify_workflows_root`; otherwise the static privacy gate checks the wrong path. |
| `.github/workflows/deploy-static.yml:64` | `index="dist/index.html"` | Offline artifact marker/index guard | `dist` → `.artifacts/dist` if relocation is adopted | `audit_workflows` + `verify_workflows_root`; the offline guard fails or reads stale output after a move unless updated. |
| `.github/workflows/deploy-static.yml:78-79` | `dist/manifest.webmanifest` | Offline PWA manifest existence guard and error text | `dist` → `.artifacts/dist` if relocation is adopted | `audit_workflows` + `verify_workflows_root`; the guard must remain pointed at the built artifact. |
| `.github/workflows/deploy-static.yml:89` | `command: pages deploy dist ...` | Static Cloudflare Pages publish root | `dist` → `.artifacts/dist` only with an atomic deploy-surface update | `audit_workflows` + `verify_workflows_root`; a stale literal publishes the wrong or missing artifact. No deploy was executed or verified. |
| `netlify.toml:14` | `dist/` in the `public/_headers` comment | Documents where the copied headers land | `dist/` → `.artifacts/dist/` if `dist` moves | `audit_root_config` + `verify_workflows_root`; stale prose would mislead deploy maintenance. |
| `netlify.toml:19` | `publish = "dist"` | Netlify production publish root | `dist` → `.artifacts/dist` only if relocation is adopted | `audit_root_config` + `verify_workflows_root`; this is a production deploy contract and must move with the build output. |
| `eslint.config.js:25` | `dist/**` | ESLint ignore for standalone generated output | `dist/**` → `.artifacts/dist/**` if `dist` moves | `audit_root_config` + `verify_workflows_root`; otherwise the moved output is linted and old output is ignored incorrectly. |
| `eslint.config.js:27` | `dist/` in the race-avoidance comment | Explains why standalone generated output is ignored separately | `dist/` → `.artifacts/dist/` if `dist` moves | `verify_workflows_root` found this literal omitted from `root-config.md`; update documentation alongside the ignore if the directory moves. |
| `eslint.config.js:28` | `dist-agentic/**` | ESLint ignore for agentic generated output | `dist-agentic/**` → `.artifacts/dist-agentic/**` if relocation is adopted | `audit_root_config` + `verify_workflows_root`; stale ignore rules can lint generated output or leave the new output unignored. |
| `eslint.config.js:29` | `coverage/**` | ESLint ignore for generated coverage output | `coverage/**` → `.artifacts/coverage/**` if relocation is adopted | `audit_root_config` + `verify_workflows_root`; preserve the ignore breadth at the destination. |
| `eslint.config.js:31` | `playwright-report/**` | ESLint ignore for generated HTML report | `playwright-report/**` → `.artifacts/playwright-report/**` if relocation is adopted | `audit_root_config` + `verify_workflows_root`; preserve the ignore breadth at the destination. |
| `eslint.config.js:32` | `test-results/**` | ESLint ignore for Playwright results | `test-results/**` → `.artifacts/test-results/**` if relocation is adopted | `audit_root_config` + `verify_workflows_root`; preserve the ignore breadth at the destination. |
| `public/sw.js:12` | `dist/sw.js` in a comment | Documents the emitted service-worker rewrite | `dist/sw.js` → `.artifacts/dist/sw.js` if `dist` moves | `audit_root_config` + `verify_workflows_root`; synchronize with the Vite/service-worker build lane. |
| `public/sw.js:27` | `dist` in a comment | Documents the emitted precache manifest location | `dist` → `.artifacts/dist` if `dist` moves | `audit_root_config` + `verify_workflows_root`; synchronize with the Vite/service-worker build lane. |

## Adversarial findings

The first-wave workflow audit listed the workflow commands that do not themselves contain a path,
but it omitted the two CI Playwright commands at `.github/workflows/ci.yml:114-118`. Those commands
are indirect producers of the `test-results` tree and, for the default CI Playwright config, the
`playwright-report` tree. They are included above so the central reconciliation does not treat the
upload paths as the only workflow relationship.

The first-wave root-config audit omitted the explanatory `dist/` literal at
`eslint.config.js:27`. It has no runtime effect, but it is a path-bearing maintenance comment and
must be kept in the old → new inventory if the directory is relocated.

No workflow-local reference to `dist-agentic` or `ai-treatment-runs` was found. No workflow-local
`coverage` directory literal was found; the only coverage relationship is the `test:coverage`
producer above. `~/.cache/ms-playwright` is an external runner cache, not a repo-root artifact.
There is no workflow `defaults.run.working-directory`, artifact download path, or other path
override: relative workflow paths resolve from the checkout root.

The `.gitignore` entries for these directories were inspected during the cross-check but belong to
the separate tooling-dotfiles audit: `dist`, `coverage`, `playwright-report`, `test-results`,
`ai-treatment-runs/`, and `dist-agentic`. They are not duplicated as root-config ownership here.

## Commands and evidence

Only lightweight repository inspection was used:

```sh
git status --short
find . -maxdepth 1 -type f -print | sort
rg -n -F '<each of the six generated directory names>' .github/workflows netlify.toml \
  eslint.config.js index.html postcss.config.js tailwind.config.js tsconfig.json \
  tsconfig.scripts.json public
rg -n -S '(^|[[:space:]])(path|publish|command|working-directory|defaults|cwd|outputDir|reportsDirectory|directory|dir|root|base|outDir|if-no-files-found|name):|run:|uses:' .github/workflows
rg -n -S '(coverage|dist-agentic|test-results|ai-treatment-runs|playwright-report|(^|[^[:alnum:]_-])dist([^[:alnum:]_-]|$))' \
  .github/workflows netlify.toml eslint.config.js public
```

These commands completed successfully and produced the line references recorded above. Builds,
tests, `npm run verify`, `npm run docs:check`, artifact-manifest comparison, and all deployments
remain unrun and unverified. No files other than this verifier report were changed by this lane.

## Verdict for this scope

PASS for the read-only workflow/root-config inventory after reconciliation, with the two omissions
above corrected in this report. The deploy surfaces remain high-risk consumers: if `dist` is moved,
`netlify.toml`, both Pages commands, the sourcemap strip, both artifact inspections, the static
marker/manifest guard, Vite's output path, and the privacy/budget readers must be updated together.
This verifier does not recommend or reject moving `dist`; it records the deploy coupling for the
orchestrator's evidence-based decision.
