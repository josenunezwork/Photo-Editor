# ADR 0025: Cost Budgets Are Not Authority Budgets

## Status

Accepted. This ADR adds a new cost axis to, and is an amendment of, ADR 0020
(Agent Mutation-Budget Economics) and ADR 0022 (Plan-Scoped Budgets). It does
not change their document-mutation authority decisions.

## Context

Agent Run previously carried provider-cost limits and document-authority limits
in one `AgentRunBudgetV1` object. That made them easy to tune together even
though they answer different safety questions. At the start of this amendment,
the protocol ceilings in `agentRunProtocol.ts:47-52` were
`MAX_AGENT_TURNS = 16`, `MAX_AGENT_MUTATIONS = 8`, and
`MAX_AGENT_VISUAL_OBSERVATIONS = 9`; the live flat grant in lines 64-68 was
`8 / 4 / 5` (turns / mutations / visual observations). Dispatch was throttled
at 1,050 ms in `agentRunBudget.ts:10`, or roughly 57 requests per minute,
against an available 4,000 RPM provider capacity. Gemini planning routes in
`providerDefaults.ts:37` were also deliberately small.

ADR 0020 established that mutation count is an authority boundary. ADR 0022
preserves that boundary for planned work by making an approved plan's
mutations an explicit part of review. Neither decision says that spending more
provider capacity to observe, reason, or prepare a proposal grants more power
to edit a document.

## Decision

Agent Run budgets are classified structurally before their values are tuned:

- **Cost budgets** are provider-capacity settings: turns, visual observations,
  planning rounds, output tokens, and dispatch interval. They may be tuned to
  verified provider capacity without a new authority ADR.
- **Authority budgets** are document-control settings: mutations, the
  `confirmed` requirement, `allowUi` gates, and the command allowlist. They
  remain ADR-governed and unchanged here.

The review question for every budget change is: **does raising it increase what
the agent can change without review?** A cost-budget raise may let the agent
spend more provider capacity looking and thinking, but cannot increase its
unreviewed document authority.

`AgentRunBudgetV1` remains the exact three-key wire and receipt shape:
`maxTurns`, `maxMutations`, and `maxVisualObservations`. Its cost and authority
members are exported as separate frozen budgets and merged only into the
operational grant, so receipt parsing and exact persisted grants remain stable.

## Consequences

- Agent Run can iterate and observe more per target while its document blast
  radius remains unchanged.
- ADR 0020 remains the governing decision for mutation authority, confirmation,
  UI gates, and allowlisted operations.
- Receipts continue to record the exact live grant, including all three wire
  keys, so historical and replay evidence remains auditable.
- Future cost tuning must retain the structural distinction. Any change that
  widens what the agent can change without a further review remains an
  authority change and requires its own ADR.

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
