# TSP5c — CI browser provisioning order, the helper opt-in guard, and the `.browser` read path

Status: ✅ implemented and locally verified 2026-09-09 in one quiet window. Baseline:
clean `codex/tsp5c` at `b1cde88465b731a2885c96b1050ca51e0c39e027` (post-TSP5 `main`).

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

## Implementation evidence (2026-09-09)

The baseline checkout was clean. Reading and editing used only lightweight filesystem/git
operations while BR1 owned the machine's benchmark slot; no Node, npm, Vite, Vitest, build, or
browser command was started during that phase. All runtime verification is reserved for one
final window after the required `ps aux | grep -E 'vitest|playwright|chrom|vite'` quiet check.
The three acceptance commands above are the authorized scope; no full Vitest corpus or
Playwright suite is part of this lane. `npm run verify` already includes `docs:check`, `lint`,
and `typecheck:scripts` (`package.json:15`), so they need no separate duplicate runs.

### Playwright provisioning and CI

The dependency lock and installed `node_modules/playwright-core/package.json` both pin **1.61.1**
(`package-lock.json:5692–5718`). In that exact package's `lib/coreBundle.js:67929–67934`,
`installBrowsers` maps absent `--only-shell`/`--no-shell` flags to `shell: undefined` and calls
`registry.resolveBrowsers(args, { shell })`. The registry's `resolveBrowsers` at
`lib/coreBundle.js:29383–29388` expands `chromium` to **both** `handleArgument("chromium")`
and `handleArgument("chromium-headless-shell")` unless one of those explicit flags excludes it.
`lib/coreBundle.js:67953` passes those executables to `registry.install`. The descriptor entries
at `lib/coreBundle.js:28674–28707` have their own download/install handlers; `browsers.json:5–16`
lists both at revision `1228`. Finally, `lib/coreBundle.js:42568–42576` selects the full executable
for `channel: 'chromium'` and the shell for ordinary headless launches. Constraint 1's stop gate
is satisfied by the installed locked implementation, without downloading or launching anything.

The cache/install block moves from baseline `ci.yml:95–113` to immediately before coverage
(baseline `ci.yml:70–71`), including its existing comments. Only the requested explanatory
comment is added. Cache key, paths, step ids, `if:` conditions, install commands, coverage
command, and the relative order of all other steps are preserved. CI's standing status was
**not observed**; this reorder is a correctness change regardless of that unknown status.

### Guard and lifecycle

`src/test/moduleBrowser.contract.test.ts` walks the actual source tree recursively, including
untracked `.browser.test.ts*` files, and fails on filesystem errors or an empty discovery.
Its exact-path allowlist is empty. The AST check rejects direct Chromium launch calls (including
whitespace/comment and bracket spellings), aliased Chromium imports, and runtime Playwright
namespace/default/dynamic/require shortcuts; type-only Browser/Page imports remain valid.
This is the one guard implementation; `eslint.config.js` is unchanged.

`startModuleBrowser` in `src/test/moduleBrowser.ts` owns the server and browser together:
a rejected launch closes the server before rejecting, and the returned `close()` puts server
closure in a `finally` independent of browser closure. All 19 browser files use this owner,
with per-case lifetimes retained for case-owned browsers and beforeAll/afterAll lifetimes
retained for suite-owned browsers. The single-case canonicalization file now acquires its
server together with its browser inside the test, after its unchanged PNG-source assertion.
All oracles, browser-evaluated code, launch arguments, and the two explicit shell exceptions
are preserved. `moduleBrowserServer.ts` needs no change: its existing `finally` removes the
private cache after the optimizer stops.

The independent read-only audit confirmed the baseline count: 19 files / 24 launch sites;
ten files had the definite per-test launch-before-try hole and 15 had sequential browser/server
teardown. The three other suite-owned launches rely on Vitest's afterAll even when beforeAll
rejects (`node_modules/@vitest/runner/dist/chunk-hooks.js:1706–1739`), so they do not falsify
the count of ten. No material factual premise was falsified. No static source/hash pin was
found for the edited browser files. If both launch and server cleanup reject, the new owner
reports both errors in an AggregateError instead of hiding the original launch failure.

The `.browser` bullet is the only changed `AGENTS.md` line and names the helper, native default,
spec-recorded shell exception, and runner README. `docs/ARCHITECTURE.md:1364–1366` describes
the test directory by responsibilities rather than enumerating files, so constraint 3 leaves
it unchanged. The runner README now explains the owning helper and records the deliberate
renderer split: `playwright.config.ts:46` / `playwright.agent.config.ts:24` select Chromium;
`playwright.agentic.config.ts`, `playwright.shipped-agent-run.config.ts`,
`playwright.docs.config.ts`, `playwright.agent-colocation.config.ts`, and
`playwright.agent-live.config.ts` retain the default headless shell.

### Final verification receipts

The single quiet verification window ran on **Node v26.3.0**, 2026-09-09
23:09:48–23:11:06 PDT (77.3 s overall). The required process-name grep matched only agent
command text and idle crash handlers; a process-identity cross-check found no live Vitest,
Playwright, Vite, or test Chromium process. The preflight snapshot is
`/tmp/tsp5c-b1cde884-quiet-processes.txt`.

| Check | Outcome | Complete command wall time |
| --- | --- | ---: |
| Guard with an untracked scratch browser file containing `void chromium.launch();` | Expected exit 1: whole-tree guard red, 1 failed / 8 passed | 1.303 s |
| Restored guard plus scratch lifecycle probes | Exit 0: 2 files / 11 tests passed | 1.268 s |
| `npx vitest run --no-file-parallelism src/test` | Exit 0: 2 files / 11 tests passed | 0.923 s |
| `npm run test:parallel -- --reporter=default src/lib/text src/engine/documentGeometryResources.browser.test.ts` | Exit 0: 14 files / 185 tests passed | 7.479 s |
| `npm run verify` | Exit 0: typechecks, lint, import/docs/UI/parity/automation/hosted checks, production build passed | 65.911 s |

