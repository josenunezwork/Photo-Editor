# AX21 — The Library restore point: a durable road back

**Written 2026-08-27 by the planning session (Claude), for implementation by Codex.**

The owner's complaint about handing the agent a project is not only that delegation is awkward — it
is that walking away is frightening. Today an operator who starts a run, closes the panel, reloads
the tab, or comes back tomorrow has, in the general case, **no road back to where the document was
before the run started**. The step-level rewind net is real, it is careful, and it is
*page-session-scoped by construction*: a stored rewind ledger proves itself against a page-session
nonce and refuses on reload with `checkpoint-ledger-foreign-session`
(`AgentRunWorkspace.tsx:7493-7508`, copy at `agentRunRollback.ts:126-128`). The refusal is honest.
It is also the end of the road.

IMP61C was supposed to build the durable net and **split on evidence**, which was the right call. Its
Half B is blocked on genuinely hard problems (§1A), and none of them are getting cheaper by waiting.
This lane refuses to wait, and it refuses to pretend. It buys the *other* road back — the one the app
already owns and already proves: **the Library's own full-fidelity editable snapshot and its existing
reopen path.** At the moment the operator presses Run on a Library-tracked document, mint one Library
version holding the pre-run state, and record a durable pointer to it on the run-history row. When
the in-page rewind cannot be proven, the offer that survives is *"Reopen the version saved before
this run"*.

**This is a weaker guarantee than Half B, and the entire lane depends on saying so out loud.**
Reopening a Library version opens a **new document tab** with **remapped document and layer
identities** (`useDocumentIO.ts:2779` — `remapImportedProjectIds(header.document)`); it does not
restore the document you are looking at, it does not preserve document identity, and it discards
every human edit made after the snapshot. A restore offer that overstates itself is worse than no
offer at all: it converts "I have no way back" into "I clicked the way back and lost my afternoon".
Every claim below is bounded to what the Library path actually does.

## Binding lane rules (these override anything below them)

1. **READ FIRST**, in order: `AGENTS.md`; `docs/agents/spec-authoring.md`;
   `.codex/north-star-agent-experience.md` §§2-5 and §7; `.codex/ax3-bundle-runway.md` §3.5 (the
   per-lane byte contract — it is binding on this lane); `.codex/ax2-region-seam.md` §3.1 and §3.4
   (the seam this lane consumes); `.codex/imp61c-undo-net-scale.md` §D1-D5 and its
   `## Implementation deviations`; `PLAN.md`'s IMP61C entry (`:10027-10074`). Where this spec and
   `AGENTS.md` disagree, `AGENTS.md` wins and you stop and say so.
2. **Rebase.** AX0 (`.codex/imp61d-workspace-decomposition-scanner-first.md`) and AX2
   (`.codex/ax2-region-seam.md`) merge in Round 0, before this lane starts. **Rebase onto post-AX2
   `main`** and design against `useAgentRunCore()`. Round 4 siblings AX17-AX20 run in parallel:
   **AX19 owns `AgentRunWorkspace.tsx` and all three prop-drilled regions this round; you do not.**
3. **Do NOT edit `PLAN.md`** — the orchestrator writes every entry. Hand back the paragraph you would
   have written, in your final report.
4. **Do not touch any file outside §4.** If you believe one must change, stop and say so.
5. **Spec-then-falsify.** Every `file:line` below was read against the working tree at `102fb644` on
   2026-08-27 and is still a hypothesis. When one dies, record it here as
   `> **DEVIATION (implementation, 2026-08-27): …**` with the true `file:line` and what you built
   instead. Do not silently build the specced design anyway, and do not silently substitute your own.
6. **Never weaken a fail-closed test to make it pass.** In particular
   `AgentRunWorkspace.rewind.test.tsx:596-605` pins the exact refusal string for
   `checkpoint-ledger-foreign-session`; this lane adds a sibling line, it never edits that string.
7. **Never delete an `eslint-disable` comment.**
8. **This lane must NOT attempt byte-exact in-place restore.** That is Half B's job and it stays
   Half B's job (§5.1).

---

## 1. Evidence

### 1A — Why IMP61C Half B is blocked (this lane's justification), verbatim

`PLAN.md:10063-10072`:

> **Half B (⬜) — the durable net**, deferred with reasons that are themselves a finding: the current
> Automation Canvas port has neither exact whole-document source capture nor atomic installation,
> recovery remaps document and layer identities, and `Document` has no durable lineage field, so a
> byte-exact same-document restore cannot be proven without either editing the read-only
> Canvas/recovery boundary or recreating the autosave hazard. It still owes provisional ADR 0047, a
> Canvas-owned capture/atomic-restore port, a durable lineage witness surviving recovery, per-layer
> first-touch IndexedDB copy-on-write (256 MiB per run / 512 MiB aggregate), snapshot GC and
> counter-snapshot downgrade protection, the 32-entry non-authority rewind net with coded no-offer
> reasons, and a scalable answer to the 48-row journal boundary. Storage arithmetic stands: a
> 4000×3000 RGBA8 layer is 48 MB, eight layers 384 MB before masks, float16 double that.

The lane's own dated blockquote, `.codex/imp61c-undo-net-scale.md:701-711`, names the exact sites:
the automation canvas port "exposes review/inspection operations but no exact whole-document source
capture or atomic restore (`canvasPort.ts:223-253`)", recovery "deliberately remaps the document and
every layer identity (`CanvasView.tsx:652-680`, used by recovery at `:3584-3590`)", and "`Document`
has no durable lineage field (`Document.ts:20-37`)". Storage arithmetic is `:439-442`: 48 MB per
4000×3000 RGBA8 layer, **384 MB** for eight, past `MAX_RECOVERY_RECORD_BYTES` (256 MiB) before masks.

**The key discrimination this lane rests on:** every one of those blockers is about the **agent
harness's** canvas port and about **in-place, same-identity** restore. None is about the Library,
which has its own capture and its own reopen — both shipped, both proven, neither claiming identity
preservation.

### 1B — The substrate this lane uses instead

