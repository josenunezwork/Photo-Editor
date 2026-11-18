# cr6-marks-on-the-photo — The Photo Points Back

Look turns a blank keyless workspace into an answer drawn on the photograph: one deliberate press measures the current photo locally, places at most three honest findings where they were measured, and lets the person audition and apply one exact non-destructive correction without surrendering the canvas to a form. After an edit, the same canvas points to the few places that changed most and can explain which witnessed step contributed there. Every mark is temporary, every number comes from repository math, and no mark, caption, verdict, or persisted record gains execution authority.

## Binding lane rules

These rules bind the implementation lane that inherits this spec.

1. **READ FIRST, in order.**
   1. AGENTS.md in full, especially Directory layout, Session hygiene, Guardrails, the automation boundaries, and the copy conventions.
   2. PLAN.md § Open work.
   3. docs/agents/spec-authoring.md in full.
   4. .codex/north-star-canvas-reply.md in full.
   5. .codex/cr1-canvas-reply.md in full after CR1 lands, then this spec in full.
   6. docs/agents/bundle-audit.md § 5, docs/adr/0066-centaur-turn-human-step.md, docs/adr/0067-numeric-verification-evidence.md, and the orchestrator-minted ADR 0072 drafted in § 2 below.
2. **Do not edit PLAN.md or .codex/README.md.** Return the paste-ready PLAN paragraph and README row from § 13 in the implementation report. Do not edit AGENTS.md, CLAUDE.md, this spec, another CR spec, or an ADR.
3. **Ownership is absolute.** Edit only the positive paths in § 8. If current source makes another path necessary, stop, add the dated deviation to the implementation report, and ask the orchestrator to re-scope ownership.
4. **Spec-then-falsify.** Every file:line below is a planning hypothesis dated 2026-09-03. Re-read each relied-on line against the rebased implementation tree. If it moved or disagrees, add this exact form to the implementation report before changing code:

   > **DEVIATION (implementation, <date>):** <what this spec assumed>; <what the rebased source proves>; <the narrower design or refusal implemented instead>.

5. **Rebase and merge order.** CR6's position in the program train is fixed by north-star § 11 item 10: CR6 lands after CR1, CR2, CR3a/3b, CR4 Half B, CR4 Half A and the orchestrator's RENAME LANE, and before CR7, CR5a and CR8. It consumes CR1's single agent-agnostic transient-document preview and phone-peek contracts and never creates a competing compositor preview. CR6 is behaviorally independent of CR2–CR5, but must rebase over their already-landed shared-file edits. CR8 retains ownership of production wiring for agentEditCritic.ts and rebases after CR6 on AgentRunWorkspace.tsx and CanvasView.tsx. Fast-forward only after the rebased tree is gate-swept.

   > **REVISION (review, 2026-09-03): CR6 lands after the RENAME LANE, so every E2E call site in this spec uses the NEW helper names — `prepareAndRunProviderGoal` and `runInstantLocalGoal` — never the retired `prepareAndRunAgentGoal`. If the rebased tree still exposes only the old name, the rename has not landed and CR6 is out of train order: stop and tell the orchestrator (north-star § 11 item 10).**

6. **The lazy-root reservation is an orchestrator prerequisite.** The orchestrator reserves **agent-look** (emitted agent-look-lazy/) for CR6 in one commit, alongside editor-coach for CR8 (north-star § 11 item 8). The implementation lane does not edit the central registration files. Do not create a source pin until the pinned source exists.
7. **Preserve local work and verify narrowly while building.** Inspect git status before each patch; never discard unrelated changes. Run only the focused tests in § 10 until integration. The full serial gate belongs to the orchestrator.
8. **No silent authority widening.** A finding always carries executionAuthority: 'none'. Opening Look, loading, measuring, hover, focus, and the first phone tap are read/presentation operations. Only a later explicit activation may request the one staged reviewed-local command. Any design that auto-selects and lands a correction, exposes a provider tool, creates a region, or lets a pin influence Keep, Undo, repair, or the execution fence is refused until separately authorized.

## 1. Evidence

### 1.1 The inherited promise is a composition, not a shipped feature

The Canvas Reply map assigns CR6 a gesture-only Look, a 3×3 pre-edit table, no annotationSlice state, post-edit top-three heatmap hotspots, and pixel provenance; it depends only on CR1 (.codex/north-star-canvas-reply.md:191). The same north star requires phone tap twins, focusable pins in a “Look findings” region, reuse of existing canvas announcements, a named lazy root, parity decisions for re-tiered commands, and one serial integration gate (.codex/north-star-canvas-reply.md:196-218, .codex/north-star-canvas-reply.md:220-229). Its § 11 “Orchestrator decisions after the spec review” (:244-315) binds this spec and overrides it wherever they disagree.

> **REVISION (review, 2026-09-03): the north-star pins in this paragraph were read from a stale worktree copy. Against the reconciled main copy the CR6 lane-map row is at :191, § 7 shared contracts at :196-218, § 8 verification rules at :220-229, and the binding § 11 orchestrator decisions at :244-315.**

All nine CR planning specs now exist under .codex/, but no CR1 or CR6 **implementation** has landed: src/lib/automation/agent/review/agentProposalPreviewDocument.ts and src/ui/automation/agentRun/proposal/AgentCanvasReplyControls.tsx are absent on this branch. Therefore every CR1 path and API name below is a required behavior, not evidence that a sibling implementation already exists. The implementation lane must rebase and falsify it.

### 1.2 The current inspection seam is usable, but its budget is per call

The image inspector is local numeric output only, uses basis-point integers, admits rect as a distinct scope, and caps metric sampling at 65,536 positions (src/lib/automation/agent/agentImageInspection.ts:1, src/lib/automation/agent/agentImageInspection.ts:10, src/lib/automation/agent/agentImageInspection.ts:12). Rect is deliberately excluded from the V1 parser and admitted only by the V2 rect parser (src/lib/automation/agent/agentImageInspection.ts:194, src/lib/automation/agent/agentImageInspection.ts:199).

> **REVISION (review, 2026-09-03): four citations in this section were 1-20 lines off. Repinned: the 65,536 sample cap is AGENT_IMAGE_INSPECTION_MAX_SAMPLES at :10 (:9 is the version string); alpha weighting is :317-323; the ≤78 / ≥9,922 encoded-clipping thresholds are :324-325; contrast.p01ToP99 is emitted at :433. § 3.7's finding policy is built on the last two, so they are the pins the lane must re-read first.**

The current math:

- weights color and tone measurements by alpha (src/lib/automation/agent/agentImageInspection.ts:317-323);
- defines encoded shadow and highlight clipping at luminance ≤78 bp and ≥9,922 bp (src/lib/automation/agent/agentImageInspection.ts:324-325);
- divides zone-stats into tonal thirds, not spatial cells (src/lib/automation/agent/agentImageInspection.ts:299-302 declaration, :326-330 accumulation);
- encodes gray-world red/green and blue/green ratios with 5,000 bp as balanced (src/lib/automation/agent/agentImageInspection.ts:407); and
- emits contrast.p01ToP99 and the bounded white-balance fields (src/lib/automation/agent/agentImageInspection.ts:433).

CanvasView already fences an inspection to the exact installed Document object, ID, and committed revision before and after its asynchronous module/readback work (src/ui/canvas/CanvasView.tsx:4337, src/ui/canvas/CanvasView.tsx:4345, src/ui/canvas/CanvasView.tsx:4367). A trusted rect reaches Compositor.captureCompositeRectSample at src/ui/canvas/CanvasView.tsx:4393. The compositor directly resamples that rect and enforces the caller's maxPixels argument at src/engine/Compositor.ts:2152.

The existing readback helper states a 65,536-pixel / 256 KiB ceiling (src/ui/canvas/agent/agentImageInspectionSample.ts:6, src/ui/canvas/agent/agentImageInspectionSample.ts:12). CanvasView currently passes 65,536 to every rect request (src/ui/canvas/CanvasView.tsx:4396). Nine calls can therefore authorize 589,824 sampled pixels, not one 256 KiB batch.

> **DEVIATION (planning, 2026-09-03):** The north-star/raw brief treated one 3×3 Look as the existing ≤256 KiB inspection. The current ceiling is per call, and CanvasView hard-codes 65,536 pixels for each rect at src/ui/canvas/CanvasView.tsx:4396. CR6 adds a local-only downward maxReadbackSamples request: nine rects use at most 3,640 pixels each, and one whole-document expectation baseline uses at most 32,768. The ten sequential reads total at most 65,528 RGBA pixels, or 262,112 bytes, without changing the provider parser or schema.

> **DEVIATION (planning, 2026-09-03):** “Zone stats” are shadows/midtones/highlights of one sample, not a spatial partition (src/lib/automation/agent/agentImageInspection.ts:299-302, :326-330). CR6 creates nine non-overlapping document rects and uses contrast.p01ToP99 for low local contrast. It does not infer spatial zones from zone-stats.

### 1.3 agentEditCritic is evidence for separation, not a reusable pre-edit classifier

agentEditCritic.ts explicitly consumes before/after inspections and a checkpoint diff after a commit (src/lib/automation/agent/agentEditCritic.ts:8). Its API is forbidden from widening outcome metrics or driving repair, Keep, or Undo (src/lib/automation/agent/agentEditCritic.ts:18, src/lib/automation/agent/agentEditCritic.ts:35). It says its critics measure whether pixels moved, not the photograph itself (src/lib/automation/agent/agentEditCritic.ts:45), and missing evidence becomes unverifiable rather than clean (src/lib/automation/agent/agentEditCritic.ts:52). The evaluator takes before, after, and diff at src/lib/automation/agent/agentEditCritic.ts:330.

Its eight codes describe introduced or changed conditions (src/lib/automation/agent/agentEditCritic.ts:62), and its 100 bp clipping / 250 bp white-balance constants are delta thresholds (src/lib/automation/agent/agentEditCritic.ts:113). A current source search finds no production caller of evaluateAgentEditCriticsV1 outside its defining module.

> **DEVIATION (planning, 2026-09-03):** The raw proposals suggested an “absolute mode” of agentEditCritic and the north star placed the pre-edit table beside it. The shipped critic is deliberately post-commit and does not measure whether a photograph is good. CR6 creates agentLookFinding.ts beside it, with separate codes, absolute thresholds, and tests; agentEditCritic.ts remains untouched for CR8.

### 1.4 The proposed corrections ship as editor commands, not photo actions or plan presets

autoEnhance.ts derives editable, non-destructive Levels and Channel Mixer parameters from a layer histogram (src/lib/autoEnhance.ts:5). The shipped functions are autoLevelsMap, autoContrastMap, and autoWhiteBalanceGains (src/lib/autoEnhance.ts:62, src/lib/autoEnhance.ts:78, src/lib/autoEnhance.ts:84). The store captures the active layer's post-effect histogram, refuses unavailable/empty evidence, creates a node, and publishes it through ordinary history (src/state/editorStore.ts:1979, src/state/editorStore.ts:2005, src/state/editorStore.ts:2013). The public commands are at src/state/editorStore.ts:4285, src/state/editorStore.ts:4299, and src/state/editorStore.ts:4306.

The semantic command catalog pins Auto Contrast, Auto Levels, and Auto White Balance as reversible edits (src/lib/automation/recipe/editorCommandCatalogPin.ts:148). Parity deliberately classifies all three as reviewed-local one-shot store commands with no typed tool (src/lib/automation/agent/agentCommandParityDecisions.ts:483-485). The closed 25-item photo-action table contains none of them (src/lib/automation/recipe/recipeTypes.ts:59). The provider declaration still exposes one closed apply_photo_action tool, not these commands (src/lib/automation/agent/agentProviderTurn.ts:470).

> **REVISION (review, 2026-09-03): the parity citation was :482, which is `editor.image.auto-color` — a fourth reviewed-local auto command CR6 never binds. The three rows CR6 relies on are :483 (auto-contrast), :484 (auto-levels) and :485 (auto-white-balance). Repinned here and in § 7. `editor.image.auto-color` stays out of CR6's closed action set: autoColorMap is per-channel and its own finding grammar has not been designed.**

Generic manage_effect is not byte-equivalent. autoLevelsMap may produce highInput above 1 through its lowInput + 0.01 floor (src/lib/autoEnhance.ts:47), and white-balance gains clamp to [0.4, 2.5] (src/lib/autoEnhance.ts:84); the generic Channel Mixer registry tops out at 2. Preview and commit also cannot independently create nodes because node IDs are generated at construction.

> **DEVIATION (planning, 2026-09-03; resolved upstream 2026-09-03):** the north star's “Auto fixes” row once called the shipped auto-enhance math photo-action recipe steps. That row was corrected on 2026-09-03 by cr6/cr8 and now records the opposite: the three maps ship as editor/store commands tiered reviewed-local and are **not** in the closed photo-action recipe vocabulary (.codex/north-star-canvas-reply.md:103). CR6's design follows that corrected row: a private, human-activated exact adapter over the shipped math, with no recipe action, plan preset, provider tool, generic command escape hatch, or parity re-tier.

> **REVISION (review, 2026-09-03): the deviation above claimed north-star:103 still called these photo actions. It does not — the correction is already in the binding row, credited to this lane. Restated as resolved upstream so binding rule 4 does not send the implementer to falsify a disagreement that no longer exists; the substantive adapter rule is unchanged.**

### 1.5 Composite diagnosis and active-layer correction are different populations

Look measures the composited Document through captureCompositeRectSample. The auto commands derive their node from captureLayerHistogram on the active raster layer. That histogram is explicitly the raster source after its own effect stack and excludes adjustment layers (src/engine/Compositor.ts:2253). Layer opacity, mask, transform, styles, blending, clipping, other layers, text/vector content, and a live selection can make the rect diagnosis and target histogram describe different pixels.

> **DEVIATION (planning, 2026-09-03):** The inherited brief assumed every composited cell finding could safely bind a current auto command. V1 refuses actionable Look unless the document contains one visible, unlocked, unmasked, unstyled, normal-blend, fully opaque raster photo layer covering the document with no quad, rotation, offset, clipping, text/vector sidecar, parent, or live selection. This makes the active histogram and visible target defensibly equivalent. Multilayer findings are a later accuracy design, not a silent retarget.

Auto Levels stretches a histogram; it does not reconstruct clipped detail. Its channel map clips tails and clamps output (src/lib/autoEnhance.ts:47). Therefore the product must not promise “recover highlights.”

> **DEVIATION (planning, 2026-09-03):** The raw moment used “recover” for clipped highlights. Shipped Auto Levels cannot recover detail that is already clipped. CR6 says “Preview Auto Levels for the whole active photo layer,” and its expectation checks a tone-range movement, not recovered detail.

### 1.6 A Look expectation is local measurement copy, never model prediction or authority

The closed expectation vocabulary includes clipping, contrast, zone means, and the two white-balance ratios (src/lib/automation/agent/agentOutcomeAssertion.ts:71). Expectations are whole-image only (src/lib/automation/agent/agentOutcomeAssertion.ts:112), and the parser rejects any other scope (src/lib/automation/agent/agentOutcomeAssertion.ts:248). The evaluator requires whole-document receipts, gives absent evidence precedence as unverifiable, and returns a powerless verdict (src/lib/automation/agent/agentOutcomeAssertion.ts:325, src/lib/automation/agent/agentOutcomeAssertion.ts:391).

ADR 0067 permits a tightly bound harness measurement record, but explicitly says a harness-authored expectation cannot discharge the fence, drive repair, or appear as the model's prediction (docs/adr/0067-numeric-verification-evidence.md:70, docs/adr/0067-numeric-verification-evidence.md:90). The current badge truthfully renders “Not verifiable” for missing evidence (src/ui/automation/agentRun/workspace/OutcomeVerdictBadge.tsx:128) and says the result is advisory, rendering AGENT_OUTCOME_ADVISORY_COPY at src/ui/automation/agentRun/workspace/OutcomeVerdictBadge.tsx:145. Those strings are pinned by src/ui/automation/agentRun/AgentRunWorkspace.test.tsx:1794.

> **REVISION (review, 2026-09-03): the badge citations were :113 (the component docblock) and :123 (`const verdict = evaluation.verdict;`). Neither holds the claimed string. Repinned to :128 for the “Not verifiable” literal and :145 for the advisory sentence, whose constant is defined at src/ui/automation/agentRun/workspace/copy.ts:1101.**

> **DEVIATION (planning, 2026-09-03):** The north star says the finding makes keyless steps stop reading “Not verifiable.” Source and ADR 0067 do not permit a global rewrite or a fabricated pass. CR6's own human-invoked Look step always carries a harness-authored whole-image expectation and is labelled “Look check,” never “Agent predicts.” If the pre-edit baseline is absent, CR6 refuses before mutation; if post-commit evidence is lost, it says the edit landed but the Look check was unavailable. Other Agent Run steps retain “Not verifiable.”

### 1.7 The raw heatmap exists only before CanvasView encodes it

agentCheckpointDiffImage.ts computes an alpha-aware, bounded, Viridis-style heatmap from already bounded before/after samples (`git show 78a583dfa:src/lib/automation/agent/agentCheckpointDiffImage.ts` (lines 1)). The long edge is capped at 768 and each encoded raster at 350 KiB (`git show 78a583dfa:src/lib/automation/agent/agentCheckpointDiffImage.ts` (lines 17)). Its raw result contains a Uint8ClampedArray heatmap; the public result contains only PNG data URLs and numeric totals (`git show 78a583dfa:src/lib/automation/agent/agentCheckpointDiffImage.ts` (lines 35), `git show 78a583dfa:src/lib/automation/agent/agentCheckpointDiffImage.ts` (lines 58)). Any one changed RGBA byte currently counts as a changed pixel (`git show 78a583dfa:src/lib/automation/agent/agentCheckpointDiffImage.ts` (lines 110)).

