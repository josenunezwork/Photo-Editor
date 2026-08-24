# North star — the UX and agent improvement sweep (2026-08-24)

Status: ⬜ proposal backlog. Nothing here is scheduled; this document is the ranked menu the next
improvement phases get drawn from.

## What this is

A parallel survey of the whole product looking for the best UX/UI improvements and the best agent
improvements, run as 33 independent lanes with an adversarial verification pass on every proposal.

The repo is the hard part. `PLAN.md` records IMP1–IMP59 plus six milestone programs, `CHANGELOG.md`
is 155 KB, and `.codex/` holds 144 committed specs. In a codebase this well-worked the dominant
failure mode of any "what should we do next" exercise is **re-proposing something already shipped**.
So the sweep was built around that risk, not around idea generation.

## Method, and the evidence standard

- **33 lanes**, each scoped to one surface and told to read the real files before proposing anything.
  Every lane had to write `surveyNotes` first — a description of *what already exists here, with
  paths* — which is what makes a duplicate proposal visible.
- **A skeptic per lane**, run independently, told to default to *drop* and to run its own greps rather
  than trust the author. It checked five things: already shipped (grep `src/` + `PLAN.md` +
  `CHANGELOG.md`), already tracked as open work, violates an `AGENTS.md` guardrail, cites a
  hallucinated path, or is mis-sized.
- **Two synthesists** (one per track) merged near-duplicates and ranked, then a **completeness critic**
  attacked the result: what whole area did the lanes miss, which ranked item is most likely wrong, and
  what only becomes visible when both tracks are read together.
- **Verdicts:** 109 proposals survived — 28 `keep`, 81 `revise`. No proposal was found to be already
  shipped, which is a credit to the lanes' survey-first discipline, not an absence of scrutiny: the
  skeptics rewrote the framing, scope or sizing of three quarters of what they saw.
- The claims below were **spot-checked by hand** after the sweep, not taken on the agents' word. Every
  file:line in the top-ranked items was re-verified directly; the four checks run are recorded under
  *Evidence spot-checks* at the end.

A note on what this sweep is good at. Almost nothing in the top of either ranking is a feature request.
The lanes kept converging on a specific defect class: **shipped code that contradicts a shipped
promise** — a status bar that names the wrong target, an instruction that hides a channel the harness
already sends, a dialog whose dismissal deletes the only copy of the user's data. Those survive
improvement phases because `tsc`, `eslint` and `vitest` cannot see them. That is the through-line.


## Track A — UX and UI

Fifteen lanes covered canvas navigation, layers, the toolbar, adjustments, selection, paint, history, the command palette, onboarding, accessibility, perceived performance, error recovery, export, narrow/touch, and the design system.

**Headline:** Ship the input-fidelity correctness cluster first — starting with `pointerPressure()`, because today every mouse and non-pressure-touch user paints at half the brush size and half the flow the UI shows them, and no gate in the repo can see it.

### Themes

#### Input devices and gestures the app misreads

The editor's two most-used physical gestures — dragging a brush and spinning a wheel — are decoded wrongly, and a third (snap-while-dragging) is decoded correctly and then thrown away one character from the call site. These are not polish: `event.pressure || 1` never fires for a mouse (Pointer Events reports 0.5), `preventDefault()` on a React-synthetic wheel handler is a silent no-op, `deltaMode` is never read so Firefox zooms 31x slower than Chrome, and `snapLayerOffsetToGuides(...).offset` discards the match objects that name which guide caught the layer. Shipping this group makes what the user does and what the app draws agree again, and each fix is invisible to tsc/eslint/vitest, which is exactly why they survived 59 improvement phases.

Members: *Normalize pointer pressure per device so a mouse paints the full brush size* · *Fix the wheel-zoom pipeline: non-passive listener plus deltaMode normalization* · *Show which guide caught the layer instead of discarding the snap match* · *Route bracket keys through a per-tool size channel instead of always writing brushSize*

#### Properties panel: typed and dragged values are both broken

Two defects sit on the app's most-used non-canvas surface and share a file set. Typing is broken: `ScalarSliderControl` commits `Number(event.currentTarget.value)` per keystroke, and any intermediate string that is not a valid HTML float reads back as "" — so typing "1.5" goes 1, then 0, then 5, and no adjustment parameter in the whole registry accepts a typed decimal. Dragging is worse: `LayerStyleSliderControl` passes a literal `noop` as both begin and commit and fires `runDocumentCommand` with no coalesceKey, so a single Drop Shadow angle drag can push 360 entries into a 120-deep stack and evict the user's entire real edit history. Both are flat correctness bugs, both are M, and they should share one worktree because they overlap on ParamControl/PropertiesPanel.

Members: *Give adjustment parameter number fields the DraftNumberInput contract* · *Give layer-style sliders the one-drag-one-undo transaction the effect stack already has*

#### Accessibility contracts the code already advertises

Each of these closes a promise the repo has already made in markup, in docs, or in a shipped sibling. The Layers list declares `role="treegrid"` with `aria-level`/`aria-expanded` and then handles exactly three keys. The History timeline is 121 consecutive tab stops with no roving index and no key handler, each stop firing a full-canvas preview — in a repo that shipped roving tabIndex for DocumentTabStrip and LayersPanel and documented it as a house rule. Curves can only gain a control point by double-click, so a keyboard-only user can apply Curves and never produce anything but the identity line. And `docs/manual/accessibility.md:545` names the missing contrast override outright. These are cheap because the patterns and the proof harnesses already exist in-tree.

Members: *Add a keyboard route to create a Curves control point* · *Finish the Layers treegrid keyboard contract: Left/Right, Home/End* · *Give the history timeline one roving tab stop with arrow-key navigation* · *Add a contrast preference composed with light/dark*

#### Surfaces that state falsehoods or dead-end

Four shipped readouts assert things the code contradicts, and the user can act on every one. The status bar says `Target: Pixels` while Quick Mask routes strokes to the selection mask. A palette chip labelled `Window 3` means "3 survived the global top 60", and clicking it hides Window commands that matched. The History recipe recorder opens preset to the full undo stack, so any session containing one brush stroke opens with Save disabled and no path forward — while already holding the blocker indices that would fix it. And the export dialog measures one queued row of eight while collapsing the writers' structured fidelity warnings into a bare count. All four fixes reuse data the code already computes and discards.

Members: *Make the status bar tell the truth about where the brush paints in Quick Mask* · *Rank the full match set before the palette's 60-row cap* · *Open the History recipe recorder on a range that can actually be saved* · *One export-queue spec: shared readback, per-row measurement, real warnings*

#### Data the user can lose, and knowledge they cannot reach

The highest-consequence bug in the whole survey is not a rendering defect: the crash-recovery dialog wires `onOpenChange` so that Escape, an outside click, or the X permanently deletes every crash checkpoint — the one class of data in this app with no other copy — and `Dialog.tsx` defaults `dismissable = true`. In the same family, the quota tooltip literally advises a user whose storage is full to "clear site data", which deletes their entire Projects library. Paired with that is the inverse problem: 25 chapters and 15,649 lines of task-shaped manual that a running user can never open, because docs/ is not copied into the build and Help offers only shortcuts and About. One theme is about not destroying what the user has; the other is about them being able to find out how anything works.

Members: *Stop the two places the app instructs users to destroy their own data* · *Ship the 25-chapter manual in-app behind Help ▸ User Manual*

### The ranking

| # | Proposal | Lane | Effort | Impact |
| --- | --- | --- | --- | --- |
| 1 | Normalize pointer pressure per device so a mouse paints the full brush size | Paint tool feel + Narrow viewport/stylus (merged — two independent lanes found this) | S | high |
| 2 | Give adjustment parameter number fields the DraftNumberInput contract | Adjustments & Properties panel UX | M | high |
| 3 | Give layer-style sliders the one-drag-one-undo transaction the effect stack already has | Adjustments & Properties panel UX | M | high |
| 4 | Stop the two places the app instructs users to destroy their own data | Errors, recovery, autosave and storage limits (merged with the storage-quota tooltip) | M | high |
| 5 | Fix the wheel-zoom pipeline: non-passive listener plus deltaMode normalization | Canvas viewport & navigation | M | high |
| 6 | Add a keyboard route to create a Curves control point | Accessibility beyond the existing audit | S | high |
| 7 | Finish the Layers treegrid keyboard contract: Left/Right, Home/End | Layers panel interaction model | M | high |
| 8 | Give the history timeline one roving tab stop with arrow-key navigation | History, undo and time-travel UX | M | medium |
| 9 | Ship the 25-chapter manual in-app behind Help ▸ User Manual | First-run, empty states and learning | L | high |
| 10 | Show which guide caught the layer instead of discarding the snap match | Canvas viewport & navigation | M | medium |
| 11 | Rank the full match set before the palette's 60-row cap | Command palette, menus and shortcuts | M | medium |
| 12 | Make the status bar tell the truth about where the brush paints in Quick Mask | Selection tooling feedback & refinement | S | medium |
| 13 | Open the History recipe recorder on a range that can actually be saved | History, undo and time-travel UX | S | medium |
| 14 | One export-queue spec: shared readback, per-row measurement, real warnings | Save, export and format fidelity flows (three proposals merged — same file, same state) | L | medium |
| 15 | Add a contrast preference composed with light/dark | Design tokens, theming, density and motion | M | medium |
| 16 | Route bracket keys through a per-tool size channel instead of always writing brushSize | Toolbar & tool options ergonomics | S | medium |


#### 1. Normalize pointer pressure per device so a mouse paints the full brush size

*Paint tool feel + Narrow viewport/stylus (merged — two independent lanes found this) · effort S · impact high*

I confirmed 11 live sites of `event.pressure || 1` in useCanvasInteraction.ts. Per the Pointer Events spec a mouse reports pressure 0.5 with buttons down, never 0, so the fallback never fires — `stampDab` then computes `radius = size * pressure * 0.5` and `flow = flow/100 * pressure`, meaning every mouse and every non-pressure touchscreen paints at half the configured diameter and half the configured flow while `brushCursorMetrics` draws the ring at full size and docs/manual/painting.md:207-210 promises the opposite. That is essentially 100% of real users, on the core tool of a photo editor, silently, and no gate catches it: Playwright's CDP mouse input defaults force to 0, so the canaries never reach the broken branch.

**First commit:** Add `src/lib/pointerPressure.ts` returning 1 for pointerType 'mouse' and for 'touch' at the 0.5/0 sentinel, raw clamped for 'pen', unit-test it, and route all 11 BrushSample constructions through it — explicitly deferring the brushPressureDynamics tool option to a follow-up.

**Files:** `src/ui/canvas/hooks/useCanvasInteraction.ts`, `src/tools/paint/brush.ts`, `src/tools/paint/smudge.ts`, `src/lib/brushCursor.ts`, `docs/manual/painting.md`

#### 2. Give adjustment parameter number fields the DraftNumberInput contract

*Adjustments & Properties panel UX · effort M · impact high*

Verified at ParamControl.tsx:140: the number box calls `onSet(clampFinite(Number(event.currentTarget.value), ...))` on every keystroke, straight into runDocumentCommand. A type=number input reports "" for any intermediate non-float string, so typing "1.5" from 0 goes 1 → 0 (the field visibly snaps back) → 5. No adjustment parameter in the entire registry accepts a typed decimal, and every keystroke mints its own undo entry. The primitive that fixes it (DraftNumberInput, 'a single store call — and therefore a single undo entry') already exists and is already used one file over.

**First commit:** Swap ScalarSliderControl's NumberInput for DraftNumberInput committing through onCommit with clampFinite, and move the `onPointerDown={begin}` off the wrapping grid div onto the Slider only so tabbing away cannot strand an uncommitted effectDraft.

**Files:** `src/ui/panels/properties/ParamControl.tsx`, `src/ui/panels/properties/ToneWidgets.tsx`, `src/ui/panels/properties/BlendIfWidget.tsx`, `src/ui/primitives/DraftNumberInput.tsx`, `src/ui/panels/PropertiesPanel.tsx`

