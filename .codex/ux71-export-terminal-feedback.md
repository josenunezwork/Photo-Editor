# UX71 — Export Terminal Feedback

Read AGENTS.md, PLAN.md and UX70 first. Start from clean local 055e2bad
in the attached agent-engine-ux worktree. Root is the sole writer; independent
GPT-6.1 Sol source specialists are read-only. The owner says not to test until
the end. Defer all tests, quick/type/lint/docs checks, builds, browsers,
servers, smoke, installs and gates. Keep qualified published main b2ddd3c1
unchanged. This is a local, unqualified candidate.

## Source evidence and goal

AgentExportRequestCard.download distinguishes download-requested from
uncertainty in its local status, then always resolves approved. The sole
production caller, AgentRunIntakeRegion, removes the card and publishes the
stronger export-download-requested checkpoint acknowledgment. An actual
failed/refused browser port or stale final review fence yields export-uncertain
through requestApprovedAgentExportDownload, so the parent can claim a browser
handoff that the coordinator did not confirm.

The native export path requires approval of encoding and a separate browser
download gesture. Rejecting after encoding releases prepared artifacts, but
the parent's export-request-removed acknowledgment says nothing was prepared.
That statement is false for the second-stage rejection.

Publish terminal feedback that preserves confirmed versus uncertain handoff,
and describe rejection truthfully before or after encoding. Retire settled
feedback from a card whose prepared identity was cleared by its existing
effect cleanup. Do not change admitted output work or execution authority.

## Suggested design and constraints

Add download-uncertain to the card's existing presentation outcome union.
Resolve approved only for exact download-requested; otherwise resolve
download-uncertain. Add the corresponding checkpoint copy key and explicit
parent mapping. Keep unavailable for existing pre-download encoding failures.
Give rejection a stage-neutral acknowledgment that no download was requested
and the document was not changed. Record justified deviations here.

Before any post-download-await ref, state or parent-callback publication,
require mountedRef.current and preparedRef.current equal to the captured
prepared object. Existing cleanup clears this ref on request/runId/runtime
replacement and unmount. A mounted-only guard is insufficient after the next
effect restores mountedRef. The coordinator's finally already owns settled
artifact release; add no release or retry to the guarded return.

1. Preserve both human presses, exact previews, declaration/grant/fence checks,
   provider boundaries, browser destination disclaimer, receipts and fixed
   budgets. No download begins because of a status or callback change.
2. Preserve coordinator and canvas ports, admitted I/O, final release,
   rejection cleanup, encoding outcomes and document/Undo data.
3. Preserve the existing card-removal policy and checkpoint status channel.
   New prose belongs in the existing copy table. Do not introduce a new
   live region, modal, automatic retry or external authority.
4. Review identity retires feedback at the existing passive-effect boundary.
   Replacement returns the card to local preview and encoding review. It does
   not cancel admitted browser work or prove synchronous Stop retirement.
5. Prepare meaningful acceptance through native gestures, the real coordinator
   and held/failing canvas ports. Keep source review and unrun fixtures
   separate from executed qualification.

## Implementation deviation

Actual adversarial source review rejected the initial guard-only candidate.
Cleanup clears preparedRef while prepared React state retains the old review.
The replacement preview then enables an old Download button; its guarded
settlement leaves busy stuck. Reset existing pending/prepared/busy/status at
effect setup, and mirror the exact pending review in one ref so an older
encoding cannot repopulate the replacement. Release artifacts returned by a
retired encoding through its captured runtime. Check current review identity
before both gestures and after their awaits. Reuse the existing preparing
sentence through one copy constant. Coordinator, authority and effect
dependencies remain unchanged. Architecture and adversarial design review
support this correction; actual-diff clearance remains required.

## Ownership and readers

Root owns workspace/AgentExportRequestCard.tsx, its sole host in
run/AgentRunIntakeRegion.tsx, the CheckpointStatusCodeV1/table entries in
workspace/copy.ts, relevant existing card/intake acceptance fixtures,
CHANGELOG.md, this spec/index, UX70's follow-up note and appended PLAN entry.
No other writer or source move is authorized. These product components are
outside ADR 0068's seven large files; Workspace is source evidence only.

The card has one production callback consumer. Existing checkpoint policy
discovers literal table accesses; retain its scan scope. Its requested-download
disclaimer expectation stays unchanged. Refresh reader and callback-union
inventory before committing; do not weaken export authority or copy guards.

## Deferred acceptance and report

Prepare but do not run cases for exact success and real coordinator
uncertainty after port refusal, exception or stale final fence. Through the
mounted parent witness card removal, the correct retained parent acknowledgment,
one download call, handle release, no automatic retry and unchanged document.
Reject both before and after encoding; the latter must release the exact
prepared handle and publish no claim that nothing was prepared.

