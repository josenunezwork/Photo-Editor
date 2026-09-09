# TSP5c — CI browser provisioning order, the helper opt-in guard, and the `.browser` read path

Status: ⬜ planned 2026-09-09 (orchestrator), small follow-up to TSP5; hand to Codex after TSP5
lands. Baseline: `main` after the TSP5 fast-forward.

## Read first

`AGENTS.md` (§ Session hygiene — "npm scripts are additive-only", never delete an eslint-disable;
§ Test file naming), `PLAN.md`, `docs/agents/spec-authoring.md`, `tests/runner/README.md`,
`src/test/moduleBrowser.ts`, `.github/workflows/ci.yml`, `eslint.config.js`, and one existing
`.contract.test.ts` (e.g. `src/ui/automation/agentRun/look/agentLookBoundary.contract.test.ts`)
for the repo's fail-closed static-guard idiom.

## Why this lane exists (findings from the TSP5 step-1 audit, 2026-09-09)

1. **CI runs the 19 module-browser files before any browser is installed.** In
   `.github/workflows/ci.yml` the `Unit tests + coverage` step (`npm run test:coverage`, ubuntu)
   precedes `Cache Playwright browsers` / `Install browser canary` by ~40 lines. Vitest's include is
   `src/**/*.test.ts`, so every `*.browser.test.ts` file (first added 2026-07-31; 17 more since
   2026-09-06) runs there, and none has a no-browser guard. On Linux the runner falls back to the
   base forks config (`candidatePlatforms: ["darwin"]`), so they run in forks, serially, with no
   executable. The orchestrator could not read the CI history (private repo, no `gh`), so the
   standing state of that step is **unknown**; TSP5 step 1 did not change it (a missing browser
   fails the launch on either backend), but it must be made explicit and correct.
2. **The helper opt-in is an unenforced convention.** `tests/runner/README.md` says module-browser
   tests "opt in through `src/test/moduleBrowser.ts`", but nothing stops a new
   `*.browser.test.ts` from calling `chromium.launch` directly and silently landing on SwiftShader.
   No `no-restricted-imports` entry, no contract test, and `docs:check` does not read
   `tests/runner/README.md`.
3. **The read path does not route authors to the helper.** `AGENTS.md` § Test file naming's
   `.browser` bullet says "launches a Vite-served runtime in real Chromium from Vitest" and nothing
   about the helper or the `backend: 'shell'` exception; the `.process` bullet links the runner
   README, the `.browser` bullet does not. `docs/ARCHITECTURE.md`'s `src/test/` line does not name
   `moduleBrowser.ts`.
4. **Ten of the 19 browser files can strand a private Vite cache** (TSP5 audit, major). They call
   `startModuleBrowserServer()` and then `await launchModuleBrowser(...)` *before* entering `try`,
   so a rejected launch skips `server.close()` — which since TSP5 step 2 is the hook that removes
   the server's private `cacheDir`. Several cleanup blocks also `await browser.close()` before
   `server.close()`, so a browser-close error skips the latter too. The lifecycle hole predates
   TSP5; the private caches make it leave residue under `node_modules/.cache/`. Fork exit still
   releases the port and unique names prevent reuse, so this is hygiene, not correctness.
5. Five Playwright configs (`agentic`, `shipped-agent-run`, `docs`, `agent-colocation`,
   `agent-live`) still launch the headless shell while the two CI configs use `channel: 'chromium'`
   since TSP4. Not this lane's job to change; this lane records the split in the runner README so it
   is a documented decision rather than an accident.

## Goal

Close the cache-cleanup hole so no failure path leaves residue; make CI's browser provisioning precede the first command that launches a browser; make a direct
`chromium.launch` in a `.browser.test` file a red build; make the `.browser` bullet route to the
helper. No behaviour change to any test, no new npm script unless additive, no change to which
backend any file uses.

## Constraints

1. `ci.yml`: move the `Cache Playwright browsers`, `Install browser canary (cached)` and
   `Install browser canary` steps (keep them byte-identical, including the cache key and the
   `if:` conditions) to immediately before `Unit tests + coverage`. Do not reorder anything else;
   do not change `npm run test:coverage`. Add a one-line comment above the moved block saying why
   (module-browser Vitest files need the bundled Chromium, and `channel: 'chromium'` needs the
   full build that `playwright install chromium` provides alongside the headless shell). Confirm from
   `node_modules/playwright-core` (registry data in `lib/coreBundle.js`) that `install chromium`
   in the locked Playwright version provisions both `chromium` and `chromium-headless-shell`, and
   cite the evidence in the spec; if it does not, say so and stop rather than guessing.
2. Guard: prefer a `.contract.test.ts` under `src/test/` that reads every `src/**/*.browser.test.ts*`
   statically and fails if any contains `chromium.launch(` or imports `chromium` from
   `@playwright/test`, with an allowlist that is empty today. Mutation-audit it (add a direct launch
   to a scratch copy → red; restore → green). An ESLint `no-restricted-imports` rule scoped to
   `**/*.browser.test.ts*` is acceptable instead if it reports the same violation; do not do both.
3. `AGENTS.md` § Test file naming `.browser` bullet: one sentence naming `src/test/moduleBrowser.ts`
   as the launch path, the native-Chromium default, and `backend: 'shell'` as a documented
   exception recorded in the governing spec, linking `tests/runner/README.md`. Do not touch any
   other AGENTS.md line. `docs/ARCHITECTURE.md` `src/test/` description: add `moduleBrowser.ts`
   to the list if the line enumerates files; otherwise leave it.
4. `tests/runner/README.md`: one paragraph recording the Playwright-config renderer split (item 4
   above) as a known, deliberate state, with the five config names.
5. Cleanup: give the 19 browser files one acquisition/teardown shape that cannot leak — the
   simplest is a helper that owns both resources (e.g. `withModuleBrowser(async ({page}) => …)`)
   or, if that churns too many files, wrap acquisition so the server is closed when the launch
   rejects and `server.close()` runs in its own `finally` independent of `browser.close()`. Prove
   it by forcing a launch rejection in a scratch copy and confirming no directory survives under
   `node_modules/.cache/module-browser/` (or wherever step 2 put them); restore byte-identically
   and report the sha256. Do not change what any test asserts.
6. `docs:check`, `lint`, `typecheck:scripts` and `verify` green. No full-suite run needed beyond
   the new contract test and `verify`; the orchestrator gates the rest.

## File ownership

`.github/workflows/ci.yml`, `src/test/moduleBrowser.ts` and `src/test/moduleBrowserServer.ts`
(lifecycle only), the acquisition/teardown lines of the 19 `*.browser.test.ts*` files (no oracle
edits), one new `src/test/*.contract.test.ts` (or `eslint.config.js` if the
lint route is chosen), `AGENTS.md` (the `.browser` bullet only), `docs/ARCHITECTURE.md` (the
`src/test/` line only), `tests/runner/README.md`, this spec. Everything else is out of bounds.

## Acceptance

```
npx vitest run --no-file-parallelism src/test
npm run test:parallel -- --reporter=default src/lib/text src/engine/documentGeometryResources.browser.test.ts
npm run verify
```

Plus the mutation audit for the guard, recorded in this spec with the sha256 of the restored file.

## Report

The ci.yml diff, the Playwright install evidence, the guard's mutation receipt, the AGENTS.md
sentence, files changed, commit SHAs. State explicitly that CI's standing status was not observed
and that the reorder is a correctness change regardless of it.
