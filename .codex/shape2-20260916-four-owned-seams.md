# SHAPE2 — owned seams in the four largest files, priced under ADR 0068 §4

**Status:** planned 2026-09-16 (Fable planned from direct reconnaissance; Opus lanes implement).
**Base:** `4026b9a8` (the UX9 closeout on `main`). **Owner instruction:** "break apart the largest
non-test files … draft plans and get Opus agents to do this in lanes."

## Read first

`docs/adr/0068-deliberate-largeness.md` — §1 (why big is load-bearing), the §2 entry for your file
(including the SHAPE1 addenda), **§4 (the five rules; binding)**, and the NAV3 status note;
`docs/agents/moving-files.md` §1–§4; `.codex/qr2-properties-panel-sections.md` § "Mandatory first
step" (the scanner-audit recipe); `.codex/shape1-20260915-owned-seams-and-copy-sweep.md` (the last
round under §4 — its lane S-A is the worked example of every proof this round requires);
`AGENTS.md` §Session hygiene, §Guardrails; `docs/agents/e2e-discipline.md` §1c.

## What ADR 0068 says, and why this round runs anyway

ADR 0068 ruled that the seven largest files "work better big" and forbade line-count reductions as a
goal. Nothing here revisits that verdict. The round runs under the ADR's own §4, which admits an
extraction that (1) measures its cost first, (2) finds the reader set empirically, (3) rewrites
class-B/C scanners before code moves, (4) moves only module-scope code or template-conforming hooks
and slices with a hook-call-sequence diff as proof, and (5) states a lane-visible benefit that is
never a line count. SHAPE1 shipped two seams this way with zero regressions.

The measured cost (§4.1) is merge parallelism, which the ADR's own §3 names as the honest cost. In
the sixty days to 2026-09-16, on `main`:

| File | Lines at ADR (09-01) | Lines now | Commits touching it (60 d) | Distinct round prefixes |
| --- | --- | --- | --- | --- |
| `src/ui/canvas/CanvasView.tsx` | 7,790 | 10,800 | 205 | 75 |
| `src/ui/automation/agentRun/AgentRunWorkspace.tsx` | 8,457 | 13,408 | 60 | 12 |
| `src/state/editorStore.ts` | 5,457 | 6,317 | 83 | 54 |
| `src/ui/canvas/hooks/useCanvasInteraction.ts` | 5,367 | 6,126 | 69 | 36 |

Every one of those commits went through a single-writer file, and every UI round since UX3 has
had to give one lane the whole file to change one region of it (UX4's judge dropped nine verified
defects for lack of a CanvasView writer; SHAPE1 exists because round 7 sent four lanes through the
same bar). The benefit this round buys is stated per lane below, in the form §4.5 requires.

## The one rule every lane applies: the ports budget

An extraction is admissible only when the moved code reads **at most 12 distinct identifiers** from
the enclosing closure (component scope for a hook, store-closure scope for a slice) after the refs
and state it exclusively owns have moved with it. Count them with a script, paste the list in the
report, and put the number in the ADR addendum. A seam over budget is **not extracted**: the lane
records its measured price (identifier count, ref count, setter count, the names) so the ADR §2
entry carries the number and the next round does not re-derive it. Root measured every seam below
with `scratchpad/recon/deps.py` (component-scope declarations ∩ identifiers used in the range);
those numbers are hypotheses for the lane to re-measure, not facts.

## Ground truth (verified by reading on 2026-09-16; cite by number)

- **G1 CanvasView regions.** The coordinator is one component from `:1381` (JSX return at
  `:9812`). The export/clipboard family is `runCompositeExport :5379`, `exportComposite :5449`,
  `exportCompositeWithMetadata :5454`, `deepColorExportAvailable :5460`, `prepareReviewedExport
  :5465`, `downloadPreparedExport :5561`, `discardPreparedExport :5583` (through `:5600`), and reads
  **9** closure identifiers: refs `compositorRef`, `consumedReviewedExportsRef`, `documentTabsRef`,
  `reviewedExportsRef`; values `document`, `history`, `rememberRecentFile`, `showToast` (plus one
  false positive from the word "the" in a comment). `quickExportPng :6582` and
  `copyCompositeToClipboard :6591` sit in a second block (`:6529–6733`) that also holds the
  recent-asset capture machinery (8 refs, 23 identifiers) — take the two export-shaped callbacks
  only if they stay under budget on their own. The merge family `cropToSelection :8812`,
  `flattenImage :8824`, `stampVisible :8854`, `mergeDown :8898`, `runMultiLayerMerge :8979` (through
  `:9110`) reads **10**: refs `commitCropRef`, `compositorRef`; values `busyLabel`,
  `commitCompletedDocumentResourceCommand`, `deferHeavyWork`, `document`, `previewDocument`,
  `showToast`. The inline-text family (`:4811–4970`) reads 12, of which 7 are its own
  `inlineText*` refs — under budget only if those refs move with the hook and nothing else in the
  file reads them (`inlineTextEditRef` and `[inlineTextEdit]` are read by the JSX and the pointer
  path; the lane measures). The whole-image family (`:6866–7961`, 25 identifiers, 11 refs, four
  scanners) and recovery (`:4762–5361`, 78 identifiers) are **over budget: price and record, do not
  extract.**
