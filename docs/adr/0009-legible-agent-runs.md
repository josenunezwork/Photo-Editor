# ADR 0009: Legible Agent Runs

- Status: Accepted
- Date: 2026-08-03

## Context

Agent Run V2 (ADR 0004) is safe but terse: the operator sees a validated
proposal, an enum-driven status line, and an exact preview, with no bounded
account of *why* the model proposed this step, no machine-checkable statement
of what the step is expected to change, and no way to steer a live run short of
editing the goal — which deliberately tears the consent segment down. Larger
reviewed procedures (ADR 0005–0008) sharpened authority but not legibility.
Any fix must not let narration become a second command channel, must not touch
the budgets, consent boundaries, or receipt redaction guarantees that ADR 0004
proves, and must keep raw provider prose out of Agent Run UI and receipts.

## Decision

Add three closed, bounded, authority-free elements to the `agent-run-v1` wire
contract. Every budget number in ADR 0004 is unchanged: 8 turns, 4 mutations,
5 visual observations, 24 journal entries, 16 provider requests, 1 MiB JSON.

### Bounded model narration (`intent`)

Each provider function call may carry one optional `intent` string. The
protocol sanitizes it: NFKC normalization, stripping of control, bidi, and
zero-width characters, whitespace collapse, and a hard cap of **280 characters
after sanitization**; a value that is empty after stripping, over the cap, or
not well-formed text is rejected, never repaired. The sanitized string is
split off the call before any argument grammar runs and travels only on the
response envelope (`AgentTurnResponseV1.intent`, canonical form enforced at
the browser trust boundary).

Intent is **display-only** and carries **zero authority**: the UI renders it
exclusively inside the visually distinct, explicitly labeled “Agent says”
block as plain text; all status, phase, and action copy remains enum-driven
local strings. Inside executable arguments an `intent` key is rejected by both
the protocol argument grammar and the local execution policy
(`narration_not_authority`). Intent is **never stored in run receipts or
history handoffs**.

### Machine-checkable expectation (`expectation`)

Each provider function call may also carry one optional `expectation` string:
the model's prediction of the measurable local outcome of the proposed step.
The protocol validates only its transport shape — a well-formed UTF-8 string
of **at most 1,024 bytes** that parses as plain JSON data (no accessors,
prototypes, cycles, or non-finite numbers, enforced by the canonical-JSON
budget walker). The expectation *grammar* — which metrics may be predicted and
how a prediction is scored against local numeric inspection — is a separate
contract with its own owner; this ADR deliberately treats the value as an
opaque bounded token. An expectation can never execute, select, or authorize
anything; like intent, it is rejected inside executable arguments and never
appears in receipts or history handoffs.

### Operator-feedback turns (`operatorFeedback`)

A turn request may carry one optional
`operatorFeedback: { text, consentAcknowledged: true }` value: steering text
the user typed mid-run, sent to the provider as a conversation continuation
instead of tearing the run down. Its closed grammar: 1–**500 characters**,
NFKC-normalized, rejecting control/bidi/zero-width characters (the goal-text
character policy), and non-whitespace content required.

Feedback is **new outbound user content**, so the bounded consent segment of
ADR 0004 must name it: the segment consent copy must state that mid-run
steering text the user types is sent to the provider under the same
remote-content consent as the goal. The protocol carries a literal
`consentAcknowledged: true` flag that only the workspace consent surface may
set after showing that copy (the copy change ships in the workspace wave;
the protocol is fail-closed today: a request whose flag is absent or not
literally `true` does not parse, so no unconsented feedback can be
serialized or dispatched). Feedback consumes one ordinary provider turn
within the unchanged 8-turn budget, consumes no mutation or visual budget,
and grants none: local execution policy continues to prove every edit
against the reviewed goal text only. Feedback cannot select a region, file,
treatment, or parameter value; steering that needs new authority still
requires a goal edit, which still breaks the segment exactly as ADR 0004
specifies. Stop semantics are unchanged.

### Streamed turn transport (NDJSON)

A turn may be transported as a bounded NDJSON event stream instead of one
blocking JSON reply. The browser opts in per turn by subscribing a stream
listener (which sends `Accept: application/x-ndjson`, the established
companion streaming idiom); the blocking JSON reply remains the default and
the automatic fallback whenever the companion does not stream, and the server
commits to the stream only after the pre-dispatch JSON failure surface
(consent, flag, nonce, admission, rate limit) has passed. Live-evaluation
turns stay blocking because their dispatch-count evidence rides response
headers.

The closed event grammar is
`{ kind: 'status' | 'intent-delta' | 'proposal' | 'terminal', seq }`:

- at most **64 events** per turn, `seq` strictly contiguous from 1, and a
  fixed per-event byte cap (the `proposal` event alone may use the 1 MiB
  turn-JSON budget);
- `status` carries only the closed stage enum (`preparing`, `request-sent`,
  `provider-response`, `validating`) — one honest pair per real provider round
  trip, and all stage copy stays enum-driven local strings;
- `intent-delta` carries bounded model-authored display text: each delta is
  control/bidi/zero-width-free, the concatenation is capped at the
  280-character intent limit, and the browser proves the concatenation equals
  the digest-bound envelope `intent` exactly — otherwise the whole turn fails
  closed rather than leaving substituted “Agent says” text on screen;
