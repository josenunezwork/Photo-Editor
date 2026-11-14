# ADR 0069: Gesture authorship — a handle release over an admissible proposal (keyless first)

## Status

The legacy reviewed-run workspace described here is retired as of 2026-11-13 under [ADR 0101](0101-ask-only-ai-surface.md). This note does not supersede shared contracts or other retained workflows.

**Status: Accepted (2026-09-03), keyless-only.** Drafted the same day as Proposed; the owner accepted it with the orchestrator's recommendation ("go with your decisions, I agree"). Scope as accepted: a handle release over an already-admissible proposal on the keyless seat (`runSource === 'local-planner'`) in the three previewable families, re-validated through the same parser clamps, fingerprinted, one-use, recorded in the receipt; provider seats are not covered — extending it to unplanned provider proposals is a separate future decision with its own consent evidence. cr3's Cut 2 (the unplanned-keyless authority member) may now be built as its own lane.

The number is not chosen by scanning this directory: 0069 is assigned to the cr3 lane by the
Canvas Reply program's ADR schedule (`.codex/north-star-canvas-reply.md` § 5) and confirmed by
that document's § 11 item 9, which also fixes the mint order — the ADR 0034 second amendment, the
ADR 0027 § 3 narrowing and the AX33 § 3.5 narrowing first, then this record, then ADR 0070. The
title above is the schedule's identity for 0069; the cr3 draft heads the same text
"Gesture-Authored Strength for One Keyless Proposal".

The body below is the `### ADR draft` of `.codex/cr3-the-handle.md` § 2, minted verbatim; only
headings, references and this Status section are the orchestrator's. The lane's own status
sentence stands: owner acceptance is required before Cut 2, and this record does not itself grant
authority. Cut 1 does not depend on it — Cut 1 runs on the ADR 0034 second amendment plus the
AX33 § 3.5 narrowing, both minted 2026-09-03; Cut 2 stays absent at compile time until the owner
accepts this record.

## Context

The execution policy currently proves numeric mutation arguments from literal goal text or from a matching ADR 0021 approved step. Compare Options can derive, clamp, parse, fingerprint, and display a different proposal, but selecting one grants nothing. `src/lib/automation/agent/local/agentLocalPlanner.ts:34-43` therefore says a value the operator never typed can never execute, and `AgentRunWorkspace.test.tsx:2458-2503` pins the refusal. The operator-held handle is a third authorship source: the operator directly chooses a bounded multiplier while looking at the exact speculative pixels. That source is stronger than model prose for the chosen magnitude but must not become permission for any neighbouring number.

## Decision

Add one in-memory admission channel named `operatorReleasedProposal`, represented by an opaque `AgentProposalStrengthReleaseV1`. A release counts as operator authorship for the exact resulting numeric args and only for the call bound into that token. The policy may use it solely to replace the `locallyBindsNumericValue` term for those exact args; policy Block/Ask decisions, tool declaration, operation/target proof, parser validation, side-effect class, run budgets, document/resource bindings, execution gate, checkpoint, witness, and result review remain unchanged.

The grant has this semantic shape; the concrete implementation may use private fields/WeakSet identity so callers cannot construct it:

```ts
type AgentProposalStrengthReleaseV1 = Readonly<{
  kind: 'agent-proposal-strength-release-v1';
  source: 'local-planner';
  family: 'manage-effect' | 'add-adjustment' | 'set-layer-properties';
  authority:
    | Readonly<{ // admitted only by the ADR 0034 amendment
        kind: 'approved-plan-step';
        planBefore: AgentRunPlanStateV1;
        planAfter: AgentRunPlanStateV1;
        step: AgentPlanStepV1;
        cursorBefore: number;
        cursorAfter: number;
      }>
    | Readonly<{ kind: 'unplanned-keyless' }>; // admitted only by ADR 0069
  runId: string;
  actionId: string;
  documentId: string;
  expectedDocument: Document;
  expectedRevision: number;
  documentGeneration: number;
  sourceProposalFingerprint: Sha256Hex;
  releasedProposalFingerprint: Sha256Hex;
  strengthPermille: number; // safe integer, 0..2000; 0 is registry-neutral
  displayedFrameProof: object; // opaque cr1 proof sealed from the exact live lease/frame
}>;
```

