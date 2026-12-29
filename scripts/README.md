# `scripts/` — what each script is for

Every script here is run through an `npm run` alias in `package.json` unless the table says
otherwise; the alias is the supported entry point. `npm run docs:check` fails if a script file
is missing from this index, so add a row when you add a script. Colocated `*.test.ts` files
are that script's own tests and are not listed.

**Two rules from `AGENTS.md` (Session hygiene) that shape this directory:**

- **npm scripts are additive-only.** Never wrap, rename, or re-plumb an existing alias; add a
  `:x` sibling instead. That is why a few aliases below are exact duplicates of each other —
  they are kept on purpose and are listed together so nobody hunts for a difference.
- **Regenerate, never hand-edit** `docs/generated/*` and `automation-agent-kit/*`.

## Aliases without a script file

These aliases invoke a tool directly, compose existing gates, or provide platform and credential
wrappers. They have no same-named file under `scripts/`, but remain supported entry points.

| Script | Alias | Purpose |
|---|---|---|
| *(aggregate)* | `verify` | Runs the ordered type, lint, documentation, UI, automation, hosted, and build gates; the orchestrator runs test suites separately. |
| *(full acceptance)* | `verify:full` | Runs `verify`, full unit coverage, then standalone privacy and bundle checks; stops at the first failure. |
| `gate-unit-shards.mjs` | *(imported by `gate.mjs`)* | Sizes independent qualified unit controllers, balances exact discovered files by prior timing hints, retains browser/socket tests in one ordered controller, and refuses incomplete JSON result unions. |
| `gate.mjs` | `gate`, `gate:full` | Checks pins, static checks, related Vitest units and mandatory guards, the build, and bundle and chunk checks. Full, unknown-base, infrastructure and broad changes select all units. Use `--only <group>` to diagnose one unit group. Independent checks continue after a failure. `--fail-fast` stops at the first failure. |
| `refresh-pins.mjs` | `pins` | Deterministically regenerates the chunk collision table, generated automation artifacts, and the three rounded totals in `scripts/bundle-baseline.json` (plus prunes consumed `scripts/bundle-growth-allowances.json` entries) with per-pin diffs; `--check` validates schemas and refuses stale pins without updating them. The list of editor files outside `src/`, `featureProjects/workingSet/editor-source.json`, is kept by hand: when a script the Vite config imports is missing there, or a listed file is gone, it stops and names the path, and it writes the list only to shorten the old form a merge brought back. `--only generated` regenerates just the recipe surface and automation artifacts (the lander runs it on the merged tree before its tests); `--only heavy` does the rest. Behavioral provider snapshots require a deliberate update. |
| `adr-drafts.mjs` | *(lander)* | Numbers `docs/adr/draft-<lane>.md` at landing: next number after the highest file or index row, renames and retitles it, rewrites links to it, and adds an index row for every numbered record that lacks one. |
| *(per-commit fast tier)* | `verify:quick` | Runs `typecheck`, `typecheck:scripts`, `lint:cached`, and `test:fast`: the gate for every coherent change and every commit. It proves the uncommitted change only; the landing gate adds broader evidence. |
| *(Vite)* | `dev`, `dev:engine`, `build`, `build:fast`, `preview` | Starts Vite (`dev:engine` with the image engine entry enabled on 127.0.0.1), creates the production artifact (`build:fast`: a local check build without tsc, Terser or sourcemaps, never for release), or previews that artifact. |
| *(TypeScript)* | `typecheck`, `typecheck:scripts` | Checks the application project or the strict scripts-and-tests companion project. |
| *(ESLint)* | `lint`, `lint:fix`, `lint:cached` | Reports repository lint findings using the content-addressed on-disk result cache under `node_modules/.cache/eslint/` (`lint`, `lint:cached`), or applies the configured safe fixes (`lint:fix`). Unchanged files skip re-linting while file edits and config changes invalidate affected cache entries. |
| *(Vitest)* | `test`, `test:watch`, `test:coverage`, `test:fast` | Runs the unit suite, watch mode, serialized coverage, or changed-file fast path. |
| *(qualified Vitest concurrency)* | `test:parallel` | Runs the complete corpus with the qualified fresh-source-worker count from `tests/runner/dependency-qualification.json` and exclusive process-boundary tests, with unchanged test discovery. Coverage can be requested through the same CLI, but has no newly accepted speed claim. |
| `tests/runner/qualify.mjs` | `test:runner:qualify` | Checks fresh Node/DOM worker isolation and native-load refusal for a candidate runner runtime (add `-- --two-source-workers` for the concurrent isolation probe); does not replace full-suite or coverage acceptance. |
| *(build compositions)* | `hosted:build`, `agentic:build` | Creates the hosted or agentic artifact with its required boundary checks. |
| *(external tools)* | `hosted:functions:verify`, `hosted:test:db`, `hosted:test:capacity` | Verifies Edge Functions or runs the Supabase database and admission-capacity checks. |
| *(Windows wrappers)* | `automation:ai-companion:win`, `automation:agent-companion:win`, `automation:mcp-companion:win` | Supplies the Windows environment-variable spelling for the matching base alias. |

## Build, verify, and release gates