- **Per-document version history exists and is append-per-save.** `src/lib/library/types.ts:69-77`
  declares `versions?: readonly LibraryDocumentVersion[]` — "Per-document version history,
  oldest-first. Each entry points at a full tile copy in the durable `gimpshop-library-tiles`
  database … Capped at `MAX_DOCUMENT_VERSIONS`, oldest-`savedAt` evicted first. LOCAL-ONLY". The
  entry shape is `types.ts:126-144`: `id`, `tileDocumentId`, `savedAt`, `estimatedBytes`,
  `revisionAtSave`, `fidelity?`, `title?/width?/height?/layerCount?`. **No label/name field** (§3.6).
- **Where the bytes live, and the real names.** `src/lib/library/projectDocuments.ts:45` —
  `PROJECT_SNAPSHOT_TILE_DATABASE = 'gimpshop-library-tiles'`, "The second, durable tile database —
  never purged by crash recovery". Full-fidelity editable capture is
  `saveProjectDocumentSnapshotDetailed` (`:406`), which refuses an incomplete editable capture
  outright (`:455-457`). Reopen reads `loadProjectDocumentSnapshotHeader` (`:588`) +
  `loadProjectDocumentSnapshotResource` (`:573`).
- **Append is one call, and it is a head-swap, not an append to the tail.**
  `libraryDb.ts:702-753` — `pushProjectDocumentVersion` archives the **outgoing** head into
  `versions[]`, repoints `source` at the new tile, and prunes:
  `const retainedVersions = combined.slice(Math.max(0, combined.length - MAX_DOCUMENT_VERSIONS));`
  (`:738`), with `MAX_DOCUMENT_VERSIONS = 5` at `libraryDb.ts:74`. **Consequence the design must
  absorb: after the mint, the pre-run bytes are the ref's HEAD, and the previously-saved state
  becomes a version.** The durable pointer that survives both is the `tileDocumentId`.
- **The store action and its silence.** `src/state/libraryStore.ts:488-493` —
  `pushDocumentVersion` awaits `pushProjectDocumentVersion` and **discards its
  `ProjectMutationResult`**, returning `Promise<void>`. `pushProjectDocumentVersion` returns `null`
  from its mutator (a no-op) when "the ref exists with a `snapshot` source" is false
  (`libraryDb.ts:722`). §3.3 needs that result.
- **The capture entry point exists at the Canvas boundary and is identity-fenced.**
  `src/ui/canvas/hooks/useDocumentIO.ts:2669-2745` — `captureLibrarySnapshot(fidelity, documentId)`
  captures one immutable revision, gates on `assessProjectSnapshotCapacity` **before any readback**,
  and re-asserts `librarySnapshotIdentityMatches` before and after every GPU read
  (`assertCaptureStillMatches`, `:2708-2712`). Exposed on `CanvasActions`
  (`CanvasActionsContext.tsx:204`); `AgentRunWorkspace.tsx:602` already calls `useCanvasActions()`.
- **Reopen is the existing, already-safe path.** `useDocumentIO.ts:2748-2853` —
  `openLibrarySnapshotInTab(tileDocumentId, title)`: header first, texture-limit assert,
  `remapImportedProjectIds` (`:2779`), then `runAsNewDocumentTab(...)`. `ProjectDetail.tsx:545` calls
  it for "open this version". **It opens a new tab under new ids. It is not an in-place restore.**
- **The live-document → Library-ref link is in-memory only.**
  `src/ui/projects/projectDocumentLinkage.ts:7-11`: "Deliberately module-scoped and NEVER persisted".
  The durable record must therefore carry `{ projectId, refId, tileDocumentId }` itself.
- **Storage budget and GC discipline that already exist.** `projectDocuments.ts:48-51` —
  `MAX_PROJECT_SNAPSHOT_RECORD_BYTES = 256 MiB`, `MAX_PROJECT_SNAPSHOT_AGGREGATE_BYTES = 512 MiB`,
  `MAX_EDITABLE_SNAPSHOT_TRANSIENT_BYTES = 128 MiB`; pure gate `projectSnapshotBudgetError` (`:274`);
  the four-way `assessProjectSnapshotCapacity` (`:341`) returning
  `'save-requested' | 'offer-flattened' | 'blocked' | 'storage-unavailable'`, with `offer-flattened`
  "deliberately not an automatic downgrade: the UI must ask the user" (`:305-307`). Tile GC is
  `reconcileProjectDocumentTileIntegrity` (`:763`); an unreferenced provisioned tile is deletable
  after `TILE_PROVISIONING_GRACE_MS` (`libraryDb.ts:561-585`); version eviction cascades through
  `mutateProjectTileReferences(..., 'version-eviction', savedAt)` (`libraryDb.ts:753`).

  > **Falsified in scoping:** the brief cited `src/lib/library/archiveLimits.ts` as the version-store
  > budget. There is no such file. `src/lib/archiveLimits.ts` bounds **ZIP import**
  > (`MAX_ARCHIVE_COMPRESSED_BYTES`, `limitedUnzipSync`) and is unrelated. `storageUsage.ts` is a
  > read-only device-quota **meter** (`estimateBrowserStorage`, `storageMeterMeta`) with no policy in
  > it. The real budget/GC discipline is the `projectDocuments.ts` / `libraryDb.ts` pair above.

### 1C — The failure message this lane answers

`docs/manual/agent-run.md:1098-1100`, verbatim:

> **A stored rewind offer cannot be proven in this page session.**
> The offer does not silently vanish; it explains itself as "Rewind unavailable: …" with the coded
> reason.

The render site is `runWorkspace/AgentRunDecisionRegion.tsx:464-471`
(`{'Rewind unavailable: ' + AGENT_RUN_ROLLBACK_REFUSAL_COPY[rewindRehydrationRefusal]}`,
`data-testid="agent-run-rewind-rehydration-refusal"`), fed by
`AgentRunWorkspace.tsx:7406-7407` / `:7508`. The two reachable codes are documented in the comment at
`:7399-7405`: `checkpoint-ledger-foreign-session` (a page reload) and `checkpoint-ledger-unproven`.
The copy for the first (`agentRunRollback.ts:126-128`) is:
`'This run’s rewind evidence belongs to an earlier page session, so it cannot be proven here. Use History to review changes.'`
— pinned verbatim by `AgentRunWorkspace.rewind.test.tsx:598-601`.

