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
   6. docs/agents/bundle-audit.md § 5, docs/adr/0066-centaur-turn-human-step.md, docs/adr/0067-numeric-verification-evidence.md, and the orchestrator-minted ADR 0070 drafted in § 2 below.
2. **Do not edit PLAN.md or .codex/README.md.** Return the paste-ready PLAN paragraph and README row from § 13 in the implementation report. Do not edit AGENTS.md, CLAUDE.md, this spec, another CR spec, or an ADR.
3. **Ownership is absolute.** Edit only the positive paths in § 8. If current source makes another path necessary, stop, add the dated deviation to the implementation report, and ask the orchestrator to re-scope ownership.
4. **Spec-then-falsify.** Every file:line below is a planning hypothesis dated 2026-09-03. Re-read each relied-on line against the rebased implementation tree. If it moved or disagrees, add this exact form to the implementation report before changing code:

   > **DEVIATION (implementation, <date>):** <what this spec assumed>; <what the rebased source proves>; <the narrower design or refusal implemented instead>.

5. **Rebase and merge order.** CR6 merges after CR1 and consumes CR1's single agent-agnostic transient-document preview and phone-peek contracts; it never creates a competing compositor preview. CR6 is behaviorally independent of CR2–CR5, but must rebase over any of their already-landed shared-file edits. CR8 retains ownership of production wiring for agentEditCritic.ts and must rebase after CR6 if its AgentRunWorkspace call sites overlap. Fast-forward only after the rebased tree is gate-swept.
6. **The lazy-root reservation is an orchestrator prerequisite.** CR6 requests agent-look / agent-look-lazy in § 6. The implementation lane does not edit the central registration files. Do not create a source pin until the pinned source exists.
7. **Preserve local work and verify narrowly while building.** Inspect git status before each patch; never discard unrelated changes. Run only the focused tests in § 10 until integration. The full serial gate belongs to the orchestrator.
8. **No silent authority widening.** A finding always carries executionAuthority: 'none'. Opening Look, loading, measuring, hover, focus, and the first phone tap are read/presentation operations. Only a later explicit activation may request the one staged reviewed-local command. Any design that auto-selects and lands a correction, exposes a provider tool, creates a region, or lets a pin influence Keep, Undo, repair, or the execution fence is refused until separately authorized.

## 1. Evidence

### 1.1 The inherited promise is a composition, not a shipped feature

The Canvas Reply map assigns CR6 a gesture-only Look, a 3×3 pre-edit table, no annotationSlice state, post-edit top-three heatmap hotspots, and pixel provenance; it depends only on CR1 (.codex/north-star-canvas-reply.md:157, .codex/north-star-canvas-reply.md:169). The same north star requires phone tap twins, focusable pins in a “Look findings” region, reuse of existing canvas announcements, a named lazy root, parity decisions for re-tiered commands, and one serial integration gate (.codex/north-star-canvas-reply.md:174, .codex/north-star-canvas-reply.md:195).

The current tree has no CR1 or CR6 implementation spec yet: the CR series inventory contains only the north star on this branch. Therefore every CR1 path and API name below is a required behavior, not evidence that a sibling implementation already exists. The implementation lane must rebase and falsify it.

### 1.2 The current inspection seam is usable, but its budget is per call

The image inspector is local numeric output only, uses basis-point integers, admits rect as a distinct scope, and caps metric sampling at 65,536 positions (src/lib/automation/agent/agentImageInspection.ts:1, src/lib/automation/agent/agentImageInspection.ts:9, src/lib/automation/agent/agentImageInspection.ts:12). Rect is deliberately excluded from the V1 parser and admitted only by the V2 rect parser (src/lib/automation/agent/agentImageInspection.ts:194, src/lib/automation/agent/agentImageInspection.ts:199).

The current math:

- weights color and tone measurements by alpha (src/lib/automation/agent/agentImageInspection.ts:291);
- defines encoded shadow and highlight clipping at luminance ≤78 bp and ≥9,922 bp (src/lib/automation/agent/agentImageInspection.ts:313);
- divides zone-stats into tonal thirds, not spatial cells (src/lib/automation/agent/agentImageInspection.ts:299);
- encodes gray-world red/green and blue/green ratios with 5,000 bp as balanced (src/lib/automation/agent/agentImageInspection.ts:407); and
- emits contrast.p01ToP99 and the bounded white-balance fields (src/lib/automation/agent/agentImageInspection.ts:430).

CanvasView already fences an inspection to the exact installed Document object, ID, and committed revision before and after its asynchronous module/readback work (src/ui/canvas/CanvasView.tsx:4337, src/ui/canvas/CanvasView.tsx:4345, src/ui/canvas/CanvasView.tsx:4367). A trusted rect reaches Compositor.captureCompositeRectSample at src/ui/canvas/CanvasView.tsx:4393. The compositor directly resamples that rect and enforces the caller's maxPixels argument at src/engine/Compositor.ts:2152.

The existing readback helper states a 65,536-pixel / 256 KiB ceiling (src/ui/canvas/agent/agentImageInspectionSample.ts:6, src/ui/canvas/agent/agentImageInspectionSample.ts:12). CanvasView currently passes 65,536 to every rect request (src/ui/canvas/CanvasView.tsx:4396). Nine calls can therefore authorize 589,824 sampled pixels, not one 256 KiB batch.

