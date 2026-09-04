# cr4-undo-is-the-consent — Undo Is the Consent

On a keyless, device-local run, GIMPshop Web may replace repeated preview approval with a restore-backed, session-only Instant posture: save a durable Library restore point before the first unseen edit, keep every edit as one witnessed native History command, show the accumulating edits beside History, and let the operator compare or deliberately rewind them at any moment. Undo is therefore not a missing decision; it is the visible, bounded, revocable form of the decision. Provider seats, regional/destructive authority, and persistent trust remain exactly as strict as they are today.

## Binding lane rules

These rules bind the implementation lanes that inherit this spec.

1. **READ FIRST, in order:** AGENTS.md in full, especially Directory layout, Session hygiene, and Guardrails; PLAN.md § Open work; docs/agents/spec-authoring.md in full; .codex/north-star-canvas-reply.md in full; this spec in full; the orchestrator-minted ADR described in § 2; then the post-merge .codex/cr1-canvas-reply.md and every source file named in the owned half. The implementation must use the landed CR1 canvas-preview, phone-peek, and assistive-technology contracts; it must not recreate them.
2. **Do not edit PLAN.md or .codex/README.md.** The orchestrator owns both status surfaces. Do not edit an existing ADR in place; the orchestrator must mint the new ADR from § 2 before product code lands.
3. **Ownership is absolute.** Half A owns the posture, restore admission, rolling child-run lifecycle, and workspace integration paths listed in § 8. Half B owns the run-history frame group registered with CR1's chip host, the History projection, comparison checkpoint, command provenance, ledger transition, and live-rewind paths listed there. One writer owns each half. Neither half may opportunistically edit a path assigned to the other, to CR1, or to the later e2e-helper lane.
4. **Spec then falsify.** Re-read every path and line range relied on here against the rebased tree before changing code. If source disagrees, add this exact form to this file before proceeding:

   > **DEVIATION (implementation, YYYY-MM-DD): Assumed <…>. The rebased source at <file:line> instead <…>. The implementation therefore <…>.**

   A false premise is not permission to force the planned design.
5. **Merge order is binding**, and it is the orchestrator's train (north-star § 11 item 10), not a CR4-local preference: `cr1 → cr2 → cr3a → cr3b → **cr4 Half B** → **cr4 Half A** → RENAME LANE → cr6 → cr7 → cr5a → cr8a/8b/8c → cr9`. Rebase both halves on verified post-CR1, post-CR3 main. **Half B lands before Half A** — its agent-agnostic comparison/provenance/rewind substrate exists before Half A wires Instant to it — but stage the halves as one integration train so a dormant authority surface does not ship by itself. The orchestrator-owned RENAME / pin-rewrite lane follows both halves; every lane before it calls `prepareAndRunAgentGoal`, every lane after it the renamed helper. CR8 follows CR4. CR4 owns `effectComparison.ts`, `Compositor.ts` and `pushProjectDocumentVersionIfCapacityV1`; CR3 owns `agentTasteLedgerStore.ts` and lands there first; CR9 later adds only a target-explicit caller arm to the version primitive (§ 8).
6. **Preserve unrelated work and pins.** Do not reformat large files, move source, change an existing chunk root, raise a byte fence, weaken a source pin, or use git add -A. Additive forks and narrow calls from the large workspace/canvas files are the default under ADR 0068.
7. **Refuse rather than widen.** If Instant cannot prove the exact local source, an awaited restore point, an exact command witness, a quiescent live-rewind suffix, or the CR1 phone/AT substrate, it stays in Ask-before-each-edit. Do not turn a refusal into a warning.
8. **Verification is serial and proportional.** During implementation run the focused tests in § 10 only. The orchestrator alone runs the serial full gate and Playwright sweep after the e2e-helper lane. Record measured bundle deltas; a root over 2 kB gzip stops for owner review under docs/agents/bundle-audit.md:89-92.

## 1. Evidence

> **REVISION (review, 2026-09-03): Every .codex/north-star-canvas-reply.md line number in this spec is pinned to the 2026-09-03 amended revision, not to this lane's parent commit. Four pointers drifted when § 4.9 and § 5 grew and have been re-pinned: the AX33 ban :136-138 → :147, the cr4 lane row :167 → :189, the AT/live-region bullet :181-185 → :203-208, and the corrected bundle rule → § 4.9 at :127-142. Pointers at or below :126 (:71-74, :94, :99, :100-101, :109-113, :114-115, :118-120) still resolve and are unchanged.**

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

Current pins include src/ui/automation/agentRun/run/AgentRunIntakeRegion.test.tsx, src/ui/automation/agentRun/AgentRunWorkspace.segmentConsent.test.tsx, src/ui/automation/agentRun/AgentRunWorkspace.localPlanner.test.tsx, src/ui/automation/agentRun/AgentRunWorkspace.hostedSource.test.tsx, src/ui/automation/agentRun/run/AgentRunStreamRegion.membership.test.ts, src/ui/automation/agentRun/workspace/copy.checkpoint.policy.test.ts, and src/ui/automation/agentRun/workspace/touchConsentInvariant.test.ts. **These are exactly the files § 10.2's regression group runs at the end of each half** — Half A edits the four components and copy module they pin, so a green CR4-only focused list proves nothing about them. § 1.14 inventories the broader rewrite surface.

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

The workspace primary controls derive their labels at src/ui/automation/agentRun/AgentRunWorkspace.tsx:6415-6437. Explicit Keep re-proves the held eligibility fence at :6614-6634 — tool map, unused flag, visual evidence, exact document object, revision, publication generation, top-command identity, and no controller/execution owner — and refuses through CHECKPOINT_STATUS_COPY['keep-result-ineligible'] before settling. There are 13 calls to setStage('finished') in the current workspace, but only the two Keep branches at :6641 and :6684 belong to this change.

> **REVISION (review, 2026-09-03): The earlier sentence said Keep "verifies and publishes the held commit witness at :6614-6634". Nothing is published in that range; the commit witness is published earlier at the mutation boundary (:2919-2986, cited correctly in § 1.7). The claim is now split: :6614-6634 re-proves an eligibility fence, :2919-2986 publishes.** Half A removes those two transitions only for an eligible Instant parent session. The other 11 terminal transitions retain their meanings.

Keep remains an explicit settlement event: it durably records kept for unresolved agent edits, closes the current child window, and then attempts the next restore-backed window. Ask mode keeps its present finish behavior. Stop, refusal, document change, policy Block, provider/source change, and live rewind still terminate.

### 1.7 Native History has identity but no trustworthy agent-origin mark

Every mutation must remain one native undo command with a mutation checkpoint and commit witness (.codex/north-star-canvas-reply.md:114-115). The workspace currently records checkpoint and mutation/journal evidence at src/ui/automation/agentRun/AgentRunWorkspace.tsx:2919-2986. History commands contain label/undo/redo/coalescing metadata but no origin field (src/state/history.ts:1-21,238-265); native undo/redo operate on the actual command objects (same file:274-319). Editor publication occurs through src/state/editorStore.ts:565-569,5480-5491.

agentRunHistoryCommandId can mint a local opaque agent-history-N id for **any** Command object on read (src/automationRuntime/agentRunDocumentWitness.ts:25-42). HistoryPanel currently renders all rows alike from the undo/redo stacks (src/ui/panels/HistoryPanel.tsx:99-121,570-593,969-1077).

> **DEVIATION (planning, 2026-09-03): The north star treats witness-minted agent-history-N ids as a way to recognize agent rows (.codex/north-star-canvas-reply.md:99). The helper mints that spelling for any Command passed to it and exposes no read-only origin test (agentRunDocumentWitness.ts:25-42). CR4 adds an explicit session-local mark at the successful commit-witness boundary and a read-only lookup that never mints; History labels only commands carrying that mark.**

The mark stores closed provenance: parent session id, child run id, window index, action id, checkpoint index, operation class, and commit witness digest. It holds the Command in a WeakMap and does not serialize labels, document names, provider content, or authority. A read from History cannot manufacture provenance.

### 1.8 History thumbnails are useful previews, not exact rollback state

History visuals are bounded to 112 px and 32 MiB (src/lib/history/historyVisuals.ts:1-8). The cache records ready/pending/missing status and opportunistically captures the current visual after commands (same file:24-27,62-83,114-149); its identity key is not an image-state proof (same file:211-224). CanvasView can capture only the exact current document state for a requested History entry and coalesces requests (src/ui/canvas/CanvasView.tsx:4225-4287). HistoryPanel already requests/opens scrub previews and renders a missing placeholder (src/ui/panels/HistoryPanel.tsx:228-267,1080-1100).

The run-history frame group therefore filters the existing native History rows and reuses historyScrubPreview plus retained thumbnails. A missing thumbnail renders “Preview unavailable for this edit.” It never substitutes a neighboring frame, reconstructs state, or becomes rewind proof. Exact rewind is separately proven from command objects, commit witnesses, revisions, and action ids.

The raw proposals included “Filmstrip Rehearsal,” but the critic corrected the premise: AX29 ships one composite, not N ghost frames (/private/tmp/claude-501/-Users-josenunez-Projects-Photo-Editor/69e1b48e-f82e-4252-accf-255cdbf16fcb/scratchpad/magic/fleet-critic.md:45-47; .codex/north-star-canvas-reply.md:94).

> **DEVIATION (planning, 2026-09-03): Raw proposal material suggested deriving the run-history frames from AX29 ghost rehearsal. Source and the corrected north star prove only one isolated composite, while native History already owns bounded thumbnails. CR4 uses History's cache and does not add N-frame ghost capture or a second frame store.**

### 1.9 Comparison needs a distinct run-checkpoint before-source

The compositor currently owns a single effects-comparison snapshot: render invalidates/releases it at src/engine/Compositor.ts:876-885; renderComparison draws an effect-bypassed comparison at :887-929; lifecycle cleanup is at :1218-1240; and the texture is RGBA8 at :2981-3014. CanvasView routes the shipped comparison mode into that path at src/ui/canvas/CanvasView.tsx:2135-2143. Backslash is already “hold to peek before effects” in src/lib/shell/keymap.ts:761-772, with release/blur cleanup at :846-874, but the global keymap yields while an automation surface owns focus at :370-382.

Half B extends the agent-agnostic comparison seam with a closed before-source union: effects-bypassed or run-checkpoint(handle). A run checkpoint is a separate, persistent RGBA8 compositor resource captured immediately after the child's restore admission and before its first Instant mutation. It is not the existing effects snapshot and is never captured on canvas pointer-down. Its opaque handle binds document object/id, revision, publication generation, window id, canvas dimensions, viewport/DPR, and GL-context generation. Any mismatch refuses the peek.

The hold on CR1's host trigger and the Agent Run Backslash binding select the run checkpoint; Backslash outside Agent Run retains effect comparison. Pointer cancel, keyup, blur, visibility loss, document/source/resize/context change, exit to Ask, Keep boundary, or rewind clears the comparison immediately.

### 1.10 Shipped rewind is terminal-only, and touch cannot execute it by drag

The rollback planner explicitly limits ordinary rewind to finished or stopped stages (src/lib/automation/agent/run/agentRunRollback.ts:177-191). The workspace already presents and executes terminal rewind at src/ui/automation/agentRun/AgentRunWorkspace.tsx:7836-8120. Two of its guarantees are shipped precedent CR4 reuses rather than invents: executeRunRewind refuses on a live controller or execution owner at :8017-8021 with the exact code execution-owner-active, and it re-plans against the live store at press time and refuses on plan divergence at :8022-8054, so "the rendered plan is display state, never execution authority" already holds.

The gaps that make it insufficient proof for a live run are the remaining three: the per-step loop at :8057-8070 checks only undo-stack depth and document id, never command-object or action-id identity; the planner has no redo reference at all (grep -n redo src/lib/automation/agent/run/agentRunRollback.ts returns no match), so an empty redo stack is never proven; and the shared automation execution gate is not re-entered before each native undo.

> **REVISION (review, 2026-09-03): The earlier text listed "a quiescent execution owner" as a fourth shipped gap. AgentRunWorkspace.tsx:8017-8021 already establishes exactly that and returns the same execution-owner-active code § 3.10 lists. The evidence now credits :8017-8021 and :8022-8054 as precedent and keeps only the three real gaps; the design conclusion (a module-private live proof) is unchanged.**

Half B adds a distinct, module-private live Instant proof. It does not remove run-not-terminal from the ordinary planner. Live rewind is available only while the parent Instant session is paused/quiescent, no request/controller/proposal/mutation owner is active, the exact child/document/window fence still matches, redo is empty, and the top of History is the exact contiguous suffix of marked commands and witnessed action ids being removed. Execution re-plans under the shared automation execution gate before every native undo. A successful live rewind hard-terminates Instant; Redo remains native History, and another Instant session requires another restore point.

The north-star lane row says “filmstrip drag-to-rewind” (.codex/north-star-canvas-reply.md:189), but its hard constraint also imports AX33's ban on ambient gestures resolving consent or destructive classes (:147). AX33 makes the touch rule concrete: no swipe, drag, or long press may resolve Undo; only an explicit labelled button with confirmation may do so (.codex/ax33-touch-review.md:305-325; src/ui/automation/agentRun/workspace/touchConsentInvariant.test.ts:1-22,128-185).

> **DEVIATION (planning, 2026-09-03): A drag-release that executes rewind conflicts with AX33 and the north star's own § 4.12. CR4 makes drag/arrow interaction — and the frame group's own `onCommit` — preview and select a target only. Rewind occurs only from the explicit “Rewind to This Point…” control and a second explicit confirmation. Hold-to-compare remains on the chip, never on the canvas.**

### 1.11 Phone and live-region assumptions need CR1

The current responsive threshold is encoded in src/lib/shell/agentWorkspaceLayout.ts:33-56. At phone size the workspace is presently a modal sheet: AppShell makes the editor region inert and manages the modal/backdrop at src/ui/layout/AppShell.tsx:195-215,441-452,634-637,734-740, while AgentWorkspaceShell sets dialog semantics at src/ui/automation/agentRun/workspace/AgentWorkspaceShell.tsx:740-755. The current 375 × 812 contract is pinned at tests/e2e/touch-agent-run.browser.spec.ts:20-32,368-413.

CanvasView exposes five persistent live regions in the current source — guide, before/after comparison, look preview, effect solo, history scrub (src/ui/canvas/CanvasView.tsx:7016-7037). The north star says five as well (.codex/north-star-canvas-reply.md:203-208). There is no disagreement to record: CR4 consumes those five and adds none (§ 5.8).

> **DEVIATION (planning, 2026-09-03): The north star assumes CR1 supplies a nonmodal phone “peek” state. Baseline source still has a modal/inert sheet (AppShell.tsx:195-215,441-452,634-637,734-740; AgentWorkspaceShell.tsx:740-755). CR4 does not weaken modal semantics itself. It rebases after CR1 and refuses phone hold/frame-group activation unless CR1's landed nonmodal peek and routing contract is present.**

> **REVISION (review, 2026-09-03): The live-region half of the original deviation was wrong twice over — it pinned :181-185 (the § 6 lane-map header) and it recorded a four-versus-five disagreement the north star had already corrected to five at :203-208, matching source. That half is deleted; only the phone-modality half survives, which source still confirms.**

### 1.12 Taste storage has no production caller and is not concurrency-safe enough

The AX27 ledger supports kept/undone class outcomes and intentionally stores no free text (src/lib/automation/agent/operation/agentTasteLedger.ts:1-17,48-67,185-194). The durable adapter performs a localStorage read-modify-write at src/lib/automation/agent/operation/agentTasteLedgerStore.ts:179-214. A fresh repository search finds recordAgentTasteVerdictDurablyV1 only at its definition, with no production caller.

CR4 adds its first production caller only behind exact marked-command observation. Explicit Keep writes kept immediately. The next unrelated same-document commit first settles every still-applied unresolved mark as kept, then revokes Instant. An observed native undo of the exact marked command creates a session-only pending-undone transition; Redo cancels it. Only a later divergent command that retires that redo branch makes undone durable. Timers, unmount, Stop, pagehide, and abandonment write nothing.

This extra pending state is necessary because an “observed undo” is not yet a stable preference while native Redo can restore the edit. Durable writes must serialize under the existing device-local Web Lock convention, re-read inside the lock, merge once, and refuse without writing if serialization is unavailable. The implementation must not silently accept cross-tab lost updates.

### 1.13 Measured byte and test baseline

The repository's bundle audit assigns existing roots by static dependency graph and says a lane whose exact root grows by more than 2 kB gzip stops for owner review (docs/agents/bundle-audit.md:77-119, especially :89-92). Baseline chunk routing maps the agentRun UI family into agent-lazy/agent-run roots (vite.config.ts:210-315,542-546; scripts/chunk-policy.ts:28-54,103-123). HistoryPanel is statically mounted through PanelDock (src/ui/layout/PanelDock.tsx:55-57,461-465,809-810), so changing its rendering necessarily changes installed bytes.

A planning-time baseline on 2026-09-03 measured the table below. **Unverified — taken under contended I/O while nine planning lanes ran, not an authorized measurement.** It is dated evidence of rough shape only. No § 6 headroom claim, and no owner-facing number anywhere in this spec, may stand on it: § 10.4's quiet-checkout re-measurement is a precondition for every headroom statement CR4 makes.

| Budget group | Baseline gzip (unverified) | Fence | Headroom (unverified) |
|---|---:|---:|---:|
| entry | 296.62 kB | 340 kB | 43.38 kB |
| boot | 522.65 kB | 524 kB | 1.35 kB |
| install precache | 1124.82 kB | 1126 kB | 1.18 kB |
| Agent on-demand | 332.98 kB | 355 kB | 22.02 kB |
| non-Agent on-demand | 214.87 kB | 220 kB | 5.13 kB |

These are planning measurements, not permission to consume headroom. The current fences are defined in scripts/check-bundle-budget.ts:126,240,284,334,343. Half A is estimated at 2.0–3.5 kB gzip in agent-lazy; Half B at 2.5–4.5 kB in agent-lazy plus a small installed delta for a generic History marker hook. Exact before/after evidence decides.

**Planning-process note:** a delegated bundle reader mistakenly ran npm run build while establishing this baseline, despite this planning lane's prohibition on heavy suites. The command completed and git status showed no tracked change beyond this spec. The numbers are retained as dated evidence, but they are not represented as an authorized integration gate and must be re-measured on the integrated tree.

> **REVISION (review, 2026-09-03): The earlier DEVIATION here claimed the north star "requires boot/entry/precache to remain byte-identical" and concluded "there is no honest implementation satisfying both literals", then escalated the History label to a blocking owner decision. The cited lines say the opposite: north-star § 4.9 (.codex/north-star-canvas-reply.md:127-142) was amended on 2026-09-03 crediting cr1 and cr4, and already reads that literal byte identity is impossible for an eager HistoryPanel label. That deviation is deleted, not layered. The measured eager-byte rule of § 4.9 is the only byte rule CR4 obeys, and the History badge stays in scope with no owner gate.**

The measured eager-byte rule therefore governs: HistoryPanel is statically imported by PanelDock (PanelDock.tsx:55-57,461-465,809-810), so labelling agent rows necessarily changes installed bytes. Per north-star § 4.9 (:127-142) that is expected and permitted, provided **every fence stays green, the boot shape guard and precache root set are unchanged, and the eager delta is measured, stated in the report, and stays under bundle-audit § 5's 2 kB gzip escalation threshold** (docs/agents/bundle-audit.md:89-92). AGENTS.md's dormant-code rule still applies: the eager hook must be mounted and reachable in this lane, never parked for a later one. CR4 keeps all UI/data logic in the existing agent-lazy family and installs the smallest agent-agnostic hook that can carry the badge.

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

