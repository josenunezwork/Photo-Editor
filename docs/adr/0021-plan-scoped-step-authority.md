# ADR 0021: Plan-Scoped Step Authority ("one rich goal")

## Status

Accepted. This ADR is an explicit **amendment to ADR 0010 (Session Operation
Allowlists)**, **ADR 0013 (Agent Run Plan Mode)**, and
**ADR 0014 (Tighten-Only Agent Operation Policy)**. It makes three coupled
decisions that together let one composite goal execute under one plan approval:
a richer (still closed) plan-step vocabulary, a wider (still literal)
deferrable class set, and a plan-scoped proof relief inside
`classifyAgentExecutionCall`. It changes nothing about witnesses, receipts,
drift teardown, the post-mutation visual-evidence invariant, or continuation.

## Context

IMP22's browser-truth lane recorded the ceiling empirically: a composite goal
("select the background, mask it, then warm the image") cannot execute as one
run. It had to be restructured into three narrow single-intent goals, each
separately reviewed. Three deliberate rules compose into that ceiling, and all
three were re-measured this round before any decision:

1. **A plan cannot name a treatment.** `AgentPlanStepV1` is
   `{ tool, targetKind }` (`agentRunProtocol.ts:112-116`), documented as
   "structurally incapable of naming a target or a treatment." The plan card
   can honestly show *which tool* will run, never *what it will do*, so an
   operator approving a plan is approving less than they think they are.
