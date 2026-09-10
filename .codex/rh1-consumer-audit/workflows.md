# RH1 workflow consumer audit — found-by `audit_workflows`

Scope: `.github/workflows/{ci,deploy,deploy-static}.yml`. This is a read-only path audit;
no workflow was executed and no build/test/deploy command was run.

## Real generated-path consumers

| File:line | Exact literal / command | Role | Old → candidate new | Risk / finding |
|---|---|---|---|---|
| `.github/workflows/ci.yml:130` | `npm run privacy:inspect:dist` | Indirect consumer of the build output; the npm script resolves `dist` | `dist` → `.artifacts/dist` only if the script and build output move | CI privacy gate would inspect the wrong/missing directory if the script is not updated. |
| `.github/workflows/ci.yml:142-143` | `playwright-report`, `test-results` | `actions/upload-artifact@v4` multiline upload input, retained as browser diagnostics | `playwright-report` → `.artifacts/playwright-report`; `test-results` → `.artifacts/test-results` | Both are literal upload roots. `if-no-files-found: ignore` means CI may remain green while silently uploading nothing after an incomplete relocation. |
| `.github/workflows/deploy.yml:87` | `npm run privacy:inspect:dist` | Indirect consumer of hosted build output | `dist` → `.artifacts/dist` only if script/build move | Hosted privacy gate would inspect the wrong/missing directory. |
| `.github/workflows/deploy.yml:93` | `find dist -type f -name '*.map' -delete` | Destructive sourcemap stripping inside hosted deploy artifact | `dist` → `.artifacts/dist` | Must be changed atomically with build output; otherwise public deploy artifact retains maps or the command fails. |
| `.github/workflows/deploy.yml:96` | `npm run hosted:inspect:dist` | Indirect consumer of hosted build output | `dist` → `.artifacts/dist` only if script/build move | Hosted artifact boundary check would inspect the wrong/missing directory. |
| `.github/workflows/deploy.yml:151` | `command: pages deploy dist ...` | Canonical hosted Cloudflare Pages publish root | `dist` → `.artifacts/dist` if relocation is adopted | Production deploy uploads the wrong/missing directory unless changed together with build/config/scripts. No deploy was executed or verified. |
| `.github/workflows/deploy-static.yml:64` | `index="dist/index.html"` | Offline artifact marker/index guard | `dist` → `.artifacts/dist` | Guard would fail or inspect stale output after relocation. |
| `.github/workflows/deploy-static.yml:78-79` | `dist/manifest.webmanifest` | Offline PWA manifest existence guard and error text | `dist` → `.artifacts/dist` | Guard would fail or inspect stale output after relocation. |
| `.github/workflows/deploy-static.yml:89` | `command: pages deploy dist ...` | Canonical static Cloudflare Pages publish root | `dist` → `.artifacts/dist` if relocation is adopted | Static production publish uploads the wrong/missing directory unless changed atomically. No deploy was executed or verified. |

## Workflow commands that are relevant but do not themselves name a path

| File:line | Command / input | Relationship |
|---|---|---|
| `.github/workflows/ci.yml:70` | `npm run test:coverage` | Produces coverage according to package/config; no workflow-local `coverage` literal. The config/script audit must trace its output directory. |
| `.github/workflows/ci.yml:75-76` | `npm run automation:artifacts:check` | Checks generated automation artifacts; no workflow-local generated directory literal. Trace script ownership separately. |
| `.github/workflows/ci.yml:127` | `npm run build` | Produces `dist`; relocation must be implemented in Vite/build config and all downstream consumers. |
| `.github/workflows/deploy.yml:81` | `npm run build` | Produces hosted `dist`; same relocation dependency. |
| `.github/workflows/deploy-static.yml:54` | `npm run build` | Produces offline `dist`; same relocation dependency. |
| `.github/workflows/ci.yml:103` | `~/.cache/ms-playwright` | External browser cache under the runner home, not a repo-root generated directory; do not relocate under `.artifacts`. |

## Complete workflow literal inventory

The only repo-root generated directory literals found in workflow YAML are `dist` (directly at
deploy/strip/guard sites and indirectly through the three `*:inspect:dist` scripts),
`playwright-report`, and `test-results` (upload inputs). There are no workflow-local literals for
`coverage`, `dist-agentic`, or `ai-treatment-runs`; those require their own script/config audits.
The upload action has no `working-directory`, `defaults.run`, `if-no-files-found` other than
`ignore`, or artifact download step that changes path resolution. All relative paths resolve from
the checked-out repository root.

## Recommendation pending central reconciliation

If non-deploy outputs move under `.artifacts`, update the upload inputs to
`.artifacts/playwright-report` and `.artifacts/test-results`. Treat `dist` as a separate deploy
decision: it is a literal contract in both Pages commands plus the static guard and hosted
sourcemap strip. A move requires an atomic update across all deploy surfaces and a real artifact
manifest comparison by the orchestrator. This audit does not decide the final `dist` verdict.