> **REVISION (review, 2026-09-03): Ownership of this inventory is now explicit, per the orchestrator's train and integration-lane decisions (north-star § 11 items 10 and 11). The pin rewrite is the orchestrator's RENAME lane and runs *after* both CR4 halves, in the position the train names: `… → cr4 Half B → cr4 Half A → RENAME LANE → cr6 → …`. Every lane merging before that point calls the old helper name; every lane after it calls the new one. Three of the 85 source files are carved out of the orchestrator's list and belong to Half B, because § 5.9 requires Half B to extend one of them and § 11's secondary check requires Half B to mutate it — work the orchestrator lane cannot do:**
>
> - **src/lib/automation/agent/run/agentRunKeymap.test.ts**
> - **src/ui/automation/agentRun/hooks/useAgentRunKeyboard.test.tsx**
> - **src/ui/automation/agentRun/workspace/touchConsentInvariant.test.ts**
>
> **Half B owns those three for additive new cases. The orchestrator lane owns the remaining 82 and may only change expectations in them. No path is dual-owned.**

### 1.15 Raw proposal synthesis and critic narrowing

The source readers and judged proposals converge on the same small visible moment: remove repeated local approval only when native History, a durable pre-edit version, and an immediate exit are all visible (/private/tmp/claude-501/-Users-josenunez-Projects-Photo-Editor/69e1b48e-f82e-4252-accf-255cdbf16fcb/scratchpad/magic/fleet-synthesis.md:53-58). This spec incorporates the judged mechanisms from “Undo Is The Answer,” “Undo Is the Consent,” “The Filmstrip Reply,” “Filmstrip Rehearsal,” “Receipt on the Pixels,” “Rewind & Retell,” “Approve, Then Approve Again, Then Keep,” and “Consent For A Photo That Never Leaves” (fleet-proposals.md:15-57,83-165,219-244,333-357,504-530).

The critic's corrections are binding here: fail closed on restore, hold on the chip, project from History, reuse rather than rebuild terminal rewind, do not claim N ghost frames, count the larger test surface, never use the evicting raw version primitive, key on local-planner rather than default, do not treat opaque ids as origin, and do not persist a standing grant (fleet-critic.md:4-18,22-24,31-65).

## 2. Authority

### 2.1 North-star § 4 constraints

| Constraint | CR4 handling |
|---|---|
| 4.1 Provider seats byte-identical in behavior | Instant is locked to local-planner plus absence of every provider transport. Existing provider copy, checkbox, counters, status, dispatch, and tests do not branch. This row is a copy/behaviour constraint only; bundle bytes are row 4.9's subject, not this one. |
| 4.2 One native undo command per mutation | Every Instant edit still passes agentMutationCheckpoint.ts and agentCommitWitness.ts; provenance is attached only after a successful witness. No grouped synthetic command and no snapshot “undo.” |
| 4.3 The model never authors a number | CR4 adds no proposal value. The four-edit window is a repository constant; rewind targets are operator-selected existing checkpoints. |
| 4.4 Restore point before autonomy | Instant admission awaits a capacity-safe changed write and revalidates the document fence before the first edit and at every child-window boundary. Refusal returns to Ask with zero edits. |
| 4.5 No durable record carries authority | Parent posture, child grants, provenance marks, checkpoint handles, and pending-undone transitions are in-memory only. Library versions and aggregate taste rows carry no execution grant. |
| 4.6 Human accepts regions; no mask egress | Instant does not admit regional/destructive/local-region operations. Existing Local Region Review, 50% cap, one-use tokens, and no-mask-egress rule remain. |
| 4.7 Critics advise only | Frame thumbnails and later critic captions do not keep, undo, or move the selection. Only explicit controls do. |
| 4.8 No browser speech | No speech input is added. |
| 4.9 Bundle gates | All Agent UI belongs in the existing agent-lazy family. Canvas/History seams are agent-agnostic and carry no `Agent*` identifier (§ 3.9). No new root is requested. The measured eager-byte rule at north-star :127-142 is the only byte rule: fences stay green, the boot shape guard and precache root set are unchanged, and the eager delta from the HistoryPanel badge and the generic ports is measured, stated, and under bundle-audit § 5's 2 kB gzip threshold. No owner gate. |
| 4.10 ADR 0068 | Changes to AgentRunWorkspace, CanvasView, Compositor, and HistoryPanel are small calls/slots; new behavior lives in focused modules. |
| 4.11 Consent doctrine | The ordinary decision is narrowed to exact keyless source/plan/classes, counted to four unresolved edits per child, and revocable at all times. It is not deleted. |
| 4.12 AX33 touch rule | Hold only compares; drag only scrubs/selects. A labelled button plus explicit confirmation executes rewind. |

### 2.2 North-star § 5 renegotiations

Four rows apply:

1. **ADR 0023 + 0061:** the explicit Run Instantly gesture replaces preview-generation consent only for the no-egress local-planner child after restore admission. Provider and Ask paths are unchanged.
2. **ADR 0010 + 0013 + 0014:** an ephemeral Instant proof admits only the five existing plan-scoped operation classes and closed inspect reads. Persisted Block still refuses; persisted policy never expands.
3. **ADR 0020 + 0025:** a parent Instant session may sequence fresh four-mutation child runs. Each child keeps the existing budget and receipt; wire ceilings remain caps. Keep settles a window rather than necessarily ending the parent conversation.
4. **AX27 § 1D.3:** applies, kept at its existing bound. CR4 is the first production writer of the durable taste ledger (§ 1.12), so the row cannot be waved off. CR4 activates only the shipped kept/undone class rows: it sets no starting position, selects no commit, orders nothing, hides nothing, and writes no free text about a person. Per-mille and pairwise rows belong to CR3 and CR5.

> **REVISION (review, 2026-09-03): The earlier text said "exactly three rows apply" and listed the taste-starting-position row among those that "do not apply", while § 3.11 makes CR4 the first production caller of recordAgentTasteVerdictDurablyV1 and the north-star cr4 lane row (:189) names "ledger writes only on explicit Keep / next unrelated commit / observed undo" as in scope. The AX27 row now appears as row 4 at its existing bound. CR4 drafts no AX27 amendment of its own: the orchestrator mints **one consolidated AX27 § 1D.3 amendment** covering CR3's per-mille starting position, CR4's kept/undone verdicts and CR5's pairwise counter, and naming both storage keys `gimpshop:agentTasteLedger` and `gimpshop:agentFanTaste:v1` (north-star § 11 item 9). CR4 cites it; it does not write it.**

The gesture-authorship, regional-selection and canary/batch rows do not apply. CR4 neither authors a numeric edit value nor changes command parity.

### ADR draft

The orchestrator must mint the following as **ADR 0070 — Keyless Instant Sessions With Restore-Backed Review Windows**. The number is confirmed by the north-star schedule (§ 5) and by north-star § 11 item 9: CR3 owns 0069, CR4 owns 0070, and the mint order is ADR 0069 (cr3) → **ADR 0070 (cr4)** → the nine existing-ADR amendments below → 0071 (cr5). CR4 drafts no AX27 § 1D.3 amendment; that one is consolidated and orchestrator-owned (§ 2.2).

> **REVISION (review, 2026-09-03): Number and ordering confirmed against north-star § 11 item 9 rather than left conditional. The nine existing-ADR amendments in this draft — 0010, 0013, 0014, 0020, 0025, 0023, 0061, 0065, 0066 — are exactly the nine that item 9 schedules after ADR 0070.**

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
7. **Narrow — persisted policy.** Persisted Block always wins. No durable setting, trust profile, graduation row, run history, Library version, or taste record carries Instant authority. **A persisted `ask` on any of the five admissible classes makes Instant unavailable for that plan; admission refuses with `persisted-ask-not-overridable`.** The Instant gesture never rewrites, shadows, suspends or creates a policy row, and there is no interpretation under which it narrows a stored `ask`.

> **REVISION (review, 2026-09-03): The earlier clause said a persisted Ask "may be temporarily narrowed by the explicit Instant gesture only if the owner approves that interpretation". That is an ADR-0014-breaking bend that north-star § 5's ADR 0010 + 0013 + 0014 row does not renegotiate — the row loosens only the per-mutation pause and guarantees persisted policy never expands (north-star:154-155). ADR 0014 makes the prohibition structural, not stylistic: `ask` "always reaches an exact human review before it executes, even when an ADR 0010 session grant would otherwise have deferred it", and "there is no value, and no code path reading the policy, that can produce less", because the evaluator's return type `'no-policy-opinion' | 'policy-forces-review' | 'policy-blocked' | 'policy-unreadable-forces-review'` has no member meaning "defer" (docs/adr/0014-tighten-only-agent-policy.md:30-58). Implementing the bend would require widening `AgentOperationPolicyEvaluationV1`. A Decision clause conditioned on "only if the owner approves that interpretation" also decides nothing, which made the ADR unmintable as drafted. Per north-star § 11 item 9 the clause is now unconditional. The safe branch was already present as the refusal code `persisted-ask-not-overridable` in § 3.1; it is now the only branch. § 14 keeps the topic only as a request for a separate future ADR.**
8. **Count — settlement.** Explicit Keep records kept for the exact unresolved witnessed commands and settles the current child; in Instant it need not finish the parent session. The next unrelated same-document commit settles still-applied unresolved commands as kept and revokes Instant. Abandonment and timers record nothing.
9. **Narrow — observed undo.** Undone may be attributed only after native History undoes the exact marked agent Command. While native Redo can restore it, the outcome is pending and non-durable; Redo cancels it. A later divergent command that retires that redo branch may make it durable. Taste rows contain aggregate closed classes only and never authority, names, prompts, free text, or command ids.
10. **Narrow — live rewind proof.** Ordinary run rollback remains terminal-only. A distinct opaque Instant-live proof may rewind a selected contiguous suffix only while execution is quiescent, redo is empty, the exact document/window fence matches, every top History Command carries commit-witness provenance for that child, and a shared execution gate re-proves the plan. A successful rewind terminates Instant and preserves native Redo. Any foreign or hand command greys checkpoints beyond that boundary and refuses agent rewind; native History remains available.
11. **Revoke — gesture semantics.** Press-and-hold on the visible chip may compare; frame drag, hover, focus, arrow keys, and frame selection may preview or select a target. None executes Undo. Rewind requires the labelled “Rewind to This Point…” control and a second explicit confirmation, satisfying AX33 and ADR 0066.

#### Amendments

**ADR 0010 — session operation allowlists.** Narrow its per-operation pause only for an admitted Instant child to the same five closed classes later established by ADR 0021. Count the exception to four unresolved mutations and one exact plan/child/document fence. Revoke it through decision 6. Do not modify or extend the ordinary 30-minute allowlist record.

**ADR 0013 — Agent Plan Mode.** Narrow the requirement to pause before each admissible local step only when the operator has explicitly chosen Instant for the accepted plan and durable admission has succeeded. Count authorization by exact child run, plan digest, action id, operation class, and remaining window slot. Revoke on any mismatch, refusal, foreign change, or exit; plan edits require a new admission.

**ADR 0014 — tighten-only agent policy.** Persisted Block remains a permanent tightening. **A persisted `ask` also remains absolute for Instant: it makes Instant unavailable for that plan and admission refuses with `persisted-ask-not-overridable`.** The Instant gesture creates no policy row, shadows none, and cannot survive the session; the evaluator's four-member return type is unchanged and gains no "defer" member. An unreadable policy fails closed. This amendment adds no loosening to ADR 0014 — it only records that a session posture cannot reach past a stored `ask`.

**ADR 0020 and ADR 0025 — mutation economics and authority budgets.** Keep maxMutations = 4 for every run. Permit a parent Instant session to start another fresh child only after settling the previous child and completing another durable restore/checkpoint admission. Count every child independently in its journal/receipt; wire and cost ceilings do not roll over. Revoke at the fifth unresolved mutation until a new child is admitted.

**ADR 0023 and ADR 0061 — standing and segment-scoped preview consent.** Narrow preview-generation consent on the no-egress local-planner seat to the explicit Run Instantly gesture plus the exact restore/document/plan proof. Count it to one child window and at most four mutations. Revoke it on any fresh visual-preview requirement, document/source/policy drift, or window boundary. Provider, hosted-proxy, BYO-key, companion, and Ask paths retain the checkbox and current sentence byte-for-byte.

**ADR 0065 and ADR 0066 — durable trust and consent doctrine.** Record that Instant is a non-durable, non-graduating posture. Its decision is narrowed, counted, and continuously revocable; no ambient gesture resolves reversal; and any disclosed loss of agent rewind caused by a hand edit is accepted by that hand edit while native History remains.

#### Consequences

- Keyless work can continue across short, visible windows without pretending one protocol run has more authority than it does.
- Library capacity becomes a hard admission constraint. An operator with five versions uses Ask until they free a slot.
- A restore point provides durable recovery by reopening a version, while native History provides immediate undo/redo in the live tab; UI copy must not conflate them.
- Live agent rewind becomes stricter than terminal rewind, not a removal of its fence.
- The installed History label changes eager bytes. That is expected under the measured eager-byte rule: fences stay green, the boot shape guard and precache root set are unchanged, and the delta is reported under the 2 kB gzip threshold. Authority never justifies a byte-fence change.
- A stored `ask` on any admissible class simply removes Instant from that plan. Reaching past it would need a separate ADR widening the policy evaluator's return type, which this ADR does not do.

#### Rejected alternatives

- Persist Instant or derive it from a trust profile: rejected because a durable record would carry authority.
- Let the Instant gesture temporarily narrow a persisted `ask`: rejected because ADR 0014 makes `ask` structurally irreducible — the policy evaluator has no member meaning "defer" — and north-star § 5 renegotiates only the per-mutation pause.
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
- **Half B — frames + rewind:** witnessed command provenance, run-checkpoint comparison, the native-History run-history frame group inside CR1's single chip host, live-rewind proof, and stable taste transitions.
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

interface AgentInstantAdmissionInputV1 {
  readonly version: 1;
  readonly runSource: AgentRunSourceV1;
  readonly providerTransportsPresent: boolean;
  readonly policyRead: AgentOperationPolicyReadV1;
  readonly restoreProof:
    | { readonly status: 'minted'; readonly restorePoint: AgentRunRestorePointV1 }
    | { readonly status: 'refused'; readonly reason: AgentInstantAdmissionRefusalV1 };
  readonly fence: AgentInstantDocumentFenceV1;
  readonly planDigest: string;
  readonly comparisonProof:
    | { readonly status: 'captured'; readonly handle: TransientComparisonCheckpointHandleV1 }
    | { readonly status: 'refused' };
}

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
  readonly comparisonHandle: TransientComparisonCheckpointHandleV1;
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

> **REVISION (review, 2026-09-03): `AgentInstantAdmissionInputV1` is new. § 11's mutation script greps two literals inside admitsAgentInstantWindowV1 — `input.runSource === 'local-planner'` and `input.restoreProof.status === 'minted'` — and `grep -F … >/dev/null` under `set -eu` aborts the whole script if either spelling is absent. Neither field existed in this section, so a reasonable implementer (destructured params, or a `restore: { status: 'changed' }` shape mirroring CapacitySafeVersionResultV1) would have produced an unrunnable script. **The parameter name `input`, and the field spellings `runSource` and `restoreProof.status === 'minted'`, are load-bearing for § 11.** Changing either requires updating § 11's two substitutions in the same commit and reporting both red results.**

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

An unrelated human or other-automation History publication ends Instant immediately. It first applies the ledger transition in § 3.11 (the ledger state machine; the earlier pointer to § 3.10, live rewind, was wrong), then greys the filmstrip past the boundary, clears future grant/checkpoint state, and selects Ask. The existing document-change invalidation remains authoritative; CR4 does not suppress it.

### 3.6 Half A — Keep and the exit

The Always Ask control remains visible beside CR1's chip host whenever Instant is admitting, active, paused, or at a boundary:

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

HistoryPanel receives only a tiny agent-agnostic projection function from a dynamically installed Half B port. For a marked row the port returns both the badge text (“Agent”) and the accessible suffix (“Agent edit”) **as data**, so HistoryPanel appends what it is given and writes no agent word or identifier of its own (§ 3.9); it never parses the label or the agent-history spelling. With no installed port, rendering is behaviorally identical to today's.

### 3.8 Half B — the run-history frame group inside CR1's one chip host

> **REVISION (review, 2026-09-03): This section previously created a second on-canvas chip (AgentInstantHistoryChip.tsx) with its own accessible name, its own listbox filmstrip, its own hold-to-peek and its own Rewind control. North-star § 11 item 2 forbids that: CR1's `AgentCanvasReplyControls` is the single on-canvas chip + listbox host and is a **composition contract** — callers register *frame groups* (a label plus an ordered list of frame descriptors `{ id, label, thumbnailUrl?, onAudition, onCommit }`) and the host renders them as option groups inside its one listbox. CR4's run-history filmstrip is a frame group inside that host, not a second chip. CR1 § 5.2 already anticipates this ("CR4 may add run-history frames … They must not change the button/listbox semantics"). The file is renamed accordingly and the second chip is deleted, not layered.**

Create src/ui/automation/agentRun/run/AgentInstantRunHistoryFrames.tsx in agent-lazy. It is **not a chip**. It produces one frozen frame group from the native undo/redo stacks and the provenance reader, registers that group with the landed CR1 host, and returns the host's unregister cleanup. It owns no History store, no listbox, no trigger, and no accessible name of its own.

The registered group is:

- **group label**, from the same frozen view:
  - before the first edit: “Instant is on”
  - one edit: “1 agent edit · undoable · hold to compare”
  - plural: “N agent edits · undoable · hold to compare”
- **frame descriptors**, in order: the admitted window's before checkpoint labelled “Before this window”, then each contiguous marked History command using its existing History label, its optional bounded thumbnail as `thumbnailUrl`, and an “Agent edit N” accessible name.

N counts unresolved, currently applied, marked Instant commands across the active parent session, not every historical agent command. The group never creates or retains a second image cache.

`onAudition` drives historyScrubPreview or the run checkpoint and only previews. **`onCommit` for these frames selects a rewind target; it never executes Undo** — the host's commit callback for this group sets selectedCheckpointIndex and nothing else, which is what keeps § 4.12 and AX33 satisfied inside a shared host whose other callers do commit on selection.

The group stops at a foreign/hand boundary. Descriptors past it are registered disabled with:

> “Hand edit after this — agent rewind ends here. Native History is still available.”

Those frames may still be auditioned for comparison, but they can never offer an agent rewind across that boundary.

Two host affordances CR4 consumes but does not own:

1. **Hold to compare.** Pressing and holding the host's trigger for 250 ms captures the pointer and auditions this group's `before-this-window` descriptor, showing the exact run-checkpoint before-source through the Half B port. Releasing, pointercancel, lostpointercapture, blur, or visibility loss restores current pixels. Canvas pointer-down is untouched (north-star § 3: the hold belongs on the chip, never on the canvas).
2. **One group-scoped action control**, rendered by the host beneath its listbox and labelled “Rewind to This Point…” (§ 3.10).

If the landed CR1 host exposes neither a press-and-hold audition on its trigger nor a group-scoped action slot, **Half B stops and asks the orchestrator to add them to the host**. Changing the host's semantics is an orchestrator decision (north-star § 11 item 2); forking a second chip is not an available fallback.

### 3.9 Half B — comparison resource