> **DEVIATION (planning, 2026-09-03):** The north-star/raw brief treated one 3×3 Look as the existing ≤256 KiB inspection. The current ceiling is per call, and CanvasView hard-codes 65,536 pixels for each rect at src/ui/canvas/CanvasView.tsx:4396. CR6 adds a local-only downward maxReadbackSamples request: nine rects use at most 3,640 pixels each, and one whole-document expectation baseline uses at most 32,768. The ten sequential reads total at most 65,528 RGBA pixels, or 262,112 bytes, without changing the provider parser or schema.

> **DEVIATION (planning, 2026-09-03):** “Zone stats” are shadows/midtones/highlights of one sample, not a spatial partition (src/lib/automation/agent/agentImageInspection.ts:299). CR6 creates nine non-overlapping document rects and uses contrast.p01ToP99 for low local contrast. It does not infer spatial zones from zone-stats.

### 1.3 agentEditCritic is evidence for separation, not a reusable pre-edit classifier

agentEditCritic.ts explicitly consumes before/after inspections and a checkpoint diff after a commit (src/lib/automation/agent/agentEditCritic.ts:8). Its API is forbidden from widening outcome metrics or driving repair, Keep, or Undo (src/lib/automation/agent/agentEditCritic.ts:18, src/lib/automation/agent/agentEditCritic.ts:35). It says its critics measure whether pixels moved, not the photograph itself (src/lib/automation/agent/agentEditCritic.ts:45), and missing evidence becomes unverifiable rather than clean (src/lib/automation/agent/agentEditCritic.ts:52). The evaluator takes before, after, and diff at src/lib/automation/agent/agentEditCritic.ts:330.

Its eight codes describe introduced or changed conditions (src/lib/automation/agent/agentEditCritic.ts:62), and its 100 bp clipping / 250 bp white-balance constants are delta thresholds (src/lib/automation/agent/agentEditCritic.ts:113). A current source search finds no production caller of evaluateAgentEditCriticsV1 outside its defining module.

> **DEVIATION (planning, 2026-09-03):** The raw proposals suggested an “absolute mode” of agentEditCritic and the north star placed the pre-edit table beside it. The shipped critic is deliberately post-commit and does not measure whether a photograph is good. CR6 creates agentLookFinding.ts beside it, with separate codes, absolute thresholds, and tests; agentEditCritic.ts remains untouched for CR8.

### 1.4 The proposed corrections ship as editor commands, not photo actions or plan presets

autoEnhance.ts derives editable, non-destructive Levels and Channel Mixer parameters from a layer histogram (src/lib/autoEnhance.ts:5). The shipped functions are autoLevelsMap, autoContrastMap, and autoWhiteBalanceGains (src/lib/autoEnhance.ts:62, src/lib/autoEnhance.ts:78, src/lib/autoEnhance.ts:84). The store captures the active layer's post-effect histogram, refuses unavailable/empty evidence, creates a node, and publishes it through ordinary history (src/state/editorStore.ts:1979, src/state/editorStore.ts:2005, src/state/editorStore.ts:2013). The public commands are at src/state/editorStore.ts:4285, src/state/editorStore.ts:4299, and src/state/editorStore.ts:4306.

The semantic command catalog pins Auto Contrast, Auto Levels, and Auto White Balance as reversible edits (src/lib/automation/recipe/editorCommandCatalogPin.ts:148). Parity deliberately classifies all three as reviewed-local one-shot store commands with no typed tool (src/lib/automation/agent/agentCommandParityDecisions.ts:482). The closed 25-item photo-action table contains none of them (src/lib/automation/recipe/recipeTypes.ts:59). The provider declaration still exposes one closed apply_photo_action tool, not these commands (src/lib/automation/agent/agentProviderTurn.ts:470).

Generic manage_effect is not byte-equivalent. autoLevelsMap may produce highInput above 1 through its lowInput + 0.01 floor (src/lib/autoEnhance.ts:47), and white-balance gains clamp to [0.4, 2.5] (src/lib/autoEnhance.ts:84); the generic Channel Mixer registry tops out at 2. Preview and commit also cannot independently create nodes because node IDs are generated at construction.

> **DEVIATION (planning, 2026-09-03):** .codex/north-star-canvas-reply.md:103 correctly names shipped auto-enhance math and menu commands but incorrectly calls them photo-action recipe steps. They remain reviewed-local and absent from AUTOMATION_PHOTO_ACTIONS. CR6 uses a private, human-activated exact adapter over the shipped math; it does not add a recipe action, plan preset, provider tool, generic command escape hatch, or parity re-tier.

### 1.5 Composite diagnosis and active-layer correction are different populations

Look measures the composited Document through captureCompositeRectSample. The auto commands derive their node from captureLayerHistogram on the active raster layer. That histogram is explicitly the raster source after its own effect stack and excludes adjustment layers (src/engine/Compositor.ts:2253). Layer opacity, mask, transform, styles, blending, clipping, other layers, text/vector content, and a live selection can make the rect diagnosis and target histogram describe different pixels.

> **DEVIATION (planning, 2026-09-03):** The inherited brief assumed every composited cell finding could safely bind a current auto command. V1 refuses actionable Look unless the document contains one visible, unlocked, unmasked, unstyled, normal-blend, fully opaque raster photo layer covering the document with no quad, rotation, offset, clipping, text/vector sidecar, parent, or live selection. This makes the active histogram and visible target defensibly equivalent. Multilayer findings are a later accuracy design, not a silent retarget.

Auto Levels stretches a histogram; it does not reconstruct clipped detail. Its channel map clips tails and clamps output (src/lib/autoEnhance.ts:47). Therefore the product must not promise “recover highlights.”