2. **The deferrable envelope is two mutating classes.**
   `ADR_0010_NON_DESTRUCTIVE_CLASSES` is the literal pair
   `non-destructive-effects` + `layer-properties`
   (`agentOperationAllowlist.ts:61-64`, "Expanding this list requires a new
   ADR"), and plan deferral is `inspect-document` plus that pair intersected
   with the catalog (`agentRunPlan.ts:85-97`). The canonical ADR 0020 workflow
   — `manage_selection` → `manage_layer_mask` → `manage_effect` — therefore
   pauses at the selection and mask steps *even inside an approved plan*.
3. **Every parameter must appear in the goal text.** ADR 0014 proof binds each
   call's parameters and intent to literal goal text
   (`agentExecutionPolicy.ts:1280`). A goal like "give this a warm vintage
   look" names no numbers, so no mutation can ever be proven against it.

The consented preview pipeline (ADR 0004/0009 lineage) is *not* part of the
ceiling: `AgentPreviewV1` already carries a ≤768px PNG provider-ward
(`agentProviderTurn.ts:603`) with sha+dims-only receipts. Perception exists;
composition authority does not.

## Decision

### 1. Plan step vocabulary v2 (amends ADR 0013)

`AgentPlanStepV1` gains one optional closed key:

```
{ tool: AgentToolNameV1; targetKind: AgentPlanTargetKindV1; operation?: string }
```

- `operation` must be a member of the step tool's **existing closed operation
  vocabulary**, re-exported through a single new map
  `AGENT_PLAN_STEP_OPERATIONS_V1: Readonly<Record<AgentToolNameV1, readonly string[]>>`
  in `agentRunPlan.ts`. The map's values are **imported** from the vocabularies
  that already exist (`AGENT_SELECTION_OPERATIONS_V1`, the effect registry op
  ids, the mask/layer-stack/document-geometry operation lists) — never retyped.
- For a tool whose vocabulary is non-empty, `operation` is **required**; for a
  tool with no operation vocabulary it must be absent. A plan may not be vaguer
  than the tool surface allows.
- Still absent, deliberately: parameters, coordinates, handles, free text. A
  plan can now say "manage_effect · vignette · document"; it still cannot say
  "opacity 0.4 at (312, 208)".

### 2. Deferrable class widening (amends ADR 0010)

`ADR_0010_NON_DESTRUCTIVE_CLASSES` grows by exactly three literal members:
`selection-algebra`, `layer-mask-authoring`, `text-creation`. All three are
reversible, undoable, non-destructive local operations with existing bounded
parsers and no durable side effects. The widening flows through both existing
consumers — session allowlists and plan deferral — via the same catalog
intersection that already fails closed. Classes that stay outside on purpose:
everything destructive or spatial-pixel-writing (`paint-and-fill`,
`healing-and-clone`, `crop-and-pixel-transform`, `liquify-and-content-aware`),
everything durable (`open-save`, `reviewed-bounded-export`), and
`raster-layer-flip`/`canvas-size` (whole-document geometry stays per-review).

### 3. Plan-scoped proof (amends ADR 0014)

`AgentExecutionPolicyOptions` gains an optional
`approvedPlanStep?: { tool; targetKind; operation? }` — the *pending* step of a
live approved plan, supplied by the run loop and by nothing else. When present
**and** the call matches it (same tool, same operation, target consistent with
`targetKind`):

- The parameter-mention proof is waived. Parameters are admitted exactly as far
  as the tool's existing parser clamps admit them — the parsers stay the
  safety floor, and every parser is already closed and bounded.
- The intent proof binds to the step's `operation` instead of goal text, so a
  composite goal stops refusing per-call.
- The disposition still flows through the existing deferral machinery: a
  deferrable-class step executes without a pause; a non-deferrable-class step
  still pauses, but its review card now carries the matched step for context.

When `approvedPlanStep` is absent or the call does not match it, **nothing
changes**: full ADR 0014 tighten-only proof applies, and a mismatch against a
live plan remains ADR 0013 drift teardown, not a fallback.

### 4. Plan approval is its own milestone evidence (integration amendment)

Added at IMP23 integration, after the browser-truth lane proved the original
composition rule made Plan Mode **structurally unreachable**: ADR 0013 gated
plan admission on the trust dial sitting at Review At Milestones; that dial is
enabled only by a live ADR 0010 session grant or Procedure M schedule
evidence; grants require a live run id, run ids mint at dispatch, grants
expire when a new run mints — and a plan must arrive on turn 1 of a fresh
run. No operator on a fresh document could ever traverse the chain
(`milestoneEvidence` is wired to no caller; no e2e had ever approved a plan
card). Every Node-level test of the plan stack ran downstream of this gate.

Decision: `admitAgentRunPlanV1` and the approved-step evaluation no longer
read the trust dial. The **approved plan card is the re-timing consent** for
exactly its own named steps — an ordered, operation-named, human-approved
description is strictly stronger evidence than a class-wide, sequence-blind
session grant. The `plan-dial-unavailable` refusal is retired. Everything
else holds: the ADR 0014 policy term remains a leading guard (a Block or Ask
the operator can see always beats an approved plan), non-deferrable-class
steps still pause, drift still tears down, and an operator who never arms
Plan Mode keeps exactly today's per-mutation review.

## Options considered

**Free-text plan steps** (the model describes each step in prose, the human
approves the prose): rejected — prose is not machine-checkable, so drift
matching would degrade to intent-matching, and user-authored-adjacent text
would travel provider-ward. The closed `operation` slot keeps the plan card
honest *and* keeps the drift matcher exact.

**Waive proof globally for allowlisted classes** (skip the plan): rejected —
an ADR 0010 grant is class-wide and sequence-blind; the plan's ordered,
operation-named steps are precisely what makes one approval informed.

**A parallel "recipe" tool with model-chosen parameters**: rejected — it would
duplicate every existing parser behind a second admission path, and the parity
gate's "the gate reads the code" property would no longer describe one surface.

## Consequences

- One rich goal becomes executable: composite goals route plan-first, the plan
  card names each treatment, and one approval runs the whole reviewed sequence
  (budgets per ADR 0022, preview tempo per ADR 0023).
- The authority increase is real and is confined to: (a) three added
  deferrable classes, (b) parameter choice within parser clamps *inside a
  matched approved step*. Both are one-commit revertible literals.
- `agentRunPlan.test.ts` and the ADR 0010 allowlist tests fail loudly on the
  widened sets, making the widening a deliberate, visible edit — this is the
  mechanism the original comment demanded ("requires a new ADR, not a code
  change"); this ADR is that ADR.

## Amendments

> **Amendment — ADR 0087 Autopilot task grant (2026-09-12).**
>
> An Autopilot task grant is not a plan approval, cannot mint a matching plan,
> and does not add to this ADR's deferrable set. It may replace only ADR 0087's
> exact-call goal/value proof; this ADR's ordered approved-step and drift rules
> remain unchanged for ordinary plans.
