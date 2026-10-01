# UX87 — Opacity Comparison Recovery

Read AGENTS.md, PLAN.md, UX86, UX47 and docs/agents/spec-authoring.md first.
Start at clean 0df1553d in the attached agent-engine-ux worktree. Root is the
sole writer; independent GPT-6.1 Sol specialists read source. The owner defers
testing until the end: run no tests, quick/type/lint/docs/source checks,
builds, browsers/servers/smoke, installs or gates. Keep qualified main b2ddd3c1
unchanged and this resumed round local/unqualified.

## Evidence and goal

UX86 retains this comparison finding. AgentCandidateContactSheet conflates
selection-stale with document-changed and sends no-op to generic failure.
The production generator includes opacity 1. The coordinator permits an
equal-current-value preview, consumes its one-use session before applying,
then reports no-op if the target already has that opacity. A second attempt
reports selection-stale even when this sequence changed no document.

AgentCandidateComparisonPanel disables Generate Candidates while a session
exists. The production IntakeRegion's Discard handler discards and clears
the session. Existing failure copy directs generation without first naming
the required Discard Candidate Sheet gesture.

Independent adversarial discovery also finds commit-state-uncertain collapsed
to commit-failed by parameterCandidateCoordinator. The exact executor can
report that after publication without a verified witness; the current generic
no-additional-edit assurance is therefore unsafe for commit-failed. This is
source evidence, not a rendered or runtime reproduction.

Explain these outcomes truthfully and name the existing explicit recovery.
Preserve the exact session, execution and resource behavior.

## Suggested design and constraints

Add sibling agentCandidateContactSheetCopy.ts with a type-only reference to
ParameterCandidateApplyResult and a closed non-applied code-to-copy helper.
Replace only ContactSheet's non-applied status branches with the helper.
Record justified deviations here.

1. no-op explains that the layer already has the selected opacity and no
   additional edit was made. selection-stale says the comparison is no longer
   available, without assigning one cause. document-changed says the document
   no longer matches the comparison, covering changed and missing documents.
2. commit-failed asks the person to check the layer and History before trying
   again, without promising no edit. Preserve the generic refusal prefix for
   target-unavailable/cancelled only: those exact branches precede publication.
   The table must cover the existing closed code union so new codes require
   an explicit copy decision instead of falling into that assurance.
3. Append the optional recovery sentence naming “Discard Candidate Sheet”,
   then “Generate Candidates”. Keep success and standalone-discard copy intact.
4. Preserve controls, names, radio/busy behavior from UX47, state/refs, selected
   indices, onApplied/onDiscard dispatch, finally, parent ownership and URL/
   session cleanup. Add no automatic retry, generation or application.
5. Preserve document/history/Undo, exact revision and generation fences,
   one-use consumption, consent/Stop, provider/recipient, resource accounting,
   fixed limits and lazy residency. Change no coordinator or executor product.
6. Root owns the new copy helper, ContactSheet's refusal rendering, its existing
   fixture, coordinator's existing fixture, CHANGELOG, this spec/index,
   appended PLAN and UX86's retained-finding disposition. Panel, IntakeRegion,
   hook, execution and selection modules
   are inspected seams; the proposal-variant sheet remains unchanged.

## Readers and prepared acceptance

Independent architecture, adversarial and product designs support a bounded
copy repair. A sibling helper preserves the local-status/checkpoint-copy scan
boundary. Migrate the existing selection-stale fixture's document-change
expectation. No control-name, source/SHA or chunk-pin migration is identified.
The sibling stays under the existing Agent Run UI prefix; coordinator product
and routing remain unchanged.

Prepare all six non-applied renderer outcomes in the existing stale case;
require exact selected index, one call, helper-owned factual feedback and zero
onApplied/onDiscard callbacks. Retain the positive applied, held busy/radio,
explicit discard and URL cleanup cases. Add a stateful actual Panel/Sheet
fixture for no-op: Generate stays disabled, no implicit generation/application
occurs, explicit Discard removes the sheet/releases URLs, then a fresh explicit
Generate is available. This composition harness does not mount full Workspace.

Add real coordinator witnesses: a generated current-value candidate returns
no-op with exact document/history preservation and a later selection-stale;
a post-publication thrown witness maps to commit-failed with a real retained
edit/Undo entry, never automatic retry/rollback and a spent session. Restore
the injected store method in finally. All fixtures remain unrun.