> **DEVIATION (planning, 2026-09-03):** The raw moment used “recover” for clipped highlights. Shipped Auto Levels cannot recover detail that is already clipped. CR6 says “Preview Auto Levels for the whole active photo layer,” and its expectation checks a tone-range movement, not recovered detail.

### 1.6 A Look expectation is local measurement copy, never model prediction or authority

The closed expectation vocabulary includes clipping, contrast, zone means, and the two white-balance ratios (src/lib/automation/agent/agentOutcomeAssertion.ts:71). Expectations are whole-image only (src/lib/automation/agent/agentOutcomeAssertion.ts:112), and the parser rejects any other scope (src/lib/automation/agent/agentOutcomeAssertion.ts:248). The evaluator requires whole-document receipts, gives absent evidence precedence as unverifiable, and returns a powerless verdict (src/lib/automation/agent/agentOutcomeAssertion.ts:325, src/lib/automation/agent/agentOutcomeAssertion.ts:391).

ADR 0067 permits a tightly bound harness measurement record, but explicitly says a harness-authored expectation cannot discharge the fence, drive repair, or appear as the model's prediction (docs/adr/0067-numeric-verification-evidence.md:70, docs/adr/0067-numeric-verification-evidence.md:90). The current badge truthfully renders “Not verifiable” for missing evidence and says the result is advisory (src/ui/automation/agentRun/workspace/OutcomeVerdictBadge.tsx:113, src/ui/automation/agentRun/workspace/OutcomeVerdictBadge.tsx:123). Those strings are pinned by src/ui/automation/agentRun/AgentRunWorkspace.test.tsx:1794.

> **DEVIATION (planning, 2026-09-03):** The north star says the finding makes keyless steps stop reading “Not verifiable.” Source and ADR 0067 do not permit a global rewrite or a fabricated pass. CR6's own human-invoked Look step always carries a harness-authored whole-image expectation and is labelled “Look check,” never “Agent predicts.” If the pre-edit baseline is absent, CR6 refuses before mutation; if post-commit evidence is lost, it says the edit landed but the Look check was unavailable. Other Agent Run steps retain “Not verifiable.”

### 1.7 The raw heatmap exists only before CanvasView encodes it

agentCheckpointDiffImage.ts computes an alpha-aware, bounded, Viridis-style heatmap from already bounded before/after samples (src/lib/automation/agent/agentCheckpointDiffImage.ts:1). The long edge is capped at 768 and each encoded raster at 350 KiB (src/lib/automation/agent/agentCheckpointDiffImage.ts:17). Its raw result contains a Uint8ClampedArray heatmap; the public result contains only PNG data URLs and numeric totals (src/lib/automation/agent/agentCheckpointDiffImage.ts:35, src/lib/automation/agent/agentCheckpointDiffImage.ts:58). Any one changed RGBA byte currently counts as a changed pixel (src/lib/automation/agent/agentCheckpointDiffImage.ts:110).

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

The current keyless intake says, verbatim, “Say what you want. The exact preview and planning stay on this device.” (src/ui/automation/agentRun/run/AgentRunIntakeRegion.tsx:193). Its primary action is a full-width 44 px control at src/ui/automation/agentRun/run/AgentRunIntakeRegion.tsx:360. Attachments and helpers deliberately sit after the primary action so the goal and current next action remain on the first screen (src/ui/automation/agentRun/run/AgentRunIntakeRegion.tsx:475, src/ui/automation/agentRun/workspace/GoalComposer.tsx:862).

The alternative canvas-edge host is eager AppShell territory (src/ui/layout/AppShell.tsx:686), while bundle policy says root ownership follows who fetches it and a precached surface must dynamically import an optional surface (docs/agents/bundle-audit.md:93). A canvas-edge button would add an eager importer and reclassify the root into the nearly full non-Agent family. The current closed Agent Run shortcut is only an “Open Agent Run” topbar button (src/ui/layout/LocalAgentRunShortcut.tsx:5); there is no collapsed workspace header outside the on-demand shell.

Therefore this spec proposes one secondary “Look” action immediately after AgentRunIntakeRegion's current primary action and before Plan Mode, visible only when runSource is local-planner, stage is idle, no controller is live, and the goal is blank. It is not inserted between the goal and primary action. The owner must confirm this placement in § 14.

> **DEVIATION (planning, 2026-09-03):** Raw “Before You Ask” variants proposed automatic on-open work or a standalone eager canvas-edge door. The binding north star requires gesture-only, and its byte contract requires entry/boot/precache isolation. CR6 therefore never schedules on document open and recommends the already-on-demand keyless intake. A canvas-edge decision invalidates the agent-look root classification and requires a new byte plan before implementation.

### 1.11 Phone modality makes CR1's peek state load-bearing

The current narrow Agent workspace is a full-height sheet over the canvas (src/ui/automation/agentRun/workspace/AgentWorkspaceShell.tsx:511). It sets aria-modal while active and owns a focus trap (src/ui/automation/agentRun/workspace/AgentWorkspaceShell.tsx:543, src/ui/automation/agentRun/workspace/AgentWorkspaceShell.tsx:740). The real-touch E2E pins 375×812, a 323 px sheet, and aria-modal=true (tests/e2e/touch-agent-run.browser.spec.ts:368, tests/e2e/touch-agent-run.browser.spec.ts:402). The same spec proves swipe does not resolve a review and a labelled tap does (tests/e2e/touch-agent-run.browser.spec.ts:552, tests/e2e/touch-agent-run.browser.spec.ts:583).