Extend the landed CR1 agent-agnostic transient-preview port rather than importing Agent Run from CanvasView. The shared type in src/lib/effect/effectComparison.ts is:

~~~ts
/** Branded, agent-agnostic capability. The payload is opaque to this module. */
type TransientComparisonCheckpointHandleV1 = string & {
  readonly __transientComparisonCheckpoint: unique symbol;
};

type ComparisonBeforeSourceV1 =
  | { readonly kind: 'effects-bypassed' }
  | { readonly kind: 'transient-checkpoint'; readonly handle: TransientComparisonCheckpointHandleV1 };
~~~

> **REVISION (review, 2026-09-03): The earlier draft named the payload `AgentRunComparisonHandleV1`, declared it nowhere, and placed it in src/lib/effect/effectComparison.ts — an eager module, imported statically by Compositor.ts:24 and CanvasView.tsx:42-48. That puts an `AgentRun*` identifier straight across the static-import boundary north-star § 4.9 draws (:134-136: "CanvasView gains no import from src/lib/automation/agent/\*\*, src/automationRuntime/\*\*, or Agent Run UI; its slot is agent-agnostic"), and nothing mechanical would have caught it: `npm run lint:imports` is only the parent-relative-path codemod check (package.json:31 → scripts/codemod-parent-imports.ts). The handle is now a branded opaque type declared in effectComparison.ts itself, and the union member is renamed `transient-checkpoint`. **No `Agent*` identifier — imported or declared type, value, function or prop name — and no import from src/lib/automation/agent/\*\*, src/automationRuntime/\*\* or Agent Run UI may appear in effectComparison.ts, Compositor.ts, CanvasView.tsx, CanvasActionsContext.tsx or HistoryPanel.tsx.** The rule is about identifiers and imports, not about user-visible words: HistoryPanel's “Agent” badge text and its “Agent edit” accessible suffix are **supplied by the Half B port as data**, never written as literals in the eager module, so the eager file names no agent concept at all. Agent Run holds the comparison handle as an opaque capability and never inspects it. Acceptance criterion 10.1.20 and the § 10.2 grep assertion enforce this.**

CanvasActionsContext gains captureTransientComparisonCheckpoint, showTransientComparisonCheckpoint, and releaseTransientComparisonCheckpoint using those opaque handles. CanvasView forwards these to Compositor. Compositor holds one dedicated RGBA8 checkpoint texture separate from its existing effect snapshot; replacing a handle releases the old texture.

This checkpoint is one occupant of the canvas's single speculative source and must be registered as such in CR1's render-precedence matrix (north-star § 11 item 5: transient proposal document (CR1), **run-checkpoint comparison (CR4)**, history scrub, and the canvas-pointer-down revocation CR8 relies on). CR4 does not invent a second precedence rule; it takes its row in CR1's matrix and refuses to display when a higher-precedence occupant holds the source.

Capture occurs after restore admission and before the first child mutation. Admission refuses if exact capture is impossible. The handle is valid only for its bound document/generation/revision/window, canvas size, viewport/DPR, and GL context. Context loss, resize, document replacement, next window, Ask/Stop/Keep transition, or rewind releases it. No resource survives reload, enters autosave, or appears in a provider payload.

src/automationRuntime/agentInstantSurfacePort.ts dynamically installs the current frame-group projection/callbacks into generic shell/History/canvas slots after agent-lazy loads. The generic side exposes no Agent type or authority and defaults to null.

### 3.10 Half B — live rewind

Create src/lib/automation/agent/run/agentRunLiveRewind.ts. It may reuse pure terminal planner helpers but must expose a separate input/status union and keep its successful proof module-private/opaque. Required refusal codes include the following; **`execution-owner-active` is an existing shipped refusal code being reused, not introduced — AgentRunWorkspace.tsx:8017-8021 already returns it, and the live proof reuses that precedent rather than re-deriving it (§ 1.10):**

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

A frame-group gesture only sets selectedCheckpointIndex and drives historyScrubPreview. Releasing a drag does not call Undo, and the host's `onCommit` for this group selects only (§ 3.8). The enabled “Rewind to This Point…” group action opens a confirmation:

> “Rewind <N> agent edits to <checkpoint label>? This ends Instant. You can still use Redo in History.”

The confirm button repeats “Rewind to This Point.” Confirmation captures the selected index and asks the planner for a fresh proof. Execution enters the same shared automation execution gate as mutations, checks that no owner/request/controller/proposal is active, re-reads exact document/generation/revision/window and empty redo, then validates the top Command object and action id before each native undo. Any mismatch stops without undoing the next command and terminates Instant as drifted.

On full success it:

1. observes the exact undone marked commands for ledger state;
2. terminates the child and parent Instant session;
3. clears class/read authority and the comparison checkpoint;
4. leaves native commands on Redo;
5. restores focus to CR1's host trigger;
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

> **REVISION (review, 2026-09-03): Per north-star § 11 item 10, **CR3 lands on agentTasteLedgerStore.ts before CR4**. The adapter is therefore written against CR3's V2 row type, not V1: `AgentTasteClassRowV2 { operationClass, kept, undone, strength: AgentTasteStrengthAggregateV2 }` (.codex/cr3-the-handle.md § 3.5), on the same `gimpshop:agentTasteLedger` key. CR4 writes only the `kept` and `undone` counters of that row and never touches `strength` — that aggregate is CR3's, and CR4 sets no starting position (§ 2.2). If the rebased tree does not yet carry V2, the implementer stops and asks the orchestrator whether CR3 has landed; it does not fork a V1 adapter that CR3 would then have to migrate.**

### 3.12 Final copy table

All strings live in src/ui/automation/agentRun/workspace/copy.ts; render sites import constants or template functions and tests do the same.

