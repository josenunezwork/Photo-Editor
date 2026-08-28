# AX20 — The overnight shift: sequential unattended execution, honestly scoped

**Written 2026-08-27 by the planning session (Claude), for implementation by Codex.**

Photographers already know this workflow: queue the batch, go to bed, find the work done. GIMPshop
Web has the machinery and none of the surface. The owner's complaint — "giving agent projects to
work well" — lands hardest here, because this is the case where the human *wants* to leave and the
product gives them no way to say so, no way to bound what happens while they are gone, and no honest
statement of what the browser will actually do overnight.

**The scoping pass found something that changes this lane's shape.** The durable job pump already
runs unattended: `AutomationJobCoordinatorProvider` claims a lease, executes a project batch, and
loops to the next candidate with no human in the loop at all (`:508-531`). The missing thing is *not
permission* — it is that the queue is **invisible, unbounded, and unschedulable**. You cannot say
"start at 11pm", cannot say "do at most twelve and stop", cannot see at a glance how much of the
night is left, and are never told the fact that governs the whole feature: **a browser tab must stay
open, because the service worker caches and does not execute.**

This lane therefore builds a **brake, a clock, and a window** — never a key. Every mechanism below
delays work (`notBeforeAt`), stops work earlier than today (shift ceilings), or displays work that
already happens (the banner). Nothing lets anything run that could not already run, and nothing
reuses a consent gesture. That is the whole authority argument, and §2 makes it explicitly.

## Binding lane rules (these override anything below them)

1. **READ FIRST**: `AGENTS.md`, then `docs/agents/spec-authoring.md`, then
   `.codex/north-star-agent-experience.md` §§2-5 and §7, then `.codex/ax3-bundle-runway.md` §3.5
   (the per-lane byte contract — it is binding on this lane), then `docs/AUTOMATION.md:1041-1049`
   ("Jobs: Target Boundaries, Queue, And Safe Activity"). Where this spec and `AGENTS.md` disagree,
   `AGENTS.md` wins and you stop and say so in your report.
2. **Rebase.** Round 0 (AX0, AX1, AX2, AX3, AX4) and Rounds 1-3 merge before this lane starts.
   Rebase onto post-Round-3 `main`. `agent-project-lazy/` and the `agent-project` chunk name are
   AX3's deliverables and are assumed to exist; if they do not, **stop and escalate** — do not
   reserve a root yourself (AX3 byte contract §6).
3. **Do NOT edit `PLAN.md`.** The orchestrator writes every `PLAN.md` entry. Hand back the paragraph
   you would have written in your final report.
4. **Do not touch any file outside §4.** In particular `AgentRunWorkspace.tsx` and
   `src/ui/automation/runWorkspace/` are **AX19's** in this round (north-star §5 marks AX19 as the
   Round-4 workspace lane). This lane's design needs zero edits there; if you believe otherwise,
   stop and report rather than taking the file.
5. **Spec-then-falsify.** Every `file:line` below was read against the working tree on 2026-08-27
   and is still a hypothesis. When one dies, record it here as
   `> **DEVIATION (implementation, 2026-08-27): …**` with the true `file:line` and what you built
   instead. Do not silently substitute your own design.
6. **Never weaken a fail-closed test to make it pass.** This lane adds fences; it inverts none.
7. **Never delete an `eslint-disable` comment.** Several carry hand-written justifications.
8. **No new provider tool declarations.** `MAX_AGENT_PROVIDER_TOOL_DECLARATIONS_V1 = 20`
   (`agentProviderTurn.ts:502`), 18 in use, Frontier M6 owns the raise. This lane needs none. If you
   conclude it does, that is an escalation, not an edit.
9. **The UI copy must not imply background execution.** Any string this lane ships that could be read
   as "it runs with the tab closed" is a defect (§1C). Sentence case, product voice, `…` not `...`
   (`scripts/check-ui-contract.ts:12-14`).
10. **Measure the bundle before your first edit and after your last** (§6.10). The install-precache
    fence has **0.34 kB gzip of headroom**; several files in §4 are precache-charged. Escalate on
    red; never raise a fence.

---

## 1. Evidence

### 1A — The pump that already exists, and what makes it safe