### 1D — The run-history row, and the codec pattern to copy exactly

`agentRunHistoryStore.ts:117-147` declares `AgentRunHistoryEntryV1` with **two** precedents for
exactly the additive-optional field this lane needs: `rewind?` (`:129-138`) and `outcome?`
(`:139-146`). The pattern is four mechanical parts: conditional spread on build (`:324-327`:
"`{ ..., rewind: undefined }` would create an eighth own name whose value is `undefined`, which
canonicalization and the exact-record reader must never have to reason about"), `:338-339`;
`readExactDataRecord(..., { optional: ['rewind', 'outcome'] })` (`:360-374`); `hasOwnProperty` +
parse + **whole-row-corrupt on unparseable** (`:388-399`); and `canonicalStableJson` re-applied on
read under `AGENT_RUN_HISTORY_ENTRY_CANONICAL_BUDGET` (`:110-115`, 64 KiB / 4096 nodes).
`AGENT_RUN_HISTORY_DB_VERSION` stays `1` (`:88`); the module states why (`:26`, `:45`). The append
site is `AgentRunWorkspace.tsx:7161-7222` (one append per run key at its first terminal stage;
`...(rewind ? { rewind } : {})` at `:7214`).

### 1E — Where the mint fires, and who owns that file

`AgentRunWorkspace.tsx:2885` — `const run = useCallback(async () => {`. The operator's press lands
here; `continuingRun` is decided at `:2927`; a fresh run's identity, telemetry and history key are
minted at `:3098-3104`; the first turn sets `setStage('requesting')` at `:3485`. The prior stage is
`'awaiting-consent'` (`:2112`); vocabulary at `runWorkspace/types.ts:13-21`.

**`AgentRunWorkspace.tsx` is AX19's this round** (north star §5, Round 4, `[workspace lane]`), so the
mint does not go there. It fires from a component this lane owns, mounted in
`runWorkspace/AgentRunHistoryRegion.tsx` — a 51-line self-contained module (`:23-51`) taking
`focus / goalLocked / historyStore / now / setCheckpointStatus / updateGoal`, which needs **no new
prop from the workspace** because post-AX2 it reads `stage` and `runIdRef` from `useAgentRunCore()`
(`ax2-region-seam.md:353-366` lists both as v1 members).

**The region-guard traps, both real:** `AgentRunWorkspace.regions.test.ts:20-29` walks `.tsx` only
under `runWorkspace/` (a `.ts` helper is invisible to it); `:41-68`'s `REGION_MEMBERSHIP` asserts an
**exact owner list** per needle (`:100-102`), so a module that merely *quotes* a marker string —
including in a comment — turns it red; and `:112-119` counts `<AgentRunRegion\b` across every
production source and requires exactly **3**.

### 1F — Bundle position

`AgentRunHistoryPanel` is **already lazy** behind the disclosure gesture
(`runWorkspace/RunHistoryDisclosure.tsx:10-13`), so per-row offer code lands in that deferred chunk,
not in the first workspace open; the always-mounted effect + notice is charged to `agent-lazy`.
Fences: `ON_DEMAND_JS_GZIP_BUDGET_BYTES = 300 * KB` (`scripts/check-bundle-budget.ts:188`),
`PRECACHED_JS_GZIP_BUDGET_BYTES = 1118 * KB` (`:187`), `BOOT_GZIP_BUDGET_BYTES = 522 * KB` (`:186`).
Measured at IMP61C Half A: Agent on-demand 280.40/300 (**19.6 kB** program-wide), install-precache
1117.30/1118 (**0.34 kB**), boot 521.09/522. `npm run build` is exactly `tsc -b && vite build`
(`package.json:11`) and does **not** run the gate; there is no npm alias for it.

---

## 2. Authority

**No ADR. This lane is in charter, and the north-star §4 table is the proof:** ADRs 0058-0065 are
each pre-assigned to a named lane (`north-star-agent-experience.md:151-160`) and **AX21 is not one of
them**; 0047-0053 are RESERVED for Frontier M2-M7; 0047 in particular is the number IMP61C
deliberately did **not** burn on undelivered snapshot authority
(`PLAN.md:10044-10046`, `.codex/imp61c-undo-net-scale.md:743-748`). **Do not mint an ADR. If you
conclude one is required, stop and escalate to the orchestrator rather than taking a number.**

The in-charter argument, and its four load-bearing limits:

1. **No agent authority moves.** Nothing here is reachable by a provider, proposal, recipe,
   procedure, or allowlist grant. The mint is triggered by the operator's own Run press and writes
   only to the operator's own Library. No provider tool declaration is added (north star §3.2:
   headroom 2, Frontier M6 owns the raise); no policy code, budget, or consent grant changes.
2. **No new destructive capability.** The mint is identical in kind to the operator pressing **Save
   Version** in `ProjectPanel` (`ProjectPanel.tsx:181-220`) — same capture call, same store action,
   same cap. The one place it *could* destroy something is version eviction at the cap, and §3.4
   forbids it outright: the mint **refuses rather than evicting a user's saved version**.
3. **Consent is the Run press, and the run is never held hostage to it.** Capture failure degrades to
   exactly today's behaviour with a visible notice (§3.5); it never blocks or fails a run. This is
   IMP61C's D2 rule (`.codex/imp61c-undo-net-scale.md:484-494`) on a cheaper substrate.
4. **No new privacy class.** `LibraryDocumentVersion` history is already LOCAL-ONLY and excluded from
   the cloud projection by allowlist (`types.ts:74-75`, `:92-98`); the run-history row already
   retains user-authored `goalText` under a written argument (`agentRunHistoryStore.ts:9-19`). This
   lane adds **ids and integers only** — no titles, no paths, no pixels.

---

## 3. The decision

### 3.1 One record, three ids, no prose

New module `src/lib/automation/agent/agentRunRestorePoint.ts` owning the type, the parser, and the
closed refusal vocabulary. *Suggested* shape:

```ts
export interface AgentRunRestorePointV1 {
  readonly version: 'agent-run-restore-point-v1';
  readonly projectId: string;
  readonly refId: string;
  /** The durable tile copy holding the pre-run bytes. Survives head moves. */
  readonly tileDocumentId: string;
  readonly capturedAt: number;
  readonly revisionAtCapture: number;
  readonly fidelity: 'editable' | 'flattened';
}
```

