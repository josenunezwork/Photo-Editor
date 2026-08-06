# IMP18 Lane D — checkpoint rewind (track T4, size M)

## READ FIRST
1. `AGENTS.md` — §Automation boundaries (`src/lib/automation` is UI-neutral; pure logic, thin
   renderers), §Copy conventions (binding for every new string), §Conventions (strict TS, no `any`).
2. `PLAN.md` — the IMP18 section. At the time this spec was written PLAN.md carried **no IMP18
   heading yet** (only backlog prose at ~6006–6125 naming IMP18 follow-ups); the orchestrator adds
   the round record. If it is absent in your worktree, `.codex/imp18-common.md` is the authority.
3. `.codex/imp18-common.md` — the round contract. Everything there binds this spec; where you
   think this file contradicts it, the common contract wins and you record the clash.
4. `.codex/imp15-a-run-rollback.md` — the lane that built the surface you are generalizing.
5. `.codex/imp17-c-undo-bytes.md` §D5 — the dropped `sourceRevisionFor` rider (see §1.6 below).

**Merge order.** Track T4 merges **after Lane E**, before T3 (F then C). You do not inherit any
Lane E code — rebase onto post-E `main` and keep going. Lanes C and F merge *after* you, and Lane C
edits `AgentRunWorkspace.tsx` too: keep every addition to that file self-contained and additive, do
not reformat, reorder, or re-wrap neighbouring code, and do not touch the plan-card region.

---

## 1. Why this lane exists

Today the harness offers exactly two granularities of "take it back", and the gap between them is
the whole run:

- **One step**: `agentMutationCheckpoint.ts` — "revert last agent change", an opaque in-memory
  capability whose proof is Document *and* `Command` object identity (`:5-17`, explicitly
  "deliberately not serializable").
- **The whole run**: `agentRunRollback.ts` — `planAgentRunRollbackV1` presses native Undo once per
  proven mutation, all-or-nothing.

Nothing lands in between, and the whole-run offer is fragile in a way that is not about safety:

1. **`planValidated` is all-or-nothing by construction** (`agentRunRollback.ts:279-339`). It derives
   `undoSteps = ledger.length` (`:315`, `:332`) and `toRevision = first.revisionBefore` (`:334`).
   There is no parameter for "stop earlier": a user who wants change 3 of 4 undone takes all four or
   none.
2. **The foreign-commands guard is the correct refusal for the wrong question.**
   `agentRunRollback.ts:322-325`, verified exactly as cited: anything committed after the run's last
   proven mutation would be eaten by a whole-run undo, so the plan refuses entirely. That refusal
   stays — but today one human edit after the run costs the user the offer for all four agent
   changes, with no partial escape.
3. **The offer dies when the panel closes.** `AgentRunWorkspace` is rendered by `AutomationPanel`
   (`src/ui/panels/AutomationPanel.tsx:1821-1824`) inside `Panel`, which unmounts its children when
   collapsed — `src/ui/primitives/Panel.tsx:28`, `{collapsed ? null : children}` — and the Automation
   panel **defaults to collapsed**, persisting that choice (`src/lib/panelDock.ts:121-127`,
   `raw === null ? true : …`). All rollback evidence lives in component memory
   (`AgentRunWorkspace.tsx:4595-4597`). One click on the panel header permanently destroys a rollback
   offer whose document and native History stack are completely intact. That is the measured
   motivation for persistence: not crash recovery, **panel collapse and workspace remount**.
