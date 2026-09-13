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
8 mutation attempts, 12 visual observations and 6 minutes of active runtime.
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

Final build-mode, browser, privacy and byte evidence is recorded below once
qualification completes.

## Outcome

Implementation is integrated; final artifact and browser qualification is in progress.
