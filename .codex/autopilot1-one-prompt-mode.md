# AUTOPILOT1 — one prompt to an editable result

## Read first

Read `AGENTS.md`, `PLAN.md`, `docs/agents/spec-authoring.md`,
`docs/agents/automation-contracts.md`, and `docs/agents/e2e-discipline.md`.
Preserve the completed UI rounds recorded in `ux-20260912-editor-experience.md`
and `ux2-20260912-workflow-clarity.md`.

## Request and baseline

On 2026-09-12 the owner requested broad parallel work on the AI experience:
an optional highly autonomous mode, comparable in interaction to permission-bypass
modes in coding harnesses, that accepts an ambiguous or direct initial task and
delivers an output without asking routine follow-up questions.

The checkout starts clean on `main` at `9e7bffb0`, matching the verified
`origin/main` push from the preceding turn. Existing performance worktrees remain
outside this task. Prior unit and browser results establish the baseline only;
new implementation requires its own verification. The preceding instruction to
skip tests applied to that completed push, not this new feature.

The existing Ask `Finish for Me` mode delegates some decisions but keeps its
narrow compiler, permission decisions and final Keep step. Native Agent Run has a
broader configured-model/tool loop but requires explicit goal parameters and
repeated proposal/preview review. Renaming either surface would not meet this
request. The implementation must establish a real, distinct initial-submit grant
and a visible end-to-end workflow.

## Product outcome

An explicit Autopilot entry offers one prompt, a concise account of what Run
authorizes, and an immediate path to work. Within that task the model chooses
reasonable creative defaults, uses supported typed tools, inspects results and
continues without routine approval or clarification dialogs. The user sees
progress and Stop, then the resulting editable document and a truthful account of
what was completed, partial or unsupported. A final Keep click is not required
to obtain the output.

The normal Ask and reviewed Agent Run modes retain their existing behavior.
Configured model routes provide broad language understanding; deterministic local
support must be labelled accurately. Missing setup is shown before starting,
without silently selecting a different provider or pretending a mock understands
arbitrary tasks.

## Authority and design constraints

1. Treat the initial submit in the explicitly selected mode as the task's bounded
   authorization. This is a requested consent-model change and requires its own
   scheduled ADR before implementation, with a closed grammar, invariant proof
   and receipt. The final architecture and ADR assignment are recorded below.
2. Preserve the original or establish an equally concrete reversible output
   boundary. Proposals carry exact current document, revision and resource
   evidence. Auto execution does not mean calling generic commands with a blanket
   `confirmed: true` or accepting model-supplied authority.
3. Permit reasonable model-authored parameters only through the new mode's
   validated task grant. Ordinary explicit-goal and consent tests remain intact;
   add independent refusal tests for forged, stale, replayed or widened grants.
4. Keep source/provider identity and outbound context bounded by initial consent,
   with fixed request, mutation, time and resource budgets. Stop aborts underlying
   work and invalidates all future dispatch and publication, including late results.
5. The initial task does not grant account changes, credential discovery,
   arbitrary file access, cloud publication, spending beyond its declared model
   budget, or unrelated external actions. Delivering an editable local output
   does not require those capabilities.
6. Completion follows observed output and checks. Unsupported tasks, partial work,
   exhausted budgets and uncertain outcomes are distinct terminal results, never
   disguised as success or forced into a request for another permission click.
7. Reuse the existing typed model/tool loop and canvas executors where practical.
   Keep optional code on demand, preserve algorithm fidelity and existing runtime dependency
   versions, and do not raise bundle budgets. The existing Node 24 non-Agent
   aggregate failure (351.52/351.00 kB) remains a separately attributed baseline.

## Coordination

Twelve independent read-only agents map public Ask, orchestration, providers,
authority/ADR scheduling, tool capabilities, output isolation, UX, intent,
tests, adversarial boundaries, bundle residency and progress/recovery. Root
reconciles competing proposals before assigning implementation.

Each writer receives explicit file ownership in a separate worktree with cloned
dependencies. Root alone owns this spec, its index, PLAN and serial integration.
Builders report exact changes, tests and remaining limitations; reviewers validate
the behavior and negative paths before integration. At most two spawned levels
are allowed. No agent creates new user-owned tasks or publishes work.

