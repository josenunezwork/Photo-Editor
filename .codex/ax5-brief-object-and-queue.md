# AX5 — The brief object, and an inbox that queues instead of bouncing

**Written 2026-08-27 by the planning session (Claude), for implementation by Codex.**

The owner's complaint is that handing the agent a project has friction. The sharpest, smallest
instance of that friction is a 96-line file: `src/lib/agentWorkspaceGoalDraft.ts` is a **one-slot
mailbox holding one trimmed string**. There is exactly one pending draft at a time, `publish`
overwrites whatever was there without telling anyone, and the one production caller that checks
before writing refuses outright — Creative Studio's Delivery stage tells the operator "Agent Run
already holds an unsent goal or a live run. Finish or clear it there, then offer this direction
again" (`CreativeStudioRoot.tsx:136`). That sentence is the friction, verbatim, in shipped copy.

This lane replaces the one-slot mailbox's *upstream* with two things. First, a **brief**: a closed,
versioned record that carries the goal text plus the optional terms later lanes need somewhere to
hang — attachment descriptors (AX13), region ordinals (AX14), and a scope reference (AX16). Today
there is no object in the app that represents "a thing I am handing the agent", which is the north
star's whole diagnosis (`.codex/north-star-agent-experience.md:32-34`); a brief is the smallest
honest version of one. Second, a **persisted FIFO inbox**: a bounded, local-only queue so a second
handoff waits its turn instead of being refused or silently clobbering the first.

**Nothing here starts anything.** The mailbox's module contract (`agentWorkspaceGoalDraft.ts:12-18`)
is the invariant this lane is most at risk of breaking and is therefore the thing it must protect
hardest: publishing a draft starts nothing, no run begins, no plan is prepared, no consent is
granted. A queue makes drafting *durable*, which is exactly the moment someone will be tempted to
make it *automatic*. It must not become automatic. Queued items are drafts that survive a reload;
every consent gate stands exactly where it stood.

## Binding lane rules (these override anything below them)

1. **READ FIRST**: `AGENTS.md`, then `docs/agents/spec-authoring.md`, then
   `.codex/north-star-agent-experience.md` §2/§3/§7, then `.codex/ax3-bundle-runway.md` §3.2-§3.3
   (your chunk root comes from it), then `docs/adr/0014-tighten-only-agent-policy.md` §"Storage".
   Where this spec and `AGENTS.md` disagree, `AGENTS.md` wins and you stop and say so in your report.
2. **Do NOT edit `PLAN.md`.** The orchestrator writes every `PLAN.md` entry after verifying. Put the
   paragraph you would have written into your final report.
3. **Do not touch any file outside §4 File ownership.** In particular `AgentRunWorkspace.tsx`,
   the five region files, `AgentRunWorkspace.regions.test.ts`, and `src/ui/layout/CommandPalette.tsx`
   are **out of bounds** — see §5 items 1, 2 and 5 for why each is deliberate.
4. **AX3 is a hard prerequisite.** This lane pins source into the `agent-brief` chunk that AX3
   reserves. Before writing code, confirm `agent-brief` is registered in `scripts/chunk-policy.ts`,
   in `vite.config.ts`'s `chunkFileNames`, in `scripts/sw-build.ts`, and in
   `check-bundle-budget.ts`'s Agent root list. **If it is not, STOP and report** — do not reserve
   the root yourself; that is AX3's file ownership and doing it here double-books the round.
5. **Spec-then-falsify.** Every `file:line` below was read by the planning session against the
   working tree at `main` @ `102fb644` on 2026-08-27 and is still a hypothesis. If a claim dies on
   contact, record it here as a dated blockquote —
   `> **DEVIATION (implementation, 2026-08-27): …**` — with the true `file:line` and what you built
   instead. Do not silently build the specced design anyway and do not silently substitute your own.
6. **Never weaken a fail-closed test to make it pass.** `agentWorkspaceGoalDraft.test.ts` must pass
   **byte-unmodified** at the end of this lane; that is criterion 1 and it is the whole
   backward-compatibility proof.
7. **Never delete an `eslint-disable` comment.** `AgentRunWorkspace.tsx` carries exactly two
   (`:5049`, `:5745`) and the goal-draft consume effect carries a third at `:6001-6002` with a
   hand-written justification. You do not own that file anyway (rule 3).
8. **No new provider tool declaration, no new wire field.** `MAX_AGENT_PROVIDER_TOOL_DECLARATIONS_V1
   = 20` at `agentProviderTurn.ts:502` with headroom 2; Frontier M6 owns the raise. Nothing in a
   brief crosses a wire. If you conclude this lane needs a tool, **stop and escalate**.
9. **Measure the bundle, do not raise a fence.** `npm run build` then
   `npx vite-node scripts/check-bundle-budget.ts` (there is no npm alias; the gate must follow the
   build). Report all five numbers before and after. Install-precache headroom is **0.34 kB** and
   boot-critical is **0.92 kB** — a module of yours landing in `dist/assets/` red-gates the repo.
10. **Regeneration, never hand-editing** for `docs/generated/*` and `automation-agent-kit/*`. This
    lane should touch neither; if it does, regenerate via
    `npm run automation:manifest && npm run automation:agent-kit` and say so.

---

## 1. Evidence

### 1A — The mailbox, in full

`src/lib/agentWorkspaceGoalDraft.ts` is 96 lines. The whole state is three fields:

```ts
interface AgentWorkspaceGoalDraftStore {
  pending: AgentWorkspaceGoalDraftPending | null;
  /** Read-only occupancy signal from the mounted composer; prevents draft replacement. */
  composerOccupied: boolean;
  publish: (goalText: string) => void;
  setComposerOccupied: (occupied: boolean) => void;
  /** One-shot take: returns the draft and clears it so it can never re-apply. */
  consume: () => string | null;
}
```
(`:44-52`), with `AgentWorkspaceGoalDraftPending = { goalText: string; seq: number }` at `:37-42`,
`AGENT_WORKSPACE_GOAL_DRAFT_CHAR_CAP = 2_000` at `:35`, `publish` at `:58-68` (trim, slice, drop
empties, bump `seq`), `consume` at `:69-78`, and three free functions at `:84`, `:89`, `:94`.

**`publish` overwrites.** `:65-67` sets `pending: { goalText: text, seq: (state.pending?.seq ?? 0) + 1 }`
unconditionally. A second publish while a first is pending destroys the first with no signal.
`agentWorkspaceGoalDraft.test.ts:42-52` pins that behaviour as intended ("second goal" wins).

**The invariant to preserve, verbatim (`:12-18`):**
> ## Draft only — the "Use as New Goal" contract, verbatim
> Publishing a draft starts nothing. No run begins, no plan is prepared, no consent is granted, and
> no authority of any kind is transferred. The text lands in the goal composer exactly as if the
> person had typed it, and every existing preview/consent/review step still stands between the draft
> and any edit. Consumers must route the text through the workspace's ordinary goal-edit path (the
> same one "Use as New Goal" uses) and nothing else.

