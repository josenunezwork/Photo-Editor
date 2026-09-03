# cr5-the-fan — Refusal becomes a live choice

When GIMPshop Web cannot safely turn a qualitative request into one exact edit, it should keep the honest refusal and put three or four shipped, local choices directly on the canvas: hover or focus to audition, tap or Enter to commit one witnessed undoable result, or press Spin to explore the same bounded set. This lane deliberately stops short of pretending that arbitrary A/B compositor comparison or forty-output execution already exists: it specifies those seams, makes the variant handoff inert, and holds the seven-round live bracket until its eager-byte and resource-witness contract is explicitly resolved.

## Binding lane rules

1. **READ FIRST, in this order:** `AGENTS.md` (Directory layout, Session hygiene, Guardrails), `PLAN.md` Open work, `docs/agents/spec-authoring.md` in full, `.codex/north-star-canvas-reply.md` in full, this spec in full, then the merged `.codex/cr1-canvas-reply.md` and `.codex/cr2-numbers-are-our-job.md`. Read `docs/agents/bundle-audit.md` §5, ADRs 0024, 0027, 0034, 0042, 0058, 0065, and 0066 before touching runtime code. If CR3 has already merged, read `.codex/cr3-the-handle.md` too, but CR3 is not a prerequisite for the 100% Fan.
2. **Merge order is CR1 → CR2 → CR5.** CR1 and CR2 merge before this implementation lane starts; rebase onto their verified post-merge `main`. CR3 is independent. If it happens to merge first, consume only its public strength value/adapter and do not take ownership of its handle, parser, or ADR 0069.
3. **Do not edit `PLAN.md`, `.codex/README.md`, or any ADR.** The orchestrator writes those after verification. Hand back the exact README row and PLAN paragraph required by §13.
4. **File ownership is absolute.** Edit only the positive paths in §8. Do not recreate an incoming CR1/CR2 API under a second name. If either merged sibling claims one of this lane's proposed files or makes the proposed seam false, stop, record a dated implementation deviation in this file, and ask the orchestrator to repartition ownership.
5. **Spec-then-falsify before implementation.** Re-read every source pointer used below against the rebased tree. A false premise is recorded here exactly as:

   > **DEVIATION (implementation, YYYY-MM-DD):** The spec assumed `<assumption>` at `<old pointer>`. The rebased source actually does `<truth>` at `<fresh file:line>`. The lane therefore built `<replacement>`.

   Do not silently force the proposed design through a changed graph.
6. **Preserve the refusal.** ADR 0024's zero-supported-clause refusal object, reason code, copy, timeline, and terminal status stay exact. Fan data is an additive local presentation wrapper; it is never an `AgentProposalV1`, never enters `AgentTurnResponseV1`, and never travels provider-ward.
7. **Authority first.** Do not implement the commit adapter until the orchestrator has minted or explicitly incorporated the §2 ADR draft. A preview is zero authority; a candidate selection is one narrowly admitted human decision; the only commit path is the checked local executor or CR2's reviewed preset-plan executor.
8. **Pin first.** The Fan is reached only after Agent Run is open, so `docs/agents/bundle-audit.md` §5 routes it to the existing `agent-lazy/` root. The orchestrator must add exact `agent-run` source pins after the files exist; this lane must not edit `vite.config.ts`. A failed or missing dynamic import leaves today's refusal and redirect intact.
9. **The bracket is held unless its byte proof exists.** Do not edit `src/engine/Compositor.ts` in the initial lane. The conditional CR5b ownership in §8 becomes active only after the owner chooses one of §14's engine options and the orchestrator assigns that file explicitly.
10. **Verification is quiet and serial.** During implementation run only the targeted tests in §10. The orchestrator alone runs the single serial integration sweep; never overlap Vitest, build, or Playwright processes in this checkout.

## 1. Evidence

### 1.1 The checked-out program and incoming dependencies

1. `PLAN.md:56-66` says the listed entries are the only open work and treats the UX/agent sweep as a menu rather than a schedule. Canvas Reply is therefore governed by its own north-star and the orchestrator's later PLAN entry, not by an already-open milestone row.
2. The Canvas Reply north-star defines CR5 as an M-sized lane after CR1 and CR2 at `.codex/north-star-canvas-reply.md:157-172`; CR1 owns the proposal-to-canvas slot and phone/AT contract, while CR2 owns qualitative preset-plan admission at `:164-168`.
3. Planning checkout observation on 2026-09-03 (`git worktree list --porcelain`, then `git -C <worktree> status --short` and `git -C <worktree> rev-parse HEAD`): all nine CR worktrees were clean at `1d0926f35fba7e72a741b933efe586dbd60437d0`, but `.codex/cr1-canvas-reply.md`, `.codex/cr2-numbers-are-our-job.md`, `.codex/cr3-the-handle.md`, and `.codex/cr9-do-this-to-the-rest.md` did not yet exist in this tree or their sibling worktrees. This is a dated Git observation, not a source-file claim, and no incoming API name in this spec is implementation proof.

> **DEVIATION (planning, 2026-09-03):** The north-star names CR1 and CR2 as concrete prerequisites, but their spec files and exports do not yet exist in the inspected worktrees. This spec therefore defines required capabilities rather than inventing final sibling symbol names; the implementation lane must rebase after CR1 then CR2, replace every `<CR1 …>` / `<CR2 …>` seam below with the actual merged export, and stop on an ownership conflict.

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

1. `AgentPlanPresetIdV1` is an explicit 23-member union at `src/lib/automation/agent/plan/agentPlanPresets.ts:45-68`. `AGENT_PLAN_PRESETS_V1` is the closed table (`:70-105`, entries begin at `:140`), and `agentPlanPresetIdsV1` / `resolveAgentPlanPresetV1` sort and null-refuse at `:402-417`.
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

6. An eligible refusal with no matched row carries `fanCandidates: []`; it does not show generic “popular” Looks. Unsafe, negated, ambiguous, too-many-step, plan-decision, observation, capability, and budget refusals never receive the wrapper.

### 1.4 The shipped audition path is transient and already has the needed lifecycle

1. `PropertiesPanel` starts a Look preview through `actions.previewLookPreset({kind:'show', ...})` at `src/ui/panels/PropertiesPanel.tsx:455-474`, schedules mouse/pen hover at `:476-490`, clears on unmount and document/layer/revision change at `:492-504`, and clears on window blur or hidden visibility at `:518-533`.
2. Its interaction twins already exist: pointer hover at `src/ui/panels/PropertiesPanel.tsx:707-733`, touch suppression at `:734-740`, focus audition at `:742-753`, Escape restoration at `:764-779`, and apply through the editor preset action at `:781-790`.
3. CanvasView's request handler creates a transient-revision derived document and clears competing effect/layer previews at `src/ui/canvas/CanvasView.tsx:1667-1708`. The render loop selects `documentForLookPresetPreview` at `:2122-2127`, then calls the ordinary compositor at `:2132-2143`. No canonical document or History write is needed to audition.
4. The current CanvasView region announces: **“Previewing <label>. <node count>. Press Enter or Space to apply, or Escape to restore.”** at `src/ui/canvas/CanvasView.tsx:7026-7030`. The new Fan must feed CR1's agent-agnostic caption seam into this existing region; it must not mount a new `aria-live` node.

> **DEVIATION (planning, 2026-09-03):** North-star §7 says CanvasView exposes four live regions at `src/ui/canvas/CanvasView.tsx:7016-7032`; the live source has five at `:7016-7036` (guide, comparison, Look preview, effect solo, and history scrub). CR5 reuses the Look-preview region and adds zero live regions. Tests should assert the count remains five after CR5, unless CR1 deliberately consolidates it first and records that change.

