# Playbook: Playwright ground rules & synthetic-input blind spots

For any agent running, writing, or repairing e2e specs. Read alongside
[verify-baseline.md](verify-baseline.md) — no failure gets attributed without a baseline repro.

## 1. The suites as they actually exist

The root Playwright configs and their project names below are the supported routes. Do not invent
`--project=default` or `--project=agent`; inspect the relevant config before adding a route.

| Command | Config | Project name(s) | Server | Port(s) |
|---|---|---|---|---|
| `npm run test:e2e` | [`playwright.config.ts`](../../playwright.config.ts) | `chromium-desktop`, `chromium-narrow`, `chromium-hosted` | `playwright.default.servers.mjs`: private plain/hosted Vite pairs | plain 4179/4181/4182, hosted 4187–4189 — `E2E_PORT_BASE` + 0/2/3 and + 8…10, base 4179 by default (§1c) |
| `npm run test:e2e:agent-run` | [`playwright.agent.config.ts`](../../playwright.agent.config.ts) | `chromium-agent-run` | `playwright.agent.servers.mjs`: private Vite/MCP instances | 4193–4196 — `E2E_PORT_BASE` + 14…17 (§1c) |
| `npm run test:e2e:agent-run:shipped` | [`playwright.shipped-agent-run.config.ts`](../../playwright.shipped-agent-run.config.ts) | `chromium-shipped-agent-run` | `npm run build && npm run preview` | 4294 |
| `npm run test:e2e:agent-run:agentic` | [`playwright.agentic.config.ts`](../../playwright.agentic.config.ts) | `chromium-agentic` | agentic `npm run build && npm run preview` (`dist-agentic`) | 4295 |
| `node scripts/run-agent-colocation-canary.mjs` | [`playwright.agent-colocation.config.ts`](../../playwright.agent-colocation.config.ts) | `chromium-agent-colocation` | Runner builds and previews an isolated Agentic output before Playwright starts | 4296 |
| `npm run docs:screenshots` | [`playwright.docs.config.ts`](../../playwright.docs.config.ts) | *(none — see below)* | `npm run dev` | 4180 |
| `npm run automation:agent-gemini-browser-eval -- …` | [`playwright.agent-live.config.ts`](../../playwright.agent-live.config.ts) | *(none — see below)* | `npm run automation:agent-companion` | 4197 |

- **Two of the seven declare no `projects` array at all** (`playwright.docs.config.ts`,
  `playwright.agent-live.config.ts`). They select specs with a *top-level* `testMatch` and run
  under Playwright's implicit unnamed project, so `--project=<anything>` fails against them.
  Do not invent a name for these.
- **`test:e2e:agent-run:shipped` is a real gate, not a nicety.** It is the only suite that runs
  against the built standalone artifact, and it proves the shipped bundle makes zero cross-origin
  requests, contains neither `generativelanguage.googleapis.com` nor the companion route, keeps
  the agent-lazy chunks out of install precache, and still works offline. The nightly workflow
  (`.github/workflows/nightly.yml`) runs it unconditionally, as the per-push job did before CI10
  — including on prose pushes eligible to reuse the two dev-server suites' proof — and the static
  deploy runs it again on the release SHA.
  The manual static deploy also requires the latest eligible `ci.yml` run for its exact selected
  SHA to be completed and successful. Only same-repository push or manual CI counts; a PR run,
  another SHA, or an older green run behind a newer failed/pending run cannot qualify the release.
  Missing proof or an API error blocks publication; run CI for the selected ref and dispatch again
  after it succeeds. This applies to rollback refs too.
  Static deploy then runs the unchanged shipped suite, followed by the existing bundle, privacy,
  and offline-PWA inspections, and publishes that same `dist/` with no intervening rebuild.
  Its `webServer` owns the full `npm run build`, so callers do not need a separate build first.
  **Never start it while another agent is editing the tree.** Lane implementations still run only
  their scoped scenarios; the scoped landing gate selects its browser groups on quiet ground; the full gate covers both suites before a release tag.
- **`test:e2e:agent-run:agentic` proves the separate ADR 0046 artifact.** It builds to
  `dist-agentic` and serves that directory, keeping its provider-origin CSP and BYO-key transports
  separate from the standalone artifact. The config itself assumes a built preview, not a live
  provider; provider behavior in the spec is route-controlled.
