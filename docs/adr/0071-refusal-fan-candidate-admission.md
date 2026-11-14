# ADR 0071: Refusal Fan Candidate Admission

## Status

The legacy reviewed-run workspace described here is retired as of 2026-11-13 under [ADR 0101](0101-ask-only-ai-surface.md). This note does not supersede shared contracts or other retained workflows.

**Status: Accepted (2026-09-03)** by the Canvas Reply orchestrator under delegated authority.

The number is not chosen by scanning this directory: 0071 is assigned to the cr5 lane by the
Canvas Reply program's ADR schedule (`.codex/north-star-canvas-reply.md` § 5) and confirmed by
that document's § 11 item 9, which fixes the mint order as ADR 0069 (cr3) → 0070 (cr4) → this
record → 0072 (cr6). North-star § 11.18 answer (1) accepts it **as drafted**: one explicit
candidate activation — a labelled press — may narrow the existing keyless refusal into one
checked portable-Look commit under the narrow / count / revoke terms below, and the count stays
the draft's.

The body is the `### ADR draft` of `.codex/cr5-the-fan.md` § 2, minted verbatim; only headings,
this Status section, the Alternatives and the References are the orchestrator's. The draft's own
status line read "not active until the owner confirms it"; the record is minted **Accepted
(2026-09-03)** per § 11 item 9 and § 11.18. This record composes with ADRs 0021, 0024, 0027,
0034, 0042, 0058, 0065 and 0066. It does not amend provider transport or consent. CR5 drafts no
AX27 § 1D.3 amendment; that one is consolidated and orchestrator-owned, and names both
`gimpshop:agentTasteLedger` and `gimpshop:agentFanTaste:v1`.

## Context

ADR 0024 requires a zero-supported local-planner refusal to remain byte-identical. ADR 0027
refuses a value-less clause rather than inventing a number. ADR 0034 admits repository-shipped
plan-preset values only through a reviewed plan step, while the editor also ships an
independently audited portable-Look snapshot catalog. A local refusal can present those closed
choices without turning the refusal into a proposal, but committing a choice needs an explicit
authority rule.

## Decision

1. **Preserve the refusal.** `AgentLocalPlannerTurnV1` and `AgentTurnResponseV1` are unchanged.
   After a `local-planner` result with reason `goal-unmatched` or `no-safe-action`, a local
   presentation wrapper may carry `fanCandidates: readonly AgentFanPresetIdV1[]`. The nested
   refusal object is the exact original object. The wrapper never serializes into a provider
   request, proposal, receipt, checkpoint, saved run, or durable job.
2. **Closed deterministic eligibility.** A candidate ID is namespaced `plan:<AgentPlanPresetIdV1>`
   or `look:<audited portable Look id>`, and the `look:` half is a literal 24-member union
   declared in Fan code and cross-checked against the audited catalog. Eligibility is derived only
   from a versioned exact goal-word table, deduplicated, deterministically ordered, and capped at
   four. The first shipped cut admits the `look:` namespace only; `plan:` admission requires a
   plan-less checked execution path and is a later cut under this same record. Unknown words
   produce an empty array. Unsafe, negated, ambiguous, too-many-step, plan-decision, observation,
   capability, and budget refusals produce no Fan. There is no fuzzy fallback, `opSearch` lookup,
   custom preset, LUT, or model ranking.
3. **Narrow.** The admission exists only on the keyless `runSource === 'local-planner'` seat, only
   for the current document ID/revision and active drawable, only for one candidate resolved from
   the wrapper, and only through the candidate's existing checked executor. A `look:` choice must
   resolve the immutable portable-Look snapshot and checked Look executor. A `plan:` choice, when
   a later cut admits one, must resolve through the shipped preset table and ADR 0021 plan-step
   checks over a plan-less execution path its own spec defines. Tool, operation, target, args,
   label, source snapshot, or revision mismatch refuses with no mutation.
4. **Count.** One Fan session can commit at most one mutation. Seven bracket choices and any
   number of auditions/reel frames cost zero mutation authority and create zero History commands.
   A successful commit creates exactly one native command, one `AgentMutationCheckpoint`, and one
   exact commit witness, then closes the Fan session. A second edit requires a new Fan session.
5. **Revoke.** Before commit, Escape, Stop, a new goal/run, run-source change, active
   document/layer/revision change, visibility loss, or unmount clears the preview and invalidates
   the selection. Blur clears the preview and touch-arming while leaving the inert candidate list
   visible. After commit, ordinary native Undo is the revocation path. No session grant or durable
   grant exists.
