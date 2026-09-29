# UX20 — Agent Review Guidance and Read Outcomes

Date: 2026-09-28
Status: in progress
Baseline: `ece674bd3886395f2dfa5c2c8184dde2998c3222`

## Read first

Read `AGENTS.md`, `PLAN.md`, `docs/agents/e2e-discipline.md`, and the UX19
next-follow-up. Recheck the confirmed mismatch against the real controls and
record deviations here before widening the accepted scope.

## Evidence and accepted scope

Both settled UX19 review screenshots show the proposal navigation hint naming
“revise” while the real action is Start Over. Its parent region is headed Decide,
while both plan and proposal hints call it the Decision region. The proposal
Start Over branch invalidates the current segment and returns to idle, so the
hint must not imply that both choices continue the current turn.

Use the rendered names in concise guidance beneath the existing review navigation
button. Put pending-plan and pending-proposal sentences in the existing
`agentRunStreamCopy` module. Keep source and recipient disclosure at its current
review/consent surfaces. No new action, route, layout or authority is added.

## Ownership

Root writes this specification, index and PLAN before handing the attached
`agent-engine-ux` checkout to one builder. The builder owns
`run/AgentRunStreamPresentation.tsx`, `run/agentRunStreamCopy.ts`, and bounded
existing mounted tests proving review navigation for local and provider sources.
Other agents remain read-only. Root resumes ownership after the builder's commit
and owns browser assertions, CHANGELOG/manual updates, integration and evidence.
No concurrent writers or browser suites. The second attached checkout is idle.

After the UI writer releases the checkout, root records the following engine
addendum and hands the same checkout serially to the engine builder. That writer
owns only `local/agentLocalToolExecution.ts` and its co-located test. Root's
pending documentation and browser assertions remain untouched. No overlapping
writers are active.

## Constraints

- Preserve pending review precedence, renderer-recovery suppression, default
  guidance, primary button semantics and its accessible description id.
- Navigation moves focus without approving, rejecting, changing the document,
  consuming another request, or granting consent.
- Start Over retains its existing revocation and return-to-intake behavior.
- Preserve Stop, undo, provider binding, resource accounting and bundle limits.
- User-facing sentences live in copy modules; tests import them. No new
  dependencies, schema, authority, shared-state changes or broad string sweep.

## Verification

Reuse meaningful mounted local/provider review tests to assert matching guidance,
visible actions and focus-only navigation with execution/request counts unchanged.
Avoid tests that only repeat a copy constant. Extend the existing responsive
1280 × 720 and 390 × 720 review browser cases to check the same guidance and
navigation before retaining their real Start Over, focus, approval and receipt
checks. Keep the plan case's review/approval semantics.

Use pinned Node 24.20.0. The writer runs focused tests and `npm run verify:quick`
before committing; save logs with exact commands and counts. Independent UX
review checks the final diff. Root integrates serially, freezes the tree, runs
`npm install`, the one shared `npm run gate`, standalone privacy inspection,
and a dev boot check. Record failures honestly and retain evidence. Land only
locally after qualification; the continuing heartbeat stays active.

## Engine addendum: read-only inspection results

Two independent readers confirmed that fulfilled image/rect inspection drift
currently enters the mutation-oriented `classifyFailure`: revision +1 becomes
partial mutation attention. The workspace's immutable-successor guard normally
clears such a changed document before mutation accounting, so this is a
confirmed dispatcher contract defect, not proof of a visible false mutation in
that common case.

A rejected injected inspection also passes arbitrary error text to that
classifier. A mutation-like message such as `commit-state-uncertain` becomes an
uncertain mutation even with the original document unchanged or Stop active.
That result bypasses the normal stopped-read return and can enter the existing
mutation recovery path. Canvas normally catches read failures to null; the
injected seam still needs a closed, read-specific result contract.

Add a local inspection catch and read-specific classification for inspect_image
and inspect_rect. Order: aborted/inactive => cancelled; exact document/revision
or returned status drift => stale; status access failure => existing
status-unavailable; current read rejection => existing image-inspection-unavailable.
Never use renderer error text as a mutation outcome. Leave the generic mutation
classifier unchanged, preserving committed/uncertain/attention behavior for
actual edits. No Canvas signal propagation or new schema is included.

Parameterize deferred read regressions across both inspection tools: fulfilled
and rejected immutable drift, Stop plus drift, rejected mutation-like message
with and without Stop, and status failure. Retain successful and null readings,
same-revision object replacement, and real mutation-without-witness attention.
Show the regression fails on original product source, save the evidence, then
run the focused tests and the per-commit quick gate. A separate UI accounting
test is optional; the changed contract is proved at the actual dispatcher seam.

## Results

UI commit `33905281` provides the two copy constants and removes the now-unused
provider-short-label prop through its presentation call chain. Defaults and
recovery suppression remain intact. Independent UX review is clean. Focused
mounted tests pass 140/140; the final quick gate passes 19 files / 345 tests.
The initial quick failure was one obsolete prop in a test fixture; the fixture
was corrected and the failure log retained. The three responsive proposal/local-plan browser cases pass, including exact
shared copy, focus-only navigation, unchanged requests and editor history,
Start Over departure, and final applied receipts.

Engine commit `d830a3e9` isolates image/rect read outcomes. Sixteen regressions
fail on original source; its 44 focused cases and 436 quick-gate tests pass.
Final review caught a captured-revision check weakened by comparing the live
object's revision with itself. Root restored the captured revision argument;
four fulfilled/rejected same-object drift cases fail on the intermediate commit
and pass with the correction. Final engine coverage is 48/48 and its quick gate
passes 25 files / 440 tests. The generic mutation classifier is unchanged.
Normal immutable document replacement is already caught by the workspace before
mutation accounting; this pass does not claim a visible false mutation for that
common case. Rejected inspection errors now stay in the read-only result path.

Final independent engine review reports no remaining findings at `2b6f690e`.
The UI browser assertions have independent verifier review. The primary-action
screenshots after navigation show the expected focused proposal; separate
pre-navigation guidance screenshots are captured by the final suite.

The combined frozen-tree landing gate is pending.
