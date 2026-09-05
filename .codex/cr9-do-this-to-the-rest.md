# cr9-do-this-to-the-rest — One Kept Look, Safely Across the Set

After a person keeps one keyless look on a canary photo, GIMPshop Web should be able to say one
plain thing — **Do this to the other N** — show an approximate rehearsal across the exact local
project scope, and finish into editable Library heads that can each be put back the next morning.
The magic is not bulk application by itself; it is a counted, session-only handoff with a durable
road back before every target, no download detour, no provider turn, no hidden partial recipe, and
an unsure-first review in the Cull lightbox the person already knows.

## Binding lane rules

1. **READ FIRST**, in this order: `AGENTS.md` (§ Directory layout, § Session hygiene, § Guardrails),
   `PLAN.md` § Open work, `docs/agents/spec-authoring.md` in full,
   `.codex/north-star-canvas-reply.md` in full, this spec in full, then the landed sibling specs
   `.codex/cr1-canvas-reply.md`, `.codex/cr4-undo-is-the-consent.md`, and
   `.codex/cr8-the-critics-speak.md`. Then read `docs/agents/bundle-audit.md` §5,
   `docs/agents/e2e-discipline.md`, ADR 0008, ADR 0010, ADR 0028, ADR 0030, ADR 0036, ADR 0058,
   ADR 0060, ADR 0066, and `.codex/ax33-touch-review.md` §3.5. Source and accepted ADRs win over
   this spec. Stop on an unanticipated conflict and record it.
2. **Do not edit `PLAN.md` or `.codex/README.md`.** The orchestrator owns both. Hand back the
   paste-ready paragraph and README row required by §13.
3. **Ownership is absolute.** Create or edit only the files in §8's positive list, under the phase
   owner named there. Do not opportunistically clean nearby Jobs, Library, Agent Run, Cull, or
   bundle code. A needed file outside that list is a reported blocker, not implied permission.
4. **Spec-then-falsify.** Every path, line, API, count, sibling shape, and bundle expectation here
   is a hypothesis re-read on `cr9-plan` at `1d0926f35fba7e72a741b933efe586dbd60437d0` on
   2026-09-03, then re-verified against `main` during the 2026-09-03 spec review (every
   `> **REVISION (review, 2026-09-03): …**` note below records a claim that changed). Sibling-spec
   line numbers are the most volatile citations here: all nine CR specs were under revision the same
   day, so this spec cites siblings by section, never by line. When a hypothesis dies after rebase,
   add this exact form in §1 before changing design:

   > **DEVIATION (implementation, YYYY-MM-DD): Assumed … at `file:line`; source now does … at
   > `file:line`; built/refused … instead because ….**

5. **Never weaken a fail-closed guard or delete an `eslint-disable` to make a gate pass.** The
   Library cap, target/currentness checks, metadata-only Jobs decoder, recipe-ingestion refusals,
   touch-consent source guard, and provider-seat tests finish stricter or byte-identical.
6. **Never call `pushProjectDocumentVersion` from the CR9 sink, executor, controller, or UI.** It
   evicts at the cap. The only CR9 preparation route is the awaited, target-explicit arm added to
   the AX21 wrapper in `agentRunRestorePointMint.ts`, dependency-injected into UI-neutral Jobs code.

   > **REVISION (review, 2026-09-03): CR4 owns the capacity-safe Library primitive; CR9 owns only
   > the caller arm.** `pushProjectDocumentVersionIfCapacityV1` in `src/lib/library/libraryDb.ts` is
   > CR4's (`.codex/cr4-undo-is-the-consent.md` §3.3 *Half A — awaited restore admission*;
   > north-star §11 item 10). CR9 adds **no second primitive**: Phase A extends
   > CR4's landed operation with the head-preserving append and expected-head CAS it lacks, and adds
   > the awaited target-explicit caller arm beside `mintAgentRunRestorePointV1`. If CR4's landed
   > semantics cannot carry the head-preserving append, that is an orchestrator stop, not a parallel
   > primitive. See §1L.
7. **No public recipe authors the sink.** `library-version` is an internal terminal output step in
   the CR9 executable snapshot. It remains absent from provider schemas, imported/custom recipes,
   Agent tools, procedures, and the normal `AutomationRecipeStep` union. A new ingestion path that
   accepts it is a stop condition.
