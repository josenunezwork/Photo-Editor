# cr4-undo-is-the-consent — Undo Is the Consent

On a keyless, device-local run, GIMPshop Web may replace repeated preview approval with a restore-backed, session-only Instant posture: save a durable Library restore point before the first unseen edit, keep every edit as one witnessed native History command, show the accumulating edits beside History, and let the operator compare or deliberately rewind them at any moment. Undo is therefore not a missing decision; it is the visible, bounded, revocable form of the decision. Provider seats, regional/destructive authority, and persistent trust remain exactly as strict as they are today.

## Binding lane rules

These rules bind the implementation lanes that inherit this spec.

1. **READ FIRST, in order:** AGENTS.md in full, especially Directory layout, Session hygiene, and Guardrails; PLAN.md § Open work; docs/agents/spec-authoring.md in full; .codex/north-star-canvas-reply.md in full; this spec in full; the orchestrator-minted ADR described in § 2; then the post-merge .codex/cr1-canvas-reply.md and every source file named in the owned half. The implementation must use the landed CR1 canvas-preview, phone-peek, and assistive-technology contracts; it must not recreate them.
2. **Do not edit PLAN.md or .codex/README.md.** The orchestrator owns both status surfaces. Do not edit an existing ADR in place; the orchestrator must mint the new ADR from § 2 before product code lands.
3. **Ownership is absolute.** Half A owns the posture, restore admission, rolling child-run lifecycle, and workspace integration paths listed in § 8. Half B owns the chip, History projection, comparison checkpoint, command provenance, ledger transition, and live-rewind paths listed there. One writer owns each half. Neither half may opportunistically edit a path assigned to the other, to CR1, or to the later e2e-helper lane.
4. **Spec then falsify.** Re-read every path and line range relied on here against the rebased tree before changing code. If source disagrees, add this exact form to this file before proceeding:

   > **DEVIATION (implementation, YYYY-MM-DD): Assumed <…>. The rebased source at <file:line> instead <…>. The implementation therefore <…>.**

   A false premise is not permission to force the planned design.
5. **Merge order is binding.** CR1 merges first. Rebase both halves on verified post-CR1 main. Within CR4, implement and verify Half B's agent-agnostic comparison/provenance/rewind substrate before Half A wires Instant to it, but stage the halves as one integration train so a dormant authority surface does not ship by itself. The orchestrator-owned e2e-helper rewrite follows both halves. CR8 follows CR4. Coordinate serial ownership with CR3 for comparison files and CR9 for Library-version files.
6. **Preserve unrelated work and pins.** Do not reformat large files, move source, change an existing chunk root, raise a byte fence, weaken a source pin, or use git add -A. Additive forks and narrow calls from the large workspace/canvas files are the default under ADR 0068.
7. **Refuse rather than widen.** If Instant cannot prove the exact local source, an awaited restore point, an exact command witness, a quiescent live-rewind suffix, or the CR1 phone/AT substrate, it stays in Ask-before-each-edit. Do not turn a refusal into a warning.
8. **Verification is serial and proportional.** During implementation run the focused tests in § 10 only. The orchestrator alone runs the serial full gate and Playwright sweep after the e2e-helper lane. Record measured bundle deltas; a root over 2 kB gzip stops for owner review under docs/agents/bundle-audit.md:89-92.

## 1. Evidence

### 1.1 The program asks for a keyless fork, not a new default

The Canvas Reply north star makes the source boundary explicit: companion builds default to Gemini, and any keyless behavior must key on runSource === 'local-planner' rather than on a build default (.codex/north-star-canvas-reply.md:71-74). The workspace source state confirms that the compiled companion selects gemini while a build without it selects local-planner (src/ui/automation/agentRun/AgentRunWorkspace.tsx:697-714), derives the effective source separately (same file:736-762), and locks the source for a run (same file:3182-3199). The local-planner dispatch path prepares a local request and does not use the provider transport (same file:3833-3883,3940-3970).

The Instant discriminator must therefore be all of:

- the locked source for the active child run is exactly local-planner;
- browser-provider, hosted-proxy, and Node-companion transport selectors are all absent for that child run;
- the posture was explicitly selected in this in-memory workspace session; and
- persisted Block policy is not active and policy storage is readable.

A null transport by itself is not evidence of a keyless seat. Provider-facing source selectors, consent, segment counts, and sharing status remain unchanged, as required by .codex/north-star-canvas-reply.md:109-113.

### 1.2 Current Prepare and consent are real authority, and only Instant hides them

The ordinary workspace requires an exact reviewed preview and authority before Run (src/ui/automation/agentRun/AgentRunWorkspace.tsx:3124-3165). The intake region currently renders these exact labels (src/ui/automation/agentRun/run/AgentRunIntakeRegion.tsx:381-386):

- “Preparing Exact Preview…”
- “Refresh Exact Preview”
- “Prepare Exact Preview”

With the shipped default 20-turn/four-edit budget, the local consent template currently renders this exact sentence (src/ui/automation/agentRun/workspace/copy.ts:770-774):

> “I approve running the deterministic local planner against this reviewed exact preview for a segment of up to 20 turns and 4 edits. Nothing leaves the browser, and review is required after every edit.”

Its detail copy says (same file:789-790):

> “This run makes no network request: the goal, preview, observations, and progress stay on this device. A fresh visual preview always requires fresh review. This does not grant edit, region, treatment, or UI authority.”

The local standing-segment template likewise renders, at an allowance of four (same file:794-797):

> “Keep using reviewed previews on this device for the next 4 edits in this segment. Nothing leaves the browser; each edit still needs your Keep or Undo.”

The stream renders the checkbox as an actual gate, not decoration (src/ui/automation/agentRun/run/AgentRunStreamRegion.tsx:326-345). CR4 does not delete these strings or weaken their tests. Half A suppresses the Prepare control and checkbox only after an eligible Instant gesture begins admission; Ask mode and every provider seat retain the current components and exact copy. Until restore admission succeeds, the UI has not started a run and no edit may land.

Current pins include src/ui/automation/agentRun/run/AgentRunIntakeRegion.test.tsx, src/ui/automation/agentRun/AgentRunWorkspace.segmentConsent.test.tsx, src/ui/automation/agentRun/AgentRunWorkspace.localPlanner.test.tsx, src/ui/automation/agentRun/AgentRunWorkspace.hostedSource.test.tsx, src/ui/automation/agentRun/workspace/copy.checkpoint.policy.test.ts, and src/ui/automation/agentRun/workspace/touchConsentInvariant.test.ts. § 1.11 inventories the broader rewrite surface.

### 1.3 AX21 does not presently gate the first edit

The reusable mint routine checks that the document is Library-linked and snapshot-backed, refuses when its observed version count is already five, captures an exact editable snapshot, and requires a changed write result (src/ui/automation/agentRun/run/agentRunRestorePointMint.ts:78-154). That is the correct semantic wrapper for a restore point.

Its shipped React trigger is deliberately asynchronous and says the run never waits for it (src/ui/automation/agentRun/run/AgentRunRestorePoint.tsx:23-38). It starts the mint only once stage reaches requesting and dispatch may already be under way (same file:127-165). That is sufficient for a notice, not for the north-star rule that a restore point exists before autonomy (.codex/north-star-canvas-reply.md:118-120).

The version-cap proof also has a time-of-check/time-of-use gap. The wrapper reads versions before capture (agentRunRestorePointMint.ts:87-104), while pushProjectDocumentVersion later combines versions and silently retains only the newest five (src/lib/library/libraryDb.ts:798-850, especially :830-843). Its test deliberately proves oldest-version eviction (src/state/libraryStore.test.ts:446-473).

> **DEVIATION (planning, 2026-09-03): The north star describes the AX21 wrapper as a restore-point-first primitive that “refuses at 5 slots” (.codex/north-star-canvas-reply.md:100-101). The source has a refusing precheck, but the mounted wrapper is non-blocking and the eventual database mutation can evict after a capacity race (AgentRunRestorePoint.tsx:23-38,127-165; agentRunRestorePointMint.ts:92-104; libraryDb.ts:798-850). CR4 therefore adds an awaited Instant admission coordinator and an atomic conditional Library mutation that changes nothing at five; the ordinary AX21 trigger keeps its existing non-blocking behavior.**

After a successful mint, admission must re-read the exact active Document object, id, revision, publication generation, and child-window epoch. A stale success remains a legitimate ordinary Library version, but it does not authorize Instant. Untracked documents, file-backed/non-snapshot refs, capacity refusal, capture refusal, storage refusal, and stale admission all fail back to Ask with zero edits.

The restore point is also not an in-place undo source. It reopens a saved version as a new editor tab with remapped identities (src/lib/automation/agent/run/agentRunRestorePoint.ts:15-22), and the current history UI accurately calls the action “Reopen pre-run version” (src/ui/automation/agentRun/AgentRunHistoryPanel.tsx:310-319). CR4 keeps that language and does not promise that a Library version restores the live tab.

### 1.4 Four edits are already a hard protocol budget

The ordinary protocol budget is 20 turns, four mutations, and 12 visual observations (src/lib/automation/agent/agentRunProtocol.ts:124-130). Request parsing rejects both current and peak mutation authority above that budget (same file:1016-1025). The client authority budget derives from the same protocol object rather than a second number (src/lib/automation/agent/agentRunBudget.ts:21-30). Higher wire ceilings remain independently bounded at src/lib/automation/agent/run/agentRunLimits.ts:17-22. ADR 0020 records the four-mutation economic boundary and refusal shape (docs/adr/0020-agent-mutation-economics.md:54-90); ADR 0025 keeps cost ceilings distinct from mutation authority (docs/adr/0025-cost-budgets-are-not-authority-budgets.md:32-69).

> **DEVIATION (planning, 2026-09-03): “Rolling window of four” cannot mean resetting a counter inside one run. The parser rejects a journal whose current or peak authority exceeds four (agentRunProtocol.ts:1016-1025). CR4 represents one Instant session as successive fresh child runs, each with its own runId, journal, receipt, mutation fence, comparison checkpoint, and restore point; no child run exceeds four.**

The fifth unresolved edit in a child window never executes. It closes that child, waits for a fresh restore point and comparison checkpoint, then starts a new child only if the exact document remains eligible. A refused boundary mint returns the parent session to Ask. Provider wire ceilings and protocol constants do not change.

### 1.5 The five classes exist, but their current grant is not Instant

The closed operation catalog exposes five allowlist classes at src/lib/automation/agent/operation/agentOperationAllowlist.ts:58-70 and intersects them with the command catalog at :72-93:

- non-destructive-effects;
- layer-properties;
- selection-algebra;
- layer-mask-authoring;
- text-creation.

Its ordinary grant has a 30-minute expiry (:100-130), is set by explicit toggles (:176-205), and is revoked or expires through :207-270. ADR 0010 originally allowed only adjustment/effect and refused selection/text/mask operations (docs/adr/0010-session-operation-allowlists.md:39-70); ADR 0021 later amended plan-scoped authority to the current five classes (docs/adr/0021-plan-scoped-step-authority.md:68-79).

Instant must not mutate or repurpose that durable-looking timed grant. Half A introduces an in-memory AgentInstantSessionGrantV1 with the same five closed class ids, scoped to exact parent session, child run, plan, document publication, and at most four unresolved edits. It has no 30-minute timer, codec, localStorage record, or graduation path. Persisted Block remains dominant. Reads may auto-approve only when they are closed inspect operations required by the already accepted plan; reads outside that plan still pause.