The shared token shape does not merge the authorities: the ADR 0034 amendment is the sole reader of `authority.kind === 'approved-plan-step'`, while ADR 0069's policy option accepts only `authority.kind === 'unplanned-keyless'`. Either reader rejects the other member. The exact plan objects are in-memory identity witnesses, never serialized plan authority.

### Narrow

Admission requires all of the following:

1. `runSource === 'local-planner'`; no Gemini companion, hosted proxy, BYO-key browser provider, reviewed procedure, job, recipe, or external-command path may supply it.
2. The base proposal already passed normal correlation, proposal parsing, family classification, and every nonnumeric preflight check. The token cannot turn a refusal into a proposal.
3. Family is one of the three current previewable families, and the concrete change is magnitude-pure: manage-effect add/update numeric registry slider/angle params and optional opacity, add-adjustment numeric registry slider/angle params and optional opacity, or layer opacity alone. A proposal mixing those fields with an enum, boolean, visibility, blend-mode, remove/toggle, selection, raster, spatial, export, destructive, or external delta refuses.
4. `strengthPermille` is an uncoerced safe integer from 0 through 2000. The implementation scales the delta from its registry-neutral baseline using `strengthPermille / 1000`; 1000 is the proposed value, while 0 is the registry-neutral value rather than numeric zero or the current document. The same family parser must accept the complete result after clamps.
5. The output has the same family, tool, operation, target, and bindings as the source. Only scalable numeric fields may differ. Canonical SHA-256 fingerprints cover `{ family, proposal }` after reparse. A clamped collision is the same concrete proposal, not two grants.
6. At mint, the source object/fingerprint, pending review/action, run id, document object/id/revision/generation, and cr1 slot lease/frame all still match. At consume, the source/released fingerprints, approved review handoff, run/action, and document identities still match. The exact displayed-frame proof was sealed while the slot was live, so ordinary successful slot cleanup after handoff need not keep a UI lease mounted; replacement, loss, or context failure before sealing refuses.

### Count

One pointer-release or focused Enter gesture mints at most one token and stages one atomic `{ proposal, release }` handoff object. `resolvePendingProposalReview('approve')` resumes the owning run loop; that loop reads and clears the one handoff ref, validates the token, and consumes it immediately before the plan-proof exception (Cut 1) or exact numeric-authorship policy option (Cut 2), before any baseline read or executor attempt. Consumption happens successful or not and authorizes one exact call, which may produce at most one native History command and follows the same mutation-unit accounting as the base call. CR3 adds no journal kind, protocol field, or exact-value provenance row: the existing execution journal, mutation checkpoint, commit witness, History entry, and result review remain the provenance chain. If no commit witness is minted, no taste sample is written.

### Revoke

Before sealing, the token cannot exist; Escape, pointercancel, slot/frame replacement, context loss, slow-device withdrawal, or unmount simply refuses minting. Once staged, the nonserializable token dies on Stop/Clear/Revise; source/profile change; approved-review handoff mismatch; document object/id/revision/generation drift; run/action/plan transition drift; base/released fingerprint mismatch; execution-owner conflict; first consume; or any failed assertion. The successful handoff's ordinary transient-slot cleanup is not a second consent event and does not revoke the sealed proof. Revocation restores ordinary policy and never falls through to a looser proof.

### Displayed-frame proof

The released fingerprint is not mintable until cr1 reports that exact frame as displayed and seals an opaque proof tied to its live lease, sequence, source revision, transient revision, and fingerprint. A readback/critic result may advise the operator but is not a term of admission. A missing or stale displayed frame refuses the release and leaves the review open; it never substitutes the committed store document. After a successful seal and review handoff, UI teardown may clear the speculative slot while the run loop consumes that proof; document/run/action drift still revokes it.

### Expectation