8. **Rebase and merge order.** CR1 owns the proposal-to-derived-document seam; CR4 owns the canary
   Keep/chip posture **and the capacity-safe Library primitive**; CR8 owns the critic receipt, its
   decoder, and every shared Jobs file. Rebase each phase on the landed siblings and preserve their
   tests.

   > **REVISION (review, 2026-09-03): CR9 is four train slots against three different
   > prerequisites, not one.** North-star §11 item 10
   > places CR9 as `cr9 A (after cr4) / C (after cr1) / B (after A+C) / D (after cr8)`. Restated as
   > this lane's contract: **Phase A after CR4** (it extends CR4's `libraryDb.ts` primitive and its
   > `agentRunRestorePointMint.ts` deps); **Phase C after CR1** (it adapts CR1's landed derivation);
   > **Phase B after A and C**; **Phase D after CR8**. CR8 lands before CR9 on *every* shared Jobs
   > file (`jobs/types.ts`, `jobs/database.ts`, `jobs/coordinator.ts`, `jobs/projectBatchExecutor.ts`,
   > `recipe/runtime.ts`, `automationJobsViewModel.ts`, `AutomationJobsDialog.tsx` —
   > `.codex/cr8-the-critics-speak.md` §8.2, *Jobs contract/execution/persistence*), so every CR9
   > Jobs edit appends to CR8's landed shapes; Phase A rebases onto them even though its own
   > dependency is CR4.

   > **REVISION (review, 2026-09-03): the four phases ship as one stack; no phase lands on `main`
   > alone.** Merge the phases in commit order **A → C → B → D**, each commit green, then rebase the
   > complete CR9 stack on post-CR8 `main`, run the one serial integration gate, and merge CR9 last.
   > This is the answer to the eager-byte hazard in §6: `libraryDb.ts`, `projectDocuments.ts`, and
   > `libraryStore.ts` are reachable from the eager entry chunk, so Phase A's reservation/CAS bytes
   > would be dormant eager code if A shipped without its Phase B consumer — the exact trade
   > AGENTS.md:588-596 and north-star §4 constraint 9 (`.codex/north-star-canvas-reply.md:127-142`)
   > forbid. Shipping the stack together makes the eager delta reachable on the same merge; §6's
   > eager-hazard row still requires it to be measured, stated, and capped at 2 kB.

   Phase D no longer owns bundle pins or the orchestrator-owned manual pages (§6, §8).
9. **Do not invent provider, mask, filesystem, or generic command authority.** This path exists only
   for `runSource === 'local-planner'`, exact Assignment project scope, and the closed whole-image
   recipe subset in §3B. Provider seats keep their existing consent and ADR 0028 bridge verbatim.
10. **A phase may refuse.** If exact editable hydration, a non-evicting version reservation, an
    in-memory grant gate, or a current-head compare-and-swap cannot be proven, leave the direct
    rollout unavailable and retain the current Automate Project bridge. Do not flatten a layered
    source, download an output, silently drop a clause, or substitute the evicting primitive.

---

## 1. Evidence

### 1A — The program asks for four dependent pieces, not one large button

The binding lane row names an XL, four-phase change: AX21-backed `library-version`, a counted grant
after the canary's Keep, a ≤192 px hidden-canvas rehearsal, a Cull review source, and outcome
matching only as a follow-on (`.codex/north-star-canvas-reply.md:194`). Its shared contracts
require a 375 × 812 phone form, keyboard/AT form, measured bundle root, explicit parity decision,
and serial integration (`.codex/north-star-canvas-reply.md:196-218`). The only invariant-
renegotiation row this lane directly invokes is the ADR 0060 D3 + ADR 0058 row: keyless,
recipe-expressible looks may receive a counted post-canary grant if every target gets a Library
version first (`.codex/north-star-canvas-reply.md:158`). The owner deliberately left the
version-slot policy open (`.codex/north-star-canvas-reply.md` §10, *“Library-version sink:
refuse-with-reason at the cap, or one restore point per batch?”*).

> **REVISION (review, 2026-09-03): north-star citations repointed.** The four line ranges above were
> written against a pre-§11 numbering of `.codex/north-star-canvas-reply.md` and each landed in the
> wrong paragraph (`:157` is the ADR 0004 §spatial row; `:174-204` spans the ADR schedule and lane
> map; `:140-150` is the tail of constraint 9 plus the §5 heading; `:219-233` is §8/§9). Re-read on
> 2026-09-03: lane row `:194`; shared contracts `:196-218`; ADR 0060 D3 + 0058 row `:158`; owner's
> version-slot decision `:330`. Binding rule 4 still makes every one of them a hypothesis to re-read
> after rebase.

The raw synthesis makes the same dependency explicit: without a new durable Library producer the
Morning Sheet has nothing to show
(`/private/tmp/claude-501/-Users-josenunez-Projects-Photo-Editor/69e1b48e-f82e-4252-accf-255cdbf16fcb/scratchpad/magic/fleet-synthesis.md:88-93`).
The eight judged inputs narrow as follows:

| Judged proposal | What CR9 keeps | What CR9 refuses or defers |
|---|---|---|
| Drop Forty, Say One Thing (`fleet-proposals.md:517-526`) | Proof on one, counted rest, per-target Library version, no lane picker | Forty: the current interactive ceiling is 24 total; direct path is snapshot-backed and local-only |
| Rehearsal Sheet (`:528-537`) | One shared hidden `Compositor`, idle ≤192 px tiles, approximate whole-image rehearsal | Its OffscreenCanvas-worker suggestion; `Compositor` requires an `HTMLCanvasElement` |
| The Morning Sheet (`:539-548`) | Job-ledger source, before/after wipe, reversible Library put-back, unsure-first | Phone swipe decisions; AX33 requires labelled buttons |
| Forty at Once (`:482-491`) | The visible contact-sheet moment and cap reuse | New Hub goal bar, 40 targets, Keep All, and headless reuse of per-target interactive fan-out |
| Teach It On One, Match It On Forty (`:561-570`) | One-metric exposure/luminance solver as the follow-on | Multi-metric matching and widening the V1 envelope in place |
| The Reel (`:276-285`) | A before/after pointer in a durable item receipt | Shareable replay file, cursor theatre, download, and history unification |
| Like the Last One (`:390-399`) | A kept luminance target can seed the later one-metric solver | Named episodic recall, temperature matching, and six-render multi-op search |
| Like This (`:414-423`) | Local metric comparison is a reusable later idea | Reference ingest, ΔE ladder, provider/reference semantics, and attachment-store changes |

> **DEVIATION (planning, 2026-09-03):** The raw story repeatedly says forty targets
> (`fleet-proposals.md:517-530`), but the current fan-out parser caps a whole plan at 24
> (`src/lib/automation/agent/project/agentProjectFanOutPlan.ts:30-33,95-107`) and ADR 0060 prints
> `maxTargets: 24` (`docs/adr/0060-per-document-interactive-review.md:78-87`). CR9 therefore counts
> the already-kept canary inside 24 and offers at most **23 other targets**. Raising that to 24
> others needs the owner call in §14 and corresponding ADR text.

> **DEVIATION (planning, 2026-09-03):** The program brief names CR1, CR4, and CR8 as landed inputs,
> but `.codex/cr1-canvas-reply.md`, `.codex/cr4-undo-is-the-consent.md`, and
> `.codex/cr8-the-critics-speak.md` are all absent at this checkout. Their proposed symbols and file
> ownership therefore remain hypotheses. Phase A may begin only after CR4; its exact-hydration
> Canvas adapter and Phase C wait for CR1, and Phase D waits for CR8. Each phase must rebase, cite
> the sibling's actual API, preserve its tests, and refuse an overlap that its landed ownership does
> not permit.

> **REVISION (review, 2026-09-03): the three sibling specs now exist; their code does not.**
> `.codex/cr1-canvas-reply.md`, `.codex/cr4-undo-is-the-consent.md` and
> `.codex/cr8-the-critics-speak.md` are committed and were read for this revision, so their
> **ownership** is now fact and is reconciled in §1L and §8's shared-file table. Their
> **implementations** have not landed: `pushProjectDocumentVersionIfCapacityV1` returns zero hits
> under `src/` on 2026-09-03. Every sibling symbol below is therefore still a hypothesis whose real
> `file:line` the phase records after rebase; only the file ownership is settled.

### 1B — The recipe runtime has an export output, but no Library output

`AutomationRecipeStep` currently closes over photo actions, presets, text/color/canvas steps,
`fit-to-window`, `export`, `operator-note`, and three `minted-*` forms; there is no Library step
(`src/lib/automation/recipe/recipeTypes.ts:100-161`). The runtime's only durable-looking output arm
is `export`: it builds an `AutomationExportArtifact`, invokes `exportComposite`, and passes a
`beforeDownload` checkpoint (`src/lib/automation/recipe/runtime.ts:478-515`). The recipe loop gives
special before/after checkpoint semantics only to `export`, and accumulates only export filenames
and notes (`src/lib/automation/recipe/runtime.ts:600-635`). `AutomationStepRunResult` likewise has
only `artifact`, witness, note, and outcome fields (`runtime.ts:66-84`). This is exactly where an
internal terminal output can be added without pretending a Library write is a download.

The existing mint is all-or-nothing: it proves every accepted ledger entry, refuses if any step is
unexpressible, and emits the recipe only after the normal validator accepts it
(`src/lib/automation/agent/run/agentRunRecipeMint.ts:404-465`). Its three minted step shapes are
deliberately local-mint-only and absent from the provider schema
(`src/lib/automation/recipe/recipeTypes.ts:100-147`). CR9 adds a stricter second predicate, not a
looser mint.

> **DEVIATION (planning, 2026-09-03):** The brief calls `library-version` a recipe step, but adding
> it to `AutomationRecipeStep` would make every custom/import/storage consumer negotiate a new
> durable-output class (`recipeTypes.ts:149-169`). CR9 instead defines an internal
> `ProjectLookExecutableRecipeV1` whose terminal step is accepted only by the new job kind and by
> `recipe/runtime.ts`; provider/import/custom recipe parsers continue to reject or never represent
> it. This preserves the requested runtime step without widening recipe authorship.

### 1C — AX21 refuses at five; the raw Library primitive evicts

`MAX_DOCUMENT_VERSIONS` is exactly 5 (`src/lib/library/libraryDb.ts:99-100`). The current AX21
helper checks that count before capacity/capture and returns `version-slots-full`
(`src/ui/automation/agentRun/run/agentRunRestorePointMint.ts:78-105`), then captures and calls the
injected store action (`:106-153`). Its header explicitly says it is not reachable from a provider,
proposal, recipe, procedure, or allowlist (`:16-42`). A focused planning check on 2026-09-03 ran
`npx vitest run src/ui/automation/agentRun/run/agentRunRestorePointMint.test.ts --reporter=dot`:
**1 file, 14 tests passed in 551 ms**.

The tempting raw primitive is unsafe for CR9. `pushProjectDocumentVersion` archives the outgoing
head, sorts versions, slices to the newest five, installs the new head, and journals eviction
(`src/lib/library/libraryDb.ts:798-850`). The store documents and repeats that pruning behavior
(`src/state/libraryStore.ts:195-223,512-517`). Conversely,
`restoreProjectDocumentVersion` swaps an archived version into head and replaces its slot with the
outgoing head, preserving both tiles (`libraryDb.ts:853-900`); the store currently hides that
mutation result and generates the replacement id internally (`libraryStore.ts:520-525`).

> **DEVIATION (planning, 2026-09-03):** The north-star says the batch sink must “use the AX21
> wrapper” (`.codex/north-star-canvas-reply.md:100-101`), but the current wrapper is a
> non-blocking, live-tab helper requiring `CanvasActions`, `ProjectDocumentLink`, and UI cache
> callbacks (`agentRunRestorePointMint.ts:49-72,78-154`). Calling it unchanged from Jobs is neither
> type-correct nor race-safe, and calling raw `pushProjectDocumentVersion` would evict. Phase A adds
> an **awaited, target-explicit arm in the same AX21 module**, injected from automation runtime. It
> reserves the current head at the cap without eviction, then installs the prepared new head
> without archiving the old head a second time. The existing interactive arm remains unchanged.

> **REVISION (review, 2026-09-03): the atomic operation under that arm is CR4's, not CR9's.** The
> paragraph above was written before `.codex/cr4-undo-is-the-consent.md` was readable. CR4 §3.3
> *Half A — awaited restore admission* already introduces `pushProjectDocumentVersionIfCapacityV1` in `libraryDb.ts` — a
> five-slot check plus head/version mutation in one tile-reference transaction that “must never slice
> or evict” — with a matching `libraryStore.ts` method, and CR4 Half A owns all six files CR9 Phase A
> also claims (`.codex/cr4-undo-is-the-consent.md` §8 *Half A — posture owner may edit*). §1L states the single reconciliation
> rule; the arm CR9 adds is the *caller*, plus the head-preserving append and expected-head CAS that
> CR4's primitive does not carry.

### 1D — Exact Library snapshots exist; the current Jobs materializer flattens them

Editable capture already has the right storage substrate. `assessProjectSnapshotCapacity` returns
explicit `save-requested` / `offer-flattened` / `blocked` / `storage-unavailable` decisions and
estimates per-record plus aggregate limits (`src/lib/library/projectDocuments.ts:330-398`). Detailed
save requires complete raster and mask resources for editable fidelity, writes a provisioned tile,
and returns its tile id and estimated bytes (`projectDocuments.ts:400-514`). Exact reopen can load
the header first (`:596-668`) or all composite/layer/mask resources (`:671-722`); preview-only code
can load just the composite (`:725-744`).

The current batch path throws that fidelity away: `materializeProjectDocuments` explicitly turns a
snapshot-backed ref into a flattened PNG `File` (`src/lib/automation/recipe/runtime.ts:749-811`).
The existing transient lifecycle accepts a `File` (`src/ui/canvas/CanvasActionsContext.tsx:181-192`),
whereas exact Library reopening is a separate action (`CanvasActionsContext.tsx:201-209`). The live
open path already knows how to hydrate metadata, layers, sources, masks, and composite resources in
sequence (`src/ui/canvas/hooks/useDocumentIO.ts:2764-2872`), but it does not expose a transient
lease around that exact path. Saving a CR9 result through the current File path would replace an
editable source with one flattened raster.

> **DEVIATION (planning, 2026-09-03):** The raw mechanism assumes the existing project batch runner
> can save an editable new head after loading a Library target. Source shows its snapshot branch is
> flattened (`recipe/runtime.ts:749-803`). CR9 therefore adds
> `withTransientLibrarySnapshotDocument`, reusing the exact hydration and guaranteed transient-tab
> cleanup from `useDocumentIO`; if that lifecycle cannot be proven, snapshot targets refuse. A
> flattened substitute is not an acceptable fallback.

> **DEVIATION (planning, 2026-09-03):** Both rehearsal and non-evicting version reservation require
> a snapshot tile, while Library refs may also be handle-backed or placeholders. The current raw
> version primitive itself no-ops unless `source.kind === 'snapshot'`
> (`libraryDb.ts:815-818,866-870`). V1 marks non-snapshot targets in the skip ledger before grant;
> it does not request a handle, silently convert source kind, or claim per-target reversibility.

### 1E — Jobs can carry metadata pointers, but ordinary resume would outlive this grant

`AutomationJobItem` is a strict per-target DTO with no version pointer today
(`src/lib/automation/project/jobs/types.ts:227-245`); its decoder accepts an exact key list
(`types.ts:835-850`). `assertAutomationMetadataSafe` recursively rejects pixel/image/binary/
thumbnail/base64 and credential-shaped keys and opaque buffers (`types.ts:379-439`). The existing
artifact union knows only file exports and reports (`types.ts:203-221`). A Library tile id is a
metadata pointer and belongs on the item, not in an artifact and never beside image bytes.

The current plan freezes one `projectUpdatedAt` and an order-preserving id subset
(`src/lib/automation/project/jobs/projectBatchPlan.ts:29-78,101-121`). That is incompatible with
CR9's own per-target Library commits, because `push` and `restore` both bump project `updatedAt`
(`libraryDb.ts:845-848,895-899`). The coordinator also states that its V3 item ledger is resume
authority (`src/lib/automation/project/jobs/coordinator.ts:137-160`), calls `beginItem`, executes,
then finishes/skips or marks an exception uncertain (`coordinator.ts:723-838`). A normal durable
project-batch job can therefore resume after a reload; a CR9 grant may not.

> **DEVIATION (planning, 2026-09-03):** Reusing `project-batch-v1` unchanged would make the first
> successful CR9 head replacement invalidate the remaining plan's single `projectUpdatedAt`, while
> its ordinary item-ledger resume could continue after the session grant vanished. Phase A adds a
> closed `project-look-rollout-v1` plan with `executionAuthority: 'none'`, per-ref head witnesses,
> and an in-memory grant eligibility callback. A reload parks it; it never auto-resumes. Known CR9
> writes advance an exact project-update chain, while unrelated drift revokes the live grant.

Cross-database writes cannot be atomic: the Jobs database, Library metadata database, and snapshot
tile store commit separately. The current snapshot writer already uses a provisioning record to
reap a tile left unattached by a crash (`projectDocuments.ts:488-514`). CR9 must use a durable item
state machine and reconcile exact version/head tile ids; it must never market the three writes as
one transaction.

### 1F — Assignment scope grants nothing; the current bridge deliberately never queues

An Assignment's project scope carries only `projectId` (`src/lib/automation/agent/delegation/agentAssignmentRecord.ts:72-79`).
The durable record literally contains `executionAuthority: 'none'` (`:92-109`), and its parser
refuses any other value (`:210-229`). Fan-out repeats the same pattern — exact project/order/digest,
`authority: 'none'`, and 24 ids maximum — and rechecks both project and Assignment before targets
open (`src/lib/automation/agent/project/agentProjectFanOutPlan.ts:39-66,95-107,124-162`). CR9 may
derive a target list from that scope; it may not put its grant into the Assignment or fan-out plan.

The current ADR 0028 surface says its authority ends after saving a local custom recipe and opening
Automate Project (`src/ui/automation/agentRun/workspace/ApplyRunToProject.tsx:26-38`). It invokes
`mintAgentRunRecipeV1`, saves to the custom library, opens the five-lane workspace, and reports that
nothing was queued (`ApplyRunToProject.tsx:101-133`). These current strings are the exact eligible-
branch copy CR9 conditionally replaces; they remain verbatim on provider/ineligible fallback paths:

| Current string | Current source | Pin that must be updated/preserved |
|---|---|---|
| `Apply this result to more images` | `ApplyRunToProject.tsx:137` (section `aria-label`) | **NOT currently pinned** — Phase B must add one |
| `Apply This Result to More Images` | `ApplyRunToProject.tsx:142` | **NOT currently pinned** — Phase B must add one |
| `Apply in a local project` | `ApplyRunToProject.tsx:175` | `ApplyRunToProject.test.tsx:196,221,246,256` (`getByLabelText`) |
| `Choose a project` | `ApplyRunToProject.tsx:185` (`<option>` label) | **NOT currently pinned** — Phase B must add one |
| `Saving Recipe & Opening Automate Project…` | `ApplyRunToProject.tsx:208` | **NOT currently pinned** — Phase B must add one |
| `Save Recipe & Open Automate Project` | `ApplyRunToProject.tsx:210` | **NOT currently pinned** — Phase B must add one |
| `Save Recipe & Create Batch Project` | `ApplyRunToProject.tsx:211` | **NOT currently pinned** — Phase B must add one |
| `Recipe saved to this device and Automate Project opened. Nothing is queued until you review targets, test one photo, and queue it there.` | `ApplyRunToProject.tsx:120-123` | `ApplyRunToProject.test.tsx:176-178` — **prefix only** (`/Recipe saved to this device/`) |
| `Saving and opening ends here: nothing is queued. The Automate Project workspace still requires its own project review, target selection, test photo, and queue action.` | `workspace/copy.ts:1112-1116` | `ApplyRunToProject.test.tsx:123-128` — **substring only** (`/nothing is queued/i`) |
| `This brief names <N> images in “<project>”. This card only preselects the project; it does not queue the recipe or limit the batch to those images. Review targets in Automate Project before queueing anything.` | `workspace/copy.ts:1117-1122` | `ApplyRunToProject.test.tsx:199-201` — verbatim `toBe` |

> **REVISION (review, 2026-09-03): six of these strings have no test behind them.** The first draft
> of this table credited `ApplyRunToProject.test.tsx:84-130` and “same component suite” with pinning
> the section label, heading, `<option>` label and three button labels. Re-read on 2026-09-03: that
> range contains exactly three assertions — `expect(container.innerHTML).toBe('')` twice (`:96`,
> `:110`), `getByTestId('agent-run-jobs-bridge-offer')` (`:123`), and `getByText(/nothing is
> queued/i)` (`:127`) — and a repo-wide grep finds the six strings only in `ApplyRunToProject.tsx`
> itself (plus ADR 0028's prose at `docs/adr/0028-settled-run-to-jobs-bridge.md:26`). Acceptance
> criterion 10's “verbatim” guarantee therefore had nothing enforcing it.
>
> **Phase B deliverable, ordered before the eligible branch is written:** add assertions to
> `ApplyRunToProject.test.tsx` pinning all six strings verbatim on the ineligible/provider render,
> land that commit, and only then add the CR9 branch. A green targeted suite that would survive
> renaming one of the six is not acceptable evidence.

Unserved clauses already live in the parent Decision region as
`planUnservedClausesRef` (`src/ui/automation/agentRun/run/AgentRunDecisionRegion.tsx:127-130`), but
the current `ApplyRunToProject` mount passes none of them (`AgentRunDecisionRegion.tsx:532-541`).
CR9 must render them before any direct-rollout claim and refuse the direct offer when the list is
nonempty; the all-or-nothing recipe mint remains the second guard.

> **DEVIATION (planning, 2026-09-03):** ADR 0028 explicitly says “No auto-enqueue” and retains
> project review, target selection, canary, source preflight, and queue gesture
> (`docs/adr/0028-settled-run-to-jobs-bridge.md:100-123`). ADR 0030 repeats that minted values use
> the same batch lane (`docs/adr/0030-mint-only-recipe-steps.md:96-135`). The north-star names only
> ADR 0060/0058 for renegotiation. Source therefore requires the new ADR draft in §2 to narrowly
> supersede ADR 0028 and clarify ADR 0030 too; until it is minted, Phase B must not expose the
> direct button.

### 1G — Rehearsal can reuse the engine, but not an OffscreenCanvas worker

There is exactly one production `new Compositor(` call today, at
`src/ui/canvas/CanvasView.tsx:1922`. Its constructor takes an `HTMLCanvasElement`, establishes a
WebGL2 context, and allocates shared GL state (`src/engine/Compositor.ts:633-750`); `render` is
document-agnostic (`Compositor.ts:876-885`). It already detects/disposes context loss
(`Compositor.ts:1236-1267`). `captureCompositeSample` reduces output only **after** a full document
render (`Compositor.ts:2138-2149`), so it is not a memory bound for source textures.

At 192 × 192 RGBA8, one raw tile is **147,456 bytes**; 24 tiles are **3,538,944 bytes** for one
side or **7,077,888 bytes** for simultaneous before/after raw buffers. The design therefore loads
one full `loadProjectDocumentComposite` at a time, downsamples in typed arrays before GL upload,
retains only a Blob URL for the after tile, uses the existing Library thumbnail for the before
face, and revokes URLs on exclusion/recompute/unmount. `loadProjectDocumentComposite` itself still
allocates the full source buffer (`projectDocuments.ts:725-744`), so source memory is serialized,
not wished away.

> **DEVIATION (planning, 2026-09-03):** The judged refinement suggested an OffscreenCanvas worker
> (`fleet-proposals.md:486-491`), but `Compositor` accepts an HTML canvas and current GL helpers are
> main-thread-bound (`Compositor.ts:633-750`). CR9 uses one lazily created hidden HTML canvas and
> one shared `Compositor`, scheduled with `requestIdleCallback` plus a `setTimeout` fallback. It
> performs no store mutation or isolation. Context loss ends rehearsal with honest unavailable copy;
> it does not silently fall back to Canvas2D or block the exact run.

Only node-derivable, scale-invariant whole-image steps are admissible. Radius- or geometry-bearing
ops can change meaning after downsampling even if they technically compile, so the rehearsal
allowlist and the execution allowlist are closed separately. CR1's landed pure proposal derivation
is reused through an adapter; CR9 does not clone it.

### 1H — Cull has the muscle memory, but its current P/X actions are different actions

Cull currently reads a simple `{ projectId, initialIndex }` store request
(`src/state/libraryStore.ts:135-142,672-677`), loads a snapshot composite and prefetches the next
**2** (`src/ui/projects/CullMode.tsx:177-240`), and maps global P/X to persistent pick/reject plus
auto-advance (`src/lib/shell/cullKeys.ts:28-90`). Its current visible strings are:

| Current string | Source | Existing pins that stay green |
|---|---|---|
| `← → navigate · Space next · 1–5 rate · P pick · X reject · Esc close` | `CullMode.tsx:476-481` | `src/lib/shell/cullKeys.test.ts`; `tests/e2e/projects-culling.home-library.spec.ts` |
| `Flag as pick` / `Pick` | `CullMode.tsx:505-521` | same plus `tests/e2e/projects-responsive.home-library.spec.ts` |
| `Flag as reject` / `Reject` | `CullMode.tsx:522-537` | same |

`AgentDiffViewer` already accepts before/after data URLs and owns a keyboard/pointer wipe slider
(`src/ui/automation/agentRun/AgentDiffViewer.tsx:15-56,114-138,270-333`). CR9 dynamically imports
it only for a review request and does not edit it. The archived/head composites come from the item
receipt's tile pointers; no raster enters Jobs.

AX33 is stricter than the raw key story: Keep, Undo, Approve, Decline, Revert, and Stop must be
reachable only through a labelled `type="button"`; gestures cannot resolve them
(`.codex/ax33-touch-review.md:305-325`).

> **DEVIATION (planning, 2026-09-03):** The north-star/raw brief says “P keep / X put-back” as
> direct decisions (`.codex/north-star-canvas-reply.md:172`; `fleet-synthesis.md:89-92`), but AX33
> forbids a global key or swipe from resolving that decision. In Morning Review, P focuses the
> labelled **Keep Result** button and X focuses **Put Back Saved Version**; Enter or Space presses
> that button. Normal Cull's one-key pick/reject behavior remains byte-identical. Making P/X direct
> would require a further ADR amendment and is refused here.

The current restore action also does **not** inspect editor tabs: it simply generates an archived-
head id and invokes the Library swap (`src/state/libraryStore.ts:520-525`). All app tabs are
available from `src/state/documentTabsStore.ts:11-22,45-66`, and linkage can be read through
`src/ui/projects/projectDocumentLinkage.ts:1-41`. Phase D must scan every active and inactive tab,
recheck immediately before the compare-and-swap, and refuse while any matches the project/ref.

> **DEVIATION (planning, 2026-09-03):** The raw mechanism describes “restore refused on an open
> tab” as if it shipped. No such check exists beside `restoreDocumentVersion`
> (`libraryStore.ts:520-525`). CR9 adds a human-only safe-restore wrapper with all-tab refusal,
> expected-head/version CAS, and a returned replacement-version pointer. It never changes the raw
> primitive into implicit editor-tab mutation.

### 1I — CR8 orders review; CR9 does not import the critic bench

At this planning commit, `.codex/cr8-the-critics-speak.md` and its promised
`AutomationJobCriticReceipt` are not present. The north-star says CR8 owns a dynamic-import-only
critic evaluation, its own item decoder, and an unsure-first digest
(`.codex/north-star-canvas-reply.md:169-172`). Phase D consumes only the landed decoded receipt and
sort key: items with an unsure receipt first, then stable job ordinal. It must not import
`agentEditCritic.ts`, recompute verdicts in Cull, or broaden a critic into action authority.

> **DEVIATION (planning, 2026-09-03):** CR8 is absent in this checkout, so none of its proposed
> symbols can be verified. Phase D is blocked until CR8 lands and must record the actual receipt
> path/type/decoder lines after rebase. A guessed duplicate receipt would violate sibling ownership.

### 1J — Outcome matching is real follow-on work, not a hidden fifth phase

`AdaptiveGoalEnvelopeV1` is a closed, fingerprinted grammar: exactly three operations
(`set-layer-opacity`, `set-layer-visibility`, `set-effect-enabled`) and seven metrics, with at most
3 ops and 7 postconditions (`src/lib/automation/project/jobs/goalEnvelope.ts:1-69`). The runtime
currently measures only active-layer opacity/visibility (`src/automationRuntime/useAutomationRuntime.ts:55-100`),
and the resolver performs a one-shot mean/linear mapping, not a secant search
(`src/lib/automation/project/jobs/adaptiveResolver.ts:24-27`). Exposure itself is a registered
adjustment op (`src/engine/ops/registry.ts:195-201`).

> **DEVIATION (planning, 2026-09-03):** The raw refinement says to widen `OPS` by one value
> (`fleet-proposals.md:565-570`), but V1 is a durable, closed, fingerprinted DTO. Silently adding an
> op changes what old stored V1 records can mean. The follow-on must mint a V2 envelope (or obtain
> an explicit owner-approved V1 migration): one `set-exposure` operation, one `luminance-p50`
> target derived from the kept canary, at most six bounded secant evaluations with bisection
> fallback inside the transient target, parser-clamped bounds, then the same rehearsal/version sink.
> CR9 phases A–D do not edit `goalEnvelope.ts` or `adaptiveResolver.ts`.

### 1K — Bundle and accessibility hypotheses were re-read

Bundle policy chooses a root by the fetcher, mandates exact source pins, and stops a lane above
2 kB gzip (`docs/agents/bundle-audit.md:77-125`). `agent-project-lazy/` and `cull-lazy/` are already
registered (`scripts/check-bundle-budget.ts:625-699`); `CullMode.tsx` is already pinned to
`cull-mode` (`vite.config.ts:239`), while `agent-project` has a dispatch arm awaiting exact pins
(`vite.config.ts:487-506`). No new root is necessary.

`src/lib/library/libraryDb.ts` declares in its own source that it “is reachable from the eager entry
chunk” (`:101-108`), and `projectDocuments.ts` and `libraryStore.ts` are statically imported by the
eager `src/ui/canvas/CanvasView.tsx` and `src/ui/canvas/CanvasActionsContext.tsx`. Phase A therefore
spends entry bytes, which §6 makes a measured first-class gate.

> **REVISION (review, 2026-09-03): the pins themselves are not CR9's to write.** North-star §11
> item 7 gives `vite.config.ts` to the orchestrator from cr2 onward: “lanes hand up their
> new-module path list in §13 and the orchestrator adds the
> exact pins in one post-merge commit per wave. cr2, cr3 and cr9 drop `vite.config.ts` from their
> positive lists.” That also settles the review finding that Phases C and B would otherwise land
> pinned-root modules before any `MANUAL_CHUNK_SOURCE_PINS` entry existed and fall through to an
> unmeasured install-precached `assets/` chunk (`vite.config.ts:487-505`): **no CR9 phase pins
> anything, no intermediate CR9 commit is asserted against the bundle gate, and the gate is asserted
> once at the integration commit after the orchestrator's pin commit lands.** §6, §8 and §13 are
> corrected accordingly.

The north-star's 331.42/355 kB Agent family number is a dated IMP31R observation
(`.codex/north-star-canvas-reply.md:127-133`), not a measurement from this lane. The owner forbade a
concurrent build, so §6 gives estimates and makes fresh before/after measurement an implementation
gate.

North-star §7 (`.codex/north-star-canvas-reply.md:206-208`) requires the **five** existing CanvasView
live regions at `src/ui/canvas/CanvasView.tsx:7016-7037` (guide, before/after comparison, Look
preview, effect solo, history scrub) and forbids a sixth; CR9 adds none and consumes CR1's
agent-agnostic announcer for anything spoken while the editor canvas is mounted. Morning Review
speaks through Cull's own overlay-scoped region instead (§5.5).

> **REVISION (review, 2026-09-03): the four-live-regions DEVIATION was withdrawn.** It claimed the
> north-star said “four”; §7 already says five and already records that the first draft said four
> (`.codex/north-star-canvas-reply.md:206-208`). The cited `:181-185` is the §6 lane-map header, not
> the a11y contract. Spending a DEVIATION blockquote on a correction the binding doc already carries
> teaches the implementation lane to distrust §1's fourteen remaining deviations, so it is replaced by
> the plain evidence sentence above.

The planning grep also reconfirmed **12** e2e specs containing `consent`, **8** containing
`Prepare Exact Preview`, and **83** `src/**/*.test.ts(x)` files containing `consent`; CR9 does not
own the canonical CR4 rewrite. The closed preset id union currently has **23** entries
(`src/lib/automation/agent/plan/agentPlanPresets.ts:45-68`), not the raw rehearsal note's “24
looks.” Eligibility is semantic, not a count assertion.

> **DEVIATION (planning, 2026-09-03):** The raw story says the old path ends in “confirm downloads
> saved manually” (`fleet-synthesis.md:91`), but current documentation says a queued receipt proves
> storage only and progress/results live in Jobs (`docs/manual/automation-recipes.md:287-296`;
> `docs/manual/ai-and-automation.md:450-459`). CR9 deletes no current download-confirmation copy. It
> adds a distinct Library-result job whose receipt truthfully names head/version commits and makes
> zero browser download requests.

### 1L — CR4 owns the capacity-safe Library primitive (added at review, 2026-09-03)

> **REVISION (review, 2026-09-03): the one reconciliation rule for the CR4 collision.** This
> sub-section did not exist in the first draft, because `.codex/cr4-undo-is-the-consent.md` was
> unreadable at the planning checkout. Without it the implementer had to invent whether CR9 extends,
> parallels or supersedes CR4's primitive — a load-bearing design decision the spec must make.

CR4 §3.3 *Half A — awaited restore admission* (`.codex/cr4-undo-is-the-consent.md`) creates
`agentInstantRestoreCoordinator.ts`, which calls the existing `mintAgentRunRestorePointV1` shape
while injecting a **new atomic store operation** — proposed `pushProjectDocumentVersionIfCapacityV1`
in `src/lib/library/libraryDb.ts` — that performs the five-slot check and the head/version mutation
in one tile-reference transaction, returns
`{ status: 'changed' | 'refused' ('version-slots-full' | 'ref-not-snapshot') | 'unchanged' }`, and
“must never slice or evict”. A matching `src/state/libraryStore.ts` method exposes only that result;
the ordinary `pushProjectDocumentVersion` and the existing AX21 React trigger stay behaviourally
unchanged. CR4 Half A's positive list (§8 *Half A — posture owner may edit*) claims `libraryDb.ts`, `libraryDb.test.ts`,
`libraryStore.ts`, `libraryStore.test.ts`, `agentRunRestorePointMint.ts` and
`agentRunRestorePointMint.test.ts` — all six also in CR9 Phase A's list. North-star §11 item 10
settles the tie: **cr4 owns
`pushProjectDocumentVersionIfCapacityV1`.**

**The rule, binding on Phase A:**

1. **CR9 adds no second primitive.** Phase A builds on CR4's landed operation and extends it in
   place with the two things CR9 needs and CR4 does not: the **head-preserving append** (a version
   record pointing at the *existing* head tile, without replacing the head) and the
   **expected-head/expected-version-count CAS**. CR4's `'changed' | 'refused' | 'unchanged'` result
   shape and its existing refusal reasons stay valid; CR9 may only add reason members.
2. **CR9 adds the caller.** The awaited, target-explicit arm
   (`mintAgentRunLibraryTargetRestorePointV1`) sits beside `mintAgentRunRestorePointV1`
   (`agentRunRestorePointMint.ts:78`) and does not disturb `MintAgentRunRestorePointDepsV1`
   (`:49-72`) or the live-tab arm. It is dependency-injected into UI-neutral Jobs code.
3. **Every CR4 test stays green byte-identically.** Phase A adds CR9 cases to
   `libraryDb.test.ts`, `libraryStore.test.ts` and `agentRunRestorePointMint.test.ts`; it edits no
   CR4 assertion.
4. **If the landed semantics cannot carry the head-preserving append, stop.** That is an
   orchestrator reconciliation, not a licence to add a parallel primitive or to fork the module.
5. **Re-read before building.** CR4's implementation has not landed (`pushProjectDocumentVersionIfCapacityV1`
   returns zero hits under `src/` on 2026-09-03). Phase A records the real `file:line`, the real
   result type, and any divergence from the above as a dated DEVIATION before writing code.

This also re-targets the mutation script: §11 Arm M2 must break a guard CR9 owns, not a CR4
assertion.

### 1M — Implementation deviations (2026-09-04)

> **DEVIATION (implementation, 2026-09-04): CR4's primitive landed and carries the append; the
> extension is three modes, not two.** §1L assumed `pushProjectDocumentVersionIfCapacityV1` might not
> be able to carry a head-preserving append. It can: the landed operation at
> `src/lib/library/libraryDb.ts:881` builds `archivedHead` from the live ref inside one
> `mutateProjectTileReferences` transaction, so preserving the head is a branch on the same record
> rather than a second write. Phase A extended it with an optional trailing
> `CapacitySafeVersionOptionsV1` carrying `mode: 'archive-head' | 'preserve-head' | 'install-head'`
> plus the expectation set. Omitting the options is CR4's exact behaviour, and all CR4 assertions in
> `libraryDb.test.ts` stayed green byte-identically.

> **DEVIATION (implementation, 2026-09-04): the plan carries the recipe DIGEST, not a second copy of
> the recipe.** §3A's `ProjectLookRolloutPlanV1` embeds `recipe: ProjectLookExecutableRecipeV1`.
> `AutomationJobPlan` already carries the validated `recipeSnapshot`
> (`src/lib/automation/project/jobs/types.ts:112`), so embedding a second copy would create two
> records that can disagree and no rule for which wins. `projectLookRolloutPlan.ts` instead stores
> `recipeDigest`, re-parses the snapshot through the same closed compiler at decode time, and pins
> `recipeVersion` to `project-look-rollout:<digest>`. A record whose steps or digest were edited on
> disk fails the comparison instead of choosing a winner.

> **DEVIATION (implementation, 2026-09-04): the closed op subset is per minted-step family, and three
> pointwise ops are excluded.** §3B named one whole-image subset. Source shows the two minted
> families parse through different vocabularies: `minted-adjustment-add` through
> `AGENT_ADJUSTMENT_OPS_V1` (five ops, `src/lib/automation/agent/agentAdjustment.ts:9`) and
> `minted-effect-add` through the registry-derived `AGENT_EFFECT_OPS_V1`
> (`src/lib/automation/agent/agentEffect.ts:37`). A look naming an op its own family refuses would
> mint, queue, and then fail at every target. `libraryVersionOutput.ts` therefore closes two lists,
> and drops `curves`, `3d-lut` and `gradient-map` — pointwise but map- or asset-shaped, so the scalar
> grammar cannot carry them.

> **DEVIATION (implementation, 2026-09-04): the sink is a separate runtime entry point, not a step
> arm.** §3A asked for a "narrow executable-step overload" inside `runAutomationStep`. Widening
> `AutomationStepRunResult['type']` (`recipe/runtime.ts:152`) would touch every consumer of that
> union for no gain. `runProjectLookExecutableRecipeV1` is instead a separate exported entry point
> that runs the mutation prefix through the ordinary loop and then performs the terminal sink with the
> same checkpoint discipline the `export` arm uses. Nothing that parses an `AutomationRecipeStep` can
> reach it.

> **DEVIATION (implementation, 2026-09-04): the transient lease was generalised rather than
> duplicated.** §3A asked for a new `withTransientLibrarySnapshotDocument`. Everything in
> `useDocumentIO`'s transient lifecycle below its first `await` was already source-agnostic, so that
> one step became a parameter (`withTransientDocumentLease`) and both openers now share the busy
> fences, the isolation capability, the exact-source restoration proof and the guaranteed disposal.
> `withTransientImageDocument` is unchanged in behaviour and signature.

> **DEVIATION (implementation, 2026-09-04): the project-update chain is READ from receipts, not
> predicted.** §3A's chain "applies already-recorded CR9 receipts to the original ref witnesses". The
> store computes `updatedAt` as `Math.max(savedAt, project.updatedAt + 1)`
> (`libraryDb.ts`), and `savedAt` is wall-clock, so the next value is not derivable. Each receipt
> therefore records the value the store returned, and
> `projectLookRolloutExpectedUpdatedAtV1` takes the maximum over CR9's own receipts. An unrelated
> rating, note or sync write still revokes.

> **DEVIATION (implementation, 2026-09-04): the rollout job reuses the checkpointed step ids.** The
> plan's middle step is `run-batch` with the label `Run Look Rollout`, not a new `run-rollout` id.
> The coordinator's pause/cancel/ledger machinery keys on those ids
> (`coordinator.ts`), and a rollout wants exactly that machinery; only the human-facing label
> differs.

> **DEVIATION (implementation, 2026-09-04): Phase A's modules moved behind ONE dynamic import to keep
> the precache fence green.** §6's A-lazy row asked the lane to attribute the Jobs slice. Measured:
> statically imported, Phase A pushed install-precache from 1121.63 kB to 1126.36 kB, over the
> 1126.00 kB fence. `projectLookRolloutPlan.ts` (which now also holds the per-target executor) and
> `libraryVersionOutput.ts` are reached through a single `await import('./projectLookRolloutPlan')`
> in the coordinator, awaited before any lease-held work on CR8's rule. With the orchestrator's
> `agent-project` pin, install-precache measures 1124.90 kB — green — and the modules land in
> `agent-project-lazy` (3.48 kB).

> **REFUSAL (implementation, 2026-09-04): Phase B's reachable branch is NOT built, and the ADR 0028
> bridge is unchanged.** §3B condition 2 requires "CR4 reports an explicit kept canary with a live
> restore/version witness", and conditions 3/6 require the bound Assignment and the canary's Library
> ref. Neither exists as a readable value on the seam that mounts `ApplyRunToProject`:
> `AgentRunDecisionRegion` has `activeRunSource`, `libraryProjects`, `acceptedMutationLedger` and
> `planUnservedClausesRef`, but the Assignment binding is `assignmentSegmentRef` inside
> `AgentRunWorkspace.tsx`, and the nearest kept-canary value is
> `readAdmittedInstantRestorePoint` — an Instant *admission*, not an explicit Keep verdict. Treating
> the admission as the Keep witness would grant cross-document authority from a value the operator
> never released, which § 2's authority rules forbid; threading two new witnesses down two levels
> exceeds the shared-file table's permitted edit on `AgentRunWorkspace.tsx` ("one new conditional
> mount"). Per binding rule 4 the inert half is built and the reachable branch is absent at compile
> time: the grant, its registry, the coordinator gate, the Library port, the copy module, the closed
> compiler, the executor and ADR 0075 all land, and every run keeps the ADR 0028 bridge verbatim
> (now pinned by six new assertions). The orchestrator or the CR4 owner must expose a kept-canary
> witness value and the Assignment id/digest on that seam before the branch can be written.

> **DEFERRAL (implementation, 2026-09-04): Phase D is deferred under north-star § 11.20 item 4.**
> With Phase B's branch unreachable, no rollout job can exist, so Morning Review's Cull source, its
> review projection, its key map and its Jobs CTA would all be dormant UI. § 11.20 item 4 explicitly
> authorises deferring Rehearsal / Morning Review rather than shipping around the blocker. Phase C's
> three modules ARE built (they measured a 0.00 kB delta, because nothing imports them yet and Rollup
> removes them), so the rehearsal is ready for the same wave that unblocks Phase B.

### 1N — CR9b's implementation deviations (2026-09-05)

> **DEVIATION (implementation, 2026-09-05): the kept-canary witness is DERIVED from the run's own
> status code, not written beside the four Keep presses.** §1M's refusal said the seam needed a value
> CR4 does not expose. Source review found that all four explicit Keep presses in
> `AgentRunWorkspace.tsx` end in `addTimeline`, which sets `statusCode` — `result-kept` from
> `keepReviewedResult` and `keepDeferredResult`, `instant-window-kept` from `keepInstantWindow` — and
> that every undo, rewind, rollback, Stop and further turn overwrites it on the same render. CR9b
> therefore publishes `keptCanaryWitness` as one expression over `statusCode` and `runIdRef` rather
> than adding a fifth writer. This is strictly better than a stored flag for ADR 0075 Decision 3: a
> flag and its four clear sites can drift apart, and a derivation cannot. An Instant *admission*
> (`instant-admitted`) is deliberately not in the vocabulary.

> **DEVIATION (implementation, 2026-09-05): the seam publishes the Assignment ID, not its digest; the
> branch parses the record itself.** §1M asked for "the Assignment id/digest" on the seam. The
> workspace holds only `{ assignmentId, segmentId }` (`agentAssignmentSegmentBridge.ts`
> `AgentAssignmentSegmentBindingV1`); the digest, the scope and the lifecycle live on the
> `AgentAssignmentRecordV1` in the operator's own store and are read asynchronously. Widening the
> bridge's binding would have edited a file in no lane's ownership, and reading the store in the
> workspace would have added an await and a state to the file the brief limits to two seam values. So
> the seam publishes a call-time identity reader (the binding moves between `assignmentSegmentRef`
> and AX19's `handoffAssignmentRef` at the receipt's one-shot close, so a snapshot would be stale at
> terminal stage), and the lazily-loaded branch parses the record — which §3B condition 3 required it
> to do anyway, since the scope and lifecycle must be re-proved at the press.

> **DEVIATION (implementation, 2026-09-05): the reachable branch lives INSIDE `ApplyRunToProject`,
> and its gate is four synchronous preconditions.** §3B says the rollout "reuses `ApplyRunToProject`";
> building it as a sibling component would have needed a second lazy boundary and would have made the
> ADR 0028 bridge's own render wait on it. Instead the control takes five optional props, every one
> defaulting to the refusing value, and opens the branch only when the run source is `local-planner`,
> the ledger mints, a Keep verdict stands and an Assignment is bound. Only then is anything imported.
> That is what makes "provider seats byte-identical" checkable rather than asserted: two cases in
> `AgentRunDecisionRegion.projectLook.test.tsx` require the Assignment store never to be read.

> **DEVIATION (implementation, 2026-09-05): the durable job is submitted through the jobs store, with
> the coordinator publishing its pump.** The branch renders inside Agent Run, outside
> `AutomationJobCoordinatorProvider`'s subtree, and `useAutomationJobCoordinator` throws when nothing
> is published — calling it here would have broken every existing `ApplyRunToProject` case and every
> seat where `AutomationRoot` has not loaded. `submitAgentProjectLookRolloutV1` in the controller
> writes the job, registers the grant against the returned id, and calls a pump scheduler the
> provider publishes while mounted. Without a provider the job is still written and simply stays
> parked, which is the honest behaviour.

> **DEVIATION (implementation, 2026-09-05): four of the six pins, not six.**
> `agentProjectLookGrant.ts` and `agentProjectLookRolloutController.ts` are NOT pinned to
> `agent-project`. The coordinator's gate is a synchronous seam (`hasLiveGrant` cannot await), so the
> install-precached provider must import the controller statically, and
> `scripts/check-bundle-budget.ts` refuses an install-precached chunk that statically imports an
> on-demand root. Both stay in the precached graph; the measured cost is the +2.82 kB of install
> precache reported by this lane, against 97.91 kB of room after §11.38's eviction. The rollout copy
> and Phase C's three rehearsal modules are pinned as specified.

> **DEVIATION (implementation, 2026-09-05): the e2e spec is
> `canvas-reply-project-rollout.agent-run.browser.spec.ts`, not `…home-library.spec.ts`.** §10's name
> routes to `playwright.config.ts`, whose dev server carries neither `GIMPSHOP_LOCAL_AI` nor
> `GIMPSHOP_AGENT_RUNS`, so the keyless seat the branch lives on does not exist in that suite and the
> spec would have silently asserted against an Agent Run with no local planner. The agent config's
> regex requires its alternative immediately before a literal `.browser.spec.ts`
> (`docs/agents/e2e-discipline.md` §1a), which fixes the name.

> **DEVIATION (implementation, 2026-09-05): one sentence was added to the § 3B copy list.** A press
> whose durable write fails had no sentence: §3B's list covers expiry, emptiness and every skip, but
> not "the job could not be recorded". `PROJECT_LOOK_ROLLOUT_COPY_V1.queueFailed` says plainly that
> nothing was changed and no photo was granted, because "queued" and "refused" are the only two
> honest answers to a counted press.

> **REFUSAL (implementation, 2026-09-05): Phase D is refused a second time, now on a measured
> number.** §1M deferred Morning Review because Phase B was unreachable. With Phase B reachable, the
> blocker is bytes: Phase D's Cull half (`cullReviewKeys`, `cullReviewComposite`, `cullReviewCopy`,
> and `CullMode.tsx`'s review branch) lands in the `cull-mode` chunk, emitted under `cull-lazy/` and
> charged to the **non-Agent on-demand** aggregate, which measures **347.98 kB of 351.00** on this
> lane's tree — **3.02 kB of room** against §6's own +6–10 kB estimate for that slice. North-star
> §11.20 item 4 rules this case explicitly: cr9 may not raise a fence, and defers Morning Review
> rather than removing another surface. The Rehearsal Sheet's production adapters (a second hidden
> `Compositor`, the composite loader, the tile-document builder and the encoder) are likewise not
> wired: Phase C's three modules are built, pinned and ready, and mounting them is a separate lane
> with its own byte measurement. A rollout therefore runs to committed Library heads today, and the
> morning's review of them is still the Versions popover on each photo's tile.