The current operation-policy evaluation lives at src/lib/automation/agent/operation/agentOperationPolicy.ts:203-216. The workspace presently blocks, asks, or defers around policy and allowlist evidence at src/ui/automation/agentRun/AgentRunWorkspace.tsx:4479-4538,4601-4622. Those checks stay live; Instant supplies a narrower ephemeral proof rather than bypassing them.

### 1.6 Keep currently terminates; CR4 separates settlement from conversation

The workspace primary controls derive their labels at src/ui/automation/agentRun/AgentRunWorkspace.tsx:6415-6437. Explicit Keep verifies and publishes the held commit witness at :6614-6634. There are 13 calls to setStage('finished') in the current workspace, but only the two Keep branches at :6641 and :6684 belong to this change. Half A removes those two transitions only for an eligible Instant parent session. The other 11 terminal transitions retain their meanings.

Keep remains an explicit settlement event: it durably records kept for unresolved agent edits, closes the current child window, and then attempts the next restore-backed window. Ask mode keeps its present finish behavior. Stop, refusal, document change, policy Block, provider/source change, and live rewind still terminate.

### 1.7 Native History has identity but no trustworthy agent-origin mark

Every mutation must remain one native undo command with a mutation checkpoint and commit witness (.codex/north-star-canvas-reply.md:114-115). The workspace currently records checkpoint and mutation/journal evidence at src/ui/automation/agentRun/AgentRunWorkspace.tsx:2919-2986. History commands contain label/undo/redo/coalescing metadata but no origin field (src/state/history.ts:1-21,238-265); native undo/redo operate on the actual command objects (same file:274-319). Editor publication occurs through src/state/editorStore.ts:565-569,5480-5491.

agentRunHistoryCommandId can mint a local opaque agent-history-N id for **any** Command object on read (src/automationRuntime/agentRunDocumentWitness.ts:25-42). HistoryPanel currently renders all rows alike from the undo/redo stacks (src/ui/panels/HistoryPanel.tsx:99-121,570-593,969-1077).

> **DEVIATION (planning, 2026-09-03): The north star treats witness-minted agent-history-N ids as a way to recognize agent rows (.codex/north-star-canvas-reply.md:99). The helper mints that spelling for any Command passed to it and exposes no read-only origin test (agentRunDocumentWitness.ts:25-42). CR4 adds an explicit session-local mark at the successful commit-witness boundary and a read-only lookup that never mints; History labels only commands carrying that mark.**

The mark stores closed provenance: parent session id, child run id, window index, action id, checkpoint index, operation class, and commit witness digest. It holds the Command in a WeakMap and does not serialize labels, document names, provider content, or authority. A read from History cannot manufacture provenance.

### 1.8 History thumbnails are useful previews, not exact rollback state

History visuals are bounded to 112 px and 32 MiB (src/lib/history/historyVisuals.ts:1-8). The cache records ready/pending/missing status and opportunistically captures the current visual after commands (same file:24-27,62-83,114-149); its identity key is not an image-state proof (same file:211-224). CanvasView can capture only the exact current document state for a requested History entry and coalesces requests (src/ui/canvas/CanvasView.tsx:4225-4287). HistoryPanel already requests/opens scrub previews and renders a missing placeholder (src/ui/panels/HistoryPanel.tsx:228-267,1080-1100).

The filmstrip therefore filters the existing native History rows and reuses historyScrubPreview plus retained thumbnails. A missing thumbnail renders “Preview unavailable for this edit.” It never substitutes a neighboring frame, reconstructs state, or becomes rewind proof. Exact rewind is separately proven from command objects, commit witnesses, revisions, and action ids.

The raw proposals included “Filmstrip Rehearsal,” but the critic corrected the premise: AX29 ships one composite, not N ghost frames (/private/tmp/claude-501/-Users-josenunez-Projects-Photo-Editor/69e1b48e-f82e-4252-accf-255cdbf16fcb/scratchpad/magic/fleet-critic.md:45-47; .codex/north-star-canvas-reply.md:94).

> **DEVIATION (planning, 2026-09-03): Raw proposal material suggested deriving the filmstrip from AX29 ghost rehearsal. Source and the corrected north star prove only one isolated composite, while native History already owns bounded thumbnails. CR4 uses History's cache and does not add N-frame ghost capture or a second frame store.**

### 1.9 Comparison needs a distinct run-checkpoint before-source

The compositor currently owns a single effects-comparison snapshot: render invalidates/releases it at src/engine/Compositor.ts:876-885; renderComparison draws an effect-bypassed comparison at :887-929; lifecycle cleanup is at :1218-1240; and the texture is RGBA8 at :2981-3014. CanvasView routes the shipped comparison mode into that path at src/ui/canvas/CanvasView.tsx:2135-2143. Backslash is already “hold to peek before effects” in src/lib/shell/keymap.ts:761-772, with release/blur cleanup at :846-874, but the global keymap yields while an automation surface owns focus at :370-382.

Half B extends the agent-agnostic comparison seam with a closed before-source union: effects-bypassed or run-checkpoint(handle). A run checkpoint is a separate, persistent RGBA8 compositor resource captured immediately after the child's restore admission and before its first Instant mutation. It is not the existing effects snapshot and is never captured on canvas pointer-down. Its opaque handle binds document object/id, revision, publication generation, window id, canvas dimensions, viewport/DPR, and GL-context generation. Any mismatch refuses the peek.

The on-chip hold and the Agent Run Backslash binding select the run checkpoint; Backslash outside Agent Run retains effect comparison. Pointer cancel, keyup, blur, visibility loss, document/source/resize/context change, exit to Ask, Keep boundary, or rewind clears the comparison immediately.

### 1.10 Shipped rewind is terminal-only, and touch cannot execute it by drag

The rollback planner explicitly limits ordinary rewind to finished or stopped stages (src/lib/automation/agent/run/agentRunRollback.ts:177-191). The workspace already presents and executes terminal rewind at src/ui/automation/agentRun/AgentRunWorkspace.tsx:7836-8120. This is reusable planning vocabulary, but the current execution loop at :8012-8084 is not sufficient proof for a live run: it does not itself establish a quiescent execution owner, exact marked command suffix, empty redo stack, or a fresh shared gate on every undo.

Half B adds a distinct, module-private live Instant proof. It does not remove run-not-terminal from the ordinary planner. Live rewind is available only while the parent Instant session is paused/quiescent, no request/controller/proposal/mutation owner is active, the exact child/document/window fence still matches, redo is empty, and the top of History is the exact contiguous suffix of marked commands and witnessed action ids being removed. Execution re-plans under the shared automation execution gate before every native undo. A successful live rewind hard-terminates Instant; Redo remains native History, and another Instant session requires another restore point.

The north-star lane row says “filmstrip drag-to-rewind” (.codex/north-star-canvas-reply.md:167), but its hard constraint also imports AX33's ban on ambient gestures resolving consent or destructive classes (:136-138). AX33 makes the touch rule concrete: no swipe, drag, or long press may resolve Undo; only an explicit labelled button with confirmation may do so (.codex/ax33-touch-review.md:305-325; src/ui/automation/agentRun/workspace/touchConsentInvariant.test.ts:1-22,128-185).

> **DEVIATION (planning, 2026-09-03): A drag-release that executes rewind conflicts with AX33 and the north star's own § 4.12. CR4 makes drag/arrow interaction preview and select a target only. Rewind occurs only from the explicit “Rewind to This Point…” button and a second explicit confirmation. Hold-to-compare remains on the chip, never on the canvas.**

### 1.11 Phone and live-region assumptions need CR1

The current responsive threshold is encoded in src/lib/shell/agentWorkspaceLayout.ts:33-56. At phone size the workspace is presently a modal sheet: AppShell makes the editor region inert and manages the modal/backdrop at src/ui/layout/AppShell.tsx:195-215,441-452,634-637,734-740, while AgentWorkspaceShell sets dialog semantics at src/ui/automation/agentRun/workspace/AgentWorkspaceShell.tsx:740-755. The current 375 × 812 contract is pinned at tests/e2e/touch-agent-run.browser.spec.ts:20-32,368-413.

CanvasView exposes five live regions in the current source, not four (src/ui/canvas/CanvasView.tsx:7016-7036). The north star calls them four (.codex/north-star-canvas-reply.md:181-185).

> **DEVIATION (planning, 2026-09-03): The north star assumes CR1 supplies a nonmodal phone “peek” state and says CanvasView exposes four live regions. Baseline source still has a modal/inert sheet and five live-region nodes (AppShell.tsx:195-215,441-452,634-637,734-740; AgentWorkspaceShell.tsx:740-755; CanvasView.tsx:7016-7036). CR4 does not weaken modal semantics itself. It rebases after CR1 and refuses phone hold/filmstrip activation unless CR1's landed nonmodal peek and routing contract is present; it adds no live region.**

### 1.12 Taste storage has no production caller and is not concurrency-safe enough

The AX27 ledger supports kept/undone class outcomes and intentionally stores no free text (src/lib/automation/agent/operation/agentTasteLedger.ts:1-17,48-67,185-194). The durable adapter performs a localStorage read-modify-write at src/lib/automation/agent/operation/agentTasteLedgerStore.ts:179-214. A fresh repository search finds recordAgentTasteVerdictDurablyV1 only at its definition, with no production caller.

CR4 adds its first production caller only behind exact marked-command observation. Explicit Keep writes kept immediately. The next unrelated same-document commit first settles every still-applied unresolved mark as kept, then revokes Instant. An observed native undo of the exact marked command creates a session-only pending-undone transition; Redo cancels it. Only a later divergent command that retires that redo branch makes undone durable. Timers, unmount, Stop, pagehide, and abandonment write nothing.

This extra pending state is necessary because an “observed undo” is not yet a stable preference while native Redo can restore the edit. Durable writes must serialize under the existing device-local Web Lock convention, re-read inside the lock, merge once, and refuse without writing if serialization is unavailable. The implementation must not silently accept cross-tab lost updates.

### 1.13 Measured byte and test baseline

The repository's bundle audit assigns existing roots by static dependency graph and says a lane whose exact root grows by more than 2 kB gzip stops for owner review (docs/agents/bundle-audit.md:77-119, especially :89-92). Baseline chunk routing maps the agentRun UI family into agent-lazy/agent-run roots (vite.config.ts:210-315,542-546; scripts/chunk-policy.ts:28-54,103-123). HistoryPanel is statically mounted through PanelDock (src/ui/layout/PanelDock.tsx:55-57,461-465,809-810), so changing its rendering necessarily changes installed bytes.

A planning-time baseline on 2026-09-03 measured:

| Budget group | Baseline gzip | Fence | Headroom |
|---|---:|---:|---:|
| entry | 296.62 kB | 340 kB | 43.38 kB |
| boot | 522.65 kB | 524 kB | 1.35 kB |
| install precache | 1124.82 kB | 1126 kB | 1.18 kB |
| Agent on-demand | 332.98 kB | 355 kB | 22.02 kB |
| non-Agent on-demand | 214.87 kB | 220 kB | 5.13 kB |

These are planning measurements, not permission to consume headroom. The current fences are defined in scripts/check-bundle-budget.ts:126,240,284,334,343. Half A is estimated at 2.0–3.5 kB gzip in agent-lazy; Half B at 2.5–4.5 kB in agent-lazy plus a small installed delta for a generic History marker hook. Exact before/after evidence decides.

