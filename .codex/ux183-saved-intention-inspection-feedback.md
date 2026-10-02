# UX183 — Saved Intention Inspection Feedback

Read first: AGENTS.md, PLAN.md and docs/agents/spec-authoring.md.
Date: 2026-10-01. Baseline clean engine e29b4d1e; qualified main b2ddd3c1 stays fixed.
All executable acceptance and new test material are owner-deferred until the end.

## Evidence and goal

ProjectContextWorkspaceAdapter.tsx:494 explicitly inspects a Context record without
resetting savedIntentionFailure. Its Use for This Edit handler (:524–527) sets that
Boolean from the synchronous admission return; the status (:535) renders under any
inspected record. Production settled Ask → Stop → refused Use on intention A →
Continue → Inspect B retains A's inspection-local refusal beneath B, including a
saved direction with no Use action. Context stays mounted across the body change.

Host useWrittenIntentionForEdit, Canvas dispatch and coordinator admission return
synchronously. Later planning callbacks do not publish this Adapter Boolean, so an
older refusal cannot settle after Inspect B. Existing Close Inspection and settled
missing-record cleanup already clear it. Architecture, adversarial/readers and
matching UX discovery are GO for an explicit-Inspect reset, including same-ID Inspect.
These are source observations; no native reproduction or runtime measurement ran.

## Ownership and suggested contract

Root solely owns the one-step edit in
src/ui/automation/agentRun/creative/partner/context/ProjectContextWorkspaceAdapter.tsx.
No other checkout writer is active. Final indexed three-role confirmations precede
source; independent actual-source review precedes coherent local commit.

1. Add setSavedIntentionFailure(false) in the existing onInspect handler, immediately
   before controller.inspect(dependency.id). Preserve instruction retirement,
   dismissed-inspection and rename resets, selection and every other handler.
2. Explicit Inspect starts fresh inspection-local feedback even for the same ID.
   Ordinary inventory refresh and hidden-body return retain current feedback. A
   subsequent refused Use still shows its warning; accepted Use still clears it.
3. Host owns a separate refusal string. This change neither clears that string nor
   claims that a new use will succeed. Stop/Continue, consent, included/consumed
   context, canonical writes, focus, resources/accounting and fixed limits stay exact.
4. No new state/ref/effect/import/copy/API/schema/authority or reader edit. Existing
   successful Use and immediate-refusal readers retain their behavior. Rollback
   removes the one call without data repair.
5. No tests/checks/scanners/diff-check/type/lint/docs/build/browser/server/install/
   gates or new cases/assertions/fixtures. Report falsification or required reader
   migration before widening; a dated DEVIATION precedes corrective reliance.

Cost is one existing setter call; emitted cost remains unmeasured. Suggested design
may change only with recorded source justification and renewed bounded review.

## Deferred acceptance and report

Unwritten/unrun: mounted Stop → refused Use A → Continue → Inspect B; inspection
of a direction and same ID; honest renewed refusal and accepted Use; inventory and
hidden-body retention; project replacement, focus/speech/layout; typing, closure,
fixed emitted fit and the owner-authorized shared frozen end gate. The required
repository gate includes typecheck, build, vitest, both Playwright suites, automation
and artifact checks, docs check and the remaining AGENTS requirements when authorized.

Report actual diff, exact source/record commits, final indexed and actual independent
dispositions, any deviation/migration, unchanged authority/data boundaries, unrun
acceptance and source completion only. No landing or publication claim follows.

## Final indexed design review

Indexed 5f18c1a3 receives independent architecture, adversarial/readers and matching
UX GO without correction. Same-ID explicit Inspect and separate Host diagnostic
limits are confirmed; no mandatory reader migration. Root records all three before
source. Actual-source review and all executable acceptance remain pending.

## Actual source checkpoint

Root adds the approved setter only, +1/−1 in the Adapter over 994b17a6. Complete
ordinary diff inspection and independent architecture, adversarial/readers and
matching UX actual-source review are CLEAR with no correction, deviation or
mandatory migration. Current Use refusal and the separate Host diagnostic remain
exact. Source completion stays local; all deferred acceptance above remains unrun.