#### 3. Give layer-style sliders the one-drag-one-undo transaction the effect stack already has

*Adjustments & Properties panel UX · effort M · impact high*

Verified at PropertiesPanel.tsx:3431-3468: `const noop = () => {}` is passed as both begin and commit to ScrubValue, and Slider gets `onChange={onSet}` with no onCommit. onSet routes to runDocumentCommand('Change layer style') with no coalesceKey, and planPushCommand only merges on an explicit key — so one pointer-move frame is one undo entry. A Drop Shadow angle drag (360 steps) blows straight through createHistoryState's maxDepth of 120 and evicts the user's real edit history. docs/manual/adjustments.md documents the exact opposite contract for the effect stack, so this is a self-contradicting shipped promise, not a missing feature.

**First commit:** Add a DocumentMutationOptions argument to setLayerStyleParam (editorStore.ts:843 signature, :4259 impl) and drive it from a gesture ref exactly as BlendIfWidget.tsx:143-176 does, invalidating the retained undoDocument on active-layer change since the target resolves via activeLayerOf.

**Files:** `src/ui/panels/PropertiesPanel.tsx`, `src/state/editorStore.ts`, `src/state/history.ts`, `src/ui/panels/properties/BlendIfWidget.tsx`

#### 4. Stop the two places the app instructs users to destroy their own data

*Errors, recovery, autosave and storage limits (merged with the storage-quota tooltip) · effort M · impact high*

Verified at CanvasView.tsx:7446-7452: the 'Restore previous tabs?' Dialog's onOpenChange runs `discardRecoverySessions()` on ANY dismissal, and Dialog.tsx defaults dismissable=true — so Escape, an outside click, or the header X permanently deletes every crash checkpoint, with no confirmation and no undo, on the only data in this app with no second copy. The same instinct appears in autosaveStatus.ts:196-200, whose quota tooltip tells a user with full storage to 'clear site data', which erases the entire local Projects library. Both are one-string-and-one-branch fixes to advice that is actively harmful.

**First commit:** Decouple dismissal from destruction — make onOpenChange(false) call setRecoverySessions([]) and return without touching clearRecoverySession — which breaks zero e2e specs because all six drive the explicit Discard button; then rewrite the quota tooltip to point at the storage meter and .gimpshoproj export.

**Files:** `src/ui/canvas/CanvasView.tsx`, `src/lib/sessionRecovery.ts`, `src/lib/autosaveStatus.ts`, `src/ui/primitives/Dialog.tsx`, `docs/manual/documents-and-files.md`

#### 5. Fix the wheel-zoom pipeline: non-passive listener plus deltaMode normalization

*Canvas viewport & navigation · effort M · impact high*

Confirmed: onWheel is wired as a React synthetic handler at CanvasView.tsx:6916, and React 18 registers wheel passively on the root — so the preventDefault() at useCanvasInteraction.ts:5290 is a silent no-op and Ctrl+wheel or trackpad pinch zooms the whole browser page, wrecking the app chrome, while Chrome logs the passive-listener warning against a repo standard of zero console warnings. Separately `deltaMode` is never read, so a Chrome notch and a Firefox DOM_DELTA_LINE notch differ by ~31x: wheel zoom is effectively broken in Firefox. This is the single most-used navigation gesture and the bug is invisible to every gate the repo runs.

**First commit:** Add a pure `wheelZoomFactor({deltaY, deltaMode, ctrlKey})` to viewportZoom.ts calibrated to keep Chrome's current ~14%/notch as the reference, then attach wheel natively with {passive:false} through a ref-held trampoline attached once per canvasGeneration so the handler's closure over document/viewport/zoomAtPoint cannot go stale.

**Files:** `src/ui/canvas/hooks/useCanvasInteraction.ts`, `src/lib/viewportZoom.ts`, `src/ui/canvas/CanvasView.tsx`, `src/state/slices/viewportSlice.ts`

#### 6. Add a keyboard route to create a Curves control point

*Accessibility beyond the existing audit · effort S · impact high*

Verified: the only add-point path in ToneWidgets.tsx is the onDoubleClick at :223, and identityPoints() at :597 returns exactly two endpoints. A keyboard-only or switch user opening Curves can move two endpoints and nothing else — no S-curve, no shadow lift, ever — and no preset, command, or agent verb routes around it. Everything else in the widget is already keyboard-complete (arrow-move, Delete, numeric Input/Output fields), which makes this one missing gesture the whole block, and AGENTS.md:281 already binds 'every interactive control reachable by keyboard'. Small population, total block, S effort.

**First commit:** Add a visible `Add point` button beside the existing Reset channel / N points row at ToneWidgets.tsx:301-311 that inserts at the midpoint of the widest gap and selects it, emitting exactly one history entry via the committed `updatePoints(next, false)` form, with a test asserting one history step per insert.

**Files:** `src/ui/panels/properties/ToneWidgets.tsx`, `docs/manual/accessibility.md`

#### 7. Finish the Layers treegrid keyboard contract: Left/Right, Home/End

*Layers panel interaction model · effort M · impact high*

Verified at LayersPanel.tsx:1173: handleLayerKeyDown handles ArrowUp, ArrowDown and Cmd/Ctrl+Space — nothing else — while the list declares role="treegrid" with aria-multiselectable, aria-level and aria-expanded. The markup advertises a contract to assistive tech that the handler does not honor, and the repo already shipped the pattern for DocumentTabStrip (roving tabIndex + ArrowLeft/Right/Home/End). This compounds directly with rank 8: one keyboard idiom, copied twice, closes both panels.

**First commit:** Ship the pure half first — a `layerKeyboardTarget` module resolving ArrowRight (expand, else first child), ArrowLeft (collapse, else parent) and Home/End from visibleLayerIds plus LayerTreeRowIndex — and decide explicitly whether keyboard collapse is undoable, since toggleGroupCollapsed routes through runDocumentCommand and would push an entry plus an O(n) thumbnail rebuild per keypress.

**Files:** `src/ui/panels/LayersPanel.tsx`, `src/ui/panels/stackReorder.ts`, `src/ui/panels/layerTreeIndex.ts`, `src/lib/keymap.ts`, `docs/manual/accessibility.md`, `docs/manual/layers.md`

#### 8. Give the history timeline one roving tab stop with arrow-key navigation

*History, undo and time-travel UX · effort M · impact medium*

Confirmed: HistoryPanel.tsx has no onKeyDown anywhere and no list/listbox role on the timeline container — every row is an independently tabbable button. At the 120-command cap that is 121 consecutive tab stops, and because focus fires activate(), each one flashes a full-canvas preview overlay and schedules a thumbnail capture. It is simultaneously the only keyboard route to the IMP26 scrub preview, so the feature is technically reachable and practically hostile. The app documents this exact pattern as a house rule and has already implemented it three times.

**First commit:** Wrap the timeline in role="list" with a roving tabIndex initialised to the row that already carries aria-current="step" (HistoryPanel.tsx:902), reusing handleLayerKeyDown's shape, with preventDefault/stopPropagation and a test proving arrows do not leak to the Move tool's layer nudge.

**Files:** `src/ui/panels/HistoryPanel.tsx`, `src/ui/panels/LayersPanel.tsx`, `docs/manual/accessibility.md`, `docs/manual/history-and-undo.md`

#### 9. Ship the 25-chapter manual in-app behind Help ▸ User Manual

*First-run, empty states and learning · effort L · impact high*

Confirmed: no 'User Manual' item exists in MenuBar.tsx and no manual copy step exists in vite.config.ts. 15,649 lines of task-shaped learning material sit in docs/manual/ and are unreachable from a deployed build — Help offers only Keyboard Shortcuts and an About dialog that says nothing about using the app, and the manual's own README tells a new user to read four chapters they do not have. This is the single largest already-paid-for asset the product does not ship, and it is the prerequisite that makes the manual-screenshots proposal worth anything at all.

**First commit:** Add the build-time copy of docs/manual into public/manual as static assets (never JS chunks — 340 kB gzipped would blow ON_DEMAND_JS_GZIP_BUDGET_BYTES) and resolve the two blockers up front: the ~37 `../` links that escape docs/manual, and generating a machine-checked chapter index rather than parsing README prose.

**Files:** `src/ui/layout/MenuBar.tsx`, `vite.config.ts`, `scripts/check-docs.ts`, `scripts/check-bundle-budget.ts`, `public/sw.js`, `docs/manual/README.md`

#### 10. Show which guide caught the layer instead of discarding the snap match

*Canvas viewport & navigation · effort M · impact medium*

Verified at useCanvasInteraction.ts:4537-4550: the call reads `snapLayerOffsetToGuides(...).offset` and drops the `{horizontal, vertical}` LayerGuideSnapMatch values on the floor — they already name the exact guide, the snapped edge, and the pixel distance. So a layer jumps mid-drag with no indication why, which reads as a bug rather than a feature, and screen-reader users get nothing despite the canvas already carrying aria-live regions for guides. The data is computed one character from the call site and the overlay/aria plumbing both already exist. Cut the selection-bounds synthetic targets — Layer ▸ Align & Snap ▸ Snap to Selection already delivers that deterministically.

**First commit:** Hold the winning horizontal/vertical match in a ref during the move drag and paint the engaged guide in an accent colour with an edge tick from overlayPainters.tsx, announcing it once per engagement through the existing aria-live div.

**Files:** `src/lib/guides.ts`, `src/lib/guides.test.ts`, `src/ui/canvas/hooks/useCanvasInteraction.ts`, `src/ui/canvas/overlay/overlayPainters.tsx`, `docs/manual/canvas-and-view.md`

#### 11. Rank the full match set before the palette's 60-row cap

*Command palette, menus and shortcuts · effort M · impact medium*

Verified at CommandPalette.tsx:103: `rankPaletteCommands(commands, query, 60, ...)` truncates first, and the group chips, group-scoped list, insight strip and footer are all derived from the already-truncated array. With 352 menu commands alone, common queries blow past 60 constantly — so a chip reading `Window 3` actually means '3 survived the global top 60', and clicking it hides Window commands that matched perfectly. The footer then prints `60 results` with no truncation hint. This is the only palette defect where shipped UI states a falsehood the user can act on.

**First commit:** Add a sibling to rankPaletteCommands returning {matches, totalMatches} while leaving the existing signature and default untouched, compute the group breakdown over the full set, and re-slice to 60 only after any group filter is applied.

**Files:** `src/ui/layout/CommandPalette.tsx`, `src/lib/commandPalette.ts`, `src/lib/commandPalette.test.ts`, `docs/manual/shortcuts-and-command-palette.md`

#### 12. Make the status bar tell the truth about where the brush paints in Quick Mask

*Selection tooling feedback & refinement · effort S · impact medium*

Verified at statusBar.ts:204: `statusBarTargetMeta(layer, editingMask)` takes no quick-mask input, so with Quick Mask on — where brush/pencil/eraser write the selection mask and every other raster tool is refused — the Target field keeps reading 'Pixels' with tooltip 'Editing pixels for <layer>'. Marching ants are suppressed during quick mask, the refusal toast fires only once per session, and quickMaskActive survives a tab switch by design, so a user can return to a document with a red tint as the sole cue and a status bar actively contradicting it. Three small pure functions, and the tests that pin them already exist.

**First commit:** Thread quickMaskActive as a third input to statusBarTargetMeta so Target reads 'Quick Mask' with a tooltip naming the routing, keeping it inside the existing truncating statusBarFieldClass('target') slot given the documented overflow history.

**Files:** `src/lib/statusBar.ts`, `src/lib/statusBar.test.ts`, `src/ui/layout/StatusBar.tsx`, `src/lib/toolHints.ts`

#### 13. Open the History recipe recorder on a range that can actually be saved

*History, undo and time-travel UX · effort S · impact medium*

mintHistoryRecipeV1 returns null whenever blockers is non-empty, and the dialog presets its range to the entire undo stack — so any real session containing one brush stroke or crop opens with Save Recipe disabled and the message 'No recipe can be saved until every selected command has an exact reusable form.' The only recovery is hand-bisecting two selects of up to 120 options. The blocker indices needed to fix it are already computed and thrown away. A shipped feature that is effectively unreachable in normal use, fixed by one pure function and one changed default.