`parseAgentRunRestorePointV1` mirrors `parseAgentRunRewindLedgerV1`'s discipline: exact own-name set,
each id bounded by a regex admitting exactly what `createId` emits
(`src/model/Layer.ts:1100-1106` → `` `${prefix}-${crypto.randomUUID()}` ``; *suggested*
`/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/`, **confirm against `createId` and record a deviation if the
fallback branch at `:1105` can emit anything outside it**), `capturedAt`/`revisionAtCapture` as
non-negative safe integers, `fidelity` from the two-member union. Unparseable → `null`.

**No `title`, no `projectName`, no run label is stored.** The reopen path resolves the title from the
live Library ref at press time and falls back to a fixed local string. Storing it would be a second
copy of user text that can go stale; deriving it cannot.

### 3.2 The history row gains one optional field

In `agentRunHistoryStore.ts`, add `readonly restorePoint?: AgentRunRestorePointV1;` to
`AgentRunHistoryEntryV1` and `AgentRunHistoryAppendInputV1`, following the `outcome` precedent **in
all four places** (§1D): conditional spread at `:338-339`, `optional: [...]` at `:373`,
`hasOwnProperty` + parse + whole-row-corrupt at `:397-399`, and the rebuild at `:400-410`.
`AGENT_RUN_HISTORY_DB_VERSION` stays `1`; rows written before this lane keep decoding unchanged.

Add `setRestorePoint(id, point | null)` mirroring `setRewindLedger` (`:539-570`) — decode the stored
row first, replace exactly one field, re-decode under the same byte bound before `put`. It exists
because the mint happens at run **start** and the row is appended at run **end**: §3.3 carries the
record forward in memory and the append writes it, but a run whose row already exists (a resumed or
re-appended key) must be repairable without rewriting anything else.

### 3.3 The mint, as an injectable async function

New module `src/ui/automation/runWorkspace/agentRunRestorePointMint.ts` — a plain `.ts` file, no
JSX, therefore invisible to `REGION_MEMBERSHIP`'s `.tsx` walk (§1E). *Suggested* signature:

```ts
export type AgentRunRestorePointRefusalV1 =
  | 'document-not-in-library'
  | 'document-source-not-snapshot'
  | 'version-slots-full'
  | 'snapshot-capacity-unavailable'
  | 'capture-failed'
  | 'library-write-refused';

export type AgentRunRestorePointMintResultV1 =
  | { readonly status: 'minted'; readonly point: AgentRunRestorePointV1 }
  | { readonly status: 'refused'; readonly reason: AgentRunRestorePointRefusalV1 };

export async function mintAgentRunRestorePointV1(deps: {
  readonly document: EditorDocument;
  readonly findLink: (documentId: string) => ProjectDocumentLink | undefined;
  readonly readProjects: () => readonly LibraryProject[];
  readonly assessCapacity: typeof assessProjectSnapshotCapacity;
  readonly capture: CanvasActions['captureLibrarySnapshot'];
  readonly pushVersion: LibraryState['pushDocumentVersion'];
  readonly now: () => number;
}): Promise<AgentRunRestorePointMintResultV1>;
```

Order of operations, each step failing closed into a coded refusal:

1. `findLink(document.id)` absent ⇒ `document-not-in-library`.
2. Resolve `{ projectId, refId }` in `readProjects()`; ref missing or `source.kind !== 'snapshot'` ⇒
   `document-source-not-snapshot`.
3. `(ref.versions?.length ?? 0) >= MAX_DOCUMENT_VERSIONS` ⇒ `version-slots-full` (§3.4).
4. `assessCapacity(document, 'editable')`; `decision !== 'save-requested'` ⇒
   `snapshot-capacity-unavailable`. **Never auto-downgrade to flattened** —
   `projectDocuments.ts:305-307` says the UI must ask, and a flattened "restore point" that silently
   loses the layer stack is exactly the overstated offer this lane exists to avoid.
5. `await capture('editable', document.id)` — throws ⇒ `capture-failed`.
6. `await pushVersion(projectId, refId, { ...saved, title: ref.title, width, height, layerCount,
   revision: document.revision })`, **passing the ref's existing title unchanged** (§3.6). Any result
   other than `{ status: 'changed' }` ⇒ `library-write-refused`.
7. Return the record from `saved.tileDocumentId`, `saved.fidelity`, `document.revision`, `now()`.

Step 6 is why `src/state/libraryStore.ts` is in scope: `pushDocumentVersion` returns `Promise<void>`
and swallows `ProjectMutationResult` (`:488-493`). **Widen it to return the result.** Not cosmetic —
if the mutation no-ops, the captured tile is referenced by nothing, becomes an orphan under
`TILE_PROVISIONING_GRACE_MS`, and is reaped by `reconcileProjectDocumentTileIntegrity`, so a point
recorded on a no-op would silently rot. `ProjectPanel.tsx:201` and `:625` await and ignore the value;
widening a return type does not break them, and `npm run typecheck` proves it.

### 3.4 The mint never evicts a user's saved version

`MAX_DOCUMENT_VERSIONS = 5` and overflow **deletes the oldest version's tiles**
(`libraryDb.ts:738`, `'version-eviction'` at `:753`). A background write that destroys a version the
operator saved by hand is not a safety net, it is a new hazard. Step 3 above therefore refuses at the
cap, and the operator-visible copy says why and what to do (delete a version in the Projects panel,
or run without a restore point). **Do not raise the cap** — that is a Library product decision with
storage consequences (`MAX_PROJECT_SNAPSHOT_AGGREGATE_BYTES = 512 MiB`) and it is not this lane's.

### 3.5 Capture failure degrades; it never blocks the run

Non-negotiable, and it is IMP61C's own rule (`.codex/imp61c-undo-net-scale.md:484-494`): every
refusal above leaves the run exactly as it runs today, and the run **must not wait on the mint**.

- The mint fires from an effect (§3.7), not awaited by the run loop, so a slow readback cannot delay
  dispatch. The window before the first mutation is at minimum a full provider turn plus a human
  approval — but the design does **not** claim the capture completes first (§7 non-claim).