- **The live suite is billed and only the exact-title wrapper is supported.**
  `automation:agent-gemini-browser-eval` performs provider-free list discovery before credential
  resolution; the config consumes its one-use title admission, and the spec asserts that metadata
  before provider work. Invoke it only with the keychain wrapper, both authorization flags, and one
  allowlisted exact `--grep` title. `test:e2e:agent-run:live` is an identical broad compatibility
  alias but remains prohibited for billed evaluation. Never invoke the config directly or add a
  billed provider lane to CI. See
  [the live-evaluation playbook](agent-run-live-gemini-evaluation.md) for the required contract and
  the dated evidence boundary.
- The default and Agent Run suites start their own Vite dev servers from `globalSetup`
  (`playwright.default.servers.mjs` / `playwright.agent.servers.mjs`), and `npm run docs:screenshots`
  uses a `webServer` of `npm run dev` → **never edit the tree while one of those runs**; HMR reloads
  the app mid-suite and manufactures phantom failures. The built-preview suites (`:shipped`,
  `:agentic`, colocation) serve `dist/` and do not hot-reload.
- `fullyParallel: false` preserves case order within files. BR1 makes Agent Run the bounded
  exception to one worker: local headless runs default to three, while CI, headed and debug
  runs retain one. Its dev-server entry above is implemented by `playwright.agent.servers.mjs`,
  which starts one independent Vite/MCP/inbox process per resolved worker, using the strict Agent
  band (`E2E_PORT_BASE` + 14…17, so 4193–4196 by default), a private temporary Vite cache and `test-results/agent-run/worker-N` artifacts.
  Caches are removed after their server closes; browser contexts still start fresh per test.
  Never raise workers against a shared server, edit the tree during a run, or trade retries,
  case ordering or timeouts for speed. Headless overrides support one through four workers;
  parallel CI/headed/debug overrides are refused. `E2E_WORKERS` also configures the worker count
  within those limits. On an 8-core/16 GB machine, prefer
  `npm run test:e2e:agent-run -- --workers=2` for memory headroom. Record suite wall-clock,
  CPU, sampled process-tree RSS and identical outcomes before accepting a count change.
  BR2 applies the same lifecycle to the default suite through `playwright.default.servers.mjs`:
  every slot owns both a plain server (4179/4181/4182 by default) and a hosted server (4187–4189),
  each with its own process and temporary cache. Desktop/narrow projects select their slot's
  plain origin; the hosted project selects its slot's hosted origin. Child environments explicitly
  set the hosted mode and disable companion/MCP and agentic transports, and readiness checks the
  resolved mode. Default-suite artifacts use `.artifacts/test-results/worker-N`; local headless
  runs select three workers, with serial CI/headed/debug and a 1–3 override policy and
  zero retries. Four default workers exceeded the measured 16 GB ceiling and are refused.
  On an 8-core/16 GB machine, prefer `npm run test:e2e -- --workers=2`. Parallel default runs reject CLI `--output` overrides because Playwright would
  apply the same directory to every worker. Both suites retain ordered files. **The default and Agent browser suites must
  never run concurrently**; refuse any measured count above 16 GB sampled process-tree RSS.

### 1a. The spec-name trap (read before naming any new spec)

**A spec filename that matches no `testMatch` regex silently never runs.** There is no warning,
no "0 tests" complaint attributable to your file — the suite just goes green without it.

A spec file is also a CI shard: `nightly.yml` shards the browser suites whole-file (the server
helper refuses `--fully-parallel`), so no file may carry more than about 7 minutes of Linux time —
split it by whole `test(...)` blocks into `<topic>.editor-canary.spec.ts` siblings before it does.

**Where each browser suite runs (CI11, 2026-09-17).** The landing proof for every merge is the
Mac's `npm run gate`, which runs the default suite and Ask/image-engine journeys on the frozen
tree before the push, adding legacy Agent Run journeys when affected. An unknown merge base or
shared test infrastructure change selects all groups; `npm run gate:full` is required before a
release tag and after shared test infrastructure changes. Linux runs no browser suite per push: `ci.yml` keeps the static checks, the unit shards and
the hosted database, because on the two-core software-GL runner the two dev-server suites take
4–6× the Mac's time and their remaining reds were runner timing states, not product defects. All
four browser suites run in `nightly.yml` — the default suite (`browser` matrix: three canary
lanes, five pool shards, narrow, hosted), the Agent Run suite (`agent-run` matrix), the shipped
and agentic artifact suites (`artifacts`) — once a night against `main` and on demand through
`workflow_dispatch` with `suite` set to one job; their diagnostics artifacts keep the names they
had per push (`browser-diagnostics-<lane>`, `agent-run-diagnostics-<lane>`). A nightly red is a
Linux finding to reproduce on the runner's terms (§ below), never a reason to skip the Mac gate.