**First commit:** Compute the longest blocker-free contiguous window from the blocker index set and use it as the dialog's initial range at HistoryRecipeRecorderDialog.tsx:30-35, with fail-closed tests asserting recipe===null whenever blockers is non-empty and that the suggested window itself mints clean.

**Files:** `src/lib/automation/recipe/historyRecipeRecorder.ts`, `src/lib/automation/recipe/historyRecipeRecorder.test.ts`, `src/ui/panels/HistoryRecipeRecorderDialog.tsx`, `src/ui/panels/HistoryPanel.tsx`

#### 14. One export-queue spec: shared readback, per-row measurement, real warnings

*Save, export and format fidelity flows (three proposals merged — same file, same state) · effort L · impact medium*

Three separate lanes all rewrite ExportDialog.tsx's queue state, which under this repo's one-worktree-per-lane file-ownership rule guarantees a merge collision — so they must be one spec. Together they fix: N full-resolution GPU readbacks and N ~96 MB allocations for an N-size responsive set; a dialog that holds exactly one byteSize while queueing up to 8 rows, so nobody can see the 3x row's weight or the total payload; and writers that emit fully structured PhotoshopWarning/OpenRasterWarning arrays with codes, severities and layer names that useDocumentIO.ts:2284/:2346 collapse into a bare count.

**First commit:** Take the cheapest slice first: attach a 'Show details' ToastAction (already supported at CanvasActionsContext.tsx:143) to the existing export toast, opening a dialog that renders the writers' ACTUAL result.warnings grouped by severity with layer names — no predicted-warning duplication, no opensDialog flag change, no catalog-pin churn — and reuse the same dialog for the identical collapse on the two import paths.

**Files:** `src/ui/dialogs/ExportDialog.tsx`, `src/ui/canvas/hooks/useDocumentIO.ts`, `src/ui/canvas/CanvasView.tsx`, `src/ui/canvas/exportRegions.ts`, `src/ui/layout/MenuBar.tsx`, `src/lib/project/photoshop.ts`

#### 15. Add a contrast preference composed with light/dark

*Design tokens, theming, density and motion · effort M · impact medium*

`--border` is the app's workhorse boundary (1,281 usages across 141 files) at 1.34:1 against the panel, and `--bg-hover` sits at 1.22:1, so hover feedback is near-invisible. That is defensible as a default given `--border-control` exists at 3.90:1 for structural work — but there is no way to raise it: prefers-contrast appears nowhere in the tree, and docs/manual/accessibility.md:545 names the missing override as a known gap. This is the one theming proposal that is self-contained, lands on an existing proof harness (tokens.contrast.test.ts already parses tokens back out by selector), and does not require a 2,339-site codemod.

**First commit:** Extend AppearanceState with `contrast: 'system' | 'standard' | 'more'`, write root.dataset.contrast in applyAppearance beside root.dataset.theme, and add `:root[data-contrast='more']` blocks redefining only structural tokens to a stated >=3:1 (not 4.5:1) floor so panel dividers do not gain a form field's visual weight.

**Files:** `src/theme/tokens.css`, `src/lib/appearance.ts`, `src/theme/tokens.contrast.test.ts`, `src/ui/layout/MenuBar.tsx`, `docs/manual/accessibility.md`

#### 16. Route bracket keys through a per-tool size channel instead of always writing brushSize

*Toolbar & tool options ergonomics · effort S · impact medium*

Verified at keymap.ts:788-800: `[`/`]` unconditionally write brushSize, and Shift+brackets unconditionally write brushHardness, with no branch on the active tool. Liquify reads liquifySize and has no hardness falloff at all, so with Liquify selected the size keys mutate a value nothing on screen reads — the ring never moves, the slider never changes. The same keys edit paint state under Move, Text, Crop and Zoom. Small blast radius, cheap, and toolRegistry already declares the exact two families needed ('brush-cursor' documented as paint-dab plus Liquify; 'paint-dab' as the hardness-bearing set), so no registry widening is required.

**First commit:** Resolve the size channel with toolHasFamily(tool,'brush-cursor') plus the single liquify case brushCursor.ts:19 already spells, and hardness with toolHasFamily(tool,'paint-dab'), clamping per channel — Liquify 10..512, brush 1..256 to match its own slider, which today disagrees with keymap's 512.

**Files:** `src/lib/keymap.ts`, `src/lib/keymap.test.ts`, `src/model/toolRegistry.ts`, `src/lib/brushCursor.ts`, `src/lib/toolHints.ts`

## Track B — the agent subsystem

Fifteen lanes covered the run workspace, goal capture, transparency, trust, the repair loop, perception, providers, recipes, batch, Creative Studio, run history, MCP, test infrastructure, in-repo agent-authoring infrastructure, and observability. Two of these (trust/permissions and recipes) were lost to a transport error on the first pass and re-run separately; their results are folded in below.

**Headline:** Before building anything new, repair the four places where this agent's shipped code contradicts its own shipped promises — the history row nothing writes and one reader cannot read, the instruction that hides a perception channel the harness already sends, the copy that tells an OpenAI operator their data went to Google, and the intake badge that refuses goals the default planner executes.

### Themes

#### Repair the durable run record — it is the only memory this agent has

Every retrospective surface (History badge, Insights, Compare Runs, Replay, the receipt a user can hand to someone) reads one IndexedDB row, and that row is broken at three independent points: no production code writes the `outcome` field, one of the three readers forgot the optional-key list so Compare refuses every run that made a checkpointed edit, and no row is written at all for runs that die before their first journal entry — which is every rate-limit, timeout and first-turn failure. Shipping these together turns a set of documented-but-dead features into working ones and stops the repair loop labelling give-ups "Repaired". Nothing else in this survey unblocks as many already-built consumers per line of code.

Members: *Make the stored run row readable and complete* · *Persist a history row for every run that actually entered its loop* · *Stop calling a give-up "Repaired", and show attempt-over-attempt movement*

#### Stop the product asserting things that are not true

This repo is unusually fastidious about honest copy, and that is exactly why its remaining falsehoods are load-bearing: the system instruction tells the model effect parameters are absent while `effectParams` rides on every graph layer; an OpenAI BYO-key run tells the operator "anything already sent to Google cannot be taken back"; the goal badge talks people out of multi-clause goals that the default local planner actually plans; the Watch region advertises "the live account of each step" and is structurally handed one entry. Each is a shipped contradiction between two shipped modules, not a feature request, and each is cheap relative to its blast radius. Fix these before building any new surface that would inherit the same voice.

Members: *Correct the system instruction's "intentionally absent" sentence* · *Derive Agent Run status copy from the run's real provider* · *Make intake tell the truth about what the planner will actually do* · *Give the Watch region the live step log its own summary promises* · *Keep the finished run's own numbers on the run surface*

#### The human is the gate — show them what they are authorizing

Three separate surfaces ask a person to approve something while withholding the one fact that decides the answer: the MCP arrival card renders a command name and a countdown but not whether the payload is `editor.view.zoom-in` or `editor.edit.clear-history`; the BYO-key path reports a rejected API key as "the provider is temporarily unavailable" and lets Forget fail silently while flipping the armed indicator off; Creative Studio's verification record shows five words and no measured number even though the contrast ratio was computed and discarded. In each case the data already exists one function call away. Authority models are only as good as the evidence rendered at the moment of consent.

Members: *Show effect class and payload digest on the MCP arrival card* · *Make the BYO-key provider path fail legibly* · *Put the measured number in Creative Studio's verification record*

#### Finish the batch plumbing that was already built for a subset

`validateProjectAutomationPlan` takes an ordered target subset as its fourth argument, the plan fingerprint folds `documentRefIds`, and the ordering guard exists — the adaptive lane uses all of it and the recipe lane calls the same function with three arguments from two separate entry points, so running a recipe on 12 of 300 photos is impossible. The same lane cannot recover from a cancel: a 300-photo batch abandoned at target 50 must be re-run whole. This is finishing existing plumbing, which is why it stays M rather than becoming new architecture.

Members: *Give the recipe lane the target subset its own validator already accepts* · *Give an interrupted or cancelled batch a forward path*

#### Make the harness's own guarantees enforceable instead of hand-run

The BYO-key artifact whose CSP deliberately opens `connect-src` to api.openai.com has zero automated coverage; the shipped-bundle parity suite that the e2e playbook calls "a real gate, not a nicety" is explicitly not wired into CI; the provider-facing tool surface is a hand-authored 19-tool list checked against eleven string literals rather than against the 30-command manifest; and CLAUDE.md's worktree instruction directly contradicts AGENTS.md's dev-server rule, on a filesystem where the prescribed remedy does not work. These are the items that decide how fast the other five themes can be built and how confidently they can be merged. Also worth doing here, below the ranked cut: promoting the substring-based provider-traffic sentinels in the e2e suites to one origin ledger in `tests/e2e/helpers.ts`, and folding the docs/agents playbook index assert into the existing `scripts/check-docs.ts` rather than adding a new gate.

Members: *Put the agentic and shipped artifacts under CI* · *Compile-lock the provider tool surface to the command manifest* · *Resolve the worktree node_modules contradiction with a per-lane Vite cacheDir*

### The ranking

| # | Proposal | Lane | Effort | Impact |
| --- | --- | --- | --- | --- |
| 1 | Make the stored run row readable and complete | Run history, replay, compare and diff | M | high |
| 2 | Correct the system instruction's "intentionally absent" sentence | Agent perception of the canvas | S | high |
| 3 | Derive Agent Run status copy from the run's real provider | Provider transport, keys and degradation | M | high |
| 4 | Make intake tell the truth about what the planner will actually do | Goal composition and intent capture | L | high |
| 5 | Persist a history row for every run that actually entered its loop | Agent observability and failure forensics | M | high |
| 6 | Show effect class and payload digest on the MCP arrival card | External tool surface: MCP catalog and command ids | M | high |
| 7 | Give the recipe lane the target subset its own validator already accepts | Batch and multi-image orchestration | M | high |
| 8 | Give the Watch region the live step log its own summary promises | Agent Run workspace information architecture | M | high |
| 9 | Put the agentic and shipped artifacts under CI | Agent test and verification infrastructure | S | high |
| 10 | Make the BYO-key provider path fail legibly | Provider transport, keys and degradation | L | high |
| 11 | Stop calling a give-up "Repaired", and show attempt-over-attempt movement | Outcome evaluation and the repair loop | M | medium |
| 12 | Keep the finished run's own numbers on the run surface | Run transparency: plan, trace, cost | M | medium |
| 13 | Give an interrupted or cancelled batch a forward path | Batch and multi-image orchestration | L | medium |
| 14 | Compile-lock the provider tool surface to the command manifest | External tool surface: MCP catalog and command ids | M | medium |
| 15 | Put the measured number in Creative Studio's verification record | Creative Studio: candidates, council, evaluators | M | medium |
| 16 | Resolve the worktree node_modules contradiction with a per-lane Vite cacheDir | Agent-authoring infrastructure in this repo | S | medium |


#### 1. Make the stored run row readable and complete

*Run history, replay, compare and diff · effort M · impact high*

`decodeRun` at agentRunComparison.ts:658-670 reads the entry with seven required names and no `optional` list, while agentRunHistoryStore.ts:373 and agentRunInsights.ts:547 both carry `optional: ['rewind','outcome']` — so Compare Runs returns `not-comparable` for every run whose mutations were still the top of the undo stack, i.e. every run worth comparing. Meanwhile `agentOutcomeRecordV1` (agentOutcomeRecord.ts:138) has no production caller at all, so the outcome badge that docs/manual/agent-run.md:844 documents to users can never appear and the insights outcome read always returns zero. These must ship together and in this order: writing `outcome` widens the read defect from most rows to all rows.