5. `src/lib/shell/lookPresetPreview.ts:11-31` defines the request/summary shapes; `:50-94` creates and identity-checks the preview; `:105-133` derives the display document. Portable-Look candidates reuse this path. Plan-preset candidates must use CR1's generic proposal/preset-bundle derived-document slot, because a plan preset is not an `OpPreset`.
6. The current `previewLookPreset` handler returns success after installing transient state at `src/ui/canvas/CanvasView.tsx:1667-1708`; the compositor does not render that derived document until the later frame at `:2122-2143`. A returned `true` is therefore an admission/installation result, not proof that the operator saw a frame.

> **DEVIATION (planning, 2026-09-03):** The raw Fan and this lane's starting brief say to reuse the Looks hover path through commit, but that path exposes no rendered-frame witness. An immediate click, Enter, or reel landing could otherwise commit before a frame was displayed. CR5 therefore requires CR1's agent-agnostic slot to mint an opaque presentation token only after the compositor returns from the matching frame, for both portable Looks and preset bundles. Until the merged CR1 API supplies that token, CR5 may audition and Spin but must disable/refuse commit.

### 1.5 Preview and commit are different authority paths

1. The manual Looks click at `src/ui/panels/PropertiesPanel.tsx:781-790` is enough for native editor undo, but it is not enough for north-star §4.2's Agent mutation checkpoint and commit witness.
2. The existing checked local executor accepts already-admitted args and an exact observed document at `src/lib/automation/agent/local/agentLocalToolExecution.ts:92-109`. For `gimpshop.apply_portable_look`, it resolves the immutable policy snapshot and calls the reviewed executor at `:591-624`.
3. After publication it requires the same document, exactly one revision, the exact published successor, and the newest native command at `src/lib/automation/agent/local/agentLocalToolExecution.ts:672-706`, then returns the captured checkpoint at `:708-715`.
4. The underlying commit proof verifies the exact published object and new native command, not a matching label, at `src/lib/automation/agent/execution/agentCommitWitness.ts:5-31`; `src/lib/automation/agent/execution/agentExactStoreCommand.ts:256-310` is the checked publication owner. CR5 must reuse that path for `look:` IDs and CR2's checked preset-plan path for `plan:` IDs. A direct `applyPreset` call is forbidden.
5. A local-planner refusal sets the run to `finished` at `src/ui/automation/agentRun/AgentRunWorkspace.tsx:3960-3988`; the run controller and execution owner are then released at `:5650-5658`. `executeAgentLocalToolV1` requires a caller signal and `assertActive` fence at `src/lib/automation/agent/local/agentLocalToolExecution.ts:217-245`. A post-refusal Fan therefore needs its own ephemeral abort generation; it cannot borrow the finished run's controller or assume the old execution lease still exists.

### 1.6 Reel entry and Space ownership

1. The global keymap opens Command Palette on Cmd/Ctrl+K at `src/lib/shell/keymap.ts:500-507`; it deliberately treats Space as a canvas/input-sensitive key at `:533`. Canvas interaction starts and ends Space panning at `src/ui/canvas/hooks/useCanvasInteraction.ts:972-993`.
2. No “Surprise Me” command exists. Command Palette's current synthetic agent offer is draft-only at `src/ui/layout/CommandPalette.tsx:110-140`, excludes itself from MRU at `:189-208`, and admits only a `likely-supported` preflight. The current preflight classifies no local match as outside/too-vague at `src/lib/automation/agent/agentGoalPreflight.ts:184-197,204-220`, so `surprise me` is not an honest reuse without changing that contract.
3. The lane brief allows the reel to start from Cmd+K **or** a Spin button. V1 chooses the focused **Spin** button inside the already-open Fan, which adds no editor command and no palette bridge. Cmd+K entry is a later measured follow-on; bare Space is never installed.

### 1.7 A/B comparison does not yet compare two derived documents

1. `Compositor` currently has only `CompositeVariant = 'full' | 'effects-bypassed'` at `src/engine/Compositor.ts:610-613`.
2. `renderComparison` at `src/engine/Compositor.ts:887-929` captures an effects-bypassed render of the same document into one drawing-buffer-sized RGBA8 texture, renders that same document `full`, then overlays the snapshot. Its identity fence is one document ID/revision plus layers, selection, generations, viewport, canvas, and drawing buffer at `:897-923`.
3. The full-composite cache keys one document's ID, layer-array identity, selection, revision, dimensions, and variant at `src/engine/Compositor.ts:972-1010`. Comparison texture allocation/release is at `:2981-3014`. Arbitrary derived A and B require both identities and a canonical resource witness; they are not a signature tweak with “no cache change.”
4. Existing tests pin same-revision derived layer/selection recapture and explicit comparison invalidation at `src/engine/Compositor.incrementalComposite.test.ts:461-545`; effect capture-key determinism is pinned at `src/lib/effect/effectComparison.test.ts:409-430`.

> **DEVIATION (planning, 2026-09-03):** The raw Taste Bracket REFINE assumes a supplied-derived-document method can reuse the current snapshot with no cache change. Source shows a one-document cache and an eager `Compositor` class, while the plain `Document` shape has no base-derivation provenance or resource witness at `src/model/Document.ts:20-36`. A correct method therefore consumes CR1-minted opaque derivation/resource leases and keys both derived identities; it also needs context-loss handling and new tests. `CanvasView` is deliberately eager and owns the compositor lifecycle (`AGENTS.md:577-578`), imports `Compositor` eagerly at `src/ui/canvas/CanvasView.tsx:5`, and constructs it at `:1922`; adding the method contradicts north-star §4.9's boot/entry/precache-byte-identical rule. Section 3.4 specifies the witnessed method, but the initial implementation refuses this cut until the owner resolves the byte boundary.

### 1.8 Taste may be counted, never psychoanalyzed

1. AX27's current ledger is integer-only, carries no IDs/digests/free text, and explicitly may not reorder, preselect, propose, or touch authority at `src/lib/automation/agent/operation/agentTasteLedger.ts:1-17`. It has schema/kind literals and bounded decay at `:25-44`, and a fail-closed exact-key parser/serializer at `:259-334`.
2. Creative Studio's taste memory similarly prohibits free-text personal claims and model-writable values at `src/lib/automation/studio/memory/tasteMemory.ts:1-24`; ADR 0042 makes its memory local, closed, count-bounded, and non-authoritative at `docs/adr/0042-brand-kit-and-reference-board-assets.md:47-51`.
3. North-star §5 permits pairwise rows and starting positions only, never commit selection or free text, at `.codex/north-star-canvas-reply.md:140-150`. CR5 therefore creates a separate exact V1 Fan row rather than widening AX27's exact schema or CR4's Keep/Undo semantics.

### 1.9 Variant queues exist, but a Fan queue is not executable yet

1. `AutomationVariantJob` is only `{name?, variables}` with primitive variable values at `src/lib/automation/recipe/recipeTypes.ts:181-192`. `parseAutomationVariantQueueJson` accepts a JSON array of direct or named variable records at `src/lib/automation/recipe/recipeVariables.ts:89-140`; binding substitutes declared tokens and revalidates at `:142-201`.
2. Runtime executes each job sequentially inside `withRevertedDocumentState` and gathers reports/exports at `src/lib/automation/recipe/runtime.ts:942-989`. The manual describes exactly “one recipe, many parameter sets” at `docs/manual/automation-recipes.md:212-232`.
3. Recipe token replacement can substitute `presetId`, but a portable-Look step must also carry a matching immutable snapshot; current `AutomationVariantJob` cannot carry one snapshot per job. Plan presets also span different tools and target kinds, so 47 namespaced candidates are not one parameter of one existing recipe.

