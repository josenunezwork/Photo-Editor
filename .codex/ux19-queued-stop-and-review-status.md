# UX19 — Queued Stop and Review Status

Date: 2026-09-28
Status: in progress
Baseline: `11eabd00bd3b28269bfa71318d0e1d06832a397f`

## Read first

Read `AGENTS.md`, `PLAN.md`, `docs/agents/automation-contracts.md`,
`docs/agents/e2e-discipline.md`, and the deferred findings in the UX18
specification. Falsify the proposed mechanisms against current code before
implementing them; report deviations for the root to record here.

## Evidence and goals

1. `executeAgentLocalToolV1` passes no abort signal to
   `executeAgentLayerAuthoringV1` for add-layer and add-adjustment-layer.
   Its queued execution-gate request therefore waits for the current holder
   after Stop. The callback still checks activity before mutation. Make the
   queued request settle promptly as cancelled while retaining that guard
   and the existing checked publication once execution begins.
2. The settled UX18 phone review screenshot shows “Waiting for you” alongside
   provider-waiting body text while the exact proposal is already actionable.
   The ordinary proposal path pauses and mounts review without replacing
   `provider-turn-requested`; the plan path has the same omission in source.
   Make the live status describe the current review and its available actions.

## Ownership and suggested design

- Engine builder is the sole writer in the attached `agent-engine-ux` checkout
  on `codex/agent-engine-ux`. Own the layer-authoring executor, local dispatcher
  signal forwarding and their covering tests. Root's pending docs stay intact.
  Use the existing execution gate's signal support; prefer the real dispatcher
  test seam over adding a new product injection point solely for testing.
- Intake builder is the sole writer in the reused `agent-intake-clarity`
  checkout on `codex/agent-review-status`, based on the same baseline. Own
  `AgentRunWorkspace.tsx`, its review-status tests and existing copy modules.
  Prefer explicit transient status changes at actual review arrival. Do not
  add receipt rows merely to refresh the live panel: its timeline is capped.
  Root owns the integrated browser assertions after the writers return.
- Root owns specification/index, PLAN, CHANGELOG and manual documentation
  before handoff and after writer return. Other specialists are read-only.
  No shared-checkout writers, concurrent browser runners, or broad formatting.

## Constraints

1. Preserve exact document identity, publication witnesses, command/history
   accounting, undo, consent, Stop revocation and provider binding.
2. Cancellation while queued must not execute the command or publish a result.
   Cancellation after a synchronous checked commit starts must not hide that
   commit or its checked successor. A real gate failure remains a failure.
3. Handle arbitrary abort reasons through signal/activity state, not only a
   DOMException name. Keep the existing behavior when no signal is supplied.
4. Review status must not add timeline noise, spend provider requests, move
   focus, change budgets or become an execution-authority input. Preserve
   meaningful policy events and resumed-run status transitions.
5. Add user-facing text only through copy modules, with tests importing it.
   No layout redesign, new authority, dependency, schema or budget changes.

## Verification and landing

Use Node 24.20.0 from the established project runtime. Engine regressions hold
the shared gate, queue each authoring action, abort and prove cancellation
settles before holder release with the document and history unchanged. Release
the holder in finally even on failure. Cover a successful commit and genuine
failure behavior. Preserve red-on-original evidence for the queued regression.

Mounted review tests cover proposal and plan arrival, the matching live status,
and unchanged receipt behavior. Extend the existing 1280 × 720 and 390 × 720
review browser cases through root-owned serial integration. Preserve exact
request counts, focus, review decisions and undo. Independently review both
final diffs. Each writer runs focused tests and `npm run verify:quick` before
committing. No full suite per lane.

Root records results, integrates serially, freezes the combined tree, runs
`npm install`, one shared `npm run gate`, standalone privacy inspection and a
development boot check. Preserve failures, distinguish fixture and product
defects, and qualify the actual final executable tree. Main remains at the
qualified baseline until this passes. Publication stays local; the continuing
heartbeat remains active until the owner says stop.

## Results

- Engine commit `d13a55cd` forwards the run signal through both layer-authoring
  actions into the shared gate. Cancellation before callback entry settles
  promptly; after callback entry, failures and committed publication keep their
  existing truthful classification. This narrower phase check replaces the
  suggested blanket activity check so Stop cannot mask a real started failure.
- UI commit `b0fd4875` (from `b9459ea9`) sets source-neutral review status at
  admitted plan and proposal arrival. A manual approval advances to Working
  before asynchronous local checks. These transitions add no timeline entries.
- Independent engine and UX reviews report no findings. The broader bounded
  audit found no other dropped signal among Agent execution-gate callers.
- Original engine source failed both queued authoring regressions. Final focused
  engine tests pass 33/33; its quick gate passes 40 files / 962 tests.
- Mounted UI tests pass 151/151; its quick gate passes 79 files / 1,185 tests.
  Policy receipts remain present, and deferred local inspection proves the
  post-approval Working transition and later result supersession.
- Combined responsive proposal cases (1280 × 720 and 390 × 720) plus the local
  plan case pass 3/3. Existing review focus, Start Over departure, request count,
  applied receipt and native history assertions remain intact. Review messages
  are scoped to the live status panel and use the shared copy constants.
- Root reviewed the phone screenshot: the Waiting for you state now says the
  exact proposal is ready and names Approve and Start Over. Layout is unchanged.

Full frozen-tree qualification and local main integration are pending.
