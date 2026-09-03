# ADR 0066: The Centaur Turn — a Scoped Human Edit Window Inside a Live Run

## Status

**Accepted 2026-08-27** by the AX round orchestrator under delegated authority. The
number is confirmed against sibling reservations: `docs/adr/` is contiguous through
0046 and then 0056–0057; 0019 was never minted and is a permanent gap; **0047–0053
stay reserved for the Frontier M2–M7 program**; 0054 is released and 0055 remains
conditionally assigned to the IMP61D spec; 0058–0065 are assigned as one block to
the Agent Experience program by `.codex/north-star-agent-experience.md` §4, and
0066 sits immediately above that block. It was assigned to this decision by the
orchestrator amendment of 2026-08-27 recorded in the north-star §4 table and in
`.codex/ax4-authority-round.md`, after the AX31 lane stopped and escalated rather
than minting a number unilaterally; the same amendment released 0063 and 0064
unused. One earlier refusal is restated so 0066 is not misread as its home: the
histogram/chroma outcome-metric widening has no AX number and remains an amendment
to ADR 0031, not this record. No sibling AX record claims 0066.

This record is provisional in the way [ADR 0056](0056-bounded-transport-retry-on-rate-limit.md)
says of itself: no lane has yet exercised the decision, the implementing lane (AX31)
must record any deviation against it in its own `.codex/` spec, and the record is
not final until the owner confirms it.

## Context

Some things the agent structurally cannot do — no pixel hands, no colour authoring,
bounded spatial authority. When it meets one, it reports a capability gap, and the
run **ends** (`src/ui/automation/AgentRunWorkspace.tsx:2327-2340`):

```tsx
      if (proposal.kind === 'capability-gap') {
        ...
        addTimeline('capability-gap-' + proposal.reasonCode, 'rejected', turn);
        setStage('finished');
        return 'finish';
      }
```

`report_agent_capability_gap` is already one of the fixed ADR 0032 declarations,
with `reasonCode` closed to
`unsupported-command | missing-observation | local-companion-unavailable`
(snapshot-pinned in `agentProviderTurn.test.ts.snap`). No new declaration is minted
by this ADR — the cap argument of `MAX_AGENT_PROVIDER_TOOL_DECLARATIONS_V1 = 20`
(`src/lib/automation/agent/agentProviderTurn.ts:502`) applies in full.

The reason a human cannot simply pick up the brush mid-run is the **document
fence**: the identity watcher (`AgentRunWorkspace.tsx:1877-1906`, core at
`:1887-1893`) fires `clearRunForDocumentChange` (`:1808`) on any operator document
change, and that clear is not soft — it aborts the controller, nulls the run
bindings, empties the journals, and lands on `document-changed-during-action`.
A human edit mid-run is exactly what it exists to catch.

The second thing at stake is **revertibility**. The rollback offer refuses whenever
any command sits above the run's own
(`src/lib/automation/agent/agentRunRollback.ts:412-415`):

```ts
  // The single most important refusal: anything committed after the run's
  // last proven mutation would be silently eaten by an undo of any depth.
  if (history.commandsAboveFirstRunMutation > runMutationCount - 1)
    return refuse('foreign-commands-after-run');
```

and the module docblock (`:64-66`) makes the reach explicit: the whole offer is
refused "at every index including partial ones" — step rewind dies with full
rollback. A human step inside a run therefore permanently costs that run its own
undo offer. `AgentRunWorkspace.tsx:5135-5144` holds that "deleting a human decision
point is new agent authority that needs its own ADR"; read in the mirror, removing
a human *recovery* affordance needs one too. This is that ADR, for both movements
at once: the fence exception and the disclosed loss.

## Decision

The shared consent doctrine of the AX authority round applies: a decision may be
**narrowed, counted, and made revocable**; it may not be **deleted** — and its
corollary here: a *loss* may be accepted by the human who incurs it, never imposed
silently.

1. **Routing.** A capability gap with `reasonCode: 'unsupported-command'`
   **pauses** the run and offers exactly one human edit window. The other two
   reason codes are unchanged and still finish the run.
2. **Human-opened only.** The window opens only by an explicit human gesture on a
   card that has *already stated what the operator loses* (decision 7) — never by
   the agent, a proposal, a setting, or any automatic path.
3. **The fence is scoped, not disabled.** Inside the window the document fence
   narrows to: same document id, same checkpoint epoch, same run id,
   `stage === 'paused'`, strictly forward revision. Every other change still voids
   the run through the unmodified `clearRunForDocumentChange` (`:1808`). The
   suppression precedent (`automationTransientBranchActive`, which blanks the check
   entirely and never re-anchors) is explicitly **not** the mechanism.
4. **The human step is journaled and charges nothing.** The step is recorded with
   a new closed journal side-effect member, `'human-step'`, extending
   `AgentSideEffectV1` (`src/lib/automation/agent/agentRunProtocol.ts:173`,
   currently `'none' | 'visual-observation' | 'mutation' | 'local-region-review'`
   — `'local-region-review'` is the precedent for a human-lane row), with
   `tool: 'none'`. It charges **zero agent mutations**: native History is not the
   agent's authority to spend, and charging the operator's own brushstroke against
   the ADR 0020 grant would invert the authority story.
5. **Single-use and closable.** The window closes on one explicit Done or Cancel,
   on Stop, or on any voiding condition, and is single-use per reported gap. There
   is no standing "human may edit" state, and nothing about the window persists.
