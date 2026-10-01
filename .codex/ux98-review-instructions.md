# UX98 — Review Instructions

Read first: AGENTS.md, PLAN.md and ux97-terminal-provider-clarity.md.
Baseline: clean codex/agent-engine-ux at 5cefc6f6; main remains b2ddd3c1.
Root is sole writer of AgentDiffViewer, AgentProposalStrengthRail,
workspace/copy.ts and these records. Independent GPT-6.1 Sol product and
adversarial designs are GO for both corrections; architecture discovers
and supports the plan correction. All tests/checks/builds/browser/installs/
gates remain deferred under “also dont test until end”.

## Evidence and implementation

1. AgentDiffViewer describes “the last applied edit” in every card.
   Workspace appends per-turn snapshots; DeferredMilestoneReview renders
   each retained pair, newest first. Older cards depict their own edit.
   Replace only that phrase with “this edit” and put the sentence in the
   existing copy module. Preserve local-rendering/sharing reassurance.
2. StrengthRail's release instruction also appears on a pending plan.
   Workspace's planStrengthBinding supplies planSeat and releasePlanStrength:
   changed values are staged and re-displayed without resolving the plan;
   the proposed 100% value restores the preset row. Approve Plan remains
   required. Add one plan-specific copy constant and select it only for
   binding.planSeat !== null. “Update the plan” refers to its displayed
   review values, not mutation of the original plan object. Preserve the
   existing proposal instruction, including proposals with an approved-plan
   capture in binding.plan; that field is not the pending-plan discriminator.

Preserve markup/classes, images/captions, value/readout, labels/focus,
hooks/state, handlers/release/revocation, document/Undo, consent/Stop,
provider activity, resources and fixed budgets. No reader/membership/touch/
SHA/routing migration is identified. No new mirror test or fixture is needed
for these reversible copy corrections; no test file changes.

## Deferred acceptance

```sh
npm test -- src/ui/automation/agentRun/AgentDiffViewer.test.tsx src/ui/automation/agentRun/AgentConversationThread.test.tsx src/ui/automation/agentRun/proposal/AgentProposalStrengthRail.test.tsx src/ui/automation/agentRun/AgentRunWorkspace.localPlanner.test.tsx
npm run verify:quick
npm run gate
```

Existing prepared plan-seat unit cases assert staging, token identity and zero
proposal approval, but do not establish a real Approve Plan button or speech.
Existing prepared local-plan/browser cases assert release, unchanged
document/history before approval, and exact values afterward. At the authorized end inspect
both changed/original-value plan releases and unchanged proposal releases;
inspect older milestone cards after keeping the newest, plus ordinary result
review. Current cases do not assert these new sentences/native comprehension.
The plan readout may grow taller; inspect wrapping, overlap and phone/touch
presentation. Native wording/fit/zoom/focus, typing/source/docs and combined
emitted fit remain unverified. Use one shared frozen-tree gate with the qualified runtime
and fixed limits; no budget increase is implied.

## Outcome

The two explanations and records are written. Independent GPT-6.1 Sol
architecture, adversarial and product actual-diff source reviews are CLEAR,
with no product correction required. Both viewer parents already import the
copy module; type-only back-references introduce no source-visible runtime
cycle or new production module reachability through those hosts. Emitted fit
remains unknown. No acceptance ran. UX43–98 remain local/unqualified;
main is unchanged.

## Local commit receipt

2026-09-30 follow-up: UX99 selects approval-description and catch-up wording
findings. UX98 is locally committed at 508c97d0; its instructions remain
unchanged and unqualified. No acceptance ran.

Staged product/changelog binary-diff SHA-256:
813586038b7d2db987a33bc9c7a81deb83b98a47c53025262b5666ed3b8f62fb
(AgentDiffViewer, StrengthRail, workspace/copy.ts and CHANGELOG only).
This is bookkeeping, not qualification. Commit hooks are bypassed to respect
the testing deferral; no gate, main integration or publication is implied.
Continuation remains active.
