# ADR 0074: Critic Voices as Closed Local Copy

## Status

The legacy reviewed-run workspace described here is retired as of 2026-11-13 under [ADR 0101](0101-ask-only-ai-surface.md). This note does not supersede shared contracts or other retained workflows.

**Status: Accepted (2026-09-03)** by the Canvas Reply orchestrator under delegated authority.

The number is not chosen by scanning this directory: 0074 is assigned to the cr8 lane by the
Canvas Reply program's ADR schedule (`.codex/north-star-canvas-reply.md` § 5) and confirmed by
that document's § 11 item 9, which fixes the mint order as ADR 0072 (cr6) → 0073 (cr7) → this
record → 0075 (cr9). The cr8 draft asked for "an ADR 0009 amendment or a 0070+ clarification"
throughout its first revision, because every planning lane asked for 0070; the renumbering and the
change of form are recorded in the spec's own review blockquote. This is a **new ADR**, not an
amendment to ADR 0009: ADR 0009 receives only a one-line pointer to this record.

The body below is the `### ADR draft` of `.codex/cr8-the-critics-speak.md` § 2, minted verbatim;
only the heading, this Status section and the References are the orchestrator's. North-star
§ 11.19 item 2 answers the one question the draft left open — **"ADR 0074's wording is approved as
drafted"** — under the owner's 2026-09-03 delegation, so no wording change was directed. § 11.19
item 3 approves the two correction mappings the "Count" section's candidate clause refers to
(white-balance drift → Auto White Balance, zone-contrast collapse → Auto Contrast, compiled from
the shipped auto-enhance math and verified before offer, every other code voice-only), and item 4
approves the calibration targets that gate them.

## Context

`agentEditCritic.ts` has shipped since AX30 as eight deterministic local critics with closed codes,
exported thresholds, and measurement-only description copy, and with **zero production consumers**
— its own test held the emptiness mechanically. ADR 0009 draws the boundary around *bounded model
narration*: what a provider may say, how it correlates, what consent it needs, and what a receipt
excludes. It contains no literal persona ban, and it does not say whether a repository-authored
label may stand beside a locally computed number.

CR8 wires those critics to three surfaces and gives each finding a named voice. That is adjacent to
ADR 0009's boundary without being inside it, and the difference between "a table the repository
wrote" and "prose a model wrote" is exactly the difference the tree has to keep legible. Hence this
clarification, minted before the wiring lands rather than argued about afterwards.

## Decision

Clarifies the narration boundary drawn by ADR 0009. It permits one local
presentation exception beside, but never inside, bounded model narration:
a repository-authored critic voice table over the eight
`AgentEditCriticCodeV1` codes and deterministic integer evidence. It does not permit
model prose, a free-text persona, or a new provider field.

### Narrow

The vocabulary is closed at build time. Each row is keyed by one shipped critic
code and a closed basis-point band, and renders exactly one existing measured clause
plus one fixed stance word. At most two critic rows render for one candidate frame,
at most one Guard line renders for one committed History command, and at most eight
target rows render in one expanded Jobs digest. Persona labels and stance words are
local UI copy only. They never enter a provider request or response, command argument,
expectation, outcome metric, policy-feedback hint, repair input, receipt prose, taste
record, execution policy, or durable statement about the operator.

The numeric clause is derived only from local `AgentEditCriticReportV1` evidence.
Unknown codes, missing metrics, non-integer magnitudes, an uncalibrated non-clipping
code, or a voice-table coverage mismatch fail closed to measurement-only generic copy
or no row. No provider or model selects a critic, a word, a band, a scale, a preset,
or a parameter.

### Count

One explicit click, tap, or keyboard activation may select one already-authored frame,
one shipped scale, or one candidate compiled from the shipped auto-enhance math. One
explicit Approve gesture — click, Enter/Space, the visible Approve control, or a second touch
on the same still-current target — may then commit the exact displayed correction
through the ordinary checked one-command path. Hover,
focus, inspection completion, frame arrival, pointer release, cache hydration, speech,
and swipe count as zero decisions and zero authority units. Jobs critic rows count as
zero decisions: they are labels over completed local measurements.

### Revoke

Changing critic, frame, document, revision, generation, command identity, proposal
fingerprint, history position, run source, posture, or selected correction revokes the
prior selection before another can exist. Escape, Stop, Clear, close, document replace,
branch, trim, stale evidence, lost pointer ownership, and successful commit revoke it.
A consumed selection cannot commit twice.

Guard suppression is the only persistent interactive state. It is local, expiring,
keyed by a closed critic code, and suppression-only: it can hide one Guard line and any
offer attached to it, but cannot hide the underlying History record, select a value,
grant a command, or revive state after expiry. The operator can clear it, and Erase Local Data removes it through
the existing `gimpshop:` prefix rule.

`AutomationJobCriticReceipt` is bounded local evidence with literal
`executionAuthority: 'none'`. It may contain only closed critic ids, bounded integer
deltas, and closed unmeasured ids. It cannot cause or prevent execution, settlement,
retry, export, Keep, Undo, repair, trust graduation, ledger reordering, or Put Back.

The standing outcome language and authority remain unchanged:
“Matched expectation”, “Not verifiable”, and “This check is advisory. It never keeps
or reverts an edit by itself.” Critics use “not measured” for missing critic evidence.

Any future design in which a critic synthesises a number, chooses without a human
gesture, auto-commits, auto-keeps, auto-reverts, auto-repairs, auto-retries, auto-puts-
back, changes a provider turn, or lets a durable record recreate a live choice is not
covered. It requires a new authority ADR.

## Consequences

- The voice table is a compile-time `Record` over the shipped code union, so a code renamed in the
  evaluator is a type error rather than a silently missing row, and a row added by hand is one too.
- Exposure is a separate gate from implementation. `AGENT_CRITIC_CALIBRATION_V1` ships
  `nonClipping: 'bench-only'` with Guard offers off, so v1 is measurement without suggestion; a
  dated corpus meeting north-star § 11.19 item 4's targets changes that constant in a one-line
  commit and nothing else.
- Every production consumer reaches the evaluator through a literal dynamic import, keeping the
  critics in `agent-learn-lazy` and out of the boot, Canvas, Jobs, Hub and Review Inbox graphs.
  The isolation scan in `agentEditCritic.test.ts` classifies each allowlisted file and holds that
  shape, so widening the allowlist does not weaken what it proves.
- A critic that cannot be described honestly renders nothing. There is no placeholder row, no
  greyed control standing in for an offer that does not exist, and no rounding of a figure the
  evaluator did not emit.

## References

- `.codex/cr8-the-critics-speak.md` — the spec this record was drafted inside (§ 2, § 3.1, § 3.11).
- `.codex/north-star-canvas-reply.md` § 5, § 11 item 9, § 11.19 — the number, the form, and the
  seven owner answers.
- [ADR 0009 — Legible Agent Runs](0009-legible-agent-runs.md) — the narration boundary this record
  clarifies.
- [ADR 0067 — Numeric Verification Evidence](0067-numeric-verification-evidence.md) — an exact local
  record is separate from its advisory verdict, and a verdict approves nothing.
- [ADR 0058 — The Agent Assignment Record](0058-agent-assignment-record.md) — a durable
  non-authority record makes that property type-level.
- [ADR 0066 — The Centaur Turn](0066-centaur-turn-human-step.md) — narrow, count, revoke, and never
  silently delete a decision.
- `src/lib/automation/agent/agentEditCritic.ts` — the eight critics, their thresholds, and the
  standing scope sentence.
