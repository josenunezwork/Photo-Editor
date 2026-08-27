# IMP61C — Scale the undo net (Frontier M3)

**Written 2026-08-26 by the planning session (Claude), for implementation by Codex.**
Every `file:line` below was read in the working tree at `178dd92` by the author of this spec, not
inherited from a recon summary. Where a briefing claim died on contact with the code it is corrected
in **Evidence** by name.

## Binding lane rules (these override anything below them)

1. **READ FIRST**: `AGENTS.md`, then `docs/agents/spec-authoring.md`, then the `PLAN.md` sections this
   spec cites. `AGENTS.md` is the contract; where this spec and `AGENTS.md` disagree, `AGENTS.md`
   wins and you stop and say so in your report.
2. **Do NOT edit `PLAN.md`.** Put the paragraph you would have written into your final report; the
   orchestrator applies it.
3. **Do not touch any file outside §4 Scope.**
4. **Spec-then-falsify.** Every claim below is a hypothesis. If one dies, record it *in this file* as
   `> **DEVIATION (implementation, <date>): …**` with what was assumed, what is true with `file:line`,
   and what you built instead. Do not silently build the specced design anyway.
5. **Never weaken a fail-closed test to make it pass.** The rollback refusal tests are the safety
   contract, not scaffolding.
6. **Never delete an `eslint-disable` comment** to make a run clean.
7. If a gate is red for a reason you did not cause, report the output rather than fixing it silently.

---

## 0. SCOPE ADDITION (orchestrator, 2026-08-26) — IMP61B's replacement folds into this lane

**Read this before §1. It widens the lane, and it is not optional.**

IMP61B set out to make the ADR 0026 outcome-repair loop reachable inside Plan Mode by granting one
spare visual observation. It built the change, proved the pin bound in both directions, and then
**falsified its own premise from the runtime and backed the whole thing out.** The observation budget
was never the binding constraint. The real blockers are in *this* lane's territory:

1. **Proven-revert gross/net accounting in the request parser.**
   `src/lib/automation/agent/agentRunProtocol.ts:959-966` counts journal rows as
   `entry.sideEffect === 'mutation' && entry.outcome !== 'skipped'`. A failed mutation **and its
   proven revert** therefore count as `M + 1` against a grant of `M`, so `parseAgentTurnRequestV1`
   returns `null` and the run dies **before provider dispatch**. No budget change can route around
   this; a revert that the system itself proved is still charged as an edit.
2. **The same mismatch in durable checkpointing.**
   `src/lib/automation/project/jobs/interactiveRunCheckpoint.ts:328` carries the identical
   net-counter-versus-gross-receipt mismatch, so a repaired state cannot be durably checkpointed.
   This is squarely the undo net: a net that cannot persist the post-revert state is not a net.
3. **Plan-cursor identity across a revert.** Plan matching advances the cursor before execution and a
   proven revert does not restore it, so a normal retry loses its plan allowance and falls back to
   the ordinary `20 / 4 / 12` budget — which, after four committed mutations, refuses another edit.

**Why here and not a standalone lane:** all three are receipt, ledger and checkpoint semantics, which
is exactly what this spec already owns. Splitting them would mean two lanes editing the same
accounting in sequence, and the second would invalidate the first's tests.

**What this obligates you to do.** Treat "a proven revert must not be charged as a mutation" as a
first-class invariant of the net you are building, alongside durability. Extend §4's file-ownership
list to cover `agentRunProtocol.ts` and `interactiveRunCheckpoint.ts`, and extend §3's authority
analysis: changing what counts as a mutation against a granted budget is an **authority** change, so
say plainly whether ADR 0047 covers it or whether it needs its own decision. Do not silently widen the
count — a revert that stops being charged is a real authority delta and must be argued, not assumed.

**What this does NOT obligate.** You are not restoring ADR 0026 reachability as a claim. Fixing the
accounting is necessary for it and not sufficient; the observation derivation is a separate, later
question, and `.codex/imp61b-plan-observation-budget.md` is **superseded**, not a to-do list. Do not
re-land its `+2` change as part of this lane.

## 1. The defect, in the owner's terms

The agent's undo net is a **single-slot in-memory token plus an 8-entry ledger, and nothing else**.
There is no durable copy of what the document looked like before the run started. Four ordinary
events — a ledger that fails its own shape check, a history trim, one human edit while the run is
running, and a page reload — each independently reduce "revert this whole run" from a proven offer to
a coded refusal, and in one of those four cases the offer disappears with **no operator-visible
reason at all**. The refusals are honest and fail closed; the problem is that the *only* thing
standing behind them is the editor's native undo stack, which the agent does not own and cannot
protect.

That is a fine net for a tool that asks permission before every mutation. It is not a floor an
**autonomy tier** can be priced on: M5 (`.codex/north-star-frontier-agency-plan.md:178-215`) proposes
letting a run mutate without a per-step consent, and the value of that trade is exactly the strength
of the undo net underneath it. Today that strength is "whatever the native History stack happens to
still hold, in this page session, if nobody touched anything." M3 raises the floor to a **two-tier
net**: the existing proven exact-rewind ledger, scaled, backed by a durable pre-run pixel snapshot
that survives all four loss modes — and, where it cannot, says so out loud instead of silently not
offering.

**Non-goal, stated up front:** this milestone does not grant a single unit of new authority. It makes
a *withdrawal* of authority (revert) more likely to succeed. M5 is out of scope entirely (§5).

---

## 2. Evidence

### 2.1 The single checkpoint slot

`src/ui/automation/AgentRunWorkspace.tsx:947`

```tsx
  const mutationCheckpointRef = useRef<AgentMutationCheckpoint | null>(null);
```

One slot, one mutation. There are **14** references to it in the workspace: `:947` (declaration),
`:1508`, `:1690`, `:2413`, `:2414`, `:2537`, `:2897`, `:3307`, `:4227`, `:4711`, `:5122`, `:5188`,
`:5687`, `:6213`. Eleven of those fourteen are `= null` clears. The only write of a live value is
`:2537`:

