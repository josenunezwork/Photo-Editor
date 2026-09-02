# ADR 0060: Per-Document Interactive Review

## Status

**Accepted 2026-08-27** by the AX round orchestrator under delegated authority. The
number is confirmed against sibling reservations: `docs/adr/` is contiguous through
0046 and then 0056–0057; 0019 was never minted and is a permanent gap; **0047–0053
stay reserved for the Frontier M2–M7 program**; 0054 is released and 0055 remains
conditionally assigned to the IMP61D spec; and 0058–0065 are assigned as one block
to the Agent Experience program by `.codex/north-star-agent-experience.md` §4. This
record takes 0060 from that block, and no sibling AX record claims it.

This record was provisional in the way [ADR 0056](0056-bounded-transport-retry-on-rate-limit.md)
describes itself, pending owner confirmation. **Confirmed 2026-08-28**: AX17's first attempt
found the suggested fourth profile absent and stopped rather than build authority-changing
behavior against an unconfirmed record (recorded in `.codex/ax17-project-fanout.md`). The
orchestrator then minted `project-review-l` exactly as Decision 1 specifies —
`id: 'project-review-l'; surface: 'agent-run'; proofRule: 'each-target-review'`, with
`maxTargets: 24` and `maxMutationsPerTarget: 4` — in `agentAuthorityProfile.ts`, with `project-l`
verified byte-identical by an exact-value test. AX17 must still record any further deviation
against the fan-out product decisions below (§3.2 onward) in its own `.codex/` spec.

## Context

Cross-document work today is batch-only. The one project-scale authority profile is
`project-l` (`src/lib/automation/agent/agentAuthorityProfile.ts:7`, frozen identically
at `:47`):

```ts
  | Readonly<{ version: typeof AGENT_AUTHORITY_PROFILE_VERSION; id: 'project-l'; surface: 'project-batch'; maxTargets: 1000; maxMutationsPerTarget: 16; maxMilestoneTargets: 25; proofRule: 'canary-target-milestones' }>;
```

Its proof rule reviews a *canary*, then lets the batch run against the remaining
targets under milestone sampling. No provider turn ever executes per-document inside
a batch, and no interactive surface walks a project.

Two measured facts shape what this ADR actually supersedes:

- The file's own header (`agentAuthorityProfile.ts:1`) is the standing caveat:
  `/** Wire-only authority profiles. A parsed profile is a policy description, never consent. */`
  `parseAgentAuthorityProfile` (`:50-53`) resolves only by `id` against the frozen
  record, so **adding a fourth profile is additive** and disturbs nothing.
- `proofRule: 'canary-target-milestones'` is enforced **nowhere at runtime**. Its
  sole runtime consumer asks only whether the profile is `interactive-s`
  (`src/lib/automation/agent/agentExecutionPolicy.ts:56-58`,
  `agentProfileRequiresReviewAfterEveryMutationV1`). The boundary this ADR
  supersedes is therefore **prose and wire shape, not code** — which makes writing
  it down more important, not less: the written position is the only fence there is.

## Decision

The shared consent doctrine of the AX authority round applies: a decision may be
**narrowed, counted, and made revocable**; it may not be **deleted**. An operator
who could refuse a thing before must still be able to refuse it, with fewer
gestures, and must be able to see how many gestures the harness is spending on
their behalf.

1. **Supersede by addition, not by edit.** Interactive per-document review is a
   **fourth** authority profile — suggested
   `id: 'project-review-l'; surface: 'agent-run'; proofRule: 'each-target-review'` —
   added to the closed union and the frozen `profiles` record. `project-l` at
   `agentAuthorityProfile.ts:7` and `:47` stays **byte-identical**, so the existing
   batch path and its parse table are untouched. `canary-target-milestones` is
   explicitly the rule the new profile does **not** use, because it proves the
   *canary*, not the *target*: approval of the canary is evidence about one
   document, and this profile's whole point is that every target gets its own.
2. **Fan-out is harness-driven and mints no tool.** The traversal is local code; the
   provider sees one document per turn and never learns the target list. No
   provider tool declaration is added:
   `MAX_AGENT_PROVIDER_TOOL_DECLARATIONS_V1 = 20`
   (`src/lib/automation/agent/agentProviderTurn.ts:502`), the fixed set is 17 plus
   one conditional plan declaration, headroom is 2, and Frontier M6 owns the raise.
   A design that seems to need a declaration stops and escalates instead.
3. **Per-target review is ADR 0008/0010 review timing applied per target,
   unchanged in kind.** The canary's approval authorizes the canary. It does not
   authorize target 2. Each target's review is the same review the interactive
   surface performs today, at the same points, with the same refusal paths.