Hold a prior download through unmount and effect-driven run/runtime/request
replacement. Old settlement must resolve no newer request or overwrite its
status; coordinator cleanup remains factual and independent. For each
request/run/runtime replacement, prove fresh encoding review and a successful
new native approval/download. Hold an old encoding through replacement,
await its actual prepared verdict, and prove its exact release while the new
review and acknowledgment remain intact. Use distinct artifact handles for
overlapping encodings. Keep existing release/rejection acceptance intact.
These fixtures do not qualify native browser I/O or synchronous cancellation.

At the authorized end run focused card/intake/coordinator and copy-policy
acceptance, inspect native browser handoff, announcements and focus, then
npm run verify:quick and one npm run gate on the combined frozen tree under
the qualified runtime with fixed limits. UX42 had only 0.29 kB gzip Agent Run
headroom; current emitted fit is unknown.

Record actual-diff source reviews, prepared/unrun cases, changed files and
staged product/changelog fingerprint. Source clearance supplies no typing,
native, resource execution or emitted qualification. Local commits bypass
hooks under the owner's deferral; qualified main stays unchanged until the
authorized combined end gate passes.

## Retained source discoveries

The following findings were left for follow-up when UX71 was recorded:

- StepExplanationCard's attribution uses text-muted under hover:bg-hover.
  Existing proseAdmission records that dark pair at 3.91:1 and secondary at
  5.11:1; IntakeDisclosure already uses secondary for the same supporting-text
  situation. The proposal caller is AgentRunDecisionRegion. A later single
  token substitution needs no class-mirroring fixture.
  Selected by UX72; its local source candidate remains unqualified.
- PlanReviewCard's unserved-clause list lacks anywhere wrapping for admitted
  exact long unbroken remainder text. Local planner grammar retains original
  clauses and the production decision host passes them through. UX51 repaired
  the separate receipt notice. A later change can use the existing wrap rule
  on this list without changing any character or decision.
  Selected by UX72; its local source candidate remains unqualified.
- The Keyboard Shortcuts opener lives inside a lazy dialog mounted only once
  shortcutsOpen is true. A later slice can move the existing opener to the
  always-mounted AuxiliaryRegions host and retain the lazy dialog condition.
  Selected by UX73; its local source candidate remains unqualified.
- RunReceiptTail retains its away-seen turn across new runs whose turn count
  restarts. A later design must bind the watermark to actual run identity,
  preserve same-run recomputation/continuation and leave receipt actions alone.
  Selected by UX74; its local source candidate remains unqualified.

These are source findings, not native results or emitted-fit evidence. A
fresh design/reader review is required before implementing any of them.

## Local implementation and source review

The corrected candidate separates confirmed and uncertain terminal outcomes
in the card and its sole Intake host. Rejection acknowledges no download
request without denying completed encoding. The existing effect restores
local preparation on request/run/runtime replacement. One exact pending ref
guards approval admission and settlement; a retired prepared result releases
through the original runtime. Prepared identity guards Download admission
before busy changes and guards its post-await publication. No coordinator,
canvas, Workspace, declaration/final fence, effect dependency, automatic
retry, resource budget or execution authority changed.

AgentRunIntakeRegion.test.tsx prepares sixteen parameterized cases with the
real Card/coordinator and typed controlled canvas ports: four terminal
outcomes, two rejection stages, four held download retirements, three fresh
prepared replacements and three held encoding replacements. Terminal cases
remove the card through its actual parent callback and witness retained
parent feedback. Replacement cases require fresh enabled encoding approval
and absence of old Download. Held encoding cases prepare B before A settles,
await A's actual prepared verdict, assert its exact originating release and
preserve B's distinct artifact before successfully downloading B. Inventories,
exact call counts, unchanged documents and finally-released fixture gates
provide positive witnesses. These cases are prepared and unrun.

Existing checkpoint policy acceptance retains the confirmed browser/disk
disclaimer, adds uncertainty semantics and prepares one rejection-copy case.
Its scan scope is unchanged; its explanatory comment now accurately names
the extracted preparing constant and later inline local phases. The callback
and checkpoint reader inventory has no additional migration seat.

Independent GPT-6.1 Sol architecture, product and adversarial actual-diff
source reviews are CLEAR for the corrected candidate. Those reviews supersede
the revoked guard-only clearances and confirm the repaired lock, exact review
ownership, originating release, prepared acceptance and accurate records.
They supply source clearance only.

No tests, quick/type/lint/docs checks, builds, browsers, servers, smoke,
installs or gates ran. Native focus when replacement changes a focused
Download into disabled Approve, Enter/Space, speech timing, browser I/O and
persistence, actual canvas resource/URL cleanup, StrictMode/scheduling,
typing, guards and fixed combined emitted fit remain unverified. The parent
fixture does not reproduce the Stream's native announcement channel.
Retirement remains bounded by existing passive-effect cleanup and does not
prove synchronous Stop cancellation. UX43–71 stay local and unqualified;
qualified published main remains b2ddd3c1. Local commit hooks are bypassed
under the owner's explicit testing deferral.

Product and changelog staged diff SHA-256:
450e083ce5e84f95673e5d5a172599e7ffc6a62175c5eeaa66c92039248f6407.