CR6 cannot make canvas pins reachable behind that modal. It consumes CR1's phone peek: while Look findings, an audition, or post-edit marks are active, the sheet becomes the bottom strip CR1 defines, releases modal containment exactly as CR1 specifies, and keeps the canvas and pins reachable. CR6 does not add an accessibility bypass around the sheet.

### 1.12 Existing copy is preserved; CR6 is additive

Current strings the synthesis proposed replacing are:

- “Describe the outcome, then review the exact preview and every edit.” (src/ui/automation/agentRun/workspace/copy.ts:1098);
- “Agent Run goal” and “Describe the outcome you want” (src/ui/automation/agentRun/workspace/GoalComposer.tsx:597, src/ui/automation/agentRun/workspace/GoalComposer.tsx:620);
- “Goal starters and recent goals” / “Starters & Recent Goals” (src/ui/automation/agentRun/workspace/GoalComposer.tsx:991);
- “Improve Tone and Color” and its reviewed-edit disclosure (src/lib/automation/agent/capability/agentCapabilityStarters.ts:66);
- “Before local edit,” “After local edit,” and “Change heatmap” (src/ui/automation/agentRun/AgentDiffViewer.tsx:58);
- “Not verifiable” and “This check is advisory. It never keeps or reverts an edit by itself.” (src/ui/automation/agentRun/workspace/OutcomeVerdictBadge.tsx:123, src/ui/automation/agentRun/workspace/copy.ts:1100).

They are pinned by src/ui/automation/agentRun/workspace/GoalComposer.test.tsx:453, src/ui/automation/agentRun/AgentRunWorkspace.goalComposer.test.tsx:228, src/ui/automation/agentRun/AgentDiffViewer.test.tsx, src/ui/automation/agentRun/AgentConversationThread.test.tsx:121, src/ui/automation/agentRun/AgentRunWorkspace.test.tsx:1794, src/ui/automation/agentRun/AgentRunWorkspace.test.tsx:2037, tests/e2e/agent-run.browser.spec.ts:3740, and tests/e2e/touch-agent-run.browser.spec.ts:498.

Current copy strings CR6 replaces: **none**.

> **DEVIATION (planning, 2026-09-03):** The synthesis proposed deleting the blank-idle monopoly, auto-expanded Starters, the tone starter, AgentDiffViewer/verdict as the primary review, and the advisory sentence. The generic “Improve Tone and Color” starter is not the keyless inline starter table, and all these surfaces remain truthful, reusable fallbacks with live test pins. CR6 adds Look beside them, keeps the Decide card and Ledger evidence, and does not move existing review copy behind a drawer.

### 1.13 Bundle facts and measured planning checks

The bundle contract requires before/after five-axis measurement, stops any lane over 2 kB, chooses a root by its fetcher, and forbids a precached static import into an on-demand root (docs/agents/bundle-audit.md:77). Current enforced source budgets are 340 kB entry, 524 kB boot, 1,126 kB install-precache, 355 kB Agent on-demand, and 220 kB non-Agent on-demand (scripts/check-bundle-budget.ts:125, scripts/check-bundle-budget.ts:240, scripts/check-bundle-budget.ts:284, scripts/check-bundle-budget.ts:334, scripts/check-bundle-budget.ts:343). dist/ is absent in this planning worktree, so no current artifact was measured.

The most recent complete recorded line—not current proof—is 296.61 / 522.65 / 1124.79 / 332.95 / 214.87 kB (PLAN.md:750). A later partial line records 296.61 / 522.64 / 1124.69 / 332.94 kB but omits non-Agent (PLAN.md:857).

> **DEVIATION (planning, 2026-09-03):** docs/agents/bundle-audit.md:89 still says about 19.6 kB of headroom and a 300 kB Agent fence; the executable fence is 355 kB. Its “four test files” wording at line 118 also does not match the existing AX reservation history: the central exact-list coverage lives in scripts/chunk-policy.test.ts, scripts/sw-build.test.ts, and scripts/check-bundle-budget.test.ts. CR6 asks the orchestrator to update those three and counts a CR6 feature-boundary contract as the fourth proof; it does not invent a fourth central test.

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
| 1 · Provider seats byte-identical | Pre-edit Look exists only for runSource === 'local-planner'. Post-edit marks may present already-local evidence after any witnessed Agent commit, but no provider transport, declaration, instruction, request field, preview part, consent sentence, arming state, counter, or Stop chip changes. |
| 2 · One native undo + checkpoint + witness | Every applied suggestion publishes exactly one command through the exact-command path, proves isExactAgentCommitWitnessV1, then captures one AgentMutationCheckpoint before success is reported. |
| 3 · Model never authors a number | There is no model turn. Thresholds are versioned repository constants; action parameters come only from autoLevelsMap, autoContrastMap, or autoWhiteBalanceGains over an exact current histogram. Preview and commit share one fingerprinted model. |
| 4 · Restore before autonomy | Not invoked: no edit lands unreviewed. Hover/focus/first tap only auditions; a later explicit command activation commits. The one-gesture auto-apply variant is refused. |
| 5 · No durable authority | Findings, preview bindings, hotspots, and provenance sidecars are process-local and revoked; no codec or storage write exists. |
| 6 · Human owns regions | Grid rects and hotspot bounds are read/presentation geometry only. They cannot create Selection, masks, crops, region briefs, or treatments. |
| 7 · Critics/verdicts advise | A finding names a closed suggestion but has executionAuthority: 'none'. A Look check and hotspot never keep, undo, repair, re-scrub, or discharge the fence. |
| 8 · No browser speech | No speech surface. |
| 9 · Bundle | agent-look is exact-named, gesture/commit-idle loaded, absent from the document-open graph, and separately measured. The implementation stops above 2 kB or on any entry/boot/precache movement. |
| 10 · ADR 0068 | Additive helpers and narrow call sites only; no line-count refactor of CanvasView, AgentRunWorkspace, or other large files. |
| 11 · Narrow/count/revoke | ADR draft below states all three explicitly. |
| 12 · No swipe authority | No swipe or drag commits. A phone's second tap on the same already-auditioned finding is the explicit activation. |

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