4. **Literal ceilings, printed here so a later widening is a visible edit against
   this document** (ADR 0022's mechanism): the new profile declares
   `maxTargets: 24` and `maxMutationsPerTarget: 4`. Both are interactive-scale
   numbers on purpose. `project-l`'s `maxTargets: 1000` / `maxMilestoneTargets: 25`
   are batch numbers and the wrong order of magnitude for a surface where a human
   reviews every target — and `MAX_DOCUMENT_TABS = 24`
   (`src/lib/document/documentTabs.ts:22`) makes anything above 24 unreachable for
   interactive fan-out anyway. `maxMutationsPerTarget: 4` matches the interactive
   default mutation grant (`AGENT_RUN_DEFAULT_BUDGET_V1.maxMutations`,
   `src/lib/automation/agent/agentRunProtocol.ts:126-130`).
5. **Per-target budgets; nothing pools.** Each target's segment mints its own
   ADR 0020/0022 grant. Unused mutations on target N do not carry to target N+1;
   the worst case per target is the same as the worst case of one ordinary run.
6. **Stop semantics.** Aborting at target N leaves targets N+1…M untouched, and the
   operator is shown the boundary: which targets completed and were reviewed, which
   target was in flight, and that the rest were never opened. There is no silent
   partial continuation and no automatic resumption past a stop.
7. **Relationship to ADR 0036 (user-initiated File System Access write-back):
   none.** Per-target work is reviewed in-app; existing write-back consent is
   unchanged and is not widened by traversal. Walking many documents does not
   aggregate into a filesystem grant.
8. **What this ADR deliberately does not number.** The histogram/chroma
   outcome-assertion widening — "Histogram bins, clip shares, and chroma
   percentiles stay out on purpose: they are diagnosis surfaces, not outcome
   targets" (`src/lib/automation/agent/agentOutcomeAssertion.ts:88-92`) — has no AX
   ADR number and must not be given one. If a lane needs those metrics as outcome
   targets, the change is an **amendment to ADR 0031**, which admitted the six
   neighbouring metrics, not a new AX record. This refusal is recorded here because
   per-target verification is where the temptation will arise.

## Alternatives considered

**Edit `project-l` in place (change its `proofRule` or shrink its ceilings).**
Rejected. It would silently change the meaning of every existing batch policy and
persisted wire value that names `project-l`, and it would destroy the record of what
the batch surface was before AX. Supersession here is addition.

**Reuse `canary-target-milestones` with a per-target UI.** Rejected. The proof rule's
name states its semantics — canary proof plus milestone sampling — and reusing it
for each-target review would make the wire description lie about the review actually
performed. A profile is "a policy description, never consent"
(`agentAuthorityProfile.ts:1`); descriptions must stay true.

**Adopt batch ceilings (`maxTargets: 1000`) for the interactive profile.** Rejected
on both grounds in decision 4: a human cannot review a thousand targets, and the tab
ceiling makes it unreachable. Printing small literals keeps the widening visible.

**A provider-visible target list or a fan-out tool declaration.** Rejected —
decision 2. The provider's view stays one document per turn; the headroom argument
alone forbids the declaration, and Frontier M6 owns the cap.

## Consequences

- "One goal walks a project, and I review each document" becomes an authority shape
  the app can honestly offer, at interactive scale, with per-target consent.
- The batch surface, its policy vocabulary, and every persisted `project-l` value
  are byte-unchanged.
- The new profile's ceilings are deliberately small; raising them is a visible,
  reviewable edit against this document, not a tuning knob.
- A future lane that wants sampled (non-per-target) review at interactive scale must
  come back for its own ADR — that would be review-timing movement this record does
  not authorize.

## Verification boundary

Future lanes' tests must pin: the fourth profile's exact frozen literals (including
`maxTargets: 24` and `maxMutationsPerTarget: 4`); that `project-l` parses
byte-identically to today; that the traversal dispatches at most one document per
provider turn and never serializes the target list provider-ward; that stop at
target N provably leaves N+1…M unopened; and that the tool-declaration count is
unchanged (the existing `fixed.length + 1 ≤ cap` CI invariant continues to hold).
This document does not claim the fan-out ledger's storage, the hub UI, or any
scheduling behaviour, and it does not establish that the feature fits current bundle
runway.

## Rollback

Remove the fourth union member and its entry in the frozen `profiles` record; the
parse table falls back to refusing the id, which is the fail-closed default. No
persisted data cleanup is required: profiles are wire-only descriptions, and no
grant, consent, or budget object created under this ADR survives a session.

## References

- [ADR 0008: Graduated Agent Authority](0008-graduated-agent-authority.md)
- [ADR 0010: Session Operation Allowlists](0010-session-operation-allowlists.md)
- [ADR 0020: Agent Mutation-Budget Economics](0020-agent-mutation-economics.md)
- [ADR 0022: Plan-Scoped Budgets](0022-plan-scoped-budgets.md)
- [ADR 0031: Model-Facing Outcome and Policy Feedback](0031-model-facing-outcome-and-policy-feedback.md)
- [ADR 0032: Stable Goal-Independent Tool Declarations](0032-stable-goal-independent-tool-declarations.md)
- [ADR 0036: User-Initiated File System Access Write-Back](0036-user-initiated-file-system-access-write-back.md)
- [Automation and LLM Tooling](../AUTOMATION.md)
- [Project guardrails](../../AGENTS.md)
