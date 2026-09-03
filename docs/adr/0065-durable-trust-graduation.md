# ADR 0065: Durable Trust Graduation

## Status

**Accepted 2026-08-27** by the AX round orchestrator under delegated authority. The
number is confirmed against sibling reservations: `docs/adr/` is contiguous through
0046 and then 0056–0057; 0019 was never minted and is a permanent gap; **0047–0053
stay reserved for the Frontier M2–M7 program**; 0054 is released and 0055 remains
conditionally assigned to the IMP61D spec; and 0058–0065 are assigned as one block
to the Agent Experience program by `.codex/north-star-agent-experience.md` §4. This
record takes 0065 from that block, and no sibling AX record claims it.

This record is provisional in the way [ADR 0056](0056-bounded-transport-retry-on-rate-limit.md)
says of itself: no lane has yet exercised the decision, the implementing lane (AX24)
must record any deviation against it in its own `.codex/` spec, and the record is
not final until the owner confirms it. It is the hardest record of the AX round,
because a persisted relaxation is precisely what ADR 0010 forbids and what ADR 0014's
load-bearing argument depends on forbidding; the decision below is shaped entirely
by keeping both intact.

## Context

ADR 0010 made session allowlist grants review *timing*, never authority, and bounded
them to the session in code
(`src/lib/automation/agent/agentOperationAllowlist.ts:99`):

```ts
/** Bounded in-session lifetime; an abandoned tab must not hold a live grant. */
export const AGENT_OPERATION_ALLOWLIST_GRANT_MAX_AGE_MS = 30 * 60_000;
```

The prohibition on persisting a grant is test-enforced: the persistence-prohibition
suite (`src/lib/automation/agent/agentOperationAllowlist.test.ts:193-233`) stubs
`localStorage` and `indexedDB` with recording proxies, runs a full
grant → revoke → expire cycle, and requires `expect(touches).toEqual([])` (`:228`).

ADR 0014 persisted the *policy* and argued why that is legal where persisting a
grant is not (`docs/adr/0014-tighten-only-agent-policy.md`): "Every value it can
hold moves a class toward more review, so a **stale persisted policy cannot
resurrect authority**." The inverse holds for a grant.

The closed class vocabulary a graduation could ever move is
`ADR_0010_NON_DESTRUCTIVE_CLASSES` (`agentOperationAllowlist.ts:63-69`) — five
members since ADR 0021 added its exactly-three literals — and "Expanding this list
requires a new ADR, not a code change" (`:58-61`).

Finally, the premise that milestone review "needs a Procedure M schedule" is stale:
`src/lib/automation/agent/agentTrustPolicy.ts:196-205` already accepts an active
session allowlist grant in its place (`hasActiveSessionAllowlistGrantV1` at
`:202-204`). The delta this ADR governs is therefore **durability only**.

## Decision

The shared consent doctrine of the AX authority round applies: a decision may be
**narrowed, counted, and made revocable**; it may not be **deleted**. An operator
who could refuse a thing before must still be able to refuse it, with fewer
gestures, and must be able to see how many gestures the harness is spending on
their behalf.

1. **What persists is a track record, not a grant — write this first and check
   every other sentence against it.** The durable object is an append-only local
   history of recorded outcomes per operation class. It can make a graduation
   **offerable** (the UI may show "this class has earned deferral — grant it?");
   it can never make one **live**. The live grant is still minted by an in-session
   human gesture, still bounded by
   `AGENT_OPERATION_ALLOWLIST_GRANT_MAX_AGE_MS`, and still dies with the tab.
   Nothing restores a grant on load, under any wording.
2. **`agentOperationAllowlist.ts` gains zero edits.** The persistence-prohibition
   test (`agentOperationAllowlist.test.ts:193-233`, `expect(touches).toEqual([])`
   at `:228`) keeps its exact meaning: the allowlist module still never touches
   durable storage. ADR 0014's one-way import rule extends to the new module: the
   track-record module may import from the allowlist; the allowlist may never
   import from the track record. Nothing on a grant-minting or execution path reads
   the track record.
3. **Expiry and revocation.** Every track-record row carries an expiry and is
   ignored past it; the operator can clear a class's history in the UI; Erase
   Local Data clears all of it via the `gimpshop:` prefix rule
   (`src/lib/hosted/localPrivacy.ts:29-31`).
