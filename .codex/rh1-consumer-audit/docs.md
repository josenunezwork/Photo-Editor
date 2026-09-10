# RH1 docs and root-Markdown consumer audit

Audit scope: `docs/**` plus root Markdown files, searched 2026-09-09 with `rg`. Generic uses of
the word “coverage”, package-internal `node_modules/**/dist`, and source math names such as
`pixelOps/coverage.ts` are excluded. `PLAN.md` and `CHANGELOG.md` were read-only as required.
All rows were found by **audit_docs**.

## Actual generated-artifact path references

| Location | Literal and role | Old → new if relocation is adopted | Classification |
|---|---|---|---|
| `README.md:466` | `dist/` static publish directory | `dist/` → `.artifacts/dist/` only if `dist` moves; otherwise retain | Current user documentation; deploy contract wording |
| `README.md:522` | `dist/` output named by `npm run build` | `dist/` → `.artifacts/dist/` only if build output moves; otherwise retain | Current script index |
| `docs/DEPLOYMENT.md:8` | `dist/` whole static deliverable | `dist/` → `.artifacts/dist/` only if deploy output moves; otherwise retain | Current deployment instructions |
| `docs/DEPLOYMENT.md:21` | `dist/` publish target | `dist/` → `.artifacts/dist/` only if deploy output moves; otherwise retain | Current deployment instructions |
| `docs/DEPLOYMENT.md:30` | `dist/manifest.webmanifest` | `dist/manifest.webmanifest` → `.artifacts/dist/manifest.webmanifest` only if moved; otherwise retain | Current artifact contents description |
| `docs/DEPLOYMENT.md:32` | `dist/` publish target | `dist/` → `.artifacts/dist/` only if deploy output moves; otherwise retain | Current deployment instructions |
| `docs/DEPLOYMENT.md:39` | `dist/` in build command comment | `dist/` → `.artifacts/dist/` only if build output moves; otherwise retain | Current command example |
| `docs/DEPLOYMENT.md:42` | `dist/` self-contained site | `dist/` → `.artifacts/dist/` only if moved; otherwise retain | Current local preview instructions |
| `docs/DEPLOYMENT.md:70` | `dist/public/_headers` | `dist/public/_headers` → `.artifacts/dist/public/_headers` only if moved; otherwise retain | Current host configuration description |
| `docs/DEPLOYMENT.md:105` | `dist/` build copy target | `dist/` → `.artifacts/dist/` only if moved; otherwise retain | Current deployment instructions |
| `docs/HOSTED_DEPLOYMENT.md:26` | Mermaid label `static dist/` | `dist/` → `.artifacts/dist/` only if moved; otherwise retain | Current deployment diagram |
| `docs/AUTOMATION.md:1250` | built `dist/` inspected by `privacy:inspect:dist` | `dist/` → `.artifacts/dist/` only if script/build output moves; otherwise retain | Current gate documentation |
| `docs/AUTOMATION.md:1231` | `./ai-treatment-runs/<run>/approval.json` CLI input | `ai-treatment-runs/` → `.artifacts/ai-treatment-runs/` if run output moves | Current operator command example; must track `scripts/ai-treatment-run.ts` |
| `docs/AUTOMATION.md:1011` | `ai-treatment-runs/agentic-harness-live/.../` evidence directory | Historical evidence path; preserve as immutable receipt unless the evidence is physically relocated | Historical live-evidence receipt, not a current output contract |
| `docs/adr/0004-agent-runs.md:277` | same `ai-treatment-runs/agentic-harness-live/.../` evidence directory | Preserve historical path; do not rewrite a receipt reference solely for hygiene | Historical ADR evidence |
| `docs/agents/e2e-discipline.md:16` | `dist-agentic` preview output | `dist-agentic` → `.artifacts/dist-agentic` if agentic output moves | Current E2E runbook table |
| `docs/agents/e2e-discipline.md:33` | `dist-agentic` served directory | `dist-agentic` → `.artifacts/dist-agentic` if agentic output moves | Current E2E runbook |
| `docs/agents/e2e-discipline.md:117` | `dist-agentic` built preview | `dist-agentic` → `.artifacts/dist-agentic` if agentic output moves | Current E2E runbook table |
| `docs/agents/e2e-discipline.md:251` | `test-results/agent-run/` wiped by chromium-desktop | `test-results/agent-run/` → `.artifacts/test-results/agent-run/` if output moves | Current cleanup behavior/runbook |
| `docs/agents/bundle-audit.md:21` | `dist/index.html` boot manifest | `dist/index.html` → `.artifacts/dist/index.html` if moved; otherwise retain | Current bundle audit procedure |
| `docs/agents/bundle-audit.md:50` | `dist/assets/index-*.js.map` source map | `dist/assets/index-*.js.map` → `.artifacts/dist/assets/index-*.js.map` if moved; otherwise retain | Current bundle audit procedure |
| `docs/agents/agent-ux-a11y-audit.md:67` | `dist/assets/index-*.css` built stylesheet | `dist/assets/index-*.css` → `.artifacts/dist/assets/index-*.css` if moved; otherwise retain | Historical/recorded audit evidence pattern |
| `docs/plan/07-imp-rounds-1-47-and-agent-run.md:246` | `dist/sw.js` emitted service worker | `dist/sw.js` → `.artifacts/dist/sw.js` if moved; otherwise retain | Historical implementation evidence |
| `docs/plan/07-imp-rounds-1-47-and-agent-run.md:247` | `dist/precache-manifest.json` | `dist/precache-manifest.json` → `.artifacts/dist/precache-manifest.json` if moved; otherwise retain | Historical implementation evidence |
| `docs/plan/07-imp-rounds-1-47-and-agent-run.md:882` | `dist/assets/index-*.js.map` | `dist/assets/index-*.js.map` → `.artifacts/dist/assets/index-*.js.map` if moved; otherwise retain | Historical measured bundle evidence |
| `docs/plan/08-creative-studio-and-designer-team.md:253,288,298` | `dist/assets/` emitted chunks | `dist/assets/` → `.artifacts/dist/assets/` if moved; otherwise retain | Historical bundle routing evidence |
| `docs/plan/09-imp-rounds-48-61-and-frontier-agency.md:683` | `dist/assets/index-*.js.map` | `dist/assets/index-*.js.map` → `.artifacts/dist/assets/index-*.js.map` if moved; otherwise retain | Historical bundle evidence |
| `docs/plan/09-imp-rounds-48-61-and-frontier-agency.md:1214` | standalone `dist/` and `dist-agentic` | `dist/`/`dist-agentic` → corresponding `.artifacts/` paths if moved | Historical build-mode evidence |
| `docs/plan/09-imp-rounds-48-61-and-frontier-agency.md:1779` | gate reads `dist/` | `dist/` → `.artifacts/dist/` if gate changes; otherwise retain | Historical gate evidence |
| `docs/plan/10-agent-experience-ax.md:63,677-678,768,815` | `dist/assets/`, `dist/index.html`, `dist/precache-manifest.json` | each `dist/...` → `.artifacts/dist/...` if moved; otherwise retain | Historical bundle/precache evidence |
| `docs/plan/05-improvement-i400-i489-and-r6.md:784` | historical `dist/` GitHub Pages publish | Preserve historical statement; update only if describing current behavior | Historical release record |
| `CHANGELOG.md:704` | `ai-treatment-runs/agentic-harness-live/.../` evidence directory | Preserve historical receipt path; do not edit CHANGELOG per lane constraint | Historical changelog evidence |