The actual workspace capture is at src/ui/automation/agentRun/AgentRunWorkspace.tsx:4851. The mutation executes at src/ui/automation/agentRun/AgentRunWorkspace.tsx:4911. Lines 4978–4996 prepare and journal the post-commit preview; the diff request itself is at src/ui/automation/agentRun/AgentRunWorkspace.tsx:5003. CanvasView holds raw rasters at src/ui/canvas/CanvasView.tsx:4501, encodes them at src/ui/canvas/CanvasView.tsx:4505, and returns the reduced result at src/ui/canvas/CanvasView.tsx:4513.

> **DEVIATION (planning, 2026-09-03):** The north-star pointer around AgentRunWorkspace.tsx:4979–4993 no longer produces the heatmap; it prepares the post-commit preview. The current diff request is at 5003–5025, while the raw raster exists only in CanvasView at 4501–4512. Hotspots must be derived before encoding; the UI must not decode the PNG or request another GPU readback.

> **DEVIATION (planning, 2026-09-03):** “Off the render loop” is implemented as bounded O(N) typed-array work after the existing GPU readback, outside React render and CanvasView's animation-frame painter. It is still on the main thread. Moving it to a Worker would require another lazy root and transfer contract, so v1 refuses that unbudgeted interpretation.

### 1.8 Transient marks need a new state path

Annotations are durable document mutations. annotationSlice coalesces gestures into history and addAnnotation bumps the document revision (src/state/slices/annotationSlice.ts:38, src/state/slices/annotationSlice.ts:61). AnnotationOverlay is useful only as an interaction pattern: it projects document coordinates, omits offscreen pins, keeps its wrapper pointer-transparent, makes individual buttons pointer-active, and uses 44 px controls (src/ui/canvas/overlay/AnnotationOverlay.tsx:13, src/ui/canvas/overlay/AnnotationOverlay.tsx:64, src/ui/canvas/overlay/AnnotationOverlay.tsx:117).

The quick-mask painter demonstrates a screen-resolution, capped, nearest-sampled tint and never allocates a document-sized overlay (src/ui/canvas/overlay/quickMaskOverlay.ts:6, src/ui/canvas/overlay/quickMaskOverlay.ts:14, src/ui/canvas/overlay/quickMaskOverlay.ts:57). overlayPainters keeps pure geometry and drawing outside component state (src/ui/canvas/overlay/overlayPainters.tsx:1). CR6 reuses these patterns in a transient painter; it does not synthesize a Selection or call annotationSlice.

CanvasView currently exposes five aria-live regions—guide, comparison, Look preset preview, effect solo, and history scrub—at src/ui/canvas/CanvasView.tsx:7016.

> **DEVIATION (planning, 2026-09-03):** The north star says CanvasView exposes four live regions at 7016–7032. Current source has a fifth history-scrub region at 7035–7037. CR6 adds no sixth region; CR1 must generalize the existing Look-preview announcement channel for Canvas Reply ownership.

### 1.9 Pixel provenance has no agent-step identity today

Pixel Provenance caps an explicit human inspection at 64 render stages (src/lib/pixelOps/pixelProvenance.ts:9). Its stage kinds are source, adjustment, style, mask, opacity, and blend, and its public stage drops node/action/turn/revision identity (src/lib/pixelOps/pixelProvenance.ts:17, src/lib/pixelOps/pixelProvenance.ts:32). Internal planning retains a node, but emitted IDs are serial-position based (src/lib/pixelOps/pixelProvenance.ts:96, src/lib/pixelOps/pixelProvenance.ts:450). The inspector can issue up to 64 real compositor variants only after a human asks (src/lib/pixelOps/pixelProvenance.ts:405).

> **DEVIATION (planning, 2026-09-03):** There is no single reusable “checkpoint epoch,” and Pixel Provenance has no agent-step stage. CR6 creates a process-local AgentPixelProvenanceBindingV1 with its own publicationGeneration and exact before/after/action/target identity. It inserts a display-only agent-step marker beside a matched real stage only when the person opens Pixel Provenance; it never auto-runs provenance for three pins and never reuses unstable serial IDs as cross-revision identity.

### 1.10 The safe front door is inside the already-on-demand keyless workspace

The current keyless intake says, verbatim, “Say what you want. The exact preview and planning stay on this device.” (src/ui/automation/agentRun/run/AgentRunIntakeRegion.tsx:197). Its primary action is a full-width 44 px control at src/ui/automation/agentRun/run/AgentRunIntakeRegion.tsx:360. Attachments and helpers deliberately sit after the primary action so the goal and current next action remain on the first screen (src/ui/automation/agentRun/run/AgentRunIntakeRegion.tsx:475, src/ui/automation/agentRun/workspace/GoalComposer.tsx:862).

The alternative canvas-edge host is eager AppShell territory (src/ui/layout/AppShell.tsx:686), while bundle policy says root ownership follows who fetches it and a precached surface must dynamically import an optional surface (docs/agents/bundle-audit.md:93). A canvas-edge button would add an eager importer and reclassify the root into the nearly full non-Agent family. The current closed Agent Run shortcut is only an “Open Agent Run” topbar button (src/ui/layout/LocalAgentRunShortcut.tsx:5); there is no collapsed workspace header outside the on-demand shell.

Therefore this spec proposes one secondary “Look” action immediately after AgentRunIntakeRegion's current primary action and before Plan Mode, visible only when runSource is local-planner, stage is idle, no controller is live, and the goal is blank. It is not inserted between the goal and primary action. The owner must confirm this placement in § 14.

> **DEVIATION (planning, 2026-09-03):** Raw “Before You Ask” variants proposed automatic on-open work or a standalone eager canvas-edge door. The binding north star requires gesture-only, and its byte contract requires entry/boot/precache isolation. CR6 therefore never schedules on document open and recommends the already-on-demand keyless intake. A canvas-edge decision invalidates the agent-look root classification and requires a new byte plan before implementation.

### 1.11 Phone modality makes CR1's peek state load-bearing

The current narrow Agent workspace is a full-height sheet over the canvas (src/ui/automation/agentRun/workspace/AgentWorkspaceShell.tsx:511). It sets aria-modal while active and owns a focus trap (src/ui/automation/agentRun/workspace/AgentWorkspaceShell.tsx:543, src/ui/automation/agentRun/workspace/AgentWorkspaceShell.tsx:740). The real-touch E2E pins 375×812, a 323 px sheet, and aria-modal=true (tests/e2e/touch-agent-run.browser.spec.ts:368, tests/e2e/touch-agent-run.browser.spec.ts:402). The same spec proves swipe does not resolve a review and a labelled tap does (tests/e2e/touch-agent-run.browser.spec.ts:552, tests/e2e/touch-agent-run.browser.spec.ts:583).

CR6 cannot make canvas pins reachable behind that modal. It consumes CR1's phone peek: while Look findings, an audition, or post-edit marks are active, the sheet becomes the bottom strip CR1 defines, releases modal containment exactly as CR1 specifies, and keeps the canvas and pins reachable. CR6 does not add an accessibility bypass around the sheet.

### 1.12 Existing copy is preserved; CR6 is additive

Current strings the synthesis proposed replacing are:

- “Describe an outcome, then review the exact preview and every edit.” (AGENT_RUN_HEADER_SUMMARY_COPY, src/ui/automation/agentRun/workspace/copy.ts:1099);
- “Agent Run goal” and “Describe the outcome you want” (src/ui/automation/agentRun/workspace/GoalComposer.tsx:603, src/ui/automation/agentRun/workspace/GoalComposer.tsx:638);
- “Goal starters and recent goals” / “Starters & Recent Goals” (src/ui/automation/agentRun/workspace/GoalComposer.tsx:996, src/ui/automation/agentRun/workspace/GoalComposer.tsx:1006);
- “Improve Tone and Color” and its reviewed-edit disclosure (src/lib/automation/agent/capability/agentCapabilityStarters.ts:71);
- “Before local edit,” “After local edit,” and “Change heatmap” (src/ui/automation/agentRun/AgentDiffViewer.tsx:58);
- “Not verifiable” and “This check is advisory. It never keeps or reverts an edit by itself.” (src/ui/automation/agentRun/workspace/OutcomeVerdictBadge.tsx:128, AGENT_OUTCOME_ADVISORY_COPY at src/ui/automation/agentRun/workspace/copy.ts:1101).

> **REVISION (review, 2026-09-03): this is the list the lane must preserve byte-for-byte, so its drift mattered most. The header summary reads “Describe *an* outcome…”, not “the outcome”, and lives at copy.ts:1099 (:1098 is the identifier). The composer, starter and badge pins were 4-18 lines off and are repinned above against current source.**

They are pinned by src/ui/automation/agentRun/workspace/GoalComposer.test.tsx:453, src/ui/automation/agentRun/AgentRunWorkspace.goalComposer.test.tsx:228, src/ui/automation/agentRun/AgentDiffViewer.test.tsx, src/ui/automation/agentRun/AgentConversationThread.test.tsx:121, src/ui/automation/agentRun/AgentRunWorkspace.test.tsx:1794, src/ui/automation/agentRun/AgentRunWorkspace.test.tsx:2037, tests/e2e/agent-run.browser.spec.ts:3740, and tests/e2e/touch-agent-run.browser.spec.ts:498.

Current copy strings CR6 replaces: **none**.

> **DEVIATION (planning, 2026-09-03):** The synthesis proposed deleting the blank-idle monopoly, auto-expanded Starters, the tone starter, AgentDiffViewer/verdict as the primary review, and the advisory sentence. The generic “Improve Tone and Color” starter is not the keyless inline starter table, and all these surfaces remain truthful, reusable fallbacks with live test pins. CR6 adds Look beside them, keeps the Decide card and Ledger evidence, and does not move existing review copy behind a drawer.

### 1.13 Bundle facts and measured planning checks

The bundle contract requires before/after five-axis measurement, stops any lane over 2 kB, chooses a root by its fetcher, and forbids a precached static import into an on-demand root (docs/agents/bundle-audit.md:77). Current enforced source budgets are 340 kB entry, 524 kB boot, 1,126 kB install-precache, 355 kB Agent on-demand, and 220 kB non-Agent on-demand (scripts/check-bundle-budget.ts:126, scripts/check-bundle-budget.ts:240, scripts/check-bundle-budget.ts:284, scripts/check-bundle-budget.ts:334, scripts/check-bundle-budget.ts:343). dist/ is absent in this planning worktree, so no current artifact was measured.

The most recent complete recorded line—not current proof—is 296.61 / 522.65 / 1124.79 / 332.95 / 214.87 kB (PLAN.md:752). A later partial line records 296.61 / 522.64 / 1124.69 / 332.94 kB but omits non-Agent (PLAN.md:857).

> **REVISION (review, 2026-09-03): repinned the entry-budget constant to scripts/check-bundle-budget.ts:126 (:125 is `const KB = 1000;`) and the recorded bundle line to PLAN.md:752. The other four budget pins and all five values verify unchanged.**

> **DEVIATION (planning, 2026-09-03):** docs/agents/bundle-audit.md:89 still states about 19.6 kB of Agent on-demand headroom, and :98 still calls the fence 300 kB; the executable fence is 355 kB. Its “four test files” wording at :118 predates the current registration set: the central exact-list coverage today lives in scripts/chunk-policy.test.ts, scripts/sw-build.test.ts, and scripts/check-bundle-budget.test.ts, and no test asserts the vite.config.ts manual-chunk map.

> **REVISION (review, 2026-09-03): the deviation above previously ended by counting a CR6 feature-boundary contract test as the fourth registration proof and declining to ask for a fourth central test. North-star § 4.9 and § 11 item 8 decide otherwise and bind: the orchestrator's reservation commit adds a fourth central test, `scripts/vite.config.chunk-policy.test.ts` (chunk-name → emitted-root mapping), alongside the three existing ones. CR6 does not supply it, does not edit it, and keeps agentLookBoundary.contract.test.ts as its own feature-boundary proof rather than a substitute. The bundle-audit prose fixes at :89, :98 and :118 are the orchestrator's, not this lane's.**

Targeted planning probes on 2026-09-03, run without a build or browser suite, produced:

- pre-edit foundation: 5 files / 73 tests passed;
- exact execution and checkpoint path: 5 files / 150 tests passed;
- auto-enhance/store behavior: 2 files / 26 tests passed;
- catalog/preset boundary: 6 files / 63 tests passed; and
- segmentation follow-on foundation: 3 files / 20 tests passed.

These are baseline evidence only. They do not prove CR6, browser layout, current bundle bytes, or integration.

## 2. Authority

### 2.1 North-star § 4 constraints

| Constraint | CR6 disposition |
|---|---|
| 1 · Provider seats byte-identical | **Both cuts** are gated on runSource === 'local-planner'. Cut A's Look door and Cut B's hotspot overlay, captions and provenance sidecar are absent on companion, hosted-proxy and BYO-key seats: those seats keep the current post-commit surface unchanged, as well as unchanged provider transport, declaration, instruction, request field, preview part, consent sentence, arming state, counter, and Stop chip. |
| 2 · One native undo + checkpoint + witness | Every applied suggestion publishes exactly one command through the exact-command path, proves isExactAgentCommitWitnessV1, then captures one AgentMutationCheckpoint before success is reported. |
| 3 · Model never authors a number | There is no model turn. Thresholds are versioned repository constants; action parameters come only from autoLevelsMap, autoContrastMap, or autoWhiteBalanceGains over an exact current histogram. Preview and commit share one fingerprinted model. |
| 4 · Restore before autonomy | Not invoked: no edit lands unreviewed. Hover/focus/first tap only auditions; a later explicit command activation commits. The one-gesture auto-apply variant is refused. |
| 5 · No durable authority | Findings, preview bindings, hotspots, and provenance sidecars are process-local and revoked; no codec or storage write exists. |
| 6 · Human owns regions | Grid rects and hotspot bounds are read/presentation geometry only. They cannot create Selection, masks, crops, region briefs, or treatments. |
| 7 · Critics/verdicts advise | A finding names a closed suggestion but has executionAuthority: 'none'. A Look check and hotspot never keep, undo, repair, re-scrub, or discharge the fence. |
| 8 · No browser speech | No speech surface. |
| 9 · Bundle | agent-look is exact-named, gesture/commit-idle loaded, absent from the document-open graph, and separately measured. CanvasView gains no static import from src/lib/automation/agent/\*\*, src/automationRuntime/\*\* or Agent Run UI; the marks overlay is agent-agnostic and its data arrives through CR1's slot. Per north-star § 4.9 the byte rule is measured, not zero: every fence stays green, the boot shape guard and precache root set are unchanged, and any eager delta is measured, stated and capped by bundle-audit § 5's 2 kB escalation threshold. |
| 10 · ADR 0068 | Additive helpers and narrow call sites only; no line-count refactor of CanvasView, AgentRunWorkspace, or other large files. |
| 11 · Narrow/count/revoke | ADR draft below states all three explicitly. |
| 12 · No swipe authority | No swipe or drag commits. A phone's second tap on the same already-auditioned finding is the explicit activation. |

> **REVISION (review, 2026-09-03): row 1 previously let Cut B present hotspots “after any witnessed Agent commit”. Constraint 1 is keyless-first for every change, not only for changes touching transport, so that reading gave companion, hosted-proxy and BYO-key seats a new post-commit canvas surface. Both cuts are now gated on runSource === 'local-planner' for v1, § 10 criterion 13 pins the provider seat's post-commit surface unchanged with the gate off, and extending Cut B to provider seats is raised as an owner question in § 14.**

> **REVISION (review, 2026-09-03): row 9 previously required “no entry/boot/precache movement”. North-star § 11 item 1 deletes every private 0.00 kB landing gate: § 4.9's measured rule is the only byte rule, and CR6 edits the eager CanvasView, so literal byte identity there is not achievable. The row now states the measured rule and the static-import boundary it actually has to hold.**

The exact publication primitives already prove planned model and one fresh history command (src/lib/automation/agent/execution/agentCommitWitness.ts:5). The checked executor and mutation checkpoint are at src/lib/automation/agent/execution/agentExactStoreCommand.ts:237 and src/lib/automation/agent/run/agentMutationCheckpoint.ts:114. Publication uncertainty never retries; native checkpoint undo is the only automated reversal path.

### 2.2 North-star § 5 renegotiation rows

**None applies to the v1 designed here.**

- ADR 0027 + 0034 value authorship is unchanged: no goal/model value or plan preset executes; the operator chooses a named reviewed-local command, whose parameters are repository-derived and previewed.
- ADR 0023 + 0061 consent is unchanged: no bytes leave the device, so the egress consent gate is not entered or deleted.
- ADR 0010 + 0013 + 0014 review timing is unchanged: Look is not a provider read or AgentProposal turn, and the edit has a separate explicit human activation.
- ADR 0020 + 0025 mutation windows are unchanged: Look applies at most one explicitly selected command and does not change run budgets or Keep semantics.
- ADR 0004 + 0008 spatial authority is unchanged: rects and pins are display-only.
- ADR 0060 + 0058 batch grants are unchanged: no batch/canary/resume/durable grant exists.
- AX27 taste is unchanged: Look neither reads nor writes taste memory.

The local micro-flow still merits a new containment ADR because it composes a diagnostic, a revision-neutral audition, and a direct reviewed-local command outside the ordinary proposal card. The ADR records that the composition is not a precedent for Agent authority.

### ADR draft

**ADR 0072 — Gesture-Bound Local Look Suggestions**

> **REVISION (review, 2026-09-03): this draft was numbered 0070 throughout the spec. The north star's ADR schedule assigns 0070 to cr4 (keyless Instant sessions) and 0072 to cr6, precisely because every planning lane asked for 0070 (.codex/north-star-canvas-reply.md:166-174; § 11 item 9). Renumbered here and at every other reference in this spec — binding rule 1.6, § 9 item 3, § 13, and § 14 item 2. The title matches the schedule's identity string.**

**Status:** Proposed; the owner must confirm the Look placement and the orchestrator must mint this ADR before implementation.

**Context.** GIMPshop Web already has local numeric inspection, histogram-derived Auto Levels / Auto Contrast / Auto White Balance commands, revision-neutral canvas previews, exact command witnesses, mutation checkpoints, a bounded post-commit heatmap, and human-only Pixel Provenance. It does not have one authority contract joining them. Treating a diagnostic finding, visual pin, or harness verdict as an Agent proposal would silently create selection, treatment-choice, review-timing, and persistence ambiguities.