- exactly one `proposal` event carrying the complete blocking envelope, which
  the browser re-validates byte for byte like the blocking path (protocol
  parse, run/turn/observation binding, model pin, narration-domain digest);
- exactly one final `terminal` event (`proposal` on success, or `failure`
  with a closed local code replacing the blocking path's HTTP status).

An unknown kind, out-of-order `seq`, over-budget event, malformed or blank
line, event after the terminal, or truncated stream **aborts the read and
classifies conservatively as the existing “sent or may have been sent”
outcome**: the workspace has already recorded the conservative transfer state
and consumed consent before dispatch, so the failed turn reuses the ADR 0004
recovery states and fresh-consent requirement with no new states and no
retriable downgrade. Streaming changes transport legibility only: no budget,
consent boundary, digest domain, or receipt redaction guarantee moves.

### Response correlation

Narration-free, non-spatial responses keep their exact V1 proposal digest,
byte for byte, and rectangle advisories keep the ADR 0004
`agent-response-review-advisory-v1` digest. When a response carries intent or
expectation, its `actionDigest` moves to the domain-separated
`agent-response-narration-v1` digest over
`{ expectation, intent, proposal, reviewProposalV2, version }` canonical JSON.
The browser recomputes and compares this digest before display, so the “Agent
says” text and the expectation cannot be substituted independently of the
proposal within one response. Correlation is integrity for display, not
authority: a matching digest changes nothing about what may execute.

## Invariants

1. **Zero authority.** Intent and expectation appear only on the response
   envelope. The argument grammar (`dangerousArgumentKey`), the provider-turn
   narration splitter, and the execution policy each independently reject
   narration keys inside arguments; execution-policy inputs never read either
   field. Operator feedback reaches only the provider instruction text; goal
   proofs never consult it.
2. **Receipts stay closed.** `buildAgentRunReceiptV1` accepts only exact own
   keys at every level; any input carrying `intent`, `expectation`, or
   `operatorFeedback` — at the top level, in counts, terminal, journal
   entries, or read results — fails to parse, so no receipt, receipt JSON, or
   receipt Markdown can ever contain narration or feedback text. The
   local-region history handoff grammar is likewise unchanged and closed.
3. **Consent is fail-closed.** `parseAgentTurnRequestV1` rejects feedback
   without the literal consent flag, on both the browser and companion sides
   of the wire, before any serialization toward the provider.
4. **Budgets are literally unchanged.** No constant in `agentRunProtocol.ts`
   changed value; feedback turns are ordinary turns; narration adds no turn,
   mutation, observation, journal, or request capacity.
5. **Digest compatibility.** Absent narration, every existing digest and
   fingerprint is byte-identical to ADR 0004 behavior.

## Alternatives considered

### Let provider prose accompany function calls

Rejected. `rejectOutputTextWithFunctionCalls` stays on. Free prose is
unbounded, unsanitizable in place, and reads as authority. The intent field is
the opposite: bounded, sanitized, envelope-scoped, and visibly labeled as
model text.

### Record narration in receipts for auditability

Rejected. Receipts are the identity-free durable artifact; model-authored text
in a receipt would launder unaudited narration into exports and later-turn
context. The journal's enum codes remain the audit trail.

### Treat operator feedback as a goal amendment

Rejected. Goal edits deliberately break the consent segment and re-anchor
authority proofs. Feedback is the complementary channel: steering without new
authority. Making feedback authoritative would let a 500-character mid-run
message expand what can execute without the fresh-consent boundary.

### Validate expectation semantics in the protocol

Rejected here. Binding a metric grammar into the wire parser would couple two
release lanes and tempt the protocol into scoring — an execution-adjacent
concern. The protocol guarantees only that the token is small, well-formed,
plain JSON; the scoring contract owns the rest.

## Consequences

The Agent Run surfaces gated behind `__LOCAL_AGENT_RUNS__` can show a bounded
“Agent says” line per proposal (via the conversation projection's `agentSays`
field), a future expectation check can compare predictions against local
numeric inspections without new provider authority, and an operator can steer
a live run within the existing turn budget after acknowledging the named
consent scope. The provider tool schemas advertise the two optional narration
properties on every declared function; the declaration count and the
14-declaration complexity bound are unchanged. Rollback is deletion-safe:
ignoring `intent`/`expectation` on responses and rejecting `operatorFeedback`
on requests restores the exact ADR 0004 wire behavior, and stored artifacts
are unaffected because none of the three fields is ever persisted.

The streamed transport gives those same surfaces live turn progress and a
progressively rendered “Agent says” line through a small typed consumer API
(`AgentCompanionStreamEvent` via `requestAgentCompanionTurn`'s
`onStreamEvent`), without any new recovery state: subscribers receive only
closed status stages and integrity-checked intent deltas, never the envelope
or provider text.

Evidence is protocol/provider tests only: sanitization and bounds
(protocol), narration split and digest correlation (provider turn),
narration-as-argument rejection and the feedback gate (execution policy),
receipt-redaction proofs (receipt tests), and the stream grammar's
fail-closed matrix (companion-boundary and dev-plugin tests). This ADR makes
no provider-quality or deployment claim, and no contract in this document is
runtime execution evidence.

> **Pointer (2026-09-04):** ADR 0074 (`0074-*.md`, Canvas Reply cr8) clarifies this record's narration boundary for measured critic voices on displayed frames; it adds no authority.
