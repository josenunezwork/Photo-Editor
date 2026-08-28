# AX24 — Earned autonomy: a trust dial that actually graduates

**Written 2026-08-27 by the planning session (Claude), for implementation by Codex.**

The owner's complaint is friction, and the mechanical root of the worst of it is that **the app
forgets you every time the page loads**. The trust dial is `useState('review-every-change')`
(`AgentTrustDial.tsx:166`). Session allowlist grants are `durability: 'in-memory-session-only'` with
a thirty-minute ceiling and a hard expiry on document switch, document close, and run end
(`agentOperationAllowlist.ts:100`, `:123-127`, `:216-221`). ADR 0010 says so on purpose, in words:
*"There is intentionally no 'remember this' option."* The only thing that survives a reload is the
ADR 0014 operation policy, and that one can only ever ask for **more** review. So the operator who
approved forty non-destructive effect edits last week and reverted none of them starts today's
session at exactly the trust level of a stranger, and has to walk four gestures — expand settings,
*Allow Until Milestone…*, *Confirm Allow*, select the radio — to get back to where their own record
already put them. That is permanent babysitting, and it is a *memory* problem, not a policy problem.

This lane spends AX7's persisted track record on a real graduation: a **per-operation-class,
expiring, one-click-revocable consent to re-arm**, offered only when the operator's own recorded
outcomes cross a stated threshold, with the evidence shown as counts. It does not invent a new kind
of authority. Everything it can produce, the operator could already produce by hand today; the lane
moves *when the gesture happens*, not *what the gesture can reach*, and §3.2 states the four
mechanical bounds that make that a structural property rather than a promise.

It also builds the down-path first. A trust system that only ratchets up is the failure mode, so
degradation — a reverted edit, a rewound run, a revoke click — retires the graduation durably,
visibly, and stickily, and §6/§7 give the down-path its own acceptance criteria and its own
mutations.

## Binding lane rules (these override anything below them)

1. **READ FIRST**, in this order: `AGENTS.md`; `docs/agents/spec-authoring.md`;
   `.codex/north-star-agent-experience.md` §2, §3, §4, §5, §7; then
   `src/lib/automation/agent/agentTrustPolicy.ts` **in full** (248 lines),
   `src/lib/automation/agent/agentOperationAllowlist.ts` **in full** (291 lines), and
   `src/ui/automation/AgentTrustDial.tsx` **in full** (682 lines); then
   `docs/adr/0010-session-operation-allowlists.md`, `docs/adr/0014-tighten-only-agent-policy.md`,
   `docs/adr/0021-plan-scoped-step-authority.md`; then `.codex/ax7-trust-track-record.md` (the
   substrate this lane spends) and `.codex/ax3-bundle-runway.md` §3.5 (the per-lane byte contract).
   Where this spec and `AGENTS.md` disagree, `AGENTS.md` wins and you stop and say so.
2. **Do NOT edit `PLAN.md`.** The orchestrator writes every entry; hand back the paragraph you would
   have written.
3. **Do not touch any file outside §4.** Round 5 runs AX22, AX23, AX25 and AX26 beside you.
   **AX23 is Round 5's marked `[workspace lane]`** (north star §5): `AgentRunWorkspace.tsx` and every
   file under `src/ui/automation/runWorkspace/` are AX23's, not yours. §1F proves you do not need
   them.
4. **Spec-then-falsify.** Every `file:line` below was read against the working tree at `main` @
   `102fb644` on 2026-08-27 and is still a hypothesis. When one dies on contact, record it here as a
   dated blockquote — `> **DEVIATION (implementation, 2026-08-27): …**` — with the true `file:line`
   and what you built instead. Never silently build the specced design anyway; never silently
   substitute your own.
5. **Never weaken a fail-closed test to make it pass.** In particular
   `agentOperationAllowlist.test.ts:193-231` (the persistence prohibition, `expect(touches).toEqual([])`
   at `:228`) and `:37-45` (the five-class pin) are **not in §4**. If either goes red, stop and
   escalate; do not edit them.
6. **Never delete an `eslint-disable` comment.**
7. **No new provider tool declarations, and nothing this lane writes may be imported by
   `agentProviderTurn.ts` or `agentRunProtocol.ts`.** `MAX_AGENT_PROVIDER_TOOL_DECLARATIONS_V1 = 20`
   (`agentProviderTurn.ts:502`) has 18 in use and headroom 2, and **Frontier M6 owns the raise**.
   Nothing here is provider-facing; if any part of this lane appears to need a tool, stop and escalate.
8. **Rebase.** AX0 (`.codex/imp61d-workspace-decomposition-scanner-first.md`) and AX2
   (`.codex/ax2-region-seam.md`) merge in Round 0; rebase onto post-AX2 `main`. AX3's reserved roots
   and byte contract, AX4's ADR round, and **AX7's `agentDelegationTrackRecord.ts`** are all on
   `main` by Round 5. **If `src/lib/automation/agent/agentDelegationTrackRecord.ts` is absent, STOP
   and escalate — do not rebuild it** (§1D).

---

## 1. Evidence

### 1A — Three claims the brief told me to check. All three confirmed against source.

**(i) "Review-at-milestones needs a Procedure M schedule" is STALE. Confirmed.**
`agentTrustPolicy.ts:191-206` is the whole availability decision and the allowlist route is already
the second branch:

```ts
  if (await procedureMilestoneEligibilityV1(milestoneEvidence)) return available(PROCEDURE_M);
  if (hasActiveSessionAllowlistGrantV1(allowlistEvidence)) {
    return available(INTERACTIVE_S_ALLOWLIST_MILESTONES);
  }
  return unavailable('milestone-schedule-required', MILESTONE_REQUIRED_REASON);
```