## Explicit non-findings

No `coverage/`, `playwright-report/`, or bare `test-results/` references were found in the scoped
documentation/root-Markdown set beyond the `test-results/agent-run/` row above. `AGENTS.md` contains
coverage terminology and `PLAN.md` contains coverage concepts, but neither names the generated
`coverage/` directory as a filesystem artifact. `docs/agents/agent-ux-a11y-audit.md:549` is a
third-party `node_modules/.../dist/index.mjs` source path and is not a repo artifact consumer.

The current `dist` and `dist-agentic` references are split between live instructions and historical
receipts. If the implementation concludes that `dist` remains in place because it is the deploy
contract, all `dist` rows above remain intentionally unchanged; only relocated non-deploy output
rows should receive `.artifacts/` replacements. The historical evidence paths should not be
rewritten merely to make old receipts appear current.

## Evidence and risk

Commands run (read-only):

```sh
rg -n --hidden --glob 'docs/**' --glob '*.md' '(coverage|dist-agentic|dist|test-results|ai-treatment-runs|playwright-report)'
rg -n --glob 'docs/**' --glob 'README.md' --glob 'AGENTS.md' --glob 'PLAN.md' --glob 'CHANGELOG.md' --fixed-strings <artifact-name>
```

No build, test, deploy, `npm run verify`, or artifact manifest comparison was run. The highest-risk
consumer is the current deployment path in `docs/DEPLOYMENT.md` and README, which must stay aligned
with `netlify.toml`, workflow publish commands, and the eventual `dist` verdict. The `ai-treatment-
runs` historical paths are the main false-positive risk: changing them would damage evidence
provenance without changing a live consumer.
