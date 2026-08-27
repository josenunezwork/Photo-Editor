# AX7 — Delegation profiles, and a track record that has to be earned

**Written 2026-08-27 by the planning session (Claude), for implementation by Codex.**

The owner's complaint about the agentic experience is friction, and the largest recurring tax in that
friction is not a missing capability — it is that **every session starts from zero trust**. The trust
dial resets to Review Every Change on every mount. The session allowlist resets on every document
switch, every run end, and every thirty minutes, by design. Plan Mode resets to off. The only thing
that survives a reload is the ADR 0014 operation policy, and that one is *tighten-only*: it can add
review, never remove it. So the operator re-makes the same posture decisions every single session,
which is the mechanical root of permanent babysitting. Nothing in the app knows that you have already
approved forty non-destructive effect edits in a row and undone none of them.

This lane builds the two substrates that would let that change, and deliberately ships **neither an
autonomy grant nor any UI**. Substrate one is a **delegation profile**: a named, persisted bundle of
*posture* — trust-dial position, operation policy, plan-mode default — that is applied through the
same pure setters the dial already calls, so `agentTrustPolicy.ts`'s invalidation semantics fire
exactly as if a human had clicked. Substrate two is a **track record**: a pure, deterministic
derivation over the local run-history ledger producing per-operation-class outcome rates, so that
when AX24 asks "has this class earned a deferral?", there is an answer computed from receipts rather
than from vibes.

The line this lane must not cross is sharp and worth stating twice. A profile stores what the
operator *chose*; it never stores what the session *granted*. ADR 0010/0021 session allowlist grants
are structurally marked `durability: 'in-memory-session-only'` and are guarded by a test that stubs
the storage globals and asserts zero touches. A profile that resurrected a grant across a reload
would be the exact failure that test exists to prevent, and it would do it from a file the test does
not watch. §6.4 and §7 M3 make that impossible to ship by accident.

## Binding lane rules (these override anything below them)

1. **READ FIRST**, in this order: `AGENTS.md`; then `docs/agents/spec-authoring.md`; then
   `.codex/north-star-agent-experience.md` §2, §3, §4, §7; then
   `src/lib/automation/agent/agentTrustPolicy.ts` **in full** (248 lines — read all of it, §1A
   depends on you having done so); then `docs/adr/0010-*`, `docs/adr/0014-tighten-only-agent-policy.md`,
   and `docs/adr/0021-*`. Where this spec and `AGENTS.md` disagree, `AGENTS.md` wins, and you stop
   and say so in your report.
2. **Do NOT edit `PLAN.md`.** The orchestrator writes every `PLAN.md` entry. Put the paragraph you
   would have written into your final report.
3. **Do not touch any file outside §4 File ownership.** Every file in §4 except this spec is a file
   you create. If you believe an existing file must change, **stop and say so in the report** — three
   sibling lanes (AX5, AX6, AX8) are running in the same round against the same directory.
4. **Spec-then-falsify.** Every `file:line` below was read against the working tree at `main` @
   `102fb644` on 2026-08-27 and is still a hypothesis. When one dies on contact, record it here as a
   dated blockquote — `> **DEVIATION (implementation, 2026-08-27): …**` — with the true `file:line`
   and what you built instead. Do not silently build the specced design anyway, and do not silently
   substitute your own.