- **G2 CanvasView readers.** `npm run docs:source-pins -- src/ui/canvas/CanvasView.tsx` names 33
  `source-reader` tests; SHAPE1's chmod-000 probe found **52** (45 text readers, 7 importers). The
  ones that pin the families in G1: `transientResourcePlaneWiring.contract.test.ts` carries the
  regex `\bconst \w+ = (?:useRef|useState|useCallback|useMemo)\b` — a hook-declaration census of
  the file; classify it (A or C) before moving anything. `CanvasView.deferredPixelWork.contract.test.ts`
  pins `deferHeavyWork` and `cloneRef`/`liquifyRef` use inside the whole-image family (not moved).
  `manualDocumentGeometryHistory.test.ts` pins `commitCropRef.current = commitCrop` in CanvasView
  and `const commitCrop = useCallback` in useCanvasInteraction — `cropToSelection` reads the ref,
  so the ref assignment stays in CanvasView and the hook takes the ref as a port. `engineErrorCopy`,
  `textEditCopy`, `inlineTextEditorBoundary` pin strings and lazy imports that stay where they are
  unless the inline-text seam moves (then class B/C rewrites are owed).
- **G3 useCanvasInteraction regions.** §4 "Input sub-hooks and contracts" (`:995–1404`) exports
  `useCanvasKeyboardInteraction :1013`, `useCanvasPointerCoordinates :1068`,
  `useCanvasInteractionState :1222` and `circleItRingGestureFinishedV1 :1368`. §5 "Tool geometry
  and pixel helpers" (`:1405–1875`) is **module-scope functions only** — no hook call, one
  `useEditorStore.getState()` read at `:1499` (`brushTipStampOptions`): `magneticSegmentEndsClose
  :1437`, `joinMagneticSegments :1442`, `coverageEffectForTool :1460`, `coverageFlushFingerprint
  :1471`, `brushTipStampOptions :1500`, `strokeToSourceSample :1517`, `clonePixelsFromStroke
  :1559`, `cloneFramePixels :1613`, `healPixelsFromStroke :1645` (with `HEAL_SOLVE_CAP :1631`,
  `SPOT_HEAL_MAX_REGION_PIXELS :1633`, `HEAL_BOUNDARY_MARGIN :1635`), `spotHealLayerIsEligible
  :1744`, `textLayerContainsDocumentPoint :1754`, `layersAtDocumentPoint :1780`,
  `textLayerAtDocumentPoint :1796`, `lockedTextLayerAtDocumentPoint :1806`, `moveTargetLayer
  :1810`, `moveTargetOffsets :1816`, `updateMovedLayerOffsets :1825`, `aspectRatioPresetValue
  :1847`, `guideCoordinate :1855`, `nearestGuideAtPoint :1859`, `layerSelectionToDocument :1872`.
  §4.4 admits module-scope code outright. Outside the file, only three importers exist:
  `CanvasView.tsx:229` (`useCanvasInteraction`, `useCanvasInteractionState`),
  `useCanvasInteraction.pressure.test.ts` (`pointerPressure`, §1 — stays) and
  `segmentation-lazy/circleItConsent.contract.test.ts` (`circleItRingGestureFinishedV1`).
