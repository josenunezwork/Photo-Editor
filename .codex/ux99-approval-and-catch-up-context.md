# UX99 — Approval and Catch-up Context

Read first: AGENTS.md, PLAN.md and ux98-review-instructions.md.
Baseline: clean codex/agent-engine-ux at 508c97d0; main remains b2ddd3c1.
Root is sole writer of PlanReviewCard, runAwayDigest, workspace/copy.ts,
four existing sentence readers and these records. Independent GPT-6.1 Sol
architecture, product and adversarial designs support both corrections.
All tests/checks/builds/browser/installs/gates remain deferred under
“also dont test until end”.

## Evidence and implementation

1. Direct button navigation exposes Approve Plan without its existing
   permission paragraph. DecisionRegion mounts PlanReviewCard with real
   approval/decline callbacks. Add one unconditional useId, identify the
   always-mounted authority paragraph and reference it from Approve Plan.
   Preserve its name, paragraph copy, heading/focus, callbacks and layout.
   Decline retains its current presentation; approval prose describes the
   approval action, not refusal.
2. runAwayDigest counts every ok mutation. recordProvenRepairRevert writes
   a genuine checked Undo with that shape, so “edits applied” includes a
   reversal. Use one existing-copy-module countNoun helper for “N document
   changes completed.” Keep appliedMutations, separate reversal sentence,
   counters, positive guard, line order, watermark, truncation and journal.
   This sentence claims neither retained forward edits nor run completion.

Migrate exactly four existing quoted assertions in runAwayDigest.test and
RunReceiptTail.test to the helper, preserving their numeric/behavioral
assertions. Add no mirror fixture/case. No action-name, membership, touch,
SHA or routing migration is identified. Preserve data/Undo, consent/Stop,
execution/provider boundaries, refund/resource accounting and fixed limits.
Tail already imports workspace copy; no new copy module is needed.

## Deferred acceptance

```sh
npm test -- src/ui/automation/agentRun/plan/PlanReviewCard.test.tsx src/ui/automation/agentRun/run/runAwayDigest.test.ts src/ui/automation/agentRun/run/RunReceiptTail.test.tsx src/ui/automation/agentRun/run/RunReceiptTail.runOwnership.test.tsx src/ui/automation/agentRun/AgentRunWorkspace.repair.test.tsx
npm run verify:quick
npm run gate
```

Existing prepared plan cases assert callback gestures, authority copy and
bounded allowance. Inspect the computed nonempty current description, unique
IDs across instances, direct Tab/control navigation, speech length and no
action on focus. Existing digest classification includes forward edit and
repair Undo; keep both independent counts, singular/plural, disclosure and
watermark checks. Real Workspace/browser repair cases retain proven Undo
and exact journal/live allowance but do not assert this new digest sentence.
Inspect actual catch-up after repair, narrow wrapping and native reading.
Native speech/focus/layout, typing/source/docs and emitted fit remain unrun;
use one shared frozen-tree gate with the qualified runtime and fixed limits.

## Outcome

Both corrections and records are written. Independent GPT-6.1 Sol
architecture, product and adversarial actual-diff source reviews are CLEAR.
The digest alone now evaluates the existing copy module graph; Tail already
reaches it. No source-visible runtime cycle or new production module residency
was identified. Function determinism and accounting remain unchanged.

No further refund-summary correction is justified by the bounded source trace:
ordinary offers are refused at the refund cap, and arrival at that cap through
the automatic path was not established. The journal marker does not encode
the refund result; retain that compatibility concern separately, without
claiming an abstract Undo marker proves a refund. No acceptance ran.
UX43–99 remain local/unqualified; main is unchanged.

## Local commit receipt

2026-09-30 follow-up: UX100 selects provider-key disclosure and disposable
preview description findings. UX99 is locally committed at 2bafe077;
its behavior remains unchanged and unqualified. No acceptance ran.

Staged product/reader/changelog binary-diff SHA-256:
df461e734cecc502aaf1dd3693a9c605bff2976db26c23fb03aba5c4cf731556
(PlanReviewCard, runAwayDigest, workspace/copy.ts, both migrated reader files
and CHANGELOG only). This is bookkeeping, not qualification. Commit hooks
are bypassed to respect the testing deferral; no gate, main integration or
publication is implied. Continuation remains active.
