# ADR 0020: Agent Mutation-Budget Economics

## Status

Accepted.

## Context

Agent Run is deliberately bounded local authority. Its 8 UI turns, two provider
requests per turn (16 per run), 4,096 output tokens per request, four
mutations, five visual observations, and 24 journal entries limit how much a
provider-directed run can change before the person must review it again. The
four-mutation limit is therefore a safety boundary, not a throughput setting.
It limits unreviewed reach; the five-observation limit keeps the initial exact
preview plus a fresh exact visual review after every permitted mutation
reachable. `agentJournalHasPostMutationVisualEvidenceV1` remains the separate,
mandatory completion proof.

IMP20 exposed why this cannot be inferred from tool names: its layer-mask tool
was initially classified as `none`, accidentally consuming neither a mutation
unit nor the post-mutation visual-review obligation. The classifier was fixed
before this decision. This ADR measures the fixed current surface through
`parseAgentProposalV1`, `proposalSideEffectV1`, and
`proposalConsumesMutationV1`; it does not treat a menu label or intended UX as
evidence.

## Measured current surface

The ADR 0020 regression test exercises the following accepted, parsed proposals
and counts their actual classifier results.

| Workflow | Ordered step | Classifier side effect | Mutation units |
| --- | --- | --- | ---: |
| Local selection and adjustment | `manage_selection` / `color-range` | `mutation` | 1 |
|  | `add_adjustment` / exposure | `mutation` | 1 |
|  | `manage_layer_mask` / `add-mask-from-selection` | `mutation` | 1 |
|  | `manage_effect` / brightness-contrast | `mutation` | 1 |
|  | Total |  | **4** |
| Simple global correction | `inspect_image` | `none` | 0 |
|  | `manage_effect` / exposure | `mutation` | **1** |
| Two-adjustment correction | `inspect_image` | `none` | 0 |
|  | `manage_effect` / exposure | `mutation` | 1 |
|  | `manage_effect` / vibrance | `mutation` | **2** |

The second row in the first workflow is the current typed adjustment mutation.
IMP21 Lane A separately exposes adjustment-layer authoring; at integration its
new proposal must remain a `mutation`, so the intended select → add adjustment
layer → add selection mask → set effect workflow is likewise four units. That
is an integration assertion, not an assumption that this branch can make about
another concurrent lane.

## Options considered

### Raise `MAX_AGENT_MUTATIONS`

This is mechanically simple but directly widens the amount of provider-directed
editing possible in one reviewed segment. It is an authority increase, and it
would also require a corresponding observation-budget decision to preserve the
after-every-mutation review guarantee. Rejected.

### Keep the ceiling and use continuation

Continuation ends one bounded run and requires a fresh human gesture before a
new segment starts. It does not enlarge provider authority, though it costs the
operator a re-entry gesture and does not preserve the old run's local context.
Accepted.

### Charge some mutations less than one unit

An empty mask or adjustment layer may appear visually inert, but that is not a
decidable invariant on the current surface. Allocation, layer-stack ordering,
selection-derived mask contents, document byte admission, renderer state, and
Undo/Redo all matter. A predicate based on the operation's spelling or its
expected appearance would create a laundering route for a real edit. No closed
declared list and pre-mutation, fail-closed proof exists today. Rejected.

### Add a compound transactional step

A fixed reviewed transaction could make the four operations one explicit unit,
but it would add a new command grammar, execution path, rollback story,
receipt/witness evidence, and review surface. That is a larger authority and
implementation proposal, not a budget adjustment. Rejected for this round.

## Decision

Keep `MAX_AGENT_MUTATIONS` at four and keep all currently classified mutations
at one unit. Do not create a discounted mutation class, do not change the
visual-observation budget, and do not relax
`agentJournalHasPostMutationVisualEvidenceV1`. Continuation is the only
currently admitted way to proceed after a complete segment.

This decision does not permit a provider to choose a larger budget, extend a
run, suppress a visual review, bundle arbitrary edits, or treat structural
operations as free. `parseAgentRunBudgetV1` continues to clamp every request
against module constants before a turn can be admitted.

## Revisit condition

Revisit only with evidence for a closed candidate operation class whose
admission predicate is decidable *before* execution, whose false or unknown
case fails closed, and whose resource, history, renderer, and visual-review
effects are independently proven. The proposal must state whether it changes
authority, retain post-mutation visual evidence, use a compile-time exhaustive
closed list rather than a parallel hand-maintained list, and include an ADR
for the new authority boundary. Measured continuation friction alone is not
enough evidence to raise a safety cap.

## Evidence

`src/lib/automation/agent/agentMutationEconomics.test.ts` parses real closed
tool proposals and asserts their classifier side effects and resulting mutation
counts. Existing protocol tests independently pin the constants, closed tool
side-effect table, request-budget clamping, and post-mutation visual-evidence
requirement. This is protocol evidence only; it does not exercise GPU rendering,
browser interaction, a provider, or the concurrent adjustment-layer lane.

## Amendments

> **Amendment — keyless Instant sessions with restore-backed review windows (2026-09-03; Canvas Reply cr4, minted with [ADR 0070](0070-keyless-instant-sessions.md)).**
>
> **ADR 0020 and ADR 0025 — mutation economics and authority budgets.** Keep maxMutations = 4 for every run. Permit a parent Instant session to start another fresh child only after settling the previous child and completing another durable restore/checkpoint admission. Count every child independently in its journal/receipt; wire and cost ceilings do not roll over. Revoke at the fifth unresolved mutation until a new child is admitted.
>
> Source: `.codex/cr4-undo-is-the-consent.md` § 2; program: `.codex/north-star-canvas-reply.md` § 5, § 11.9.

> **Amendment — ADR 0087 Autopilot task grant (2026-09-12).**
>
> Ordinary Agent Run remains at four mutations. ADR 0087 separately permits
> eight monotone mutation attempts within the existing wire cap; every attempted
> mutation, including a failed or same-run revert attempt, spends one and cannot
> reset or refund.