## Architecture and ADR schedule

The selected runtime is the existing `AgentRunWorkspace` model/tool loop. Creative
Partner remains a distinct finite draft workflow. No loop extraction or second
executor is planned. A native editable copy becomes the active output tab before
the run starts; existing exact active-document fences remain in force. A
long-lived strict isolation token would require changing every native executor,
so it is not claimed here. A foreign edit, document switch or replacement ends
the grant. The copy-creation transaction itself retains transition, rollback and
uncertainty protection and duplicates GPU resources without an 8-bit round trip.

The program's allocation schedule is established here on 2026-09-12. Root
reconciled the ADR registry through NS1's assigned 0086, the AX and Canvas Reply
reservations, CP-A through CP-F's 0080–0085 assignments, declined gaps, and current
sibling ownership. No competing 0087 assignment was found. The owner's request
accepts the new product consent model; each actual product run still requires
its explicit initial submit. This schedule, not a directory's next filename,
assigns the number.

| Symbol | Assigned ADR | Decision | Must precede |
| --- | --- | --- | --- |
| AP-A | 0087 | Autopilot task grants, model-authored choices and automatic editable-copy output | All Autopilot authority implementation |

Implementation packages use these non-overlapping owners:

1. Trust/policy: `agentAutopilotTaskGrant` and tests; local execution-policy proof
   integration. Model JSON never carries a live grant.
2. Output: new native copy helper/hook, its Canvas action, and copy/resource
   tests. Clone publication completes before ordinary Agent Run execution.
3. Protocol/provider: optional `interactionMode: 'autopilot'` teaching field and
   model instructions. Absence preserves reviewed semantics; this field carries
   no execution authority. Existing transports carry the parsed request.
4. Run integration: sole ownership of `AgentRunWorkspace` and its focused tests;
   explicit start, source lock, proposal proofs, automatic fresh visual checks,
   Stop revocation, bounded settlement and compact presentation composition.
5. Presentation: new compact intake/progress/result components and copy, plus
   discoverable shell entry. The run owner alone wires these into its closure.
6. Browser verification and documentation follow the integrated contracts.

The fixed V1 allowance is 24 turns, at most two provider requests per turn,
8 mutation attempts, 12 visual observations and 6 minutes from initial submission,
including output preparation.
These are independent ceilings within the existing wire caps. Failed attempts
remain spent; the mode grants no mutation-attempt refunds. Revert of the last
same-run change is an allowed checked tool and spends an attempt. A terminal
local preview does not grant another provider request. Provider source changes
terminate rather than silently falling back.

## Acceptance

- Public UI tests begin with one initial task, then observe a result without
  clicking proposal approval, review continuation or Keep. Include varied direct
  and ambiguous goals and a genuine unsupported task; mocked transport proves
  orchestration, not general model quality.
- Assert actual document/layer/pixel/history results and preservation of the
  source. Exercise Stop during planning and execution, stale documents, repeated
  submissions, invalid responses, missing provider, request budgets and partial
  outcomes. Include adversarial mode/authority forgery controls.
- Browser inspection covers desktop and narrow layouts, keyboard/focus,
  understandable progress and terminal states. New browser files must collect in
  the intended config; no source edits or concurrent default/Agent suites.
- Run focused lane checks, then Node 24 `npm run verify`, the complete unit
  corpus, default and Agent Run Playwright sequentially with two workers, and
  applicable built-artifact/privacy and bundle comparisons. Record unrun live
  provider and native-accessibility evidence separately.
- Update maintained manuals and Unreleased changelog. Finish with a clean local
  commit and evidence-backed handoff. A new push or deployment is not requested.

## Final integration and qualification

The native task loop, one-use output receipt, checked successor grant, counted
provider adapters, counts-only terminal history, and compact Autopilot UI are
integrated on local `main`. Stop also covers native output preparation, and a
shared presentation lease survives workspace unmount/remount until old resource
work finishes. Late publication can correct only that epoch's factual retained
output and uncertainty; it cannot resume a revoked task.

The final UX pass retains unsuccessful prompts for Edit Request, exposes View
Output through the existing shell close path, and gives missing-model users an
explicit configuration route. Exact model/recipient facts remain visible before
submission; internal transport identifiers use human-readable labels.