- Cost, measured and stated: `estimateProjectSnapshotBytes` (`projectDocuments.ts:212`) is the honest
  predictor — an editable capture reads the composite plus every raster source plus every declared
  mask. A 4000×3000 eight-layer document is ~432 MB, exceeds
  `MAX_EDITABLE_SNAPSHOT_TRANSIENT_BYTES` (128 MiB), and is refused by step 4 **before any readback**.
  **Report the wall-clock cost measured in the browser for a mid-size document** (*suggested*
  2000×1500, four layers). If it exceeds ~1 s, say so; the copy must not promise instant protection.
- The notice is persistent, not a toast: a `role="status"` line reading, on refusal, *"This run is
  not snapshot-protected — <coded reason>."* The degraded state is exactly the status quo, so this is
  **never weaker than what ships today** — only more honest about it.

### 3.6 What the operator sees, and the copy that must not overstate

Two surfaces, both in files this lane owns.

**(a) The run-time notice** (`runWorkspace/AgentRunRestorePoint.tsx`, mounted by
`AgentRunHistoryRegion.tsx`). One line, three states: minted (*"Restore point saved — the version
this document had before the run."*), refused (§3.5's copy plus the coded reason), and absent
(render nothing before a run starts).

**(b) The per-row offer** in `AgentRunHistoryPanel.tsx`, on any stored row carrying `restorePoint`.
The button reads **"Reopen pre-run version"** — never "Restore", "Undo", or "Revert". Adjacent,
non-truncated copy states all three limits; this wording is binding in substance:

> Opens the saved pre-run version as a **new document tab**. It does not change the document you are
> working in, and edits made after the run started are not in it.

The action calls `openLibrarySnapshotInTab(point.tileDocumentId, title)` and renders
`OpenLibrarySnapshotResult.reason` verbatim on `{ opened: false }`. A row whose tile no longer
resolves (header → `null`, surfaced as *"This Library snapshot is unavailable on this device."*,
`useDocumentIO.ts:2768`) shows the offer as unavailable with that reason rather than hiding it — the
same principle as `agent-run-rewind-rehydration-refusal`.

> **Deliberately NOT done — a falsification of the brief's own phrasing.** The brief asks for a
> version entry *named* "Pre-run restore point, run #x". `LibraryDocumentVersion`
> (`types.ts:126-144`) **has no label field**, and the only text field in reach is `title`, which
> `pushProjectDocumentVersion` propagates onto the ref itself (`libraryDb.ts:744`) — writing a label
> there would **rename the operator's document**. The label therefore lives on the run-history record
> and in Agent Run's copy; in the Projects panel the entry appears as an ordinary saved version.
> Adding an optional local-only `label?: string` is a coherent follow-up but dead weight without the
> `ProjectDetail.tsx` render, which is out of scope (§5.6). **Say this in the report.**

**Untracked documents.** Binding: on `document-not-in-library` the notice names the remedy in words
("Add this document to a Library project to get a restore point") and does nothing else. *Suggested,
only if it costs under 0.5 kB gzip and needs no file outside §4:* a disclosure listing existing
projects that calls the shipped `addCurrentDocument` helper (`src/ui/projects/addCurrentDocument.ts:57-77`,
which records the linkage at `:77`). **A project picker is not worth a byte of install-precache** — if
it will not fit in the already-lazy history chunk, ship the words and report it.

### 3.7 The trigger, and the handoff AX19 may take later

The component reads `useAgentRunCore()` (post-AX2) and fires **once per run id**, on the first render
in which `stage === 'requesting'` and `runIdRef.current` differs from the last id it minted for. That
is the observable form of "the operator consented and the run is now going": after the press, before
any proposal exists, therefore before any preview can have altered the document. It also skips
continuations, which reuse the run id (`AgentRunWorkspace.tsx:2927`) and must not burn a second slot.

Two safety properties to state in the report: the capture reads **committed** pixels through the
compositor's layer/mask readbacks (`useDocumentIO.ts:2718-2726`) under `assertCaptureStillMatches`,
so a document that moves mid-capture throws rather than storing mislabelled bytes (the `PLAN.md:7142`
hazard IMP61C D5.2 names); and the mint touches no agent-run snapshot space, because there is none —
it writes only `gimpshop-library-tiles` through the existing library API.

**Handoff to AX19 (optional, not required for this lane to land).** If AX19 prefers the mint on the
press itself, the patch is two edits and this lane's modules support both callers unchanged: inside
`run` (`AgentRunWorkspace.tsx:2885`), after `historyPersistRef.current = {...}` (`:3101-3104`) and
under `if (!continuingRun)`, call `void mintAgentRunRestorePointV1({...}).then(setRestorePoint)`; and
at the history append (`:7207-7215`) add `...(restorePoint ? { restorePoint } : {})` beside the
existing `rewind` spread. **Do not make this lane depend on that patch landing.**

---

## 4. Scope — file ownership

An implementer lane may create or edit **only** these:

- `src/lib/automation/agent/agentRunRestorePoint.ts` *(new)*
- `src/lib/automation/agent/agentRunRestorePoint.test.ts` *(new)*
- `src/lib/automation/agent/agentRunHistoryStore.ts`
- `src/lib/automation/agent/agentRunHistoryStore.test.ts`
- `src/ui/automation/runWorkspace/agentRunRestorePointMint.ts` *(new)*
- `src/ui/automation/runWorkspace/agentRunRestorePointMint.test.ts` *(new)*
- `src/ui/automation/runWorkspace/AgentRunRestorePoint.tsx` *(new)*
- `src/ui/automation/runWorkspace/AgentRunRestorePoint.test.tsx` *(new)*
- `src/ui/automation/runWorkspace/AgentRunHistoryRegion.tsx`
- `src/ui/automation/AgentRunHistoryPanel.tsx`
- `src/ui/automation/AgentRunHistoryPanel.test.tsx`
- `src/state/libraryStore.ts`
- `src/state/libraryStore.test.ts`
- `docs/manual/agent-run.md`
- `CHANGELOG.md` *(`[Unreleased]`)*
- `.codex/ax21-library-restore-point.md` *(deviation blockquotes only)*

**Conditional, only if AX2 landed a co-located membership declaration for the history region:** that
one file (expected `runWorkspace/AgentRunHistoryRegion.membership.test.ts`), to declare
`'<AgentRunRestorePoint'` as a history-region mount. If AX2 instead left
`AgentRunWorkspace.regions.test.ts` as the single matrix, **do not edit it** — an undeclared mount is
not red there (`:83-103` only iterates declared needles) — and report the gap.

Everything else is out of bounds, explicitly including `PLAN.md`, `AgentRunWorkspace.tsx`, all three
prop-drilled regions, `AgentRunDecisionRegion.tsx`, `agentRunRollback.ts`, `RunRollbackControl.tsx`,
`RunCheckpointList.tsx`, `src/lib/library/*`, `src/ui/canvas/**`, `src/ui/projects/**`, and
`scripts/*`. If you believe one must change, stop and say so in the report.

## 5. Out of scope — with reasons

1. **Byte-exact, same-document, in-place restore.** That is IMP61C Half B and it stays Half B: it
   needs a Canvas-owned capture/atomic-restore port, a durable lineage witness surviving recovery's
   identity remap, per-layer copy-on-write with GC, and counter-snapshot downgrade protection
   (`PLAN.md:10063-10072`). Nothing here approaches or claims it, and **no copy in this lane may use
   "restore", "revert" or "undo" for the reopen action** (§3.6).
2. **ADR 0047, or any ADR** (§2). 0047 stays reserved for the snapshot consent downgrade that has not
   shipped; taking it would falsely imply that surface exists.
3. **Raising `MAX_DOCUMENT_VERSIONS`** (`libraryDb.ts:74`). §3.4 — a Library product decision with
   512 MiB aggregate-storage consequences.
4. **Any new provider tool declaration.** North star §3.2: 18 of 20 in use, Frontier M6 owns the
   raise. Nothing here is provider-reachable.
5. **Editing `AGENT_RUN_ROLLBACK_REFUSAL_COPY` or the rewind-refusal render.** The offer is a sibling
   line in a file this lane owns; `AgentRunWorkspace.rewind.test.tsx:596-605` pins the existing string
   and stays green untouched.
6. **Labelling versions in the Projects panel** (`ProjectDetail.tsx`). §3.6's blockquote — a schema
   field with no renderer is dead weight, and the renderer is a hub file AX18 may be in.
7. **Automatic flattened downgrade.** `projectDocuments.ts:305-307` requires the UI to ask; a
   silently flattened restore point loses the layer stack — the overstatement this lane refuses.
8. **A cross-run or project-wide restore-point browser.** One row, one offer; a gallery is AX18's
   review-inbox shape.
9. **Deleting a restore point on demand.** Existing lifecycles already bound it: the row is
   LRU-evicted at 50 (`MAX_AGENT_RUN_HISTORY_ENTRIES`), the tile by `MAX_DOCUMENT_VERSIONS` and the
   aggregate cap. A bespoke deleter multiplies the GC paths this lane must prove.
10. **Touching `PLAN.md:10063-10074` to record Half B as partly answered.** It is not — this is a
    different, weaker guarantee. Put the correction in your report; the orchestrator owns `PLAN.md`.

## 6. Acceptance criteria

1. `AgentRunRestorePointV1` round-trips through `parseAgentRunRestorePointV1`, and each of
   `version`, the three ids, `capturedAt`, `revisionAtCapture`, `fidelity` has at least one rejecting
   case. *Check:* `npx vitest run src/lib/automation/agent/agentRunRestorePoint.test.ts`.
2. A history row written **before** this lane (seven or eight own names, no `restorePoint`) decodes
   unchanged, and `AGENT_RUN_HISTORY_DB_VERSION` is still `1`. *Check:*
   `grep -n "AGENT_RUN_HISTORY_DB_VERSION = " src/lib/automation/agent/agentRunHistoryStore.ts`
   returns `1`; a legacy-row decode test exists and passes.
3. A row carrying an **unparseable** `restorePoint` reads as corrupt (counted by `list()`), not
   repaired by dropping the field. *Check:* the assertion exists and is named in the report; it
   mirrors the `rewind`/`outcome` rule at `:388-399`.
4. `pushDocumentVersion` returns `ProjectMutationResult`, and the mint records a restore point
   **only** on `{ status: 'changed' }`. *Check:* `npm run typecheck` is zero-error with
   `ProjectPanel.tsx` untouched; a mint test asserts `library-write-refused` on a no-op result.
5. The mint refuses with `version-slots-full` when `versions.length === MAX_DOCUMENT_VERSIONS`, and
   **`pushDocumentVersion` is not called** in that case. *Check:* the test asserts the spy has zero
   calls, not merely that the result is a refusal.
6. The mint refuses with `snapshot-capacity-unavailable` for every `assessProjectSnapshotCapacity`
   decision other than `'save-requested'`, and never calls `capture` in those cases — including
   `'offer-flattened'`. *Check:* three parameterised cases; capture spy has zero calls.
7. Every refusal leaves the run untouched and renders a visible `role="status"` notice naming the
   coded reason. *Check:* `AgentRunRestorePoint.test.tsx` asserts the rendered text per code, and the
   refusal vocabulary is exhaustive by `Record` type over the union (no fallback branch).
8. `AgentRunHistoryPanel` renders **"Reopen pre-run version"** on a row with `restorePoint`, renders
   nothing on a row without one, and its adjacent copy contains all three limits of §3.6 (new tab /
   does not change the current document / later edits not included). *Check:* the assertions exist
   verbatim; `grep -n "Restore\b\|Revert\b\|Undo\b" src/ui/automation/AgentRunHistoryPanel.tsx`
   shows no new occurrence attached to this control.
9. An unresolvable tile shows the offer as unavailable with the reason from
   `OpenLibrarySnapshotResult`, and never opens a tab. *Check:* the test asserts the reason string and
   a zero-call `openLibrarySnapshotInTab` spy.
10. The mint fires **once** per run id and not at all for a continuation. *Check:* a test drives
    `stage` `awaiting-consent → requesting → executing → requesting` under one run id and asserts one
    call; changing the id produces a second.
11. `AgentRunWorkspace.regions.test.ts` is green and unedited, and no new file under `runWorkspace/`
    contains `<AgentRunRegion` or any `REGION_MEMBERSHIP` needle. *Check:*
    `grep -rn "<AgentRunRegion\b" src/ui/automation/runWorkspace src/ui/automation/AgentRunWorkspace.tsx | wc -l`
    is `3`.
12. Bundle: `npm run build` then `npx vite-node scripts/check-bundle-budget.ts`, before the first
    edit and after the last, all five numbers quoted from the gate's own output. Agent on-demand
    growth **≤ 2 kB gzip**; install-precache and boot growth **0.00 kB**. *Check:* the quoted
    before/after lines in the report. Over 2 kB ⇒ stop and escalate (AX3 byte contract §3.5.2), never
    raise a fence.
13. `docs/manual/agent-run.md` documents the restore point beside the existing
    `:1098-1100` rewind-refusal entry, in the same voice, stating the three limits. *Check:*
    `npm run docs:check`.
14. Gate sweep green: `npm run lint` (0 errors, **≤ 33 warnings**), `npm run typecheck`,
    `npm run build`, `npx vitest run --no-file-parallelism`, the bundle gate, `npm run docs:check`,
    `npm run automation:check`, `npm run automation:artifacts:check`, `npm run agent:parity:check`,
    `npm run ui:contract:check`, `npm run test:e2e:agent-run`. Baseline **871 files / ~11,158 tests /
    1 skip**. **Never run `test:e2e:agent-run:live` — it is billed.**

## 7. Verification

Produce the mutation script and execute it: for each, the exact edit, the exact expected red, then
restore **byte-identically** and record the file's `sha256` before and after.

- **M1 — the slot guard.** In `agentRunRestorePointMint.ts`, delete the
  `versions.length >= MAX_DOCUMENT_VERSIONS` refusal. **Expected red:** criterion 5's test, on the
  zero-call assertion for `pushDocumentVersion`. If only the result assertion goes red and the
  call-count one does not, the test is too weak — strengthen it, then re-mutate.
- **M2 — the write-result guard.** Change step 6 to record the point regardless of
  `ProjectMutationResult`. **Expected red:** criterion 4's `library-write-refused` case.
- **M3 — the flattened downgrade.** Change step 4 to fall back to `'flattened'` on
  `'offer-flattened'`. **Expected red:** criterion 6's `offer-flattened` case (capture must not be
  called at all). This proves the no-silent-downgrade rule is enforced, not merely intended.