| Script | Alias | Purpose |
|---|---|---|
| `capability-author.ts` | *(run directly: `npx vite-node --script scripts/capability-author.ts -- --help`)* | Runs the capability authoring loop over a folder of photos with candidate programs read from a file: compiles each, runs it in the sandbox on the samples, and accepts one only if it also passes on held-out photos it was never tuned on, then writes the saved capability with its proof. No network and no provider key; reads referenced files only inside `--photos`, creates no directories, and never overwrites a file. |
| `clean.mjs` | `clean` | Removes only the six fixed legacy generated roots and the five supported `.artifacts/` children plus the unit gate's two report files; accepts no paths, preserves dependencies and unrelated files, and refuses a symlinked `.artifacts/` parent. Stop output producers and save retained run evidence first. |
| `ci-audit-gate.mjs` | *(CI step)* | The dependency audit `static-checks.yml` gates on: every installed package, dev tooling included; fails on any high or critical advisory whose GHSA id is not in its `EXCUSED` list, and on an excuse the audit no longer needs. |
| `ci-unit-gate.ts` | `test:coverage:ci`, `test:ci` | The unit gate CI runs: the same `vitest run --coverage --no-file-parallelism` child, plus vitest's JSON report (`.artifacts/vitest-report.json`), coverage's `json-summary`, and the combined log (`.artifacts/vitest-run.log`). It exits 0 on a non-zero child ONLY when the report shows every collected file passed, no coverage threshold was breached, and the one unhandled error is the lost `onTaskUpdate` worker acknowledgement — then it says so with a `::warning::`. Everything else keeps the child's failure. Arguments after `--` reach the child, so a scoped local proof runs as `npm run test:coverage:ci -- <path>` (or `npx vite-node --script scripts/ci-unit-gate.ts -- <path>`). `test:ci` is the same gate with the gate's own `--no-coverage` flag: no coverage, so no threshold check (it says so on stdout), every other fence intact; `ci.yml` runs it as `npm run test:ci -- --shard=N/12`, the nightly workflow runs `test:coverage:ci` on the whole corpus with the gate's own `--parallel` flag, which drops `--no-file-parallelism`. |
| `ci/pushScope.mjs` | *(CI step)* | `push-checks.yml`'s range: the nearest green push or scheduled CI run as the base (else the commit before the push, else it fails), and whether hosted files changed. |
| `ci/relatedTests.mjs` | *(CI step)* | `push-checks.yml`'s tests: the unit files a range can reach, chosen by the selectors of `test:fast` and `gate`, run through `test:ci`. Not release proof. `node scripts/ci/relatedTests.mjs --base <commit> --dry-run` lists them. |
| `ci/releaseQualification.mjs` | *(CI step)* | `deploy-static.yml`'s decision: proven by a green full CI run of the exact commit, run the full CI, or blocked. |
| `check-docs.ts` | `docs:check` | The documentation gate: local path targets across maintained root guides, `docs/`, and configured indexes, the tree in `docs/DIRECTORY_LAYOUT.md` vs the real `src/` tree, the `docs/ARCHITECTURE.md` contributor map, the source-pin inventory, the `.codex`/`docs/adr` `path/file.ts:NNN` citations (path only, ratcheted per document), design-token mirror, registry-derived feature counts in README/manual, screenshot manifest, and all configured indexes. Also fails on tracked files whose names differ only in capitals or `.ts`/`.tsx`, because TypeScript skips all but one. Heading fragments are not validated by this command. CI step. |
| `check-comment-conventions.ts` | `comments:check` | The comment-convention gate: the six mechanical arms of `AGENTS.md` § Comment conventions over comment text only in non-test `src/` and `scripts/` sources — `file.ts:NNN` citations, `/tmp` paths, stacked `/**` blocks, a bare round tag as a whole comment, present-perfect defect narration, and a `docs/GLOSSARY.md` § Mechanical vocabulary term whose row is gone. Each rule carries its own two-way per-file backlog. CI step. |
| `check-import-case.ts` | `import-case:check` | Fails any relative, `@/` or `/src/` import in `src/`, `scripts/` or `tests/` that resolves only when case is ignored (macOS passes it, Linux does not) and prints the on-disk spelling. Never reads `tests/fixtures/photos` or held-out folders. CI step. |
| `check-architecture-map.ts` | `docs:check:architecture` (also imported by `check-docs.ts`) | Requires every directory in the tree of `docs/DIRECTORY_LAYOUT.md` to appear in `docs/ARCHITECTURE.md`, rejects invalid rooted expressions, and requires every rooted `src/` / `scripts/` path there to exist. |
| `check-section-maps.ts` | `docs:check:section-maps` (also imported by `check-docs.ts`) | Requires every non-test TypeScript source at or above 1,500 lines under `src/` and `scripts/` to carry the canonical ADR 0068 `SECTION MAP` header and matching numbered map entries and `── N.` banners, and every reader its terminator names ("Readers that parse this file as text: …") to exist — beside the file, at the root, or under the `@/` alias; a stale name carries a two-way per-file backlog row until its fix lands. |
| `codemod-parent-imports.ts` | `lint:imports` | Rewrites parent-relative import/export specifiers that resolve into `src/` from `src/`, `scripts/`, and `tests/` to the `@/` alias; lists the non-source, Vite-config bootstrap, and immutable SHA-pinned exceptions it leaves alone. Run `npx vite-node --script scripts/codemod-parent-imports.ts` for the write pass; `--check` lists offenders and exits non-zero without writing. |
| `gate/edges/edges.mjs` | `edges:check` | Holds the package order, the files that may use the network or provider keys, and the size of files over 2,000 lines to the records beside it; records may only shrink. `-- --shrink` drops what the code no longer needs. Also runs per file as the eslint rule `edges/structure`. |
| `gate/boundary.mjs` | *(run by `ready.mjs`; directly: `node scripts/gate/boundary.mjs [base] [commit]`)* | Names, without a build, the import that pulls a later chunk into start-up or makes two chunks load each other. Places files by the pins in `vite.config.ts` and `chunk-policy.ts`, and reports only what the branch added to its base. Counts no compressed bytes; the bundle budget still does. |
| `gate/lane-overlap.mjs` | *(run directly: `node scripts/gate/lane-overlap.mjs <branch> <branch> [...]`)* | For whoever starts parallel lanes, not for a lane: the files each pair of branches both change, and whether git can merge the two. Changes nothing. |
| `gate/merge-branch.mjs` | *(run directly: `node scripts/gate/merge-branch.mjs <branch> [...]`)* | Merges each branch into the one checked out, without an editor. When only the pin files (`gate/landingPins.mjs`) conflict, it takes main's copy and commits; on any other conflict it leaves the merge open, names the files and exits 1. |
| `check-docs-indexes.ts` | *(imported by `check-docs.ts`)* | Requires `.codex/README.md`, `docs/adr/README.md`, `scripts/README.md`, `docs/README.md` and `docs/agents/README.md` to name every required entry. |
| `kill-every-store.mjs` | *(none; `node scripts/kill-every-store.mjs <port> <empty profile> <rounds> <ms>` beside `npx vite --port <port>`)* | Saves one more thing in every localStorage store of `src/test/everyStoreBreak.testing.ts`, kills the real browser and counts what is still there. |
| `measure-closure-ports.ts` | *(none; `npx vite-node --script scripts/measure-closure-ports.ts <file> <closure-start> <closure-end> name=lo-hi … [--json]`)* | Prices a seam inside one of the ADR 0068 §2 files: the closure identifiers a candidate hook, region or slice would have to carry across the boundary, with refs, setters and values reported apart and the names only that seam reads subtracted as owned. Measured on the TypeScript AST, so comments, string literals, shadowed locals and property names are never scored. ADR 0068 §4.6 budgets the residual at 12. |
| `list-source-pins.ts` | `docs:source-pins` | Inventories chunk, boundary, documentation, and source-reader path dependencies before source moves (`-- <path>` filters, `-- --json` for machine use); `check-docs.ts` fails on any dangling pinned path. Readers resolve through literals, `join`/`resolve`/`new URL` anchors, `for…of` and array-callback frames over listed paths (destructuring included) and one-hop local helpers; a `readdir` root or a computed reader's anchor directory becomes a prefix pin, and a `try`-guarded read is listed as `optional` and not asserted to exist. |
| `docs-screenshot-manifest.ts` | *(imported)* | The manual's pictures, the page each one stands in, and the size and weight they must have. |
| `docs-pictures/take.ts` | `docs:pictures` | Takes the manual's pictures again in the real app and puts them into `docs/screenshots/`: all of them, or the ones named. `-- --serve dev` starts the app for it, `-- --url URL` uses a running driver build; `--media DIR` puts them in another folder. Leaves `.tmp/docs-pictures/sheet.png` with every picture on it. The steps that lead to each picture are in `docs-pictures/pictures/`. Plays on the README film's stage, so it needs the same photos, model files and ffmpeg. See [the pictures of the manual](../docs/screenshots/README.md). |
| `check-bundle-budget.ts` | *(no npm alias; `npx vite-node scripts/check-bundle-budget.ts [dist]`, run by `gate`, `verify:full`, and CI)* | Experience-tied bundle guards (ADR 0162): start-up and offline hard ceilings, per-change alarms vs merge base (`scripts/bundle-baseline.json` + one-shot `scripts/bundle-growth-allowances.json`), per-chunk and static-closure first-use caps, top-15 source-file growth attribution (only against a base that still lists its parts), plus fail-closed shape, WASM, and offline static-import fences. Method: [ADR 0162](../docs/adr/0162-experience-tied-bundle-guards.md). |
| `worker-closure-guard.ts` | *(imported by `check-bundle-budget.ts`)* | Walks every emitted Web Worker's full transitive static-import closure (including `assets/`), banning page/UI chunks, React/DOM/`.tsx` sourcemap sources, and per-worker evaluated-closure byte regressions. |
| `check-startup-timing.ts` | *(manual; `npx vite-node scripts/check-startup-timing.ts [dist]`)* | Runs 5 cold throttled Chromium loads (`4x CPU`, `20 Mbps / 40 ms RTT`) against `vite preview` and asserts median usable Hub and FCP thresholds (ADR 0162). |
| `bundleMeasure/` | *(on-demand measurement harnesses; see `scripts/bundleMeasure/README.md`)* | Reproducible static bundle analyzer, source diff generator, and 7-run cold/warm/offline/first-use CDP timing scripts used to derive and recalibrate ADR 0162 thresholds. Kept out of the gate. |
| `chunk-policy-boot-colocation.ts` | *(imported by `chunk-policy.ts`)* | Exact domain modules co-located into the editor boot graph. |
| `chunk-policy-photo-edits.ts` | *(imported by `chunk-policy.ts`)* | The edits of one photo that are stored just after the install. |
| `chunk-policy-project-work.ts` | *(imported by `chunk-policy.ts`)* | The code groups that do a project's work and are stored just after the install. |
| `chunk-policy-shared-edits.ts` | *(imported by `chunk-policy.ts`)* | The code groups loaded when one photo's edit goes to others. |
| `chunk-policy.ts` | *(imported by `vite.config.ts`)* | Reachability-aware `manualChunks` routing. |
| `image-engine-program-paths.ts` | *(read by `chunk-policy.ts`)* | The sources of the image engine's program chunk, and the small ones Ask reads while none of the engine is loaded. |
| `check-isolation-headers.ts` | *(imported by `minify-litert-runtime.ts`, which runs it on every standalone build)* | Checks `_headers` against the built folders: the isolation header on every folder the build emits and, until the page is isolated, not on the page; once isolated, once, on `/*` only. Fails past Cloudflare Pages' 100-rule limit. |
| `check-isolation-ready.ts` | *(no npm alias; `npx vite-node scripts/check-isolation-ready.ts <site> [--dist dist]`, run by `deploy-static.yml` before upload)* | Refuses to publish a build that isolates the page while the live build does not yet send the isolation header on a script in every built folder, so a rollback cannot strand open tabs. Reads the live `sw.js`, the page and one script per folder; a folder new in this build passes once the live page is isolated. Never runs for a build that does not isolate. |
| `headlessBrowser/launchOptions.mjs` | *(imported)* | The one place that picks headless Chromium launch options for WebGL scripts: on macOS full Chromium plus `--use-angle=metal` (the GPU) instead of chrome-headless-shell on SwiftShader. `GIMPSHOP_BROWSER_GPU=0` restores the software path. Sites that rasterise bytes pinned to the shell (Data Merge, camera intake, sheets) are deliberately not switched. |
| `build-cache.ts` | *(Vite plugin)* | For the gate's and `pins`' builds only (`GIMPSHOP_BUILD_CACHE`): remembers Terser's result per chunk text and Tailwind's class scan per file text. The emitted files are the same with and without it. |
| `vite-decoder-plugins.ts` | *(imported by `vite.config.ts`)* | JPEG encoder and HEIC decoder Vite plugins and asset-naming helpers. |
| `clean-files.ts` | *(imported by checkers)* | Remembers, per checker, the files read before without a finding, keyed by their text and by everything the checker imports. |
| `source-parse.ts` | *(imported by `list-source-pins.ts`)* | Parses one source file, optionally refusing a syntax error. |
| `check-chunk-evaluation.ts` | *(no npm alias; `npx vite-node scripts/check-chunk-evaluation.ts [dist]`, run by the bundle gate and build-backed engine suite)* | Imports every application JavaScript chunk from Vite's production manifest on a fresh Chromium page, both first and after the entry. First refuses any static import cycle between chunks that is not allow-listed and proven (`--whole-manifest` runs that check alone, with no browser). Rejects module-evaluation failures and blocks external requests; worker scripts remain in their separate build. |
| `psd-package-aliases.ts` | *(imported by `vite.config.ts` and `vitest.config.ts`)* | Shares exact PSD package aliases so builds and tests use the shipped ESM source and the bounded compression adapter. |
| `check-command-palette-boundary.ts` | *(imported by `check-bundle-budget.ts`; also runnable directly)* | Keeps the Agent Run goal-preflight graph out of the install precache. |
| `remote-model-artifacts.ts` | *(imported by `check-bundle-budget.ts` and the model loaders)* | Pins each first-use model file (immutable revision URL and SHA-256) and the only chunk allowed to name it. |
| `check-segmentation-lazy-boundary.ts` | *(imported by `check-bundle-budget.ts`; also runnable directly)* | Keeps the local-segmentation model lazy. |
| `check-ui-contract.ts` | `ui:contract:check` | UI copy and design-token contract gate. |
| `check-vendor-bundle-digest.ts` | *(imported by its colocated test)* | Pins the sha256 of the generated Edge Function bundle `supabase/functions/agent-provider-turn/vendor/hosted_agent_turn_core.mjs`. The bundle is excluded from `deno fmt`/`deno lint` and the Deno test task grants no filesystem read, so this Node-side pin is what makes a hand edit fail closed. Regeneration: `supabase/functions/agent-provider-turn/vendor/README.md`. |
| `check-agent-parity.ts` | `agent:parity:check` | Agent-command parity between manifest, runtime, and transports. |
| `stats.ts` | `stats` | Prints live feature counts from the registries (`-- --json` for JSON). |
| `ready.mjs` | *(run directly: `node scripts/ready.mjs [--fix] [base]`)* | Says in seconds what bookkeeping would stop a branch from landing, one line per problem with its fix: unregistered folder-listing tests, a missing saved-Look declaration, a spending ledger a test never closes, merge conflicts, docs, comments, the copy and colour rules, edges and the other quick static checks. Lists the long tests the change can break and runs none. It also says how many lines are left in each giant file the branch changes. `--fix` settles what needs no judgement, lowering the size records included (`ready/ownTemporaryFolders.mjs` decides whether a test lists only folders it made; `ready/openLedgers.mjs` finds the ledgers). |
| `test-heavy.mjs` | `test:heavy` | Runs the heavy tier, the `*.heavy.test.*` files the default Vitest configuration leaves out (`-- --changed [base]` runs only those that changed, or that name a changed file or a file importing one; `-- --list` prints them). Nightly and `gate:full` run all of them. |
| `sw-build.ts` | *(imported by `vite.config.ts`)* | Service-worker build helpers. |
| `offline-plan.ts` | *(imported by `sw-build.ts` and `check-bundle-budget.ts`)* | Decides, file by file, whether each worker, WASM file and lazy part installs with the app, is stored in the background, needs a connection once, or is unused; the bundle check fails on a file with no decision. Method: [draft ADR](../docs/adr/0287-what-works-offline-the-first-time-decided-file-by-file.md). |
| `brand/cli.ts` | `brand` | Carries the name (`src/lib/brand.ts`) and the logo (`src/lib/brandDrawing.ts`) into the page head, manifest, desktop package, link picture and icons; `-- --check` reports a stale copy, `-- --docs "Old Name" "Old" [--write]` renames the README and help pages. |
| `render-og-image.ts` | `brand` | Renders the social card `public/og-image.jpg` from `public/og-image.svg`; after changing its design by hand, run `npx vite-node scripts/render-og-image.ts`. |
| `offline-dead-code.ts` | *(imported by `check-bundle-budget.ts`)* | Finds code that every install stores but only on-demand chunks can run. |
| `source-map-segments.ts` | *(imported by `check-bundle-budget.ts` and `offline-dead-code.ts`)* | Decodes source-map segments. |
| `roundedBundleBaseline.ts` | *(imported by `check-bundle-budget.ts`)* | Writes and reads `bundle-baseline.json`: three totals rounded to 1 kB. |
| `inspect-client-privacy-dist.ts` | `privacy:inspect:dist`, `agentic:inspect:dist` | Proves the built artifact carries no provider credential (ADR 0046). |
| `smoke-static-deployment.ts` | *(direct: `npx vite-node scripts/smoke-static-deployment.ts <address>`)* | Checks that a live offline build's page matches its live service worker. |
| `agent-run-build-flags.ts` | *(imported)* | Compile-time Agent Run boundary flags. |