**First commit:** Export one `AGENT_RUN_HISTORY_ENTRY_OPTIONAL_NAMES` constant from agentRunHistoryStore.ts, import it at agentRunComparison.ts:660 and agentRunInsights.ts:547, and add a parity test so a fourth reader is a compile error rather than a silent refusal.

**Files:** `src/lib/automation/agent/agentRunComparison.ts`, `src/lib/automation/agent/agentRunHistoryStore.ts`, `src/lib/automation/agent/agentRunInsights.ts`, `src/ui/automation/AgentRunWorkspace.tsx`, `src/lib/automation/agent/agentOutcomeRecord.ts`, `src/ui/automation/AgentRunHistoryPanel.tsx`

#### 2. Correct the system instruction's "intentionally absent" sentence

*Agent perception of the canvas · effort S · impact high*

agentProviderTurn.ts teaches "Names, local IDs, text content, paths, effect parameters, and per-layer pixels are intentionally absent", but IMP43 shipped `effectParams` on every documentGraph layer (agentDocumentGraph.ts:65, :344, :488), index-aligned with `effectTypes`. Because `add_adjustment` writes its node into `layer.effects`, this one sentence is blinding the model to the parameter values it just applied for the two most common mutation families — which is most of what a separate `appliedChange` wire field was being proposed to buy, at S effort with no new protocol surface. It is the cheapest high-value change in the entire survey.

**First commit:** Rewrite the absent-fields line to name `effectParams` (index-aligned, spec units, observation-only) and the shipped `transform` block, then extend the declared-equals-taught contract test at agentProviderTurn.test.ts:311 to fail when a wire key of `AgentDocumentGraphLayerV1` is missing from the teaching or is named as absent.

**Files:** `src/lib/automation/agent/agentProviderTurn.ts`, `src/lib/automation/agent/agentDocumentGraph.ts`, `src/lib/automation/agent/agentProviderTurn.test.ts`, `docs/AUTOMATION.md`

#### 3. Derive Agent Run status copy from the run's real provider

*Provider transport, keys and degradation · effort M · impact high*

copy.ts hard-codes "Gemini"/"Google" in roughly twenty operator-facing strings a BYO-key `openai-browser` run reaches, and two of them are factually false about where the operator's data went: line 178 and the `needs-user-input` branch at :535 both assert "Anything already sent to Google cannot be taken back" while bytes went to api.openai.com. Line 144 additionally tells an operator with no companion to "Check the companion connection". This is the identical defect class the FA1 review caught on the consent card, whose fix landed in .tsx sentences only.

**First commit:** Add an `openai-browser` override table beside the existing `LOCAL_PLANNER_STATUS_COPY` (copy.ts:493-516) covering only the recipient-falsehood tier — copy.ts:178 and the :535 branch — and widen providerRecipientCopy.test.ts's offender scan past `.tsx` in the same commit.

**Files:** `src/ui/automation/runWorkspace/copy.ts`, `src/ui/automation/runWorkspace/providerRecipientCopy.test.ts`, `src/ui/automation/runWorkspace/AgentRunStatusPanel.tsx`, `src/ui/automation/runWorkspace/RunReceiptTail.tsx`, `src/ui/automation/AgentRunWorkspace.tsx`

#### 4. Make intake tell the truth about what the planner will actually do

*Goal composition and intent capture · effort L · impact high*

`inspectAgentGoalPreflightV1` stops at the whole-goal matcher, but `planLocalTurn` (agentLocalPlanner.ts:917-953) synthesizes and then partitions — so "make it warm and sharpen it" is badged "nothing would be proposed" while ADR 0027 turns it into one ordered reviewable plan, on the default run source of a keyless build. The same surface points at fifteen starters instead of rendering the three ranked ones it already computed, and `maxLength={2000}` silently truncates a pasted brief under a notice that says "Nothing you typed was changed". This is the flagship multi-clause goal shape the whole Outcome Editor program was built to serve, and the badge is talking people out of it.

**First commit:** Render `preflight.suggestedStarters` as chips at GoalComposer.tsx:408-412 (independent, ~20 lines), then extend the `local-planner` preflight branch through `synthesizeAgentLocalPlannerGoalV1`/`partitionAgentLocalPlannerGoalClausesV1` with two new reasons both mapped to the existing `likely-supported` admissibility so commandPaletteAgentOffer.ts:65 is not silently narrowed.

**Files:** `src/lib/automation/agent/agentGoalPreflight.ts`, `src/lib/automation/agent/agentLocalPlannerLexicon.ts`, `src/ui/automation/runWorkspace/GoalComposer.tsx`, `src/ui/automation/runWorkspace/PlanReviewCard.tsx`, `src/lib/automation/agent/agentGoalPreflight.test.ts`

#### 5. Persist a history row for every run that actually entered its loop

*Agent observability and failure forensics · effort M · impact high*

AgentRunWorkspace.tsx:6874-6878 refuses to append a row when the journal and inspections are both empty, and journal entries are appended per executed action — so every run that dies on its first provider turn (rate-limited, timeout, companion-unavailable, invalid response) leaves no history row, no Insights sample, no Replay film and, via the same predicate at :5586, no downloadable receipt. That is a modal failure, not an exotic one, and it is precisely the population a maintainer or user most needs evidence for. The junk-guard intent must be preserved with a predicate pre-run UI activity cannot fake.

**First commit:** Replace the journal-evidence gate with "a controller was created for this `historyPersistRef.current.runKey` and the run reached a terminal stage" — not "any timeline entry", since `addTimeline` fires from the preview-preparation path (:1866, :1873, :1885) before a run exists.

**Files:** `src/ui/automation/AgentRunWorkspace.tsx`, `src/lib/automation/agent/agentRunHistoryStore.ts`, `src/ui/automation/runWorkspace/RunReceiptTail.tsx`, `src/lib/automation/agent/agentRunInsights.ts`, `src/lib/automation/agent/agentRunReplay.ts`

#### 6. Show effect class and payload digest on the MCP arrival card

*External tool surface: MCP catalog and command ids · effort M · impact high*

The entire MCP safety model is "a person loads and runs it in the tab", yet `McpInboxArrivalViewV1` (mcpInboxProtocol.ts:332-337) carries only `{command, commandJson, expiresInLabel, id}` — so an arrival reading `run-editor-command` gives no clue whether it targets `editor.view.zoom-in` or `editor.edit.clear-history`, and `confirmed: true` is agent-supplied with no UI confirm on the panel path. The read-only/mutating classification is already computed and shipped to the external agent in mcp-tool-catalog.json and never shown to the human deciding. Load also overwrites hand-authored textarea content with no confirm and no restore.

**First commit:** Widen `McpInboxArrivalViewV1` with `effect` and a one-line `payloadDigest`, resolving `run-editor-command`/`preview-editor-command` ids against `PINNED_EDITOR_COMMANDS` inside mcpInboxProtocol.ts (never imported back into mcpToolCatalog.ts, whose narrow module graph the companion depends on).

**Files:** `src/lib/automation/agent/mcpInboxProtocol.ts`, `src/ui/panels/AutomationPanel.tsx`, `src/lib/automation/agent/mcpToolCatalog.ts`, `src/lib/automation/recipe/editorCommandCatalogPin.ts`, `src/ui/panels/AutomationPanel.mcpInbox.test.tsx`

#### 7. Give the recipe lane the target subset its own validator already accepts

*Batch and multi-image orchestration · effort M · impact high*

ProjectAutomationWorkspace.tsx:341 and AutomationPanel.tsx:831 both call `validateProjectAutomationPlan(project, recipe, variables)` with three arguments, so the recipe lane — the one the manual sends people to — always queues every document in the project, including ones it already knows are unavailable. The fourth argument, the ordering guard at projectAutomationModel.ts:493-500, the fingerprint fold and the `adaptiveOrderedTargetSubset` helper all exist and the adaptive lane uses them. Running a recipe on 12 of 300 photos is currently impossible for no architectural reason.

**First commit:** Lift `adaptiveOrderedTargetSubset` out of AdaptiveBatchWorkspace.tsx into projectAutomationModel.ts so the order invariant and 1,000 cap have one definition, then add checkboxes to the Sources list and pass the ordered subset as the fourth argument at ProjectAutomationWorkspace.tsx:341.

**Files:** `src/ui/automation/ProjectAutomationWorkspace.tsx`, `src/ui/automation/projectAutomationModel.ts`, `src/ui/panels/AutomationPanel.tsx`, `src/ui/automation/AdaptiveBatchWorkspace.tsx`, `docs/manual/automation-recipes.md`

#### 8. Give the Watch region the live step log its own summary promises

*Agent Run workspace information architecture · effort M · impact high*

AgentRunStreamRegion.tsx:156 advertises "Progress, the exact preview, and the live account of each step" but is handed only `latestTimeline: TimelineEntry | null` and uses it for a colour decision; the only per-step account is portaled into the Ledger drawer, closed by default. PLAN.md:7697 records the symptom from the other side — six e2e specs were patched by opening the drawer around their ledger assertions — so this lane should delete that workaround, not merely re-check it. Render it inside AgentRunStatusPanel, which already owns the failed/rejected precedence rule, so one component keeps the colour authority.

**First commit:** Pass `timeline` (not `latestTimeline`) through AgentRunStreamRegion into AgentRunStatusPanel and render the last five entries of the current run through the same `receiptHeading`/`statusMessage` renderers RunReceiptTail uses.

**Files:** `src/ui/automation/runWorkspace/AgentRunStreamRegion.tsx`, `src/ui/automation/runWorkspace/AgentRunStatusPanel.tsx`, `src/ui/automation/runWorkspace/RunReceiptTail.tsx`, `src/ui/automation/runWorkspace/copy.ts`, `src/ui/automation/AgentRunWorkspace.tsx`, `src/ui/automation/AgentRunWorkspace.regions.test.ts`, `docs/manual/agent-run.md`

#### 9. Put the agentic and shipped artifacts under CI

*Agent test and verification infrastructure · effort S · impact high*

CI runs `test:e2e` and `test:e2e:agent-run` and nothing else browser-side, so the artifact whose CSP deliberately opens `connect-src` to api.openai.com and generativelanguage.googleapis.com has zero regression coverage, and the shipped-bundle parity suite the e2e playbook calls "a real gate, not a nicety" is run by hand in a repo where seven lanes merge in parallel. Separately, playwright.agentic.config.ts:44 carries the exact POSIX `VAR=x npm run build` prefix that the other two configs carry loud comments about having removed for cmd.exe — so the agentic suite cannot start on the owner's Windows machine. Sequence this after the Agent Run browser suite that is already red on main, or the new job gets force-merged past.

**First commit:** Convert playwright.agentic.config.ts:44's env prefix to Playwright's shell-agnostic `env: {}` block and add `agentic:build:win`, then add one CI job running `test:e2e:agent-run:agentic` and `test:e2e:agent-run:shipped` and nothing else (each config builds its own artifact in `webServer`).

**Files:** `.github/workflows/ci.yml`, `playwright.agentic.config.ts`, `playwright.shipped-agent-run.config.ts`, `package.json`, `docs/agents/e2e-discipline.md`

#### 10. Make the BYO-key provider path fail legibly

*Provider transport, keys and degradation · effort L · impact high*

Three defects share one arm: `runAgentBrowserProviderTurnV1` enforces no client deadline although agentCompanion.ts:44 and hostedAgentTransport.ts:45 both use 45 s, so a stalled api.openai.com connection hangs the run at `requesting` with the one-use grant already spent; `failureCodeForStatus` (agentBrowserProviderTurn.ts:186-199) folds 401/403/404/5xx/offline into one code that renders as "wait a moment", making a rejected key indistinguishable from an outage; and the Forget handler at AgentRunIntakeRegion.tsx:370-379 discards `forgetProviderKey`'s deliberate boolean while still flipping the armed indicator off, so a kill path that failed looks like it succeeded. Derive the diagnosis from `probe.status` integers and `probe.transportFailed` only — never a body, never `navigator.onLine`.

