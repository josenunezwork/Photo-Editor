# cr5-the-fan — Refusal becomes a live choice

When GIMPshop Web cannot safely turn a qualitative request into one exact edit, it should keep the honest refusal and put two to four shipped, local Looks directly on the canvas: hover or focus to audition, tap or Enter to commit one witnessed undoable result, or press Spin to explore the same bounded set. This lane deliberately stops short of pretending that arbitrary A/B compositor comparison or forty-output execution already exists: it specifies those seams, makes the variant handoff inert, and holds the seven-round live bracket until the engine lifecycle it needs has an owner and a measurement.

> **REVISION (review, 2026-09-03): the lane is split and re-scoped.** North-star §11 (`.codex/north-star-canvas-reply.md:244-315`) is binding over this spec wherever they disagree. Five decisions land here: the lane is **L**, not M, and splits into **CR5a** (Cut 1, look-only: candidates table, session/commit through `executeAgentLocalToolV1`, strip, copy, workspace mount, `localPlanner` re-pins, agent-run e2e), **CR5b** (Spin reel + variant draft + manuals + touch e2e), held **CR5c** (the bracket, after CR4's `Compositor`/`effectComparison` lifecycle) and held **CR5d** (`plan:` candidates, which need a CR2 plan-less checked execution path); the ADR is **0071**, not 0070; the Fan lands in the **existing `agent-lazy/`** root and the `agent-fan` root request is withdrawn; commit is gated on **CR1's admission lease token plus the exact source witness re-read at click time**, not on a rendered-frame token CR1 does not ship; and the Fan publishes **frame descriptors into CR1's single chip host** rather than mounting a chip of its own.

## Binding lane rules

1. **READ FIRST, in this order:** `AGENTS.md` (Directory layout, Session hygiene, Guardrails), `PLAN.md` Open work, `docs/agents/spec-authoring.md` in full, `.codex/north-star-canvas-reply.md` in full — **§11 is binding and overrides this spec wherever they disagree** — this spec in full, then the merged `.codex/cr1-canvas-reply.md` and `.codex/cr2-numbers-are-our-job.md`. Read `docs/agents/bundle-audit.md` §5, ADRs 0024, 0027, 0034, 0042, 0058, 0065, and 0066 before touching runtime code. CR3 is not a prerequisite for CR5a; CR5c additionally reads `.codex/cr4-undo-is-the-consent.md`, which owns the engine lifecycle it rebases onto.
2. **Merge order is CR1 → CR2 → CR5a → CR5b; CR5c and CR5d are held.** CR1 and CR2 merge before this implementation lane starts; rebase onto their verified post-merge `main`, and take the lane's slot in the serial train from north-star §11.10 rather than from this sentence. CR3 is independent: if it has merged, consume only its public strength value/adapter and do not take ownership of its handle, parser, or ADR 0069. **E2E helper naming:** CR5a's cases call the helper by its pre-rename name `prepareAndRunAgentGoal` (`tests/e2e/agent-run.browser.spec.ts:441-451`) and never edit it; the orchestrator-owned RENAME lane rewrites every caller in one pass (north-star §11.10-§11.11). If that lane has already landed when this one rebases, consume the renamed helper as it stands, still without editing it, and record a dated deviation.
3. **Do not edit `PLAN.md`, `.codex/README.md`, or any ADR.** The orchestrator writes those after verification. Hand back the exact README row and PLAN paragraph required by §13.
4. **File ownership is absolute.** Edit only the positive paths in §8. Do not recreate an incoming CR1/CR2 API under a second name. If either merged sibling claims one of this lane's proposed files or makes the proposed seam false, stop, record a dated implementation deviation in this file, and ask the orchestrator to repartition ownership.
5. **Spec-then-falsify before implementation.** Re-read every source pointer used below against the rebased tree. A false premise is recorded here exactly as:

   > **DEVIATION (implementation, YYYY-MM-DD):** The spec assumed `<assumption>` at `<old pointer>`. The rebased source actually does `<truth>` at `<fresh file:line>`. The lane therefore built `<replacement>`.

   Do not silently force the proposed design through a changed graph.
6. **Preserve the refusal.** ADR 0024's zero-supported-clause refusal object, reason code, copy, timeline, and terminal status stay exact. Fan data is an additive local presentation wrapper; it is never an `AgentProposalV1`, never enters `AgentTurnResponseV1`, and never travels provider-ward.
7. **Authority first.** Do not implement the commit adapter until the orchestrator has minted or explicitly incorporated the §2 ADR draft (**ADR 0071**, assigned by north-star §5). A preview is zero authority; a candidate selection is one narrowly admitted human decision; in CR5a and CR5b the only commit path is the checked local executor `executeAgentLocalToolV1`, and CR2's reviewed preset-plan executor belongs to held CR5d.
8. **Pin first.** The Fan is reached only after Agent Run is open, so `docs/agents/bundle-audit.md:94` routes it to the existing `agent-lazy/` root — this is now the binding resolution, and §6 no longer requests a root. Files under `src/ui/automation/agentRun/fan/` are already routed by the existing prefix pin (`vite.config.ts:282`); the orchestrator adds exact `agent-run` pins for the two new library modules after the files exist. This lane must not edit `vite.config.ts`. A failed or missing dynamic import leaves today's refusal and redirect intact.
9. **The bracket is held for CR4's engine lifecycle.** Do not edit `src/engine/Compositor.ts` or `src/lib/effect/effectComparison.ts` in CR5a or CR5b: north-star §11.10 gives both files to CR4 Half B. The conditional **CR5c** ownership in §8 becomes active only after CR4's lifecycle has landed, the owner has answered §14.2, and the orchestrator has assigned those files explicitly.
10. **Verification is quiet and serial.** During implementation run only the targeted tests in §10. The orchestrator alone runs the single serial integration sweep; never overlap Vitest, build, or Playwright processes in this checkout.

## 1. Evidence

### 1.1 The checked-out program and incoming dependencies

1. `PLAN.md:56-66` says the listed entries are the only open work and treats the UX/agent sweep as a menu rather than a schedule. Canvas Reply is therefore governed by its own north-star and the orchestrator's later PLAN entry, not by an already-open milestone row.
2. The Canvas Reply north-star's lane map places CR5 after CR1 and CR2 at `.codex/north-star-canvas-reply.md:190`; CR1 owns the proposal-to-canvas slot, the single chip host and the phone/AT contract at `:186`, while CR2 owns qualitative preset-plan admission at `:187`. The orchestrator's post-review decisions at `:244-315` bind this spec wherever the two disagree.

> **REVISION (review, 2026-09-03): re-anchored to the reconciled north-star, and re-sized.** The planning pass cited `:157-172`, `:140-150` and `:190-193`; every one of those ranges moved when the north-star was reconciled on 2026-09-03. The live anchors are the CR5 lane row `:190`, the CR1/CR2 rows `:186-187`, the AX27 §1D.3 renegotiation row `:159`, the §7 E2E-discipline bullet `:215-218`, and §11 at `:244-315`. Per §11.12 this lane is **L**, not the lane map's M, and ships as CR5a / CR5b with CR5c and CR5d held.
3. Planning checkout observation on 2026-09-03 (`git worktree list --porcelain`, then `git -C <worktree> status --short` and `git -C <worktree> rev-parse HEAD`): all nine CR worktrees were clean at `1d0926f35fba7e72a741b933efe586dbd60437d0`, but `.codex/cr1-canvas-reply.md`, `.codex/cr2-numbers-are-our-job.md`, `.codex/cr3-the-handle.md`, and `.codex/cr9-do-this-to-the-rest.md` did not yet exist in this tree or their sibling worktrees. This is a dated Git observation, not a source-file claim, and no incoming API name in this spec is implementation proof.

> **REVISION (review, 2026-09-03): the sibling specs are in the tree now, so the CR1 seam is read rather than guessed.** `.codex/cr1-canvas-reply.md`, `cr2-numbers-are-our-job.md`, `cr3-the-handle.md` and `cr4-undo-is-the-consent.md` all exist in this checkout. CR1's canvas action is `previewTransientDocument(request)` returning `{code:'shown'; leaseToken}` or `{code:'cleared'|'occupied'|'stale'|'unavailable'}` (`.codex/cr1-canvas-reply.md:216`, `:232`, `:329`); its single on-canvas chip host is `AgentCanvasReplyControls` (`:478`); and its `agentRun/` modules use the existing `agent-run` chunk emitted under `agent-lazy/` (`:504`). Those names replace the `<CR1 …>` placeholders below, and the planning-time claim that the sibling specs did not exist is withdrawn. The implementation lane still rebases and re-reads the merged exports before building, and still stops on an ownership conflict.

4. `AGENTS.md:80-145` places `Compositor.ts` in the engine, calls `CanvasView` part of the eager canvas entry set, and puts Agent Run sub-surfaces under `src/ui/automation/agentRun/`. Its automation boundary at `AGENTS.md:233-246` keeps UI presentation separate from UI-neutral checked execution.
5. New authority needs an ADR first (`AGENTS.md:489-495`); every new `.codex` spec needs an index row (`:496-498`); one writer owns a checkout (`:501-506`). This planning lane supplies, but does not write, both index and PLAN text.

### 1.2 The refusal is real, local-only, and already test-pinned

1. The local planner has a closed twelve-code refusal vocabulary at `src/lib/automation/agent/local/agentLocalPlanner.ts:151-165`. The two eligible reasons are already members: `goal-unmatched` and `no-safe-action`.
2. The exact strings this lane encounters are:

   - `goal-unmatched`, `src/lib/automation/agent/local/agentLocalPlanner.ts:180-181`: **“The local planner serves a small closed set of explicit non-destructive commands, and this goal matches none of them. Try a local planner starter, or use the manual editor.”**
   - `no-safe-action`, `src/lib/automation/agent/local/agentLocalPlanner.ts:209-210`: **“The local planner could not derive one complete bounded command from this goal, so it refuses rather than guessing. State the operation, target, and every value explicitly.”**
   - The existing redirect button at `src/ui/automation/agentRun/run/AgentRunIntakePresentation.tsx:119-143`: **“Show What It Can Do”**.

   **Replacement ledger:** CR5 replaces none of those three strings. The refusal sentence remains visible above the Fan; “Show What It Can Do” remains the fallback when the candidate array is empty and a secondary route when candidates exist. Raw proposal copy that claimed the refusal was deleted lost to ADR 0024 and the judged REFINE.
3. `AgentLocalPlannerTurnV1` keeps its local refusal beside, not inside, the provider envelope at `src/lib/automation/agent/local/agentLocalPlanner.ts:260-300`; the current constructor emits exactly `{kind, reasonCode, copy, detail?}` at `:302-308`.
4. Whole-goal unmatched reaches its refusal only after synthesis and partition attempts at `src/lib/automation/agent/local/agentLocalPlanner.ts:928-953`. `no-safe-action` occurs when a descriptive plan cannot meet its step bounds at `:998-1000`, when a matched mutation cannot build at `:1051-1055`, or when all predicted movement is already blocked at `:1057-1061`.
5. The workspace consumes the local refusal at `src/ui/automation/agentRun/AgentRunWorkspace.tsx:3945-3988`: it makes no provider call, preserves the closed copy, records `local-planner-<reasonCode>`, and finishes. The Fan must decorate that state; it must not relabel the result “planned” or “approved.”
6. The exact `Make it pop somehow.` fixture is pinned twice in `src/ui/automation/agentRun/AgentRunWorkspace.localPlanner.test.tsx:685-707` and `:712-735`. Today it proves no local execution, no companion request, no Save-to-Skill affordance, and a focusable “Show What It Can Do” redirect. The underlying unit refusal is pinned at `src/lib/automation/agent/local/agentLocalPlanner.test.ts:695-708`.
7. ADR 0024 says zero-supported clauses keep today's refusals “byte-identical” at `docs/adr/0024-keyless-agent-run-ships.md:218-228`.

> **DEVIATION (planning, 2026-09-03):** The lane brief says the refusal itself gains `fanCandidates`, but ADR 0024 requires the zero-supported refusal object to remain byte-identical. The source also has exact object-equality tests. The feasible design is `AgentFanRefusalPresentationV1 { refusal, fanCandidates }`: the original refusal object is retained verbatim and the local-only wrapper carries the deterministic IDs. UI tests still re-pin `Make it pop somehow.` as “refusal plus candidates,” while planner equality and provider grammar remain unchanged.

### 1.3 There are 23 plan presets and 24 portable Looks, not one preset namespace

1. `AgentPlanPresetIdV1` is an explicit 23-member union at `src/lib/automation/agent/plan/agentPlanPresets.ts:45-68`. `AGENT_PLAN_PRESETS_V1` is the closed table (declared at `:140`, entries `:141-399`), and `AGENT_PLAN_PRESET_IDS_V1` (`:403`) / `resolveAgentPlanPresetV1` (`:414-419`) sort and null-refuse.

> **REVISION (review, 2026-09-03): pointer correction.** The planning pass named `agentPlanPresetIdsV1`, which exists nowhere in `src/`; the export is `AGENT_PLAN_PRESET_IDS_V1`. `:70-105` is the `AgentPlanPresetToolV1` type plus the `AgentPlanPresetV1` interface, not the table.
2. The portable-Look policy is a second immutable table, deliberately not derived from mutable `OP_PRESETS`, at `src/lib/automation/project/aiTreatmentPlan.ts:22-26`. Its 24 snapshots occupy `:27-50`; `AI_TREATMENT_PORTABLE_LOOK_IDS` is derived at `:52`, and `aiTreatmentPortableLookSnapshot` null-refuses unknown IDs and returns validated detached snapshots at `:56-62`.
3. The 24 corresponding editor commands are pinned at `src/lib/automation/recipe/editorCommandCatalogPin.ts:338-361`; each is `reversible-edit`, takes no input, and remains an existing command. CR5 does not add a 25th Look.
4. ADR 0034's shipped-preset table and resolver contract are at `docs/adr/0034-shipped-preset-plan-steps.md:46-77`; preset steps show concrete values before the existing ADR 0021 execution channel at `:79-118`. It explicitly rejected treating portable Looks as the single-operation preset vocabulary at `:160-164`.

> **DEVIATION (planning, 2026-09-03):** The brief and raw synthesis use one `presetId[]`, but the tree has two semantically different ID domains: 23 plan preset IDs and 24 portable-Look snapshot IDs. CR5 therefore exposes one *namespaced* display ID union, `plan:<id> | look:<id>`, while retaining the exact source-specific resolver and commit path. A bare string never guesses its namespace.

> **DEVIATION (planning, 2026-09-03):** ADR 0034 still points to `src/lib/automation/agent/agentPlanPresets.ts` and `src/ui/automation/runWorkspace/presetPlanAdmission.ts` at `docs/adr/0034-shipped-preset-plan-steps.md:48-50,86-90`; the live preset source moved to `src/lib/automation/agent/plan/agentPlanPresets.ts`, and the old `runWorkspace/` path does not exist. CR5 cites and consumes the post-CR2 live exports rather than copying either stale path.

5. V1 uses this exact, test-pinned word table. Tokenization is Unicode-word based, case-folded, and exact; no stemming, fuzzy search, `opSearch`, custom preset, LUT, or provider text participates. There is no hidden score. Matched rows sort by the zero-based offset of their earliest matching goal token, then by table-row order when offsets tie. Candidate IDs expand in the order printed inside each row, deduplicate by first occurrence, and cap at four. A literal namespaced-ID comparison is permitted only as a defensive final tie-break if an implementation representation otherwise loses stable table order.

| Goal contains one of | `fanCandidates` in exact order |
|---|---|
| `pop`, `punch`, `punchy` | `look:clarity-pop`, `plan:clarity-boost`, `plan:contrast-punchy`, `look:vivid` |
| `warm`, `warmer`, `sunset` | `plan:warm-subtle`, `look:warm-sunset`, `look:portra-soft`, `look:vintage` |
| `cool`, `cooler`, `cinematic` | `plan:cool-subtle`, `look:cool-cinema`, `look:teal-orange`, `look:cyanotype` |
| `film`, `filmic`, `mood`, `moody` | `look:dramatic`, `look:matte-fade`, `look:portra-soft`, `look:bw-film` |
| `soft`, `softer`, `dreamy` | `plan:soften-subtle`, `look:dreamy-glow`, `look:portra-soft`, `look:matte-fade` |
| `vintage`, `retro`, `old` | `look:vintage`, `look:vintage-sepia`, `look:lomo`, `look:retro-dither` |
| `bold`, `vivid`, `colorful`, `colourful` | `look:vivid`, `plan:saturate-subtle`, `look:clarity-pop`, `look:teal-orange` |
| `surprise` | `look:cross-process`, `look:cool-cinema`, `look:matte-fade`, `look:vivid` |

> **REVISION (review, 2026-09-03): the shipped cuts admit the `look:` namespace only.** North-star §11.10 moves `plan:` candidates to a follow-on cut (**CR5d**) that depends on a CR2 *plan-less* checked execution path for a shipped preset id. The reason is structural, not scheduling: the Fan sits on a **finished, refused** run with no plan card, so ADR 0034's reviewed-plan-step channel — the only admitted execution path a plan preset has today — has nothing to hang on. The table above stays the single versioned source of truth and keeps its printed order and tie-breaks; CR5a applies one exported `isFanShippableCandidateV1` filter that admits `look:` and refuses `plan:`, which makes the shipped rows:
>
> | Goal contains one of | CR5a `fanCandidates` in exact order | Restored by CR5d |
> |---|---|---|
> | `pop`, `punch`, `punchy` | `look:clarity-pop`, `look:vivid` | `plan:clarity-boost`, `plan:contrast-punchy` |
> | `warm`, `warmer`, `sunset` | `look:warm-sunset`, `look:portra-soft`, `look:vintage` | `plan:warm-subtle` |
> | `cool`, `cooler`, `cinematic` | `look:cool-cinema`, `look:teal-orange`, `look:cyanotype` | `plan:cool-subtle` |
> | `film`, `filmic`, `mood`, `moody` | `look:dramatic`, `look:matte-fade`, `look:portra-soft`, `look:bw-film` | — |
> | `soft`, `softer`, `dreamy` | `look:dreamy-glow`, `look:portra-soft`, `look:matte-fade` | `plan:soften-subtle` |
> | `vintage`, `retro`, `old` | `look:vintage`, `look:vintage-sepia`, `look:lomo`, `look:retro-dither` | — |
> | `bold`, `vivid`, `colorful`, `colourful` | `look:vivid`, `look:clarity-pop`, `look:teal-orange` | `plan:saturate-subtle` |
> | `surprise` | `look:cross-process`, `look:cool-cinema`, `look:matte-fade`, `look:vivid` | — |
>
> All sixteen `look:` ids above were re-read against `src/lib/automation/project/aiTreatmentPlan.ts:27-50` on 2026-09-03 and all exist. CR5a therefore shows **two to four** candidates, never "three or four", and every count-bearing string below says 2, 3 or 4. Removing the filter is CR5d's one-line change; the 23-id plan coverage test stays green in CR5a because the source table above is unchanged.

6. An eligible refusal with no matched row carries `fanCandidates: []`; it does not show generic “popular” Looks. Unsafe, negated, ambiguous, too-many-step, plan-decision, observation, capability, and budget refusals never receive the wrapper.

### 1.4 The shipped audition path is transient and already has the needed lifecycle

1. `PropertiesPanel` starts a Look preview through `actions.previewLookPreset({kind:'show', ...})` at `src/ui/panels/PropertiesPanel.tsx:455-474`, schedules mouse/pen hover at `:476-490`, clears on unmount and document/layer/revision change at `:492-504`, and clears on window blur or hidden visibility at `:518-533`.
2. Its interaction twins already exist: pointer hover at `src/ui/panels/PropertiesPanel.tsx:707-733`, touch suppression at `:734-740`, focus audition at `:742-753`, Escape restoration at `:764-779`, and apply through the editor preset action at `:781-790`.
3. CanvasView's request handler creates a transient-revision derived document and clears competing effect/layer previews at `src/ui/canvas/CanvasView.tsx:1667-1708`. The render loop selects `documentForLookPresetPreview` at `:2122-2127`, then calls the ordinary compositor at `:2132-2143`. No canonical document or History write is needed to audition.
4. The current CanvasView region announces: **“Previewing <label>. <node count>. Press Enter or Space to apply, or Escape to restore.”** at `src/ui/canvas/CanvasView.tsx:7027-7029`. The new Fan must feed CR1's agent-agnostic caption seam into this existing region; it must not mount a new `aria-live` node. §3.2's replacement ledger states what the Fan may and may not say through it.

> **REVISION (review, 2026-09-03): this was never a disagreement, so the DEVIATION marker is withdrawn.** North-star §7 (`:206-209`) already says **five** and records the correction in its own text; the source agrees — five `aria-live` regions at `src/ui/canvas/CanvasView.tsx:7016`, `:7019`, `:7026`, `:7032`, `:7035` (guide, comparison, Look preview, effect solo, history scrub), with the Look-preview copy at `:7027-7029`. CR5 reuses the Look-preview region and adds none; tests assert the count remains five after CR5, unless CR1 deliberately consolidates it first and records that change.

5. `src/lib/shell/lookPresetPreview.ts:11-31` defines the request/summary shapes; `:50-94` creates and identity-checks the preview; `:105-133` derives the display document. Portable-Look candidates reuse this path. Plan-preset candidates must use CR1's generic proposal/preset-bundle derived-document slot, because a plan preset is not an `OpPreset`.
6. The current `previewLookPreset` handler returns success after installing transient state at `src/ui/canvas/CanvasView.tsx:1667-1708`; the compositor does not render that derived document until the later frame at `:2122-2143`. A returned `true` is therefore an admission/installation result, not proof that the operator saw a frame.

> **REVISION (review, 2026-09-03): the rendered-frame token is dropped; commit is gated on CR1's admission lease plus the exact source witness at click time.** The observation above stands, and it is why the planning pass asked CR1 to mint an opaque token only after the compositor returned from the matching frame. CR1 ships no such concept: its lease is minted at admission and returned synchronously as `{code:'shown', leaseToken}` (`.codex/cr1-canvas-reply.md:216`, `:232`), and only `{code:'shown'}` sets Agent UI active state (`:329`). Nothing in that spec mentions a rendered, presented or frame witness. North-star §11.10 resolves it: CR5 gates commit on **the live CR1 lease minted for exactly this candidate, plus a re-read of the exact source witness at the moment of activation** — the same `document` object, the same committed revision, the same active layer, the same candidate digest — and never on a boolean, a queued rAF, DOM focus, a reel landing or an elapsed timeout. What CR5 can then honestly promise is *the canvas is showing this candidate's admitted derivation and nothing changed underneath it*, not *a frame was scanned out*; the residual same-frame-activation window is stated as a risk in §12 rather than papered over. CR5 asks CR1 for no new seam, and Cut 1's commit is no longer gated on one.

### 1.5 Preview and commit are different authority paths

1. The manual Looks click at `src/ui/panels/PropertiesPanel.tsx:781-790` is enough for native editor undo, but it is not enough for north-star §4.2's Agent mutation checkpoint and commit witness.
2. The existing checked local executor accepts already-admitted args and an exact observed document at `git show 78a583dfa:src/lib/automation/agent/local/agentLocalToolExecution.ts` (lines 92-109). For `gimpshop.apply_portable_look`, it resolves the immutable policy snapshot and calls the reviewed executor at `:591-624`.
3. After publication it requires the same document, exactly one revision, the exact published successor, and the newest native command at `git show 78a583dfa:src/lib/automation/agent/local/agentLocalToolExecution.ts` (lines 672-706), then returns the captured checkpoint at `:708-715`.
4. The underlying commit proof verifies the exact published object and new native command, not a matching label, at `src/lib/automation/agent/execution/agentCommitWitness.ts:5-31`; `src/lib/automation/agent/execution/agentExactStoreCommand.ts:256-310` is the checked publication owner. CR5 must reuse that path for `look:` IDs and CR2's checked preset-plan path for `plan:` IDs. A direct `applyPreset` call is forbidden.
5. A local-planner refusal sets the run to `finished` at `src/ui/automation/agentRun/AgentRunWorkspace.tsx:3960-3988`; the run controller and execution owner are then released at `:5650-5658`. `executeAgentLocalToolV1` requires a caller signal and `assertActive` fence at `git show 78a583dfa:src/lib/automation/agent/local/agentLocalToolExecution.ts` (lines 217-245). A post-refusal Fan therefore needs its own ephemeral abort generation; it cannot borrow the finished run's controller or assume the old execution lease still exists.

### 1.6 Reel entry and Space ownership

1. The global keymap opens Command Palette on Cmd/Ctrl+K at `src/lib/shell/keymap.ts:500-507`; it deliberately treats Space as a canvas/input-sensitive key at `:533`. Canvas interaction starts and ends Space panning at `src/ui/canvas/hooks/useCanvasInteraction.ts:972-993`.
2. No “Surprise Me” command exists. Command Palette's current synthetic agent offer is draft-only at `src/ui/layout/CommandPalette.tsx:110-140`, excludes itself from MRU at `:189-208`, and admits only a `likely-supported` preflight. The current preflight classifies no local match as outside/too-vague at `src/lib/automation/agent/agentGoalPreflight.ts:184-197,204-220`, so `surprise me` is not an honest reuse without changing that contract.
3. The lane brief allows the reel to start from Cmd+K **or** a Spin button. V1 chooses the focused **Spin** button inside the already-open Fan, which adds no editor command and no palette bridge. Cmd+K entry is a later measured follow-on; bare Space is never installed.

### 1.7 A/B comparison does not yet compare two derived documents

1. `Compositor` currently has only `CompositeVariant = 'full' | 'effects-bypassed'` at `src/engine/Compositor.ts:610-613`.
2. `renderComparison` at `src/engine/Compositor.ts:887-929` captures an effects-bypassed render of the same document into one drawing-buffer-sized RGBA8 texture, renders that same document `full`, then overlays the snapshot. Its identity fence is one document ID/revision plus layers, selection, generations, viewport, canvas, and drawing buffer at `:897-923`.
3. The full-composite cache keys one document's ID, layer-array identity, selection, revision, dimensions, and variant at `src/engine/Compositor.ts:972-1010`. Comparison texture allocation/release is at `:2981-3014`. Arbitrary derived A and B require both identities and a canonical resource witness; they are not a signature tweak with “no cache change.”
4. Existing tests pin same-revision derived layer/selection recapture and explicit comparison invalidation at `src/engine/Compositor.incrementalComposite.test.ts:461-545`; effect capture-key determinism is pinned at `src/lib/effect/effectComparison.test.ts:409-430`.

> **REVISION (review, 2026-09-03): the source facts stand, the byte premise was superseded, and the file now has an owner.** A supplied-derived-document method still needs both derived identities, opaque derivation/resource leases, context-loss handling and new tests: the cache keys one document (`src/engine/Compositor.ts:972-1010`), `Document` carries no base-derivation provenance or resource witness (`src/model/Document.ts:20-36`), and `CanvasView` is eager, imports `Compositor` at `src/ui/canvas/CanvasView.tsx:5` and constructs it at `:1922` (`AGENTS.md:577-578`). What is no longer true is the byte rule: north-star §4.9 was corrected on 2026-09-03 and no longer asks for literal boot/entry/precache byte identity — the live rule is that every fence stays green, the boot shape guard and precache root set are unchanged, and an eager delta is **measured, stated, and capped by bundle-audit §5's 2 kB escalation threshold** (`.codex/north-star-canvas-reply.md:127-133`). Separately, §11.10 assigns `src/engine/Compositor.ts` and `src/lib/effect/effectComparison.ts` to **CR4 Half B**. The bracket therefore becomes **CR5c**: held until CR4's texture/comparison lifecycle lands, then rebased onto that lifecycle rather than adding a second slot, measured, and escalated only above 2 kB. It is a measurement, not an owner byte-identity gate.

### 1.8 Taste may be counted, never psychoanalyzed

1. AX27's current ledger is integer-only, carries no IDs/digests/free text, and explicitly may not reorder, preselect, propose, or touch authority at `src/lib/automation/agent/operation/agentTasteLedger.ts:1-17`. It has schema/kind literals and bounded decay at `:25-44`, and a fail-closed exact-key parser/serializer at `:259-334`.
2. Creative Studio's taste memory similarly prohibits free-text personal claims and model-writable values at `src/lib/automation/studio/memory/tasteMemory.ts:1-24`; ADR 0042 makes its memory local, closed, count-bounded, and non-authoritative at `docs/adr/0042-brand-kit-and-reference-board-assets.md:47-51`.
3. North-star §5's AX27 §1D.3 row permits pairwise rows and starting positions only, never commit selection or free text, at `.codex/north-star-canvas-reply.md:159`. CR5 therefore creates a separate exact V1 Fan row rather than widening AX27's exact schema or CR4's Keep/Undo semantics.

> **REVISION (review, 2026-09-03): the AX27 §1D.3 amendment is one consolidated, orchestrator-owned record.** North-star §11.9 mints a single AX27 §1D.3 amendment covering CR3's per-mille starting position, CR4's kept/undone verdicts and CR5's pairwise counter, and it names both storage keys — `gimpshop:agentTasteLedger` (shipped; `src/lib/automation/agent/operation/agentTasteLedgerStore.test.ts:66`) and `gimpshop:agentFanTaste:v1`. CR5c drafts no AX27 text of its own: it cites that amendment and hands the key up in §13 so reset and Erase Local Data cover both.

### 1.9 Variant queues exist, but a Fan queue is not executable yet

1. `AutomationVariantJob` is only `{name?, variables}` with primitive variable values at `src/lib/automation/recipe/recipeTypes.ts:181-192`. `parseAutomationVariantQueueJson` accepts a JSON array of direct or named variable records at `src/lib/automation/recipe/recipeVariables.ts:89-140`; binding substitutes declared tokens and revalidates at `:142-201`.
2. Runtime executes each job sequentially inside `withRevertedDocumentState` and gathers reports/exports at `src/lib/automation/recipe/runtime.ts:942-989`. The manual describes exactly “one recipe, many parameter sets” at `docs/manual/automation-recipes.md:212-232`.
3. Recipe token replacement can substitute `presetId`, but a portable-Look step must also carry a matching immutable snapshot; current `AutomationVariantJob` cannot carry one snapshot per job. Plan presets also span different tools and target kinds, so 47 namespaced candidates are not one parameter of one existing recipe.

> **DEVIATION (planning, 2026-09-03):** “Make N of these” cannot safely call the current variant runner. `runAutomationVariantQueue` accepts a bare recipe plus `AutomationVariantJob[]` and never inspects an outer authority field at `src/lib/automation/recipe/runtime.ts:942-973`, so a draft containing runnable `jobs` would not be inert. CR5 emits a bounded, session-only `FanVariantQueueDraftV1` with deliberately non-runnable `entries`; CR9 alone may resolve each entry, bind an immutable recipe/snapshot, compile `AutomationVariantJob[]`, and revalidate that compiled JSON through `recipeVariables.ts`. Until that consumer exists, the UI says no variants were created and exposes no runnable job array.

### 1.10 The four judged proposals survive only in narrowed form

The planning pass re-read the dated raw bundle under `/private/tmp/claude-501/-Users-josenunez-Projects-Photo-Editor/69e1b48e-f82e-4252-accf-255cdbf16fcb/scratchpad/magic`. Its consolidated CR5 brief is `fleet-synthesis.md:60-66`; the four judged inputs and their MECH/JUDGE/REFINE rows are `fleet-proposals.md:129-206`; the cross-program phone/AT correction is `fleet-critic.md:7-12`; and the forty-variant gap is `fleet-critic.md:28-30`. They are ideation evidence, not current-source authority.

| Judged proposal | Merged into CR5 | Source-verified narrowing |
|---|---|---|
| The Fan | Cuts 1 and 4 | Keep the two-to-four-choice full-canvas strip and one undoable commit. Preserve rather than delete the refusal because ADR 0024 wins; omit critic badges because CR8 owns them; close after commit because editor Looks stack. |
| Spin the Wheel | Cut 2 | Keep rAF/easing and the focused Spin button. Reject bare Space because `src/lib/shell/keymap.ts:533` and canvas interaction own pan; do not widen the bounded Fan into a dozen or all 24 Looks. |
| Taste Bracket | Held Cut 3 (CR5c) | Keep seven explicit choices and closed attribute counts. Reject the raw eight-candidate/no-cache premise: this lane presents two to four candidates, and `src/engine/Compositor.ts:887-929,972-1010` proves a second derived identity needs a new cache/witness contract — built on CR4's landed lifecycle, per north-star §11.10. |
| Mood Dial | Section 3.7 only | Keep only CR3's independently witnessed strength scalar. Defer the two-dimensional anchor blend exactly because the raw judge and `src/lib/automation/project/aiTreatmentPlan.ts:27-50` expose heterogeneous bundles without a defined union. |

> **DEVIATION (planning, 2026-09-03):** The raw Fan synthesis says the closed-set refusal becomes no longer a dead end and lists copy/surfaces to delete. ADR 0024 and current equality tests instead require that refusal to remain exact. CR5 treats the Fan as an additive recovery beneath that refusal, retains the redirect, retains unrelated contact sheets, and assigns critics to CR8.

### 1.11 Confirmed counts and the unmeasured 12 MP boundary

The planning pass re-counted **23** plan preset IDs, **24** portable-Look snapshots/commands, **12** local refusal codes, **5** CanvasView live regions, and **2** existing `Make it pop somehow.` workspace cases. The checked touch spec fixes **375 × 812** and expects a **323 px** Agent Run sheet at `tests/e2e/touch-agent-run.browser.spec.ts:368-413`. The north-star reports about **0.8 ms** for a full recomposite of a **7-layer 1600 × 1000** sample at `.codex/north-star-canvas-reply.md:65-68`; that is dated program evidence, not a 12 MP Fan measurement.

No source or test reports four-candidate reel or A/B timing above 12 MP. The §1.3 table caps every row at four candidates at every document size, so the cap is a property of the table rather than a runtime clamp. Section 10 requires an actual 4000 × 3001 measurement. The implementation report states p50/p95 audition submission time, reel dropped-frame count, and whether the held bracket remains usable; it must not repeat the 0.8 ms figure as a new measurement.

> **REVISION (review, 2026-09-03): `MAX_HIGH_RES_FAN_CANDIDATES_V1` is deleted.** No input can reach a `width * height > 12_000_000` clamp when the derivation already caps at four unconditionally, so the constant and its acceptance assertion were dormant code no mutation could turn red — precisely what AGENTS.md's dormant-code rule and north-star §4.9's restatement of it exclude. §10.1 asserts the universal four-cap instead, and the >12 MP requirement stays where it is real: a **measurement** at 4000 × 3001 (§10.16). A later cut that widens a row past four adds the clamp together with the row that needs it.

## 2. Authority

### 2.1 North-star §4 constraints

| Constraint | CR5 treatment |
|---|---|
| 1 · provider seats byte-identical | The wrapper is constructed only for `runSource === 'local-planner'`. No provider envelope, transport, consent sentence, checkbox, counter, or Stop chip changes. A failed Fan import shows today's refusal. |
| 2 · one native undo + checkpoint + witness | Audition/reel/bracket write nothing. The one selected `look:` candidate uses `executeAgentLocalToolV1` and must prove one native command, checkpoint, and exact commit witness. `plan:` candidates do not ship in CR5a or CR5b at all; their checked preset-plan path is CR5d's, over a CR2 plan-less execution seam (§1.3). |
| 3 · model never authors a number | Candidate values are repository-shipped constants. Strength is 1000 permille unless a CR3 human-release witness supplies another parser-clamped permille. `N` is typed by the operator and clamped 1–40 for a draft only. |
| 4 · restore point before autonomy | Not invoked: CR5 never commits without the candidate-specific click/tap/Enter. If CR4 Instant later consumes a Fan, CR4 owns restore-point-first behavior; CR5 must not add an auto-commit hook. |
| 5 · no durable record carries authority | Fan session and queue draft carry `executionAuthority: 'none'`. The optional taste store holds only closed counters and can rotate the initial cursor; it cannot authorize or select. |
| 6 · human region | No region or mask is introduced. |
| 7 · critics advise | CR5 ships no critic badges and never uses critic output to include, remove, rank, or commit a candidate. CR8 owns that follow-on. |
| 8 · no speech | No recognition API or microphone path. |
| 9 · bundle gates | All Fan code loads behind `await import()` into the **existing** `agent-run` chunk emitted under `agent-lazy/` (§6); no root is requested. No static CanvasView import. The eager compositor work is CR5c, held for CR4's lifecycle and measured under the corrected §4.9 rule. |
| 10 · ADR 0068 | New focused modules carry the feature. The only initial large-file edit is the smallest dynamic mount/state handoff in `AgentRunWorkspace.tsx`; no line-count refactor. |
| 11 · narrow, count, revoke | The ADR draft below names all three explicitly. |
| 12 · no ambient consent | No swipe, hover, reel landing, focus, canvas-half tap, or timeout commits. Only a labelled candidate activation/Enter commits, against a live CR1 lease and a re-read source witness; phone requires the same candidate's second tap. |

### 2.2 North-star §5 renegotiations

- **ADR 0027 + ADR 0034 applies.** A qualitative word may select a *display set* of shipped values, but no value executes until the operator sees its live result and explicitly chooses that exact namespaced candidate. ADR 0024's original refusal remains nested unchanged. In the shipped cuts the display set is `look:`-only; ADR 0034's reviewed-plan-step channel is untouched because no `plan:` candidate is admitted until CR5d.
- **AX27 §1D.3 applies.** Pairwise closed counters may choose the Fan's starting cursor and nowhere else. They never alter eligibility, choose a winner, commit, or produce free text about a person. The amendment text is the single consolidated, orchestrator-owned one (north-star §11.9); CR5c drafts none and only hands up its storage key.
- **ADR 0023/0061, ADR 0010/0013/0014, ADR 0020/0025, spatial, and ADR 0060 rows do not apply.** CR5 does not change egress consent, review timing, mutation budgets, spatial authority, or batch/canary grants.

### ADR draft

This lane's ADR number is **0071**, assigned to CR5 by the Canvas Reply schedule at `.codex/north-star-canvas-reply.md:171`. It is not renegotiated in-lane and never chosen by scanning `docs/adr/`. The orchestrator mints it in the §11.9 order (0069 CR3, 0070 CR4, then 0071). The exact draft is:

> **REVISION (review, 2026-09-03): renumbered 0070 → 0071 and narrowed to `look:`.** The planning pass reserved 0070 — which the schedule assigns to CR4's keyless Instant sessions — and added a stop-rule ("if 0070 is already claimed, stop") that would have halted this lane at its first authority step, since binding rule 7 forbids the commit adapter before the ADR is minted. The narrow / count / revoke body is unchanged apart from the number, the look-only narrowing of Decisions 2-3, and the lease-token wording in Decision 6.

> # ADR 0071: Refusal Fan Candidate Admission
>
> ## Status
>
> Proposed by Canvas Reply CR5 on 2026-09-03 and assigned number 0071 by the program schedule (north-star §5); not active until the owner confirms it and the orchestrator mints it. This record composes with ADRs 0021, 0024, 0027, 0034, 0042, 0058, 0065, and 0066. It does not amend provider transport or consent.
>
> ## Context
>
> ADR 0024 requires a zero-supported local-planner refusal to remain byte-identical. ADR 0027 refuses a value-less clause rather than inventing a number. ADR 0034 admits repository-shipped plan-preset values only through a reviewed plan step, while the editor also ships an independently audited portable-Look snapshot catalog. A local refusal can present those closed choices without turning the refusal into a proposal, but committing a choice needs an explicit authority rule.
>
> ## Decision
>
> 1. **Preserve the refusal.** `AgentLocalPlannerTurnV1` and `AgentTurnResponseV1` are unchanged. After a `local-planner` result with reason `goal-unmatched` or `no-safe-action`, a local presentation wrapper may carry `fanCandidates: readonly AgentFanPresetIdV1[]`. The nested refusal object is the exact original object. The wrapper never serializes into a provider request, proposal, receipt, checkpoint, saved run, or durable job.
> 2. **Closed deterministic eligibility.** A candidate ID is namespaced `plan:<AgentPlanPresetIdV1>` or `look:<audited portable Look id>`, and the `look:` half is a literal 24-member union declared in Fan code and cross-checked against the audited catalog. Eligibility is derived only from a versioned exact goal-word table, deduplicated, deterministically ordered, and capped at four. The first shipped cut admits the `look:` namespace only; `plan:` admission requires a plan-less checked execution path and is a later cut under this same record. Unknown words produce an empty array. Unsafe, negated, ambiguous, too-many-step, plan-decision, observation, capability, and budget refusals produce no Fan. There is no fuzzy fallback, `opSearch` lookup, custom preset, LUT, or model ranking.
> 3. **Narrow.** The admission exists only on the keyless `runSource === 'local-planner'` seat, only for the current document ID/revision and active drawable, only for one candidate resolved from the wrapper, and only through the candidate's existing checked executor. A `look:` choice must resolve the immutable portable-Look snapshot and checked Look executor. A `plan:` choice, when a later cut admits one, must resolve through the shipped preset table and ADR 0021 plan-step checks over a plan-less execution path its own spec defines. Tool, operation, target, args, label, source snapshot, or revision mismatch refuses with no mutation.
> 4. **Count.** One Fan session can commit at most one mutation. Seven bracket choices and any number of auditions/reel frames cost zero mutation authority and create zero History commands. A successful commit creates exactly one native command, one `AgentMutationCheckpoint`, and one exact commit witness, then closes the Fan session. A second edit requires a new Fan session.
> 5. **Revoke.** Before commit, Escape, Stop, a new goal/run, run-source change, active document/layer/revision change, visibility loss, or unmount clears the preview and invalidates the selection. Blur clears the preview and touch-arming while leaving the inert candidate list visible. After commit, ordinary native Undo is the revocation path. No session grant or durable grant exists.
> 6. **The visible choice is the approval.** Desktop click or Enter may commit only the candidate whose transient-preview lease is the live installed one for exactly that candidate, and whose exact source witness — document object, committed revision, active layer, candidate digest — is re-read and unchanged at the instant of activation. On coarse pointer, the first tap auditions and the second tap on the same still-current candidate commits. Hover, focus, reel landing, divider drag, timeout, swipe, or an unlabelled canvas-half tap never commits.
> 7. **Taste is advice only.** A separate local exact-schema ledger may count closed pairwise attribute poles and rotate the initial cursor. It carries no text, identity, goal, candidate ID, run, document, timestamp, or authority. It may not alter candidate membership, ranking, final winner, execution, or provider input; malformed data yields catalog order and no write.
> 8. **Variant handoff is inert.** A Fan may create a session-only, bounded variant draft with literal `executionAuthority: 'none'`. It cannot execute, enqueue, export, save, or write Library state. CR9 must mint its own witnessed rehearsal/admission before converting a draft into runnable jobs.
>
> ## Verification boundary
>
> Tests pin the original refusal object's deep equality; the two eligible and all ineligible reasons; exact coverage of 23 plan IDs and 24 audited Look IDs, with a non-catalog Look id failing as a **type error** and not merely a null resolve; deterministic goal-to-ID arrays; empty unknown goals; the four-candidate cap; the shipped cut's `look:`-only filter; zero history/checkpoint/witness on audition, reel, and bracket; one of each on an exact commit; stale/unknown/mismatched refusal, including a lease displaced between audition and click; provider serialization absence; one-commit-per-session; touch second-tap identity; and taste inability to change membership or select a commit. Deliberately replacing the unknown-ID refusal with a first-preset fallback and deleting the revision witness must each turn a test red.
>
> ## Rollback
>
> Remove the local presentation wrapper and lazy Fan mount. The unchanged refusal object and “Show What It Can Do” redirect become the whole behavior again. Delete the `gimpshop:agentFanTaste:v1` counter key if the taste cut shipped. No provider, plan, grant, recipe, job, project, or document migration is required.

## 3. The decision

### 3.1 Cut 1 (CR5a) — turn two dead ends into a bounded, look-only Fan

Cut 1 is the smallest visible moment and the only required first landing. It runs after the workspace receives an unchanged local refusal:

```ts
/**
 * Declared literally in Fan code, in catalog order. The audited catalog's own
 * id type widens to `string`, so it cannot be derived (see the revision below).
 */
export type AgentFanPortableLookIdV1 =
  | 'vivid' | 'dramatic' | 'warm-sunset' | 'cool-cinema' | 'vintage'
  | 'matte-fade' | 'portra-soft' | 'bw-film' | 'sepia' | 'dreamy-glow'
  | 'cross-process' | 'teal-orange' | 'bleach-bypass' | 'clarity-pop'
  | 'pencil-sketch' | 'comic-book' | 'oil-painting' | 'lomo'
  | 'tilt-shift-mini' | 'cinematic-flare' | 'retro-dither' | 'vintage-sepia'
  | 'cyanotype' | 'risograph';

export type AgentFanPresetIdV1 =
  | `plan:${AgentPlanPresetIdV1}`
  | `look:${AgentFanPortableLookIdV1}`;

/** The half CR5a/CR5b may present and commit; `plan:` waits for CR5d. */
export type AgentFanShippableIdV1 = `look:${AgentFanPortableLookIdV1}`;

export interface AgentFanRefusalPresentationV1 {
  readonly kind: 'agent-fan-refusal-presentation-v1';
  readonly refusal: Extract<AgentLocalPlannerTurnV1, { readonly kind: 'refusal' }>;
  /** CR5a/CR5b populate this with `AgentFanShippableIdV1` values only; the wider union is the CR5d-ready shape. */
  readonly fanCandidates: readonly AgentFanPresetIdV1[];
  readonly source: Readonly<{
    documentId: string;
    revision: number;
    activeLayerId: string;
    goalDigest: string;
    runId: string;
  }>;
  readonly executionAuthority: 'none';
}
```

> **REVISION (review, 2026-09-03): the `look:` half is declared, not derived — and the review's alternative does not compile.** `PORTABLE_LOOK_POLICY_SNAPSHOTS` is annotated `readonly LookPresetSnapshotV1[]` (`src/lib/automation/project/aiTreatmentPlan.ts:26`) and `LookPresetSnapshotV1.id` is `string` (`src/lib/automation/project/lookPresetSnapshots.ts:37`), so `AI_TREATMENT_PORTABLE_LOOK_IDS[number]` — and the **unexported** `AiTreatmentPortableLookId` at `:53` — widen to `string`. Exporting it would have produced `look:${string}`, an open template type admitting any string, which would have made §2.2's closed eligibility, §3.5's pole-table equality guard and M1's cross-namespace refusal vacuous. The review offered `as const satisfies readonly LookPresetSnapshotV1[]` as an alternative; **it does not typecheck** — `as const` yields readonly tuples for `nodes` and for vector params such as `cyanRed`, which are not assignable to `nodes: LookPresetSnapshotNodeV1[]` / `params: Record<string, AdjustmentParamValue>` (`src/lib/automation/project/lookPresetSnapshots.ts:24-29`), so taking it would force a change to the audited policy interface itself. CR5a therefore declares the 24-member union **inside `agentFanCandidates.ts`** and cross-checks it against the live catalog: `AGENT_FAN_PORTABLE_LOOK_IDS_V1 satisfies readonly AgentFanPortableLookIdV1[]`, a set-equality assertion against `AI_TREATMENT_PORTABLE_LOOK_IDS`, and a length-24 assertion. No file under `src/lib/automation/project/` is edited, and catalog drift red-gates `agentFanCandidates.test.ts` instead of silently widening a type.

`deriveAgentFanRefusalPresentationV1` lives in the new Fan graph and returns `null` unless the reason is exactly `goal-unmatched` or `no-safe-action` and the run source is local. It returns a wrapper with an empty array for an honest unknown — including a goal whose only matched row is `plan:`-only, which cannot happen with the §1.3 table but must be handled as an empty array rather than a fallback. It does not modify `refusal()` or `AgentLocalPlannerTurnV1`.

Resolution is a second, fail-closed step:

```ts
type ResolvedAgentFanCandidateV1 =
  // CR5d only — never constructed in CR5a or CR5b.
  | Readonly<{
      presetId: `plan:${AgentPlanPresetIdV1}`;
      source: 'plan';
      label: string;
      preset: AgentPlanPresetV1;
      previewDigest: string;
    }>
  | Readonly<{
      presetId: AgentFanShippableIdV1;
      source: 'look';
      label: string;
      snapshot: LookPresetSnapshotV1;
      previewDigest: string;
    }>;
```

The audition record holds CR1's per-admission lease and nothing the Fan could mint itself:

```ts
interface AgentFanAdmittedFrameV1 {
  readonly candidateId: AgentFanShippableIdV1;
  readonly candidateDigest: string;
  readonly source: AgentFanRefusalPresentationV1['source'];
  /** CR1's per-admission lease from `previewTransientDocument` → `{code:'shown', leaseToken}`. */
  readonly leaseToken: string;
}
```

CR1 mints `leaseToken` on each successful admission and invalidates it when the preview is replaced, cleared, displaced by a human-owned view (`{code:'occupied'}`), refused as stale, or the renderer is lost (`.codex/cr1-canvas-reply.md:216`, `:232`). The Fan stores the token it was handed and treats every other result code as "no frame". Because the lease proves admission rather than scan-out, the Fan re-reads the exact source witness at the instant of activation — live `document` object identity, committed revision, active layer — recomputes the candidate digest, and refuses unless all of them and the lease still match. A request-admission boolean, queued rAF, DOM focus, reel selection, or elapsed timeout is never a substitute for the lease.

- `look:` resolution uses `aiTreatmentPortableLookSnapshot`, converts only its validated nodes to the existing `LookPresetPreview` request, and holds the same canonical snapshot/digest for commit.
- `plan:` resolution (**CR5d only**) uses CR2's shipped-preset resolver/admission, a CR2 plan-less checked execution path, and CR1's agent-agnostic derived-document slot. It must not coerce a plan preset into an editor Look, and no CR5a/CR5b code path constructs it.
- Both refuse if the active drawable cannot accept the preset, the source witness changed, the CR1 slot is busy or `occupied`, the lease is absent, replaced or stale, or preview and commit digests differ.
- Custom Looks, LUTs, user presets, and provider suggestions are out of the candidate universe.

The lazy `AgentFanStrip` appears below the unchanged refusal. It is a radiogroup of two to four labelled candidates. Mouse/pen hover and keyboard focus call the relevant CR1/Look preview port; mouse click or Enter on the candidate whose lease is live and whose source witness still matches calls `commitAgentFanCandidateV1`. The strip never writes selection into Zustand or the document.

The strip is also **not a second chip**. Per north-star §11.2, CR1's `AgentCanvasReplyControls` is the single on-canvas chip and listbox host, and callers register *frame groups*. The Fan registers exactly one group — label from `agentFanCopy.ts`, one ordered frame descriptor `{ id, label, thumbnailUrl?, onAudition, onCommit }` per candidate — and unregisters it when the session closes. `onAudition` runs the same preview port hover and focus use; `onCommit` runs the same checked commit, with the same lease and witness checks, so a frame chosen from the chip's listbox and a candidate chosen in the strip are one code path. The Fan changes none of the host's semantics and mounts no chip, listbox or `aria-live` node of its own.

`src/ui/automation/agentRun/fan/agentFanSession.ts` owns a Fan-local `AbortController`, monotonic session generation, one current `AgentFanAdmittedFrameV1`, and a phase of `idle | previewing | ready | committing | closed`. The workspace creates it only after the refusal has finished. A new run/procedure, source/goal/document/layer/revision change, Stop, Escape, visibility loss, unmount, or preview displacement aborts it and clears CR1's slot. Blur clears the frame token and returns to `idle` without destroying the inert list.

Commit performs a single in-flight compare-and-set from `ready` to `committing`, then calls the existing checked executor with the Fan controller's signal. Its `assertActive` closure requires: this session is still the workspace's current generation; no new run/procedure generation exists; source object, document, revision, and layer are exact; the candidate and digest match the frame CR1's live lease was minted for; and no earlier Fan commit exists. The executor's existing exclusive mutation gate serializes against other automation. A collision, unavailable lock, abort, or changed witness applies nothing, clears the frame, announces the closed failure, and either restores `idle` or closes if a new run owns the workspace. Success closes permanently. Double click/Enter shares the one in-flight promise and can never mint a second command.

The initial candidate is not committed or even previewed on mount. That avoids motion without intent and lets screen-reader users hear the refusal before choosing. Focus stays on the refusal region until the user Tabs into “Try These Options.”

### 3.2 Exact Cut 1 copy

All strings live in `src/ui/automation/agentRun/fan/agentFanCopy.ts`; tests import constants/functions rather than quoting them. `AGENT_FAN_GROUP_LABEL` is the one exported name that §3.1, §4.2, §5.1, §10.3 and §10.18 all refer to; no other section re-quotes a literal for it.

- Group label, heading, radiogroup accessible name and chip frame-group label (`AGENT_FAN_GROUP_LABEL`): **“Try These Options”**
- Body: **“Preview a shipped local option on the canvas, then approve it as one undoable edit.”**
- Empty body: **“No safe preset suggestions match this goal. Browse local commands or use the manual editor.”**
- Candidate aria label before audition: **“Preview “<label>” on the canvas”**
- Candidate aria label while auditioned: **“Approve “<label>” as one undoable edit”**
- Live audition: **“Previewing “<label>” on the canvas. Nothing has been applied. Press Enter to approve it, or Escape to restore.”**
- Stale refusal: **“The document changed while you previewed “<label>”. Nothing was applied. Try the option again.”**
- Keep toast: **“Kept “<label>” as one undoable edit.”**
- Import failure fallback: no new sentence; the unchanged refusal and redirect remain.

> **REVISION (review, 2026-09-03): program verbs, one heading constant, and the caption the Fan borrows.**
>
> 1. **Verbs.** North-star §11.3 fixes one verb per action class, owned by CR1's copy module: approve what the canvas is showing (pre-commit) = **Approve**; post-commit verdict on an applied edit = **Keep**, never a pre-commit control; return-to-committed = **Back to Review**; cancel-and-close = **Cancel**; reopen-a-saved-version = **Put Back**. Every Fan control label and its aria twin now says **Approve**; “Apply …”, “Cancel Preview” and “Back to Choices” are deleted as strings here and in §4 and §5.
> 2. **One name.** §4.2 and §5.1 had named the surface “Try These Looks” while this section declared “Try These Options”. One constant wins, and it is “Try These Options”: `plan:` candidates are not Looks (§1.3, §12.4), and §10.3/§10.18 accept the radiogroup by that single name.
> 3. **The borrowed caption — replacement ledger addition.** CR5 replaces no shipped string, but it speaks through one and must not repeat its ending. The Look-preview live region reads, verbatim, `'Previewing ' + presetLabel + '. ' + nodeLabel + '. Press Enter or Space to apply, or Escape to restore.'` (`src/ui/canvas/CanvasView.tsx:7027-7029`), pinned in prose at `docs/manual/accessibility.md:253-254` and `docs/manual/presets-and-looks.md:114`. Space is canvas pan while the canvas has focus (§3.3, §5.2), so a Fan audition must never promise it. The caption is therefore **parameterised through CR1's announcer seam**: the PropertiesPanel path keeps that sentence and both doc pins byte-for-byte, and the Fan supplies its own ending, “Press Enter to approve it, or Escape to restore.” The `CanvasView.tsx` edit that parameterises the region belongs to **CR1** (north-star §7 gives CR1 the one transient-canvas-preview announcer); CR5 owns neither that file nor those two pins, and hands both up in §13 for the orchestrator's docs lane. If CR1 lands without the parameter, CR5a announces through CR1's chip frame-group caption instead and records a dated deviation — it never edits `CanvasView.tsx` and never mounts a sixth live region.

> **REVISION (verb pass, 2026-09-03): the program verb for a pre-commit act is Approve, not Keep.** An earlier north-star draft said "commit = Keep" and this spec copied it. North-star § 11 item 3 was corrected on 2026-09-03, and cr1 § 3.6 now carries two rows: **Approve** is the pre-commit act of applying what the canvas is showing, and **Keep** is only a verdict on an edit that has already been applied. Pre-commit occurrences of Keep in this spec now read Approve; post-commit Keep is unchanged, and no existing Approve control is relabelled. The Fan's commit control, its aria twin and its audition captions therefore read Approve, and the peek strip's caller-supplied primary label is `Approve`. The post-commit toast is unchanged.

The existing two refusal sentences and “Show What It Can Do” remain their current source constants/string. Moving the button's order under the Fan is allowed; rewriting it is not.

### 3.3 Cut 2 (CR5b) — Spin the same bounded set

Spin is presentation over Cut 1, not a command and not random authority:

```ts
interface AgentFanReelStateV1 {
  readonly phase: 'idle' | 'spinning' | 'landed';
  readonly candidateIndex: number;
  readonly startedAtMs: number;
  readonly frameOrdinal: number;
}
```

`createAgentFanReelV1` owns exactly one rAF ID. It advances from elapsed monotonic time, never frame count, over a fixed easing schedule: no more than 8 candidate changes per second at the start, then deterministic deceleration to one landing. `agentFanReel.ts` hashes the UTF-8 bytes of `goalDigest` with fixed 32-bit FNV-1a (`offset = 2166136261`, each byte xor then `Math.imul(value, 16777619) >>> 0`); `(hash + priorCursor + spinCount) % candidateCount` selects the start. It uses no `Math.random`, network, model output, or taste-based membership.

Every frame uses the same preview port as hover; it does not clone documents into React state. The scheduler never advances its displayed ordinal until CR1 returns `{code:'shown'}` with the lease for that candidate; any other result code (`occupied`, `stale`, `unavailable`) skips the slot rather than claiming a frame that was never installed. The landing state and landing announcement wait for the landing candidate's admitted lease, and Enter remains disabled until the Fan holds it. The controller cancels on explicit Stop, Escape, document/revision/layer/run/goal/source change, hidden visibility, unmount, preview refusal, or a new Spin. Window blur cancels motion, clears the preview, and leaves the inert Fan available. Reduced motion skips intermediate frames, requests the deterministic next candidate after the button gesture, and lands only after that one frame is witnessed.

Only the focused **Spin** button starts it. Space activates that native button only while the button owns focus; canvas Space remains pan. Count-aware copy announces **“Spinning <count> local options.”** once, where `<count>` is exactly 2, 3 or 4 (§1.3), and **“Landed on “<label>”. Press Enter to approve it, or Spin to try again.”** once after the landing lease is held; intermediate frames are silent.

V1 does not modify Command Palette. A later Cmd+K “Surprise Me” entry would need a measured palette bridge and a parity decision; it is not smuggled into this cut.

### 3.4 Cut 3 (CR5c) — seven explicit comparisons (specified, held)

The interaction is a deterministic seven-round champion/challenger bracket over the same two to four candidates, not an eight-candidate hidden pool:

```ts
interface AgentFanBracketStateV1 {
  readonly round: 1 | 2 | 3 | 4 | 5 | 6 | 7;
  readonly champion: AgentFanPresetIdV1;
  readonly challenger: AgentFanPresetIdV1;
  readonly nextCursor: number;
  readonly wins: Readonly<Record<AgentFanPresetIdV1, number>>;
  readonly choices: readonly AgentFanBracketChoiceV1[];
}
```

Round 1 compares candidates 0 and 1. The chosen candidate becomes champion; each next round chooses the next candidate in stable circular order that is not the champion, allowing repeats after all candidates have appeared. After round 7, highest wins; ties resolve to the current champion, then source order. The winner fills the canvas but still does **not** commit until Enter or the labelled **Approve** button. Exactly seven labelled choices are required at every document size; the candidate count (two to four) is independent of round count.

The engine API does not accept naked derived `Document`s. It consumes two reviewed derivation leases whose constructors are not exported to Fan code — minted by CR1's canvas slot over the comparison lifecycle CR4 Half B owns:

```ts
type DerivedDocumentComparisonResultV1 =
  | Readonly<{ ok: true }>
  | Readonly<{
      ok: false;
      reason:
        | 'stale-base'
        | 'incompatible-document'
        | 'resource-witness-mismatch'
        | 'context-lost';
    }>;

interface ReviewedDerivedDocumentFrameV1 {
  readonly canonicalDocument: Document;
  readonly canonicalRevision: number;
  readonly derivedDocument: Document;
  readonly derivationDigest: string;
  readonly derivationWitness: CR1OpaqueDerivedDocumentWitnessV1;
  readonly resourceWitness: CR1OpaqueDocumentResourceWitnessV1;
}

renderDerivedDocumentComparison(
  canonical: Document,
  left: ReviewedDerivedDocumentFrameV1,
  right: ReviewedDerivedDocumentFrameV1,
  viewport: Viewport,
  canvasSize: CanvasSize,
  split: number,
): DerivedDocumentComparisonResultV1;
```

CR1's agent-agnostic slot mints both opaque witnesses from the actual canonical object and the current compositor/resource registry as CR4 leaves them; a plain `Document` cannot fabricate them. Before rendering, the Canvas host validates both leases, requires `left.canonicalDocument === canonical === right.canonicalDocument`, exact canonical revision, dimensions, LUT/selection identity, and matching live resource witnesses. Only the two reviewed derived documents may differ. The compositor captures `left.derivedDocument`, renders `right.derivedDocument` live, and overlays left at the clamped split. The capture key includes both opaque witness identities, both derivation digests and derived layer/selection identities, canonical revision, content/backdrop generations, viewport, canvas size, and drawing-buffer size. Failure releases the capture, restores the canonical render, and returns a closed reason. Context loss discards the leases and session; restore never reuses a texture from the old context.

The existing `renderComparison(document, ...)` signature and effects-bypassed semantics remain unchanged. The new method is additive and gets independent tests.

**Hold (CR5c).** This API adds bytes to eager `Compositor.ts`, and north-star §11.10 gives that file and `src/lib/effect/effectComparison.ts` to **CR4 Half B**. CR5c therefore lands only after CR4's texture/comparison lifecycle has merged, rebases onto it rather than adding a second slot, and is measured under the corrected §4.9 rule: every fence green, boot shape guard and precache root set unchanged, the eager delta stated with all five gate numbers, escalation above 2 kB. CR5a and CR5b must not touch either file. A second lazy Compositor is still refused: it would duplicate GPU resources, selection/LUT synchronization, and context-loss ownership and could not reuse current-context textures safely.

> **REVISION (review, 2026-09-03): the hold's reason changed, and so did its exit.** The planning hold rested on north-star §4.9's byte-identity absolute, which was corrected on 2026-09-03 into a measured 2 kB escalation (§1.7). The cut is still held, but now because the engine files have an owner and a landing order — not because a nonzero eager byte is forbidden. §14.2 is a measurement request, not an owner byte-identity gate.

### 3.5 Closed taste rows (CR5c)

Cut 3 may write one separate local document only after all seven labelled choices complete:

```ts
export type AgentFanTasteAxisV1 =
  | 'temperature'
  | 'contrast'
  | 'chroma'
  | 'luminance'
  | 'texture';

export interface AgentFanTasteRowV1 {
  readonly schemaVersion: 1;
  readonly axis: AgentFanTasteAxisV1;
  readonly lowerChosen: number;
  readonly higherChosen: number;
}

export interface AgentFanTasteDocumentV1 {
  readonly kind: 'agent-fan-taste-v1';
  readonly schemaVersion: 1;
  readonly rows: readonly AgentFanTasteRowV1[];
  readonly executionAuthority: 'none';
}
```

CR5c assigns a `-1 | 0 | 1` pole per axis to every ID reachable from §1.3 — both namespaces, so the table does not have to be rewritten when CR5d restores `plan:` rows — and to no other preset. Here `-1 / 0 / +1` mean cooler/neutral/warmer, lower/neutral/higher contrast, quieter/neutral/richer chroma, darker/neutral/lighter, and softer/neutral/crisper texture. This table is `fan-taste-poles-v1`; implementation may not infer poles from labels or node parameters.

| Candidate ID | Temp. | Contrast | Chroma | Luminance | Texture |
|---|---:|---:|---:|---:|---:|
| `look:clarity-pop` | 0 | +1 | +1 | 0 | +1 |
| `plan:clarity-boost` | 0 | +1 | 0 | 0 | +1 |
| `plan:contrast-punchy` | 0 | +1 | +1 | 0 | +1 |
| `look:vivid` | 0 | +1 | +1 | 0 | 0 |
| `plan:warm-subtle` | +1 | 0 | 0 | 0 | 0 |
| `look:warm-sunset` | +1 | +1 | +1 | 0 | 0 |
| `look:portra-soft` | +1 | -1 | -1 | +1 | -1 |
| `look:vintage` | +1 | -1 | -1 | -1 | -1 |
| `plan:cool-subtle` | -1 | 0 | 0 | 0 | 0 |
| `look:cool-cinema` | -1 | +1 | -1 | -1 | +1 |
| `look:teal-orange` | 0 | +1 | +1 | 0 | +1 |
| `look:cyanotype` | -1 | +1 | -1 | -1 | +1 |
| `look:dramatic` | 0 | +1 | -1 | -1 | +1 |
| `look:matte-fade` | 0 | -1 | -1 | +1 | -1 |
| `look:bw-film` | 0 | +1 | -1 | 0 | +1 |
| `plan:soften-subtle` | 0 | 0 | 0 | 0 | -1 |
| `look:dreamy-glow` | +1 | -1 | -1 | +1 | -1 |
| `look:vintage-sepia` | +1 | -1 | -1 | -1 | -1 |
| `look:lomo` | 0 | +1 | +1 | -1 | +1 |
| `look:retro-dither` | 0 | +1 | 0 | 0 | +1 |
| `plan:saturate-subtle` | 0 | 0 | +1 | 0 | 0 |
| `look:cross-process` | 0 | +1 | +1 | 0 | +1 |

For an axis, a comparison counts only when the two candidates differ; choosing the lower increments `lowerChosen`, choosing the higher increments `higherChosen`. Same-pole pairs add nothing. Counters use AX27's saturate-then-halving pattern at 255. Exact-key decoding rejects, never coerces; malformed storage means catalog cursor 0 and no write. A compile-time/test equality guard requires the pole-table keys to equal the union of §1.3 candidate IDs, so changing either table forces a deliberate update.

Presentation maps the greater pole to fixed fragments—`Cooler`, `Warmer`, `Lower Contrast`, `Higher Contrast`, `Quieter Color`, `Richer Color`, `Darker`, `Lighter`, `Softer`, `Crisper`—and shows a row only with at least five informative comparisons and a strict majority. Exact copy is **“Cooler selected in 5 of 7 comparisons.”**, never “You prefer cool images” or any free-form sentence about a person.

The ledger key is `gimpshop:agentFanTaste:v1`, covered by the existing prefix erase path. It stores no candidate, goal, document, run, layer, timestamp, label, digest, or text. Its sole reader may rotate which eligible candidate receives initial focus/reel cursor. It cannot change list membership, circular order, bracket scoring, or commit.

> **REVISION (review, 2026-09-03): the durable key is its own owner question, and its ADR text is not this lane's.** This store is the only AX27 §1D.3 renegotiation CR5 exercises, and the planning draft gated it on §14.2 — a question about compositor bytes that says nothing about a persisted key. It is now gated on **§14.3**, and its amendment text is the single consolidated, orchestrator-owned AX27 §1D.3 amendment that names both `gimpshop:agentTasteLedger` and `gimpshop:agentFanTaste:v1` (north-star §11.9). CR5c writes no AX27 text of its own and hands the key up in §13.

### 3.6 Cut 4 (CR5b) — “Make N of These” is an inert CR9 handoff

The exit is useful as a typed contract without pretending the current recipe runner can execute it:

```ts
declare const fanVariantCountBrand: unique symbol;
type FanVariantCountV1 = number & { readonly [fanVariantCountBrand]: true };

interface FanVariantDraftEntryV1 {
  readonly ordinal: number;
  readonly presetId: AgentFanPresetIdV1;
  readonly scalePermille: number;
  readonly outputSuffix: string;
}

export interface FanVariantQueueDraftV1 {
  readonly kind: 'fan-variant-queue-draft-v1';
  readonly schemaVersion: 1;
  readonly source: Readonly<{
    documentId: string;
    revision: number;
    documentDigest: string;
  }>;
  readonly requestedCount: FanVariantCountV1;
  readonly presetIds: readonly AgentFanPresetIdV1[];
  readonly scalePermille: readonly number[];
  readonly entries: readonly FanVariantDraftEntryV1[];
  readonly executionAuthority: 'none';
}
```

In CR5b every `presetIds` entry is an `AgentFanShippableIdV1`; a draft can carry a `plan:` id only once CR5d admits one. `parseFanVariantCountV1` accepts only a finite safe integer from 1 through 40, or a canonical base-10 UI string matching `^(?:[1-9]|[1-3][0-9]|40)$`; it rejects rather than rounds/clamps whitespace, decimals, leading zeroes, `NaN`, infinities, exponents, signs, and out-of-range values. `makeAgentFanVariantQueueDraftV1` computes the stable Cartesian order `presetIds × scalePermille`, cycles that order only until the parsed `requestedCount`, and gives each entry a closed `fan-01`…`fan-40` suffix. Without CR3, `scalePermille` is `[1000]`; with a valid CR3 release witness it is the exact parser-clamped values CR3 supplies. The Fan never authors, interpolates, or persists a scale.

The draft intentionally contains no `recipe`, `jobs`, `variables`, `AutomationVariantJob`, runtime callback, or parser-produced queue. `entries` is not assignable to the existing runner. CR9's compiler maps an admitted entry to primitive variables `{ fanPresetId, scalePermille, suffix }`, associates the exact immutable recipe/snapshot, serializes its resulting jobs, and requires `parseAutomationVariantQueueJson` to round-trip before anything may execute. The literal outer authority is a second assertion, not the containment mechanism.

The button is **“Make Variants…”**. The dialog title is **“Draft Fan Variants”**; its body is **“Choose how many local variants to rehearse. Creating this draft does not edit, export, or save your document.”** Before CR9 exists, submission returns the typed draft to the workspace and says **“Variant draft created. Rehearsal is not available yet, so no variants were created.”** It does not call `runAutomationVariantQueue`.

CR9's rehearsal compositor must expose this exact read-only seam:

```ts
interface RehearseFanVariantQueuePortV1 {
  rehearseFanVariantsV1(input: Readonly<{
    source: FanVariantQueueDraftV1['source'];
    entries: FanVariantQueueDraftV1['entries'];
    maxEdge: 192;
    signal: AbortSignal;
  }>): Promise<Readonly<{
    kind: 'rehearsed' | 'stale-source' | 'unsupported-candidate' | 'renderer-unavailable';
    previews: readonly Readonly<{
      presetId: AgentFanPresetIdV1;
      scalePermille: number;
      dataUrl: string;
      width: number;
      height: number;
      sourceDigest: string;
      recipeSnapshotDigest: string;
    }>[];
    executionAuthority: 'none';
  }>>;
}
```

CR9 resolves every namespaced candidate, binds the immutable snapshot/plan step, rehearses at ≤192 px against the exact source witness, and only after a separate CR9 approval compiles actual recipes/jobs. The rehearsal port never mutates History, enqueues Jobs, exports, writes Library/cloud state, or contacts a provider.

### 3.7 Mood Dial decision

The two-dimensional Mood Dial is deferred. Heterogeneous bundles (`color-temperature`, `vignette`, `clarity`, `gradient-map`, and others in `src/lib/automation/project/aiTreatmentPlan.ts:27-50`) have no defined node-union, interpolation, or digest semantics; inventing one would make the preview and committed snapshot disagree. CR5 keeps only the scalar strength axis supplied by CR3, fixed at 1000 permille when CR3 is absent. It creates no dial, anchor blend, clipping arc, number parser, or ADR 0069 text.

## 4. Phone form

1. Below 900 px CR5 inherits CR1's workspace sheet and its peek state. The current acceptance fixture is 375 × 812 with a 323 px sheet (`tests/e2e/touch-agent-run.browser.spec.ts:368-413`). CR5 neither changes that width nor adds a second sheet.

> **REVISION (review, 2026-09-03): peek is non-modal.** North-star §11.4 is binding: in effective peek the sheet drops `role=dialog`, `aria-modal` and the focus trap, and AppShell drops the backdrop and canvas isolation in the same render. CR5's candidates and Approve control therefore live in a non-modal region while a preview is on the canvas; focus on peek entry lands on the peek host region, never on a commit control. The planning text's "modal workspace sheet" is withdrawn.
2. The refusal remains readable in the sheet. The group named by `AGENT_FAN_GROUP_LABEL` (§3.2) is a horizontally scrollable, snap-aligned strip above the existing redirect. Every candidate and action target is at least 44 × 44 CSS px; scrolling the strip does not arm or commit a candidate.
3. First tap on candidate A auditions A through CR1's canvas slot and collapses into CR1's bottom peek strip. A second tap on the same candidate A, while the exact source witness remains current, commits. Tapping B instead auditions B and resets the two-tap identity; a later tap on A is first-tap again.
4. CR1's peek strip is a composition contract, not a fixed row (north-star §11.3): CR5 supplies the identity/summary slot (the candidate's label plus “Nothing has been applied.”), the primary commit button's caller-supplied label **Approve**, and one optional third control, **Cancel**, which clears the preview and closes the Fan. The secondary return control is CR1's fixed **Back to Review**. CR5 claims no fixed strip height and reads the strip's published measured inset. It never asks the user to tap an unlabelled half of the canvas; **Cancel** restores the canonical canvas and returns focus to the candidate. “Cancel Preview” and “Back to Choices” are not strings.
5. Spin is a labelled 44 px button. Reduced-motion mode lands without cycling. Backgrounding, rotation-induced layout remount, document change, or browser blur clears the preview and tap-arming before the sheet can commit.
6. In the held bracket cut (CR5c), the split is visual. Two labelled 44 px **Choose “<left>”** / **Choose “<right>”** buttons make each of the seven decisions, and the winner is committed by the same **Approve** control; dragging the seam changes only inspection. There is no swipe-to-choose, so AX33 §3.5 remains intact.
7. “Make Variants…” opens one contained dialog inside the workspace focus scope. Its number field is operator-authored, 1–40, and submission produces only the authority-none draft described in §3.6.