The active agent project's shared `AGENT_SPEC_PATTERN` is the sharpest edge, because the alternation is followed by a **literal
`\.browser\.`**:

```ts
// scripts/gate.mjs, consumed by playwright.agent.config.ts
/(?:agent-run|reviewed-procedure-v2|reviewed-procedure-v3|agent-run-evidence-ladder)\.browser\.spec\.ts/
```

Exact basenames in the gate table select `chromium-agent-run-legacy` and are excluded from
`chromium-agent-run`. Every other matching spec stays in the active project. The table is shared
with the gate; adding a legacy name requires reviewing its driven source paths and dependencies.

The regex is end-anchored (`…\.browser\.spec\.ts$`), so whatever an alternative matches must be
**immediately followed by `.browser.spec.ts` at the end of the path**. Consequences:

| Filename | Runs? | Why |
|---|---|---|
| `mcp-inbox.agent-run.browser.spec.ts` | ✅ | The exact legacy list selects it; the shared pattern also admits its basename |
| `insights.agent-run.browser.spec.ts` | ✅ | same shape |
| `agent-run-insights.browser.spec.ts` | ❌ | after `agent-run` comes `-insights`, not `.browser.` |
| `agent-run.spec.ts` | ❌ | the literal `.browser.` segment is missing |
| `agent-run-budget.browser.spec.ts` | ❌ | same trap as `agent-run-insights` — the hyphen breaks it |

This is why `agent-run-evidence-ladder` needed its **own** alternative rather than riding
`agent-run`. **Put the discriminator on the left**: `<feature>.agent-run.browser.spec.ts`.

The other configs match literal basename fragments or explicit alternations
(`agent-run\.shipped\.browser\.spec\.ts$`, `agent-run\.live-gemini\.spec\.ts`,
`agent-run\.agentic\.browser\.spec\.ts$`,
`agent-run\.colocation\.agentic\.browser\.spec\.ts$`, `docs-screenshots\.spec\.ts`, and the per-project
alternations in `playwright.config.ts`) — same rule, same silence. The three build-backed fragments
carry a trailing `$`; the rest do not. After adding any spec, confirm
it is collected with `npx playwright test --config=<config> --list`.

`--list` starts no web server, so it takes no port lock — but read its output before reusing it.
It prints paths **relative to the config's `testDir`**, which for `playwright.config.ts` is
`./tests/e2e`: the listing says `hosted-access.spec.ts:84:1`, not
`tests/e2e/hosted-access.spec.ts`. Pasted back as an argument, that path resolves to nothing and
the run is silently empty again.

Building the argument list in zsh has its own edge, and it is the opposite of bash's. An unquoted
**parameter** does not word-split: `SPECS="a.spec.ts b.spec.ts"; npx playwright test $SPECS` passes
one argument literally named `a.spec.ts b.spec.ts`, matching no file. An unquoted **command
substitution** does split. So build the list inline —
`npx playwright test $(ls tests/e2e/cp-*.agent-run.browser.spec.ts)` — or split the variable
explicitly with `${=SPECS}`.

### 1b. Spec suffixes

Suffixes are routing vocabulary, not descriptive decoration. Every `testMatch` expression is
end-anchored (`…\.spec\.ts$`, since 2026-09-07): a fragment such as `home-library\.spec\.ts$` collects
`project-mission.browser.home-library.spec.ts` because that basename *ends* with it, and never a
basename that merely carries the fragment in the middle. The build-backed configs rely on exactly
that (`agent-run\.shipped\.browser\.spec\.ts$` in `playwright.shipped-agent-run.config.ts`,
`agent-run\.agentic\.browser\.spec\.ts$` in `playwright.agentic.config.ts`): a topic prefix
still collects (`cc-local-continuity.agent-run.shipped.browser.spec.ts` does) while a name carrying
the fragment in the middle never joins a suite that runs a full `npm run build`. Each collected
spec must match exactly one row:

| Filename ending or exact basename | Selecting config / project and `testMatch` fragment | Assumed environment | npm entry point |
|---|---|---|---|
| `[<topic>.]editor-canary.spec.ts` | `playwright.config.ts` / `chromium-desktop`: `editor-canary\.spec\.ts` | dev server, desktop viewport, WebGL | `npm run test:e2e` |
| `[<topic>.]home-library.spec.ts` | `playwright.config.ts` / `chromium-desktop`: `home-library\.spec\.ts` | dev server, desktop viewport, WebGL | `npm run test:e2e` |
| `blend.parity.browser.spec.ts`, `lut3d.parity.browser.spec.ts` | `playwright.config.ts` / `chromium-desktop`: the two exact `*.parity.browser` alternatives | dev server, desktop viewport, real WebGL | `npm run test:e2e` |
| An `agent-run`, `reviewed-procedure-v2`, `reviewed-procedure-v3`, or `agent-run-evidence-ladder` fragment immediately followed by `.browser.spec.ts` | `playwright.agent.config.ts` / `chromium-agent-run` or `chromium-agent-run-legacy`: the four named alternatives followed by `\.browser\.spec\.ts`, partitioned by the legacy spec list | dev server with local AI, Agent Run, and MCP enabled | `npm run test:e2e:agent-run` |
| `[<topic>.]agent-run.shipped.browser.spec.ts` | `playwright.shipped-agent-run.config.ts` / `chromium-shipped-agent-run`: the end-anchored `agent-run\.shipped\.browser\.spec\.ts$` fragment | built standalone preview | `npm run test:e2e:agent-run:shipped` |
| `[<topic>.]agent-run.agentic.browser.spec.ts` | `playwright.agentic.config.ts` / `chromium-agentic`: the end-anchored `agent-run\.agentic\.browser\.spec\.ts$` fragment | built agentic preview (`dist-agentic`) | `npm run test:e2e:agent-run:agentic` |
| `agent-run.live-gemini.spec.ts` | `playwright.agent-live.config.ts` / implicit unnamed project: exact basename plus exact admitted title | live-provider companion, admission-gated | `npm run automation:agent-gemini-browser-eval -- …` (exact title only) |
| `automation-execution-gate.spec.ts`, `theme-appearance.spec.ts`, `ux-intuitiveness.spec.ts` | `playwright.config.ts` / `chromium-desktop`: exact basename alternatives | dev server, desktop viewport, WebGL | `npm run test:e2e` |
| `creative-studio-artifact.spec.ts` | `playwright.config.ts` / `chromium-desktop`: exact basename | dev server; file-level 390 × 720 viewport override | `npm run test:e2e` |
| `responsive-canary.spec.ts` | `playwright.config.ts` / `chromium-narrow`: exact basename | dev server, narrow viewport | `npm run test:e2e` |
| `hosted-access.spec.ts`, `hosted-erase-context.spec.ts`, `hosted-projects-sync.spec.ts` | `playwright.config.ts` / `chromium-hosted`: exact basename alternatives | hosted-mode dev server with test runtime configuration | `npm run test:e2e` |
| `docs-screenshots.spec.ts` | `playwright.docs.config.ts` / implicit unnamed project: exact basename | dev server, documentation capture viewport | `npm run docs:screenshots` |

**Regenerate collection from the configs, never by eye.** `npx playwright test --config=<config>
--list` starts no server and takes no port lock. Record the output with any routing change. The live
config is the deliberate exception: its `testMatch` resolves to a
never-matching pattern unless an admitted exact title is present, so a bare `--list` prints
"No tests found" and exits 1. That is the admission gate holding, not a routing bug — do not
"fix" it, and do not count that row from `--list`.

The Canvas Reply and Creative Partner programs added no new row. Their `cp-*`, `cc-*` and
`creative-*` families all carry the `.agent-run.browser.spec.ts` ending and ride the agent row's
`agent-run` alternative, discriminator on the left exactly as §1a requires; two of them reach the
built artifacts through the shipped and agentic rows, which is why those two rows are now
*end-anchored fragments* rather than exact basenames; the rest joined the `editor-canary` family.