**And the import fence (`:20-25`):** "The palette sits on the eager boot path, so this module must
not import anything from `src/lib/automation/agent/**` or `src/ui/automation/**` (ADR 0024 keeps
that graph on demand)." This is why the mailbox re-declares its char cap as a literal at `:29-35`
rather than importing `AGENT_GOAL_PREFLIGHT_GOAL_CHAR_CAP`. **It is the single most load-bearing
constraint on this lane's design.**

### 1B — The producers: two, not four

`grep -rn "publishAgentWorkspaceGoalDraft" src` returns exactly **two production call sites**:

1. `src/ui/layout/CommandPalette.tsx:133`, inside the IMP39 "Plan this with the agent…" offer row
   (`:110-135`):
   ```tsx
   return commandPaletteAgentOfferMatch(agentOfferGoal, () => {
     publishAgentWorkspaceGoalDraft(agentOfferGoal);
     void agentOpenCommand.run();
   });
   ```
   The callback is **synchronous**, and the import at `:7` is **static**. It never checks occupancy,
   so it clobbers silently rather than bouncing.
2. `src/app/creativeStudioAgentRunHandoff.ts:198`, `(runtime.publishDraft ?? publishAgentWorkspaceGoalDraft)(text)`.

> The brief for this lane said "~4 producers" and named `AgentRunHistoryRegion.tsx` and "the
> AutomationPanel" among them. **Both are falsified.** `AgentRunHistoryRegion.tsx:35-45` never
> touches the mailbox — it calls the workspace's own `updateGoal` prop directly. And
> `src/ui/panels/AutomationPanel.tsx:1991` calls only `openAgentWorkspace()`; it carries no goal
> text and therefore cannot bounce. The mailbox has two producers and one consumer.

> **DEVIATION (implementation, 2026-08-27): "two producers" was itself falsified by a lane that
> landed after this spec was written.** AX6's Assignment segment bridge is a third producer:
> `src/app/agentAssignmentSegmentBridge.ts:102` publishes via
> `(runtime.publishDraft ?? publishAgentWorkspaceGoalDraft)(record.brief)`, and it carries a third
> bounce — `:86` refuses with `composer-occupied` when the composer holds text (it deliberately
> checks only occupancy, not `pending` or `liveRunGuard`). That file is AX6's, not this lane's;
> rewiring its refusal through the brief inbox is recorded as a handoff in the AX5 report, not done
> here.

### 1C — The two real bounces

**Bounce 1 — Creative Studio, `creativeStudioAgentRunHandoff.ts:85-89` and `:194-196`:**
```ts
function defaultLocked(): boolean {
  return useAgentWorkspaceStore.getState().liveRunGuard
    || useAgentWorkspaceGoalDraftStore.getState().pending !== null
    || useAgentWorkspaceGoalDraftStore.getState().composerOccupied;
}
…
if (defaultLocked() || (runtime.isAgentRunLocked?.() ?? false)) return Object.freeze({ code: 'resume-required' });
```
The result type is at `:55-58`; the operator-facing sentence is `CreativeStudioRoot.tsx:136`; the
caller is `CreativeStudioRoot.tsx:415` inside `draftAgentRunGoal` (`:409-428`). Note this refusal
happens **after** the full evidence verification at `:164-193` — so the person has already paid for
a verified, digest-matched Studio decision and is then told to come back later. The pinned copy
assertion is `CreativeStudioRoot.agentRunDraft.test.tsx:157`.

**Bounce 2 — Run History "Use as New Goal", `runWorkspace/AgentRunHistoryRegion.tsx:35-45`:**
```tsx
onUseAsGoal={(goalText) => {
  // Drafting only: no run starts, no consent is granted, and a
  // live run's locked goal is never replaced from history.
  if (goalLocked) {
    setCheckpointStatus(CHECKPOINT_STATUS_COPY['goal-locked-by-live-run']);
    return;
  }
  updateGoal(goalText);
  focus.afterFrame({ preventScroll: true, target: 'goalInput' });
}}
```
The button is `AgentRunHistoryPanel.tsx:892-899`; the prop contract is `:87-92`.

**Non-bounce — the consumer already holds, it does not drop.** `AgentRunWorkspace.tsx:5986-6003`:
```ts
const pendingGoalDraftSeq = useAgentWorkspaceGoalDraftStore((state) => state.pending?.seq ?? 0);
useEffect(() => {
  if (pendingGoalDraftSeq === 0 || goalLocked) return;
  const drafted = consumeAgentWorkspaceGoalDraft();
  if (drafted === null) return;
  updateGoal(drafted);
  focus.afterFrame({ preventScroll: true, target: 'goalInput' });
  // eslint-disable-next-line react-hooks/exhaustive-deps -- …
}, [pendingGoalDraftSeq, goalLocked]);
```
`goalLocked` is `AgentRunWorkspace.tsx:5712-5716`:
`runIdRef.current !== null && stage !== 'idle' && stage !== 'finished' && stage !== 'stopped'`.
The header comment at `:5990-5991` states the retention rule explicitly: "A live run's locked goal is
never replaced: the draft stays pending rather than being dropped". `updateGoal` is `:5935-5985`;
`setAgentWorkspaceComposerOccupied` is driven from `:664`, `:666` (unmount clears), `:5936`, `:7312`.

The **externally visible** live-run signal is `useAgentWorkspaceStore.liveRunGuard`, published by
`AgentRunWorkspace.tsx:1150-1157` as `agentRunStageNeedsCloseGuard(stage)` with a cleanup that sets
it `false` on unmount. That is the only lock signal reachable without importing the workspace, and
it is what `defaultLocked()` already reads.

### 1D — Where a queue could live: I read `agentRunHistoryStore.ts` and it is the wrong home

`src/lib/automation/agent/agentRunHistoryStore.ts` is 611 lines: DB `gimpshop-agent-run-history`
(`:87`), version 1 (`:88`), store `runs` (`:89`), `MAX_AGENT_RUN_HISTORY_ENTRIES = 50` (`:92`),
`MAX_AGENT_RUN_HISTORY_ENTRY_BYTES = 64 * 1024` (`:94`), exact-record decode at `:358-372`,
LRU eviction by the `byEndedAt` index at `:420-446`, and `defaultAgentRunHistoryStore()` at `:605`.

Three reasons it must not be extended:

1. **It promises its own version will never move — twice.** `:26-27`: "rows written before that lane
   carry seven own names and decode unchanged, and `AGENT_RUN_HISTORY_DB_VERSION` stays at 1."
   `:46-48` repeats it for the outcome field. A second object store is an `onupgradeneeded` bump to
   2, which breaks a written invariant and activates the `blocked` path
   (`:479` "Agent run history database upgrade blocked by another open connection") in any
   multi-tab session.
2. **Its eviction is the wrong shape.** History keeps the **newest** 50 and drops the oldest. A FIFO
   inbox that evicts its head silently discards the operator's *oldest waiting* brief — precisely
   the loss this lane exists to stop. An inbox must refuse a new item when full, not drop an old one.
3. **Deleting run history would delete the inbox.** `clearAll()` (`:589-601`) is offered to the
   operator as a privacy action; unsent work is not history.