4. **Storage: `localStorage`, under a `gimpshop:` key**, for ADR 0014's erase-path
   reason, stated as the reason: a prefix-scoped key is cleared by the existing
   erase path with no hand-maintained database list to forget
   (`localPrivacy.ts:19-27` is that list, and forgetting the append is its known
   failure mode).
5. **Fail direction — the opposite of ADR 0014's, stated explicitly because a
   reader will confuse the two.** An unreadable or malformed track record means
   **no graduation is offered**. ADR 0014's malformed-*policy* resolution forces
   *more* review, because a policy only tightens; a track record is
   grant-adjacent, so its safe direction is silence. In one sentence: a broken
   policy asks more of the operator, a broken track record offers them nothing.
6. **Timing only, inside the existing closed class vocabulary.** A graduation
   moves review timing within `ADR_0010_NON_DESTRUCTIVE_CLASSES` as widened by
   ADR 0021's three literals. It never widens the class set, the operation
   vocabulary, the mutation grant, or any budget axis. ADR 0010's sentence stands:
   the allowlist is review timing, not authority.
7. **Relationship to the shipped alternative.** `agentTrustPolicy.ts:196-205`
   already lets an active session allowlist grant stand in for a Procedure M
   schedule. This ADR adds durability of *evidence* only: the operator stops
   re-earning the offer every session, and never stops making the grant gesture
   itself.

### Implementation decisions (AX24, 2026-08-27)

Recorded by the implementing lane against this record's decisions; the lane's
spec (`.codex/ax24-earned-autonomy.md`) carries the matching deviation
blockquotes, including the one this record overruled (a persisted acceptance
that re-minted grants on load — dead under decision 1).

1. **The derivation alternative is taken.** Evidence is derived at every
   evaluation from the existing run-history ledger through AX7's pure
   `buildAgentDelegationTrackRecordV1` over a **30-day recency window**
   (`AGENT_TRUST_GRADUATION_EVIDENCE_WINDOW_MS`), further truncated by the
   ledger's own 50-run LRU. No new append-only outcome store exists; decision
   3's "expiry" is the recency window, and "clear a class's history" is the
   shipped run-history delete/clear surface plus Erase Local Data.
2. **The durable object turned out to be a suppression memory, not an
   acceptance** (`gimpshop:agentTrustGraduation`,
   `agentTrustGraduationStore.ts`). It holds only expiring, per-class
   "do not offer" records — reasons `revoked` / `degraded` / `declined` —
   written by the down-path. It is **tighten-only by construction**: a store
   that can only remove offers and never create one cannot become an
   authority-laundering vector however it is corrupted or replayed, which is
   a strictly stronger position than persisting an acceptance and checking it
   carefully. Its fail direction follows decision 5: unreadable memory means
   **no offers**, never "no suppressions".
3. **The threshold: ≥ 12 applied mutations of the class across ≥ 3 distinct
   runs inside the window, with zero `failed`, zero `rejected`, zero
   `repairReverted`, and no run-level revert signal** (rewound run,
   `result-undone` terminal, unpaired repair revert, or any revert-tool
   journal row). 12 is three times the ADR 0010 deferral's own worst case
   (`maxUncheckedMutations` ≤ 4); ≥ 3 runs means no single lucky session
   graduates a class. Limitation, stated rather than hidden: by the rule of
   three, 0 failures in 12 trials bounds the unseen revert rate only at
   roughly 25% with 95% confidence — the numbers are a product judgement
   bounded by the harm ceiling (at most four unchecked, non-destructive,
   checkpointed, revertible mutations before a milestone review), not a
   statistical guarantee, and they say nothing about edit quality.
4. **The down-path is first-class and sticky.** A revoke or an observed
   revert signal suppresses the class for 30 days
   (`AGENT_TRUST_GRADUATION_SUPPRESSION_MS`); "Not now" suppresses re-offer
   for 7 days without recording distrust. Run-level revert signals hold
   every candidate class, because attributing an unattributable revert to
   "some other class" would invent evidence in the loosening direction.
   A suppression is live through its final instant, and an unplaceable or
   future-dated history entry poisons the whole window.
5. **The offer ceiling is the manual surface, not the library's five.** The
   candidate set is `AGENT_ALLOWLISTABLE_OPERATION_CLASSES_V1` intersected
   with the classes the trust dial's copy-gated manual grant list actually
   renders (two today) — the ADR 0014 subset argument made structural: a
   graduation can never reach a class the operator could not already grant
   by hand.