These wall times are acceptance receipts, not benchmark claims. No Playwright suite or full
Vitest corpus ran. All verification commands ran back to back in this one window; runtime
verification stopped after completion. Subsequent changes only record these receipts.

**Guard mutation receipt.** The scratch file copied
`src/engine/documentGeometryResources.browser.test.ts`, appended a direct launch, and failed
the guard with `src/test/tsp5c-scratch/guard.browser.test.ts` named in the diagnostic. Restoring
its original bytes made the guard green. Restored scratch/source SHA-256:
`c20830b67731fae055ec53df5f17a6d57fc9cefea83908b9b3ab52f5695fca8e`.
The new contract test's own SHA-256 is
`1bc771ea8247538555f87b970b2c710c7448850527b09da7aa9c4e0f3cf7aae4`.

**Lifecycle mutation receipt.** A scratch copy of `src/test/moduleBrowser.ts` forced
`executablePath: '/__tsp5c_missing_chromium__'` at its launch call. The real Vite server created
`node_modules/.cache/module-browser/48173-ufv3Uu`; the actual Playwright launch rejected
because the executable did not exist, and the directory was gone before the rejection returned
to the probe. A second probe supplied a browser whose `close()` rejected; its independently
created `48173-B4r6KL` directory was also removed. Both probes observed **empty → one private
directory → empty**, and the cache root was empty again after all acceptance commands.
The scratch helper was restored byte-identically, SHA-256:
`dd9fb25add61173f24d68f827ad66efca71f0f3192eff55cdc493a9a58a7bdba`.
All scratch test/helper files were removed before acceptance; canonical source files were never
mutated for these failure probes.

**Oracle and scope receipt.** AST extraction compared all 19 files against `b1cde884` and
proved exact text identity for 712 assertion call-expression nodes (including inner
`expect` calls and outer matcher calls), 44 browser-evaluation call spans, and all 24 launch
argument lists. An independent zero-context diff review also found no navigation, page/context,
timeout, fixture, tolerance, expected-value, or skip changes. The moved CI block is byte-identical,
SHA-256 `c89b828fb2c677eede3da3cd128020966db30e3a041da2cb5c65d9c8d608d2d6`.
The unchanged lock SHA-256 is
`930e7af12c7a21a50690a9559da9ee6574ef44b9640e546c99c37f101d5f6404`.
No package script, dependency lock, eslint-disable, PLAN.md, .codex/README.md, CHANGELOG.md,
moduleBrowserServer.ts, or docs/ARCHITECTURE.md changed. `git diff --check` passed.

Full command logs, per-file oracle hashes, and lifecycle observations are in
`/tmp/tsp5c-b1cde884-receipts/`; `receipt.json` binds the run to the base, dirty-diff hash,
guard hash, and restored source hashes. The scratch orchestration source is
`/tmp/tsp5c-b1cde884-acceptance.mjs`.

### Changed files and commits

- `be790b5a` — `fix(ci): provision Chromium before module-browser coverage`
- `61c6cf3e` — `fix(test): close module-browser resources on failure`
- `cc502c12` — `test: enforce the module-browser launch helper`
- A final documentation-only commit records this spec's receipts; its SHA is in the handoff.

25 files total: this spec, `.github/workflows/ci.yml`, the single `AGENTS.md` bullet,
`tests/runner/README.md`, `src/test/moduleBrowser.ts`, the new
`src/test/moduleBrowser.contract.test.ts`, and these 19 browser files (acquisition/teardown only):

- `src/engine/Compositor.adjustmentMasks.parity.browser.test.ts`
- `src/engine/documentGeometryResources.browser.test.ts`
- `src/lib/automation/agent/creative/candidateCorrectionDocumentV1.advanced.parity.browser.test.ts`
- `src/lib/automation/agent/creative/candidateCorrectionDocumentV1.parity.browser.test.ts`
- `src/lib/automation/agent/creative/candidateCorrectionDocumentV1.provisional.parity.browser.test.ts`
- `src/lib/automation/agent/creative/candidateDerivationDirectionsV1.parity.browser.test.ts`
- `src/lib/automation/agent/creative/candidateDerivationSeriesV1.parity.browser.test.ts`
- `src/lib/automation/agent/creative/cp00GraphHistory.parity.browser.test.ts`
- `src/lib/automation/agent/creative/creativeCorrectionResources.parity.browser.test.ts`
- `src/lib/automation/agent/creative/instrumentDerivationV1.parity.browser.test.ts`
- `src/lib/referenceImages/canonicalization.browser.test.ts`
- `src/lib/text/text.browser.test.ts`
- `src/ui/canvas/agent/cp11ExistingGraph.parity.browser.test.ts`
- `src/ui/canvas/agent/cp11MaskedRegions.parity.browser.test.ts`
- `src/ui/canvas/agent/creativePartnerCandidateAdapter.parity.browser.test.ts`
- `src/ui/canvas/creativePartner/series/seriesNativeHost.parity.browser.test.ts`
- `src/ui/canvas/creativeStudio/creativeStudioCanvasArtifactHost.parity.browser.test.ts`
- `src/ui/canvas/pixelOps/regionTileHistory.maskPrecision.browser.test.ts`
- `src/ui/hooks/useTextInputSplices.browser.test.ts`

CI's standing status was **not observed**. The reorder is a correctness change regardless.
The authorized local acceptance is complete; full-corpus/Playwright landing gates remain with
the orchestrator.