> **DEVIATION (planning, 2026-09-03):** “Make N of these” cannot safely call the current variant runner. `runAutomationVariantQueue` accepts a bare recipe plus `AutomationVariantJob[]` and never inspects an outer authority field at `src/lib/automation/recipe/runtime.ts:942-973`, so a draft containing runnable `jobs` would not be inert. CR5 emits a bounded, session-only `FanVariantQueueDraftV1` with deliberately non-runnable `entries`; CR9 alone may resolve each entry, bind an immutable recipe/snapshot, compile `AutomationVariantJob[]`, and revalidate that compiled JSON through `recipeVariables.ts`. Until that consumer exists, the UI says no variants were created and exposes no runnable job array.

### 1.10 The four judged proposals survive only in narrowed form

The planning pass re-read the dated raw bundle under `/private/tmp/claude-501/-Users-josenunez-Projects-Photo-Editor/69e1b48e-f82e-4252-accf-255cdbf16fcb/scratchpad/magic`. Its consolidated CR5 brief is `fleet-synthesis.md:60-66`; the four judged inputs and their MECH/JUDGE/REFINE rows are `fleet-proposals.md:129-206`; the cross-program phone/AT correction is `fleet-critic.md:7-12`; and the forty-variant gap is `fleet-critic.md:28-30`. They are ideation evidence, not current-source authority.

| Judged proposal | Merged into CR5 | Source-verified narrowing |
|---|---|---|
| The Fan | Cuts 1 and 4 | Keep the three-to-four-choice full-canvas strip and one undoable commit. Preserve rather than delete the refusal because ADR 0024 wins; omit critic badges because CR8 owns them; close after commit because editor Looks stack. |
| Spin the Wheel | Cut 2 | Keep rAF/easing and the focused Spin button. Reject bare Space because `src/lib/shell/keymap.ts:533` and canvas interaction own pan; do not widen the bounded Fan into a dozen or all 24 Looks. |
| Taste Bracket | Conditional Cut 3 | Keep seven explicit choices and closed attribute counts. Reject the raw eight-candidate/no-cache premise: this lane requires three or four candidates, and `src/engine/Compositor.ts:887-929,972-1010` proves a second derived identity needs a new cache/witness contract. |
| Mood Dial | Section 3.7 only | Keep only CR3's independently witnessed strength scalar. Defer the two-dimensional anchor blend exactly because the raw judge and `src/lib/automation/project/aiTreatmentPlan.ts:27-50` expose heterogeneous bundles without a defined union. |

> **DEVIATION (planning, 2026-09-03):** The raw Fan synthesis says the closed-set refusal becomes no longer a dead end and lists copy/surfaces to delete. ADR 0024 and current equality tests instead require that refusal to remain exact. CR5 treats the Fan as an additive recovery beneath that refusal, retains the redirect, retains unrelated contact sheets, and assigns critics to CR8.

### 1.11 Confirmed counts and the unmeasured 12 MP boundary

The planning pass re-counted **23** plan preset IDs, **24** portable-Look snapshots/commands, **12** local refusal codes, **5** CanvasView live regions, and **2** existing `Make it pop somehow.` workspace cases. The checked touch spec fixes **375 × 812** and expects a **323 px** Agent Run sheet at `tests/e2e/touch-agent-run.browser.spec.ts:368-413`. The north-star reports about **0.8 ms** for a full recomposite of a **7-layer 1600 × 1000** sample at `.codex/north-star-canvas-reply.md:65-68`; that is dated program evidence, not a 12 MP Fan measurement.

No source or test reports four-candidate reel or A/B timing above 12 MP. V1's goal table already yields at most four candidates at every size, and the implementation must still pin an explicit `MAX_HIGH_RES_FAN_CANDIDATES_V1 = 4` clamp whenever `width * height > 12_000_000` so a later wider Fan cannot regress the high-resolution boundary. Section 10 requires an actual 4000 × 3001 measurement. The implementation report states p50/p95 audition submission time, reel dropped-frame count, and whether the seven-round bracket remains usable; it must not repeat the 0.8 ms figure as a new measurement.

## 2. Authority

### 2.1 North-star §4 constraints

| Constraint | CR5 treatment |
|---|---|
| 1 · provider seats byte-identical | The wrapper is constructed only for `runSource === 'local-planner'`. No provider envelope, transport, consent sentence, checkbox, counter, or Stop chip changes. A failed Fan import shows today's refusal. |
| 2 · one native undo + checkpoint + witness | Audition/reel/bracket write nothing. The one selected `look:` candidate uses `executeAgentLocalToolV1`; `plan:` uses CR2's checked preset-plan executor. Both must prove one native command, checkpoint, and exact commit witness. |
| 3 · model never authors a number | Candidate values are repository-shipped constants. Strength is 1000 permille unless a CR3 human-release witness supplies another parser-clamped permille. `N` is typed by the operator and clamped 1–40 for a draft only. |
| 4 · restore point before autonomy | Not invoked: CR5 never commits without the candidate-specific click/tap/Enter. If CR4 Instant later consumes a Fan, CR4 owns restore-point-first behavior; CR5 must not add an auto-commit hook. |
| 5 · no durable record carries authority | Fan session and queue draft carry `executionAuthority: 'none'`. The optional taste store holds only closed counters and can rotate the initial cursor; it cannot authorize or select. |
| 6 · human region | No region or mask is introduced. |
| 7 · critics advise | CR5 ships no critic badges and never uses critic output to include, remove, rank, or commit a candidate. CR8 owns that follow-on. |
| 8 · no speech | No recognition API or microphone path. |
| 9 · bundle gates | All Fan surface code loads through the requested exact `agent-fan-lazy/` root. No static CanvasView import. The eager compositor cut is held. |
| 10 · ADR 0068 | New focused modules carry the feature. The only initial large-file edit is the smallest dynamic mount/state handoff in `AgentRunWorkspace.tsx`; no line-count refactor. |
| 11 · narrow, count, revoke | The ADR draft below names all three explicitly. |
| 12 · no ambient consent | No swipe, hover, reel landing, focus, canvas-half tap, or timeout commits. Only a labelled candidate activation/Enter commits; phone requires the same candidate's second tap. |

### 2.2 North-star §5 renegotiations

- **ADR 0027 + ADR 0034 applies.** A qualitative word may select a *display set* of shipped values, but no value executes until the operator sees its live result and explicitly chooses that exact namespaced preset. ADR 0024's original refusal remains nested unchanged.
- **AX27 §1D.3 applies.** Pairwise closed counters may choose the Fan's starting cursor and nowhere else. They never alter eligibility, choose a winner, commit, or produce free text about a person.
- **ADR 0023/0061, ADR 0010/0013/0014, ADR 0020/0025, spatial, and ADR 0060 rows do not apply.** CR5 does not change egress consent, review timing, mutation budgets, spatial authority, or batch/canary grants.

### ADR draft

The orchestrator should reserve **ADR 0070** only after CR3's assigned ADR 0069 is confirmed. If 0070 is already claimed, stop; do not choose another number by scanning the directory. The exact draft is:

> # ADR 0070: Refusal Fan Candidate Admission
>
> ## Status
>
> Proposed by Canvas Reply CR5 on 2026-09-03; not active until the owner confirms it and the orchestrator mints it. This record composes with ADRs 0021, 0024, 0027, 0034, 0042, 0058, 0065, and 0066. It does not amend provider transport or consent.
>
> ## Context
>
> ADR 0024 requires a zero-supported local-planner refusal to remain byte-identical. ADR 0027 refuses a value-less clause rather than inventing a number. ADR 0034 admits repository-shipped plan-preset values only through a reviewed plan step, while the editor also ships an independently audited portable-Look snapshot catalog. A local refusal can present those closed choices without turning the refusal into a proposal, but committing a choice needs an explicit authority rule.
>
> ## Decision
>
> 1. **Preserve the refusal.** `AgentLocalPlannerTurnV1` and `AgentTurnResponseV1` are unchanged. After a `local-planner` result with reason `goal-unmatched` or `no-safe-action`, a local presentation wrapper may carry `fanCandidates: readonly AgentFanPresetIdV1[]`. The nested refusal object is the exact original object. The wrapper never serializes into a provider request, proposal, receipt, checkpoint, saved run, or durable job.
> 2. **Closed deterministic eligibility.** A candidate ID is namespaced `plan:<AgentPlanPresetIdV1>` or `look:<audited portable Look id>`. Eligibility is derived only from a versioned exact goal-word table, deduplicated, deterministically ordered, and capped at four. Unknown words produce an empty array. Unsafe, negated, ambiguous, too-many-step, plan-decision, observation, capability, and budget refusals produce no Fan. There is no fuzzy fallback, `opSearch` lookup, custom preset, LUT, or model ranking.
> 3. **Narrow.** The admission exists only on the keyless `runSource === 'local-planner'` seat, only for the current document ID/revision and active drawable, only for one candidate resolved from the wrapper, and only through the candidate's existing checked executor. A `plan:` choice must resolve through the shipped preset table and ADR 0021 plan-step checks; a `look:` choice must resolve the immutable portable-Look snapshot and checked Look executor. Tool, operation, target, args, label, source snapshot, or revision mismatch refuses with no mutation.
> 4. **Count.** One Fan session can commit at most one mutation. Seven bracket choices and any number of auditions/reel frames cost zero mutation authority and create zero History commands. A successful commit creates exactly one native command, one `AgentMutationCheckpoint`, and one exact commit witness, then closes the Fan session. A second edit requires a new Fan session.
> 5. **Revoke.** Before commit, Escape, Stop, a new goal/run, run-source change, active document/layer/revision change, visibility loss, or unmount clears the preview and invalidates the selection. Blur clears the preview and touch-arming while leaving the inert candidate list visible. After commit, ordinary native Undo is the revocation path. No session grant or durable grant exists.
> 6. **The visible choice is the approval.** Desktop click or Enter may commit only the candidate already rendered for the exact current source witness. On coarse pointer, the first tap auditions and the second tap on the same still-current candidate commits. Hover, focus, reel landing, divider drag, timeout, swipe, or an unlabelled canvas-half tap never commits.
> 7. **Taste is advice only.** A separate local exact-schema ledger may count closed pairwise attribute poles and rotate the initial cursor. It carries no text, identity, goal, candidate ID, run, document, timestamp, or authority. It may not alter candidate membership, ranking, final winner, execution, or provider input; malformed data yields catalog order and no write.
> 8. **Variant handoff is inert.** A Fan may create a session-only, bounded variant draft with literal `executionAuthority: 'none'`. It cannot execute, enqueue, export, save, or write Library state. CR9 must mint its own witnessed rehearsal/admission before converting a draft into runnable jobs.
>
> ## Verification boundary
>
> Tests pin the original refusal object's deep equality; the two eligible and all ineligible reasons; exact coverage of 23 plan IDs and 24 audited Look IDs; deterministic goal-to-ID arrays; empty unknown goals; the four-candidate cap; zero history/checkpoint/witness on audition, reel, and bracket; one of each on an exact commit; stale/unknown/mismatched refusal; provider serialization absence; one-commit-per-session; touch second-tap identity; and taste inability to change membership or select a commit. Deliberately replacing the unknown-ID refusal with a first-preset fallback and deleting the revision witness must each turn a test red.
>
> ## Rollback
>
> Remove the local presentation wrapper and lazy Fan mount. The unchanged refusal object and “Show What It Can Do” redirect become the whole behavior again. Delete the `gimpshop:agentFanTaste:v1` counter key if the taste cut shipped. No provider, plan, grant, recipe, job, project, or document migration is required.

## 3. The decision

### 3.1 Cut 1 — turn two dead ends into a bounded Fan

Cut 1 is the smallest visible moment and the only required first landing. It runs after the workspace receives an unchanged local refusal:

```ts
export type AgentFanPresetIdV1 =
  | `plan:${AgentPlanPresetIdV1}`
  | `look:${AiTreatmentPortableLookIdV1}`;

export interface AgentFanRefusalPresentationV1 {
  readonly kind: 'agent-fan-refusal-presentation-v1';
  readonly refusal: Extract<AgentLocalPlannerTurnV1, { readonly kind: 'refusal' }>;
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

`deriveAgentFanRefusalPresentationV1` lives in the new Fan graph and returns `null` unless the reason is exactly `goal-unmatched` or `no-safe-action` and the run source is local. It returns a wrapper with an empty array for an honest unknown. It does not modify `refusal()` or `AgentLocalPlannerTurnV1`.

Resolution is a second, fail-closed step:

```ts
type ResolvedAgentFanCandidateV1 =
  | Readonly<{
      presetId: `plan:${AgentPlanPresetIdV1}`;
      source: 'plan';
      label: string;
      preset: AgentPlanPresetV1;
      previewDigest: string;
    }>
  | Readonly<{
      presetId: `look:${AiTreatmentPortableLookIdV1}`;
      source: 'look';
      label: string;
      snapshot: LookPresetSnapshotV1;
      previewDigest: string;
    }>;