## Hosted control plane

| Script | Alias | Purpose |
|---|---|---|
| `check-hosted-readiness.ts` | `hosted:check`, `hosted:check:deploy` | Pre-deploy readiness and committed-credential scan. |
| `inspect-hosted-dist.ts` | `hosted:inspect:dist` | Inspects the hosted build output. |
| `configure-hosted-runtime.ts` | `hosted:configure:runtime` | Writes the hosted runtime configuration. |
| `smoke-hosted-functions.ts` | `hosted:functions:smoke` | Smoke-tests the Edge Functions. |
| `smoke-hosted-deployment.ts` | *(direct: `npx vite-node scripts/smoke-hosted-deployment.ts`)* | Post-publish smoke of the live deployment. |
| `test-project-sync-concurrency.sh` | *(direct: `PROJECT_SYNC_TEST_DATABASE_URL="$DB_URL" bash scripts/test-project-sync-concurrency.sh`)* | Runs destructive Cloud backup v2 race fixtures only against an isolated loopback PostgreSQL database after migrations; checks database/Auth–Storage-double serialization, not Supabase Auth, Storage HTTP, or a deployment. |

## Automation: manifest, kit, and handoff artifacts

| Script | Alias | Purpose |
|---|---|---|
| `method.ts` | `method` | [Saved-look CLI](../docs/manual/saved-look-cli.md) for local PNG, JPEG and WebP folders. Dry run, single JSON summary, verified resume and review drafts. Exit 0 all written, 2 partial, 1 invalid or fatal. |
| `hand/cli.ts` | `hand` | [Retouch one photo by hand](../docs/agents/hand-cli.md) from the command line (`guide`, `look`, `play`, `adjust`) on PNG, JPEG, WebP and TIFF files with lossless sidecar replay and 100% risk sheets. |
| `hand/guide.ts`, `hand/io.ts`, `hand/ports.ts` | *(imported by `hand/cli.ts`)* | CLI guide text, browser-free PNG, JPEG, WebP and TIFF image I/O preserving dimensions, ICC profiles and EXIF camera data, and the in-process texture-fill port. |
| `automation/recordedRun.ts` | `automation:run` | `--automation FILE --in DIR --out DIR [--recursive]`: repeat a saved recorded automation on a folder, offline. Writes `-result.png` files and `report.json` (released, held by reason, input sha256). Text and layer steps are held as `needs-the-app`. Exit 0 all released / 2 holds / 1 invalid. See [automations](../docs/manual/automations.md). |
| `catalogue/methodRun.ts` | *(imported by `method.ts`)* | Shared-method batch runner with original hash checks, a durable journal and exclusive output writes. |
| `automation-project.ts` | `automation:project` | Run closed local project commands against a loopback editor; file paths become data URLs in Node, exports confirm files written. `--help` lists arguments. |
| `automation-project-adapter.ts` | — | The importable half of `automation-project.ts`: argument parsing, the bounded wait for a saved-look job and its exit codes. Pipelines import this; the entry file only runs it. |
| `write-automation-manifest.ts` | `automation:manifest` | Regenerates the canonical `docs/generated/gimpshop-automation-tools.json` and the MCP tool catalog from the command manifest. |
| `automation-agent-preflight.ts` | `automation:agent-preflight` | Reports installed Codex/Antigravity versions, the 24,000-byte rules pointer and Node pipeline minimum with remedies; only absence of both usable CLI version probes exits nonzero. |
| `automationAgentKit/smoke-proof.json` | *(measured evidence)* | Exact argv, versions, timings, fixture/output hashes and browser observations from the shared CLI proof. |
| `automationAgentKit/smoke-inputs.mjs` | `node scripts/automationAgentKit/smoke-inputs.mjs <new-input-directory>` | Generates three deterministic owned synthetic PNGs for the shared coding-agent batch recipe; never writes over inputs. |
| `automationAgentKit/preflight.ts` | *(preflight helpers)* | Bounded CLI version probes and pure byte-cut, version and availability checks. |
| `write-automation-agent-kit.ts` | `automation:agent-kit` | Regenerates `automation-agent-kit/`, validating the canonical docs manifest and copying its bytes verbatim into the kit manifest. |
| `check-automation-artifacts.ts` | `automation:artifacts:check` | Fails if a generated artifact was hand-edited or drifted, or if the agent-kit automation manifest differs byte-for-byte from the canonical docs manifest. |
| `validate-automation.ts` | `automation:validate`, `automation:check` | Validates automation handoff JSON (and the manifest with `--manifest`). |
| `automation-brief.ts` | `automation:brief` | Prepares a brief handoff. |
| `automation-task-pack.ts` | `automation:task-pack` | Prepares a task pack. |
| `automation-job-sheet.ts` | `automation:job-sheet` | Prepares a job sheet. |
| `automation-tool-call.ts` | `automation:tool-call` | Converts an LLM function call into visible Agent Command JSON. |
| `evaluate-planning-contracts.ts` | `automation:planning-contracts` | Evaluates the planning-contract corpus. |
| `local-planning-harness-contract.ts` | *(imported)* | Closed, provider-neutral planner policy shared by the loopback route and the tests. |

## Automation: provider CLIs (mock by default; `--live` needs the photo-editor key wrapper)

| Script | Alias | Purpose |
|---|---|---|
| `openai-automation-edit.ts` | `automation:ai-edit`; `automation:gemini-edit` (`--provider gemini`) | Instruction (+ image) → validated Agent Command JSON. |
| `openai-automation-smoke.ts` | `automation:ai-smoke` = `automation:openai-smoke`; `automation:gemini-smoke` | Provider smoke: capability discovery only. The two aliases are identical. |
| `openai-automation-image.ts` | *(imported)* | Image encoding shared by the CLIs. |
| `ai-treatment-run.ts` | `automation:ai-treatment-run` | AI Treatment planning and the guarded local runner. |
| `provider-deadline.ts` | *(imported)* | The 60-second whole-attempt deadline every live attempt shares. |
| `provider-cassette-io.ts` | *(imported)* | Node-side I/O for recorded provider cassettes. |
| `provider-cassette-corpus-claims.ts` | *(imported)* | Owns every sentence that claims the cassette corpus is empty. |

## Marketplace batch

| Script | Alias | Purpose |
|---|---|---|
| `marketplace-batch.ts` | `marketplace:batch` | Main images that follow a shop's rules, made on this computer: your own mask or the picture's transparency first, then the plain-backdrop cutter, then SAM 3.1 if you set it up. What cannot be cut out is held. Saves `report.json`, `report.csv`, masks, `exceptions.jsonl` and contact sheets; `-h` explains every setting. The modules live in `marketplaceBatch/`. |
| `native/ensureJpegTurbo.mjs` | `native:jpeg-turbo`, `postinstall` | Builds the libjpeg-turbo JPEG decode add-on (`native/jpeg-turbo-node`) for this Node when clang and the static library are present, so the CLI and Method pipelines decode JPEGs natively; otherwise prints one line saying why it skipped. Never downloads or installs anything, and always exits 0. |