- **G4 useCanvasInteraction readers.** 14 named `source-reader` tests. `spotHealBoundedWiring.test.ts`
  pins `const applyBoundedSpotHeal`, `const beginClone` and the readback names (§6, stay);
  `pickerSample.test.ts` pins `runPicker`/`commitGradient` (§6); `wandPreviewReadbackCache.test.ts`
  (§6); `sessionMachineWiring.test.ts` pins the `begin${name}`/`continue${name}`/`finish${name}`
  template (§2/§3); `transformCommitPredecessor`, `transformTouchExits`, `vectorEditInteraction`,
  `nudgeListenerPhase`, `useCanvasInteraction.circleIt` (§6); `protectedLayerGesture.test.ts` pins
  `isProtectedLayerRasterMutationTool` and the quick-mask refusal (§1/§6); `toolHints.test.ts`
  reads the file for hint copy (§1). Whether any of them pins a §4/§5 name is exactly what the
  chmod-000 probe decides. `manualDocumentGeometryHistory.test.ts` reads both files (G2).
- **G5 editorStore slice template.** `EditorState extends … GuideSlice, … QuickMaskSlice …`
  (`:791`); the closure composes slices at `:6222–6236` through ports:
  `createGuideSlice({ get, commitDocumentChange: (label, buildNext) => runDocumentCommand(label, buildNext) })`
  and `createAnnotationSlice({ get, commitDocumentChange: (label, buildNext, options) => runDocumentCommand(label, buildNext, undefined, undefined, …) })`.
  `runDocumentCommand :2244` is closure-private with the signature `(label, buildNext, resourceDo?,
  resourceUndo?, backupIds?, memoryBytes?, options?, selectAfter?)`. Of the 136 actions in §7, 77
  touch no closure-private helper other than `runDocumentCommand`. Two contiguous, coherent groups
  among them: **layer styles** `addLayerStyle :5040`, `toggleLayerStyle :5052`,
  `duplicateLayerStyle :5066`, `setLayerStylesEnabled :5085`, `reorderLayerStyle :5091`,
  `setLayerStyleParam :5096`, `resetLayerStyleParams :5122`, `deleteLayerStyle :5130` (through
  `:5140`; `duplicateLayerStyle` is the one the lane must check — it was not in the 77); and
  **layer placement** `setLayerOffset :4314`, `alignLayer :4334`, `snapLayerToAnchor :4354`,
  `centerLayer :4372`, `resetLayerTransform :4390`, `fitLayerToBounds :4454`, `fillLayerToBounds
  :4484`, `rotateLayerByDegrees :4604`, `setLayerRotation :4622` (`flipLayer :4426` and
  `cropLayerToBounds :4514` use other closure-private helpers and **stay**). `fitLayerToBounds` and
  `fillLayerToBounds` pass three extra `runDocumentCommand` arguments; the slice's
  `commitDocumentChange` port must forward every parameter the moved actions use.
- **G6 editorStore readers.** Two `source-reader` tests: `selectionMemoryBilling.contract.test.ts`
  (pins the two history push points in `pushCompletedCommand` — untouched) and
  `creativeStudio/creativeStudioCanvasPublication.test.ts:855–859`, which walks the `EditorState`
  interface by TypeScript AST for six named members (`acquireDocumentTransition`,
  `releaseDocumentTransition`, `quarantineStudioPublicationTransition`, `captureDocumentSession`,
  `restoreDocumentSession`, `setDocument` — none moved; it throws if a named member is missing from
  the interface, so an inherited member from a slice type would NOT be found — do not move those
  six, ever). 31 Playwright specs import `/src/state/editorStore.ts` as a browser module: the path
  and the public action surface must not change.
- **G7 AgentRunWorkspace.** One component from `:951`. The four seams that grew the file since the
  ADR are all over budget as measured: the instant window (`:8015–8985`, 971 lines) reads **58**
  closure identifiers (23 refs, 10 setters); CR3's strength binding (`:11225–11655`) **50** (17
  refs, 13 setters); checkpointing and parking (`:11656–12189`) **53** (24 refs, 10 setters);
  rewind and rollback (`:12241–12766`) **55** (21 refs, 9 setters). §12's region mounts are already
  fifteen extracted components with five raw elements left. What §4.4 admits is §1's module scope
  (`:1–930`): types `AutopilotTaskMetrics :62`, `AutopilotTaskFacts :63`, `AgentCanvasReplyFrameId
  :644`, `CanvasReplyOfferV1 :668`, `AgentRunWorkspaceHistoryStore :724`, `AgentRunFocusTarget
  :739`, `ProposalOptionComparison :764`, `AgentRepairOfferV1 :776`,
  `AgentRepairPlanCursorCheckpointV1 :791`, `PlanStrengthReleaseV1 :854`, `PendingPlanReview :871`;
  the constants `AGENT_AUTOPILOT_OPERATIONAL_BUDGET :65`, `CANVAS_REPLY_PROPOSED_SCALE_PERCENT_V1
  :666`, `AGENT_INSTANT_READ_TOOLS_V1 :946`; the pure functions `restoreAgentRepairPlanCursorV1
  :804`, `canvasReplyMeasurementIsLiveV1 :916` and the session-state pair
  `sessionFirstPreviewPrepared :888` / `resetAgentRunPrepareTeachingSessionState :891`;
  `TEST_ONLY_AGENT_REPAIR_EXECUTION_GATE :835` is a test seam and stays. External importers take
  `AgentRunWorkspace` (11 files), `AgentRunWorkspaceHistoryStore` (4), `AgentRunFocusTarget` (2)
  and `canvasReplyMeasurementIsLiveV1` (1) from this module.