Support files also live in `tests/e2e/`; do not classify them by extension alone. `helpers.ts` is shared Playwright support and
`window.d.ts` declares the `window.gimpshopAutomation` bridge the specs drive.
`compact-agent-fixtures.ts` provides explicitly selected, real imported images for bounded Agent
interaction cases; full-size rendering and resource witnesses retain their existing fixtures.
`compact-editor-fixtures.ts` supplies explicitly selected seven-layer archives for layer-panel and
Guard-absence interaction cases, preserving real raster and mask resources.
`creative-region-fixtures.ts` owns the synthetic region pixels; `cc-fixtures.ts` wraps them as the
shared `cc-*` drivers and deliberately owns no independent colour pattern; `cp-acceptance-fixtures.ts`
layers the public Ask acceptance drivers over `cc-fixtures.ts`, the copy modules and the chunk
policy; `cc-direction-observations.ts` is a standalone in-page observer for retained directions and
imports no fixture at all. The live-evaluator sources `agent-run-live-fixtures.ts`, `agent-run-live-score.ts`, and
`live-gemini-evidence-publication.ts` are SHA-pinned by `scripts/check-docs.ts`; their two
co-located `*.test.ts` files are Vitest, not Playwright. The scorer test is the one explicit
`tests/e2e/` entry in `vitest.config.ts` and stays beside the two pinned modules it tests; moving
only that test would make the pinned admission test's collection comment false. The publication
test is instead imported by that same pinned `scripts/agent-run-live-admission.test.ts`. Keep these
files beside the evaluator sources unless the pins and importer topology are deliberately revised;
do not tidy this directory by extension.

The same bridge module carries one **development-only** seam, added for R113 and absent from
production builds: `holdSeriesRunner()` in `src/lib/automation/recipe/bridge.ts` returns a release
function, and a series runner reads `awaitSeriesRunnerHold()` at every target boundary before it
reads its stop flag. It exists for the one shape of case that cannot be made deterministic by
waiting better — proving what a Stop preserves, which is only observable while work remains. Warming
the press is not enough there: lane test-hardening measured a ~30x margin and the race still returned
about one run in three, because the contended resource is the page's main thread, the same thread
Playwright's actionability polling needs (root findings R93 and R113). A case takes the hold before
the acceptance press, keeps the returned release in page scope (`page.evaluate` cannot return a
function), presses Stop, then releases; the runner sees the stop flag first and parks. It is not a
product pause and grants no authority — the hold is unreachable in production, where the install and
every read are dead branches Rollup drops. Prove that before shipping any change to it: a production
`vite build` must carry no `__gimpshopSeriesRunnerHold` (a `window` property, so no minifier renames
it), while a `NODE_ENV=development vite build` carries it in one chunk. Nothing else may use the
hold; a spec that reaches for it to paper over a missing signal is using it wrong.

### 1c. Running one file from a lane

Every port the two dev-server suites bind is an offset from `E2E_PORT_BASE`
([`playwright.ports.mjs`](../../playwright.ports.mjs) owns the band; both configs and
`playwright.agent.servers.mjs` read it). With the variable unset the ports are byte-for-byte the
historical literals the table above lists. Setting it moves a whole run's band at once, which is
what lets a lane prove one spec from its own worktree without touching the root's ports:

```bash
# A default-suite file.
E2E_PORT_BASE=5300 npx playwright test tests/e2e/<file> --project=chromium-desktop

# An Agent Run file: the config that owns it, and a band of its own.
E2E_PORT_BASE=5400 npx playwright test tests/e2e/<file>.agent-run.browser.spec.ts \
  --config=playwright.agent.config.ts
```

Run it from inside the worktree, against that worktree's own `node_modules` (§4) — never through a
server attached to the main checkout.

The rules, and none of them is negotiable for a speed-up:

- **One file, never a suite.** A lane proves the scenario it changed. `npm run test:e2e` and
  `npm run test:e2e:agent-run` belong to the landing gate, which selects browser groups
  sequentially on the frozen root with `E2E_PORT_BASE` unset. Full gate and nightly cover both projects. A lane run is evidence about one
  spec and nothing else.
- **Never while the root's gate is running, and never two browser runs at once** — a private port
  band separates the servers, not the machine. Both suites are memory-bound (four default workers
  exceeded the measured 16 GB ceiling), and a second browser run turns the gate's failures into
  noise nobody can attribute. Check that no gate is in flight before you start.