## Automation: local companions (dev servers with extra loopback routes)

| Script | Alias | Purpose |
|---|---|---|
| `local-ai-companion-plugin.ts` | `automation:ai-companion`, `automation:agent-companion`, `automation:mcp-companion` (+`:win`, +`:live`) | The Vite plugin that adds the loopback AI, Agent Run, and MCP routes. |
| `mcp-companion.ts` | *(via `automation:mcp-companion`)* | Hand-rolled MCP subset over the loopback companion (ADR 0015). |

## Automation: canaries and evaluations

| Script | Alias | Purpose |
|---|---|---|
| `cc5-creative-planner-eval.ts` | *(direct `vite-node`, replay only)* | Evaluates declared creative-planner replay evidence without network or key access; replay never establishes live model quality. |
| `agent-run-evidence-ladder.ts` | `automation:agent-eval-ladder` | Deterministic, provider-free R1–R5 evidence. |
| `run-agent-ladder-cassette-evidence.ts` | `automation:agent-eval-ladder:cassettes` | Replays the recorded cassette corpus through the ladder. |
| `run-cassette-replay-canaries.ts` | `automation:cassette-replay` | CI entry point for cassette replay. |
| `agent-run-mounted-evidence.ts` | *(imported)* | Mounted-evidence helpers. |
| `agent-run-gemini-canary.ts` | `automation:agent-gemini-canary` | One-turn, key-backed compatibility canary. |
| `agent-run-gemini-replay-canary.ts` | `automation:agent-gemini-replay-canary` | Text-only continuation canary. |
| `agent-invariant-gemini-canary.ts` | `automation:agent-invariant-gemini-canary` | Proposal-only invariant canaries (`--scenario=layer-opacity` / `effect-disable`). |
| `agent-run-gemini-eval.ts` | `automation:agent-gemini-eval` (+`:live`) | Small external Agent Run evaluator; no browser or editor. |
| `gemini-workflow-canary.ts` | `automation:gemini-workflow-canary` | Companion workflow compatibility canary. |
| `project-analysis-gemini-canary.ts`, `project-analysis-gemini-canary-cli.ts` | `automation:project-analysis-gemini-canary` | Adaptive Project Analysis transport canary. |
| `project-target-criteria-gemini-canary.ts`, `project-target-criteria-gemini-canary-cli.ts` | `automation:project-target-criteria-gemini-canary` | Project Mission criteria canary. |
| `design-eval.ts` | `design:eval` | Runs the offline design-eval corpus through the Designer Team compiler. |

## Optional Image Compute