### Build-only adjustment

The initial integrated esbuild artifact at `f295d402` measured 656.87/642.00 kB
for the Agent family, 1126.27/1126.00 kB install-precache and 351.66/351.00 kB
non-Agent on Node 24. The new feature cannot fit by relocating its exclusive
code into the install graph. Provider declaration admission was split into a
small test-locked contract, and browser-only provider loading is eliminated by
a literal build-mode branch in standalone output.

A measured safe Terser experiment recovered 18,569 gzip bytes in the main Agent
chunk alone. The bounded build adjustment adds exact dev dependency Terser
5.44.0, uses Vite's supported minifier option with two safe compression passes,
and limits minifier concurrency to two workers. It changes no existing runtime
dependency, model protocol, shader, byte budget, optional-family classification,
unsafe optimization setting, or property spelling. Vite retains responsibility
for ES-module options and hidden source maps. This is an explicit exception to
the initial intent to avoid dependency changes: it removes actual download cost
rather than widening a gate or removing capability. Rollback is the atomic
config/dev-dependency/lockfile change; there is no user-data migration.

### Verification evidence

The final executable snapshot is `99a2d3a0`. All commands use Node 24.20.0.
Evidence is retained under `/private/tmp/photo-autopilot-evidence-20260912/`
unless a different path is named. Documentation closeout follows that executable
snapshot and does not change runtime code.

| Check | Observed outcome | Revision and retained log |
| --- | --- | --- |
| Complete serial unit corpus | 1,425 files passed; 17,839 tests passed, 32 skipped; 488.15 s | `f295d402`; `full-unit-f295d402.log` |
| Corrected chunk policy and provider unit checks | 98 tests passed | Integrated into `25d8d539`; `final-chunk-provider-unit.log` |
| Final modal frame, workspace shell and responsive Ask frame unit checks | 45 tests passed across 3 files | `99a2d3a0`; `final-focus-unit-99a2d3a0.log` and `final-ask-frame-unit-99a2d3a0.log` |
| `npm run verify` | Passed all type, lint, documentation, UI, automation, hosted-readiness and production-build stages | `99a2d3a0`; `final-verify-99a2d3a0.log` |
| Cold first Agent Run open | 1 browser case passed; 9.2 s | `99a2d3a0`; `cold-focus-99a2d3a0.log` |
| Complete default browser corpus, 2 workers | 150 passed; 4.7 min | `99a2d3a0`; `full-default-e2e-99a2d3a0.log` |
| Complete Agent browser corpus, 2 workers | 253 passed; 10.5 min, including all 18 Autopilot cases | `99a2d3a0`; `full-agent-e2e-99a2d3a0.log` |
| Shipped standalone artifact browser corpus, 1 worker | 21 passed; 3.5 min | `99a2d3a0`; `final99a2-shipped-browser.log` |
| Agentic artifact browser corpus, 1 worker | 24 passed; 1.8 min | `99a2d3a0`; `final99a2-agentic-browser.log` |
| Standalone privacy, byte, shape, WASM and precache gates | Passed | `99a2d3a0`; `final99a2-shipped-privacy.log`, `final99a2-shipped-bundle.log` and `final99a2-shipped-staticgraph.json` |
| Agentic privacy, byte, shape, WASM and precache gates | Passed | `99a2d3a0`; `final99a2-agentic-privacy.log`, `final99a2-agentic-bundle.log` and `final99a2-agentic-staticgraph.json` |

The complete unit corpus ran on the integrated native loop before the final
provider-loading, settlement, responsive and focus corrections. Affected suites
were checked after those changes; the full-corpus count is not presented as a
fresh run at the final snapshot. The final browser corpus is a separate gate.

The native GPU copy oracle passed in native Chromium at verifier commit
`2229d02b`, using exact readback of RGBA16F pixels, low alpha, negative and
above-one linear values, RGBA8 masks, independent selection buffers, distinct
resources and cleanup after an injected partial allocation failure. Its evidence
is `/private/tmp/autopilot-gpu-verifier-20260912.log`; this is scoped copy proof,
not a separate qualification of the renderer's RGBA8 fallback.

At the final snapshot the unchanged build-mode gzip budgets measure:

| Bucket | Standalone actual / limit kB | Agentic actual / limit kB |
| --- | ---: | ---: |
| Entry | 202.42 / 340.00 | 202.43 / 340.00 |
| Boot | 522.45 / 700.00 | 522.48 / 700.00 |
| Install precache | 1093.71 / 1126.00 | 1093.87 / 1126.00 |
| Agent on demand | 628.75 / 642.00 | 663.06 / 668.00 |
| Non-Agent on demand | 346.03 / 351.00 | 349.84 / 357.00 |

All 113 emitted maps parse and omit embedded source contents. The standalone
artifact contains no `agentProviderTurn.ts` source entry. All 93 precache entries
and 566 reachable static edges remain within their allowed residency; there are
no precache-to-optional-family edges. The preserved artifact is
`final99a2-standalone-dist/`.

The agentic artifact has the same valid-map and precache counts and contains
`agentProviderTurn.ts` exactly once within its optional Agent family. Its copied
artifact is `final99a2-agentic-dist/`. The privacy inspector used the explicit
`dist-agentic` environment path. Since the official byte checker reads `dist`,
the isolated verifier temporarily swapped the built agentic artifact into that
path under an EXIT restore trap and ran the checker with agentic mode enabled;
the original paths were restored afterward.

The standalone and default browser commands initially overlapped because root
scheduled the isolated production lane too early. Both passed with no retries;
this is recorded as a scheduling deviation, not quiet-host timing evidence.
Subsequent browser commands are serialized.

### Corrections found during integration

The initial complete browser run at `59164e82` recorded 149/150 default cases
and 250/252 Agent cases. The additional Autopilot header row exposed an Ask
overflow window at 801 px height, and cold loading could strand automatic focus
on a temporary shell button. The shared compaction threshold now includes 820 px;
the modal frame promotes only an untouched automatic fallback when the prompt
arrives. Deliberate keyboard or pointer focus remains authoritative.

The third failure was a series fixture that checked Keep visibility before its
peek presentation had settled and skipped the action. It now awaits the actual
peek state and performs the same Keep action before checking the unchanged
series assertions. The complete six-case rollout file passed at `25d8d539`.
Original failing logs are retained alongside the corrected runs.

The 18-case Autopilot acceptance file passed at `25d8d539`, including real
native document changes and source pixel/model/history preservation behind
mocked provider responses. It covers direct and ambiguous tasks, no-source
creation, Stop during copy and provider work, malformed/unsupported requests,
unknown dispatch accounting, fixed limits, consecutive tasks, narrow keyboard
use and View Output. Late copy recovery remains uncertain after Stop; a model
finish arriving after the absolute deadline cannot report success merely
because its microtask ran before the overdue timer callback.

Final image review at 1440×1000 and 390×844 found no clipping or overlapping
controls in intake, terminal result or View Output. The five captures are in
`ui-final/autopilot-99a2d3a0/`; the desktop intake capture includes the brief
disabled-button readiness frame before the test waits for Make It. Static image
review is separate from the browser's real keyboard and focus assertions. The
shared Ask geometry canary also passed its short-height, narrow and 200% browser
zoom layouts; those captures are retained in `ui-final/default-99a2d3a0/`.

### Qualification limits

These results establish the supported one-prompt workflow and its failure
boundaries. They do not establish broad live-model understanding or aesthetic
quality: provider responses in the browser cases are mocked, and no billed live
provider call was made. Native VoiceOver/OS IME, deployed hosted-provider service
behavior and a fresh full coverage-floor run are not part of this closeout.
The native copy oracle's RGBA16F proof does not newly qualify the renderer's
RGBA8 fallback. No `verify:full`, release or deployment claim is made.

## Outcome

The scoped implementation and planned qualification are complete. Autopilot is
available through the public Ask exit and reviewed Agent Run header, accepts one
initial task, and leaves an unsaved editable output without intermediate review
or Keep. Supported edits and checks use the existing native executor under the
new task grant; terminal results and retained partial work remain factual.

Final executable code is `99a2d3a0`; the subsequent documentation closeout records
the results above. The original source remains preserved, ordinary Ask/reviewed
flows retain their own consent behavior, and no push or deployment was performed.