- **Pick a base nothing else holds, and do not hunt for a free one.** A base is refused by name,
  before any server binds, when it is not an integer in 1024–65000 or when one of its derived
  ports would land on another config's server (docs 4180, live 4197, shipped 4294, agentic 4295).
  5300 and 5400 are clear of all four. If a port in your band is already listening, report it — a
  stray server is somebody's live run, and quietly stepping around it is how two runs end up
  sharing a machine.
- `--list` starts no server and takes no port lock, so collection proofs need no base at all
  (§1a).

## 2. Waiting: the non-negotiables

- **No `waitForTimeout`, ever.** Wait on a real signal: a resolved value, an event, or a polled
  predicate.
- **Replacing a sleep is only safe once you know which signal it stood in for.** A DOM-quiet
  condition (rAF + fonts + animations) can pass while the WebGL canvas is still a frame behind —
  the fix for pixel comparisons is to re-capture until the crop is byte-identical across frames,
  never to restore the sleep.
- **`expect.poll` does not retry thrown errors** — only falsy/mismatched returns. A helper that
  *throws* while a lazy global is absent turns a boot race into an instant failure. Gate the
  global's existence first (see `openLayeredSample` in
  [`tests/e2e/helpers.ts`](../../tests/e2e/helpers.ts)).
- **Gate on quiet ground.** Put readiness polls *before* the action that saturates the main
  thread, while the page is idle. The same poll placed after a heavy click cost ~6 s per serial
  spec (1.4 m → 3.3 m per file) and flaked a drift-sensitive spec in IMP13.
- **The Linux runner's WebGL2 is real but software, and its clock is two cores.** GitHub's
  hosted runner has no GPU; Playwright always passes `--enable-unsafe-swiftshader`, so headless
  Chromium there hands the app a SwiftShader WebGL2 context — every parity and pixel canary passes
  on it, and `--use-gl=angle --use-angle=swiftshader` would only restate what already happens
  (and force software GL onto the Mac). What differs is time: the layered sample's open phase
  (five 1600 x 1000 canvas-2D paints, then the first 7-layer effect-stack composite) saturates the
  main thread for longer than the 10 s expect default there, which is why CI run 35170593916 failed
  34 canaries at `openLayeredSample`'s `layerCount` gate and nowhere else. That phase now waits
  under `DOCUMENT_OPEN_TIMEOUT_MS` in `tests/e2e/helpers.ts`; the assertion is unchanged. There is
  no capability guard for it because nothing is missing — a guard would skip real tests on a
  machine that can run them. The next run there (35181774551) failed sixteen more of the same
  class, and the rule grew: **size a ceiling from the log, never from a guess.** Where the log
  shows the journey finishing late — a test cut at 132 s of a 120 s ceiling with the last step
  in sight, a poll cut at 10 s while the same phase passes on hardware GL — the fix is
  `test.slow()` or a phase ceiling named for what it waits on (`GPU_PHASE_TIMEOUT_MS`,
  `FUSION_TIMEOUT_MS` in `editor-canary-fixtures.ts`), and the comment quotes the run and the
  number. Where the log only bounds the cost from below — the CR8 clipping corpus, 130
  screenshot-and-inspect trials per family, cut at 300 s three times with no family finishing —
  a tripled ceiling is a guess that costs the job 45 minutes to test; that spec instead times
  its first trial, skips the family by name with the measured number when 130 of them cannot
  fit, and prints the guarded count (`CR8_CORPUS_GUARDED_COUNT`) so the record says how many
  it declined. Never a blanket skip, never on a machine that can run the test. Two of the sixteen
  were not time at all but state the slow machine reaches and the fast one does not: a dirty tab
  checkpoints after 2.5 s of quiet, so a reload on Linux met "Restore Previous Tabs?" over the hub
  (`home-library.spec.ts` now waits for the checkpoint and discards it on both machines), and a
  hosted retry's checking screen sits over the still-mounted, `inert` workspace long enough for a
  frozen-animation capture to photograph it (`hosted-access.spec.ts` now waits for the gate to
  release the workspace). The next run (35194179133) left two of that class: a frame is a
  cost on software GL, never a budget — a measurement that counts sixty animation frames spent
  its whole 360 s ceiling there, so observe DOM signals (a `MutationObserver` on the chrome's
  `data-document-state`) and spend frames only on the two that must agree
  (`ux7-feel-finished.editor-canary.spec.ts`); and a *stable* frame is not a *presented* one —
  `canvasArtifact` proves the pixels stopped changing, and a cleared drawing buffer is
  perfectly stable, so a pixel compare after a state change gates on a non-flat centre crop
  first (`expectCanvasPresented` in `hosted-access.spec.ts`). Run 35208424979's traces (read
  from `trace.zip`, not the log) closed the last three of that class with three more idioms: a
  toast's dismiss timer is wall-clock and armed at publish, so on the runner the sample-open
  toast expired 17 s before its lazy chunk ever mounted — a transient you must measure is
  measured on a *warm* repeat of the action, never on the cold open; "Timeout Nms exceeded
  while waiting on the predicate" is Playwright saying NO predicate result ever arrived, i.e.
  the page's main thread was held for the whole ceiling — find the composite the keystroke
  triggers (a Select highlight that *previews* is a full composite) and size a named ceiling for
  it; and a mocked lease dated from the startup claim expires under the document open, so a
  lease that must expire *after* a capture is dated from quiet ground through the product's own
  heartbeat path (`hosted-access.spec.ts`). Key chords are the other Linux
  divergence: `Meta+A` selects all on macOS only; write `ControlOrMeta+A` for anything that
  must select on both.