**Planning-process note:** a delegated bundle reader mistakenly ran npm run build while establishing this baseline, despite this planning lane's prohibition on heavy suites. The command completed and git status showed no tracked change beyond this spec. The numbers are retained as dated evidence, but they are not represented as an authorized integration gate and must be re-measured on the integrated tree.

> **DEVIATION (planning, 2026-09-03): The north star requires boot/entry/precache to remain byte-identical while also requiring HistoryPanel to label agent rows (.codex/north-star-canvas-reply.md:127-133,167). HistoryPanel is statically imported by PanelDock, so any label implementation changes installed source bytes (PanelDock.tsx:55-57,461-465,809-810). There is no honest implementation satisfying both literals. This spec proposes the smallest agent-agnostic installed hook with all CR4 UI/data logic in the existing agent-lazy family, then requires an owner-approved measured installed delta. If byte identity is absolute, the History label is refused and remains a follow-on.**

### 1.14 The pin inventory is larger than the original estimate

Fresh case-sensitive lexical inventory confirms the north-star correction: grep -l consent over tests/e2e/*.ts finds 12 files, the exact Prepare Exact Preview search finds eight, and their union is 14 files. prepareAndRunAgentGoal is currently defined at tests/e2e/agent-run.browser.spec.ts:442-456 (the north star's :441-451 has drifted by one to five lines) and has 11 call sites in that file.

The separate orchestrator-owned helper lane must inventory and classify these 14 e2e files:

1. tests/e2e/agent-run.agentic.browser.spec.ts
2. tests/e2e/agent-run.browser.spec.ts
3. tests/e2e/agent-run-evidence-ladder.browser.spec.ts
4. tests/e2e/agent-run.live-gemini.spec.ts
5. tests/e2e/agent-run.shipped.browser.spec.ts
6. tests/e2e/ai-treatment.home-library.spec.ts
7. tests/e2e/docs-screenshots.spec.ts
8. tests/e2e/live-gemini-evidence-publication.test.ts
9. tests/e2e/live-gemini-evidence-publication.ts
10. tests/e2e/local-region-cleanup.home-library.spec.ts
11. tests/e2e/project-analysis.home-library.spec.ts
12. tests/e2e/project-mission.browser.home-library.spec.ts
13. tests/e2e/reviewed-procedure-v3.browser.spec.ts
14. tests/e2e/touch-agent-run.browser.spec.ts

The source test union is 85 files: the raw case-sensitive command grep -rl consent src --include='*.test.ts*' finds 83, the exact Prepare search finds 13, and 11 overlap. The implementation report must attach the generated inventory, while the orchestrator lane owns edits. The 85 paths are:

~~~text
src/automationRuntime/creativeStudioAgentRunHandoffWiring.test.ts
src/lib/automation/agent/agentExecutionPolicy.savedSelection.test.ts
src/lib/automation/agent/agentExecutionPolicy.test.ts
src/lib/automation/agent/agentFeedbackWireParity.test.ts
src/lib/automation/agent/agentGoalPreflight.test.ts
src/lib/automation/agent/agentOutcomeAssertion.test.ts
src/lib/automation/agent/agentProviderTurn.test.ts
src/lib/automation/agent/agentRectInspectionProtocol.test.ts
src/lib/automation/agent/agentRunProtocol.test.ts
src/lib/automation/agent/brief/agentBriefCopy.test.ts
src/lib/automation/agent/brief/agentBriefScopeDraft.test.ts
src/lib/automation/agent/delegation/agentDelegationProfile.test.ts
src/lib/automation/agent/local/agentLocalRegionHandoff.test.ts
src/lib/automation/agent/run/agentRetryRegistry.test.ts
src/lib/automation/agent/run/agentRunKeymap.test.ts
src/lib/automation/agent/run/agentRunNarration.test.ts
src/lib/automation/agent/run/agentRunPlan.test.ts
src/lib/automation/agent/run/agentRunReceipt.test.ts
src/lib/automation/agent/run/agentRunSpendDisclosure.test.ts
src/lib/automation/agent/trust/agentBrowserProviderConsent.test.ts
src/lib/automation/agent/trust/agentBrowserProviderVocabulary.test.ts
src/lib/automation/agent/trust/agentExportAuthority.test.ts
src/lib/automation/agent/trust/agentTrustPolicy.test.ts
src/lib/automation/project/projectIntentPlan.test.ts
src/lib/automation/project/projectIntentTreatmentHandoff.test.ts
src/lib/automation/provider/agentCompanion.test.ts
src/lib/automation/provider/aiTreatmentCompanion.test.ts
src/lib/automation/provider/procedureSkillCompanion.test.ts
src/lib/automation/provider/projectAnalysisCompanion.test.ts
src/lib/automation/provider/projectIntentCompanion.test.ts
src/lib/automation/provider/projectTargetCriteriaCompanion.test.ts
src/lib/automation/spatial/regionSuggestionRequestReceipt.test.ts
src/lib/automation/studio/council/designCouncilCritique.test.ts
src/lib/automation/studio/council/designCouncilPrompt.test.ts
src/lib/security/cspPolicy.test.ts
src/ui/automation/agentBrief/agentBriefAttachmentDisclosure.test.ts
src/ui/automation/agentRun/AgentConversationThread.test.tsx
src/ui/automation/agentRun/AgentProjectBriefEditor.test.tsx
src/ui/automation/agentRun/AgentRunHistoryPanel.test.tsx
src/ui/automation/agentRun/AgentRunWorkspace.feedback.test.tsx
src/ui/automation/agentRun/AgentRunWorkspace.goalComposer.test.tsx
src/ui/automation/agentRun/AgentRunWorkspace.hostedSource.test.tsx
src/ui/automation/agentRun/AgentRunWorkspace.localPlanner.test.tsx
src/ui/automation/agentRun/AgentRunWorkspace.park.test.tsx
src/ui/automation/agentRun/AgentRunWorkspace.preauthorizedRepair.test.tsx
src/ui/automation/agentRun/AgentRunWorkspace.repair.test.tsx
src/ui/automation/agentRun/AgentRunWorkspace.rewind.test.tsx
src/ui/automation/agentRun/AgentRunWorkspace.segmentConsent.test.tsx
src/ui/automation/agentRun/AgentRunWorkspace.segmentTrain.test.tsx
src/ui/automation/agentRun/AgentRunWorkspace.test.tsx
src/ui/automation/agentRun/AgentTrustDial.test.tsx
src/ui/automation/agentRun/hooks/useAgentRunKeyboard.test.tsx
src/ui/automation/agentRun/plan/PlanReviewCard.test.tsx
src/ui/automation/agentRun/provider/AgentBrowserProviderControl.test.tsx
src/ui/automation/agentRun/provider/browserProviderTransport.test.ts
src/ui/automation/agentRun/provider/providerRecipientCopy.test.ts
src/ui/automation/agentRun/reviewed/SaveRunAsProcedure.test.tsx
src/ui/automation/agentRun/run/AgentRunDecisionPresentation.test.tsx
src/ui/automation/agentRun/run/AgentRunRestorePoint.test.tsx
src/ui/automation/agentRun/run/AgentRunSourceSelector.test.tsx
src/ui/automation/agentRun/run/AgentRunStatusPanel.test.tsx
src/ui/automation/agentRun/run/RunContinuationCard.test.tsx
src/ui/automation/agentRun/run/RunNarrationLiveRegion.test.tsx
src/ui/automation/agentRun/run/agentPreviewConsent.test.ts
src/ui/automation/agentRun/run/runDerivedState.test.ts
src/ui/automation/agentRun/run/runFailureStory.test.ts
src/ui/automation/agentRun/run/runRollback.test.ts
src/ui/automation/agentRun/run/verifyPreviewParts.test.ts
src/ui/automation/agentRun/workspace/GoalComposer.test.tsx
src/ui/automation/agentRun/workspace/copy.checkpoint.policy.test.ts
src/ui/automation/agentRun/workspace/touchConsentInvariant.test.ts
src/ui/automation/agentRun/workspace/types.test.ts
src/ui/automation/aiTreatment/AiTreatmentWorkspace.test.ts
src/ui/automation/jobs/automationJobsViewModel.test.ts
src/ui/automation/localRegion/LocalRegionSuggestionPanel.test.tsx
src/ui/automation/projectMission/OutcomeMemoryDisclosure.test.tsx
src/ui/automation/projectMission/ProjectTargetCriteriaPlanner.test.ts
src/ui/automation/projectMission/projectIntentReviewSummary.test.ts
src/ui/automation/projectMission/projectIntentTreatmentImportModel.test.ts
src/ui/automation/reviewedProcedure/ReviewedProcedureWorkspace.test.tsx
src/ui/automation/reviewedProcedure/ReviewedProcedureWorkspaceV3.outcome.test.tsx
src/ui/automation/reviewedProcedure/reviewedProcedureArrays.test.ts
src/ui/automation/shared/containerQueryLayout.test.ts
src/ui/projects/ProjectDetail.test.ts
src/ui/projects/projectSnapshotModel.test.ts
~~~

The helper lane renames the current helper to prepareAndRunProviderGoal and keeps its preview/checkbox sequence provider-only. It introduces a separate runInstantLocalGoal that explicitly chooses local-planner, chooses Instant, waits for “Saving Restore Point…” to settle, and asserts no Prepare or consent checkbox appeared. Each of the 11 callers is classified by its intended source; no common helper silently branches on build defaults. It adds a dedicated CR4 browser spec for Instant and leaves existing provider assertions intact.

### 1.15 Raw proposal synthesis and critic narrowing

The source readers and judged proposals converge on the same small visible moment: remove repeated local approval only when native History, a durable pre-edit version, and an immediate exit are all visible (/private/tmp/claude-501/-Users-josenunez-Projects-Photo-Editor/69e1b48e-f82e-4252-accf-255cdbf16fcb/scratchpad/magic/fleet-synthesis.md:53-58). This spec incorporates the judged mechanisms from “Undo Is The Answer,” “Undo Is the Consent,” “The Filmstrip Reply,” “Filmstrip Rehearsal,” “Receipt on the Pixels,” “Rewind & Retell,” “Approve, Then Approve Again, Then Keep,” and “Consent For A Photo That Never Leaves” (fleet-proposals.md:15-57,83-165,219-244,333-357,504-530).

The critic's corrections are binding here: fail closed on restore, hold on the chip, project from History, reuse rather than rebuild terminal rewind, do not claim N ghost frames, count the larger test surface, never use the evicting raw version primitive, key on local-planner rather than default, do not treat opaque ids as origin, and do not persist a standing grant (fleet-critic.md:4-18,22-24,31-65).

## 2. Authority

### 2.1 North-star § 4 constraints

| Constraint | CR4 handling |
|---|---|
| 4.1 Provider seats byte-identical in behavior | Instant is locked to local-planner plus absence of every provider transport. Existing provider copy, checkbox, counters, status, dispatch, and tests do not branch. Byte identity is separately qualified by the installed History conflict in § 1.13 and § 6. |
| 4.2 One native undo command per mutation | Every Instant edit still passes agentMutationCheckpoint.ts and agentCommitWitness.ts; provenance is attached only after a successful witness. No grouped synthetic command and no snapshot “undo.” |
| 4.3 The model never authors a number | CR4 adds no proposal value. The four-edit window is a repository constant; rewind targets are operator-selected existing checkpoints. |
| 4.4 Restore point before autonomy | Instant admission awaits a capacity-safe changed write and revalidates the document fence before the first edit and at every child-window boundary. Refusal returns to Ask with zero edits. |
| 4.5 No durable record carries authority | Parent posture, child grants, provenance marks, checkpoint handles, and pending-undone transitions are in-memory only. Library versions and aggregate taste rows carry no execution grant. |
| 4.6 Human accepts regions; no mask egress | Instant does not admit regional/destructive/local-region operations. Existing Local Region Review, 50% cap, one-use tokens, and no-mask-egress rule remain. |
| 4.7 Critics advise only | Filmstrip thumbnails and later critic captions do not keep, undo, or move the selection. Only explicit controls do. |
| 4.8 No browser speech | No speech input is added. |
| 4.9 Bundle gates | All Agent UI belongs in the existing agent-lazy family. Canvas/History seams are agent-agnostic. No new root is requested. Exact delta is measured and over-2 kB changes stop. |
| 4.10 ADR 0068 | Changes to AgentRunWorkspace, CanvasView, Compositor, and HistoryPanel are small calls/slots; new behavior lives in focused modules. |
| 4.11 Consent doctrine | The ordinary decision is narrowed to exact keyless source/plan/classes, counted to four unresolved edits per child, and revocable at all times. It is not deleted. |
| 4.12 AX33 touch rule | Hold only compares; drag only scrubs/selects. A labelled button plus explicit confirmation executes rewind. |

### 2.2 North-star § 5 renegotiations

Exactly three rows apply:

1. **ADR 0023 + 0061:** the explicit Run Instantly gesture replaces preview-generation consent only for the no-egress local-planner child after restore admission. Provider and Ask paths are unchanged.
2. **ADR 0010 + 0013 + 0014:** an ephemeral Instant proof admits only the five existing plan-scoped operation classes and closed inspect reads. Persisted Block still refuses; persisted policy never expands.
3. **ADR 0020 + 0025:** a parent Instant session may sequence fresh four-mutation child runs. Each child keeps the existing budget and receipt; wire ceilings remain caps. Keep settles a window rather than necessarily ending the parent conversation.

The gesture-authorship, regional-selection, canary/batch, and taste-starting-position rows do not apply. CR4 neither authors a numeric edit value nor changes command parity.

### ADR draft

The orchestrator must mint the following as **ADR 0070 — Keyless Instant Sessions With Restore-Backed Review Windows** after confirming that CR3 owns 0069. If numbering changes, preserve this text and cross-links rather than reusing an occupied number.

#### Status

Proposed. Owner confirmation is required before implementation.

#### Context

The deterministic local planner has no provider egress, but it currently inherits preview-generation consent, per-mutation pauses, a 30-minute operation grant, a four-mutation run cap, and Keep-as-terminal semantics from provider-capable Agent Run. Native History makes each mutation reversible, but native undo is session-bound and autosave can persist an unseen edit before a reload. A keyless posture may remove repeated pauses only if it adds durable pre-edit recovery, keeps the decision narrowly scoped and counted, and makes exit and reversal continuously available.

#### Decision

1. **Narrow — exact eligible seat.** Instant exists only after an explicit operator gesture in a workspace whose locked run source is local-planner and whose browser-provider, hosted-proxy, and companion transports are absent. It never becomes a build default. Ask before each edit remains the default on every workspace open.
2. **Narrow — exact work.** Instant admits only non-destructive-effects, layer-properties, selection-algebra, layer-mask-authoring, and text-creation, the five plan-scoped classes already enumerated by ADR 0021, plus closed inspect reads needed by the accepted plan. It admits no export, file, browser, network, UI, treatment, spatial/destructive-region, generic command, script, or provider authority. Existing parsers, command allowlists, mutation checkpoints, commit witnesses, and document fences remain live.
3. **Count — durable admission.** Before the first unreviewed mutation, and before each later window, the client must atomically save exactly one editable Library version without evicting an existing version. Admission awaits proof of a changed write, then revalidates exact document object, id, revision, publication generation, and window epoch. Any refusal or drift applies zero unreviewed edits and falls back to Ask.
4. **Count — child windows.** One in-memory Instant session may contain sequential child runs. Every child has a fresh runId, journal, receipt, checkpoint epoch, restore point, and before-source comparison checkpoint. A child may hold at most four unresolved witnessed mutations; the existing maxMutations = 4 parser budget and all wire ceilings are unchanged. No counter reset inside one run is valid.
5. **Narrow — local consent.** The explicit Run Instantly gesture is consent for the exact keyless child window described above. Prepare and the consent checkbox may be omitted only inside that admitted branch. Provider-capable and Ask branches retain their current copy and preview-generation consent.
6. **Revoke — visible exit.** “Ask before each edit” remains visible while Instant is active. Activating it revokes future Instant authority immediately; an already executing atomic edit may finish, but no next edit dispatches. Stop, source or document change, policy Block, unreadable policy, restore/checkpoint failure, capacity exhaustion, foreign commit, execution drift, live rewind, unmount, and reload also revoke. No timer grants or preserves Instant.
7. **Narrow — persisted policy.** Persisted Block always wins. No durable setting, trust profile, graduation row, run history, Library version, or taste record carries Instant authority. A persisted Ask value may be temporarily narrowed by the explicit Instant gesture only if the owner approves that interpretation; the stored value is never rewritten and is restored on exit. Otherwise persisted Ask makes Instant unavailable.
8. **Count — settlement.** Explicit Keep records kept for the exact unresolved witnessed commands and settles the current child; in Instant it need not finish the parent session. The next unrelated same-document commit settles still-applied unresolved commands as kept and revokes Instant. Abandonment and timers record nothing.
9. **Narrow — observed undo.** Undone may be attributed only after native History undoes the exact marked agent Command. While native Redo can restore it, the outcome is pending and non-durable; Redo cancels it. A later divergent command that retires that redo branch may make it durable. Taste rows contain aggregate closed classes only and never authority, names, prompts, free text, or command ids.
10. **Narrow — live rewind proof.** Ordinary run rollback remains terminal-only. A distinct opaque Instant-live proof may rewind a selected contiguous suffix only while execution is quiescent, redo is empty, the exact document/window fence matches, every top History Command carries commit-witness provenance for that child, and a shared execution gate re-proves the plan. A successful rewind terminates Instant and preserves native Redo. Any foreign or hand command greys checkpoints beyond that boundary and refuses agent rewind; native History remains available.
11. **Revoke — gesture semantics.** Press-and-hold on the visible chip may compare; filmstrip drag, hover, focus, and arrow keys may preview or select a target. None executes Undo. Rewind requires the labelled “Rewind to This Point…” control and a second explicit confirmation, satisfying AX33 and ADR 0066.

#### Amendments

**ADR 0010 — session operation allowlists.** Narrow its per-operation pause only for an admitted Instant child to the same five closed classes later established by ADR 0021. Count the exception to four unresolved mutations and one exact plan/child/document fence. Revoke it through decision 6. Do not modify or extend the ordinary 30-minute allowlist record.

**ADR 0013 — Agent Plan Mode.** Narrow the requirement to pause before each admissible local step only when the operator has explicitly chosen Instant for the accepted plan and durable admission has succeeded. Count authorization by exact child run, plan digest, action id, operation class, and remaining window slot. Revoke on any mismatch, refusal, foreign change, or exit; plan edits require a new admission.

**ADR 0014 — tighten-only agent policy.** Persisted Block remains a permanent tightening. The Instant gesture creates no policy row and cannot survive the session. If persisted Ask is allowed to be temporarily narrowed, count it to the exact admitted child and preserve the stored Ask value; revoke restores ordinary Ask semantics. An unreadable policy fails closed.

**ADR 0020 and ADR 0025 — mutation economics and authority budgets.** Keep maxMutations = 4 for every run. Permit a parent Instant session to start another fresh child only after settling the previous child and completing another durable restore/checkpoint admission. Count every child independently in its journal/receipt; wire and cost ceilings do not roll over. Revoke at the fifth unresolved mutation until a new child is admitted.

**ADR 0023 and ADR 0061 — standing and segment-scoped preview consent.** Narrow preview-generation consent on the no-egress local-planner seat to the explicit Run Instantly gesture plus the exact restore/document/plan proof. Count it to one child window and at most four mutations. Revoke it on any fresh visual-preview requirement, document/source/policy drift, or window boundary. Provider, hosted-proxy, BYO-key, companion, and Ask paths retain the checkbox and current sentence byte-for-byte.

**ADR 0065 and ADR 0066 — durable trust and consent doctrine.** Record that Instant is a non-durable, non-graduating posture. Its decision is narrowed, counted, and continuously revocable; no ambient gesture resolves reversal; and any disclosed loss of agent rewind caused by a hand edit is accepted by that hand edit while native History remains.

#### Consequences

- Keyless work can continue across short, visible windows without pretending one protocol run has more authority than it does.
- Library capacity becomes a hard admission constraint. An operator with five versions uses Ask until they free a slot.
- A restore point provides durable recovery by reopening a version, while native History provides immediate undo/redo in the live tab; UI copy must not conflate them.
- Live agent rewind becomes stricter than terminal rewind, not a removal of its fence.
- The installed History label requires a measured bundle exception or a narrower follow-on; authority does not justify a byte-fence change.

#### Rejected alternatives

- Persist Instant or derive it from a trust profile: rejected because a durable record would carry authority.
- Treat a null provider client as local: rejected because it does not prove source.
- Let the existing AX21 effect race dispatch: rejected because the durable precondition would be advisory.
- Call the raw version push after a precheck: rejected because it can evict after a race.
- Reset mutation accounting inside one run: rejected by the protocol parser and audit trail.
- Execute rewind on drag release or long press: rejected by AX33.
- Infer agent origin from a label or by calling agentRunHistoryCommandId during render: rejected because both can misclassify.
- Persist undone immediately on Undo: rejected because Redo can make that preference claim false.
- Reconstruct exact frames from 112 px History thumbnails: rejected because visual cache entries are presentation, not rollback proof.

## 3. The decision

### 3.1 Product cut and internal vocabulary

CR4 ships as two separately owned halves and one orchestrator test-rewrite lane:

- **Half A — posture:** eligible keyless source, explicit Instant selection, awaited restore admission, four-edit child windows, closed reads/classes, Always Ask exit, Keep settlement, and workspace lifecycle.
- **Half B — chip + rewind:** witnessed command provenance, run-checkpoint comparison, native-History filmstrip, live-rewind proof, and stable taste transitions.
- **Orchestrator lane — pins:** existing unit/component expectation migration plus provider-only and Instant-specific browser helpers after both halves integrate.

Half B's low-level substrate is implemented first so Half A never invents a second comparison, History, or execution path. The product becomes reachable only when Half A connects it, and the orchestrator integrates both before landing.

The implementation should use these closed, UI-neutral shapes; names may change only with a recorded implementation deviation:

~~~ts
type AgentInstantPostureV1 = 'ask' | 'instant';

type AgentInstantAdmissionRefusalV1 =
  | 'source-not-local'
  | 'provider-transport-present'
  | 'policy-blocked'
  | 'policy-unreadable'
  | 'persisted-ask-not-overridable'
  | 'document-not-in-library'
  | 'document-source-not-snapshot'
  | 'version-slots-full'
  | 'snapshot-capacity-unavailable'
  | 'capture-failed'
  | 'library-write-refused'
  | 'document-drifted'
  | 'comparison-checkpoint-refused';

interface AgentInstantSessionGrantV1 {
  readonly version: 1;
  readonly parentSessionId: string;
  readonly childRunId: string;
  readonly windowIndex: number;
  readonly documentId: string;
  readonly documentGeneration: number;
  readonly revisionAtAdmission: number;
  readonly planDigest: string;
  readonly allowedClasses: readonly AgentOperationClassV1[];
  readonly remainingUnreviewedMutations: number; // 0..4
  readonly restorePoint: AgentRunRestorePointV1;
  readonly comparisonHandle: AgentRunComparisonHandleV1;
}

interface AgentRunCommandProvenanceV1 {
  readonly version: 1;
  readonly parentSessionId: string;
  readonly childRunId: string;
  readonly windowIndex: number;
  readonly actionId: string;
  readonly checkpointIndex: number;
  readonly operationClass: AgentOperationClassV1;
  readonly commitWitnessDigest: string;
}

type AgentInstantVerdictStateV1 =
  | { readonly state: 'unresolved-applied' }
  | { readonly state: 'pending-undone'; readonly redoCommand: Command }
  | { readonly state: 'settled'; readonly verdict: 'kept' | 'undone' };
~~~

The grant and provenance types contain no provider data and no generic command authority. The Command reference and comparison handle are session-local opaque capabilities and must not cross a codec or postMessage boundary.

### 3.2 Half A — eligibility and posture control

Create src/lib/automation/agent/trust/agentInstantSession.ts as the pure authority model. Its admission predicate is the only place that can return eligible. It accepts a locked source/transport fact, persisted policy read result, exact plan/document fence, capacity-safe restore proof, and comparison-checkpoint proof. It returns either the frozen grant or a closed refusal code. Tests independently falsify every conjunct.

Create src/ui/automation/agentRun/run/AgentInstantPostureControl.tsx. In eligible pre-run local UI it renders a fieldset:

- legend: “How should this run apply edits?”
- selected default radio: “Ask before each edit”
- opt-in radio: “Instant”
- Instant description: “Apply up to four supported local edits without pausing. A Library restore point is saved first.”
- primary gesture after Instant is selected: “Run Instantly”

Choosing the radio does not grant authority. Pressing Run Instantly begins admission. While capture/write is pending, the button reads “Saving Restore Point…”, all source/posture inputs are disabled, Stop/Cancel remains available, and dispatch has not begun.

The control is absent for browser-provider, hosted-proxy, companion/Gemini, and any source other than exact local-planner. It is disabled with a specific explanation for persisted Block/unreadable policy and for a non-Library/non-snapshot document. Version capacity is checked during admission rather than guessed at render time.

### 3.3 Half A — awaited restore admission

Create src/ui/automation/agentRun/run/agentInstantRestoreCoordinator.ts. It calls the existing mintAgentRunRestorePointV1 shape but injects a new atomic store operation rather than pushDocumentVersion. The new src/lib/library/libraryDb.ts operation, proposed as pushProjectDocumentVersionIfCapacityV1, performs the five-slot check and the head/version mutation in the same tile-reference transaction:

~~~ts
type CapacitySafeVersionResultV1 =
  | { readonly status: 'changed'; readonly project: LibraryProject }
  | { readonly status: 'refused'; readonly reason: 'version-slots-full' | 'ref-not-snapshot' }
  | { readonly status: 'unchanged' };
~~~

It must never slice or evict. The matching src/state/libraryStore.ts method exposes only that result. The ordinary pushProjectDocumentVersion and existing AX21 React trigger remain behaviorally unchanged.

Admission order is:

1. capture locked source and exact document object/id/revision/publication generation;
2. prove local-planner and no provider transport;
3. read persisted policy; Block/unreadable refuses;
4. call capacity-safe AX21 mint and await changed;
5. re-read exact source, document object/id/revision/generation, active plan digest, and admission epoch;
6. capture the run-checkpoint comparison handle through Half B's port;
7. re-read the fence a second time;
8. create fresh child run id/journal/receipt/fence and publish the Instant grant;
9. dispatch.

Cancellation between any steps invalidates the epoch. A late capture or changed Library write may remain as a valid saved version, but its result is ignored for authority. No compensation deletes it.

On any failure, the coordinator clears transient handles and posture, selects Ask, and announces:

> “Instant is unavailable because a restore point could not be saved. Ask before each edit is on. No edit was applied.”

When the cause is known, the visible detail may name it (“This project already has five saved versions.”), but the complete fallback sentence remains the same and comes from workspace/copy.ts.

### 3.4 Half A — skipping Prepare without skipping proof

Instant omits the visible Prepare button and consent checkbox only after Run Instantly begins its closed admission flow. It does **not** omit capture, hash, preview manifest, document binding, parser clamps, checkpoint epoch, policy evaluation, or commit witness. The coordinator performs the deterministic local observation/capture needed by the accepted plan as an internal awaited step and fingerprints it exactly as the current local planner does.

Provider and Ask render AgentRunIntakeRegion and AgentRunStreamRegion unchanged. The components receive a narrow presentation state such as admittedInstantChild rather than inspecting build defaults. Tests assert that forcing this prop on a non-local locked source refuses in the authority model and cannot hide consent.

Inspect reads auto-approve only when all of these hold:

- tool side effect is none or the existing closed visual-inspection class;
- tool id is in the local protocol catalog;
- the active accepted plan lists the read;
- the child/window/document proof is current;
- the read creates no file/network/UI/spatial authority;
- policy does not Block it.

The current local planner's returned value remains the only result source; no DOM scraping or fixed delay is added.

### 3.5 Half A — rolling child windows

The parent session is a workspace-only coordinator, not a wire protocol member. It owns goal text, accepted plan digest, posture, unresolved command marks, and window index. Each window creates a normal child run with normal budgets.

The first through fourth successful witnessed mutations decrement remainingUnreviewedMutations. Before a fifth proposal can execute:

1. pause dispatch;
2. ensure no mutation/proposal owner is active;
3. settle the finished child's receipt;
4. clear its comparison checkpoint and ephemeral class/read proof;
5. attempt a new capacity-safe Library restore and new comparison checkpoint;
6. create a new run id/journal/receipt/fence at windowIndex + 1;
7. continue only after all proofs pass.

No fifth mutation enters the old journal. If the boundary admission refuses, the proposal remains unexecuted and the UI falls back to Ask. Because each saved head archives the prior head and the cap is five, Instant naturally stops creating windows when capacity is full; it never evicts to keep going.

An unrelated human or other-automation History publication ends Instant immediately. It first applies the ledger transition in § 3.10, then greys the filmstrip past the boundary, clears future grant/checkpoint state, and selects Ask. The existing document-change invalidation remains authoritative; CR4 does not suppress it.

### 3.6 Half A — Keep and the exit

The Always Ask control remains visible beside the chip whenever Instant is admitting, active, paused, or at a boundary:

> “Ask before each edit”

Pressing it marks the parent session revoking and prevents any new dispatch synchronously. If no atomic mutation owns the gate, it revokes immediately:

> “Ask before each edit is on. Future edits will wait for your review.”

If one witnessed command is already executing, it may finish so History is not left half-published, but no following proposal begins:

> “Finishing the current edit. Future edits will wait for your review.”

Explicit Keep:

- re-proves and publishes the current commit witness through the existing path;
- records kept exactly once for each unresolved applied mark;
- settles the child receipt;
- in Ask mode, retains current terminal behavior;
- in Instant, does not call the two Keep-owned setStage('finished') sites and instead attempts the next child admission if more work exists.

This is not automatic approval of a pending proposal. A proposal that has not produced a witnessed native command remains pending and is neither kept nor counted.

### 3.7 Half B — provenance at the commit boundary

Extend src/automationRuntime/agentRunDocumentWitness.ts with an explicit mark/read pair:

~~~ts
function markAgentRunHistoryCommandV1(
  command: Command,
  provenance: AgentRunCommandProvenanceV1,
): string;

function readAgentRunHistoryCommandProvenanceV1(
  command: Command,
): AgentRunCommandProvenanceV1 | null;
~~~

mark is callable only immediately after the existing mutation checkpoint and commit witness prove the exact newly published top command. It reuses agentRunHistoryCommandId for an opaque identity and refuses a conflicting second mark. read is side-effect-free and never calls the id mint. Both maps are WeakMaps and intentionally vanish on reload.

HistoryPanel receives only a tiny agent-agnostic projection function from a dynamically installed Half B port. For a marked row it appends a visual “Agent” badge and accessible suffix “Agent edit”; it never parses the label or agent-history spelling. With no installed port, rendering is byte-for-byte behaviorally identical.

### 3.8 Half B — chip and native-History filmstrip

Create src/ui/automation/agentRun/run/AgentInstantHistoryChip.tsx in agent-lazy. It consumes a frozen view produced from native undo/redo stacks and the provenance reader; it owns no History store. The visible labels are:

- before the first edit: “Instant is on”
- one edit: “1 agent edit · undoable · hold to compare”
- plural: “N agent edits · undoable · hold to compare”

N counts unresolved, currently applied, marked Instant commands across the active parent session, not every historical agent command.

Hover or focus opens a filmstrip after the existing disclosure delay; a short click/Enter also opens it. The list contains the admitted window's before checkpoint followed by each contiguous marked History command. The before checkpoint label is “Before this window.” Each command uses its existing History label, optional bounded thumbnail, and an “Agent edit N” accessible name. The list never creates or retains a second image cache.

The strip stops at a foreign/hand boundary. Rows past it are disabled/grey with:

> “Hand edit after this — agent rewind ends here. Native History is still available.”

The filmstrip may still show older frames for comparison, but it cannot offer an agent rewind across that boundary.

Pressing and holding **the chip** for 250 ms captures the pointer and shows the exact run-checkpoint before-source through the Half B port. Releasing, pointercancel, lostpointercapture, blur, or visibility loss restores current pixels. Canvas pointer-down is untouched.

### 3.9 Half B — comparison resource

Extend the landed CR1 agent-agnostic transient-preview port rather than importing Agent Run from CanvasView. The proposed shared type in src/lib/effect/effectComparison.ts is:

~~~ts
type ComparisonBeforeSourceV1 =
  | { readonly kind: 'effects-bypassed' }
  | { readonly kind: 'run-checkpoint'; readonly handle: AgentRunComparisonHandleV1 };
~~~

CanvasActionsContext gains captureRunComparisonCheckpoint, showRunComparisonCheckpoint, and releaseRunComparisonCheckpoint using opaque handles. CanvasView forwards these to Compositor. Compositor holds one dedicated RGBA8 run checkpoint texture separate from its existing effect snapshot; replacing a handle releases the old texture.

Capture occurs after restore admission and before the first child mutation. Admission refuses if exact capture is impossible. The handle is valid only for its bound document/generation/revision/window, canvas size, viewport/DPR, and GL context. Context loss, resize, document replacement, next window, Ask/Stop/Keep transition, or rewind releases it. No resource survives reload, enters autosave, or appears in a provider payload.

src/automationRuntime/agentInstantSurfacePort.ts dynamically installs the current chip projection/callbacks into generic shell/History/canvas slots after agent-lazy loads. The generic side exposes no Agent type or authority and defaults to null.

### 3.10 Half B — live rewind

Create src/lib/automation/agent/run/agentRunLiveRewind.ts. It may reuse pure terminal planner helpers but must expose a separate input/status union and keep its successful proof module-private/opaque. Required refusal codes include:

- run-not-instant
- run-not-quiescent
- execution-owner-active
- document-drifted
- window-drifted
- redo-not-empty
- foreign-command-boundary
- command-not-witnessed
- action-id-mismatch
- checkpoint-not-reachable
- history-trimmed

A filmstrip gesture only sets selectedCheckpointIndex and drives historyScrubPreview. Releasing a drag does not call Undo. The enabled “Rewind to This Point…” button opens a confirmation:

> “Rewind <N> agent edits to <checkpoint label>? This ends Instant. You can still use Redo in History.”

The confirm button repeats “Rewind to This Point.” Confirmation captures the selected index and asks the planner for a fresh proof. Execution enters the same shared automation execution gate as mutations, checks that no owner/request/controller/proposal is active, re-reads exact document/generation/revision/window and empty redo, then validates the top Command object and action id before each native undo. Any mismatch stops without undoing the next command and terminates Instant as drifted.

On full success it:

1. observes the exact undone marked commands for ledger state;
2. terminates the child and parent Instant session;
3. clears class/read authority and the comparison checkpoint;
4. leaves native commands on Redo;
5. restores focus to the chip/History disclosure;
6. announces the count through an existing run status live region.

The ordinary planAgentRunRewindV1 keeps run-not-terminal. No optional boolean weakens it. An adapter may share its closed suffix calculations only after the Instant proof establishes the stronger live preconditions.

### 3.11 Half B — ledger state machine

The provenance observer owns an in-memory Map from opaque history id to AgentInstantVerdictStateV1. It reacts only to exact command-object transitions:

| Event | From | To | Durable write |
|---|---|---|---|
| witnessed Instant commit | absent | unresolved-applied | none |
| explicit Keep | unresolved-applied | settled/kept | kept, exactly once |
| unrelated same-document commit | unresolved-applied | settled/kept | kept before Instant revocation |
| native Undo of that exact command | unresolved-applied | pending-undone | none |
| native Redo of that exact command | pending-undone | unresolved-applied | none |
| divergent commit retires that exact redo branch | pending-undone | settled/undone | undone, exactly once |
| timer, Stop, unmount, reload, pagehide | any unresolved | discarded | none |

Writes call a new async serialized adapter in agentTasteLedgerStore.ts. It acquires a named Web Lock, re-reads the newest ledger inside the lock, applies one class verdict through the existing pure ledger function, writes, then releases. Lack of Web Locks, parse failure, quota error, or lock refusal produces a visible non-authority diagnostic and no write. The existing synchronous adapter remains for its current tests/callers until an owner separately retires it.

### 3.12 Final copy table

All strings live in src/ui/automation/agentRun/workspace/copy.ts; render sites import constants or template functions and tests do the same.

| Moment | Final copy |
|---|---|
| posture legend | “How should this run apply edits?” |
| default posture | “Ask before each edit” |
| opt-in posture | “Instant” |
| posture detail | “Apply up to four supported local edits without pausing. A Library restore point is saved first.” |
| admission action | “Run Instantly” |
| admission pending | “Saving Restore Point…” |
| generic refusal toast | “Instant is unavailable because a restore point could not be saved. Ask before each edit is on. No edit was applied.” |
| five-slot detail | “This project already has five saved versions.” |
| zero-edit chip | “Instant is on” |
| singular chip | “1 agent edit · undoable · hold to compare” |
| plural chip | “<N> agent edits · undoable · hold to compare” |
| always-visible exit | “Ask before each edit” |
| immediate exit | “Ask before each edit is on. Future edits will wait for your review.” |
| in-flight exit | “Finishing the current edit. Future edits will wait for your review.” |
| unavailable thumbnail | “Preview unavailable for this edit.” |
| hand boundary | “Hand edit after this — agent rewind ends here. Native History is still available.” |
| rewind action | “Rewind to This Point…” |
| rewind confirmation | “Rewind <N> agent edits to <checkpoint label>? This ends Instant. You can still use Redo in History.” |
| confirmed action | “Rewind to This Point” |
| restore action | retain shipped “Reopen pre-run version”/use “Reopen pre-window version” for later windows; never call it Undo |

### 3.13 State and lifecycle

| Trigger | Instant posture | Grant/checkpoint | Pending work | Ledger |
|---|---|---|---|---|
| workspace opens/reloads | Ask | none | none | no authority restored |
| Instant radio selected | selected, not active | none | none | none |
| admission pending | admitting | none | no dispatch | none |
| admission succeeds/current | active child | exact ephemeral grant + checkpoint | dispatch permitted | none |
| admission succeeds/stale | Ask | release | no dispatch | none |
| each witnessed edit 1–4 | active/paused | decrement remaining | normal journal/receipt | unresolved mark |
| boundary after four | admitting next child | old cleared; new awaited | fifth held | explicit Keep may settle |
| Ask exit | Ask/revoking | revoke synchronously | current atomic command may finish only | no timer verdict |
| explicit Keep | active next child or Ask finished | settle/re-admit as applicable | no pending proposal approved | kept |
| unrelated commit | Ask | revoke/release | stop | kept for still-applied marks |
| exact Undo | active until live-rewind terminal handling or native observer revokes | revoke | stop | pending-undone |
| Redo before divergence | Ask | none | none | cancel pending-undone |
| divergent commit after Undo | Ask | none | none | durable undone |
| Stop/source/document/policy drift | Ask/stopped | revoke/release | abort | none unless an exact prior event settled |
| live rewind success | Ask/stopped | revoke/release | no agent continuation | pending-undone until redo retires |

## 4. Phone form

CR4 phone behavior exists only on the post-CR1 nonmodal peek substrate. At 375 × 812:

1. The pre-run posture fieldset remains in the existing sheet and exposes two 44 px minimum-height radio rows. Run Instantly is a 44 px labelled button. Saving Restore Point… does not collapse the sheet.
2. After successful admission, CR1's sheet enters its nonmodal peek state. It collapses to a bottom strip above safe-area inset, spanning the editor area to the right of the 52 px toolbar. The strip holds the chip and a distinct 44 px “Ask before each edit” button; neither is hidden in an overflow menu.
3. With zero edits the chip says “Instant is on.” After the first witnessed edit it uses the singular/plural copy. Text truncates only after the full accessible name is supplied.
4. A 250 ms hold on the chip peeks the run checkpoint. Pointer capture belongs to the chip. Moving onto the canvas does not transfer ownership to a paint/tool gesture. pointercancel, lost capture, sheet expansion, OS interruption, or visibility loss restores current pixels.
5. A tap opens a bottom-sheet filmstrip without making the canvas inert. Frames are 44 px minimum targets in a horizontal listbox. Horizontal drag scrubs historyScrubPreview with requestAnimationFrame coalescing; release selects the nearest frame only.
6. Rewind is a full-width 44 px “Rewind to This Point…” button below the strip. Its first press opens/expands the explicit confirmation; its second labelled press executes. No swipe, fling, long press, drag release, or double tap can execute native Undo.
7. The Always Ask exit stays reachable while the filmstrip or confirmation is open. It closes overlays, releases comparison, and revokes future edits.
8. A foreign hand edit ends Instant, closes comparison, and leaves the strip viewable with disabled rows past the disclosed boundary. Native History remains reachable.

If CR1 lands a phone form that still uses aria-modal/inert while peeking, Half B stops. It must not locally remove inert or fork the shared sheet model.

## 5. Keyboard and screen-reader form

1. The posture is a named radiogroup. Arrow keys change the selected posture; selection alone never runs. Tab reaches Run Instantly.
2. The chip is a button with aria-haspopup="listbox", aria-expanded, and the full singular/plural text as its accessible name. Focus is a twin of hover. A short Enter/Space opens the filmstrip.
3. Within Agent Run, Backslash keydown shows the exact run checkpoint and keyup restores current pixels. Repeat keydown is ignored. Blur, visibility loss, route/source change, or unmount releases it. Outside Agent Run, shipped effects-bypass behavior is unchanged.
4. The filmstrip is a labelled listbox. Left/Right moves active descendant and previews, Home/End chooses bounds, Enter/Space selects only, and Escape closes/restores focus to the chip. None of these keys executes Undo.
5. Tab reaches “Rewind to This Point…”. Enter/Space opens confirmation; focus moves to the confirm heading/action. A second explicit Enter/Space on “Rewind to This Point” executes. Escape cancels and returns to the selected filmstrip option.
6. “Ask before each edit” precedes rewind in focus order and remains reachable in all active states.
7. History rows expose “Agent edit” without replacing their existing command label. Disabled boundary rows include the boundary explanation in their accessible description.
8. CR4 reuses the landed CR1 comparison/history/run-status announcements. It adds no aria-live node. Repeated scrub previews are coalesced and do not announce every pointer pixel; announce only the selected checkpoint and final compare state.
9. The static AX33 invariant expands to scan AgentInstantHistoryChip and any phone wrapper for pointerup/touchend/long-press paths that directly call undo/rewind/commit.

## 6. Byte contract

### Root

All new React posture/chip/filmstrip code and their coordinators belong to the existing **agent-lazy / Agent on-demand family**, selected by the current src/ui/automation/agentRun prefix routing in vite.config.ts. UI-neutral automation modules remain caller-owned by that root. No new lazy root is requested.

Compositor, CanvasView, CanvasActionsContext, HistoryPanel, libraryDb, and libraryStore are already in installed/eager families. Their edits must be tiny generic seams; they must not statically import src/ui/automation/agentRun or any Agent-only implementation. src/automationRuntime/agentInstantSurfacePort.ts is installed dynamically by agent-lazy and defaults to no surface.

### Estimate and stop rule

- Half A estimate: 2.0–3.5 kB gzip Agent on-demand.
- Half B estimate: 2.5–4.5 kB gzip Agent on-demand, plus a measured installed delta for generic ports and the History badge slot.
- New icons: none. Reuse existing lucide icons already present in the relevant root or render text/status dot.
- Precache hazard: HistoryPanel/Canvas/Compositor/library changes affect installed modules. Literal byte identity is impossible if History rows are labelled. Do not hide this with a new chunk root or move eager modules.
- Service-worker hazard: none expected because no new root/URL is registered. If implementation discovers a distinct root is necessary, stop and request it; the orchestrator would own vite.config.ts, scripts/chunk-policy.ts, scripts/sw-build.ts, scripts/check-bundle-budget.ts, and their four registration tests per docs/agents/bundle-audit.md § 5.

Both planning estimates reach or exceed the 2 kB per-lane threshold; neither is pre-approved merely because the aggregate family has headroom. Measure baseline and after with the same Node/npm state. Verify the emitted importer, exact chunk name, and budget family for agentInstantSurfacePort.ts rather than assuming its filename controls routing. Report each group and exact root delta. Any root over 2 kB gzip, any entry/boot/install fence failure, or any new boot-reachable Agent import stops for owner review. Never raise a fence to pass.

The recommended owner decision is a narrowly documented measured installed delta for the agent-agnostic History badge/port if all hard fences remain green. If literal install byte identity wins, omit the History badge and record that refusal; the chip may still filter marked native commands inside agent-lazy.

## 7. Parity

None. CR4 adds no editor command, removes no command, changes no command id, and re-tiers no command. It invokes the existing native Undo implementation through a stricter local proof; that is orchestration, not a new Agent Run command. src/lib/automation/agent/agentCommandParityDecisions.ts and command manifests remain unchanged.

If implementation discovers it needs a new command id or tool member, it must stop and return to spec/ADR review. It may not use a generic command-string bridge to avoid a parity row.

## 8. Scope — file ownership

### Half A — posture owner may create

- src/lib/automation/agent/trust/agentInstantSession.ts
- src/lib/automation/agent/trust/agentInstantSession.test.ts
- src/ui/automation/agentRun/run/agentInstantRestoreCoordinator.ts
- src/ui/automation/agentRun/run/agentInstantRestoreCoordinator.test.ts
- src/ui/automation/agentRun/run/AgentInstantPostureControl.tsx
- src/ui/automation/agentRun/run/AgentInstantPostureControl.test.tsx
- src/ui/automation/agentRun/AgentRunWorkspace.instant.test.tsx

### Half A — posture owner may edit

- src/lib/library/libraryDb.ts
- src/lib/library/libraryDb.test.ts
- src/state/libraryStore.ts
- src/state/libraryStore.test.ts
- src/ui/automation/agentRun/run/agentRunRestorePointMint.ts
- src/ui/automation/agentRun/run/agentRunRestorePointMint.test.ts
- src/ui/automation/agentRun/AgentRunWorkspace.tsx
- src/ui/automation/agentRun/run/AgentRunIntakeRegion.tsx
- src/ui/automation/agentRun/run/AgentRunStreamRegion.tsx
- src/ui/automation/agentRun/workspace/copy.ts

These edits may call Half B's landed port but must not edit Half B files. Existing tests for the edited components belong to the later orchestrator pin lane unless the orchestrator explicitly transfers a path before work begins.

### Half B — chip + rewind owner may create

- src/lib/automation/agent/run/agentRunLiveRewind.ts
- src/lib/automation/agent/run/agentRunLiveRewind.test.ts
- src/automationRuntime/agentInstantSurfacePort.ts
- src/automationRuntime/agentInstantSurfacePort.test.ts
- src/ui/automation/agentRun/run/AgentInstantHistoryChip.tsx
- src/ui/automation/agentRun/run/AgentInstantHistoryChip.test.tsx
- src/engine/Compositor.runComparison.test.ts

### Half B — chip + rewind owner may edit

- src/automationRuntime/agentRunDocumentWitness.ts
- src/automationRuntime/agentRunDocumentWitness.test.ts
- src/lib/automation/agent/operation/agentTasteLedgerStore.ts
- src/lib/automation/agent/operation/agentTasteLedgerStore.test.ts
- src/lib/automation/agent/run/agentRunKeymap.ts
- src/lib/automation/agent/run/agentRunKeymap.test.ts
- src/ui/automation/agentRun/hooks/useAgentRunKeyboard.ts
- src/ui/automation/agentRun/hooks/useAgentRunKeyboard.test.tsx
- src/lib/effect/effectComparison.ts
- src/lib/effect/effectComparison.test.ts
- src/engine/Compositor.ts
- src/ui/canvas/CanvasActionsContext.tsx
- src/ui/canvas/CanvasView.tsx
- src/ui/panels/HistoryPanel.tsx
- src/ui/panels/HistoryPanel.test.tsx
- src/ui/automation/agentRun/workspace/touchConsentInvariant.test.ts

Half B edits the post-CR1 canvas/phone seams only after rebase. If CR3 has already changed effectComparison/Compositor, rebase and extend its public scale/preview channel; do not overwrite it.

### Orchestrator pin-rewrite lane owns

- the 14 tests/e2e files enumerated in § 1.14;
- tests/e2e/agent-run.browser.spec.ts: rename prepareAndRunAgentGoal to prepareAndRunProviderGoal, classify its 11 calls, and add/use runInstantLocalGoal;
- expectation-only changes in the 85 existing unit/component test files enumerated in § 1.14;
- new tests/e2e/agent-run.instant-local.browser.spec.ts, or the exact routing-suffixed name approved under docs/agents/e2e-discipline.md;
- CHANGELOG.md;
- .codex/README.md and PLAN.md at final integration;
- docs/adr/0070-keyless-instant-sessions.md, using § 2's draft and the final assigned number.

This lane runs after both halves compile and before the serial integration gate. It does not change product logic to make old expectations pass.

### Negative ownership — all CR4 lanes must not touch

- .codex/README.md, PLAN.md, CLAUDE.md, AGENTS.md, or any existing docs/adr file;
- .codex/cr1-canvas-reply.md or CR1's implementation while CR1 is active; CR1 owns the generic transient canvas slot, phone peek, and shared AT contract;
- CR2 intent/preset files;
- CR3 handle/scale UI and ledger-strength files; coordinate on effectComparison/Compositor only after CR3 releases them;
- CR5 fan, CR6 finding/mark, and CR7 region/mask files;
- CR8 critic captions/cache; CR8 consumes CR4 frames later and must not be folded into this lane;
- CR9 batch/Library output files while CR9 is active; serially coordinate libraryDb/libraryStore and reuse the capacity-safe primitive later;
- tests/e2e/** during Half A or Half B;
- vite.config.ts, scripts/chunk-policy.ts, scripts/sw-build.ts, scripts/check-bundle-budget.ts, or their registration tests;
- src/lib/automation/recipe/commandManifest.ts, agentRunProtocol budget constants, provider transports, hosted control-plane code, service-worker manifests, command parity tables, or durable trust codecs.

## 9. Out of scope — with reasons

- **Provider Instant.** Consent also guards egress; no provider transport is admitted by this ADR.
- **Persistent Instant or “remember my choice.”** Durable authority conflicts with ADR 0058/0065 and requires a separate codec/graduation decision.
- **Regional/destructive automation.** Local Region Review, accepted masks, caps, and one-use tokens remain their own authority path.
- **Undo across reload.** Native Command objects are intentionally session-only. The durable recovery story is reopening a Library version, not reconstructing History.
- **Restoring a Library version into the current tab.** The shipped restore remaps identities into a new tab. In-place replacement would need a new destructive/file-lifecycle design.
- **Changing native History semantics or labels.** CR4 projects from existing commands and marks origin externally; it does not add fields to Command or alter coalescing.
- **Exact full-resolution History frames.** The existing bounded thumbnail cache is presentation-only. New frame storage has separate memory/privacy costs.
- **N-frame AX29 ghost rehearsal.** Only one ghost composite ships; native History supplies CR4's frames.
- **Canvas pointer-down compare.** Canvas pointer events belong to tools. Hold is chip-only.
- **Drag-release rewind.** AX33 requires an explicit labelled action and confirmation.
- **Automatic eviction of Library versions.** A recovery precondition cannot destroy an operator's earlier recovery point.
- **New lazy chunk root or icon package.** Existing agent-lazy is the correct root; registration is orchestrator-owned if evidence later disproves that.
- **Critic captions and taste-based starting positions.** CR8 consumes the filmstrip later; CR4 records only settled kept/undone class outcomes.
- **Batch Instant/canary propagation.** CR9 owns counted multi-project grants and must use the capacity-safe version primitive.
- **Broad e2e migration inside feature halves.** The separate orchestrator lane prevents mixed provider/keyless assumptions from being rewritten ad hoc.

## 10. Acceptance criteria

### 10.1 Authority and behavior

1. Ask before each edit is selected on every fresh workspace and reload. No persisted record activates Instant.
2. Instant is visible only for locked local-planner with every provider transport absent. Tests force gemini, hosted-proxy, BYO browser provider, and companion facts and prove refusal plus unchanged consent UI.
3. Pressing Run Instantly awaits a capacity-safe changed Library write and exact fence revalidation before dispatch. Every refusal applies zero edits and selects Ask.
4. A five-version ref refuses atomically under two racing admissions; neither call evicts or creates a sixth retained version. A captured orphan on a refused write is not referenced.
5. Prepare/checkbox are hidden only for an admitted Instant child. Existing provider copy constants and provider snapshots stay exact.
6. Only the five closed classes and accepted-plan inspect reads auto-approve. Export, spatial/destructive, UI, file, network, generic command, and out-of-plan reads pause/refuse.
7. Each mutation creates exactly one native Command, checkpoint, commit witness, and explicit provenance mark. A hand command can never gain a mark by History rendering.
8. No child journal exceeds four current or peak mutations. A fifth mutation waits for a fresh child id, receipt, restore, comparison checkpoint, and fence; refusal leaves it unexecuted.
9. “Ask before each edit” is visible and keyboard reachable in all active/admitting/filmstrip states. It synchronously blocks future dispatch.
10. Keep settles exact unresolved marks. In Instant the two Keep-specific finished transitions are bypassed; other terminal transitions are unchanged.
11. Chip N matches the contiguous applied marked commands. History rows show Agent only from read-only provenance, never label/id inference.
12. Hold on chip and Agent Run Backslash show the exact child before-source; all cancel/lifecycle paths restore current pixels and release GPU resources. Canvas pointer-down is unchanged.
13. Filmstrip reuses History thumbnails/status. Missing frames say so. Hover/focus/tap/drag/keys only preview/select.
14. Live rewind is refused for active execution, nonempty redo, document/window drift, trimmed History, foreign top commands, unmarked commands, action mismatch, or unavailable checkpoint. Ordinary nonterminal rollback remains refused.
15. Explicit rewind confirmation removes only the freshly re-proven contiguous suffix under the shared gate, terminates Instant, and leaves native Redo.
16. A hand edit settles still-applied unresolved marks as kept, revokes Instant, greys the agent rewind boundary, and leaves native History available.
17. Explicit Keep writes kept once. Undo alone creates no durable row; Redo cancels pending undone; a divergent commit after exact Undo writes undone once. Timers/Stop/unmount/reload write nothing.
18. At 375 × 812, CR1's nonmodal peek keeps chip and 44 px Ask exit visible. Hold compares; drag selects; only the two-press labelled rewind path undoes.
19. No new aria-live region exists. Keyboard/focus restoration and boundary descriptions meet § 5.

### 10.2 Focused tests during the feature halves

Run serially, one command at a time:

~~~sh
npx vitest run src/lib/automation/agent/trust/agentInstantSession.test.ts
npx vitest run src/ui/automation/agentRun/run/agentInstantRestoreCoordinator.test.ts
npx vitest run src/ui/automation/agentRun/run/AgentInstantPostureControl.test.tsx
npx vitest run src/lib/library/libraryDb.test.ts src/state/libraryStore.test.ts
npx vitest run src/ui/automation/agentRun/run/agentRunRestorePointMint.test.ts
npx vitest run src/automationRuntime/agentRunDocumentWitness.test.ts
npx vitest run src/lib/automation/agent/run/agentRunLiveRewind.test.ts
npx vitest run src/lib/automation/agent/operation/agentTasteLedgerStore.test.ts
npx vitest run src/automationRuntime/agentInstantSurfacePort.test.ts
npx vitest run src/engine/Compositor.runComparison.test.ts src/lib/effect/effectComparison.test.ts
npx vitest run src/ui/automation/agentRun/run/AgentInstantHistoryChip.test.tsx
npx vitest run src/ui/panels/HistoryPanel.test.tsx
npx vitest run src/lib/automation/agent/run/agentRunKeymap.test.ts
npx vitest run src/ui/automation/agentRun/hooks/useAgentRunKeyboard.test.tsx
npx vitest run src/ui/automation/agentRun/workspace/touchConsentInvariant.test.ts
npx vitest run src/ui/automation/agentRun/AgentRunWorkspace.instant.test.tsx
~~~

Expected: every named file passes with no warning; admission tests prove both source and durability fail closed; live-rewind tests prove each refusal; the touch invariant proves no gesture executes Undo.

Before handoff, run:

~~~sh
npm run typecheck
npm run lint
npm run lint:imports
npm run docs:source-pins -- .codex/cr4-undo-is-the-consent.md
~~~

Expected: zero TypeScript errors, zero lint warnings/errors, and zero forbidden imports. docs:source-pins is an informational reader-discovery command, not a citation validator: before the orchestrator adds the README row it may report “(no matching paths)”; any dependent it does find is recorded. Do not run full Vitest/Playwright concurrently with another lane.

### 10.3 Orchestrator helper lane and e2e pins

After both halves, the orchestrator lane runs its rewritten tests and these focused browser projects serially:

~~~sh
npm run test:e2e:agent-run -- tests/e2e/agent-run.browser.spec.ts tests/e2e/agent-run.instant-local.browser.spec.ts tests/e2e/touch-agent-run.browser.spec.ts
npm run test:e2e:agent-run:agentic -- tests/e2e/agent-run.agentic.browser.spec.ts
npm run test:e2e:agent-run:shipped -- tests/e2e/agent-run.shipped.browser.spec.ts
~~~

Expected:

- provider helper always performs Prepare plus the current consent checkbox;
- Instant helper explicitly selects local-planner and Instant, waits for durable admission, sees neither provider Prepare nor checkbox, and observes a witnessed History command;
- refusal-at-five produces no edit;
- chip hold/release compares and restores;
- drag release performs no Undo;
- explicit confirmed rewind works and exposes Redo;
- provider/agentic/shipped privacy and sharing assertions remain unchanged.

The lane also runs the 85 source pins it changed in bounded groups, not a full suite beside other work.

### 10.4 Bundle proof and one serial integration gate

At a quiet integration checkout, measure the baseline commit and final commit using the repository's bundle-audit workflow:

~~~sh
npm run build
npx vite-node scripts/check-bundle-budget.ts
~~~

Record exact entry, boot, install-precache, Agent on-demand, non-Agent on-demand, and changed root gzip bytes for both commits. Stop on any fence failure, boot-reachable Agent import, or >2 kB root delta without the owner's explicit decision. Do not raise budgets.

Then the orchestrator runs exactly one serial closure:

~~~sh
npm run verify
npx vitest run --no-file-parallelism
npm run test:e2e:agent-run
~~~

Only after all three pass on the same rebased tree may CR4 be called complete. Hosted/agentic/shipped focused projects remain required where their pin files changed; a localhost or Chromium infrastructure refusal is reported as infrastructure, never converted into a green browser claim.

## 11. Verification — the mutation script

The most load-bearing new guard is admitsAgentInstantWindowV1 in src/lib/automation/agent/trust/agentInstantSession.ts. It is layered: **local-source/no-transport** and **durable-current restore proof** must each independently fail closed. The implementation must keep the predicate text directly testable, and agentInstantSession.test.ts must include named cases:

- “refuses Gemini even with a minted restore”
- “refuses a refused restore even for exact local-planner”

After implementation, run this mutation script from the repository root. It backs up exactly two files, records SHA-256, mutates one arm at a time, requires the focused test to go red, and restores/verifies the original bytes:

~~~sh
set -eu
CR4_MUTATION_DIR="$(mktemp -d)"
CR4_SOURCE="src/lib/automation/agent/trust/agentInstantSession.ts"
CR4_TEST="src/lib/automation/agent/trust/agentInstantSession.test.ts"

cp -- "$CR4_SOURCE" "$CR4_MUTATION_DIR/agentInstantSession.ts"
cp -- "$CR4_TEST" "$CR4_MUTATION_DIR/agentInstantSession.test.ts"
shasum -a 256 "$CR4_SOURCE" "$CR4_TEST" > "$CR4_MUTATION_DIR/before.sha256"

restore_cr4_mutation_files() {
  cp -- "$CR4_MUTATION_DIR/agentInstantSession.ts" "$CR4_SOURCE"
  cp -- "$CR4_MUTATION_DIR/agentInstantSession.test.ts" "$CR4_TEST"
}
trap restore_cr4_mutation_files EXIT

# Arm 1: invert the exact local-source comparison so Gemini can pass that arm.
grep -F "input.runSource === 'local-planner'" "$CR4_SOURCE" >/dev/null
perl -0pi -e "s/input\.runSource === 'local-planner'/input.runSource !== 'local-planner'/" "$CR4_SOURCE"
if npx vitest run "$CR4_TEST"; then
  echo "FAIL: source-boundary mutant stayed green" >&2
  exit 1
fi
restore_cr4_mutation_files

# Arm 2: invert the durable proof comparison so a refused restore can pass that arm.
grep -F "input.restoreProof.status === 'minted'" "$CR4_SOURCE" >/dev/null
perl -0pi -e "s/input\.restoreProof\.status === 'minted'/input.restoreProof.status !== 'minted'/" "$CR4_SOURCE"
if npx vitest run "$CR4_TEST"; then
  echo "FAIL: restore-boundary mutant stayed green" >&2
  exit 1
fi

restore_cr4_mutation_files
shasum -a 256 "$CR4_SOURCE" "$CR4_TEST" > "$CR4_MUTATION_DIR/after.sha256"
cmp "$CR4_MUTATION_DIR/before.sha256" "$CR4_MUTATION_DIR/after.sha256"
npx vitest run "$CR4_TEST"
~~~

The implementation may adjust the two literal substitutions only if the final report includes the updated script and both red results. A no-op substitution is a failure. The final clean focused run must pass.

Two secondary falsification checks are required in the report even though they are not the primary script:

1. Temporarily remove redo-not-empty from the live-rewind planner; the named live-rewind refusal test must go red.
2. Temporarily wire filmstrip pointerup directly to execute rewind; touchConsentInvariant.test.ts must go red.

Restore both by their pre-mutation SHA-256 before any other verification.

## 12. Risks / known failure modes

1. **Byte-contract contradiction.** The required History label touches an installed module, so literal precache byte identity and the complete visible request cannot both hold. Owner choice is required before that part lands.
2. **Restore race/slot pressure.** One saved version per four-edit child can exhaust five slots quickly. That is an intentional safe stop, not a reason to evict or reuse stale recovery.
3. **Captured orphan.** Capacity can change after GPU capture but before the atomic write. A refused tile must remain unreferenced and be reclaimed by existing integrity cleanup; do not delete another writer's tile.
4. **Stale authority after async work.** Source, document, plan, policy, or generation can change during capture. Every await needs epoch/fence revalidation.
5. **In-flight Ask exit.** Revoking mid-command must stop future dispatch without interrupting a native command between mutation and witness publication.
6. **History coalescing.** A coalesced command can obscure one-agent-edit-per-row. Instant must use command classes/paths that already publish one witnessed command or refuse/coalescing-disable narrowly; it must not fabricate rows.
7. **History retention.** Trimmed or foreign command suffixes make live rewind unavailable. Copy must say native History/Library recovery truthfully.
8. **Redo makes “undone” provisional.** Immediate durable attribution can become false. The pending transition requires owner confirmation because the lane brief's phrase “observed undo” is less precise.
9. **Cross-tab taste lost update.** The existing localStorage read-modify-write is unsafe for concurrent first production use. A lock/refusal path is required; do not silently best-effort.
10. **GPU lifetime/context loss.** A dedicated comparison texture can leak or display the wrong document if every invalidation path is not centralized and tested.
11. **Backslash conflict.** Global effects compare and Agent Run checkpoint compare share a key. Focus routing must choose exactly one owner and release on blur.
12. **Touch gesture collision.** Long-press and horizontal scrub can collide with browser scrolling or tools. Pointer capture, thresholds, cancel handling, and explicit non-execution are load-bearing.
13. **CR1 dependency drift.** A modal/inert phone sheet cannot support live canvas comparison. CR4 phone behavior blocks until the landed CR1 contract is truly nonmodal.
14. **CR3 file collision.** Both lanes may extend comparison state. Serial rebase and one owner at a time are required.
15. **CR9 Library collision.** The new capacity-safe primitive is useful to CR9, but CR9 must not replace it with raw evicting push.
16. **Test migration can erase provider guarantees.** Splitting helpers by intent is mandatory; a default-sensitive shared helper would hide regressions.
17. **Large-workspace temptation.** Editing all 13 finished transitions or folding logic into AgentRunWorkspace would widen semantics and violate ADR 0068.
18. **Restore-language confusion.** Library “reopen” and native Undo are different recovery paths. Copy/tests must never promise same-tab restoration.

## 13. Report

Each implementation half reports:

- outcome and commit SHA;
- exact files changed, grouped by its ownership list;
- source deviations added to this spec;
- focused commands run and pass/fail counts;
- mutation arm(s), red test name, pre/post SHA-256, and restored green result;
- exact bundle baseline/after bytes for its affected roots, or a clear statement that integration owns the final measurement;
- manual desktop, 375 × 812, keyboard, screen-reader, comparison-release, History/Redo, and context-loss checks performed;
- remaining blockers/owner calls, without claiming the later helper or integration gate is green.

The orchestrator's closing report additionally includes the 14 e2e/85 source pin disposition, provider-byte behavior proof, ADR number/commit, final serial-gate evidence, and any browser infrastructure limitation.

### README row

| [`cr4-undo-is-the-consent.md`](cr4-undo-is-the-consent.md) | Undo Is the Consent |

### PLAN.md paragraph template

Under this heading:

~~~markdown
## Canvas Reply — cr4-undo-is-the-consent · Undo Is the Consent
~~~

Paste 3–6 sentences in this shape:

> <Status marker> CR4 landed in <commit(s)> after CR1: a session-only, exact-local-planner Instant posture now waits for a capacity-safe Library restore point before each four-edit child window, while provider and Ask consent remain unchanged. <Measured result> witnessed native edits surface through the History-backed “N agent edits · undoable · hold to compare” chip, with an always-visible Ask exit and explicit-confirmation live rewind. The implementation recorded <deviations/none>, and the ADR <number/title> was minted at <commit>. Focused tests <result>, bundle deltas were <numbers/decision>, and the serial verify/Vitest/Playwright gate <result or honest infrastructure limitation>. Follow-ons remain <items/none>.

## 14. Open questions for the owner

1. **Mint ADR 0070?** Confirm the draft and number (assuming CR3 takes 0069) before either implementation half gains reachable authority.
2. **Persisted Ask interpretation.** May an explicit Run Instantly gesture temporarily narrow a stored Ask policy for that exact child, leaving the stored value untouched, or must stored Ask hide/disable Instant until changed elsewhere? Persisted Block remains absolute either way.
3. **Installed-byte conflict.** Approve a measured, minimal installed delta for the agent-agnostic History badge/port if all hard fences remain green, or enforce literal byte identity and defer/refuse History row labels?
4. **Undone settlement.** Approve the safer pending-undone → Redo-cancel/divergent-commit-durable state machine, or require durable undone immediately on observed Undo despite the possibility of Redo making the record false?
5. **Taste-store serialization.** Is a fail-closed Web Lock adapter acceptable for the first production caller, or should ledger persistence move to a dedicated IndexedDB transaction in a separately scoped data lane?