- **G8 AgentRunWorkspace readers.** 13 named `source-reader` tests; IMP60B's probe found 8 real
  readers when grep named 2. `AgentRunWorkspace.regions.test.ts` pins the `<AgentRunRegion region=…>`
  mounts; `qr1ExhaustiveDeps.behavior.test.ts` pins exact dependency arrays; `copy.checkpoint.policy.test.ts`
  reads the file for checkpoint copy; `agentLookBoundary.contract.test.ts` forbids the eager shell
  from naming the look feature at all (so the SECTION MAP cannot name that reader).
- **G9 Homes.** New files go only into documented directories (`docs:check` gates the tree):
  `src/ui/canvas/hooks/` ("canvas interaction/document I/O coordinators", `ARCHITECTURE.md:1079`),
  `src/ui/canvas/pixelOps/` ("canvas-scoped pixel helpers", `:1081`), `src/state/slices/`
  (`:180`), `src/ui/automation/agentRun/workspace/` ("extracted shell, composer, cards, copy, types,
  focus", `:471`) and `src/ui/automation/agentRun/run/` (`:472`). No new directory.
- **G10 Bundle.** The shape guard bans `src/ui/canvas/pixelOps/wholeLayerFilterRegistry.` and the
  `src/lib/pixelOps/{exposureFusion,focusStack,imagePyramid}.` prefixes from boot, nothing else
  under these homes; a file statically imported by the file it left carries the same bytes to the
  same chunk. Boot must move by at most ±0.1 kB per lane (quote the `Bundle-size budget` line).
- **G11 Section maps.** Each of the four files carries a `SECTION MAP` comment naming its text
  readers; `check-section-maps` runs under `docs:check`. A lane that moves a region updates the
  map (and its reader list only with names the probe proved) and adds the dated one-line note
  SHAPE1 added under the CanvasView map.

## Lanes (one wave, four worktrees, four distinct files — no shared ownership)

Every lane, in this order: **(1)** scanner audit (`chmod 000 <file>`; `npx vitest run 2>&1 | tee
<evidence>/<ID>-readers.log`; every `EACCES`/`ENOENT` failure is a reader; `chmod 644`; `git diff
--stat` empty; classify A/B/C per `moving-files.md` §2; record count and names). **(2)** Re-measure
the ports budget for each candidate seam with a script and paste the identifier list. **(3)**
Rewrite class-B/C readers that pin moved code BEFORE moving it, each proven in two directions.
**(4)** Move with `git mv`-grade fidelity: bodies byte-identical except the ports indirection;
comments travel with their code; history labels, copy strings, roles, test IDs unchanged. **(5)**
Proofs: hook-call-sequence diff (hooks) or public-surface diff (store) — exactly the moved calls
leave, nothing reordered, nothing added; every pre-existing test of the moved behaviour passes
**unedited** unless it was a class-B/C reader. **(6)** ADR 0068 §2 addendum for the file (dated
2026-09-16): what moved, the empirical reader count, the ports numbers for every seam measured
(extracted or not), the benefit sentence — never a line count. **(7)** SECTION MAP note.

### Lane A — CanvasView: export and merges (M)

Owns: `src/ui/canvas/CanvasView.tsx`; new `src/ui/canvas/hooks/useCompositeExport.ts` and
`src/ui/canvas/hooks/useLayerMergeActions.ts` with their tests; the class-B/C readers the audit
names; the ADR §2 CanvasView addendum. Does NOT touch `hooks/useCanvasInteraction.ts` (lane B).

1. `useCompositeExport(ports)` owns the G1 export family (`runCompositeExport` … `discardPreparedExport`;
   plus `quickExportPng` and `copyCompositeToClipboard` only if they stay within budget on their own
   — measure and say). Ports: the four refs and four values in G1, typed readonly, nothing else.
   `reviewedExportsRef`/`consumedReviewedExportsRef` move INTO the hook if nothing else in the file
   reads them (measure); otherwise they are ports.
2. `useLayerMergeActions(ports)` owns `cropToSelection`, `flattenImage`, `stampVisible`, `mergeDown`,
   `runMultiLayerMerge`. `commitCropRef` stays declared and assigned in CanvasView (G2 pins the
   assignment) and is passed as a port.
3. Inline text: measure. Extract as `useInlineTextEditing` only if, with its seven refs owned by
   the hook, the remaining port count is ≤ 12 AND the JSX/pointer reads of `inlineTextEdit` state can
   be served from the hook's return value without reordering any hook. Otherwise record the price.
4. Priced, not extracted: the whole-image family and recovery (G1). Record both numbers in the ADR.
5. Proof: hook-call-sequence diff of `CanvasView` (list every `use[A-Z]\w*(` call in order, before
   and after; the SHAPE1 script shape in `/private/tmp/photo-ux7-evidence-20260915/shape1/S-A-hook-sequence.diff`);
   the `[data-canvas-bottom-controls]`-style byte-identity check is not applicable (no JSX moves) —
   instead every existing export/merge test passes unedited, and `transientResourcePlaneWiring.contract.test.ts`
   is classified with evidence.

Benefit (§4.5): an export lane (Export dialog, Export for Web, clipboard scale) or a layer-stack
lane (merge, stamp, flatten) owns one hook file and its test instead of the 10,800-line
coordinator, which 75 distinct rounds had to own in the last sixty days.

### Lane B — useCanvasInteraction: the pure helpers and the input sub-hooks (M)

Owns: `src/ui/canvas/hooks/useCanvasInteraction.ts`; new `src/ui/canvas/hooks/gestureGeometry.ts`,
`src/ui/canvas/pixelOps/strokeSamples.ts`, `src/ui/canvas/hooks/useCanvasKeyboardInteraction.ts`,
`src/ui/canvas/hooks/useCanvasPointerCoordinates.ts`, `src/ui/canvas/hooks/useCanvasInteractionState.ts`
with their tests; the class-B/C readers the audit names; the ADR §2 useCanvasInteraction addendum.
Does NOT touch `CanvasView.tsx` (lane A) — it keeps importing the two names it imports today.

1. `pixelOps/strokeSamples.ts`: `brushTipStampOptions`, `strokeToSourceSample`, `clonePixelsFromStroke`,
   `cloneFramePixels`, `healPixelsFromStroke` and its three constants, `spotHealLayerIsEligible`,
   `coverageEffectForTool`, `coverageFlushFingerprint`. `hooks/gestureGeometry.ts`: the magnetic,
   hit-test, move-target, aspect, guide and selection helpers in G3, plus `circleItRingGestureFinishedV1`.
   Each new module imports nothing from `useCanvasInteraction.ts` (a leaf must never import its
   coordinator — SHAPE1's TDZ lesson); constants both regions use move to the leaf and the
   coordinator imports them.
2. The three §4 sub-hooks move to their own files with their port interfaces. `useCanvasInteraction.ts`
   **re-exports** every name an importer outside the lane takes today (`useCanvasInteractionState`,
   `circleItRingGestureFinishedV1`, `pointerPressure` stays) so no importer changes.
3. Proof: hook-call-sequence diff of `useCanvasInteraction` (nothing leaves — the coordinator's
   calls are untouched; the three sub-hooks were already separate functions); the SECTION MAP's §4
   and §5 entries become pointers. `sessionMachineWiring`, `spotHealBoundedWiring`, `pickerSample`,
   `wandPreviewReadbackCache`, `toolHints` and `protectedLayerGesture` pass **unedited** unless the
   probe proves one pins a moved name (then class-B/C rewrite with receipt).
4. **The win must be demonstrated, not asserted:** at least one new direct unit test per new
   module against a helper the ADR said could not be covered because jsdom cannot drive gestures
   (`healPixelsFromStroke`, `nearestGuideAtPoint`, `layersAtDocumentPoint`, `moveTargetOffsets`),
   each with a mutation receipt.

Benefit (§4.5): the pure geometry and pixel helpers get direct tests for the first time, and a
tool lane (clone, heal, guides, magnetic lasso) edits a leaf module instead of the 6,126-line
gesture coordinator that 36 rounds had to own.

### Lane C — AgentRunWorkspace: the audit, the price table, and the module-scope seam (S)

Owns: `src/ui/automation/agentRun/AgentRunWorkspace.tsx`; new or extended modules under
`src/ui/automation/agentRun/workspace/` (`types.ts` exists) and `src/ui/automation/agentRun/run/`;
the class-B/C readers the audit names; the ADR §2 AgentRunWorkspace addendum.

1. Scanner audit as above (the ADR's own history: 2 → 8 real readers).
2. Re-measure the four G7 seams with the ports script; record all four prices in the addendum
   (the instant window, CR3, checkpointing, rollback). If a seam comes in at ≤ 12 after its own refs
   move with it, extract it as a hook under `agentRun/hooks/` in the shape `useAgentOperationPolicy`
   already uses (refs in as ports); root expects none to.
3. Move G7's module-scope material: the eleven types to `workspace/types.ts` (or a new
   `workspace/workspaceTypes.ts` if `types.ts` is a different boundary — say which), the pure
   functions and the session-state pair to a `run/` module, the constants beside their consumers'
   types. **Re-export from `AgentRunWorkspace.tsx`** every externally imported name
   (`AgentRunWorkspaceHistoryStore`, `AgentRunFocusTarget`, `canvasReplyMeasurementIsLiveV1`);
   importers do not change. `TEST_ONLY_AGENT_REPAIR_EXECUTION_GATE` and the `__AGENTIC_PROVIDERS__`
   / `__LOCAL_AI_COMPANION__` compile-time branches stay.
4. Proof: hook-call-sequence diff of `AgentRunWorkspace` is empty (nothing inside the component
   moves unless step 2 admits a seam); `qr1ExhaustiveDeps.behavior.test.ts` and
   `AgentRunWorkspace.regions.test.ts` pass unedited; `agentLookBoundary.contract.test.ts` passes
   (the new modules must not name the look feature either).

Benefit (§4.5): the ADR's §2 entry for this file carries measured prices instead of the phrase
"further region-mount trimming … only", so the next round that wants a seam here starts from a
number; and the types other modules import stop requiring the 13,408-line module as their home.
Root's expectation, stated plainly: this lane's honest outcome may be "audited and priced, one
module-scope move, no component seam" — that is a complete lane, not a failed one.

### Lane D — editorStore: two slices (M)

Owns: `src/state/editorStore.ts`; new `src/state/slices/layerStyleSlice.ts` and
`src/state/slices/layerPlacementSlice.ts` with their tests; the class-B/C readers the audit names;
the ADR §2 editorStore addendum. Does NOT touch `src/ui/**`.

1. Scanner audit as above (G6 names two; the probe decides). `creativeStudioCanvasPublication.test.ts`
   must pass unedited — none of its six members move.
2. `createLayerStyleSlice(ports)` and `createLayerPlacementSlice(ports)` in the G5 template. Ports:
   `get`, `set` only where a moved action calls it today, and `commitDocumentChange` typed to
   forward every `runDocumentCommand` parameter the moved actions use (label, buildNext,
   resourceDo, resourceUndo, backupIds — check `fitLayerToBounds`/`fillLayerToBounds`). Each action
   body is byte-identical except `runDocumentCommand(` → `ports.commitDocumentChange(`. History
   labels are byte-identical (pinned by history tests). `duplicateLayerStyle :5066` moves only if
   it touches nothing closure-private beyond `runDocumentCommand` (it was not in root's 77 — check
   why). `flipLayer` and `cropLayerToBounds` stay.
3. Interface: the moved signatures leave `EditorState` for `LayerStyleSlice` / `LayerPlacementSlice`
   interfaces and `EditorState extends` them (`:791`). Doc comments travel.
4. Proof: a **public-surface diff** — a test captures `Object.keys(useEditorStore.getState()).sort()`
   at the base commit into a fixture and asserts equality after; the existing `editorStore.test.ts`,
   `PropertiesPanel.layerStyleHistory.test.tsx`, `stackReorder.test.ts` and every `editorStore.*.test.ts`
   pass unedited; `npx vitest run src/state` green.

Benefit (§4.5): a layer-styles lane or a placement/alignment lane owns a slice and its test,
next to the panel that edits it, instead of the 6,317-line store that 54 distinct rounds had to
own — and the store's public surface is proven unchanged by a fixture, not by reading.

## Coordination

- Four lanes, four files, no shared file. Lane B's re-exports keep lane A's import line untouched;
  lane A never edits useCanvasInteraction; lane D never edits `src/ui`; lane C stays under
  `agentRun/`.
- `AGENTS.md` directory rows and `docs/ARCHITECTURE.md` entries for the new files are root's
  (hand the exact row as `CROSS-LANE`). `.codex/**`, `PLAN.md`, `CHANGELOG.md` are root's.
- Lanes may run ONE Playwright file through `E2E_PORT_BASE` (A: `tests/e2e/editor-canary.spec.ts`
  at 5300; B: `tests/e2e/mask-paint-history.editor-canary.spec.ts` at 5400; C:
  `tests/e2e/agent-run.browser.spec.ts` through `playwright.agent.config.ts` at 5500; D:
  `tests/e2e/levels-slider.editor-canary.spec.ts` at 5600). Nobody runs a suite; nobody runs the
  census (root does).
- The chmod-000 probe runs the whole unit corpus in each worktree once; four may overlap. Count
  only `EACCES`/`ENOENT` failures as readers; SHAPE1 recorded two suites that fail for other
  reasons under a worktree (`scripts/ai-treatment-run.test.ts`,
  `scripts/run-agent-ladder-mounted-evidence.test.ts`) — check both before counting.

## Verification (root, merged frozen tree, Node 24.20.0, worktrees retired)

`npm run verify`, `npx vitest run --no-file-parallelism`, `npm run test:e2e`, `npm run test:e2e:agent-run`,
`npm run ui:census` (counters must not rise), `npx vite-node scripts/check-bundle-budget.ts` (boot
±0.1 kB per lane against the base line). Evidence under `/private/tmp/photo-shape2-evidence-20260916/`.

## Integration record (root, 2026-09-16)

Planned by root (Fable) from direct reconnaissance — no planning subagents; four Opus lanes in
manual worktrees `.claude/worktrees/shape2-{A..D}`, all cut from the spec commit `2522b130`, ran in
one wave for 20–37 minutes each and merged serially with zero conflicts: **A** `19b67468`, **B**
`555526ed`, **C** `f4b66114`, **D** `f48bfbb1` (typecheck and cached lint green after each). The
four ADR 0068 §2 addenda landed in four different regions of one file without touching. Root's
closeout commits: the moving-files playbook and ADR §4.2 gain the probe's blind spot (below), the
ADR's AgentRunWorkspace heading gets the path the file has had since NAV3, and the architecture
map names the new owners.

What ADR 0068 §4 produced, per lane (numbers from the lanes' reports and receipts under
`/private/tmp/photo-shape2-evidence-20260916/`):

- **A — CanvasView.** Reader set **53** (47 text, 6 importers; grep named 33). Export/clipboard
  family measured at **5** ports (not G1's 9 — `documentTabsRef`, `history` and `document` were
  comment words and a store read), merges at **5** (not 10 — `busyLabel` was a property access and
  `previewDocument` a shadowed local); both extracted as `hooks/useCompositeExport.ts` (nine
  callbacks including `quickExportPng` and `copyCompositeToClipboard`) and
  `hooks/useLayerMergeActions.ts`. Inline text **10** ports but only 2 of its 7 refs exclusive —
  priced, not extracted, on exclusivity. Whole-image 19, recovery 51 — priced. Hook-call
  sequence: 14 `useCallback` out, two hook calls in at the first declaration's position, nothing
  else moved. One class-C reader (`guideAnnouncement.contract`) followed the merges with a
  two-direction receipt. Boot **+0.37 kB** on Node 26 (port literals and dependency arrays; SHAPE1's
  bar cost +0.33) — accepted, recorded here rather than in the ±0.1 kB the spec guessed at.
- **B — useCanvasInteraction.** Reader set **38** (grep named 14). §5's helpers left as
  `pixelOps/strokeSamples.ts` and `hooks/gestureGeometry.ts`, the three §4 sub-hooks as their own
  files, all at **0–1** closure reads; `useCanvasInteraction.ts` re-exports
  `useCanvasInteractionState`. `circleItRingGestureFinishedV1` stayed: it is CR7's consent boundary
  and `.codex/cr7-circle-it.md` records its mutation guard at this path (a semantic boundary
  overruled the destination, `moving-files.md` §5). One class-B reader (`sessionMachineWiring`)
  rewritten with two-direction receipts and its 520-line machine budget left at the same 515.
  Hook-call sequence of the coordinator: **identical** (104 → 104). 25 new direct tests on the
  helpers the ADR said could not be covered, nine mutation receipts. Boot −0.02 kB.
- **C — AgentRunWorkspace.** Reader set **38** (source-pins named 13; ADR §1.3 recorded 8).
  Every seam priced and none extracted: residual ports after owned refs — instant window **39**,
  CR3 strength **46**, checkpointing **52**, settings **23**, rollback **52**. §1's module scope
  moved (eleven types to `workspace/types.ts`, five `run/` modules) with nine re-exports (the spec
  named three); hook-call sequence **identical** (250 → 250); public surface 11 → 11. Bundle ±0.01.
- **D — editorStore.** Reader set **493** (11 text, 472 importers, 10 unrelated; source-pins named
  1). Public-surface fixture (294 keys) committed first and byte-identical after. Layer styles (7
  actions) and layer placement (9) extracted as slices at **2** ports each; `flipLayer`,
  `cropLayerToBounds`, `duplicateLayerStyle` priced and left. Sixteen moved bodies differ by exactly
  one line each. Root's `store.py` had three phantom facts (nested-call commas, a substring `set(`
  match, comment commas) — the lane replaced it before acting.

**The method lesson this round adds.** The chmod-000 probe is blind to a reader that also imports
the file (the import fails first), and Vitest groups consecutive failing suites under one `EACCES`;
the source-pin inventory is blind to computed readers. Take the union — now in
`docs/agents/moving-files.md` §1 and ADR 0068 §4.2.

Lane DEVIATIONs are accepted as written in the lanes' reports (evidence directory); the ones that
change the spec's ground truth are the port recounts above, lane A's finding that
`commitCropRef` is declared and assigned in `useCanvasInteraction.ts` (G2 said CanvasView), and
lane C's finding that `:65–:644` is a 570-line import tail, not one constant.

CHANGELOG: no lane owes a line — every string, label, role, test ID, history label and public
surface is byte-identical, and the ADR addenda are the record.

## Outcome

**Landed on `main` 2026-09-16.** Gated source `26e76785` (the four lane merges plus root's closeout
docs), Node 24.20.0, every lane worktree retired, run detached with no other suite live: `npm run
verify` exit 0; serial Vitest **18,940 passed, 32 skipped, 1,497 files**; default Playwright **175
passed**; Agent Run Playwright **253 passed**; UI census PASS against the committed darwin baseline
(no counter rose); bundle gate exit 0 — entry 207.28 / 340, boot 541.30 / 700, install-precached
1110.73 / 1126, Agent Run on-demand 629.72 / 642, non-Agent on-demand 346.27 / 351 kB gzip. Against
UX9's Node 24 base (206.48 / 539.88 / 1108.66 / 629.01 / 346.13): entry +0.80, **boot +1.42**,
install-precached +2.07, Agent Run +0.71, non-Agent +0.14 kB. The boot growth is the price of the
seams themselves — port literals, destructurings, dependency arrays, two slice factories, nine
re-exports — larger than the lanes' Node 26 readings summed (+0.45) and recorded here rather than
explained away; it is 0.26 % of boot and no fence moved.

What the round bought, in the form ADR 0068 §4.5 requires: an export or layer-stack lane owns
`useCompositeExport.ts` or `useLayerMergeActions.ts` instead of CanvasView; a clone, heal, guide or
magnetic-lasso lane edits a leaf under `pixelOps/` or `hooks/` instead of the gesture coordinator, and
the pure helpers have direct tests for the first time; a layer-styles or placement lane owns a slice
beside its panel instead of the store, with the store's public surface pinned by a fixture; and ADR
0068 §2 now carries a measured price for every AgentRunWorkspace seam (23–52 residual ports) so no
future round re-derives them. Lines were never the goal and are not reported as one.

**Not newly qualified.** Native VoiceOver, Safari, physical touch, OS-level zoom, the shipped-artifact
and agentic browser suites, and live provider or hosted services — a refactor round with byte-identical
copy is the round least likely to need them, and they remain outside this gate. Carried forward:
inline text is the cheapest remaining CanvasView seam once its five shared refs have one owner
(lane A); `useDocumentIO` carries ~28 ports, the pre-§4 shape (lane A); the session-machine
template dedup is still the honest next improvement in useCanvasInteraction (lane B); the instant
window's twelve exclusively-owned refs are the only near-self-contained seam material in
AgentRunWorkspace (lane C); `duplicateLayerStyle` and `cropLayerToBounds` need a narrow port on
`executeCommand`, which is an authority change and an ADR (lane D); `docs/ARCHITECTURE.md:472`'s
description of `agentRun/run/` was refreshed by root, and the ADR's "policy document" line citations
into AgentRunWorkspace have drifted (the comment audit that ran alongside this round, TRIM1, records
the count).
