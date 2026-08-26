# ADR 0056: Bounded Transport Retry on Rate Limit

## Status

**Accepted 2026-08-26** by the orchestrator under delegated authority. The number
is confirmed: 0047–0053 stay reserved for Frontier M2–M7, 0054 was released by
IMP61B, and 0055 remains assigned to the IMP61D spec.

**What is accepted here is the refusal, not a retry.** This ADR adds no retry,
timer, backoff, `Retry-After` parser, or extra dispatch; it records why automatic
retry stays refused and fixes the *description* of the failure so an operator can
act on it. The conditions listed below are what a future change must satisfy
together before the refusal is revisited — they are a gate, not a roadmap, and
none of them is scheduled.

The orchestrator's own reasoning for accepting the refusal: `rate-limited` is a
*shared* outcome code covering hosted quota/admission and local companion pacing,
not only an upstream HTTP 429. A retry keyed to it would therefore retry
conditions that are not transient at all, while the shipped consent copy promises
no automatic retry. Making the failure honest is the correct cheap fix; making it
retry is a consent and budget change that must move as one piece.

The IMP61 round originally assigned 0056 provisionally. No pre-existing `0056-*`
ADR occupied the number when this record was created, and [accepted ADR
0057](0057-layer-mask-goal-grammar.md) records 0056 as IMP61E's assignment,
but this record is not Accepted until the owner confirms it.

## Context

Agent Run has three remote provider routes: the local companion, the hosted
transport, and the agentic artifact's BYO-key browser transport. All three
collapse failures into the same closed workspace taxonomy, and the single
outer catch in `src/ui/automation/AgentRunWorkspace.tsx:5045-5064` stops the
run after emitting the failure. A direct browser-provider HTTP 429 becomes
`rate-limited` at
`src/lib/automation/provider/agentBrowserProviderTurn.ts:281-305`.

The shared `rate-limited` code is an outcome classification, not a retry
instruction. Its origin has already been erased by the time the workspace sees
it:

- the browser route can produce it from a direct provider HTTP 429;
- the hosted route uses it for upstream provider limiting, hosted daily quota,
  and short-window admission limiting; and
- the local companion can use it for local pacing before provider dispatch or
  for an upstream provider response.

A workspace rule such as `code === 'rate-limited'` therefore cannot distinguish
"this exact transport response invited another attempt" from quota exhaustion,
local admission refusal, an uncertain dispatch, or a model/provider failure.

Retry also changes consent and displayed cost arithmetic. The browser seam
spends one grant unit before dispatch at
`src/ui/automation/runWorkspace/browserProviderTransport.ts:117-140`. The
grant implementation deliberately does not refund a network failure
(`src/lib/automation/agent/agentBrowserProviderConsent.ts:168-200`) because the
bytes may already have left. Retrying at that seam would spend another unit;
retrying inside the turn would instead widen what one unit buys.

The ordinary browser/provider runner admits at most two logical requests per UI
turn (`MAX_AGENT_PROVIDER_REQUESTS_PER_TURN_V1` at
`src/lib/automation/agent/agentProviderTurn.ts:517-522`): the initial response
and at most one taught corrective response. The hosted transport has an outer
ceiling of three requests, but the current two-round runner performs repairs
inside those two rounds; the third slot is headroom, not an already-spent
semantic-repair request. Reusing it for transport retry would still make the
operator-facing two-request maximum false unless retry attempts had a separate,
declared budget.

The shipped contract refuses automatic retry:

- `src/ui/automation/runWorkspace/AgentRunSettingsDisclosure.tsx:376-383`
  states the two-request maximum and no automatic transport retry for the
  companion/hosted disclosure;
- the actual browser-provider arming and preview-consent surfaces are
  `AgentBrowserProviderControl.tsx:156-174` and
  `AgentRunStreamRegion.tsx:252-263,325-335`; and
- `docs/AUTOMATION.md:712,1233` states the no-retry rule for the general and
  BYO-key browser paths.

The browser-provider turn also has one 45-second whole-turn client deadline.
Any future delay and retry would have to remain inside it. The deadline stops
the page's wait and settles the local turn; it is not evidence that provider
generation or billing stopped.

## Decision

Agent Run does **not** automatically retry a failed transport. A
`rate-limited` outcome stops the current run, and no further request is made
automatically. The operator may wait, inspect the current document, prepare a
new exact preview, review consent again, and begin a new run. The failure copy
must not promise that the same run can resume or that the next request will
succeed.

The Cliff 2 slice of IMP61E changes only the terminal failure explanation. It
does not add a timer, backoff, `Retry-After` parser, transport attempt,
request-budget exception, grant refund, or same-run resume path.

### Acceptance standard for any future retry proposal

A future ADR amendment may authorize automatic retry only when one change meets
all of these conditions:

1. **Consent says exactly what happens.** The pre-dispatch copy states the
   eligible failure, maximum extra attempts, delay rule, cost/quota uncertainty,
   and budget charged. Companion/hosted and browser-specific consent surfaces
   change in the same implementation, together with both no-retry passages in
   `docs/AUTOMATION.md`.
2. **Logical requests and transport attempts have separate budgets.** The two
   logical protocol rounds remain independently capped. Retry attempts have
   named per-turn and per-run ceilings, and every displayed maximum includes
   both numbers without treating one as the other.
3. **Every retry is visible before dispatch.** The timeline records a closed
   retry code, bounded attempt number, and bounded delay before another request
   leaves. Receipts and telemetry retain counts and closed codes only, never
   provider prose, response bodies, credentials, or raw headers.
4. **Eligibility is a closed transport fact.** The transport produces a new
   structured disposition where exact status, phase, and origin are still
   known. Retry is never inferred from error text or from the shared
   `rate-limited` code. Only an exact upstream HTTP 429 known to have arrived
   before any model output can qualify. Hosted quota or admission responses
   and local pacing remain terminal even when they currently collapse to
   `rate-limited`. Timeouts, aborts, network uncertainty, 408, every other 4xx,
   5xx, malformed envelopes, invalid plans, and any response that may contain
   model output remain terminal.
5. **Grant semantics are explicit.** A seam-level retry cannot silently spend a
   second outbound-turn grant. An in-turn retry cannot silently widen what one
   grant buys. Whichever model is chosen is stated in consent and pinned in
   tests, including failure and Stop races.
6. **Route parity is proved or deliberately rejected.** Direct provider 429,
   hosted daily quota, hosted short-window admission, local companion pacing,
   and local upstream limiting are not treated as interchangeable. Any route
   divergence is named and justified rather than hidden behind the common
   failure code.
7. **Delay and amplification are bounded.** The delay is finite and abortable,
   a per-run ceiling prevents retry storms, and all waiting plus attempts stay
   inside the existing 45-second whole-turn deadline. Stop cancels the delay and
   wins before another request leaves.
8. **The operator can distinguish transport from model failure.** Copy,
   timeline, tests, and receipts never describe a malformed or refused model
   result as a transport retry, and never describe a retryable transport
   disposition as model failure.
9. **Cost claims remain non-claims.** Copy says an additional attempt may spend
   quota or money. It does not claim a 429 is transient, unbilled, safe to
   repeat, or guaranteed to succeed.

If any condition is absent, the default remains the terminal failure adopted by
this decision.

## Options Considered

### Keep terminal failure and improve the recovery copy

Chosen. It preserves the existing consent promise, logical-round budget, grant
semantics, route parity, and whole-turn deadline. It also tells the operator
that the run stopped, nothing further will happen automatically, and a new
exact preview is the next actionable step.

### Retry every shared `rate-limited` outcome

Rejected. The code conflates distinct causes and no longer contains enough
phase information to decide safely. It could amplify a daily-quota denial or a
local admission refusal just as easily as it could repeat a direct provider
429.

### Retry only the BYO-key browser route

Rejected. It would create route divergence and change the meaning of the
browser grant without updating the actual browser arming and consent surfaces.

### Spend the hosted transport's third request slot

Rejected. That slot is transport headroom, not a declared retry budget. Using
it would make the displayed two-request maximum incomplete and would not solve
browser, companion, eligibility, consent, or per-run amplification.

### Add an explicit human Try Again action

Deferred as a potentially honest future alternative. A fresh gesture is easier
to explain than an automatic retry, but it still needs exact stopped-run
semantics, request and cost budgets, current-document review, and route-specific
consent. It is not implemented by this ADR.

## Consequences

- A single remote failure, including `rate-limited`, can still end a run.
- The operator gets an actionable terminal explanation without a hidden second
  dispatch or an unannounced grant spend.
- A 429 is not claimed to be transient, and preparing a new preview is not
  claimed to make the next request succeed.
- The change does not alter provider payloads, the declaration catalog, local
  mutation authority, stored data, wire schemas, or billing behavior.
- A future retry implementation is intentionally larger than a one-line catch:
  it must carry typed eligibility, budgets, consent, timeline evidence, route
  parity, deadline behavior, and privacy tests together.

## Rollback

The terminal behavior needs no rollback because it did not change. Removing
this provisional record would not require restoring the less-informative old
failure copy. There is no retry state, timer, schema, grant migration,
persisted data, or transport behavior to roll back.

## References

- [ADR 0032: Stable Goal-Independent Tool Declarations](0032-stable-goal-independent-tool-declarations.md)
- [ADR 0046: BYO-Key Browser Provider Transport](0046-byo-key-browser-provider-transport.md)
- [Automation and LLM Tooling](../AUTOMATION.md)
- [Project guardrails](../../AGENTS.md)