---

## 2. Authority

### Hard-constraint accounting

| North-star §4 constraint | CR9 treatment |
|---|---|
| 1. Provider seats byte-identical (`north-star:111-113`) | Direct rollout requires `runSource === 'local-planner'`; provider/hosted-proxy/BYO-key seats retain the current ADR 0028 surface, consent, arming, counters, and transport. No provider turn is added. |
| 2. Native undo + checkpoint/witness (`:114-115`) | Canary and every transient recipe mutation continue through exact agent executors. The Library head swap is not an editor command; it is a human-granted durable output with its own AX21 version receipt and CAS. Morning put-back is a human Library swap that preserves the outgoing head as the alternate version. |
| 3. Model authors no number (`:116-117`) | Only frozen values proven by the kept/minted recipe execute. Rehearsal derives the same nodes. The follow-on target/value comes from a human-kept canary metric plus parser bounds, never model text. |
| 4. Restore point before autonomy (`:118-120`) | The target-explicit AX21 reservation must return `minted` before the first transient mutation. Refusal skips that target; no Approve fallback can make cross-document unattended work safe. |
| 5. No durable authority (`:121`) | Assignment, fan-out, plan, job and item say `executionAuthority: 'none'`. The exact grant is memory-only, 30-minute maximum, and absent after reload. A durable item stores facts/pointers, never permission. |
| 6. Human regions / no mask egress (`:122-123`) | CR9 admits whole-image node-derived looks only. No mask, selection, region, or provider payload exists. |
| 7. Critics advise (`:124-125`) | CR8 receipt changes ordering/copy only. It cannot keep, restore, include, exclude, or queue. |
| 8. No speech (`:126`) | No microphone or recognizer. |
| 9. Bundle gates (`:127-142`) | §4.9's measured rule is the only byte rule here. Existing `agent-project-lazy` and `cull-lazy` roots, dynamic imports, all five measurements, >2 kB escalation. No new root; **pins are the orchestrator's** (§11 item 7). The eager delta in `libraryDb.ts` / `projectDocuments.ts` / `libraryStore.ts` is measured and stated (§6), and the four phases ship as one stack so nothing eager is dormant (rule 8). |
| 10. ADR 0068 large-file rule (`:143-144`) | Additive modules; only minimal wiring in large files. No line-count-driven decomposition. |
| 11. Narrow/count/revoke (`:145-146`) | The ADR draft below says exactly what is narrowed, counted, and revoked. |
| 12. No gesture decision (`:147`) | Exclusion is a labelled narrowing control. Keep/Put Back are labelled buttons; phone has no swipe decision; P/X focus rather than resolve. |