`src/app/AutomationJobCoordinatorProvider.tsx` (656 lines) is the only React-owned integration point
for durable automation jobs; its own header says so at `:434-438` ("The DB fence remains the
cross-tab authority; this provider merely supplies a foreground runtime").

- **`schedulePump`**, `:464-470`: a `window.setTimeout(…, 0)` guarded by `pumpScheduledRef`, so
  repeated triggers coalesce into one pump.
- **The pump itself**, `:508-531`. The loop verbatim (`:519-524`):
  ```ts
  while (mountedRef.current) {
    const result = await automationExecutionGate.runExclusive(() => coordinatorRef.current!.runNext());
    setRunner({ capability: automationExecutionGate.getCapability(), latestPumpFailure: null });
    await refreshRef.current();
    if (result.status !== 'ran') break;
  }
  ```
  **This is the loop AX20 gates.** Note it drains until `runNext` stops returning `'ran'` — there is
  no ceiling of any kind today.
- **Cross-tab safety: yes, on three independent mechanisms.** (i) A Web Lock —
  `automationExecutionGate.runExclusive` wraps the whole `runNext` call; the comment at `:512-518`
  explains why it spans stale recovery, claim and execution ("a suspended owner may miss its short
  IndexedDB heartbeat, but another live tab must wait for that owner's browser-held lock"). (ii) An
  IndexedDB lease/fence — `database.claim(id, ownerId, leaseMs)` (`coordinator.ts:322-331`),
  `DEFAULT_LEASE_MS = 12_000` (`:64`), heartbeat-renewed and checked on every fenced write
  (`:405-420`, `stop = 'lost-fence'`). (iii) A `BroadcastChannel` named
  `gimpshop-automation-jobs-v1` (`:326`, `:550-558`), backed by a `FALLBACK_POLL_MS = 8_000`
  `setInterval` (`:327`, `:545-549`) whose comment (`:541-544`) says why the poll is kept: "a tab can
  crash after a lease transition or a backgrounded peer can miss a message."
- **Candidate selection**, `coordinator.ts:303-317`. Only `job.status === 'queued' && job.plan.kind
  === 'project-batch-v1'`, sorted `createdAt` then `id`. **This is the single insertion point for a
  not-before time.** The comment at `:300-301` states the parking precedent already: "Interrupted
  records are intentionally not candidates: an operator must explicitly resume/review them after an
  uncertain side effect."
- **Two more refusals already keep a queued job queued**: `:315-317` (no editor surface → `blocked`,
  stay queued) and `:305` (an adaptive plan this host cannot execute stays queued rather than being
  silently downgraded).

### 1B — What happens to an item that needs consent mid-flight: it parks, and the queue moves on

This is largely **already shipped**, and re-specifying it would waste the lane (north-star §2's rule).

- **Native permission prompts are structurally impossible from the pump.**
  `queryOnlyReadPermission` (`AutomationJobCoordinatorProvider.tsx:418-432`) is the materialization
  hook the coordinator is constructed with (`:498`). Its doc comment is the policy: "Durable/background
  execution has no user activation. It may inspect a handle's existing grant, but must never turn a
  queued job into a native permission prompt. Missing query support is treated as unavailable rather
  than optimistically attempting `getFile()`."
- **A cooperative pause parks at a safe checkpoint and returns `'ran'`** — `coordinator.ts:694-708`
  and `:880-894` transition to `'paused'` and `return { status: 'ran', jobId: job.id }`, so the
  pump's loop condition (`result.status !== 'ran'`) **continues to the next candidate**. Parking
  already does not stop the queue.
- **Parked records leave the candidate set** because the filter is `status === 'queued'` only.
- **The durable attention matrix exists**: `hasAutomationJobAttentionCondition` (`types.ts:929-938`)
  covers `paused`, `failed`, `interrupted`, uncertain-cancelled; `automationJobNeedsAttention`
  (`:940-942`) adds "not yet acknowledged" via optional `attentionReviewedAt` (`types.ts:292-293`);
  `markAttentionReviewed` (`database.ts:1721-1735`) is the acknowledgement.

**The real delta for AX20 is therefore narrow and worth stating precisely:** a parked item must not
count against a shift's completion ceiling, must not close the shift, and must be *visible in the
banner as parked*. Nothing about the parking mechanism itself changes.

**Relationship to AX18 (Review Inbox).** AX18 is in the *same* round and
`.codex/ax18-review-inbox.md` does not exist at the time of writing. **This lane must not depend on
it.** AX20 writes the already-durable attention signal above; AX18 later projects it. Until then the
Jobs dialog's existing **Needs Attention** grouping (`docs/AUTOMATION.md:1043`) is the inbox.
*Hypothesis, unverified: AX18's inbox reads `automationJobNeedsAttention`.*

### 1C — The service worker caches; it does not run the agent. There is no background execution.

`public/sw.js` is 124 lines and registers **exactly three** listeners: `install` (`:21`), `activate`
(`:53`), `fetch` (`:65`). `grep -c "addEventListener" public/sw.js` returns `3`. There is **no**
`sync`, **no** `periodicsync`, **no** `push`, **no** `message` handler, and no `showNotification`
call anywhere in it or in `scripts/sw-build.ts`. Its own header (`:3-9`) states the entire strategy:
"install-time precache + stale-while-revalidate for same-origin GET requests."

`scripts/sw-build.ts` (215 lines) rewrites `CACHE_VERSION` per build and emits the precache manifest;
it adds no listeners.

**Consequence, and it is the lane's headline honesty requirement:** an "overnight" run happens only
while a tab is open with the automation surface mounted. Adding a service-worker execution path is
permanently out of charter (north-star §9: "Scheduling is tab-open only; AX20 says so in its own UI
copy rather than implying otherwise"). The copy must say the tab must stay open — plainly, in the
banner, not in a tooltip.

### 1D — Background-tab throttling is real; design for it, do not pretend

*Verified in source; the browser behaviour itself is platform fact and is stated as such.*

Two of the pump's triggers are timers and are therefore throttleable in a hidden tab:
`schedulePump`'s `setTimeout(…, 0)` (`:466`) and the `FALLBACK_POLL_MS = 8_000` interval (`:545`).
Chromium clamps timers in hidden tabs and, after several minutes hidden, applies intensive
throttling of roughly one wake per minute. **What is *not* timer-driven is the pump's own drain
loop** (`:519-524`): once entered, it advances from job to job on promise resolution, not on a
timer. A `BroadcastChannel` message (`:552-556`) also wakes the pump without a timer.

**Design consequence, binding:** a scheduled start is a **not-before**, never an **at**. A job
scheduled for 23:00 may begin at 23:00, or at 23:01 when the throttled poll next fires, or when the
machine wakes from sleep. The copy must say "starts no earlier than", and no acceptance criterion in
§6 may assert punctuality. Device sleep, tab discard, and OS-level suspension stop the shift
outright; the durable ledger's stale-running recovery (`coordinator.ts:288`,
`database.claim` → `interruptExpiredJob` at `database.ts:944-960`) is what makes that survivable,
and it is already shipped.

### 1E — The BYO-key grant, and why a shift cannot launder one gesture into many runs

The lane brief flagged this as the central authority risk. **It is structurally absent, and the
proof is a one-line reference scan.**

- **The grant is run-bound and turn-counted.** `agentBrowserProviderConsent.ts:18-19`: "The grant
  buys a bounded number of outbound turns in one run, not an open channel."
  `consumeAgentBrowserProviderGrantV1` (`:178-200`) **revokes** — not merely refuses — on any
  `runId`/`documentId` mismatch (`:189-192`) or provider mismatch (`:193-196`), and decrements
  *before* the request is issued (`:198`): "a network failure must not hand the allowance back."
- **IMP61E's withdrawal is at `AgentRunWorkspace.tsx:749-761`**, inside `setStage`, verbatim:
  ```ts
  // ADR 0046: arming acknowledges spending a stored browser-provider key on
  // one run only. A terminal transition withdraws that acknowledgement so a
  // later run cannot silently mint a fresh grant from the earlier gesture.
  if ((next === 'finished' || next === 'stopped') && browserProviderArmedRef.current) {
    browserProviderArmedRef.current = false;
    setBrowserProviderArmed(false);
  }
  ```
  The second half of that fix is at `:2941-2945`: on a *new* run,
  `revokeAgentBrowserProviderGrantV1(runBrowserGrantRef.current)` with the comment "any previous
  run's key authorization dies with its run."
- **The jobs path cannot reach any of it.** `grep -rn "consumeAgentBrowserProviderGrantV1" src`
  excluding tests returns exactly two non-test hits: the declaration
  (`agentBrowserProviderConsent.ts:178`) and one importer,
  `src/ui/automation/runWorkspace/browserProviderTransport.ts:43` (used at `:126`). The durable job
  executor is `runAutomationProjectBatchWhileExclusive` (`recipe/runtime.ts:862`, wired at
  `AutomationJobCoordinatorProvider.tsx:500`) and has no edge to it. This matches north-star §1:
  "Cross-document work never runs a provider turn per document."

**So the shift cannot reuse a consent gesture, for the same reason it cannot make a network request:
there is no wire on this path.** That is only true while the shift refuses to start an interactive
Agent Run — which is why §3.6 makes that refusal a fail-closed, mutation-tested import fence rather
than a convention. Note the existing precedent that the record type already carries:
`createInteractiveAgentRunJobPlan` sets `executionAuthority: 'none'` and
`resumePolicy: 'explicit-user-action'` (`types.ts:158-160`), and `claim` refuses such records
outright (`database.ts:942`: `if (isInteractiveRunJob(record)) return { status: 'ineligible', job: record };`).

### 1F — The brief's burndown premise, falsified

The lane brief asked for "live burndown from the existing budget accounting (`AgentRunBudgetHud` and
`agentRunBurndown.ts`)". Those modules cannot serve a shift:

- `agentRunBurndown.ts` projects exactly three axes — `turns`, `mutation-authority`,
  `visual-observations` (`:76-80`) — keyed to `MAX_AGENT_TURNS` / `MAX_AGENT_MUTATIONS` /
  `MAX_AGENT_VISUAL_OBSERVATIONS` (`:186-192`) and typed against `AgentRunTelemetryLiveViewV1`. **A
  project-batch job has none of those axes**: it spends targets and wall-clock, not turns.
- `AgentRunBudgetHud.tsx` (251 lines) takes `AgentRunBudgetV1` and the live telemetry view directly
  (`:9-10`) and lives in `src/ui/automation/runWorkspace/`, which is pinned to the `agent-run` chunk
  (`vite.config.ts:291`). Importing it from a jobs surface would drag agent-lazy modules onto a
  precached path.
- ADR 0025 is visible in that file's header (`agentRunBurndown.ts:33-47`): cost is *deliberately*
  absent because "the client never observes provider token usage." **That rule binds this lane
  identically** — the shift banner shows counts, targets and clock time. No tokens, no money, no
  quota. AX8 owns any movement there, under ADR 0059.

**Decision (§3.5): a small, self-contained shift projection with its own closed copy tables, and no
import from `agentRunBurndown.ts`.** Report the ~10 lines of vocabulary duplication as a deliberate
cost with this reason, per AX3 byte contract §7(ii).

### 1G — Bundle: three of this lane's files are install-precache-charged, where headroom is 0.34 kB

- `assets/` is summed as **install-precached** (`check-bundle-budget.ts:917-923` over
  `report.chunkGzipBytes` = `readChunkGzipBytes(assetsDir)` at `:1092`). `agent-lazy/` is the Agent
  on-demand fence (`:1093`; `ON_DEMAND_JS_GZIP_BUDGET_BYTES = 300 * KB` at `:188`);
  `NON_AGENT_ON_DEMAND_JS_ROOTS` (`:499-514`) is the 220 kB aggregate.
- **`AutomationJobsDialog.tsx` and `AutomationJobCoordinatorProvider.tsx` carry no manual-chunk pin**
  (`grep -n "chunk: 'agent'" vite.config.ts` → 0 hits; the `agent-run` pins at `:290-295` cover
  `src/ui/automation/Agent` and `src/ui/automation/runWorkspace/` only). They emit as dynamic-import
  chunks under `assets/` — **precache-charged, against 0.34 kB of headroom** (north-star §3.1,
  `PLAN.md:10060-10063`).
- **Case-sensitivity trap.** `vite.config.ts:290` is `match: 'prefix', path:
  'src/ui/automation/Agent'`. `src/ui/automation/AgentShift/` would land silently in `agent-run`;
  `src/ui/automation/agentShift/` does not match. Use lowercase and pin explicitly.
- No npm alias for the gate: `npm run build` is exactly `tsc -b && vite build` (`package.json:11`),
  then `npx vite-node scripts/check-bundle-budget.ts`.

### 1H — The additive-field precedent, and its rollback hazard

`decodeAutomationJobRecord` (`types.ts:862-864`) is an exact-key check over 19 keys, one of which is
the optional `attentionReviewedAt` — **direct precedent for an optional top-level field**. The
hazard to report rather than discover: `list()` (`database.ts:687-700`) counts an undecodable record
as `corruptCount` and **drops it from the listing**, so a `notBeforeAt`-bearing job read by an older
build disappears from Jobs until the newer build returns. `attentionReviewedAt` accepted the same
hazard; state it in the report and in `CHANGELOG.md`.

---

## 2. Authority

**No ADR. This lane is in charter, and the argument has to be made rather than assumed** — the lane
brief correctly identified consent-laundering as the risk that would demand one.

The north-star §4 table assigns ADRs 0058-0065 to AX4/AX9, AX4/AX8, AX4/AX17, AX4/AX23, AX4/AX25,
AX4/AX14, AX4/AX10 and AX4/AX24. **AX20 appears nowhere in it.** 0047-0053 are reserved for Frontier
M2-M7. Do not mint a number.

The in-charter argument, in the order a skeptic would attack it:

1. **Unattended execution is not new authority, because it already happens.** The pump at
   `AutomationJobCoordinatorProvider.tsx:508-531` drains the queue with no human present and no
   ceiling. AX20 adds a ceiling and a clock. **Every mechanism in §3 is a restriction or a display.**
2. **`notBeforeAt` only ever delays.** It removes a job from the candidate set until a time; it can
   never add one. A record without the field behaves exactly as today.
3. **The shift window can only close the pump early.** Its verdict reads `'open'` when no shift
   exists (§3.3), so a tree with the feature and no shift opened is behaviourally identical to
   today's. §7 M4 proves that by mutation.
4. **No consent gate is weakened, widened, deferred, batched, or reused.** The shift adds no
   approval, no allowlist grant, no trust posture, and no plan proof. Anything that needs a human
   parks (§1B) — a mechanism that already exists and that this lane extends by exactly one property:
   *the shift does not treat a park as a reason to stop.*
5. **BYO-key consent cannot be laundered through the shift, structurally** (§1E). One consent gesture
   is bound to one `runId` + `documentId` and self-revokes on mismatch
   (`agentBrowserProviderConsent.ts:189-196`); the arming flag is withdrawn on every terminal stage
   (`AgentRunWorkspace.tsx:749-761`); and the job execution path has no importer of the consent
   module at all. **The shift never starts an interactive Agent Run.** §3.6 turns that sentence into
   a fail-closed import fence, and §7 M6 mutation-proves the fence.

**Escalate instead of proceeding, if any of these becomes true:**

- You conclude the shift needs to drive interactive Agent Runs, or to touch
  `browserProviderTransport.ts` / `agentBrowserProviderConsent.ts` in any way. That is a genuine
  authority change (a durable object above the run, spanning consent boundaries) and it belongs to
  AX6/AX9 under **ADR 0058**, not here.
- The install-precache budget goes red (§6.10). Fix order is AX3 byte contract §7:
  (i) move behind first use, (ii) delete duplication, (iii) escalate. **Never (iv) raise the number.**
- Agent on-demand grows by **more than 2 kB gzip** (AX3 byte contract §2). Stop and escalate.

---

## 3. The decision

Everything marked *suggested* may be deviated from with a recorded blockquote. The numbered
constraints and §6 criteria may not.

### 3.1 `notBeforeAt` — a durable, per-job not-before time

Add one optional top-level field to `AutomationJobBase` (`types.ts:286-304`), following the
`attentionReviewedAt` precedent exactly:

```ts
/** Earliest wall-clock time this job may be claimed. A not-before, never an at (AX20). */
notBeforeAt?: number;
```

1. **Decode** (`types.ts:863-864`): add `'notBeforeAt'` to the `hasOnlyKeys` list and validate as a
   non-negative finite integer. A present-but-invalid value decodes `null` (fail closed), matching
   `attentionReviewedAt` at `types.test.ts:213-216`.
2. **Candidacy** (`coordinator.ts:303-308`): a queued job with `notBeforeAt > now` is not a
   candidate. Use `this.now()`, the injected clock seam (`coordinator.ts:52`), never `Date.now()`.
   *Suggested:* return `{ status: 'idle' }` rather than `'blocked'` when the only remaining work is
   scheduled — a scheduled queue is idle, not stuck, and runner health copy should not degrade.
3. **Claim** (`database.ts:964-966`): re-check the same predicate inside `claim`'s transaction,
   beside the existing `record.status !== 'queued' || record.attempts.length >= …` guard, returning
   `{ status: 'ineligible', job: record }`. The listing the coordinator sorts is read *outside* the
   claim transaction, so without this a stale listing can claim a job whose start was pushed out.
   **This is defence against a real TOCTOU window, not belt-and-braces.**
4. **Mutation** (`database.ts`, beside `setPinned` at `:1706` and `markAttentionReviewed` at
   `:1721`): `setNotBefore(jobId, notBeforeAt: number | null)`. Guards: the record decodes; status is
   `'queued'` (else `{ status: 'invalid-transition' }`); `null` clears; more than
   `AGENT_SHIFT_NOT_BEFORE_HORIZON_MS` past `this.now` is rejected. Bump `updatedAt` via
   `bumpedTime`; route through `assertRecordStorable` like its two neighbours.
5. **Store** (`automationJobsStore.ts:218-234`): a `setNotBefore` action mirroring `setPinned`,
   announced through `announceMutation` (`AutomationJobCoordinatorProvider.tsx:601-604`) so peer
   tabs re-pump.

**A far-future or nonsense time must never strand a job silently.** The horizon guard above is one
half; the other is UI: the Jobs queue row for a scheduled job shows its time and a **Start now**
action that calls `setNotBefore(jobId, null)`.

### 3.2 The shift window is process-local and dies with the tab — deliberately

A shift is **not** a durable record. It lives in module scope, exactly as
`agentBrowserProviderConsent.ts` keeps its grants (`:74-75`, two `WeakMap`s and no storage), and for
the same reason: **a ceiling the operator set with a gesture must never outlive that gesture.** A
reload, a crash, or a second tab starts with no shift and therefore with today's behaviour.

This costs nothing an overnight run actually needs — the tab has to stay open anyway (§1C) — and it
buys the strongest possible statement in §2: nothing this lane adds can persist into a session the
operator did not open.

*Suggested home:* a new tiny module `src/lib/automation/project/jobs/shiftWindow.ts`. It is
**precache-charged** (§1G), so keep it to the channel, the frozen ceilings and the verdict type —
under ~40 lines, no React, no copy, no formatting. All presentation lives in `agent-project-lazy/`
(§3.5).

### 3.3 Ceilings the shift cannot exceed

Frozen constants in `shiftWindow.ts` (*suggested* values; argue any change in the report):

| constant | value | why |
| --- | --- | --- |
| `AGENT_SHIFT_MAX_ITEMS` | `50` | a night's work, not a week's |
| `AGENT_SHIFT_MAX_WINDOW_MS` | `12 * 60 * 60 * 1000` | one sleep |
| `AGENT_SHIFT_MAX_CONSECUTIVE_FAILURES` | `3` | a repeating failure is a bug, not a queue |
| `AGENT_SHIFT_NOT_BEFORE_HORIZON_MS` | `7 * 24 * 60 * 60 * 1000` | a scheduled job must not become a ghost |

The operator sets `maxItems`, `endsAt` and `maxConsecutiveFailures` **at or below** these; the
opener clamps rather than rejecting, and the banner states the clamped values it is actually using.

The gate:

```ts
export type AgentShiftVerdictV1 =
  | { readonly state: 'open' }
  | { readonly state: 'closed'; readonly reason: 'items' | 'window' | 'failures' | 'operator' };
```

**When no shift is open, the verdict is `{ state: 'open' }`.** That single default is what preserves
today's semantics for every operator who never uses this feature, and §7 M4 mutation-proves it.

The pump consults the gate **between candidates only** — after `runNext` returns, before the loop
re-enters (`AutomationJobCoordinatorProvider.tsx:519-524`). Suggested shape:

```ts
if (result.status !== 'ran') break;
if (readAgentShiftVerdict().state === 'closed') break;
```

**A closed shift never interrupts a running job.** Cancelling or pausing mid-target is what the
existing cooperative control requests are for (`coordinator.ts:694-708`); the shift is not a second
way to do it, and adding one would put an unfenced stop inside a leased execution.

*Suggested channel shape, mirroring `publishAutomationJobCoordinator`
(`AutomationJobCoordinatorProvider.tsx:650-653`):* a module-level `let` holding
`(() => AgentShiftVerdictV1) | null`, a `publishAgentShiftGate` setter called from the lazily-loaded
panel's layout effect with a cleanup that retracts it, and a `readAgentShiftVerdict()` that returns
`{ state: 'open' }` when nothing is published.

### 3.4 The safety rule — parking never stops the shift, and the shift never weakens a gate

Binding, and the single most important behaviour in this lane:

1. **Anything that needs consent or human review does not proceed.** It parks — which today means it
   becomes `paused`, `interrupted` or `failed`, leaves the candidate set, and raises an attention
   condition (`types.ts:929-942`). AX20 changes none of that machinery.
2. **A park does not close the shift.** The shift advances to the next candidate and increments a
   `parked` counter distinct from `completed`.
3. **A park does not count against `maxItems`.** Only a job that reached a terminal `succeeded`
   counts as completed. (*Suggested:* `failed` counts toward `maxConsecutiveFailures` and toward
   neither `completed` nor `parked`; report if you choose otherwise.)
4. **The shift confers no authority whatsoever.** It cannot approve, defer, batch, pre-authorize,
   allowlist, or auto-revert anything. It has no access to `agentTrustPolicy`, no access to any
   consent module, and no ability to answer a prompt on the operator's behalf.

### 3.5 The banner: three counts, one clock, one honest sentence

*Suggested* home: `src/ui/automation/agentShift/`, pinned to the `agent-project` chunk (§4), mounted
from `AutomationJobsDialog.tsx` behind `React.lazy` so the dialog's own precached chunk grows by a
lazy declaration and a conditional, not by a surface.

Contents, in priority order:

1. **The honest sentence, always visible while a shift is open.** *Suggested:* "This tab must stay
   open. GIMPshop Web runs the queue in this browser tab — it cannot run with the tab closed, and a
   sleeping device pauses the shift." Do not soften it, do not bury it in a tooltip, and do not pair
   it with any phrasing implying notifications or wake-ups.
2. **Burndown, as plain counts:** completed / ceiling, parked, failed, and either "ends at HH:MM" or
   the remaining window. `ElapsedMeter` (`src/ui/automation/runWorkspace/ElapsedMeter.tsx`) is
   reusable **only if** it proves free of `agent-run` chunk pull; otherwise render text, which is an
   acceptable answer here.
3. **Next start, phrased as a floor:** "Next scheduled job starts no earlier than 23:00." Never
   "starts at" (§1D).
4. **End shift**, setting the verdict to `{ state: 'closed', reason: 'operator' }` and letting the
   current job finish at its own safe checkpoint.

The scheduling control ("Start after…" plus **Start now**) rides the existing queued-job row.
*Suggested:* relative presets (in 1h / in 4h / tonight at 23:00) rather than a free date-time input
— fewer bytes, no timezone parsing, no way to type a year 3000.

**No cost, token, price or quota figure appears anywhere** (§1F; ADR 0025;
`agentRunBurndown.test.ts:508,516`).

### 3.6 The fail-closed fence: the shift cannot reach the interactive run

Add a source-text guard test asserting that no module under `src/ui/automation/agentShift/` and not
`src/lib/automation/project/jobs/shiftWindow.ts` imports, by any spelling:

- `agentBrowserProviderConsent`
- `runWorkspace/browserProviderTransport`
- `AgentRunWorkspace`
- anything under `src/ui/automation/runWorkspace/`

Model it on the repo's existing source-text scanners (`AgentRunWorkspace.regions.test.ts` is the
family). **Heed north-star §3.4's second-order trap:** `REGION_MEMBERSHIP`
(`AgentRunWorkspace.regions.test.ts:41-68`) pins an *exact* owner list over 18 marker strings, so a
new module that merely **quotes one of those markers in a comment** turns that suite red. Do not
paste marker strings into comments; if the suite goes red on a file you added, that is why.

### 3.7 Deliberately NOT done

No durable shift record, history or receipt (§3.2). No service worker execution, Notification, Web
Push or `periodicsync` (§1C). No wake lock — `navigator.wakeLock` is a different feature with its own
battery consequences; report it as a later-lane candidate if you find the shift dying to display
sleep. No change to what a batch may do to a document: the shift schedules and bounds, while
`agentAuthorityProfile.ts` and `adaptiveCanary.ts` stay untouched. No parallelism —
`runExclusive` enforces serial execution anyway. No rescheduling of a running or terminal job:
`setNotBefore` refuses anything but `queued`.

---

## 4. Scope — file ownership

An implementer lane may create or edit **only** these:

- `src/lib/automation/project/jobs/types.ts`
- `src/lib/automation/project/jobs/types.test.ts`
- `src/lib/automation/project/jobs/database.ts`
- `src/lib/automation/project/jobs/database.test.ts`
- `src/lib/automation/project/jobs/coordinator.ts`
- `src/lib/automation/project/jobs/coordinator.test.ts`
- `src/lib/automation/project/jobs/shiftWindow.ts` *(new)*
- `src/lib/automation/project/jobs/shiftWindow.test.ts` *(new)*
- `src/app/AutomationJobCoordinatorProvider.tsx`
- `src/app/AutomationJobCoordinatorProvider.test.ts`
- `src/state/automationJobsStore.ts`
- `src/state/automationJobsStore.test.ts`
- `src/ui/automation/agentShift/AgentShiftPanel.tsx` *(new)*
- `src/ui/automation/agentShift/AgentShiftPanel.test.tsx` *(new)*
- `src/ui/automation/agentShift/agentShiftBurndown.ts` *(new)*
- `src/ui/automation/agentShift/agentShiftBurndown.test.ts` *(new)*
- `src/ui/automation/AutomationJobsDialog.tsx`
- `src/ui/automation/AutomationJobsDialog.test.ts`
- `vite.config.ts` *(**append-only**: add `agent-project` pins for `src/ui/automation/agentShift/` at the **end** of the existing `agent-project` pin block. Do not reorder, reformat, or touch any other pin — AX17, AX19 and AX21 append to the same block this round, and an append is the only edit that merges cleanly.)*
- `tests/e2e/automation-jobs.home-library.spec.ts`
- `docs/AUTOMATION.md` *(the "Jobs: Target Boundaries, Queue, And Safe Activity" section at `:1041`)*
- `docs/USER_GUIDE.md`
- `CHANGELOG.md` *(`[Unreleased]`)*
- `.codex/ax20-overnight-shift.md` *(deviation blockquotes only)*

Anything else is out of bounds — in particular `PLAN.md`, `AgentRunWorkspace.tsx` and all of
`src/ui/automation/runWorkspace/` (AX19's this round), `agentBrowserProviderConsent.ts`,
`browserProviderTransport.ts`, `agentTrustPolicy.ts`, `agentAuthorityProfile.ts`,
`scripts/check-bundle-budget.ts`, `scripts/chunk-policy.ts`, `scripts/sw-build.ts`, `public/sw.js`,
and `docs/adr/*`. If you believe one must change, stop and say so in the report.

## 5. Out of scope — with reasons

1. **A service worker execution path, `periodicsync`, Web Push, or notifications.** `public/sw.js`
   registers three listeners, all caching (§1C); north-star §9 puts background execution permanently
   out of charter. Implying otherwise in copy is the lane's headline defect.
2. **A durable shift record.** §3.2 — a ceiling must not outlive the gesture that set it.
3. **Interactive Agent Runs inside a shift.** §1E, §2.5. That is a durable object above the run
   (ADR 0058, AX6/AX9), not a scheduler.
4. **Any token, price, or quota figure.** ADR 0025; the absence is pinned by
   `agentRunBurndown.test.ts:508,516` and `AgentRunCompareDialog.test.tsx:349`. AX8 owns any
   movement, under ADR 0059.
5. **Re-specifying the parking machinery.** Cooperative pause, interrupted-not-a-candidate, the
   attention matrix and prompt-free permission querying all ship (§1B). North-star §2's rule.
6. **AX18's Review Inbox surface.** Same round, no code dependency; a second inbox would collide.
7. **`navigator.wakeLock`.** A separate feature with battery consequences and its own consent
   conversation.
8. **Parallel job execution.** `automationExecutionGate.runExclusive` is origin-wide by design
   (`AutomationJobCoordinatorProvider.tsx:512-518`); breaking it is not a scheduling feature.
9. **A cron grammar, recurrence, or watched folders.** One not-before per job; recurrence needs a
   durable schedule object and re-opens every question §3.2 closes.
10. **Raising or restructuring any bundle fence.** AX3 owns the registration points; the fix order
    when red is move / dedupe / escalate (AX3 byte contract §7).
11. **`beforeunload` warnings for an open shift.** Adjacent and tempting; the app's only
    `beforeunload` is `CanvasView.tsx:1787-1799` and the close guard is **AX9's** (north-star §5).
    Report the interaction rather than building it.

## 6. Acceptance criteria

Each is independently checkable and names how.

1. `AutomationJobBase` carries `notBeforeAt?: number`, `decodeAutomationJobRecord` lists it in its
   `hasOnlyKeys` set, and a negative, non-finite or non-integer value decodes to `null`.
   *Check:* `grep -n "notBeforeAt" src/lib/automation/project/jobs/types.ts` shows field, key-list
   entry and validation; three `types.test.ts` assertions beside the `attentionReviewedAt` pins at
   `:213-216`; `npm run typecheck` zero-error.
2. A queued job with `notBeforeAt` in the future is not a coordinator candidate, and one whose time
   has passed is. *Check:* two `coordinator.test.ts` cases driving the injected `now` seam across the
   boundary; the future case asserts `{ status: 'idle' }` and no `claim` call.
3. `claim` independently refuses a future-`notBeforeAt` record. *Check:* a `database.test.ts` case
   calling `claim` directly and asserting `{ status: 'ineligible' }` — it must fail even with the
   coordinator filter present, proving the guard is not redundant with §6.2.
4. `setNotBefore` accepts only `queued` records, clears on `null`, and rejects beyond
   `AGENT_SHIFT_NOT_BEFORE_HORIZON_MS`. *Check:* four `database.test.ts` cases (queued-accept,
   running-reject, clear, horizon-reject).
5. **With no shift open, the pump's behaviour is exactly today's.** *Check:* an
   `AutomationJobCoordinatorProvider.test.ts` case with two queued jobs and no published gate
   asserting both run in one pump; plus §7 M4.
6. An open shift with `maxItems: 1` stops after one completed job, and the second job remains
   `queued` — not cancelled, not failed. *Check:* a `shiftWindow.test.ts` verdict case plus a
   provider test asserting the second job's status.
7. **A parked item does not close the shift and does not count as completed.** *Check:* a provider
   test where job A pauses at its safe checkpoint and job B then runs; `completed` is 1 (B) and
   `parked` is 1 (A). This is the lane's central safety criterion — name it in the report.
8. No module under `src/ui/automation/agentShift/` imports `agentBrowserProviderConsent`,
   `browserProviderTransport`, `AgentRunWorkspace`, or anything under
   `src/ui/automation/runWorkspace/`. *Check:* the §3.6 source-text guard test.
9. The shift banner contains no `token`, `price`, `quota`, `usd`, `$` or cost wording, and contains a
   sentence stating that the tab must stay open. *Check:* two `AgentShiftPanel.test.tsx` assertions —
   one regex-negative over the rendered text (mirroring `agentRunBurndown.test.ts:508`), one positive
   on the tab-open sentence.
10. **Bundle.** `npm run build` then `npx vite-node scripts/check-bundle-budget.ts`, before the first
    edit and after the last; report all five numbers and each delta. Binding: **install-precached
    ≤ 1118 kB**, boot ≤ 522 kB, Agent on-demand growth **≤ 2 kB gzip**. Any breach → stop and
    escalate (§2), never a fence change.
11. `npm run lint` 0 errors / **≤ 33 warnings**; typecheck and build zero-error;
    `npx vitest run --no-file-parallelism` green against the 871-file / ~11,158-test / 1-skip
    baseline; `docs:check`, `automation:check`, `automation:artifacts:check`, `agent:parity:check`,
    `ui:contract:check` all pass. *Check:* quote each command's final line.
12. E2E: `npx playwright test automation-jobs.home-library` (this lane's real suite, under
    `playwright.config.ts`'s `chromium-desktop` project, `testMatch` at `:16`) **and**
    `npm run test:e2e:agent-run` as the program regression gate. **Never
    `test:e2e:agent-run:live` — it is billed.**
13. `docs/AUTOMATION.md`'s Jobs section and `docs/USER_GUIDE.md` state the tab-open constraint and
    the not-before (never "at") semantics; `CHANGELOG.md` `[Unreleased]` records the behaviour change
    and the §1H rollback hazard. *Check:* `npm run docs:check` passes; the paragraphs exist.
14. Agent parity: this lane adds, removes and re-keys **no** editor command, so no
    `agentCommandParityDecisions.ts` entry changes. *Check:* `npm run agent:parity:check` passes with
    that file unmodified, and the report says so explicitly
    (`docs/agents/spec-authoring.md:55-66` — "a blank entry is how both hide").

## 7. Verification

Run the targeted suites during development and one serial final gate sweep, per `AGENTS.md`. Then
perform every mutation below: **a new assertion that has never been red is not trusted here.** For
each, make the exact edit, record the exact failing assertion text, and restore byte-identically
(`sha256` before and after — record both).

- **M1 — the not-before filter is load-bearing.** In `coordinator.ts`'s candidate filter, drop the
  `notBeforeAt` predicate. **Expected red:** §6.2's future-time case — a scheduled job is claimed
  immediately.
- **M2 — the claim guard is not redundant.** Restore M1, then delete only the `claim`-side guard in
  `database.ts`. **Expected red:** §6.3. If it does **not** go red, the guard is untested against the
  TOCTOU window it exists for; say so plainly rather than deleting the criterion.
- **M3 — the horizon is real.** Remove the `AGENT_SHIFT_NOT_BEFORE_HORIZON_MS` check in
  `setNotBefore`. **Expected red:** §6.4's horizon-reject case.
- **M4 — the default verdict is `open`.** Change `readAgentShiftVerdict`'s no-gate-published return
  to `{ state: 'closed', reason: 'operator' }`. **Expected red:** §6.5 — the second job never runs
  with no shift open. This is the mutation that proves AX20 did not change behaviour for operators
  who never open a shift, and it is the load-bearing proof of §2's in-charter argument.
- **M5 — parking does not stop the queue.** In the pump gate, treat any non-`succeeded` outcome as
  closing the shift. **Expected red:** §6.7 — job B never runs after job A parks. Restore exactly.
- **M6 — the interactive-run fence bites.** Add
  `import '@/lib/automation/agent/agentBrowserProviderConsent';` to `AgentShiftPanel.tsx`.
  **Expected red:** §6.8's source-text guard. Delete the import afterwards; **do not leave a
  commented-out copy** — the scanner reads text.
- **M7 — the cost-silence assertion is binding.** Add the literal `estimated tokens` to the banner's
  visible copy. **Expected red:** §6.9's negative regex. Restore.
- **M8 — the honesty sentence is asserted, not assumed.** Delete the tab-open sentence from the
  banner. **Expected red:** §6.9's positive assertion. If it does not go red, the assertion is
  matching something else and must be tightened.
- **M9 — the shift never interrupts a running job.** Move the gate consult from *after* `runNext`
  returns to *before* it, inside the loop. **Expected red:** a `shiftWindow`/provider test asserting
  that closing a shift while a job holds a lease still lets that job reach its own terminal state.
  If no test goes red, **write one** — an unfenced stop inside a leased execution is the most
  dangerous thing this lane could accidentally ship.

**What this proof does NOT establish — restate each as a non-claim in your report:**

- **It does not prove anything runs overnight.** No test here sleeps for hours, backgrounds a tab, or
  suspends a device. Timer throttling (§1D) is asserted nowhere: the design accommodates it, the
  suite does not exercise it.
- **It does not prove punctuality.** `notBeforeAt` is a floor; a job scheduled for 23:00 may start
  materially later, and no criterion says otherwise.
- **It does not prove the browser keeps the tab alive.** Tab discard, OS sleep and low-memory
  eviction end a shift; recovery then rests on pre-existing stale-running lease recovery
  (`database.claim` → `interruptExpiredJob`), which this lane neither changed nor re-verified.
- **It says nothing new about cross-tab behaviour.** The shift is process-local (§3.2): two tabs can
  hold two shifts, and the origin-wide Web Lock — not the shift — keeps execution serial.
- **The import fence is a source-text scan.** It proves no *literal import specifier* appears; it
  does not close a runtime-built dynamic import.
- **§6.7 proves the queue advances past one park.** It does not prove every consent-shaped condition
  parks rather than prompting; that rests on the shipped `queryOnlyReadPermission` contract (§1B),
  read but not re-verified end to end.
- **The bundle numbers are one machine's measurement of one build.** Quote the gate's own output; do
  not recompute or round (`docs/agents/bundle-audit.md:10-16`).

## 8. Risks / known failure modes

1. **Install-precache red on a few hundred bytes.** Headroom is **0.34 kB gzip** and three §4 files
   are precache-charged (§1G) — the single most likely way this lane fails its gate. Keep
   `shiftWindow.ts` to channel + constants + verdict type, and the dialog's addition to a
   `React.lazy` declaration plus a conditional. Measure early enough to still be able to shrink.
2. **The `src/ui/automation/Agent` prefix pin.** `AgentShift/` lands silently in `agent-run`
   (`vite.config.ts:290`). Use lowercase `agentShift/` and pin it.
3. **`vite.config.ts` is co-owned this round.** AX17, AX19 and AX21 also append `agent-project` pins.
   Append at the end of the block; never reorder. A reformatted pin list is a guaranteed conflict.
4. **`REGION_MEMBERSHIP` goes red on a comment.** `AgentRunWorkspace.regions.test.ts:41-68` pins an
   exact owner list over 18 marker strings; a new file that *quotes* one in a comment turns it red
   (north-star §3.4). The fix is your comment, not the test.
5. **The rollback hazard of a new decoded key** (§1H). Report it; put it in `CHANGELOG.md`.
6. **A far-future time strands a job invisibly.** The horizon guard and the **Start now** action are
   both required; one without the other creates a job that exists and never runs.
7. **The gate consult drifting inside the leased window.** M9 exists for this — between candidates,
   never mid-target.
8. **Copy drift into implied background execution.** "Runs overnight", "while you sleep", "we'll
   notify you" are all defects. The banner leads with the tab-open sentence.
9. **Scope creep into AX9's close guard or AX18's inbox.** A "parked" count is one number, not a
   review surface; an open-shift close warning is AX9's design.
10. **Clock seams.** `coordinator.ts:52` and `database.ts`'s `this.now` exist for exactly this kind
    of test; reaching for `Date.now()` in new production code makes §6.2-§6.4 non-deterministic.
11. **A "shift" that quietly becomes a scheduler for interactive runs** — the most attractive next
    step and the one that crosses §2. §3.6 and M6 make that a red build, not a judgement call.

## 9. Report

Return, in this order:

1. Diff summary per file in §4, with line counts.
2. **The bundle numbers**, both measurements, quoted verbatim from the gate's own output, with the
   per-axis delta — especially install-precached against 1118 kB.
3. The nine mutation results (M1-M9), each with the quoted failing assertion text; for any that did
   **not** go red, what is therefore proven only by reading.
4. Every deviation you recorded as a dated blockquote in §1 or §3, and every non-claim from §7
   restated in your own words.
5. The final line of each gate command in §6.11-§6.12, with the lint warning count.
6. One line each: no editor command was added, removed or re-keyed and
   `agentCommandParityDecisions.ts` is unmodified (§6.14); no provider tool declaration was added.
7. **The exact paragraph the orchestrator should paste into `PLAN.md`**, under the heading form
   `## Agent-experience AX20 — The overnight shift (2026-08-27) ✅`.
8. Anything you deliberately did not do, and anything a later lane should own — notably the
   `beforeunload` interaction with AX9 and any wake-lock finding.

Do not claim a suite is green that you did not run, and do not run `test:e2e:agent-run:live`.

---

> **ORCHESTRATOR AMENDMENT (2026-08-27) — binding. Two things changed, and one of them removes a
> dependency you were promised.**
>
> **1. The grant functions you planned to import DO NOT EXIST.** AX19 was to mint
> `agentSegmentTrainGrantIsLiveV1` / `spendAgentSegmentTrainSegmentV1`. It did not: ADR 0061
> Decision 3 kills a preview-consent grant "at … **continuation seam (a new run id)**" and Decision 4's
> count is *observations within a segment*, never segments — so a cross-seam counted grant is
> contradicted by name, has **no ADR clause anywhere**, and AX19 shipped the carry half only.
> **Unattended continuation across seams is therefore not authorized and you may not build it.** What
> you *can* build on is AX19's `buildAgentSegmentHandoffV1` / `parseAgentSegmentHandoffV1` — pure,
> strict, workspace-free — which carry posture across a seam but never consent.
>
> Design accordingly: a shift may chain work that is **already approved**, and anything needing consent
> or review **parks as a pending-review item** and the queue moves on. That was always the safety rule;
> it is now also the only shape the authority model permits.
>
> **2. Your byte problem is real and it is precache, which was NOT repriced.** A forecast measured this
> lane at **+0.54 kB install-precache** against **0.18 kB of headroom** — and found that even the
> minimum viable subset (`notBeforeAt` + `setNotBefore` + Start now) is **+0.24 kB**, because the
> `notBeforeAt` half is undeferrable by construction: the job record and its coordinator are on the
> precached path. **The Agent fence being repriced to 355 kB buys you nothing here.**
>
> **So: measure the minimum subset FIRST, before building anything, and escalate with the number.**
> Do not start the full lane and discover this at the gate. If the subset cannot reach ~0.00 kB
> precache, this lane needs a scope or precache decision that is not yours to make — report it and
> stop. **Do not create a new pinned chunk root** as a workaround: AX19 measured that at ~**+0.11 kB of
> precache** in preload-edge strings alone, with a value-importing pinned chunk taking the gate **RED
> at 1146.68 kB**.
>
> **3. Keep the honesty that is already right in the spec:** the tab must stay open, there is no
> service-worker execution path, browsers throttle background timers, and no shift may weaken a consent
> gate. A "run while I'm away" feature that implies background execution would be a lie.

> **IMPLEMENTATION DEVIATIONS (2026-08-28) — measured live tree and budget fallback.**
>
> - The user-supplied budget amendment supersedes §6.10 and the dated amendment: the live limits are
>   340 / 522 / 1120 / 355 / 220 kB with an AX20 install-precache allocation of at most +0.30 kB.
>   The same-HEAD baseline measured 298.14 / 521.25 / 1117.94 / 316.06 / 214.72 kB. The required
>   live minimum measured 298.13 / 521.24 / 1118.23 / 316.06 / 214.70 kB, consuming +0.29 kB of the
>   allocation. The forecast full mount therefore was not widened into the live graph. After
>   in-scope mutation-path deduplication, the exact final commit measures 298.14 / 521.24 / 1118.16
>   / 316.07 / 214.71 kB, a +0.22 kB install-precache delta from the branch point.
> - The durable `notBeforeAt` decoder, transactional setter/claim guard, coordinator filter, store and
>   provider action, scheduled-row copy, and **Start Now** clearer ship live. No current submission
>   surface creates a future floor, so the clearer appears only for an already-scheduled compatible
>   record; this lane does not claim a complete **Start After…** producer.
> - The pre-AX20 **Next in queue** label became false once a future-floored first record could be
>   skipped for a later eligible record. Jobs now labels every ordinal as **Stored queue position**;
>   this is durable FIFO record order, explicitly not a claim-order promise.
> - The full shift window, sequential pump contract, outcome classifier, count projection, and banner
>   ship as isolated modules with no provider import, Jobs-dialog mount, or reachable entry point.
>   Their props default to `null`; a later budgeted wiring lane must load the terminal record inside
>   the Web Lock after `runNext`, classify it, publish the process state above the dialog lifetime,
>   add an opener, and mount the panel.
> - §3.2's suggested React publication lifetime is unsafe on the live tree: the Jobs dialog unmounts
>   when closed, which would retract the brake and restore default-open draining. The isolated state
>   therefore lives in module scope and survives presentation unmount; it remains process-local and
>   non-durable.
> - A process-local shift can bound only candidates started by the tab that wires it. A second tab
>   with no local shift keeps the default-open verdict and can later acquire the shared Web Lock; the
>   lock serializes execution but does not turn this tab's ceiling into an origin-wide ceiling.
> - `vite.config.ts` has a reserved `agent-project` dispatch arm but no existing AX20 pin block to
>   append to. Because the modules are unreachable, AX20 adds neither a pin nor a new chunk root; the
>   future wiring lane must place the lazy presentation under the existing root without adding one.
> - The not-before horizon remains defined on the live database path as well as in the isolated
>   shift contract. Importing the side-effectful process module solely for that constant would make
>   dormant bytes live and breach the measured allocation; a wiring lane may consolidate them when
>   it accepts the deferred bill.
> - §7 M9's exact mutation is not behaviorally distinct on the safe loop: a gate check at the next
>   loop head and a check after the awaited candidate are both between candidates. The substrate
>   checks before the first candidate (so an already-closed shift starts none), awaits the candidate
>   whole, and checks again afterward. The mutation audit records the specified equivalent mutant
>   honestly and separately proves that an End Shift during a deferred candidate does not settle or
>   interrupt that candidate and starts no second one.
> - ADR 0025 classifies authority and cost budgets; it does not itself ban figures. AX20 still emits
>   no cost figure because the durable project-job path observes none, and the cost-silence guard is
>   retained. The cited Jobs documentation heading is at line 1047 in the branch-point tree, not
>   line 1041.
> - The spec's 871-file / approximately 11,158-test and 1118/300 kB baselines are stale. The binding
>   user baseline is 941 files / 12,090 tests (12,089 passed, one skipped), and the final report uses
>   only commands and counts measured on this branch.
> - The required non-live Agent Run browser gate is already red at the exact `f89c6e5c` branch point:
>   its first-screen geometry assertion at `agent-run.browser.spec.ts:1219` receives `false` instead
>   of `true`. The exact final commit reproduces that one failure with 87 of 88 cases passing. AX20
>   changes no Agent Run workspace file, and both that workspace and its E2E are outside this lane's
>   ownership; the AX20 Jobs browser suite passes all six cases.