**First commit:** Read `forgetProviderKey`'s return value at AgentRunIntakeRegion.tsx:370-379, stop setting `setBrowserProviderArmed(false)` on `false`, and say the key may still be stored while pointing at `clearProviderKeys` (providerKeyStore.ts:182).

**Files:** `src/lib/automation/provider/agentBrowserProviderTurn.ts`, `src/ui/automation/runWorkspace/browserProviderTransport.ts`, `src/lib/library/providerKeyStore.ts`, `src/ui/automation/runWorkspace/AgentRunIntakeRegion.tsx`, `src/ui/automation/runWorkspace/copy.ts`, `src/ui/automation/runWorkspace/AgentBrowserProviderControl.tsx`

#### 11. Stop calling a give-up "Repaired", and show attempt-over-attempt movement

*Outcome evaluation and the repair loop · effort M · impact medium*

AgentRunHistoryPanel.tsx:686-694 renders a "Repaired · N reverted attempts" badge on `attemptsReverted > 0` alone, so a run that burned three attempts and terminated `retry-budget-exhausted` with a still-failing edit is labelled Repaired next to a verdict badge saying the opposite. Separately, `AgentRepairOfferCard` says "Attempt 2 of 3" and lists the current shortfall but never the prior one, so the person clicking Undo & Try Again has zero evidence anything is improving — the ledger cannot supply it because `TargetState` stores one summed scalar. Both halves are in-contract; do not widen `AgentOutcomeRecordV1`, whose whole point is that every stored claim is re-derivable, and prefer holding the terminal repair code in a ref over `statusCode` at the persist effect.

**First commit:** Gate the success badge on an actual `repaired` terminal and render `attemptsReverted > 0` alone as a neutral "N reverted attempts", updating AgentRunHistoryPanel.test.tsx:482.

**Files:** `src/ui/automation/AgentRunHistoryPanel.tsx`, `src/lib/automation/agent/agentRepairLedger.ts`, `src/lib/automation/agent/agentRepairLoop.ts`, `src/ui/automation/runWorkspace/AgentRepairOfferCard.tsx`, `src/ui/automation/AgentRunWorkspace.tsx`

#### 12. Keep the finished run's own numbers on the run surface

*Run transparency: plan, trace, cost · effort M · impact medium*

`budgetMeterVisible` (AgentRunWorkspace.tsx:5604) is false at every terminal stage, so the HUD and elapsed meter vanish the instant a run ends — yet selecting that same run in AgentRunHistoryPanel.tsx:771-809 renders a six-cell LedgerFacts grid. "How much did that run cost me" therefore requires re-finding the run in history. Approving a plan is worse: it unmounts PlanReviewCard and moves the live plan into a ref whose cursor never triggers a render, so nothing says which of six approved steps is running. Both are pure presentation moves over data already at the call site, which is why one lane can carry them plus the in-flight `provider.inFlightMs` readout that agentRunBurndown.ts:349-366 already computes and no UI reads.

**First commit:** Extract the six LedgerFact cells at AgentRunHistoryPanel.tsx:771-809 into one shared `RunMeasuresGrid` in runLedgerPresentation.tsx and mount it in RunReceiptTail behind the existing `receipt && hasReceipt` gate, then audit by mutation that the history panel's assertions still bind.

**Files:** `src/ui/automation/runWorkspace/RunReceiptTail.tsx`, `src/ui/automation/runWorkspace/runLedgerPresentation.tsx`, `src/ui/automation/AgentRunHistoryPanel.tsx`, `src/ui/automation/runWorkspace/AgentRunStreamRegion.tsx`, `src/ui/automation/runWorkspace/AgentRunStatusPanel.tsx`, `src/ui/automation/AgentRunWorkspace.tsx`

#### 13. Give an interrupted or cancelled batch a forward path

*Batch and multi-image orchestration · effort L · impact medium*

`resume` is unreachable for cancelled records entirely (database.ts:1552) and refused for interrupted ones (:1557), and that fail-closed stance is right — but the only alternative is re-opening ProjectAutomationWorkspace, which queues all 300 documents again and re-downloads the 50 already exported. Meanwhile the running row shows "Working on target 7" with no photo name although `plan.attachments` and `batchSummary.activeOrdinal` are both local metadata the CSV path already proves safe to index. The seed must be inert data that a fresh plan review re-validates, never a resume token.

**First commit:** Name the active target by indexing `plan.attachments` with `batchSummary.activeOrdinal` at AutomationJobsDialog.tsx:1002-1005 — one line, no new read — then build the "Plan Remaining Targets" seed on top of idea 7's subset prop.

**Files:** `src/ui/automation/AutomationJobsDialog.tsx`, `src/ui/automation/ProjectAutomationWorkspace.tsx`, `src/ui/automation/projectAutomationModel.ts`, `src/lib/automation/project/jobs/database.ts`, `src/ui/automation/automationJobTargetResults.ts`

#### 14. Compile-lock the provider tool surface to the command manifest

*External tool surface: MCP catalog and command ids · effort M · impact medium*

The MCP catalog emits all 30 visible-fallback manifest commands mechanically, but the provider-facing surface is a hand-authored 19-tool list whose validator checks eleven tool names by string literal and never against the manifest — so ten commands including `list-recipes` and `run-recipe-by-id` are reachable over MCP and unreachable from any provider-driven agent, with nothing failing. The gap is invisible because nothing compares the two surfaces. Ship the lock and let the table it produces be the argument for each row, one ADR at a time; do not bundle an id-accepting `apply_recipe`, which structurally defeats the literal-payload scan at toolCalls.ts:188-211.

**First commit:** Promote the optional `toolName` on `AutomationAgentCapability` to a required discriminated field (`{tool} | {excluded: …}`) and enforce it inside `automationCapabilityManifestErrors` (validation.ts:284-350), deleting the eleven literal `tools.some(...)` checks.

**Files:** `src/lib/automation/recipe/agentCapabilities.ts`, `src/lib/automation/recipe/validation.ts`, `src/lib/automation/recipe/llmToolManifest.ts`, `src/lib/automation/recipe/toolCalls.ts`, `docs/generated/gimpshop-automation-tools.json`

#### 15. Put the measured number in Creative Studio's verification record

*Creative Studio: candidates, council, evaluators · effort M · impact medium*

The authority model rests on the person seeing the exact preview and its verification record before approving, but `EvidenceDetails` renders each QA class as a label plus one of "Passed / Warning / Needs Manual Review" because `StudioEvidenceQaClassV1` (evidence.ts:24-25) has no numeric field — while creativeStudioCanvasArtifactHost.ts:287 computes `worstRatioBp` against a 450 bp target and discards it. Agent Run's own decision surface already prints `metric · comparator · observedBp bp`. This is the only Creative Studio item that improves a surface a real user reaches today without wiring an inert module or moving a digest.

**First commit:** Add `observedBp`/`targetLoBp`/`targetHiBp`/`unit` to `StudioEvidenceQaClassV1` and to its exact-shape parser at evidence.ts:127 in one atomic commit with every fixture and pinned pack digest, keeping `complete: false` classes rendering as "not measured" with no number.

**Files:** `src/lib/automation/studio/evidence.ts`, `src/ui/creativeStudio/CreativeStudioRoot.tsx`, `src/ui/canvas/creativeStudioCanvasArtifactHost.ts`, `src/lib/automation/studio/evaluators/evaluatorPort.ts`

#### 16. Resolve the worktree node_modules contradiction with a per-lane Vite cacheDir

*Agent-authoring infrastructure in this repo · effort S · impact medium*

CLAUDE.md tells the orchestrator to symlink `node_modules` into each lane worktree; AGENTS.md and docs/agents/e2e-discipline.md forbid exactly that whenever a worktree runs a dev server, and every Playwright `webServer` in this repo runs `npm run dev` — so the normal lane walks into a documented boot failure while obeying the file Claude reads first. AGENTS.md's remedy (`cp -Rc`, APFS copy-on-write) does nothing on the ext4 container these sessions run on. `vite.config.ts` sets no `cacheDir`, so the shared `node_modules/.vite/deps` that causes the second-React-instance failure is the default — one line fixes the root cause and makes both documents agree without anyone copying gigabytes.

**First commit:** Set `cacheDir: process.env.VITE_CACHE_DIR ?? 'node_modules/.vite'` in vite.config.ts, verify two concurrent worktree dev servers boot cleanly with distinct values, and only then rewrite the three doc paragraphs to say "symlink node_modules, set VITE_CACHE_DIR per worktree".

**Files:** `vite.config.ts`, `CLAUDE.md`, `AGENTS.md`, `docs/agents/e2e-discipline.md`, `playwright.config.ts`

## The adversarial pass on the rankings

A completeness critic was given both rankings and asked what they miss, which entry is most
likely wrong, what only shows up when both are read together, and which three to ship. Its
report, verbatim:

### 1. Areas the 30 lanes missed

**a. Text and typography.** No lane owned `src/ui/canvas/InlineTextEditor.tsx`, `src/ui/dialogs/TextLayerDialog.tsx`, `src/ui/panels/FontBrowser.tsx`, `PropertiesPanel.textQuickActions`, or the rich-text-run model (`src/model/Layer.ts:345-390`, `.codex/cs3a-rich-text-runs.md`) — a whole shipped subsystem, zero proposals. Best idea: `Layer.ts:983-989` says text and vector layers "stay `type: 'raster'`" with a detachable sidecar, and nothing warns before a destructive op detaches it — a "this will rasterize live text/shape" confirm on the paths that clear `layer.text`/`layer.vector`.

**b. Colour and tone inspection surfaces.** `ScopesPanel.tsx` (157 lines), `ChannelsPanel.tsx` (118), `ColorPanel.tsx` (1,677), `NavigatorPanel.tsx` — none had a lane; "Adjustments & Properties" covered the write side only. Best idea: `ScopesPanel.tsx` offers waveform/parade/vectorscope and *no histogram*, samples at `SAMPLE_MAX_EDGE = 256`, is scoped to the whole composite (never the selection), and renders into a bare `<canvas>` with no numeric or aria readout — a diagnostic surface with no text alternative and no clipping numbers.

**c. The Projects library and its storage consequences.** `src/ui/hub/`, `src/ui/projects/`, `ProjectPanel.tsx` went unlaned. `browserModel.ts:102` is explicit that the rollup counts `ProjectRollup.metadataBytes`, "never the async on-device snapshot bytes" — so no surface can tell a user what is actually consuming their quota. That is the missing other half of UX rank 4: fixing the "clear site data" tooltip is worthless if the meter it points at can't attribute a single megabyte.

### 2. Most likely wrong