> **REVISION (review, 2026-09-03): rows 9–12 repointed and row 9 rewritten.** Constraint 9 grew when
> the north-star recorded cr1/cr4's measured-eager-byte correction, pushing constraints 10–12 down;
> the old citations (`:134-135`, `:136-137`, `:138`) landed inside constraint 9's body. Re-read
> 2026-09-03: constraint 9 is `:127-142`, 10 is `:143-144`, 11 is `:145-146`, 12 is `:147`. Rows 1–8
> re-verified unchanged. Row 9's treatment now cites §4.9's measured rule rather than implying a
> byte-identity landing, drops the pin claim, and names the eager modules.

### Renegotiation rows

North-star §5's ADR 0060 D3 + ADR 0058 row is the only direct program row
(`.codex/north-star-canvas-reply.md:158`). Its safety substitution is fully retained: exact keyless
recipe subset, one explicit counted grant after a kept canary, and a non-evicting Library version
before every admitted target. Source review adds narrow supersession text for ADR 0008, ADR 0028,
and ADR 0030 because those accepted records currently prohibit a Library writer or direct enqueue
(`docs/adr/0008-graduated-agent-authority.md:44-67`;
`docs/adr/0028-settled-run-to-jobs-bridge.md:100-123`;
`docs/adr/0030-mint-only-recipe-steps.md:116-135`). ADR 0010's explicit/session-only/revocable
grant form remains the template (`docs/adr/0010-session-operation-allowlists.md:72-91`). ADR 0036
remains untouched: nothing writes through a File System Access handle
(`docs/adr/0060-per-document-interactive-review.md:95-98`).

### ADR draft

The orchestrator must mint the following as **ADR 0075** before Phase B becomes reachable. This is
proposed text, not permission to edit an existing ADR.

> **REVISION (review, 2026-09-03): the number is assigned, not "next available".** The north-star
> schedule row (`.codex/north-star-canvas-reply.md:174`) reads: `| 0075 | cr9 | Project look rollout
> with per-target Library versions (narrowly supersedes ADR 0028 §"No auto-enqueue" and ADR 0030's
> batch-lane sentence; amends 0060 D3 / 0058) |`, and §11 item 9 repeats `0075 (cr9)`.
> 0069 belongs to cr3 and 0070–0074 to cr4–cr8, so the first draft's “the next available ADR 0069 or
> later” invited exactly the collision that schedule exists to prevent. Decision 4's ban on
> `pushProjectDocumentVersion` on this path must survive minting verbatim.

> # ADR 0075: Counted Keyless Project-Look Rollout After a Kept Canary
>
> **Status:** Proposed; owner confirmation required before reachability.
>
> ## Context
>
> ADR 0060 Decision 3 makes a canary's approval evidence for only that canary, and ADR 0058 makes an
> Assignment a durable correlation record with no execution authority. ADR 0028 lets a settled run
> mint a recipe draft but deliberately never enqueue it. Those rules prevent accidental
> cross-document authority. They also force a person who has just kept a local, deterministic look
> through a second five-lane review even when the exact Assignment scope, exact recipe values, and a
> reversible Library boundary can be shown together.
>
> ## Decision
>
> The existing decision is **narrowed, counted, and made revocable; it is not deleted**.
>
> 1. **Narrow.** The exception exists only when all of these remain true at grant and before every
>    target: the canary run source is `local-planner`; the canary result was explicitly kept; every
>    goal clause was served; `mintAgentRunRecipeV1` proves every committed mutation; every replay
>    step is a closed, whole-image, node-derivable `minted-effect-add` or
>    `minted-adjustment-add` with `scope: 'document'`; the source Assignment parses with
>    `executionAuthority: 'none'` and exact project scope; target order is exact; each executable
>    target is a local snapshot-backed Library ref, not open in another editor tab and not in a
>    Cloud-backup-enabled project; and the total canary-plus-rollout scope is at most 24.
> 2. **Count.** Keeping the canary grants nothing beyond the canary. A second direct press on the
>    labelled **Do this to the other N** button creates one memory-only grant bound to the exact run
>    id/source, kept-canary witness, Assignment id/digest, project id/currentness chain, ordered
>    target ids, recipe digest, and displayed N. One target claim spends one count. Excluded,
>    ineligible, skipped, and unstarted targets are named separately; none can be smuggled into N.
> 3. **Revoke.** The grant expires after 30 minutes and is cleared on Ask Before Each, Stop, canary
>    undo/rewind, run/source/Assignment/project/recipe/target drift, mutation uncertainty,
>    component unmount, tab close, or reload. Pause, interruption, or reload parks remaining work;
>    a Jobs item, Assignment, receipt, version pointer, or prior Keep cannot revive the grant.
> 4. **Durability before autonomy.** Before any mutation on a target, the awaited target-explicit
>    AX21 wrapper must atomically reserve that ref's current Library head as one new version without
>    eviction. It must refuse when the ref already has five versions, exact editable capacity is
>    unavailable, the expected head/currentness changed, or the ref is ineligible. Refusal records a
>    skip and performs no target mutation. `pushProjectDocumentVersion` is forbidden on this path.
> 5. **One internal output.** The locally minted executable recipe appends one internal terminal
>    `library-version` output. It installs the exact edited snapshot as the Library head only when
>    the pre-run version reservation and expected head still match. It requests no download, writes
>    no file handle, and is absent from public recipe/provider/import/procedure grammars.
> 6. **Metadata is evidence, never authority.** The new job kind and every item carry literal
>    `executionAuthority: 'none'`. Items may retain bounded ids, digests, timestamps, version ids,
>    head tile ids, state, skip reason, and the CR8 critic receipt. They retain no image/pixel bytes,
>    provider data, goal text, credential, grant object, or consent proof. Separate Jobs, Library,
>    and tile commits are reconciled by exact ids and never described as atomic.
> 7. **Review remains human.** Rehearsal is approximate, local, advisory, ≤192 px, and never grants
>    execution. Morning Review's critic receipt only orders unsure items first. **Keep Result** is a
>    no-op on Library pixels; **Put Back Saved Version** is a labelled human button that atomically
>    swaps the recorded pre-run version into head and keeps the outgoing batch head as the new
>    alternate. Restore refuses while the document is open in an editor tab or currentness is stale.
> 8. **Existing lanes remain.** Provider seats and any ineligible/mixed/spatial/layer-target run keep
>    ADR 0028's current save-and-open flow and every existing consent. Imported recipes and provider
>    plans still cannot carry minted steps or `library-version`. Ordinary `project-batch-v1`,
>    Adaptive Batch V1, filesystem write-back, and all destructive/spatial classes are unchanged.
>
> ## Narrow supersessions
>
> - **ADR 0060 D3:** canary approval still authorizes only the canary. The new second gesture may
>   authorize the displayed count only for the closed keyless recipe subset above; all other targets
>   retain per-target review.
> - **ADR 0058:** Assignment resume still re-prepares/re-consents. The Assignment supplies scope and
>   digest only; the separate grant is never persisted and cannot resume.
> - **ADR 0028:** “No auto-enqueue” remains the default and provider behavior. The explicit second
>   button is the queue gesture for this one closed job kind after the existing canary Keep; it is
>   not auto-enqueue from Keep and does not change the fallback bridge.
> - **ADR 0030:** the minted values and exact executors are unchanged. The internal output is appended
>   by trusted local code after mint, cannot enter a saved custom recipe, and does not widen provider
>   authorship.
> - **ADR 0008 — beyond the identity the program assigned to 0075, and gated on the owner.** Its
>   Adaptive Batch V1 export-only statement is unchanged, but ADR 0008 is also the record that admits
>   “no … project-file/Library write” (`docs/adr/0008-graduated-agent-authority.md:63-67`), so a
>   distinct `project-look-rollout-v1` local job replacing Library heads under the version-first
>   contract is a real bend of it — narrowly phrased, not a deletion, and not general Project L or a
>   new provider writer. The north-star schedule row assigns 0075 only the ADR 0028/0030
>   supersessions and the 0060 D3 / 0058 amendments
>   (`.codex/north-star-canvas-reply.md:174`); this clause exceeds that identity and must be
>   approved, narrowed, or struck by the owner under §14.3 before 0075 is minted. If it is struck,
>   Phase B stays unreachable and every run keeps the ADR 0028 bridge.
>
> ## Rejection and rollback
>
> Deleting the second gesture, persisting the grant, using one canary Keep as standing consent,
> silently evicting a version, flattening an editable source, or continuing after reload are
> rejected. Disable the CR9 admission flag and every run falls back to ADR 0028; retained Library
> heads and versions remain ordinary local data.