5. **Never weaken a fail-closed test to make it pass.** In particular
   `agentOperationAllowlist.test.ts:194` ("never touches localStorage or indexedDB across a full
   grant→revoke→expire cycle") is the contract this lane is most likely to threaten. It is not in §4;
   you cannot edit it; your own new persistence-prohibition test must be its mirror, not its
   replacement.
6. **Never delete an `eslint-disable` comment.** Several carry hand-written justifications.
7. **No new provider tool declarations, and no provider surface at all.**
   `MAX_AGENT_PROVIDER_TOOL_DECLARATIONS_V1 = 20` at `agentProviderTurn.ts:502`; the fixed set is 17
   plus one conditional `propose_plan` = 18; headroom is 2 and **Frontier M6 owns the raise**. If any
   part of this lane appears to need a tool, **stop and escalate**. Nothing this lane produces may be
   imported by `agentProviderTurn.ts` or `agentRunProtocol.ts`.
8. **This lane ships no UI and no production wiring.** See §3.4 and §5.1. That is a deliberate
   scope decision driven by §3.3 of the north star, not an omission.

---

## 1. Evidence

### 1A — The brief's "review-at-milestones needs a Procedure M schedule" claim is stale. Confirmed.

`src/lib/automation/agent/agentTrustPolicy.ts:191-206` is the whole availability decision, and the
allowlist alternative is already the second branch:

```ts
export async function agentTrustPolicyAvailabilityV1(
  mode: AgentTrustModeV1,
  milestoneEvidence?: AgentTrustMilestoneEvidenceV1,
  allowlistEvidence?: AgentTrustAllowlistEvidenceV1,
): Promise<AgentTrustPolicyAvailabilityV1> {
  if (mode === 'review-every-change') return available(INTERACTIVE_S);
  if (mode === 'review-destructive-only') {
    // See the ADR 0010 note on DESTRUCTIVE_ONLY_REASON: never make this available.
    return unavailable('destructive-tier-unavailable', DESTRUCTIVE_ONLY_REASON);
  }
  if (await procedureMilestoneEligibilityV1(milestoneEvidence)) return available(PROCEDURE_M);
  if (hasActiveSessionAllowlistGrantV1(allowlistEvidence)) {
    return available(INTERACTIVE_S_ALLOWLIST_MILESTONES);
  }
  return unavailable('milestone-schedule-required', MILESTONE_REQUIRED_REASON);
}
```

- The ADR 0010 allowlist route is a **third, already-shipped policy object**,
  `INTERACTIVE_S_ALLOWLIST_MILESTONES` at `:88-94`, whose header comment (`:83-87`) says the run
  "stays Interactive S with its full budget and per-mutation checkpoints; only the review timing of
  explicitly allowlisted non-destructive classes moves to the milestone."
- `hasActiveSessionAllowlistGrantV1` is at `:184-189` and is one line of real work:
  `activeAgentOperationAllowlistClassesV1(evidence.state, evidence.scope).length > 0`.
- **Do not rebuild any of this.** The lane's only interaction with it is to call
  `changeAgentTrustPolicyV1` and honour whatever it returns.

> The brief's line reference for the refusal copy is one line low. `DESTRUCTIVE_ONLY_REASON` is
> `agentTrustPolicy.ts:103-104`; `MILESTONE_REQUIRED_REASON` is `:105-106`. The `:104-105` in the
> brief straddles both.

**`review-destructive-only` is structurally unreachable by design. Confirmed — do not propose it.**
The rationale is written at `:96-102` and ends with the imperative "Do not make this reachable":

```
 * ADR 0010 keeps this tier structurally unavailable: destructive, selection,
 * spatial, export, and cross-document classes are exactly the ones that must
 * remain review-every-change, so a tier that reviews only those while leaving
 * everything else unreviewed has no admissible meaning under the allowlist
 * model. Do not make this reachable.
```

The UI half matches: `AgentTrustDial.tsx:448-457` renders that radio with a hard-coded
`checked={false}` and a bare `disabled` attribute. A delegation profile must therefore treat
`review-destructive-only` as a **parse-time refusal**, not a storable posture (§3.1, §6.3).

**The invalidation semantics the brief points at are real, and they are at `:47-65`, not `:47-59`.**
`AgentTrustPolicyChangeV1` is declared at `:47-59` with

```ts
  /** The caller must clear these before rendering another actionable preview. */
  readonly invalidates: Readonly<{
    readonly preview: true;
    readonly consent: true;
    readonly unconsumedGrants: true;
  }>;
  /** This value is always false: changing the dial does not mint authority. */
  readonly authorityGranted: false;
```

but the value every caller actually receives is the module-level frozen `INVALIDATES` at `:61-65`,
attached unconditionally by `changeAgentTrustPolicyV1` at `:212-225` — *including on an unavailable
outcome*, whose doc comment (`:208-211`) says "Consumers must invalidate every actionable preview,
consent, and unused grant **regardless of availability**." This is the single most important
mechanical fact for §3.1: profile application must go through `changeAgentTrustPolicyV1` so that the
`invalidates` object a caller sees is that same frozen instance, and not a re-literalled copy.

### 1B — What survives a reload today, and what does not

| posture | site | survives reload? |
| --- | --- | --- |
| Trust dial mode | `AgentTrustDial.tsx:166` — `useState<AgentTrustModeV1>('review-every-change')` | **No.** Component state. |
| Trust dial mode, host mirror | `AgentRunWorkspace.tsx:814` — `useRef<AgentTrustModeV1>('review-every-change')`, written only at `:6144-6146` | **No.** Not even React state. |
| Session allowlist grants | `agentOperationAllowlist.ts:116-127`, `durability: 'in-memory-session-only'` at `:123-124` | **No, and must never.** |
| Plan Mode armed | `AgentRunWorkspace.tsx:823` — `useState(false)` | **No.** |
| Operation policy (ADR 0014) | `agentOperationPolicyStore.ts:26` — `gimpshop:agentOperationPolicy` in `localStorage` | **Yes.** |
| Run history | `agentRunHistoryStore.ts:87-92` — IndexedDB `gimpshop-agent-run-history`, LRU cap 50 | **Yes.** |

Supporting detail:

- The dial's own copy states the constraint out loud, `AgentTrustDial.tsx:368-372`: "This
  session-only dial changes how review is presented. **It does not save a preference**, grant
  execution authority, or alter an active lease." That sentence is a UI contract this lane must not
  contradict; it is why the dial is out of scope (§5.2).
- The dial also *actively destroys* posture on scope change: `:188-199` rebuilds the allowlist from
  scratch whenever `documentId` or `runId` changes, and `:228-254` falls the dial back to
  `review-every-change` through the host boundary the moment milestone availability lapses.
- The operation policy is loaded exactly once, at mount: `AgentRunWorkspace.tsx:880-881`,
  `useState<AgentOperationPolicyResolutionV1>(loadAgentOperationPolicyV1)`. It is written only from
  two explicit human gestures, `handleOperationPolicyChange` at `:6110-6125` and
  `handleOperationPolicyReset` at `:6132-6141`, both of which attempt the write **first** and only
  clear a degraded resolution once the stored document was actually replaced.
- The persistence channel's own header (`agentOperationPolicyStore.ts:1-15`) explains why
  `localStorage` and not IndexedDB: `isGimpshopKey` in `src/lib/hosted/localPrivacy.ts:29-31` matches
  every key starting `gimpshop:` or `gimpshop.`, so Erase Local Data covers it with zero edits
  outside the lane, whereas an IndexedDB store would require appending a name to the hand-maintained
  `PRIVATE_DATABASES` list at `localPrivacy.ts:19-27`. **This lane inherits that reasoning verbatim**
  (§3.2).
> **DEVIATION (implementation, 2026-08-27): every `AgentRunWorkspace.tsx` anchor in this spec has
> drifted — AX0's Round-0a hook extractions landed before this lane ran.** The file is now 7,831
> lines (was 8,060). Re-derived anchors, verified by reading: the operation-policy load/save/reset
> cluster moved out of the workspace entirely, into
> `src/ui/automation/runWorkspace/useAgentOperationPolicy.ts` (`loadAgentOperationPolicyV1` at
> `:78`; the change/reset handlers live in the same hook, destructured at `AgentRunWorkspace.tsx:854-855`).
> The trust-mode host mirror is `AgentRunWorkspace.tsx:787` (was `:814`); `planModeArmed` is
> `:789-796` (was `:815-823`); `addTimeline`'s status side-effect is `:1204-1215` with
> `setStatusCode` at `:1212` (was `:1234`); `undoReviewedResult` is `:6172-6221` (was `:6338-6389`)
> with `setStage('stopped')`/`addTimeline('result-undone')` at `:6215-6216`; the one-append-per-run
> persist effect is `:6932-6993` (was `:7155-7165`) with the entry built at `:6978-6986` (was
> `:7207-7215`) and the single `store.append` call at `:6989` (was `:7218`). None of these files
> were edited by this lane; the anchors matter only because §1D's proof rests on them.

- Two small in-tree contradictions found while reading, neither in scope to fix:
  `agentOperationPolicy.ts:4` says "the 21 closed ADR 0010 operation classes" while `:31-37` says
  "(23 of them, per `AGENT_OPERATION_CLASS_IDS_V1`)". The list at
  `agentOperationAllowlist.ts:21-45` has **23** members. Report it; do not edit the file.

### 1C — The allowlist is the thing that must not be persisted, and it is already test-guarded

`agentOperationAllowlist.ts:1-11` opens with the prohibition ("this state must never be persisted
(no IndexedDB, no localStorage) or recorded in receipts as an authority claim"), `:100` sets
`AGENT_OPERATION_ALLOWLIST_GRANT_MAX_AGE_MS = 30 * 60_000`, `:108-114` gives every grant
`gesture: 'explicit-human-toggle'`, and `:245-258` is the single fail-closed membership check where
document, run, clock, class, and expiry all have to line up.

The guard is `agentOperationAllowlist.test.ts:194` — *"never touches localStorage or indexedDB across
a full grant→revoke→expire cycle (ADR 0010)"* — which stubs both globals at `:214-215` with recording
doubles. The one-way import rule that keeps it honest is stated at `agentOperationPolicy.ts:10-14`:
the policy module may import the allowlist module, **never the reverse**. Your new modules sit on the
same side of that edge as `agentOperationPolicy.ts` (they may import the allowlist; the allowlist
must never learn about them).

### 1D — The track record's raw material, and the two things it cannot see

The ledger is `agentRunHistoryStore.ts`. A stored row (`AgentRunHistoryEntryV1`, `:117-147`) carries
`schemaVersion`, `id`, `endedAt`, `terminalStatus`, the opaque `receipt`, `goalText`, `telemetry`,
plus optional `rewind` and `outcome`. Retention is `MAX_AGENT_RUN_HISTORY_ENTRIES = 50` (`:92`), LRU
by `endedAt`, evicted without decoding (`:430-456`).

**What the receipt journal actually proves.** `agentRunReceipt.ts:44-57` pins the journal to a
`Pick<>` of `turn | kind | tool | outcome | sideEffect | revisionBefore | revisionAfter |
summaryCode | errorCode`. The closed vocabularies, all in `agentRunProtocol.ts`:

- `kind`: `'observation' | 'tool-call' | 'proposal' | 'execution' | 'validation'` (`:171`)
- `outcome`: `'ok' | 'rejected' | 'failed' | 'skipped'` (`:647`)
- `sideEffect`: `'none' | 'visual-observation' | 'mutation' | 'local-region-review'` (`:648`)
- `summaryCode`: `'observed' | 'proposed' | 'executed' | 'validated' | 'review-required' |
  'no-safe-action' | 'repair-attempt-reverted'` (`:287`), where the comment at `:282-286` states
  `repair-attempt-reverted` "marks a mutation that failed its outcome assertions and was proven
  undone before a re-attempt."

**The tool → operation-class map exists and is exhaustive.** `agentStepExplanation.ts:242-244`:

```ts
export const AGENT_STEP_TOOL_CLASS_V1: Readonly<Record<AgentToolNameV1, AgentOperationClassV1 | null>> = Object.freeze(
  Object.fromEntries(AGENT_TOOL_NAMES.map((tool) => [tool, AGENT_TOOL_SURFACE_V1[tool].stepCapabilityClass])) as Record<AgentToolNameV1, AgentOperationClassV1 | null>,
);
```

and the sanctioned narrowing accessor is `agentRunPlan.ts:154-158`, `agentPlanStepOperationClassV1`.
`null` is a real value with a real meaning — e.g. `agentToolSurface.ts:156` gives
`gimpshop.revert_last_agent_change` `stepCapabilityClass: null`. A `null` class must be **counted and
excluded**, never folded into a neighbour.

**There is already a pure aggregator over this ledger, and it is not per-class.**
`src/lib/automation/agent/agentRunInsights.ts` is 1,150 lines of exactly the discipline this lane
needs, and it shipped with **no ADR** (`ls docs/adr/` shows nothing about insights; the highest ADRs
on disk are `0056` and `0057`). Its header (`:1-38`) is the charter argument AX7 inherits:

> The only input is the bounded, **local-only** IndexedDB history … Nothing computed here is
> persisted, exported, or placed in any provider request … They describe what the stored ledger
> already shows. They never prescribe, never predict, and never suggest changing a safety setting —
> this module has no authority of any kind.

Its shape: fixed-point means (`AGENT_RUN_INSIGHTS_FIXED_POINT_SCALE = 100`, `:67`), basis-point
shares (`:70`), minimum sample sizes (`:73-79`), deterministic oldest→newest ordering with an `id`
tiebreak, and `excludedEntries` / `ignoredBeyondCap` counters. Its per-row type
`AgentRunInsightsToolRowV1` (`:275-288`) is keyed on **`tool`**, not on operation class. **The delta
AX7 owns is the class rollup and the trust-relevant axes; the tool rollup is done.** Do not edit
`agentRunInsights.ts` — AX8 may need it in the same round (§5.3).

**Two things the ledger cannot tell you. Both falsify part of the brief.**

1. **The stored `outcome` verdict is never written.** `AgentRunHistoryEntryV1.outcome` exists
   (`agentRunHistoryStore.ts:139-146`) and `AgentRunHistoryAppendInputV1.outcome` accepts it
   (`:159`), but `grep -rn "\.append(" src` returns exactly one production call site,
   `AgentRunWorkspace.tsx:7218`, and the entry it appends is built at `:7207-7215`:

   ```ts
   const entry = {
     id: pending.runKey,
     endedAt: now(),
     terminalStatus: statusCode,
     receipt,
     goalText: goal,
     telemetry: telemetry.summary(),
     ...(rewind ? { rewind } : {}),
   };
   ```

   No `outcome`. Consequence: `agentRunInsights.ts:666-676` tallies `expectations` from
   `run.outcomeVerdict`, which is decoded from `entry.outcome` at `:630-639`, so on a real
   installation **every analyzed run falls into `undeclared`**. A track record that keys "repaired"
   off the stored outcome record would compute a constant zero. Key it off the journal's
   `repair-attempt-reverted` summary code instead (§3.3).

2. **The human Keep/Undo decision is not journalled per mutation.** `undoReviewedResult`
   (`AgentRunWorkspace.tsx:6338-6389`) performs the undo directly against the editor store
   (`live.undo()` at `:6359`), verifies it against the exact reviewed history state, then calls
   `detachRunAuthority`, `setStage('stopped')` and `addTimeline('result-undone', 'ok')` at `:6382`.
   `addTimeline` sets the run's status code as a side effect (`:1234`), so `result-undone` is a real
   terminal status and is in the "Stopped Safely" tone set at `agentRunInsights.ts:124-139`. But it
   is a **run-level** fact, and it is subject to the one-shot append guard: the persist effect
   (`AgentRunWorkspace.tsx:7155-7165`) returns early when `pending.persisted` is already true, and
   its own comment says "One append per run key at its **first** terminal stage."

   > **Unverified hypothesis.** I did not prove whether the run reaches `stage === 'stopped'` (and
   > therefore persists) *before* the human's Keep/Undo, which would mean `result-undone` never
   > lands as a stored `terminalStatus`. The lane must settle this by test before reporting a
   > `humanUndoneRuns` figure, and record a deviation if it comes out the other way.

   > **DEVIATION (implementation, 2026-08-27): the hypothesis is RESOLVED — `result-undone` DOES
   > land as a stored `terminalStatus` on the default path, and `humanUndoneRuns` ships as a
   > documented LOWER BOUND.** Verified by reading the current tree: when the run offers the
   > Keep/Undo result review it sets `setStage(repairClosesRun ? 'stopped' : 'paused')`
   > (`AgentRunWorkspace.tsx:5203`), and `'paused'` is non-terminal for the persist effect
   > (`:6932-6933` fires only on `'finished'`/`'stopped'`). So in the default path the human's
   > Undo click IS the run's first terminal transition: `undoReviewedResult` performs
   > `setStage('stopped')` + `addTimeline('result-undone')` (`:6215-6216`), `addTimeline` sets the
   > status code (`:1212`), and the persist effect then stores `terminalStatus: 'result-undone'`
   > (`:6981`). It does NOT land when `repairClosesRun` already closed the run at `'stopped'`
   > before the decision (`:5203`) — `pending.persisted` is then already true — and a
   > deferred-card undo mid-run (`:6700-6701`) sets a status a later terminal overwrites. The
   > field is therefore kept, named `humanUndoneRuns`, documented in the module header as "stored
   > rows whose recorded terminal status is `result-undone` — a run-level lower bound on human
   > undos", and never a per-class rate.

   The rewind ledger is the only per-mutation durable trace, and it deletes its own evidence:
   `agentRunRewindLedger.ts:95-104` documents that after a proven rewind `rewoundToIndex` "is by
   construction the number of checkpoints that remain (`truncateAgentRunRewindLedgerV1` keeps exactly
   `m[0…index-1]`)". The checkpoints of the *undone* mutations — and with them their `tool` fields
   (`:80-86`) — are gone. So a per-class human-undo rate is **not** directly derivable. §3.3 says
   what to do instead.

### 1E — Bundle, gates, and the contention map

- **Runway.** `scripts/check-bundle-budget.ts:186-197`: `BOOT_GZIP_BUDGET_BYTES = 522 * KB`,
  `PRECACHED_JS_GZIP_BUDGET_BYTES = 1118 * KB`, `ON_DEMAND_JS_GZIP_BUDGET_BYTES = 300 * KB`,
  `NON_AGENT_ON_DEMAND_JS_GZIP_BUDGET_BYTES = 220 * KB`. Measured at IMP61C Half A: Agent Run
  on-demand **280.40 / 300 kB → ~19.6 kB gzip for the entire AX program**; install-precache
  **1117.30 / 1118 (0.34 kB)**; boot **521.09 / 522 (0.92 kB)**. **Raising a fence is the named
  anti-pattern** (`AGENTS.md:431-441`). This lane's answer is structural, not budgeted: a module with
  no production importer contributes zero bytes to every chunk (§3.4, §6.8).
- **Hot files, and why this lane avoids them.** `AgentRunWorkspace.tsx` is 8,060 lines with no
  extension seam. `AgentRunWorkspace.regions.test.ts` pins a `REGION_MEMBERSHIP` matrix of literal
  JSX marker strings (`:42-68`) and asserts, for each marker, that the set of production files
  containing it equals an exact expected-owner list (`:90-103`). Its universe is every non-test
  `.tsx` under `src/ui/automation/runWorkspace/` plus `AgentRunWorkspace.tsx` (`:21-40`).

  > The north star's summary of this test is slightly stale in two ways I confirmed by reading it:
  > `REGION_MEMBERSHIP` names **five** region files, not three — `AgentRunReceiptRegion.tsx` and
  > `AgentRunHistoryRegion.tsx` are in the matrix at `:67-68` — and the marker count is **18**, not
  > 19 (5 intake + 3 stream + 8 decision + 1 receipt + 1 history). The operational consequence is
  > unchanged and binding: **creating any new `.tsx` under `runWorkspace/` puts it into the matrix's
  > universe, and merely quoting one of the 18 marker strings — in a comment — turns the suite red.**
  > This lane creates no `.tsx` anywhere, so it cannot trip it.
- **Gates.** `npm run lint` (`eslint .`, 0 errors, 33 warnings is the ceiling and must not grow) ·
  `npm run typecheck` (`tsc --noEmit`) · `npm run build` (`tsc -b && vite build`) ·
  `npx vitest run --no-file-parallelism` · `npx vite-node scripts/check-bundle-budget.ts` (**no npm
  alias exists**; it must follow a build) · `npm run docs:check` · `npm run automation:check` ·
  `npm run automation:artifacts:check` · `npm run agent:parity:check` · `npm run ui:contract:check`.
  Baseline: **871 test files / ~11,158 tests / 1 skip.** Never run `test:e2e:agent-run:live` — it is
  billed.

  > **DEVIATION (implementation, 2026-08-27): the baseline above predates Round 0.** On this
  > lane's branch point (`e76b46df`, post-AX0/AX1/AX3/AX4 merges) the measured baseline is
  > **877 test files (876 passed, 1 skipped) / 11,330 tests (11,329 passed, 1 skipped)**, lint
  > 0 errors / 33 warnings, and the §6.10 expectation becomes 877 + 3 = **880 files**. Bundle
  > baseline re-measured at this exact HEAD before any change: entry 298.10 / boot 521.11 /
  > install-precached 1117.70 / Agent Run on-demand 281.38 / non-Agent on-demand 214.28 kB gzip.
- **Why the gates are inert for this lane, verified:** `check-docs.ts:13-37` compares *directory*
  layout (two levels below `src/`, three under `src/lib/automation`), so new **files** in the
  existing, already-documented `src/lib/automation/agent/` need no doc edit — but a new
  **directory** would. `check-ui-contract.ts:1-30` scans className/label string literals; a `.ts`
  module with no JSX is untouched. `check-agent-parity.ts:116-151` sweeps the hand-maintained
  `AGENT_PARITY_REGISTRY_CLOSURE_V1` list; a module not on that list is not swept. There is no
  orphan-module or dead-export gate in `scripts/` and no `knip`/`no-unused-modules` rule in
  `eslint.config.js`, so a module whose only importers are its own tests is legal.
- **CHANGELOG.** `CHANGELOG.md:1-12`: entries are for "any change a **user** would notice." This
  lane changes nothing a user can see, so it writes no entry — which also removes a four-way merge
  conflict with AX5/AX6/AX8 (§5.7).

---

## 2. Authority

**No ADR. This lane mints none and consumes none.**

**ADR 0065 — "Durable trust graduation: persisted, expiring, revocable per-class review deferrals
earned from recorded outcomes" — is scheduled to AX4/AX24** in the north star's §4 table
(`north-star-agent-experience.md:159`). AX4 drafts it in Round 0; AX24 consumes it in Round 5. **AX7
must not draft it, must not cite a number for it beyond naming it as the future consumer, and must
not ship anything that would be a graduation.** ADR numbers come only from that table; `0047-0053`
are reserved for Frontier M2-M7. If you find yourself wanting a number, you have left scope — stop
and escalate.

The charter argument for building this without an ADR, in four parts:

1. **A profile stores posture, and posture is re-adjudicated on every apply.** Persisting the string
   `'review-at-milestones'` grants nothing, because `agentTrustPolicyAvailabilityV1` (`:191-206`) is
   consulted at apply time against *live* evidence, and both eligible routes are session-scoped: the
   Procedure M audit is a live workspace projection, and the allowlist grant is
   `durability: 'in-memory-session-only'` with a 30-minute ceiling. A stored `review-at-milestones`
   therefore fails closed to `unavailable('milestone-schedule-required', …)` on a fresh reload,
   every time. §7 M1 is the mutation that proves this rather than asserting it.
2. **The operation policy half is already persisted under ADR 0014, and the profile writes through
   the same setter and the same codec.** No new storage semantics, no new document version for the
   policy itself, and `agentOperationPolicyLooseningsV1` (`agentOperationPolicy.ts:244-255`) still
   reports every class a profile would move toward less review, so a loosening remains a thing the
   caller has to confirm rather than something a profile can do silently.
3. **Plan-mode default is monotone-safe.** `planModeArmed` is documented at
   `AgentRunWorkspace.tsx:815-823` as "the operator's explicit gesture" that "grants nothing on its
   own", and arming it *adds* a review step (a plan must be proposed and approved first). The stored
   default is `false`; the only value that differs from the default adds review. Nothing here can
   reduce it.
4. **The track record has an exact in-tree precedent that shipped without an ADR.**
   `agentRunInsights.ts` reads the same ledger, is pure, is never persisted or transmitted, and
   states in its own header that it "never prescribe[s], never predict[s], and never suggest[s]
   changing a safety setting". AX7's track record inherits that sentence as a binding constraint on
   its own API surface (§3.3): it returns counts and basis-point shares, and it must not return a
   recommendation, a threshold verdict, an "eligible" boolean, or anything shaped like permission.

**Where the ADR line actually is, so you can see you are not near it.** Any of the following would
require ADR 0065 and are therefore §5 items: persisting a grant; letting a stored posture satisfy an
availability check without live evidence; returning a boolean that some caller could read as "this
class has earned deferral"; auto-applying a profile without a human gesture; or extending grant
lifetime past `AGENT_OPERATION_ALLOWLIST_GRANT_MAX_AGE_MS`.

---

## 3. The decision

Three new modules and three new test files in `src/lib/automation/agent/`. No new directory (§1E),
no `.tsx` (§1E), no edits to existing source.

### 3.1 `agentDelegationProfile.ts` — the pure profile codec and applier

*Suggested shape; deviate with justification recorded here.*

```ts
export const AGENT_DELEGATION_PROFILE_VERSION = 'agent-delegation-profile-v1' as const;
export const AGENT_DELEGATION_PROFILE_DOCUMENT_VERSION = 'agent-delegation-profile-document-v1' as const;
export const MAX_AGENT_DELEGATION_PROFILES_V1 = 8;
export const MAX_AGENT_DELEGATION_PROFILE_NAME_CHARS = 48;
export const AGENT_DELEGATION_PROFILE_DOCUMENT_MAX_BYTES = 16_384;

/** Posture only. Never a grant, never a lease, never an authority claim. */
export interface AgentDelegationProfileV1 {
  readonly version: typeof AGENT_DELEGATION_PROFILE_VERSION;
  readonly id: string;                                  // /^[a-z0-9][a-z0-9-]{0,63}$/
  readonly name: string;                                // LOCAL-ONLY, user-authored
  readonly trustMode: AgentTrustModeV1;                 // parse refuses 'review-destructive-only'
  readonly operationPolicy: AgentOperationPolicyClassMapV1;
  readonly planModeArmedDefault: boolean;
  /** Structural markers, mirroring agentOperationAllowlist.ts:123-126. */
  readonly durability: 'local-preference-only';
  readonly carriesSessionGrants: false;
  readonly authorityGranted: false;
}
```

- **`review-destructive-only` is refused at parse time** with a coded refusal
  (`profile-trust-mode-unavailable`), on the strength of `agentTrustPolicy.ts:96-102`. Storing it
  would be storing a posture the product has decided has no admissible meaning.
- **The name is local-only user-authored text.** `docs/AUTOMATION.md:1468` establishes that no
  user-authored text travels provider-ward. Reuse `safeAgentRunGoalTextV1` from `agentRunProtocol.ts`
  for the bound + NFKC + control/bidi/zero-width rejection — that is exactly the precedent
  `agentRunHistoryStore.ts:304` sets for retained `goalText`.
- **The document codec mirrors `agentOperationPolicy.ts`:** strict, closed-key, no repair, no
  coercion, byte cap applied **before** `JSON.parse` (`:368-374`), forbidden-key check for
  `__proto__`/`constructor`/`prototype` and own symbols (`:306-312`), canonical serialization so
  export→import→export is byte-identical, and a non-cryptographic FNV-1a 64 checksum for corruption
  detection only. Embed the operation policy half as a full `AgentOperationPolicyDocumentV1` and
  checksum it with the already-exported `agentOperationPolicyChecksumV1` (`:276-278`); for the
  library envelope, **mirror** the private `fnv1a64` at `:267-274` locally rather than exporting a
  new symbol from a file this lane does not own.
- **The applier is pure and delegates every decision.**

```ts
export interface AgentDelegationProfileApplicationV1 {
  readonly profileId: string;
  /** The exact object the dial's host boundary receives — including its frozen `invalidates`. */
  readonly trustPolicyChange: AgentTrustPolicyChangeV1;
  /** The policy the ADR 0014 setter would then be handed. */
  readonly operationPolicy: AgentOperationPolicyV1;
  /** Classes this profile moves toward LESS review than the live policy: a confirm, not a refusal. */
  readonly loosenedClasses: readonly AgentOperationClassV1[];
  readonly planModeArmedDefault: boolean;
  /** Always empty. A profile can never carry a session grant. */
  readonly sessionGrants: readonly [];
  readonly authorityGranted: false;
}

export async function applyAgentDelegationProfileV1(
  profile: AgentDelegationProfileV1,
  previousMode: AgentTrustModeV1,
  currentPolicy: AgentOperationPolicyV1,
  milestoneEvidence?: AgentTrustMilestoneEvidenceV1,
  allowlistEvidence?: AgentTrustAllowlistEvidenceV1,
): Promise<AgentDelegationProfileApplicationV1>;
```

> **DEVIATION (implementation, 2026-08-27): the suggested `AgentDelegationProfileApplicationV1`
> shape had no field carrying the mode the caller actually holds after an application, which is
> the very thing criterion 5 and mutation M1 assert.** An `adoptedTrustMode: AgentTrustModeV1`
> field was added: `availability.available ? profile.trustMode : previousMode` — pure forwarding
> of `changeAgentTrustPolicyV1`'s verdict, the same fallback the dial's own host boundary
> performs (`AgentTrustDial.tsx:227-253`), not a decision of this module's. Two smaller shape
> deviations: `createAgentDelegationProfileV1`'s input `trustMode` is a plain `string` (the
> narrowed union remains the OUTPUT type), so the destructive-only refusal is a tested runtime
> behavior; and the stored per-profile record carries the three structural markers
> (`durability` / `carriesSessionGrants` / `authorityGranted`) explicitly, with the parser
> refusing any record that drops or bends one.

  It calls `changeAgentTrustPolicyV1(previousMode, profile.trustMode, milestoneEvidence,
  allowlistEvidence)` and `agentOperationPolicyLooseningsV1(currentPolicy, profilePolicy)` and does
  **no** decision of its own. When `trustPolicyChange.availability.available === false`, the mode is
  **not** adopted — the caller keeps `previousMode` — and the returned change still carries the
  frozen `invalidates`, exactly as the dial's own fallback path at `AgentTrustDial.tsx:228-254`
  does. The function touches no storage and no clock.

### 3.2 `agentDelegationProfileStore.ts` — the only storage-touching module in the lane

A near-transliteration of `agentOperationPolicyStore.ts`, and deliberately so:

- Key `gimpshop:agentDelegationProfiles` — `gimpshop:camelCase`, so `isGimpshopKey`
  (`localPrivacy.ts:29-31`) sweeps it under Erase Local Data with **zero edits outside this lane**.
  `localStorage`, not IndexedDB, for exactly the reason at `agentOperationPolicyStore.ts:1-15`; a
  library of at most 8 posture bundles does not need a database, and IndexedDB would force an edit to
  `PRIVATE_DATABASES` (`localPrivacy.ts:19-27`), which is outside §4.
- `ambientStorage()` guarded by try/catch on **property access**, not just `getItem` — a browser
  that blocks storage throws on the former (`agentOperationPolicyStore.ts:39-45`).
- **Reading never writes.** A malformed stored value stays on disk so the operator can inspect or
  export it; only an explicit clear removes it, and it removes the key rather than writing a default.
- Every uncertain load resolves to a coded refusal whose documented fallback is **more** review: the
  built-in baseline profile (`review-every-change`, catalog-default policy, plan mode off). Codes:
  `profile-storage-unavailable` | `profile-storage-write-failed`, plus the codec's own refusal set.
- **The prohibition test lives here** (§6.4): stub `localStorage`, `sessionStorage` and `indexedDB`
  with recording doubles and assert that (a) the *codec* module touches none of them, and (b) no
  serialized profile document ever contains any of the strings `grantedAtMs`, `expiresAtMs`,
  `gesture`, `explicit-human-toggle`, or `in-memory-session-only`. This is the mirror of
  `agentOperationAllowlist.test.ts:194`, written in the file that can actually see the profile bytes.

### 3.3 `agentDelegationTrackRecord.ts` — a pure derivation, and an honest one

```ts
export function buildAgentDelegationTrackRecordV1(
  entries: readonly AgentRunHistoryEntryV1[],
): AgentDelegationTrackRecordV1;
```

Per operation class (rolled up via `agentPlanStepOperationClassV1` from `agentRunPlan.ts:154-158`;
`AGENT_STEP_TOOL_CLASS_V1` at `agentStepExplanation.ts:242-244` is the underlying table):

| field | derived from |
| --- | --- |
| `mutationAttempts` | journal rows with `kind === 'execution' && sideEffect === 'mutation'` |
| `applied` | of those, `outcome === 'ok'` |
| `rejected` / `failed` / `skipped` | of those, the matching `outcome` |
| `repairReverted` | of those, `summaryCode === 'repair-attempt-reverted'` (`agentRunProtocol.ts:282-287`) |
| `runs` | distinct run ids contributing at least one attempt |
| `appliedShareBp`, `repairRevertedShareBp` | integer basis points, `agentRunInsights.ts:70` convention |
| `allowlistable` | `AGENT_ALLOWLISTABLE_OPERATION_CLASSES_V1.includes(class)` — a **fact**, not a verdict |

> **DEVIATION (implementation, 2026-08-27): the `repairReverted` row of this table is wrong as
> written and would have computed a constant zero for every class — exactly the §8 risk-6 failure
> mode, on a different axis than predicted.** The `repair-attempt-reverted` marker may legally
> ride ONLY the revert tool's own journal row: `recordProvenRepairRevert`
> (`AgentRunWorkspace.tsx:1276-1289`) journals it as `execution` / `gimpshop.revert_last_agent_change`
> / `ok` / `mutation`, and the receipt REFUSES the code on any other row —
> `hasValidSuccessfulSemantics` at `agentRunReceipt.ts:474-491` ("it belongs only to a proven
> revert") and again at `:508-513`. `gimpshop.revert_last_agent_change` has
> `stepCapabilityClass: null` (`agentToolSurface.ts:156`), so "of those [class rows],
> `summaryCode === 'repair-attempt-reverted'`" filters a set that is empty for every named class.
> What was built instead: per-class `repairReverted` counts **exact attempt/revert pairs**,
> attributed to the paired ATTEMPT row's class, using the same pairing discipline as the shipped
> `deriveAgentRunMutationAccountingV1` (`agentRunLimits.ts:76-164`): the candidate is the
> immediately prior standing proven successful non-revert mutation; non-mutating rows may
> intervene; another non-skipped mutation clears it; pairing requires the same turn and
> `candidate.revisionAfter === revert.revisionBefore`. A marker revert that pairs with nothing
> proves no repair of any class and is counted in a new run-level `unpairedRepairReverts` field
> (mirroring the accounting's own vocabulary). The revert rows themselves are null-class mutation
> rows and land in `unclassifiedMutationRows`, per §3.3's counted-never-folded rule. Tests pin a
> non-zero paired count from realistic rows, non-pairing across an intervening mutation and
> across a turn boundary, and a plain unmarked revert producing no repair evidence.

Run-level: `runsAnalyzed`, `excludedEntries`, `ignoredBeyondCap`, `unclassifiedMutationRows` (the
`null`-class rows, counted, never folded), `rewoundRuns` (`rewind.rewoundToIndex !== null`), and
`humanUndoneRuns` (`terminalStatus === 'result-undone'`) — **subject to the §1D unverified
hypothesis; if it cannot be proven to land, drop the field and record the deviation rather than
shipping a figure you cannot defend.**

> **DEVIATION (implementation, 2026-08-27): `rewoundRuns` cannot be derived by importing the
> rewind-ledger codec — a fail-closed isolation suite this spec did not anticipate forbids the
> reference.** `agentRunRollback.test.ts:660-728` ("human-gesture isolation › is referenced only
> by the workspace anchor and its own lane files") sweeps every `src/**/*.ts(x)` for the textual
> pattern `agentRunRollback|agentRunRewindLedger|RunRollbackControl|RunCheckpointList|
> runWorkspace/runRollback|planAgentRunRewindV1|executeRunRewind` and pins an exact allowed-owner
> list (`:674-717`) that no §4 file of this lane may join — even naming the ledger module in a
> comment turns it red, which the first full-suite run proved
> (`unexpected rollback reference in src/lib/automation/agent/agentDelegationTrackRecord.test.ts`).
> The suite is not this lane's to edit, and adding lane files to its allow-list would widen a
> reference set whose whole point is that the rollback/rewind human-gesture surface has no second
> entry path. What was built instead: `readRewindProof` in `agentDelegationTrackRecord.ts` — a
> structural read of the ONE durable fact the record needs, through the shared
> `readExactDataRecord`/`readDenseDataArray` readers, pinning the exact-key shape, the version
> string by value, the bounded index, and the documented index-equals-remaining-checkpoints
> equality, while holding zero references to the guarded surface. Deep per-checkpoint proof
> remains the history store's decode contract (it refuses rows carrying an unprovable proof); a
> torn proof (`rewoundToIndex !== checkpoints.length`) reads the whole row as corrupt, pinned by
> test. This is also the right coupling direction on ADR 0065's own terms: nothing on the
> track-record side may sit anywhere near an execution port.

Discipline copied wholesale from `agentRunInsights.ts:1-38`: re-validate every field against the
receipt's own closed grammars rather than trusting the store's opaque-receipt guard; count and
exclude undecodable entries instead of repairing them; order oldest→newest by `endedAt` with an `id`
tiebreak so identical input in any order gives identical frozen output; integer arithmetic only, no
float ever in the output; deep-freeze the result.

**Deliberately NOT done, and each for a reason:**

- **No `kept` / `undone` per-class rate.** §1D proves the human Keep/Undo decision is not journalled
  per mutation and that the rewind ledger deletes the undone checkpoints. Naming a "kept rate" would
  be inventing a number. *Suggested optional extension, only if you can prove it by test:* the last
  `provenMutations − rewoundToIndex` mutation rows of a rewound run's journal are the discarded ones,
  which would give a per-class attribution — but it rests on the checkpoint order matching the
  journal's proven-mutation order, which I did not verify. Prove it or omit it; do not assume it.
- **No `outcome`-record axis.** It is never written (§1D.1); a field keyed on it would be a constant
  zero that reads like evidence.
- **No thresholds, no minimum-sample gate, no `eligible` boolean, no observation strings.**
  `agentRunInsights.ts` has all of those, and they are the right shape for a *display* module. Here
  they would be the first half of a graduation rule, which is ADR 0065's to decide. The record
  reports; AX24 judges.
- **No sorting by "trustworthiness".** Order rows by the fixed `AGENT_OPERATION_CLASS_IDS_V1`
  sequence so the output carries no implied ranking.

### 3.4 What this lane deliberately does not wire, and why

**No production importer. No UI. No workspace edit.** North star §3.3 makes the workspace plus its
regions one contention unit owned by at most one lane per round, and AX7 is not a marked
`[workspace lane]` (AX9, AX19 and AX23 are). Wiring the profile into
`AgentRunWorkspace.tsx:880-881`/`:6110-6146` or into `AgentTrustDial.tsx` would collide with AX9 in
Round 2 and pre-empt the copy change AX24 has to make anyway (the dial's "It does not save a
preference" sentence at `:368-372`).

The upside is not only conflict-avoidance: a module whose only importers are its own tests is
tree-shaken out of every production chunk, so this lane's bundle cost against the **19.6 kB** of
whole-program Agent-Run runway is **zero** (§6.8). AX24 gets a mutation-audited substrate it can wire
in one place. State plainly in your report that **no user-visible behaviour changes in this lane**.

---

## 4. Scope — file ownership

An implementer lane may create or edit **only** these:

- `src/lib/automation/agent/agentDelegationProfile.ts` *(new)*
- `src/lib/automation/agent/agentDelegationProfile.test.ts` *(new)*
- `src/lib/automation/agent/agentDelegationProfileStore.ts` *(new)*
- `src/lib/automation/agent/agentDelegationProfileStore.test.ts` *(new)*
- `src/lib/automation/agent/agentDelegationTrackRecord.ts` *(new)*
- `src/lib/automation/agent/agentDelegationTrackRecord.test.ts` *(new)*
- `.codex/ax7-trust-track-record.md` *(this file — deviation blockquotes only)*

Anything else is out of bounds — including `PLAN.md`, `CHANGELOG.md`, `AGENTS.md`, `docs/**`,
`docs/adr/**`, `agentTrustPolicy.ts`, `agentOperationPolicy.ts`, `agentOperationPolicyStore.ts`,
`agentOperationAllowlist.ts` and its test, `agentRunInsights.ts`, `agentRunHistoryStore.ts`,
`agentStepExplanation.ts`, `agentRunPlan.ts`, `AgentTrustDial.tsx`, `AgentRunWorkspace.tsx`, every
file under `src/ui/automation/runWorkspace/`, `scripts/**`, and `vite.config.ts`. If you believe one
must change, **stop and say so in the report**.

## 5. Out of scope — with reasons

1. **Any production wiring, UI, or workspace edit.** §3.4. `AgentRunWorkspace.tsx` is 8,060 lines
   with no extension seam and is a one-lane-per-round contention unit (north star §3.3); AX7 is not
   the marked workspace lane for Round 1.
2. **`AgentTrustDial.tsx`.** Its copy at `:368-372` asserts "It does not save a preference." Changing
   that sentence is part of the change ADR 0065 authorizes, so it belongs to AX24 with the ADR in
   hand, not to a substrate lane without one.
3. **`agentRunInsights.ts`.** It is a plausible host for a class rollup and it is exactly the file
   AX8 (cost disclosure, same round) is most likely to open. A new sibling module conflicts with
   nobody; an edit there is a coin flip.
4. **Any actual autonomy grant, expiry policy, or graduation threshold.** ADR 0065 (AX4 drafts,
   AX24 consumes) owns all three. Shipping one here would pre-empt an unwritten ADR.
5. **Persisting session allowlist grants in any form, including "just the class list".** ADR
   0010/0021, `agentOperationAllowlist.ts:1-11`, and the guard at
   `agentOperationAllowlist.test.ts:194`. A class list plus a stored posture is a grant in two
   pieces.
6. **Making `review-destructive-only` storable or reachable.** `agentTrustPolicy.ts:96-102` ends
   "Do not make this reachable."
7. **`CHANGELOG.md`.** `CHANGELOG.md:1-12` scopes entries to changes a user would notice; this lane
   has none, and four Round-1 lanes editing one `[Unreleased]` block is a guaranteed conflict.
   Hand the orchestrator the sentence instead.
8. **Widening `AGENT_ALLOWLISTABLE_OPERATION_CLASSES_V1`.** `agentOperationAllowlist.ts:57-62`:
   "Expanding this list requires a new ADR, not a code change."
9. **Fixing the 21-vs-23 class-count contradiction** at `agentOperationPolicy.ts:4` vs `:31-37`.
   Real, worth fixing, and in a file this lane does not own. Report it.
10. **Cost, token, or dollar figures of any kind.** ADR 0025, enforced by
    `agentRunBurndown.test.ts:508,516` and `AgentRunCompareDialog.test.tsx:349`. AX8 owns that fight
    under ADR 0059.

## 6. Acceptance criteria

1. Three new modules and three new test files exist at exactly the §4 paths, and **no other file in
   the repository is modified** apart from this spec's deviation blockquotes.
   *Check:* `git status --porcelain` lists only the seven §4 paths.
2. `applyAgentDelegationProfileV1` returns the `AgentTrustPolicyChangeV1` produced by
   `changeAgentTrustPolicyV1` — the same object, with the module-frozen `invalidates` — and never
   constructs an `invalidates` literal of its own.
   *Check:* `grep -n "invalidates" src/lib/automation/agent/agentDelegationProfile.ts` returns no
   object-literal construction; the test asserts
   `Object.isFrozen(result.trustPolicyChange.invalidates)` and
   `result.trustPolicyChange.invalidates.unconsumedGrants === true` for both an available and an
   unavailable outcome.
3. A profile carrying `trustMode: 'review-destructive-only'` is refused by the parser with a coded
   refusal and can never be constructed.
   *Check:* the parse test asserts the code; `npm run typecheck` is zero-error with the stored trust
   mode typed as the narrowed union.
4. **A profile can never carry a session grant.** The serialized document of every profile the test
   suite can construct contains none of `grantedAtMs`, `expiresAtMs`, `gesture`,
   `explicit-human-toggle`, `in-memory-session-only`; `applyAgentDelegationProfileV1` returns
   `sessionGrants: []` and `authorityGranted: false`; and the codec module touches no storage global.
   *Check:* the named assertions in `agentDelegationProfileStore.test.ts`, plus
   `grep -rn "grantedAtMs\|expiresAtMs\|explicit-human-toggle" src/lib/automation/agent/agentDelegationProfile*.ts`
   returning matches **only** inside negative assertions in the test file.
5. A stored `review-at-milestones` profile applied with no milestone evidence and no live allowlist
   grant yields `availability.available === false` with code `milestone-schedule-required`, and the
   caller-visible adopted mode stays `previousMode`.
   *Check:* the named test, plus §7 M1.
6. `agentOperationPolicyLooseningsV1` is consulted and its result surfaced as `loosenedClasses`; a
   profile that loosens a class relative to the live policy reports it rather than applying silently.
   *Check:* a test with a `block` → `allow` delta on one class asserts that class appears in
   `loosenedClasses`.
7. The track record is pure and deterministic: same entries in any order produce a deeply equal,
   frozen result; a row whose class is `null` is counted in `unclassifiedMutationRows` and appears in
   no class row; an undecodable entry is counted in `excludedEntries` and never repaired.
   *Check:* three named tests, one per property.
8. **Bundle cost is zero.** No production module imports anything from the three new files.
   *Check:* `grep -rn "agentDelegationProfile\|agentDelegationTrackRecord" src | grep -v "\.test\."`
   returns only the three module files' own self-references; then
   `npm run build && npx vite-node scripts/check-bundle-budget.ts` reports Agent Run on-demand,
   install-precache and boot **unchanged to the byte** against the pre-change run. Record both
   numbers in the report.
9. No new directory under `src/`, and no `.tsx` anywhere.
   *Check:* `npm run docs:check` passes untouched; `git status --porcelain` shows no `.tsx`.
10. The full battery is green and the baselines hold: `npm run lint` 0 errors / **≤ 33** warnings ·
    `npm run typecheck` · `npm run build` · `npx vitest run --no-file-parallelism` at **871 + 3 = 874
    test files**, ~11,158 + N tests, **1 skip** · `npx vite-node scripts/check-bundle-budget.ts`
    (after the build) · `npm run docs:check` · `npm run automation:check` ·
    `npm run automation:artifacts:check` · `npm run agent:parity:check` · `npm run ui:contract:check`.
    *Check:* quote the vitest tail line and the lint warning count verbatim in the report.
11. Every §7 mutation was performed and produced the named red, and each was restored
    byte-identically. *Check:* the report quotes the failing assertion text for each, and
    `git diff --stat` after restoration shows no residue.

## 7. Verification

Run the mutation script below **after** the battery in §6.10 is green. For each: make the exact edit,
run the named test file, confirm the named red, then **restore byte-identically** (`git checkout --`
is not available to you in a shared tree — keep a scratchpad copy outside the repo and diff back).
Record `sha256` of each restored file.

- **M1 — persisted posture resurrects milestone deferral.** In `agentDelegationProfile.ts`, make
  `applyAgentDelegationProfileV1` adopt `profile.trustMode` unconditionally instead of honouring
  `trustPolicyChange.availability.available`.
  **Expected red:** the criterion-5 test in `agentDelegationProfile.test.ts` fails on the adopted-mode
  assertion. *This is the single most important mutation in the lane: if it does not go red, a stored
  profile can hand back milestone deferral with no live evidence, which is ADR 0065's decision to
  make and not this lane's.*
- **M2 — a re-literalled `invalidates`.** Replace the returned `trustPolicyChange` with a hand-built
  object carrying `invalidates: { preview: true, consent: true, unconsumedGrants: true }`.
  **Expected red:** the criterion-2 `Object.isFrozen` assertion. If it does not go red, your test is
  checking values rather than identity and cannot detect a caller that stops invalidating.
- **M3 — a grant leaks into a profile.** Add `grantedAtMs: Date.now()` to the serialized profile
  document. **Expected red:** the criterion-4 forbidden-substring assertion in
  `agentDelegationProfileStore.test.ts`. If it does not go red, the prohibition is decorative.
- **M4 — the codec touches storage.** Add a single `localStorage.getItem('x')` inside
  `agentDelegationProfile.ts`'s parse path. **Expected red:** the recording-double assertion in
  `agentDelegationProfileStore.test.ts`. This proves the storage boundary is where §3.2 says it is.
- **M5 — a `null`-class row is folded into a neighbour.** In `agentDelegationTrackRecord.ts`, map a
  `null` operation class onto the first class id instead of counting it as unclassified.
  **Expected red:** the criterion-7 unclassified-count test. `gimpshop.revert_last_agent_change`
  (`agentToolSurface.ts:156`) is the real fixture for this.
- **M6 — reading writes.** In `agentDelegationProfileStore.ts`, make the load path write a
  repaired document back when parsing fails. **Expected red:** a "malformed value survives a load"
  test asserting the raw stored string is byte-unchanged after a failed load.
- **M7 — nondeterminism.** Remove the `id` tiebreak from the track record's ordering.
  **Expected red:** the criterion-7 order-independence test, using two entries with equal `endedAt`.
  If it does not go red, add entries with equal `endedAt` until it does — a determinism test that
  cannot fail on a shuffled input is not testing determinism.
- **M8 — a loosening goes silent.** Make `loosenedClasses` always `[]`. **Expected red:** the
  criterion-6 test.

> **DEVIATION (implementation, 2026-08-27): M7's originally drafted fixture was an equivalent
> mutant, exactly as this section's own escape clause anticipated.** With two equal-`endedAt`
> entries that BOTH fall outside the retention window, the drop set is identical with or without
> the id tiebreak, and per-class sums are commutative, so removing the tiebreak stayed green. The
> fixture was strengthened before the audit ran: three equal-`endedAt` ties now straddle the cap
> boundary so exactly one survives and the tiebreak alone decides which. Under M7 the reversed
> input then keeps a different tie and the deep-equality assertion goes red. All eight mutations
> (M1-M8) produced their named reds and every file was restored byte-identically (sha256-checked
> against pre-mutation snapshots held outside the repo).

**What this proof does NOT establish — restate every line of this in your report:**

- It does not show that any operator's experience improves. Nothing is wired; no UI renders; no
  behaviour a user can observe changes in this lane. The value is entirely in what AX24 can wire.
- It does not prove the track record's numbers are *meaningful*. It proves they are derived
  deterministically from stored receipts. Whether a per-class applied-share is predictive of anything
  is unmeasured, and the north star's §9 says nothing in AX measures edit quality.
- It says nothing about the human Keep/Undo rate. §1D shows that signal is not durably recorded per
  mutation. `humanUndoneRuns`, if it survives, is a run-level count resting on an unverified
  assumption about append ordering.
- It does not prove the stored `outcome` record is absent from every installation — only that no
  production call site writes one today (`grep -rn "\.append(" src` → one site,
  `AgentRunWorkspace.tsx:7218`). A row written by an older build could carry one.
- It does not prove `changeAgentTrustPolicyV1` is correct. That module is out of scope and untouched;
  this lane only proves it is *consulted* rather than re-implemented.
- Bundle parity is proven for this tree at this commit. A later lane importing these modules pays
  their bytes then, against a fence that will have less headroom than 19.6 kB.
- No e2e ran. `npm run test:e2e:agent-run` has nothing to exercise here; `:live` is billed and was
  not run.

## 8. Risks / known failure modes

1. **The lane decides the profile "should really be wired up."** This is the most likely and most
   damaging deviation: it collides with AX9/AX24, edits an 8,060-line contended file, and pre-empts
   ADR 0065. If it feels pointless without wiring, that is the round structure working. Report the
   urge; do not act on it.
2. **`invalidates` gets re-literalled.** The `AgentTrustPolicyChangeV1` interface at
   `agentTrustPolicy.ts:47-59` types the field as an inline literal shape, which makes hand-building
   one type-check cleanly. Only the module-level frozen `INVALIDATES` at `:61-65` is the real object.
   M2 exists solely for this.
3. **The applier grows a decision.** Any `if` in `applyAgentDelegationProfileV1` that is not simply
   forwarding an upstream verdict is a policy decision this lane has no authority to make. Forward
   and report; never adjudicate.
4. **Duplicated persistence semantics drift from ADR 0014's.** `agentOperationPolicyStore.ts` has
   four hard-won behaviours (property-access guard, reading never writes, clear removes rather than
   defaults, failed write leaves a degraded state standing). Transliterate all four; M4 and M6 pin
   two of them.
5. **`profileId` name collision.** `agentTrustPolicy.ts:31` already uses `profileId:
   'interactive-s' | 'procedure-m'`, and `agentAuthorityProfile.ts` has `AgentAuthorityProfileId`.
   Neither is a delegation profile. Name your field `id`/`profileId` inside your own types only and
   never widen either existing union; a reader confusing the three is a real review hazard.
6. **The track record silently reports zeros.** If `repairReverted` is keyed off the never-written
   `outcome` record instead of the journal's `repair-attempt-reverted` summary code, every number is
   0 and every test built on a hand-made fixture still passes. Build at least one fixture from a
   realistic receipt shape and assert a **non-zero** count.
7. **Warning-budget creep.** The ceiling is 33 and must not grow. New modules with `unknown`-typed
   parsers attract `@typescript-eslint` complaints; fix them properly rather than adding a disable,
   and never delete an existing disable to make room.
8. **Round-1 sibling collision.** AX5, AX6 and AX8 are running in the same directory. §4 is an
   allow-list of files that do not exist yet precisely so the merge is trivial. If a sibling has
   created a file with one of your names, stop and escalate rather than merging into it.

## 9. Report

Return, in this order:

1. The diff summary per file, with line counts, and the `sha256` of each of the six new files after
   the §7 restorations.
2. The eight mutation results (M1-M8), each with the **quoted failing assertion text**, or an
   explicit statement that nothing went red and why — an honest gap is a result; papering over one is
   not.
3. The two bundle numbers from criterion 8, before and after, for Agent Run on-demand,
   install-precache and boot, with the statement that the delta is zero (or the exact delta if not).
4. The vitest tail line verbatim (files / tests / skips) and the `eslint .` warning count, against
   the 871 / ~11,158 / 1 and 33 baselines.
5. Every deviation you recorded as a dated blockquote in §1 or §3, restated.
6. Whether the §1D `humanUndoneRuns` hypothesis survived, with the evidence either way.
7. The exact `PLAN.md` paragraph for the orchestrator to apply, under a
   `## Agent-experience AX7 — Delegation profiles and the trust track record (2026-08-27) ✅`
   heading, and separately the one-line `CHANGELOG.md` sentence you would have written if this lane
   had shipped user-visible behaviour (it did not — say so).
8. The corrections this lane found in files it does not own: the 21-vs-23 class count at
   `agentOperationPolicy.ts:4`, and the north star's stale "three regions / 19 markers" summary of
   `AgentRunWorkspace.regions.test.ts`.
9. Every non-claim from §7, restated in your own words.
10. Do not claim any suite is green that you did not run, and do not claim any user-visible
    improvement — this lane has none by design.