```tsx
      if (result.kind === 'committed') {
        if (!result.priorCheckpointConsumed)
          mutationCheckpointRef.current = result.checkpoint;
```

and the only consumer that takes it is `takePriorCheckpoint` at `:2412-2416`, which reads and nulls
in the same breath. So `gimpshop.revert_last_agent_change` can walk back exactly **one** mutation,
and only the most recent one.

The checkpoint itself is deliberately non-durable. `src/lib/automation/agent/agentMutationCheckpoint.ts:5-17`:

```ts
/**
 * In-memory proof that the immediately preceding agent mutation can still be
 * reversed through the editor's ordinary undo path. This is deliberately not
 * serializable: document and command object identity are the proof.
 */
export interface AgentMutationCheckpoint {
```

with the actual proof held in module-private `WeakMap`s (`:80`, `:92`) keyed by the opaque token.
Nothing about this is wrong — it is the strongest possible in-session proof — but it is also,
structurally, the reason nothing survives a reload.

### 2.2 The 8-mutation ledger ceiling

`src/lib/automation/agent/agentRunLimits.ts:17-22`

```ts
export const MAX_AGENT_TURNS = 32;
export const MAX_AGENT_MUTATIONS = 8;
// Visual observations are provider-cost capacity, not document authority.
// Their ceiling intentionally does not track the mutation ceiling (ADR 0025).
export const MAX_AGENT_VISUAL_OBSERVATIONS = 24;
export const MAX_AGENT_JOURNAL_ENTRIES = 48;
```

`MAX_AGENT_MUTATIONS` is used as **both** the authority ceiling and the net's capacity, in four
distinct validators:

- `agentRunRewindLedger.ts:70` — `MAX_AGENT_RUN_REWIND_CHECKPOINTS = MAX_AGENT_MUTATIONS + 1`;
- `agentRunRewindLedger.ts:174` — `if (value.length === 0 || value.length > MAX_AGENT_MUTATIONS) return false;`
- `agentRunRewindLedger.ts:253` — `readDenseDataArray(record.checkpoints, MAX_AGENT_MUTATIONS)`;
- `agentRunRollback.ts:288` — `if (!Array.isArray(ledger) || ledger.length > MAX_AGENT_MUTATIONS) return false;`
  and `:358` — `if (!isBoundedInt(targetCheckpointIndex, 0, MAX_AGENT_MUTATIONS)) return refuse('checkpoint-index-out-of-range');`

**A stale comment worth fixing while you are here.** `agentRunRewindLedger.ts:69`:

```ts
/** `MAX_AGENT_MUTATIONS` mutations means checkpoints `0…N`, so at most five. */
```

"at most five" is wrong — `MAX_AGENT_MUTATIONS` is 8, so the constant is 9. A second stale count sits
at `agentRunComparison.ts:67`, which says the journal cap is "(24)" when `MAX_AGENT_JOURNAL_ENTRIES`
is 48. Both are doc-only, both are in files this lane touches, both must be corrected.

### 2.3 Loss mode 1 — a malformed ledger, and the one silent failure

`buildAgentRunRewindLedgerV1` (`agentRunRewindLedger.ts:201-232`) returns `null` for *any* input that
is not exactly the bounded shape, including over-capacity (`:174`), a missing page-session nonce
(`:205`), a non-contiguous revision chain (`:186`, `:189`), or a duplicate action/command id (`:193`).
`parseAgentRunRewindLedgerV1` (`:239-288`) is equally strict on read-back, and additionally refuses a
row whose `rewoundToIndex` disagrees with its checkpoint count (`:283`).

Every one of those is correct fail-closed behaviour. The defect is what the **caller** does with it —
`AgentRunWorkspace.tsx:7130-7146`:

```tsx
        const built = buildAgentRunRewindLedgerV1({ … });
        rewindPersistRef.current = built ? { runKey, ledger: built } : null;
```

`null` is assigned and the function returns. No timeline entry, no status code, no receipt field. The
operator sees a finished run with no rewind offer and is given **no reason**, which is materially
different from every other refusal in this subsystem: the fifteen planner refusals at
`agentRunRollback.ts:77-93` all carry operator copy at `:98-129`. This is the single worst part of
today's net, and it is a UI defect rather than a proof defect.

Note also the guard immediately above, `:7124-7128`:

```tsx
      if (
        ledger.length > 0 &&
        depth >= ledger.length &&
        depth - next.undoDepthAfterFirstMutation === ledger.length - 1
      ) {
```

If the depth arithmetic does not hold — which is exactly what an interleaved human edit or a trim
produces — the whole `built` block is skipped and `rewindPersistRef.current` stays `null` from
`:7120`. Same silence, one branch earlier.

### 2.4 Loss mode 2 — a history trim

`src/state/history.ts:198` and `:210`:

```ts
const DEFAULT_MAX_HISTORY_MEMORY = 512 * 1024 * 1024;
…
export function createHistoryState(maxDepth = 120, maxMemoryBytes = DEFAULT_MAX_HISTORY_MEMORY): HistoryState {
```

`trimUndoStack` (`:641-666`) drops the **oldest** commands, first for depth (`:645-649`) and then for
memory pressure (`:657-664`), keeping at least the newest entry. On a large document, 512 MiB of
raster commands is a handful of full-layer operations — a trim during a long run is routine, not
exotic.

The planner catches it: `agentRunRollback.ts:406-411` refuses `history-shallower-than-run` when
`history.undoableCommandCount < runMutationCount` or the depth arithmetic no longer places the run's
own commands where the ledger says they are. Copy at `:109-110`: *"History no longer holds every
command this run committed, so a full rollback cannot be proven."* Honest, visible — and terminal.
There is nothing else to fall back to.

### 2.5 Loss mode 3 — one interleaved human edit

`agentRunRollback.ts:412-415`:

```ts
  // The single most important refusal: anything committed after the run's
  // last proven mutation would be silently eaten by an undo of any depth.
  if (history.commandsAboveFirstRunMutation > runMutationCount - 1)
    return refuse('foreign-commands-after-run');
```