- **M4 — the codec's corrupt-row rule.** In `agentRunHistoryStore.ts`, change the `restorePoint`
  branch to drop an unparseable field instead of returning `null`. **Expected red:** criterion 3.
- **M5 — the once-per-run trigger.** Remove the last-minted-run-id comparison in
  `AgentRunRestorePoint.tsx`. **Expected red:** criterion 10's single-call assertion.
- **M6 — the honest copy.** Delete the "new document tab" sentence from the offer. **Expected red:**
  criterion 8. A copy assertion that never goes red is decoration; if this one does not, the test is
  matching too loosely.
- **M7 — the unavailable-tile branch.** Make the offer call `openLibrarySnapshotInTab` even when the
  header does not resolve. **Expected red:** criterion 9's zero-call spy.
- **M8 — legacy decode.** Add `restorePoint` to the `required` list in `readExactDataRecord`.
  **Expected red:** criterion 2's legacy-row test **and** a broad swathe of
  `agentRunHistoryStore.test.ts`. A single narrow red here means the legacy pin is not doing its job.

**What this proof does NOT establish — restate every line in your report:**

- **It does not restore anything in place.** It proves a *new tab* can be opened from stored pre-run
  bytes; document identity, layer identity, and post-snapshot edits are not preserved, by
  construction (`useDocumentIO.ts:2779`).
