# ADR 0058: The Agent Assignment Record

## Status

**Accepted 2026-08-27** by the AX round orchestrator under delegated authority. The
number is confirmed against sibling reservations: `docs/adr/` is contiguous through
0046 and then 0056–0057; 0019 was never minted and is a permanent gap; **0047–0053
stay reserved for the Frontier M2–M7 program**; 0054 is released and 0055 remains
conditionally assigned to the IMP61D spec; and 0058–0065 are assigned as one block
to the Agent Experience program by `.codex/north-star-agent-experience.md` §4. This
record takes 0058 from that block, and no sibling AX record claims it.

This record is provisional in the way [ADR 0056](0056-bounded-transport-retry-on-rate-limit.md)
says of itself: no lane has yet exercised the decision, the implementing lanes (AX6,
and AX9 for resume) must record any deviation against it in their own `.codex/`
specs, and the record is not final until the owner confirms it. Writing "Accepted
… under delegated authority" does not make it owner-accepted.

## Context

There is no object in the app that represents *a project handed to the agent*. A run
is ephemeral component state; resume deliberately **clears** rather than continues
(`src/ui/automation/AgentRunWorkspace.tsx:7308-7315`):

```tsx
          runIdRef.current = null;
          runGoalRef.current = null;
          runDocumentRef.current = null;
          setGoal('');
          setAgentWorkspaceComposerOccupied(false);
          setResultConversation(null);
          setStage('idle');
          setStatusCode('run-cleared');
```

The durable checkpoint that already ships is deliberately powerless. Its schema makes
that a type-level property (`src/lib/automation/project/jobs/interactiveRunCheckpoint.ts:87-92`):

```ts
  readonly reload: Readonly<{
    readonly phase: InteractiveRunReloadPhase;
    /** A parsed checkpoint is metadata only and can never grant execution. */
    readonly executionAuthority: 'none';
    readonly uncertainQuarantine: boolean;
  }>;
```

and the autosave that writes it says the same in prose
(`AgentRunWorkspace.tsx:7108-7110`): "This is intentionally metadata-only; it never
hydrates a proposal or authority back into state." The second precedent for a durable
object that carries no authority is the goal-draft mailbox
(`src/lib/agentWorkspaceGoalDraft.ts:12-18`): "Publishing a draft starts nothing. No
run begins, no plan is prepared, no consent is granted, and no authority of any kind
is transferred."

## Decision

1. **What an Assignment is.** A named, local-only, durable record *above* the run,
   owning an ordered chain of **segments**; each segment is one ordinary run. Its
   minimum fields: an id, the operator-authored name, the brief text, the ordered
   segment ids, and created/updated times. Nothing else. Local outcome summaries per
   segment may be attached; nothing in the record is readable as an instruction to
   execute.
2. **It carries no authority — the load-bearing decision.** The Assignment schema
   must state this as a type-level property the way
   `interactiveRunCheckpoint.ts:90` does: a literal `executionAuthority: 'none'`
   member, so the shape *cannot express* a grant. An Assignment is not consent, not
   a preview grant, not a session allowlist, not a plan approval, not a policy.
   Resuming an Assignment **re-prepares an exact preview and re-consents**: an
   ADR 0023 grant is bound to its run id and dies with it
   (`src/ui/automation/runWorkspace/agentPreviewConsent.ts:95-120`), and nothing in
   this record revives one.
3. **What may persist, and what may not.** Yes: the operator's own brief text (their
   goal text is already retained locally by run history — `GoalComposer.tsx:48-51`;
   the brief obeys the same 2,000-character cap,
   `AGENT_WORKSPACE_GOAL_DRAFT_CHAR_CAP` at `src/lib/agentWorkspaceGoalDraft.ts:35`),
   segment ids, and local outcome summaries. No: provider responses, pending
   proposals, consent objects, session allowlist grants, provider keys, or any live
   authority value from `agentRunProtocol`.