The module header states the consequence plainly at `:64-66`: this refuses the whole offer **"at every
index including partial ones."** One human brush stroke while the agent works voids revertibility for
the entire run, at every checkpoint. This is the correct decision — the codebase's own argument
against selective revert is that `Command` is a LIFO closure over GPU resources and a human command
after an agent mutation reads pixels that mutation produced, so undoing underneath it would require
proving commutation of arbitrary raster ops — but it means the *most likely* real-world interference
is also the most total loss.

### 2.6 Loss mode 4 — a page reload

`agentRunRewindLedger.ts:18-28` says it in the module's own words:

> A page reload cannot execute a rewind and this module does not pretend otherwise. `Command` is a
> closure over GPU resources (`src/state/history.ts`), never serialized, and `sessionRecovery`
> restores no history stacks — after a reload the undo stack is empty and there is nothing to press.

The persisted ledger's four fences (`proveAgentRunRewindLedgerV1`, `:320-382`) are designed to refuse
in exactly this case: the page-session nonce fires first (`:325-329`,
`checkpoint-ledger-foreign-session`), and if it somehow did not, the minted `agent-history-<n>`
command-id comparison at `:343-351` would (`checkpoint-ledger-unproven`), because the minting WeakMap
is empty on a fresh page. What survives a reload today is therefore **the knowledge that a run
happened and cannot be undone** — not the ability to undo it.

### 2.7 What `resourceCheckpointRef` actually is — a briefing correction

The task briefing floated "reusing whatever `resourceCheckpointRef` already does for context-loss
recovery" as a candidate storage strategy. **It cannot be reused, because it is not durable.**
`src/ui/canvas/CanvasView.tsx:1017-1021`:

```tsx
  const resourceCheckpointRef = useRef<{
    capturedAt: number;
    signature: string;
    snapshot: ResourceManagerSnapshot;
  } | null>(null);
```

A React ref holding an in-memory GPU readback. It is written during autosave at `:3498-3513` and read
only on `webglcontextrestored` at `:1846-1861`. It solves WebGL context loss, which is a *same-page*
event; it dies with the page. Cite it as a **precedent for capture mechanics and for a hazard**
(§2.8), never as a storage tier.

Two adjacent facts that *are* usable:

- `CONTEXT_RESOURCE_SNAPSHOT_MAX_BYTES` already bounds that readback (`CanvasView.tsx:280`, used at
  `:1855` and `:3500`) — a per-capture byte budget is an established idiom here, not an invention.