- Route-mock remote endpoints **before** `page.goto` — controllers pull on mount.
- Locators for parameterized option copy should use the complete accessible
  name (for example, `Subtle, Opacity 75%`) so a nearby option cannot match by
  a shared value fragment.

## 3. The synthetic-input blind-spot catalog

Synthetic events (`element.click()`, window-dispatched keys, jsdom) and self-authored fixtures can
pass while the real product is broken. Check the relevant failure mode with real browser input
and independently specified artifacts:

1. **Pointer-capture swallowing** — `setPointerCapture` on the canvas section eats real clicks on
   overlay buttons inside it; synthetic `.click()` bypasses capture. Any overlay control inside
   the canvas section needs a real-click check (and usually `onPointerDown` `stopPropagation`).
2. **Drop bubble-through** — drop zones inside `#canvas-workspace` double-handle into the tab
   strip without `stopPropagation`. Check *every* new event surface there for bubble-through:
   `pointerdown` **and** `drop`.
3. **Role-boundary key swallowing** — a self-focused overlay that *is* a dialog/listbox must not
   reuse the keymap's `isEditableTarget` as its key guard (the role selector matches the overlay
   itself → all keys die). Use the strict text-entry guard. Synthetic window-dispatch targets
   `document` and never sees this.
4. **Transient-publish identity watchers** — a store publish that is immediately reverted still
   trips document-identity watchers; only a live browser run shows the flash.
5. **Missing keymap boundary on dock-mounted UI** — dock surfaces need the
   `data-automation-workspace-host` boundary or arrow keys fall through to the canvas nudge
   handler (which ignores `defaultPrevented`).
6. **Live-reading proxies + React context** — context propagates by *identity*; a mutable proxy
   registered once keeps reads fresh but freezes consumers. Publish fresh identities via
   `useMemo` on derived state.

7. **Paired transformations can cancel a defect** — an import/export roundtrip can pass when
   both directions reverse the same order. Assert each direction independently against the
   external format or library convention, with distinct overlapping pixels, nested structures
   and clipping adjacency. Inspect an independently authored external file in the browser:
   preserved layer counts and working history do not prove rendered fidelity. An opaque fill
   above all content can hide an otherwise intact imported stack.

Corollary: **the e2e lane is the safety net for these.** Run it even when "not in scope"; read
failure notes as potential product bugs, not spec debt.

- **A pointer press on a freshly opened modal while the batch runner saturates the main thread.** The confirmation's open animation stalls, Playwright reports the surface stable mid-animation, and the dispatched press hit-tests beside the button (jobs-cancel lane, shipped artifact, two measured losses). Answer such confirmations from the keyboard: a key needs no hit test and lands on the focused control once the main thread gets to it (R116 made that path work through the fences).

## 4. Worktree verification

- Never verify a worktree's build through a preview server attached to the **main** checkout —
  it serves the main checkout's chunks, so the worktree's new lazy chunks 404 and the feature
  silently never mounts. Run `npx vite --port <p>` from inside the worktree.
- Worktrees must not share `node_modules` by symlink when any of them runs a dev server
  (shared `.vite/deps` + one re-optimize = a second React instance, app dead at boot). Clone:
  `cp -Rc node_modules <worktree>/` (APFS copy-on-write, ~2 s). This is also in AGENTS.md
  session hygiene.