**ADR 0070 — Gesture-Bound Local Look Suggestions**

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
8. **Post-edit marks.** One exact witnessed mutation may publish at most three local hotspots bound to its action ID, revisions, checkpoint digest, and publication generation. A hotspot can focus its caption or open the existing human-only Pixel Provenance inspector. It cannot alter the document or run. Provider multipart roles, declaration order, saved-selection ordinals, and request bytes remain unchanged.
9. **Revoke.** The diagnostic, audition, findings, hotspots, and provenance sidecar are revoked on Escape/dismissal, workspace close/unmount, Stop, retry, rollback, Keep/Undo completion, document/history/active-layer change, active tab or replacement-epoch change, Hub/Creative Studio/Zen entry, busy/transition/isolation/quarantine, renderer/context generation change, window hidden/blur while auditioning, or any later unrelated commit. A stale cleanup is owner-token scoped and cannot clear a newer presentation.
10. **No ambient variant.** On-open inspection, automatic correction choice, one-press “Look and Apply,” cross-tab scanning, pin drag/re-measure, and automatic segmentation are refused by this ADR. Any one of them needs a separately reviewed amendment.

**Consequences.** CR6 adds a human-operated local editor affordance, not a new Agent tool. Auto commands remain reviewed-local. There is no provider parity row, consent deletion, restore-point waiver, durable grant, or spatial authority. The contract is narrow (one exact document/target and three commands), counted (nine reads, three findings, one audition, one explicit command, three hotspots), and revocable (all non-document state has named teardown).

## 3. The decision

### 3.1 Ship two cuts behind one root

**Cut A — Before: Look findings.** The blank idle keyless intake offers Look. One gesture schedules the agent-look import at idle priority, takes a fixed current-document batch, renders at most three transient findings, stages one CR1 canvas preview at a time, and commits one exact reviewed-local correction only after a separate activation.

**Cut B — After: change hotspots.** The existing checkpoint-diff pass additionally returns at most three deterministic components. Canvas marks and captions are transient. Activating a post-edit pin can open human-only Pixel Provenance with one exact agent-step marker.

Both cuts must land together for CR6. If Cut B cannot meet the byte fence, Cut A may land only as a separately reported orchestrator decision; the spec does not silently call half the visible moment complete.

### 3.2 Reused primitives

The implementation reuses, without rebuilding:

- exact rect capture: src/engine/Compositor.ts:2152;
- local metric grammar and math: src/lib/automation/agent/agentImageInspection.ts:12 and src/lib/automation/agent/agentImageInspection.ts:287;
- exact Canvas inspection fences: src/ui/canvas/CanvasView.tsx:4337;
- CR1's one transient-document preview and phone-peek host after rebase;
- auto-enhance math: src/lib/autoEnhance.ts:62, src/lib/autoEnhance.ts:78, src/lib/autoEnhance.ts:84;
- exact store publication, witness, and checkpoint: src/lib/automation/agent/execution/agentExactStoreCommand.ts:237, src/lib/automation/agent/execution/agentCommitWitness.ts:11, src/lib/automation/agent/run/agentMutationCheckpoint.ts:114;
- expectation vocabulary/evaluator: src/lib/automation/agent/agentOutcomeAssertion.ts:71 and src/lib/automation/agent/agentOutcomeAssertion.ts:399;
- current raw checkpoint-diff computation: src/lib/automation/agent/agentCheckpointDiffImage.ts:116;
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
  metric: 'contrast-p01-to-p99',
  comparator: 'increase',
  rangeBp: [1, 10_000 - baselineContrast]
}
~~~

For Auto White Balance, include each whole-image axis whose baseline is outside [4,750, 5,250]. Above 5,250 uses decrease; below 4,750 uses increase; the upper bound is the maximum possible movement from that baseline. The cell and whole-image cast signs must agree for at least one axis or that cast candidate is discarded; every published finding stays actionable.

The expectation is fingerprinted before preview and rechecked before commit. After witnessed publication, capture the same groups on the exact successor and evaluate with evaluateAgentOutcomeExpectationV1. Render “Look check,” “Matched Look check,” or “Did not match Look check.” A check failure does not auto-undo. Missing after evidence renders the explicit unavailable sentence; it does not reuse the Agent prediction badge or feed repair/fence state.

### 3.10 Post-edit hotspots

agentCheckpointDiffHotspots.ts runs from the same exact bounded before/after samples and geometry used by computeAgentCheckpointDiffImage, before PNG encoding and buffer release. It performs no compositor render or readback.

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

The painter receives a context, viewport projection, bounded hotspot/finding data, and active ID. It follows quickMaskOverlay's capped screen-resolution raster and nearest-sampled blit, but does not construct a Selection or allocate a document-sized raster. Draw active CR6 tint after quick mask and before selection ants/tool handles; if Quick Mask, history scrub, comparison, direct manipulation, or another higher-priority CR1 owner is active, CR6 tint is suppressed rather than composited ambiguously.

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