- The skip at `:3498` ("a checkpoint already held under this exact signature is precisely as
  restorable as a fresh one") is the exact reasoning a run snapshot should reuse for its own
  re-capture decisions.

### 2.8 The autosave hazard the snapshot must not reproduce

`PLAN.md:7141-7143`, recording the IMP32 deferral:

> autosave must be suppressed while a preview is live, or preview pixels enter `resourceCheckpointRef`
> and become the document after context loss

This is the shape of the hazard: pixels captured for one purpose (recovery) get *installed as the
document* by a path the operator never invoked, and if those pixels were a preview rather than a
commit, the preview silently becomes real. A pre-run snapshot is the same kind of object — a bag of
pixels with an install path — and must not acquire the same property. See §6 AC-9.

### 2.9 The durable-storage precedents that do exist

- `src/lib/tileStore.ts:220` — `IndexedDbTileStore`, content-addressed, "only tiles whose byte
  fingerprint changed are rewritten" (`:211-219`). Its options doc at `:201-209` explicitly
  anticipates this use: *"Pass a distinct name — e.g. `gimpshop-library-tiles` — for a second,
  independent tile store whose lifecycle is not tied to ephemeral recovery checkpoints."* Default
  database name is `gimpshop-tile-checkpoints` (`:78`).
- `src/lib/sessionRecovery.ts:145` binds the default store; `:128-136` sets the budget idiom this
  spec copies:

```ts
export const MAX_RECOVERY_RECORD_BYTES = 256 * 1024 * 1024;
export const MAX_RECOVERY_AGGREGATE_BYTES = 512 * 1024 * 1024;
…
export const MAX_RECOVERY_SESSION_RECORDS = 24;
```

  with a closed status vocabulary at `:112-119` (`'failed' | 'limit' | 'quota' | 'saved' |
  'superseded' | 'unchanged' | 'unavailable'`) that a capture result should mirror rather than reinvent.
- `src/lib/automation/agent/agentRunHistoryStore.ts:87` — `AGENT_RUN_HISTORY_DB_NAME =
  'gimpshop-agent-run-history'`, with retention at `:91-95` (`MAX_AGENT_RUN_HISTORY_ENTRIES = 50`,
  64 kB/entry) and eviction by the `byEndedAt` index at `:426-445`. This is the row a snapshot
  reference must be garbage-collected with.
- Receipt optional-section precedent: `unservedClauses` at `agentRunReceipt.ts:69`, parsed at `:559`
  / `:577`, emitted conditionally at `:709` and `:830-834`, with canonical-JSON parity pinned by
  `unservedClausesReceiptParity.test.ts`. A new optional `revertibility` follows that exact shape and
  needs **no** protocol version bump.

**OPFS is not a candidate.** Nothing in this repository writes OPFS; three proven IndexedDB tile
consumers exist (`sessionRecovery.ts:145`, `projectDocuments.ts`, `tileStore.test.ts`). Introducing a
second storage substrate for the safety-critical path is the wrong place to be first.

---

## 3. Authority

**Yes — one new ADR, `docs/adr/0047-run-level-revert-net.md`.**

`docs/adr/` is numbered contiguously through `0046-byo-key-browser-provider-transport.md`; 0047 is
unminted. `.codex/north-star-frontier-agency-plan.md:36-49` reserves 0047 for M3 by name
("Run-level revert net | consent-surface change (snapshot-restore downgrade)"). This spec uses that
assignment.

> **Provisional-number warning.** A sibling IMP61 scoping report independently recommended 0047 for a
> layer-mask goal-grammar widening, on the ground that "0047 is reserved and available." That is a
> double-book. The frontier plan's reservation table predates it and M3 has the prior claim. If a
> sibling IMP61 spec has been told to mint 0047, **stop and raise it with the orchestrator before
> writing either ADR** rather than renumbering unilaterally; the frontier table (0047 M3, 0048 M2,
> 0049 M7, 0050 M4, 0051/0052 M5, 0053 M6) is the deconfliction of record.

An ADR is required, not optional, for three reasons and the ADR must decide each of them:

1. **The consent surface changes.** Today "revert this run" means one thing: press native Undo N
   times, eating nothing. This milestone adds a second, *strictly weaker and destructive* meaning —
   restore a snapshot, discarding whatever was done since. `AGENTS.md`'s ADR-first rule covers
   consent-model changes. The ADR must state that snapshot-restore is a **downgrade**, that it is
   offered only behind an explicit confirm that counts the edits it discards, and that it is never
   presented as equivalent to an exact rewind.
2. **A new constant that looks like an authority budget but is not.** `MAX_AGENT_REVERT_NET_MUTATIONS`
   raises net capacity to 32 while `MAX_AGENT_MUTATIONS` stays 8. The ADR must record that these are
   two different quantities with two different jobs, so a future reader cannot cite the 32 as
   evidence that the agent may make 32 mutations. ADR 0025 ("cost budgets are not authority budgets")
   is the precedent for this exact distinction, in the other direction.
3. **M5's precondition.** The ADR must state, now, whether the autonomy tier may run **without** a
   proven snapshot. Recommended decision: **no** — an M5 tier run requires a `'snapshot'`-or-better
   revertibility at start, and refuses to arm otherwise. Writing that into 0047 is what makes M3
   actually a prerequisite instead of merely adjacent.

Everything else in this milestone is in-charter: the net is a local, zero-egress safety mechanism.
Nothing here enters a provider request, a companion POST, or a receipt's redacted surface, and the
existing "what is persisted, and what is not" contract at `agentRunRollback.ts:31-48` extends to the
snapshot store by amendment, not by exception.

---

## 4. Scope — file ownership for the implementer lane

New:

```
docs/adr/0047-run-level-revert-net.md
src/lib/automation/agent/agentRunSnapshot.ts          (+ .test.ts)
src/lib/automation/agent/agentRunSnapshotStore.ts     (+ .test.ts)
```

Modified:

```
src/lib/automation/agent/agentRunLimits.ts
src/lib/automation/agent/agentRunProtocol.ts          (re-export of the new constant only)
src/lib/automation/agent/agentRunRewindLedger.ts      (+ .test.ts)
src/lib/automation/agent/agentRunRollback.ts          (+ .test.ts)
src/lib/automation/agent/agentRunReceipt.ts           (+ .test.ts)
src/lib/automation/agent/agentRunHistoryStore.ts      (+ .test.ts)
src/lib/automation/agent/agentMutationCheckpoint.ts   (+ .test.ts)
src/lib/automation/agent/agentRunComparison.ts        (stale "(24)" comment at :67 only)
src/ui/automation/AgentRunWorkspace.tsx
src/ui/automation/runWorkspace/RunRollbackControl.tsx (+ .test.tsx)
src/ui/automation/runWorkspace/RunCheckpointList.tsx  (+ .test.tsx)
src/ui/automation/runWorkspace/copy.ts
src/ui/automation/runWorkspace/types.ts               (+ types.test.ts)
src/ui/automation/AgentRunWorkspace.rewind.test.tsx
docs/ARCHITECTURE.md
docs/USER_GUIDE.md
```

Read-only, cited but **not** edited by this lane: `src/state/history.ts`, `src/lib/tileStore.ts`,
`src/lib/sessionRecovery.ts`, `src/ui/canvas/CanvasView.tsx`. If you conclude one of them must change
— for example that `disposeHistoryCommands` needs a new caller — **stop and report it**; a concurrent
lane owns the canvas surface.

---

## 5. Out of scope

- **The M5 autonomy tier itself.** No new authority, no parameter bands, no consent-free mutation, no
  raise of `MAX_AGENT_MUTATIONS`, no touch to `deriveAgentRunPlanBudgetV1`. M3 builds the floor; M5
  prices what stands on it. A lane that ships one line of tier logic has failed this spec.
- **Selective revert / undoing underneath a human edit.** Rejected on the codebase's own argument
  (§2.5). `foreign-commands-after-run` stays exactly as it is at `agentRunRollback.ts:414`. What M3
  adds is a *different offer* (snapshot-restore) in that situation, not a weakening of that refusal.
- **Cross-document revert.** `document-identity-changed` (`agentRunRollback.ts:393`) stays terminal,
  and a snapshot for document A must never be offered against document B. Cross-document scope
  belongs to M6.
- **Raising `MAX_AGENT_MUTATIONS`, `MAX_AGENT_TURNS`, `MAX_AGENT_VISUAL_OBSERVATIONS`, or
  `MAX_AGENT_JOURNAL_ENTRIES`.** The last of these is tempting (see Risk R4) and is still out of
  scope — M5 owns the journal raise per `.codex/north-star-frontier-agency-plan.md:69-76`. If a
  32-mutation ledger cannot be persisted under a 48-entry journal, **say so in your report and cap
  the net where it actually holds** rather than raising the journal here.
- **Sharing tiles with `sessionRecovery`'s store to deduplicate bytes.** It would halve cold-capture
  cost and it is wrong: `tileStore.ts:201-209` warns that a shared name couples lifecycles, and a
  recovery GC that purges a run snapshot is a silent loss of exactly the guarantee this milestone
  sells. Distinct database, distinct budget.
- **OPFS, Cache Storage, or any second storage substrate** (§2.9).
- **Provider-facing anything.** No tool declaration, no journal vocabulary extension, no receipt field
  that reaches a request. `revertibility` is receipt-local.
- **Repair-loop economics (ADR 0026 refunds).** A sibling IMP61 spec owns the plan-mode observation
  budget. Do not touch `agentRunPlan.ts`.

---

## 6. Design decisions this spec makes (and their costs)

### D1 — What "durable" means, and the storage shape

This app is 100 % client-side with no backend (`CLAUDE.md` guardrails; `AGENTS.md` is binding). Durable
therefore means **IndexedDB in the viewer's browser**, and nothing stronger is available or permitted.

**Size, honestly.** A pre-run snapshot of a 4000 × 3000 document with eight raster layers, stored as
straight-alpha RGBA8, is `4000 × 3000 × 4 = 48 MB` per layer, **384 MB** for the document. That is
already past `MAX_RECOVERY_RECORD_BYTES` (256 MiB, `sessionRecovery.ts:128`) before masks. A float16
readback doubles it. An eager, full-resolution, whole-document snapshot at run start is therefore not
a thing this app can promise; a spec that says it can is lying.

Four options, costed:

| option | cold cost | protects | why not / why |
|---|---|---|---|
| Full-res whole-document, eager | 48 MB × layers; stalls run start on a full GPU readback | everything | exceeds the record budget on ordinary photographs; the stall is user-visible before the first mutation |
| Bounded region keyed to the plan's declared targets | small | only planned runs, only declared regions | **rejected**: Plan Mode is optional, free-form runs declare nothing, and this repo's ops are overwhelmingly whole-layer. A net that only works in Plan Mode is not a net |
| Downsampled proof-of-prior-state | tiny | nothing | **rejected outright**: it can prove a run happened, it cannot restore. Offering it as "revert" would be the worst outcome in this spec — a revert that appears to work and does not |
| **Tile-level copy-on-write, per layer, at that layer's first touch** | O(layers the run actually modifies) | all four loss modes, for what the run changed | **recommended** |

**Recommendation: tile-level copy-on-write via `IndexedDbTileStore` against a new
`gimpshop-agent-run-snapshots` database, captured per layer immediately before that layer's first
mutation.** A run that adjusts one layer stores one layer. A run that touches everything degrades to
the eager cost and is refused by the budget, loudly (D2).

**What this costs, stated plainly:**

- It is **not** a whole-document snapshot. Restoring it returns the layers the run touched to their
  pre-run bytes and leaves every other layer alone. For reverting a run that is exactly right; for a
  run that *deleted* a layer or changed canvas size it is not sufficient on its own, so the snapshot
  record must additionally carry the pre-run **document structure** (layer order, ids, visibility,
  opacity, blend modes, masks-present, canvas size) as plain data — cheap, bounded, and the part that
  makes structural mutations restorable.
- It deviates from `.codex/north-star-frontier-agency-plan.md:203`'s "completes before first
  mutation" wording, which reads as one eager capture. Per-layer-before-first-touch preserves the
  *property* that wording was buying (no mutation ever runs against an uncaptured layer) at a
  fraction of the cost. **Record this as a deviation in the ADR, and amend the plan doc's M3 row when
  M3 lands.**
- Copy-on-write does not help the first capture. Content addressing only pays off across *repeated*
  captures within a run, so budget against the cold case.

Budgets, mirroring `sessionRecovery.ts:128-129` rather than inventing numbers: **256 MiB per run
record, 512 MiB aggregate across retained run snapshots.** Snapshot lifetime is tied to its
`agentRunHistoryStore` row and is deleted by the same eviction that drops the row
(`agentRunHistoryStore.ts:426-445`, `:573`, `:588`).

Pixels are read as **straight-alpha RGBA**, never a premultiplied canvas re-encode. This is the
fidelity rule this repo already learned once; a PNG round-trip at run start is strictly worse.

### D2 — Capture failure degrades, and says so

Capture can fail: quota, an oversized document, an unavailable IndexedDB (private browsing), a
readback that throws. **Failure must never block the run and must never be silent.** Reuse
`sessionRecovery.ts:112-119`'s closed status vocabulary shape for the capture result, degrade to
today's ledger-only protection, and put a persistent "this run is not snapshot-protected" notice in
the workspace before the first mutation — not in a toast, not only in the receipt.

The degraded state is exactly the status quo, so this is never weaker than what ships today. It must
still be *visible*, because M5's tier decision (§3.3) reads it.

### D3 — The 8-mutation ledger ceiling: raise **and** fail loud

Three candidate answers were considered. The right one is not a choice between them.

- *Unbounded* — **rejected.** Every persisted structure in this subsystem is bounded on both ends
  (`readDenseDataArray`, `MAX_AGENT_RUN_HISTORY_ENTRY_BYTES`, the `PAGE_SESSION_ID` regex bounded at
  both ends at `agentRunRewindLedger.ts:77`). An unbounded ledger is an unbounded row in a shared
  database, written from a hot path.
- *Raise it* — **necessary but insufficient.** Introduce
  `MAX_AGENT_REVERT_NET_MUTATIONS = 32` in `agentRunLimits.ts`, carrying an explicit comment that it
  is a **net** capacity and **not** an authority budget, re-exported from `agentRunProtocol.ts` for
  the leaf-header contract described at `agentRunLimits.ts:12-14`. Migrate the *net* consumers to it:
  `agentRunRewindLedger.ts:70`, `:174`, `:253`, and `agentRunRollback.ts:288`, `:358`. Leave
  `MAX_AGENT_MUTATIONS` in place and untouched for every budget and wire validator — including
  `agentRunContinuation.ts` — so the authority ceiling stays 8 for M5's ADR to argue about. The
  rewind checkpoint constant becomes `NET + 1 = 33`; its existing pin asserting `9` must be
  re-authored to `33`, not deleted.
- *Fail closed on overflow* — **already true, and that is the bug.** Overflow already fails closed at
  `agentRunRewindLedger.ts:174`; it fails closed **silently** at `AgentRunWorkspace.tsx:7145` (§2.3).

**Decision: raise the net to 32, keep authority at 8, and make every path that produces "no rewind
offer" produce a coded, operator-visible reason.** Add one member to the closed refusal vocabulary at
`agentRunRollback.ts:77-93` — `'checkpoint-ledger-over-capacity'` — which forces its copy string by
`Record` exhaustiveness at `:96-129`, and emit a workspace timeline entry on the
`built === null` branch. The `addTimeline` idiom is already in the file (e.g.
`AgentRunWorkspace.tsx:1873`, `visual-budget-exhausted` / `'rejected'`); use it, do not invent a
second notification channel.

### D4 — What the operator sees

The governing principle, in the owner's words: **a revert that silently can't happen is worse than
one that refuses loudly.** Concretely:

1. Every "no offer" state carries a coded reason rendered through the existing quiet-note branch of
   `RunRollbackControl.tsx:151-158`, which already renders `AGENT_RUN_ROLLBACK_REFUSAL_COPY[plan.reason]`.
   No new component.
2. The header shows one of three run-lifetime revertibility states — **exact rewind available**,
   **snapshot restore only**, **not revertible** — from run start, not after the fact. An operator
   deciding whether to walk away from a run needs it before they walk away.
3. The snapshot-restore offer is a **confirm-gated downgrade** whose copy *counts the edits it will
   discard*. Never the word "undo"; it is not an undo. `RunRollbackControl.tsx`'s existing
   `role="alert"` / `role="status"` split (`:111-142`) is the presentation contract to extend.
4. Before performing a destructive restore, capture a **counter-snapshot** so the downgrade is itself
   reversible. Without it, one mis-click discards work with no recourse — which would make this
   milestone a net safety *loss*.
5. Restore is offered only against a **proven same-document** snapshot.
   `document-identity-changed` never offers a restore.

### D5 — The autosave / context-loss interaction (the §2.8 hazard)

Three hard rules, each independently testable:

1. **A run snapshot is installed only by an explicit operator-confirmed restore.** No recovery path,
   no context-restore path, and no autosave path may read `gimpshop-agent-run-snapshots`. That
   database name appears in exactly two modules (`agentRunSnapshotStore.ts` and its test) — a
   source-text guard can pin that.
2. **Capture reads committed pixels, never preview or transient pixels.** A snapshot taken while a
   proposal preview is live would store preview bytes and label them "prior state" — precisely the
   `PLAN.md:7142` failure, relocated. Capture must be gated on the same no-live-preview condition, or
   read from the committed model resource rather than the live compositor front buffer. State which
   one you implemented.
3. **The snapshot store never becomes a recovery source.** Its records are not documents; they carry
   no tab identity and must never satisfy `sessionRecovery`'s rehydration.

---

## 7. Acceptance criteria

Each is independently checkable and names how.

1. **`MAX_AGENT_REVERT_NET_MUTATIONS = 32` exists in `agentRunLimits.ts`, is re-exported from
   `agentRunProtocol.ts`, and `MAX_AGENT_MUTATIONS` is still `8`.** Checked by reading both files and
   by a unit test asserting both literals and asserting they are not equal.
2. **The five net consumers listed in D3 use the net constant; every budget/wire validator still uses
   `MAX_AGENT_MUTATIONS`.** Checked by `grep -rn "MAX_AGENT_MUTATIONS\|MAX_AGENT_REVERT_NET_MUTATIONS"
   src/lib/automation/agent` and comparing against D3's list; and by a test that a 20-checkpoint
   ledger builds and proves while a 20-mutation *plan* is still refused over budget.
3. **`MAX_AGENT_RUN_REWIND_CHECKPOINTS` is 33 and its pin was re-authored, not deleted.** Checked by
   `git diff` on `agentRunRewindLedger.test.ts` showing `toBe(9)` → `toBe(33)` with the surrounding
   assertions intact.
4. **`buildAgentRunRewindLedgerV1` returning `null` produces an operator-visible coded reason.**
   Checked by a `AgentRunWorkspace.rewind.test.tsx` case that forces the null branch and asserts the
   rendered refusal copy for `'checkpoint-ledger-over-capacity'` — and by mutation: delete the new
   `addTimeline` call and the test must go red, then restore it byte-identically.
5. **A pre-run snapshot exists, is durable, and restores.** Checked by an `agentRunSnapshotStore`
   unit test using the fake-IndexedDB harness the existing store tests use
   (`agentRunHistoryStore.test.ts:77` is the idiom): capture → close/reopen the database → restore →
   byte-compare the restored tiles against the captured input.
6. **Restore survives all four loss modes.** Four separate tests, one per §2.3–§2.6 mode, each
   asserting the *exact-rewind* offer is refused with its existing code **and** that a snapshot
   restore is offered. The reload case is the important one: after a simulated new page session the
   rehydration must still refuse `checkpoint-ledger-foreign-session` (that refusal is retained, not
   replaced) while pairing it with a proven restore offer.
7. **Capture failure degrades visibly and never blocks the run.** Checked by a test injecting a
   quota-exceeded store: the run proceeds, the receipt records `revertibility: 'exact-rewind'` (not
   `'snapshot'`), and the workspace renders the not-snapshot-protected notice.
8. **The destructive downgrade is confirm-gated, counts what it discards, and is itself reversible.**
   Checked by a `RunRollbackControl.test.tsx` case asserting: the confirm copy names the number of
   foreign edits; a counter-snapshot is captured before the restore executes; and cancelling performs
   no store write.
9. **No non-agent path reads the snapshot database.** Checked by `grep -rn
   "gimpshop-agent-run-snapshots" src` returning only `agentRunSnapshotStore.ts` and its test, plus a
   unit test that `sessionRecovery`'s rehydration ignores a snapshot record placed in its way.
10. **`revertibility` is an optional receipt field with no protocol version bump.** Checked by
    asserting `AGENT_RUN_PROTOCOL_VERSION` is unchanged, that a receipt without the field parses
    identically to today, and by extending the canonical-JSON parity test in the
    `unservedClausesReceiptParity.test.ts` idiom.
11. **Snapshots are garbage-collected with their history row.** Checked by a test that evicting a row
    past `MAX_AGENT_RUN_HISTORY_ENTRIES` (`agentRunHistoryStore.ts:92`) also deletes its snapshot, and
    that `clear()` (`:588`) leaves the snapshot database empty.
12. **The two stale comments are corrected**: `agentRunRewindLedger.ts:69` ("at most five") and
    `agentRunComparison.ts:67` ("(24)"). Checked by reading them.
13. **`docs/adr/0047-run-level-revert-net.md` exists** and decides all three questions in §3,
    including the M5 precondition. Checked by reading it; `npm run docs:check` (`vite-node
    scripts/check-docs.ts`) must pass.
14. **Gates.** `npm run lint` (`eslint .`) zero errors; `npm run typecheck` (`tsc --noEmit`) zero
    errors; `npm run build` (`tsc -b && vite build`) zero errors — note that `build` does **not** run
    the bundle-budget gate; `npm test` (`vitest run`) green; `npm run test:e2e:agent-run` and
    `npm run test:e2e:agent-run:shipped` green. The bundle gate is a separate command,
    `npx vite-node scripts/check-bundle-budget.ts`, and must be run and its figures reported —
    a new IndexedDB module on the agent segment is a real byte cost.

---

## 8. Verification — what the proof must show, and what it does not establish

**Produce:**

- The mutation audit for AC-4 and for at least two of AC-6's four loss-mode tests: break the source,
  show the test red, restore byte-identically, show it green. A test that passes both before and
  after the break proves nothing, and this subsystem is layered enough that equivalent mutants are
  likely — if removing one guard leaves the test green, neutralise **all** the guards on that path
  before concluding the behaviour is unprotected.
- The full grep output for AC-2 and AC-9, pasted, not summarised.
- The bundle-budget figures from AC-14, reported separately from the build.
- An explicit statement of which D5.2 implementation you chose (preview-gated capture, or
  committed-model read).
- Any `> **DEVIATION …**` blockquotes this spec earned.

**What the proof does NOT establish, and must not be reported as if it did:**

- **It does not establish that a real browser restores real pixels.** Every store test runs against a
  fake IndexedDB and every pixel test against synthetic tiles. Byte-fidelity of a GPU readback →
  IndexedDB → GPU re-upload round trip on real hardware is a runtime-only property; this repository
  has learned that lesson about GLSL and it applies equally here. Say so, and say that in-browser
  verification is owed.
- **It does not establish that the snapshot fits.** The 256 MiB / 512 MiB budgets are refusal
  thresholds, not measurements. No test here proves that a real 24-megapixel eight-layer project
  captures within them; the honest claim is "it refuses cleanly when it does not fit."
- **It does not make an interleaved human edit safe.** `foreign-commands-after-run` still refuses
  exact rewind at every index. What the snapshot adds is a *second, destructive* option in that
  situation. Do not describe the milestone as "human edits no longer break revert."
- **It does not price M5.** A working snapshot is a precondition for the autonomy tier, not an
  argument for it. Anything in the report that reads as "the tier is now safe" is out of bounds.
- **It does not prove the counter-snapshot is sufficient.** The counter-snapshot makes one downgrade
  reversible; a second downgrade over the first is not in scope and must be refused rather than
  chained.

---

## 9. Risks and known failure modes

**R1 — Capture stalls the run's start.** Even per-layer, the first capture is a synchronous-feeling
GPU readback on the path to the first mutation. Mitigation: capture must be incremental and
abortable, and Stop during capture must leave no partial record. Failure mode if ignored: the agent
appears to hang before doing anything, which reads as a broken feature.

**R2 — The snapshot becomes the document by accident.** §2.8 is the precedent for exactly this class
of bug. Mitigation: D5's three rules plus AC-9. This is the risk that would make M3 a net safety loss
rather than a gain; weight it accordingly.

**R3 — Quota exhaustion silently disables protection for every later run.** 512 MiB of retained run
snapshots plus 512 MiB of recovery records plus the library is a plausible way to hit a browser quota
on a modest device. Mitigation: aggregate budget enforced at write, eviction tied to row eviction,
and D2's visible degradation. Do **not** solve it by evicting recovery records.

**R4 — The 48-entry journal truncates a 32-mutation ledger exactly when it matters.**
`MAX_AGENT_JOURNAL_ENTRIES = 48` (`agentRunLimits.ts:22`) with the sliding window at
`runJournal.ts:51` and `:63`, and the ledger is *derived from the journal*
(`deriveAgentRunRollbackLedgerV1`, `agentRunRollback.ts:230-247`). A long run's oldest mutation
entries can slide out, at which point `run.firstMutationActionId !== first.actionId` and the planner
refuses `journal-not-contiguous` (`:388-389`). Raising the journal is out of scope (§5). Mitigation:
re-anchor ledger persistence on the commit-witnessed stack rather than the sliding journal, or cap
the net at the number the journal can actually carry and **report the number you actually reach.**

**R5 — Adding a member to `AgentRunRollbackRefusalCodeV1` ripples further than expected.** The
`Record` at `agentRunRollback.ts:96-129` forces copy (good, that is the point), but consumers such as
`copy.checkpoint.policy.test.ts`, `statusSelectionCoverage.ts`, and `runHistoryTone.ts` may enumerate
the vocabulary. Typecheck will catch the exhaustive ones; it will **not** catch a boolean predicate
or a string-literal comparison. Grep the new code name across `src/ui/automation/**` before declaring
done.

**R6 — Boolean stage predicates hide fan-out.** If you introduce any new terminal state, note that
`tsc` cannot see it: `AGENT_RUN_ROLLBACK_STAGES` (`agentRunRollback.ts:177-191`) is a runtime array
and the workspace compares stage strings directly in dozens of places. An explicit grep sweep for
`'stopped'` / `'finished'` comparisons is the only reliable check.

**R7 — The counter-snapshot doubles peak storage** at the exact moment the operator is already near
the budget (they are reverting a large run). Mitigation: the counter-snapshot must be budgeted for
*before* the destructive restore begins, and the offer must refuse rather than restore-without-recourse
if it does not fit.

---

## Implementation deviations

> **DEVIATION (implementation, 2026-08-26):** The spec assumed Half B's durable pre-run snapshot
> could be implemented behind the files assigned in §4 while `CanvasView.tsx` remained read-only.
> The automation canvas port exposes review/inspection operations but no exact whole-document source
> capture or atomic restore (`canvasPort.ts:223-253`), recovery deliberately remaps the document and
> every layer identity (`CanvasView.tsx:652-680`, used by recovery at `:3584-3590`), and `Document`
> has no durable lineage field (`Document.ts:20-37`). After reload there is therefore no admissible
> proof that runtime document B descends from snapshot document A. Implementing AC-5 through AC-11
> would require editing the explicitly read-only Canvas/recovery boundary. Per the lane's stop rule
> and authorised split outcome, this delivery implements Half A only and leaves Half B, ADR 0047,
> snapshot storage, snapshot restore, snapshot GC, and the 32-entry revert net to a follow-on lane
> with Canvas/state ownership.

> **DEVIATION (implementation, 2026-08-26):** §0 identified the checkpoint parser's gross/net
> inequality but omitted the next durable constraint: the Jobs database also requires
> `mutationAuthorityConsumed` never to decrease (`database.ts:456-473`). Replacing gross with the
> current net would therefore still reject attempt → proven revert. The implementation stores the
> exact effective prefix peak in the existing durable counter and derives current effective use
> separately from the complete validated journal. This keeps the database monotonic without a
> schema or database-code change.

> **DEVIATION (implementation, 2026-08-26):** The spec treated the existing
> `repair-attempt-reverted` producer as system proof. At baseline `3ae66254`, both repair paths called
> native Undo directly and accepted revision arithmetic plus redo-command identity
> (`AgentRunWorkspace.tsx:4670-4692` and `:6173-6206` at that commit). Those checks do not prove the
> exact predecessor content and cannot justify an authority refund. Both paths now consume the
> existing opaque `AgentMutationCheckpoint`, emit the marker only from its successful revert receipt,
> and refuse or close with coded local copy when that one-use proof is unavailable.

> **DEVIATION (implementation, 2026-08-26):** Exact journal derivation cannot reconstruct an
> abnormal mutation's conservative authority burn. The workspace intentionally exhausts remaining
> authority after a reentrant mutation, while the durable journal has only one uncertain row. Settled
> checkpoints therefore require exact derived peak equality; quarantined uncertain checkpoints keep
> their caller-witnessed conservative floor and hydration restores that floor. Deriving uncertainty
> down to one would silently weaken the existing fail-closed response.

> **DEVIATION (implementation, 2026-08-26):** §0's three changes are necessary but still do not make
> ADR 0026 universally reachable. The provider-free local planner continues to gross-count every
> non-skipped mutation and retains a reverted mutation as committed (`agentLocalPlanner.ts:464-476`),
> and exact native-History rewind still rejects any journal containing a revert as
> `journal-not-contiguous` (`agentRunRollback.ts:367-378`). Both files are outside this Half A write
> boundary. This delivery claims remote-request, receipt, workspace repair-proof, exact in-memory
> plan-cursor, and durable-checkpoint accounting only; it does not claim local-planner reachability,
> repaired-run exact rewind, IMP61B observation reachability, or M5 readiness.

> **DEVIATION (implementation, 2026-08-26):** The new ADR required by §3 governs the snapshot
> restore consent downgrade, the non-authority 32-entry net, and M5's snapshot prerequisite. None of
> those decisions ship in this Half A split. The accounting relief instead implements the already
> accepted ADR 0026 decision plus §0's mandatory distinction: every exact attempt paired with a
> system-produced, opaque-checkpoint revert marker exempts that revert row, while only the first eight
> pairs also refund the failed attempt. Minting provisional ADR 0047 for a snapshot design that was
> not delivered would falsely imply that the new consent surface exists, so no ADR 0047 file is
> created in this lane.

> **DEVIATION (implementation, 2026-08-26):** §0 treated durable checkpoint admission as the repaired
> run's blocking persistence problem, but the existing explicit-resume UI has a separate baseline
> reachability defect: hydration intentionally restores no goal text, while editing the blank goal
> clears the hydrated bindings, checkpoint link, persisted journal, and restored counters before the
> `resumingHydrated` branch can run (`AgentRunWorkspace.tsx:2924-2978`, `:5896-5936`, and
> `:7228-7279` at the implementation tip). This Half A delivery proves repaired checkpoint
> build/parse/database persistence; it does not claim browser-reachable execution resume. When that
> wider workflow is repaired, it must also define an accounting segment boundary or retain the prior
> refund count: a fresh live refund cap cannot be combined safely with the old journal under one
> capped derivation.

> **DEVIATION (implementation, 2026-08-26):** The bounded live journal retains only its newest 48
> rows. If old settled mutation evidence slides out, the suffix can no longer reproduce the live
> current/peak counters. The workspace then refuses checkpoint construction with coded unsafe
> accounting rather than lowering authority, but no scalable truncation/segment proof is added here.
> That limitation is another reason this Half A split does not claim the 32-entry durable net.

> **DEVIATION (implementation, 2026-08-26):** §0 described the gross/net readers but not a producer
> ordering defect. The milestone path could prove an automatic revert and then omit it from the
> journal whenever the repair decision was terminal; both repair paths could also prove the revert
> and exit before journaling when exact plan-cursor restoration refused. That made real document
> history disappear from the append-only audit record. The workspace now records every opaque-proven
> repair revert immediately, returns the failed attempt's unit only while ADR 0026's eight-refund cap
> has room, and only then decides whether the exact plan object may be restored or the run must close.

> **DEVIATION (implementation, 2026-08-26):** §4's stale parenthetical limits
> `agentRunProtocol.ts` to re-exporting a constant, but the later mandatory §0 addition and the owner's
> extended lane brief explicitly grant full ownership and require replacing its gross journal count at
> the request trust boundary. The implementation follows those later instructions: the parser derives
> exact paired relief, charges ambiguous or operator-asserted reverts, rejects malformed repair markers,
> and enforces both current use and the effective prefix peak before provider dispatch.

> **DEVIATION (implementation, 2026-08-26):** §4 names the workspace implementation and its rewind
> integration test but omits the already-colocated `AgentRunWorkspace.repair.test.tsx`. Source review
> found that terminal and plan-cursor refusal branches could prove a revert and then exit before the
> append-only audit/refund step. The mounted terminal regression belongs to the existing repair suite
> and was required to satisfy the owner's deliberate-red evidence rule: reinstating retry-only recording
> makes it fail with one marker instead of two. This test-only scope correction adds no product authority.