6. **Continuing re-proves everything.** After Done, continuing requires a fresh
   exact preview and fresh consent, obtained by invalidating preview authority —
   the same re-preparation any document change forces today. Nothing the agent held
   before the window (preview authority, pending proposal) survives it.
7. **The loss is disclosed before the gesture, and the affordance's removal is the
   authorized part.** A run that has taken a centaur step **cannot offer rollback
   or step rewind at any index** (`agentRunRollback.ts:412-415`, and `:64-66` for
   the every-index reach). The card must say so *before* the window opens, in
   copy, naming the surviving path truthfully: native History still holds every
   command and the operator can undo them one at a time — that is the only promise
   the UI may make (the shipped refusal copy at `:109-112` already words it:
   "Rolling back would also undo them, so rollback is unavailable; use History
   instead."). Opening the window is the operator accepting that trade for this
   run.

## Alternatives considered

**Keep ending the run on `unsupported-command` (status quo).** Rejected as the only
behaviour: it makes every structural gap terminal, which is precisely the AX
friction being addressed — but it remains the behaviour for the other two reason
codes and whenever the operator declines the window.

**Suppress the identity watcher for the window (reuse the transient-branch flag).**
Rejected. `automationTransientBranchActive` blanks the check and never re-anchors;
a window built on it survives the brushstroke and then dies at the run-entry fence
on Continue. The fence must be *narrowed with its checks live*, not switched off.

**Journal the human step as `sideEffect: 'mutation'`.** Rejected — it would charge
the operator's own edit against the agent's mutation authority (decision 4) and
make the receipt claim the agent edited when it did not.

**Preserve rollback by checkpointing around the human step.** Rejected. The
rollback proof rests on the run's commands being the contiguous top of History;
a checkpoint cannot make a foreign command un-foreign without new snapshot
machinery and a new proof, which would be a far larger authority and storage
change than this record. The honest shape is disclosure, not simulation.

**A multi-use or standing window.** Rejected. Single-use per gap keeps the
exception countable and the consent doctrine's "counted" clause honest; a standing
window is a disabled fence with better marketing.

## Consequences

- A capability gap becomes survivable: the human contributes the one step the
  agent cannot take, inside a fence that still binds document, epoch, run, stage,
  and direction.
- The run's own rollback and step-rewind offers are permanently refused after a
  centaur step, by the unmodified `foreign-commands-after-run` proof — disclosed
  in advance, accepted by the opening gesture, and never presented as a bug.
- Fail-closed remains the default on every path except one human-minted,
  single-use, same-document window; no persisted state is created anywhere.
- The provider's view is unchanged: no new declaration, no new arguments, and the
  human step's journal row is a closed local fact, not free text.

## Verification boundary

Future lanes' tests must pin: that only `unsupported-command` routes to `paused`
and the other two codes still finish; that the window opens only from the human
gesture and never from a proposal or automatic path; every voiding edge in
decision 3 (foreign document, epoch change, run change, stage change, backward
revision); that the `'human-step'` row scores `mutation: false` in journal
accounting and consumes no grant; single-use-per-gap; that Continue is impossible
without fresh preview and consent; and that the pre-open card names the rollback
loss. The rollback module itself is **byte-unchanged** — its refusal is the
behaviour this ADR discloses, not one it edits. This document does not claim the
window's UI, its bundle placement, or that any of this fits current runway.

## Rollback

Delete the window module and the routing branch so `unsupported-command` returns to
`setStage('finished')`; drop the `'human-step'` enum member. No persisted state is
created, so no data cleanup is needed; receipts written while the feature lived
remain parseable because the member is additive.

## Amendments

> **Amendment — keyless Instant sessions with restore-backed review windows (2026-09-03; Canvas Reply cr4, minted with [ADR 0070](0070-keyless-instant-sessions.md)).**
>
> **ADR 0065 and ADR 0066 — durable trust and consent doctrine.** Record that Instant is a non-durable, non-graduating posture. Its decision is narrowed, counted, and continuously revocable; no ambient gesture resolves reversal; and any disclosed loss of agent rewind caused by a hand edit is accepted by that hand edit while native History remains.
>
> Source: `.codex/cr4-undo-is-the-consent.md` § 2; program: `.codex/north-star-canvas-reply.md` § 5, § 11.9.

## References

- [ADR 0004: Agent Runs](0004-agent-runs.md)
- [ADR 0009: Legible Agent Runs](0009-legible-agent-runs.md)
- [ADR 0010: Session Operation Allowlists](0010-session-operation-allowlists.md)
- [ADR 0020: Agent Mutation-Budget Economics](0020-agent-mutation-economics.md)
- [ADR 0023: Standing Preview Consent (plan-scoped)](0023-standing-preview-consent.md)
- [ADR 0026: Repair Attempts Refund Mutation Authority On Proven Revert](0026-repair-attempts-refund-on-proven-revert.md)
- [ADR 0031: Model-Facing Outcome and Policy Feedback](0031-model-facing-outcome-and-policy-feedback.md)
- [ADR 0032: Stable Goal-Independent Tool Declarations](0032-stable-goal-independent-tool-declarations.md)
- [Automation and LLM Tooling](../AUTOMATION.md)
- [Project guardrails](../../AGENTS.md)