| Use | Final copy |
|---|---|
| Button | Look |
| Tooltip | Check this photo locally for clipping, color cast, and low contrast |
| No-document accessible reason | Open or create a document to check its look |
| Explainer | Look checks this photo locally for clipping, color cast, and low contrast. Nothing changes until you apply a suggestion. |
| Loading | Checking this photo locally. No changes yet. |
| Ready, singular | One Look finding is ready. Focus it to preview the suggestion. |
| Ready, plural | {N} Look findings are ready. Focus a finding to preview its suggestion. |
| Empty | No automatic tone or white-balance suggestion crossed the Look thresholds. |
| Unavailable | Look could not complete a current local measurement. The photo is unchanged. |
| Ineligible | Look can apply suggestions when one unlocked, full-canvas photo layer is active. The photo is unchanged. |
| Stale | The document changed, so the Look findings were dismissed. |
| Region name | Look findings |
| Highlight finding | Highlights are clipped {N}% in the {location}. Preview Auto Levels for the whole active photo layer. |
| Shadow finding | Shadows are clipped {N}% in the {location}. Preview Auto Levels for the whole active photo layer. |
| Cast finding | Gray-world color cast is estimated here: red/green {R}, blue/green {B}. Preview Auto White Balance for the whole active photo layer. |
| Contrast finding | Local tone spread measures {N}% in the {location}. Preview Auto Contrast for the whole active photo layer. |
| Audition | Previewing {action} on the whole active photo layer. No document or History change. Press Enter or Space to apply, or Escape to restore. |
| Applied | {Action} applied as one undoable step. |
| Check pass | Matched Look check |
| Check fail | Did not match Look check |
| Check unavailable | The edit was applied, but Look could not measure the result. |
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
3. When findings publish, the full modal sheet transitions through CR1's peek contract into a non-modal bottom strip. The canvas is not inert, the 44 px pins are reachable, and the strip shows the active finding sentence plus Escape.
4. First tap on a pre-edit pin auditions it and records that exact finding as touchActive. It does not mutate. A second tap on the same still-current pin commits. A tap on a different pin changes the audition and becomes that pin's first tap.
5. After commit, post-edit pins are display-only. One tap focuses the caption; a deliberate Activate/Inspect action opens Pixel Provenance. No double-tap on a hotspot mutates.
6. Tapping outside, Escape, sheet expansion, Stop, tab/document change, or tool takeover clears the audition. It does not undo a committed edit.
7. No swipe, drag, long press, pointer-cancel, or ambient timeout applies, keeps, undoes, or accepts anything.
8. Test both 375×812 and the 390×420 short-height canary. Pins may be omitted when their anchors are offscreen, but every finding remains reachable from the strip and its labelled region.

If CR1's rebased phone host remains aria-modal while the canvas is meant to be active, CR6 stops. It must not make background canvas controls focusable through an aria-modal ancestor conflict.

## 5. Keyboard and screen-reader form

1. Look is a native button. Enter/Space starts the operation; disabled reasons use the exact copy in § 3.12.
2. Pins are native buttons in one region labelled “Look findings,” ordered by deterministic rank. Each button's accessible name includes ordinal, measured sentence, whole-layer scope, and current verb.
3. Focus is the keyboard twin of hover and auditions immediately. Enter/Space from that focused audition commits the pre-edit suggestion. Escape first clears an audition; a second Escape dismisses Look and returns focus to the Look button.
4. Post-edit pins never use Enter/Space as a mutation. Activation opens/focuses explanatory copy or Pixel Provenance.
5. The non-interactive finding table remains associated through aria-describedby; it does not create a second set of tab stops. Offscreen pins disappear visually, but the ordered findings remain screen-reader reachable.
6. Pointer/focus movement between one pin and its matching row/caption uses a shared focus-within boundary so it does not flash-clear the preview.
7. Reuse CR1's generalized Look-preview live channel. Announce loading once, ready once, audition after settle, applied once, and stale/unavailable once. Add no aria-live node to CanvasView's current five.
8. The portalled canvas marks host carries data-automation-workspace-host="true" so the global keymap recognizes it as part of the automation workspace. Focus rings remain visible, state hue is not label text, and motion-reduce removes settling animation.

## 6. Byte contract

### Root decision

Requested manual chunk: **agent-look**.

- emitted directory: agent-look-lazy/;
- optional-root key: agentLook;
- exact predicate: isOnDemandAgentLookAssetPath;
- budget family: Agent on-demand, because only the already-open Agent Run workspace or its post-commit path fetches it;
- load events: a human Look gesture, or an actual committed Agent result that needs post-edit marks;
- no document-open, AppShell, Project Hub, MenuBar, or service-worker install fetch.

This root choice follows docs/agents/bundle-audit.md:93. If the owner selects a global canvas-edge or Command Palette door available before Agent Run opens, this root decision is invalid: stop, rename/reclassify the root, and repeat the byte design rather than hiding it in the Agent family.

### Orchestrator-owned reservation

Before CR6 implementation, the orchestrator reserves the root in:

- scripts/chunk-policy.ts:118 — exact registry, predicate, mapper;
- vite.config.ts:7, vite.config.ts:151, vite.config.ts:373, vite.config.ts:478 — import, optional root, emitted directory, manualChunks dispatch, and source pins after files exist;
- scripts/sw-build.ts:64, scripts/sw-build.ts:190, scripts/sw-build.ts:224 — precache exclusion and optional-root accounting;
- scripts/check-bundle-budget.ts:574, scripts/check-bundle-budget.ts:625, scripts/check-bundle-budget.ts:670 — boot-forbidden, precache-excluded, Agent-family lists;
- docs/agents/bundle-audit.md:77 — exact root contract and stale fence prose;
- scripts/chunk-policy.test.ts, scripts/sw-build.test.ts, and scripts/check-bundle-budget.test.ts.