**And a new IndexedDB database is also the wrong answer**, for a reason written down in this repo:
`src/lib/hosted/localPrivacy.ts:19-27` holds a **hand-maintained** `PRIVATE_DATABASES` list that
Erase Local Data walks, pinned by `localPrivacy.test.ts:91-97`. ADR 0014 chose `localStorage`
specifically to avoid it (`docs/adr/0014-tighten-only-agent-policy.md:172-184`):
> so **Erase Local Data covers the policy with zero edits to any file outside this change**. An
> IndexedDB store would instead require appending a name to the hand-maintained `PRIVATE_DATABASES`
> list … a list that is easy to forget

`isGimpshopKey` (`localPrivacy.ts:29-31`) is `key.startsWith('gimpshop:') || key.startsWith('gimpshop.')`.
The shipped precedent for exactly this class of small bounded agent document is
`agentOperationPolicyStore.ts:1-26`, key `gimpshop:agentOperationPolicy` (`:26`), with a header that
makes the same argument and a never-throws `ambientStorage()` at `:37-40`. The user-facing key list
is `docs/manual/performance-and-privacy.md:276-286`.

### 1E — Bundle placement is the sharpest constraint here

Budgets and their constants: `BOOT_GZIP_BUDGET_BYTES = 522 * KB` (`check-bundle-budget.ts:186`),
`PRECACHED_JS_GZIP_BUDGET_BYTES = 1118 * KB` (`:187`), `ON_DEMAND_JS_GZIP_BUDGET_BYTES = 300 * KB`
(`:188`), `NON_AGENT_ON_DEMAND_JS_GZIP_BUDGET_BYTES = 220 * KB` (`:197`). Measured headroom at the
program's opening: Agent on-demand **19.6 kB**, install-precache **0.34 kB**, boot **0.92 kB**.

The trap: a new module under `src/lib/automation/agent/` that no `manualChunks` pin names is placed
by Rollup's reachability, and its default landing place is `dist/assets/` — **install-precached**,
against 0.34 kB of headroom. `vite.config.ts:463-465` says so in its own words: "an unnamed sibling
silently mints its own precached chunk instead of joining this one."

The mechanism is `MANUAL_CHUNK_SOURCE_PINS` (`vite.config.ts:204-303`) plus one dispatch line in
`manualChunks` (the shape is `vite.config.ts:400`, `:412`, `:416`, `:424`, `:446`…). The existing
agent pins are `:296-301` — `{ chunk: 'agent-run', match: 'prefix', path: 'src/ui/automation/Agent' }`,
`'src/ui/automation/runWorkspace/'`, and three exact `src/lib/automation/agent/…` modules. Chunk
name → emitted root is `chunkFileNames` at `:358-389`: `isAgentRunOnDemandChunkName` → `agent-lazy/`.
AX3 adds `agent-brief` → `agent-brief-lazy/` charged to the same 300 kB Agent family fence
(`.codex/ax3-bundle-runway.md:326-334`).

Two further scanners watch this boundary and neither will catch a mistake for you:
- `scripts/check-command-palette-boundary.ts:38-63` bans `agentGoalPreflight.ts` from
  `CommandPalette-*.js` **and from every install-precached `assets/` chunk**, with a comment
  explaining that "the boot-set shape guard reads only the entry chunk and the modulepreload set,
  and CommandPalette-*.js is neither". A static import from the palette into a brief module would
  reproduce that bug with a different module name and no guard.
- `scripts/check-docs.ts:13-37` requires directories two levels below `src/` (three under
  `src/lib/automation`) to be documented. `src/lib/automation/agent/<file>.ts` is a file, not a
  directory, so **flat modules need no docs entry**; a new `src/lib/automation/agent/brief/`
  directory sits at `depthBelowSourceRoot = 3` with parent `src/lib/automation/agent`, which is not
  in `DEEP_SOURCE_DIRECTORY_PARENTS` (`:14`) — *unverified hypothesis* that it is therefore exempt;
  the flat-file design below sidesteps the question entirely.

### 1F — The region/scanner hazard (why this lane keeps out of the workspace)

`AgentRunWorkspace.tsx` is **8,060 lines**. `AgentRunWorkspace.regions.test.ts:43-68` pins a
`REGION_MEMBERSHIP` map of literal JSX markers per region file — including
`'runWorkspace/AgentRunHistoryRegion.tsx': ['<RunHistoryDisclosure']` at `:67`. It builds its
universe from `productionTsxFiles(REGION_ROOT)` plus the workspace itself (`:32-41`), so **a new
module that merely quotes one of the 18 marker strings in a comment turns the suite red.** Do not
paste any `<ComponentName` marker into a comment anywhere in this lane.

`runWorkspace/copy.checkpoint.policy.test.ts:1-40` reads `AgentRunWorkspace.tsx` as text and scans
every production `.tsx` under the region root; it fails both on a re-hardcoded sentence and on "a
table key nothing renders" (`:23`). `CHECKPOINT_STATUS_COPY` is `copy.ts:394-…`, and
`'goal-locked-by-live-run'` is one of its keys.

### 1G — Region references must be ordinals, and they carry no authority

`docs/AUTOMATION.md:1468`:
> Addressing is an **ordinal slot**, 1 through 8, matching the model's own per-document cap. Never a
> name, never an id. A saved-selection name is user-authored text, and no user-authored text travels
> provider-ward

and `:1470`: "the goal proof refuses any call whose slot the goal does not state." So a region term
on a brief is **presentation only**: it records which slot the operator meant, and it does not and
cannot license a `load-saved-selection` call. The goal text still has to say the number. AX14 and
ADR 0063 own any change to that; this lane only reserves the field shape.

### 1H — Not missing, do not rebuild (north star §2)

Commit-time self-grading and the repair offer ship (`AgentRunWorkspace.tsx:4749-4779`, `:5145-5161`);
durable safe-boundary checkpoints ship (`:7111-7131`); allowlist-as-milestone trust ships
(`agentTrustPolicy.ts:200-205`); zone/WB/ΔE outcome assertions ship
(`agentOutcomeAssertion.ts:94-100`); the `channel-means` rect probe ships
(`agentToolSurface.ts:102-105`); procedure import/export ships
(`ProcedureSkillLibraryPanel.tsx:127-131`); auto-revert-and-retry ships in the milestone posture
(`AgentRunWorkspace.tsx:4850-4977`). **None of them is this lane's business.** There is also no
existing brief/queue/inbox module in agent land: `ls src/lib/automation/agent/ | grep -iE "brief|queue|inbox"`
returns only the three `mcpInbox*` files, which are the MCP companion protocol and are unrelated.

---

## 2. Authority

**No ADR. In charter.** The north star's ADR schedule (`§4`, `:148-160`) assigns **0058-0065 to
AX4**, which writes all eight in Round 0; **AX5 appears in none of the eight rows.** Do not mint an
ADR number in this lane, and do not "provisionally" take one.

The in-charter argument, and its boundaries:

1. **No authority moves.** The brief and the inbox add no capability, no tool declaration, no wire
   field, no policy code, and no execution path. A queued brief's only reachable effect is the one
   the mailbox already has: text arriving in the goal composer. Every preview, consent, plan, and
   review gate stands untouched, and the mailbox's `:12-18` contract is restated verbatim in the new
   modules' headers.
2. **No new upload surface.** Goal text is local-only and stays local-only. `AGENTS.md:392-399`
   ("never leave the device under any circumstances") and the run history store's own retention
   argument (`agentRunHistoryStore.ts:9-20`) are the governing rules; the inbox reuses them word for
   word and adds a deletion path.