## Traps proven in the browser by the Canvas Reply program (2026-09-04)

1. **A press onto nothing is silent.** The Agent Run column is taller than the default viewport;
   `locator.boundingBox()` neither scrolls nor complains, so `page.mouse.down()` at that box presses
   empty viewport and the scenario fails on its first assertion with no locator error. Gate every raw
   pointer press on `await locator.hover()` first — it scrolls, waits for the box to settle, and waits
   for the element to be the event target — on quiet ground, before the press.
2. **Playwright cannot background a tab.** `context.newPage()` plus `bringToFront()` opens a separate
   window that occludes nothing (the opener stays `visible`, headed or headless), and the CDP
   visibility emulation command does not exist. Drive the one signal the browser would deliver:
   override `document.hidden` and `document.visibilityState` before dispatching a bubbling
   `visibilitychange`, then `Reflect.deleteProperty` both. Say so in the scenario's doc comment; what
   the test no longer owns is Chromium's contract to fire the event.
3. **A transient sentence cannot be sampled by a retrying matcher.** Install a `MutationObserver` on
   the live region on quiet ground before the press and assert with `expect.poll`; if the product
   should keep the sentence, assert persistence as well.
4. **A `chromium-desktop` run wipes `.artifacts/test-results/agent-run/`.** Read the agent config's
   `error-context.md` files before starting the desktop project, or regenerate them with `-g`.
5. **Blind scenarios fail about half the time on first run.** A lane that may not run Playwright
   hands its scenarios up; the orchestrator budgets a fixer per lane and reads the error context
   before touching code.
6. **A bare `keyboard.press` after a pointer-only gesture is addressed to `document.body`.** A hover
   moves no focus, so `page.keyboard.press('Escape')` after `hover()` reaches no handler and the
   product is right to ignore it (the fan, the Look list and cr1's chip host all keep Escape on their
   own element so they never take it from whatever else owns it). Use `locator.press()` so the key has
   a target, and pin the negative half — an unaddressed key changes nothing.

7. **Anything that grows the phone peek strip shrinks the canvas targets under it.** The strip is
   `fixed` at the bottom band and capped at 45 vh; a reading, a second row of controls or a longer
   sentence can take a 44 px pin target down to 11 px, and the tap then lands on the strip — the
   canvas control blurs and its blur handler reads as "stop looking". Every canvas-side control that
   can sit under the strip (candidate hosts, marks, pins) must consume the one inset the strip
   publishes (0 px with no strip); after adding strip content, assert `document.elementFromPoint`
   at each target's centre at 375 × 812, not just the target's visibility.

## Traps proven in the browser by the Creative Partner program (2026-09-07)

1. **A reload with a dirty tab hides the whole shell from role queries.** When the previous session
   left recovery checkpoints and no document is open, `CanvasView` mounts the **Review Recovery
   Checkpoints** dialog (`RECOVERY_REVIEW_COPY.label`). It is an ordinary `Dialog` — Radix `Portal`
   + `Content` — so everything outside it takes `aria-hidden="true"`, and the Hub's Ask entry
   `[data-hub-open-ask]` (normally `aria-label` `ASK_ENTRY_COPY.open`) resolves to an **empty
   accessible name**. `getByRole` then finds nothing and the failure reads as a missing control
   rather than as an unanswered dialog. Answer it first, through its own controls, the way
   `home-library.spec.ts` and `cp-series-review.agent-run.browser.spec.ts` do: wait for the
   checkpoint before the reload, open the review (at startup, or from the hub's **Review Recovery
   Checkpoints** button when the startup read still saw the previous page holding it), delete with
   **Delete…** (`RECOVERY_SELECTED_DELETE_COPY.openAll`; with nothing checked it reviews every offered
   checkpoint) and close it. Delete, not Restore: restoring reopens the previous
   session's documents, so the scenario no longer starts from the state it set up.

   The dialog used to be titled **Restore Previous Tabs?**. Handlers that still look for that name
   (`if (await restore.isVisible()) …Discard`) match nothing and are silently skipped; most sit
   after `openFreshEditor` in a fresh context, where no checkpoint exists, so they never mattered.
   Until 2026-11-13 two same-page owner-lock probes could also hide a real checkpoint from the
   startup read, so a reload journey could pass without ever meeting the dialog; it now opens.