```

The CR1 dependency must expose an agent-agnostic opaque token that cannot be minted by Fan code:

```ts
interface AgentFanPresentedFrameV1 {
  readonly candidateId: AgentFanPresetIdV1;
  readonly candidateDigest: string;
  readonly source: AgentFanRefusalPresentationV1['source'];
  readonly presentationToken: CR1OpaqueRenderedFrameTokenV1;
}
```

CR1 mints `presentationToken` only after its canvas host has rendered the exact derived document for that candidate and source witness. Starting another preview, rendering canonical state, changing document/layer/revision, losing the slot, hiding the page, or losing context invalidates it. A request-admission boolean, queued rAF, DOM focus, reel selection, or elapsed timeout cannot substitute.

- `look:` resolution uses `aiTreatmentPortableLookSnapshot`, converts only its validated nodes to the existing `LookPresetPreview` request, and holds the same canonical snapshot/digest for commit.
- `plan:` resolution uses CR2's shipped-preset resolver/admission and CR1's agent-agnostic derived-document slot. It must not coerce a plan preset into an editor Look.
- Both refuse if the active drawable cannot accept the preset, the source witness changed, the CR1 slot is busy, the rendered-frame token is absent/stale, or preview and commit digests differ.
- Custom Looks, LUTs, user presets, and provider suggestions are out of the candidate universe.

The lazy `AgentFanStrip` appears below the unchanged refusal. It is a radiogroup of three or four labelled candidates. Mouse/pen hover and keyboard focus call the relevant CR1/Look preview port; mouse click or Enter on the *currently rendered and still witnessed* candidate calls `commitAgentFanCandidateV1`. The strip never writes selection into Zustand or the document.

`src/ui/automation/agentRun/fan/agentFanSession.ts` owns a Fan-local `AbortController`, monotonic session generation, one current `AgentFanPresentedFrameV1`, and a phase of `idle | previewing | ready | committing | closed`. The workspace creates it only after the refusal has finished. A new run/procedure, source/goal/document/layer/revision change, Stop, Escape, visibility loss, unmount, or preview displacement aborts it and clears CR1's slot. Blur clears the frame token and returns to `idle` without destroying the inert list.

Commit performs a single in-flight compare-and-set from `ready` to `committing`, then calls the existing checked executor with the Fan controller's signal. Its `assertActive` closure requires: this session is still the workspace's current generation; no new run/procedure generation exists; source object, document, revision, and layer are exact; the candidate/digest match the last CR1 rendered-frame token; and no earlier Fan commit exists. The executor's existing exclusive mutation gate serializes against other automation. A collision, unavailable lock, abort, or changed witness applies nothing, clears the frame, announces the closed failure, and either restores `idle` or closes if a new run owns the workspace. Success closes permanently. Double click/Enter shares the one in-flight promise and can never mint a second command.

The initial candidate is not committed or even previewed on mount. That avoids motion without intent and lets screen-reader users hear the refusal before choosing. Focus stays on the refusal region until the user Tabs into “Try These Options.”

### 3.2 Exact Cut 1 copy

All strings live in `src/ui/automation/agentRun/fan/agentFanCopy.ts`; tests import constants/functions rather than quoting them.

- Heading: **“Try These Options”**
- Body: **“Preview a shipped local option on the canvas, then choose it to apply one undoable edit.”**
- Empty body: **“No safe preset suggestions match this goal. Browse local commands or use the manual editor.”**
- Candidate aria label before audition: **“Preview “<label>” on the canvas”**
- Candidate aria label while auditioned: **“Apply “<label>” as one undoable edit”**
- Live audition: **“Previewing “<label>” on the canvas. Nothing has been applied. Press Enter to apply or Escape to restore.”**
- Stale refusal: **“The document changed while you previewed “<label>”. Nothing was applied. Try the option again.”**
- Apply toast: **“Applied “<label>” as one undoable edit.”**
- Import failure fallback: no new sentence; the unchanged refusal and redirect remain.

The existing two refusal sentences and “Show What It Can Do” remain their current source constants/string. Moving the button's order under the Fan is allowed; rewriting it is not.

### 3.3 Cut 2 — Spin the same bounded set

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

Every frame uses the same preview port as hover; it does not clone documents into React state. The scheduler never advances its displayed ordinal until CR1 returns the matching rendered-frame token; under load it skips planned time slots rather than claiming unseen frames. The landing state and landing announcement wait for the landing candidate's rendered-frame token, and Enter remains disabled before that token. The controller cancels on explicit Stop, Escape, document/revision/layer/run/goal/source change, hidden visibility, unmount, preview refusal, or a new Spin. Window blur cancels motion, clears the preview, and leaves the inert Fan available. Reduced motion skips intermediate frames, requests the deterministic next candidate after the button gesture, and lands only after that one frame is witnessed.

Only the focused **Spin** button starts it. Space activates that native button only while the button owns focus; canvas Space remains pan. Count-aware copy announces **“Spinning <count> local options.”** once, where `<count>` is exactly 3 or 4, and **“Landed on “<label>”. Press Enter to apply or Spin to try again.”** once after the frame witness; intermediate frames are silent.

V1 does not modify Command Palette. A later Cmd+K “Surprise Me” entry would need a measured palette bridge and a parity decision; it is not smuggled into this cut.

### 3.4 Cut 3 — seven explicit comparisons (specified, held)

The interaction is a deterministic seven-round champion/challenger bracket over the same three or four candidates, not an eight-candidate hidden pool:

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

Round 1 compares candidates 0 and 1. The chosen candidate becomes champion; each next round chooses the next candidate in stable circular order that is not the champion, allowing repeats after all candidates have appeared. After round 7, highest wins; ties resolve to the current champion, then source order. The winner fills the canvas but still does **not** commit until Enter or the labelled Apply button. Exactly seven labelled choices are required at every document size; the four-candidate cap is independent of round count.

The future engine API does not accept naked derived `Document`s. It consumes two CR1-reviewed derivation leases whose constructors are not exported to Fan code:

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

CR1's agent-agnostic slot mints both opaque witnesses from the actual canonical object and current compositor/resource registry; a plain `Document` cannot fabricate them. Before rendering, the Canvas host validates both leases, requires `left.canonicalDocument === canonical === right.canonicalDocument`, exact canonical revision, dimensions, LUT/selection identity, and matching live resource witnesses. Only the two reviewed derived documents may differ. The compositor captures `left.derivedDocument`, renders `right.derivedDocument` live, and overlays left at the clamped split. The capture key includes both opaque witness identities, both derivation digests and derived layer/selection identities, canonical revision, content/backdrop generations, viewport, canvas size, and drawing-buffer size. Failure releases the capture, restores the canonical render, and returns a closed reason. Context loss discards the leases and session; restore never reuses a texture from the old context.

The existing `renderComparison(document, ...)` signature and effects-bypassed semantics remain unchanged. The new method is additive and gets independent tests.

**Hold:** this API adds bytes to eager `Compositor.ts`. The initial CR5 implementation must not land it. The owner chooses CR1 budget ownership, an offsetting eager-byte reduction, or deferral in §14. A second lazy Compositor is refused: it would duplicate GPU resources, selection/LUT synchronization, and context-loss ownership and could not reuse current-context textures safely.

### 3.5 Closed taste rows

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

CR5 V1 assigns a `-1 | 0 | 1` pole per axis to every ID reachable from §1.3 and to no other preset. Here `-1 / 0 / +1` mean cooler/neutral/warmer, lower/neutral/higher contrast, quieter/neutral/richer chroma, darker/neutral/lighter, and softer/neutral/crisper texture. This table is `fan-taste-poles-v1`; implementation may not infer poles from labels or node parameters.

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

### 3.6 Cut 4 — “Make N of These” is an inert CR9 handoff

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

`parseFanVariantCountV1` accepts only a finite safe integer from 1 through 40, or a canonical base-10 UI string matching `^(?:[1-9]|[1-3][0-9]|40)$`; it rejects rather than rounds/clamps whitespace, decimals, leading zeroes, `NaN`, infinities, exponents, signs, and out-of-range values. `makeAgentFanVariantQueueDraftV1` computes the stable Cartesian order `presetIds × scalePermille`, cycles that order only until the parsed `requestedCount`, and gives each entry a closed `fan-01`…`fan-40` suffix. Without CR3, `scalePermille` is `[1000]`; with a valid CR3 release witness it is the exact parser-clamped values CR3 supplies. The Fan never authors, interpolates, or persists a scale.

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

1. Below 900 px CR5 inherits CR1's modal workspace sheet and its peek state. The current acceptance fixture is 375 × 812 with a 323 px sheet (`tests/e2e/touch-agent-run.browser.spec.ts:368-413`). CR5 neither changes that width nor adds a second modal.
2. The refusal remains readable in the sheet. “Try These Looks” is a horizontally scrollable, snap-aligned strip above the existing redirect. Every candidate and action target is at least 44 × 44 CSS px; scrolling the strip does not arm or commit a candidate.
3. First tap on candidate A auditions A through CR1's canvas slot and collapses into CR1's bottom peek strip. A second tap on the same candidate A, while the exact source witness remains current, commits. Tapping B instead auditions B and resets the two-tap identity; a later tap on A is first-tap again.
4. The peek strip names the candidate and exposes labelled **Apply “<label>”**, **Back to Choices**, and **Cancel Preview** buttons. It never asks the user to tap an unlabelled half of the canvas. Escape-equivalent Cancel restores the canonical canvas and returns focus to the candidate.
5. Spin is a labelled 44 px button. Reduced-motion mode lands without cycling. Backgrounding, rotation-induced layout remount, document change, or browser blur clears the preview and tap-arming before the sheet can commit.
6. In the held bracket cut, the split is visual. Two labelled 44 px **Choose “<left>”** / **Choose “<right>”** buttons make each of the seven decisions; dragging the seam changes only inspection. There is no swipe-to-choose, so AX33 §3.5 remains intact.
7. “Make Variants…” opens one contained dialog inside the workspace focus scope. Its number field is operator-authored, 1–40, and submission produces only the authority-none draft described in §3.6.

## 5. Keyboard and screen-reader form

1. “Try These Looks” is a named radiogroup using native radios or the existing pattern in `src/ui/automation/agentRun/AgentCandidateContactSheet.tsx:76-101,217-299`. Tab enters once; Left/Up and Right/Down move focus and audition; Home/End go to first/last; Enter commits only the currently previewed exact candidate; Escape clears and restores.
2. Focus alone may audition but never commit. Space is not a Fan commit shortcut. Native Space may activate the focused **Spin** button, and only that button; with canvas focus Space continues to pan.
3. CR1's existing Look-preview live region receives a measured caption: candidate label, ordinal (`2 of 4`), source (`shipped Look` or `shipped preset plan`), and “Nothing has been applied.” It does not announce raw IDs or parameter dumps.
4. The reel announces start and landing only. It does not stream eight announcements per second. `prefers-reduced-motion` removes visual cycling and retains the same final caption.
5. The seven-round bracket exposes a group labelled **“Compare Looks, Round <n> of 7”**. Each side is a labelled button; the divider retains the existing effect-comparison keyboard step semantics only for visual inspection. After a choice, focus moves to the corresponding side in the next round; after round 7 it moves to **Apply “<winner>”**.
6. Taste output is a `status` update only after round 7 and uses closed counter copy such as “Cooler selected in 5 of 7 comparisons.” It does not use a new live region or describe the operator as a type of person.
7. Import, preview, stale-witness, compositor, and commit failure return focus to the originating control and announce one closed sentence. No spinner traps focus; a failed lazy import exposes the existing refusal/redirect.

## 6. Byte contract

1. **Requested exact root:** chunk `agent-fan`, emitted under `agent-fan-lazy/`. The fetch owner is an already-open keyless Agent Run refusal, and the first user-visible Fan is optional; `assets/` and the existing `agent-lazy/` are therefore the wrong homes under `docs/agents/bundle-audit.md:93-110` and north-star §4.9.
2. **New root registration is an orchestrator commit.** It must touch:

   - `scripts/chunk-policy.ts`
   - `vite.config.ts`
   - `scripts/sw-build.ts`
   - `scripts/check-bundle-budget.ts`
   - `scripts/chunk-policy.test.ts`
   - `scripts/sw-build.test.ts`
   - `scripts/check-bundle-budget.test.ts`
   - a fourth exact Vite/manual-chunk test, proposed as new `vite.config.test.ts`

> **DEVIATION (planning, 2026-09-03):** North-star §4.9 and `docs/agents/bundle-audit.md:116-119` say new-root registration touches four test files. The current tree has only three relevant test files: `scripts/chunk-policy.test.ts`, `scripts/sw-build.test.ts`, and `scripts/check-bundle-budget.test.ts`; there is no Vite config test. The orchestrator must create the missing fourth exact-root/manual-chunk test rather than silently counting three as four.

3. The orchestrator reserves the root without dead exact source pins. Once Fan files exist, the orchestrator's integration commit adds each production Fan module to `MANUAL_CHUNK_SOURCE_PINS`; `docs/agents/bundle-audit.md:111-115` forbids a pin before its file exists. CR5 reports the exact path list; it does not edit `vite.config.ts`.
4. `AgentRunWorkspace` reaches one Fan barrel only with `await import()`. Fan may import precached/shared contracts, but no precached module or `CanvasView` may statically import back from Fan (`docs/agents/bundle-audit.md:107-110`). The initial cut edits no `CanvasView` or engine file and consumes CR1's agent-agnostic port.
5. **Estimate, not permission:** Cut 1 UI/resolvers/tests are estimated at 6–9 kB gzip; reel 1–2 kB; variant draft 1–2 kB. The initial reachable CR5 total is therefore approximately **8–13 kB gzip**. Conditional bracket/taste UI adds an estimated 2–4 kB, for a full CR5/CR5b estimate of **10–17 kB gzip**. Both are well over the per-lane 2 kB escalation trigger at `docs/agents/bundle-audit.md:84-92`; the orchestrator must approve the measured spend or split cuts. This spec does not raise the 355 kB Agent-family fence (`scripts/check-bundle-budget.ts:284-334`).
6. Before and after, quote the gate's five numbers exactly: entry, boot, install-precache, Agent on-demand, and non-Agent on-demand. The dated program baseline is Agent **331.42/355 kB gzip** (`.codex/north-star-canvas-reply.md:127-133`), but only a fresh gate run counts.
7. Any nonzero entry/boot/install-precache delta attributable to CR5 stops the lane. First move the bridge behind a real first-use import, then remove duplication, then escalate; never raise a fence. Any CR5 Agent-family delta above 2 kB also stops for orchestrator review even if the 355 kB fence remains green.
8. The held `Compositor.ts` method is not charged to `agent-fan-lazy/`; it would change eager/precache bytes. It remains held until §14 is resolved and separately measured.
9. Use existing `lucide-react` icons, if any, imported only inside the Fan barrel. No raster art, font, WASM, model, worker, service-worker asset, or new precache entry. Verify an icon does not pull a shared vendor chunk into precache; text-only controls are the fallback.

## 7. Parity

**None.** CR5 adds no editor command, removes none, and re-keys none. Spin is a focused UI action, not a command. Candidate commits use the existing `gimpshop.apply_portable_look` or CR2 preset-plan operation at their existing tiers. Consequently `agentCommandParityDecisions.ts` receives no row.

If an implementation adds Cmd+K “Surprise Me” despite §3.3, it has left this scope: it must stop, assign an explicit command ID, mark it `manual-only` because the typed Agent tool surface cannot invoke it, update command/catalog pins, and record a dated deviation before proceeding.

## 8. Scope — file ownership

### Positive ownership: initial CR5 implementation

The implementation lane may create or edit only these paths, after rebasing and replacing provisional sibling seams with actual exports:

- Create `src/lib/automation/agent/local/agentFanCandidates.ts`
- Create `src/lib/automation/agent/local/agentFanCandidates.test.ts`
- Create `src/lib/automation/agent/recipe/agentFanVariantQueue.ts`
- Create `src/lib/automation/agent/recipe/agentFanVariantQueue.test.ts`
- Create `src/ui/automation/agentRun/fan/agentFanCopy.ts`
- Create `src/ui/automation/agentRun/fan/agentFanCopy.test.ts`
- Create `src/ui/automation/agentRun/fan/agentFanReel.ts`
- Create `src/ui/automation/agentRun/fan/agentFanReel.test.ts`
- Create `src/ui/automation/agentRun/fan/AgentFanStrip.tsx`
- Create `src/ui/automation/agentRun/fan/AgentFanStrip.test.tsx`
- Create `src/ui/automation/agentRun/fan/AgentFanLazySurface.tsx`
- Create `src/ui/automation/agentRun/fan/AgentFanLazySurface.test.tsx`
- Create `src/ui/automation/agentRun/fan/index.ts`
- Edit `src/lib/automation/project/aiTreatmentPlan.ts` only to preserve the literal tuple and export its derived portable-Look ID type; no snapshot value changes
- Edit the co-located `aiTreatmentPlan` test only to pin 24 literal IDs and resolver coverage
- Edit `src/ui/automation/agentRun/AgentRunWorkspace.tsx` only for the post-refusal dynamic import, ephemeral wrapper/session, and checked commit handoff
- Edit `src/ui/automation/agentRun/run/AgentRunIntakePresentation.tsx` only to mount the lazy Fan/fallback beneath the unchanged refusal
- Edit `src/ui/automation/agentRun/AgentRunWorkspace.localPlanner.test.tsx` to re-pin the two `Make it pop somehow.` cases and add commit/stale/provider absence cases
- Edit `src/ui/automation/agentRun/run/AgentRunIntakePresentation.test.tsx` if that co-located test exists after rebase; otherwise keep presentation cases in `AgentRunWorkspace.localPlanner.test.tsx`
- Edit `docs/manual/agent-run.md`, `docs/manual/accessibility.md`, `docs/manual/automation-recipes.md`, and `docs/manual/presets-and-looks.md` for the shipped cuts only
- Edit `CHANGELOG.md` under `[Unreleased]`
- Add CR5-only cases to `tests/e2e/agent-run.browser.spec.ts` and `tests/e2e/touch-agent-run.browser.spec.ts`; do not edit the canonical `prepareAndRunAgentGoal` helper

Tests may be consolidated within the listed co-located files when that gives a smaller, clearer surface; do not create a parallel framework.

### Conditional CR5b engine ownership: not active yet

Only after the owner answers §14.2 and the orchestrator explicitly transfers ownership may a separate serial CR5b lane edit:

- Create `src/lib/automation/agent/operation/agentFanTasteLedger.ts`
- Create `src/lib/automation/agent/operation/agentFanTasteLedger.test.ts`
- Create `src/ui/automation/agentRun/fan/agentFanBracket.ts`
- Create `src/ui/automation/agentRun/fan/agentFanBracket.test.ts`
- `src/engine/Compositor.ts`
- `src/engine/Compositor.incrementalComposite.test.ts`
- `src/lib/effect/effectComparison.ts`
- `src/lib/effect/effectComparison.test.ts`
- the actual CR1 canvas-port/slot files named by the merged CR1 spec, limited to the generic derived-document comparison request and existing live caption

Until then these are negative ownership.

### Negative ownership

- **Orchestrator:** `.codex/README.md`, `PLAN.md`, every `docs/adr/*.md`, `docs/adr/README.md`, `scripts/chunk-policy.ts`, `vite.config.ts`, `scripts/sw-build.ts`, `scripts/check-bundle-budget.ts`, and their four root-registration tests.
- **CR1:** proposal/preset-bundle → derived `Document` mapping, CanvasView's generic transient slot, preview arbitration, phone peek state, and shared AT caption port. CR5 consumes; it does not fork or statically import Fan code into CanvasView.
- **CR2:** qualitative intent/sign table, shipped preset-plan admission, preset-plan execution, warm/warmer tie, and its ADR 0034 amendment. CR5 owns only the separate Fan word-to-namespaced-candidate table.
- **CR3:** handle, strength derivation/parser/release witness, Compare Options retirement, Mood Dial numeric authorship, and ADR 0069.
- **CR4:** Instant posture, restore-point-first, implicit Keep, rolling mutation window, History labelling, and Keep/Undo taste writes.
- **CR8:** critic badges, clipping advice, counter-proposals, or any candidate elimination/ranking from critic output.
- **CR9:** hidden rehearsal compositor, runnable variant/job compilation, Library versions, batch/fan-out, Cull review, exports, and durable queue state.
- `src/lib/automation/agent/local/agentLocalPlanner.ts`, `agentLocalPlanner.test.ts`, `src/lib/automation/agent/agentRunProtocol.ts`, provider transports, generated artifacts, and command catalogs are explicitly untouched in initial CR5.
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
12. **Seven-round live A/B in the first landing.** The design is complete, but the eager byte conflict is an owner gate, not a detail the lane may hide.
13. **Keeping the strip after commit.** Existing Look application stacks nodes; a second “change my mind” tap could accumulate treatments. V1 closes after one witnessed commit; Undo then a new Fan is honest.

## 10. Acceptance criteria

### Targeted implementation gates

Run these one file at a time; every command exits 0 and its named assertions pass:

1. `npx vitest run src/lib/automation/agent/local/agentFanCandidates.test.ts`
   - Exact word table, namespaces, 23/24 source coverage, deduplication/tie-break, deterministic deep equality, honest empty, two eligible reasons, every ineligible reason, and four-candidate cap at 4000 × 3001.
2. `npx vitest run src/ui/automation/agentRun/AgentRunWorkspace.localPlanner.test.tsx`
   - Both existing `Make it pop somehow.` tests still see the exact refusal and zero execution/provider calls; they now also see the exact four IDs. Audition writes no History; exact selection commits one checked edit; stale/unknown/import-failure cases commit none. Provider sources have no Fan.
3. `npx vitest run src/ui/automation/agentRun/fan/AgentFanStrip.test.tsx`
   - Hover/focus parity, mouse click/Enter commit, Escape clear, touch same-candidate second tap, different-candidate reset, 44 px classes/contracts, focus return, no initial preview, and one-commit close.
4. `npx vitest run src/ui/automation/agentRun/fan/agentFanReel.test.ts`
   - Fake-rAF elapsed-time sequence, 8/s ceiling, deterministic landing, reduced motion, every cancellation edge, one start/landing announcement, zero intermediate announcements, and no global key listener.
5. If CR5b is authorized: `npx vitest run src/lib/automation/agent/operation/agentFanTasteLedger.test.ts`
   - Exact keys, closed axes, integer bounds, 255 decay, malformed silence, no identifying/free-text fields, counter math, five-comparison/strict-majority display, and proof the only output is a starting cursor.
6. `npx vitest run src/lib/automation/agent/recipe/agentFanVariantQueue.test.ts`
   - 1–40 operator count, stable candidate × scale order, 1000 default, CR3 scale passthrough only after its witness/parser, primitive job variables, `parseAutomationVariantQueueJson` round-trip, literal `executionAuthority: 'none'`, and zero runtime/enqueue/export calls.
7. `npx vitest run src/lib/automation/project/aiTreatmentPlan.test.ts`
   - All 24 portable IDs retain exact snapshots and an exported literal union; unknown IDs stay null.
8. `npx vitest run src/state/editorStore.test.ts -t "commits the exact deterministic nodes shown by a look audition as one undoable command"`
   - Existing manual Look semantics remain green; this does not substitute for the Fan checkpoint/witness test.
9. If CR5b is authorized: `npx vitest run src/engine/Compositor.incrementalComposite.test.ts` and `npx vitest run src/lib/effect/effectComparison.test.ts`.
   - Left captures once, right remains live, either derived identity recaptures, canonical/resource mismatch refuses and restores, context loss invalidates, no document-sized CPU readback, and legacy effects-bypassed comparison is unchanged.

### Source and contract checks

10. `npm run lint` and `npm run typecheck` are clean with 0 warnings/errors on the CR5 implementation branch.
11. `npm run docs:source-pins -- .codex/cr5-the-fan.md` exits 0. This command inventories static source readers rather than validating prose line citations; the current planning-tree output is `PATH  MATCH  DEPENDENTS` followed by `(no matching paths)`. If the rebased tree reports a reader, inspect it before implementation.
12. `rg -n "agentProviderTurn|runAgentProviderTurnV1|fetch\\(" src/lib/automation/agent/local/agentFanCandidates.ts src/lib/automation/agent/recipe/agentFanVariantQueue.ts src/ui/automation/agentRun/fan` returns no production hits. If CR5b is authorized, include `src/lib/automation/agent/operation/agentFanTasteLedger.ts` in the same command.
13. `rg -n "addEventListener|onKey|\\.key|\\.code" src/ui/automation/agentRun/fan src/lib/automation/agent/local/agentFanCandidates.ts src/lib/automation/agent/recipe/agentFanVariantQueue.ts` shows only component-scoped Fan handlers; review every hit and require no `window`/`document` key listener and no Space branch outside the focused native Spin button.
14. `git diff --check` is clean. `git diff --name-only` contains only §8 positive paths; registration/ADR/PLAN/index files appear only in orchestrator commits.

### Browser and measured acceptance

15. Desktop local-planner run: `Make it pop somehow.` renders the exact unchanged refusal plus four candidates. Hover/focus changes the full canvas without changing document object, revision, undo depth, checkpoint, or witness. Choosing the visible candidate creates exactly one native command/checkpoint/witness and closes the Fan.
16. At 4000 × 3001 (>12 MP), the candidate count is ≤4. Report 30 audition cycles and three reel runs: p50/p95 CPU submit time, longest frame, dropped frames, context-loss/preview failures, and browser/device. Do not set an aspirational pass number after seeing the result; if visible jank occurs, disable reel above 12 MP and record a deviation rather than weakening the cap.
17. At 375 × 812, no viewport overflow; sheet remains 323 px; first tap auditions, same second tap commits, different tap resets, scrolling never commits, Cancel restores, and every target is at least 44 px.
18. Keyboard/AT: radiogroup arrow audition, Enter commit, Escape restore, one existing live region, no announcement flood, focus restored after every close/failure. Canvas Space pans; focused Spin Space activates only the button.
19. CR5-only E2E additions land in `tests/e2e/agent-run.browser.spec.ts` and `tests/e2e/touch-agent-run.browser.spec.ts`. They do not edit `prepareAndRunAgentGoal` at `tests/e2e/agent-run.browser.spec.ts:441-451`; CR4 owns the canonical helper rewrite per `.codex/north-star-canvas-reply.md:190-193`.
20. Bundle, after the orchestrator root/pin commit: run `npm run build`, then `npx vite-node scripts/check-bundle-budget.ts`; quote all five numbers and deltas. `dist/agent-fan-lazy/` contains every Fan production module; no Fan source appears in entry/boot/precache sourcemaps. Any >2 kB Agent delta or any CR5 eager delta stops for owner/orchestrator review.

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
2. **M2 — stale source accepted.** In the Fan commit adapter, delete the `document === expectedDocument && revision === expectedRevision && activeLayerId === expectedLayerId` arm while leaving ID validation intact.
   - Expected red: `AgentRunWorkspace.localPlanner.test.tsx` fails the deferred stale-preview case on exact executor call count, document identity, revision, and undo depth.
   - Resolve the test's promise after installing the newer document so this is not an equivalent mutant.
3. **M3 — checked executor bypassed.** Replace the portable-Look branch's `executeAgentLocalToolV1` call with the editor's direct `applyPreset` action.
   - Expected red: the exact Fan commit test fails on missing `AgentMutationCheckpoint` / exact commit witness even though native undo depth may be one. This proves north-star §4.2 rather than merely editor undo.
4. **M4 — lazy boundary crossed.** Replace the `await import('@/ui/automation/agentRun/fan')` mount with a static import.
   - Expected red: the orchestrator's new exact-root/manual-chunk test or bundle gate reports Fan source outside `agent-fan-lazy/`, and entry/boot/precache delta is nonzero. Restore and remeasure.

For layered candidate admission, M1 and M2 must both be observed red; one does not substitute for the other. For checked mutation, M3 must fail specifically on checkpoint/witness absence rather than on a mocked function name. M4 is run only after the orchestrator root contract exists.

If CR5b is authorized, add a fifth mutation: omit `right.layers` from the derived-comparison capture key. `Compositor.incrementalComposite.test.ts` must fail after a same-revision right candidate swap; restore by sha256. This guards the source finding that the old one-document key is insufficient.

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
13. **Eager engine bytes conflict with the program contract.** A green total fence does not make a nonzero precache delta acceptable. The held cut needs the owner choice, not optimism.
14. **Variant JSON can look runnable when it is not.** The outer `executionAuthority: 'none'`, “draft” labels, and absence of a runtime call are required. CR9 must bind immutable snapshots before execution.
15. **Forty variants can become an unbounded Cartesian product.** The operator-authored cap is 40, deduplication is stable, and CR9 must retain its own target/job ceilings.
16. **Lazy root first-open offline failure.** The surface may be unavailable on a cold offline first use. The unchanged refusal remains usable; after first successful load the service worker runtime-caches the root.
17. **Root source pins have a transaction gap.** Dead pins cannot precede files, but unpinned files can route incorrectly. The orchestrator must add exact pins immediately after CR5 merge and before the first release build.

## 13. Report

The implementation lane's final message must include, in this order:

1. **Outcome:** shipped cuts (1/2/3/4), held cuts, and the one-sentence user-visible moment.
2. **Git:** implementation commit SHA, rebased CR1/CR2 SHAs, final `git status --short`, and exact changed-file list grouped by owner.
3. **Authority:** ADR 0070 mint/owner decision, proof provider surfaces did not change, and the exact executor/checkpoint/witness evidence for one Fan commit.
4. **Candidate proof:** all goal rows and exact IDs, 23/24 source counts, honest empty, ineligible matrix, four-candidate >12 MP cap, and preview/commit digest identity.
5. **Interaction proof:** desktop hover/focus/click, 375 × 812 two-tap behavior, keyboard/AT narration, Space-pan preservation, reduced motion, and lifecycle cancellation edges.
6. **Measurements:** 4000 × 3001 p50/p95/longest audition time, reel dropped frames and browser/device; if CR5b, seven-round pair timing and context-loss result.
7. **Bundle:** before/after gate quotes for entry, boot, install-precache, Agent on-demand, non-Agent on-demand; root contents; exact pins; whether >2 kB escalation was approved. Do not report only the final fence status.
8. **Verification:** every targeted command/result, e2e cases, serial integration gate result if the orchestrator ran it, and M1–M4 mutation table with red reason plus before/restored sha256. Separate baseline failures from CR5 failures.
9. **Deviations and remaining risks:** every dated implementation deviation inserted into this file, owner calls, CR9 handoff status, and whether Cmd+K remains deferred.

Hand back this README row verbatim:

```md
| [`cr5-the-fan.md`](cr5-the-fan.md) | CR5 — The fan: refusal becomes a live choice |
```

Hand back a 3–6 sentence PLAN paragraph using this template (the orchestrator supplies the heading and replaces every placeholder):

```md
CR5 `<status>` on `<date>` at `<sha>` after CR1 `<sha>` and CR2 `<sha>`. Eligible keyless refusals now retain their exact reason and copy while offering `<count/routing summary>` through the full-canvas transient preview path; an exact choice lands as one native undo command with `<checkpoint/witness evidence>`. The focused Spin reel `<measurement/result>`, while bare Space remains canvas pan and provider seats remain unchanged. The Fan emitted `<variant-draft status>` for CR9, and the seven-round A/B bracket `<shipped/held decision with reason>`. Bundle deltas were `<five deltas>` in `agent-fan-lazy/`; `<escalation/owner decision>` and `<remaining follow-up>` remain recorded in `.codex/cr5-the-fan.md`.
```

## 14. Open questions for the owner

1. **ADR 0070:** Confirm that one explicit candidate activation may narrow the existing keyless refusal into one checked preset commit under the exact narrow/count/revoke draft in §2. Without that confirmation and orchestrator mint, the implementation may ship audition and Spin only; commit remains disabled.
2. **Seven-round compositor cut:** Choose one before CR5b starts: (a) CR1 absorbs the generic supplied-derived-document comparison primitive in its already-reviewed canvas-slot/eager-byte budget; (b) approve a measured, offsetting eager-byte change with explicit `Compositor.ts` ownership; or (c) defer the live A/B bracket. The initial CR5 lane must not decide this by editing the eager engine.