**Decision.**

1. **Narrow.** A control labelled “Look,” rendered only in the blank idle keyless intake, may start one browser-local diagnostic against one exact current Document object, ID, revision, active tab, history object, replacement epoch, active raster target, renderer bridge, and canvas generation. It has no provider seat and cannot be called by a provider, plan, recipe, job, persisted policy, automation command, or document-open lifecycle.
2. **Count.** One Look operation contains exactly nine row-major 3×3 rect reads capped at 3,640 sampled RGBA pixels each, plus one whole-document expectation-baseline read capped at 32,768; the complete ten-read batch is capped at 65,528 pixels. It requests only clipping, white-balance, and contrast, runs sequentially, retries zero times automatically, and publishes at most three findings—at most one per closed action ID in {editor.image.auto-levels, editor.image.auto-contrast, editor.image.auto-white-balance}.
3. **No finding authority.** Every finding and hotspot carries executionAuthority: 'none'. Opening Look, loading, measuring, ranking, drawing, hover, focus, and the first phone tap are read or presentation acts. A mark never becomes a Selection, mask, crop, annotation, region brief, ordinal provider slot, proposal, plan step, recipe step, command argument, consent record, or durable record.
4. **One audition.** At most one finding may occupy CR1's transient-document preview slot. The audition is bound to the exact source and active target plus the finding ID, action ID, generated node ID, canonical parameter fingerprint, expectation fingerprint, and publication generation. Preview creates no document revision, history command, checkpoint, run mutation, autosave input, or observation.
5. **Separate human command.** Desktop click or Enter/Space after focus/hover audition, or a second phone tap on the same still-current finding, may request exactly one reviewed-local command. The executor revalidates every binding under the automation execution lock, recaptures the active-layer histogram, requires its canonical parameters to equal the preview fingerprint, publishes the exact staged after-model as one native History command, proves the exact commit witness, and captures one mutation checkpoint. A first phone tap, swipe, drag, pin focus, verdict, caption, timeout, or idle callback can never commit.
6. **Failure.** Drift or refusal before publication changes nothing. A publication whose witness/checkpoint cannot be proven is commit-state-uncertain: it is never retried or automatically undone, and the user is told to review the current document. Missing post-edit measurement makes the Look check unavailable; it never fabricates a pass.
7. **Expectation boundary.** A Look finding may author one whole-image AgentOutcomeExpectationV1 solely for a surface labelled “Look check.” It is never presented as model prediction, never becomes repairTargetKey, never discharges the inspect→act→verify fence, and never controls Keep, Undo, revert, retry, or another mutation. ADR 0067 decision 3 remains unchanged.
8. **Post-edit marks.** On the keyless seat only (runSource === 'local-planner'), one exact witnessed mutation may publish at most three local hotspots bound to its action ID, revisions, checkpoint digest, and publication generation. A hotspot can focus its caption or open the existing human-only Pixel Provenance inspector. It cannot alter the document or run. Companion, hosted-proxy and BYO-key seats keep their current post-commit surface; provider multipart roles, declaration order, saved-selection ordinals, and request bytes remain unchanged on every seat.
9. **Revoke.** The diagnostic, audition, findings, hotspots, and provenance sidecar are revoked on Escape/dismissal, workspace close/unmount, Stop, retry, rollback, Keep/Undo completion, document/history/active-layer change, active tab or replacement-epoch change, Hub/Creative Studio/Zen entry, busy/transition/isolation/quarantine, renderer/context generation change, window hidden/blur while auditioning, or any later unrelated commit. A stale cleanup is owner-token scoped and cannot clear a newer presentation.
10. **No ambient variant.** On-open inspection, automatic correction choice, one-press “Look and Apply,” cross-tab scanning, pin drag/re-measure, and automatic segmentation are refused by this ADR. Any one of them needs a separately reviewed amendment.

**Consequences.** CR6 adds a human-operated local editor affordance, not a new Agent tool. Auto commands remain reviewed-local. There is no provider parity row, consent deletion, restore-point waiver, durable grant, or spatial authority. The contract is narrow (one exact document/target and three commands), counted (nine reads, three findings, one audition, one explicit command, three hotspots), and revocable (all non-document state has named teardown).

## 3. The decision

### 3.1 Ship two cuts; Cut A's UI sits behind one new root

**Cut A — Before: Look findings.** The blank idle keyless intake offers Look. One gesture schedules the agent-look import at idle priority, takes a fixed current-document batch, renders at most three transient findings, stages one CR1 canvas preview at a time, and commits one exact reviewed-local correction only after a separate activation. Cut A's UI modules are the ones behind the new **agent-look** root.

**Cut B — After: change hotspots.** On the keyless seat, the existing checkpoint-diff pass additionally returns at most three deterministic components. Canvas marks and captions are transient. Activating a post-edit pin can open human-only Pixel Provenance with one exact agent-step marker. Cut B's compute module is **not** behind the new root: it is reached only from CanvasView's existing dynamic checkpoint-diff group, so it stays in the `agent-run` chunk (emitted `agent-lazy/`). See § 6.

**Cut A is the shippable unit.** Cut B lands in the same lane only if the measured Agent-family delta stays within the owner's approved spend; otherwise it is reported as **CR6b**, a declared follow-on with § 8's ownership unchanged, and Cut A lands alone with that split stated in the implementation report. The spec does not silently call half the visible moment complete, and it does not pretend a 7.5 kB plan can pass a 2 kB stop rule by wishing.

> **REVISION (review, 2026-09-03): “Both cuts must land together” plus a 7.5 kB planning estimate against a 2.00 kB stop rule planned the lane to trip its own gate by ~3.75× with no fallback shape. Cut B is behaviourally independent, already has its own modules, tests and four acceptance criteria, and is now a named follow-on instead of a co-landing requirement. § 14 item 3 carries the split as the pre-approved fallback so the owner chooses between two named shapes rather than facing a stop. The heading's “behind one root” claim is also corrected: only Cut A's UI is behind agent-look.**

### 3.2 Reused primitives

The implementation reuses, without rebuilding:

- exact rect capture: src/engine/Compositor.ts:2152;
- local metric grammar and math: src/lib/automation/agent/agentImageInspection.ts:12 and src/lib/automation/agent/agentImageInspection.ts:287;
- exact Canvas inspection fences: src/ui/canvas/CanvasView.tsx:4337;
- CR1's one transient-document preview and phone-peek host after rebase;
- auto-enhance math: src/lib/autoEnhance.ts:62, src/lib/autoEnhance.ts:78, src/lib/autoEnhance.ts:84;
- exact store publication, witness, and checkpoint: src/lib/automation/agent/execution/agentExactStoreCommand.ts:237, src/lib/automation/agent/execution/agentCommitWitness.ts:11, src/lib/automation/agent/run/agentMutationCheckpoint.ts:114;
- expectation vocabulary/evaluator: src/lib/automation/agent/agentOutcomeAssertion.ts:71 and src/lib/automation/agent/agentOutcomeAssertion.ts:399;
- current raw checkpoint-diff computation: `git show 78a583dfa:src/lib/automation/agent/agentCheckpointDiffImage.ts` (lines 116);
- quick-mask screen-raster/tint approach and overlay-painter purity: src/ui/canvas/overlay/quickMaskOverlay.ts:57 and src/ui/canvas/overlay/overlayPainters.tsx:1;
- AnnotationOverlay's projection/pointer pattern only: src/ui/canvas/overlay/AnnotationOverlay.tsx:13 and src/ui/canvas/overlay/AnnotationOverlay.tsx:64; and
- on-demand, human-only Pixel Provenance: src/lib/pixelOps/pixelProvenance.ts:405.

### 3.3 New modules and narrow call sites

New production modules:

- src/lib/automation/agent/agentLookFinding.ts — 3×3 geometry, absolute policy, ranking, frozen DTOs, and expectation derivation.
- src/lib/automation/agent/execution/agentLookExecution.ts — three-command private staging/execution adapter; no generic command ID.
- src/lib/automation/agent/agentCheckpointDiffHotspots.ts — bounded typed-array connected components and document projection.
- src/ui/automation/agentRun/look/agentLookCopy.ts — every new user-facing string and template.
- src/ui/automation/agentRun/run/agentLookEntry.ts — a tiny agent-lazy bridge that schedules idle work, contains import failure, and has the only value import into the new root; that import is dynamic.
- src/ui/automation/agentRun/look/AgentLookController.tsx — state machine, exact bindings, CR1 preview ownership, clear/refusal logic.
- src/ui/automation/agentRun/look/AgentLookFindings.tsx — finding table, active caption, desktop and phone interactions.
- src/ui/canvas/overlay/transientCanvasMarkPainters.ts — bounded region outline/tint over supplied data only.
- src/ui/canvas/overlay/TransientCanvasMarksOverlay.tsx — generic DOM pin projection; no agent, annotation, or store imports.

Existing files receive only the call sites and local DTO extensions listed in § 8. The implementation must not fold these modules into AgentRunWorkspace or CanvasView merely because those files already have nearby code.

### 3.4 Data shapes

The exact names may be refined for existing type conventions, but their information and exclusions are binding:

~~~ts
type AgentLookFixIdV1 =
  | 'editor.image.auto-levels'
  | 'editor.image.auto-contrast'
  | 'editor.image.auto-white-balance'

type AgentLookFindingCodeV1 =
  | 'highlight-clipping-present'
  | 'shadow-clipping-present'
  | 'gray-world-cast-estimate'
  | 'low-local-contrast'

interface AgentLookSourceBindingV1 {
  activeTabId: string
  sourceDocument: Document
  sourceHistory: HistoryState
  documentReplacementEpoch: number
  documentId: string
  revision: number
  activeLayerId: string
  width: number
  height: number
  resourceBridge: object
  compositorGeneration: number
  operationGeneration: number
}

interface AgentLookFindingV1 {
  version: 'agent-look-finding-v1'
  id: string
  ordinal: 1 | 2 | 3
  cellIndex: number
  rect: Readonly<{ x: number; y: number; width: number; height: number }>
  anchor: Readonly<{ x: number; y: number }>
  code: AgentLookFindingCodeV1
  actionId: AgentLookFixIdV1
  observedBp: number
  thresholdBp: number
  severityRatioBp: number
  expectation: AgentOutcomeExpectationV1
  executionAuthority: 'none'
}

interface AgentLookStagedFixV1 {
  finding: AgentLookFindingV1
  binding: AgentLookSourceBindingV1
  afterDocument: Document
  nodeId: string
  parameterFingerprint: string
  expectationFingerprint: string
  actionDigest: string
  ownerToken: object
  publicationGeneration: number
}
~~~

ordinal is local presentation order only. It is never serialized and never shares the saved-selection “slot” vocabulary.

### 3.5 Admission and lifecycle

The controller states are:

~~~ts
type AgentLookStateV1 =
  | { status: 'dormant' }
  | { status: 'queued'; binding: AgentLookSourceBindingV1 }
  | { status: 'loading'; binding: AgentLookSourceBindingV1 }
  | { status: 'analyzing'; binding: AgentLookSourceBindingV1 }
  | { status: 'findings'; binding: AgentLookSourceBindingV1; findings: readonly AgentLookFindingV1[] }
  | { status: 'auditioning'; staged: AgentLookStagedFixV1; findings: readonly AgentLookFindingV1[] }
  | { status: 'committing'; staged: AgentLookStagedFixV1 }
  | { status: 'postedit'; overlay: AgentLookHotspotOverlayV1 }
  | { status: 'empty'; binding: AgentLookSourceBindingV1 }
  | { status: 'unavailable'; reason: AgentLookUnavailableReasonV1 }
~~~

Only a click, Enter/Space on Look, or an explicitly selected human-only alias may set queued. Document open/create/restore/tab-switch effects may clear, never queue. queued schedules requestIdleCallback with a 400 ms timeout; its fallback is a zero-delay cancelable task. The timeout is a scheduling ceiling, not a latency promise.

The Canvas-owned admission check refuses before import when there is no document; Hub/Creative Studio/Zen or a modal owner is active; tabs are busy/transitioning; raster paint, a draft, direct manipulation, isolation, or quarantine is active; revision is transient; WebGL is lost; or CR1's preview slot is owned by a higher-priority surface.

> **REVISION (review, 2026-09-03): north-star § 11 item 5 settles which half of CR6 competes for the canvas. The *audition* publishes a staged document and therefore uses CR1's transient-proposal-document occupant of the canvas's one speculative source — it yields to a higher-priority occupant, which is what the last admission clause above means. CR6's *marks* (pins, captions, tint) are a *non-exclusive overlay layer* and are named in CR1 § 3.2's precedence matrix as such, not as an occupant: they never claim the speculative source, never block another occupant, and are not listed among run-checkpoint comparison, history scrub or the canvas-pointer-down revocation. § 3.11 carries the drawing consequence.**

At each import, cell, histogram, fingerprint, preview, publication, and after-inspection boundary, require:

- current operation/publication generation;
- same active tab;
- exact Document and History objects;
- same document ID/revision/dimensions/active layer;
- same documentReplacementEpoch;
- same resource bridge and compositor generation;
- no Stop/abort/busy/transition/isolation/quarantine/context loss; and
- current owner token for CR1 preview and marks.

A → B → A tab restoration can recover old Document and History objects. documentReplacementEpoch plus operationGeneration closes that hole. Zoom, pan, DPR, and resize do not invalidate: marks stay in document coordinates and reproject.

Clear queued/in-flight work and every presentation on active-document replacement, active-layer change, undo/redo, Hub entry, active-tab close/switch, context restoration, higher-priority tool takeover, hidden visibility, workspace close, or unmount. Closing an unrelated inactive tab and changing zoom/pan may preserve it. Cleanup is owner-token scoped so an old promise cannot erase a newer preview.

### 3.6 Fixed 3×3 batch

For column c and row r in [0, 2]:

~~~ts
x0 = Math.floor(c * document.width / 3)
x1 = Math.floor((c + 1) * document.width / 3)
y0 = Math.floor(r * document.height / 3)
y1 = Math.floor((r + 1) * document.height / 3)
~~~

Emit row-major rects { x: x0, y: y0, width: x1 - x0, height: y1 - y0 }. This covers every document pixel exactly once. Refuse documents smaller than 3×3.

Run nine sequential rect inspectImage calls—not Promise.all—with:

- scope: 'rect';
- metrics: ['clipping', 'white-balance', 'contrast'];
- the exact expectedDocument, documentId, and expectedRevision;
- maxReadbackSamples: 3_640, a new local-only downward cap absent from provider DTO parsing.

Then run one sequential whole-document inspectImage call with metrics ['contrast', 'white-balance'] and maxReadbackSamples: 32_768. This is the baseline from which § 3.9 builds a whole-image expectation; rect percentiles cannot be relabelled as a whole-image receipt. Any null/malformed result, any cell with sampleCount below 64, or any final binding failure makes the entire operation unavailable. Missing cells are never interpreted as clean. No automatic retry. The ten calls total at most 65,528 pixels / 262,112 RGBA bytes.

### 3.7 Eligibility and finding policy

An actionable v1 document has exactly one layer, and that layer:

- is the active visible unlocked raster layer;
- has opacity 1, blendMode normal, parentId null, clipToBelow false;
- has offset {0,0}, rotation 0, no quad, and size exactly the document;
- has no mask, styles, Blend If, text, or vector sidecar; and
- is not under a live document selection.

Effects already on that raster are allowed because captureLayerHistogram applies its own effect stack (src/engine/Compositor.ts:2269). If eligibility fails, do not show misleading fix buttons; return the exact ineligible copy in § 3.12.

V1 thresholds are cell-local, versioned product decisions:

| Code | Trigger | Candidate action |
|---|---|---|
| highlight-clipping-present | clipping.highlights ≥ 100 bp | Auto Levels |
| shadow-clipping-present | clipping.shadows ≥ 100 bp | Auto Levels |
| gray-world-cast-estimate | max(abs(redGreen − 5,000), abs(blueGreen − 5,000)) ≥ 250 bp | Auto White Balance |
| low-local-contrast | contrast.p01ToP99 ≤ 3,000 bp | Auto Contrast |

These are provisional v1 calibration constants, not claims of photographic taste. Pin threshold-minus-one, exact-threshold, and threshold-plus-one. Call cast an estimate because gray-world fails on intentionally colored scenes. Call contrast local, not “flat sky,” because v1 has no semantic region.

Create all candidates, then keep at most one per action:

- Auto Levels keeps the most severe highlight/shadow candidate; equal severity prefers highlight, then lower row-major cell.
- Auto White Balance keeps the greatest gray-world deviation.
- Auto Contrast keeps the lowest contrast spread.

For cross-action order, compute severityRatioBp:

- higher-is-worse metrics: round(observedBp × 10,000 / thresholdBp);
- low contrast: round(3,000 × 10,000 / max(1, observedBp));
- cap at 99,999.

Sort descending severityRatioBp, then action order Auto Levels → Auto White Balance → Auto Contrast, then row-major cell. Take three and assign local ordinals 1–3. Identical input is deep-equal.

### 3.8 Preview and exact commit

For each retained finding, capture the same exact target histogram used by the shipped command, derive the shipped parameters, create its node once, and retain one revision-neutral afterDocument. Preview and commit must use that same node ID and parameter fingerprint; never call createAdjustmentNode independently twice.

Mapping:

- highlight/shadow clipping → autoLevelsMap;
- low local contrast → autoContrastMap;
- gray-world cast estimate → autoWhiteBalanceGains.

**The staged transform, written down.** The shipped construction is two non-exported closures inside the store — `buildAutoNode` (src/state/editorStore.ts:2005-2031) and `appendConfiguredNode` (src/state/editorStore.ts:1979-1996) — so there is no exported primitive to reuse and editorStore.ts is read-only reference for this lane (§ 8). agentLookExecution reproduces the same three steps against the exact bound source, in this order:

