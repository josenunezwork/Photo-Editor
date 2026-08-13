# ADR 0031: Model-Facing Outcome/Policy Feedback And Baseline Persistence

## Status

Accepted. This ADR is an explicit amendment to the journal-only feedback
posture of ADR 0009 (Legible Agent Runs) and to two deliberate decisions the
run loop records in code comments: the "deliberately NOT threaded" repair
context at `AgentRunWorkspace.tsx:3912–3916`, and the post-mutation
`readResults` wipe at `AgentRunWorkspace.tsx:3674`. It changes what the model
is *told*, never what the model may *do*: ADR 0014 (tighten-only policy),
ADR 0020/0022/0025 (economics), ADR 0026 (refund on proven revert), and the
program invariant **"a value the operator never typed can never execute"** are
untouched and re-affirmed below.

## Context

The harness already measures everything a corrective retry needs, and shows
none of it to the model:

- **Outcome verdicts stop at the operator.** `agentOutcomeAssertion.ts`
  evaluates a closed expectation grammar into per-assertion before/after/delta
  basis points and a pass/fail/unverifiable verdict; ADR 0026 added signed
  shortfalls "so a provider can adjust a parameter". Tracing consumers ends at
  `OutcomeVerdictBadge.tsx` and the repair ledger — the comment at
  `AgentRunWorkspace.tsx:3912–3916` records that the failure context is
  deliberately not threaded into the next turn's request because the closed
  `parseAgentTurnRequestV1` key set had no field for it. Repair re-attempts
  are therefore blind guesses (defect D4/D5 in the program spec).
- **Policy refusals collapse.** `classifyAgentExecutionCall` refuses with ~20
  closed codes (`*_goal_unproven` and peers), each carrying a fixed local
  message — and the model sees only a generic failure journal row before two
  strikes end the run (defect D3). An error that does not teach the retry is a
  harness bug (research principle 3).
- **Numeric before/after is destroyed on mutation.** The wipe at
  `AgentRunWorkspace.tsx:3674` is correct about staleness — a committed edit
  invalidates old reads *as current facts* — but it also destroys them *as the
  baseline half of a before/after pair*, which is exactly what
  feedback-grounded reflection needs (defect D6; research principles 2 and 4).

## Decision

Three optional, additive turn-request fields, admitted by
`parseAgentTurnRequestV1` with no protocol version bump (precedent: receipt
`unservedClauses`, history `rewind`/`outcome`):

1. **`outcomeFeedback`** — present on the turn after an expectation
   evaluation: the verdict, up to 6 dense per-assertion rows (`metric`,
   `comparator`, `targetLoBp`, `targetHiBp`, `beforeBp`, `afterBp`, `deltaBp`,
   `pass`), an `aggregateDistanceBp`, and up to 6 signed `shortfall` rows.
   Every metric id and comparator is drawn from the closed
   `agentOutcomeAssertion` vocabulary; every number is a bounded basis-point
   integer computed by the harness from local receipts.
2. **`policyFeedback`** — present on the turn after a policy rejection:
   `{ tool, code, hint }` where `tool` is a canonical tool name, `code` is the
   closed `AgentExecutionPolicyCode` that refused, and `hint` is a closed
   per-code teaching-string id from the new `agentPolicyFeedback` vocabulary
   module. The hint id is pinned 1:1 to the code by the parser — a request
   carrying a mismatched pair fails closed. **No free text crosses the wire.**
3. **`baselineReadResults`** — up to 4 pre-mutation inspection receipts in the
   exact existing `readResults` shape, preserved by the run loop instead of
   wiped. `readResults` continues to carry only current-revision reads; the
   baseline field is explicitly labeled as the pre-mutation half of a
   before/after pair, so staleness is stated rather than smuggled.

The wire shapes are pinned verbatim in the program spec
(`.codex/north-star-agent-perception.md`, "Pinned wire contract") and by
`agentRunProtocol.test.ts`. Threading the fields into live turns is Phase B
work (`AgentRunWorkspace.tsx`); this ADR plus the parsers land first so every
reader admits the fields before any writer produces them.

### Every-reader admission

Every exact-shape reader of the turn request admits the new keys as optional:
the canonical `parseAgentTurnRequestV1`, and through it the local companion
transport (`agentCompanion.ts`), the hosted proxy transport and core
(`hostedAgentTransport.ts`, `hostedAgentTurnCore.ts`), and the provider turn
builder (`agentProviderTurn.ts`). A parity test
(`agentFeedbackWireParity.test.ts`, modeled on
`unservedClausesReceiptParity.test.ts`) proves a feedback-bearing request
round-trips through each of them — this repo has shipped the
field-without-reader landmine three times, and the parity test is the
mechanism that stops the fourth.

## Safety argument

The invariant under review is **"a value the operator never typed can never
execute."** These fields do not touch it, structurally:

- **Information channel, never a value channel.** Every field is
  harness-computed from local receipts the model cannot write to (research
  principle 9: judge off the agent's tool surface). The model never authors,
  echoes, or amends a feedback field; the parser rejects them anywhere inside
  a proposal's executable arguments exactly as it already rejects
  `intent`/`expectation` there (`dangerousArgumentKey`).
- **Closed vocabulary, bounded numerics.** Metric ids, comparators, policy
  codes, and hint ids are closed enums; every scalar is a bounded integer.
  There is no string a provider could steer an operator (or a later parse)
  with, and nothing executable to smuggle.
- **Zero new authority.** A better-informed retry still walks the unchanged
  gates: ADR 0014 proof, parser clamps, budgets, consent, witnesses. Feedback
  can make the next proposal *more likely to pass review*; it cannot make
  anything run that review would have refused.
- **Auditability is unchanged.** Feedback fields are derived from journal and
  receipt facts and are reproducible from them; they add no new durable state
  and are never stored in receipts.

## Options considered

**Free-text corrective messages** (render the local policy message string into
the turn): rejected — locally authored prose crossing the wire per-turn is a
cache-buster and a drift surface, and closed ids resolve to the same teaching
content harness-side.

**Protocol version bump** (`agent-run-v2`): rejected — optional additive keys
with every-reader admission is the established, receipt-proven pattern; a
version fork would orphan stored history and double every transport test.

**Smuggling context through `operatorFeedback`**: rejected explicitly at
`AgentRunWorkspace.tsx:3916` and re-rejected here — that field is user-typed
steering under consent, and harness-computed data must never wear a
user-content label.

## Consequences

- The measure→feed-back loop closes: a failed expectation teaches the next
  attempt its signed shortfall; a policy refusal teaches the closed reason and
  the corrective move; before/after deltas become computable across a
  mutation.
- ADR 0026's repair loop gains the input it was built for; the two-strike
  blind termination can become a taught grace turn in Phase B without new
  authority.
- The turn-request byte size grows by a bounded amount (≤6+6 numeric rows, ≤4
  baseline receipts); all caps are pinned by parser tests.
- Tests must prove the negative space: unknown keys rejected, bounds enforced,
  dense arrays only, hint/code pairs pinned, absent-when-empty (no empty
  arrays, no `undefined`-valued own keys), and byte-identical parses for
  requests that carry none of the new fields.
