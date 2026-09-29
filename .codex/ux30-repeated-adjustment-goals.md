# UX30 — Repeated Adjustment Goals

Date: 2026-09-29
Status: source candidate; reproduction required
Baseline: qualified main 0fdfe870; serial integration follows UX29 365bf98f.
Read AGENTS.md, PLAN.md, UX27's documented repeated-intent limit and the
verify-baseline/e2e-discipline playbooks. Use attached agent-engine-ux only.

## Source evidence and acceptance boundary

Architecture review predicts that this independently valid pair loses its
second edit when the Plan pace is armed:

> Add an Exposure adjustment to the whole image with exposure 0.2, then add an Exposure adjustment to the whole image with exposure 0.5.

The matched-compound classifier's all-same-intent shortcut precedes its duplicate
refusal. The direct builder selects the first binding. An approved one-edit plan
then authorizes that exact call; after its visual check, completion can omit the
second requested edit. Ordinary direct policy is expected to reject conflicting
bindings, so do not claim every pace has this defect. This is currently source
inference, and UX27 explicitly left this repeated-intent case outside its scope.

Before changing production, prove both clauses build separately and reproduce
the approved-plan partial-completion path with a real mounted coordinator and
checked executor double. Preserve the baseline output. If the prediction fails,
report that evidence without forcing the proposed change.

## Conservative repair, if reproduced

Refuse multiple complete supported anchors with the same intent before the
same-intent direct shortcut. Keep one supported anchor plus proven parameter
continuations direct; preserve different-intent compound plans. No new stacked
same-operation grammar, authority, operation, argument parser or provider route.
The goal must remain available for the user to revise; no mutation or misleading
successful completion should occur for the refused repeated command.

## Ownership and verification

One writer per checkout. Root owns this spec/index/PLAN. Engine builder owns the
classifier and focused planner/preflight tests, mounted localPlanner acceptance,
a bounded native browser refusal case in the existing legible-runs file, and
CHANGELOG. Preserve UX29's title edits and assertions. Reviewer independently
checks compatibility and false-completion prevention. Verifier owns one frozen
combined UX29/UX30 landing gate, privacy and local startup smoke. No edits during
that gate. Pinned Node 24.20.0; every bundle limit stays fixed. Run focused tests
and verify:quick before coherent commits; reuse native fixtures and keep original
approval, exact args, outcome, Stop and Undo checks. Report actual counts and
limits. Publication stays local. Evidence: /private/tmp/ux30-qualification/.
