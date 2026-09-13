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
   Keep optional code on demand, preserve algorithm fidelity and dependency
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

Discovery is in progress. No authority implementation has started. Root will
record the selected runtime, initial grant, output boundary, assigned ADR and
non-overlapping implementation packages here before dispatching writers.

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

## Outcome

Discovery and design selection are in progress.