1. **Histogram.** `resourceBridge.captureHistogram(activeLayer)`. A null histogram or `sampleCount === 0` refuses before any node exists, exactly as editorStore.ts:2013-2029 refuses; CR6's refusal renders § 3.12's ineligible/unavailable copy instead of the store's admission-warning toast, and performs no document or History work.
2. **Node.** Built byte-for-byte as src/state/editorStore.ts:4285-4310 builds it — Auto Levels and Auto Contrast: `createAdjustmentNode('levels')` with `params.levels` from `autoLevelsMap(histogram)` / `autoContrastMap(histogram)`; Auto White Balance: `createAdjustmentNode('channel-mixer')` with `params.rr/gg/bb` from `autoWhiteBalanceGains(histogram)`. The node is created **once** and its generated ID is retained in AgentLookStagedFixV1.
3. **Document.** `updateLayer(before, activeLayer.id, (current) => ({ ...current, effects: [...current.effects, node] }))`, mirroring editorStore.ts:1987-1990. `updateLayer` is the exported model helper at src/model/Document.ts:168, so CR6 imports it directly rather than reaching into the store. That value is the staged afterDocument for both the CR1 audition and the exact publication; no second derivation exists.

CR6 publishes that staged model through executeExactAgentDocumentCommand rather than calling `applyAutoLevels` / `applyAutoContrast` / `applyAutoWhiteBalance`, because the store commands publish their own history command with no exact witness or mutation checkpoint. Equivalence with the shipped commands is therefore an assertion, not an assumption: § 10 criterion 6 pins the staged afterDocument deep-equal (modulo the retained node ID) to the document the corresponding store command produces from the same histogram.

> **REVISION (review, 2026-09-03): § 3.8 previously said “capture the same exact target histogram used by the shipped command, derive the shipped parameters, create its node once” and named no primitive for the document transform — while the shipped construction is two non-exported editorStore closures and editorStore.ts appeared in neither ownership list. A divergent staged model would have passed every named test, since criterion 6 pinned one-node/one-revision/one-witness but no equivalence. The transform, the refusal, editorStore.ts's read-only status and the equivalence assertion are all now explicit.**

Hover or focus publishes the staged afterDocument through CR1. Pointer leave, focus leaving the row/pin pair, pointer cancel, or Escape clears only that owner's preview. Mouse/pen hover requires buttons === 0. Touch never synthesizes hover.

Activation reacquires the automation execution lock, recaptures the histogram, rederives parameters, and compares the canonical fingerprint. Drift clears the audition and asks for a fresh Look; it never commits a different correction than the one shown. Then agentLookExecution calls executeExactAgentDocumentCommand with the already-staged revision-neutral model, exact labels “Auto Levels,” “Auto Contrast,” or “Auto White Balance,” and an onExactPublication callback. Success requires:

1. exact before → exact staged model with one N→N+1 publication;
2. one fresh matching History command;
3. isExactAgentCommitWitnessV1 true;
4. one non-null AgentMutationCheckpoint bound to actionDigest; and
5. no second invocation from repeated pointer/click events.

Before publication failure is mutation-free. commit-state-uncertain never retries or blindly undoes. Undo uses revertAgentMutationCheckpoint and refuses after an intervening edit.

### 3.9 Look check

The detector retains one whole-document baseline in addition to the nine cell facts. It captures only the groups needed by the selected action:

- Auto Levels / Auto Contrast: contrast;
- Auto White Balance: white-balance.

For Auto Levels and Auto Contrast, derive:

~~~ts
{
  version: AGENT_OUTCOME_EXPECTATION_V1,
  scope: 'whole-image',
  assertions: [
    {
      metric: 'contrast-p01-to-p99',
      comparator: 'increase',
      rangeBp: [1, 10_000 - baselineContrast],
    },
  ],
}
~~~

For Auto White Balance, append one assertion to the same `assertions` array per whole-image axis whose baseline is outside [4,750, 5,250]. Above 5,250 uses decrease; below 4,750 uses increase; the upper bound is the maximum possible movement from that baseline. The cell and whole-image cast signs must agree for at least one axis or that cast candidate is discarded; every published finding stays actionable.

> **REVISION (review, 2026-09-03): the sketch was an AgentOutcomeAssertionV1, not the AgentOutcomeExpectationV1 that § 3.4 types the finding field as and that the evaluator consumes. The shipped expectation additionally requires `version` and `scope: 'whole-image'` and wraps assertions in an array (src/lib/automation/agent/agentOutcomeAssertion.ts:106-116; AGENT_OUTCOME_EXPECTATION_V1 at :51). As written it did not type-check, and the multi-axis white-balance case could not fit in a single-object literal.**

The expectation is fingerprinted before preview and rechecked before commit. After witnessed publication, capture the same groups on the exact successor and evaluate with evaluateAgentOutcomeExpectationV1. Render “Look check,” “Matched Look check,” or “Did not match Look check.” A check failure does not auto-undo. Missing after evidence renders the explicit unavailable sentence; it does not reuse the Agent prediction badge or feed repair/fence state.

### 3.10 Post-edit hotspots

agentCheckpointDiffHotspots.ts runs from the same exact bounded before/after samples and geometry used by computeAgentCheckpointDiffImage, before PNG encoding and buffer release. It performs no compositor render or readback.

Cut B runs only on the keyless seat. The caller passes a hotspot request alongside the existing rasters request only when runSource === 'local-planner'; on every other seat the component pass is not requested, no overlay or provenance sidecar is published, and the post-commit surface is byte-for-byte the pre-CR6 one. The compute module itself stays seat-agnostic and pure so its tests need no run context.

Algorithm:

1. First pass computes the existing per-pixel max absolute RGBA delta and global maxChannelDelta.
2. Candidate threshold is max(8, ceil(maxChannelDelta × 0.20)). Alpha-only deltas participate.
3. Use 8-neighbor connected components over pixels at or above that threshold.
4. Drop components smaller than max(4, ceil(totalPixelCount / 10,000)) pixels.
5. For every component accumulate area, sum magnitude, peak magnitude, weighted centroid, sample bounds, mean encoded-luminance before/after, and mean red/green and blue/green ratios where defined. Allocate typed arrays once; no per-pixel objects.
6. Sort by sum magnitude descending, then area descending, then top Y, then left X. Keep at most three.
7. Anchor at the magnitude-weighted centroid. Map sample bounds to document bounds with floor for starts and ceil for ends, clamp to document dimensions, and retain both sample and document dimensions in the frozen result.

~~~ts
interface AgentCheckpointDiffHotspotV1 {
  version: 'agent-checkpoint-diff-hotspot-v1'
  rank: 1 | 2 | 3
  sampleBounds: Readonly<{ x: number; y: number; width: number; height: number }>
  documentBounds: Readonly<{ x: number; y: number; width: number; height: number }>
  anchor: Readonly<{ x: number; y: number }>
  areaPixels: number
  coverageBp: number
  meanMagnitudeBp: number
  peakMagnitudeBp: number
  luminanceDeltaBp: number
  redGreenDeltaBp: number | null
  blueGreenDeltaBp: number | null
  executionAuthority: 'none'
}

interface AgentLookHotspotOverlayV1 {
  document: Document
  documentId: string
  revisionBefore: number
  revisionAfter: number
  actionId: string
  checkpointDigest: string
  publicationGeneration: number
  hotspots: readonly AgentCheckpointDiffHotspotV1[]
}
~~~

Zero diff yields zero pins. A smooth global adjustment may yield one component, not three fabricated zones. Labels use the largest honest measured delta: “Luminance +6.0%,” “Red/green −3.1%,” or the neutral “Changed pixels 4.2%” fallback. They never call a changed area a defect.

The existing AgentDiffViewer and result-review card stay present. Hotspots are an additive canvas projection of the same local evidence.

### 3.11 Marks, tint, and provenance

TransientCanvasMarksOverlay receives neutral DTOs and callbacks. Its wrapper is pointer-events-none; only focusable 44×44 pin buttons are pointer-events-auto. It sits above the pointer-transparent overlay canvas and below durable annotations. Pin events stop propagation and never capture/drag, so empty canvas continues to paint/select.

The painter receives a context, viewport projection, bounded hotspot/finding data, and active ID. It follows quickMaskOverlay's capped screen-resolution raster and nearest-sampled blit, but does not construct a Selection or allocate a document-sized raster. Draw active CR6 tint after quick mask and before selection ants/tool handles.

Marks are a non-exclusive overlay layer (north-star § 11 item 5): they never claim CR1's speculative-source occupant slot and are never hidden merely because another occupant holds it. CR6 hides its own tint in exactly two narrower cases, and both are honesty rules rather than exclusivity claims:

- another painter owns the same pixels and would composite ambiguously — Quick Mask or direct manipulation;
- the canvas is currently showing a document other than the one the marks were measured on — a history scrub or a run-checkpoint comparison — because a mark drawn over unmeasured pixels is a false statement. Pins and captions stay screen-reader reachable in that case; only the tint and the pin anchors are withheld until the committed frame returns.

> **REVISION (review, 2026-09-03): this paragraph previously suppressed CR6 tint whenever “another higher-priority CR1 owner is active,” which treats the marks as an occupant competing for the canvas's one speculative source. Orchestrator decision § 11 item 5 makes the marks a non-exclusive overlay layer instead, so suppression is now scoped to visual ambiguity and to frames showing pixels the marks did not measure.**

Pre-edit pin activation follows § 4/§ 5. Post-edit pin activation only focuses its caption or starts the existing human-only Pixel Provenance inspection at the anchor.

After a proven commit, derive provenance targets from exact before/after documents, never proposal arguments:

~~~ts
interface AgentPixelProvenanceBindingV1 {
  actionId: string
  stepOrdinal: number
  toolOrFixId: string
  revisionBefore: number
  revisionAfter: number
  checkpointDigest: string
  publicationGeneration: number
  target:
    | { kind: 'effect'; layerId: string; nodeId: string }
    | { kind: 'layer-stage'; layerId: string; stage: 'mask' | 'opacity' | 'blend' }
}
~~~

When, and only when, the user opens Pixel Provenance from a current hotspot, pass the matching sidecar into inspectPixelProvenance. If the real stage still matches exact layer/node/revision identity, insert a display-only Agent step {N} / checkpoint {publicationGeneration} marker immediately before it. The real adjustment/style/etc. stage retains its value and delta. If identity does not match, omit the marker and run ordinary provenance. Never auto-run three 64-stage inspections.

### 3.12 Final copy

All strings live in src/ui/automation/agentRun/look/agentLookCopy.ts; tests import constants/templates and never quote them.

