# RH1 root-config consumer audit

Audit lane: `audit_root_config`
Date: 2026-09-09
Found by: `audit_root_config` (all entries below)

Scope was root configuration and root-adjacent emitted-artifact references, excluding
`package.json`, Vite/Vitest/Playwright configs, dotfiles, scripts, workflows, docs, and tests
assigned to other lanes. Searches were limited to repository text and did not run builds or tests.

## Inventory

| Location | Exact literal / implicit path | Role | Old → new candidate | Risk / recommendation |
|---|---|---|---|---|
| `netlify.toml:14` | `dist/` in comment | Documents that `public/_headers` is emitted into the Netlify publish directory | `dist/` → `.artifacts/dist/` if `dist` moves | Must stay synchronized with the actual `publish` setting; stale comment can mislead deploy maintenance. Keep `dist` if the deploy contract remains root based. |
| `netlify.toml:19` | `publish = "dist"` | Netlify production publish directory | `dist` → `.artifacts/dist` only if relocation is adopted | Critical deploy contract. A move requires this setting and the build output to change atomically. Recommendation pending central `dist` verdict; retaining `dist` is the lower-risk evidence-based option. |
| `eslint.config.js:25` | `dist/**` | ESLint ignore for generated standalone build output | `dist/**` → `.artifacts/dist/**` if `dist` moves | If output moves, old output becomes lintable and the new output may be linted unless this ignore is rewritten. |
| `eslint.config.js:28` | `dist-agentic/**` | ESLint ignore for generated agentic artifact output | `dist-agentic/**` → `.artifacts/dist-agentic/**` | Must move with the agentic output directory or lint will scan generated files. |
| `eslint.config.js:29` | `coverage/**` | ESLint ignore for generated coverage output | `coverage/**` → `.artifacts/coverage/**` | Must move with coverage output. |
| `eslint.config.js:31` | `playwright-report/**` | ESLint ignore for Playwright HTML report | `playwright-report/**` → `.artifacts/playwright-report/**` | Must move with report output. |
| `eslint.config.js:32` | `test-results/**` | ESLint ignore for Playwright test artifacts | `test-results/**` → `.artifacts/test-results/**` | Must move with test-results output. |
| `public/sw.js:12` | `dist/sw.js` in comment | Describes Vite's rewritten emitted service worker location | `dist/sw.js` → `.artifacts/dist/sw.js` only if `dist` moves | This is documentation in a shipped source asset, but it explains a real build rewrite. Update only with the service-worker/build lane and preserve the runtime output contract. |
| `public/sw.js:27` | `dist` in comment | Documents where `precache-manifest.json` is emitted | `dist` → `.artifacts/dist` only if `dist` moves | Same synchronization risk as above; no runtime path read occurs in this source file. |

## Negative findings and implicit defaults

The root configuration files inspected (`index.html`, `postcss.config.js`, `tailwind.config.js`,
`tsconfig.json`, and `tsconfig.scripts.json`) contain no generated-artifact path or output-directory
references. `netlify.toml` contains no `coverage`, `dist-agentic`, `test-results`,
`ai-treatment-runs`, or `playwright-report` path. No root config in this lane defines an implicit
output directory beyond the Vite/Vitest/Playwright/package surfaces assigned elsewhere.

`public/sw.js` has no executable filesystem access to `dist`; its two matches are explanatory
comments. The emitted `dist/sw.js` and `precache-manifest.json` behavior is owned by the service
worker/Vite build audit and should be reconciled there.

## Evidence commands

```sh
find . -maxdepth 1 -type f -print | sort
rg -n -C 2 '(coverage|dist-agentic|test-results|ai-treatment-runs|playwright-report|\\bdist\\b)' \
  netlify.toml eslint.config.js public/sw.js index.html postcss.config.js tailwind.config.js \
  tsconfig.json tsconfig.scripts.json
```

No files besides this audit note were changed by this lane. Builds, tests, `docs:check`, deploys,
and artifact-manifest comparison remain unrun and unverified.