> **REVISION (review, 2026-09-03): North-star § 11 item 3 fixes four **program verbs**, one per action class, owned by CR1's copy module: commit = **Keep**; return-to-committed = **Back to Review**; cancel-and-close = **Cancel**; reopen-a-saved-version = **Put Back**. CR4 coins no synonym for any of them. Two consequences here: the phone strip's primary commit label CR4 supplies to CR1's strip is **Keep** and its secondary return control is CR1's fixed **Back to Review** (§ 4); and the proposed new string "Reopen pre-window version" is withdrawn — any *new* CR4 control in the reopen-a-saved-version class uses **Put Back**. The shipped AX21 label "Reopen pre-run version" is untouched: it is an existing string whose wording is deliberate (AgentRunHistoryPanel.tsx:310-319 documents why), CR4 does not own that file, and CR4 renames no shipped copy. The chip strings below are now the **frame-group label** CR4 registers with CR1's host (§ 3.8), not a second chip's accessible name.**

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
| zero-edit frame-group label | “Instant is on” |
| singular frame-group label | “1 agent edit · undoable · hold to compare” |
| plural frame-group label | “<N> agent edits · undoable · hold to compare” |
| phone strip primary commit | “Keep” (program verb; supplied to CR1's strip) |
| phone strip return control | “Back to Review” (CR1-fixed; CR4 supplies nothing) |
| always-visible exit | “Ask before each edit” |
| immediate exit | “Ask before each edit is on. Future edits will wait for your review.” |
| in-flight exit | “Finishing the current edit. Future edits will wait for your review.” |
| History row badge (supplied to the port as data) | “Agent” |
| History row accessible suffix (supplied to the port as data) | “Agent edit” |
| unavailable thumbnail | “Preview unavailable for this edit.” |
| hand boundary | “Hand edit after this — agent rewind ends here. Native History is still available.” |
| rewind action | “Rewind to This Point…” |
| rewind confirmation | “Rewind <N> agent edits to <checkpoint label>? This ends Instant. You can still use Redo in History.” |
| confirmed action | “Rewind to This Point” |
| reopen-a-saved-version action | shipped AX21 “Reopen pre-run version” is retained unchanged and is not CR4's to rename; any new CR4 control in this class uses the program verb “Put Back”. Never call either one Undo. |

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

CR4 phone behavior exists only on the post-CR1 nonmodal peek substrate, and CR4 composes into it rather than describing its geometry.

> **REVISION (review, 2026-09-03): North-star § 11 item 3 makes the phone peek strip a **composition contract**, not a fixed row: CR1 ships a caller-supplied identity/summary slot, one primary commit button whose *label the caller supplies*, one secondary return control whose label CR1 fixes as **Back to Review**, and one optional third control. There is no fixed height claim and the strip publishes its own measured inset. Item 4 makes peek non-modal: in effective peek the sheet drops `role=dialog`, `aria-modal` and the focus trap while AppShell drops backdrop and canvas isolation in the same render, and focus on peek entry lands on the peek host region, never on a commit control. The earlier text here asserted its own geometry — "a bottom strip above safe-area inset, spanning the editor area to the right of the 52 px toolbar" — and placed a second chip in it. Both are withdrawn: CR4 supplies slot contents and consumes CR1's published inset.**

At 375 × 812:

1. The pre-run posture fieldset remains in the existing sheet and exposes two 44 px minimum-height radio rows. Run Instantly is a 44 px labelled button. Saving Restore Point… does not collapse the sheet.
2. After successful admission, CR1's sheet enters its nonmodal peek state. CR4 fills CR1's strip slots and nothing else: the **identity/summary slot** carries the run-history frame-group label (“Instant is on” / “N agent edits · undoable · hold to compare”); the **primary commit button** takes the caller-supplied label **Keep**; the **secondary return control** is CR1's fixed **Back to Review**; and the **optional third control** is a distinct 44 px **“Ask before each edit”** button. None of the four is hidden in an overflow menu. CR4 makes no height, inset or toolbar-offset claim of its own — it reads the inset CR1's strip publishes.
3. With zero edits the summary slot says “Instant is on.” After the first witnessed edit it uses the singular/plural copy. Text truncates only after the full accessible name is supplied.
4. A 250 ms hold on CR1's host trigger peeks the run checkpoint. Pointer capture belongs to that trigger. Moving onto the canvas does not transfer ownership to a paint/tool gesture. pointercancel, lost capture, sheet expansion, OS interruption, or visibility loss restores current pixels.
5. A tap opens CR1's one listbox, in which CR4's frames appear as the “Run history” option group, without making the canvas inert. Frames are 44 px minimum targets. Horizontal drag scrubs historyScrubPreview with requestAnimationFrame coalescing; release selects the nearest frame only.
6. Rewind is the group-scoped 44 px “Rewind to This Point…” action the host renders beneath its listbox. Its first press opens/expands the explicit confirmation; its second labelled press executes. No swipe, fling, long press, drag release, or double tap can execute native Undo.
7. The Always Ask exit stays reachable while the listbox or confirmation is open. It closes overlays, releases comparison, and revokes future edits.
8. A foreign hand edit ends Instant, closes comparison, and leaves the group viewable with disabled frames past the disclosed boundary. Native History remains reachable.

If CR1 lands a phone form that still uses aria-modal/inert while peeking, Half B stops. It must not locally remove inert or fork the shared sheet model. Equally, if CR1's strip lands without a caller-supplied commit label or the optional third control, Half B stops and asks the orchestrator; it does not mount its own strip.

## 5. Keyboard and screen-reader form

1. The posture is a named radiogroup. Arrow keys change the selected posture; selection alone never runs. Tab reaches Run Instantly.
2. **CR4 adds no button and no listbox.** The trigger, its `aria-haspopup="listbox"` / `aria-expanded`, and its accessible name are CR1's and are not changed by CR4 (north-star § 11 item 2; CR1 § 5.2). CR4's frames appear inside CR1's one listbox as an option group whose group label is the singular/plural summary text, so a screen reader reads the group name before each frame. Focus is a twin of hover on every CR4 frame.
3. Within Agent Run, Backslash keydown shows the exact run checkpoint and keyup restores current pixels. Repeat keydown is ignored. Blur, visibility loss, route/source change, or unmount releases it. Outside Agent Run, shipped effects-bypass behavior is unchanged.
4. Inside CR1's listbox, Left/Right (or Up/Down, whichever CR1 landed) moves active descendant across CR4's group and previews, Home/End chooses bounds, Enter/Space **selects only**, and Escape closes and restores focus to CR1's trigger. None of these keys executes Undo — the group's `onCommit` sets a rewind target and stops (§ 3.8).
5. Tab reaches the group-scoped “Rewind to This Point…” action. Enter/Space opens confirmation; focus moves to the confirm heading/action. A second explicit Enter/Space on “Rewind to This Point” executes. Escape cancels and returns to the selected frame.
6. “Ask before each edit” precedes rewind in focus order and remains reachable in all active states.
7. History rows expose “Agent edit” without replacing their existing command label. Disabled boundary rows include the boundary explanation in their accessible description.
8. CR4 reuses the landed CR1 comparison/history/run-status announcements and the **five** persistent live regions CanvasView already exposes (CanvasView.tsx:7016-7037; north-star:203-208). **It adds no sixth aria-live node.** Repeated scrub previews are coalesced and do not announce every pointer pixel; announce only the selected checkpoint and final compare state.
9. The static AX33 invariant expands to scan AgentInstantRunHistoryFrames and any phone wrapper for pointerup/touchend/long-press paths that directly call undo/rewind/commit.

## 6. Byte contract

> **REVISION (review, 2026-09-03): This section previously ended in an owner adjudication between "a measured installed delta" and "literal install byte identity", with the History badge as the thing to be refused if identity won. North-star § 4.9 (.codex/north-star-canvas-reply.md:127-142) and § 11 item 1 settle it: the measured eager-byte rule is the only byte rule, and every lane cites § 4.9 and deletes any private zero-byte landing gate. CR4 has none left. The History badge is in scope with no owner gate.**

### The rule

**Fences green + boot shape guard and precache root set unchanged + measured eager delta stated in the report and under bundle-audit § 5's 2 kB gzip escalation threshold** (docs/agents/bundle-audit.md:89-92). Nothing else. There is no zero-byte requirement for eager modules and CR4 asserts none. AGENTS.md's dormant-code rule still applies: nothing eager may be dead — the badge hook and the generic ports are mounted and reachable in this lane.

### Root

All new React posture code, the run-history frame group, and their coordinators belong to the existing **agent-lazy / Agent on-demand family**, selected by the current src/ui/automation/agentRun prefix routing in vite.config.ts. UI-neutral automation modules remain caller-owned by that root. No new lazy root is requested.

Compositor, CanvasView, CanvasActionsContext, HistoryPanel, libraryDb, and libraryStore are already in installed/eager families. Their edits must be tiny generic seams; they must not statically import src/ui/automation/agentRun, src/lib/automation/agent/\*\*, src/automationRuntime/\*\*, or any Agent-only implementation, and **no `Agent*` identifier may appear in them** (§ 3.9). src/automationRuntime/agentInstantSurfacePort.ts is installed dynamically by agent-lazy and defaults to no surface.

### Estimate and stop rule

- Half A estimate: 2.0–3.5 kB gzip Agent on-demand.
- Half B estimate: 2.5–4.5 kB gzip Agent on-demand, plus a measured eager delta for the generic ports and the History badge slot.
- New icons: none. Reuse existing lucide icons already present in the relevant root or render text/status dot.
- Eager delta: HistoryPanel/Canvas/Compositor/library changes move installed bytes, as § 4.9 expects. Measure and state the number; do not hide it with a new chunk root and do not move eager modules to make a root look smaller.
- Service-worker hazard: none expected because no new root/URL is registered. If implementation discovers a distinct root is necessary, stop and request it; the orchestrator would own vite.config.ts, scripts/chunk-policy.ts, scripts/sw-build.ts, scripts/check-bundle-budget.ts, and their four registration tests per docs/agents/bundle-audit.md § 5.

Both planning estimates reach or exceed the 2 kB per-lane threshold; neither is pre-approved merely because the aggregate family has headroom, and **no headroom claim in this spec may rest on § 1.13's unverified table** — § 10.4's quiet-checkout measurement is the only authority for headroom. Measure baseline and after with the same Node/npm state. Verify the emitted importer, exact chunk name, and budget family for agentInstantSurfacePort.ts rather than assuming its filename controls routing. Report each group and exact root delta. Any root or eager delta over 2 kB gzip, any entry/boot/install fence failure, any boot-shape-guard or precache-root-set change, or any new boot-reachable Agent import stops for owner review. Never raise a fence to pass.

## 7. Parity

None. CR4 adds no editor command, removes no command, changes no command id, and re-tiers no command. It invokes the existing native Undo implementation through a stricter local proof; that is orchestration, not a new Agent Run command. src/lib/automation/agent/agentCommandParityDecisions.ts and command manifests remain unchanged.

If implementation discovers it needs a new command id or tool member, it must stop and return to spec/ADR review. It may not use a generic command-string bridge to avoid a parity row.

## 8. Scope — file ownership

### Mount rows (added at review)

> **REVISION (review, 2026-09-03): No file in either half's positive list could previously render the surface § 4 requires, and neither AppShell.tsx nor AgentWorkspaceShell.tsx appeared in any list — positive or negative. That gap is closed here, and closed by composition rather than by handing CR4 a shell file.**

| Surface | Mount | Owner |
|---|---|---|
| Posture fieldset + Run Instantly (pre-run) | src/ui/automation/agentRun/AgentRunWorkspace.tsx | Half A |
| Always Ask exit (desktop and phone strip's optional third control) | AgentRunWorkspace.tsx, supplied into CR1's strip slot | Half A |
| Run-history frame group + hold-to-compare + Rewind action | Registered with CR1's `AgentCanvasReplyControls` host; rendered by that host on desktop and, in peek, through CR1's peek-host portal | Half B |
| Phone strip contents (summary, **Keep**, **Back to Review**, third control) | CR1's peek-strip slots; CR4 supplies contents only | Half A supplies; CR1 renders |

**CR4 edits neither src/ui/layout/AppShell.tsx nor src/ui/automation/agentRun/workspace/AgentWorkspaceShell.tsx.** Both are on the negative list below. If the landed CR1 host and strip do not expose the registration surfaces named above — a frame-group registration, a group-scoped action slot, a press-and-hold audition on the trigger, a caller-supplied commit label, and an optional third control — **the implementer stops and gets the path from the orchestrator.** Choosing a mount, editing a shell file, or forking a second chip is not an available fallback (north-star § 11 items 2 and 3).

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

### Half B — frames + rewind owner may create

- src/lib/automation/agent/run/agentRunLiveRewind.ts
- src/lib/automation/agent/run/agentRunLiveRewind.test.ts
- src/automationRuntime/agentInstantSurfacePort.ts
- src/automationRuntime/agentInstantSurfacePort.test.ts
- src/ui/automation/agentRun/run/AgentInstantRunHistoryFrames.tsx
- src/ui/automation/agentRun/run/AgentInstantRunHistoryFrames.test.tsx
- src/engine/Compositor.runComparison.test.ts

### Half B — frames + rewind owner may edit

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

Half B edits the post-CR1 canvas/phone seams only after rebase.

> **REVISION (review, 2026-09-03): Two ownership rules replace two hedges the lane could not execute alone.**
>
> **1. Transfer sentence (mirrors Half A's).** Existing tests for the components Half B edits belong to the later orchestrator pin lane, **except** the three files § 1.14 carves out and transfers to Half B for additive new cases: agentRunKeymap.test.ts, useAgentRunKeyboard.test.tsx and touchConsentInvariant.test.ts. Half B must extend the last of those (§ 5.9) and mutate it (§ 11 secondary check 2) — work the orchestrator lane cannot do. No path is dual-owned.
>
> **2. effectComparison.ts and Compositor.ts.** North-star § 11 item 10 assigns both files, and `pushProjectDocumentVersionIfCapacityV1`, to **CR4 for this program**; CR9 later adds only a target-explicit caller arm to the primitive. The earlier phrasing "coordinate on effectComparison/Compositor only after CR3 releases them" named no mechanism and no signaller. The executable rule is: **Half B owns effectComparison.ts and Compositor.ts.** If CR3 has already landed on main, rebase and extend its public scale/preview channel additively; if CR3 is unlanded, proceed and leave the extension point additive so CR3 rebases onto it. The orchestrator serialises the train; the lane does not wait for a signal that has no sender.
>
> **3. agentTasteLedgerStore.ts is the one exception in the other direction.** Item 10 puts CR3 **before** CR4 on that file. Half B extends CR3's landed V2 row type (§ 3.11); it does not overwrite or pre-empt it.

### Orchestrator RENAME / pin-rewrite lane owns

This is the orchestrator's integration lane (north-star § 11 items 10 and 11), positioned in the train as `… → cr4 Half B → cr4 Half A → RENAME LANE → cr6 → …`.

- the 14 tests/e2e files enumerated in § 1.14;
- tests/e2e/agent-run.browser.spec.ts: rename prepareAndRunAgentGoal to prepareAndRunProviderGoal, classify its 11 calls, and add/use runInstantLocalGoal. Every lane merging before this point calls the old helper name; every lane after it calls the new one;
- expectation-only changes in **82** of the 85 existing unit/component test files enumerated in § 1.14 — not the three transferred to Half B;
- every vite.config.ts exact source pin for CR4's new modules, from the path list § 13 hands up;
- new tests/e2e/agent-run.instant-local.browser.spec.ts, or the exact routing-suffixed name approved under docs/agents/e2e-discipline.md;
- CHANGELOG.md;
- .codex/README.md and PLAN.md at final integration;
- docs/adr/0070-keyless-instant-sessions.md, using § 2's draft and the final assigned number.

This lane runs after both halves compile and before the serial integration gate. It does not change product logic to make old expectations pass.

### Negative ownership — all CR4 lanes must not touch

- .codex/README.md, PLAN.md, CLAUDE.md, AGENTS.md, or any existing docs/adr file;
- .codex/cr1-canvas-reply.md or CR1's implementation at any time; CR1 owns the generic transient canvas slot, the single `AgentCanvasReplyControls` chip + listbox host, the phone peek strip, and the shared AT contract. CR4 registers into them and changes none of their semantics;
- **src/ui/layout/AppShell.tsx and src/ui/automation/agentRun/workspace/AgentWorkspaceShell.tsx** — CR1 owns the sheet/modality model; CR4 supplies slot contents only (see Mount rows);
- CR2 intent/preset files;
- CR3 handle/scale UI and ledger-strength files, and src/lib/automation/agent/operation/agentTasteLedger.ts's V2 codec — CR3 lands first there and CR4 extends its row type. **effectComparison.ts and Compositor.ts are CR4's, not CR3's** (north-star § 11 item 10);
- CR5 fan, CR6 finding/mark, and CR7 region/mask files;
- CR8 critic captions/cache; CR8 consumes CR4 frames later and must not be folded into this lane;
- CR9 batch/Library output files while CR9 is active. **`pushProjectDocumentVersionIfCapacityV1` is CR4's primitive** (north-star § 11 item 10); CR9 later adds only a target-explicit caller arm to it and must never replace it with the raw evicting push;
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
- **A second on-canvas chip or listbox.** CR1's `AgentCanvasReplyControls` is the one host; CR4 registers a frame group inside it (north-star § 11 item 2).
- **Reaching past a persisted `ask` policy.** ADR 0014 makes `ask` structurally irreducible; a persisted `ask` simply removes Instant from that plan. Widening the policy evaluator is a separate ADR and a separate lane.
- **Critic captions and taste-based starting positions.** CR8 consumes CR4's frames later; CR4 records only settled kept/undone class outcomes and sets no starting position (CR3 owns that).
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
9. “Ask before each edit” is visible and keyboard reachable in all active/admitting/frame-listbox states. It synchronously blocks future dispatch.
10. Keep settles exact unresolved marks. In Instant the two Keep-specific finished transitions are bypassed; other terminal transitions are unchanged.
11. The frame-group label's N matches the contiguous applied marked commands. History rows show Agent only from read-only provenance, never label/id inference.
12. Hold on CR1's host trigger and Agent Run Backslash show the exact child before-source; all cancel/lifecycle paths restore current pixels and release GPU resources. Canvas pointer-down is unchanged.
13. The frame group reuses History thumbnails/status. Missing frames say so. Hover/focus/tap/drag/keys and the group's own `onCommit` only preview or select.
14. Live rewind is refused for active execution, nonempty redo, document/window drift, trimmed History, foreign top commands, unmarked commands, action mismatch, or unavailable checkpoint. Ordinary nonterminal rollback remains refused.
15. Explicit rewind confirmation removes only the freshly re-proven contiguous suffix under the shared gate, terminates Instant, and leaves native Redo.
16. A hand edit settles still-applied unresolved marks as kept, revokes Instant, greys the agent rewind boundary, and leaves native History available.
17. Explicit Keep writes kept once. Undo alone creates no durable row; Redo cancels pending undone; a divergent commit after exact Undo writes undone once. Timers/Stop/unmount/reload write nothing.
18. At 375 × 812, CR1's nonmodal peek keeps the host trigger and the 44 px Ask exit visible, with **Keep** as the caller-supplied primary commit label and CR1's **Back to Review** as the return control. Hold compares; drag selects; only the two-press labelled rewind path undoes.
19. No new aria-live region exists — the count stays at exactly five (CanvasView.tsx:7016-7037). Keyboard/focus restoration and boundary descriptions meet § 5.
20. **Eager modules stay agent-agnostic.** No `Agent*` identifier — imported or declared type, value, function or prop name — appears in src/lib/effect/effectComparison.ts, src/engine/Compositor.ts, src/ui/canvas/CanvasView.tsx, src/ui/canvas/CanvasActionsContext.tsx or src/ui/panels/HistoryPanel.tsx, and none of them statically imports src/lib/automation/agent/\*\*, src/automationRuntime/\*\* or Agent Run UI. The comparison handle is the branded opaque `TransientComparisonCheckpointHandleV1` declared in effectComparison.ts, and the History badge/suffix words arrive from the port as data.
21. **A persisted `ask` on any of the five admissible classes refuses admission** with `persisted-ask-not-overridable`, applies zero edits, and leaves the stored policy row byte-identical. No code path produces less review than the stored value; the policy evaluator's return union is unchanged.
22. **There is exactly one on-canvas chip and one listbox.** CR4 renders no trigger, no listbox and no accessible name of its own; its frames appear as an option group inside CR1's host, and the host's button/listbox semantics are unchanged by CR4.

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
npx vitest run src/ui/automation/agentRun/run/AgentInstantRunHistoryFrames.test.tsx
npx vitest run src/ui/panels/HistoryPanel.test.tsx
npx vitest run src/lib/automation/agent/run/agentRunKeymap.test.ts
npx vitest run src/ui/automation/agentRun/hooks/useAgentRunKeyboard.test.tsx
npx vitest run src/ui/automation/agentRun/workspace/touchConsentInvariant.test.ts
npx vitest run src/ui/automation/agentRun/AgentRunWorkspace.instant.test.tsx
~~~

Expected: every named file passes with no warning; admission tests prove both source and durability fail closed; live-rewind tests prove each refusal; the touch invariant proves no gesture executes Undo.

#### Regression group — the pins the halves actually disturb

> **REVISION (review, 2026-09-03): The focused list above ran only CR4's own sixteen files, while Half A edits AgentRunWorkspace.tsx, AgentRunIntakeRegion.tsx, AgentRunStreamRegion.tsx and workspace/copy.ts — and § 1.2 names the suites that pin exactly those strings and controls. A half could therefore report "all focused tests pass" while leaving the tree red until integration, and § 13 asked only for focused counts, so the breakage was never disclosed. This group closes that hole. It is a *disclosure* obligation, not a licence to edit: the files below stay owned by the orchestrator pin lane.**

Run this group at the end of each half, serially:

~~~sh
npx vitest run src/ui/automation/agentRun/run/AgentRunIntakeRegion.test.tsx
npx vitest run src/ui/automation/agentRun/AgentRunWorkspace.segmentConsent.test.tsx
npx vitest run src/ui/automation/agentRun/AgentRunWorkspace.localPlanner.test.tsx
npx vitest run src/ui/automation/agentRun/AgentRunWorkspace.hostedSource.test.tsx
npx vitest run src/ui/automation/agentRun/workspace/copy.checkpoint.policy.test.ts
npx vitest run src/ui/automation/agentRun/run/AgentRunStreamRegion.membership.test.ts
~~~

Expected: **green** for every provider and Ask path — those are the byte-identity guarantee of § 2.1 row 4.1 and a red there is a real defect, not a pin to migrate. Any failure that Instant *caused* (a hidden Prepare control or checkbox on an admitted Instant child, a new copy constant, a changed control tree) is **enumerated by exact test name in § 13** and handed to the orchestrator pin lane. A half that leaves this group red without enumerating the failures by name has not completed.

#### Eager-boundary assertion

Also run, and paste the output in § 13:

~~~sh
grep -nE 'Agent[A-Z]|agentRun|automationRuntime|automation/agent' \
  src/lib/effect/effectComparison.ts \
  src/engine/Compositor.ts \
  src/ui/canvas/CanvasView.tsx \
  src/ui/canvas/CanvasActionsContext.tsx \
  src/ui/panels/HistoryPanel.tsx
~~~

Expected: no CR4-introduced match (acceptance 10.1.20). Pre-existing unrelated matches are listed and explained; a new one stops the half.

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
- host-trigger hold/release compares and restores;
- drag release performs no Undo;
- explicit confirmed rewind works and exposes Redo;
- provider/agentic/shipped privacy and sharing assertions remain unchanged.

The lane also runs the 82 source pins it changed in bounded groups, not a full suite beside other work; the three files transferred to Half B (§ 1.14) were already run and reported by that half.

### 10.4 Bundle proof and one serial integration gate

**This measurement, taken at a quiet checkout, is the only authoritative one. § 1.13's table is unverified and may not be quoted as a baseline or as headroom anywhere.** Measure the baseline commit and final commit using the repository's bundle-audit workflow:

~~~sh
npm run build
npx vite-node scripts/check-bundle-budget.ts
~~~

Record exact entry, boot, install-precache, Agent on-demand, non-Agent on-demand, and changed root gzip bytes for both commits, **plus the measured eager delta and the boot shape-guard line**. Under north-star § 4.9 an eager delta is expected and permitted; it is reported, not approved. Stop on any fence failure, any change to the boot shape guard or the precache root set, any boot-reachable Agent import, any `Agent*` identifier introduced into the five eager modules (§ 3.9), or any root or eager delta above 2 kB gzip without the owner's explicit decision. Do not raise budgets.

Then the orchestrator runs exactly one serial closure:

~~~sh
npm run verify
npx vitest run --no-file-parallelism
npm run test:e2e:agent-run
~~~

Only after all three pass on the same rebased tree may CR4 be called complete. Hosted/agentic/shipped focused projects remain required where their pin files changed; a localhost or Chromium infrastructure refusal is reported as infrastructure, never converted into a green browser claim.

## 11. Verification — the mutation script

The most load-bearing new guard is admitsAgentInstantWindowV1 in src/lib/automation/agent/trust/agentInstantSession.ts. It takes one `input: AgentInstantAdmissionInputV1` (§ 3.1) — **that parameter name and the field spellings `input.runSource` and `input.restoreProof.status === 'minted'` are load-bearing for the script below**, which greps them under `set -eu` and aborts if either is absent. It is layered: **local-source/no-transport** and **durable-current restore proof** must each independently fail closed. The implementation must keep the predicate text directly testable, and agentInstantSession.test.ts must include named cases:

- “refuses Gemini even with a minted restore”
- “refuses a refused restore even for exact local-planner”
- “refuses a persisted ask on any admissible class” (acceptance 10.1.21)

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
2. Temporarily wire the run-history frame group's pointerup (or its `onCommit`) directly to execute rewind; touchConsentInvariant.test.ts must go red.

Restore both by their pre-mutation SHA-256 before any other verification.

## 12. Risks / known failure modes

1. **Eager delta on the History badge.** The badge touches an installed module (PanelDock → HistoryPanel), so it moves eager bytes. Under north-star § 4.9 that is expected, not a contradiction: measure it, state it, keep fences green and the boot shape guard and precache root set unchanged, and escalate only above 2 kB gzip. **No owner choice gates this.** The residual risk is a delta that exceeds 2 kB or a red fence — either stops the half.
2. **Restore race/slot pressure.** One saved version per four-edit child can exhaust five slots quickly. That is an intentional safe stop, not a reason to evict or reuse stale recovery.
3. **Captured orphan.** Capacity can change after GPU capture but before the atomic write. A refused tile must remain unreferenced and be reclaimed by existing integrity cleanup; do not delete another writer's tile.
4. **Stale authority after async work.** Source, document, plan, policy, or generation can change during capture. Every await needs epoch/fence revalidation.
5. **In-flight Ask exit.** Revoking mid-command must stop future dispatch without interrupting a native command between mutation and witness publication.
6. **History coalescing.** A coalesced command can obscure one-agent-edit-per-row (`coalesceKey` is part of the shipped Command shape — src/state/history.ts:238-265). **The rule is § 9's, not a licence:** Instant admits only command classes/paths that already publish one witnessed command; if a proposal's class would coalesce with a neighbouring command, **Instant refuses that proposal and falls back to Ask.** It never disables or narrows coalescing and never fabricates rows. Changing native History coalescing is a separate lane. *(The earlier phrase "or coalescing-disable narrowly" is deleted — it contradicted § 9 on a north-star § 4.2 load-bearing point.)*
7. **History retention.** Trimmed or foreign command suffixes make live rewind unavailable. Copy must say native History/Library recovery truthfully.
8. **Redo makes “undone” provisional.** Immediate durable attribution can become false. The pending transition requires owner confirmation because the lane brief's phrase “observed undo” is less precise.
9. **Cross-tab taste lost update.** The existing localStorage read-modify-write is unsafe for concurrent first production use. A lock/refusal path is required; do not silently best-effort.
10. **GPU lifetime/context loss.** A dedicated comparison texture can leak or display the wrong document if every invalidation path is not centralized and tested.
11. **Backslash conflict.** Global effects compare and Agent Run checkpoint compare share a key. Focus routing must choose exactly one owner and release on blur.
12. **Touch gesture collision.** Long-press and horizontal scrub can collide with browser scrolling or tools. Pointer capture, thresholds, cancel handling, and explicit non-execution are load-bearing.
13. **CR1 dependency drift.** A modal/inert phone sheet cannot support live canvas comparison. CR4 phone behavior blocks until the landed CR1 contract is truly nonmodal.
14. **CR3 file collision.** Resolved by ownership, not by negotiation: CR4 owns effectComparison.ts and Compositor.ts; CR3 owns agentTasteLedgerStore.ts's V2 codec and lands there first (§ 8). The residual risk is a lane that ignores the split — the orchestrator serialises the train.
15. **CR9 Library collision.** `pushProjectDocumentVersionIfCapacityV1` is CR4's; CR9 adds only a target-explicit caller arm and must not replace it with the raw evicting push.
16. **Test migration can erase provider guarantees.** Splitting helpers by intent is mandatory; a default-sensitive shared helper would hide regressions.
17. **Large-workspace temptation.** Editing all 13 finished transitions or folding logic into AgentRunWorkspace would widen semantics and violate ADR 0068.
18. **Restore-language confusion.** Library “reopen” and native Undo are different recovery paths. Copy/tests must never promise same-tab restoration.
19. **Shared-host dependency.** CR4's whole visible surface now lives inside CR1's one chip host and peek strip. If the landed host has no frame-group registration, no group-scoped action slot, or no press-and-hold audition on its trigger, Half B has no fallback that does not violate north-star § 11 item 2 — it stops and asks the orchestrator. Budget for that conversation, not for a second chip.
20. **Regression-group silence.** Half A's edits to the four workspace/copy files can redden the § 1.2 pins without any focused test noticing. The § 10.2 regression group and the § 13 by-name enumeration exist to make that visible; skipping them is how the tree reaches integration red.

## 13. Report

Each implementation half reports:

- outcome and commit SHA;
- exact files changed, grouped by its ownership list;
- source deviations added to this spec;
- focused commands run and pass/fail counts;
- **the § 10.2 regression group's result, with every Instant-caused failure named by exact test name** and handed to the orchestrator pin lane; a bare pass/fail count does not satisfy this;
- **the § 10.2 eager-boundary grep output**, proving no CR4-introduced `Agent*` identifier or agent import in the five eager modules;
- **the list of new module paths this half created**, handed up for the orchestrator's one post-merge `vite.config.ts` exact-pin commit (north-star § 11 item 7 — from cr2 onward the orchestrator owns that file);
- mutation arm(s), red test name, pre/post SHA-256, and restored green result;
- exact bundle baseline/after bytes for its affected roots **and the measured eager delta**, or a clear statement that integration owns the final measurement; § 1.13's table is never quoted as the baseline;
- manual desktop, 375 × 812, keyboard, screen-reader, comparison-release, History/Redo, and context-loss checks performed;
- remaining blockers/owner calls, without claiming the later helper or integration gate is green.

The orchestrator's closing report additionally includes the 14 e2e / 82 + 3 source pin disposition, provider-byte behavior proof, ADR 0070's commit plus the nine amendment commits, the consolidated AX27 § 1D.3 amendment commit, final serial-gate evidence, and any browser infrastructure limitation.

### README row

| [`cr4-undo-is-the-consent.md`](cr4-undo-is-the-consent.md) | Undo Is the Consent |

### PLAN.md paragraph template

Under this heading:

~~~markdown
## Canvas Reply — cr4-undo-is-the-consent · Undo Is the Consent
~~~

Paste 3–6 sentences in this shape:

> <Status marker> CR4 landed in <commit(s)> after CR1 (Half B, then Half A, then the orchestrator RENAME lane): a session-only, exact-local-planner Instant posture now waits for a capacity-safe Library restore point before each four-edit child window, while provider and Ask consent — and any persisted `ask` policy, which makes Instant unavailable outright — remain unchanged. <Measured result> witnessed native edits surface as a “Run history” frame group inside CR1's single `AgentCanvasReplyControls` chip host, labelled “N agent edits · undoable · hold to compare”, with an always-visible Ask exit and a two-press explicit-confirmation live rewind; History rows carry an agent-agnostic “Agent edit” badge. The implementation recorded <deviations/none>; ADR 0070 was minted at <commit> alongside its nine existing-ADR amendments and the orchestrator's consolidated AX27 § 1D.3 amendment. Focused tests and the § 10.2 regression group <result>, the measured eager delta was <number> kB gzip against green fences and an unchanged boot shape guard and precache root set, and the serial verify/Vitest/Playwright gate <result or honest infrastructure limitation>. Follow-ons remain <items/none>.

## 14. Open questions for the owner

> **REVISION (review, 2026-09-03): Two of the five questions were withdrawn because the program had already answered them. Q1's number is settled by north-star § 11 item 9 (0070 is CR4's; CR3 owns 0069) and survives only as the ordinary owner sign-off every ADR needs. Q3 asked the owner to adjudicate a byte conflict that north-star § 4.9 resolved on 2026-09-03 crediting this very lane; it is now a reporting obligation, not a decision. Q2 no longer proposes a bend — § 2's Decision 7 is unconditional — and asks only whether a *separate future ADR* is wanted.**

1. **Mint ADR 0070.** The number and order are settled (north-star § 11 item 9: CR3 → 0069, CR4 → 0070, then CR4's nine existing-ADR amendments). Confirm the drafted text before either implementation half gains reachable authority.
2. **A separate future ADR for persisted `ask`?** CR4 now refuses admission on a persisted `ask` (`persisted-ask-not-overridable`), because ADR 0014 makes `ask` structurally irreducible — its evaluator return union has no "defer" member. Reaching past a stored `ask` for an exact admitted child would require widening `AgentOperationPolicyEvaluationV1`, which is its own ADR and its own lane. Is that worth scheduling, or does refusal stand permanently?
3. **Report only, no decision.** The eager delta from the agent-agnostic History badge and generic ports is measured at integration and stated in the report. It escalates only if it exceeds bundle-audit § 5's 2 kB gzip threshold, a fence goes red, or the boot shape guard or precache root set changes. No approval is sought here.
4. **Undone settlement.** Approve the safer pending-undone → Redo-cancel/divergent-commit-durable state machine, or require durable undone immediately on observed Undo despite the possibility of Redo making the record false?
5. **Taste-store serialization.** Is a fail-closed Web Lock adapter acceptable for the first production caller — written against CR3's landed V2 row type — or should ledger persistence move to a dedicated IndexedDB transaction in a separately scoped data lane?

## Half B implementation deviations (2026-09-03)

> **DEVIATION (implementation, 2026-09-03): Assumed CR1's `AgentCanvasReplyControls` exposes a *registration* API for frame groups, a press-and-hold audition on its trigger, a group-scoped action slot beneath the listbox, and a per-frame disabled state (§ 3.8, § 8 mount rows, § 12 risk 19). The landed host at src/ui/automation/agentRun/proposal/AgentCanvasReplyControls.tsx:88-107 takes `frameGroups` as a **prop** and returns no unregister; its trigger's only handler is `onClick={() => setOpen(...)}` (:238); its only action controls are the peek-only primary / `Back to Review` / optional third strip (:255-282); and `AgentCanvasReplyFrameDescriptor` (:24-32) has exactly `{ id, label, thumbnailUrl?, onAudition?, onCommit }` with no disabled member and one label field. The implementation therefore builds the frozen group and *publishes* it (`AgentInstantRunHistoryFrames`, `onGroupChange`) for whichever caller renders the host to pass in as a prop — composition against the host as landed, not a second chip and not an edit to CR1. Three consequences are handed to the orchestrator rather than worked around: (a) **hold-to-compare on the trigger does not exist** and Half B adds none — the Backslash hold (§ 5.3) is implemented and is currently the only hold; (b) the group-scoped “Rewind to This Point…” control has **no slot to render in** — its copy and confirmation text ship here, mounted by nobody; (c) a boundary frame is disclosed in its *label* and made unselectable in its own `onCommit`, because there is no disabled flag to set. Per § 3.8 and § 12 risk 19 these are the orchestrator's call: adding a `hold`/`action`/`disabled` affordance to the shared host is a north-star § 11 item 2 decision, and forking a second chip was not an available fallback.**

> **DEVIATION (implementation, 2026-09-03): Assumed the comparison handle binds “document object/id, revision, publication generation, window id, canvas dimensions, viewport/DPR, and GL-context generation”, with “any mismatch” refusing the peek (§ 1.9). A checkpoint exists precisely so the document can move on beneath it — § 3.8 shows it being auditioned after N edits — so binding the document *object* or *revision* would refuse the first comparison the operator ever asks for. The implementation therefore splits the two halves that the single sentence conflated: `TransientComparisonCheckpointBindingV1` (src/lib/effect/effectComparison.ts) is the **presentation fence** re-derived and compared at show time — window id, document id, canvas box, viewport, drawing buffer, GL-context generation — while the revision and publication generation the pixels depict are recorded by the *caller* beside the handle and are Half A's fence, not the canvas's. Capture still takes the exact-object fence: `captureTransientComparisonCheckpoint` refuses unless `state.document === request.expectedDocument` and the revision matches (CanvasView.tsx). `effectComparison.test.ts` asserts the absence of a revision term explicitly, so the omission cannot be re-added by accident.**

> **DEVIATION (implementation, 2026-09-03): Assumed “All strings live in src/ui/automation/agentRun/workspace/copy.ts” (§ 3.12). That file is on **Half A's** may-edit list and not Half B's (§ 8), and it is concurrently owned by a sibling lane. The implementation therefore declares Half B's own copy as exported constants in its owned modules — the frame-group labels, the before-window frame label, the missing-thumbnail sentence, the hand-boundary sentence, and both rewind labels in `AgentInstantRunHistoryFrames.tsx`; the History badge and accessible suffix in `agentInstantSurfacePort.ts`; the live-rewind refusal copy in `agentRunLiveRewind.ts`. Every one is exported and named, so relocating them into copy.ts is a re-export away. The § 13 report hands the list up.**

> **DEVIATION (implementation, 2026-09-03): Assumed § 11's mutation script is runnable by either half. Its two arms mutate `admitsAgentInstantWindowV1` in src/lib/automation/agent/trust/agentInstantSession.ts, which is **Half A's** file (§ 8) and does not exist on this branch; `grep -F … >/dev/null` under `set -eu` aborts the script on the first arm. Half B therefore ran the two § 11 **secondary** falsification checks instead, both by hand and both restored byte-identically by SHA-256, and reports them as its mutation evidence. The primary script remains Half A's to run.**

> **DEVIATION (implementation, 2026-09-03): Assumed § 8 settles which half builds `pushProjectDocumentVersionIfCapacityV1`; it lists src/lib/library/libraryDb.ts under **Half A — may edit**. North-star § 11 item 10's train row names the primitive inside the *Half B* parenthesis (“cr4 Half B (chip frame group, live rewind, Compositor/effectComparison — cr4 owns those two files and `pushProjectDocumentVersionIfCapacityV1`)”), and this lane's brief assigns it here. The implementation follows the north star, which § 8's own revision says overrides a disagreeing spec, and builds the primitive plus its tests in libraryDb.ts / libraryDb.test.ts — strictly additive, with `pushProjectDocumentVersion` byte-unchanged, so a later Half A edit to the same file merges cleanly. The matching `src/state/libraryStore.ts` method (§ 3.3) is **not** built here: no north-star row moves it, and it is the caller-facing wrapper Half A needs. It is handed up.**

> **DEVIATION (implementation, 2026-09-03): Assumed src/automationRuntime/agentInstantSurfacePort.ts can install “into generic shell/History/canvas slots” that already exist (§ 3.9). No such generic slot existed, and acceptance 10.1.20 forbids HistoryPanel.tsx from statically importing `src/automationRuntime/**`, so the port cannot be imported by the panel that consumes it. § 8 grants Half B no new eager path in which to declare one. The implementation therefore declares the generic slot **inside HistoryPanel.tsx itself** — `HistoryRowAnnotationV1`, `HistoryRowAnnotationSourceV1`, `installHistoryRowAnnotationSourceV1`, and a `useSyncExternalStore` subscription — and the lazy port imports the installer. The dependency direction is the one § 3.9 asks for (eager publishes a nullable slot, lazy fills it), the eager module names no agent concept, adds no new module, and the § 10.2 eager-boundary grep stays clean.**

> **DEVIATION (implementation, 2026-09-03): Assumed `markAgentRunHistoryCommandV1(command, provenance): string` (§ 3.7). A total signature has no way to express “refuses a conflicting second mark”, which the same paragraph requires. The implementation returns `string | null`: the opaque id on success, `null` for malformed provenance or a conflicting claim, with an identical re-mark idempotent so a retried publication is not an error. It also adds `readAgentRunHistoryCommandIdV1`, a read that mints nothing, because `agentRunHistoryCommandId` christens every command it is shown and a History walk must not do that.**

> **DEVIATION (implementation, 2026-09-03): Assumed § 5.3's Agent Run Backslash binding is free to take. `SHORTCUTS.peekBeforeEffects` is `'\'` (src/lib/shell/keymap.ts:97) and `agentRunKeymap.test.ts`'s “does not shadow an editor shortcut” case forbids exactly that collision. The collision is nonetheless what § 5.3 and § 12 risk 11 ask for — one key, one verb — and it is safe because ownership is DOM ancestry rather than precedence (`shouldIgnoreGlobalEditorKeymapEvent` hands the whole event to automation UI inside the workspace boundary), so exactly one of the two peeks is live per keystroke. The implementation keeps the guard and adds **one named, explained exception** for `compare-run-checkpoint` rather than exempting a class.**

> **DEVIATION (implementation, 2026-09-03): Assumed Half B may extend `AgentRunKeyContextV1` / `AgentRunKeyboardStateV1` / `AgentRunKeyboardHandlersV1` with required members. Their only production caller is src/ui/automation/agentRun/AgentRunWorkspace.tsx, which is Half A's file and is concurrently owned by a sibling lane, so a required member would break a file this lane may not edit. Every new member — `runCheckpointComparisonAvailable`, `onCompareRunCheckpoint`, `onReleaseRunCheckpoint` — is therefore **optional and defaulted closed**, and the new binding's gate reads `=== true`. The hook's returned `onKeyUp` is likewise opt-in. The blur / visibility-loss / unmount release is NOT opt-in: it runs for every caller of the hook today, because a hold that is never released strands stale pixels the operator reads as current.**

> **DEVIATION (implementation, 2026-09-03): Assumed § 10 names a tests/e2e file for Half B's browser cases (per this lane's brief). § 10.3 assigns every browser spec to the orchestrator helper lane, and § 8's negative list forbids `tests/e2e/**` to both halves outright. Half B therefore wrote no e2e file and hands its scenarios up in prose, unrun, in the § 13 report.**

> **DEVIATION (implementation, 2026-09-03) — ONE EDIT OUTSIDE THE § 8 LIST, FLAGGED FOR THE ORCHESTRATOR: Assumed § 8's positive list covers everything Half B must touch. It does not cover src/ui/canvas/transientDocumentPreviewWiring.contract.test.ts, CR1's render-precedence matrix (`SPECULATIVE_SOURCE_MATRIX`, :194-204), whose `run-checkpoint-comparison` row this lane's brief instructs Half B to take (north-star § 11 item 5). The row shipped as `present: false, marker: 'documentForRunCheckpointComparison'`, and the suite asserts that a `present: false` marker is ABSENT from CanvasView — so leaving it alone would have left the matrix asserting that CR4's occupant had not shipped while it had. The implementation changed exactly that one row to `present: true` and corrected its marker to `renderTransientComparisonCheckpoint`, because CR4's occupant is a captured screen-space texture rather than a derived `Document`, so the `documentFor…` marker CR1 guessed at was never going to exist. Nothing else in that file is touched, and the `previewTransientDocument` source pins it asserts are unchanged: the occupancy edit was written to keep CR1's exact `state.compareEffectsEnabled || state.compareEffectsPeek` literal contiguous on one line. If the orchestrator would rather own this row, revert those four lines and re-run the file; every other assertion in it passes either way.**

## CR4-host implementation deviations (2026-09-03)

The lane that closes Half B's stop condition (north-star §11.16). Half B's first dated deviation
above — "hold-to-compare on the trigger does not exist … the group-scoped control has no slot to
render in … a boundary frame is disclosed in its label and made unselectable in its own `onCommit`"
— is answered here, and these five records say what the answer cost.

> **DEVIATION (implementation, 2026-09-03) — the boundary is now enforced ONCE, in the host:** § 3.8 says boundary descriptors "are registered disabled", and Half B could only approximate that by refusing inside `select(...)`. The descriptor now carries `disabled: true` and the host does the refusing: it announces `aria-disabled`, steps the arrows over the frame, and never delivers `onCommit`. The refusal that used to live in `select` is **removed**, not kept alongside — two guards over one rule is how an equivalent mutant survives, and the useful property (a press on a boundary frame reverses nothing) is now provable by neutralising exactly one line. Nothing is weakened downstream: `agentRunLiveRewind.ts`'s `foreign-command-boundary` is still the proof that refuses at execution time, and the group action re-asks the same `pastHandBoundary` predicate before it will even arm.

> **DEVIATION (implementation, 2026-09-03) — the group action renders beside the chip, not beneath the listbox:** § 3.8 asks for "one group-scoped action control, rendered by the host beneath its listbox". Rendered inside the popup it would be unreachable at the only moment it matters: choosing a rewind target is a *commit* on this host, and a commit closes the listbox and returns focus to the trigger, taking any control inside the popup with it. The host renders group actions as a persistent row in its own control block — visible on the desktop column and, through CR1's peek portal, in peek — and never inside `role="listbox"`, where a `button` child would break the option/group content model anyway.

> **DEVIATION (implementation, 2026-09-03) — the confirmation is two presses in place, not a dialog, and the second press calls a caller-supplied callback:** § 3.10 says the enabled action "opens a confirmation" whose confirm button repeats "Rewind to This Point". It is built as an in-place two-press: the first press arms and publishes § 3.12's exact question as the action's `description` (rendered beside the button and read as its `aria-describedby`), the second press within the group answers it, and any focus loss, a moved target or a changed window disarms. The second press calls `onConfirmRewind(checkpointIndex)`, a **caller-supplied** callback — this module does not import `agentRunLiveRewind.ts`, because the proof's inputs (run stage, execution-owner state, the History view, the document fence) live in `AgentRunWorkspace.tsx`, which is CR4 Half A's file and concurrently owned. The proof, the per-step re-admission and the § 3.10 success sequence are therefore still Half A's to wire; what ships here is the only route that can reach them, and it is two labelled presses. `touchConsentInvariant.test.ts` clause 5 pins that `onInvoke` reaches exactly one function and that the function cannot confirm while it is unarmed.

> **DEVIATION (implementation, 2026-09-03) — the group needs the selected target, so it is now an input:** the two-press question has to name a checkpoint ("Rewind 2 agent edits to Before this window?") and must not arm at all for a target that removes nothing or sits past a hand edit. `AgentInstantRunHistoryFrameGroupInputV1` therefore gains `selectedCheckpointIndex: number | null` alongside the existing `onSelectRewindTarget`, and the component gains `onReleaseCheckpoint` (the hold's release path — every end restores current pixels) and `onConfirmRewind`. The caller owns the selection, as it already did; the group now merely gets to see it. The host applies the same rule independently and fail-closed: a group action is disabled and uninvokable whenever the host's `selectedFrameId` is not one of that group's frames.

> **DEVIATION (implementation, 2026-09-03) — § 3.12's copy relocation is completed, reversing Half B's third deviation:** Half B declared its copy in `AgentInstantRunHistoryFrames.tsx` because `src/ui/automation/agentRun/workspace/copy.ts` was not on its ownership list. It is on this lane's, so the frame-group labels, "Before this window", "Preview unavailable for this edit.", the hand-boundary sentence, both rewind labels and the confirmation template now live in `copy.ts` in one contiguous block, and the frames module imports them and **re-exports nothing** — § 3.12's "all strings live in copy.ts" is now literally true. One name was added rather than moved: `agentInstantRunHistoryCheckpointNameV1(index)`, which returns "Before this window" or "Agent edit N". Half B built that string inline in two places and the confirmation needs the same words, so it is copy and it belongs with the rest of it.


## Half A implementation deviations (2026-09-03)

> **DEVIATION (implementation, 2026-09-03): Assumed `AgentInstantAdmissionInputV1.policyRead` has the type `AgentOperationPolicyReadV1` (§ 3.1). No such type exists. The persisted policy is read as `AgentOperationPolicyResolutionV1` — a closed `ready | unreadable` union declared at src/lib/automation/agent/operation/agentOperationPolicy.ts:94-103, whose `unreadable` arm carries no policy object at all, which is precisely why the evaluator's first argument is that union rather than a bare policy. The implementation therefore types the field `AgentOperationPolicyResolutionV1 | null`, with `null` meaning "nothing loaded yet" and reading as the catalog baseline, exactly as `evaluateAgentOperationPolicyV1` already treats it.**

> **DEVIATION (implementation, 2026-09-03): Assumed `AgentInstantDocumentFenceV1` is defined somewhere. § 3.1 names it in `AgentInstantAdmissionInputV1.fence` and never declares it, and no such type existed in the tree. The implementation declares it in `agentInstantSession.ts` as `{ documentId, documentGeneration, revision, admissionEpoch }`. Both a document *identity* and a document *generation* are required because an id survives a close/reopen while a generation does not, and `admissionEpoch` is the monotonic counter every cancellation bumps — it is what lets a late admission see that it is stale without being able to act on it.**

> **DEVIATION (implementation, 2026-09-03): Assumed a `planDigest` exists to fence an Instant window to (§ 3.1, § 3.5). A keyless single-goal run has no ADR 0013 plan object at all — `planStateRef.current` is `null` for the ordinary case CR4 is built for — so there is nothing to digest. The implementation fences on the thing the operator actually approved: the locked goal text (`'goal:' + runGoal`), joined with the live plan's status and cursor when a plan IS live (`'plan:<status>:<cursor>:<goal>'`), so advancing or tearing down a plan drifts the fence exactly as a changed goal does. It is a fence, not a cryptographic digest, and nothing reads it as one.**

> **DEVIATION (implementation, 2026-09-03): Assumed `AgentInstantSessionGrantV1.childRunId` can be filled at admission (§ 3.1). It cannot: `run()` mints the run id itself (`runIdRef.current = nowRunId()`, AgentRunWorkspace.tsx), and admission necessarily completes *before* dispatch — that is the whole point of § 3.3. A grant minted with its own id would have fenced on a value no proposal ever carries, making the term a tautology. The implementation keeps the admission-minted id inside the grant AND latches the real child run id at the FIRST proposal (`instantChildRunIdRef`), requiring equality for every later one. That is what actually answers the question the fence exists to answer: is this still the same child run the operator admitted?**

> **DEVIATION (implementation, 2026-09-03): Assumed § 11's mutation script is runnable as written against a correct implementation. Its two `perl -0pi -e "s/…/…/"` substitutions are NOT global, so the first occurrence in the file wins. The first draft of `agentInstantSession.ts` quoted `input.restoreProof.status === 'minted'` in the doc comment above the guard — obeying § 3.1's own instruction to record that the spelling is load-bearing — and arm 2 therefore mutated the PROSE and left the predicate intact. The script reported it correctly ("restore-boundary mutant stayed green"), which is the clause working. The implementation reworded the comment to *describe* both literals instead of restating them, and added a note in the file saying why. **Anyone re-running this script must keep each literal unique in the file, comments included.** Both arms then went red, and the restore was byte-identical.**

> **DEVIATION (implementation, 2026-09-03): Assumed the taste-write diagnostic can use `CHECKPOINT_STATUS_COPY` (§ 3.11 implies a visible non-authority diagnostic). That table is keyed by the closed `CheckpointStatusCodeV1` union and is gated by `copy.checkpoint.policy.test.ts`, which the orchestrator's integration lane owns — adding a code there is that lane's edit, not this one's. The implementation exports `AGENT_INSTANT_TASTE_MEMORY_UNAVAILABLE_COPY` from `workspace/copy.ts` instead and passes it to `setCheckpointStatus`, which takes a plain string. The sentence carries no authority: the operator's Keep already happened and what was lost is an aggregate count, not a decision.**

> **DEVIATION (implementation, 2026-09-03) — ONE EDIT OUTSIDE THE § 8 LIST, FLAGGED FOR THE ORCHESTRATOR: Assumed § 8's Half A list covers everything needed to make the run-history frame group reachable. It does not. CR1's one chip host is rendered by `AgentCanvasReplyHost` inside src/ui/automation/agentRun/run/AgentRunDecisionRegion.tsx, which is on neither half's list, so a group published from `AgentRunWorkspace.tsx` had nowhere to go and the whole visible surface would have shipped dormant — the outcome AGENTS.md's dormant-code rule exists to prevent. The implementation makes exactly three additive changes there: two optional props (`instantFrameGroup`, `instantSelectedFrameId`) threaded to `AgentCanvasReplyHost`, the group appended after cr3's strength group in the existing `frameGroups` array, and `selectedFrameId={instantSelectedFrameId ?? canvasReply.frame}`. Both props default to `null`, so every existing caller renders the identical tree. `AgentRunDecisionRegion.membership.test.ts` and `AgentRunDecisionPresentation.test.tsx` stay green. If the orchestrator would rather own this seam, revert those fifteen lines; nothing else in Half A depends on them.**

> **DEVIATION (implementation, 2026-09-03) — A MOUNT POINT THAT DOES NOT EXIST YET: CR1's chip host renders only while `canvasReply !== null`, i.e. while a proposal or plan is pending review (AgentRunDecisionRegion.tsx). An admitted Instant window is precisely the state in which nothing is pending, so during ordinary Instant work there is no host on screen and the run-history group — hold-to-compare, the "Rewind to This Point…" action, the frames — has nowhere to render. Half A publishes the group and the selection correctly, and the History row badge (the other half of the mounted surface) IS live and user-visible on every agent row. Making the host visible without a pending proposal is a change to CR1's own render condition, which north-star § 11 item 2 reserves to the orchestrator; this lane does not make it and does not fork a second chip. Handed up.**

> **DEVIATION (implementation, 2026-09-03): Assumed § 3.4's inspect-read auto-approval is reachable on an ordinary keyless run. Its own conjunct "the active accepted plan lists the read", restated by ADR 0070 decision 2 as "closed inspect reads needed by the accepted plan", means a run with no live approved plan has no list — so `listedByAcceptedPlan` is false and every read pauses, which is exactly today's behaviour and not a regression. The implementation wires the arm honestly (`instantWindowAdmitsReadOfPlanStep`, gated on the approved plan step's tool matching the proposal's, over a named two-member closed set `gimpshop.inspect_image` / `gimpshop.inspect_rect`) and fails closed elsewhere. **Consequence worth the owner's attention: on a plan-less keyless Instant run the agent still pauses for every inspect read, so the posture removes the per-EDIT pause but not the per-READ one.** Widening it is an ADR 0070 amendment, not an implementation choice.**

> **DEVIATION (implementation, 2026-09-03): Assumed the posture control's placement is free. This lane's brief pins it — "a radiogroup + Run Instantly before the goal" — so `AgentInstantPostureControl` mounts above `GoalComposer` in `AgentRunIntakeRegion`, not in the primary-action position beside Prepare. The button is disabled until the goal is non-empty, so the order reads: choose the posture, type the goal, press. § 3.2 constrains the control's content and not its position, so this is a recorded choice rather than a conflict.**

> **DEVIATION (implementation, 2026-09-03): Assumed § 8's negative list ("tests/e2e/** during Half A or Half B") is absolute. This lane's brief explicitly instructs it to write `tests/e2e/instant-local.agent-run.browser.spec.ts` and hand it up UNRUN — the filename § 10.3 fixed, with the discriminator on the left so `playwright.agent.config.ts`'s regex actually collects it. The file is written, typechecked, linted, and NOT RUN; its header says so in the first paragraph. The orchestrator's e2e lane owns running it and owns every other file under `tests/e2e/`.**

> **DEVIATION (implementation, 2026-09-03) — NOT BUILT, AND WHY: the § 3.5 child-window BOUNDARY re-admission is absent. A fifth proposal in an exhausted window is refused by `agentInstantWindowExhaustedV1` and falls back to the ordinary review, which is the safe half of § 3.5 ("no fifth mutation enters the old journal"); the automatic sequence that settles the child, clears its checkpoint, mints a fresh restore point and comparison checkpoint, and opens `windowIndex + 1` is not implemented. Explicit Keep DOES close the window, settle its marks and increment `windowIndex`, so a second window is reachable by the operator's own Keep followed by another `Run Instantly`. The gap is scheduling, not authority: nothing here can execute a fifth unreviewed edit. Handed up as follow-on work.**

> **DEVIATION (implementation, 2026-09-03) — § 3.2's "absent for every source but exact local-planner" was implemented against a settled source, and the source is not always settled:** the placement deviation above (posture before the goal) is kept, and the pin it broke was not a placement problem. `instantAvailability` read `effectiveRunSource`, which `resolveAgentRunSourceV1` (src/lib/automation/agent/local/agentLocalPlanner.ts:143-149) computes from `companionState === 'ready'` — so while the provider probe is still `checking`, `auto` resolves to `local-planner` PROVISIONALLY on a build that offers a provider source. Instant mounted its 245 px fieldset into what was about to be a Gemini intake and withdrew it when the probe answered. § 4.1's "byte-identical provider intake" is a claim about every frame, so the implementation adds `if (providerSourceOffered && companionState === 'checking') return null;` — the seat must be PROVEN keyless, not merely unrefuted. `companionState` always leaves `checking` (ready / incompatible / unavailable), so this withholds the control rather than withholding it forever, and a build with no provider source at all never enters the branch. The visible consequence of the flash was that at 390 × 720 it pushed the goal field under the fold, so the workspace's own focus-then-`scrollIntoView` (AgentWorkspaceShell.tsx:112-113) left the drawer scrolled 117 px and the landed first-screen pin (tests/e2e/agent-run.browser.spec.ts:1169) failed its `scrollAncestor.scrollTop === 0` clause. The pin was right; nothing in it was edited.

> **DEVIATION (implementation, 2026-09-03) — § 3.6's exit revoked the window but not the consent the gesture bought:** `runInstantly` prepares the exact preview as its internal awaited step and then writes the ORDINARY consent state (`consentGenerationRef`, `consentProfileRef`, `setConsented(true)`), which is correct — for that keyless window the gesture IS the consent. `exitInstantToAsk` dropped only the grant, so Ask resumed holding a preview the operator never pressed Prepare for, already consented for that generation; the intake came back reading "Refresh Exact Preview". § 3.6 says the exit revokes future Instant authority and hands the ordinary control back, and an inherited consent is neither. The exit now calls the existing `invalidatePreviewAuthority()` — the one seam that clears preview, transfer state, `consented` and every consent generation together — but only when no witnessed command is in flight, because § 3.6 lets that command finish rather than leave History half-published and it owns the preview generation it was dispatched under. The grant is revoked in both branches, so no following proposal auto-approves either way. This is browser-only ground: in jsdom `prepareExactPreview` cannot produce a preview, so the unit-level exit test passes with or without the fix, and only `tests/e2e/instant-local.agent-run.browser.spec.ts` sees it.

## CR4-mount implementation deviations (2026-09-03)

The lane the deviation "A MOUNT POINT THAT DOES NOT EXIST YET" above handed up, decided by the
orchestrator as north-star § 11.21 and implemented here. It closes that deviation: the host now
renders for a live run-history group, so Half B's frames, cr4-host's hold-to-compare and the
two-press rewind are on screen during ordinary Instant work.

> **DEVIATION (implementation, 2026-09-03): § 11.21 says the host renders while "an Instant window is admitted OR its marks are unsettled", and the second clause is not a separately reachable state in the landed code.** Every path that settles marks also drops the grant (`keepReviewedResult`'s Instant branch, the ledger observer's foreign-commit branch, `confirmInstantRewind`), and the one path that drops the grant WITHOUT settling — `exitInstantToAsk` — also calls `releaseInstantWindow`, which releases the comparison checkpoint (`actions.releaseTransientComparisonCheckpoint(held.comparisonHandle)`, AgentRunWorkspace.tsx). With no grant, `auditionInstantCheckpoint` and `confirmInstantRewind` both return early and the checkpoint the hold reads is gone, so a host rendered there would carry a group whose label promises "hold to compare" over three dead affordances. The implementation therefore renders on a **live grant**, and states the equivalence rather than the disjunction: while the grant is live the marks are unsettled by construction. If a later lane wants the post-exit Keep-only seat, it needs a settlement path that survives the exit, not a looser render rule.

> **DEVIATION (implementation, 2026-09-03): § 4.3's "with zero edits the summary slot says *Instant is on*" is kept only where a host already exists.** § 11.21 is explicit that a window with zero witnessed edits shows no group and no host — there is nothing to keep, compare or rewind — so the run-history seat requires `instantEdits.length > 0`. Half A's behaviour is unchanged: when a review IS pending, cr1's host renders and Half A appends the group whatever its count, so the zero-edit "Instant is on" label still appears exactly where § 4.3 describes it. The two statements only ever met in a state that cannot occur.

> **DEVIATION (implementation, 2026-09-03) — THE STRIP'S THREE CONTROLS ARE UNREACHABLE ON THIS SEAT, AND THIS LANE WAS TOLD NOT TO CHANGE THAT. HANDED UP.** § 11.21 fixes the strip's primary as **Keep**, its second control as **Back to Review** only when a review is pending, and its third as Half A's exit; the brief also fixes "the strip's peek gate for the primary is unchanged". Those two sentences do not both hold today. The strip is rendered only while `peekActive` (`effectiveSheetMode === 'peek' && peekHost !== null`), and peek is requested only by a registered canvas-reply owner: `AgentWorkspaceShell` computes `peekRequested = sheetPresentation && peekRegistration !== null && peekRegistration.active`, and the sole `registerPeek` caller is the `canvasReplyOffer` effect in `AgentRunWorkspace.tsx`. This seat is by definition the state with no such offer, so on every viewport reachable today the run-history host renders its DESKTOP form: the chip, the group's summary line, the listbox, the group's own `Rewind to This Point…` action, and the caller's sentence. `Keep`, `Back to Review` and the exit slot are supplied to the host and render nowhere. They are implemented and proven under an injected peek context (`AgentCanvasReplyControls.test.tsx`), and the honest browser truth is pinned in the new e2e scenario. **Making them reachable means teaching peek about a non-proposal owner, which is a change to CR1's peek substrate and therefore an orchestrator decision — the same boundary the "MOUNT POINT" deviation ran into.** Two consequences the owner should see: on a phone during ordinary Instant work the person can compare and rewind but cannot press Keep from the chip (the result card's Keep Result is still the reachable one, and it settles the same window through the same path); and `Back to Review` is currently unreachable in every state, because the only state that would render it — a review pending with no canvas frame — also fails to enter peek.

> **DEVIATION (implementation, 2026-09-03): Keep is ONE settlement path, so the four statements moved rather than being copied.** § 11.21 says the strip's Keep "settles the window's marks through Half A's existing Keep path — reuse it, never a second settlement path". `keepReviewedResult` cannot be called directly: it opens with an eligibility fence (`resultEligibilityRef`, an exact `latest === eligibility.command` identity, no live controller) that is false during ordinary Instant work, so the chip's Keep would have hit `keep-result-ineligible` and settled nothing. The implementation extracts the four statements that block already ran — `flushInstantVerdicts(settleKept())`, `windowIndex += 1`, `releaseInstantWindow()`, `childRunId = null` — into `settleInstantWindowKept()`, byte-for-byte and in the same order, returning the `instantParent` boolean `keepReviewedResult` has always computed. Both Keeps now call that one function; a second Keep settles nothing twice because it is a no-op with no live grant, and the result card's Keep is byte-identical in behaviour.

> **DEVIATION (implementation, 2026-09-03): the host needed two presentation changes after all.** § 8 admits `AgentCanvasReplyControls.tsx` "ONLY if the host itself needs a *no review, groups only* presentation (prefer no change)". It does, twice, and both are forced by copy rather than by layout. `onReturnToReview` becomes `(() => void) | null`: the fixed `Back to Review` renders only when it is non-null, and the body's Escape handler declines the key rather than preventing default over a handler that does not exist. And an optional `detail` prop replaces the desktop sentence, because `AGENT_CANVAS_REPLY_DETAIL_COPY` says "This is a local, uncommitted view of the exact proposal. Approve is still required." — every clause of which is false over applied, undoable agent edits. Nothing else about the host changed: one trigger, one listbox, one `primaryAction.onActivate` call site, the same peek gate, and `touchConsentInvariant.test.ts` clause 4's positional pins still hold. Clause 7 was added there to pin the new condition.

> **DEVIATION (implementation, 2026-09-03): the brief's pointers into `.codex/cr1-canvas-reply.md` are stale, and the render-precedence row went where the rule actually lives.** The brief cites "cr1 §3.3–§3.6 (host, strip composition contract, render-precedence matrix)"; those sections are the after-shape extraction, the mapper, and Cuts 1 and 2. The three subjects are §5.2 (the host), §4.3 (the strip), and §3.2 (the matrix). §3.2's matrix enumerates occupants of the CANVAS's one speculative source, and this lane adds no canvas occupant — the group's audition installs `previewHistorySnapshot` and `showTransientComparisonCheckpoint`, both already rows. What it adds is a second occupant of the one CHIP HOST, so `src/ui/canvas/transientDocumentPreviewWiring.contract.test.ts` gains a second table beside the first: six states, executed against the exported `agentInstantCanvasReplyHostV1` rule rather than asserted as source text, so a later lane's seat is a row here.

## CR4-mount e2e repair (2026-09-04)

The lane above handed `tests/e2e/instant-local.agent-run.browser.spec.ts` up UNRUN. Run for the
first time by the e2e lane, its § 11.21 scenario failed — and it was right to. Two shipped product
defects and one wrong fixture, all three measured in Chromium against
`playwright.agent.config.ts` / `chromium-agent-run`.

> **DEVIATION (implementation, 2026-09-04) — § 3.4's "dispatch only after the grant is published" never dispatched at all.** `runInstantly` (AgentRunWorkspace.tsx) awaited `prepareExactPreview()` and then called `await run()` inside the same closure. `run()` opens `const reviewedPreview = preview;` — React **state**, not a ref — and the closure `runInstantly` held was built on the render BEFORE the preview existed, so `reviewedPreview` was `null`, `run`'s own `!reviewedPreview` guard returned, and the admitted window saved its Library restore point, prepared its exact preview, wrote its consent and then applied nothing, ever. Instrumented in the browser: the single entry into `run()` reported `{"api":true,"sourceForRunReady":true,"executionAvailable":true,"goal":true,"reviewedPreview":"null","controller":false,"owner":null,"needsConsent":true,"authority":false}`. No unit test could see this — in jsdom `prepareExactPreview` cannot produce a preview at all, so `AgentRunWorkspace.instant.test.tsx` passes with or without a dispatch — and no e2e scenario asked for an edit until § 11.21's did. `runInstantly` now ARMS the exact generation it prepared (`instantDispatchGeneration`) and a new effect beside ADR 0023's plan-consent auto-continue spends it one render later, under `canRun`, which is strictly stronger than `run`'s own entry guards. The arm is cleared by the dispatch, by `releaseInstantWindow`, by `instantRevokingRef`, and by any newer preview generation, so one gesture can buy exactly one dispatch.

> **DEVIATION (implementation, 2026-09-04) — § 3.11's foreign-commit rule revoked the window on the window's OWN first edit.** With the dispatch restored, one edit applied and then Instant was gone: the posture snapped back to Ask, the grant was null, `instantEdits` was empty, and no group or host ever existed. A command reaches the native undo stack — and therefore the ledger observer's store subscription — during the executor's commit, while `markInstantCommand` runs later, at the proven boundary where the mutation checkpoint and the commit witness agree on the exact newly published top command. Reading "unmarked top command" as "hand edit" at push time is therefore false for precisely one command per edit: the agent's own. Measured: the observer reported `{"foreign":true,"grant":true,"added":1,"label":"Set Layer Properties"}`, and `markInstantCommand` then found `{"grant":false,"revoking":true}`. An arrival that lands while this run's own dispatch holds the flight (`controllerRef.current !== null || executionOwnerRef.current !== null` — the same expression `exitInstantToAsk` already calls "in flight") is now **latched** rather than judged, and the verdict is taken when "unmarked" finally means what § 3.11 says it means: on the next History change, and on every `stage` / `executionOwner` transition. Nothing is forgiven — a command still unmarked when the flight ends still revokes, and still through the one `revokeInstantOnForeignCommit` path the observer uses. The authority fence is untouched and independent: `agentInstantGrantAdmitsMutationV1` still refuses any proposal whose `documentGeneration` has moved.

> **DEVIATION (implementation, 2026-09-04): the § 11.21 scenario's own goal could never witness an edit.** It filled `make the layer a little more opaque`, which `agentGoalPreflight` classifies `outside-agent-run` and the local planner refuses as `goal-unmatched` — visible in the failure snapshot as "The on-device planner runs a small closed set of explicit non-destructive commands, and this goal is outside it." The scenario now uses `Set the active layer opacity to 50%.`, the closed-set phrasing the provider-free specs in `tests/e2e/agent-run.browser.spec.ts` already run on. The other four scenarios keep the unserved goal deliberately: with the dispatch restored they are now live windows whose turn refuses and applies nothing, which is exactly § 11.21's refusal half, and `an admitted window saves a restore point first` gained the browser pin that such a window renders no host.

## CR4-peek implementation deviations (2026-09-04)

The lane CR4-mount's blocker deviation ("THE STRIP'S THREE CONTROLS ARE UNREACHABLE ON THIS SEAT")
handed up, decided by the orchestrator as north-star §11.22 and implemented here. It closes that
blocker: peek's registration learns a second owner kind, the run-history seat asks for the strip
with it, and `Keep` is a labelled press on a phone for the first time. The substrate deviations —
the union, the Shell's registration set, the focus hand-off, the matrix column — are recorded in
`.codex/cr1-canvas-reply.md` § "CR4-peek implementation deviations", because the substrate is CR1's.

> **DEVIATION (implementation, 2026-09-04): the seat's condition is not re-derived for the registration; it IS `agentInstantCanvasReplyHostV1`.** § 11.22 says the owner is requested "while an admitted Instant window holds at least one witnessed edit and no review is pending", which is three facts already written down — as the exported rule CR4-mount built for the render gate. Re-stating them beside the registration would have created two definitions of one seat, and the first divergence would put a strip on screen with no host in it, or a host with no way to keep. `AgentRunWorkspace.tsx` therefore calls the same exported function with the same three values the decision region receives, and registers the `run-history` owner exactly when it returns non-null. The four release paths § 11.22 names — Keep, the exit, revocation, the group emptying — need no code of their own: each drops one of the rule's three inputs. One consequence worth stating: the rule mints a fresh frozen object per call, so the effects key off a boolean and a token string rather than the object, which as a dependency would re-register on every render.

> **DEVIATION (implementation, 2026-09-04): `instantKeep`'s admissibility expression moved out of the JSX, unchanged.** CR4-mount computed it inline at the `AgentRunDecisionRegion` call site. CR4-peek needs the same value to decide who owns the strip, and computing it twice is exactly the drift the deviation above refuses. It is now `instantStripKeep` in the run loop — the same three conjuncts in the same order (`instantAvailability !== null`, a live grant, `instantEdits.length > 0`) — read by the registration and passed to the region as the same prop. No behaviour changes; `touchConsentInvariant.test.ts` clause 8's positional pins on the region still hold.

> **DEVIATION (implementation, 2026-09-04): the two `toHaveCount(0)` assertions are kept on the DESKTOP scenario, with their meaning narrowed, and the positive scenario is new.** § 11.22 says they "are replaced by the positive scenario". Half of what they asserted has to survive: on the desktop column the review card carries the one approval control, the strip is peek-only, and neither `Keep` nor `Back to Review` may render there — that is `touchConsentInvariant.test.ts` clause 4's behavioural echo and it is still true after this lane. What is no longer true is the claim the surrounding block comment made — "on every viewport reachable today this host renders its DESKTOP form" — and that comment is rewritten. The positive proof is a new scenario, `the run-history seat reaches the phone strip, and Keep settles the window from it`: it sets up at the file's width, crosses the 900-px breakpoint with `setViewportSize` (the Hub/project-panel setup has its own narrow forms, and crossing mid-test also exercises cr1 §4.2's breakpoint rule), then asserts peek is non-modal with the review column `inert`, focus on the peek host and not on the primary, the strip's three slots (`Keep` primary, NO `Back to Review`, the exit third), the chip's unchanged `aria-haspopup="listbox"`, and that one press on `Keep` settles the window, leaves peek, hands focus to the Decide heading and takes Half A's exit with the grant. **Handed up UNRUN**, like the rest of this file: this lane is forbidden from running Playwright.

> **DEVIATION (implementation, 2026-09-04): `Back to Review` stays unreachable, and it is now unreachable by construction rather than by accident.** CR4-mount recorded that the only state that would render the fixed second control — a review pending with no canvas frame — also fails to enter peek. That is still the outcome, for a better reason: `agentInstantCanvasReplyHostV1` refuses the seat whenever `canvasReply` is non-null, so a pending review with a frame is CR1's, and a pending review whose frame is `idle`/`failed` still produces a non-null presentation and so still yields no run-history seat. The one remaining path is a single transient render in which a proposal exists but its presentation has not been written yet; the strip does not render in a state that lasts one render, and no lane should reach for it. If a later lane wants a reachable `Back to Review` on this seat, the honest fix is a review-pending seat of its own, not a looser host rule.

## CR4-peek e2e repair (2026-09-04)

CR4-peek handed its § 11.22 scenario up UNRUN, with two named suspicions. Run for the first time
under `playwright.agent.config.ts` / `chromium-agent-run`, **both suspicions were wrong and the
substrate held**: `expect(strip).toBeFocused()` on the peek host passed, and
`#agent-run-region-decision-heading` was the hand-back destination. So did peek entry, the
non-modal render with the review column `inert`, the strip's three slots, and Keep's settlement.
One assertion failed, and the product — not § 11.22 — is what it caught.

> **DEVIATION (implementation, 2026-09-04) — Keep's acknowledgement is destroyed ~20 ms after it appears, BY KEEP'S OWN RECEIPT. Flagged, not fixed: outside this lane's ownership.** `await expect(workspace).toContainText(AGENT_INSTANT_WINDOW_KEPT_COPY)` timed out at 15 s against "The recovery checkpoint in Jobs now covers this run's progress, and nothing in your document changed." The acknowledgement is not missing: the trace's `after@call@81` DOM snapshot (immediately after the press) carries it, `before@call@83` (22 ms later) carries `Saving a local recovery checkpoint…`, and `before@call@85` the settled `checkpoint-saved`. `checkpointStatus` is ONE `role="status"` line multiplexing decision acknowledgements and background auto-save chatter, and `keepInstantWindow` (AgentRunWorkspace.tsx) ends with `addTimeline('instant-window-kept', 'ok')` while `timeline.length` is a dependency of the safe-boundary auto-checkpoint effect — so Keep's own receipt re-fires the save that overwrites Keep's own sentence. **The exit escapes this only by accident**: `exitInstantToAsk` calls `invalidatePreviewAuthority()`, which clears `preview`, which makes `safeBoundary` false — which is why `the exit revokes the window and hands the ordinary control back` passes with the same shape. It is not CR4's defect and not this seat's: `keepReviewedResult` sets its acknowledgement and then calls `addTimeline('result-kept', 'ok')` at a live safe boundary too, so the desktop result-card Keep loses its confirmation the same way. Human cost, worst on the phone seat where the strip vanishes on the press: the one settlement control in the product produces no durable confirmation, and the sentence that replaces it says "nothing in your document changed" directly after agent edits were settled. The honest fix is a separate acknowledgement channel from the auto-save's, or ordering the receipt before the acknowledgement; both touch `keepInstantWindow` / the safe-boundary effect, which are outside CR4-peek's § 8 file ownership. **Handed to the orchestrator.**

> **DEVIATION (implementation, 2026-09-04): the acknowledgement is now asserted as an EMISSION, not as a state.** No retrying matcher can sample a value with a 20 ms lifetime, and `docs/agents/e2e-discipline.md` § 2 forbids the sleep that would try. The scenario installs a `MutationObserver` over the `role="status"` line on quiet ground BEFORE the press (`recordRunStatusLine`) and polls the recorded transitions afterwards, which is a real signal for a value that appears and leaves rather than a sample of one that stays. It keeps the assertion's whole discriminating power — `keepInstantWindow` is the only thing in the product that emits that sentence, so it separates Keep from the exit and from a bare `releaseInstantWindow` that dropped the grant without settling the marks — while asserting nothing about how long the sentence survives, so it stays true unchanged once the defect above is fixed. `runStatusLine` returns `[]` rather than throwing on the missing global, because `expect.poll` retries a mismatched return and not a thrown error. A durable discriminator stands beside it: settling leaves the posture the person chose selected, where the exit flips it to Ask.

## CR4-window implementation deviations (2026-09-04)

The lane north-star § 11.23 and § 11.24 opened, after CR4-mount's browser repair proved two Half A
defects and flagged a third from source. Everything below was measured in Chromium under
`playwright.agent.config.ts` / `chromium-agent-run`; this lane is the one allowed to run Playwright
because every defect here is invisible in jsdom.

> **DEVIATION (implementation, 2026-09-04) — § 11.23 named ONE defect and there were THREE, each of which alone reduces the window to a single edit.** The generation fence is the one the decision names and it is real: `agentInstantGrantAdmitsMutationV1` fenced on the `documentGeneration` fixed at admission, and every applied edit publishes a new one. But fixing it changes nothing on its own, because two more sat in front of it. **(a) The plan fence.** Admission necessarily completes before any ADR 0013 plan exists (§ 3.3 awaits the durable restore, and the plan is offered on the child's first turn), so a grant is minted carrying `'goal:<text>'` — while Half A's `instantPlanDigest` returned `'plan:<status>:<cursor>:<goal>'` the moment a plan went live. Those two strings never match, so an admitted window refused its own FIRST plan step and every step after it. **(b) The relief order.** `deferredToMilestone` asked its three relief sources with `||`, Instant last, and every plan step is plan-deferrable by construction (`agentRunPlan.ts` refuses `plan-step-forbidden` otherwise) — so on a plan run Instant's arm was never evaluated at all: the window never latched its child run id, `markInstantCommand` returned early on the latch, and the § 3.11 observer then read the window's own unmarked edit as a hand edit and revoked it. Instrumented before the fix, on a four-step keyless plan: after `Approve Plan` one edit landed, the posture snapped back to Ask, the grant was gone, and no run-history group ever existed. All three are fixed here; the browser proof needs all three.

> **DEVIATION (implementation, 2026-09-04) — the four-edit route is an approved multi-step PLAN, and it is the only one the landed planner has.** § 11.23's brief offered a choice ("a multi-step keyless plan, or four successive goals typed while the window is live — state which and why"). It is the plan, because the alternative does not exist: `planLocalTurn` emits exactly ONE mutating proposal per plan-less goal and then finishes at `complete` once that edit is committed and visually verified, and a new goal is a new child run with a new run id and a new fence, which § 3.5 calls a new window and ADR 0070 decision 4 gives its own restore point. Four edits inside ONE window over ONE admission is therefore reachable only through `planSteppedLocalTurn` — composite recipes, CR2 preset routes, ADR 0024 partitions and ADR 0027 syntheses all funnel through it. The scenario uses a four-clause ADR 0027 synthesis whose clauses each carry an EMPTY inspection group (sepia, posterize, solarize, invert), so the plan is four mutation steps with no baseline read in front of them — which also keeps § 3.4's plan-listed inspect read out of the proof, since that arm is a separate claim.

> **DEVIATION (implementation, 2026-09-04): the window's plan fence is the plan's IDENTITY, and it is taken once.** Half A's digest joined the live plan's `status` and `cursor`, so that "advancing or tearing down a plan drifts the fence exactly as a changed goal does". Advancing is not drift — it is the plan doing exactly what the operator approved — and completing is not either; the fourth step of a four-step plan sets `status: 'completed'` BEFORE the probe runs, so a status-bearing digest refuses the very last edit of every plan. The digest is now `'plan:<runId>:<proposedAtMs>:<teardownCode ?? live>:<goal>'`, sliced to the 256 the grant's own `boundedText` admits with the identity first. What still drifts it is what `agentRunPlan.ts` itself calls drift: a teardown. And because a grant is minted before any plan exists, one new pure transition moves the fence from the goal onto the accepted plan — `advanceAgentInstantGrantPlanFenceV1`, which refuses a second plan (`planFenceRebound`), refuses any window that has already spent a slot, and refuses an empty or unchanged digest. Every refusal returns the grant unchanged, so the window keeps the fence it was admitted with and its next proposal takes the ordinary review.

> **DEVIATION (implementation, 2026-09-04): Instant is asked FIRST among the three relief sources, and its answer is now RECORDED rather than re-derived.** The three arms are pure booleans, so the order cannot change the value of the disjunction — only which of them is evaluated, and evaluating Instant's is what latches the child run id the mark needs. The ADR 0014 policy guard stays exactly where it was, leading the whole expression, so a Block or a stored `ask` still wins over an admitted window; the composition-order comment's rule ("add relief sources inside it, never beside it") is unchanged and unbroken. `instantWindowAdmitsProposal` writes its answer to `instantAdmittedProposalRef`, and `markInstantCommand` requires it: the mark runs several awaits later, at the commit boundary, by which time the generation the admission fenced on has already moved, so re-deciding there could only re-fence or guess. This states directly what Half A's own comment asked for ("ADR 0010 allowlist and ADR 0013 plan deferrals … must not gain a mark") and the child-run latch was standing in for. **One note for whoever wires AX26's `tightenAgentRunPlanEvaluationV1`:** that post-filter has no consumer today — `AgentRunWorkspace.tsx` never sees an `AgentPlanEditV1` — so a per-step `review-now` posture reaches nothing, and this reorder can regress nothing. When it IS wired it must tighten the composed value, not just the plan arm, or an admitted window would relieve a step the operator marked for exact review.

> **DEVIATION (implementation, 2026-09-04): the second pause cause is the CONSENT on the post-commit preview, not the preview, and the arm is narrowed to the plan's own next mutating step.** A deferred edit already prepares a fresh exact preview (`purpose: 'post-commit-review'`) and then parks at `paused` because that preview is unconsented — the missing press is `Review & Continue`. Inside a window the gesture already bought that: ADR 0070 decision 5, and the ADR 0023 / 0061 amendment counting it "to one child window and at most four mutations", which is only true if the window's own next step rides it. So the window arms the same dispatch `runInstantly` arms, through one shared `armInstantWindowDispatch`. **It arms only when the pending step of the approved plan is still a mutating one.** Without that term the arm carried the run past its LAST edit into the planner's own verify/finish turn, which pauses for a review of its own — so a one-edit window traded this pause for a different one and lost § 11.22's run-history seat (which exists only while nothing is pending) in the bargain. Measured: the phone strip came back carrying `Back to Review`, and the cr4-peek scenario went red. A plan-less window has no next step by construction, so it parks exactly as it did before this lane.

> **DEVIATION (implementation, 2026-09-04): an EXHAUSTED window hands the ordinary consent surfaces back, because § 3.5 says it must and because nothing else can move the run.** Half A suppressed `Prepare Exact Preview` and the consent checkbox for the life of the grant, which was indistinguishable from "while the window has slots" only because the landed window could never spend more than one. With four spendable, the fifth proposal reached a state Half A never could: a live grant that relieves nothing, a hidden consent checkbox, and a DISABLED `Review & Continue` — an operator stuck until they pressed the exit. Measured in Chromium on a five-step plan. `admittedInstantChild` is now `instantGrant !== null && !agentInstantWindowExhaustedV1(instantGrant)` at both call sites; the exit stays visible on the grant alone (ADR 0070 decision 6), and the returned checkbox is exactly what § 3.5's "falls back to Ask" looks like.

> **DEVIATION (implementation, 2026-09-04): there is no `Edits 4/4` surface, and the group label is the counter.** § 11.23's brief asks the four-edit scenario to show `Edits 4/4`. Nothing in the tree renders that string, or any other rendering of `remainingUnreviewedMutations` — the value has no UI reader at all (`grep -rn remainingUnreviewedMutations src/` outside `agentInstantSession.ts` returns nothing). The count the operator actually sees is `agentInstantRunHistoryGroupLabelV1`, which the same sentence of the brief also names, so the scenario asserts "4 agent edits · undoable · hold to compare" and the four `Agent edit N` frames under the chip. Adding a slot meter would be a new surface, not this lane's.

> **DEVIATION (implementation, 2026-09-04): an Instant run writes TWO Library versions, not the one ADR 0070 decision 3 describes. Flagged, not fixed — outside § 8.** Decision 3 says "the client must atomically save exactly one editable Library version". The awaited admission coordinator saves one (§ 3.3), and AX21's ordinary per-run-id trigger (`AgentRunRestorePoint.tsx`) then saves another when the child reaches `requesting` — which Half A's own planning deviation deliberately left running unchanged ("the ordinary AX21 trigger keeps its existing non-blocking behavior"). Measured: `versionsBefore + 2` after a four-edit window, stable, and NOT four — the number that matters for § 11.23 is that four edits bought no third, so nothing in the window re-admitted. The cost is two of the five capacity slots per Instant run, which brings `version-slots-full` twice as close. The fix belongs to whoever owns `AgentRunRestorePoint.tsx`: either the AX21 trigger skips a run whose window already minted, or the admission adopts AX21's point instead of writing its own.

> **DEVIATION (implementation, 2026-09-04) — § 11.24's fix is a second live region, and the JSX it needed is NOT in `AgentRunWorkspace.tsx`.** The brief's ownership names "the status-line JSX in `AgentRunWorkspace.tsx`"; the one `role="status"` line is rendered by `AgentRunStreamRegion.tsx`, which the workspace passes `checkpointStatus` to as a prop. The brief's other sanctioned option — "order the receipt before the acknowledgement" — cannot work: `addTimeline` and `setCheckpointStatus` batch into ONE render, and the safe-boundary effect then runs after that render's commit and sets `checkpoint-saving` synchronously, so no ordering inside the handler survives it. So the fix is ADR 0023's own rule applied: a second `role="status"` for a second purpose. `AgentRunWorkspace.tsx` gains `decisionStatus`, `AgentRunStreamRegion.tsx` gains one optional prop and one conditional `<p role="status" data-agent-run-decision-status>` above the existing line, and the auto-save cannot reach it. Four acknowledgements moved: both Keeps (`keepInstantWindow`, and `keepReviewedResult`'s four outcomes including `keep-result-ineligible`, which `setResultConversation(null)` re-fires the same save through) and both branches of the Instant exit — the exit's IN-FLIGHT branch has the identical defect, escaping it only in the immediate branch and only because `invalidatePreviewAuthority()` clears `preview` and so makes `safeBoundary` false. Everything else stays on `checkpointStatus`, which is now only the checkpoint's.

> **DEVIATION (implementation, 2026-09-04): cr4-peek's phone scenario asserts persistence AND emission, not one instead of the other.** § 11.24 says to change the assertion "back to asserting it PERSISTS, keeping the MutationObserver pattern for the transition". Both are kept, deliberately: `recordRunStatusLine`'s transition poll is the only assertion that would still pass if the sentence went back to being destroyed 20 ms after it appears, so dropping it would let a regression read as a plain absence rather than as a race. The scenario now polls the recorded transitions, then asserts `toContainText` on the workspace, then pins the sentence to the decision line by its own attribute. There is no desktop Keep pin in this file to change — the § 11.21 scenario asserts `Keep` has count 0 on the desktop column, which is still true — but the desktop result card's Keep goes through `keepReviewedResult`, which now writes the same channel.

> **DEVIATION (implementation, 2026-09-04) — ADR 0070's words do NOT need an amendment, but two of them are in tension and the orchestrator should see which reading this lane took.** (1) The **ADR 0023 / 0061 amendment** says the window's preview consent is "counted to one child window and at most four mutations" and also revoked "on any fresh visual-preview requirement". Every one of those four mutations requires a fresh post-commit preview, so on the second reading the count is dead text and the window is one edit — which is the defect § 11.23 exists to fix. This lane takes the first reading: the consent covers the previews the window itself prepares for its own next admitted step, bounded by the window's remaining slots, and dies with the window (exit, revocation, teardown, exhaustion). The second reading still governs a preview required for anything else, because nothing else is armed. (2) **Decision 3's "exactly one editable Library version"** is not what an Instant run writes — see the two-versions deviation above. Neither is an ADR edit this lane may make; both are recorded here so the amendment order can decide.

## CR4-restore implementation deviations (2026-09-04)

The lane north-star § 11.25 opened, after CR4-window measured that an Instant run writes TWO
Library versions against ADR 0070 decision 3's "exactly one". Everything below was measured in
Chromium under `playwright.agent.config.ts` / `chromium-agent-run`, in a worktree whose
`node_modules` is a copy (`docs/agents/e2e-discipline.md` § 4); the count is only real in the real
Library, so this lane is one of the ones allowed to run Playwright.

> **DEVIATION (implementation, 2026-09-04): the brief's "add the version id if absent" was not needed — the admission proof ALREADY carries the minted version's identity, and the id that is genuinely missing is the RUN's.** The grant carries `restorePoint: AgentRunRestorePointV1`, which is the record the capacity-safe write produced (`projectId` / `refId` / `tileDocumentId` / `revisionAtCapture` / `fidelity`), so no field was added to `agentRunRestorePoint.ts` and its exact-record parser, its seven required names and every persisted run-history row are untouched. What the proof cannot carry is the run id it belongs to: `runInstantly` mints `childRunId` BEFORE `run()` mints `runIdRef.current` (they are different strings), and AX21's trigger fires at stage `requesting` — after `run()` mints the run id and *before* the first proposal latches `instantChildRunIdRef` (`AgentRunWorkspace.tsx`, `instantWindowAdmitsProposal`). So neither existing binding can answer "is this that run?" at the moment the trigger asks. The lane adds `instantAdmissionRestoreRef`, published when the grant is published and dropped inside `releaseInstantWindow`, and a stable `readAdmittedInstantRestorePoint(runId)` whose claim is taken ONCE: the first run id to ask while the window's proof stands takes it, every other id gets `null` and mints its own version.

> **DEVIATION (implementation, 2026-09-04): the threading crosses `AgentRunHistoryRegion.tsx`, which the brief's read list did not name.** `<AgentRunRestorePoint>` is mounted by `run/AgentRunHistoryRegion.tsx`, not by the workspace directly (AX21 put it there so the notice renders outside the collapsed ledger portal, and `AgentRunHistoryRegion.membership.test.ts` pins that mount). The new prop therefore rides the same plain-prop route `stage` / `runIdRef` / `captureLibrarySnapshot` already ride — one optional prop declared, one prop passed, no decision taken in the region. It is the fourth `run/` file the brief's ownership line counts.

> **DEVIATION (implementation, 2026-09-04): the document half of the claim is proved in the TRIGGER, not in the workspace.** § 11.25 says "same run id, same document". The workspace can only answer the first half; the second is `getProjectDocumentLink(document.id)` resolving to the same `projectId`/`refId` the point names — the same in-memory linkage the mint itself resolves — so `admittedPointTracksLiveDocument` lives beside the mint it guards. A proof that survives the run-id claim but points at a different tracked ref, or at a document tracked nowhere, is not adopted and the ordinary mint decides, refusal copy included.

> **DEVIATION (implementation, 2026-09-04): the two-versions defect had a SECOND, user-visible face nobody had measured — the second write does not always succeed, and when it fails it calls a protected run unprotected.** With the adoption branch neutralised, the new one-edit scenario does NOT reach `versionsBefore + 2`: it stays at `+1` and goes red on the NOTICE instead, because AX21's mint fences its capture on the exact document object and revision and the window's own edit is already in flight, so it refuses `capture-failed` and renders "This run is not snapshot-protected — the pre-run capture failed, so no version was saved." over a document whose pre-run version the admission had saved seconds earlier. The `+2` CR4-window measured is the PLAN route, where `Approve Plan` leaves the document quiescent long enough for the second write to land; the four-edit scenario fails at `Received: 2` under the same mutation. Both reds are the same defect: a second write that either costs a capacity slot or lies about the first. Adoption cures both, because the notice now reports the version that actually exists.

> **DEVIATION (implementation, 2026-09-04): `four keyless edits apply in one window, over one restore point` changed one assertion and one paragraph, and that is the only pre-existing scenario touched.** Its `versionsBefore + 2` was CR4-window's honest record of the defect; it is `+ 1` now, with the comment rewritten to say which lane moved it and why. Two scenarios are added — `one Instant window leaves exactly one new Library version` (the cheap one-edit gate, which waits on the restore-point notice so the count is settled rather than early) and `an ordinary consented run still saves exactly one restore point` (the pin the fix owes every non-Instant run, red under the widened branch). The whole file is green: 12 passed, 30.0 s.

## RENAME / pin-rewrite lane deviations (2026-09-04)

The orchestrator's integration lane (§ 8 "Orchestrator RENAME / pin-rewrite lane owns", north-star
§ 11 items 10 and 11), run after the whole cr4 train — Half B, Half A, host, mount, peek, window,
restore — rather than after Half A as § 1.14's revision first placed it. Every e2e file it touched
is handed up UNRUN; the orchestrator's gate owns their first execution.

> **DEVIATION (implementation, 2026-09-04) — § 1.14's central estimate is FALSE, and the measurement replaces it. "Expectation-only changes in **82** of the 85 existing unit/component test files" was written on 2026-09-03, before Half A landed.** What Half A actually shipped is recorded in its own PLAN entry: "Provider and Ask consent are unchanged and byte-identical (the two consent sentences in `copy.ts` untouched)". A posture that ADDS a third seat and changes neither of the first two owes those two seats' pins nothing. Measured on this tree, at `a2bfbde5`: the inventory is now **87** files (the spec's 85 plus `AgentRunWorkspace.instant.test.tsx` and `proposal/AgentCanvasReplyControls.test.tsx`, both added by the cr4 train; none of the 85 has gone), and all 87 run green in three batches — 30 + 30 + 27 files, **1,448 tests**, zero failures, before this lane changed anything. So **no expectation in any of them was rewritten**, and rewriting them would have been churn over a premise the train had already falsified. Only 13 of the 87 drive the consent checkbox at all (`agent-run-interactive-s-consent`), and 12 of those are the `AgentRunWorkspace.*` family.
>
> **What the lane owed instead, and did.** The ambiguity a third seat really introduces is that "the consent checkbox is absent" now has TWO causes — no live preview, or an admitted Instant window — and a pin that asserts absence without naming which one would pass for the wrong reason. That is closed ONCE, structurally, in two places, rather than restated 87 times: (a) the e2e helper split, where each helper asserts the other seat's surfaces are absent (`prepareAndRunProviderGoal` ticks a checkbox named `agentRunDirectProviderConsentSentenceV1('Google Gemini', …)`; `runInstantLocalGoal` proves neither consent surface exists); and (b) **AX33 clause 10**, which pins that the checkbox has one declaration and exactly one suppression condition, and that the condition is `admittedInstantChild`. With that clause standing, "absent" in a fixture with no grant can only mean the ordinary cause, which is what an 87-file restatement would have asserted one fixture at a time and more weakly.

> **DEVIATION (implementation, 2026-09-04) — the e2e inventory is 15 files, not 14, and one of them must not be edited.** § 1.14's union is reproduced exactly on this tree (`grep -l consent tests/e2e/*.ts` → 13, the exact `Prepare Exact Preview` search → 9, union 15): the spec's 14 plus `instant-local.agent-run.browser.spec.ts`, which the cr4 train created. **`tests/e2e/live-gemini-evidence-publication.ts` is SHA-pinned in `scripts/check-docs.ts` (:194, :205)** — editing it means editing the pin, which is a deliberate act on a billed-live-evaluation source and not a side effect of a rename. It needs no edit: its consent vocabulary is the provider seat's, which this program did not touch. Two files were edited (`agent-run.browser.spec.ts`, `instant-local.agent-run.browser.spec.ts`) and thirteen were read and left alone, each because its consent or Prepare pin is a provider or Ask pin that the Instant posture does not reach.

> **DEVIATION (implementation, 2026-09-04) — Half B's first handed-up browser scenario CANNOT be written, because the Backslash hold is not reachable in the product. Handed up, not worked around.** § 5.3's hold is built and unit-tested on both halves — `agentRunKeymap.ts` declares `compare-run-checkpoint` on `Backslash` behind the `run-checkpoint-comparison` gate (:228-235) and `resolveAgentRunKeyReleaseV1` is its release half (:604-634); `useAgentRunKeyboard.ts` exposes `onCompareRunCheckpoint`, `onReleaseRunCheckpoint`, `runCheckpointComparisonAvailable` and an `onKeyUp` (:26-33, :49-50, :245-270). **Nothing supplies any of them.** `AgentRunWorkspace.tsx` calls the hook with a state object that has no `runCheckpointComparisonAvailable` and a handler object with neither hold handler (:10765-10803), so the gate reads `state.runCheckpointComparisonAvailable === true` → `false` and the keystroke resolves to nothing; and the workspace binds `onKeyDown={keyboard.onKeyDown}` at :10834 and **binds `keyboard.onKeyUp` nowhere in the tree** (`grep -n keyboard src/ui/automation/agentRun/AgentRunWorkspace.tsx` → four hits, none of them the release). A scenario asserting the hold would be red on a defect this lane may not fix (product logic in Half A's file; § 8's own sentence forbids this lane changing product logic), and a scenario asserting Backslash does nothing would pin the defect as correct. So neither was written. **The other four handed-up scenarios were**, plus a fifth that already existed. The chip-host hold IS reachable and is what they exercise.

> **DEVIATION (implementation, 2026-09-04): "refusal-at-five applies no edit" was already landed and run, so it is not written twice.** The brief lists it among Half B's four; `a full version history refuses admission and applies no edit` in `instant-local.agent-run.browser.spec.ts` is exactly that scenario — it fills all five slots through the ordinary versioning path, presses `Run Instantly`, and asserts the fixed refusal sentence, the `version-slots-full` detail, `editorFacts` byte-identical, no sixth version, and Ask back on screen. It is one of the twelve the cr4-restore lane ran green on 2026-09-04. It is also the one admitted-window scenario in the file that deliberately does NOT call `runInstantLocalGoal`: the helper waits on an exit control that a refused admission never publishes, and that timeout is the correct failure rather than something to branch around.

> **DEVIATION (implementation, 2026-09-04): the `copy.ts` SECTION MAP promised navigation it did not have — SIX of its eight banners were inside the doc comment that follows them.** The brief says "keep its banners current"; they were not current, they were unreachable as banners. `/**` opened, then `// ── N. …` on the next line, then the comment's real first sentence — so `AGENT_CANVAS_REPLY_DETAIL_COPY`'s doc comment opened on a section title and its "The sentence above" pointed at that title instead of at `AGENT_PROPOSAL_PREVIEW_NO_AUTHORITY_COPY`, the constant it means. Sections 2, 3, 4, 5, 6 and 8 are moved to top level; 1 and 7 were already there. **Grep cannot find this class of defect** — the buried line and the real one are the same characters in the same column — so the guard added to `copy.policy.test.ts` reads comment ranges out of the parse tree instead. That is what turned four found by eye into six.

> **DEVIATION (implementation, 2026-09-04): the final `copy.policy.test.ts` pass found one real defect and one uncovered channel, and both are fixed here.** (1) **Two declarations of one sentence.** `AGENT_INSTANT_ADMISSION_REFUSAL_DETAIL_COPY`'s `source-not-local` and `provider-transport-present` carried two hand-copies of "Instant is available only on the on-device planner, with no provider connected." — the failure the checkpoint table's own distinctness test exists to catch, on a table that had no such test. They now read one exported constant, the shape `policy-blocked` and `persisted-ask-not-overridable` already had; no rendered byte changes, and the identical copy stays identical on purpose because the two proofs have one remedy. (2) **`setDecisionStatus` escaped the inline-sentence scan for a whole landing.** CR4-window added the § 11.24 decision channel by adding a third setter; `copy.checkpoint.policy.test.ts` scanned two by name. It now scans a named list, and a new test derives that list's coverage from usage — any setter handed a value out of `CHECKPOINT_STATUS_COPY` or `RECEIPT_FEEDBACK_COPY` must be in it. Deliberately narrower than "every `set…Status`": three Agent Run components own a local `status` string fed from neither table (`AgentCandidateContactSheet`, `AgentOutputWorkspace`, and `AgentExportRequestCard`, whose initial value is a hardcoded sentence). **That is a real pre-existing copy-ownership finding and it is handed up, not smuggled in behind a scan list.**

> **DEVIATION (implementation, 2026-09-04): the AX33 scan list was five surfaces short of the invariant's own sentence, and the biggest omission was the consent checkbox itself.** § 8 gives this lane "the exhaustive AX33 `touchConsentInvariant` scan list", and exhaustive is measured against "any review surface", not against the surfaces successive lanes happened to name. Added: **`AgentRunStreamRegion.tsx`**, which renders `agent-run-interactive-s-consent` — the oldest and most load-bearing consent control on the surface, never scanned (clause 10); **`AgentInstantPostureControl.tsx`**, where ADR 0070 makes the gesture the consent for a four-edit window (clause 11); **`AgentProposalStrengthRail.tsx`**, cr3b's rail and AX33 § 3.5's ONE declared narrowing under ADR 0069, whose carve-out until now lived only in its own doc comment — clause 12 bounds it to exactly three declared release routes, each gated on a pointer this rail captured, and to no other verb; **`PlanStepBoard.tsx`**, the file `PlanReviewCard`'s own handler justification points at and the scan had never read (clause 13); and **`CentaurTurnCard.tsx`** (ADR 0066), whose four presses include one that ends a run's ability to undo itself. `AgentRunDecisionRegion.tsx` stays scanned inline by clause 8 with its existing written justification. 29 cases became 49.

## CR4 hold scenarios — first browser run (2026-09-04)

The RENAME lane handed five hold/rewind scenarios up UNRUN in
`tests/e2e/instant-local.agent-run.browser.spec.ts`. The e2e lane ran all five under
`playwright.agent.config.ts` / `chromium-agent-run`. Three were green on the first run; the two
pointer-driven ones failed, and **neither failure was the product's**. The hold contract cr4-host
built blind in jsdom — capture at pointer-down, `onHoldEnd` exactly once across seven paths, a hold
that never clicks and never commits — holds up under real Chromium input, and both halves of it are
now proven by mutation rather than asserted.

> **DEVIATION (e2e, 2026-09-04) — both pointer scenarios failed on the SAME spec bug, and it was not the one their own comments predicted: `boundingBox()` neither scrolls nor complains.** Both scenarios read `trigger.boundingBox()` and pressed its centre with `page.mouse.move` + `page.mouse.down`. The run column is ~1700 px of content in a 1000 px viewport and the run-history chip sits below its fold, so the measured box was `{x: 997, y: 1711.9, w: 427, h: 44}` and the press landed on empty viewport at y ≈ 1734. No `pointerdown` ever reached the trigger, no hold ever began, and each scenario burned its 15 s expect timeout on `comparingHold` at the FIRST assertion — which is why the tab-switch scenario never even reached the `visibilityState` poll its comment was written to explain. The third hold scenario passed for the reason the other two failed: `locator.focus()` scrolls its element into view, and `locator.click()` (the drag and rewind scenarios) has full actionability. Both scenarios now gate the press on `await trigger.hover()` — a real signal, not a sleep: it scrolls, waits for the box to stop moving, and waits for the trigger to be the element that actually receives events at that point — and it runs on quiet ground, before the press. `a press released off the chip still ends the hold` needed nothing else and went green. **Mutation proof that it is not vacuous:** deleting `event.currentTarget.setPointerCapture?.(event.pointerId)` from `AgentCanvasReplyControls.tsx`'s `onTriggerPointerDown` turns it red at the `toHaveCount(0)` after the off-chip release (received 1 — the audition is stranded on the canvas with no press left to end it, exactly the failure the cr1 §11.16 capture-at-pointer-down deviation was written to prevent); restored byte-identically, sha256 `25e66a2cddd1a038c3becff1141cd7e3b966007bb233e42e7eb2b5fb39d3aebf`.

> **DEVIATION (e2e, 2026-09-04) — the hidden-tab scenario's own instruction is impossible, so the visibility notification is DRIVEN and everything around it stays real.** The scenario's comment demanded "a real second tab, never a redefinition of `document.visibilityState` dressed up as one", and used `page.context().newPage()` + `bringToFront()`. Measured against this repo's Playwright (1.61.1) on 2026-09-04, both in the suite and in a standalone two-page probe: `newPage()` opens a separate top-level **window**, not a tab in the current one, and activating one window does not occlude another — so the opener reports `visible` with an empty `visibilitychange` log after `bringToFront()`, **in headless AND in headed**. `Emulation.setPageVisibilityState` no longer exists in the protocol ("wasn't found"), and `Page.setWebLifecycleState('frozen')` leaves visibility untouched. There is no honest second tab to be had, so the scenario drives exactly one thing — the notification the browser itself would have delivered — by overriding `document.hidden`/`document.visibilityState` BEFORE dispatching a bubbling `visibilitychange` on `document`, and deletes the shadowing own-properties on the way back rather than freezing a lie. Everything the product does with it stays real: the press is a genuine captured pointer still physically down when the page goes hidden, a handler reading either property or listening on `window` is exercised unchanged, and the release afterwards is a real `mouse.up` through a real capture. What is no longer proven here is that Chromium fires the event when a tab is backgrounded; that is the browser's contract, not this product's, and the limitation is dated in the scenario's own doc-comment. **Mutation proof:** removing `document.addEventListener('visibilitychange', onVisibilityChange)` from the host turns the scenario red at the "the audition is already over" assertion (expected 0, received 1); restored byte-identically, same sha256 as above.

## CR4-hold implementation deviations (2026-09-04)

The lane that answers north-star § 11.26 — Half B's `Backslash` hold was built, unit-tested on both
halves, and supplied by nobody. Three lines of wiring in the Instant fork, one AX33 clause, three
jsdom cases and two browser scenarios, all run.

> **DEVIATION (implementation, 2026-09-04): the gate's second conjunct is ENTAILED by its first, so it is not written.** The brief specifies `runCheckpointComparisonAvailable` as "true only while a run checkpoint exists — Half B's Compositor resource — and the window is live or its marks unsettled". Measured on this tree: the checkpoint IS the grant. `releaseInstantWindow` (`AgentRunWorkspace.tsx`) nulls the grant and releases `held.comparisonHandle` in the same function, and the only other release is of a checkpoint whose admission went stale before it was ever published (the `instantAdmissionEpochRef` mismatch arm) — so `instantGrant !== null` and "an exact before-source exists" are one fact. The disjunct aimed at the exhausted window is entailed too: a window becomes exhausted only by spending four slots, and every spend pushes an entry onto `instantEdits` in the same callback, so `exhausted → instantEdits.length > 0` always. Written as specced, `instantGrant !== null && (instantChildRelieving || instantEdits.length > 0)` reduces to its first term, and the second half would have been dead logic that no mutation could turn red — the shape AGENTS.md's verification rules call an equivalent mutant. The gate is therefore `runCheckpointComparisonAvailable: instantGrant !== null,` with the entailment written above it. **Whether the texture still matches the canvas is deliberately NOT in the gate**: that is the presentation fence's question (Half B's second deviation), asked at show time inside `showTransientComparisonCheckpoint`, and a gate cannot answer it without re-deriving a fence it does not own.

> **DEVIATION (implementation, 2026-09-04): the hook's three members STAY optional.** § 8 lets this lane make one required "if a member must stop being optional". None must. `useAgentRunKeyboard` has exactly one production caller, and required members would buy nothing that "supplied by nobody" was not already free to be — the RENAME lane's finding was not that the members were optional, it was that no test looked at the supply site. Optional-and-defaulted-closed is also the fail-closed direction. What replaces the type-level pressure is AX33 **clause 14**, which reads `AgentRunWorkspace.tsx` as text and asserts the gate expression, both handler bindings, and exactly one `onKeyUp={keyboard.onKeyUp}` beside exactly one `onKeyDown={keyboard.onKeyDown}` — the cheap guard that fails first if the seam is dropped again — plus the two browser scenarios, which are the only proof that survives a rewrite of both.

> **DEVIATION (implementation, 2026-09-04): `blur` cannot be produced honestly either, and this was MEASURED rather than assumed.** The hidden-tab scenario's 2026-09-04 record covers `visibilitychange`; focus is a different signal, so it was probed separately under this repo's Playwright before the scenario was written — a page counting `window` `blur` events, a second page opened and `bringToFront()`-ed, the opener's count read back: **0**, against 1 for a dispatched `blur` on the same page. Playwright can no more deactivate a window than it can background a tab. `a hold the window loses focus mid-press restores exactly once` therefore dispatches the one notification the browser would have delivered and keeps everything around it real (a genuinely still-down key, the shipped handler, a real `keyboard.up` afterwards), and says so in its doc comment. The e2e-discipline playbook's trap 2 is the general form; this is its focus twin, and the measurement is recorded here rather than in the playbook because this lane does not own `docs/agents/**`.

> **DEVIATION (implementation, 2026-09-04): "restores exactly once" is proven in jsdom and only its consequence is proven in the browser.** A second restore is a second `showTransientComparisonCheckpoint(null)`, which produces no DOM transition, so no browser assertion can count it — the live region has already gone quiet. `AgentRunWorkspace.instant.test.tsx` counts the calls directly (`blur` mid-hold → exactly `[[null]]`; the keyup that follows → none), and the browser scenario proves the property that matters downstream: after the interrupted hold the surface is not wedged, the trailing keyup restores nothing a second time, and the next hold is the same hold.

> **NOT DONE, and stated: no case covers the hold over an EXHAUSTED window.** jsdom cannot reach a witnessed edit at this seam (the existing Half A cases say so), and the browser scenarios are taken over a one-edit window per the brief. With the gate reduced to `instantGrant !== null` this is a coverage gap and not a hole — the exhausted window still holds its grant, so the binding is live there by construction rather than by a term that could be deleted — but a lane that ever narrows the gate must add that case first. The natural home is `the window admits four and refuses the fifth`.