6. **The friction win this design permits is "four gestures become one, per
   session, per earned class"** — never zero gestures, per decision 1.
7. **The load-hydration mutation this record's verification boundary demands
   is discharged** in `agentTrustGraduationStore.test.ts` ("never hydrates
   anything grant-shaped from storage") plus a comment-inclusive source scan
   pinning that neither graduation module references a grant-minting symbol.

## Alternatives considered

**Persist the grant with a long expiry ("the graduation is restored on load").**
Rejected outright — this is the one sentence that must never appear in an
implementation. It reverses ADR 0010's core prohibition, and it silently
invalidates ADR 0014's whole persistence argument, which is legal only because the
persisted object tightens.

**Persist a pre-checked consent (grant surface defaults on when the record is
good).** Rejected. ADR 0023 Decision 2's rule for grant surfaces — "it cannot be
pre-checked, persisted, or defaulted on by any setting" — is the general shape for
every grant in this tree; an earned offer may be *shown*, never pre-accepted.

**Derive the track record from run-history receipts at startup instead of a new
store.** Considered and left to the implementing lane as an implementation choice
*only if* it can be honest: Keep/Undo is not journalled per mutation and the rewind
ledger deletes its own checkpoints, so a derived "kept without undo" line may not be
derivable at all. Whatever the source, decision 1's offer/live split and decision 5's
fail direction are unchanged.

**Put the track record in the Jobs or run-history IndexedDB.** Rejected for the
same erase-path reason as ADR 0058's storage decision: a `gimpshop:`-prefixed
`localStorage` key is covered by the erase path structurally; database-list
maintenance is the known failure.

## Consequences

- Trust can accumulate across sessions as *evidence*, and the operator's grant
  gesture gets cheaper (an offered checkbox instead of a from-scratch decision)
  without ever disappearing.
- The allowlist module, its tests, and its in-session lifetime are byte-unchanged;
  the persistence-prohibition test remains the fence it always was.
- A malformed, tampered, or stale track record degrades to today's behaviour —
  no offer — never to a relaxation.
- The operator can see, per class, what the record claims and can erase it; the
  record never leaves the device (`gimpshop:` scope, Erase Local Data).

## Verification boundary

Future lanes' tests must pin: that the track-record store is append-only, expiring,
class-keyed, and `gimpshop:`-prefixed; that no code path mints, extends, or revives
a live grant from the record (the offer surface still calls the ordinary in-session
grant path with an explicit human gesture); that `agentOperationAllowlist.ts` is
byte-unchanged and its persistence-prohibition test unmodified; that a malformed
record yields no offer; and that the import graph is one-way. A deliberate mutation
that hydrates a grant from storage at load must turn a test red before any of this
ships. This document does not claim any graduation UI, any specific evidence
formula, or that a derivable "kept without undo" metric exists.

## Rollback

Delete the track-record module and its `gimpshop:` key; offers disappear and the
in-session grant flow is exactly today's. No grant state can survive by
construction, so rollback needs no authority cleanup.

## Amendments

> **Amendment — keyless Instant sessions with restore-backed review windows (2026-09-03; Canvas Reply cr4, minted with [ADR 0070](0070-keyless-instant-sessions.md)).**
>
> **ADR 0065 and ADR 0066 — durable trust and consent doctrine.** Record that Instant is a non-durable, non-graduating posture. Its decision is narrowed, counted, and continuously revocable; no ambient gesture resolves reversal; and any disclosed loss of agent rewind caused by a hand edit is accepted by that hand edit while native History remains.
>
> Source: `.codex/cr4-undo-is-the-consent.md` § 2; program: `.codex/north-star-canvas-reply.md` § 5, § 11.9.

## References

- [ADR 0010: Session Operation Allowlists](0010-session-operation-allowlists.md)
- [ADR 0014: Tighten-Only Agent Policy](0014-tighten-only-agent-policy.md)
- [ADR 0021: Plan-Scoped Step Authority](0021-plan-scoped-step-authority.md)
- [ADR 0023: Standing Preview Consent (plan-scoped)](0023-standing-preview-consent.md)
- [ADR 0058: The Agent Assignment Record](0058-agent-assignment-record.md)
- [Automation and LLM Tooling](../AUTOMATION.md)
- [Project guardrails](../../AGENTS.md)