```sh
npm test -- src/ui/automation/agentRun/AgentCandidateContactSheet.test.tsx src/automationRuntime/parameterCandidateCoordinator.test.ts
npm run verify:quick
npm run gate
```

At the authorized end, inspect real generation/current-opacity/no-op and
stale/uncertain outcomes, explicit Discard then Generate, busy selection,
keyboard/focus visibility, polite speech, narrow/zoom wrapping and retained
Undo. Use UX42's qualified runtime and one shared gate on the frozen combined
tree, covering verify/build/unit/default and Agent Run browser/census/budgets.
All qualification stays deferred; the prior Agent Run headroom was 0.29 kB
and combined emitted fit is unknown. Increase no budget. Record actual-diff
source reviews, unrun acceptance and staged product/changelog fingerprint.
Commit locally with hooks bypassed under the owner's deferral; UX43–87 remain
local/unqualified.

## Retained work

UX86's repair-action description association remains for fresh bounded review.
Rejected apply promises and remount/lifetime fencing are outside this copy
slice and unchanged. Native recovery and uncertain-outcome speech/behavior
remain unobserved.

Status note (2026-09-30): UX88 selects the retained repair-action description
association for a separate local markup repair and prepared acceptance. UX87's
opacity feedback product is unchanged; rejected promises and lifetime fencing
remain outside that copy slice.

## Implemented outcome and source review

ContactSheet's non-applied branch now uses the sibling helper. Its type-only
union and exhaustive six-code table keep the outcome distinctions explicit;
the current target-unavailable/cancelled assurances stay confined to their
inspected refusals before publication. All messages name optional explicit
Discard then Generate recovery. Success/standalone-discard wording, controls,
busy radios, callbacks, cleanup, coordinator/executor product and authority
remain intact. No design deviation or pin migration is needed. UX86's retained
comparison finding is selected; its project-handoff product is unchanged.

One existing stale case becomes six result rows. A new stateful actual
Panel/Sheet case witnesses disabled Generate before/after no-op, an inert
press, explicit Discard removal, existing two discard calls/two URL releases,
unlock and a fresh explicit Generate callback. The session is mocked; this
does not prove real generation, resource release or discard idempotence.
Two real-coordinator cases prepare exact no-op document/history preservation
with a spent session and post-publication thrown-witness classification with
retained opacity/Undo, one publication, no retry, spent-session refusal,
injected method restoration in finally and explicit Undo. These use the
existing simulated canvas/snapshot runtime. Net eight cases are added in two
existing fixture files; no new test file or implementation-mirror copy test
is introduced. Positive applied, UX47 held busy/radio/discard and
container-query fixtures stay unchanged.

Independent GPT-6.1 Sol architecture, adversarial and product/accessibility
actual-diff source reviews are CLEAR. A product review's documentation
clarification is applied: the sibling uses the UI prefix and imports the
coordinator only as a type; coordinator routing remains unchanged. Each
review reads source only and changes no files. This is source clearance,
not fixture execution or runtime qualification.

All acceptance remains unrun. Native current-value/stale/uncertain outcomes,
real canvas timing and resource release, explicit recovery, keyboard/
focus visibility, polite speech/verbosity, narrow/zoom layout, actual Undo,
typing/source/docs and fixed combined emitted fit remain unverified. Rejected
promises and lifetime fencing remain outside this slice. Qualified primary
main stays b2ddd3c1; UX43–87 remain local/unqualified. No test, check, build,
browser, install or gate ran.

## Local commit receipt

Staged product/changelog binary-diff SHA-256:
6ea51ad5bfa76ab28808d2f666f97921be3ed337f49c6ec8b92681827bb2ff87
(AgentCandidateContactSheet.tsx, agentCandidateContactSheetCopy.ts and
CHANGELOG.md only; prepared fixtures and planning records excluded). This is
bookkeeping, not qualification. Commit with hooks bypassed for this invocation
under the owner's deferral.

## Follow-up disposition (2026-09-30)

UX89 selects rejected application settlement in the coordinator, preserving
this slice's UI and truthful recovery copy. Replacement/remount lifetime
fencing remains outside both slices. UX89 acceptance stays unrun; this is no
qualification update.