**Agent rank 9, "Put the agentic and shipped artifacts under CI" (effort S, impact high).** The premise checks out — `.github/workflows/ci.yml:112,115` runs exactly `test:e2e` and `test:e2e:agent-run` — but the sizing does not. Each of those configs builds its own artifact in `webServer`, so this adds two full production builds plus two browser suites to a job already running fifteen gates and a `npm run build` at :124. More decisively, its own rationale concedes it must be sequenced after the Agent Run browser suite that PLAN.md records as red on main — unscoped, unowned work. The real item is "fix the red suite," and that is not S. It is also the only ranked entry that ships nothing a user or a model can see. (Minor, in the same vein: UX rank 1's first step defers a `brushPressureDynamics` tool option that does not exist anywhere in `src/`.)

### 3. Strongest cross-cutting idea

**The agent cannot tell a live-text or live-shape layer from baked pixels, and nothing warns when it destroys one.** `AgentDocumentGraphLayerV1.type` (`agentDocumentGraph.ts:47`) is exactly `LayerType = 'raster' | 'group' | 'adjustment'` (`model/types.ts:64`), and `parseLayer` at :326 rejects anything else — while `Layer.ts:986` documents that text and vector layers deliberately stay `'raster'` with a sidecar. The UI knows the difference: `LayersPanel.tsx:162` renders a `Type` icon and :339-361 gate five quick actions on `layer.text`. The agent does not.

This is the same defect the two rankings each see one face of. The agent ranking's rank 2 says the system instruction blinds the model to a channel the harness already sends; this is the channel the harness *doesn't* send. The UX ranking's theme is irreversible data loss (rank 4) and shipped surfaces asserting falsehoods. Add one field — `contentKind: 'pixels' | 'text' | 'vector'` — and you get all three at once: no content crosses the wire (identical privacy posture to `effectTypes`), the model can accurately refuse "fix the headline typo" instead of hallucinating a raster edit, and `AgentDiffViewer` plus the consent card gain the one warning that matters: *this mutation detaches live text and it cannot be undone by re-running.*

### 4. Three to ship, in order

1. **UX rank 4** (recovery dialog + quota tooltip). Irreversible, uniquely-held data beats everything; verified at `CanvasView.tsx:7446-7452` — `onOpenChange(false)` calls `discardRecoverySessions` and `Dialog` defaults `dismissable = true`. No dependencies.
2. **UX rank 1** (`pointerPressure`). Confirmed at `brush.ts:255-259`: `sample.pressure || 1`, then `radius = size * pressure * 0.5`. Independent; ship in parallel if you have two lanes.
3. **Agent rank 2 extended with `contentKind`.** Real internal dependency: do rank 2's instruction fix *first*, because its widened contract test at `agentProviderTurn.test.ts:311` — every wire key must be taught — is the mechanism that forces `contentKind` to be documented rather than silently added. And agent rank 1 (the stored run row) must come *after*, not before: widening the graph changes `graphDigest`, so you do not want to start persisting comparison baselines against a wire shape you are about to change.

## Evidence spot-checks

The four load-bearing claims at the top of each ranking were re-verified by hand after the sweep, on
the working tree, rather than trusted from an agent's report.

| Claim | Check | Result |
| --- | --- | --- |
| UX 1 — `event.pressure \|\| 1` never fires for a mouse | `grep -rn 'pressure \|\| 1' src/` | 11 sites in `src/ui/canvas/hooks/useCanvasInteraction.ts` (1429, 1490, 1763, 1797, 2061, 2089, 2123, 2307, 2344, 2424, 2450) plus `tools/paint/brush.ts:255` and `tools/paint/smudge.ts:88`. Confirmed. |
| UX 1 — halved radius and flow | `src/tools/paint/brush.ts:255-259` | `pressure = min(1, max(0.05, sample.pressure \|\| 1))`, `radius = max(0.5, options.size * pressure * 0.5)`, `flow = min(1, max(0, options.flow / 100)) * pressure`. Confirmed — a mouse reporting 0.5 paints half size at half flow. |
| UX 4 — dismissing the recovery dialog destroys the checkpoints | `src/ui/canvas/CanvasView.tsx:7446-7455` | `onOpenChange={(next) => { if (!next) { discardRecoverySessions(); } }}` with a bare `open` prop, and `src/ui/primitives/Dialog.tsx:51` defaults `dismissable = true`. Confirmed — Escape, outside click and the header X all delete every crash checkpoint. |
| Agent 1 — Compare Runs refuses rows the other readers accept | `src/lib/automation/agent/agentRunComparison.ts:658-670` | `decodeRun` reads the entry with seven `required` names and **no** `optional` list, while `agentRunHistoryStore.ts:373` and `agentRunInsights.ts:547` both carry `optional: ['rewind', 'outcome']`. The same file already carries two comments describing this exact landmine biting twice before (`unservedClauses` at :689, the ADR 0026 counts at :703). Confirmed. |
| Agent 2 — the instruction hides a shipped channel | `agentProviderTurn.ts:125` vs `agentDocumentGraph.ts:65` | The instruction reads *"Names, local IDs, text content, paths, effect parameters, and per-layer pixels are intentionally absent."* while `effectParams` is an ADR 0031 wire key on every graph layer (`:65`, populated at `:344`, admitted by the parser at `:439-456`). Confirmed. |
| Agent 1 — the outcome badge can never appear | `grep -rn 'agentOutcomeRecordV1' src/ --include=*.ts*` | One hit: its own definition at `agentOutcomeRecord.ts:138`. No production caller. Confirmed. |

### Track B addendum — the two recovered lanes

Trust/permissions and recipes/procedures were lost to a transport error on the first pass and
re-run afterwards, so they are not folded into the Track B ranking above. Their skeptic dropped
one proposal outright — the only outright drop in the whole sweep — which is worth recording as
evidence the verification pass had teeth.


#### Trust, permissions and blast radius

**ADR 0021's three widened allowlist classes never reached the trust dial** · M/medium · _revise_

ADR 0021 §2 (docs/adr/0021-plan-scoped-step-authority.md:66-80) widened `ADR_0010_NON_DESTRUCTIVE_CLASSES` from two to five members and states the widening "flows through both existing consumers — session allowlists and plan deferral". Only plan deferral got it. `AGENT_ALLOWLISTABLE_OPERATION_CLASSES_V1` (agentOperationAllowlist.ts:87) resolves to five classes and `agentRunPlan.ts:132` defers all five under an approved plan, but the dial renders grant rows from `grantableClasses = AGENT_ALLOWLISTABLE_OPERATION_CLASSES_V1.filter(c => ALLOWLIST_CLASS_COPY[c] !== undefined)` (AgentTrustDial.tsx:351-353), and `ALLOWLIST_CLASS_COPY` (line 98) is a `Partial<Record<…>>` holding exactly two entries — `non-destructive-effects` and `layer-properties`. `selection-algebra`, `layer-mask-authoring` and `text-creation` are therefore silently dropped: no row, no grant, no explanation. The operator-visible consequence is the exact ceiling ADR 0021 set out to remove — the canonical `manage_selection → manage_layer_mask → manage_effect` workflow still stops for an individual review at every selection and mask step unless the operator goes through plan mode, and nothing on the surface says why. The drop is silent because no test compares the copy map against the library list; the dial's own suite (AgentTrustDial.test.tsx, 14 cases) never names the three classes.

*Proposal.* Either (a) complete `ALLOWLIST_CLASS_COPY` with the three missing Covers/Does-not-cover entries, drawing the boundaries verbatim from the catalog descriptions at agentCapabilityCatalog.ts:118/122/129 (selection algebra explicitly excludes provider-drawn targets; mask authoring explicitly excludes apply/delete; text creation explicitly excludes editing existing text), or (b) if the hold-back was deliberate, make it explicit — render a fail-closed line naming how many library-allowlistable classes this build does not offer and why. Either way add the non-negotiable coverage test asserting `AGENT_ALLOWLISTABLE_OPERATION_CLASSES_V1.every(c => c in ALLOWLIST_CLASS_COPY)` (or, for (b), that every omission is in an explicit literal exclusion list), so the next ADR widening cannot vanish again. Update docs/manual/agent-run.md:387 ("Two classes can be allowlisted") and the PLAN.md IMP23 lane B entry to match whichever truth ships. No library change: the fail-closed catalog intersection, the two-click confirm, expiry, and `authorityGranted: false` are all untouched.

*Skeptic.* Impact is overstated as 'high', for a reason the proposal missed: PLAN.md:6767 records ADR 0021 Decision 4 (integration amendment) — 'the approved plan card is itself the re-timing consent — admission and step evaluation no longer read the dial'. The exact canonical manage_selection -> manage_layer_mask -> manage_effect workflow already runs click-free under an approved plan (PLAN.md:6784-6788, browser-proven at 4341c61), so the dial gap only bites non-plan runs. Second problem the proposal treats as mere doc churn: FOUR shipped copy sites assert selection is never allowlistable — agentOperationAllowlist.ts:7-8 module header, agentTrustPolicy.ts:233-236 docstring on evaluateAgentProposalReviewV1, GRANT_FAILED_NOTICE at AgentTrustDial.tsx:129-131 ('Destructive, selection, spatial, export, and cross-document classes always review every change'), and docs/manual/agent-run.md:400. Option (a) therefore is not 'no library change' — it contradicts two library docstrings that are the module's stated safety argument, and needs an ADR-level reconciliation, not new UI copy. Revise to: ship option (b) — the fail-closed disclosure line plus the `every(c => c in ALLOWLIST_CLASS_COPY) || explicit exclusion` coverage test — and reconcile the four contradicting copy sites in the same lane. That is the honest, cheap, drift-proof half; leave the actual widening of the dial to a decision that owns the ADR text.

*Files:* `src/ui/automation/AgentTrustDial.tsx`, `src/ui/automation/AgentTrustDial.test.tsx`, `src/lib/automation/agent/agentOperationAllowlist.ts`, `src/lib/automation/agent/agentCapabilityCatalog.ts`, `docs/manual/agent-run.md`, `docs/adr/0021-plan-scoped-step-authority.md`, `PLAN.md`

**The dial promises deferral the saved operation policy will override** · S/medium · _revise_

`AgentRunWorkspace.tsx:4136` makes `policyDecision === 'no-policy-opinion'` the leading guard on the whole deferral disjunction, and copy.ts:259 states the precedence honestly — "A session grant would have deferred it, but your policy wins." But that sentence only fires reactively, per proposal, mid-run. The dial itself has no idea the policy exists: `grep -rn "operationPolicy" src/ui/automation/AgentTrustDial.tsx` returns zero hits, and AgentRunSettingsDisclosure.tsx:305-312 passes it six props, none of them policy-related. So an operator whose stored policy has `non-destructive-effects` at Ask can complete the two-click grant and be told, at AgentTrustDial.tsx:304, "Non-Destructive Effects now waits for milestone review in this document and run" — a statement the engine will never honour. With Block it is worse: the class is refused at AgentRunWorkspace.tsx:4018 before a review card exists and a second proposal terminates the run (line 4047), while the dial still shows the class as Granted (line 564). And when the stored policy is unreadable, `policy-unreadable-forces-review` makes the entire allowlist section inert; the degraded alert sits four lines above the dial (AgentRunSettingsDisclosure.tsx:288-297) but says nothing about grants. The adjacent "Your policy tightens N of M classes" line (line 301) is an aggregate count, so the operator cannot tell whether the class they are about to grant is one of the N.

*Proposal.* Add one pure seam in `agentOperationPolicy.ts` (never in `agentOperationAllowlist.ts` — that module's header at line 10 forbids the reverse import and its persistence-prohibition test stubs the storage globals to prove it): `agentGrantEffectivenessV1(resolution, operationClass) → 'effective' | 'policy-forces-review' | 'policy-blocked' | 'policy-unreadable-forces-review'`, built on the existing `evaluateAgentOperationPolicyV1`. Thread the already-loaded `AgentOperationPolicyResolutionV1` (held at AgentRunWorkspace.tsx:802) through AgentRunSettingsDisclosure into a new optional dial prop. Per row: for `policy-blocked` disable Allow Until Milestone and say the class is refused before a card is ever made; for `policy-forces-review` keep the grant available but relabel the button and the confirm-step body so the operator learns the grant will be overridden before spending the gesture; for the degraded read, disable the section with the existing degraded copy. Reuse the exact precedence wording already shipped at copy.ts:259-263 so the pre-grant and mid-run messages are the same sentences. The change is presentation-only — no enforcement path moves, and the leading guard at AgentRunWorkspace.tsx:4136 stays untouched.

*Skeptic.* Two corrections. (1) The proposed new pure seam agentGrantEffectivenessV1 is redundant — evaluateAgentOperationPolicyV1 (agentOperationPolicy.ts:203-217) already returns exactly 'no-policy-opinion' | 'policy-forces-review' | 'policy-blocked' | 'policy-unreadable-forces-review' from (resolution, class), which is a 1:1 match for the proposed four-valued return. Adding a wrapper buys nothing and adds a module to keep in sync; pass the existing decision through the prop. That drops effort to S. (2) The copy already exists too: agentOperationPolicyBadgeV1 (AgentCapabilityBrowser.tsx:372-388) ships 'Blocked by Your Policy' / 'Always Ask' badges, and per-class policy state is ALREADY surfaced to the operator — AgentRunWorkspace.tsx:5474 computes operationPolicyStates and :7504 threads it to the Capability Browser, which renders a per-class badge at :857/:912. So the operator can learn a class is at Ask/Block today, just not at the grant gesture. That makes this a genuine but smaller adjacency fix, not a new disclosure: reuse agentOperationPolicyBadgeV1 on the grant row and reuse the copy.ts:258 sentence verbatim. Impact medium, not high.

*Files:* `src/ui/automation/AgentTrustDial.tsx`, `src/ui/automation/runWorkspace/AgentRunSettingsDisclosure.tsx`, `src/lib/automation/agent/agentOperationPolicy.ts`, `src/ui/automation/runWorkspace/copy.ts`, `src/ui/automation/AgentTrustDial.test.tsx`, `docs/manual/agent-run.md`

**Time-expired grants leave the dial claiming a relaxation the engine has already dropped** · S/low · _drop_

ADR 0010 gives grants a bounded 30-minute in-session lifetime so "an abandoned tab does not hold a live relaxation" (agentOperationAllowlist.ts:98). Enforcement honours it: `evaluateAgentProposalReviewV1` is called with `nowMs: Date.now()` at AgentRunWorkspace.tsx:4145 and falls back to review-now. The dial does not. `grep -n "setInterval|setTimeout|requestAnimationFrame" src/ui/automation/AgentTrustDial.tsx` returns nothing, and the availability effect at AgentTrustDial.tsx:203-220 depends on `[milestoneEvidence, allowlist, clock]` — `milestoneEvidence` is never passed by the only mount, `clock` defaults to a frozen module constant (line 82), and the `allowlist` object identity does not change on pure time passage. So once the last grant ages out on the clock alone, `availability['review-at-milestones']` stays `{available: true}` forever, the radio stays selected and enabled, and the honest-fallback effect at line 246 — which does fire correctly for revoke, Revoke All and document switch — never runs, so the operator gets none of the FALLBACK_NOTICE teardown language. The chip list does drop (it recomputes with `clock.nowMs()` during render at line 347) but only on some unrelated re-render, so the surface can settle into "Review At Milestones selected, zero grants listed, no explanation". Separately, the only expiry information anywhere is the static sentence "Expires with this document and run, or after 30 minutes" (line 116): there is no per-grant countdown, so an operator cannot tell whether a grant has two minutes or twenty-eight left before deciding to start a segment.

*Proposal.* Arm a `setTimeout` at the earliest live `expiresAtMs` among the grants (each grant already carries it, agentOperationAllowlist.ts:110), following the identical idiom already in the repo at src/ui/hosted/HostedAccessGateImpl.tsx:438-458 — compute the delay, re-check identity in the callback, clear on cleanup. On fire, republish the state through the existing `publishAllowlist` so `activeClasses`, the availability effect, and the existing fallback path all run unchanged and the operator gets the same teardown notice a revoke produces. Add a per-grant remaining-time label on the chip reusing the shipped `expiresInLabel` formatter idiom from src/lib/automation/agent/mcpInboxProtocol.ts:338-344 ("Expires in 12 minutes" / "Expiring now"), lifted into a small pure exported helper so it is unit-testable with an injected clock, exactly as the allowlist library already is. No enforcement change and no new persistence — the grant state stays in memory.

*Skeptic.* Drop on effort/impact honesty, not on hallucination. The countdown half self-defeats for the same reason: AGENT_OPERATION_ALLOWLIST_GRANT_MAX_AGE_MS is 30 minutes and a run is seconds-to-minutes, so a per-grant label would read 'Expires in 29 minutes' essentially always — it cannot inform 'should I start this segment'. The proposal also concedes the real hazard (stale-closure republish, tick fighting the hasActiveLease freeze), so this trades a live timer in the trust surface for a near-unreachable cosmetic drift. One byproduct worth a one-line issue rather than a lane: expireAgentOperationAllowlistV1(..., 'run-ended') has NO production caller (only AgentTrustDial.tsx:324 with 'revoked-all'), so the 'run-ended' expiry reason at agentOperationAllowlist.ts:105 is dead vocabulary — run end is handled by the documentId/runId re-create effect instead. If anything ships here it is that honesty fix, not a setTimeout.

*Files:* `src/ui/automation/AgentTrustDial.tsx`, `src/ui/automation/AgentTrustDial.test.tsx`, `src/lib/automation/agent/agentOperationAllowlist.ts`, `src/ui/hosted/HostedAccessGateImpl.tsx`, `src/lib/automation/agent/mcpInboxProtocol.ts`

**No durable record of whether a run's edits were reviewed one-by-one or batch-deferred** · M/medium · _revise_

ADR 0010 explicitly permits one bounded fact in the record: "A receipt may record the factual, bounded note that a milestone review policy was active for an evaluation (and how many classes were active), nothing more." The builder for exactly that was written — `agentOperationAllowlistReceiptNoteV1` at agentOperationAllowlist.ts:280, returning `{kind: 'review-policy-note', milestoneReviewPolicyActive, activeClassCount, authorityClaim: false}` — and it has zero non-test callers. `AgentRunReceiptV1` (agentRunReceipt.ts:21-71) carries version, model, profile, budget, counts, terminal, journal, inspections and the optional `unservedClauses`, and nothing about review timing; the journal's closed `JOURNAL_SUMMARY_CODES` (agentRunProtocol.ts:284) has no deferral marker, so a milestone-deferred mutation journals as `executed`, byte-identical to one the operator approved individually. The result is that two runs with the same edits — one reviewed change-by-change, one where four mutations landed under a grant and were batch-approved at a milestone — produce identical receipts, identical run-history rows (agentRunHistoryStore.ts:125/153), and identical comparison/replay output. That is the accountability half of the blast-radius question: after the fact, neither the operator nor a downloaded `gimpshop-agent-run-receipt.json` can say how much review actually happened.

*Proposal.* Capture the note once per run at settle by calling the existing `agentOperationAllowlistReceiptNoteV1` with the run's scope, and attach it to the **run-history row**, not inside the versioned receipt — following the precedent `agentOutcomeRecord.ts:16` already sets ("to `AgentRunReceiptV1` on a history row, not inside it"), which avoids touching the receipt parser, its version, and its redaction proof. Render it in the receipt tail / history row as one plain line ("Milestone review policy was active for 2 classes during this run" vs "Every change was reviewed before it ran"), and carry it into AgentRunCompareDialog so comparing two runs surfaces the difference. Keep the ADR's limit literal: no grant identities, no timestamps, no gestures, `authorityClaim: false` stays in the shape, and the note is never treated as consent. If a downloaded receipt is judged the better home, use the `unservedClauses` optional-own-key precedent (agentRunReceipt.ts:57-71) rather than a new required field.

*Skeptic.* The gap is real; the instrument is wrong, and the proposal picked it because the unused builder was lying around. Two objections. (1) It measures the wrong thing: deferral has TWO sources composed at AgentRunWorkspace.tsx:4137-4141 — the ADR 0010 allowlist term AND planEvaluation.timing === 'defer-to-milestone'. Since ADR 0021 Decision 4 (PLAN.md:6767) the dial is no longer read for plan admission, so plan-approved runs are now the DOMINANT batch-deferral path, and agentOperationAllowlistReceiptNoteV1 would stamp milestoneReviewPolicyActive:false on exactly those runs. The proposal's own headline scenario ('four mutations landed under a grant') would be recorded as no-policy for the shipped four-mutation plan run. (2) It violates the repo's own recording principle: agentOutcomeRecord.ts:16-19 quotes ADR 0026 — 'a count that is computed from the record cannot drift from the record' — and this note is a settle-time snapshot of grant state, not journal-derived, so a grant made after the last mutation records as active and a grant revoked mid-run records as inactive. Revise to the design the codebase already argues for: add ONE closed journal summary code (e.g. 'executed-deferred') alongside 'executed' at agentRunProtocol.ts:284, source-agnostic across both deferral terms, and derive the count from the journal the way every other receipt count is derived. That keeps ADR 0010's authorityClaim:false posture (a journal entry is a record of what happened, never consent), needs no history-row schema change, and cannot drift. Retire the unused builder rather than wiring it.

*Files:* `src/lib/automation/agent/agentOperationAllowlist.ts`, `src/lib/automation/agent/agentRunHistoryStore.ts`, `src/lib/automation/agent/agentRunReceipt.ts`, `src/ui/automation/runWorkspace/RunReceiptTail.tsx`, `src/ui/automation/AgentRunCompareDialog.tsx`, `src/ui/automation/AgentRunWorkspace.tsx`, `docs/adr/0010-session-operation-allowlists.md`

#### Recipes and procedures as reusable artifacts

**Teach hand-edit producers to mint history recipe steps** · L/medium · _revise_

CHANGELOG.md:47 says "History can now save a supported, exact range of local edits as a reusable device-only recipe." In practice it cannot save any edit a person makes by hand. `mintHistoryRecipeV1` only accepts a command carrying a `recipeMintWitness` (`historyRecipeRecorder.ts:56`), and every producer that creates one is inside `src/lib/automation/agent/` — `agentEffectExecution.ts:81`, `agentAdjustmentExecution.ts:184`, `agentLayerExecution.ts:130`, `agentRecipeActionExecution.ts:188/259/338`. The closed producer union `HistoryRecipeMintProducerV1` (`historyRecipeMintWitness.ts:8-16`) literally lists only `agent-*` values plus `minted-recipe-replay`, and `producerAllowsStep` (:52-60) enforces it. So an operator who resizes the canvas, applies a Look, applies a layer-style preset or adds a text layer from the UI, then opens "Save These Steps as a Recipe…" (`HistoryPanel.tsx:361-369`), gets "This command did not retain an exact reusable recipe step." on every single row and the Save button never enables. The feature's own end-to-end test proves this: `historyRecipeRecorder.test.ts:105` drives `executeAgentAddAdjustmentV1` to manufacture a recordable command, and the dialog test fabricates a witness in a local helper (`HistoryRecipeRecorderDialog.test.tsx:30-34`).

*Proposal.* Extend the existing witness capability to the model-level operator commands that already commit through a pure `(document) => Document` transform, which is exactly the shape `bindHistoryRecipeMintWitnessPlanV1` needs. Add `operator-*` members to `HistoryRecipeMintProducerV1` and matching rows in `producerAllowsStep`, then mint a witness in `applyLayerStylePresetDefinition`/`applyTextStylePresetDefinition` (`editorStore.ts:1905`/:1916), the Look preset applier (`presetSlices.ts:67`), canvas resize, add-text-layer and set-foreground/background-color, passing it through the `DocumentMutationOptions.recipeMintWitness` channel that already exists at `editorStore.ts:436` and is consumed at :2582/:2612. Pixel-mutating photo actions stay explicitly out of scope: `commitWholeLayerPixelOpTransaction` uploads pixels rather than producing a planned successor document, so `committedSuccessorMatchesPlan` (`historyRecipeMintWitness.ts:84-94`) could not verify them without weakening it. Also give the recorder a per-row "why not" that names the step types it can record, so an operator learns which edits are recordable instead of discovering an all-blockers list.

*Skeptic.* Keep the core, cut two of the six named producers and add the one it missed. (a) `set-foreground-color`/`set-background-color` are impossible: `setForegroundColor` is a bare `set()` in src/state/slices/workspaceSlice.ts:128 with no history command at all, so those edits never enter the undo stack a History range walks — they cannot be minted, only omitted. (b) The Look path is underspecified: `producerAllowsStep` admits `apply-look-preset` only with BOTH `snapshot` and `snapshotDigest` (historyRecipeMintWitness.ts:58), and `digestLookPresetSnapshotV1` is async while the applier at src/state/slices/presetSlices.ts:67 is sync — that is its own milestone, not a line item. (c) The biggest omission: `appendConfiguredNode` (src/state/editorStore.ts:1862-1875) is the operator's own add-effect/add-adjustment path, a pure before→after `updateLayer` transform, and `minted-effect-add`/`minted-adjustment-add` already exist in the grammar and are already mintable by the agent. That is the highest-value producer for a hand-edit recorder and the proposal does not name it. Rescope to: appendConfiguredNode, applyLayerStylePresetDefinition/applyTextStylePresetDefinition (editorStore.ts:1904-1913/1915+), resize-canvas, add-text-layer — all of which already commit through `runDocumentCommand`. Impact is medium, not high: even after this, an operator's typical range (brush, crop, transform) still all-blocks, so the per-row "why not" copy carries much of the user value and should ship first as a cheap standalone. Also note the coupling: minting `apply-layer-style-preset` produces steps that, per the next proposal, are the only ones with no outcome observation at all.

*Files:* `src/lib/automation/recipe/historyRecipeMintWitness.ts`, `src/lib/automation/recipe/historyRecipeRecorder.ts`, `src/state/editorStore.ts`, `src/state/slices/presetSlices.ts`, `src/ui/panels/HistoryRecipeRecorderDialog.tsx`, `src/ui/panels/HistoryPanel.tsx`

**Recipes report success when a referenced preset does not exist** · M/medium · _keep_

`apply-layer-style-preset` and `apply-text-style-preset` are executed at `runtime.ts:439` and `:441` with no outcome observation at all — they are absent from the `mutationStep` list at `runtime.ts:411`, so no document witness is taken before or after and `outcome` stays `undefined`. Underneath, the store silently discards an unknown id: `presetSlices.ts:98-99` is `const preset = getLayerStylePreset(presetId) ?? get().customLayerStylePresets.find(...); if (preset?.styles.length) applyLayerStylePreset(preset, options);` and `:123-124` is the same for text styles. A recipe imported from another device or authored by a provider that names a preset id this device does not have therefore runs to completion, exports the file, and reports success. Even the strict path cannot catch it: `assertChangedMutation` (`runtime.ts:603-609`) only inspects steps whose `outcome.sideEffect === 'document'`, so a recipe of `apply-layer-style-preset` + `export` has zero witnessed mutations and passes `failClosedOnWitnessedMutationNoop` unchallenged. And the Run Report prints nothing but the step label (`runtime.ts:1006-1008`), so a `no-op` outcome — which `apply-look-preset` does produce via `observeCanvasOwnedMutation` (:387-389) — is invisible in the artifact the operator keeps as proof.

*Proposal.* Three parts, all reusing what exists. (1) Wrap both style-preset steps in `observeCanvasOwnedMutation` and add them to the `mutationStep` predicate at `runtime.ts:411`, so a missing preset becomes a witnessed `no-op` like the look-preset path already is. (2) Add an import-time portability preflight modelled on `firstReferencedLookPresetIds` (`lookPresetSnapshots.ts:508`): a pure `referencedPresetIdsByKind(recipe)` plus a resolvability check the AutomationPanel import block (`AutomationPanel.tsx:1913-1930`) and the Project Automation lane run before offering to save or queue, listing exactly which preset ids this device cannot resolve. It must be advisory at save time and refusing at run time — a recipe is still worth keeping while you install the preset. (3) Render outcomes in `automationRunReportMarkdown` so a no-op step is marked in the report instead of reading identically to an applied one.

*Skeptic.* Earns a keep — verified defect, no prior art, no guardrail conflict, honest effort. Two corrections. (1) The risk paragraph's mitigation is half-wrong about where the flag is live: `AutomationRuntimeSession.runRecipe` passes `failClosedOnWitnessedMutationNoop = false` (runtime.ts:180) while `runAutomationRecipeWhileExclusive` passes `true` (runtime.ts:566). So the run-time refusal lands only on the exclusive/Jobs/project path — which is the right place, but it also means the AutomationPanel operator gets no refusal at all and is served entirely by part (3). Part (3) is therefore the load-bearing half, not the garnish, and is also the cheapest; sequence it first. (2) Drop "high" to medium: the failure requires a recipe naming a preset id absent on this device, which built-in preset ids never are — the exposure is custom presets and cross-device/provider-authored recipes only. Also worth stating explicitly that `failClosedOnWitnessedMutationNoop` already exempts `resize-canvas` from the no-op throw (runtime.ts:529), so the new steps need a deliberate decision about whether they join that exemption list.

*Files:* `src/lib/automation/recipe/runtime.ts`, `src/state/slices/presetSlices.ts`, `src/lib/automation/project/lookPresetSnapshots.ts`, `src/ui/panels/AutomationPanel.tsx`, `docs/manual/automation-recipes.md`

**The custom recipe library reports saves it did not make, and silently eats rows it cannot parse** · S/medium · _revise_

`recipeStorage.ts` already exposes an honest three-state API — `persistCustomAutomationRecipesResult` returns `saved | rolled-back | uncertain` and verifies the write by reading it back and re-parsing it (:58-104). Exactly one caller uses it: `HistoryRecipeRecorderDialog.tsx:48`, which shows "The recipe could not be saved to this device…" on failure. Every other save path calls the void wrapper `persistCustomAutomationRecipes` (:39-41) and then announces success regardless: `AutomationPanel.tsx:1925` followed by `showToast('Saved ' + recipe.name, 'success')`, `:1939` (delete), `:1322`/`:1335` (Agent Command import/delete), `AutomationBridge.tsx:609`/`:681`, and — worst — `ApplyRunToProject.tsx:76`, which sets `saved = true` on the next line and tells the operator "Recipe saved to this device and Automate Project opened", for the one artifact that captures a whole reviewed agent run. A second, quieter defect compounds it: `loadCustomAutomationRecipes` maps rows through the parser and drops the failures with `.filter((recipe): recipe is AutomationRecipe => recipe !== null)` (:32-33) with no signal at all, and every save path then persists `[...loadCustomAutomationRecipes(), next]` — so one row that today's validator rejects is permanently erased from storage by the next unrelated save. `AutomationRecipe` carries no `schemaVersion`, so there is no hook to migrate a row instead of dropping it, even though the grammar has demonstrably moved (minted step types, `snapshot`/`snapshotDigest` on `apply-look-preset`, and `validateExactObjectKeys` refusing unknown keys).

*Proposal.* Route all seven remaining call sites through `persistCustomAutomationRecipesResult` and make each surface report the actual outcome, matching the copy the recorder dialog already ships; `ApplyRunToProject.apply` in particular must not set `saved = true` before checking, and must not open Automate Project on a rolled-back save. Then change `loadCustomAutomationRecipes` to return `{ recipes, unreadable }` instead of silently filtering, keep the unreadable raw rows in the persisted array on write-back (quarantined, never re-validated into the library), and surface a single line in the Automation panel: "N saved recipes could not be read by this version and were left untouched." Add an optional `schemaVersion` to `AutomationRecipe` written on save and ignored on read, so a future grammar change has a migration hook instead of a delete.

*Skeptic.* Best-verified item in the lane, but it is two changes wearing one title and only the first is S. Split. Part A — route the seven call sites through `persistCustomAutomationRecipesResult` and fix ApplyRunToProject's `saved = true` — is genuinely S, mechanically safe, reuses copy that already ships, and should land alone. Part B (quarantine + schemaVersion) is not S and fights a verified invariant: `persistCustomAutomationRecipesResult` re-parses every read-back row and fails on `restored.some((recipe) => recipe === null)` (recipeStorage.ts:80-84), so a quarantined raw row makes every subsequent save report `rolled-back` — the proposal flags this but then still prices the whole thing S. Note `cloneAutomationRecipe` is a generic deep JSON clone (recipeValidation.ts:587-599) and the root recipe object has no `validateExactObjectKeys` guard (that helper is applied per-step only, :225/:246/:327/:339), so an optional `schemaVersion` would in fact round-trip — but it still moves `recipes.surfacePin.json`. Ship Part A; re-file Part B as its own M item with the read-back invariant as its acceptance criterion.

*Files:* `src/lib/automation/recipe/recipeStorage.ts`, `src/ui/panels/AutomationPanel.tsx`, `src/app/AutomationBridge.tsx`, `src/ui/automation/runWorkspace/ApplyRunToProject.tsx`, `src/lib/automation/recipe/recipes.test.ts`

**Recipe parameters are string-only, so no variant can vary a size, a scale, or a quality** · M/medium · _revise_

`AutomationRecipeParameter` (`recipeTypes.ts:216-222`) is `{ id, label, description?, defaultValue?: string, required? }` — there is no type, no range, no enum. Substitution is pure string replacement (`replaceRecipeTokens`, `recipeValidation.ts:731-758`), and every numeric field is validated as a real number (`isPositiveFiniteNumber` for `resize-canvas.width/height` and `export.scale`, `isFiniteNumberInRange` for `text.fontSize`, the `0 < q <= 1` check for `export.quality`), so a recipe containing `"width": "{{size}}"` does not merely fail at bind time — it fails `validateAutomationRecipe` and can never be imported at all. The consequence is visible in the shipped content: every token in `designerLoopTaskPacks.ts` sits in a string field (`color`, `content`, `name`, `fileSuffix`, `note`), while `quality: 0.9`, `quality: 0.88`, `scale: 0.5` and the canvas geometry are frozen literals (:53, :106, :204). A `social-variants` pack therefore cannot emit the same headline at 1080×1080 and 1080×1920, and cannot trade JPEG quality per destination — the two things that loop is named after. The typed vocabulary this needs already exists one directory over: `EditorCommandParamSpec` (`editorCommands.ts:61-67`) is a closed `boolean | color | enum | number{integer,min,max}` union with the contract "every declared parameter is required, and an out-of-range value is refused rather than clamped", and IMP32 explicitly reused it rather than inventing a descriptor (PLAN.md:7134). Both parameter UIs render untyped free text: a JSON textarea at `AutomationPanel.tsx:2065` and a bare `<input>` per parameter at `ProjectAutomationWorkspace.tsx:1032`.

*Proposal.* Give `AutomationRecipeParameter` an optional `spec: EditorCommandParamSpec` (reused, not re-declared) and allow a token to occupy a numeric or boolean field, resolving it by parsing the bound string to the declared type before `validateAutomationRecipe(replaced)` runs in `bindAutomationRecipeParameters` (`recipeVariables.ts:191-195`) — that post-substitution revalidation is already the safety net, so an out-of-range or non-numeric value is refused exactly as an authored literal would be. Mirror the shape into `AUTOMATION_RECIPE_SCHEMA` so a provider can declare a typed parameter, and render the type in both parameter surfaces: a number input with the declared min/max, a select for an enum, a checkbox for a boolean. This grants no new authority — the field set and the bounds are unchanged, only the moment of resolution moves — but it is a schema change to a provider-facing contract and so warrants an ADR, exactly as IMP32's correction 3 required for the parallel case of `apply-photo-action` params.

*Skeptic.* Real gap, wrong size. Two things the write-up misses that shrink it. `AutomationRecipeVariableValue` is already `boolean | number | string` (recipeTypes.ts:181) and `stringValue` already coerces (recipeValidation.ts:729) — the variable side is half-built, so the change is narrower than "adopt EditorCommandParamSpec". And the workaround is cheap: a variants pack can carry one recipe per geometry today, so this buys authoring economy for the designer loop, not new capability — medium impact at best, and "L" is not justified for the whole vocabulary. Rescope to: numeric tokens only, in the four fields that motivate it (`export.scale`, `export.quality`, `resize-canvas.width/height`, `text.fontSize`), resolved before the existing post-substitution `validateAutomationRecipe(replaced)` net at recipeVariables.ts:183-187 which already refuses out-of-range values. Defer the enum/boolean/color spec and the two UI rewrites to a follow-up; a number input with min/max is enough for pass one. Keep the ADR and the surfacePin update — and keep the risk note's rule that the wire form stays a `{{id}}` string, since aiTreatmentPlan's gate is a regex scan that a non-string token would silently slip past.

*Files:* `src/lib/automation/recipe/recipeTypes.ts`, `src/lib/automation/recipe/recipeValidation.ts`, `src/lib/automation/recipe/recipeVariables.ts`, `src/lib/automation/recipe/recipeSchemas.ts`, `src/ui/automation/ProjectAutomationWorkspace.tsx`, `src/lib/automation/recipe/designerLoopTaskPacks.ts`