A changed-strength proposal does not inherit the model/preset's magnitude band. At 0 per mille, drop every expectation because registry-neutral may move the current document in either direction. Above 0, when every retained assertion is an inspection-sourced `increase` or `decrease`, keep metric and direction only and use `[1, 10000]`; drop all other assertions. This is outcome evidence, not admission. Pre-authorized repair is always off for a changed-strength release. ADR 0026's 3-per-target / 8-refund arithmetic and destructive/external exclusions are byte-unchanged.

### Taste

A successful witnessed commit may best-effort record the released per-mille value under the existing closed operation class. Taste is local preference evidence only. It may move the next handle's visible starting position after the minimum sample and may be reset by the operator. It never enters a provider request, proposal, policy option, token, plan, checkpoint, or witness.

### Supersession

This ADR narrowly supersedes three things together, and is inert without all three: **ADR 0027 § 3's** argument-authorship sentences, exactly as narrowed by the companion 2026-09-03 ADR 0027 § 3 amendment above; the absolute sentence at `agentLocalPlanner.ts:37-38`; and the old refusal-only interpretation of the pinned workspace test. The replacement invariant is: *a model-authored number remains insufficient; an exact number typed by the operator, a displayed shipped preset under its plan rule, or an exact one-use keyless handle release may satisfy numeric authorship.* The test is re-pinned as “the goal proof is never widened by a variant choice”: only the exact tokenized release is admitted, never a neighbouring variant or reusable range.

### Gesture

The release this ADR admits is authorized as a gesture only by the companion **AX33 § 3.5 narrowing** of the same date: one captured pointer release inside the rail's own ≥ 44 px hit area, or Enter while that `role="slider"` holds focus, resolving only `approve`, with the phone strip's labelled `Apply <N>%` button as a first-class twin, and every other decision left a labelled `type="button"` press. If that narrowing is not accepted, this ADR grants numeric authorship for a gesture that may not lawfully occur, and Cut 2 stays disabled.

> **REVISION (review, 2026-09-03): supersession named a source comment, not the ADR.** ADR 0027 § 3 and the AX33 § 3.5 gesture rule are now both named as dependencies of this ADR.

## Not decided / not granted

This ADR does not cover provider proposals, repair re-attempts, automatic search/Aim, critic-selected values, taste-selected commits, centaur edits, persistent grants, a generic numeric picker, or a new command. `.codex/imp36-repair-picked-value.md` remains held; a repair-specific ADR must separately handle consumed plan cursors and convergence accounting.

## Alternatives rejected

A workspace-minted one-step plan launders an unplanned value and misuses cursor semantics. Editing goal text destroys the reviewed request and resets run identity. Treating all parser-clamped values as approved grants a range instead of one hand-authored point. Committing through Properties instead of the executor loses Agent Run's checkpoint/witness/provenance chain. Letting a critic stop or select the handle converts advice into authority. Keeping fixed thumbnails avoids the authority decision but does not create the Canvas Reply moment.

## Consequences and rollback

The authority increase is one literal policy option plus one closed, exact consumer. Removing the option/member restores the former refusal without migrating durable data. The per-mille ledger may remain as inert preference history because it never grants authority. Provider behavior and bytes-on-wire remain unchanged. Any implementation that cannot prove exact token consumption must leave Cut 2 disabled.

## References

- [ADR 0021: Plan-Scoped Step Authority ("one rich goal")](0021-plan-scoped-step-authority.md)
- [ADR 0027: Local Planner Clause Synthesis](0027-local-planner-clause-synthesis.md) — its 2026-09-03 § 3 narrowing is a dependency of this record
- [ADR 0034: Shipped-Preset Plan Steps For Qualitative Goals](0034-shipped-preset-plan-steps.md) — its 2026-09-03 second amendment carries Cut 1
- [ADR 0026: Repair Attempts Refund Mutation Authority On Proven Revert](0026-repair-attempts-refund-on-proven-revert.md)
- `.codex/cr3-the-handle.md` § 2 — the drafting lane; `.codex/ax33-touch-review.md` § 3.5 and its 2026-09-03 amendment — the gesture rule this record depends on