3. **Storage choice is precedent-following, not novel.** ADR 0014 already decided that a small,
   bounded agent-local document belongs in `localStorage` under a `gimpshop:` key precisely so the
   erase path needs no edit (`docs/adr/0014-tighten-only-agent-policy.md:172-184`).

**What this lane must NOT claim, because ADR 0058 owns it.** 0058 is "The Assignment: a durable unit
above the run — what persists, what authority it carries (none), and that resume re-prepares and
re-consents" (`north-star:152`). A brief is **not** an assignment: it is an unsent draft with no run
identity, no segment chain, and no lifecycle. Do not name the type `Assignment`, do not add a status
field with run-like values (`running`, `paused`, `done`), and do not store anything that looks like
a resume token. If you find yourself wanting one, that is AX6's lane; stop and report it.

If, while implementing, you conclude the design requires authority movement of any kind, **stop and
report** rather than minting a number: `0047-0053` are reserved for Frontier M2-M7 and `0058-0065`
are AX4's.

---

## 3. The decision

Everything in this section is *suggested* unless marked binding; deviate with a recorded blockquote.

### 3.1 Three flat modules, pinned to `agent-brief`

Create, as **flat files** (no new directory — §1E):

- `src/lib/automation/agent/agentBrief.ts` — the record and its exact-shape codec.
- `src/lib/automation/agent/agentBriefInbox.ts` — the persisted FIFO queue.
- `src/lib/automation/agent/agentBriefPump.ts` — the queue → mailbox promoter.

and **one** pin plus **one** dispatch line in `vite.config.ts`:

```ts
{ chunk: 'agent-brief', match: 'prefix', path: 'src/lib/automation/agent/agentBrief' },
```
```ts
if (manualChunkForPinnedSource(id) === 'agent-brief') return 'agent-brief';
```
One prefix pin covers all three modules and any `agentBrief*` sibling a later Round-3 lane adds.
Place the pin adjacent to the existing `agent-run` pins at `vite.config.ts:296-301` and the dispatch
line beside the `design-delivery` one at `:456`, whose comment already states the reason ("the day a
UI surface imports them the bytes land in the reserved root instead of silently minting an
install-precached `assets/` chunk").

**Binding:** these modules must never be reachable by a static import from the boot graph or from
`CommandPalette.tsx`. Both production entry points below use `await import(...)`.

### 3.2 The brief record (`agentBrief.ts`)

Closed, versioned, bounded, following the `readExactDataRecord` idiom
(`src/lib/automation/core/exactData.ts:24-44` — exact own-key set, plain prototype only, no symbols,
data descriptors only, frozen result) and the optional-field discipline of
`agentRunHistoryStore.ts:358-372` (a field that is present but unprovable makes the **whole record**
corrupt; it is never repaired by dropping the field).

```ts
export const AGENT_BRIEF_SCHEMA_VERSION = 1;
export const AGENT_BRIEF_GOAL_CHAR_CAP = 2_000;   // === AGENT_WORKSPACE_GOAL_DRAFT_CHAR_CAP
export const MAX_AGENT_BRIEF_ATTACHMENTS = 4;
export const MAX_AGENT_BRIEF_REGIONS = 8;         // the saved-selection slot cap

export type AgentBriefOriginV1 =
  | 'command-palette' | 'creative-studio' | 'run-history' | 'workspace';

export interface AgentBriefAttachmentRefV1 {
  readonly kind: 'library-document' | 'reference-image';
  /** Local handle id; AX13 owns resolution. Bounded by AGENT_RUN_ID_PATTERN. */
  readonly ref: string;
}
export interface AgentBriefRegionRefV1 {
  /** Saved-selection ORDINAL slot, 1..8. Never a name (docs/AUTOMATION.md:1468). */
  readonly slot: number;
}
export interface AgentBriefScopeRefV1 {
  readonly kind: 'active-document' | 'project-selection';
  /** Documents the operator had selected when the brief was written; 1..999. */
  readonly documentCount: number;
}

export interface AgentBriefV1 {
  readonly schemaVersion: 1;
  readonly id: string;          // AGENT_RUN_ID_PATTERN
  readonly queuedAt: number;    // epoch ms, safe integer
  readonly sequence: number;    // FIFO order, assigned at enqueue, strictly increasing
  readonly origin: AgentBriefOriginV1;
  readonly goalText: string;    // safeAgentRunGoalTextV1(value, 1, AGENT_BRIEF_GOAL_CHAR_CAP)
  readonly attachments?: readonly AgentBriefAttachmentRefV1[];
  readonly regions?: readonly AgentBriefRegionRefV1[];
  readonly scope?: AgentBriefScopeRefV1;
}
```

Reuse, do not re-invent: `safeAgentRunGoalTextV1` and `AGENT_RUN_ID_PATTERN` are exported from
`src/lib/automation/agent/agentRunProtocol.ts:328` and `:281`. That import is legal here because
these modules are on-demand — it is exactly the import the boot-eager mailbox may not make
(§1A), and the reason this lane does not put the codec in `src/lib/`.

`regions` must be ascending, unique, and within 1..8; `attachments` capped at 4; a record whose
optional field is present but unparseable is rejected whole. `parseAgentBriefV1(value): AgentBriefV1 | null`
and `serializeAgentBriefListV1` are the only exports the inbox uses. `attachments`, `regions` and
`scope` are **reserved shape only** in this lane — nothing writes them and nothing reads them; AX13,
AX14 and AX16 fill them. Say so in the module header so a later lane does not assume they were
exercised.

### 3.3 The inbox (`agentBriefInbox.ts`) — `localStorage`, not a database

**Key `gimpshop:agentBriefInbox`**, a sibling of `gimpshop:agentOperationPolicy`
(`agentOperationPolicyStore.ts:26`). Covered by `isGimpshopKey` and therefore by Erase Local Data
with **zero edits** to `localPrivacy.ts` — that is the whole point (§1D).

```
MAX_AGENT_BRIEF_INBOX_ENTRIES = 8
MAX_AGENT_BRIEF_INBOX_BYTES   = 24 * 1024   // whole serialized document
```

API (all synchronous — this is what makes the pump simple, and is a second reason not to use IDB):

| function | returns |
| --- | --- |
| `readAgentBriefInboxV1()` | `readonly AgentBriefV1[]`, FIFO by `sequence`; `[]` when absent, unreadable, or storage is blocked |
| `enqueueAgentBriefV1(input)` | `{ ok: true; brief; position }` \| `{ ok: false; code: 'inbox-full' \| 'brief-invalid' \| 'inbox-storage-unavailable' \| 'inbox-storage-write-failed' }` |
| `peekAgentBriefInboxHeadV1()` | `AgentBriefV1 \| null` |
| `removeAgentBriefV1(id)` | `{ ok: true } \| { ok: false; code }` |
| `clearAgentBriefInboxV1()` | `{ ok: true } \| { ok: false; code }` |

Binding behaviours:

1. **Full means refuse, never evict.** At `MAX_AGENT_BRIEF_INBOX_ENTRIES` or over the byte cap,
   `enqueue` returns `inbox-full` and writes nothing. Evicting the head to make room would silently
   destroy the operator's oldest waiting brief — the exact failure the one-slot mailbox has today
   (§1A), reproduced with more steps.
2. **`sequence` is assigned inside the write.** `max(existing sequence) + 1`, so FIFO order survives
   two enqueues in the same millisecond and does not depend on the clock. Read-then-write is safe
   here because `localStorage` writes are synchronous and same-thread; note in the header that this
   is *not* multi-tab-atomic and that a losing tab's brief may be overwritten — an honest, bounded
   limitation, unlike IDB's `blocked` upgrade path.
3. **Reading never writes.** A malformed stored document is left on disk and read as empty, matching
   `agentOperationPolicyStore.ts:12-14` ("A malformed stored value stays on disk so the operator can
   inspect or export it"). Do not self-heal.
4. **Never throws.** Storage access itself throws in blocked-storage browsers, so wrap property
   access as well as `getItem`/`setItem` — copy the `ambientStorage()` shape at
   `agentOperationPolicyStore.ts:37-40`.

### 3.4 The pump (`agentBriefPump.ts`) — promotes, never starts

```ts
/** Idempotent. Returns a disposer (tests use it; production never calls it). */
export function armAgentBriefPumpV1(): () => void;
/** One promotion attempt. Returns the promoted brief id, or null. */
export function promoteNextAgentBriefV1(): string | null;
```

`promoteNextAgentBriefV1()` promotes **only** when all three of these are clear:
`useAgentWorkspaceGoalDraftStore.getState().pending === null`, `…composerOccupied === false`, and
`useAgentWorkspaceStore.getState().liveRunGuard === false`. It then **peeks, publishes, and only
then removes**: `publishAgentWorkspaceGoalDraft(head.goalText)` followed by
`removeAgentBriefV1(head.id)`. Peek-publish-remove, in that order, on purpose — if the removal
fails the operator sees a brief twice, which is recoverable; the reverse order loses it, which is
not.

`armAgentBriefPumpV1()` subscribes to both Zustand stores and is called at the end of a **successful
enqueue** — so the pump exists only once someone has actually queued something, and only inside the
on-demand chunk. It must be idempotent across repeat calls and must not re-enter (guard with a
module-level `promoting` flag; `publish` triggers the subscription synchronously).

> **DEVIATION (implementation, 2026-08-27): "called at the end of a successful enqueue" cannot be
> the inbox's job — inbox→pump would close an import cycle (the pump imports the inbox).** Instead
> the pump exports the one producer entry point, `queueAgentBriefV1(input, options)`
> (`agentBriefPump.ts:104-113`): enqueue via the inbox, arm on success, return the inbox's result
> unchanged. Both producers call only the pump module. Two smaller refinements: `arm` makes one
> immediate promotion attempt so a brief queued while the gates happen to be clear does not wait
> for a store change that may never come, and the inbox API takes an options object
> (`{ storage?, now?, id? }` — the `agentAssignmentStore` seam idiom) so the frozen-clock and
> quota tests are honest. Result codes gained `'inbox-unreadable'` (a write refused over a
> malformed stored document, which is never clobbered) and remove gained `'brief-not-found'`.

**The promotion is a draft handoff and nothing more.** Restate `agentWorkspaceGoalDraft.ts:12-18` in
this module's header. The workspace consumer at `AgentRunWorkspace.tsx:5992-6003` is unchanged and
unaware: it sees a `seq` bump exactly as it does today from the palette.

### 3.5 Backward compatibility: **widen upstream, keep the string path byte-identical**

This is the answer to the brief's "keeps working, or migrated in one atomic edit" question, and it
is deliberate: **keep the single-string mailbox exactly as it is.**

- `src/lib/agentWorkspaceGoalDraft.ts` is **not edited**. It is not in §4.
- `src/lib/agentWorkspaceGoalDraft.test.ts` must pass **byte-unmodified**.
- The workspace consumer is **not edited**. Its file is AX9's in Round 2 and is 8,060 lines (§1F).
- `CommandPalette.tsx` is **not edited**. It is boot-eager, its offer callback is synchronous, and
  its emitted chunk is watched by a dedicated scanner (§1E). It keeps publishing the string.

The queue therefore sits strictly *upstream* of the mailbox, and the mailbox remains the single
one-slot handoff into the workspace. The alternative — widening `AgentWorkspaceGoalDraftPending` to
carry a brief — was rejected because it forces the boot-eager module to know the brief's shape,
which either drags the codec into the boot/precache graph (0.34 kB of headroom) or forces a second
duplicated literal cap of the kind `:29-35` already apologises for.

### 3.6 The two producers this lane rewires

**Creative Studio (bounce 1).** In `creativeStudioAgentRunHandoff.ts`, replace the unconditional
`resume-required` at `:194-196` with: when locked, `await import('./…/agentBriefInbox')` (the
function is already `async`) and enqueue `{ origin: 'creative-studio', goalText: text }`. Add
result codes to `:55-58`:
```ts
| Readonly<{ readonly code: 'brief-queued'; readonly text: string; readonly position: number }>
```
and keep `'resume-required'` for the **enqueue-failed** case (`inbox-full`, storage unavailable), so
the old sentence still has a true meaning. Add the copy branch in `CreativeStudioRoot.tsx:136`'s
`agentRunDraftCopy` — *suggested*: "Agent Run is busy, so this direction is waiting in its brief
inbox as position N. It starts nothing; open Agent Run when you are ready." It must state the
position, must say it starts nothing, and must not imply the run will pick it up unattended.
Keep the `preserveReviewOnHideRef` / pause behaviour at `:419-426` for `draft-published` only —
a queued brief should **not** dismiss the Studio, because nothing is going to appear in the
workspace yet.

**Run History "Use as New Goal" (bounce 2).** In `AgentRunHistoryRegion.tsx:35-45`, replace the
`goalLocked` early return with a dynamic-import enqueue of
`{ origin: 'run-history', goalText }` and a new `CHECKPOINT_STATUS_COPY` key —
*suggested* `'goal-queued-while-run-live'`: "This goal is waiting in the brief inbox. Nothing
started; it will land in the goal field when this run is finished and the composer is empty."
`copy.checkpoint.policy.test.ts` requires the new key to be *rendered* by a production `.tsx`
(§1F) — referencing it from the region file satisfies that. **Do not** quote `<RunHistoryDisclosure`
or any other `REGION_MEMBERSHIP` marker in a comment you add.

> **DEVIATION (implementation, 2026-08-27): no `CHECKPOINT_STATUS_COPY` key was added — the
> orchestrator overruled this subsection at brief time** (north-star §10, the AX5 × AX8 `copy.ts`
> conflict: AX8 ships a source-text scanner over that file this round, and `copy.ts` is
> boot-adjacent against ~0.3 kB of install-precache headroom). The queued-goal sentence lives in a
> new lane-owned module `src/lib/automation/agent/agentBriefCopy.ts`
> (`AGENT_BRIEF_QUEUE_COPY['goal-queued-while-run-live']`), pinned to the `agent-brief` chunk,
> dynamically imported by `AgentRunHistoryRegion.tsx:44-46`, and pinned as non-dead copy by
> `agentBriefCopy.test.ts`. The existing `'goal-locked-by-live-run'` sentence stays live as the
> enqueue-failure fallback (`AgentRunHistoryRegion.tsx:50-59`), the same retention §3.6 gives
> `resume-required`. §4's file list gains `agentBriefCopy.ts`, its test, and
> `AgentRunHistoryRegion.test.tsx` (new behaviour test for the region callback), and drops
> `runWorkspace/copy.ts` — this lane never touched it.

> **DEVIATION (implementation, 2026-08-27): §1F's `REGION_MEMBERSHIP` description is stale —
> AX2 restructured it under this lane.** The central matrix in
> `AgentRunWorkspace.regions.test.ts:43-68` is gone; each region declares its markers in its own
> `runWorkspace/<Region>.membership.test.ts` over the shared scanner
> `src/test/agentRunRegionMembership.ts`, whose `blankComments` (`:71-81`) erases block and
> whole-line comments before the ownership scan. A marker quoted in a comment therefore no longer
> reddens the suite even inside `runWorkspace/` — and M8's edge case (a marker in a comment in
> `agentBrief.ts`, outside the walked universe) is doubly green. The rule this lane still honoured:
> no marker strings in code it added.

### 3.7 Where the queue UI lands — and why it is not in this lane

The inbox surface (a list of waiting briefs with per-item remove, reorder, and "use next") belongs
in the **`agent-brief-lazy/`** root that AX3 reserves for the intake family
(`.codex/ax3-bundle-runway.md:328`), as a component under `src/ui/automation/` pinned to the
`agent-brief` chunk by the same prefix pin extended to a UI path. **It is not built here**, for
three reasons: it needs a mount point in `AgentRunWorkspace.tsx` (AX9's file, Round 2), it enters
the `REGION_MEMBERSHIP` and copy-scanner universes (§1F), and AX18's Review Inbox is the surface
that should own "everything waiting on a human" rather than a second one-off list. Round 1 ships the
substrate; Round 2/4 ship the surface. **Consequence to state plainly in the report: until then the
inbox drains only through the pump, and an operator has no way to see or delete a queued brief
except Erase Local Data.** That is a real gap, and naming it is the point.

---

## 4. Scope — file ownership

An implementer lane may create or edit **only** these:

- `src/lib/automation/agent/agentBrief.ts` *(new)*
- `src/lib/automation/agent/agentBrief.test.ts` *(new)*
- `src/lib/automation/agent/agentBriefInbox.ts` *(new)*
- `src/lib/automation/agent/agentBriefInbox.test.ts` *(new)*
- `src/lib/automation/agent/agentBriefPump.ts` *(new)*
- `src/lib/automation/agent/agentBriefPump.test.ts` *(new)*
- `src/app/creativeStudioAgentRunHandoff.ts`
- `src/app/creativeStudioAgentRunHandoff.test.ts`
- `src/app/creativeStudioAgentRunHandoffWiring.test.ts`
- `src/ui/creativeStudio/CreativeStudioRoot.tsx`
- `src/ui/creativeStudio/CreativeStudioRoot.agentRunDraft.test.tsx`
- `src/ui/automation/runWorkspace/AgentRunHistoryRegion.tsx`
- `src/ui/automation/runWorkspace/copy.ts`
- `vite.config.ts` *(the one `MANUAL_CHUNK_SOURCE_PINS` entry and the one `manualChunks` line only)*
- `docs/manual/performance-and-privacy.md` *(the `localStorage` key list at `:276-286` only)*
- `CHANGELOG.md` *(`[Unreleased]`; both producer rewires are user-visible behaviour)*
- `.codex/ax5-brief-object-and-queue.md` *(deviation blockquotes only)*

Everything else in the repository is out of bounds — explicitly including `PLAN.md`, `AGENTS.md`,
`docs/adr/**`, `src/lib/agentWorkspaceGoalDraft.ts` and its test, `src/ui/layout/CommandPalette.tsx`,
`src/ui/automation/AgentRunWorkspace.tsx`, all five region files other than the history region,
`AgentRunWorkspace.regions.test.ts`, `src/lib/hosted/localPrivacy.ts`,
`src/lib/automation/agent/agentRunHistoryStore.ts`, `scripts/chunk-policy.ts`,
`scripts/check-bundle-budget.ts`, and `scripts/sw-build.ts`. If you believe one must change, **stop
and say so in the report** rather than editing it.

**Cross-lane note:** `vite.config.ts` is AX3's file in Round 0 and `copy.ts` is AX9's in Round 2.
Rounds are serial, so you inherit a landed AX3 and precede AX9 — but say in your report that you
touched both, so the orchestrator can watch the rebase.

## 5. Out of scope — with reasons

1. **`src/ui/layout/CommandPalette.tsx`.** Boot-eager, synchronous offer callback, and its emitted
   chunk is policed by `check-command-palette-boundary.ts` (§1E). Routing it through an async
   enqueue trades 0.92 kB of boot headroom for a clobber case nobody has reported. AX10/AX16 own the
   palette's brief promotion once the intake surface exists.
2. **`AgentRunWorkspace.tsx` and the goal-draft consume effect.** 8,060 lines, no seam, AX9's file
   in Round 2. The whole design in §3.5 exists so this lane needs zero edits there.
3. **`src/lib/agentWorkspaceGoalDraft.ts`.** Its 96 lines are the compatibility guarantee. Editing it
   is how this lane would break the two shipped producers at once.
4. **A queue UI.** §3.7 — mount point and scanner cost both belong to later rounds, and AX18 owns
   the "everything waiting on a human" surface.
5. **`AgentRunWorkspace.regions.test.ts` and the other four region files.** §1F: the membership
   matrix is a shared collision point, and the history region's marker (`<RunHistoryDisclosure`) is
   unchanged by this lane.
6. **Filling `attachments`, `regions`, or `scope`.** AX13, AX14 (under ADR 0063) and AX16 own them.
   This lane reserves the shapes so those lanes do not each invent one; writing them here would
   pre-empt an ADR that has not been written.
7. **Anything resembling ADR 0058's Assignment** — run identity, segment chains, resume tokens,
   lifecycle status. §2.
8. **An IndexedDB store, in either form.** §1D: extending `agentRunHistoryStore.ts` breaks its
   twice-stated v1 invariant and inherits the wrong eviction; a new database adds a name to a
   hand-maintained erase list that ADR 0014 already argued against.
9. **Multi-tab coordination (`storage` events, `BroadcastChannel`).** Two tabs enqueueing at the same
   instant can lose one brief. Real, bounded, and documented in the module header; solving it is a
   storage-architecture round, not a substrate lane.
10. **Editing `docs/adr/0037-creative-studio-local-publication.md:202`**, whose prose now describes a
    narrower seam than ships. True and needed — the orchestrator owns `docs/adr/**` for this program
    (AX4). Hand the correction sentence back in your report.
11. **Any provider-facing change.** §Binding rule 8. No brief field crosses a wire; the goal text
    reaches a provider only through the composer, exactly as it does today.

## 6. Acceptance criteria

1. `src/lib/agentWorkspaceGoalDraft.ts` and `src/lib/agentWorkspaceGoalDraft.test.ts` are
   **byte-identical** to `main`. *Check:* `git diff --stat main -- src/lib/agentWorkspaceGoalDraft.ts src/lib/agentWorkspaceGoalDraft.test.ts`
   prints nothing.
2. `AgentRunWorkspace.tsx`, `CommandPalette.tsx`, `AgentRunWorkspace.regions.test.ts`, and
   `src/lib/hosted/localPrivacy.ts` are unmodified. *Check:* the same `git diff --stat` over those
   four paths prints nothing.
3. No new provider tool declaration and no wire-shape change. *Check:*
   `git diff main -- src/lib/automation/agent/agentToolNames.ts src/lib/automation/agent/agentToolSurface.ts src/lib/automation/agent/agentProviderTurn.ts src/lib/automation/agent/agentRunProtocol.ts`
   is empty.
4. `parseAgentBriefV1` rejects an unknown own key, a missing required key, a prototype-bearing
   object, a `goalText` over 2 000 chars, a region slot of `0` or `9`, a duplicate region slot, and a
   present-but-unparseable `attachments`. *Check:* named assertions exist in `agentBrief.test.ts`;
   the report lists the eight case names.
5. A full inbox refuses. *Check:* `agentBriefInbox.test.ts` enqueues
   `MAX_AGENT_BRIEF_INBOX_ENTRIES + 1` and asserts the last returns `{ ok: false, code: 'inbox-full' }`
   **and** that `readAgentBriefInboxV1()[0]` is still the first brief enqueued.
6. FIFO order is by `sequence`, not by insertion order into the JSON array and not by `queuedAt`.
   *Check:* a test enqueues three briefs with a frozen clock (identical `queuedAt`) and asserts the
   read order matches enqueue order.
7. The pump promotes only when all three gates are clear, and promotion publishes the exact text.
   *Check:* `agentBriefPump.test.ts` has one case per gate (`pending !== null`, `composerOccupied`,
   `liveRunGuard`) asserting `promoteNextAgentBriefV1()` returns `null` and the inbox length is
   unchanged, plus a clear-gates case asserting `consumeAgentWorkspaceGoalDraft()` returns the
   brief's `goalText` and the inbox is one shorter.
8. **Promotion starts nothing.** *Check:* the pump module imports nothing from
   `agentExecutionPolicy`, `agentProviderTurn`, `agentRunController`, or any `runWorkspace/` module —
   `grep -n "^import" src/lib/automation/agent/agentBriefPump.ts` shows imports only from
   `agentBrief*`, `@/lib/agentWorkspaceGoalDraft`, and `@/lib/agentWorkspaceLayout`.
9. Creative Studio queues instead of refusing when Agent Run is busy, and still refuses when the
   inbox cannot accept. *Check:* `creativeStudioAgentRunHandoff.test.ts` asserts `'brief-queued'`
   with a `position` for the locked case and `'resume-required'` for the inbox-full case;
   `CreativeStudioRoot.agentRunDraft.test.tsx` asserts the new copy branch.
10. Run History "Use as New Goal" queues while a run is live. *Check:* the new
    `CHECKPOINT_STATUS_COPY` key exists, is referenced from `AgentRunHistoryRegion.tsx`, and
    `npx vitest run src/ui/automation/runWorkspace/copy.checkpoint.policy.test.ts` is green.
11. **Bundle: the new modules are emitted under `agent-brief-lazy/` and are absent from the precache
    manifest.** *Check:* after `npm run build`, `ls dist/agent-brief-lazy/` lists the chunk and
    `grep -c "agent-brief-lazy" dist/precache-manifest.json` returns `0`.
12. **Every budget's delta is reported.** *Check:* the report quotes all five gate lines before and
    after; boot and install-precache deltas must be **0.00 kB** (nothing new is boot-reachable), and
    the Agent on-demand delta is stated as a number, not as "small".
13. Erase Local Data covers the inbox with no edit to `localPrivacy.ts`. *Check:*
    `grep -n "gimpshop:agentBriefInbox" src/lib/automation/agent/agentBriefInbox.ts` shows the key,
    and `npx vitest run src/lib/hosted/localPrivacy.test.ts` is green **unmodified**.
14. `npm run lint` is 0 errors and **≤ 33 warnings**; `npm run typecheck` and `npm run build` are
    zero-error. *Check:* quote the warning count.
15. Each mutation in §7 was performed and produced the named red. *Check:* the report quotes the
    failing assertion text for each, and states that each source file was restored byte-identically
    (name the `git status` output after restore).

## 7. Verification

Run, in this order, and report each: `npm run lint` · `npm run typecheck` · `npm run build` ·
`npx vitest run --no-file-parallelism` · `npx vite-node scripts/check-bundle-budget.ts` ·
`npm run docs:check` · `npm run automation:check` · `npm run automation:artifacts:check` ·
`npm run agent:parity:check` · `npm run ui:contract:check` · `npm run test:e2e:agent-run`.
Baseline to compare against: **871 test files / ~11,158 tests / 1 skip**. **Never run
`test:e2e:agent-run:live`** — it is billed.

**The mutation script. A new assertion that has never been red is not trusted here.** For each: make
the exact edit, run the named command, quote the failure, then restore **byte-identically**
(`git diff` must be empty for that file afterwards).

- **M1 — the closed key set opens.** In `parseAgentBriefV1`, add `'note'` to the `optional` array of
  the `readExactDataRecord` call. **Expected red:** the unknown-own-key case in `agentBrief.test.ts`
  (criterion 4) stops rejecting `{ …, note: 'x' }`. If nothing goes red, the record is not actually
  closed and criterion 4 is vacuous.
- **M2 — the goal cap is dropped.** Replace `AGENT_BRIEF_GOAL_CHAR_CAP` in the `safeAgentRunGoalTextV1`
  call with `1_000_000`. **Expected red:** the over-cap case in `agentBrief.test.ts`.
- **M3 — full evicts instead of refusing.** In `enqueueAgentBriefV1`, replace the `inbox-full`
  return with `entries.shift()` before the append. **Expected red:** criterion 5's *second*
  assertion (head preserved), not the first. Say which assertion failed — if only the `ok: false`
  assertion is red, the head-preservation pin is missing and must be added.
- **M4 — FIFO becomes clock order.** Sort by `queuedAt` alone instead of `sequence`. **Expected
  red:** criterion 6's frozen-clock case. **If it does NOT go red, the test's clock is not actually
  frozen** — fix the test, and say so rather than dropping the mutation.
- **M5 — a pump gate is removed.** Delete the `liveRunGuard` term from the promotion condition.
  **Expected red:** the `liveRunGuard` case in `agentBriefPump.test.ts`. Repeat for
  `composerOccupied` (**M5b**) and `pending !== null` (**M5c**) — three separate mutations, because
  a single surviving guard makes the other two equivalent mutants (north star §7.3).
- **M6 — remove-before-publish.** Swap the order in `promoteNextAgentBriefV1` so the brief is removed
  before it is published, and make `publishAgentWorkspaceGoalDraft` throw in the test. **Expected
  red:** a test asserting the brief is still queued after a failed publish. If you did not write that
  test, write it — it is the difference between "recoverable duplicate" and "lost work".
- **M7 — the chunk pin is dropped.** Delete the `MANUAL_CHUNK_SOURCE_PINS` entry, rebuild, and run
  the budget gate. **Expected red / expected observation:** `dist/agent-brief-lazy/` is empty or
  absent and the brief modules appear inside an `assets/` chunk (check the `.js.map` `sources`).
  Record the install-precache number in that state — that number is the cost of forgetting the pin,
  and it is the single most useful measurement this lane can hand the program. If the gate stays
  green, say so: it means the modules are small enough to hide, which makes the pin *more*
  important, not less.
- **M8 — a marker string in a comment.** Temporarily paste `<RunHistoryDisclosure` into a comment in
  `agentBrief.ts` and run `npx vitest run src/ui/automation/AgentRunWorkspace.regions.test.ts`.
  **Expected observation:** state whether it goes red. The north star (§3.4) asserts it does for
  modules inside the region root; `agentBrief.ts` is outside it, so this mutation tests the *edge*
  of that claim. Either answer is a useful finding for later lanes; restore either way.

**What this proof does NOT establish — state these as non-claims in the report:**

- It does not prove any operator's handoff succeeds. There is no telemetry and no usability test
  here; the claim is only that a busy Agent Run no longer refuses Creative Studio outright.
- It does not prove the queue is ever drained in a real session. Nothing mounts a queue UI (§3.7),
  and the pump arms only after an enqueue in the same page session. A brief queued, then reloaded
  into, sits until a *later* enqueue arms the pump — say this plainly.
- It does not prove multi-tab safety. §5 item 9; two tabs racing can lose a brief.
- The `attachments` / `regions` / `scope` shapes are **unexercised by any producer**. Their parsers
  are tested; their fitness for AX13/AX14/AX16 is a guess by this lane's author and may not survive
  contact with those lanes.
- The bundle numbers prove placement for *this* build on *this* machine. They say nothing about what
  the root costs once AX10/AX13/AX14/AX15/AX16 fill it; the Agent family's 19.6 kB is shared.
- `npm run test:e2e:agent-run` green does not mean the `shipped` / `live` / `agentic` Playwright
  configs are green; they are separate configs and were not run.
- Nothing here says anything about ADR 0058's Assignment. A brief is not one, and this lane took no
  position on what one should be.

## 8. Risks / known failure modes

1. **The modules land in `dist/assets/` and blow install-precache.** Headroom is 0.34 kB. This is the
   most likely way the lane red-gates. Mitigation: the pin (§3.1), criterion 11, and M7. Verify by
   listing `dist/agent-brief-lazy/`, not by trusting the gate to stay green.
2. **A static import leaks the brief graph into the boot or palette chunk.** Both production entry
   points must be `await import(...)`. A tidy-up refactor that hoists the import to the top of
   `creativeStudioAgentRunHandoff.ts` reintroduces exactly the `agentGoalPreflight` bug that
   `check-command-palette-boundary.ts:38-63` exists to catch, with a name that scanner does not know.
3. **The pump becomes a starter.** The single most dangerous instinct in this lane is "the run is
   over, so just start the next brief." That is new agent authority and is not this lane's, or any
   lane's, to grant without an ADR. The gates in §3.4 and criterion 8 are the fence; do not add a
   fourth state that means "approved".
4. **`REGION_MEMBERSHIP` collateral.** Quoting `<RunHistoryDisclosure` (or any of the other 18
   markers) in a comment can turn `AgentRunWorkspace.regions.test.ts` red from a file that has
   nothing to do with regions. M8 measures the blast radius; the rule is simply not to write the
   markers.
5. **The new `CHECKPOINT_STATUS_COPY` key trips the dead-copy scanner.** `copy.checkpoint.policy.test.ts`
   fails on "a table key nothing renders" (`:23`). The key must be referenced from a production
   `.tsx`. If the scanner's reachability walk does not see the reference, **report it** rather than
   deleting the key or loosening the scanner.
6. **`resume-required` quietly loses its meaning.** If every locked case becomes `brief-queued`, the
   old code becomes unreachable and its pinned copy assertion
   (`CreativeStudioRoot.agentRunDraft.test.tsx:157`) becomes a test of dead code. Keep it live for
   the enqueue-failure case (§3.6) — that is why the failure case exists as a distinct branch.
7. **`localStorage` quota and blocked storage.** `setItem` throws `QuotaExceededError`, and property
   access itself throws in hardened browsers. Every path must return a code, never throw; a throw
   inside `defaultLocked()`'s successor would take the Studio Delivery stage down.
8. **Scope creep into the assignment.** A `status` field, a `runId`, or a "start when free" flag all
   look like one-line additions and all are ADR 0058's subject matter (§2). If the design starts
   wanting one, stop and report.
9. **Byte-cap interaction with the goal cap.** Eight briefs × 2 000 chars is 16 kB of text before
   any structure, against a 24 kB document cap. A full inbox of maximum-length briefs will hit the
   byte cap before the entry cap. Decide which error wins, test it, and say which in the report.

> **DEVIATION (implementation, 2026-08-27): the arithmetic above is wrong — measured, eight plain
> 2 000-char briefs serialize to ~17 kB with all structure, under the 24 kB cap, so the ENTRY cap
> wins for ordinary text.** The byte cap wins only for escape-heavy or multi-byte goals (JSON
> escaping doubles a `"` or `\` and UTF-8 triples most CJK), which is exactly why it exists. Both
> refusals return `inbox-full`; `agentBriefInbox.test.ts` pins both orders ("the entry cap wins for
> plain maximum-length briefs; the byte cap never lets a document over 24 kB").

> **DEVIATION (implementation, 2026-08-27): a fail-closed guard this spec never mentioned had to be
> converted, not weakened.** `creativeStudioAgentRunHandoff.test.ts` pinned
> `expect(sourceText).not.toContain('automation/agent/')` over the handoff source — written when
> "no agent dependency" and "no agent import" were the same thing. §3.6's dynamic import is the
> distinction arriving. The assertion now enforces what its name always claimed ("no static Agent
> Run workspace or provider dependency"): no `from '…automation/agent/…'` static form, exactly one
> occurrence of the path, and that occurrence in `await import(...)` form — strictly tighter than a
> blanket ban minus the one sanctioned reference.

## 9. Report

Return, in this order: the per-file diff summary; all five bundle-gate lines before and after with
the delta per axis and the `ls dist/agent-brief-lazy/` output; the M7 measurement of what the
unpinned state costs install-precache; every mutation M1-M8 with the quoted failing assertion (or,
for M4/M7/M8, the explicit statement that nothing went red and what that means); the lint warning
count against the 33 ceiling and the vitest file/test/skip counts against 871 / ~11,158 / 1; every
deviation you recorded as a blockquote in §1; every non-claim from §7 restated in your own words;
the exact `PLAN.md` paragraph the orchestrator should apply (heading form
`## Agent-experience AX5 — The brief object and the brief inbox (2026-08-27) ✅`); the correction
sentence for `docs/adr/0037-creative-studio-local-publication.md:202` from §5 item 10; and an
explicit statement that you touched `vite.config.ts` (AX3's file) and
`runWorkspace/copy.ts` (AX9's file) so the orchestrator can watch those rebases.

State plainly, in your own words, the gap from §3.7: an operator cannot see, reorder, or delete a
queued brief in this round.