> **REVISION (review, 2026-09-03): the ADR 0008 supersession is flagged as out-of-identity rather
> than deleted.** The program assigned 0075 the ADR 0028 §"No auto-enqueue" and ADR 0030 batch-lane
> supersessions plus the 0060 D3 / 0058 amendments; ADR 0008's Library-write prohibition
> (`docs/adr/0008-graduated-agent-authority.md:63-67`) is genuinely in CR9's way and cannot be
> silently ignored, so the clause stays in the draft, is now marked as exceeding the assigned
> identity, and §14.3 remains the owner gate for exactly that widening. A spec proposes; it does not
> decide (`.codex/north-star-canvas-reply.md` §10's own heading).

---

## 3. The decision

### 3A — Phase A: make `library-version` true before showing the promise

Phase A is an inert durable-output foundation. It exposes no new button by itself.

#### Internal executable shape

Keep public `AutomationRecipe` unchanged. Add a closed shape in proposed
`src/lib/automation/recipe/libraryVersionOutput.ts`:

```ts
export type LibraryVersionOutputStepV1 = Readonly<{
  type: 'library-version';
  version: 1;
  output: 'replace-library-head';
}>;

export type ProjectLookExecutableRecipeV1 = Readonly<{
  recipe: AutomationRecipe; // already validated, local-minted, closed subset
  steps: readonly [
    ...Array<AutomationMintedEffectAddStep | AutomationMintedAdjustmentAddStep>,
    LibraryVersionOutputStepV1,
  ];
  recipeDigest: string;
}>;
```

`parseProjectLookExecutableRecipeV1(unknown)` re-validates the base recipe, mint tag, exact digest,
all-or-nothing ledger result, nonempty mutation list, `scope === 'document'`, node-derivability,
allowed op/params, and one final sink. It refuses `operator-note`, export, photo actions, text,
colors, resize, fit, layer properties, layer scope, selections/masks/spatial steps, unknown steps,
zero/multiple/nonterminal sinks, parameter tokens, and mixed recipes. Provider-facing
`AUTOMATION_RECIPE_SCHEMA` and `AutomationRecipeStep` do not learn this type.

`recipe/runtime.ts` gains a narrow executable-step overload and an injected capability:

```ts
interface LibraryVersionOutputCapabilityV1 {
  readonly target: ProjectLookTargetBindingV1;
  commitPreparedHead(input: Readonly<{
    document: EditorDocument;
    lease: AutomationTransientDocumentLease;
    preparation: ProjectLookVersionPreparationV1;
  }>): Promise<ProjectLookVersionCommitV1>;
}
```

The loop checkpoints before `library-version`, proves at least one witnessed changed mutation,
asserts the target/lease/preparation binding, calls the capability, checkpoints after the Library
side effect with an explicit side-effect marker, and returns a metadata-only `libraryVersion`
result. It never calls `exportComposite`, never produces `AutomationExportArtifact`, never adds to
`exportFiles`, and never uses `beforeDownload`.

#### Non-evicting AX21 preparation

Add a target-explicit arm beside — not underneath and not replacing — `mintAgentRunRestorePointV1`
(`src/ui/automation/agentRun/run/agentRunRestorePointMint.ts:78`, whose five-slot
`version-slots-full` refusal at `:78-105` fires before any capture or write). The arm must leave
`MintAgentRunRestorePointDepsV1` (`:49-72`) untouched, so it is provably additive:

> **REVISION (review, 2026-09-03): the symbol was wrong.** The first draft told the lane to sit
> beside `mintAgentRunRestorePointForRunV1`, which does not exist anywhere under `src/`; the
> module's only export of that shape is `mintAgentRunRestorePointV1` (`:78`). §1C described the same
> function correctly by behaviour but never named it, so §3A was the only place the implementer was
> given a symbol, and it was unfindable. (`mintAgentRunLibraryTargetRestorePointV1` in §11 Arm M1 is
> the proposed new arm and is correct.)

```ts
type ProjectLookVersionPreparationV1 = Readonly<{
  version: 1;
  state: 'prepared';
  projectId: string;
  documentRefId: string;
  versionId: string;
  priorTileId: string;
  projectUpdatedAtAfter: number;
  preparedAt: number;
}>;
```

The new awaited function receives explicit ids/currentness, an exact snapshot ref, a caller-minted
version id, capacity result, and dependency-injected Library operations. It rechecks five slots and
capacity at call time, then calls **CR4's `pushProjectDocumentVersionIfCapacityV1`, extended in place
by Phase A** (§1L) with a head-preserving append mode that writes a version record pointing at the
**existing head tile** while requiring the expected ref/head/version count/project chain. It does not
copy the tile, replace the head, prune, or call `pushProjectDocumentVersion`. That append is the
pre-run AX21 mint. CR4's existing `'changed' | 'refused' | 'unchanged'` result shape, the current
live-tab AX21 function, and all existing copy stay unchanged.

After the exact transient recipe has changed the document, detailed editable capture provisions one
new tile. The terminal capability invokes the head-installing mode of that same extended operation,
which requires: same project/ref, head still `priorTileId`, reserved `versionId` still points to
`priorTileId`, no extra version appeared, exact project-update chain, and provisioned after tile. It
installs that tile as head **without archiving the old head again and without eviction**. A mismatch
refuses and leaves the provisioned tile for existing reconciliation. Neither mode is a second
primitive: both are modes of CR4's operation, and CR9 may add refusal reasons but not replace its
contract.

For an execution error before head commit, keep the reserved pre-run version and record the partial
state; do not automatically delete a user-visible safety point. A retry reuses the exact reservation
after reconciliation rather than consuming another slot.

#### Exact transient lifecycle

Add optional `withTransientLibrarySnapshotDocument` to the canvas/runtime action seam. It takes a
tile id and title, reuses `loadProjectDocumentSnapshotHeader` plus per-resource hydration from the
ordinary Library-open path, creates one automation-owned transient tab, returns the same fenced
lease shape as `withTransientImageDocument`, and guarantees the exact tab/resources are discarded
after the callback. Editable sources remain editable; flattened snapshots remain an honest one-
raster document. Corrupt/incomplete resources refuse. The ordinary File lifecycle is unchanged.

#### Durable job and item shapes

Add a distinct, strictly decoded plan kind:

```ts
type ProjectLookRolloutPlanV1 = Readonly<{
  kind: 'project-look-rollout-v1';
  executionAuthority: 'none';
  assignmentId: string;
  assignmentRecordDigest: string;
  projectId: string;
  projectUpdatedAt: number;
  canaryDocumentRefId: string;
  targetWitnesses: readonly ProjectLookTargetWitnessV1[]; // project order, max 23 others
  recipe: ProjectLookExecutableRecipeV1;
  excluded: readonly ProjectLookSkipV1[];
}>;

type AutomationJobLibraryVersionReceiptV1 = Readonly<{
  version: 1;
  state: 'intent' | 'prepared' | 'committed' | 'put-back';
  versionId: string;
  priorTileId: string;
  currentTileId: string | null;
  alternateVersionId: string | null;
  projectUpdatedAt: number;
  at: number;
}>;
```

Use names such as `tileId`, never forbidden `image*`/`pixel*`/`thumbnail*`/`binary*` keys. The item
stores the receipt plus CR8's optional receipt and review state; it stores no Blob, buffer, data URL,
base64, provider material, grant, or full document. The decoder is exact at every state transition:
pending has no receipt; running may hold intent/prepared; succeeded must hold committed; put-back
requires a replacement alternate pointer. A new database method writes intent before the Library
reservation, prepared after reservation, committed after head CAS, and review after a human press,
all behind the existing item/job fence.

The plan keeps an exact project `updatedAt` chain. Before each target, compute the only acceptable
current project by applying already-recorded CR9 receipts to the original ref witnesses. A known
CR9 reservation/head commit advances the chain; an unrelated project mutation, target reorder,
head change, Assignment digest change, or recipe digest change revokes execution. If Library commit
succeeds but the Jobs receipt does not, reconcile only when the exact reserved version and exact
head tile prove one state; otherwise mark the item uncertain and stop.

The coordinator observes `project-look-rollout-v1` only when its injected in-memory registry returns
a live matching grant for that job/target. Without it, return `ineligible` and leave/mark the job
parked with truthful copy. It never treats the item ledger as authority for this kind.

#### Pre-grant capacity and eligibility

Before Phase B enables the grant, inspect the exact Assignment scope in project order and classify
every non-canary ref. Runnable means: snapshot-backed; exact header/resources readable; no matching
open editor tab; project is local-only; fewer than five versions; whole-image recipe admissible;
and editable `assessProjectSnapshotCapacity` says `save-requested`. Sum the returned estimated bytes
against the same aggregate base so 23 individually passing targets cannot collectively exceed the
aggregate limit. This is a preview of admission, not a reservation: Phase A rechecks slots,
capacity, open-tab/currentness, and storage immediately before each mint. Drift becomes a named
skip before mutation.

Cloud backup is refused in V1. `LibraryProject.sync.enabled` identifies opted-in projects
(`src/lib/library/types.ts:212-263`), and any head/version mutation bumps `updatedAt`, which schedules
a backup (`src/lib/hosted/syncEngine.ts:714-726`). The current push selects only snapshot ids not
already archived remotely (`syncEngine.ts:359-378`), so CR9 cannot assume a changed head tile will
upload. A later hosted lane must prove that protocol before enabling this path.

### 3B — Phase B: one explicit, counted session grant on the kept canary

Phase B is the reachable moment. It reuses `ApplyRunToProject`, but only after Phase A and the ADR
exist.

#### Closed eligibility

Show the direct branch only when all are true:

1. `runSource === 'local-planner'` for the settled run, not merely the build default.
2. CR4 reports an explicit kept canary with a live restore/version witness and no later undo/rewind.
3. The bound Assignment parses, has `scope.kind === 'project'`, is not closed, and its digest/project
   still match.
4. `planUnservedClausesRef.current` is null/empty. If not, show those clauses first and withhold the
   direct branch.
5. `mintAgentRunRecipeV1` succeeds, and the stricter whole-image project-look compiler accepts every
   step. No partial recipe is allowed.
6. The canary belongs to that project/ref and the project has between 1 and 23 other in-scope refs.
7. Preflight returns at least one runnable target. Every excluded target and reason is visible before
   the count.

When any condition fails, render the current ADR 0028 save/open bridge with its existing copy and
behavior. Do not present the fallback as degraded CR9 execution.

#### Grant shape and lifecycle

Proposed `agentProjectLookGrant.ts` keeps this object in memory only:

```ts
type AgentProjectLookGrantV1 = Readonly<{
  version: 1;
  runId: string;
  runSource: 'local-planner';
  canaryKeepWitness: string;
  assignmentId: string;
  assignmentRecordDigest: string;
  projectId: string;
  projectUpdatedAt: number;
  orderedTargetIds: readonly string[];
  recipeDigest: string;
  grantedCount: number;
  remainingCount: number;
  grantedAt: number;
  expiresAt: number;
}>;
```

The button press creates and registers it only after a final all-condition recheck and submits the
new job in the same gesture. The job contains `executionAuthority: 'none'`; only the registry maps
the live job id to the grant. Claiming one exact target decrements in memory before the transient tab
opens. Stop/Ask Before Each/canary undo/rewind/source or digest drift/uncertainty/unmount/reload calls
one revoker and prevents the next claim. An exclusion or a capacity/slot refusal consumes no
mutation, records a skip, and removes that id from the remaining count; it does not widen the grant
to a replacement target.

#### Final copy

All sentences live in proposed `workspace/projectLookRolloutCopy.ts`; tests import constants or
template functions. Eligible copy is:

- Heading: **Do This to the Rest**
- Body: `This kept look can run on the other <N> photos in “<project>”. Each runnable photo gets a Library version before it changes.`
- Capacity state: `Checking Library space and saved versions…`
- Unserved row: `Not included: “<clause>” was not completed on the canary.`
- Full slots: `Version slots full — delete a saved version before running “<name>”.`
- Non-snapshot: `“<name>” is not a saved Library snapshot and will be skipped.`
- Open tab: `Close “<name>” in every editor tab before including it.`
- Capacity: `There is not enough local storage for an editable version of “<name>”.`
- Cloud project refusal: `Do This to the Rest is not available while “<project>” uses Cloud backup.`
- Primary button: **Do this to the other <N>**
- Pending button: **Queueing <N> Photos…**
- Empty refusal: `No other photo can run with a saved version. Use Automate Project to review a different path.`
- Expiry: `This rollout permission expired. Keep a fresh canary result before trying again.`
- Queued acknowledgement: `<N> photos queued locally. Keep this tab open; reload or sleep pauses the rollout.`

The current section title/button/copy listed in §1F remains exact on the fallback. Keeping the
canary does not itself enqueue. There is no `Keep All`, no automatic countdown, and no promise the
job runs while the device sleeps.

### 3C — Phase C: Rehearsal Sheet, advisory and bounded

Phase C owns three new modules and no durable authority. A pure eligibility/derivation module turns
each allowed recipe into the exact node stack CR1's derived-document seam accepts. A shared host:

1. creates one hidden 192 × 192 `HTMLCanvasElement` and one `Compositor` on first eligible rehearsal;
2. keeps a FIFO of at most 23 non-canary targets (24 total including canary);
3. on one idle callback, loads one composite, downsamples it with a reusable typed-array buffer,
   constructs one single-raster Document at tile dimensions, applies the CR1 derivation, renders,
   encodes one bounded preview Blob, then releases full source and GL inputs before the next target;
4. aborts via generation token when recipe/project/exclusions change or the component unmounts;
5. cancels the queue and permanently reports unavailable for that sheet on `webglcontextlost`;
6. disposes the shared Compositor only when its last lease releases; and
7. never acquires document isolation, writes the editor store/history, opens a tab, calls a provider,
   or creates a durable raster record.

The Rehearsal Sheet starts before the grant because it is pure advice. Tiles arrive progressively in
project order. Pointer hover and keyboard focus both reveal the existing before thumbnail; phone
gets a labelled **Preview Before** toggle. A labelled **Exclude “<name>”** button narrows the pending
target set; pressing it again as **Include “<name>”** restores only if eligibility is still current.
Exclusion state is session-local before queue. On submission it becomes a metadata-only skipped
item so the Jobs ledger accounts for the full Assignment scope.

Copy:

- Heading: **Rehearsal Sheet**
- Progress: `Rehearsed <done> of <total> photos.`
- Footer: `Rehearsal is approximate and whole-image only. The run is exact, and every changed photo gets a Library version first.`
- Context loss: `Rehearsal unavailable. You can still run from the kept canary.`
- Tile pending: `Waiting to rehearse “<name>”…`
- Excluded: `“<name>” will be skipped.`
- Before control: `Preview “<name>” before this look`

“Exact” in the footer describes execution and version binding, not pixel equivalence to the scaled
tile. If an op is not safe to derive at 192 px, the whole direct recipe is ineligible; rehearsal
never shows a partial look.

### 3D — Phase D: Morning Review as a distinct Cull source

Extend `cullRequest` (`src/state/libraryStore.ts:142`) to a discriminated union that keeps every
field the current shape carries, so existing readers compile and behave unchanged:

```ts
type CullRequest =
  | Readonly<{ source: 'library'; projectId: string; initialIndex: number }>
  | Readonly<{ source: 'review'; projectId: string; jobId: string; initialIndex: number }>;
```

> **REVISION (review, 2026-09-03): both arms carry `initialIndex`, or Phase A cannot typecheck.**
> The first draft gave the `review` arm `initialOrdinal` instead. `CullMode.tsx` reads
> `cullRequest?.initialIndex ?? 0` directly (`src/ui/projects/CullMode.tsx:109`), and that read is a
> TypeScript error the moment a union member lacks the property — so Phase A, which owns the type
> (`src/state/libraryStore.ts:142`), would have broken a file only Phase D may edit and killed the
> green-intermediate-commit promise in rule 8. Keeping `initialIndex` on both arms leaves
> `CullMode.tsx` compiling and behaving byte-identically until Phase D adds the review branch. In the
> `review` arm `initialIndex` is the starting row of the **review projection**, not a project-order
> index; the ordinal shown to the person is derived from the job item, never from this field. The
> other two readers were re-checked and are safe either way: `CanvasView.tsx:1343,7444` use
> truthiness only, and `ProjectDetail.tsx:1018` calls the unchanged `openCull(project.id, 0)`.

`openCull(projectId, initialIndex)` continues to produce the normal branch and now stamps
`source: 'library'` (`src/state/libraryStore.ts:672-674`, otherwise unchanged). Add human-only
`openCullReview(projectId, jobId, initialIndex)`; it conveys navigation intent, not restore
authority. The Jobs card exposes **Review <N> Results** (or **Review <N> Unsure Results** when CR8
has unsure items) only when decoded committed version receipts exist.

For `source: 'review'`, derive rows from decoded job items, not live project order. Filter to
committed/put-back receipts, sort CR8-unsure first then ordinal, and show skipped/uncertain counts in
the header. Before rendering each row, reconcile the exact project/ref/current-head/alternate
pointer. A mismatch disables Put Back and says why; it never guesses from title or ordinal.

On first review render, dynamically import `AgentDiffViewer`. Load the current head composite and
the receipt's alternate composite with `loadProjectDocumentComposite`, adapt each `PixelBuffer` to a
bounded object URL, mount the wipe, prefetch the next two pairs, and revoke URLs on eviction/close.
No data URL or raster is written to Jobs. Context/load failure leaves labelled Keep/Put Back
controls and an honest unavailable comparison; it never chooses for the person.

Decision behavior:

- **Keep Result** writes only metadata-only `reviewDecision: 'kept'` and advances. It performs no
  Library document mutation.
- **Put Back Saved Version** first scans every app document tab, then synchronously rechecks that
  refusal immediately before calling the safe restore CAS. The CAS requires the receipt's current
  head and alternate version, swaps them, returns the newly generated alternate-version id and
  updated head, and writes `reviewDecision: 'put-back'` plus that pointer. It then advances.
- The outgoing batch head remains a Library version. A later labelled **Put Back Batch Result** can
  use the returned pointer under the same checks; no special hidden undo stack is claimed.
- An open tab, stale head, missing tile/version, corrupt receipt, failed CAS, or failed Jobs receipt
  leaves the row unresolved and focused with an error. It never advances on failure.

Final review copy lives in `cullReviewCopy.ts`:

> **REVISION (review, 2026-09-03): "Restore" is not a program string.** North-star §11 item 3
> fixes one verb per action class across the whole
> program: approve what the canvas is showing (pre-commit) = **Approve**; post-commit verdict
> on an already-applied edit = **Keep**, never a pre-commit control — Morning Review's
> **Keep Result** is exactly that post-commit verdict; return-to-committed =
> **Back to Review**; cancel-and-close =
> **Cancel**; reopen-a-saved-version = **Put Back** — and states plainly that “‘Restore’ is not a
> string”. The reverse action was drafted as **Restore Batch Result**; it reopens a saved version, so
> it is now **Put Back Batch Result** wherever it appears (§3D, §5.7). The internal names
> (`restoreProjectDocumentVersion`, the safe-restore CAS wrapper) are code, not copy, and keep their
> current names.

> **REVISION (verb pass, 2026-09-03): the program verb for a pre-commit act is Approve, not Keep.** An earlier north-star draft said "commit = Keep" and this spec copied it. North-star § 11 item 3 was corrected on 2026-09-03, and cr1 § 3.6 now carries two rows: **Approve** is the pre-commit act of applying what the canvas is showing, and **Keep** is only a verdict on an edit that has already been applied. Pre-commit occurrences of Keep in this spec now read Approve; post-commit Keep is unchanged, and no existing Approve control is relabelled. CR9 has no pre-commit Keep of its own: Morning Review's **Keep Result**, the canary Keep and **Put Back** all judge work that has already been applied, so every string below is unchanged.

- Heading: **Morning Review**
- Banner: `Keep changes nothing. Put Back restores the saved Library version, and the batch result stays available in Versions.`
- Buttons: **Keep Result**, **Put Back Saved Version**, **Put Back Batch Result**
- Review legend: `← → navigate · P focus Keep · X focus Put Back · Enter choose · Esc close`
- Open refusal: `Close “<name>” in every editor tab before putting it back.`
- Stale refusal: `“<name>” changed after this batch. Review its current Versions instead.`
- Wipe unavailable: `Before-and-after comparison is unavailable for “<name>”. No decision was made.`
- Keep announcement: `Kept “<name>”. <N> results remain.`
- Put-back announcement: `Put back the saved version of “<name>”. The batch result remains in Versions.`
- Complete: `Morning Review complete. <kept> kept, <putBack> put back, <skipped> skipped.`

Normal Cull continues to import `cullKeyAction`; review mode imports a separate
`cullReviewKeyAction`. Arrow keys navigate, Escape closes, P focuses Keep Result, X focuses Put Back,
and Enter/Space are deliberately not swallowed so the focused labelled button receives the native
press. Star ratings, Pick/Reject, Space-next, and their current legend do not render in review mode
and do not change in library mode.

### 3E — Follow-on: one outcome metric, after A–D prove the sink

This is a later spec/owner-owned cut, not implementation scope here. Mint
`AdaptiveGoalEnvelopeV2` with exactly one new operation:

```ts
type AdaptiveGoalOperationV2 = Readonly<{
  operation: 'set-exposure';
  min: number;
  max: number;
}>;
type AdaptiveGoalPostconditionV2 = Readonly<{
  metric: 'luminance-p50';
  target: number;
  toleranceBp: number;
}>;
```

The human-kept canary's local `luminance-p50` becomes the target. For each transient target,
evaluate exposure at parser-clamped bounds, run a deterministic secant step only when the bracket is
valid, otherwise bisect, and stop after at most six renders or on tolerance. Record every tried
value/measurement as bounded numeric evidence, never hidden reasoning. If monotonicity/bracketing
fails, skip that target; do not apply the canary's raw exposure value. Rehearsal uses the resolved
per-target value only after the same solver succeeds. Temperature, warmth, vignette, ΔE, named
recall, “Like This,” and multi-metric coordinate descent remain later work.

---

## 4. Phone form

At **375 × 812**, CR9 inherits CR1's phone workspace contract; it does not create a second mobile
shell **and it introduces no third posture**. The rollout is presented **inside the ordinary
full-height review sheet** — CR1's `review` mode — as one more disclosure in that sheet's scrolling
body.

> **REVISION (review, 2026-09-03): the ≤72dvh rollout sheet is deleted.** North-star §11 item 13
> rules: “cr9's rollout sheet is presented inside the
> ordinary review sheet; no third phone posture.” CR1's `AgentWorkspaceSheetMode` union is exactly
> `'review' | 'peek'` (`.codex/cr1-canvas-reply.md` §4, `type AgentWorkspaceSheetMode = 'review' | 'peek'`), AppShell holds one
> `{ mode, insetPx }` state and applies it in a single commit, and CR1's tests reject a modal dialog
> over an operable background — so a 72dvh sheet with the canvas live behind it and the CR4 chip
> visible is a posture the isolation snapshot does not model. CR9 requests no addition to that union.
> The consequence is concrete: on phone the canvas is **not** visible behind the rollout, the
> kept-canary chip is reachable by closing the sheet or through the sheet's own summary line, and the
> rehearsal grid scrolls inside the review sheet's existing body.

1. **Entry.** After Keep, the eligible **Do This to the Rest** disclosure appears immediately below
   the CR4 chip as one full-width, 44 px minimum labelled button inside the review sheet. It never
   opens from hover. Expanding it moves focus to the disclosure heading; collapsing returns focus to
   that button. It expands in place — it neither opens a sheet nor requests a sheet-mode change.
2. **Layout.** The rollout renders in the review sheet's existing scrolling body under its own
   heading; CR9 adds no sheet, no height rule, no backdrop and no isolation change. Its footer row —
   the exact current count and **Do this to the other N** — sticks to the bottom of that body inside
   the sheet's existing safe-area padding, never as a second fixed layer over the app. No horizontal
   page scroll and no canvas resize/layout shift.
3. **Preflight first.** Unserved clauses and ineligible target reasons precede the grid. The primary
   button remains disabled while currentness/capacity is being checked and whenever zero runnable
   targets remain. A disabled control has adjacent explanatory text; colour alone carries no state.
4. **Rehearsal grid.** Two columns; each tile's rendered edge is at most 160 CSS px and its backing
   raster remains at most 192 px. Pending, ready, excluded, and unavailable states keep the same tile
   dimensions. There is no hover dependency: each ready tile has labelled **Preview Before** and
   **Exclude “name”** buttons. Preview is reversible presentation only; exclusion narrows the count.
5. **Grant.** The footer button repeats the live count after every exclusion. Its single press is the
   grant/submit gesture. It does not also close the sheet or claim completion; focus moves to the
   queued acknowledgement/Jobs link. The phone must stay awake/open just like current local Jobs.
6. **Morning Review.** It remains Cull's full-screen overlay. The wipe stage uses all available space
   above a fixed action bar. **Keep Result** and **Put Back Saved Version** are separate, labelled,
   44 px minimum controls. The wipe divider may drag; the image stage itself has no swipe, fling,
   double-tap, or long-press decision. After a successful button press, focus moves to the equivalent
   button for the next row; on refusal it stays on the failed button.
7. **Reduced motion/data.** Respect `prefers-reduced-motion`: tiles appear without ripple/fade and
   the wipe does not animate after a put-back. The scheduler still serializes work. Rehearsal object
   URLs and next-two review pairs are released when the disclosure collapses, the sheet closes, or
   the lightbox closes.
8. **Rotation/resizing.** Orientation change may change columns but never rerun a completed
   rehearsal tile. The item id + recipe digest keys the cache; a digest/currentness change clears it.

Phone acceptance is not inferred from desktop component tests. The implementation must exercise a
real coarse-pointer 375 × 812 browser path in the CR9 e2e and retain the existing phone Cull pins in
`tests/e2e/projects-responsive.home-library.spec.ts`.

## 5. Keyboard and screen-reader form

1. **Focus order.** Kept-canary chip → rollout disclosure → unserved/exclusion list → rehearsal tiles
   in project order → the grant button in the disclosure's footer row. No roving focus is required for the small grid; native Tab
   order is stable as asynchronous tiles settle.
2. **Rehearsal controls.** Tile figures are named `Rehearsal for “<name>”`. **Preview Before** is a
   pressed toggle; focus is the exact twin of pointer hover. **Exclude/Include** is a labelled
   `type="button"` with `aria-pressed`; it updates the count but never starts work.
3. **Progress announcements.** Do not announce every tile. Announce only at settled batches (first
   tile, then every four, completion, unavailable) using `Rehearsed <done> of <total> photos.` A
   generation change cancels stale text. **Which channel depends on where the sheet is mounted:** the
   rehearsal sheet inside Agent Run speaks through CR1's landed agent-agnostic CanvasView announcer,
   because the editor canvas is mounted there; a rehearsal rendered inside Cull speaks through Cull's
   own region (§5.5). No sixth persistent CanvasView live region is added — `CanvasView.tsx:7016-7037`
   keeps exactly five.

   > **REVISION (review, 2026-09-03): announcements are routed per surface.** The first draft sent
   > both rehearsal progress and Morning Review row changes through the CR1 CanvasView channel while
   > §4.6 kept Morning Review inside Cull's own full-screen modal. North-star §11 item 13 settles
   > it: Cull's own live region for Morning Review, the CR1 channel only while the editor canvas is
   > mounted.
4. **Grant.** The primary button's accessible name contains the exact count. Its description names
   Library version first, local-only execution, and the tab-open requirement. Disabled reasons use
   `aria-describedby`; loading uses `aria-busy`, not a changing button name alone.
5. **Morning Review region.** The Cull root keeps its modal dialog/focus trap
   (`src/ui/projects/CullMode.tsx:448-460`). Its accessible name is **Morning Review for
   “<project>”**. Phase D adds **one polite `aria-live` region owned by the Cull overlay**, rendered
   inside the Cull dialog and unmounted with it, and every Morning Review announcement goes through
   it. That is not a sixth CanvasView region: CanvasView's five persistent regions
   (`CanvasView.tsx:7016-7037`) are untouched, and the Cull region exists only while the overlay is
   open. Normal `source: 'library'` Cull renders no live region and is unchanged. On row change it
   says:
   `Result <ordinal> of <total>, “<name>”, <critic summary or “no critic concern”>. Wipe at <percent> percent.`

   > **REVISION (review, 2026-09-03):** Cull ships no `aria-live` region today (grep over
   > `src/ui/projects/CullMode.tsx` returns none), so this is an addition Phase D owns, not a channel
   > to consume. It is mandated by north-star §11 item 13 and is scoped to the review source.
6. **Wipe.** Reuse `AgentDiffViewer`'s `role="slider"`, Arrow/Home/End controls, value text, and 44 px
   coarse-pointer divider. Focus/keyboard on the wipe never resolves Keep or Put Back.
7. **Review keys.** Left/Right navigate. P focuses **Keep Result**. X focuses **Put Back Saved
   Version** (or **Put Back Batch Result** after a swap). Enter/Space activates only the focused
   labelled button. Escape closes. Tab/Shift+Tab remain in the focus trap. Text-entry targets and
   stacked Radix dialogs retain their current exemptions.
8. **Decision announcements.** After the Library and Jobs receipts both settle, use the final copy in
   §3D, through the Cull-owned region in §5.5. Never announce success after only the Library CAS or
   only the Jobs write. A refusal is a `role="alert"` inside the Cull overlay and leaves focus in
   place.
9. **Normal Cull.** `cullKeyAction`, `CULL_SHORTCUT_HINTS`, Pick/Reject aria labels, rating keys, and
   auto-advance stay unchanged. The source discriminator chooses the key map before installing the
   listener; review code never intercepts a normal Cull event.
10. **Critics.** CR8's closed prose is appended as description, never as a button name and never as a
    selected default. “Unsure first” is stated once in the header and reflected in counter order.

---

## 6. Byte contract

The root decision follows `docs/agents/bundle-audit.md:77-125`, and the byte **rule** is north-star
§4.9's measured rule (`.codex/north-star-canvas-reply.md:127-142`): every fence stays green, the boot
shape guard and precache root set are unchanged, and any eager delta is measured, stated, and capped
by bundle-audit §5's 2 kB escalation threshold. CR9 asserts no private byte-identity gate.

| Slice | Fetcher/root | Planning estimate (gzip) | Contract |
|---|---|---:|---|
| **A-eager: the Library reservation/CAS and its types** | **Entry-eager** — `src/lib/library/libraryDb.ts` declares itself “reachable from the eager entry chunk” (`:101-108`); `projectDocuments.ts` and `libraryStore.ts` are statically imported by the eager `CanvasView.tsx` / `CanvasActionsContext.tsx` | +0.5–1.5 kB, **eager** | **First-class gate, not “may not move materially”.** Measure entry and boot before/after and print both. Keep this slice to the transaction primitive alone — every CR9 caller, type guard, decoder, controller and copy string lives in an on-demand module. Over 2 kB eager stops the lane for orchestrator review. Nothing here may be dormant on `main`: the four phases ship as one stack (rule 8) so Phase B's consumer lands on the same merge |
| A-lazy: runtime/type/decoder switches | Existing Jobs/recipe callers; heavy target sink dynamically imported | +5–9 kB | `src/lib/automation/project/jobs/**` carries **no** pin today and no source declaration of its chunk; the lane must attribute it with bundle-audit before landing and report which root actually absorbed it |
| B: grant/compiler/controller/copy | `agent-project-lazy/` | +5–8 kB | Loaded only after an eligible terminal run opens the disclosure. Pins are handed up in §13, not written here |
| C: rehearsal derivation/host/sheet | `agent-project-lazy/` | +7–12 kB | Same family root; `Compositor` is reused, not duplicated; first rehearsal gesture/import owns fetch. Pins handed up in §13 |
| D: review projection/adapters/copy | `cull-lazy/` | +6–10 kB | `AgentDiffViewer` stays a dynamic import and must not merge into cull until review opens. Pins handed up in §13 |
| Total | Eager Library primitive + Agent family + non-Agent Cull | **+23–39 kB estimated, of which ≤1.5 kB eager** | This is an XL warning, not permission. Measure each phase; any >2 kB lane delta stops for orchestrator review |

> **REVISION (review, 2026-09-03): the eager hazard is now named, and the pins are gone.** The first
> draft charged all of Phase A to “existing Jobs/recipe callers” with the contract
> “Entry/boot/install-precache may not move materially”, which hid two facts. First, `libraryDb.ts`
> says in its own source that it is entry-eager (`src/lib/library/libraryDb.ts:101-108`), so Phase A's
> reservation and CAS are eager bytes with no reachable consumer until Phase B — the dormant-code
> trade `AGENTS.md:588-596` calls the worst in the repo and north-star §4.9 explicitly forbids. Rule 8
> answers it by shipping the four phases as one stack; this row answers the rest by making the
> measured entry/boot delta a gate and confining the eager surface to the primitive. Second, “exact
> `agent-project` pins” and “exact `cull-mode` pins” were CR9's to write, which under the A → C → B → D
> order would have landed Phases C and B unpinned — `manualChunkForPinnedSource` returns null for an
> unpinned source, so those modules fall through to an unmeasured install-precached `assets/` chunk,
> the exact failure documented at `vite.config.ts:487-505`. North-star §11 item 7 removes the problem
> by removing the authority: **no CR9 phase edits `vite.config.ts`**, no intermediate CR9 commit is
> asserted against the bundle gate, and the gate runs once at integration after the orchestrator's
> pin commit.

No build was run in planning because concurrent heavy suites were forbidden. Implementation records
all five before/after figures: entry, boot, install-precache, Agent on-demand family, non-Agent
on-demand; it also reports `agent-project-lazy/` and `cull-lazy/` individually. Start with the dated
331.42/355 kB Agent figure only as comparison history, never as the “before” measurement.

**No new root requested, and no pin written here.** `agent-project-lazy/` and `cull-lazy/` already
exist (`scripts/check-bundle-budget.ts:625-699`) and `CullMode.tsx` is already pinned to `cull-mode`
(`vite.config.ts:239`). CR9 edits neither `vite.config.ts` nor `scripts/chunk-policy.ts`,
`scripts/sw-build.ts`, `scripts/check-bundle-budget.ts`, or their exact-list tests. Every phase lists
the exact paths of the modules it creates, and §13 hands that list up; the orchestrator adds the
`MANUAL_CHUNK_SOURCE_PINS` entries in one post-merge commit per wave. If any source cannot reside in
those roots without crossing a precache static-import boundary, stop and request a new root by name
plus the five registration files; do not let Rollup mint an unmeasured `assets/` chunk.

**Hazards:**

- No image/icon/model/font asset is added. Reuse existing Lucide icons or text buttons.
- No CR9 raster, hidden canvas, Blob URL, or rehearsal tile enters the service-worker precache.
- A precached module may `await import()` an on-demand target controller; it may not statically import
  one (`docs/agents/bundle-audit.md:107-115`).
- `AgentDiffViewer` remains loaded by an explicit dynamic import only after Morning Review opens.
- Pin existence is the orchestrator's post-merge commit to verify; CR9 must simply not move or rename
  a file after handing up its path list, because a pin naming a path that does not exist fails
  `evaluateSourcePathPinExistence`.
- Dormant eager bytes are the hazard this lane is most likely to create. Before landing, answer
  AGENTS.md's test out loud for the A-eager row: **can a user reach the bytes we just charged them
  for?** On the CR9 stack the answer is yes only because Phase B ships with it.
- A split chunk does not erase aggregate bytes. If the measured total exceeds 2 kB, apply the fixed
  order: gesture-gate, deduplicate, then escalate. Never raise a budget fence in this lane.

## 7. Parity

**None.** CR9 adds no editor command id, no Agent tool, no provider declaration, and no change to an
existing command's `agent-run` / `reviewed-local` / `manual-only` tier. The internal
`library-version` output is not an editor command and must not gain a row in
`src/lib/automation/agent/agentCommandParityDecisions.ts`. The implementation still runs
`npm run agent:parity:check`; if any command surface changes, stop and obtain an owner decision rather
than inventing a tier.

---

## 8. Scope — file ownership

These lists are exhaustive. Tests may be created only at the explicitly named proposed paths.

### Phase A owner — durable version output and inert job support

May edit existing:

- `src/lib/library/libraryDb.ts`
- `src/lib/library/libraryDb.test.ts`
- `src/lib/library/projectDocuments.ts`
- `src/lib/library/projectDocuments.test.ts`
- `src/state/libraryStore.ts`
- `src/state/libraryStore.test.ts`
- `src/ui/automation/agentRun/run/agentRunRestorePointMint.ts`
- `src/ui/automation/agentRun/run/agentRunRestorePointMint.test.ts`
- `src/lib/automation/recipe/runtime.ts`
- `src/lib/automation/recipe/runtime.test.ts`
- `src/lib/automation/recipe/runtime.projectBatch.test.ts`
- `src/lib/automation/project/jobs/types.ts`
- `src/lib/automation/project/jobs/types.test.ts`
- `src/lib/automation/project/jobs/database.ts`
- `src/lib/automation/project/jobs/database.test.ts`
- `src/lib/automation/project/jobs/projectBatchPlan.ts`
- `src/lib/automation/project/jobs/projectBatchPlan.test.ts`
- `src/lib/automation/project/jobs/projectBatchExecutor.ts`
- `src/lib/automation/project/jobs/projectBatchExecutor.test.ts`
- `src/lib/automation/project/jobs/coordinator.ts`
- `src/lib/automation/project/jobs/coordinator.test.ts`
- `src/lib/automation/project/jobs/index.ts`
- `src/automationRuntime/AutomationJobCoordinatorProvider.tsx`
- `src/automationRuntime/AutomationJobCoordinatorProvider.test.ts`
- `src/ui/canvas/hooks/useDocumentIO.ts`
- `src/ui/canvas/hooks/useDocumentIO.test.tsx`
- `src/ui/canvas/CanvasActionsContext.tsx`
- `src/ui/canvas/CanvasView.tsx` — only the minimal exact-transient action wiring after CR1 rebase
- `src/lib/automation/agent/canvasPort.ts` — only the optional action type if both interfaces require it

May create:

- `src/lib/automation/recipe/libraryVersionOutput.ts`
- `src/lib/automation/recipe/libraryVersionOutput.test.ts`
- `src/lib/automation/project/jobs/projectLookRolloutPlan.ts`
- `src/lib/automation/project/jobs/projectLookRolloutPlan.test.ts`
- `src/lib/automation/project/jobs/libraryVersionOutput.contract.test.ts`

Phase A also owns the `cullRequest` discriminated type and `openCullReview` store action in
`libraryStore.ts` so Phase D does not overlap that file. It must leave the new review action inert.

> **REVISION (review, 2026-09-03): Phase A still may not touch `CullMode.tsx`, so the union carries
> `initialIndex` on both arms.** With the first draft's `initialOrdinal`-only review arm, Phase A's
> type change alone broke `CullMode.tsx:109` (`cullRequest?.initialIndex ?? 0`) — a Phase D file —
> and no intermediate A commit could typecheck. §3D now defines both arms with `initialIndex`;
> `CullMode.tsx` compiles untouched until Phase D. If a later rebase makes that impossible, the
> fallback is explicit and narrow: Phase A may make **one** edit in `src/ui/projects/CullMode.tsx`,
> narrowing the read on `source === 'library'`, and nothing else in that file.

### Phase C owner — unmounted rehearsal foundation

May create only:

- `src/lib/automation/agent/project/agentProjectRehearsal.ts`
- `src/lib/automation/agent/project/agentProjectRehearsal.test.ts`
- `src/ui/automation/agentRun/project/agentProjectRehearsalHost.ts`
- `src/ui/automation/agentRun/project/agentProjectRehearsalHost.test.ts`
- `src/ui/automation/agentRun/project/RehearsalSheet.tsx`
- `src/ui/automation/agentRun/project/RehearsalSheet.test.tsx`

It imports CR1's landed pure derivation through the smallest adapter inside
`agentProjectRehearsal.ts`; it does not edit CR1 files. If the actual CR1 API cannot serve the closed
recipe subset, record a deviation and withhold rehearsal/direct eligibility rather than cloning it.

### Phase B owner — eligibility, counted grant, and Agent Run mount

May edit existing:

- `src/ui/automation/agentRun/AgentRunWorkspace.tsx`
- `src/ui/automation/agentRun/run/AgentRunDecisionRegion.tsx`
- `src/ui/automation/agentRun/run/AgentRunDecisionRegion.membership.test.ts`
- `src/ui/automation/agentRun/workspace/ApplyRunToProject.tsx`
- `src/ui/automation/agentRun/workspace/ApplyRunToProject.test.tsx`
- `src/ui/automation/agentRun/workspace/copy.ts`
- `src/ui/automation/agentRun/workspace/copy.policy.test.ts`

May create:

- `src/lib/automation/agent/project/agentProjectLookGrant.ts`
- `src/lib/automation/agent/project/agentProjectLookGrant.test.ts`
- `src/automationRuntime/agentProjectLookRolloutController.ts`
- `src/automationRuntime/agentProjectLookRolloutController.test.ts`
- `src/ui/automation/agentRun/workspace/projectLookRolloutCopy.ts`
- `src/ui/automation/agentRun/run/AgentRunDecisionRegion.projectLook.test.tsx`

Only Phase B modifies the CR4/Decision-region overlap, after rebase. It lazy-loads the Phase C sheet
and target controller; it does not add rehearsal code inline to `AgentRunWorkspace.tsx`.

### Phase D owner — Morning Review, bundle pins, e2e, docs, and integration

May edit existing:

- `src/ui/projects/CullMode.tsx`
- `src/ui/automation/jobs/automationJobsViewModel.ts`
- `src/ui/automation/jobs/automationJobsViewModel.test.ts`
- `src/ui/automation/jobs/AutomationJobsDialog.tsx`
- `src/ui/automation/jobs/AutomationJobsDialog.test.ts`
- `tests/e2e/agent-run.browser.spec.ts`
- `tests/e2e/touch-agent-run.browser.spec.ts`
- `tests/e2e/automation-jobs.home-library.spec.ts`
- `tests/e2e/projects-culling.home-library.spec.ts`
- `tests/e2e/projects-responsive.home-library.spec.ts`
- `docs/manual/project-hub.md`
- `CHANGELOG.md`

> **REVISION (review, 2026-09-03): three files left Phase D's list.** `vite.config.ts` is the
> orchestrator's from cr2 onward (north-star §11 item 7; §6 and §13). `docs/AUTOMATION.md`,
> `docs/manual/agent-run.md` and `docs/manual/automation-recipes.md` belong to the program's
> end-of-train docs lane (§11 item 11); CR9 hands up its paragraph in §13 instead of
> editing them. `docs/manual/project-hub.md` and `CHANGELOG.md` are not on either orchestrator list
> and stay with Phase D.

May create:

- `src/lib/automation/project/jobs/morningReview.ts`
- `src/lib/automation/project/jobs/morningReview.test.ts`
- `src/ui/projects/cullReviewKeys.ts`
- `src/ui/projects/cullReviewKeys.test.ts`
- `src/ui/projects/cullReviewComposite.ts`
- `src/ui/projects/cullReviewComposite.test.ts`
- `src/ui/projects/cullReviewCopy.ts`
- `src/ui/projects/cullReviewCopy.policy.test.ts`
- `src/ui/projects/CullMode.review.test.tsx`
- `tests/e2e/canvas-reply-project-rollout.home-library.spec.ts`

> **REVISION (review, 2026-09-03): `CullMode.tsx` has no test, so Phase D writes its first one.** A
> grep across `src/` and `tests/` finds `CullMode` only in `CullMode.tsx`,
> `src/ui/canvas/optionalSurfaceLoader.test.ts`, `CanvasView.tsx`, `nudgeListenerPhase.test.ts`,
> `useCanvasInteraction.ts`, `libraryStore.ts`, `cullKeys.ts` and
> `tests/e2e/projects-responsive.home-library.spec.ts` — no component test anywhere. Without one,
> acceptance items 21–22 and 24 (source discriminator picks the key map, the review legend replaces Cull's,
> normal Cull unchanged) are provable only in extracted helpers plus Playwright at the serial gate,
> leaving the component branch unguarded for the whole lane. `CullMode.review.test.tsx` must assert
> the source discriminator, the review legend and action bar, the Cull-owned live region, and that
> `source: 'library'` still renders the current legend and Pick/Reject byte-identically.
> `src/ui/canvas/optionalSurfaceLoader.test.ts` is an exact source reader of `CullMode.tsx`
> (`optionalSurfaceLoader.test.ts:20`) and must be reviewed after any edit to that file.

### Negative ownership — do not touch

- `PLAN.md`, `.codex/README.md`, all `docs/adr/**`, and every other `.codex/**`: orchestrator owns
  status/index/ADR minting; sibling specs own their own historical record.
- The positive files of CR1, CR4, and CR8 except the explicit integration overlaps in the table
  below. In particular, do not rewrite CR1's derived-preview primitive, CR4's Keep/chip grant
  semantics, or CR8's critic evaluator/receipt/decoder. Consume their landed APIs after rebase.

> **REVISION (review, 2026-09-03): the blanket sentence is replaced by an explicit shared-file
> table.** With the sibling specs now readable, at least fifteen paths sit in CR9's positive list
> **and** a sibling's, and “rebase and preserve their tests” never said who wins a semantic conflict.

**Shared-file table (CR9 lands last on every row; the sibling's semantics win).** The permitted CR9
edit is stated per row. Anything beyond it — changing a sibling's exported shape, its copy, its
lifecycle, or one of its assertions — is an **orchestrator stop**, not a local resolution.

| Path | Owning sibling | CR9 phase | Permitted CR9 edit |
|---|---|---|---|
| `src/lib/library/libraryDb.ts` (+ `.test.ts`) | CR4 (§8 Half A) | A | Add the head-preserving append mode and expected-head CAS **to CR4's `pushProjectDocumentVersionIfCapacityV1`** (§1L); add refusal-reason members; add new test cases. No second primitive, no edited CR4 assertion |
| `src/state/libraryStore.ts` (+ `.test.ts`) | CR4 (§8 Half A) | A | Append the `cullRequest` union discriminant, `openCullReview`, and a pass-through for the extended primitive's result. No change to CR4's exposed result shape |
| `src/ui/automation/agentRun/run/agentRunRestorePointMint.ts` (+ `.test.ts`) | CR4 (§8 Half A) | A | Add `mintAgentRunLibraryTargetRestorePointV1` beside `mintAgentRunRestorePointV1`; leave `MintAgentRunRestorePointDepsV1` and the live-tab arm untouched |
| `src/lib/automation/project/jobs/types.ts`, `database.ts`, `coordinator.ts`, `projectBatchExecutor.ts` (+ their tests) | CR8 (§8.2, *Jobs contract/execution/persistence*) | A | Append the `project-look-rollout-v1` kind, its receipt, its decoder arms and its grant-gated observation to CR8's landed shapes. Never re-open CR8's critic receipt or its decoder |
| `src/lib/automation/recipe/runtime.ts` (+ `.test.ts`) | CR8 (§8.2, *Jobs contract/execution/persistence*) | A | Add the narrow executable-step overload and injected capability. No change to the `export` arm or CR8's additions |
| `src/ui/automation/jobs/automationJobsViewModel.ts`, `AutomationJobsDialog.tsx` (+ tests) | CR8 (§8.2, *Jobs contract/execution/persistence*) | D | Add the review CTA and its gating. Consume CR8's decoded receipt; never recompute a verdict |
| `src/ui/canvas/CanvasView.tsx`, `src/ui/canvas/CanvasActionsContext.tsx` | CR1, then CR8 (CR1 §8, *Agent Run lifecycle…*; CR8 §8.2, *Guard integration*) | A | **One additive seam only** — the optional exact-transient action wiring. No import from `src/lib/automation/agent/**` or Agent Run UI; no lifecycle rewrite |
| `src/ui/automation/agentRun/AgentRunWorkspace.tsx` | CR1 (§8), then CR4 (§8 Half A) | B | One new conditional mount of the lazily loaded rollout controller. No change to lease/source-gate/peek registration or Instant admission |
| `src/ui/automation/agentRun/run/AgentRunDecisionRegion.tsx` (+ `.membership.test.ts`) | CR1 (§8) | B | Pass `planUnservedClausesRef` down and add the CR9 branch at the existing `ApplyRunToProject` mount; update the membership pin only if CR9's component becomes a pinned region member |
| `src/ui/automation/agentRun/workspace/copy.ts` | CR1 (§8), CR4 (§8 Half A), CR8 (§8.2) | B | **Append-only new constants.** No edit to an existing sentence. The final `copy.policy.test.ts` pass belongs to the orchestrator integration lane (§11 item 11); CR9 may add cases but must expect that lane to own the file at integration |
| `src/ui/automation/agentRun/workspace/ApplyRunToProject.tsx` (+ `.test.tsx`) | CR9 Phase B | B | Full ownership, with the §1F string-pinning commit landing **before** the eligible branch |
- `src/lib/automation/agent/agentEditCritic.ts` and its tests: CR8 owns evaluation; CR9 consumes the
  decoded receipt only.
- `src/ui/automation/agentRun/AgentDiffViewer.tsx` and tests: reuse by dynamic import; no fork.
- `src/lib/shell/cullKeys.ts`, `src/lib/shell/cullKeys.test.ts`, and keymap copy: normal Cull remains
  byte-identical; review gets a separate mapper.
- `src/lib/automation/recipe/recipeTypes.ts`, provider recipe schemas, recipe import/storage codecs,
  `agentProviderTurn.ts`, provider transports, MCP/tool manifests, command manifest, and parity
  decisions: `library-version` is internal and no provider/tool grammar widens.
- `src/lib/automation/project/jobs/goalEnvelope.ts`, `adaptiveResolver.ts`,
  `useAutomationRuntime.ts`, and `src/engine/ops/registry.ts`: the one-metric V2 is follow-on.
- `src/lib/hosted/syncEngine.ts`, Cloud-backup codecs/functions, and control-plane code: V1 refuses
  sync-enabled projects rather than guessing at remote-head semantics.
- `vite.config.ts`, `scripts/chunk-policy.ts`, `scripts/sw-build.ts`,
  `scripts/check-bundle-budget.ts`, their tests, and service-worker lists: existing roots suffice, and
  from cr2 onward every exact pin is the orchestrator's post-merge commit (north-star §11 item 7).
  A newly needed root is an orchestrator transaction.
- `docs/AUTOMATION.md`, `docs/manual/agent-run.md`, `docs/manual/automation-recipes.md`, and
  `docs/manual/accessibility.md`: the program's end-of-train docs lane owns them (§11 item 11). CR9
  hands up its paragraph in §13.
- Project ingest, Assignment stores, AX17 fan-out conductor/ledger, Project Hub landing cards, normal
  AI Treatment/Batch Treatment, and filesystem write-back: reuse/read only.

---

## 9. Out of scope — with reasons

1. **Forty targets.** The current reviewed interactive ceiling is 24 including canary. A larger
   unattended profile is a separate authority/storage/performance decision.
2. **Provider, hosted-proxy, or BYO-key rollout.** It would couple cross-document grant to egress,
   cost, provider output, and consent. Provider seats retain ADR 0028.
3. **Handle-backed, placeholder, or Cloud-backed refs.** They lack the exact local snapshot/version
   and/or proven sync protocol this promise needs. V1 names and skips/refuses them.
4. **Spatial, selected-region, layer-target, text, destructive, geometry, photo-action, export, or
   mixed recipes.** Rehearsal and result replay are not semantically portable enough; no partial
   recipe is shown or run.
5. **A new recipe schema or user-authored `library-version`.** A durable sink in imports/providers is
   materially more authority than this local post-mint compiler.
6. **Download/export or filesystem write-back.** CR9 writes exact local Library snapshots only. It
   neither proves nor requests disk persistence.
7. **Background service execution.** The browser tab and device must remain awake. Service workers,
   server workers, and Cloud execution cannot receive pixels or revive the grant.
8. **Automatic resume.** Reload, tab close, grant expiry, or uncertain side effect parks the rollout.
   A fresh kept canary and count are required.
9. **Swipe decisions or direct one-key P/X.** AX33 forbids them; labelled buttons remain the decision
   locus on every device.
10. **Bulk Keep Remaining / bulk Put Back.** One button covering unseen rows needs its own counted
    review decision and failure semantics. V1 walks rows.
11. **Rehearsal exactness.** It is a 192 px approximate advisory. Full-resolution exact execution and
    durable version receipts are separate.
12. **Outcome matching V2.** §3E is a follow-on design seed, not a hidden Phase E. It needs its own
    ADR/codec/bundle/verification spec.
13. **Named recall, “Like This,” multi-metric matching, Reel sharing, cursor replay, and history
    unification.** The judged refinements exceed the safe visible cut and add unrelated data models.
14. **Cross-window open-document arbitration.** V1 proves all app document tabs in the current store
    and an expected-head CAS. A multi-browser-window lease shared with document-open is follow-on if
    testing demonstrates the race in §12.
15. **Deleting automatic safety versions.** Failure may leave a pre-run version identical to head.
    Retention/deletion is an owner-facing slot-policy question, not silent cleanup.

## 10. Acceptance criteria

### A. Durable output and authority gates

1. A snapshot-backed editable fixture with layers and a mask opens through
   `withTransientLibrarySnapshotDocument`, runs two witnessed document-scoped minted nodes, and saves
   an editable new head preserving all source/mask resources. The old head is one version; no
   download/export callback runs.
2. A ref with 5 versions, stale head, stale project chain, missing/corrupt resource, inadequate
   editable capacity, open-tab match, handle source, placeholder, or sync-enabled project performs
   zero recipe mutations and zero head replacement and yields the exact reason.
3. Version preparation goes through the new AX21 target arm. No CR9 file imports/calls
   `pushProjectDocumentVersion`; a structural test enumerates every CR9 sink/executor/controller.
4. Successful prepare adds exactly one version without changing head or evicting any id. Successful
   commit changes head without adding a second version. The version count never exceeds 5.
5. Intent/prepared/committed crash points reconcile by exact ids. An unprovable state is uncertain
   and stops; it is never replayed. Retrying a proved preparation reuses the same version id.
6. The item decoder accepts only legal receipt/state combinations and rejects extra keys, Blob,
   File, ImageData, typed arrays, and keys containing pixel/image/binary/thumbnail/base64/
   response-body/credential forms. Job/plan/item retain literal `executionAuthority: 'none'`.
7. `project-look-rollout-v1` is ineligible without a live matching grant; reload/new registry leaves
   pending work parked. Ordinary `project-batch-v1` resume behavior is unchanged.

### B. Kept-canary direct path

8. Only an explicit kept `local-planner` canary, exact project Assignment, zero unserved clauses,
   fully admitted whole-image mint, and at least one eligible target reveals the direct branch.
9. Keeping the canary alone submits nothing. Pressing **Do this to the other N** once creates one
   grant whose count/list/digests equal the screen and one durable authority-none job. No custom
   recipe is saved and the five-lane dialog does not open.
10. Any provider source, unserved clause, unsupported/mixed/layer recipe, missing Assignment, drift,
    empty eligibility, or absent ADR feature flag retains the current ADR 0028 bridge strings and
    behavior verbatim. Unserved clauses render before the fallback.
10b. **“Verbatim” is enforced, not asserted.** A Phase B commit landing *before* the eligible branch
    adds assertions to `ApplyRunToProject.test.tsx` pinning the six strings that §1F re-read as
    unpinned — `Apply this result to more images`, `Apply This Result to More Images`,
    `Choose a project`, `Saving Recipe & Opening Automate Project…`,
    `Save Recipe & Open Automate Project`, `Save Recipe & Create Batch Project`. Proof of enforcement
    is a mutation: rename one of the six in `ApplyRunToProject.tsx`, watch that suite go red, restore
    by sha256. A green suite that survives the rename does not satisfy criterion 10.
11. Ask Before Each, Stop, canary undo/rewind, drift, uncertainty, expiry, unmount, and reload each
    prevent the next target claim. The grant is absent from localStorage, IndexedDB, job/Assignment
    JSON, receipts, and exports.
12. The cap test proves at most 24 total scoped photos: one canary plus at most 23 rollout targets.

### C. Rehearsal

13. Exactly one shared hidden `Compositor` serves a sheet serially; no store/history mutation,
    document isolation, tab open, provider call, or durable raster write occurs.
14. Every rendered backing tile is ≤192 px longest edge. One full source composite is live at a time;
    retained outputs are bounded Blob URLs and all are revoked on generation change/unmount.
15. Only the exact whole-image node subset renders. One unsupported step refuses the whole direct
    recipe; the sheet never previews a subset.
16. Context loss cancels queued work and renders the exact unavailable copy. The direct run remains
    available from canary evidence; no Canvas2D compositor fallback appears.
17. Hover/focus and phone **Preview Before** are equivalent. Exclude/Include is labelled, updates N,
    and persists as a metadata-only skipped item when queued.

### D. Morning Review

18. A committed CR9 job exposes a review CTA; decoded CR8-unsure items appear first, then stable
    ordinal. A corrupt/missing CR8 receipt does not block review and never executes a critic.
19. Review mode dynamically imports `AgentDiffViewer`, loads current/alternate composites from item
    pointers, prefetches at most two pairs, and writes no raster to Jobs.
20. **Keep Result** changes no Library head/version. **Put Back Saved Version** swaps the exact
    recorded version, archives the outgoing batch head, returns/persists the replacement pointer,
    and can be reversed through the labelled alternate action.
21. Any matching active or inactive editor tab refuses restore; stale/missing head/version and CAS/
    receipt failure do not advance. A successful decision advances and announces only after both
    durable facts settle.
22. In review mode P/X focus labelled buttons and Enter/Space activates. There is no swipe or image-
    stage click decision. Normal Cull P/X pick/reject, Space, ratings, legend, and auto-advance remain
    unchanged. `CullMode.review.test.tsx` proves the source discriminator, the review legend and
    action bar, and that `source: 'library'` renders the current legend and Pick/Reject
    byte-identically.
23. Announcements route by surface: Morning Review speaks through the Cull-owned live region that
    mounts and unmounts with the overlay; the rehearsal sheet inside Agent Run speaks through CR1's
    announcer; `CanvasView.tsx` still exposes exactly five persistent live regions and normal
    `source: 'library'` Cull renders none.
24. At 375 × 812 the rollout renders inside the ordinary review sheet — no new sheet, no
    `AgentWorkspaceSheetMode` member, no backdrop or isolation change — fits without horizontal
    overflow, controls are ≥44 px, focus returns, reduced motion is honored, and every hover
    affordance has a tap/focus twin.

### Targeted commands per phase

Run each command alone; do not overlap suites:

```sh
# Phase A
npx vitest run --no-file-parallelism \
  src/lib/library/libraryDb.test.ts \
  src/lib/library/projectDocuments.test.ts \
  src/state/libraryStore.test.ts \
  src/ui/automation/agentRun/run/agentRunRestorePointMint.test.ts \
  src/lib/automation/recipe/libraryVersionOutput.test.ts \
  src/lib/automation/recipe/runtime.test.ts \
  src/lib/automation/recipe/runtime.projectBatch.test.ts \
  src/lib/automation/project/jobs/types.test.ts \
  src/lib/automation/project/jobs/database.test.ts \
  src/lib/automation/project/jobs/projectLookRolloutPlan.test.ts \
  src/lib/automation/project/jobs/projectBatchExecutor.test.ts \
  src/lib/automation/project/jobs/coordinator.test.ts \
  src/ui/canvas/hooks/useDocumentIO.test.tsx \
  src/automationRuntime/AutomationJobCoordinatorProvider.test.ts

# Phase C
npx vitest run --no-file-parallelism \
  src/lib/automation/agent/project/agentProjectRehearsal.test.ts \
  src/ui/automation/agentRun/project/agentProjectRehearsalHost.test.ts \
  src/ui/automation/agentRun/project/RehearsalSheet.test.tsx

# Phase B
npx vitest run --no-file-parallelism \
  src/lib/automation/agent/project/agentProjectLookGrant.test.ts \
  src/automationRuntime/agentProjectLookRolloutController.test.ts \
  src/ui/automation/agentRun/workspace/ApplyRunToProject.test.tsx \
  src/ui/automation/agentRun/run/AgentRunDecisionRegion.projectLook.test.tsx \
  src/ui/automation/agentRun/run/AgentRunDecisionRegion.membership.test.ts \
  src/ui/automation/agentRun/workspace/copy.policy.test.ts

# Phase D
npx vitest run --no-file-parallelism \
  src/lib/automation/project/jobs/morningReview.test.ts \
  src/ui/projects/cullReviewKeys.test.ts \
  src/ui/projects/cullReviewComposite.test.ts \
  src/ui/projects/cullReviewCopy.policy.test.ts \
  src/ui/projects/CullMode.review.test.tsx \
  src/ui/canvas/optionalSurfaceLoader.test.ts \
  src/ui/automation/jobs/automationJobsViewModel.test.ts \
  src/ui/automation/jobs/AutomationJobsDialog.test.ts \
  src/lib/shell/cullKeys.test.ts \
  src/ui/automation/agentRun/AgentDiffViewer.test.tsx

npm run agent:parity:check
npm run docs:source-pins -- src/lib/automation/project/jobs/
npm run docs:source-pins -- src/ui/automation/agentRun/
npm run docs:source-pins -- src/ui/projects/CullMode.tsx
```

Expected: every named file passes; no new lint warning; parity unchanged; each source-reader
inventory has been reviewed for affected exact pins/readers after rebase — in particular
`src/ui/canvas/optionalSurfaceLoader.test.ts`, the exact source reader of `CullMode.tsx`. CR9 moves
and renames no existing file, so the orchestrator's post-merge pin commit (§13) can name every new
path. Add the dedicated CR9 e2e, but do not run Playwright until integration.

### E2E pins touched

- New `tests/e2e/canvas-reply-project-rollout.home-library.spec.ts`: eligible keyless path, exact
  count, progressive rehearsal, exclusion, no download, version-first execution, reload park,
  unsure-first Morning Review, Keep no-op, Put Back swap, and reversible pointer.
- `tests/e2e/agent-run.browser.spec.ts`: current provider/ineligible ADR 0028 bridge remains; eligible
  local branch appears only after explicit Keep.
- `tests/e2e/touch-agent-run.browser.spec.ts`: 375 × 812 rollout/rehearsal sheet, focus, sizes, no
  swipe decision.
- `tests/e2e/automation-jobs.home-library.spec.ts`: authority-none job, metadata-only receipts,
  parked-without-grant state, review CTA.
- `tests/e2e/projects-culling.home-library.spec.ts`: review source, P/X focus then Enter, open-tab
  refusal, wipe, normal Cull regression.
- `tests/e2e/projects-responsive.home-library.spec.ts`: existing phone Cull plus Morning action bar.

### One serial integration gate

After all four phases are rebased together, no other suite is running:

```sh
npm run verify
npx vitest run --no-file-parallelism
npx playwright test --project=chromium-desktop \
  tests/e2e/canvas-reply-project-rollout.home-library.spec.ts \
  tests/e2e/automation-jobs.home-library.spec.ts \
  tests/e2e/projects-culling.home-library.spec.ts \
  tests/e2e/projects-responsive.home-library.spec.ts
npx playwright test --config=playwright.agent.config.ts --project=chromium-agent-run \
  tests/e2e/agent-run.browser.spec.ts \
  tests/e2e/touch-agent-run.browser.spec.ts
npx vite-node scripts/check-bundle-budget.ts
```

Expected: verify clean with **0 lint errors and 0 warnings**; serial Vitest clean; all six relevant
Chromium specs clean through their two source-required projects, in the order shown; bundle
shape/fences clean; all five before→after figures and both roots reported. A >2 kB lane delta pauses
landing for orchestrator/owner review; never raise a fence.

## 11. Verification — the mutation script

The load-bearing proposition is layered: **a target cannot mutate unless the AX21 route has first
created one non-evicting version that preserves the pre-run head, and no CR9 route can bypass that
wrapper with the evicting raw primitive.** Every arm must be killed separately — M1, M2a, M2b, M3 —
and each must red in a test CR9 owns. A passing test after only one mutation is not proof, and a red
that lands only in a CR4 assertion is not CR9's proof at all.

Before each mutation, copy the exact target to a `mktemp -d`, record
`shasum -a 256 <target>`, and install a trap that copies it back. After the expected red, restore the
copy, require the sha256 to equal the original, then rerun green. Do not use `git checkout`, reset,
or an unscoped formatter; the worktree may contain sibling changes.

### Arm M1 — neutralise version-first admission

In `projectBatchExecutor.ts`, temporarily bypass the branch that returns a skip/refusal when
`mintAgentRunLibraryTargetRestorePointV1` does not return `minted`; let the mutation callback run
after a `version-slots-full` result. Run:

```sh
npx vitest run --no-file-parallelism \
  src/lib/automation/project/jobs/projectBatchExecutor.test.ts \
  src/ui/automation/agentRun/run/agentRunRestorePointMint.test.ts
```

Required red: the five-version fixture observes a mutation/open/commit call where it requires zero,
and no Library head/version changes. If it reds only on a mocked error string, strengthen the fixture
until it counts the real callbacks.

### Arm M2 — neutralise non-eviction

> **REVISION (review, 2026-09-03): M2 was aimed at a guard CR9 does not own.** The `>=
> MAX_DOCUMENT_VERSIONS` refusal inside the capacity-safe operation is CR4's (§1L), so breaking it
> would go red in a CR4 assertion in `libraryDb.test.ts` and prove nothing about CR9. M2 now mutates
> the two things Phase A actually adds — the **head-preserving append** (it must not replace or
> archive the head) and the **expected-head / expected-version-count CAS** — and the required red is
> named in a CR9-owned test. If breaking the CR9 mutation also reds a CR4 assertion, that is a signal
> the arm was implemented as a fork rather than an extension: stop and reconcile with the
> orchestrator.

Mutate **one CR9-owned guard at a time** in the head-preserving append mode Phase A adds to
`pushProjectDocumentVersionIfCapacityV1` (`libraryDb.ts`):

- **M2a:** make the append mode install the new record as head (or archive the outgoing head a second
  time) instead of pointing the version at the existing head tile.
- **M2b:** drop the expected-head / expected-version-count / expected-project-chain comparison from
  the commit mode, so a stale concurrent head or count is accepted.

Run after each, separately:

```sh
npx vitest run --no-file-parallelism \
  src/lib/automation/project/jobs/libraryVersionOutput.contract.test.ts \
  src/lib/library/libraryDb.test.ts
```

Required red, in `libraryVersionOutput.contract.test.ts` (the CR9-owned file) and not only in
`libraryDb.test.ts`: M2a shows the reserved version pointing at a tile that is no longer the pre-run
head, or the pre-run head archived twice; M2b shows a commit accepted against a head or version count
that moved under it. Both cases must assert that on refusal all original version ids, the head tile
id, project `updatedAt`, and tile reference counts are unchanged. CR4's own five-slot assertions must
stay green throughout — if they go red, the mutation hit the wrong guard. This kills “silent
eviction”, “silent head replacement”, and check/use race equivalents.

### Arm M3 — bypass the AX21 route

Temporarily import/call `pushProjectDocumentVersion` from any CR9 sink/executor/controller (replace
the injected target-explicit AX21 call in the test mutation). Run:

```sh
npx vitest run --no-file-parallelism \
  src/lib/automation/project/jobs/libraryVersionOutput.contract.test.ts
```

Required red names the forbidden importer/call site. The guard must scan production CR9 modules and
resolve aliases/import specifiers; a comment-only substring is not sufficient. Restore by sha256 and
rerun M1–M3 green.

### Recommended receipt companion mutation

Delete the current-head/version-id equality from crash reconciliation, then run
`database.test.ts` + `coordinator.test.ts`. A fixture with Library head moved by an unrelated actor
must turn red and remain uncertain. This companion proves metadata pointers are evidence rather than
authority, but it does not replace M1–M3.

Report a table with mutation, exact changed line, command, observed failing assertion, sha256 before,
sha256 after restore, and green rerun. “Test failed” without the guard-specific assertion does not
count.

## 12. Risks / known failure modes

1. **Version-slot consumption is product policy.** One safety version per executed target can fill
   five slots quickly; failures may leave a duplicate safety point. No eviction/deletion is allowed
   without the owner call in §14.
2. **Three stores are not atomic.** A crash can land between intent, Library version, tile save, head
   swap, and item receipt. Exact-id reconciliation must distinguish before/prepared/committed; any
   ambiguity stops.
3. **A session grant and “while you're away” are in tension.** Sleep may pause timers/locks; reload
   kills the grant. Copy must say the tab stays open and never imply server/background execution.
4. **Open-tab conflict.** The current-window tab scan plus head CAS closes ordinary races, but another
   browser window may not share tab state. Do not claim cross-window exclusion until a shared lease
   covers both open and restore.
5. **Editable hydration is high risk.** Missing one layer/mask resource silently flattening would be
   data loss. Fail closed and compare document structure before/after.
6. **Capacity can drift after the grant.** Recheck per target. A later skip is honest; replacing it
   with flattened fidelity is not.
7. **Own writes look like project drift.** A single frozen `projectUpdatedAt` rejects target 2. The
   exact known-write chain is necessary, and an unrelated note/rating/sync mutation must revoke.
8. **Cloud backup may publish stale head metadata.** Current upload selection does not prove changed
   tile replacement. V1 refuses sync-enabled projects.
9. **Rehearsal is approximate.** Downsampling changes radius/geometry and full-size composites still
   allocate before reduction. Closed scale-invariant ops, serialized buffers, and explicit copy are
   mandatory.
10. **WebGL context pressure.** A second context can trigger loss on constrained devices. One shared
    host, bounded lease, honest unavailable state, and no retry storm are mandatory.
11. **Blob/object URL leaks.** A 23-tile sheet plus next-two before/after cache is tolerable only if
    every generation/row/unmount revokes deterministically.
12. **Normal Cull regression.** Reusing P/X directly would turn Pick/Reject into Library mutation.
    The source discriminator and separate key mapper are load-bearing.
13. **AX33 drift.** A future agent may “improve” phone UX with swipe or make P/X direct. The touch
    source guard and dedicated key tests must fail that change.
14. **Critic coupling.** Static-importing CR8's evaluator from Jobs/Cull recreates the bundle failure
    CR8 exists to prevent. Consume its decoded receipt only.
15. **Provider regression.** A branch keyed on build default instead of live `runSource` would expose
    direct cross-document authority on Gemini seats. Test companion/hosted/BYO fallback explicitly.
16. **Partial recipe temptation.** Showing supported steps while quietly omitting an unserved clause
    makes the rehearsal lie. Direct eligibility is all-or-nothing.
17. **Bundle size, and the eager slice inside it.** The honest estimate far exceeds 2 kB. Gesture
    gates and reuse may shrink the lazy slices, but the Library reservation/CAS lands in the eager
    entry chunk (`libraryDb.ts` declares itself entry-reachable at `:101-108`) and cannot be gated at
    all — it can only be kept small, measured, and shipped in the same stack as the Phase B consumer
    that makes it reachable. Only measurements decide. The owner may decline the full four-phase
    cost.
18. **Sibling shape drift, and the CR4 primitive in particular.** The sibling specs now exist but
    their code does not, and all nine specs are under concurrent revision, so every sibling symbol
    and every sibling `file:line` in this spec is a hypothesis. The named collision is CR4's
    `pushProjectDocumentVersionIfCapacityV1` (§1L): the temptation under time pressure is a second
    parallel primitive, which would leave two eviction stories in one eager module and split the
    mutation script across two owners. Rebase, record, and narrow rather than duplicating.
19. **Restore receipt split.** Library swap success followed by Jobs receipt failure must not show
    “unresolved” while inviting a duplicate restore. Reconcile exact alternate id before any retry.
20. **Concurrent target work.** One shared compositor and project/head chain assume serial execution.
    CR9 must not inherit a future parallel Jobs pump without a new proof.

## 13. Report

The implementation lane's final message must contain, in this order:

1. **Outcome and commits:** phase commit shas, final integration sha, files changed by phase, and the
   exact landed ADR number/status.
2. **Deviations/refusals:** every dated deviation blockquote added to §1, including actual CR1/CR4/
   CR8 symbols after rebase; every target/source class deliberately refused.
3. **Durability evidence:** cap/currentness test results; exact editable layer/mask preservation;
   version/head ids across prepare/commit/put-back; crash reconciliation cases; proof no raw push,
   download, filesystem write, raster-in-Jobs, or durable grant exists.
4. **Authority evidence:** live eligibility matrix, exact grant count/revokers/expiry, provider-seat
   fallback, unserved-first behavior, reload park, and ADR narrow/count/revoke mapping.
5. **UX evidence:** desktop and 375 × 812 screenshots/notes for eligible, unavailable rehearsal,
   exclusions, queued acknowledgement, unsure-first Morning Review, open-tab refusal, and completed
   review; keyboard/SR announcements and focus return.
6. **Verification:** every targeted command, the serial integration gate, test file/test counts,
   e2e results, lint errors/warnings, the **M1 / M2a / M2b / M3** mutation table with sha256 restore
   (each red named in a CR9-owned test, with CR4's five-slot assertions confirmed still green), the
   §1F six-string rename mutation, and known baseline failures attributed rather than hidden.
7. **Bytes:** all five before→after gate figures, per-root `agent-project-lazy/` and `cull-lazy/`,
   the **eager entry/boot delta for the `libraryDb.ts` slice reported separately**, the >2 kB
   escalation outcome, and confirmation no new asset/precache/root appeared.
8. **Parity:** “No editor command or Agent reachability changed; the parity table gained no row,” or
   the owner-approved contrary decision.
9. **Owner calls/follow-ons:** version-slot decision, the ADR 0008 widening in §14.3, any
   Cloud/cross-window path, and the deferred one-metric V2.
10. **Orchestrator handback:** the README row below, a completed 3–6 sentence PLAN paragraph, the
    docs paragraph for the end-of-train docs lane, and the new-module path list for the pin commit.

**New-module paths for the orchestrator's `vite.config.ts` pin commit** (north-star §11 item 7; CR9
edits no pin itself). Hand up this list, updated with anything actually created, and state the root
each belongs to:

| Path | Intended root |
|---|---|
| `src/lib/automation/recipe/libraryVersionOutput.ts` | measure — Jobs/recipe callers, `agent-project` if it lands there |
| `src/lib/automation/project/jobs/projectLookRolloutPlan.ts` | measure — as above |
| `src/lib/automation/agent/project/agentProjectLookGrant.ts` | `agent-project` |
| `src/automationRuntime/agentProjectLookRolloutController.ts` | `agent-project` |
| `src/ui/automation/agentRun/workspace/projectLookRolloutCopy.ts` | `agent-project` |
| `src/lib/automation/agent/project/agentProjectRehearsal.ts` | `agent-project` |
| `src/ui/automation/agentRun/project/agentProjectRehearsalHost.ts` | `agent-project` |
| `src/ui/automation/agentRun/project/RehearsalSheet.tsx` | `agent-project` |
| `src/lib/automation/project/jobs/morningReview.ts` | `cull-mode` |
| `src/ui/projects/cullReviewKeys.ts` | `cull-mode` |
| `src/ui/projects/cullReviewComposite.ts` | `cull-mode` |
| `src/ui/projects/cullReviewCopy.ts` | `cull-mode` |

**Docs paragraph** for the orchestrator's end-of-train docs lane (`docs/AUTOMATION.md`,
`docs/manual/agent-run.md`, `docs/manual/automation-recipes.md`): CR9 hands up one paragraph naming
the keyless post-canary rollout, the per-target Library version before every change, the ≤192 px
advisory rehearsal, Morning Review's Keep / Put Back Saved Version / Put Back Batch Result controls,
and the fact that a reload parks the rollout. CR9 edits those three files itself in no phase.

README row:

```md
| [`cr9-do-this-to-the-rest.md`](cr9-do-this-to-the-rest.md) | CR9 — Do this to the rest: one kept look, safely across the set |
```

> **REVISION (review, 2026-09-03): the README row now matches the landed form.** Every other CR row
> in `.codex/README.md:232-240` reads `CR<N> — <title>`; the handed-back row dropped the `CR9 — `
> prefix, so a lane pasting it verbatim would have reintroduced an inconsistent row the orchestrator
> had already corrected by hand.

PLAN paragraph template, under `## Canvas Reply — cr9-do-this-to-the-rest — One Kept Look, Safely Across the Set (<date>) <emoji>`:

```md
CR9 landed the keyless, recipe-expressible “Do this to the other <N>” path after an explicitly kept canary, under **ADR 0075**, with a counted session-only grant bound to <assignment/project/recipe witnesses> and <revocation summary>; the four phases shipped as one stack (A → C → B → D) so no eager Library byte was ever dormant on `main`. Each admitted target reserves a non-evicting Library version before mutation through CR4's `pushProjectDocumentVersionIfCapacityV1` — extended by CR9 with a head-preserving append and an expected-head CAS, never a second primitive — and commits an exact editable head through the internal `library-version` output; <completed>/<skipped>/<uncertain> targets were observed, with no downloads, provider turns, durable authority, or raster bytes in Jobs. The ≤192 px Rehearsal Sheet rendered <count> bounded local previews through one shared hidden compositor inside the ordinary review sheet (no third phone posture), and Morning Review consumed CR8 receipts unsure-first through Cull's own live region with labelled Keep Result / Put Back Saved Version / Put Back Batch Result controls. Verification was <targeted results>; the one serial integration gate was <results>; mutations M1 / M2a / M2b / M3 each went red in a CR9-owned test for <guard-specific reason> with CR4's five-slot assertions still green, and each restored by matching sha256. Bundle figures moved entry <before→after> (of which <eager delta> is the `libraryDb.ts` slice), boot <before→after>, install-precache <before→after>, Agent on-demand <before→after>, and non-Agent on-demand <before→after>; pins were added by the orchestrator's post-merge commit, and <owner escalation/acceptance> settled the >2 kB question, with the ADR 0008 widening in §14.3, outcome-matching V2, and <other follow-ons> deliberately deferred.
```

## 14. Open questions for the owner

These are decisions this spec may not silently make:

1. **Version-slot policy:** confirm one non-evicting Library version per executed target, refusing a
   target already at five and retaining a prepared version after pre-commit failure. If the desired
   policy is “one restore point per batch” or automatic deletion/rotation, define exactly which
   target loses per-photo put-back and authorize the destructive retention rule before Phase B.
2. **Count interpretation:** this spec conservatively counts the canary inside ADR 0060's 24, so the
   button tops out at 23 others. Does the owner want 24 **additional** targets? If yes, the new ADR
   must print that widening and its performance/tab rationale.
3. **ADR approval, and one clause that exceeds the assigned identity:** approve, reject, or narrow
   the §2 draft, which is now titled **ADR 0075** per the program schedule. The schedule assigns 0075
   the ADR 0028 §“No auto-enqueue” and ADR 0030 batch-lane supersessions plus the ADR 0060 D3 / 0058
   amendments. The draft's **ADR 0008** clause is beyond that identity: ADR 0008 is the record that
   admits “no … project-file/Library write”
   (`docs/adr/0008-graduated-agent-authority.md:63-67`), and CR9 needs exactly that write. Approve
   that clause, narrow it, or strike it — if it is struck, Phase B stays unreachable and every run
   keeps the ADR 0028 bridge. Phase B cannot become reachable on an unminted authority exception.
4. **Measured byte cost, reported as two numbers:** the lazy aggregate and, separately, the **eager
   entry/boot delta** for the Library reservation/CAS, which no gesture can defer. Does the owner
   accept the measured >2 kB aggregate after gesture-gating/deduplication, or should CR9 stop after
   Phase A/B, defer Rehearsal/Morning, or remove another equal-cost surface? The implementation may
   not raise a fence.

Cloud-backup projects, handle/placeholder refs, direct P/X, cross-window arbitration, and outcome
matching are not owner questions blocking V1 because this spec chooses the safe refusal/defer path.
They require new evidence and a later scoped decision before any widening.