- **It does not close IMP61C Half B**, weaken its requirements, or make the in-page rewind durable.
  The `checkpoint-ledger-foreign-session` refusal is unchanged and still correct.
- **It does not prove the capture completes before the first mutation.** The mint is asynchronous by
  design (§3.5); it proves only that the run is never blocked or failed by it, and that a mislabelled
  capture throws rather than storing wrong bytes.
- **It does not prove real GPU readback cost.** Unit tests use fakes; the only cost evidence is one
  browser measurement, on one document, on one machine.
- **It does not prove the tile survives.** `MAX_DOCUMENT_VERSIONS`, the 512 MiB aggregate cap, tile
  integrity reconciliation, and the user's own Library edits can all remove it. The offer is
  best-effort with a coded reason; criterion 9 proves only that the failure is legible.
- **It says nothing about the `shipped` / `live` / `agentic` Playwright configs**, not run here, and
  nothing about whether operators feel safer — no telemetry exists and none is in scope.

## 8. Risks / known failure modes

1. **The mint writes to the operator's Library without a dedicated confirmation.** In charter (§2) —
   operator's own press, non-destructive by construction (§3.4) — but it *is* a visible change in the
   Projects panel, an unexplained extra saved version (§3.6's blockquote). If the orchestrator judges
   this needs an owner decision, escalate; do not resolve it by minting an ADR unilaterally.
2. **`AgentRunHistoryPanel.tsx` contention with AX18.** AX18 is a hub surface, so the risk is judged
   low but real. If AX18's brief claims this file, **stop and ask**; do not merge two designs into it.
3. **AX2's context field set differs from `ax2-region-seam.md:353-366`.** The trigger needs `stage`
   and `runIdRef`, both v1 members. If either is absent, record the deviation and fall back to the
   §3.7 handoff rather than adding an eleventh context field — that is explicitly a workspace-lane
   change (`ax2-region-seam.md:346-349`).
4. **The REGION_MEMBERSHIP quote trap.** A comment in a new `runWorkspace/*.tsx` quoting
   `'<RunHistoryDisclosure'` or any other needle turns `AgentRunWorkspace.regions.test.ts` red on a
   correct app (`:100-102`). Criterion 11 is the check; run it before you commit.
5. **The head-swap surprise.** After the mint the ref's HEAD is the pre-run state (§1B); a later
   **Save Version** archives it into `versions[]`. The pointer still resolves because it is a
   `tileDocumentId`, not a slot index — prove that with a test rather than trusting the argument.
6. **Fidelity confusion.** `saveProjectDocumentSnapshotDetailed` throws on an incomplete editable
   capture (`projectDocuments.ts:455-457`) and `captureLibrarySnapshot` re-asserts the returned
   fidelity (`useDocumentIO.ts:2739-2742`). Store what came back, never what was requested.
7. **Copy drift.** Every reviewer's instinct is to shorten "Reopen pre-run version" to "Restore".
   §5.1 forbids it, M6 guards it; say in the commit message why the long form stays.
8. **Byte creep.** The always-mounted half is charged to `agent-lazy` against 19.6 kB program-wide.
   Past 2 kB the fix order is fixed (AX3 §3.5.7): behind first use, delete duplication, escalate with
   the measurement. **Never raise the number.**

## 9. Report

Return, in this order: (1) the diff summary per file; (2) the before/after bundle numbers quoted
verbatim from the gate, with the per-axis delta; (3) the wall-clock capture measurement from the
browser exercise and the document it was taken on; (4) the eight mutation results with the quoted
failing assertion text for each, plus the sha256 before/after restore; (5) every deviation you
recorded as a dated blockquote in this file, including whether `createId`'s non-crypto fallback fits
the id regex; (6) every non-claim from §7 restated in your own words; (7) whether the §3.6 *suggested*
"Add to Library" disclosure shipped or was declined on budget, with the measurement; (8) whether the
§4 conditional membership file existed, and if not, the gap you are reporting; (9) the exact
`PLAN.md` paragraph the orchestrator should apply, using the
`## Agent-experience AX21 — <title> (<date>) <emoji>` heading form, and explicitly stating that this
does **not** close IMP61C Half B; and (10) the §3.7 handoff patch as landed or as offered, so AX19
can take it without re-deriving it. Do not claim any suite is green that you did not run.

---

## Implementation deviations (2026-08-27)

> **DEVIATION (implementation, 2026-08-27): §3.7's trigger cannot read `useAgentRunCore()` from the
> history region — the provider does not reach it.** `AgentRunCoreContext.Provider` scopes to the
> gemini region stack only (`AgentRunWorkspace.tsx:7813` opens it, `:7996` closes it) and
> `<AgentRunHistoryRegion>` mounts at `:8002`, outside it and in every workspace mode — so
> `useAgentRunCore()` there throws its missing-provider error rather than returning `stage`. Both
> §3.7 fields exist on the context (`agentRunCoreContext.ts:34-45`); it is the mount that is outside.
> Per §8 risk 3's own instruction, the lane fell back to the handoff rather than adding a context
> field or moving the region: `AgentRunHistoryRegion` gained three OPTIONAL props (`stage`,
> `runIdRef`, `captureLibrarySnapshot`) forwarded to `<AgentRunRestorePoint>`, exactly the pattern
> the workspace already uses for `<AgentRunAuxiliaryRegions stage={stage} …>` at `:8016-8030`
> (also outside the provider). The anti-redrill guard is not implicated: it pins the three
> intake/stream/decision region files and the workspace slice between the intake and receipt
> mounts (`AgentRunWorkspace.regions.test.ts:88-127`), and this mount is after both. **Until AX19
> passes the three attributes at the `:8002` mount, the trigger renders nothing and mints
> nothing** — the handoff patch is in the lane report. Consequence for §3.2: `setRestorePoint` is
> not merely the resumed-key repair path, it is the ONLY durable write path this lane can reach
> (the append spread at `:7207-7215` is workspace-owned), so the trigger component persists the
> held point onto the appended row at the run's terminal stage with a bounded missing-row retry.

> **DEVIATION (implementation, 2026-08-27): §3.3's suggested type names collide with the
> region-membership needle.** `Promise<AgentRunRestorePointMintResultV1>` contains the substring
> `<AgentRunRestorePoint`, and the AX2 scanner walks `.ts` as well as `.tsx` under `runWorkspace/`
> (`src/test/agentRunRegionMembership.ts:28-38`, the IMP61D note), comparing needles over
> comment-blanked CODE — a TypeScript generic position matches just like JSX. The suggested names
> made `agentRunRestorePointMint.ts` a phantom production owner of the mount and turned
> `AgentRunHistoryRegion.membership.test.ts` red on a correct app. Renamed to
> `MintedAgentRunRestorePointResultV1` / `MintAgentRunRestorePointDepsV1` (the function keeps its
> specced name `mintAgentRunRestorePointV1`, which has no `<` before it). Also per §3.1 (which
> wins over the §3.3 sketch): the refusal union and its operator copy live in the lib module
> `agentRunRestorePoint.ts`, and the mint module imports them.

> **DEVIATION (implementation, 2026-08-27): line drift re-derived (fifth shift, as §5 of the lane
> brief warned).** `const continuingRun = runIdRef.current !== null` is at
> `AgentRunWorkspace.tsx:2966` (spec: `:2927`); the run-history append effect is `:7077-7150` with
> the conditional rewind spread at `:7131`; `historyPersistRef` is minted at `:3140-3143` with
> `runKey: runIdRef.current`, which confirms the history row id IS the run id the trigger holds.
> `createId`'s non-crypto fallback (`src/model/Layer.ts:1100-1105`) emits
> `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}` — lowercase base36
> and hyphens with an alphanumeric head — which the §3.1 id grammar admits; no widening was needed.
> One addition beyond the sketch: a hydrated-checkpoint resume mints a NEW run id
> (`AgentRunWorkspace.tsx:3051-3053`), so a resumed run's restore point captures the document as it
> stands at the RESUME press — before that run identity's own edits, but after any pre-reload
> portion's kept edits. The §7 non-claims restate this.

> **DEVIATION (implementation, 2026-08-27): the §4 conditional membership file EXISTS.** AX2 landed
> `runWorkspace/AgentRunHistoryRegion.membership.test.ts`; this lane edited that one file to declare
> `'<AgentRunRestorePoint'` as a history-region mount beside the existing disclosure needle.
> `AgentRunWorkspace.regions.test.ts` is green and unedited. Criterion 11's raw `grep … | wc -l`
> returns 7 in the post-AX2 tree because four occurrences sit in `AgentRunRegion.test.tsx`; the
> scanner's own production-source count — the thing the criterion pins — is exactly 3.