4. **The module doc forbids all of it, in two places** — `agentRunRollback.ts:21-26` ("All rollback
   state lives in in-tab component memory only. Nothing here is persisted…") and `:27-30`
   ("Deliberately out of scope … partial rollback of only some of a run's mutations … rollback of a
   run loaded from history in a different session, and any persistence of rollback state"). The
   mission cited `:27-30`; **there are two doc claims, not one**, and both must be rewritten.

Bounds that make this tractable: `MAX_AGENT_MUTATIONS = 4` (`agentRunProtocol.ts:38`), so a run has
at most four proven mutations and at most **five** checkpoints (0…4). The persisted ledger is tiny.

### Re-verification notes (done before this spec was written — confirm again before you edit)

- **`regionTileHistory.ts` — confirmed untouched and untouchable here.** IMP17-C's tile-diff undo is
  imported by exactly three files (`CanvasView.tsx`, `hooks/useCanvasInteraction.ts`, its own test).
  It is canvas-gesture-scoped raster history with **no** agent path. Leave it alone; it is not a
  rewind mechanism and must not become one.
- **`agentRunHistoryStore.ts` norms confirmed**: local-only IndexedDB (`:1-28`), `goalText` retention
  documented as never-uploaded (`:9-19`), LRU cap 50 rows (`:54`), 64 KiB canonical bytes per row
  rejected-never-truncated (`:56`, `:72-77`), fail-closed `unavailable` results (`:20-27`).
  `decodeStoredEntry` (`:232-274`) calls `readExactDataRecord` with `required` only — and that helper
  already supports an `optional` list (`src/lib/automation/core/exactData.ts:30`, `:32`, `:36`).
  That is your backward-compatible seam.
- **A page reload cannot execute a rewind, and this spec does not pretend otherwise.** `Command` is
  `{ label, do, undo, dispose? }` — closures over GPU resources (`src/state/history.ts:1-14`), never
  serialized; `sessionRecovery.ts` stores tiles and document metadata and **no history stacks**.
  After a reload the undo stack is empty, so there is nothing to press. The mission phrase
  "reload-surviving" is therefore scoped honestly to **surviving workspace unmount, panel collapse,
  and document-tab switches within one page session**, with a *coded refusal* after a real page
  reload. Say so in the report; do not build something that claims more.

### 1.6 IMP17-C §D5 (`sourceRevisionFor` monotone counter) — does it interact? **No.**

Read `.codex/imp17-c-undo-bytes.md:82-96`. The dropped rider is about `Compositor.sourceRevisions`, a
**per-GPU-resource** counter used by the autosave/crash-recovery path in `src/lib/sessionRecovery.ts`,
unsound because `createMask`, `deleteMaskResource`, `restoreResourceSnapshot`, and
`disposeLayerResource` break monotonicity. The rewind suffix proof reads none of it: it fences on
`Document.revision` (`src/model/Document.ts:20`, bumped whole-document at `:87`), the document id,
the publication epoch, and `agentRunDocumentGeneration` — all document-level and independent of
resource revisions. **Scope of interaction: zero. Do not absorb any part of that backlog item.**
Report it as a checked non-interaction, not an assumption.

---

## 2. Goal

Step-level rewind of a finished Interactive Agent Run: a user picks any checkpoint in the run's
proven mutation ledger and the harness presses native Undo exactly the right number of times, with
the same proof strength the whole-run rollback has today, and the offer survives the workspace being
unmounted and remounted within the page session.

**Escape hatch (binding).** Reach as much of this as the code honestly allows and *report what you
actually reached*. In particular: if the rehydrated-context proof cannot be made as strong as the
live-witnessed one, **ship the live path plus a coded refusal for the rehydrated path** rather than a
weaker proof, and say so. A rewind that is offered but not provable is worse than no rewind.

---

## 3. Constraints (numbered — each is something you could break without noticing)

1. **`AGENT_TOOL_NAMES` must not gain a rewind tool.** `agentRunRollback.test.ts:504-506` asserts no
   tool name matches `/rollback/i`; add the same assertion for `/rewind/i`. No proposal, recipe,
   procedure, provider response, or allowlist grant may reach the rewind port — human gesture only.
   Zero authority creep (imp18-common §Subsystem boundaries).
2. **The `human-gesture isolation` test is fail-closed and must be EXTENDED, never weakened**
   (`agentRunRollback.test.ts:473-517`). It holds a seven-path allowlist of files permitted to
   reference the rollback modules (`:487-495`) and asserts `executeRunRollback` occurs **exactly
   twice** in `AgentRunWorkspace.tsx` (`:513-515`). Your new modules will trip it. Add your new paths
   to the allowlist, add your new module names to the reference regex at `:497` (otherwise the
   invariant silently narrows to a subset of the surface), and if you rename the port, keep an exact
   occurrence count with the same meaning: **one wiring site, no second entry path**. Loosening the
   regex, deleting the count, or replacing `toBe(true)` with anything softer is forbidden.
3. **Two doc claims, both rewritten.** `agentRunRollback.ts:21-26` and `:27-30`. Spec-then-falsify
   applies to module docs: never leave one asserting a refusal the code no longer makes. The
   rewritten "deliberately out of scope" list must still name what genuinely stays out —
   cross-document rewind, rewind across a page reload, rewind of a run whose native commands have
   left History — and the persistence paragraph must state exactly what is persisted and what is not.
4. **Refusals stay a closed union.** Extend `AgentRunRollbackRefusalCodeV1` (`:39-50`) and its
   exhaustive copy record (`:53-77`); every added code gets copy in the same frozen map. No free-text
   reasons, no fallback branch, no `default:`.
5. **Nothing new goes into `AgentRunReceiptV1`** — receipt redaction is untouched (imp18-common): no
   checkpoint index, revision, ledger, or digest enters the receipt.
6. **No pixels, no goal text, no paths, no provider output, no `intent`/`expectation` in the
   persisted ledger.** Revision integers, bounded action ids, minted command ids, a document id, and
   a page-session id — nothing else. The row must survive
   `canonicalStableJson(entry, AGENT_RUN_HISTORY_ENTRY_CANONICAL_BUDGET)` (64 KiB / 4096 nodes /
   depth 16, `agentRunHistoryStore.ts:72-77`); at ≤4 checkpoints that is trivial, so any pressure on
   the budget means you are storing too much.
7. **Old history rows must still decode.** The new field is **optional** in `readExactDataRecord`'s
   sense; rows written before this lane decode unchanged and simply offer no rewind. Do not bump
   `AGENT_RUN_HISTORY_DB_VERSION` unless you genuinely need a new object store — and if you do, the
   upgrade stays additive and the `unavailable` fail-closed path still holds.
8. **The rehydrated fence may not fake object identity.** `RunRollbackWorkspaceContext.runDocument`
   is an **exact object reference** used as the generation authority
   (`runWorkspace/runRollback.ts:40-46`, `:163-167`) and cannot be serialized. A rehydrated context
   is *strictly weaker* than a witnessed one, must be marked as such in its type, and the planner
   must not treat the two as interchangeable.
9. **The persisted epoch number is meaningless after remount.** The epoch tracker is per-instance and
   starts at 0 by default (`agentProcedureDocumentEpochV2.ts:41`, `:45`), so a fresh mount restarts
   the count. Do **not** persist an epoch and compare it to a fresh tracker's — that yields both
   false matches and false mismatches. Re-anchor at rehydration; let generation equality carry the
   ABA proof (§4.3).
10. **Page-session isolation is mandatory.** `agentRunDocumentGeneration`'s publication map is
    module-level (`src/app/agentRunDocumentWitness.ts:10-23`) and restarts at `0` after a reload,
    while `sessionRecovery` restores a document with the **same id and revision**. A persisted
    generation of `0` would therefore match a fresh generation `0`. Today only the depth check would
    refuse — one line of defence against undoing the wrong commands. Fence the persisted ledger with
    a per-page-session id and refuse a foreign session outright, *before* any other check.
11. **The execution-owner guard stays.** `AgentRunWorkspace.tsx:4641-4645` refuses while a controller
    or execution owner is active; the re-plan at press time (`:4646-4677`) is the authority and the
    rendered plan is display state only. Both survive verbatim for every index, including 0.
12. **Every rewind is two human presses.** `RunRollbackControl.tsx:36-38`, `:145-176` — a reveal,
    then a confirmation naming exactly what will happen. No timers, no auto-confirm, no retry of an
    unverified outcome (`:70-84`), and the confirmation is withdrawn if the plan flips to unavailable
    while open (`:52-54`). Keep all four behaviours in the checkpoint list.
13. **`agentMutationCheckpoint.ts` is a different thing with the same word** — the one-step "revert
    last agent change" capability. Do not extend, rename, or re-point it, and pick names that do not
    read as if you had (`AgentRunRewind*` beats `AgentRunCheckpoint*` for your types).
14. **Copy conventions bind every new string** (AGENTS.md §Copy conventions): Unicode `…`, Title Case
    buttons, sentence-case helper text with no trailing period, curly quotes, toasts end with a
    period, bare `rounded` never `rounded-md`.
15. **No new npm dependencies, no new outbound content.** Nothing this lane adds may enter a provider
    request, companion POST, or any fetch.

---

## 4. Suggested design (*suggested* — deviate with justification, recorded as a dated
`> **DEVIATION (implementation, YYYY-MM-DD): …**` blockquote **in this spec file**)

### 4.1 Checkpoints are indices into the existing ledger

No new capture, no new snapshot, no new bytes. For a proven ledger `m[0…N-1]` (`N ≤ 4`), checkpoint
`i ∈ [0…N]` is "the document after the first `i` mutations":

- `i = 0` → the state before the run; `toRevision = m[0].revisionBefore`. **This is today's whole-run
  rollback**, and it must be the same code path — one planner, one port, one control.
- `i` in `1…N-1` → `toRevision = m[i-1].revisionAfter`, `undoSteps = N - i`.
- `i = N` → the current state; refuse with a distinct code rather than plan a zero-step no-op.

### 4.2 One planner, generalized by a suffix argument

Add `planAgentRunRewindV1(input, targetCheckpointIndex)` in `agentRunRollback.ts` and make
`planAgentRunRollbackV1(input)` its `index = 0` call (keep the old export so existing tests and the
isolation allowlist keep their meaning). Every check in `planValidated` (`:280-329`) runs unchanged —
whole-ledger contiguity, anchor equality, terminal stage, document identity, revision equality,
history depth, `foreign-commands-after-run`, epoch, generation. The **only** additions are:

- index bounds (`checkpoint-index-out-of-range`, `rewind-target-is-current`);
- the step count becomes `N - i` and `toRevision` becomes the checkpoint's revision;
- the depth check compares against `N - i` where it counts *presses*, while
  `commandsAboveFirstRunMutation` keeps comparing against `N - 1` (the run's own commands must all
  still be on the stack, and nothing foreign may sit above them). Get this split right — collapsing
  the two into one number is the most likely silent bug in this lane.

**Successive rewinds.** After a proven rewind to `i`, the effective ledger truncates to `m[0…i-1]`
and the persisted row is updated to match; a later rewind to `j < i` re-proves through the same
path. If the user presses native Redo afterwards the revision climbs back and the truncated ledger
refuses with `revision-mismatch` — fail closed, and correct.

### 4.3 The persisted checkpoint ledger

New pure module, e.g. `src/lib/automation/agent/agentRunRewindLedger.ts`: the codec plus the
rehydration proof. Suggested persisted shape, per run:

```
{ pageSessionId, documentId, generation, checkpoints: [{ actionId, revisionBefore, revisionAfter,
  undoCommandId }], undoDepthAfterFirstMutation, rewoundToIndex }
```

- **`pageSessionId`** — minted once per page session; copy the fail-closed nonce pattern at
  `src/lib/automation/procedure/agentProcedureRoleBindingV2.ts:56` (`crypto.randomUUID` with a
  `getRandomValues` fallback, `null` on failure → refuse to persist). A foreign session refuses with
  `checkpoint-ledger-foreign-session` **first**, before any identity arithmetic (constraint 10).
- **`generation`** — the value `agentRunDocumentGeneration(document)` returned at capture: the
  persistable stand-in for `runDocument` object identity. The map is module-level and survives
  unmount, and a *different* object with the same id gets a **new** generation
  (`agentRunDocumentWitness.ts:19-22` — ABA is deliberately a new publication), so equality at
  rehydration proves the live document is the exact object the run edited without storing an object.
  Calling it is a write; call it exactly once per rehydration.
- **`undoCommandId`** — mint, do not store labels. `agentRunDocumentWitness.ts:25-31` already has a
  module-private `commandId(command)` WeakMap minting `agent-history-<n>`; export it (additive) and
  record the id of the native command each proven mutation pushed. After a reload the WeakMap is
  empty, so no live command can match and the ledger refuses — exactly the fail-closed shape wanted.
  **Do not persist `command.label`**: labels are user-facing copy, and at least one call site
  interpolates a snapshot name into one (`AiTreatmentWorkspace.tsx:1407`).
- **No epoch** — re-anchor it at rehydration from the fresh tracker (constraint 9).

Rehydrated contexts carry an explicit `origin: 'witnessed' | 'rehydrated'` discriminator so planner
and reader can both see which proof they are standing on.

**Storage.** Extend `AgentRunHistoryEntryV1` with one **optional** `rewind` field, added to
`decodeStoredEntry`'s `optional` list and to `buildEntry`. That keeps the DB at version 1, keeps old
rows decodable, and reuses the byte bound, LRU cap, and `unavailable` path already documented there.
A separate object store is the fallback if the optional field fights the exact-record shape — take it
only with a recorded deviation, and keep the upgrade additive.

### 4.4 New refusal codes (closed set, with copy)

Suggested, and deliberately few: `checkpoint-index-out-of-range`, `rewind-target-is-current`,
`checkpoint-ledger-foreign-session`, `checkpoint-ledger-unproven` (rehydrated but the live document
is not the fenced publication). Each needs a sentence in `AGENT_RUN_ROLLBACK_REFUSAL_COPY` that says
what happened and what the user can do instead — match the existing voice at `:56-77`, which points
at History rather than dead-ending.

### 4.5 UI

- **`RunCheckpointList.tsx`** (new, `src/ui/automation/runWorkspace/`) — the ≤5 checkpoints
  newest-first with the revision each returns to and the presses it costs; the two-press confirmation
  from `RunRollbackControl` is reused per row, not reinvented; an unavailable plan renders its coded
  reason as a quiet line, never a disabled mystery button (`RunRollbackControl.tsx:121-129`).
- **Workspace region.** Render it beside the existing control at `AgentRunWorkspace.tsx:5817-5824`.
  **Lane D owns only that region**; Lane C owns the plan-card region and merges after you.
- **Run History offer.** `RunHistoryDisclosure` → `AgentRunHistoryPanel` is already rendered from the
  workspace (`AgentRunWorkspace.tsx:5847-5861`), so the panel renders an *offer* and calls back into
  the workspace's single execution port — it acquires no store access and no second execution path
  (constraint 2).
- **Status codes.** Keep `run-rolled-back` / `run-rollback-unverified` for index 0; add
  `run-rewound-to-checkpoint` / `run-rewind-unverified` for `i > 0`, appended at the end of the map in
  `runWorkspace/copy.ts` (existing rollback copy at `:229-233`) under an `// IMP18 lane D` banner —
  Lane C likely appends there too, so keep the edit append-shaped.

---

## 5. File ownership

**OWNED SURFACE (you may edit):**
- `src/lib/automation/agent/agentRunRollback.ts` + `.test.ts`
- `src/lib/automation/agent/agentRunRewindLedger.ts` (new) + `.test.ts`
- `src/lib/automation/agent/agentRunHistoryStore.ts` + `.test.ts` — the optional `rewind` field only
- `src/ui/automation/runWorkspace/runRollback.ts` + `.test.ts`
- `src/ui/automation/runWorkspace/RunRollbackControl.tsx` + `.test.tsx`
- `src/ui/automation/runWorkspace/RunCheckpointList.tsx` (new) + `.test.tsx`
- `src/ui/automation/runWorkspace/copy.ts` — appended status copy only
- `src/ui/automation/AgentRunWorkspace.tsx` — the rollback/checkpoint region only (~`:4586-4723`,
  `:5817-5824`) plus the imports those need
- `src/ui/automation/AgentRunHistoryPanel.tsx` — the rewind-offer row only
- `src/app/agentRunDocumentWitness.ts` — exporting the existing `commandId` helper; nothing else
- `docs/AUTOMATION.md` — **one** new self-contained subsection at the end of the local-run-history
  section (`### Bounded Local Agent Runs (V2 Surface)` / `#### Budget Meter, Latency, And Local Run
  History`, ~`:646`). Never rewrite neighbouring prose.

**NOT YOURS:** `agentRunProtocol.ts` (Lane C); the policy modules (Lane F); `editorCommands` and the
editor-command surface (Lane E); `agentCommandParityDecisions.ts` (Lane A alone — and since this lane
makes nothing agent-reachable you have **no parity-decision deltas**, which you say explicitly);
`src/ui/canvas/pixelOps/regionTileHistory.ts` and everything downstream (IMP17-C, canvas gestures);
`agentMutationCheckpoint.ts`; `PLAN.md` and `CHANGELOG.md` (orchestrator applies both at merge).

**Predicted-conflict files you touch** (imp18-common §Execution model): `AgentRunWorkspace.tsx` (with
Lane C — function-level split, neither reformats shared code) and `docs/AUTOMATION.md` (nearly every
lane — append-shaped only). You add no `package.json` script and no CI step, so you are outside the
A/B conflict. Coordinate nothing at build time.

---

## 6. Acceptance (this round's posture: verification is WAIVED)

Run **only** `npm run typecheck`. Nothing else: **no vitest, no Playwright, no `npm run build`, no
dev server, no `npm install`** — your worktree shares `node_modules` through an NTFS junction and
must never be written to. This lane changes no automation command surface (no new editor command, no
manifest input), so `npm run automation:manifest && npm run automation:agent-kit` is a provable
no-op — **do not run it**; report that you checked and why. If you discover you *did* change the
command surface, run both and say so.

**Unit tests to WRITE (they ship unrun and are labelled as such in your report):**

1. `agentRunRollback.test.ts` (extend) — suffix plans for every index `0…N`; index `0` produces
   byte-identical output to today's `planAgentRunRollbackV1`; index `N` and out-of-range each refuse
   with their own code; the `N-i` presses vs `N-1` foreign-command split; every new refusal code has
   copy; `/rewind/i` absent from `AGENT_TOOL_NAMES`; the `human-gesture isolation` allowlist and
   regex extended (not loosened) with the wiring-count assertion still exact.
2. `agentRunRewindLedger.test.ts` (new) — encode/decode round trip and determinism; a foreign
   `pageSessionId` refuses before any other check; a generation mismatch refuses; truncation after a
   proven rewind persists; the encoded ledger carries **no** goal text, pixels, paths, or provider
   output (assert the canonical JSON against an explicit key allowlist); the row stays inside
   `AGENT_RUN_HISTORY_ENTRY_CANONICAL_BUDGET`.
3. `agentRunHistoryStore.test.ts` (extend) — a row written **without** `rewind` still decodes; a row
   with it round-trips; an oversized row is still rejected, never truncated.
4. `runWorkspace/runRollback.test.ts` (extend) — witnessed vs rehydrated contexts stay
   distinguishable and the rehydrated one is never silently upgraded; epoch re-anchoring; generation
   equality standing in for object identity.
5. `runWorkspace/RunCheckpointList.test.tsx` (new) — renders ≤5 rows; two presses per rewind; no
   auto-confirm and no timer; an unavailable plan renders its coded reason; the open confirmation is
   withdrawn when the plan flips.

Manual checks only a human can make — list them for the owner, do not attempt them: collapse and
re-expand the Automation panel after a run and confirm the offer returns; reload the page and confirm
the offer refuses with a coded reason rather than disappearing silently or acting.

---

## 7. Report (imp18-common §Final report format, plus lane numbers)

1. Status per work item — shipped / deviated / dropped, with why.
2. DEVIATIONS summary, also recorded as dated blockquotes in **this file**.
3. Parity-decision deltas — expected to be **none**; say so explicitly rather than omitting it.
4. Proposed `CHANGELOG.md` `[Unreleased]` entry text (do not edit the file).
5. Files touched, flagging anything outside §5.
6. `npm run typecheck` result, and the unrun test files you wrote, labelled unrun.

Lane-specific numbers:

- Checkpoints offered per run (expected ≤5, from `MAX_AGENT_MUTATIONS = 4`).
- Refusal codes added, with the final size of `AgentRunRollbackRefusalCodeV1` (11 today).
- Persisted bytes for a worst-case 4-mutation row, against the 64 KiB entry cap.
- Whether index-0 rewind is provably the same code path as the old whole-run rollback.
- Which of the two `agentRunRollback.ts` doc claims (`:21-26`, `:27-30`) you rewrote, and the exact
  new "deliberately out of scope" list.
- The honest scope of "reload-surviving": what survives (unmount / collapse / tab switch) and what
  refuses (page reload), with the refusal code each produces.
- Confirmation that IMP17-C §D5 was read and does **not** interact with the suffix proof.

---

## DEVIATIONS

*(Implementer: record every falsified claim here as a dated blockquote before building the
alternative. Anchors in this spec were verified 2026-08-05 against the post-IMP17 tree; the owner's
full-suite run has not happened, so re-verify each one and note drift here first.)*

> **DEVIATION (implementation, 2026-08-05): §5 doc target moved — `docs/AUTOMATION.md` gained a
> section after this spec was written.** §5 sends the new subsection to the end of
> `#### Budget Meter, Latency, And Local Run History`, cited at `~:646`. Two things drifted.
> (a) That heading is now at `:704` (body `:704-709`) — Lane B's `#### Recorded Provider Cassettes`
> (`:563`) pushed it down 58 lines, so a blind append at `:646` would have landed inside
> `#### Consent, Request, And Recovery Boundary`. (b) Commit `69ea1f0` (2026-08-05, after this spec
> was written) added `#### Run Legibility, Reversal, And Reuse` (`:718-794`), whose
> `**Undo this entire run.**` paragraph (`:724-737`) is now the canonical user-facing description of
> the rollback offer. A rewind subsection belongs *there*, not in the run-history section. **Taken:**
> append the new `**Rewind to a checkpoint.**` paragraph at the end of
> `#### Run Legibility, Reversal, And Reuse` (before `### Local Review Additions And Bounded
> Handoffs`), and make one surgical sentence-level amendment to `**Undo this entire run.**` so it no
> longer reads as whole-run-only. Both edits stay append/insert-shaped, so the imp18-common
> append-only merge rule for `docs/AUTOMATION.md` still holds.

> **DEVIATION (implementation, 2026-08-05): constraint 3 undercounts the doc claims — there are
> THREE, not two.** Constraint 3 and §1.4 assert "there are two doc claims, not one"
> (`agentRunRollback.ts:21-26` and `:27-30`). Commit `69ea1f0` added a third:
> `docs/AUTOMATION.md:724-737` asserts the same three facts this lane changes ("returns the document
> to the revision it had before the run's first edit", the closed refusal list, "a human gesture
> only"). Verified absent at `6853b11`. **Taken:** all three prose homes are reconciled in this lane;
> the report names all three.

> **DEVIATION (implementation, 2026-08-05): §1.1 line anchors are off by one.**
> `agentRunRollback.ts:315` is `const mutationCount = ledger.length;` (correct), but `:332` is
> `status: 'available' as const,` — `undoSteps: mutationCount` is `:333` — and `:334` is
> `fromRevision: last.revisionAfter,` — `toRevision: first.revisionBefore,` is `:335`. The frozen
> return object spans `:331-338`. The *claim* (all-or-nothing by construction) is confirmed verbatim;
> only the anchors drifted. Recorded so nobody patches by line number.

> **DEVIATION (implementation, 2026-08-05): §READ FIRST item 2 is stale — PLAN.md now carries the
> IMP18 record.** The spec says "PLAN.md carried no IMP18 heading yet … `.codex/imp18-common.md` is
> the authority". `PLAN.md:6185` now holds `## IMP18 — Agent-harness parity round`, with this lane at
> `:6255-6262` and the merge train / verification posture at `:6207-6221`. It was read and it binds;
> it adds one gate the lane spec never names (`npm run ui:contract:check` runs after every merge), so
> this lane writes to `scripts/check-ui-contract.ts`'s four rules even though §6 asks only for
> typecheck.

> **DEVIATION (implementation, 2026-08-05): the persisted checkpoint carries `tool`, which
> constraint 6's enumeration omits.** Constraint 6 lists "revision integers, bounded action ids,
> minted command ids, a document id, and a page-session id — nothing else". A rehydrated rewind must
> reconstruct a real `AgentRunRollbackInputV1` so that rollback and rewind stay **one** planner
> (§4.2's binding requirement); `isValidLedgerEntry` (`agentRunRollback.ts:210-221`) requires
> `tool ∈ AGENT_TOOL_NAMES`, and inventing a placeholder would be exactly the "guess" the round
> forbids. `tool` is a member of a closed 16-entry identifier vocabulary
> (`agentRunProtocol.ts:91`), carries no user content, and — decisively — **the same history row
> already stores it**: `agentRunReceipt.ts:291` writes `tool` into every journal receipt inside
> `AgentRunHistoryEntryV1.receipt`. Persisting it in the rewind ledger therefore adds **zero** new
> information to the row. No goal text, pixels, paths, labels, provider output, `intent`, or
> `expectation` is persisted. Recorded rather than silently taken.

> **DEVIATION (implementation, 2026-08-05): unit tests were RUN, against imp18-common's
> "verification is waived" rule.** `.codex/imp18-common.md` and §6 forbid vitest. The orchestrator's
> lane brief for this run instead requires `npx vitest run <the test files you wrote>` green before
> the final commit. Running vitest on this lane's own files reads `node_modules` and never writes it,
> so the junction rule is intact. The later, more specific instruction was followed: the five test
> files below ship **run and green**, not unrun. No Playwright, no dev server, no build, no
> `npm install`.

> **DEVIATION (implementation, 2026-08-05): §4.2's "successive rewinds" is reached through the
> REHYDRATED path, not within one mounted workspace.** §4.2 says a proven rewind truncates the
> effective ledger "and the persisted row is updated to match; a later rewind to `j < i` re-proves
> through the same path". The persisted half shipped exactly as written (a new, narrowly scoped
> `AgentRunHistoryStore.setRewindLedger` writes the truncated ledger and nothing else). The in-memory
> half did **not**, and deliberately: the live ledger is derived from the run journal, which a rewind
> does not change, so truncating it in place would mean overriding the witnessed
> `lastMutationActionId` anchor — the exact guard that catches a bounded journal evicting entries.
> Faking that anchor to enable a second press is precisely the kind of quiet weakening the round
> forbids. **Taken:** after a proven rewind the run authority detaches exactly as the whole-run
> rollback already does, and the live plan then refuses with `revision-mismatch` — fail closed, and
> the behaviour the pre-lane code already had. The truncated ledger is persisted, so the *next*
> mount (panel collapse and re-expand, a tab switch) rehydrates it and offers the remaining, deeper
> checkpoints, re-proved through the same single planner. Successive rewinds therefore work; they
> just cost a remount rather than being available back-to-back in one mounted instance.

> **DEVIATION (implementation, 2026-08-05): §4.5's third bullet — the Run History rewind offer — was
> DROPPED, not deferred silently.** §4.5 suggests `AgentRunHistoryPanel` render an offer that calls
> back into the workspace's single port. It is not built, and `AgentRunHistoryPanel.tsx` is
> untouched. Reasons, in order: (1) the lane's measured motivation (§1.3) is panel collapse and
> workspace remount, and the workspace-side rehydration covers that completely — the offer returns on
> its own when the panel re-expands, with no second surface; (2) a history-panel offer means a second
> UI entry into the rollback port, which is exactly the surface the `human-gesture isolation` test
> exists to keep at one; (3) the history panel lists rows from *any* session, so most of its rows
> would render a coded refusal, which is noise rather than legibility. Nothing was lost from the
> user-visible goal; one suggested surface was not built. The allowlist consequently grew by four
> lane files plus the history store (which holds the codec's type and no execution port), not six.

> **DEVIATION (implementation, 2026-08-05): the new list renders at most THREE rows, not five.** §4.5
> says "the ≤5 checkpoints newest-first". Five checkpoints exist for a four-mutation run (`0…4`), but
> checkpoint `N` is where the document already is and refuses by construction, and checkpoint `0` is
> the whole run, already owned by `RunRollbackControl` directly above. Rendering `0` twice would be a
> duplicate control for one action. `RunCheckpointList` therefore renders the strictly partial
> checkpoints `1…N-1`, newest first — at most three rows — and `RunRollbackControl` keeps checkpoint
> `0`. Both are wired to the same single port. The control's render condition was widened from
> `hasRunReceipt` to `hasRunReceipt || rollbackContext !== null` so a rehydrated offer (which has no
> receipt in the remounted instance) does not lose checkpoint `0` entirely.

> **DEVIATION (implementation, 2026-08-05): `mutationCount` and `actionIds` in an available plan now
> describe the ledger SUFFIX the plan removes, not the whole run.** They were identical concepts
> before this lane (`undoSteps === mutationCount === ledger.length`), and at checkpoint `0` they
> still are, so the whole-run plan is byte-for-byte unchanged. At `i > 0` reporting the whole run
> would make the confirmation copy overstate what a press does ("press Undo 2 times to remove this
> run's 4 changes"). The plan type carries **no** checkpoint index: the caller holds the index it
> asked for and the port re-plans with that same index, so a reviewed plan can never execute at a
> different granularity — adding an index field would also have broken the byte-identity property.

> **DEVIATION (implementation, 2026-08-05): the spec's filename `RunCheckpointList.tsx` was kept
> knowingly, against the word-collision advice.** Constraint 13 warns that "checkpoint" is already
> `agentMutationCheckpoint.ts`, `checkpointStatus` state in `AgentRunWorkspace.tsx`, and
> `buildInteractiveRunCheckpointV1`. The file keeps §5's exact path so the orchestrator's merge train
> matches the owned-surface list byte-for-byte, but **every exported symbol, type, refusal code, and
> user-facing string uses "rewind"** (`AgentRunRewind*`, `planAgentRunRewindV1`,
> `agentRunRewindLedger.ts`, `run-rewound-to-checkpoint`). The only "checkpoint" survivors are the
> file name and the two refusal codes §4.4 named literally.

> **REVIEW REMEDIATION (adversarial review, 2026-08-05): four wiring defects in
> `AgentRunWorkspace.tsx`, one decode gap, one copy bug.** The lane's pure modules were sound; the
> workspace wiring was not, and the first implementer's manual check #3 reported a data-loss path as
> working. Corrected here, each with a test that fails before the change and passes after.
> (1) **BLOCKER — the live path deleted checkpoints instead of truncating to them.** The stored
> ledger was recorded only inside the rehydration effect, so on a witnessed, never-remounted run a
> proven partial rewind wrote `null` to the row and destroyed the checkpoints that were still
> provably undoable; `truncateAgentRunRewindLedgerV1` was unreachable from the primary path. The row
> id and the ledger it holds are now ONE ref (`rewindRowRef`), populated by both the persist effect
> and the rehydration effect, so they can never disagree.
> (2) **MAJOR — a refused rehydration rendered nothing.** `checkpoint-ledger-foreign-session` and
> `checkpoint-ledger-unproven` had copy no code path could display, and the offer vanished silently —
> the outcome §2's escape hatch and the new `docs/AUTOMATION.md` prose both promised not to ship. The
> coded reason is now held in state and rendered as a quiet line.
> (3) **MAJOR — the hardcoded `stage: "stopped"` override for rehydrated contexts defeated the
> `run-not-terminal` gate**, leaving a stale offer pressable across the start of a NEW run whose
> authority pressing it would then detach with no stage, status, or timeline change. The translation
> moved into `buildRunRollbackPlanInput` as `runRollbackPlanStage`: a rehydrated offer reads an
> **idle** workspace as terminal and every other stage passes through unchanged, so both call sites
> get it and neither can forget it.
> (4) **MAJOR — one run's ledger could be persisted onto another run's row.** `rewindPersistRef` had
> no reset at run start or on clear. It now carries its run key with it and the persist effect drops
> a capture whose key is not this run's, so no reset site can be forgotten.
> (5) **MINOR — `rewoundToIndex` bounded nothing.** A truncated ledger holds exactly the checkpoints
> that remain, so the decoder now requires `rewoundToIndex === checkpoints.length`; a row claiming a
> rewind to 2 while offering four checkpoints refuses instead of being offered as a full four-step
> rewind. The dead `looksLikeAgentRunRewindLedgerV1` export was removed — its doc comment named the
> history store as its consumer, which calls `parseAgentRunRewindLedgerV1` directly — and its two
> assertions were preserved verbatim against `parseAgentRunRewindLedgerV1`.
> (6) **MINOR — the confirmation pluralized the run's total against the removal count** ("the last 1
> of this run's change"). The noun now agrees with `index + plan.mutationCount`, the run's own total.
> **Declined:** `MAX_AGENT_RUN_REWIND_CHECKPOINTS` stays exported and consumed only by its own test.
> It is a documented public bound (`MAX_AGENT_MUTATIONS + 1`) whose test pins the arithmetic; wiring
> a synthetic consumer to make it "load-bearing" would add a redundant clamp the planner already
> enforces.
