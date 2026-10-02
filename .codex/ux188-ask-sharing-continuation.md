# UX188 — Ask Sharing Continuation

Read first: AGENTS.md, PLAN.md, docs/agents/spec-authoring.md and
.codex/cp1-ask-experience.md (the sharing and paused/stopped action contract).
Date: 2026-10-01. Engine baseline 970829dcdfe963f257f815f1bd7b32fe161f3e50;
qualified main b2ddd3c1 stays fixed. Owner defers executable acceptance and new
test material until the end of this resumed round.

## Evidence and goal

AskExperience:165 renders upper Continue whenever runtime availability enables it.
assignmentLifecycle:66 enables it for a permission decision. Native Use a Model
submission reaches assignmentCoordinator.sharingBoundary:270, which creates that
decision and prepares Review Model Sharing. Initial Continue refuses without an
allowance (coordinator:1095); revised coverage refuses while review is pending
(providerCoverage:72). Exact Send Reviewed Request validates approval and invokes
continueReviewed (creativePartnerProviderHost:95), then internal Continue
(creativePartnerCanvasHost:419). CP1 declares Send Reviewed Request/Cancel here.
This is source-backed native reachability, not observed browser timing.

Goal: Ask presents the exact sharing approval path while retaining ordinary paused
and stopped continuation.

## Ownership and suggested contract

Root owns only src/ui/automation/agentRun/creative/partner/AskExperience.tsx in
engine. UX189 owns Workspace in engine sequentially; UX190 owns Jobs in isolated
checkout from the final indexed engine receipt. Final indexed architecture,
adversarial/readers and matching UX GOs precede source; actual independent source
review precedes coherent local commits and serial integration.

1. Add only `view.decision?.kind !== 'permission'` to the existing upper Continue
   render predicate. Preserve the callback, label, classes and position.
2. Keep runtime availability and approved automatic continuation unchanged. Preserve
   Send Reviewed Request/Cancel/Stop, exact consent, provider recipients, all refusal
   gates, partial decisions, ordinary paused/stopped Continue and retained drafts.
3. No new state, hook, import, copy, control, focus transfer or speech channel. No
   authority, data/Undo, resource/accounting/fixed-limit or persistence change.
4. No tests/readers/scripts/config/package edits, cases/assertions/fixtures, checks,
   scanners/diff-check/type/lint/docs/build/browser/server/install/gate execution.
   A falsified premise or mandatory migration stops implementation; dated DEVIATION
   and renewed independent review precede corrective reliance.

Suggested design may vary only with recorded evidence. Cost: one Boolean operand
in one JSX line; emitted cost unmeasured. No mandatory reader migration identified:
existing stopped/partial Continue readers retain their routes because Stop clears
permission decisions. No data migration/backfill. Rollback restores the predicate.

## Deferred acceptance and report

Unwritten/unrun: initial and revised sharing, preparation/refused approval, exact
Send continuation, Cancel/Stop then ordinary Continue and renewed sharing, local
partial drafts, keyboard order/focus/speech/responsive fit. Typing/build and shared
qualification remain deferred. Owner-authorized frozen end gate includes typecheck,
build, vitest, both Playwright suites, automation:check, automation:artifacts:check,
docs:check and current AGENTS requirements.

Report complete diff, indexed/actual independent dispositions, cost/deviations/
mandatory migration, local source commit and remaining witnesses. Source clearance
does not imply native/runtime/typing/fit/landing qualification or main publication.

## Final indexed design review

Indexed 77a0fff1 receives adversarial/readers and matching UX GO. Architecture
finds one prerequisite naming error before source reliance: UX16 is the earlier
intake contract; CP1 is the exact Ask sharing contract. Root corrects only the
header in ceb47adf; incremental architecture returns final GO. All three support
the one-operand design, no mandatory migration and recorded deferred limits.
No production premise or contract changes. Root records these receipts before source.

## Actual source checkpoint

Root implements exactly AskExperience +1/−1 over indexed receipt 009edd9d.
Independent actual architecture, adversarial/readers and matching UX return CLEAR.
No correction, deviation or mandatory migration. The callback, copy, position,
runtime availability and approved internal Continue stay unchanged. All native/
executable acceptance above remains unwritten/unrun; local source completion only.