The fourth proof is src/ui/automation/agentRun/look/agentLookBoundary.contract.test.ts, created with the feature. It proves dynamic-only loading, no document-open import, post-gesture idle scheduling, contained failure, no annotationSlice import, and no value import from CanvasView/AppShell into the root.

Exact source pins for every new root-owned production module must precede the generic agent-run prefix. Existing agentCheckpointDiff files stay in agent-lazy, Pixel Provenance stays in provenance-lazy, and autoEnhance.ts stays in its current caller-owned graph. Do not repin shared modules merely to make the new root look larger or smaller.

### Estimate and stop rule

Planning estimate: **7.5 kB gzip total new reachable JavaScript**—about 4.5 kB for Cut A and 3.0 kB for Cut B—plus content-hash noise and possible small movement in agent-lazy/provenance-lazy. This is deliberately an escalation-class estimate, not a promise. There is no current dist.

Implementation procedure:

1. Before editing, run npm run build then npx vite-node scripts/check-bundle-budget.ts and quote all five numbers.
2. After implementation, repeat at the same build identity where practical.
3. Report the full agent-look first-fetch size and the aggregate Agent-family before→after delta, including shared-root movement.
4. Require entry, boot, and install-precache to be 0.00 kB delta at gate precision and all shape/static-import checks green.
5. If the lane exceeds 2.00 kB, stop before landing. Investigate genuine de-duplication/eviction, then obtain the orchestrator's measured owner decision. Never raise a fence in this lane.

No new icon, Radix package, bitmap, model, font, or precached asset is allowed. Use CSS-numbered pins and existing primitives. A new Lucide symbol can grow icons-lazy and install-precache even when the surface root is correct, so it is forbidden for v1.

## 7. Parity

**None.**

CR6 registers no editor command and changes no Agent reachability. editor.image.auto-levels, editor.image.auto-contrast, and editor.image.auto-white-balance remain reviewed-local at src/lib/automation/agent/agentCommandParityDecisions.ts:482. The finding activation is a direct human-reviewed local control, not an AgentProposal or tool.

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

CanvasView.tsx may be edited only after rebasing on CR1, and only additively around CR1's slot. CR1-owned files are not positive CR6 ownership. If its landed contract cannot accept the staged document or coexist with neutral marks without a second compositor-preview slot, stop and return the needed CR1 amendment; do not edit CR1's files or fork the architecture.

### Negative ownership

The implementation lane must not edit:

- PLAN.md, .codex/README.md, AGENTS.md, CLAUDE.md, this spec, or docs/adr/**;
- .codex/cr1-canvas-reply.md or any sibling spec;
- scripts/chunk-policy.ts, vite.config.ts, scripts/sw-build.ts, scripts/check-bundle-budget.ts, docs/agents/bundle-audit.md, or their three central tests—the orchestrator owns root reservation;
- src/lib/automation/agent/agentEditCritic.ts and its test—CR8 owns production critic wiring;
- src/state/slices/annotationSlice.ts, src/ui/canvas/overlay/AnnotationOverlay.tsx, project/session codecs, autosave, Library, Jobs, run-history persistence, taste-ledger, or Document annotation types;
- src/lib/automation/recipe/recipeTypes.ts, src/lib/automation/agent/plan/agentPlanPresets.ts, src/lib/automation/agent/agentCommandParityDecisions.ts, src/lib/automation/agent/agentProviderTurn.ts, src/lib/automation/agent/agentRunProtocol.ts, generated provider artifacts, or command-catalog pins;
- CR4's consent/Prepare/Keep/Undo/rolling-window implementation and its canonical prepareAndRunAgentGoal E2E helper;
- CR7's segmentation runtime, candidate/selection authority, and spatial parity files;
- CR8's coach/critic voice and history-index caches;
- HistoryPanel or taste-memory behavior; and
- package dependencies, icons, assets, models, or service-worker generated output.

## 9. Out of scope — with reasons

1. **Automatic/on-open Look.** Violates the binding gesture-only and document-open bundle contracts.
2. **Canvas-edge or Command Palette primary door.** Owner decision; it changes importer/root classification and is not smuggled into this Agent-root spec.
3. **One-press automatic correction choice.** New treatment-selection authority, restore-point obligation, and ADR amendment; refused by ADR 0070.
4. **Multilayer, transformed, masked, styled, clipped, text/vector, or selected targets.** Composite diagnosis and active-layer histogram are not equivalent.
5. **Provider Look, provider hotspot coordinates, or visible ordinal wire slots.** Provider seats stay byte-identical; local ordinals are not saved-selection slots.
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
6. **Commit is exact and once.** Click/Enter after audition or second same phone tap publishes one node, one N→N+1 revision, one matching History command, one exact witness, and one checkpoint. Repeated events, stale source, active-target drift, histogram drift, lock refusal, and empty histogram do not double-commit; uncertain publication never retries.
   - npx vitest run src/lib/automation/agent/execution/agentLookExecution.test.ts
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
13. **Provider and parity are byte/row-identical.**
    - npm run agent:parity:check
    - npx vitest run src/lib/automation/agent/agentProviderTurn.test.ts src/lib/automation/agent/agentRunProtocol.test.ts
    - Expected: three auto commands remain reviewed-local; declaration count/order, instructions, request serialization, preview roles, and saved-selection ordinals do not change.
14. **Bundle contract holds.**
    - npm run build
    - npx vite-node scripts/check-bundle-budget.ts
    - Expected: agent-look-lazy exists only after feature source exists; no static precache import; entry/boot/precache delta 0.00 kB at gate precision; all five figures reported; >2.00 kB stops for owner disposition.
15. **Desktop E2E pins the visible moment.**
    - npx playwright test --project=chromium-desktop tests/e2e/agent-run.browser.spec.ts
    - Extend, do not rewrite, the current before/after/heatmap assertions. Prove click → findings, hover/focus preview, one commit, post-edit hotspot, zoom/pan alignment, and no provider request.
16. **Phone E2E pins real touch.**
    - npx playwright test --project=chromium-desktop tests/e2e/touch-agent-run.browser.spec.ts
    - At 375×812 prove CR1 peek, canvas/pin reachability, first tap no mutation, second same tap one mutation, different tap switches, no swipe/drag commit, post-edit pin display-only, 44 px targets, and focus return.
17. **Documentation pins remain current.**
    - npm run docs:source-pins -- .codex/cr6-marks-on-the-photo.md
    - Update docs/manual/agent-run.md, docs/manual/accessibility.md, and CHANGELOG.md only as owned.

### One serial integration gate

After rebase and root/ADR integration, the orchestrator runs exactly one sequence, never concurrently:

~~~sh
npm run verify &&
npx vitest run --no-file-parallelism &&
npx playwright test --project=chromium-desktop tests/e2e/agent-run.browser.spec.ts tests/e2e/touch-agent-run.browser.spec.ts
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
16. **Byte headroom.** The 7.5 kB estimate exceeds the lane stop threshold and may consume much of recorded Agent headroom. Root reservation is not spending approval.
17. **Shared-file collisions.** CR1/CR4/CR8 can touch CanvasView, AgentRunWorkspace, intake, phone sheet, or E2E helpers. Rebase order and absolute ownership prevent parallel overwrite.
18. **A canvas-edge owner decision changes architecture.** It changes the importer, budget family, accessibility mount, and possibly boot bytes; implementation must not “just move the button.”

## 13. Report

The implementation lane's final message contains, in order:

1. **Outcome and commit(s).** State both cuts, the root-reservation/ADR prerequisites used, and exact implementation commit SHA(s).
2. **PLAN.md paragraph** under this heading:

   ## Canvas Reply — cr6-marks-on-the-photo (<date>) <status>

   Paste this 4-sentence template after replacing every placeholder:

   > CR6 added a gesture-only Look at <confirmed placement>, loading <root and measured first-fetch kB> only after <gesture/commit event>; document-open, entry, boot, and install-precache behavior <measured result>. Before an edit, <nine-cell/sample-budget result> produces at most three local findings, auditions through CR1, and applies <closed commands> only after a separate gesture with one witness and checkpoint. After <eligible commits>, <hotspot algorithm/count> projects transient change pins and the human-opened provenance inspector labels <agent-step/checkpoint identity>; no mark persists or gains authority. Verification passed <targeted counts>, <desktop/phone evidence>, <serial integration gate>, and the five bundle axes moved <before→after numbers and owner disposition>.

3. **README row:**

   | [`cr6-marks-on-the-photo.md`](cr6-marks-on-the-photo.md) | The Photo Points Back |

4. **Deviations.** Reproduce every planning and implementation deviation verbatim with current file:line evidence; say “none” only if none were added.
5. **Files changed.** Group by Cut A, Cut B, tests/docs, and orchestrator-owned prerequisite commits. Confirm no negative-ownership file was edited by the CR6 implementation commit.
6. **Focused verification.** Every command, file/test count, assertion count, and failure attribution.
7. **Mutation table.** Both arms from § 11 with observed red, SHA before/after, and restored green.
8. **Browser evidence.** Desktop plus 375×812 and 390×420; focus return, tap-twin behavior, no swipe/drag resolution, zoom/pan alignment, and whether the screen reader announcements were manually heard.
9. **Bundle evidence.** All five before/after numbers, deltas, agent-look full first-fetch size, movement in agent-lazy/provenance-lazy, static-import/shape status, and the explicit >2 kB owner disposition or evidence that it did not trigger.
10. **Authority/parity evidence.** Exact witness/checkpoint result, provider snapshot result, unchanged declaration/preview-role/ordinal bytes, and the statement that the three auto commands remain reviewed-local.
11. **Remaining risks/follow-ons.** Threshold calibration, multilayer accuracy, v2 segmentation timing, and any owner call not resolved.

The implementation lane does not paste these into PLAN.md or .codex/README.md itself.

## 14. Open questions for the owner

1. **Confirm the primary Look door.** Recommendation: the blank idle keyless Agent Run intake, immediately after the existing primary action and before Plan Mode. It preserves the Agent-root and boot/precache contract. Choosing canvas-edge, Cmd+K-first, or a new collapsed header requires a revised importer/root/byte spec before implementation.
2. **Confirm ADR 0070.** The proposed ADR adds no provider or autonomous authority; it contains the new local micro-flow. If the owner wants one-press automatic treatment choice instead, reject this implementation and commission a separate authority amendment with restore-point-first behavior.
3. **Resolve the >2 kB disposition after real measurement.** The planning estimate is 7.5 kB. The implementation cannot land merely because the 355 kB aggregate fence has headroom; the owner/orchestrator must approve a measured spend after de-duplication/eviction work or cut scope explicitly.

Implementation is otherwise unblocked once CR1, the exact lazy-root reservation, and ADR 0070 land. Multilayer support and semantic segmentation are follow-ons, not hidden blockers.