| Script | Alias | Purpose |
|---|---|---|
| `minify-litert-runtime.ts` | *(build helper)* | Compacts the production copies of the vendored LiteRT loaders (whitespace and comments only, no renaming) and checks source and output hashes. |
| `strip-shader-comments.ts` | *(build helper)* | Removes comments and indentation from the GLSL strings in the page and worker builds; every line break stays, so driver line numbers still match the source. |
| `shared-lazy-wasm-sources.ts` | *(build helper)* | Says which modules may name a WASM file that the page and the workers share: ours, and the two published encoders' glue. |
| `worker-build-gate.ts` | *(build helper)* | Lets at most a few modules bundle their `new Worker(new URL(...))` workers at once, which keeps the production build inside CI's 4 GB heap. |
| `compositor-page-only.ts` | *(build helper)* | Leaves the Compositor modules only the editor page uses (painting, document geometry, Ask captures, GPU cutout) out of worker builds, and fails the build if a worker reaches one. |
| `convert-photos-worker-pass.ts` | *(build helper)* | Leaves the PDF writer out of the Convert Photos worker, whose PDFs the page puts together, and fails the build if that worker reaches it another way. |
| `shared-codec-workers.ts` | *(build helper)* | Lists the codec workers (export, size pack, decode, recovery) that are compiled through the shared Rollup graph so they share codec bytes while keeping separate worker instances. Worker builds take `recoveryResourceInWorker.ts` for the recovery client, whose workers cannot start there, `linkedFolderDatesInWorker.ts` for the desktop folders' file dates, which only the window can ask for, and `tileEncodeInWorker.ts` for the tile encoder, which no worker uses. |
| `spendTotal/cli.ts` | `spend:total` | Prints what the paid tools on this machine reserved and spent, per day, tool and run, marked capped or counted-not-capped. Read only. Name an output folder or spend file to add charges made before the shared record existed; `--state` adds another engine's state folder; `--days N` limits the days. |
| `general-image-worker.ts` | `automation:image-worker` | Starts the explicitly paired loopback image worker with a fixed local collection journal; model credentials remain in its environment. `--planner-provider` selects `agy-cli` (default; Gemini 4 Hydrogen low for planner and critic), `openai`, `gemini`, `codex-cli` or `claude-cli` (with `--planner-executable`) before pairing; a CLI planner reads no key. `--planner-executable-profile` approves an updated CLI build for one run. `--model-repair-calls` and `--model-concurrency` set disclosed limits; `--routine-model` selects a catalog-available model with known pricing. Optional `--image-original-reference enabled` requires an admitted Gemini service and image cost; omission leaves it disabled. |
| `generalImageWorker/dockerRunner.ts` | *(worker module)* | Supervises bounded isolated containers and their cleanup through an explicit local Unix socket; optional tools require an exact qualified image. See [runtime tools](../docs/agents/general-image-runtime-tools.md). |
| `generalImageWorker/pythonToolContext.ts`, `generalImageWorker/pythonToolContext.test.ts`, `generalImageWorker/service.pythonToolContext.process.test.ts`, `generalImageWorker/modelContract.pythonToolContext.test.ts` | *(worker module and tests)* | Bind optional supervisor-qualified Python tools to the exact live ordinary planner request, omitting critics, copied requests and stale intent. |
| `generalImageWorker/pythonToolCatalog.ts` | *(worker module)* | Describe already-qualified Python helper inputs, outputs and composition limits; only initial plan-gated planner turns without a criteria revision receive a compact overview, with full return/handoff detail retained for execution-capable turns. Neither form adds availability or execution authority; see [tool discovery](../docs/agents/general-image-tool-discovery.md). |
| `generalImageWorker/maskBoundaryDiagnostics.ts` | *(advisory worker module)* | Measure permission/frame contacts for verified worker-retained working-input quality reviews; the bounded critic path treats them as inspection cues, never a quality verdict or edit authority. |
| `generalImageWorker/maskCoverageDiagnostics.ts` | *(advisory worker module)* | Measure native nonzero-alpha occupancy and bounded zero-support components against permission; never infer semantic coverage or change support. |
| `generalImageWorker/maskCoveragePlanning.ts` | *(worker module)* | Privately bind live region measurements and registered-output effective support to exact task identities. |
| `generalImageWorker/maskCoverageModelContract.ts` | *(worker module)* | Project verified coverage metadata to shared planner/critic evidence with explicit topology, permission and interpretation limits. |
| `generalImageWorker/methodExecution.ts`, `generalImageWorker/methodSchema.ts`, `generalImageWorker/methodAuthoring.test.ts` | *(worker modules and tests)* | Bind immutable methods and typed invocation data to admitted sandbox execution and closed model proposals. |
| `generalImageWorker/methodRegionPreparation.ts`, `generalImageWorker/methodRegionPreparation.test.ts`, `generalImageWorker/serviceMethodPreparation.test.ts` | *(worker module and tests)* | Compute bounded SAM support, optionally reuse exact same-task support for appearance tuning, and issue fresh checked execution proof. |
| `generalImageWorker/supportSetPreparation.ts`, `generalImageWorker/methodRegionPreparation.test.ts`, `generalImageWorker/service.supportSet.process.test.ts` | *(worker module and tests)* | Prepare named source-object groups within shared SAM capacity and verify fresh or exact same-task reuse accounting. |
| `generalImageWorker/workingImagePreservation.ts`, `generalImageWorker/workingInputRegistry.test.ts` | *(worker module and tests)* | Independently check protected original pixels and unchanged pixels outside a current-result edit. |
| `generalImageWorker/workingInputRegistry.ts`, `generalImageWorker/workingInputReview.ts`, `generalImageWorker/workingInputRegistry.test.ts`, `generalImageWorker/service.workingInput.process.test.ts` | *(worker modules and tests)* | Bind current image-service input to actual worker output, independent accepted review, explicit host selection and one-use consumed ancestry. |
| `generalImageWorker/nativeAdjustmentPlanner.ts` | *(worker module)* | Describe and admit ordered native adjustments using checked base availability, source regions and remaining local work. |
| `generalImageWorker/workingInputRegistry.test.ts`, `generalImageWorker/service.nativeBase.process.test.ts` | *(worker tests)* | Verify independent local native-base attestation, exact accepted pixels and footprints, one-use consumption and Stop. |
| `generalImageWorker/methodPreparedReference.ts`, `generalImageWorker/methodPreparedReference.test.ts` | *(worker module and tests)* | Verify one exact admitted reference for fresh source-SAM preparation without extending source-only support reuse. |
| `generalImageWorker/preparedReferenceAssets.ts`, `generalImageWorker/methodAuthoring.test.ts` | *(worker module and tests)* | Bind ordinary prepared references to task-admitted asset metadata while retaining original source/mask verification. |
| `generalImageWorker/collectionBroker.ts`, `generalImageWorker/collectionJournal.test.ts` | *(worker module and tests)* | Bind streaming collection attempts, review and continuation to one durable parent allowance across epochs. |
| `generalImageWorker/collectionRepair.ts`, `generalImageWorker/collectionJournal.test.ts` | *(worker module and tests)* | Issue one private numeric variant inside the original live collection attempt and its pre-reserved allowance. |
| `generalImageWorker/collectionRepairModelContract.ts`, `generalImageWorker/collectionJournal.test.ts`, `generalImageWorker/provider.spending.test.ts` | *(worker contract and tests)* | Project one bounded numeric proposal to the pinned planner recipient with independent accounting and no general tool authority. |
| `generalImageWorker/childCapacity.ts`, `generalImageWorker/finiteChildContext.ts` | *(worker modules)* | Share bounded collection child admission and preserve exact execution identities through finite service operations. |
| `general-image-worker.collection-journal.contract.test.ts` | *(launcher tests)* | Checks separate collection journal configuration, truthful refusal and ordered cleanup without opening the worker. |
| `generalImageWorker/collectionJournal.ts`, `generalImageWorker/collectionJournal.test.ts` | *(worker module and tests)* | Retain bounded parent collection allowances and exact attempt history across execution epochs; replay grants no authority. |
| `generalImageWorker/durableJournalDirectory.ts` | *(worker module)* | Sync naming-parent entries through the journal directory ancestor chain and recheck filesystem identity before admission; callers retain ownership and leaf-symlink policy. |
| `generalImageWorker/collectionSelection.ts`, `generalImageWorker/collectionSelectionCopy.ts` | *(worker selection helpers)* | Validate one bounded collection sample decision and keep parent selection states independent of child execution. |
| `generalImageWorker/collectionReferenceRegistry.ts`, `generalImageWorker/collectionJournal.test.ts` | *(worker reference registry and tests)* | Verify one fixed PNG reference per current collection epoch and derive immutable task inputs and critic preview. |
| `generalImageWorker/nativeReadiness.ts` | *(worker module)* | Own native initialization under the shared native permit, independent of status-request cancellation. |
| `generalImageWorker/spendCapRaise.ts` | *(worker module)* | Decides one spending-limit change: a raise is applied only with the single-use confirmation the engine issued for the same old and new amounts, and every step is added to the spend ledger. |
| `generalImageWorker/imageServiceFailure.ts`, `generalImageWorker/imageReservationLedger.test.ts` | *(worker module and tests)* | Classify image-service failures into a closed, sanitized recovery vocabulary. |
| `generalImageWorker/provider.ts` | *(worker module)* | Brokers disclosed planner, critic and optional image-edit requests. |
| `generalImageWorker/providerPreflight.ts` | *(worker module)* | Retries only fixed OpenAI catalog GET and input-token-count POST preflights, at most three total transient attempts within one shared 60-second operation budget clipped by caller deadline/abort. Honors a valid Retry-After minimum in full or refuses retry if it cannot fit; paid generation remains single-dispatch. |
| `generalImageWorker/modelContract.ts`, `generalImageWorker/modelContract.test.ts` | *(worker module and tests)* | Shares admitted planner/critic schema, privacy projection and final semantic validation across fixed recipients. |
| `generalImageWorker/criteriaRevisionModelContract.ts` | *(worker module)* | Bind one post-correction reconciliation of existing visual criterion text to exact intent/base/direction identity; preserve IDs, proof links and execution authority. |
| `generalImageWorker/modelObservedCost.ts`, `generalImageWorker/provider.spending.test.ts` | *(worker accounting helper and tests)* | Retain identity-bound known usage costs beyond execution token limits without accepting the invalid decision. |
| `generalImageWorker/collectionSampleSelectionModelContract.ts`, `generalImageWorker/collectionJournal.test.ts` | *(worker module and tests)* | Projects one disclosed contact sheet and declarative context into a closed representative-choice schema for a collection sample trial. |
| `generalImageWorker/policyIdentity.ts` | *(worker module)* | Canonically binds reviewed planner recipient and adapter revision into immutable routing policy identity. |
| `generalImageWorker/geminiProvider.ts`, `generalImageWorker/geminiProvider.test.ts` | *(worker module and tests)* | Adapts the admitted model contract to a fixed Gemini planner/critic recipient without image-edit authority or fallback. |
| `generalImageWorker/geminiProviderRouting.ts`, `generalImageWorker/geminiProvider.test.ts` | *(worker module and tests)* | Resolves reviewed Gemini model families and bounds combined answer/thinking reservations with expiring pricing. |
| `generalImageWorker/launcherBackend.ts`, `generalImageWorker/launcherBackend.test.ts` | *(worker module and tests)* | Validates explicit planner/image selections and constructs only the selected recipient backends. |
| `generalImageWorker/originalReferenceBinding.ts` | *(worker module)* | Privately bind immutable ORIGINAL sharing to the exact recipient, target, mask, epoch and one outbound request; recheck before disclosure and settlement. |
| `generalImageWorker/originalReferenceModelContract.ts` | *(worker module)* | Offer the closed ORIGINAL selector only for eligible CURRENT/REPAIR image edits with negotiated capability and admitted sharing. |
| `generalImageWorker/launcherCredentials.ts`, `generalImageWorker/launcherCredentials.test.ts` | *(worker module and tests)* | Resolves explicit environment or versioned ready-only session credentials without cold Keychain lookup or fallback. |
| `generalImageWorker/geminiSelectedReferenceContext.ts` | *(shared worker helper)* | Prepare one explicitly shared immutable reference bound to task/epoch/target/mask for research full-frame and ordinary opt-in per-call paths; advisory pixels never grant target, alignment or restoration authority. |
| `generalImageWorker/geminiFrameMapping.ts` | *(experimental worker module)* | Fixed source-derived full-frame transport and native restoration for the research-only Gemini factory; no output-derived registration or ordinary worker configuration. |
| `generalImageWorker/diagnosticRaster.ts` | *(worker module)* | Run a dedicated ORIGINAL-only diagnostic adapter, retain two bounded opaque crops and retire their task-bound evidence without entering candidate admission. |
| `generalImageWorker/diagnosticRasterModelContract.ts` | *(worker module)* | Offer shared source-bound computed maps as optional read-only planner evidence within existing experiment/inspection limits; no critic or method-proof role. |
| `generalImageWorker/diagnosticBudget.ts` | *(worker module)* | Share two retained-map slots and existing pixel/transport envelopes across original and registered-output diagnostics. |
| `generalImageWorker/diagnosticCandidate.ts` | *(worker module)* | Compute passive observations of exact registered outputs through private read witnesses; retain bounded maps outside candidate admission. |
| `generalImageWorker/diagnosticCandidateModelContract.ts` | *(worker module)* | Offer planner-only observations bound to matched original/output/map triplets; no edit-input, critic or method-proof authority. |
| `generalImageWorker/openAIResponseToolUsage.ts` | *(worker module)* | Recognize absent or exact supported all-zero tool usage as no-tool billing evidence; unknown, malformed or nonzero reports retain conservative handling. |
| `generalImageWorker/geminiImageService.ts` | *(worker module)* | Resolves a reviewed optional Gemini image recipient and validates canonical-canvas JPEG output with exact protected-pixel restoration. |
| `generalImageWorker/geminiImageService.test.ts` | *(worker tests)* | Checks image request privacy, geometry, response admission and cancellation without provider calls. |
| `generalImageWorker/geminiJpegDecode.ts`, `generalImageWorker/geminiJpegDecodeWorker.mjs` | *(fixed decoder modules)* | Validate exact JPEG geometry before a bounded, cancellable decode in a fixed Node worker with no inherited environment. |
| `generalImageWorker/geminiImageService.hardMask.test.ts` | *(decoder tests)* | Reject malformed frames and geometry changes and check worker lifetime and pixel bounds. |
| `generalImageWorker/mixedBackend.ts` | *(worker module)* | Combines one fixed planner/critic recipient with one fixed optional image provider, preserving recipient identity. |
| `generalImageWorker/providerRouting.ts` | *(worker module)* | Resolves available model families once per worker session, pins known pricing and bounds model token reservations. |
| `generalImageWorker/service.ts` | *(worker module)* | Admits exact-origin, bearer-authenticated bounded task requests. |
| `generalImageWorker/serviceScheduler.ts` | *(worker module)* | Orders each task through bounded removable queues and admits separate sandbox/native pools with optional combined serialization. |
| `generalImageWorker/taskRegionRegistry.ts` | *(worker module)* | Pins original task pixels and retains bounded raw regions, lineage and effective edit support. |
| `generalImageWorker/samSelectionAdapter.ts`, `generalImageWorker/samMaskCleanup.test.ts` | *(worker module and tests)* | Translates the editor's browser-safe `sam-selection-v1` requests to SAM 3.1 interactive prompts and back, reporting the real model identity. |
| `generalImageWorker/removedWorkerFlags.ts` | *(worker module)* | Stops the worker with one sentence when a removed flag (the SAM 2.1 group, `--intermediate-stage-bytes`) is passed, instead of ignoring it. |
| `generalImageWorker/samCleanup.ts` | *(worker module)* | The unconfirmed-child-exit error that closes the worker to further compute. |
| `generalImageWorker/lineBuffer.ts` | *(worker module)* | Splits a native child's stdout into lines, joining the pieces of a long answer once; used by the SAM, LaMa and DINOv2 runners. |
| `generalImageWorker/sam31Runner.ts` | *(worker module)* | Supervises pinned SAM 3.1 MPS inference, source-bound results and exact process cleanup. |
| `generalImageWorker/samMaskCleanup.ts`, `generalImageWorker/samMaskCleanup.test.ts` | *(worker module and tests)* | Removes SAM 3.1 specks and fills pinholes under `max(24 px, 0.2 %)` of the largest part before selection and task regions derive digests, bounds or coverage; keeps the original when the change would exceed 5 % of the mask. |
| `generalImageWorker/refineMaskEdges.py`, `generalImageWorker/refineMaskEdges_test.py` | *(sandbox helper and tests; `python3 -I scripts/generalImageWorker/refineMaskEdges_test.py`)* | `refine_mask_edges`: moves a hard mask's edge onto the photo's own edge within `radius_px` with an edge-gated guided filter; shipped with `recolor_to_target`, which calls it. |
| `generalImageWorker/sam31Native.py` | *(fixed inference child)* | Runs bounded text or point/box inference with one retained source embedding and explicit candidate truncation (four interactive candidates, twelve text detections). |
| `generalImageWorker/samRegionCheck.ts`, `generalImageWorker/samMaskCleanup.test.ts`, `generalImageWorker/service.samCrossCheck.process.test.ts` | *(worker module and tests)* | Marks a SAM 3.1 region unreliable above 30 boundary length per square root of area, and compares a labelled box's top mask with the name's detections inside the box: below IoU 0.85 their union replaces it. |
| `generalImageWorker/sam31Native_scores_test.py` | *(deferred native regression)* | Compares batched score transfer against the scalar-read oracle, including MPS, census, ties and mask bytes. |
| `engine-launch.mjs` | `engine`, `engine:doctor` | Launches the engine CLI through the local Photo Editor key session when installed. Starts it directly when the session is unavailable or `GIMPSHOP_ENGINE_KEYS=ambient` is set. Forwards stop signals to the engine process group. |
| `key-session-run.mjs` | `automation:agent-gemini-eval:live`, `automation:gemini-edit:live`, `automation:ai-companion:live`, `automation:agent-companion:live` | Runs the matching opt-in live alias under the local Photo Editor key session (your own key wrapper, located from the home folder), which replaces any inherited provider keys. Refuses when the session is not installed; never falls back to inherited keys. |
| `generalImageWorker/engine.ts` | *(engine CLI)* | Starts the image worker with the settings saved in `~/.config/gimpshop/engine.json` (or `GIMPSHOP_ENGINE_SETTINGS`), after a startup check that names a missing container runtime, sandbox image, segmentation path or planner and what to do about it. `-- --save-settings <flags>` changes the settings that follow and keeps the others (`--unset <name>` takes one out; a new planner or critic provider also takes out the old one's program, model and effort, and the command says so; a name it does not know or a missing value ends with 64 and changes nothing; the file before the save stays beside it as `engine.json.previous`); a flag on the command line wins over a saved one; `planner-executable-profile installed` approves the planner build that is installed for that run; `qualified-python-tools installed` (with `docker-image`) reads that image's id from the container runtime, writes the qualification to an owner-only temporary file and offers the named helpers for the run, and the check says whether they will be offered. The file holds paths and choices, never a key. `engine:doctor` runs only the check. `engine -- --smoke` runs one provider-free replay request on a private loopback port, validates streamed results, cancellation and reconnection, closes the listener, and exits with PASS/0 or FAIL/1; it ignores saved settings and needs no credentials or Docker. |
| `generalImageWorker/setupFill.ts` | `engine:setup-fill` | Builds the sandbox image and, on top of it, the image with the local fill model, under their own tags (`:toolkit`, `:toolkit-lama`). It prints the download size and source first and does nothing when a fill image is installed. `--dry-run` only prints; `--rebuild` builds again; `--docker-socket` overrides the saved socket. The engine never starts it. |
| `generalImageWorker/qualifyDocker.ts` | `automation:image-worker:qualify` | Runs actual container confinement, diagnostics, observation and execution probes against the installed runtime. |
| `generalImageWorker/qualifyTask.ts` | `automation:image-worker:qualify-task` | Runs frozen task fixtures through the real HTTP/OCI chain with mock or explicitly budgeted live model transport; dry-run spends nothing. |
| `generalImageWorker/liveTask.ts` | `automation:image-worker:live-task` | Runs one real image task from a PNG and a goal through the production controller, worker service and sandbox with the planner the launcher flags select (a CLI planner costs nothing metered), and writes the delivered PNG and a receipt of every step. Needs `--allow-live`; `--toolkit-image` advertises the named helpers and the `--sam31-*` flags add segmentation. |
| `generalImageWorker/qualification/fixtures.ts`, `generalImageWorker/qualification/oracles.ts` | *(qualification modules)* | Freeze six task assets and independently measure exact target and protected pixels. |
| `generalImageWorker/qualification/harness.ts`, `generalImageWorker/qualification/liveBudget.ts` | *(qualification modules)* | Provide publication witnesses, fixture programs, bounded HTTP diagnostics and per-dispatch live cost reservations. |
| `generalImageWorker/qualification/liveBudget.test.ts` | *(qualification test)* | Checks live allowance refusal before dispatch. |

## Local CSV graphics production

What each tool is for, which order they go in and the files they read: [Batch tools](../docs/BATCH_TOOLS.md). A whole
folder of product photos: [Product photos for a shop](../docs/manual/catalogue.md).

| Script | Alias | Purpose |
|---|---|---|
| `catalogue/releaseCli.ts` | `catalogue:release` | `--in DIR --out DIR [--look FILE]`: resumable catalogue release, offline unless `--paid-outline` is typed or, once that choice is switched on, a person chose Best quality for the folder (`quality/`). Runs Prepare, then Method on exact held originals; `report.json` combines released paths, grouped holds and unsafe logo-removal advisories. Exit 0 all released / 2 completed with holds / 1 invalid or incomplete. See [catalogue release](../docs/manual/catalogue.md). |
| `quality/choose.ts`, `quality/choiceStore.ts`, `quality/askInTerminal.ts`, `quality/maySend.ts`, `quality/peopleBeforeSending.ts`, `quality/paidDoor.ts`, `quality/cropDoor.ts`, `quality/sentPhotos.ts`, `quality/neverSent.ts`, `quality/projectChoice.ts` | *(imported)* | The one answer to “Best quality or On this Mac only” per folder, the rule that reads it, and the door every batch photo and every crop leaves by. Off until `QUALITY_CHOICE_ON` in `src/lib/run/quality/choice.ts`. |
| `catalogue/catalogueReleaseReviewCli.ts` | `catalogue:review` | `--release DIR`: writes `review.html` and `review.json` in a finished flat or `--recursive` release folder, showing each photo's route, verified outputs, held reasons and held drafts. `--answers FILE`, `--accept PHOTO` and `--reject PHOTO` record a person's answers in `review-decisions.json`. Local only. |
| `catalogue/holdClustersCli.ts` | `catalogue:holds` | `--report PATH [--json]`: counts each held photo of a flat release once by the last stage that held it (`PATH` is `report.json` or a release folder). Read-only. |
| `catalogue/catalogueReleaseCompareCli.ts` | `catalogue:compare` | `--a PATH --b PATH [--json]`: diffs two flat catalogue releases by original source byte hash without reading images or writing files. |
| `catalogue/catalogueReleaseDriftCli.ts` | `catalogue:drift` | `--release DIR [--out DIR]`: measures delivered release outputs per row, across Prepare/Method/outline routes, and against the release Look; prints JSON to stdout and a summary table to stderr. |
| `catalogue/cataloguePackageCli.ts` | `catalogue:package` | `--release DIR (--dir OUT | --file OUT.zip) [--sku-map FILE] [--include-gimpshop] [--products LIST.csv --shop-list NEW.csv [--picture-address URL] [--title-as-alt]]`: verifies SHA-256 digests and packages released outputs from a flat or `--recursive` release into one clean folder or ZIP archive under original relative names or SKUs; skips the editable project files by default. Leaves out held, review-marked and rejected pictures unless the person accepted that exact picture. |
| `catalogue/cli.ts` | `catalogue:prepare` | Local listings + assets + closed shop policy → staged candidates, listing manifest, exceptions, summary and hash-bound resume. Modules in `catalogue/` adapt the shipped marketplace, graphics and studio stages; no provider calls. |
| `dataMerge/cli.mjs` | `data:merge` | Supported local example, prepare, run and audit commands. |
| `dataMerge/core.mjs`, `dataMerge/font.mjs`, `dataMerge/shaping.mjs`, `dataMerge/files.mjs`, `dataMerge/render.mjs`, `dataMerge/producer.mjs`, `dataMerge/example.mjs` | *(imported)* | Bounded CSV/template admission, exact local font coverage, immutable serial PNG production and original starter artwork. |
| `dataMerge/core.checks.mjs`, `dataMerge/production.checks.mjs`, `dataMerge/render.checks.mjs` | `node --test <file>` | Dedicated focused Node checks; production checks require the documented evidence-root and local-font environment variables. |
| `dataMerge/qualify.mjs` | `node scripts/dataMerge/qualify.mjs` | Focused 100-row CLI run, independent full text raster oracle, Pillow decode, repeatability and review report proof; uses the same evidence-root/font variables. |
| `catalogCards/cli.ts` | `catalog:cards` | Local prepare/run/verify for exact product photos in audited CSV masters. |
| `campaignEditions/cli.ts` · `campaignEditions/changes/cli.ts` | `campaign:editions` · `campaign:changes` | Prepare, review, publish and verify a local campaign edition, then deliver its revisions. |
| `campaignReviewChanges/run.mjs` | `campaign:compare` | Compare a completed release with a prepared revision and verify the offline proof. |
| `retailTickets/cli.mjs` | `retail:tickets` | Prepare, review, publish and verify shelf price tickets with internal SKU barcodes. |
| `featureAnnotate/cli.ts` | `studio:annotate` | Prepare a private feature annotation proof and collect the designer’s marked details for listing cards. |
| `productFeatures/cli.ts` | `studio:features` | Prepare, review and deliver selected product feature graphics with native detail crops. |
| `campaignLocations/cli.ts` | `campaign:locations` | Review and verify assigned offers, then package approved artwork per store. |
| `retailReprints/cli.mjs` | `retail:reprints` | Prepare, review, publish and verify replacement shelf tickets and the separate list of old cards to pull. |
| `cameraIntake/cli.ts` | `studio:camera` | Prepare JPEGs for studio work, inspect eligible appearances locally and collect the approved PNGs. |
| `catalogue/photoCheckCli.ts` | `photos:check` | Says of each photo in a folder whether it goes as it is or what is wrong with it; `--straighten` turns the crooked ones. The words are in `photoCheck.ts`, the measures in `photoCheckMeasure.ts`; `score/folderCheck.ts` counts how often it is right. |
| `catalogue/webPhotos.ts` | `photos:web` | Make a folder of pictures into JPEGs of a given width and weight, with names that work in a web address. |
| `webDelivery/cli.ts` | `web:delivery` | Prepare native-size web derivatives, compare them offline and verify the selected delivery. |
| `featureProjects/workingSet/cli.mjs` | `studio:working-files` | Prepare and verify up to four selected editable native projects through the supervised local runtime. |
| `featureProjects/cli.ts` | `studio:feature-projects` | Historical single-target native project route with its original qualified editor binding. |
| `run/runFolder.ts` | *(imported)* | Keeps the [`run-v1`](../docs/run-contract.md) files of a run on disk: whole-file replacement, synced appends, and the last five records that a newer run replaced. |
| `run/request.ts` | *(imported)* | Saves the command behind a [`run-v1`](../docs/run-contract.md#running-again) record, with copies of the small files it read. |
| `run/live.ts` | *(imported)* | Keeps how far a batch run is beside its record, and stops the run cleanly at Ctrl+C or SIGTERM. |
| `photoCrops/cli.ts` | `studio:crops` | Prepare multiple photo crops from explicit protected areas, with native-coordinate corrections and per-image review. |
| `photoCrops/admission.ts`, `photoCrops/marks.ts` | *(imported)* | Decide which photos can be cropped, converting colour profiles to sRGB; read supplied masks and boxes; give each photo its verdict. |
| `photoCrops/draftReuse.ts` | *(imported)* | Validate historical crop artifacts and seed fresh framing drafts for uniquely matched source photos. |
| `studioAssets/cli.ts` · `studioProof/cli.ts` | `studio:assets` · `studio:proof` | Trim and watermark artwork or collect approved original photos and marked retouch requests. |
| `catalogCards/contract.ts`, `catalogCards/io.ts`, `catalogCards/upstream.ts`, `catalogCards/compose.ts`, `catalogCards/engine.ts`, `catalogCards/proof.ts`, `catalogCards/workflow.ts`, `catalogCards/main.ts` | *(imported)* | Bounded snapshots, strict upstream audit, exact SKU/photo binding, linear-light composition and authoritative reconstruction. |
| `catalogCards/qualification.mjs` | `node scripts/catalogCards/qualification.mjs EVIDENCE_DIRECTORY FONT` | Actual normal CLI qualification on its own small local fixtures with retained commands and mutation evidence. |
| `graphicsIntake/cli.ts` | `graphics:prepare` | Prepare a hash-bound size plan from approved local files or audited CSV outputs. |
| `graphics-pack.ts` | `graphics:pack` | Render the size plan, write its proof page and verify saved PNGs. See [graphics packs](../docs/GRAPHICS_PACK.md). |

## Local catalogue tone correction

| Script | Alias | Purpose |
|---|---|---|
| `catalogueTone/cli.ts` | `catalogue:tone` | Applies an explicit local tone policy to a folder through headless native WebGL, retaining editable projects, source hashes, per-image reports and a set summary; no provider calls. See [the rules file](../docs/BATCH_TOOLS.md#light-and-color-rules-for-cataloguetone). |
| `catalogueTone/browser.ts`, `catalogueTone/renderer.ts`, `catalogueTone/run.ts` | *(imported)* | Shared photo statistics and policy planning, native shader rendering and failure-continuing filesystem orchestration. |

## Local photograph diagnostics

| Script | Alias | Purpose |
|---|---|---|
| `photoJudge/cli.ts` | `photos:judge` | Runs the real Ask UI in private local Chromium against a local library; saves reply/timing JSONL, before/after thumbnails, labelled contact sheets and a flagged HTML index. |
| `photoJudge/pipeline.ts` | *(module)* | Independent request contexts, trial lifecycle and incremental report persistence. |
| `photoJudge/browser.ts` | *(module)* | Owns loopback Vite, imports through the automation bridge and drives the real Ask controls without Keep. |
| `photoJudge/observation.ts` | *(module)* | Reads settled conversation replies and visible source-admission refusals without mistaking hidden stage announcements for results. |
| `photoJudge/library.ts` | *(module)* | Sorted recursive local PNG/JPEG/WebP discovery, relative subset list loading (`--list <file>`; the working list lives beside the local library as `tests/fixtures/photos/judge-subset.txt`, which is not committed), glob filtering and empty-library skip; reports unsupported AVIF once per file. |
| `photoJudge/metrics.ts` | *(module)* | Pure MAD, newly clipped pixels, neutral-border cast heuristics and megapixel timing summaries. |
| `photoJudge/images.ts` | *(module)* | Downscales diagnostic screen captures, never editor pixels. |
| `photoJudge/report.ts` | *(module)* | Escaped private HTML index, contact sheets and summary counts. |

`npm run photos:judge -- --library <dir> [--list <file>] [--out <fresh dir>] [--limit N] [--match "**/*.webp"] [--concurrency 1–3]`
defaults to serial trials; bounded concurrency is recorded in `run.json` because shared load affects timing. It uses port 14300 (`PHOTO_JUDGE_PORT` overrides for isolated worktrees) and closes its browser and server. Empty or missing libraries exit successfully before starting either.
Output defaults to a fresh timestamped child of `.artifacts/photo-judge/`. Existing `results.jsonl` is never overwritten.
All 20 on-device Quick fixes, Moods (including More Moods), and Finishing touches run independently, followed by six
fixed typed requests. Thumbnails show the whole displayed photo at a maximum 512 px edge; the real app opens the
original dimensions. Flags are review hints, including intentional colour changes. See
[ADR 0113](../docs/adr/0113-local-ask-photo-diagnostics.md) for the diagnostic observation boundary.

## Catalogue consistency and on-device fixes

| Script | npm alias | Purpose |
| --- | --- | --- |
| `catalogue/consistencyCli.ts` | `catalogue:consistency`, `catalogue:fix` | Product folders → measured JSON and an HTML contact sheet; then source-hash-bound local PNG candidates with an exact correction manifest and before/after sheet. See [commands and measurement limits](../docs/manual/catalogue-consistency.md) and [six-set qualification](catalogue/qualification.md#source-consistency-and-correction-qualification). |
| `catalogue/oneShapeCli.ts` | `catalogue:one-shape` | One shape, size and margin for every photo, own backdrop kept and continued where plain; pass, look or held per photo. |
| `catalogue/unmarkCli.ts`, `catalogue/unmark.ts` | `catalogue:unmark` | Removes a corner logo shared by at least three photos on plain corners, leaving size, file type, background and unmarked photos byte-for-byte untouched. |
| `run-read.ts` | `run:read` | Says whether a batch run is running, finished, stopped by you or died, how many photos are done, and lists every photo that needs a person, from `<out>/run-v1/`. `--json`, `--wait`. See [reading a run](../docs/run-contract.md). |
| `catalogue/consistency.ts`, `catalogue/consistencyIO.ts` | *(imported)* | Marketplace cutout/layout/resampling reuse, set medians, bounded linear tone matching, isolated per-image workers and immutable output directories. |

## Speed and compatibility benchmarks

| Script | npm alias | Purpose |
| --- | --- | --- |
| `bench/speed/run.ts` | `bench:speed` | Seven wall-clock steps a person waits through (cold start, folder import, first thumbnail, open, Auto Levels, batch export in headless GPU Chromium against the shared preview; `catalogue:release` over the same photos), each `--runs` times (default 3). Prints one table and `TOTAL <s>s (median)`; writes a numeric receipt (hashes and byte sizes, never names) to `.tmp/bench/speed/`. Flags `--url`, `--runs`, `--profile adr0162`, `--folder`, `--list`, `--steps`, `--cpu-profile <step>`, `--out`; refuses held-out paths and non-loopback URLs. See [speed benchmark](../docs/agents/speed-benchmark.md). |
| `drive/cli.ts` | `app:drive` | Plays a JSON scenario (`drive/scenarios/*.json`) or an agent's own script against an app that has the test-only driver, with a real mouse and keyboard in Chromium at 2x, and saves PNG shots (the window or one part), strips of a movement's frames, an optional screencast and `run.json`. `--before-url` plays the same steps on a second app and pairs the pictures. `--serve dev` starts a loopback dev server for the run; `--url` takes a running driver build; blocks every request that would leave this machine except to hosts named with `--allow-host` or the scenario's `allowHosts`; refuses held-out paths, non-loopback URLs and `--out` under `.artifacts/`. Not part of any gate. See [driving the app](../docs/agents/driving-the-app.md). |
| `drive/walk/cli.ts` | `app:walk` | Works through the editor at random from a seed, with a real mouse and keyboard, checks it after every step (errors, notices, Undo and Redo, save and reopen), shortens what breaks and writes `report.md`; `--replay` plays one fault again. `drive/walk/night.sh <hours>` does it all night. See [docs/agents/walking-the-editor.md](../docs/agents/walking-the-editor.md). |
| `readme-film/film.ts` | `readme:film` | Films the root README in the real app: its clips (animated WebP), `hero.webp`, `showcase.mp4`, the opening and the stills. One command makes everything the README shows: `npm run readme:film -- --url URL all` against a running driver build, or `--serve dev all`; it goes on when a part fails and prints one line per part. `take NAME…` plays takes with every outside host blocked and fails on a page error or a blocked request; a take replaces the one before it only when it is usable. `cut NAME…` makes clips from recorded takes (`--glance` draws only the contact sheet), `rehearse NAME…` takes a picture at each mark, `still NAME…` retakes stills, and `--media DIR` puts the results in another folder. Needs ffmpeg (`FFMPEG`), the on-device model files (`GIMPSHOP_FILM_MODELS`) and the made-up photos (`GIMPSHOP_FILM_PHOTOS`) on this machine. The image engine's takes are left out unless `GIMPSHOP_FILM_SEND=1`, because sending can cost money. Not part of any gate. |
| `readme-film/takes/`, `readme-film/stage.ts`, `readme-film/photos.ts`, `readme-film/models.ts`, `readme-film/cut.ts`, `readme-film/reel.ts`, `readme-film/reelPage.ts`, `readme-film/webp.ts`, `readme-film/intro.ts`, `readme-film/intro/` | *(imported)* | What each take plays and each clip cuts, one file per subject; the browser, pointer, marks and screencast; the demo photos and the local model files; a clip's timeline; the page that draws its pictures and what turns them into `.webp` or `.mp4`; the opening, made from the app's name, logo, icons and filmed results. |
| `standin/engine.ts` | `standin:engine` | Starts the stand-in engine: the shipped engine service with scripted answers in place of model calls and the sandbox. It reads no credentials, calls no provider, keeps its ledger in memory, refuses a busy port, journals every call to `journal.jsonl` and prints its pairing link. Flags `--scenario`, `--origin`, `--port`, `--journal`. See [scripted real run](../docs/agents/scripted-real-run.md). |
| `standin/run.ts` | `flow:group` | By hand only. Starts the stand-in engine and an engine build of the dev server on free loopback ports (5173 and 48732 only when free), prints the numbered steps an agent with a browser tool follows, waits for the page record, prints the five group-flow numbers, writes `report.json` under `.tmp/standin/<time>/`, and stops both on success, failure, timeout or Ctrl-C. `--check` only starts both, checks they answer and pair, and stops. See [scripted real run](../docs/agents/scripted-real-run.md). |
| `bench/speed/core.ts`, `bench/speed/browserSteps.ts`, `bench/speed/cliStep.ts` | *(imported)* | Pure arguments, hashing, statistics, receipt and CPU-profile hot spots; the browser pass; the CLI step. |
| `bench/compat/run.ts` | `bench:compat` | Compatibility corpus runner (built by its own lane). |

## Ask checker

Run by hand while changing Ask; it is in no gate, CI job or test suite. Change, check, fix, check again.

```
node scripts/laneCheck/ask.mjs --base main --minutes 8 --seed 1
```

It builds this folder (uncommitted edits included) and the base, opens both in headless Chromium with generated
photos and no outside network, and plays known and random sequences of requests, Keep, Undo, Reload and ordinary
edits. A fault found on the branch is tried on the base. `WORSE` (only the branch fails, three times of three) exits 1,
with the shortest sequence, a `--replay` command and a picture in `.tmp/laneCheck/`. `OLDER` (the base fails too) and
`UNSTEADY` (did not fail every time) do not. The first build of a commit takes about a minute and is then cached for
every worktree. Use another `--seed` for other sequences, `--no-random` for the known ones only (about a minute when all is well),
`--head <commit>` to check a commit instead of this folder, and `--replay "plain: brighten it > Keep > Undo"` to watch
one sequence step by step. Add the shortened sequence of each real fault to `askKnown.mjs`.

| Script | npm alias | Purpose |
| --- | --- | --- |
| `laneCheck/ask.mjs` | *(direct)* | The command: runs the sequences, compares with the base, shortens, reports. |
| `laneCheck/askCheck.mjs`, `laneCheck/askPage.mjs`, `laneCheck/askSequence.ts`, `laneCheck/askKnown.mjs` | *(imported)* | The rules checked after each step; the page driver; sequences, shortening and verdicts (unit-tested); the known sequences. |
| `laneCheck/app.mjs`, `laneCheck/vite.hooks.config.mjs`, `laneCheck/photos.mjs` | *(imported)* | Cached builds of any commit and a loopback server; the read points added to that build only; the generated photos. |

## Image engine evaluation bench

| Script | Alias | Purpose |
| --- | --- | --- |
| `engine-eval/runtimeGate.ts` | `gate:runtime` | Runs offline pre-merge checks for insertion, repair, local-first routing, paid-carrier admission with mocks, script types and guard coverage. Reports pass or fail as JSON with a default 90-second budget. Use `--only` for a comma-separated list of check IDs or `--out` to save the report to a new file. |
| `engine-eval/engineGuards.sh` | `engine:guards` | Offline guards before live evaluation. Run `npm run engine:guards -- packing` for worker packing headroom and wire parity. Use `identity --photo-root <photos> --docker-image <local-image> --out identity.json` for byte parity across Git revisions. `neighbours` checks host repair and Keep, and `worker` checks local Python removal and donor with the same matrix (set `ENGINE_GUARD_PYTHON` to a Python with NumPy and SciPy under `-I`). `census --replay-dir <prepared-cases> --out census.json` traces decisions across the 52 saved SAM cases and retained controls. |
| `engine-eval/draftChoiceEval.ts` | `engine:draft-choice` | Draft-choice meter on CPU, no Docker or provider. Reads the per-case drafts `oracleBudget.ts --dump-candidates` saved under `~/.gimpshop-tools/engine-captures/dev/choicebank` and scores a selector by regret (its chosen draft's truth loss minus the best dumped loss); selectors never see the planted truth. `--allow-incomplete` scores the cases present. Each row also counts the cases it makes newly visible against the recorded choice, and one row scores the unconfirmed route prior "a match-ring choice yields to a passing lama draft". |
| `engine-eval/replayAb.ts` | `engine:replay-ab` | Paired frozen replay A/B at $0: runs the frozen solver on two revisions over the same bank captures (read through the bank's `manifest.json`) and writes a deterministic report of what changed; ties are decided on raster digests. No planner, critic, judge or paid image call. Run `npm run engine:replay-ab -- --arm A=<rev> --arm B=<rev> --bank <dir> --out <private dir> --docker-image <tag>`. |
| `engine-eval/run.ts` | *(direct: `VITE_AGENTIC_BUILD=true npx vite-node scripts/engine-eval/run.ts -- --out <dir>`)* | Headless resumable evaluation bench that runs `engine-eval/tasks.json` under cumulative and per-task spend caps, retains full-size results and traces, and builds judged contact sheets. Select the image service with `--image-provider gemini\|openai` and the rubric judge with `--judge-provider gemini\|codex-cli` (Gemini by default). Also supports `--only <id>`, `--run-tag <tag>`, and `--dry-run`. |
| `engine-eval/realPhotoScoreboard.ts` | *(direct: `npx vite-node scripts/engine-eval/realPhotoScoreboard.ts -- --bank <private dir> --run <name>`)* | What a "Ready" is worth on a private set of real photos. Runs `catalogue:release` and a saved Look on the device (`--checkout <dir>` picks the revision), then prints how many Ready results were right, how often each hold was needed, and with `--against <earlier run>` the change, all with 90% intervals. It sends nothing itself: `--judge <command>` names a private command that answers the questions it writes, and only new pictures are asked about. |
| `engine-eval/sheet.ts`, `engine-eval/judge.ts`, `engine-eval/budget.ts`, `engine-eval/tasks.ts`, `engine-eval/imageIo.ts`, `engine-eval/types.ts`, `engine-eval/tasks.json` | *(imported / task set; `sheet.ts` also runs directly)* | Task-set parser, fail-closed cumulative budget ledger, multimodal rubric judge, pixel-diff and PNG/JPEG/WebP I/O, and contact sheet + summary table builder. |

## Checking photos against main

`laneCheck/photo.mjs` says what a change to product preparation or to Ask's background replacement makes worse, photo
by photo, against another commit. Run it by hand whenever such a change looks right to you, fix what it lists, and run
it again. No gate or test runs it.

```sh
node scripts/laneCheck/photo.mjs --base main --set quick   # your working tree against main, a few minutes
node scripts/laneCheck/photo.mjs --base main --set full    # every photo, scene and change, before a review
node scripts/laneCheck/photo.mjs --base main --head <commit> --part ask --only 'handle gap'
```

It prints a table, the cases that got worse, the ones now held, a one-line replay for each, and one sheet (original,
base, branch, then a close-up of each, worst first). It exits 1 when anything is worse. Results are kept per version of
the code and photo under `.tmp/laneCheck/`, so a second run only computes the branch.

| Verdict | Means |
|---|---|
| WORSE | The branch loses a part the base keeps, leaves more old background, draws edges or hair in a colour further off, streaks the new background, finishes off centre, differs between preview and Keep, refuses first at Keep, or fails. |
| HELD | The base finishes and the branch asks for a look. Judge each one: holding can be right. |
| LOOK | The branch takes out a patch of a real photo that could be a gap or shadow (right) or a pale part (wrong). |
| BETTER, SAME | An improvement past the same margins, or no difference past them. |

Generated scenes have a known outline, colours and shadow, so they are judged by what is true. Real photos have no true
answer, so there the base stands in for it: a fault both sides share is not reported.

Ask's fill is drawn from each commit's own compiled settings. When a commit's outline, fill or shader takes something this
check does not know, it stops with exit 2 and names it, rather than judge a picture the app never shows.

The photo list is a file outside git, because names can name a shop: `~/.gimpshop-tools/photo-check/photos.json`, or
`--photos`. Each entry is one photo by exact path, relative to `tests/fixtures/photos` of the main checkout or starting
with `~/`; no folder is listed. Without the file only generated scenes are checked.

```json
[{ "path": "folder/name.jpg", "product": true, "batch": "a set whose shared logo is learnt together", "ask": true, "quick": true }]
```

Every measure is a share of the product's area, except edge colour (levels out of 255) and centring (share of the canvas).
`--noise` prints how far main's own measures move when a photo is only saved again as JPEG or cropped by one pixel. The
margins come from that, on the full set (about 650 pairs, 2026-12-16); a rise counts past the margin plus a tenth of
what the base already had.

| Margin | Value | Why |
|---|---|---|
| Old background left | 0.2% | 95% of main's own moves are under 0.18%. |
| Edge colour, whole outline | 3 levels | 95% are under 2.9. |
| Edge colour, one 32 px square | 12 levels | Above 99% of the whole-outline moves (10.2). |
| Streaks | 0.05% | 99% are under 0.002%; below this they are a few pixels. |
| Lost part | 0.05%, 30 px, 5 px thick | Chosen, not measured: half of the smallest real loss so far, a metal rail at 0.1%. Thinner is a moved outline. |
| Off centre | 2% | Chosen: about where it shows. Main's own moves are larger, because it misplaces some photos. |
| Keep against preview | 0.05% of pixels 40 levels apart, 5 px thick | 99% of main's own moves are under 0.008%; A few of main's own photos differ far more; the summary counts them. |

What it cannot tell: a fault main has too, on a real photo; whether a pale patch on a real photo is label or gap (LOOK);
product parts under 5 px thick that vanish, unless they are a scene's edge or hair; what Ask does after a person picks
the product by hand; photos of people; and the app's own screens, layers and tiling. When Ask holds on both sides there
is no picture to compare.