6. **The visible choice is the approval.** Desktop click or Enter may commit only the candidate
   whose transient-preview lease is the live installed one for exactly that candidate, and whose
   exact source witness — document object, committed revision, active layer, candidate digest —
   is re-read and unchanged at the instant of activation. On coarse pointer, the first tap
   auditions and the second tap on the same still-current candidate commits. Hover, focus, reel
   landing, divider drag, timeout, swipe, or an unlabelled canvas-half tap never commits.
7. **Taste is advice only.** A separate local exact-schema ledger may count closed pairwise
   attribute poles and rotate the initial cursor. It carries no text, identity, goal, candidate
   ID, run, document, timestamp, or authority. It may not alter candidate membership, ranking,
   final winner, execution, or provider input; malformed data yields catalog order and no write.
8. **Variant handoff is inert.** A Fan may create a session-only, bounded variant draft with
   literal `executionAuthority: 'none'`. It cannot execute, enqueue, export, save, or write
   Library state. CR9 must mint its own witnessed rehearsal/admission before converting a draft
   into runnable jobs.

## Verification boundary

Tests pin the original refusal object's deep equality; the two eligible and all ineligible
reasons; exact coverage of 23 plan IDs and 24 audited Look IDs, with a non-catalog Look id
failing as a **type error** and not merely a null resolve; deterministic goal-to-ID arrays; empty
unknown goals; the four-candidate cap; the shipped cut's `look:`-only filter; zero
history/checkpoint/witness on audition, reel, and bracket; one of each on an exact commit;
stale/unknown/mismatched refusal, including a lease displaced between audition and click;
provider serialization absence; one-commit-per-session; touch second-tap identity; and taste
inability to change membership or select a commit. Deliberately replacing the unknown-ID refusal
with a first-preset fallback and deleting the revision witness must each turn a test red.

## Rollback

Remove the local presentation wrapper and lazy Fan mount. The unchanged refusal object and
“Show What It Can Do” redirect become the whole behavior again. Delete the
`gimpshop:agentFanTaste:v1` counter key if the taste cut shipped. No provider, plan, grant,
recipe, job, project, or document migration is required.

## Alternatives considered

- Put `fanCandidates` on the planner's own refusal object: rejected because ADR 0024 requires
  that object to stay byte-identical and the planner's tests assert deep equality on it. The
  wrapper nests the exact original instead, so the presentation is additive by construction.
- Derive the closed `look:` union from `AI_TREATMENT_PORTABLE_LOOK_IDS`: rejected because the
  audited table's own id type widens to `string`, which would produce the open template type
  `` look:${string} `` and make decision 2's closed eligibility vacuous. The union is declared and
  cross-checked instead, so catalog drift reds a test rather than widening a type.
- Commit through the editor's own preset action: rejected because it publishes a native history
  command with no `AgentMutationCheckpoint` and no exact commit witness. The checked local
  executor is the only admitted path (north-star § 4.2).
- Gate the commit on a rendered-frame token: rejected because the Canvas mints its lease at
  admission and returns it before the compositor draws. The honest guarantee is the admission
  lease plus a re-read of the exact source witness at the instant of activation, and the residual
  same-frame window is recorded as a risk rather than papered over.
- Show generic “popular” Looks when no word matches: rejected by decision 2. An unmatched goal
  gets an honest empty array and the unchanged `Show What It Can Do` redirect.
- Admit `plan:` candidates in the first cut: rejected because a plan preset's only admitted
  execution channel today is a reviewed plan step, and the fan sits on a finished, plan-less
  refusal. The namespace exists in the type and the table and never resolves until a later cut
  supplies a plan-less checked path.

## References

- [ADR 0021: Plan-Scoped Step Authority ("one rich goal")](0021-plan-scoped-step-authority.md)
- [ADR 0024: Keyless Agent Run ships](0024-keyless-agent-run-ships.md)
- [ADR 0027: Local Planner Clause Synthesis](0027-local-planner-clause-synthesis.md)
- [ADR 0034: Shipped-Preset Plan Steps For Qualitative Goals](0034-shipped-preset-plan-steps.md)
- [ADR 0042: Brand Kit and Reference Board Are First-Class Local Assets](0042-brand-kit-and-reference-board-assets.md)
- [ADR 0058: The Agent Assignment Record](0058-agent-assignment-record.md)
- [ADR 0065: Durable Trust Graduation](0065-durable-trust-graduation.md)
- [ADR 0066: The Centaur Turn — a Scoped Human Edit Window Inside a Live Run](0066-centaur-turn-human-step.md)
- [ADR 0070: Keyless Instant Sessions With Restore-Backed Review Windows](0070-keyless-instant-sessions.md)
- `.codex/cr5-the-fan.md` § 2 — the drafting lane; `.codex/north-star-canvas-reply.md` § 5, § 11.9, § 11.18 — the schedule, the mint order and the three owner answers