`INTERACTIVE_S_ALLOWLIST_MILESTONES` is a shipped third policy object at `:88-94` (header `:83-87`:
"the run stays Interactive S with its full budget and per-mutation checkpoints; only the review timing
of explicitly allowlisted non-destructive classes moves to the milestone");
`hasActiveSessionAllowlistGrantV1` `:184-189` is one line; the refusal copy `MILESTONE_REQUIRED_REASON`
`:105-106` already names both routes. **Do not rebuild any of it.** This lane's entire job is to make
that second branch *reachable again tomorrow* without four gestures.

**(ii) `review-destructive-only` is structurally unreachable BY DESIGN. Confirmed — do not enable
it.** Rationale at `agentTrustPolicy.ts:96-102`, ending "Do not make this reachable."; guard at
`:197-200`; the UI half matches (that radio renders `checked={false}` with a bare `disabled`). The
arming plan's mode vocabulary is `'review-at-milestones'` and nothing else.

**(iii) The grant machinery, precisely.** The brief's summary ("session-scoped, 30-minute, exactly
two classes, under ADR 0010/0021") is **two-thirds right and one-third stale**:

| property | source | verdict |
| --- | --- | --- |
| session + document + run scoped | `agentOperationAllowlist.ts:116-127`, membership check `:245-258` | confirmed |
| 30-minute age-out | `AGENT_OPERATION_ALLOWLIST_GRANT_MAX_AGE_MS = 30 * 60_000` (`:100`), applied at `:193` | confirmed |
| never persisted | header `:1-11`; `durability: 'in-memory-session-only'` `:123-124` | confirmed |
| one gesture only | `gesture: 'explicit-human-toggle'` `:113`, minted `:194` | confirmed |
| one-click revoke | `revokeAgentOperationClassV1` `:204-213`; bulk `expireAgentOperationAllowlistV1` `:216-221` | confirmed |
| **"exactly two classes"** | `ADR_0010_NON_DESTRUCTIVE_CLASSES` is **five** members (`:63-69`), pinned by `agentOperationAllowlist.test.ts:37-45` ("pins exactly ADR 0021's five plan-deferrable non-destructive classes") | **STALE at the library.** ADR 0021 §Decision-2 widened it by `selection-algebra`, `layer-mask-authoring`, `text-creation`. |

> **The two-class figure is nonetheless true of the UI, and that is the fact this lane needs.**
> `ALLOWLIST_CLASS_COPY` (`AgentTrustDial.tsx:98-116`) holds copy for exactly
> `non-destructive-effects` and `layer-properties`, and `grantableClasses`
> (`AgentTrustDial.tsx:351-353`) filters `AGENT_ALLOWLISTABLE_OPERATION_CLASSES_V1` by copy presence:
> a class with no copy entry gets no grant row, fail-closed, "even if the library ever admits it"
> (`:94-97`). **So the operator can hand-grant exactly two classes today**, and §3.2 B2 makes that
> same filter the ceiling on what a graduation can arm.

### 1B — ADR 0010 forbids persisting a grant, and ADR 0014 already wrote the exemption argument

ADR 0010 §"Grants: explicit, scoped, revocable, ephemeral": *"Never persisted. Grants exist only in
memory … There is intentionally no 'remember this' option."* That is the sentence ADR 0065 must move,
and it is the only one. ADR 0014 §"Why persisting this does not violate ADR 0010's persistence
prohibition" is the precedent for moving it honestly: name the harm ("a relaxation surviving a
reload"), show your object cannot cause it, keep the two objects in separate modules under the
**one-way import rule** (`agentOperationPolicy.ts:10-14` — the policy module may import the allowlist
module, **never the reverse**), and make **zero edits** to `agentOperationAllowlist.ts` and its test.
AX24 cannot reuse ADR 0014's tighten-only argument — a graduation moves *toward* execution, which
ADR 0014 defines as authority movement — so it must make the **subset** argument instead (§3.2) and
pay for it with ADR 0065.

### 1C — ADR 0014's composition order is what makes a graduation safe for free

`AgentRunWorkspace.tsx:4316-4335` is the single review-timing decision, and its comment is binding —
*"The ADR 0014 policy term is a LEADING GUARD on the whole disjunction below … Add relief sources
inside it, never beside it"*:

```ts
        const deferredToMilestone =
          policyDecision === 'no-policy-opinion' &&
          proposalConsumesMutation &&
          (evaluateAgentProposalReviewV1(
            proposalOperationClass, allowlistStateRef.current, trustDialModeRef.current,
            { documentId: observedDocument.id, runId: runIdRef.current ?? '', nowMs: Date.now() },
```

A graduation produces a **grant**, not a bypass, so it enters through `allowlistStateRef.current` and
inherits that guard unchanged: a class set to `ask`/`block` still does not defer. **This lane
therefore never needs to read the ADR 0014 policy** (§5.4), and the composition proof survives
because **this lane makes no edit here at all** (§1F).

### 1D — What AX7 already built, so this lane does not rebuild it

`.codex/ax7-trust-track-record.md` §3.3 ships `agentDelegationTrackRecord.ts` with
`buildAgentDelegationTrackRecordV1(entries)` → per-class `mutationAttempts`, `applied`,
`rejected`/`failed`/`skipped`, `repairReverted` (keyed off the journal's `repair-attempt-reverted`
summary code, `agentRunProtocol.ts:282-287`), `runs`, `appliedShareBp`, `allowlistable`, plus
run-level `runsAnalyzed`, `excludedEntries`, `ignoredBeyondCap`, `unclassifiedMutationRows`. Pure,
deterministic, deep-frozen, ordered by the fixed `AGENT_OPERATION_CLASS_IDS_V1` sequence so it carries
no implied ranking, and deliberately shipping **no threshold, no minimum-sample gate, no `eligible`
boolean** — AX7 §3.3: *"The record reports; AX24 judges."* **This lane is the judge and rebuilds
nothing.** AX7 also ships a delegation-profile codec and store; **this lane does not use or extend
them** — a graduation is not a posture bundle, and conflating the two would put a graduation inside an
importable/exportable document.

Two AX7 findings bind this lane's evidence vocabulary and **falsify the brief's suggested copy**:

1. **There is no per-mutation "kept" signal.** AX7 §1D.2: the human Keep/Undo decision is not
   journalled per mutation, and the rewind ledger deletes the undone checkpoints
   (`agentRunRewindLedger.ts:95-104`). So **the ideation's evidence string "11 of 11 kept, no undos,
   last 30 days" is not derivable and must not ship.** The evidence line must say what the ledger
   actually proves — applied / reverted / failed / runs over a window (§3.4).
2. **The stored `outcome` verdict is never written** (AX7 §1D.1: `grep -rn "\.append(" src` → one
   site, `AgentRunWorkspace.tsx:7218`, whose entry omits `outcome`). Any axis keyed on it computes a
   constant zero that reads like evidence. Do not use it.

AX7 also flagged `humanUndoneRuns` as an **unverified hypothesis** (whether a run reaches
`stage === 'stopped'` and persists *before* the human's Keep/Undo, which would mean `result-undone`
never lands as a stored `terminalStatus`). **AX24 must not depend on it.** Compute disqualifiers
from fields that certainly exist on `AgentRunHistoryEntryV1` (`agentRunHistoryStore.ts:117-147`):
`rewind` present with a non-null `rewoundToIndex`, and `terminalStatus === 'result-undone'` as
belt-and-braces that may never fire. Say so in the report either way.

### 1E — Storage channel: `localStorage`, for ADR 0014's erase-path reason, not convenience

`agentOperationPolicyStore.ts:26` (`'gimpshop:agentOperationPolicy'`), `ambientStorage()` `:39`
(guards on **property access**, not just `getItem`), `loadAgentOperationPolicyV1` `:56`,
`saveAgentOperationPolicyV1` `:80`, `clearAgentOperationPolicyV1` `:105`. The reason for the channel
is `isGimpshopKey` (`src/lib/hosted/localPrivacy.ts:29`), matching every `gimpshop:`/`gimpshop.` key,
so **Erase Local Data covers this lane's key with zero edits outside §4**; IndexedDB would force an
edit to the hand-maintained `PRIVATE_DATABASES` list at `localPrivacy.ts:19`, out of bounds. ADR 0014
§"Malformed policy fails toward more review" fixes four behaviours to transliterate: property-access
guard; **reading never writes**; clear *removes the key*; a failed write leaves the degraded state
standing. §7 M9 pins the second.

### 1F — Contention: this lane touches nothing AX23 owns, and nothing the region scanner watches

- `AgentRunWorkspace.regions.test.ts:18-40` builds its universe from `productionTsxFiles(REGION_ROOT)`
  where `REGION_ROOT = join(AUTOMATION_ROOT, 'runWorkspace')`, plus `AgentRunWorkspace.tsx` at `:41`.
  `REGION_MEMBERSHIP` (`:42-68`) pins **18** markers across **five** region files and
  `expectOwnedMounts` (`:85-104`) asserts the containing-file set **equals** an exact owner list — so a
  file that merely *quotes* a marker in a comment turns it red.
  **`src/ui/automation/AgentTrustDial.tsx` is not under `runWorkspace/` and is not in that universe.**
- **The two wires this lane needs already exist, so no workspace edit is required.**
  `AgentRunWorkspace.tsx:7358` passes `onAllowlistChange={handleAllowlistChange}` and `:7363`
  `onTrustPolicyChange={handleTrustPolicyChange}` to `AgentRunSettingsDisclosure`, which mounts
  `<AgentTrustDial …>` at `AgentRunSettingsDisclosure.tsx:305-312`. `handleAllowlistChange` (`:6090`)
  mirrors into `allowlistStateRef` (`:812`); `handleTrustPolicyChange` (`:6142`) writes
  `trustDialModeRef` (`:814`) — the two refs read at `:4326-4328`. **A grant the dial mints and
  publishes is already live for review timing.** That is this spec's load-bearing finding: the
  graduation can be built entirely inside the dial.
- **One hazard on that same wire, the lane's biggest.** `handleTrustPolicyChange` (`:6142-6163`) is
  not a setter: it calls `resolvePendingProposalReview('stop')`, `invalidatePreviewAuthority()`, and —
  unless the change tightens back to `review-every-change` —
  `setStatusCode('trust-policy-changed-recapture-required')`. An automatic mode request at mount would
  stamp that status on an idle, freshly opened workspace. §3.3, §6.6 and §8.1 handle it.

### 1G — Bundle, gates, baselines

`scripts/check-bundle-budget.ts:186-197`: `BOOT_GZIP_BUDGET_BYTES = 522 * KB`,
`PRECACHED_JS_GZIP_BUDGET_BYTES = 1118 * KB`, `ON_DEMAND_JS_GZIP_BUDGET_BYTES = 300 * KB`,
`NON_AGENT_ON_DEMAND_JS_GZIP_BUDGET_BYTES = 220 * KB`. Measured at IMP61C Half A: Agent Run on-demand
**280.40 / 300 kB → ~19.6 kB gzip for the entire AX program**; install-precache **1117.30 / 1118**;
boot **521.09 / 522**. AX3 §3.5 point 2 sets the per-lane share at **~0.65 kB** and the **escalation
line at > 2 kB**. `AgentTrustDial.tsx` is reached only after the Agent Run workspace opens and is
internal to it, so its family root is `agent-lazy/` and this lane adds no `MANUAL_CHUNK_SOURCE_PINS`
entry unless §6.9's contingency fires. **Raising a fence is the named anti-pattern**
(`AGENTS.md:431-441`).

Gates, in order: `npm run lint` (0 errors; **33 warnings is the ceiling and must not grow**) ·
`typecheck` · `build` · `npx vitest run --no-file-parallelism` ·
`npx vite-node scripts/check-bundle-budget.ts` (**no npm alias; must follow a build**) ·
`docs:check` · `automation:check` · `automation:artifacts:check` · `agent:parity:check` ·
`ui:contract:check` · `npm run test:e2e:agent-run`. Baseline **871 files / ~11,158 tests / 1 skip**.
**Never run `test:e2e:agent-run:live` — billed.** `check-docs.ts` compares *directory* layout, so new
files in the already-documented `src/lib/automation/agent/` need no doc edit (a new **directory**
would); `check-ui-contract.ts` scans className/label literals, so the dial's new JSX **is** in its
universe — run it.

---

## 2. Authority

**ADR 0065 — "Durable trust graduation: persisted, expiring, revocable per-class review deferrals
earned from recorded outcomes."** Assigned to **AX4/AX24** by the north star §4 table
(`north-star-agent-experience.md:168`). `0047-0053` are RESERVED for Frontier M2-M7; take no other
number. If a sibling claims 0065, **stop and ask the orchestrator** — a double-booked ADR number is
worse than a delayed one (precedent `0056:5-7`, `0057:5-9`).

**AX4 drafts the ADR round in Round 0, so `docs/adr/0065-*.md` may already exist when you start.**
If it does: read it, implement it, and amend it **only** where §2's numbered decisions are missing or
contradicted by source — recording each amendment as a dated deviation here. If it does not exist,
author it using the IMP61-era template (`## Status` / `Context` / `Decision` /
`Alternatives considered` / `Consequences` / `Verification boundary` / `Rollback` / `References`).
There is no `Proposed` status anywhere in the tree; a provisional record says so in prose, as
`0056:23-26` does.

**Why an ADR is unavoidable.** ADR 0014 makes movement toward execution authority movement, and this
lane moves that way: after a graduation, a proposal that would have stopped the run reaches a
milestone instead, with no gesture in that session. ADR 0010's *"There is intentionally no 'remember
this' option"* is the exact sentence being amended. Neither can be reinterpreted by a lane.

**ADR 0065 must decide, in this order:**

1. **What persists.** A *consent to re-mint*, never a grant. No `AgentOperationAllowlistGrantV1` is
   ever serialized; ADR 0010's persistence prohibition and its guard test keep their exact meaning.
   The amendment to ADR 0010 is exactly one earned, per-class, expiring, revocable "remember this".
2. **What evidence qualifies.** Journal-derived counts over the local ≤50-run ledger, within a stated
   recency window: applied mutations of that class, zero `repair-attempt-reverted`, zero `failed`, and
   no contributing run carrying a rewind ledger or a `result-undone` terminal status. Explicitly
   **not** a "kept" rate (not journalled — §1D.1), **not** the stored outcome record (never written —
   §1D.2), and **not** any claim about edit quality (north star §9).
3. **The threshold, and why that number.** *Suggested:* **≥ 12 applied mutations across ≥ 3 distinct
   runs within 30 days.** The ADR must argue it and must state its limit honestly: 12 is three times
   the ADR 0010 deferral's own worst case (`maxUncheckedMutations` ≤ 4, `agentTrustPolicy.ts:156-157`),
   and ≥ 3 runs means no single lucky session can graduate a class. By the rule of three, 0 failures
   in 12 trials bounds the unseen revert rate at roughly 25% with 95% confidence — **that is a
   limitation to write down, not a justification.** The number is a product judgement bounded by the
   harm ceiling (at most four unchecked, non-destructive, checkpointed, revertible mutations before a
   milestone review), not a statistical guarantee.
4. **The expiry.** *Suggested:* **14 days from acceptance**, hard, plus re-derivation of the evidence
   at every arming, plus the **unchanged** 30-minute session-grant ceiling, plus ADR 0010's
   document-switch / document-close / run-end expiries. The ADR must state that
   `AGENT_OPERATION_ALLOWLIST_GRANT_MAX_AGE_MS` is **not** extended.
5. **What revokes it instantly.** (a) the existing per-class **Revoke** and **Revoke All Grants**
   controls (`AgentTrustDial.tsx:512-541`) — which now retire the *graduation*, not just the session
   grant; (b) evidence falling below threshold at the next arming; (c) any rewind, undo, or
   `repair-attempt-reverted` recorded for the class; (d) an unreadable graduation store, failing
   closed to no graduation; (e) Erase Local Data. Retirement is **sticky**: it suppresses re-offer for
   a stated window so a revoke cannot be undone by the next mount.
6. **Per operation class, never global.** No master switch, no stored dial position on its own, no
   profile-wide graduation, no ranking or score across classes.
7. **Never destructive or external.** Guaranteed structurally, not by intention: minting only through
   `grantAgentOperationClassV1`, over the copy-gated allowlistable set (§3.2 B1/B2).
8. **Receipts get nothing.** `agentOperationAllowlistReceiptNoteV1` (`agentOperationAllowlist.ts:273-291`)
   stays counts-only; the graduation adds no receipt field, no digest, and nothing provider-ward.
9. **The grant `gesture` vocabulary** (§3.5, *suggested*): whether `'earned-graduation'` joins
   `'explicit-human-toggle'` as an in-memory-only label. If the ADR declines it, the fallback in §3.5
   applies and the honesty debt is recorded.

---

## 3. The decision

### 3.1 Shape

Two new pure/near-pure modules and one edited component. *Suggested; deviate with justification
recorded here as a dated blockquote.*

- `agentTrustGraduation.ts` — the codec, the eligibility judgement, the arming plan, and the
  degradation transition. Pure, synchronous, total, no storage, no wall clock (every function takes
  `nowMs`).
- `agentTrustGraduationStore.ts` — the only storage-touching module, a transliteration of
  `agentOperationPolicyStore.ts`'s four behaviours (§1E).
- `AgentTrustDial.tsx` — the offer card, the arming effect, the degrade-on-revoke path, and the copy
  correction at `:369-372`.

```ts
export const AGENT_TRUST_GRADUATION_VERSION = 'agent-trust-graduation-v1' as const;
export const AGENT_TRUST_GRADUATION_DOCUMENT_VERSION = 'agent-trust-graduation-document-v1' as const;
export const AGENT_TRUST_GRADUATION_MIN_APPLIED_V1 = 12;
export const AGENT_TRUST_GRADUATION_MIN_RUNS_V1 = 3;
export const AGENT_TRUST_GRADUATION_EVIDENCE_WINDOW_MS = 30 * 24 * 60 * 60_000;
export const AGENT_TRUST_GRADUATION_MAX_AGE_MS = 14 * 24 * 60 * 60_000;
export const AGENT_TRUST_GRADUATION_SUPPRESSION_MS = 30 * 24 * 60 * 60_000;
export const AGENT_TRUST_GRADUATION_DOCUMENT_MAX_BYTES = 8_192;

/** Posture memory. Never a grant, never a lease, never an authority claim. */
export interface AgentTrustGraduationV1 {
  readonly version: typeof AGENT_TRUST_GRADUATION_VERSION;
  readonly operationClass: AgentOperationClassV1;  // parse refuses non-allowlistable
  readonly acceptedAtMs: number;
  readonly graduationEndsAtMs: number;             // acceptedAtMs + MAX_AGE
  /** Counts only, snapshotted at acceptance, shown back to the operator. */
  readonly evidence: Readonly<{ applied: number; repairReverted: number; failed: number; runs: number; windowMs: number }>;
  readonly gesture: 'explicit-human-acceptance';
  readonly durability: 'local-preference-only';
  readonly carriesGrant: false;
  readonly authorityGranted: false;
}

export interface AgentTrustGraduationSuppressionV1 {
  readonly operationClass: AgentOperationClassV1;
  readonly suppressedUntilMs: number;
  readonly reason: 'revoked' | 'degraded' | 'expired' | 'declined';
}
```

**Field names are load-bearing.** `acceptedAtMs` / `graduationEndsAtMs` deliberately avoid
`grantedAtMs` / `expiresAtMs` so §6.5's forbidden-substring assertion stays a clean proof that no
grant was serialized.

### 3.2 The tighten-only bound (ADR 0014) — four mechanical facts, not four promises

**A graduation can only ever be a subset of what the operator could already grant by hand.** That is
guaranteed by construction, at four points:

- **B1 — every grant is minted by the existing fail-closed factory.** The arming path calls
  `grantAgentOperationClassV1(state, class, clock)` (`agentOperationAllowlist.ts:178-201`) and
  **constructs no grant literal anywhere**. So `isAllowlistableOperationClassV1` (`:183`), the
  30-minute ceiling (`:193`), the document/run binding (`:199`), `durability: 'in-memory-session-only'`
  and `authorityGranted: false` (`:123-126`) all apply unchanged. A refusal
  (`class-not-allowlistable` | `invalid-clock`) arms nothing and is surfaced as a notice.
- **B2 — the armable set is exactly the manual set.** The arming plan's candidate set is
  `grantableClasses` (`AgentTrustDial.tsx:351-353`) — `AGENT_ALLOWLISTABLE_OPERATION_CLASSES_V1`
  intersected with `ALLOWLIST_CLASS_COPY` — the identical filter the manual grant list renders from.
  A graduation cannot reach a class the manual surface does not offer (today: two).
- **B3 — the dial position is never set directly.** It is requested through
  `changeAgentTrustPolicyV1` (`agentTrustPolicy.ts:212-225`) and adopted **only** when
  `availability.available === true`, exactly as `requestMode` does at `AgentTrustDial.tsx:256-286`.
  The availability check consults live evidence, so an armed grant is the *precondition* of the mode,
  not a consequence of a stored string.
- **B4 — the ADR 0014 leading guard is untouched.** `AgentRunWorkspace.tsx:4316-4335` is not edited by
  this lane (§1F), so an `ask`/`block` class does not defer regardless of graduation, and
  `evaluateAgentProposalReviewV1` (`agentTrustPolicy.ts:238-248`) still returns `'review-now'` for
  every proposal whenever the dial is not at `review-at-milestones`.

**If a graduation could reach anything a manual grant could not, one of B1–B4 has been violated and
the design is wrong.** §7 M1 and M2 exist to make that a red test rather than a review opinion.

### 3.3 The lifecycle

**Offer** (needs a human click). When, for a class in `grantableClasses`, eligibility holds and no
live graduation and no live suppression exist, the dial renders one compact card inside the existing
Session Operation Allowlist group: the class label, the evidence line (§3.4), what accepting does,
when it ends, and how to revoke. Two controls: **Accept** and **Not now** (which writes a `declined`
suppression — *suggested* 7 days — so the card is not nagging). Accept is the ADR 0010 explicit human
gesture, recorded with its evidence snapshot.

**Arm** (no click). In the effect that already rebuilds the allowlist on `documentId`/`runId` change
(`AgentTrustDial.tsx:187-199`), and only when `!hasActiveLease`, the dial:
1. loads the graduation state, loads the run-history entries, filters to the evidence window, calls
   AX7's `buildAgentDelegationTrackRecordV1`, and computes the **arming plan**;
2. retires anything the plan says to retire and **writes that back before arming anything**;
3. mints one grant per armed class through `grantAgentOperationClassV1` and publishes once via
   `publishAllowlist` (`:288-291`);
4. **only if at least one class was armed**, requests `'review-at-milestones'` through
   `changeAgentTrustPolicyV1` and adopts it only on `available === true`;
5. sets a notice naming the armed classes and the end date.

> **The §1F hazard.** Step 4 fires the host's `handleTrustPolicyChange`
> (`AgentRunWorkspace.tsx:6142-6163`), which stamps
> `setStatusCode('trust-policy-changed-recapture-required')` on any non-tightening change. **Acceptance
> criterion 6 requires an in-browser check that a freshly opened, idle workspace does not display that
> status because of arming.** If it does, the lane **omits step 4**, renders a one-click *Apply
> earned deferral* button on the armed chip instead, and records the deviation. Do not edit
> `AgentRunWorkspace.tsx` to fix it — that file is AX23's this round; hand the finding back.

**Degrade** (the down-path, first class). Three triggers, all landing in the same
`degradeAgentTrustGraduationV1(state, operationClass, reason, nowMs)`:
- **Revoke.** `revokeClass` (`:315-320`) and `revokeAll` (`:322-326`) additionally retire the
  graduation for the affected class(es) and write a `'revoked'` suppression. Copy says so before the
  click, on the chip. This is what makes "one click revokes it instantly" durably true.
- **Evidence.** At the next arming, a class whose window now shows any `repairReverted`, any `failed`,
  or any contributing run with a rewind ledger or `result-undone` terminal status is retired with
  `'degraded'` and suppressed.
- **Expiry.** `nowMs >= graduationEndsAtMs` retires with `'expired'` (no suppression — an expiry is not
  a fault; the class may be re-offered immediately if it still qualifies).

Retirement is **sticky**: a `'revoked'` or `'degraded'` suppression blocks both arming and re-offer
until `suppressedUntilMs`, so the only way back is a fresh human acceptance after the window. Without
stickiness a revoke would be undone by the next mount, which is the failure the down-path exists to
prevent.

### 3.4 The evidence line — say only what the ledger proves

*Suggested:* `12 applied · 0 reverted · 0 failed · 5 runs · last 30 days`, with a second line naming
the boundary: *"Counted from this browser's local run history (at most 50 runs). It does not measure
whether the edits were good."* **Do not ship "kept" or "no undos"** — §1D.1 proves neither is
derivable. Numbers are integers from AX7's record; no percentages, no score, no ranking, no
"trustworthiness" ordering, and never a figure with a currency or token unit (ADR 0025; AX8 owns that
fight under ADR 0059).

### 3.5 The grant gesture label (*suggested*, easy to decline)

Widen `AgentOperationAllowlistGrantV1['gesture']` (`agentOperationAllowlist.ts:113`) to
`'explicit-human-toggle' | 'earned-graduation'` and give `grantAgentOperationClassV1` an optional
final `gesture` parameter defaulting to `'explicit-human-toggle'`. This is a one-line union widening
plus a defaulted parameter; it adds no import (the one-way rule at `agentOperationPolicy.ts:10-14`
is preserved because the graduation store is **not** imported there), touches no storage, and cannot
change any existing call: `agentOperationAllowlist.test.ts:91-100` asserts the default grant's
`gesture: 'explicit-human-toggle'` and stays green.

**Take it only if the untouched `agentOperationAllowlist.test.ts` stays green.** If it goes red, or if
a sibling lane has opened that file, **decline the widening**: keep `gesture` as-is, record the origin
in the graduation record only, and write the honesty debt into ADR 0065's Consequences ("a grant
minted from a graduation is labelled `explicit-human-toggle`; the gesture it refers to is the recorded
acceptance, not a toggle in this session").

### 3.6 What is deliberately NOT done

No new dial position and no change to `review-destructive-only` (§1A.ii) · no profile-wide or global
graduation, no "trust score", no cross-class ranking · no extension of
`AGENT_OPERATION_ALLOWLIST_GRANT_MAX_AGE_MS` · no widening of
`AGENT_ALLOWLISTABLE_OPERATION_CLASSES_V1` (`agentOperationAllowlist.ts:57-62`) and no new
`ALLOWLIST_CLASS_COPY` entries, since adding copy widens the *manual* surface too · no read of the
ADR 0014 policy store from the dial (§5.4) · no receipt, provider, or wire surface of any kind.

---

## 4. Scope — file ownership

An implementer lane may create or edit **only** these:

- `src/lib/automation/agent/agentTrustGraduation.ts` *(new)*
- `src/lib/automation/agent/agentTrustGraduation.test.ts` *(new)*
- `src/lib/automation/agent/agentTrustGraduationStore.ts` *(new)*
- `src/lib/automation/agent/agentTrustGraduationStore.test.ts` *(new)*
- `src/ui/automation/AgentTrustDial.tsx`
- `src/ui/automation/AgentTrustDial.test.tsx`
- `src/lib/automation/agent/agentOperationAllowlist.ts` *(§3.5 gesture widening ONLY — one union and
  one defaulted parameter; nothing else, and only if §3.5's condition holds)*
- `docs/adr/0065-durable-trust-graduation.md` *(new, or amended in place if AX4 landed it)*
- `CHANGELOG.md` *(exactly one line appended to the existing `[Unreleased]` list)*
- `.codex/ax24-earned-autonomy.md` *(this file — deviation blockquotes only)*

Everything else is out of bounds, and these in particular: `PLAN.md`; `AgentRunWorkspace.tsx` and
**every** file under `src/ui/automation/runWorkspace/` (AX23 owns them this round);
`AgentRunWorkspace.regions.test.ts`; `agentOperationAllowlist.test.ts`; `agentTrustPolicy.ts` and its
test; `agentOperationPolicy.ts`, `agentOperationPolicyStore.ts`, `AgentOperationPolicyEditor.tsx`;
`agentDelegationProfile*.ts` and `agentDelegationTrackRecord*.ts` (AX7's — import them, never edit
them); `agentRunHistoryStore.ts`; `agentRunInsights.ts`; `agentCapabilityCatalog.ts`;
`docs/adr/0010`, `0014`, `0021`; `AGENTS.md`; `docs/**` other than the ADR; `scripts/**`;
`vite.config.ts`. **If you believe one must change, stop and say so in the report.**

## 5. Out of scope — with reasons

1. **Any edit to `AgentRunWorkspace.tsx` or `runWorkspace/**`.** AX23 is Round 5's marked workspace
   lane; the file is 8,060 lines with no seam; `REGION_MEMBERSHIP` turns red on a quoted marker. §1F
   also proves the edit is unnecessary — both wires exist.
2. **Making `review-destructive-only` reachable or storable.** `agentTrustPolicy.ts:96-102` ends "Do
   not make this reachable."
3. **Widening the allowlistable class set, or adding `ALLOWLIST_CLASS_COPY` entries.**
   `agentOperationAllowlist.ts:57-62` requires an ADR for the former; the latter widens the *manual*
   grant surface, a product decision with its own evidence burden.
4. **Reading the ADR 0014 operation policy inside the dial.** ADR 0014 §Consequences: the editor and
   gallery "are renderers over already-resolved props and never read storage themselves". Safety does
   not need it (§1C: the policy term is already the leading guard). Accepted cost: a graduation may be
   offered for a class set to `ask`, and simply never defers. Report it as a deliberate rough edge.
5. **Persisting a session grant in any form, including "just the class list plus a timestamp".** ADR
   0010 and `agentOperationAllowlist.ts:1-11`; the guard at `agentOperationAllowlist.test.ts:193-231`
   is not in §4 and must stay untouched and green.
6. **Extending `AGENT_OPERATION_ALLOWLIST_GRANT_MAX_AGE_MS`.** AX7 §2 names it ADR territory; ADR
   0065 declines it explicitly.
7. **A per-mutation "kept/undone" rate.** §1D.1 — not journalled; the rewind ledger deletes its own
   evidence. Inventing the number is worse than not having it.
8. **Any cost, token, or dollar figure.** ADR 0025, enforced by `agentRunBurndown.test.ts:496-516`
   and `AgentRunCompareDialog.test.tsx:349`. AX8 owns that under ADR 0059.
9. **Cross-device or account-level sync.** No backend (north star §9); the record is
   per-browser-profile and cleared by Erase Local Data, like the ADR 0014 policy.
10. **Fixing the 21-vs-23 class-count contradiction** at `agentOperationPolicy.ts:4` vs `:31-37`.
    Real, AX7-reported, in a file this lane does not own. Report it again if still present.

## 6. Acceptance criteria

1. **Only the §4 paths changed.** *Check:* `git status --porcelain` lists nothing else; in particular
   no path under `src/ui/automation/runWorkspace/` and not `AgentRunWorkspace.tsx`.
2. **Graduation ⊆ manual grant (B1/B2).** No grant object literal is constructed anywhere in the lane,
   and the armable/offerable candidate set is the same `grantableClasses` value the manual list
   renders. *Check:* `grep -rn "gesture:" src/lib/automation/agent/agentTrustGraduation*.ts src/ui/automation/AgentTrustDial.tsx`
   shows no hand-built `AgentOperationAllowlistGrantV1`; a unit test asserts the arming plan returns
   `[]` for every class outside `grantableClasses`, including a destructive one
   (`'crop-and-pixel-transform'`) and an allowlistable-but-copy-less one (`'selection-algebra'`).
   Plus §7 M1, M2.
3. **The dial mode is only ever adopted on an available verdict (B3).** *Check:* a dial test with
   `changeAgentTrustPolicyV1` returning `available: false` asserts the rendered radio stays on Review
   Every Change and `onTrustPolicyChange` was still called exactly once with the frozen `invalidates`
   (`Object.isFrozen(change.invalidates) === true`). Plus §7 M3.
4. **The threshold is exact and its boundary is pinned.** 11 applied → no offer; 12 applied over 3
   runs → offer; 12 applied over 2 runs → no offer. *Check:* three named boundary tests. Plus §7 M4.
5. **No grant is serialized.** The serialized document of every graduation state the suite can build
   contains none of `grantedAtMs`, `expiresAtMs`, `explicit-human-toggle`, `in-memory-session-only`,
   and the codec module touches no storage global. *Check:* the forbidden-substring test plus a
   recording-double test stubbing `localStorage`, `sessionStorage` and `indexedDB` in
   `agentTrustGraduation.test.ts`, mirroring `agentOperationAllowlist.test.ts:193-231` **without
   editing it**. Plus §7 M8.
6. **Arming produces no spurious workspace status.** *Check:* run the app, open Agent Run on a
   document with a store pre-seeded with one live graduation, and confirm the freshly-opened idle
   workspace shows the armed chip and **not** `trust-policy-changed-recapture-required`. Quote what
   you saw. If the status appears, apply §3.3's fallback and record the deviation.
7. **The down-path works, durably.** Revoking a graduated class (per-class or Revoke All) retires the
   graduation and suppresses re-offer; a subsequent arming does **not** re-arm it. *Check:* a dial
   test that revokes, re-mounts with the same store, and asserts no grant is minted and no offer card
   renders. Plus §7 M5, M6.
8. **A bad outcome degrades without a click.** An entry carrying a `repair-attempt-reverted` journal
   row for the class, or a rewind ledger, or `terminalStatus === 'result-undone'`, retires the
   graduation at the next arming with reason `'degraded'`. *Check:* three named tests, one per signal.
   Plus §7 M7.
9. **Bundle.** *Check:* `npm run build && npx vite-node scripts/check-bundle-budget.ts` before the
   first edit and after the last; report all five numbers and each delta. Target **≤ 2 kB gzip** on
   Agent Run on-demand. Above 2 kB, **stop and escalate** (AX3 §3.5 point 2) and apply the
   contingency: move the offer card into its own module fetched by `await import()` from the operator's
   expand gesture and pin it to the reserved `agent-review` family by exact
   `MANUAL_CHUNK_SOURCE_PINS` path — **which requires escalating for `vite.config.ts` first, since it
   is outside §4.** Never raise a fence.
10. **Copy is corrected and no longer false.** `AgentTrustDial.tsx:369-372` currently reads "It does
    not save a preference." *Check:* the sentence now states precisely what is saved (an earned,
    expiring, per-class deferral consent) and what is not (the grants themselves, still session-only),
    and a test asserts both halves are present. `npm run ui:contract:check` passes.
11. **Gates and baselines.** `npm run lint` 0 errors / **≤ 33** warnings · `typecheck` · `build` ·
    `npx vitest run --no-file-parallelism` at **871 + 2 = 873** files, ~11,158 + N tests, **1 skip** ·
    bundle gate · `docs:check` · `automation:check` · `automation:artifacts:check` ·
    `agent:parity:check` · `ui:contract:check` · `npm run test:e2e:agent-run`. *Check:* quote the
    vitest tail line and the eslint warning count verbatim.
12. **ADR 0065 exists and decides all nine points of §2.** *Check:* the file carries the eight-section
    template, names the ADR 0010 sentence it amends verbatim, states the rule-of-three limitation,
    and lists the rollback (stop reading the key; Erase Local Data removes it).

## 7. Verification

Run the §6.11 battery green **first**, then the mutation script. For each: make the exact edit, run
the named test file, confirm the named red, then **restore byte-identically** — `git checkout --` is
unsafe in a shared tree, so keep a scratchpad copy outside the repo and diff back. Record the
`sha256` of every restored file.

- **M1 — arm outside the factory.** In the arming path, replace the `grantAgentOperationClassV1` call
  with a hand-built grant object literal for `'crop-and-pixel-transform'` pushed onto the state.
  **Expected red:** the criterion-2 test asserting no non-`grantableClasses` class is ever armed.
  *This is the lane's most important mutation: if it does not go red, B1 is decorative and a
  graduation can reach a destructive class.*
- **M2 — widen the armable set.** Change the arming plan's candidate source from `grantableClasses` to
  `AGENT_ALLOWLISTABLE_OPERATION_CLASSES_V1`. **Expected red:** the criterion-2 assertion for
  `'selection-algebra'` (allowlistable, but no `ALLOWLIST_CLASS_COPY` entry, so not manually
  grantable). If nothing goes red, B2 is not enforced and the graduation reaches three classes the
  manual surface refuses.
- **M3 — adopt an unavailable mode.** Make the arming path set the dial to `'review-at-milestones'`
  regardless of `availability.available`. **Expected red:** the criterion-3 dial test.
- **M4 — dissolve the threshold.** Set `AGENT_TRUST_GRADUATION_MIN_APPLIED_V1 = 1`. **Expected red:**
  the criterion-4 "11 applied does not graduate" boundary test. Then set
  `AGENT_TRUST_GRADUATION_MIN_RUNS_V1 = 1` and confirm the "12 over 2 runs" test goes red separately —
  two thresholds need two reds, or one is unguarded.
- **M5 — revoke leaves the graduation standing.** Make `revokeClass`/`revokeAll` clear only the session
  grant. **Expected red:** the criterion-7 re-mount test (a grant is minted again).
- **M6 — suppression ignored.** Make the offer path skip `suppressedUntilMs`. **Expected red:** the
  criterion-7 "no offer card after revoke" assertion.
- **M7 — degradation ignored.** Make the arming plan skip the disqualifier check. **Expected red:**
  all three criterion-8 tests. If only one goes red, the other two signals are unguarded — say which.
- **M8 — a grant leaks into the document.** Add `grantedAtMs: 1` to the serialized graduation.
  **Expected red:** the criterion-5 forbidden-substring assertion.
- **M9 — reading writes.** Make the store's load path write a repaired document back when parsing
  fails. **Expected red:** a "malformed value survives a load byte-unchanged" test.
- **M10 — expiry ignored.** Treat `graduationEndsAtMs` as absent. **Expected red:** the boundary test
  at exactly `nowMs === graduationEndsAtMs` (fail-closed: equality is expired). If your test uses
  `nowMs > graduationEndsAtMs` only, it cannot detect an off-by-one and must be tightened.

**What this proof does NOT establish — restate every line in your report:**

- It does not show any operator becomes faster, safer, or happier. No telemetry exists and none is in
  scope. The claim is mechanical: four gestures become one, once, per earned class.
- **It does not justify 12 and 3.** They are product judgements bounded by the harm ceiling; the
  rule-of-three bound (~25% unseen revert rate at 95% confidence from 0-in-12) is a limitation, not
  evidence the threshold is right.
- It says nothing about edit quality (north star §9). Twelve applied, zero reverted mutations may
  still be twelve mediocre edits nobody bothered to undo.
- **The evidence window is truncated by design.** `MAX_AGENT_RUN_HISTORY_ENTRIES = 50` LRU
  (`agentRunHistoryStore.ts:92`) makes "last 30 days" really "the last 30 days visible in at most 50
  retained runs". The copy must not imply completeness.
- It does not prove `result-undone` ever lands as a stored `terminalStatus` (AX7 §1D, unverified). If
  your fixtures are its only appearance, say so; the rewind-ledger signal is the one that certainly
  fires.
- It does not prove `changeAgentTrustPolicyV1`, `grantAgentOperationClassV1`, or
  `evaluateAgentProposalReviewV1` are correct — they are consulted, not re-implemented, and their
  suites were not modified.
- Bundle parity is proven for this tree at this commit only, against a fence with less than 19.6 kB
  headroom by the time Round 5 runs.
- `npm run test:e2e:agent-run` green does not exercise a **reload**, which is the whole point of the
  feature. Unless you add a spec that reloads with a seeded `localStorage` key, the cross-session
  claim rests on unit tests plus the criterion-6 manual check. State which.
- `test:e2e:agent-run:live` was not run — it is billed.

## 8. Risks / known failure modes

1. **The auto-mode request stamps `trust-policy-changed-recapture-required` on an idle workspace**
   (`AgentRunWorkspace.tsx:6142-6163`). The likeliest real defect here, and the one you cannot fix in
   your own files. Criterion 6 catches it; §3.3's fallback is the answer; handing the finding to AX23
   is the other half.
2. **The urge to "just wire it properly" in the workspace.** It collides with AX23 and risks the
   18-marker matrix. Report the urge; do not act on it.
3. **The gesture widening turns an unowned test red.** `agentOperationAllowlist.test.ts:91-100` pins
   the default gesture. A union widening plus a defaulted parameter keeps it green; anything more will
   not. If it goes red, decline the widening (§3.5) rather than editing the test.
4. **Bundle overspend.** A codec, a store, an eligibility judgement and an offer card easily reach
   3-4 kB gzip against a ~0.65 kB share. Measure before you write. Reuse the dial's existing
   chip/confirm markup rather than inventing a second visual language.
5. **The offer card becomes a dashboard.** Percentages, sparklines, a "trust score", per-class
   ranking: all forbidden (§3.4, §3.6). It is four integers and a window.
6. **Stickiness makes the feature un-re-earnable.** A revoke suppresses, it does not ban: after
   `AGENT_TRUST_GRADUATION_SUPPRESSION_MS` the class is offerable again if the evidence still holds,
   and an `'expired'` retirement carries **no** suppression at all.
7. **The clock.** Every function takes `nowMs`; the dial already has an injectable
   `clock = DEFAULT_CLOCK` (`AgentTrustDial.tsx:83`, `:162`). Never call `Date.now()` inline — the
   expiry and suppression boundaries become untestable and existing dial tests lose their time drive.
8. **A degraded store silently means "no graduation".** Fail closed *and* say so: render a short line
   in the dial, the way ADR 0014's degraded notice does at `AgentRunSettingsDisclosure.tsx:288-298` —
   **without editing that file.**
9. **ADR 0065 already exists from AX4.** Do not renumber, do not create a second file, do not silently
   contradict it. Amend and record.
10. **Warning-budget creep.** Ceiling 33. `unknown`-typed parsers attract `@typescript-eslint`
    complaints; fix them properly, never with a new disable, never by deleting an existing one.

## 9. Report

Return, in this order: (1) diff summary per file with line counts and the `sha256` of each after the
§7 restorations; (2) the ten mutation results M1-M10, each with the **quoted failing assertion text**
or an explicit statement that nothing went red and why — an honest gap is a result, papering over one
is not; (3) the five bundle numbers before and after with deltas, and whether the 2 kB escalation line
was crossed; (4) the criterion-6 in-browser observation, quoted, and whether §3.3's fallback was
applied; (5) the vitest tail line verbatim, the `eslint .` warning count, and the
`test:e2e:agent-run` summary against the 871 / ~11,158 / 1 and 33 baselines; (6) every deviation
blockquote you recorded, including whether the §3.5 gesture widening was taken or declined and whether
AX7's `result-undone` signal proved usable; (7) ADR 0065's nine decisions as landed, with the ADR 0010
sentence it amends quoted verbatim, and whether AX4 had already drafted it; (8) the exact `PLAN.md`
paragraph under `## Agent-experience AX24 — Earned autonomy: a trust dial that graduates (2026-08-27) ✅`
plus the one-line `CHANGELOG.md` entry you appended; (9) corrections in files you do not own — at
minimum whether the 21-vs-23 contradiction at `agentOperationPolicy.ts:4` vs `:31-37` persists and
whether the `trust-policy-changed-recapture-required` hazard needs an AX23 follow-up; (10) every
non-claim from §7 restated in your own words. **Do not claim any suite is green that you did not run,
and do not claim the threshold is validated — it is chosen, bounded, and revertible.**

---

## Deviations (implementation, 2026-08-27)

> **DEVIATION (implementation, 2026-08-27): §2.1, §3.1 and §3.3 are dead — ADR 0065 as drafted by
> AX4 rejects this spec's central design, and the ADR wins (north star §8b).** The spec mandated a
> persisted acceptance (`AgentTrustGraduationV1`, `acceptedAtMs`/`graduationEndsAtMs`) that on mount,
> with no click, re-minted session grants and requested `review-at-milestones`. ADR 0065 decision 1
> (`docs/adr/0065:60-67`) rules the durable side "can make a graduation offerable; it can never make
> one live … Nothing restores a grant on load, under any wording", and its Alternatives reject even a
> persisted pre-checked consent (the ADR 0023 shape). Escalated to the orchestrator 2026-08-27 and
> confirmed. What was built instead: a derived, per-evaluation **offer plan**
> (`agentTrustGraduation.ts`) over AX7's track record, plus a persisted **tighten-only suppression
> memory** (`agentTrustGraduationStore.ts`, `gimpshop:agentTrustGraduation`) carrying the down-path
> only. The friction win is "four gestures become one, per session, per earned class" — never zero.
> The suppression reason `'expired'` was dropped (there is no persisted acceptance to expire), and
> `rejected > 0` joined the eligibility disqualifiers (stricter-only). ADR 0010 needed **no**
> amendment: its "There is intentionally no 'remember this' option" sentence stands untouched,
> because nothing shaped like a grant or an acceptance persists.

> **DEVIATION (implementation, 2026-08-27): §3.5 gesture widening declined, and §4's
> `agentOperationAllowlist.ts` ownership entry is unnecessary.** ADR 0065 decision 2
> (`docs/adr/0065:68-74`) mandates "`agentOperationAllowlist.ts` gains zero edits", which forbids the
> widening outright — and under the ADR-wins design it is also unneeded: every grant really is minted
> by an in-session explicit human toggle, so the existing `gesture` label stays truthful. Zero edits
> were made to that file or its test.

> **DEVIATION (implementation, 2026-08-27): the UI half (§3.3 offer card, §6.6, §6.10, and the
> §4 entries for `AgentTrustDial.tsx` / `AgentTrustDial.test.tsx`) is BLOCKED on the pending owner
> repricing/fence decision and was deliberately not built.** Any dial surface must import AX7's
> unmounted `agentDelegationTrackRecord.ts` (~637 lines) plus this lane's two modules into
> `agent-lazy` — AX7's deferred bill arriving (north star §3.1b rule 3) against **6.89 kB** of
> Agent on-demand runway. Per the orchestrator's Round-5 brief the lane is lib-first: the pure
> judgement, codec, and store shipped fully tested; the dial edit is a one-place wiring handoff.
> Consequently the dial's session-only copy at `AgentTrustDial.tsx:368-372` ("It does not save a
> preference…") **remains true and was left untouched** — criterion 10's copy correction lands with
> the UI, not before it. Criterion 6's in-browser check is moot until then: no auto-arm exists in
> the ADR-wins design, so the `trust-policy-changed-recapture-required` hazard (§1F, §8.1) is
> designed out rather than mitigated — the milestone-mode request only ever follows the human's own
> accept click, exactly like today's manual path.

> **DEVIATION (implementation, 2026-08-27): no `CHANGELOG.md` line was appended.** `CHANGELOG.md:1-12`
> scopes entries to changes a user would notice; this lane ships no user-visible behaviour (AX7's
> precedent, its spec §5.7). The line to append when the UI half lands is handed back in the report.

> **DEVIATION (implementation, 2026-08-27): §1G/§6.11 baselines were stale.** Round-5 baselines are
> 906 test files / 11,635 tests / 1 skip, lint 0 errors / 33 warnings, and bundle (measured at this
> worktree's fixed HEAD `5e967ffa`) entry 298.09 / boot 521.12 / install-precached 1117.75 /
> Agent on-demand 293.10 / non-Agent 214.69 kB gzip. `npm run test:e2e:agent-run` is not in the
> Round-5 gate list and was not run; nothing this lane ships is reachable from production code.

> **DEVIATION (implementation, 2026-08-27): the disqualifier vocabulary is wider than §2.2's.**
> Beyond the specced signals, `unclassifiedMutationRows > 0` (every revert-tool journal row lands
> there, including non-repair reverts) and `unpairedRepairReverts > 0` hold every candidate class as
> run-level revert signals: an unattributable revert must not be attributed to "some other class".
> AX7's `humanUndoneRuns` (`result-undone`) remains belt-and-braces as directed by §1D — test
> fixtures are its only known appearance; the rewind-ledger signal is the one that certainly fires.