## 5. Keyboard and screen-reader form

1. The group named by `AGENT_FAN_GROUP_LABEL` (§3.2) is a named radiogroup using native radios or the existing pattern in `src/ui/automation/agentRun/AgentCandidateContactSheet.tsx:76-101,217-299`. Tab enters once; Left/Up and Right/Down move focus and audition; Home/End go to first/last; Enter commits only the candidate whose lease and source witness are still current; Escape clears and restores.
2. Focus alone may audition but never commit. Space is not a Fan commit shortcut. Native Space may activate the focused **Spin** button, and only that button; with canvas focus Space continues to pan.
3. CR1's existing Look-preview live region receives a measured caption: candidate label, ordinal (`2 of 4`), source (`shipped Look`; `shipped preset plan` only once CR5d exists), and “Nothing has been applied.” The caption ends “Press Enter to approve it, or Escape to restore.” — never the shipped region's “Enter or Space” ending, because canvas Space pans (§3.2's replacement ledger). It does not announce raw IDs or parameter dumps, and CR5 adds no live region: the count stays five.
4. The Fan's frames are also reachable from CR1's single chip: the chip is a button opening one listbox of frames (north-star §7), and the Fan registers one labelled frame group of `{ id, label, thumbnailUrl?, onAudition, onCommit }` descriptors in it (north-star §11.2). Selecting a frame there auditions; activating its commit runs the same checked path as the strip. There is no second chip and no second listbox.
5. The reel announces start and landing only. It does not stream eight announcements per second. `prefers-reduced-motion` removes visual cycling and retains the same final caption.
6. The seven-round bracket (CR5c) exposes a group labelled **“Compare Looks, Round <n> of 7”**. Each side is a labelled button; the divider retains the existing effect-comparison keyboard step semantics only for visual inspection. After a choice, focus moves to the corresponding side in the next round; after round 7 it moves to **Approve**.
7. Taste output is a `status` update only after round 7 and uses closed counter copy such as “Cooler selected in 5 of 7 comparisons.” It does not use a new live region or describe the operator as a type of person.
8. Import, preview, stale-witness, compositor, and commit failure return focus to the originating control and announce one closed sentence. No spinner traps focus; a failed lazy import exposes the existing refusal/redirect.

## 6. Byte contract

1. **Root: the existing `agent-lazy/`.** `docs/agents/bundle-audit.md:94` routes a module “Reached only after the Agent Run workspace is open, and internal to it” to `agent-lazy/`, and that is exactly the Fan: it is reachable only from a refusal inside an already-open keyless Agent Run. The mechanism is already in the tree — `{ chunk: 'agent-run', match: 'prefix', path: 'src/ui/automation/agentRun/' }` (`vite.config.ts:282`) routes every new file under `src/ui/automation/agentRun/fan/` to the `agent-run` chunk, emitted as `agent-lazy/[name]-[hash].js` (`vite.config.ts:394`). CR1 records the same routing for its own `agentRun/` modules (`.codex/cr1-canvas-reply.md:504`).

> **REVISION (review, 2026-09-03): the `agent-fan` root request is withdrawn, with its registration list, its fourth-test deviation and its pin-transaction risk.** North-star §11.8 reserves `agent-look` (cr6) and `editor-coach` (cr8) only and rules that the Fan lands in an existing root. The planning justification cited `docs/agents/bundle-audit.md:93-110` for the claim that `agent-lazy/` was the wrong home; that passage says the opposite, and the request also contradicted this spec's own binding rule 8. “Optional” is not one of the routing criteria; the intake family root `agent-brief-lazy/` is bound to the `agentBrief*` **library** family (`vite.config.ts:292`), not to everything the intake surface renders; and all five roots sum against the one Agent fence (`scripts/chunk-policy.ts:105-124`), so a new root would have bought zero headroom in exchange for a multi-script orchestrator registration commit. The fourth-registration-test question is the orchestrator's and is moot here: with no new root, CR5 triggers no registration at all.

2. **The two new library modules still need an exact pin, and the orchestrator writes it.** `src/lib/automation/agent/local/agentFanCandidates.ts` and (CR5b) `src/lib/automation/agent/recipe/agentFanVariantQueue.ts` sit outside `src/ui/automation/agentRun/` and match no existing pin. CR5 hands the exact path list up in §13; per north-star §11.7 the orchestrator adds them to `MANUAL_CHUNK_SOURCE_PINS` in one post-merge commit per wave, after the files exist (`docs/agents/bundle-audit.md:111-115` fails a dead pin). This lane never edits `vite.config.ts`.
3. `AgentRunWorkspace` and `AgentRunIntakePresentation` reach one Fan barrel only with `await import()`. Fan may import precached/shared contracts, but no precached module or `CanvasView` may statically import back from Fan (`docs/agents/bundle-audit.md:107-110`). CR5a and CR5b edit no `CanvasView` or engine file and consume CR1's agent-agnostic port.
4. **Estimate, not permission — per sub-lane:** CR5a (candidates, copy, strip, lazy surface, workspace/intake mount, tests) **6–9 kB gzip**; CR5b (reel + variant draft) **2–4 kB**; CR5c (bracket + taste UI) **2–4 kB**; CR5d (`plan:` admission) is estimated when its spec is written. Each sub-lane is over the 2 kB escalation trigger at `docs/agents/bundle-audit.md:84-92` on its own, so each measures, quotes the five numbers, and gets orchestrator approval before landing — the split exists partly so a single 8–13 kB number no longer hides which cut spent what. No sub-lane raises the 355 kB Agent-family fence (`scripts/check-bundle-budget.ts:284-334`).
5. Before and after, quote the gate's five numbers exactly: entry, boot, install-precache, Agent on-demand, and non-Agent on-demand. The dated program baseline is Agent **331.42/355 kB gzip** (`.codex/north-star-canvas-reply.md:127-133`), but only a fresh gate run counts.
6. **Eager bytes follow the corrected §4.9.** CR5a and CR5b are expected to be eager-neutral; any measured entry/boot/install-precache delta is stated with the five numbers, must leave the boot shape guard and precache root set unchanged, and stops for orchestrator review above 2 kB. The fix order is fixed: move the module behind a real first-use import, then remove duplication, then escalate — never raise a fence. Any CR5 Agent-family delta above 2 kB stops for review even while the 355 kB fence is green.
7. CR5c's `Compositor.ts` method is eager and is never charged to `agent-lazy/`. It lands on CR4's comparison lifecycle, is measured separately, and escalates under the same 2 kB rule (§3.4, §14.2).
8. Use existing `lucide-react` icons, if any, imported only inside the Fan barrel. No raster art, font, WASM, model, worker, service-worker asset, or new precache entry. Verify an icon does not pull a shared vendor chunk into precache; text-only controls are the fallback.

## 7. Parity

**None.** CR5 adds no editor command, removes none, and re-keys none. Spin is a focused UI action, not a command. Candidate commits use the existing `gimpshop.apply_portable_look` at its existing tier; CR5d's later `plan:` admission uses CR2's preset-plan operation at its existing tier and likewise adds no command. Consequently `agentCommandParityDecisions.ts` receives no row.

If an implementation adds Cmd+K “Surprise Me” despite §3.3, it has left this scope: it must stop, assign an explicit command ID, mark it `manual-only` because the typed Agent tool surface cannot invoke it, update command/catalog pins, and record a dated deviation before proceeding.

## 8. Scope — file ownership

> **REVISION (review, 2026-09-03): ownership is now stated per sub-lane, the `aiTreatmentPlan.ts` edits are withdrawn, and the old “conditional CR5b” block is renamed CR5c.** North-star §11.12 sizes this lane L with cuts 5a / 5b / held 5c; §11.10 adds held CR5d for `plan:` candidates. The two `src/lib/automation/project/` edits are deleted because the union is declared in Fan code instead (§3.1) — that file and its test are untouched, which is also why §10.7 now runs them as an unchanged regression check.

### Positive ownership: CR5a (Cut 1, look-only) — the required first landing

The CR5a lane may create or edit only these paths, after rebasing and replacing provisional sibling seams with actual merged exports:

- Create `src/lib/automation/agent/local/agentFanCandidates.ts`
- Create `src/lib/automation/agent/local/agentFanCandidates.test.ts`
- Create `src/ui/automation/agentRun/fan/agentFanCopy.ts`
- Create `src/ui/automation/agentRun/fan/agentFanCopy.test.ts`
- Create `src/ui/automation/agentRun/fan/agentFanSession.ts`
- Create `src/ui/automation/agentRun/fan/agentFanSession.test.ts`
- Create `src/ui/automation/agentRun/fan/AgentFanStrip.tsx`
- Create `src/ui/automation/agentRun/fan/AgentFanStrip.test.tsx`
- Create `src/ui/automation/agentRun/fan/AgentFanLazySurface.tsx`
- Create `src/ui/automation/agentRun/fan/AgentFanLazySurface.test.tsx`
- Create `src/ui/automation/agentRun/fan/index.ts`
- Edit `src/ui/automation/agentRun/AgentRunWorkspace.tsx` only for the post-refusal dynamic import, ephemeral wrapper/session, CR1 chip frame-group registration, and checked commit handoff — one additive seam, never a lifecycle rewrite (north-star §11.10)
- Edit `src/ui/automation/agentRun/run/AgentRunIntakePresentation.tsx` only to mount the lazy Fan/fallback beneath the unchanged refusal
- Edit `src/ui/automation/agentRun/AgentRunWorkspace.localPlanner.test.tsx` to re-pin the two `Make it pop somehow.` cases and add commit/stale/provider-absence cases
- Edit `src/ui/automation/agentRun/run/AgentRunIntakePresentation.test.tsx` if that co-located test exists after rebase; otherwise keep presentation cases in `AgentRunWorkspace.localPlanner.test.tsx`
- Edit `docs/manual/agent-run.md` and `docs/manual/accessibility.md` for the shipped cut only
- Edit `CHANGELOG.md` under `[Unreleased]`
- Add CR5a-only cases to `tests/e2e/agent-run.browser.spec.ts`, calling the existing helper without editing it (binding rule 2)

### Positive ownership: CR5b (Spin reel + inert variant draft)

- Create `src/ui/automation/agentRun/fan/agentFanReel.ts` and `agentFanReel.test.ts`
- Create `src/lib/automation/agent/recipe/agentFanVariantQueue.ts` and `agentFanVariantQueue.test.ts`
- Edit `src/ui/automation/agentRun/fan/AgentFanStrip.tsx` / `agentFanCopy.ts` only to add the Spin and “Make Variants…” controls and their strings
- Edit `docs/manual/automation-recipes.md` and `docs/manual/presets-and-looks.md` for the shipped cuts only
- Add CR5b-only cases to `tests/e2e/touch-agent-run.browser.spec.ts`

Tests may be consolidated within the listed co-located files when that gives a smaller, clearer surface; do not create a parallel framework.

### Held CR5c (bracket + taste): not active yet

Only after CR4's `Compositor`/`effectComparison` lifecycle has landed, the owner has answered §14.2 and §14.3, and the orchestrator has explicitly transferred ownership may a separate serial CR5c lane edit:

- Create `src/lib/automation/agent/operation/agentFanTasteLedger.ts` and `agentFanTasteLedger.test.ts` (gated on §14.3, not §14.2)
- Create `src/ui/automation/agentRun/fan/agentFanBracket.ts` and `agentFanBracket.test.ts`
- `src/engine/Compositor.ts` and `src/engine/Compositor.incrementalComposite.test.ts` — **CR4 Half B owns these files first** (north-star §11.10); CR5c rebases onto its landed lifecycle and adds one additive method
- `src/lib/effect/effectComparison.ts` and `src/lib/effect/effectComparison.test.ts` — same CR4 precedence
- the actual CR1 canvas-port/slot files named by the merged CR1 spec, limited to the generic derived-document comparison request and existing live caption

### Held CR5d (`plan:` candidates): not active yet

Only after CR2 ships a plan-less checked execution path for a shipped preset id, and the orchestrator opens the cut, may a lane remove `isFanShippableCandidateV1`'s `plan:` refusal, construct the `plan:` arm of `ResolvedAgentFanCandidateV1`, and re-pin the §1.3 counts. It writes no new ADR: ADR 0071 Decision 2 already reserves the namespace.

Until then both held blocks are negative ownership.

### Negative ownership

- **Orchestrator:** `.codex/README.md`, `PLAN.md`, every `docs/adr/*.md` (including the ADR 0071 mint and the consolidated AX27 §1D.3 amendment), `docs/adr/README.md`, and `vite.config.ts` — the exact source pins for this lane's two new library modules are added post-merge by the orchestrator (§6.2, north-star §11.7). CR5 reserves no root, so `scripts/chunk-policy.ts`, `scripts/sw-build.ts`, `scripts/check-bundle-budget.ts` and their registration tests are simply untouched.
- **CR1:** proposal/preset-bundle → derived `Document` mapping, CanvasView's generic transient slot and lease minting, preview arbitration and render precedence, the single `AgentCanvasReplyControls` chip/listbox host and its frame-group contract, the phone peek strip contract and its program verbs, and the shared AT caption port including the `CanvasView.tsx:7027-7029` parameterisation. CR5 consumes; it does not fork these, mount a second chip, or statically import Fan code into CanvasView.
- **CR2:** qualitative intent/sign table, shipped preset-plan admission, preset-plan execution, the plan-less execution path CR5d depends on, warm/warmer tie, and its ADR 0034 amendment. CR5 owns only the separate Fan word-to-namespaced-candidate table.
- **CR3:** handle, strength derivation/parser/release witness, Compare Options retirement, Mood Dial numeric authorship, and ADR 0069.
- **CR4:** Instant posture, restore-point-first, implicit Keep, rolling mutation window, History labelling, Keep/Undo taste writes, and — per north-star §11.10 — `src/engine/Compositor.ts`, `src/lib/effect/effectComparison.ts` and `pushProjectDocumentVersionIfCapacityV1`. CR5c waits for that lifecycle instead of forking it.
- **CR8:** critic badges, clipping advice, counter-proposals, or any candidate elimination/ranking from critic output.
- **CR9:** hidden rehearsal compositor, runnable variant/job compilation, Library versions, batch/fan-out, Cull review, exports, and durable queue state.
- `src/lib/automation/agent/local/agentLocalPlanner.ts`, `agentLocalPlanner.test.ts`, `src/lib/automation/agent/agentRunProtocol.ts`, `src/lib/automation/project/aiTreatmentPlan.ts` and its co-located test, `src/ui/canvas/CanvasView.tsx`, the canonical `prepareAndRunAgentGoal` helper, provider transports, generated artifacts, and command catalogs are explicitly untouched by CR5a and CR5b.
- Existing `AgentCandidateContactSheet.tsx` and `ProposalPreviewControls.tsx` remain. CR5 does not delete opacity comparison or CR3's Compare Options surface.

## 9. Out of scope — with reasons

1. **Changing the refusal into a proposal.** ADR 0024 requires the original object; a proposal would widen wire/runtime grammar and misstate the result.
2. **Ambiguous, unsafe, negated, partial, unavailable, or budget refusals.** A pretty fallback cannot obscure why those safety/state boundaries stopped.
3. **Provider seats.** Provider consent, arming, copy, requests, and model ranking remain byte-identical.
4. **Custom Looks, LUTs, and fuzzy `opSearch` synonyms.** They lack the immutable dual resolver/commit proof and would make the set nondeterministic.
5. **Initial auto-preview or auto-commit.** Motion and authority both wait for a human gesture.
6. **Global Space or canvas-half consent.** Space pans; AX33 rejects ambient consent. Focused labelled controls are the only activators.
7. **Cmd+K “Surprise Me” in v1.** The Spin button satisfies the lane's `or`; palette preflight currently rejects vague phrases, and a bridge would add precached bytes plus a parity decision.
8. **2-D Mood Dial.** Heterogeneous node bundles have no union; CR3 owns the only scalar gesture-authorship axis and ADR 0069.
9. **Critic badges or highlight-clipping candidate filtering.** CR8 owns critics, which advise only.
10. **Running the Fan variant draft.** Current recipe jobs cannot bind a per-job immutable Look snapshot or heterogeneous plan-preset operation; CR9 must rehearse and compile first.
11. **Second compositor/context.** It duplicates resources and cannot share WebGL textures safely.
12. **Seven-round live A/B in the shipped cuts.** The design is complete, but `Compositor.ts` and `effectComparison.ts` belong to CR4 Half B until its lifecycle lands (north-star §11.10); CR5c then rebases onto it and measures its eager delta under the corrected §4.9 rule.
13. **`plan:` candidates in CR5a/CR5b.** A plan preset's only admitted execution channel today is a reviewed plan step (ADR 0034 / ADR 0021), and the Fan sits on a finished, plan-less refusal. CR5d admits them once CR2 ships a plan-less checked path; until then the namespace exists in the type and the table but never resolves.
14. **Keeping the strip after commit.** Existing Look application stacks nodes; a second “change my mind” tap could accumulate treatments. V1 closes after one witnessed commit; Undo then a new Fan is honest.

## 10. Acceptance criteria

### Targeted implementation gates

Run these one file at a time; every command exits 0 and its named assertions pass:

1. **(CR5a)** `npx vitest run src/lib/automation/agent/local/agentFanCandidates.test.ts`
   - Exact word table, namespaces, 23 plan / 24 Look source coverage, the declared 24-member Look union's set-equality and length-24 assertions against `AI_TREATMENT_PORTABLE_LOOK_IDS`, a `@ts-expect-error` proving a non-catalog Look id is a **type error** and not merely a null resolve, deduplication/tie-break, deterministic deep equality, honest empty, two eligible reasons, every ineligible reason, the `look:`-only shipped filter with its two-to-four counts, and the universal four-candidate cap (no size-dependent branch exists — §1.11).
2. **(CR5a)** `npx vitest run src/ui/automation/agentRun/AgentRunWorkspace.localPlanner.test.tsx`
   - Both existing `Make it pop somehow.` tests still see the exact refusal and zero execution/provider calls; they now also see the exact two IDs `look:clarity-pop`, `look:vivid`. Audition writes no History; exact selection commits one checked edit; stale/unknown/import-failure cases and a lease displaced between audition and click commit none. Provider sources have no Fan.
3. **(CR5a)** `npx vitest run src/ui/automation/agentRun/fan/AgentFanStrip.test.tsx`
   - The radiogroup's accessible name is `AGENT_FAN_GROUP_LABEL`; hover/focus parity, mouse click/Enter commit, Escape clear, touch same-candidate second tap, different-candidate reset, 44 px classes/contracts, focus return, no initial preview, one-commit close, and exactly one CR1 frame group registered on mount and unregistered on close, with no second chip or `aria-live` node.
4. **(CR5b)** `npx vitest run src/ui/automation/agentRun/fan/agentFanReel.test.ts`
   - Fake-rAF elapsed-time sequence, 8/s ceiling, deterministic landing, reduced motion, every cancellation edge, one start/landing announcement, zero intermediate announcements, a non-`shown` result code skipping the slot, and no global key listener.
5. **(CR5c, gated on §14.3)** `npx vitest run src/lib/automation/agent/operation/agentFanTasteLedger.test.ts`
   - Exact keys, closed axes, integer bounds, 255 decay, malformed silence, no identifying/free-text fields, counter math, five-comparison/strict-majority display, and proof the only output is a starting cursor.
6. **(CR5b)** `npx vitest run src/lib/automation/agent/recipe/agentFanVariantQueue.test.ts`
   - 1–40 operator count, stable candidate × scale order, 1000 default, CR3 scale passthrough only after its witness/parser, `look:`-only entries, primitive job variables, `parseAutomationVariantQueueJson` round-trip, literal `executionAuthority: 'none'`, and zero runtime/enqueue/export calls.
7. **(CR5a, unchanged file)** `npx vitest run src/lib/automation/project/aiTreatmentPlan.test.ts`
   - Run as a regression check only: CR5 edits neither that module nor its test (§3.1). All 24 portable IDs retain exact snapshots and unknown IDs stay null; the closed union lives in `agentFanCandidates.ts`.
8. `npx vitest run src/state/editorStore.test.ts -t "commits the exact deterministic nodes shown by a look audition as one undoable command"`
   - Existing manual Look semantics remain green; this does not substitute for the Fan checkpoint/witness test.
9. If CR5c is authorized after CR4's lifecycle lands: `npx vitest run src/engine/Compositor.incrementalComposite.test.ts` and `npx vitest run src/lib/effect/effectComparison.test.ts`.
   - Left captures once, right remains live, either derived identity recaptures, canonical/resource mismatch refuses and restores, context loss invalidates, no document-sized CPU readback, and legacy effects-bypassed comparison is unchanged.

### Source and contract checks

10. `npm run lint` and `npm run typecheck` are clean with 0 warnings/errors on the CR5 implementation branch.
11. `npm run docs:source-pins -- .codex/cr5-the-fan.md` exits 0. This command inventories static source readers rather than validating prose line citations; the current planning-tree output is `PATH  MATCH  DEPENDENTS` followed by `(no matching paths)`. If the rebased tree reports a reader, inspect it before implementation.
12. `rg -n "agentProviderTurn|runAgentProviderTurnV1|fetch\\(" src/lib/automation/agent/local/agentFanCandidates.ts src/lib/automation/agent/recipe/agentFanVariantQueue.ts src/ui/automation/agentRun/fan` returns no production hits. If CR5c is authorized, include `src/lib/automation/agent/operation/agentFanTasteLedger.ts` in the same command.
13. `rg -n "addEventListener|onKey|\\.key|\\.code" src/ui/automation/agentRun/fan src/lib/automation/agent/local/agentFanCandidates.ts src/lib/automation/agent/recipe/agentFanVariantQueue.ts` shows only component-scoped Fan handlers; review every hit and require no `window`/`document` key listener and no Space branch outside the focused native Spin button.
14. `git diff --check` is clean. `git diff --name-only` contains only §8 positive paths; registration/ADR/PLAN/index files appear only in orchestrator commits.

### Browser and measured acceptance

15. Desktop local-planner run: `Make it pop somehow.` renders the exact unchanged refusal plus the two CR5a candidates. Hover/focus changes the full canvas without changing document object, revision, undo depth, checkpoint, or witness. Approving the visible candidate creates exactly one native command/checkpoint/witness and closes the Fan; a document mutated between audition and click refuses with nothing applied.
16. At 4000 × 3001 (>12 MP), the candidate count is ≤4 and no size-dependent branch exists. Report 30 audition cycles and three reel runs: p50/p95 CPU submit time, longest frame, dropped frames, context-loss/preview failures, and browser/device. Do not set an aspirational pass number after seeing the result; if visible jank occurs, disable reel above 12 MP and record a deviation rather than weakening the cap.
17. At 375 × 812, no viewport overflow; sheet remains 323 px; first tap auditions, same second tap commits, different tap resets, scrolling never commits, Cancel restores, and every target is at least 44 px.
18. Keyboard/AT: radiogroup arrow audition (named by `AGENT_FAN_GROUP_LABEL`), Enter commit, Escape restore, the same five existing live regions with the Fan's “Press Enter to approve it, or Escape to restore.” ending and never “Enter or Space”, no announcement flood, focus restored after every close/failure, and the frames reachable from CR1's one chip listbox. Canvas Space pans; focused Spin Space activates only the button.
19. CR5a's E2E additions land in `tests/e2e/agent-run.browser.spec.ts` and CR5b's in `tests/e2e/touch-agent-run.browser.spec.ts`. They call the helper by its pre-rename name and do not edit `prepareAndRunAgentGoal` at `tests/e2e/agent-run.browser.spec.ts:441-451`; the orchestrator's RENAME lane owns that rewrite for every caller at once (`.codex/north-star-canvas-reply.md:215-218`, §11.10-§11.11).
20. Bundle: run `npm run build`, then `npx vite-node scripts/check-bundle-budget.ts`; quote all five numbers and deltas. `dist/agent-lazy/` contains every Fan production module, and no Fan source appears in entry/boot/precache sourcemaps. Any >2 kB Agent delta, or any measured eager delta, stops for orchestrator review; the boot shape guard and precache root set must be unchanged.

### The one serial integration gate

After all CR lanes are rebased onto one quiet integration tree, the orchestrator runs, never concurrently:

```text
npm run verify
npx vitest run --no-file-parallelism
npm run test:e2e:agent-run
```

Then run the CR5 touch project/file according to `docs/agents/e2e-discipline.md` if it is not included by `test:e2e:agent-run`. The gate-swept commit is the commit merged; no post-gate fix is silently included.

## 11. Verification — the mutation script

The most load-bearing new guard is **closed candidate + exact source witness + checked commit**. It has three arms because a whitelist test alone cannot prove the UI does not fall back, and a one-undo test alone cannot prove the Agent witness exists.

For each mutation: confirm a clean owned file, record `shasum -a 256 <file>`, apply the one-line mutation with `apply_patch`, run the named single test and require the named failure, reverse the exact patch with `apply_patch`, then require the restored sha256 to equal the recorded value and rerun green. Record before/restored hashes in the implementation report.

1. **M1 — unknown ID fallback.** In `agentFanCandidates.ts`, change the namespaced resolver's unknown-ID branch from `return null` to return the first portable Look.
   - Expected red: `agentFanCandidates.test.ts` fails “unknown and cross-namespace IDs refuse without fallback”; the wrapper's honest-empty case must also fail.
   - If it stays green, the UI could turn registry drift into a different edit; fix the test before restoring.
2. **M2 — stale source accepted.** In the Fan commit adapter, delete the click-time `document === expectedDocument && revision === expectedRevision && activeLayerId === expectedLayerId` arm while leaving ID and lease validation intact. This is the arm that replaced the withdrawn rendered-frame token (§1.4.6), so it is the guard that has to be proven.
   - Expected red: `AgentRunWorkspace.localPlanner.test.tsx` fails the deferred stale-preview case on exact executor call count, document identity, revision, and undo depth.
   - Resolve the test's promise after installing the newer document so this is not an equivalent mutant.
3. **M3 — checked executor bypassed.** Replace the portable-Look branch's `executeAgentLocalToolV1` call with the editor's direct `applyPreset` action.
   - Expected red: the exact Fan commit test fails on missing `AgentMutationCheckpoint` / exact commit witness even though native undo depth may be one. This proves north-star §4.2 rather than merely editor undo.
4. **M4 — lazy boundary crossed.** Replace the `await import('@/ui/automation/agentRun/fan')` mount in `AgentRunIntakePresentation.tsx` with a static import, rebuild, and re-run the gate.
   - Expected red: Fan modules no longer appear only under `dist/agent-lazy/` — they are pulled into the importer's eagerly reachable graph — and the entry/boot/install-precache deltas become nonzero against the pre-mutation measurement. Restore and remeasure. No root-registration test is involved, because CR5 registers no root (§6.1).

For layered candidate admission, M1 and M2 must both be observed red; one does not substitute for the other. For checked mutation, M3 must fail specifically on checkpoint/witness absence rather than on a mocked function name. M4 is run only after the orchestrator root contract exists.

If CR5c is authorized, add a fifth mutation: omit `right.layers` from the derived-comparison capture key. `Compositor.incrementalComposite.test.ts` must fail after a same-revision right candidate swap; restore by sha256. This guards the source finding that the old one-document key is insufficient.

## 12. Risks / known failure modes

1. **ADR 0024 is easy to violate accidentally.** Adding an optional property to the planner refusal looks harmless but breaks byte/deep equality and blurs planner vs presentation. Keep the wrapper outside the turn union.
2. **CR1/CR2 names are provisional.** Their specs were absent during planning. Rebase first; never land a second preview slot or preset admission path just to preserve names in this document.
3. **Preview/commit drift.** Editor `OP_PRESETS` may evolve while portable policy snapshots intentionally do not. Preview and commit must share the audited snapshot/digest, not resolve from different tables.
4. **Plan presets are not Looks.** Treating them as node bundles could lose target kind, operation, expectation, and ADR 0021 checks. Use CR2.
5. **Slot competition.** Effect solo, layer blend, history scrub, and CR1 proposal previews already compete. CR1 arbitration must refuse or displace predictably; CR5 cannot leave a hidden preview active.
6. **A reel can make a fast compositor feel slow.** React state churn or per-frame document allocation may dominate GPU submission. Keep scheduling/labels outside the canonical store, reuse candidates, and measure >12 MP.
7. **Touch double activation.** Browser-synthesized click after touch can turn first tap into two. Suppress the matching click and test real touch input, not only `userEvent.click`.
8. **Announcement flood.** Eight visual swaps per second cannot be eight live-region messages. Only start/land speaks.
9. **One-session/one-commit semantics must close the strip.** Leaving it open invites cumulative node stacks and spends more authority than the ADR counts.
10. **Taste language can become profiling.** Store only closed counters, show only arithmetic, and never say what kind of person the operator is. Malformed data must silence/restore catalog start.
11. **Taste can secretly rank.** A convenient sort would violate AX27. The only allowed influence is a circular starting cursor; membership, order, scoring, and commit stay source-deterministic.
12. **The bracket cache can show stale A.** Both derived identities, canonical witness, selection/LUT, generations, viewport, and drawing buffer belong in the key. Context loss must discard, never recover, the session.
13. **Eager engine bytes still cost, they just are not forbidden.** Under the corrected §4.9 a measured eager delta is allowed, stated and capped at 2 kB — but a green total fence is still not a licence to skip the measurement, and CR5c must not start before CR4's lifecycle lands.
14. **Variant JSON can look runnable when it is not.** The outer `executionAuthority: 'none'`, “draft” labels, and absence of a runtime call are required. CR9 must bind immutable snapshots before execution.
15. **Forty variants can become an unbounded Cartesian product.** The operator-authored cap is 40, deduplication is stable, and CR9 must retain its own target/job ceilings.
16. **Lazy root first-open offline failure.** The surface may be unavailable on a cold offline first use. The unchanged refusal remains usable; after first successful load the service worker runtime-caches the root.
17. **Library-module pins have a transaction gap.** A dead pin cannot precede its file, but an unpinned library module can be absorbed by whichever chunk imports it. The two new `src/lib/automation/agent/**` modules must be pinned by the orchestrator immediately after merge and before the first release build (§6.2); the UI files are already covered by the existing `src/ui/automation/agentRun/` prefix pin.
18. **The lease proves admission, not scan-out.** CR1's `{code:'shown', leaseToken}` is returned before the compositor draws the frame (`CanvasView.tsx:1667-1708` vs `:2122-2143`), so an operator who activates within the same frame can commit a candidate whose pixels have not landed yet. The mitigation is the click-time re-read of the exact source witness plus the lease identity (§1.4.6, M2), and the honest claim in the copy — “Nothing has been applied” until Approve. Do not restore a rendered-frame precondition; if the window ever produces a real complaint, it is a CR1 change, not a Fan one.

## 13. Report

The implementation lane's final message must include, in this order:

1. **Outcome:** which sub-lane landed (CR5a / CR5b), which stayed held (CR5c, CR5d), and the one-sentence user-visible moment.
2. **Git:** implementation commit SHA, rebased CR1/CR2 SHAs, final `git status --short`, and exact changed-file list grouped by owner.
3. **Authority:** ADR 0071 mint/owner decision, proof provider surfaces did not change, and the exact executor/checkpoint/witness evidence for one Fan commit.
4. **Candidate proof:** all goal rows and exact IDs, the shipped `look:`-only counts, 23/24 source counts, the declared union's set-equality and type-error assertions, honest empty, ineligible matrix, the universal four-cap, and preview/commit digest identity.
5. **Interaction proof:** desktop hover/focus/click, 375 × 812 two-tap behavior, keyboard/AT narration, Space-pan preservation, reduced motion, and lifecycle cancellation edges.
6. **Measurements:** 4000 × 3001 p50/p95/longest audition time, reel dropped frames and browser/device; if CR5c ever runs, seven-round pair timing and context-loss result.
7. **Bundle:** before/after gate quotes for entry, boot, install-precache, Agent on-demand, non-Agent on-demand; `dist/agent-lazy/` contents; the exact `MANUAL_CHUNK_SOURCE_PINS` path list handed up for the orchestrator's post-merge commit; whether >2 kB escalation was approved. Do not report only the final fence status.
8. **Verification:** every targeted command/result, e2e cases, serial integration gate result if the orchestrator ran it, and M1–M4 mutation table with red reason plus before/restored sha256. Separate baseline failures from CR5 failures.
9. **Deviations and remaining risks:** every dated implementation deviation inserted into this file, owner calls, CR9 handoff status, and whether Cmd+K remains deferred.
10. **Hand-ups for orchestrator-owned lanes:** the two library module paths needing exact pins (§6.2); the `gimpshop:agentFanTaste:v1` key for the consolidated AX27 §1D.3 amendment if CR5c ran; and, for the docs lane, the Fan paragraphs plus the two pins on the borrowed caption (`docs/manual/accessibility.md:253-254`, `docs/manual/presets-and-looks.md:114`) that CR1's parameterisation touches.

Hand back this README row verbatim:

```md
| [`cr5-the-fan.md`](cr5-the-fan.md) | CR5 — The fan: refusal becomes a live choice |
```

Hand back a 3–6 sentence PLAN paragraph using this template (the orchestrator supplies the heading and replaces every placeholder):

```md
CR5a `<status>` on `<date>` at `<sha>` after CR1 `<sha>` and CR2 `<sha>`. Eligible keyless refusals now retain their exact reason and copy while offering `<2-4>` shipped portable Looks through the full-canvas transient preview path; Approving one lands as a single native undo command with `<checkpoint/witness evidence>`, gated on CR1's admission lease plus the exact source witness re-read at click time. ADR **0071** `<mint status>`; provider seats are unchanged and bare Space remains canvas pan. CR5b `<shipped/held>` the focused Spin reel `<measurement>` and the inert `executionAuthority:'none'` variant draft for CR9; CR5c (seven-round bracket + taste counters) stays held for CR4's `Compositor`/`effectComparison` lifecycle, and CR5d (`plan:` candidates) for a CR2 plan-less execution path. Bundle deltas were `<five deltas>` with every Fan module under `dist/agent-lazy/` and no new root; `<escalation/owner decision>` and `<remaining follow-up>` remain recorded in `.codex/cr5-the-fan.md`.
```

## 14. Open questions for the owner

1. **ADR 0071:** Confirm that one explicit candidate activation may narrow the existing keyless refusal into one checked portable-Look commit under the exact narrow/count/revoke draft in §2. The *number* is settled by north-star §5 and is not an open question; what is open is the narrowing itself. Without that confirmation and the orchestrator's mint, CR5a may ship audition only and commit stays disabled.
2. **CR5c's compositor cut — a measurement request, not a byte-identity gate:** after CR4 Half B lands its `Compositor`/`effectComparison` lifecycle, CR5c measures the additive derived-document comparison method and reports the five gate numbers. Confirm the lane may spend a measured eager delta under bundle-audit §5's 2 kB escalation rule (boot shape guard and precache root set unchanged), or defer the live A/B bracket entirely. CR5a and CR5b must not decide this by editing the eager engine.
3. **The durable Fan taste key:** may the Fan persist a closed pairwise counter under `gimpshop:agentFanTaste:v1` whose sole effect is the initial focus/reel cursor (AX27 §1D.3)? It stores integers only — no ids, goals, timestamps or text — and is covered by the existing prefix erase path, but it is a durable local record and the one AX27 renegotiation this lane exercises. `agentFanTasteLedger.ts` and §10.5 are gated on this answer, not on question 2. If it is yes, the key is named in the orchestrator's consolidated AX27 §1D.3 amendment (north-star §11.9) so reset and Erase Local Data cover both keys.

> **REVISION (review, 2026-09-03): questions rewritten.** The planning pass asked the owner to adjudicate an ADR number the schedule had already assigned, framed the compositor cut as a byte-identity gate that §4.9 no longer imposes, and gated the durable taste store on that unrelated question. A fourth candidate question — whether CR1 would add a rendered-frame witness — is deleted: north-star §11.10 answers it (it will not; commit uses the admission lease plus the click-time witness, §1.4.6).

> **NOTE (orchestrator RENAME lane, 2026-09-04): the canonical e2e helper this spec calls by its pre-rename name no longer exists — `prepareAndRunAgentGoal` is now `prepareAndRunProviderGoal` (provider seats, unchanged body and assertions), and the keyless seat has `runInstantLocalGoal` in `tests/e2e/instant-local.agent-run.browser.spec.ts`. This spec landed before the rename and its `file:line` citations are correct for the tree it landed on; a lane rebasing onto main today calls the new names.**

## 15. Implementation deviations (CR5a, 2026-09-04)

> **DEVIATION (implementation, 2026-09-04): the intake presentation is not the fan's caller, so the seam is a context the workspace publishes.** §8 lets this lane edit `AgentRunIntakePresentation.tsx` "only to mount the lazy Fan/fallback beneath the unchanged refusal", which assumed that file could be handed what the fan needs. It cannot: `AgentLocalPlannerPresentation` receives only `{active, intent, notice, onShowCapabilities}` (`src/ui/automation/agentRun/run/AgentRunIntakePresentation.tsx:103-116`), and its one caller is `AgentRunIntakeRegion.tsx:537-545`, which is outside this lane's positive list. The lane therefore built the seam as a React context declared in the owned `fan/AgentFanLazySurface.tsx`: `AgentRunWorkspace.tsx` derives the frozen wrapper where the goal, run id and observed document live and publishes it through `AgentFanMountProvider` (nested directly inside the existing `AgentRunCoreContext.Provider`), and the intake presentation renders `<AgentFanLazySurface />` beneath the unchanged refusal and its redirect. No file outside §8 was edited, no prop was added to a region, and `AgentRunWorkspace.regions.test.ts`'s anti-redrill guard is untouched.

> **DEVIATION (implementation, 2026-09-04): CR1's chip host has no seat for a finished refusal, so the fan mounts it in effective peek only — CR6's shipped precedent.** §3.22, §5.4 and §10.3 assume the fan registers one frame group into an already-mounted `AgentCanvasReplyControls`. The host is mounted in exactly two places, both inside `AgentRunDecisionRegion.tsx` (CR1's file, negative ownership): `AgentCanvasReplyHost` renders only while `canvasReply !== null` — a pending proposal or plan review (`:151-229`) — and `AgentInstantCanvasReplyHost` only for an admitted Instant window (`:252-310`). A finished, refused run is a third seat with neither, and adding it is a `AgentRunDecisionRegion.tsx` edit this lane may not make (CR4 needed its own `cr4-mount` lane for exactly this). The lane followed the shipped precedent instead: `AgentLookFindings.tsx:238-258` mounts CR1's own host *in effective peek only*, with one frame group, because on the desktop column the feature's own region already is the accessible twin and a second listbox beside it would duplicate the same options. `AgentFanStrip.tsx` does the same — one group `agent-fan-options`, the caller-supplied `Approve` primary, `Cancel` as the optional third control — so there is still exactly one chip and one listbox program-wide, and no host semantics change. **Handed up:** the desktop chip seat for a settled-refusal fan is a `AgentRunDecisionRegion.tsx` change for the orchestrator or a CR1-owning lane; this lane publishes no dormant frame group for it, because AGENTS.md's dormant-code rule forbids shipping a producer with no consumer.

> **DEVIATION (implementation, 2026-09-04): `ResolvedAgentFanCandidateV1` resolves synchronously and its `previewDigest` is the audited snapshot's own canonical serialization.** §3.1 types `previewDigest: string` without saying what produces it. A SHA-256 (`digestLookPresetSnapshotV1`) would have made resolution async and unusable in render, where the strip needs labels. The lane uses `serializeLookPresetSnapshotsCanonical([snapshot])` — the shipped audited serializer — as an exact identity string compared by equality between the audition and the commit. It is stronger than a hash for this purpose (no collision surface) and adds no local crypto of the lane's own.

> **DEVIATION (implementation, 2026-09-04): `source.goalDigest` is the fixed FNV-1a §3.3 already specifies, computed synchronously.** §3.1 requires a `goalDigest` on the wrapper and §3.3 fixes 32-bit FNV-1a (`offset = 2166136261`, `Math.imul(value, 16777619) >>> 0`) as the reel's hash of it. Making the wrapper's own digest asynchronous would have made the refusal branch of the run loop await. `agentFanGoalDigestV1` is that same FNV-1a over the case-folded goal's UTF-8 bytes; it is session-only, never persisted, never announced and never egressed, and CR5b's reel consumes it unchanged.

> **DEVIATION (implementation, 2026-09-04): §3.2's audition sentence and §5.3's measured caption are one constant.** §3.2 gives “Previewing “<label>” on the canvas. Nothing has been applied. Press Enter to approve it, or Escape to restore.” while §5.3 requires the same caption to carry the ordinal (`2 of 4`) and the source (`shipped Look`). Two constants would have meant the canvas said one thing and the column another. `agentFanAuditionCaptionV1` is the superset both sections describe: “Previewing “<label>” on the canvas, <n> of <m>, shipped Look. Nothing has been applied. Press Enter to approve it, or Escape to restore.” CR1 already made the announcement caller-supplied (`AgentRunWorkspace.tsx:9756-9760` passes `announceShown`), so no `CanvasView.tsx` parameterisation was needed and the shipped look-preset sentence and its two doc pins are byte-unchanged.

> **DEVIATION (implementation, 2026-09-04): the fan carries one polite status line in the workspace column.** §10.3 asks for "no second chip or `aria-live` node". Read literally that would leave the stale, unavailable and kept sentences unannounced. The constraint the spec argues for everywhere else (§1.4, §5.3) is about **CanvasView's five persistent live regions**, and those are unchanged — `transientDocumentPreviewWiring.contract.test.ts` still pins `aria-live` at five. The fan's own `role="status"` line lives in the review column, exactly as CR6's Look region ships one (`AgentLookFindings.tsx:168-176`), and the audition itself is announced through CR1's transient-preview channel rather than through it.

> **DEVIATION (implementation, 2026-09-04): the four-cap is applied over the union, then the `look:` filter.** §1.3.5 caps the derivation at four and the review revision adds the shipped `isFanShippableCandidateV1` filter, without stating the order. Cap-then-filter is what makes the revision's own shipped table true: the first matching row always contributes four distinct ids, so the shipped list is exactly that row's `look:` half — 2, 3 or 4, never 1 and never 5. Filter-then-cap would have pulled ids from a second row into the first row's window and changed four of the eight printed rows.

> **DEVIATION (implementation, 2026-09-04): the fan reproduces the checked executor's own target rule, which §3.1 does not state.** `executeAgentApplyPortableLookV1` refuses a live selection, a non-raster active layer, a locked layer, and text/vector content (`agentRecipeActionExecution.ts:70-82,:271`). Offering an option the executor would refuse would put a press in front of someone that could only fail, so `agentFanTargetLayerV1` applies the same rule at audition time and again at commit time, written once so the two cannot disagree.

> **DEVIATION (implementation, 2026-09-04): §11's M2 needed a non-equivalent discriminator, and M4's expected red does not hold.** M2 (delete the click-time source-witness arm) **survived** its first run against both the workspace case and the session case: the checked executor's own `expectedDocument` fence refuses a moved document with the same closed code, so a result-code assertion cannot tell the two guards apart, and the workspace case is additionally covered by the controller's revocation effect. The arm is still load-bearing for a reason the code assertion can see — with it, a stale press never enters the executor, never queues for the automation lock, and the person gets the honest stale sentence — so `agentFanSession.test.ts` now counts executor entries through a pass-through spy over the real module, and M2 is 1 red on `executor.calls`. **M4 is structurally equivalent** and is reported rather than claimed: §6.1 routes every file under `src/ui/automation/agentRun/fan/` to the `agent-run` chunk through the existing prefix pin (`vite.config.ts:365`), so a static import of the barrel moves no bytes between roots. Measured: entry +0.01, boot +0.01, install-precache +0.06, Agent on-demand +0.70, non-Agent 0.00 kB gzip, with every fan module still under `dist/agent-lazy/`. What does go red is the source contract in `AgentFanLazySurface.test.tsx` ("is the only value edge into the fan barrel, and it is a dynamic import"), which is the guard the repo can actually hold.

> **DEVIATION (implementation, 2026-09-04): the two-tap and hover rules are consumed from CR6, not re-derived.** §3.1 and §4.3 describe hover-auditions, touch suppression and the second-tap identity in prose. CR6 shipped the browser-measured predicates for exactly this on 2026-09-04 — `transientCanvasMarkHoverAuditionsV1` (a tap leaves a phantom cursor, so the audition rides `pointermove`, never `pointerenter`) and `transientCanvasMarkPressActivatesV1` (a tap is one gesture the browser spends as focus-then-click, so the click trailing the focus that created an audition may not resolve it). `AgentFanStrip.tsx` uses both, and inherits CR6's `[inert]` blur guard: a blur caused by peek marking the column inert is the product's own doing, not a request to stop looking.

> **DEVIATION (implementation, 2026-09-04): the local-tool executor test double now treats `onCheckedDocumentSuccessor` as optional, because it is.** `ExecuteAgentLocalToolInputV1.onCheckedDocumentSuccessor` is optional (`agentLocalToolExecution.ts:108`) and the fan supplies none — it has no run loop to hand a successor to and reads the store back itself. The double in `AgentRunWorkspace.localPlanner.test.tsx` called it unconditionally and threw for any caller that omitted it; it now matches the real contract (`input.onCheckedDocumentSuccessor?.(successor)`). No assertion was weakened.

> **DEVIATION (implementation, 2026-09-04): the e2e helper the spec names by its pre-rename name no longer exists, and the keyless seat needs none.** Binding rule 2 and §10.19 say to call `prepareAndRunAgentGoal` without editing it; the RENAME lane's own note at the end of this spec records that it is now `prepareAndRunProviderGoal` and is provider-only. The two CR5a scenarios compose the existing keyless helpers instead — `openLookEligibleEditor`, `agentRunWorkspaceRegion`, `chooseLocalPlanner`, `waitForAgentRunQuietGround`, `primaryAgentAction`, `editorMutationState` — and edit none of them. They are handed up **unrun**: the lane runs no Playwright.

> **DEVIATION (e2e repair, 2026-09-04): the audition scenario's Escape was addressed to nothing; the fan's Escape is region-scoped and stays that way.** The lane's first browser scenario (`tests/e2e/agent-run.browser.spec.ts`, "a refused goal keeps its refusal and offers two shipped Looks that change nothing") auditioned by `hover()` and then called `page.keyboard.press('Escape')`, assuming §2's "Escape … clears the preview" is a document-level key. It is not. `AgentFanStrip.tsx`'s `onRegionKeyDown` sits on the fan `<section>`, so the key must arrive inside it — the same shape as the shipped Look list's own Escape (`src/ui/panels/PropertiesPanel.tsx:764-779`) and as CR1's chip host, which states the reason outright: "swallowing it would take Escape away from whatever else owns it" (`src/ui/automation/agentRun/proposal/AgentCanvasReplyControls.tsx:468-476`). A mouse hover moves no focus, and a probe run in Chromium measured `document.activeElement` as `BODY` at the press, so the key reached no handler and the speculative frame correctly stayed up; the scenario, not the product, was wrong. §5.1's Escape sentence sits inside the radiogroup's keyboard contract and is unchanged. The scenario now asserts both halves — an unaddressed press leaves the audition exactly where it is, and `optionLocator.first().press('Escape')` restores the canvas — and `AgentFanStrip.test.tsx` gained the matching boundary case ("leaves an Escape addressed outside itself alone"), because a window listener is invisible to every focused-target test. This is the keyboard form of the program's "a press onto nothing is silent" trap: a bare `keyboard.press` after a pointer-only gesture is addressed to `document.body`.