**Program verbs.** North-star § 11 item 3 fixes one verb per action class, owned by CR1's copy module: approve what the canvas is showing (pre-commit) = **Approve**; post-commit verdict on an applied edit = **Keep**, never a pre-commit control; return-to-committed = **Back to Review**; cancel-and-close = **Cancel**; reopen-a-saved-version = **Put Back**. CR6's mapping is: the commit control (desktop button, Enter/Space, second phone tap, and the label CR6 supplies to CR1's peek-strip primary button) is **Approve**; clearing an audition and returning the canvas to the committed photo is CR1's fixed **Back to Review**; dismissing Look entirely is **Cancel**; CR6 has no reopen-a-saved-version action, so Put Back is unused. “Preview” stays available as CR6's audition verb because auditioning is not one of the four action classes. “Restore” and “Cancel Preview” are not strings.

> **REVISION (review, 2026-09-03): the copy table used “apply”/“applied” for the commit class and “Escape to restore” for return-to-committed. Both collide with the program verbs § 11 item 3 makes binding — “Restore” is explicitly not a string. The affected rows below now read Approve and Back to Review; the measured finding sentences, which say “Preview Auto Levels …”, are unchanged because Preview is the audition, not a commit.**

> **REVISION (verb pass, 2026-09-03): the program verb for a pre-commit act is Approve, not Keep.** An earlier north-star draft said "commit = Keep" and this spec copied it. North-star § 11 item 3 was corrected on 2026-09-03, and cr1 § 3.6 now carries two rows: **Approve** is the pre-commit act of applying what the canvas is showing, and **Keep** is only a verdict on an edit that has already been applied. Pre-commit occurrences of Keep in this spec now read Approve; post-commit Keep is unchanged, and no existing Approve control is relabelled. Look's commit control, its peek-strip label and its audition caption therefore read Approve; the post-commit `Kept` and `The edit was kept` rows are unchanged because they report an edit that has already landed.

| Use | Final copy |
|---|---|
| Button | Look |
| Commit control (desktop button, peek-strip primary, keyboard) | Approve |
| Clear the audition and return the committed photo | Back to Review (CR1's fixed label; CR6 supplies no alternative) |
| Dismiss Look entirely | Cancel |
| Tooltip | Check this photo locally for clipping, color cast, and low contrast |
| No-document accessible reason | Open or create a document to check its look |
| Explainer | Look checks this photo locally for clipping, color cast, and low contrast. Nothing changes until you approve a suggestion. |
| Loading | Checking this photo locally. No changes yet. |
| Ready, singular | One Look finding is ready. Focus it to preview the suggestion. |
| Ready, plural | {N} Look findings are ready. Focus a finding to preview its suggestion. |
| Empty | No automatic tone or white-balance suggestion crossed the Look thresholds. |
| Unavailable | Look could not complete a current local measurement. The photo is unchanged. |
| Ineligible | Look can suggest a correction when one unlocked, full-canvas photo layer is active. The photo is unchanged. |
| Stale | The document changed, so the Look findings were dismissed. |
| Region name | Look findings |
| Highlight finding | Highlights are clipped {N}% in the {location}. Preview Auto Levels for the whole active photo layer. |
| Shadow finding | Shadows are clipped {N}% in the {location}. Preview Auto Levels for the whole active photo layer. |
| Cast finding | Gray-world color cast is estimated here: red/green {R}, blue/green {B}. Preview Auto White Balance for the whole active photo layer. |
| Contrast finding | Local tone spread measures {N}% in the {location}. Preview Auto Contrast for the whole active photo layer. |
| Audition | Previewing {action} on the whole active photo layer. No document or History change. Press Enter or Space to Approve, or Escape for Back to Review. |
| Kept | {Action} kept as one undoable step. |
| Check pass | Matched Look check |
| Check fail | Did not match Look check |
| Check unavailable | The edit was kept, but Look could not measure the result. |
| Post-edit pin | Change hotspot {rank} of {count}. {delta}. Activate to inspect what contributed. |
| Provenance marker | Agent step {N} · checkpoint {generation} |

The nine location words are fixed: upper left, upper center, upper right, middle left, center, middle right, lower left, lower center, lower right.

### 3.13 V2 follow-on — semantic finding regions

V2 may replace grid rectangles with locally computed subject, background, and sky-estimate candidates only after separately measuring cold initialization, queue wait, inference, GPU readback, and candidate construction. The shipped model is 256×256×6 and source-bound (src/lib/automation/spatial/localSegmentation.ts:5). Subject/background are model-derived, while sky-estimate is a top-edge-seeded heuristic, not a model class (src/lib/automation/spatial/localSegmentation.ts:187). Candidate bytes are defensive/session-local and human acceptance is one-use (src/lib/automation/spatial/localSegmentation.ts:241).

V2 must say “sky estimate,” retain local-only/human-only acceptance, and never let a candidate mask become execution authority, provider input, persisted annotation, or automatic selection. There is no current repository latency measurement, so CR6 v1 promises no segmentation timing and edits no segmentation files.

## 4. Phone form

At 375×812:

1. The blank keyless intake shows the existing goal and primary action first, then a full-width minimum-44 px Look button. It does not auto-run, prefetch the CR6 root, or hide the normal goal path.
2. Activating Look keeps focus on the initiating control while queued/loading and announces Loading through CR1's existing channel.
3. When findings publish, the full modal sheet transitions through CR1's peek contract into a non-modal bottom strip. Per north-star § 11 item 4 that strip is genuinely non-modal — the sheet drops role=dialog, aria-modal and the focus trap, and AppShell drops backdrop and canvas isolation in the same render — so the canvas is not inert and the 44 px pins are reachable. CR6 fills CR1's composition slots: the identity/summary slot carries the active finding sentence, the primary commit button carries CR6's supplied label **Approve**, and the secondary return control is CR1's fixed **Back to Review**. CR6 claims no fixed strip height and reads CR1's published measured inset.
4. First tap on a pre-edit pin auditions it and records that exact finding as touchActive. It does not mutate. A second tap on the same still-current pin commits. A tap on a different pin changes the audition and becomes that pin's first tap.
5. After commit, post-edit pins are display-only. One tap focuses the caption; a deliberate Activate/Inspect action opens Pixel Provenance. No double-tap on a hotspot mutates.
6. Tapping outside, Escape, sheet expansion, Stop, tab/document change, or tool takeover clears the audition. It does not undo a committed edit.
7. No swipe, drag, long press, pointer-cancel, or ambient timeout applies, keeps, undoes, or accepts anything.
8. Test both 375×812 and the 390×420 short-height canary. Pins may be omitted when their anchors are offscreen, but every finding remains reachable from the strip and its labelled region.

If CR1's rebased phone host remains aria-modal while the canvas is meant to be active, CR6 stops. It must not make background canvas controls focusable through an aria-modal ancestor conflict.

## 5. Keyboard and screen-reader form

1. Look is a native button. Enter/Space starts the operation; disabled reasons use the exact copy in § 3.12.
2. Pins are native buttons in one region labelled “Look findings,” ordered by deterministic rank. Each button's accessible name includes ordinal, measured sentence, whole-layer scope, and current verb.
3. Focus is the keyboard twin of hover and auditions immediately. Enter/Space from that focused audition Approves the pre-edit suggestion. Escape first clears an audition (Back to Review); a second Escape Cancels Look and returns focus to the Look button.
4. Post-edit pins never use Enter/Space as a mutation. Activation opens/focuses explanatory copy or Pixel Provenance.
5. The non-interactive finding table remains associated through aria-describedby; it does not create a second set of tab stops. Offscreen pins disappear visually, but the ordered findings remain screen-reader reachable.
6. Pointer/focus movement between one pin and its matching row/caption uses a shared focus-within boundary so it does not flash-clear the preview.
7. Reuse CR1's generalized Look-preview live channel. Announce loading once, ready once, audition after settle, kept once, and stale/unavailable once. Add no aria-live node to CanvasView's current five.
8. The portalled canvas marks host carries data-automation-workspace-host="true" so the global keymap recognizes it as part of the automation workspace. Focus rings remain visible, state hue is not label text, and motion-reduce removes settling animation.

## 6. Byte contract

### Root decision

Requested manual chunk: **agent-look** — reserved by the orchestrator per north-star § 11 item 8, alongside editor-coach for CR8.

- emitted directory: agent-look-lazy/;
- optional-root key: agentLook;
- exact predicate: **isAgentLookOnDemandChunkName(name: string)**, matching the shipped chunk-**name** convention at scripts/chunk-policy.ts:129-172 (isAgentRunOnDemandChunkName, isLutPickerOnDemandChunkName, isPixelProvenanceOnDemandChunkName, isLocalSegmentationOnDemandChunkName, …);
- budget family: Agent on-demand, because only the already-open Agent Run workspace fetches it;
- load events: a human Look gesture on the keyless seat;
- no document-open, AppShell, Project Hub, MenuBar, or service-worker install fetch.

> **REVISION (review, 2026-09-03): the requested predicate was `isOnDemandAgentLookAssetPath`, a shape no registration file uses — every shipped predicate matches a chunk name, not an asset path (scripts/chunk-policy.ts:129-172). Handing the orchestrator a name in a non-existent convention invites a registration the three exact-list tests cannot pin. Renamed to `isAgentLookOnDemandChunkName`, which is also the name north-star § 11 item 8 uses.**

**What is behind this root, and what is not.** Cut B's compute does not live here:

| New module | Owning chunk | Why |
|---|---|---|
| src/ui/automation/agentRun/look/AgentLookController.tsx, AgentLookFindings.tsx, agentLookCopy.ts | agent-look (new) | fetched only by a human Look gesture, through the agent-lazy bridge below |
| src/lib/automation/agent/agentLookFinding.ts, execution/agentLookExecution.ts | agent-look (new) | reached only from the controller; both need exact pins ahead of any generic prefix |
| src/ui/automation/agentRun/run/agentLookEntry.ts | agent-run → agent-lazy/ (existing, via the vite.config.ts:282 `src/ui/automation/agentRun/` prefix pin) | it is the bridge: the only value import into the new root, and that import is dynamic |
| src/lib/automation/agent/agentCheckpointDiffHotspots.ts | agent-run → agent-lazy/ (existing, via the vite.config.ts:286 `src/lib/automation/agent/agentCheckpointDiff` prefix pin) | its only caller is CanvasView's checkpoint-diff path, reached through the existing dynamic stores group at src/ui/canvas/CanvasView.tsx:4435-4438, where the raw rasters live (:4501-4513) |
| src/ui/canvas/overlay/transientCanvasMarkPainters.ts, TransientCanvasMarksOverlay.tsx | CanvasView's own graph | agent-agnostic presentation primitives with no agent, annotation or store import; if CanvasView reaches them statically their delta is eager and is measured and stated under north-star § 4.9, and the lane escalates rather than landing silently if that delta crosses bundle-audit § 5's 2 kB threshold |

> **REVISION (review, 2026-09-03): agentCheckpointDiffHotspots.ts had no named owning chunk, and either answer broke a stated rule — inside agent-look it forces a CanvasView specifier into the root the boundary test forbids; inside agent-lazy the “both cuts behind one root” claim and the per-root estimate are wrong. The existing agentCheckpointDiff prefix pin at vite.config.ts:286 already routes it to agent-run/agent-lazy, so agent-lazy is both the only boundary-satisfying answer and the zero-registration one. § 3.1 and the estimate below are restated per root.**

This root choice follows docs/agents/bundle-audit.md:93. If the owner selects a global canvas-edge or Command Palette door available before Agent Run opens, this root decision is invalid: stop, rename/reclassify the root, and repeat the byte design rather than hiding it in the Agent family.

### Orchestrator-owned reservation

Before CR6 implementation, the orchestrator reserves the root in:

- scripts/chunk-policy.ts:118 — exact registry, predicate, mapper;
- vite.config.ts:7, vite.config.ts:151, vite.config.ts:373, vite.config.ts:478 — import, optional root, emitted directory, manualChunks dispatch, and source pins after files exist;
- scripts/sw-build.ts:64, scripts/sw-build.ts:190, scripts/sw-build.ts:224 — precache exclusion and optional-root accounting;
- scripts/check-bundle-budget.ts:574, scripts/check-bundle-budget.ts:625, scripts/check-bundle-budget.ts:670 — boot-forbidden, precache-excluded, Agent-family lists;
- docs/agents/bundle-audit.md:77 — exact root contract, plus the stale prose at :89 (~19.6 kB headroom), :98 (300 kB fence) and :118 (“four test files”);
- the **three** existing registration tests — scripts/chunk-policy.test.ts, scripts/sw-build.test.ts, scripts/check-bundle-budget.test.ts;
- **plus the new fourth central test, scripts/vite.config.chunk-policy.test.ts** (chunk-name → emitted-root mapping over vite.config.ts's manualChunks dispatch and source-pin map) — the gap cr5/cr6/cr8 found missing, required by north-star § 4.9 and named in § 11 item 8. CR6 does not supply, edit or substitute for it.

> **REVISION (review, 2026-09-03): this section previously listed only the three registration tests and offered CR6's feature-boundary contract test as “the fourth proof”, declining to ask for a fourth central test. That reading was correct against a stale north-star copy and is now superseded: constraint § 4.9 and § 11 item 8 require the orchestrator's own fourth test over the Vite manual-chunk map, which a feature-local test in src/ cannot cover. Verified missing in the tree: scripts/ holds exactly the three test files, and no test asserts the manualChunks map.**

Separately, and not as a registration proof, CR6 creates src/ui/automation/agentRun/look/agentLookBoundary.contract.test.ts with the feature. It proves dynamic-only loading, no document-open import, post-gesture idle scheduling, contained failure, no annotationSlice import, and no **static** value import from CanvasView/AppShell into the root.

Exact source pins for every new root-owned production module must precede the generic agent-run prefix at vite.config.ts:282. Existing agentCheckpointDiff files — and the new agentCheckpointDiffHotspots.ts sibling, which the vite.config.ts:286 prefix pin already covers — stay in agent-lazy; Pixel Provenance stays in provenance-lazy; autoEnhance.ts stays in its current caller-owned graph. Do not repin shared modules merely to make the new root look larger or smaller.

### Estimate and stop rule

Planning estimate: **7.5 kB gzip total new reachable JavaScript**, per root:

- **agent-look (new):** ~4.5 kB — Cut A's controller, findings table, copy module, finding policy and execution adapter;
- **agent-run → agent-lazy/ (existing):** ~3.0 kB — Cut B's agentCheckpointDiffHotspots.ts plus the agentLookEntry.ts bridge;
- **CanvasView's own graph:** the two transient-mark presentation modules, whose delta is eager if CanvasView reaches them statically;
- plus content-hash noise and possible small movement in agent-lazy/provenance-lazy.

This is deliberately an escalation-class estimate, not a promise. There is no current dist.

Implementation procedure:

1. Before editing, run npm run build then npx vite-node scripts/check-bundle-budget.ts and quote all five numbers.
2. After implementation, repeat at the same build identity where practical.
3. Report the full agent-look first-fetch size, the agent-lazy before→after delta, the aggregate Agent-family before→after delta, and the eager (entry/boot) delta, each separately.
4. Per north-star § 4.9 the byte rule is measured, not zero: every fence stays green, the boot shape guard and precache root set are unchanged, and every eager delta is measured and stated. CR6 edits the eager CanvasView, so byte identity on entry and boot is not the gate and is not claimed.
5. If any measured delta exceeds 2.00 kB, stop before landing. Investigate genuine de-duplication/eviction, then obtain the orchestrator's measured owner decision — or fall back to the Cut A / CR6b split in § 3.1. Never raise a fence in this lane.

> **REVISION (review, 2026-09-03): step 4 previously required “entry, boot, and install-precache to be 0.00 kB delta at gate precision”. North-star § 11 item 1 deletes every private 0.00 kB landing gate in favour of § 4.9's measured rule, which is the only byte rule; a lane that edits CanvasView cannot honour literal identity anyway. The estimate is restated per root now that Cut B is not behind agent-look.**

No new icon, Radix package, bitmap, model, font, or precached asset is allowed. Use CSS-numbered pins and existing primitives. A new Lucide symbol can grow icons-lazy and install-precache even when the surface root is correct, so it is forbidden for v1.

## 7. Parity

**None.**

CR6 registers no editor command and changes no Agent reachability. editor.image.auto-contrast, editor.image.auto-levels, and editor.image.auto-white-balance remain reviewed-local at src/lib/automation/agent/agentCommandParityDecisions.ts:483-485 (:482 is editor.image.auto-color, which CR6 does not bind). The finding activation is a direct human-reviewed local control, not an AgentProposal or tool.

Do not edit:

- AUTOMATION_PHOTO_ACTIONS or its 25-action schema;
- AGENT_TOOL_NAMES, agentProviderTurnToolDefinitionsV1, or provider instructions;
- AgentProposalV1, plan grammars, recipe grammars, or deferred operation classes;
- agentCommandParityDecisions.ts; or
- saved-selection ordinal addressing.

Provider declarations remain the fixed list at src/lib/automation/agent/agentProviderTurn.ts:470. Preview roles remain current/before/after/diff/crop with a maximum of four parts (src/lib/automation/agent/agentRunProtocol.ts:133). Saved selections remain 1-based ordinal references only (src/lib/automation/agent/selection/agentSelection.ts:6). Hotspot ordinals are local DOM order and never cross any wire.

## 8. Scope — file ownership

### Positive ownership

The implementation lane may create or edit only:

- src/lib/automation/agent/agentLookFinding.ts
- src/lib/automation/agent/agentLookFinding.test.ts
- src/lib/automation/agent/execution/agentLookExecution.ts
- src/lib/automation/agent/execution/agentLookExecution.test.ts
- src/lib/automation/agent/agentCheckpointDiffHotspots.ts
- src/lib/automation/agent/agentCheckpointDiffHotspots.test.ts
- src/lib/automation/agent/agentCheckpointDiffImage.ts
- src/lib/automation/agent/agentCheckpointDiffImage.test.ts
- src/lib/automation/agent/canvasPort.ts
- src/ui/canvas/CanvasActionsContext.tsx
- src/ui/canvas/CanvasView.tsx
- src/ui/canvas/CanvasView.agentLook.test.tsx
- src/ui/canvas/agent/agentImageInspectionSample.ts
- src/ui/canvas/agent/agentImageInspectionSample.test.ts
- src/ui/canvas/overlay/transientCanvasMarkPainters.ts
- src/ui/canvas/overlay/transientCanvasMarkPainters.test.ts
- src/ui/canvas/overlay/TransientCanvasMarksOverlay.tsx
- src/ui/canvas/overlay/TransientCanvasMarksOverlay.test.tsx
- src/lib/pixelOps/pixelProvenance.ts
- src/lib/pixelOps/pixelProvenance.test.ts
- src/ui/canvas/overlay/PixelProvenanceInspector.tsx
- src/ui/canvas/overlay/PixelProvenanceInspector.test.tsx
- src/ui/automation/agentRun/look/agentLookCopy.ts
- src/ui/automation/agentRun/run/agentLookEntry.ts
- src/ui/automation/agentRun/run/agentLookEntry.test.ts
- src/ui/automation/agentRun/look/AgentLookController.tsx
- src/ui/automation/agentRun/look/AgentLookController.test.tsx
- src/ui/automation/agentRun/look/AgentLookFindings.tsx
- src/ui/automation/agentRun/look/AgentLookFindings.test.tsx
- src/ui/automation/agentRun/look/agentLookBoundary.contract.test.ts
- src/ui/automation/agentRun/run/AgentRunIntakeRegion.tsx
- src/ui/automation/agentRun/run/AgentRunIntakeRegion.test.tsx
- src/ui/automation/agentRun/AgentRunWorkspace.tsx
- src/ui/automation/agentRun/AgentRunWorkspace.test.tsx
- src/ui/automation/agentRun/workspace/types.ts
- tests/e2e/agent-run.browser.spec.ts
- tests/e2e/touch-agent-run.browser.spec.ts
- docs/manual/agent-run.md
- docs/manual/accessibility.md
- CHANGELOG.md, only one CR6 entry under Unreleased

**Shared files.** CanvasView.tsx, CanvasActionsContext.tsx and AgentRunWorkspace.tsx are shared with CR1, CR4 and CR8. North-star § 11 item 10 allows each lane **one additive seam** in each of them and no lifecycle rewrite. CR6 may edit them only after rebasing on CR1, only additively at CR1's landed slot, and CR8 rebases onto CR6's seam afterwards. If CR1's landed contract cannot accept the staged document or coexist with non-exclusive marks without a second compositor-preview slot, stop and return the needed CR1 amendment; do not edit CR1's files or fork the architecture.

CR1's own new modules are negative ownership for this lane: src/lib/automation/agent/review/agentProposalPreviewDocument.ts (and its three tests), src/ui/automation/agentRun/proposal/AgentCanvasReplyControls.tsx, src/ui/automation/agentRun/workspace/AgentWorkspacePeekContext.tsx, and CR1's edits to AgentWorkspaceShell.tsx, ProposalPreviewControls.tsx, AgentRunDecisionRegion.tsx, src/automationRuntime/proposalPreviewCoordinator.ts and src/ui/layout/AppShell.tsx.

> **REVISION (review, 2026-09-03): the previous sentence “CR1-owned files are not positive CR6 ownership” contradicted the positive list, which contains CanvasView.tsx and CanvasActionsContext.tsx — files the north star hands CR1 a slot in. An implementer hitting a merge conflict had no rule. The shared-file rule and CR1's actual module paths are now stated, together with the cr6 → cr8 ordering edge binding rule 5 implies.**

### Negative ownership

The implementation lane must not edit:

- PLAN.md, .codex/README.md, AGENTS.md, CLAUDE.md, this spec, or docs/adr/**;
- .codex/cr1-canvas-reply.md or any sibling spec;
- scripts/chunk-policy.ts, vite.config.ts, scripts/sw-build.ts, scripts/check-bundle-budget.ts, docs/agents/bundle-audit.md, or their registration tests — the three existing ones and the orchestrator's new scripts/vite.config.chunk-policy.test.ts; the orchestrator owns root reservation;
- src/state/editorStore.ts — **read-only reference**. § 3.8 reproduces its non-exported buildAutoNode / appendConfiguredNode transform against the exact bound source; CR6 neither extracts a shared helper from it nor changes the shipped Auto commands;
- src/lib/automation/agent/agentEditCritic.ts and its test—CR8 owns production critic wiring;
- src/state/slices/annotationSlice.ts, src/ui/canvas/overlay/AnnotationOverlay.tsx, project/session codecs, autosave, Library, Jobs, run-history persistence, taste-ledger, or Document annotation types;
- src/lib/automation/recipe/recipeTypes.ts, src/lib/automation/agent/plan/agentPlanPresets.ts, src/lib/automation/agent/agentCommandParityDecisions.ts, src/lib/automation/agent/agentProviderTurn.ts, src/lib/automation/agent/agentRunProtocol.ts, generated provider artifacts, or command-catalog pins;
- CR4's consent/Prepare/Keep/Undo/rolling-window implementation and the canonical E2E helpers the orchestrator's RENAME LANE leaves behind — **prepareAndRunProviderGoal** and **runInstantLocalGoal** (the retired name was prepareAndRunAgentGoal). CR6 lands after that lane, calls the new names, and does not change them;
- CR7's segmentation runtime, candidate/selection authority, and spatial parity files;
- CR8's coach/critic voice and history-index caches;
- HistoryPanel or taste-memory behavior; and
- package dependencies, icons, assets, models, or service-worker generated output.

## 9. Out of scope — with reasons

1. **Automatic/on-open Look.** Violates the binding gesture-only and document-open bundle contracts.
2. **Canvas-edge or Command Palette primary door.** Owner decision; it changes importer/root classification and is not smuggled into this Agent-root spec.
3. **One-press automatic correction choice.** New treatment-selection authority, restore-point obligation, and ADR amendment; refused by ADR 0072.
4. **Multilayer, transformed, masked, styled, clipped, text/vector, or selected targets.** Composite diagnosis and active-layer histogram are not equivalent.
5. **Provider Look, provider-seat post-edit marks, provider hotspot coordinates, or visible ordinal wire slots.** Both cuts are keyless-only in v1: companion, hosted-proxy and BYO-key seats gain no Look door, no hotspot pins, no captions and no provenance sidecar, and their post-commit surface is unchanged. Local ordinals are not saved-selection slots. Extending Cut B to provider seats is § 14 item 4, not this lane.
6. **Global removal of “Not verifiable,” AgentDiffViewer, verdict/advisory copy, Starters, Prepare, Approve, Keep, or Undo.** They remain truthful fallbacks and are owned by other lanes.
7. **Critic production wiring or voice.** CR8 owns it; CR6's pre-edit detector is a separate grammar.
8. **Pin drag/re-measure, freehand regions, Selection, masks, or regional treatments.** A display mark carries no spatial authority.
9. **Worker extraction.** V1 bounded typed-array work is outside render/rAF but remains main-thread; a Worker needs a second root/transfer design.
10. **Automatic provenance at every pin.** Up to 64 compositor stages per point is too costly and violates the human-only inspector boundary.
11. **Semantic subject/background/sky findings.** V2 only, after latency measurement and CR7 authority work; sky remains an estimate.
12. **Threshold personalization or taste-ledger writes.** Thresholds are repository constants; no personal inference chooses a correction.
13. **A promise that Auto Levels recovers clipped detail.** The shipped math cannot reconstruct lost pixels.
14. **Any fence increase.** Byte growth must be measured, reduced, or explicitly approved by the owner outside this lane.

## 10. Acceptance criteria

### Cut A — Before

1. **Only a gesture requests Look.** App mount and document open/create/import/restore/tab switch issue zero agent-look imports, zero idle Look callbacks, and zero readbacks. Pressing the blank keyless Look button schedules exactly one cancelable idle import.
   - npx vitest run src/ui/automation/agentRun/look/AgentLookController.test.tsx
   - npx vitest run src/ui/automation/agentRun/look/agentLookBoundary.contract.test.ts
2. **The batch is exactly bounded.** A 10×8 document produces nine row-major, gap-free, non-overlapping rects at ≤3,640 samples each plus one ≤32,768-sample whole-document baseline; all ten calls are sequential and total ≤65,528. Dimensions below 3 or any missing/<64-sample cell refuse the whole result.
   - npx vitest run src/lib/automation/agent/agentLookFinding.test.ts src/ui/canvas/agent/agentImageInspectionSample.test.ts
3. **Thresholds and rank are exact.** Minus-one/exact/plus-one cases hold for 100/250/3,000 bp; one finding per action; deterministic severity/action/cell ordering; at most three; frozen deep-equal output.
   - npx vitest run src/lib/automation/agent/agentLookFinding.test.ts
4. **Eligibility is honest.** Each excluded layer/document feature refuses before showing an action. One eligible full-canvas raster, including existing effects, succeeds.
   - same test plus src/ui/automation/agentRun/look/AgentLookController.test.tsx
5. **Audition is revision-neutral.** Hover/focus/first phone tap changes no Document object, revision, History, selection, autosave input, checkpoint, or run budget; owner-token cleanup cannot clear a newer preview.
   - npx vitest run src/ui/automation/agentRun/look/AgentLookController.test.tsx src/ui/canvas/CanvasView.agentLook.test.tsx
6. **Commit is exact, once, and equal to the shipped command.** Click/Enter after audition or second same phone tap publishes one node, one N→N+1 revision, one matching History command, one exact witness, and one checkpoint. Repeated events, stale source, active-target drift, histogram drift, lock refusal, and empty histogram do not double-commit; uncertain publication never retries. **Equivalence:** for each of the three actions the § 3.8 staged afterDocument is deep-equal — modulo the one retained generated node ID — to the document the corresponding store command (applyAutoLevels / applyAutoContrast / applyAutoWhiteBalance) produces from the same histogram, and an unavailable or zero-sampleCount histogram refuses before any node exists, matching src/state/editorStore.ts:2013-2029.
   - npx vitest run src/lib/automation/agent/execution/agentLookExecution.test.ts
   - **REVISION (review, 2026-09-03):** the equivalence sentence is new. This criterion pinned one-node/one-revision/one-witness but nothing against the shipped math, so a divergent staged model would have passed every named test while § 3.8's central claim went unproven.
7. **Look check is real.** Every committed Look action has the correct whole-image baseline and after group. Missing baseline refuses before mutation; after loss renders check-unavailable. Harness expectation never reaches repair, fence, or model-prediction presentation.
   - npx vitest run src/lib/automation/agent/agentLookFinding.test.ts src/ui/automation/agentRun/look/AgentLookController.test.tsx

### Cut B — After

8. **Hotspots share the existing readback.** No second render/readback/PNG decode. Empty diff gives zero, alpha-only changes count, threshold/min-area edges hold, diagonal adjacency proves 8-connectivity, ties are deterministic, global change may yield one, and output caps at three.
   - npx vitest run src/lib/automation/agent/agentCheckpointDiffHotspots.test.ts src/lib/automation/agent/agentCheckpointDiffImage.test.ts
9. **Projection and tint are bounded.** Extreme aspect ratios, edge clamps, zoom/pan/DPR, offscreen anchors, active-only tint, painter save/restore, draw order, and no document-sized allocation are pinned.
   - npx vitest run src/ui/canvas/overlay/transientCanvasMarkPainters.test.ts src/ui/canvas/overlay/TransientCanvasMarksOverlay.test.tsx
10. **Marks are powerless and ephemeral.** No annotation/document/history/selection/mask/provider/persistence write; clear on every § 3.5 transition; stale publication cannot resurrect. Post-edit activation only explains.
    - npx vitest run src/ui/automation/agentRun/look/AgentLookController.test.tsx src/ui/automation/agentRun/AgentRunWorkspace.test.tsx
11. **Provenance is exact and human-only.** A matched new node gets one agent-step marker with action/revisions/publication generation; reorder/stale/unknown target omits it; no inspection runs until explicit activation.
    - npx vitest run src/lib/pixelOps/pixelProvenance.test.ts src/ui/canvas/overlay/PixelProvenanceInspector.test.tsx

### Copy, parity, bundle, and browser

12. **Copy is centralized and old copy stays.** New tests import agentLookCopy; existing strings/tests in § 1.12 remain unchanged.
    - npx vitest run src/ui/automation/agentRun/look/AgentLookFindings.test.tsx src/ui/automation/agentRun/run/AgentRunIntakeRegion.test.tsx src/ui/automation/agentRun/workspace/GoalComposer.test.tsx
13. **Provider seats are unchanged in bytes, rows and surface.**
    - npm run agent:parity:check
    - npx vitest run src/lib/automation/agent/agentProviderTurn.test.ts src/lib/automation/agent/agentRunProtocol.test.ts src/ui/automation/agentRun/AgentRunWorkspace.test.tsx
    - Expected: the three auto commands remain reviewed-local at agentCommandParityDecisions.ts:483-485; declaration count/order, instructions, request serialization, preview roles, and saved-selection ordinals do not change.
    - Expected, additionally: with runSource !== 'local-planner', a witnessed commit renders **no** Look door, no hotspot pins, no captions and no provenance sidecar, and the post-commit surface is identical to the pre-CR6 render. Pin one provider-seat case per cut.
    - **REVISION (review, 2026-09-03):** the surface expectation is new. The criterion checked provider bytes and parity rows only, so Cut B could have added a post-commit canvas surface to companion, hosted-proxy and BYO-key seats without failing anything.
14. **Bundle contract holds.**
    - npm run build
    - npx vite-node scripts/check-bundle-budget.ts
    - Expected: agent-look-lazy exists only after feature source exists; no static precache import; every fence green; the boot shape guard and precache root set unchanged; all five figures reported, plus the per-root deltas of § 6; any eager delta measured and stated per north-star § 4.9; >2.00 kB on any of them stops for owner disposition.
    - **REVISION (review, 2026-09-03):** the “entry/boot/precache delta 0.00 kB at gate precision” expectation is deleted per north-star § 11 item 1 — § 4.9's measured rule is the only byte rule, and this lane edits the eager CanvasView.
15. **Desktop E2E pins the visible moment.**
    - npx playwright test --config=playwright.agent.config.ts --project=chromium-agent-run tests/e2e/agent-run.browser.spec.ts
    - Collection proof first, so a zero-test run cannot read as green: `npx playwright test --config=playwright.agent.config.ts --project=chromium-agent-run tests/e2e/agent-run.browser.spec.ts --list` must list the new cases by name before the run is trusted.
    - Extend, do not rewrite, the current before/after/heatmap assertions. Prove click → findings, hover/focus preview, one commit, post-edit hotspot, zoom/pan alignment, and no provider request. Call the post-RENAME helpers (`prepareAndRunProviderGoal`, `runInstantLocalGoal`).
16. **Phone E2E pins real touch.**
    - npx playwright test --config=playwright.agent.config.ts --project=chromium-agent-run tests/e2e/touch-agent-run.browser.spec.ts
    - Same `--list` collection proof before the run.
    - At 375×812 prove CR1 peek, canvas/pin reachability, first tap no mutation, second same tap one mutation, different tap switches, no swipe/drag commit, post-edit pin display-only, 44 px targets, and focus return.

17. **Source pins for the paths this lane touches remain live.**
    - npm run docs:source-pins -- src/ui/canvas/CanvasView.tsx
    - npm run docs:source-pins -- src/ui/automation/agentRun/
    - Expected: every chunk pin, docs-check literal, sha pin and source-reader test that depends on those paths is listed and still resolves; nothing this lane adds or moves leaves a dangling entry.
    - This spec's own file:line pins are re-read as binding rule 4's spec-then-falsify step, recorded as dated DEVIATION lines in the implementation report — not by this command.
    - Update docs/manual/agent-run.md, docs/manual/accessibility.md, and CHANGELOG.md only as owned.
    - **REVISION (review, 2026-09-03):** the criterion previously ran `npm run docs:source-pins -- .codex/cr6-marks-on-the-photo.md`. That tool filters an inventory of *source* paths by a path prefix (scripts/list-source-pins.ts:972-987, :1037-1050); a `.codex` markdown path matches zero entries and exits 0, so the step could not fail and validated nothing about this spec's pins. Documented usage is a source path (docs/agents/moving-files.md:12-13).

> **REVISION (review, 2026-09-03): criteria 15 and 16 (and the integration gate below) used `--project=chromium-desktop`, whose testMatch collects neither agent-run spec — all three commands would have selected zero tests and exited 0, reporting green desktop and phone evidence having run nothing. Both specs are collected only by playwright.agent.config.ts / project chromium-agent-run (playwright.config.ts:15-16 and its comment at :32-35; playwright.agent.config.ts:11-13; package.json:22 `test:e2e:agent-run`), which also brings the dev-only local-AI endpoints, WebGL flags and the serial port-4193 server the ordinary projects must never gain. The `--list` collection proof is added per docs/agents/e2e-discipline.md:80 so a silent skip cannot pass as evidence.**

### One serial integration gate

After rebase and root/ADR integration, the orchestrator runs exactly one sequence, never concurrently:

~~~sh
npm run verify &&
npx vitest run --no-file-parallelism &&
npx playwright test --config=playwright.agent.config.ts --project=chromium-agent-run \
  tests/e2e/agent-run.browser.spec.ts tests/e2e/touch-agent-run.browser.spec.ts
~~~

The fast-forward candidate is the tree that passes this sequence and the after bundle measurement.

## 11. Verification — the mutation script

The most load-bearing guard is layered: presentation cannot mutate, and the later executor cannot retarget a stale/fingerprint-different preview. Prove both arms.

### Arm A — first activation is only an audition

1. Target src/ui/automation/agentRun/look/AgentLookController.tsx.
2. Save its SHA-256 and a byte-identical temporary copy.
3. Neutralize the phone/activation state guard so the first tap calls commitStagedFinding instead of setting touchActive and publishing CR1 preview.
4. Run:

~~~sh
npx vitest run src/ui/automation/agentRun/look/AgentLookController.test.tsx
~~~

Required red: the named case “first touch activation auditions without document or History change; second same activation commits once” observes a revision/history mutation on the first tap. A red caused only by copy or missing mocks is not proof.

### Arm B — exact source and parameter fingerprint are both load-bearing

1. Target src/lib/automation/agent/execution/agentLookExecution.ts.
2. Save its SHA-256 and a byte-identical temporary copy.
3. Neutralize both equivalent guards together: make the live exact-binding predicate return true for a copied/stale Document, and bypass the recaptured-parameter fingerprint equality check.
4. Run:

~~~sh
npx vitest run src/lib/automation/agent/execution/agentLookExecution.test.ts
~~~

Required red: the named case “copied source plus histogram drift refuses before publication” publishes a command or loses its zero-history assertion. If only one guard is neutralized, the other may still refuse and create an equivalent-mutant false green; that is why both are removed together.

### Restore and record

Use a temporary directory, never Git checkout/reset:

~~~sh
mutation_dir=$(mktemp -d)
target_a=src/ui/automation/agentRun/look/AgentLookController.tsx
target_b=src/lib/automation/agent/execution/agentLookExecution.ts
cp "$target_a" "$mutation_dir/AgentLookController.tsx"
cp "$target_b" "$mutation_dir/agentLookExecution.ts"
sha_a_before=$(shasum -a 256 "$target_a" | awk '{print $1}')
sha_b_before=$(shasum -a 256 "$target_b" | awk '{print $1}')
# Make and run Arm A, restore target_a; make and run Arm B, restore target_b.
cp "$mutation_dir/AgentLookController.tsx" "$target_a"
cp "$mutation_dir/agentLookExecution.ts" "$target_b"
test "$sha_a_before" = "$(shasum -a 256 "$target_a" | awk '{print $1}')"
test "$sha_b_before" = "$(shasum -a 256 "$target_b" | awk '{print $1}')"
~~~

After restore, rerun both focused files to green. The implementation report includes target, mutation, command, observed red assertion, SHA before, SHA after restore, and restored green result for each arm.

This mutation proof does not establish threshold quality, browser alignment, bundle residency, or provider-byte parity; those remain separate acceptance gates.

## 12. Risks / known failure modes

1. **Thresholds are product decisions, not corpus calibration.** 100/250/3,000 bp are exact and testable, but may over-suggest on intentionally clipped or color-dominant photographs. Copy says estimate/suggestion, empty state does not call the photo good, and a later corpus lane can revise the versioned constants.
2. **Composite/target mismatch.** The one-layer envelope is intentionally severe. Relaxing one eligibility clause without a new equivalence proof can make a pin diagnose one population and alter another.
3. **Auto Levels does not recover clipped information.** Any “recover” copy is a release blocker.
4. **Ten GPU readbacks.** The aggregate byte cap is fixed, but nine rect compositor/FBO cycles plus one whole-document baseline can still be slower than one capture. Measure p50/p95 on representative 12/24/48 MP photos; do not promise 400 ms from the idle timeout.
5. **ABA and stale async work.** Tab A → B → A, undo branches with reused revision numbers, active-layer changes without revision bumps, context restoration, and old import completion all need exact object + epoch + generation fences.
6. **Preview/commit ID drift.** Creating a fresh node at commit would make the shown document different from the published one. Retain and prove one staged node/model.
7. **Commit uncertainty.** Once publication may have happened, retry/automatic undo is unsafe. Stop and tell the user to review current state.
8. **Diff-capability collision.** CanvasView currently holds a one-slot checkpoint image capability. CR6 needs owner-scoped capability identity so standalone Look capture cannot revoke an in-flight Agent result and vice versa.
9. **Hotspot noise.** One-byte differences, resampling, and smooth global edits can create giant or fragmented components. The explicit threshold/min-area/tie policy is load-bearing, and fewer than three is valid.
10. **Coordinate drift.** Sample/document aspect, floor/ceil projection, pan/zoom/DPR, and offscreen clipping must be tested together.
11. **Overlay steals tools.** Only buttons receive pointer events; no drag or pointer capture. Painter order must not obscure Quick Mask, selection ants, or active tool handles.
12. **Phone modal conflict.** CR6 cannot ship if CR1's peek leaves aria-modal/inert containment around supposedly reachable canvas pins.
13. **Focus flicker.** Moving focus between pin and caption can clear and immediately recreate a GPU preview; one shared focus-within boundary is required.
14. **Provenance cost/identity.** Serial stage IDs are unstable and one inspection can render 64 variants. Sidecar match is exact and invocation human-only.
15. **Root failure/offline cold use.** A rejected optional import must become local unavailable copy, not the app error boundary. Retry may still require a reload after connectivity returns because browsers can cache module-load failure.
16. **Byte headroom.** The 7.5 kB estimate exceeds the lane stop threshold and may consume much of recorded Agent headroom. Root reservation is not spending approval. The declared fallback is the § 3.1 split — Cut A lands, Cut B is reported as CR6b — not a fence raise and not a silent partial landing.
17. **Shared-file collisions.** CR1/CR4/CR8 can touch CanvasView, AgentRunWorkspace, intake, phone sheet, or E2E helpers. Rebase order and absolute ownership prevent parallel overwrite.
18. **A canvas-edge owner decision changes architecture.** It changes the importer, budget family, accessibility mount, and possibly boot bytes; implementation must not “just move the button.”
19. **Silent E2E skips.** Both browser specs are collected only by playwright.agent.config.ts. Any command that omits `--config` selects zero tests and exits 0. Treat a run without a matching `--list` as no evidence at all.

## 13. Report

The implementation lane's final message contains, in order:

1. **Outcome and commit(s).** State which cuts landed — Cut A alone, or Cut A plus Cut B — the root-reservation/ADR 0072 prerequisites used, and exact implementation commit SHA(s). If Cut B was deferred, say so as CR6b with the measured delta that caused it.
2. **PLAN.md paragraph** under this heading:

   ## Canvas Reply — cr6-marks-on-the-photo (<date>) <status>

   Paste this 4-sentence template after replacing every placeholder:

   > CR6 added a gesture-only Look at <confirmed placement>, keyless-seat only, loading the reserved `agent-look` root at <measured first-fetch kB> only after a human Look gesture; document-open issued no fetch, every fence stayed green, and the measured eager delta was <entry/boot numbers> under north-star § 4.9. Before an edit, <nine-cell/sample-budget result> produces at most three local findings, auditions through CR1's one transient-document slot, and approves <closed commands> only after a separate gesture with one exact witness and one mutation checkpoint. <Cut B disposition: landed / deferred as CR6b>: <hotspot algorithm/count> projects transient non-exclusive change marks from the existing agent-lazy diff readback and the human-opened provenance inspector labels <agent-step/checkpoint identity>; no mark persists or gains authority, and provider seats gained no surface. Verification passed <targeted counts>, <desktop/phone evidence from `--config=playwright.agent.config.ts --project=chromium-agent-run`, with the `--list` collection proof>, <serial integration gate>, and the five bundle axes moved <before→after numbers, per-root deltas and owner disposition>.

3. **README row:**

   | [`cr6-marks-on-the-photo.md`](cr6-marks-on-the-photo.md) | The Photo Points Back |

4. **Deviations.** Reproduce every planning and implementation deviation verbatim with current file:line evidence; say “none” only if none were added.
5. **Files changed.** Group by Cut A, Cut B, tests/docs, and orchestrator-owned prerequisite commits. Confirm no negative-ownership file was edited by the CR6 implementation commit.
6. **Focused verification.** Every command, file/test count, assertion count, and failure attribution.
7. **Mutation table.** Both arms from § 11 with observed red, SHA before/after, and restored green.
8. **Browser evidence.** Desktop plus 375×812 and 390×420; focus return, tap-twin behavior, no swipe/drag resolution, zoom/pan alignment, and whether the screen reader announcements were manually heard.
9. **Bundle evidence.** All five before/after numbers, deltas, agent-look full first-fetch size, the agent-lazy and provenance-lazy movement, the measured eager (entry/boot) delta stated per north-star § 4.9 rather than claimed as zero, static-import/shape status, and the explicit >2 kB owner disposition or evidence that it did not trigger.
10. **Authority/parity evidence.** Exact witness/checkpoint result, the § 10 criterion 6 equivalence result against the shipped store commands, provider snapshot result, unchanged declaration/preview-role/ordinal bytes, the provider-seat post-commit surface proof from criterion 13, and the statement that the three auto commands remain reviewed-local at agentCommandParityDecisions.ts:483-485.
11. **Remaining risks/follow-ons.** Threshold calibration, multilayer accuracy, v2 segmentation timing, and any owner call not resolved.

The implementation lane does not paste these into PLAN.md or .codex/README.md itself.

## 14. Open questions for the owner

1. **Confirm the primary Look door.** Recommendation: the blank idle keyless Agent Run intake, immediately after the existing primary action and before Plan Mode. It preserves the Agent-root and boot/precache contract. Choosing canvas-edge, Cmd+K-first, or a new collapsed header requires a revised importer/root/byte spec before implementation.
2. **Confirm ADR 0072.** The proposed ADR adds no provider or autonomous authority; it contains the new local micro-flow. If the owner wants one-press automatic treatment choice instead, reject this implementation and commission a separate authority amendment with restore-point-first behavior.
3. **Resolve the >2 kB disposition after real measurement, between two named shapes.** The planning estimate is 7.5 kB against a 2.00 kB stop rule. The implementation cannot land merely because the 355 kB aggregate fence has headroom. Shape 1: approve the measured spend after de-duplication/eviction work and land both cuts. Shape 2 (pre-approved fallback): land Cut A and report Cut B as **CR6b**, a declared follow-on with § 8's ownership unchanged. The owner picks a shape; the lane does not stop dead.
4. **Extending Cut B to provider seats — later, or never?** V1 gates both cuts on runSource === 'local-planner' because north-star constraint 1 is keyless-first for every change, not only for changes touching transport. Post-edit marks are already-local evidence and carry no egress, so a later lane could offer them on companion, hosted-proxy and BYO-key seats. That is a separate owner decision with its own provider-surface pins; CR6 does not take it.

   > **REVISION (review, 2026-09-03): item 3 was a stop, not a choice, and item 4 is new — the constraint-1 reading behind Cut B's provider reach had never been put to the owner.**

Implementation is otherwise unblocked once CR1, the exact lazy-root reservation, and ADR 0072 land. Multilayer support and semantic segmentation are follow-ons, not hidden blockers.

> **NOTE (orchestrator RENAME lane, 2026-09-04): the rename this spec is written against has LANDED. `prepareAndRunProviderGoal` is defined in `tests/e2e/agent-run.browser.spec.ts` with eleven provider call sites, and `runInstantLocalGoal` is defined in `tests/e2e/instant-local.agent-run.browser.spec.ts` and used by every admitted-window scenario there. `prepareAndRunAgentGoal` no longer exists anywhere in `tests/`; a rebased tree that still shows it is the wrong rebase point, exactly as this spec says.**

## 15. Implementation deviations (Canvas Reply cr6-impl, 2026-09-04)

Appended by the implementation lane under its brief's instruction to record every departure in
this file. Each one names what the spec assumed, what the rebased source proves, and what was
built instead. **Cut A landed; Cut B stopped before landing and is handed on as CR6b** — see the
byte deviation below for the measured number that caused the split.

> **DEVIATION (implementation, 2026-09-04):** § 8's negative list forbids `vite.config.ts` and § 6
> assigns every pin to the orchestrator; the lane brief re-scoped the file to this lane "for the
> exact pins". Built: four exact `agent-look` pins ahead of the generic `src/ui/automation/agentRun/`
> prefix pin, plus one `manualChunks` dispatch arm — see the next deviation for why that arm was
> not already there.

> **DEVIATION (implementation, 2026-09-04):** § 6 and north-star § 11 item 8 assume the orchestrator's
> reservation left `agent-look` fully wired. It did not: the root is registered in
> `scripts/chunk-policy.ts:159`, `scripts/sw-build.ts:252`, `scripts/check-bundle-budget.ts:720/790/825`
> and the emitted-root map (`vite.config.ts` `emittedChunkFileName`), but `manualChunks` had **no
> `agent-look` arm**, so the first pinned module was emitted into the install-precached `assets/`
> chunk. Measured on this lane's first build: the budget gate refused with
> "Install-precached assets/AgentLookController-*.js STATICALLY imports agent-lazy/…". The arm was
> added beside the `agent-project` / `agent-review` arms that document the identical AX3 failure.
> **`editor-coach` (cr8) still has no arm**, and the fourth registration test cannot see the gap:
> it walks chunk NAME → emitted root, and this is the step before it, source → chunk name.

> **DEVIATION (implementation, 2026-09-04):** § 3.12 and § 6's table put every string in
> `look/agentLookCopy.ts` behind the `agent-look` root. The door renders four of them — the button
> label, the tooltip, the no-document reason and the contained-failure sentence — BEFORE the root
> is fetched, so a static import from the intake would have made `agent-look` a static dependency
> of the workspace chunk: fetched on open rather than on a gesture, which is the one property the
> whole bridge exists to keep. Built: those four are defined in `run/agentLookEntry.ts` and
> re-exported by `agentLookCopy.ts`, so a reader still finds the whole vocabulary in one module and
> the edge runs root → workspace, which is free. Measured: leaving the copy module in `agent-lazy`
> instead cost 0.86 kB of the lane's shared charge (shared delta 1.77 → 0.91 kB).

> **DEVIATION (implementation, 2026-09-04):** § 2 row 9 states that "CanvasView gains no static
> import from `src/lib/automation/agent/**`". Current source already has nine
> (`src/ui/canvas/CanvasView.tsx:129, 150, 151, 224, 225, 226, 231, 232, 233, 234`), so that
> sentence does not describe the shipped tree. The rule that is actually ENFORCED is the boundary
> test's, which bans `@/automationRuntime/` and `@/ui/automation/agentRun/`
> (`src/ui/canvas/CanvasView.agentCapability.test.ts:66-69`). Built to the enforced rule and
> proven again for this seam in `CanvasView.agentLook.test.tsx`: CR6's two new Canvas modules
> import no agent, runtime, store or annotation module at all, and the marks arrive as neutral
> DTOs through the port.

> **DEVIATION (implementation, 2026-09-04):** § 3.11 says the painter follows `quickMaskOverlay`'s
> capped screen-resolution raster and nearest-sampled blit. A mark is an axis-aligned rectangle, so
> it needs no raster: two clipped `fillRect`/`strokeRect` calls per mark allocate nothing at all
> and are bounded by the canvas rather than by the document. That is strictly stronger than the
> rule it was modelled on, and § 10 criterion 9's "no document-sized allocation" holds by
> construction.

> **DEVIATION (implementation, 2026-09-04):** § 3.8 states the hover rule inline ("Mouse/pen hover
> requires `buttons === 0`. Touch never synthesizes hover."). jsdom's synthetic pointer events
> carry neither `pointerType` nor `buttons` — both arrive as `null` — so an inline guard would be
> untestable AND would read a real missing value as "a button is held", refusing every hover.
> Extracted to `transientCanvasMarkHoverAuditionsV1`, which treats an unknown value as "mouse,
> nothing held"; it is unit-tested directly and exercised for real by the touch browser spec.

> **DEVIATION (implementation, 2026-09-04):** § 4.3 asks CR6 to fill CR1's composition slots.
> `AgentCanvasReplyControls` also renders a chip and listbox on the DESKTOP column, which would put
> a second listbox of the same three findings beside the "Look findings" region that already is
> their accessible twin — a second surface this program does not add. Built: the host is mounted
> only in effective peek, where the review column is out of the tree and something has to stand in
> for it.

> **DEVIATION (implementation, 2026-09-04):** § 3.3 names one controller module.
> `useCanvasActionsRegistry` THROWS without a Canvas provider, so a component that resolves the
> live ports unconditionally cannot be rendered in a test at all. Split into `AgentLookHost` (the
> root's mounted entry point, which resolves the live ports) and `AgentLookController({ ports })`
> (the state machine, which takes them). Both live in the same pinned file; the bridge's dynamic
> import is unchanged.

> **DEVIATION (implementation, 2026-09-04):** § 1.10 lists the door's visibility conditions as
> runSource / stage / controller / blank goal. Since that was written, cr4 Half A proved that
> `effectiveRunSource === 'local-planner'` is answered PROVISIONALLY while a companion probe is
> unfinished, and that rendering a control on it flashes a keyless surface into a provider intake
> (it broke the landed first-screen pin at `tests/e2e/agent-run.browser.spec.ts:1169`). Built:
> `AgentRunWorkspace` hands the intake `lookAvailable={instantAvailability !== null}` — cr4 Half A's
> own proof, by name, not a second copy of its four conditions — and a source-shape test pins that
> the door reads that value and adds no seat test beside it.

> **DEVIATION (implementation, 2026-09-04):** § 3.9 says to evaluate the Look check with
> `evaluateAgentOutcomeExpectationV1`. That evaluator reads `AgentImageInspectionV1` records, while
> the detector holds the two parsed whole-image scalars. Built: the scalars are re-wrapped in the
> inspection shape and handed to the shipped evaluator unchanged, so ADR 0067's verdict semantics
> and its powerless result are the repository's, not this lane's.

> **DEVIATION (implementation, 2026-09-04):** § 3.6 assumes the request field alone narrows the
> readback. `CanvasView` derives the whole-document max edge from the fixed shipped constant, so a
> narrower whole-document read needed a second helper: `agentImageInspectionMaxEdgeForSamples`,
> beside `agentImageInspectionBoundedMaxSamples`, which clamps in one direction only. The shipped
> `agentImageInspectionMaxEdge` now delegates to it with the shipped cap and is byte-identical in
> behaviour.

> **DEVIATION (implementation, 2026-09-04):** § 11 arm B's named case, "copied source plus histogram
> drift refuses before publication", is an EQUIVALENT MUTANT. With both named guards neutralised it
> still passes, because `executeExactAgentDocumentCommand` independently refuses
> `observed !== options.expectedDocument` — a third, shared, fail-closed guard this lane must not
> touch. The non-equivalent named cases, verified individually and together, are "refuses a
> parameter fingerprint that moved under the audition" (guard 2 alone → red, and the mutant
> COMMITS an edit over a photograph that changed under the audition) and "refuses a revoked binding
> and an expectation that is not the audited one" (guard 1 alone → red). Arm A was retargeted for
> the same reason: a first activation cannot commit by removing a boolean, because there is no
> staged model to publish; the faithful neutralisation is the "one-press Look and Apply" ADR 0072
> decision 10 refuses — commit the staged fix at the end of the audition — and it turns the named
> case red on its "no document change on the first activation" assertion.

> **DEVIATION (implementation, 2026-09-04):** § 3.1's Cut B **did not land**. Measured, in this
> order: Cut A alone charges the shared `agent-lazy` chunk +0.91 kB; adding only Cut B's bounded
> connected-component pass took the shared charge to **+2.13 kB**, against the 2.00 kB stop
> north-star § 11.17 places on the shared part. That 1.29 kB is irreducibly shared — the module's
> only caller is `agentCheckpointDiffImage.ts`, which is reached from CanvasView's existing dynamic
> checkpoint-diff group, and pinning it to `agent-look` would make the root load with every
> checkpoint diff rather than with a Look gesture. Cut B's remaining halves (the workspace's
> keyless hotspot request, the captions, the Pixel Provenance agent-step sidecar) are not written.
> Per § 3.1 and § 14 item 3 this is the pre-approved fallback: **Cut A lands alone and Cut B is
> handed on as CR6b**, with § 8's ownership unchanged. ADR 0072 decision 8 carries a matching
> implementation note so no reader mistakes a drafted grant for a live one.

> **DEVIATION (implementation, 2026-09-04):** four `file:line` pins this spec relies on had moved by
> the time the lane rebased, and are repinned here. The verbatim keyless intake sentence is at
> `src/ui/automation/agentRun/run/AgentRunIntakeRegion.tsx:331`, not `:197`. The rect path's
> hard-coded 65,536 was at `src/ui/canvas/CanvasView.tsx:5014`, not `:4396` (it is now
> `maxSamples`). CanvasView's five live regions are at `:7786-:7818`, not `:7016-:7037`.
> `AGENT_RUN_HEADER_SUMMARY_COPY` and `AGENT_OUTCOME_ADVISORY_COPY` are at
> `src/ui/automation/agentRun/workspace/copy.ts:1364` and `:1366`, not `:1099` and `:1101` — the
> cr4 train grew that file. Every other pin the lane built on verified unchanged, including
> `agentImageInspection.ts:10/:324/:433`, `Document.ts:168`, `editorStore.ts:1979-1996/2005-2031/4285-4310`
> and the three reviewed-local rows at `agentCommandParityDecisions.ts:483-485`.

> **DEVIATION (e2e, 2026-09-04): the six browser scenarios ran for the first time and found three
> product defects that no jsdom test in this lane could have.** §3.8's audition/activation pair was
> specified as if a browser delivered one event per gesture. It does not. (1) A tap leaves a phantom
> mouse cursor at the tapped point, so when pressing Look replaced the door with the findings *in the
> same place*, Chromium re-hit-tested and fired `pointerover`/`pointerenter` with `pointerType:
> 'mouse'` and no movement at all — measured at 375 × 812: `pointerover:row:mouse`,
> `pointerenter:row:mouse`, nothing else — which auditioned and staged a correction the operator
> never chose. Both hover call sites now audition from `onPointerMove`, which every genuine hover
> carries and no phantom does, guarded by a per-stay ref. (2) One tap is one gesture that a browser
> spends as focus-then-click: `pointerdown` 5067 ms, `focusin` 5084 (audition, and staging resolved
> within 2 ms on this fixture), `click` 5089 — so the click found the finding already current and
> **committed on the first tap**, which is precisely the one-press "Look and Apply" ADR 0072 decision
> 10 refuses. The rows and the pins now refuse an activation that is the tail of the press which
> created the audition (`transientCanvasMarkPressActivatesV1`); hover and keyboard are untouched,
> because there the audition is born of a different gesture. (3) The audition is what puts the canvas
> in CR1's peek, and peek makes the review column `inert`, so the browser blurred the row the tap had
> focused and §3.5's focus-within boundary revoked the audition: tap 5045, frame 5066, peek 5178, blur
> 5193, revoked 5195, peek down 5206, focus into the goal field 5209. Tapping a finding on a phone
> produced a 110 ms flash and nothing else. An inert ancestor is now read as proof that the blur was
> the product's own doing. A fourth defect was found by the phone's Cancel: the door handed focus back
> with `buttonRef.current?.focus()` beside `setModule(null)`, but the door and its host are two
> branches of one ternary, so the ref was null and focus fell to `document.body`; the flag is now read
> in an effect that runs after the button is committed again. Each of the four is pinned by a unit
> regression test and a mutation (deleting the guard turns exactly those tests red).

> **DEVIATION (e2e, 2026-09-04): two of the six scenarios were spec debt and were rewritten.** The
> desktop "issues no provider request" scenario filtered request URLs by
> `/googleapis|generativelanguage|openai|anthropic/`, which under the dev server matches four of the
> app's OWN modules (`/src/lib/automation/provider/openaiBrowser.ts` and friends, fetched by their
> source path); it now counts a cross-origin request or a `/__gimpshop/` request that is not one of
> the two seat probes, and deleting the probe exclusion proves the branch live. The phone tap-pair
> scenario drove the finding ROWS throughout, but CR1's peek — which the audition itself triggers —
> makes the review column `inert` and `aria-hidden`, so from the first tap onward the canvas pins are
> the phone's only finding surface. The scenario now switches to the pins there, which is the
> reachability claim it always said it was making, and its `touchTap` helper scrolls with
> `scrollIntoViewIfNeeded` instead of `hover()`, since a mouse hover is exactly the input a phone
> cannot deliver and was itself auditioning the row before the tap under test.

> **OBSERVATION (e2e, 2026-09-04, not fixed):** §3.7 ranks at most one finding per action ID but does
> not de-collide their anchors, and §3.11 anchors a mark at its cell centre. On any photograph whose
> worst clipping and worst contrast fall in the SAME 3 × 3 cell — the flat fixture is one, and a real
> blown sky is another — the two 44 px pins are drawn at exactly one point, so only the later-painted
> one can be touched. Both findings stay reachable as rows on a desktop, but once a phone is in peek
> the rows are inert and the covered finding has no touch target at all. Left for the owner: a de-
> collision rule is a design decision, and the geometry is pinned by the landed reprojection scenario.

## 16. Implementation deviations (Canvas Reply cr6b-impl, 2026-09-04)

Appended by the CR6b lane, which built the Cut B §15 records as reverted, plus north-star §11.28's
de-collision rule. Cut A is unchanged except where Cut B plugs into it.

> **DEVIATION (implementation, 2026-09-04):** § 3.10 says the hotspot pass "runs from the same exact
> bounded before/after samples … used by `computeAgentCheckpointDiffImage`" but does not say from
> WHERE. The pre-commit baseline lives inside `AgentCheckpointDiffBaselineStoreV1`'s one-use
> capability and is consumed by `diffImageWithCapability`, so the only place both buffers coexist is
> inside `computeAgentCheckpointDiffImage` itself — and `agentCheckpointDiff.ts` is not in § 8's
> positive list, so no new store method could be added. Built: `AgentCheckpointDiffImageComputeOptionsV1`
> gains an optional `hotspots: { documentWidth, documentHeight }` geometry which
> `diffImageWithCapability` already passes through untouched, and the pure module is called from
> there. Absent geometry means no pass at all, so a provider seat pays nothing.

> **DEVIATION (implementation, 2026-09-04):** § 3.10's keyless gate is specified as
> `runSource === 'local-planner'`. `AgentRunWorkspace` has two answers to that question and they are
> not the same: `effectiveRunSource` is answered PROVISIONALLY while a companion probe is unfinished
> (cr4 Half A proved that rendering on it flashes a keyless surface into a provider intake), while
> `runSourceRef.current` is the live run's own recorded source. Built against `runSourceRef.current`
> at both sites — the diff request and the publication — and pinned by name in
> `agentLookBoundary.contract.test.ts`, which also asserts `effectiveRunSource` is NOT the gate.
> Cut A's door keeps its own proof (`instantAvailability !== null`), which is a pre-run question.

> **DEVIATION (implementation, 2026-09-04):** § 3.12 and § 6 put every Look string in
> `look/agentLookCopy.ts`, behind the root. Cut B's captions are rendered by the keyless run loop in
> `AgentRunWorkspace` — a surface that exists whether or not anyone has ever pressed Look — so a
> static import from there would make `agent-look` a dependency of the workspace chunk, fetched on
> open rather than on a gesture. Built on the pattern § 15's copy deviation already established:
> `AGENT_LOOK_HOTSPOT_REGION_NAME_COPY`, `agentLookHotspotDeltaCopy`, `agentLookHotspotPinLabel`,
> `agentLookProvenanceMarkerLabel` and the shared `agentLookPercentCopy` are defined in
> `run/agentLookEntry.ts` and re-exported by `agentLookCopy.ts`, so the whole vocabulary is still
> readable in one module. The hotspot→marks mapper and the provenance-target derivation live beside
> them for the same reason.

> **DEVIATION (implementation, 2026-09-04):** § 3.11 says a post-edit pin's activation "only focuses
> its caption or starts the existing human-only Pixel Provenance inspection at the anchor", and § 4.5
> splits that into a tap that focuses and a separate Activate/Inspect that opens the reading. On a
> phone in CR1's peek the review column that would hold such a caption row is `inert`, so "focus the
> caption" leaves the operator with nothing at all; and the pin's accessible name already IS the
> caption. Built: one deliberate activation opens the reading, which § 5.4 permits ("Activation
> opens/focuses explanatory copy or Pixel Provenance"). Neither tap of a double tap mutates, which is
> the property § 4.5 exists to protect, and the phone scenario asserts exactly that.

> **DEVIATION (implementation, 2026-09-04):** § 8 forbids a second additive seam on `CanvasView.tsx`,
> and CR6 spent its one on `presentTransientCanvasMarks`. Opening a provenance reading needs the
> compositor, which only CanvasView holds. Built without a new port method: the marks SHOW request
> gains an optional `inspectProvenance` sidecar, and CanvasView's own activation handler — the
> landed marks seam — calls the owner's `onActivate` and then starts the reading it already knows
> how to start. The sidecar's type lives in `src/lib/pixelOps/pixelProvenance.ts` (a canvas-domain
> module) and is imported `import type`, so the agent-agnostic marks layer gains no runtime edge.

> **DEVIATION (implementation, 2026-09-04):** § 3.11's `AgentPixelProvenanceBindingV1` is specified
> as a CR6-owned shape. It is instead `PixelProvenanceAgentStepBindingV1`, declared by
> `pixelProvenance.ts` itself, because the module that must MATCH it is the one that owns the stage
> identities, and a shape declared in the agent tree would have made the provenance chunk depend on
> it. Its `markerLabel` is supplied by the caller for the same reason the captions moved: the copy
> cannot be reached from `provenance-lazy` without dragging a root behind it.

> **DEVIATION (implementation, 2026-09-04):** north-star § 11.28 asks for a fan in which each finding
> keeps "a full 44 px target inside the cell". Those two halves cannot both hold: a pin is 44 CSS px
> at every zoom, and the landed e2e fixture is a 96 × 96 photograph whose 3 × 3 cell is 32 DOCUMENT
> pixels across — smaller than one pin — so any document-space offset that fits inside the cell
> leaves the two targets stacked, which is the defect. Built in SCREEN pixels, at projection time
> (`transientCanvasMarkFannedScreenPointsV1`): marks sharing an anchor fan around it in finding
> order, starting straight up and going clockwise, at the smallest radius whose chord is a whole pin
> (22 px for a pair, 26 for three), and the fan as a WHOLE is translated back on screen when it would
> leave the canvas — clamping one pin at a time collapsed the separation to 38 px at a canvas edge,
> which the unit test now pins. Containment inside the cell is not clamped and is not claimed: on a
> photograph whose cells are wider than about 96 screen pixels it holds by construction, and on one
> whose cells are narrower nothing can hold it. The reachability guarantee — two whole 44 px targets,
> at any zoom — is unconditional.

> **DEVIATION (implementation, 2026-09-04):** § 11's mutation script is Cut A's and its two arms
> target Cut A modules this lane did not change. CR6b's own script is in the report: arm 1 replaces
> the published hotspot activation with an executing one and turns the Cut B authority scan red; arm
> 2 deletes the keyless gate from the diff request and turns the provider-seat behavioural test red.
> The § 11 arms were not re-run, because nothing this lane touched can move them.

> **DEVIATION (implementation, 2026-09-04):** § 10 criterion 10's "no annotation/document/history/
> selection/mask/provider/persistence write" is proven structurally rather than behaviourally for the
> keyless publication, because `AgentRunWorkspace.test.tsx`'s harness drives the COMPANION seat only
> — every one of its runs installs a scripted provider — and building a keyless unit run was outside
> this lane's ownership. The provider half of criterion 13 is behavioural and real (a companion run
> asks for no components and publishes no marks, and the fixture returns a hotspot when asked, so
> deleting the gate turns it red); the keyless half is the desktop and phone browser scenarios, which
> are handed up UNRUN.

> **DEVIATION (implementation, 2026-09-04):** `vite.config.ts` needed no edit at all. § 6 already
> routes `agentCheckpointDiffHotspots.ts` through the existing
> `src/lib/automation/agent/agentCheckpointDiff` prefix pin (`vite.config.ts:369`), and every other
> new symbol landed in a module that is already pinned. The lane's brief re-scoped the file "for the
> exact pins"; none were needed.


## 17. Browser findings (Canvas Reply cr6b e2e, 2026-09-04)

Appended after running CR6b's three handed-up scenarios in `chromium-agent-run`. The provider-seat
scenario passed on its first run; the other two did not, for three separate reasons.

> **DEVIATION (implementation, 2026-09-04):** § 3.8's "a press may not resolve its own audition" rule
> was applied by `TransientCanvasMarksOverlay` to EVERY host, including one that does not audition at
> all. Cut B's hotspots pass `onActivate` and no `onAudition` — a pin explains a frame that already
> committed and stages nothing — so the overlay recorded a press-audition on the focus half of every
> press and then read the click half as its tail. Every pointer click and every touch tap on a
> hotspot was swallowed; the reading was reachable only by Tab then Enter, and both browser scenarios
> pressed a pin and got no dialog. Fixed by recording a press-audition only for a host that supplies
> `onAudition`, which is what makes a focus an audition in the first place. Cut A's rule is untouched
> and still proven by `TransientCanvasMarksOverlay.test.tsx`.

> **DEVIATION (implementation, 2026-09-04):** § 3.11's "starts the existing human-only Pixel
> Provenance inspection at the anchor" is honoured exactly, and the existing inspection is EXPENSIVE:
> `inspectPixelProvenance` walks up to 64 compositor stages synchronously and the spatial ones
> re-render the whole document. Measured in Chromium on 2026-09-04 from the desktop scenario's own
> pin on the 1600 x 1000 layered sample: 19,861 ms with the display-only sidecar and 20,447 ms
> without it, so the sidecar is not the cost. `docs-screenshots.spec.ts` has budgeted 30 s for the
> same dialog on the same document from the View menu since 2026-08-31. The desktop scenario's wait
> still rides the dialog; only its budget is honest. Reducing the ~20 s main-thread block belongs to
> `inspectPixelProvenance`, not to CR6, and is now reachable from a casual pin press rather than only
> from a menu item — it is reported to the orchestrator, not fixed here.

> **DEVIATION (implementation, 2026-09-04):** § 4 item 5 gives Cut B a phone form ("After commit,
> post-edit pins are display-only. One tap focuses the caption; a deliberate Activate/Inspect action
> opens Pixel Provenance"). It does not exist, and cannot be reached from what landed. Measured in
> Chromium at 375 x 812 after a keyless commit: the sheet is back to `aria-modal="true"` and covers
> the photograph outright (sheet 323 x 812 over a canvas of 323 x 672), so
> `isolateAgentWorkspaceModalBackground` has marked all eight sibling branches `inert`. Every pin
> therefore sits in an inert subtree, `elementFromPoint` at a pin's own centre returns a control
> inside the sheet, and a pin cannot take focus. That isolation is CORRECT — it is precisely the
> "no focusable background control under an aria-modal ancestor" rule § 4's stop paragraph demands —
> and its consequence is that the only exit from the sheet is Close, which retires the marks with the
> workspace. § 4 item 3's answer for Cut A was CR1's peek; Cut B has no equivalent, and registering a
> post-commit peek owner is a CR1-contract decision (north-star § 11.22, one owner per kind) that no
> e2e repair may take. The phone scenario now proves what is true there instead — the marks publish
> with whole 44 px targets, no gesture reaches one, and they retire with the workspace — and the
> reading is proven on the desktop seat.

## 18. Implementation deviations (Canvas Reply cr6c-impl, 2026-09-05)

Appended by the CR6c lane, which built § 4 item 5's phone form for Cut B (north-star § 11.32) and,
as its second and third deliverables, the two Circle It items north-star § 11.39 handed to this
lane's tail — the `Circle Region` tool option and the ring's phone seat. Cut A and Cut B's compute,
gating, copy and provenance sidecar are unchanged.

> **DEVIATION (implementation, 2026-09-05): § 17's third finding said Cut B "has no phone form, and
> cannot be reached from what landed". It is now reachable, and the negative scenario it wrote is
> replaced by the positive one.** `tests/e2e/touch-agent-run.browser.spec.ts` › `post-edit change
> marks take the non-modal seat on a phone, and Keep settles them` runs the identical
> `elementFromPoint` / `inert` / `aria-modal` evaluation CR6b used to prove the marks were
> unreachable, and every value has flipped: `sheetIsModal` is `null`, no pin is inert, every pin
> takes focus, and the strip is inside the peek host rather than inside the review column. One
> qualification is deliberate and is asserted as a `some`, not an `every`: the strip is a real
> control occupying the bottom band, so an anchor underneath it is occluded by something the person
> can see. § 4 item 8 already says a pin may be absent while its finding stays reachable, and this
> is why the seat carries `Read this change` beside the pins.

> **DEVIATION (implementation, 2026-09-05): § 3.11 says a post-edit pin's activation "starts the
> existing human-only Pixel Provenance inspection at the anchor", and CR6b's § 16 recorded that the
> canvas host is the only thing that can start it — there is no port, deliberately.** The strip's
> third control therefore does not open a reading: it presses the pin, which is a labelled
> `type="button"` the operator could equally press themselves, and the canvas host does the rest.
> Nothing is bypassed and no second route is created; the strip simply addresses a 44 px target on a
> photograph for someone holding a phone. The pin it addresses is the last one to take focus, and
> the workspace learns that WITHOUT touching the published request: `agentLookBoundary.contract.test.ts`
> reads the published `onActivate` as source and requires its body to be empty, which is Cut B's
> whole authority claim, so a first attempt that recorded the id there turned that scan red and was
> withdrawn. The focused pin is instead observed the way focus is observed everywhere else — one
> `focusin` listener, live only while the seat is, recording a string id — and with nothing focused
> yet the reading opens on the first pin in the region, which is rank 1. The browser scenario proves
> both routes reach the same reading and that neither moves History.

> **DEVIATION (implementation, 2026-09-05): the seat's liveness is not "a lease exists".** The
> marks host stops DRAWING when the canvas shows any other frame
> (`transientCanvasMarksAreCurrentV1`), but the presentation and the lease survive it, so a seat
> keyed on the lease alone would hold a strip over a photograph with no marks on it after the next
> edit. The workspace therefore keeps a second, renderable record of the publication — document id
> and source revision — and the seat requires it to match the live document. That is the same rule
> the host applies, applied in the one other place that needs it.

> **DEVIATION (implementation, 2026-09-05): CR6b's § 16 noted that `AgentRunWorkspace.test.tsx`'s
> harness drives the COMPANION seat only, so a keyless unit run was out of that lane's reach. That
> is still true, and this lane did not build one either.** The seat's substrate is instead proven
> behaviourally where it is drivable: `AgentWorkspaceShell.test.tsx` gained a `look-marks`
> registration to its mock workspace and four cases over it (the transition is requested for change
> marks alone; dialog semantics drop and the review column goes `inert` while the peek host stays
> its sibling; both owners may stand at once; settling ends the seat and takes the host with it).
> The keyless half — that the seat exists at all after a keyless commit and not after a provider one
> — is the browser scenario, and it is RUN, not handed up.

> **DEVIATION (implementation, 2026-09-05, second deliverable): cr7's § 17 deviation 1 named five
> sites in four files for the `Circle Region` tool option. The wiring needed one more file, and the
> reason is that a toggle that arms nothing is dormant code, which AGENTS.md forbids outright.**
> Built: `LassoMode` gains `'ring-assist'` (`src/model/EditorValueTypes.ts`), the exhaustive status
> table and the toggle-item table gain their rows (`src/lib/shell/toolStatus.ts` + its test), and
> `ToolOptionsBar.tsx` needed no edit at all — its `ToggleGroup` renders whatever
> `lassoModeToggleItems()` returns. The sixth file is `src/ui/canvas/CanvasView.tsx`, where the ring
> is armed: the option is a MODE, so the arming is a derivation —
> `armed: circleItArmed || circleItToolMode` — rather than a second flag, and `onRingStaged`'s
> awaiting caller became optional where it used to be required, because a ring drawn from the tool
> option has nobody waiting on it. The document did NOT become optional. There is still one armed
> flag, one staging branch and one acceptance, pinned in
> `transientDocumentPreviewWiring.contract.test.ts`.

> **DEVIATION (implementation, 2026-09-05, second deliverable): the `Circle Region` label is
> restated in `toolStatus.ts` rather than imported from `circleItCopy.ts`, where
> `CIRCLE_IT_RING_OPTION_LABEL` already holds the same words.** That module is pinned into the
> `local-segmentation` manual chunk (`vite.config.ts`, the three exact rows cr7c wrote and § 11.39
> ratified), so a static import from the eager editor shell would make the segmentation root a boot
> dependency — the exact boundary those pins exist to hold. Copy that must cross a chunk fence is
> restated with the reason beside it, never imported. The visible toggle label is `Circle`, matching
> its `Free` / `Poly` siblings; the full phrase is the control's accessible name and its status line.

> **DEVIATION (implementation, 2026-09-05, third deliverable): the ring's phone seat is entered by a
> LABELLED PRESS, not by the offer appearing.** north-star § 11.39 asks for a non-modal seat so a
> phone can draw the ring; the obvious implementation — register the seat whenever the composer's
> settled noun is awaiting a region — was rejected after reading what peek does: it takes the whole
> review column out of the tab order, so a seat that opened itself the moment a goal settled would
> take the goal field away from someone still typing into it, 250 ms after they paused. The
> composer's noun readout therefore gains one control, rendered only in the narrow sheet
> presentation where the canvas is actually covered, and the hook gains `awaitingRing` (the canvas's
> own answer, not a guess from the verdict) and `dismiss` (which aborts the request — the signal the
> canvas listens to — so "not now" disarms the ring rather than only hiding a strip). Two files
> outside this lane's list were needed for it: `workspace/useCircleItNounCandidate.ts` and
> `workspace/GoalComposer.tsx`, plus their own tests.

> **DEVIATION (implementation, 2026-09-05, browser repair): the ring seat's strip covered the
> candidate review it exists to make reachable, and the press meant to accept a region withdrew
> it.** Measured in Chromium at 375 x 812 on 2026-09-05: `CircleItCandidateHost` is positioned
> `absolute bottom-4` inside the canvas section, CR1's peek strip is `fixed` at the bottom of the
> same band, and the strip wins on z-order — so a touch aimed at `Use Selected Region` landed on the
> strip's own `Back to Review`, which aborted the request, disarmed the ring and unmounted the
> panel. The fix is the measured inset CR1 already publishes and the notification trigger already
> reads: the panel's bottom offset is now
> `calc(1rem + var(--agent-canvas-reply-peek-inset, 0px))`, which is `0px` whenever no strip is on
> screen, so desktop geometry is byte-identical. Pinned in
> `transientDocumentPreviewWiring.contract.test.ts`. This is the seventh file outside the list, and
> it is the ring's phone form: without it the deliverable does not work.

> **DEVIATION (implementation, 2026-09-05): § 11's mutation script is Cut A's and its two arms
> target Cut A modules this lane did not change.** CR6c's own script is
> `<scratchpad>/magic/cr6c-mutate.sh`, with two arms and a sha256-verified restore. Arm A swaps
> `run-history` below `look-marks` in the precedence table and turns
> `transientDocumentPreviewWiring.contract.test.ts` red on the ordered-pair assertion (2 failed / 41
> passed); arm B routes the seat's `settle` through a second settlement
> (`() => { clearHotspotMarks(); stopOrClear(); }`) and turns AX33 clause 17 red (1 failed / 71
> passed). Both files restored byte-identically —
> `AgentWorkspacePeekContext.tsx` sha256
> `eee723cf8343a438204581e388c17d1b74243e6557c1df65a964db79181672a5`, `AgentRunWorkspace.tsx` sha256
> `4c6cb8d5427569dda6eb4649ec39cc96cb8992294ccecf3b47967ea55bfb4b5b`.