4. **Storage and the erase path: `localStorage`, under a `gimpshop:` key.** The
   reason is the erase-path argument ADR 0014 already made for the policy
   (`docs/adr/0014-tighten-only-agent-policy.md`, its "Storage" section): Erase Local
   Data clears every `gimpshop:`-prefixed key automatically
   (`src/lib/hosted/localPrivacy.ts:29-31`), so cleanup cannot be forgotten. The
   rejected alternative — a new IndexedDB database — would require appending its name
   to `PRIVATE_DATABASES` (`localPrivacy.ts:19-27`), and forgetting that append is
   the known failure mode. The record is bounded: the implementing lane pins literal
   maximum counts (assignments, and segments per assignment) in tests, and raising
   either is a visible edit against those literals (ADR 0022's mechanism).
5. **The Assignment's name never travels provider-ward.** It is user-authored text,
   and the rule of `docs/AUTOMATION.md:1466` — "no user-authored text travels
   provider-ward" — generalizes to it. Only the brief text crosses, and only through
   the existing goal-text path the operator submits, where the existing preflight,
   consent, and policy proof apply unchanged.
6. **Budgets do not accumulate across segments.** Each segment mints its own
   ADR 0020/0022 grant. An Assignment is never a budget carrier: a ten-segment
   assignment is ten separately bounded, separately consented runs, not one
   ten-times-larger run.
7. **Deletion.** Erase Local Data covers the whole record (decision 4). Deleting an
   Assignment does not create a second delete path for run history — deleting run
   history entries stays in Run History, the rule `GoalComposer.tsx:48-51` already
   names.

Deliberately **not** decided here: the close-guard/`beforeunload` question (AX9's own
design), and whether an Assignment ever runs unattended (AX20, under existing grants
only).

## Alternatives considered

**Extend the interactive-run checkpoint into the Assignment.** Rejected. The
checkpoint is per-run, metadata-only by contract, and consumed by a resume path that
clears; overloading it would couple two lifetimes (a run's and an assignment's) that
this decision exists to separate.

**Store the Assignment in a new IndexedDB database.** Rejected for the erase-path
reason in decision 4: a new database name must be hand-appended to
`PRIVATE_DATABASES`, and that append being forgotten is a silent privacy failure. A
prefix-scoped `localStorage` key cannot be forgotten by the erase path.

**Let the Assignment carry a standing consent or allowlist so resume is
click-free.** Rejected outright. ADR 0010 forbids persisting a grant ("Bounded
in-session lifetime; an abandoned tab must not hold a live grant" —
`src/lib/automation/agent/agentOperationAllowlist.ts:99`), and ADR 0014's persistence
argument holds *only because* the persisted object tightens. A persisted relaxation
riding the Assignment would invert both. Durable graduation is ADR 0065's separate,
narrower question.

## Consequences

- Handing the agent a multi-session piece of work gets an addressable object with a
  name, a brief, and a history, without any change to what a single run may do.
- Resume stops meaning "clear"; it means "re-prepare, re-consent, continue the
  chain" — every gesture that guards a run today still happens per segment.
- The record's absence of authority is structural: a parser that accepts an
  Assignment with any authority-like field must fail closed.
- Run history remains the only delete surface for run history; Erase Local Data
  remains the one-stop erase for everything the Assignment stores.

## Verification boundary

Future lanes' tests must pin: the `executionAuthority: 'none'` literal in the parsed
shape (a record with any other value fails to parse); that no consent, allowlist,
plan, or key material round-trips through the store; that resume of an Assignment
never dispatches a provider turn, never prepares a preview, and never re-arms a
grant without the operator's fresh gestures; the literal count caps; and that every
stored key is `gimpshop:`-prefixed. This document does not claim the Assignment UI,
queueing, or scheduling shape — those belong to AX5/AX6/AX9 — and it makes no claim
that any of this is implemented today.

## Rollback

Delete the Assignment module and its `gimpshop:`-prefixed key(s); no migration is
needed because Erase Local Data already clears the prefix and nothing else reads the
record. No wire schema, receipt, consent surface, or provider payload changes under
this ADR, so there is nothing else to restore.

## References

- [ADR 0010: Session Operation Allowlists](0010-session-operation-allowlists.md)
- [ADR 0014: Tighten-Only Agent Policy](0014-tighten-only-agent-policy.md)
- [ADR 0020: Agent Mutation-Budget Economics](0020-agent-mutation-economics.md)
- [ADR 0022: Plan-Scoped Budgets](0022-plan-scoped-budgets.md)
- [ADR 0023: Standing Preview Consent (plan-scoped)](0023-standing-preview-consent.md)
- [Automation and LLM Tooling](../AUTOMATION.md)
- [Project guardrails](../../AGENTS.md)
