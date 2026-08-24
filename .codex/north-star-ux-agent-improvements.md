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
- **Verdicts:** 129 proposals were made and 128 survived — one outright drop, the rest split roughly
  one `keep` to three `revise`. Almost nothing was found already shipped, which is a credit to the
  lanes' survey-first discipline rather than an absence of scrutiny: the skeptics rewrote the framing,
  scope or sizing of three quarters of what they saw, and the drop is written up below.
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

## Track B addendum — the two recovered lanes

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

## The gap round — three areas 30 lanes missed

The completeness critic's first job was to name what the lane list did not cover. It found three
whole shipped subsystems with no owner: text and typography, the colour/tone *read* surfaces
(the adjustments lane covered only the write side), and the Projects library with its storage
consequences. Each got a lane and a skeptic on the same terms as the original 30.


### Text, typography and the live-content sidecar

**Live type and shape layers accept destructive paint, then silently eat it** · S/medium · _revise_

`activeRasterLayer` in src/ui/canvas/hooks/useDrawableTarget.ts:9-12 returns any unlocked raster layer, so every pixel gesture — brush, pencil, eraser, smudge, clone, spot heal, dodge/burn, sponge, blur/sharpen — paints straight onto a layer that carries a live `text` or `vector` sidecar. `renderTextLayerPixels` (src/state/editorStore.ts:1209-1224) and `renderVectorLayerPixels` (src/state/editorStore.ts:1226-1250) then `clearLayer()` and re-upload the WHOLE texture from the sidecar, and they run in the do phase *and* the undo phase of every sidecar-touching command: `setTextContent` (src/state/editorStore.ts:4595-4618), `applyTextStylePreset` (:1919-1927), `centerTextLayer` (:4442-4471), the two `fitText…` actions (:4499-4529, :4557-4591). So a stroke painted onto a text layer vanishes the moment anyone edits the type, and Undo cannot bring it back because the undo phase re-renders from the sidecar too. The identical hazard is already recognised and refused twice elsewhere: Replace Contents throws `'Rasterize the text or shape layer before replacing its contents.'` with the comment "Those layers re-rasterize from their own sidecar on every edit, so replaced pixels would be overwritten by the next content edit without warning" (src/ui/canvas/hooks/useDocumentIO.ts:2902-2906), and Smart Objects refuse brush/pencil/eraser at the pointer-down seam with a named toast (src/ui/canvas/hooks/useCanvasInteraction.ts:218-223, :1722-1733, :3929-3939). PLAN.md:8501 records the Replace Contents reasoning verbatim. Worse, the user cannot opt into the Smart Object guard for type: `convertToSmartObject` refuses text/vector layers outright (src/state/editorStore.ts:3952-3955, "Two markers would fight"), so a live text layer is the *least* protected raster layer in the editor while being the only one whose pixels are regenerated behind the user's back.

*Proposal.* Extend the refusal seam that already exists rather than inventing one. Rename `SMART_OBJECT_REFUSED_TOOLS` (useCanvasInteraction.ts:218) to a shared protected-layer set and widen it beyond brush/pencil/eraser to every tool that writes `kind === 'layer'`; at :3931-3939 add `smartTarget.layer.text || smartTarget.layer.vector` alongside the existing `smartObject` test, with its own memoized toast modelled exactly on `refuseSmartObjectGesture` (:1722-1733) — name the layer, say the pixels are re-rendered from the type/geometry on every edit, and point at the Rasterize command that already ships (src/ui/panels/LayersPanel.tsx:337, :379; src/ui/panels/PropertiesPanel.tsx:2244). Keep the mask paintable by testing `kind === 'layer'` only, exactly as the Smart Object guard does. Mirror the Replace Contents wording so the three refusals read as one rule.

*Skeptic.* Two corrections before handing this to a lane. (1) The stated implementation step is wrong: SMART_OBJECT_REFUSED_TOOLS (useCanvasInteraction.ts:218-222) is already `[...QUICK_MASK_REFUSED_TOOLS, 'brush','pencil','eraser']` where QUICK_MASK_REFUSED_TOOLS (:198-208) is bucket/gradient/clone/heal/dodgeBurn/sponge/blurSharpen/smudge/liquify — i.e. every tool that writes `kind==='layer'` is already in the set. Nothing needs widening or renaming; the only edit is the predicate at :3935 (`|| smartTarget.layer.text || smartTarget.layer.vector`) plus a second memoized toast beside refuseSmartObjectGesture (:1721-1732). That makes this XS, not S, and removes the ADR argument — this is a one-predicate extension of a shipped guard, not a new policy. (2) Impact is medium, not high: the paint is only destroyed if someone later edits the type, so today's behaviour genuinely works for paint-then-never-edit, and a hard refusal removes a workflow that currently succeeds. Require the toast to name the Rasterize command (LayersPanel.tsx / PropertiesPanel.tsx already ship it) so the way out is one click, and fix the stale comment at editorStore.ts:3953 in the same commit — leaving it is how the next reader re-derives the same false conclusion.

*Files:* `src/ui/canvas/hooks/useCanvasInteraction.ts`, `src/ui/canvas/hooks/useDrawableTarget.ts`, `src/state/editorStore.ts`, `src/ui/canvas/hooks/useDocumentIO.ts`

**Whole-document geometry moves the type's pixels and leaves the type behind** · XL/medium · _revise_

Every geometry operation transforms a live text/vector layer's TEXTURE and never its sidecar. `scaleImage` (src/ui/canvas/CanvasView.tsx:5788-5915) maps each raster layer's `sourceSize` by the scale factor (:5817-5824) and `resampleDrawable`s the texture (:5880); `rotateDocument` (src/state/editorStore.ts:4173-4201) transposes `sourceSize` and rotates the texture; `flipDocument` (:4145-4171), `flipLayer` (:3572-3598) and `rotateLayerByDegrees` (:3750) do the same for mirrors and per-layer rotation. None mention `layer.text` or `layer.vector`. But every sidecar metric — `x`, `y`, `fontSize`, `boxWidth`/`boxHeight`, `letterSpacing`, and the per-run `fontSize`/`baselineShift` (src/model/Layer.ts:33-61, :169) — lives in the layer's own source pixel space, and `renderTextToPixels(layer.text, sourceSize.w, sourceSize.h)` (src/state/editorStore.ts:1221) paints into it. The moment `sourceSize` changes, the sidecar describes a different picture from the pixels. Two consequences land immediately. (1) Hit-testing breaks on the spot: `textLayerContainsDocumentPoint` (src/ui/canvas/hooks/useCanvasInteraction.ts:847-871) re-rasterizes from the sidecar at the NEW `sourceSize` to build its alpha target, so straight after Image Size or Rotate 90° the click target for the type is in the wrong place and double-click no longer opens the layer it is over. (2) The next re-render teleports the type: after a 2x Image Size the sidecar still says `fontSize: 48` at `x: 24` inside a doubled canvas, so the first text edit — or the undo phase of one — redraws it at half its relative size in the top-left corner, with no history step of its own to explain it. Separately, even when nothing desyncs, resampling glyphs is the wrong answer for a layer that still holds resolution-independent type: a 2x print upscale gives soft bitmap text out of live type.

*Proposal.* Add sidecar geometry maps next to `cloneTextContent` (src/model/Layer.ts:719-726) — `scaleTextContent(text, sx, sy)`, `mirrorTextContent(text, axis, sourceSize)`, `rotateTextContent90(text, clockwise, sourceSize)` and the `VectorContent` equivalents — each scaling or reflecting every metric the model already enumerates, including run styles. Then in `scaleImage`, branch on the sidecar: instead of `resampleDrawable`, scale the sidecar and call `renderTextLayerPixels`/`renderVectorLayerPixels`, so type and shapes come out crisp at any output size (the feature Photoshop has here and this does not). For flip/rotate, map the sidecar in both the do and undo resource phases, which is the discipline `renderTextLayerPixels` already implements; where the map is not honest (a rotated justified box), refuse with the Replace Contents wording rather than desync. `contentAwareScale` (CanvasView.tsx:5919-6008) flattens to one new raster and so destroys type honestly but unannounced — give it a warning toast naming the layers whose type it will bake.

*Skeptic.* The problem is real and untracked, but the proposal is two things welded together and only one of them is a bug. Split it. (A) Correctness: keep the sidecar and the texture in agreement under Image Size / Rotate 90° / Flip / flipLayer. (B) Policy: re-render live type instead of resampling it so upscales stay crisp. (B) changes the pixels of every existing document on a path with a byte-admission estimate derived from the resample sizes (CanvasView.tsx:5839-5847, :5905-5912) and collides with the byte-identity discipline in .codex/cs3a-rich-text-runs.md §5 — it is its own spec, not a rider. Also note a much cheaper honest fix for (A) that the proposal skips: these ops already run resource do/undo phases, so where the geometry map is not exactly invertible the layer can simply drop its sidecar with a toast that says the type was baked — the same trade contentAwareScale already makes silently. Costing only (A) with the drop-and-announce fallback is L; the proposal as written (four bidirectional maps for TextContent including per-run fontSize/baselineShift, the VectorContent equivalents, re-render branch, byte-admission recompute, round-trip property tests) is XL. Impact is medium, not high: the trigger requires a geometry op followed by a later text edit on the same layer, and no shipped test or canary has ever hit it.

*Files:* `src/ui/canvas/CanvasView.tsx`, `src/state/editorStore.ts`, `src/model/Layer.ts`, `src/model/VectorContent.ts`, `src/ui/canvas/hooks/useCanvasInteraction.ts`

**The on-canvas editor shows two texts, and neither is the one that commits** · S/medium · _revise_

Two independent defects in the same overlay. (a) Nothing hides the layer being edited. Every use of `inlineTextEdit` (src/ui/canvas/CanvasView.tsx:1256, :1276-1289, :1395-1404, :3371-3387, :6799-6809, :6977-7000) is state, geometry or props — no visibility or opacity override anywhere — and `publishPreviewDocument(document)` at src/ui/canvas/hooks/useCanvasInteraction.ts:3753 republishes the document unchanged (it only drops a stale drag frame, :1103-1107). The host div is `absolute z-[26]` with a transparent preview (`pointer-events-none absolute inset-0`, InlineTextEditor.tsx:163), so the composited raster of the ORIGINAL string stays painted on the WebGL canvas underneath the live draft. Type a longer or shorter string — or let `overflow: 'auto-fit'` shrink the draft, which the shipped canary does at tests/e2e/editor-canary.spec.ts:376-397 — and the user reads the old text through the new one. The manual documents the editor as "a floating text area, positioned and rotated to match the layer" (docs/manual/text-and-vector.md:135-138) and never mentions the ghost, so this is unexamined, not decided. (b) The preview ignores the runs it just laid out. `canvasLayout` (InlineTextEditor.tsx:19-34) measures every run under its own `resolveRunStyle`, and `line.fragments` carries a per-fragment `ResolvedRunStyle` plus an `x` offset (src/lib/text.ts:69-84, :97) and the line's own `ascent`/`baseline` (:105-109). The preview throws all of it away: one `<span>` per line (InlineTextEditor.tsx:165) under a single container style read off the LAYER default — `text.color`, `text.fontFamily`, `layout.effectiveFontSize`, `text.fontWeight`, `text.letterSpacing`, `text.caps`, `text.underline` (:163). PSD import now produces real multi-run layers (src/lib/project/photoshop.ts:1060-1083), so on those layers the caret stops and line breaks are run-correct while every glyph is drawn in the layer default — the preview disagrees with the raster under it AND with the raster it will commit.

*Proposal.* (a) Publish an edit-scoped preview document with `visible: false` on the layer under edit when `beginInlineTextEdit` succeeds (CanvasView.tsx:3333-3361), through the existing `previewDocument` path that `publishPreviewDocument` already owns, and restore it on both commit and cancel. The compositor keys on the document object, so no compositor change is needed, and the DOM preview becomes the single truth on screen. (b) Render `line.fragments` as nested absolutely-positioned spans at `fragment.x` carrying the fragment's own family/size/weight/stretch/tracking/colour/decoration, aligned on the line's `baseline` rather than box-aligned by `lineHeight`. Keep the current single-span path when `layout.uniform` is true so the existing canary geometry assertions stay byte-identical for every pre-CS3a document.

*Skeptic.* Unbundle. (a) is a standalone, cheap, unexamined defect — take it. (b) is per-run rendering fidelity in the CS3a text stack, which is live Creative Studio work: .codex/cs3a-rich-text-runs.md CS3a-2 items 8-12 (:361-410) already own selection plumbing, setTextRunStyle, run rebasing, the selection-aware inspector and per-run CSS/SVG/tspan output. The preview's own paint path is the one obvious sibling of item 12 and belongs as an added CS3a-2 item, not as a separate proposal that will land mid-flight against those files. On (a), the proposal misses a real counterargument: hiding the layer also removes its layer styles from the canvas, so a drop-shadowed or Neon-Glow title (the exact combination PLAN.md:258 canaries) loses its styled appearance for the whole edit — WYSIWYG gets worse in a different direction. Decide that explicitly (hide anyway, or hide only when draft !== original) and state it in the spec; without that decision this is a swap of one visual lie for another.

*Files:* `src/ui/canvas/InlineTextEditor.tsx`, `src/ui/canvas/CanvasView.tsx`, `src/ui/canvas/hooks/useCanvasInteraction.ts`, `tests/e2e/editor-canary.spec.ts`

**A font this machine does not have is substituted silently and permanently** · M/low · _revise_

Nothing in the interactive text path ever asks whether the requested family exists. `renderTextToPixels` (src/lib/text.ts:1107-1140) builds `ctx.font` from `resolveRunStyle(...).fontFamily` and paints whatever the browser substitutes; there is no `document.fonts.check`, no `document.fonts.load`, no await of `fonts.ready`. The only `document.fonts` use in the entire repo is Creative Studio's `prepareCandidate.ts:79-90`, which does `await fonts.ready` and `fonts.check('16px ' + stack)` — so the API and the hazard are both understood, and applied to exactly one non-interactive path. Meanwhile `.gimpshop` persists both the rendered pixels (`layers/<id>.png`, src/lib/project/gimpshop.ts:245-258) and the sidecar's `fontFamily` (:1152-1160), and PSD import carries in whatever families Photoshop recorded, now per run (src/lib/project/photoshop.ts:1068-1083). Open such a project on a machine without the family and it looks correct — the saved PNG is correct — right up until the first thing that calls `renderTextLayerPixels` (src/state/editorStore.ts:1209): a text edit, a Type Style preset (:1919-1927), Center/Fit text (:4442-4591), or the undo phase of any of them. At that point the whole layer re-bakes in a substitute face with no toast, no badge, and no history entry saying anything happened beyond the edit the user asked for. The FontBrowser looks like it covers this but does not: `availableLocally`/`faceCount` (src/lib/fontCatalog.ts:21-31; src/ui/panels/FontBrowser.tsx:41-58) are populated only after the user grants Local Font Access (fontCatalog.ts:562-611), and the document's own family always renders the provenance string "Stored with this document" (FontBrowser.tsx:54) whether or not it resolves to anything.

*Proposal.* Add `fontAvailability(family, host)` to src/lib/fontCatalog.ts — a permission-free, memoized probe returning `'available' | 'substituted' | 'unknown'`: `document.fonts.check('16px ' + family)` plus the standard two-sentinel canvas width comparison for the first family in the stack, degrading to `'unknown'` wherever `document.fonts` is absent. Wire it three ways. (1) `await document.fonts.load(...)` for the resolved families before the first rasterization of a layer, so a face that is present but not yet loaded is not baked as a fallback. (2) Show `substituted` where the user can act on it: the Properties Text section's Font control (src/ui/panels/PropertiesPanel.tsx:2252) and the FontBrowser trigger, naming the family that is missing. (3) The load-bearing half — when `renderTextLayerPixels` is about to re-bake a layer whose family is substituted and whose pixels arrived from a file, say so in the toast that already fires on that command (`'Updated ' + layer.name`, src/ui/canvas/CanvasView.tsx:3386), so the user learns the look changed and why. Extend the font-browser chapter (docs/manual/text-and-vector.md:194-249), which today explains availability purely in terms of the Local Font Access grant.

*Skeptic.* Two findings gut most of the value. First, the shipped families are CSS fallback STACKS by design — TEXT_FONT_OPTIONS (src/lib/textOptions.ts:4-9) is 'Inter, system-ui, sans-serif', 'Georgia, "Times New Roman", serif', '"JetBrains Mono", ui-monospace, monospace', 'Impact, "Arial Black", sans-serif', and DEFAULT_TEXT_FONT_FAMILY is the first. Nothing bundles Inter or JetBrains Mono, so a first-family width probe reports 'substituted' for the DEFAULT font of every text layer on essentially every machine. Wiring that into the Properties Font control and the FontBrowser trigger (step 2) is a permanent false alarm on the common case, and fontCatalog.ts:470 / the discovery messages already frame stacks as the intended graceful path ('Curated CSS fallback stacks remain available'). Second, the highest-risk import already warns: photoshop.ts:1124 adds 'text-layout-approximated' — "Editable text uses one CSS font/style and approximate positioning; the PSD raster preview is preserved until the text is changed" — which is precisely the 'it will change when you edit it' notice this proposes. What survives is narrow: a .gimpshop authored with a specific single family (picked through the local-font browser) reopened on a machine without it, where gimpshop.ts:1160 restores the name with no check. Rescope to that case only — probe single-family values, never stacks, never the curated four — and drop steps (2) and most of (3). Keep the injectable-host note (fontCatalog.ts:39-42 LocalFontAccessHost is the right precedent, since document.fonts is absent in the node vitest battery) and keep the warning that awaiting fonts.load cannot happen inside renderTextLayerPixels' synchronous resource phase.

*Files:* `src/lib/fontCatalog.ts`, `src/lib/text.ts`, `src/state/editorStore.ts`, `src/ui/panels/FontBrowser.tsx`, `src/ui/panels/PropertiesPanel.tsx`, `docs/manual/text-and-vector.md`

### Colour and tone inspection surfaces

**Scopes plot transparent composite pixels as opaque black** · M/high · _revise_

`src/lib/scopes.ts` never reads the alpha byte. `buildLumaWaveform` (line 188), `buildRgbParade` (lines 234-235) and `buildVectorscope` (lines 274-276) each read only RGB from the sample. The composite accumulator is cleared to `(0,0,0,0)` at `src/engine/Compositor.ts:1008`, and `captureCompositeSample` (2130-2137) reads it back through a shader that preserves alpha verbatim (`CompositorReadback.ts:22-35`). So every fully-transparent texel arrives as RGB(0,0,0) A=0 and is counted as pure black. On screen the user sees the theme backdrop there (`Compositor.ts:1165`, `1209`), so the canvas and the waveform disagree about the same document: erase a hole, paint on a fresh transparent layer, open a transparent PNG, expand the canvas, or nudge a layer half off-frame, and the waveform grows a hard black floor at 0 IRE, the parade grows three, and the vectorscope dumps a false spike on the neutral centre — the exact readings colorists use to set black point and judge cast. The repo already ruled the other way twice: `src/engine/histogram.ts:21-25` skips `alpha === 0`, and `src/lib/automation/agent/agentImageInspection.ts:293` states "Alpha is the inspection coverage weight" then `if (a <= 0) continue;` at line 318. The human scopes are the only inspection surface in the codebase that disagrees. A second, independent sampling bug lives in the same functions: `WAVEFORM_WIDTH` is hard-coded to 256 (`ScopesPanel.tsx:21`) while `SAMPLE_MAX_EDGE` caps the *longest* edge, so a portrait document yields a sample narrower than the scope. A 1000x1500 photo samples to 171x256; `column = floor((sx / 171) * 256)` at `scopes.ts:189` can only ever light 171 of 256 columns, leaving 85 permanently black — a visible vertical comb on every portrait image, and the same arithmetic combs the parade's 85-px panels at more extreme aspect ratios.

*Proposal.* Weight every scope accumulation by `data[offset + 3] / 255` and skip zero-alpha texels, adopting `agentImageInspection`'s coverage-weight model verbatim so the three inspection surfaces finally agree. `emitTrace` and the vectorscope density pass already accumulate floats, so the weight drops in without changing the glow model; `gain` may need one re-tune against the existing pinned digests. Separately, derive the waveform/parade output width from the sample width (or accumulate into `min(sampleWidth, WAVEFORM_WIDTH)` columns and let the existing CSS `w-full` scale it) so no output column is structurally unreachable. Add unit tests for a half-transparent sample (must read identically to the opaque half alone), a feathered-alpha sample (coverage weighting, not a binary cut), and a 171-wide sample (no empty column). State the coverage rule in the panel caption so the reading is self-describing.

*Skeptic.* Verdict is revise on two counts, not on the diagnosis — the diagnosis is airtight and the fix is the highest-value item in this lane. (1) Effort S is wrong. The alpha weight alone is S (three one-line edits plus a gain re-tune). Deriving the output width from the sample width is a separate change that alters canvas dimensions, scopeSampleMeta's label/detailLabel/ariaLabel/summaryText (scopes.ts:65-89), all three pinned digests and the byte-for-byte copy-summary assertion (ScopesPanel.test.tsx:159-195). Combined that is M. (2) Split them into two commits — they are independent defects with independent proofs, and per CLAUDE.md the new pins must be audited by mutation, which is far cheaper when only one variable moved. Trim the parade claim: I ran it, and 171->85 lights all 85 columns; parade only combs past roughly 1:3 aspect, so state that precisely rather than implying every portrait image combs the parade. The waveform comb, by contrast, hits every portrait document.

*Files:* `src/lib/scopes.ts`, `src/ui/panels/ScopesPanel.tsx`, `src/lib/scopes.test.ts`, `src/ui/panels/ScopesPanel.test.tsx`

**No histogram and no tone statistics anywhere in the human UI — only the agent gets them** · L/medium · _revise_

The Scopes panel offers waveform, parade and vectorscope and no histogram (`MODE_ITEMS`, `ScopesPanel.tsx:26-30`; `ScopeMode`, `scopes.ts:27`), and there is no composite histogram anywhere else either. The only histogram in the app is `HistogramStrip` (`ToneWidgets.tsx:418-447`), fed exclusively by `bridge.captureHistogram(activeLayer)` (`PropertiesPanel.tsx:579`) → `Compositor.captureLayerHistogram:2240-2283`, which reads one layer's own source texture: it ignores the layer's opacity, blend mode, mask, and everything above and below it. So the question every tone edit turns on — "what does the *finished image* look like tonally?" — has no answer in this editor. Worse, the numbers exist already and are handed to the AI instead of the operator: `agentImageInspection.ts:15-24, 78-80` computes luminance percentiles (p01/p50/p99), channel means, clipping in basis points, contrast, a 16-bin luminance histogram, zone stats, white balance and saturation over the same downsampled composite the Scopes panel reads. The human, meanwhile, gets three glowing canvases whose only textual readout is their own pixel dimensions (`ScopesPanel.tsx:130-153`) and a `<canvas aria-label>` (line 123) carrying a static caption — so a screen-reader user learns the scope's *size* and nothing about the image, and a sighted user cannot tell 0.2% clipped highlights from 8%.

*Proposal.* Add a fourth Scopes mode, Histogram, computed from the same `captureCompositeSample` readback via the existing `histogramFromPixels` (`src/engine/histogram.ts:16`) — it already skips transparent pixels, so it is consistent with idea 1 by construction — and render it through the existing `HistogramStrip` channel/Lin-Log widget rather than a second implementation. Beside it, ship a real statistics block as *text*, not pixels: mean, median, std dev, pixel count, black point / white point, and clipped-shadow / clipped-highlight percentages, using the established 2/255 and 253/255 encoded thresholds that `agentImageInspection.ts:329-330` already treats as this repo's clipping contract. Extend `scopeSampleMeta` so the existing copy button exports those numbers, and give the readout a live region so the values are announced. This also makes the panel legible without sight, which today it is not.

*Skeptic.* Revise hard, in two directions. Cut the fourth histogram mode. A composite histogram is largely redundant with the waveform and parade already in the panel — same tonal distribution, one axis collapsed — and it is the expensive half: a new mode, new canvas sizing, new meta strings, new digest pins, all inside a BOOT-resident module with under a kilobyte of headroom. Keep the half that has no substitute anywhere in the app: the TEXT statistics block (mean/median/std dev/black point/white point/clipped-shadow and clipped-highlight percentages at the established 2/255 and 253/255 thresholds from agentImageInspection.ts:329-330) plus a live region and a role='img' on the canvas. That is the part a sighted user cannot get from the glow and a screen-reader user cannot get at all, and it is S-to-M, not L. Also fix the title before this goes anywhere — 'no histogram anywhere in the human UI' is contradicted by ToneWidgets.tsx:418, and a proposal that misstates the current state invites re-litigation. If the statistics pass still moves BOOT, make ScopesPanel lazy() like its two neighbours rather than repricing the budget (check-bundle-budget.ts:87-92 says BOOT is the number to defend hardest).

*Files:* `src/ui/panels/ScopesPanel.tsx`, `src/lib/scopes.ts`, `src/engine/histogram.ts`, `src/ui/panels/properties/ToneWidgets.tsx`, `src/model/Histogram.ts`

**Scopes and histogram are locked to the whole composite and cannot read a selection** · M/medium · _revise_

`ScopesPanel.tsx:80` calls `bridge.captureCompositeSample(SAMPLE_MAX_EDGE)` and nothing else. There is no scope, no mode, no toggle for the active selection — so the operator who has just lassoed a face, a sky, or a colour cast has no way to read *that region's* tone, which is the single most common reason to consult a scope during a correction. The document's selection is in scope for every other subsystem: `document.selection` drives `Compositor.compositeVariant`'s cache key (`Compositor.ts:972`), and `CanvasView.tsx:4306-4312` already builds a selection-restricted inspection sample by calling `maskAgentImageInspectionSelectionSample` (`src/ui/canvas/agentImageInspectionSample.ts:44-70`), a pure, unit-tested function that resamples the selection onto the downsampled grid and multiplies feather coverage into alpha. The agent can ask for `scope: 'selection'`; the human cannot. Note the interlock with idea 1: wiring that masker into the Scopes panel today would do literally nothing visible, because it encodes the selection into the alpha channel and `src/lib/scopes.ts` discards alpha — so alpha-awareness is the prerequisite, and once it lands, selection scoping is nearly free.

*Proposal.* Add a Composite / Selection scope toggle to the Scopes panel, disabled with an honest reason when `document.selection?.bounds` is absent. In selection mode, pass the captured sample through `maskAgentImageInspectionSelectionSample(sample, document.width, document.height, selection)` before `buildScope`, so feathered edges contribute partial coverage exactly as they do for agent inspection. Extend `scopeSampleMeta` to name the scope and the covered-pixel count so the readout and the copy summary stay truthful about what was measured. Apply the same toggle to the histogram mode from idea 2 — a selection histogram is the classic 'set the black point on the shadow region' tool. Keep the masking helper's current home or hoist it to `src/lib/` if the bundle measurement demands it; it has no DOM or GL dependency.

*Skeptic.* Revise, and sequence it explicitly behind idea 1. The proposal is honest that this is a no-op without alpha-awareness, which is correct — but that makes it a dependent follow-on, not a parallel lane item, and it should be specified as such so a lane cannot pick it up standalone and ship a toggle that changes nothing. Two conditions on the brief: (a) hoist the pure masker to src/lib/ up front rather than 'if the bundle measurement demands it' — the neighbouring comment at agentImageInspectionSample.ts:71-74 records that this file's placement was a deliberate chunking decision, so importing it into a boot-resident panel is the default-wrong move and should not be left to a post-hoc measurement; (b) drop the 'apply the same toggle to the histogram mode from idea 2' clause, since I am recommending idea 2's histogram mode be cut. Effort M and impact medium are both honest — this is the one item in the lane where I have no quarrel with the sizing.

*Files:* `src/ui/panels/ScopesPanel.tsx`, `src/ui/canvas/agentImageInspectionSample.ts`, `src/lib/scopes.ts`, `src/ui/panels/ScopesPanel.test.tsx`

**The Properties histogram is blank on adjustment layers, and Auto Levels/Color/Contrast/WB silently do nothing there** · S/medium · _revise_

`Compositor.captureLayerHistogram` returns `null` at `src/engine/Compositor.ts:2241-2243` for any `layer.type !== 'raster'`. `LayerType` is `'raster' | 'group' | 'adjustment'` (`src/model/types.ts:64`), so selecting an adjustment layer kills the histogram. `PropertiesPanel.tsx:572-584` feeds that `null` straight into the Histogram disclosure at 1288-1296, which renders unconditionally: select a Curves or Levels adjustment layer — the primary non-destructive tone workflow this whole editor is built around — and the panel shows a 'Histogram / Tone readout' section containing an empty graph and the summary 'Tone readout' with no explanation. The user is asked to place a curve against a blank backdrop. It gets worse downstream: `buildAutoNode` in `src/state/editorStore.ts:1888-1902` fetches the same histogram and, when it is null or empty, `return`s with no toast, no disabled state and no message — so Image ▸ Auto Levels, Auto Color, Auto Contrast and Auto White Balance (PLAN.md:200-205) are silent no-ops whenever an adjustment layer is active. The user clicks a menu item and nothing happens, with no feedback distinguishing 'not applicable here' from 'broken'. Even on a raster layer the reading is misleading: `captureLayerHistogram` samples the layer's own texture with its effects applied, ignoring its opacity, blend mode, mask, and every layer above and below it, so the 'Histogram' is never the histogram of what is on screen.

*Proposal.* Two fixes, one small and one structural. (1) Stop lying by omission: when `captureHistogram` returns null, the disclosure summary and body must say which layer type has no per-layer histogram and why, and the four Auto commands must be disabled with a `disabledReason` in the menu (the pattern already exists — see `LayersPanel.tsx:292-295`) or emit a toast, instead of returning silently from `buildAutoNode`. (2) Give the histogram a scope selector — Layer / Composite — where Composite reads the same downsampled `captureCompositeSample` the Scopes panel uses and so is defined for every layer type, including adjustment layers, and matches what the canvas shows. That makes the Curves backdrop meaningful under an adjustment layer and unifies the tone readout with ideas 2 and 3 rather than adding a third histogram path.

*Skeptic.* Revise by splitting and shrinking. Part 1 is worth doing and is S, not M: give the four Auto commands a histogram-aware disabled state or a toast, and give the disclosure honest copy when captureHistogram returns null. Two cautions the proposal gets right and must keep: the command ids are pinned byte-for-byte at editorCommandCatalogPin.ts:149, so add a disabled state without touching id or title; and MenuBar items today carry only `disabled`, not `disabledReason` — the LayersPanel.tsx:292-295 pattern cited is a context-menu pattern, so this needs new MenuBar plumbing or a toast instead. Prefer the toast; it is smaller and does not widen a pinned surface. Part 2 should be deleted from this proposal outright — it duplicates idea 2's composite readback in a third location, and the proposal's own risk note concedes the Auto path must stay on the layer histogram anyway, which strips most of the motivation. Impact drops from high to medium: the silent no-op is real but recoverable, and the blank graph sits behind a disclosure that ships closed.

*Files:* `src/ui/panels/PropertiesPanel.tsx`, `src/engine/Compositor.ts`, `src/state/editorStore.ts`, `src/ui/panels/properties/ToneWidgets.tsx`

### Projects library, storage attribution and quota

**Deleting projects frees zero bytes until the next page load** · M/high · _revise_

Every tile-dropping mutation writes to the deletion journal instead of deleting: `deleteProjectWithTileIntegrity` (src/lib/library/libraryDb.ts:891-913) and `mutateProjectTileReferences` call `journalDroppedTiles`, and physical removal happens only inside `reconcileProjectDocumentTileIntegrity` (src/lib/library/projectDocuments.ts:763-789), which drains `claimTileDeletion` in a bounded FIFO at :777. `grep -rn "claimTileDeletion" src/` returns exactly one non-test caller, and `grep -rn "reconcileProjectDocumentTileIntegrity" src/` returns exactly one non-test caller: `src/state/libraryStore.ts:354-363`, fire-and-forget inside `hydrateLibrary`. `hydrateLibrary` is itself gated at `src/ui/hub/ProjectsSection.tsx:282-286` on `hydrationStatus === 'loading' && !hydrated`, so it runs once per page load. Consequence: a user who deletes a 2 GB project to unblock a save gets nothing back. The device-storage meter (ProjectDetail.tsx:1502) still reports the bytes, and — worse — `aggregateSnapshotBytes` (projectDocuments.ts:286-296) reads the tile records directly, so the 512 MB `MAX_PROJECT_SNAPSHOT_AGGREGATE_BYTES` gate that produced the 'blocked' decision keeps counting the deleted project's tiles. Even after a reload, `TILE_EXPLICIT_DELETE_GRACE_MS = 60 s` (src/lib/library/tileIntegrity.ts:13) delays it further, and a single failed physical delete `throw`s out of the loop at projectDocuments.ts:783, stranding the rest of the queue until the load after that.

*Proposal.* Make reclamation an in-session operation. (1) Add `drainProjectDocumentTileDeletions(now)` — the claim/delete/complete loop of projectDocuments.ts:775-786 split out of the inventory+repair pass — and have it swallow-and-record a failed claim (`failTileDeletion` then `continue`) so one bad tile no longer strands the queue; keep the strict-throwing behaviour for the hydrate-time reconcile only. (2) Schedule a debounced drain from `libraryStore` after any mutation that journals tiles (`deleteProject`, `removeProjectDocument`, version push/restore) — a coalescing timer set past `TILE_EXPLICIT_DELETE_GRACE_MS`, so a burst of deletes drains once. (3) Return `{pendingCount, pendingBytes}` from the journal (join the maintenance rows against `snapshotStore.loadDocuments()` for bytes) and surface it as an honest 'N MB pending cleanup' line plus a manual 'Free up space now' button in the analytics strip next to the meter (ProjectDetail.tsx:1502-1524), so the number the user sees is explained rather than mysterious. (4) Re-run the meter effect (ProjectDetail.tsx:376-386) after a drain completes so the figure visibly drops.

*Skeptic.* Two corrections before this ships. (1) The severity claim 'runs once per page load' is false: `hydrateLibrary` has no internal hydrated-guard (src/state/libraryStore.ts:338), and three call sites invoke it unconditionally — src/ui/canvas/CanvasView.tsx:1349, src/ui/panels/AutomationPanel.tsx:1547, src/ui/automation/automationProjectCommands.ts:45 — so the drain does re-fire on some flows. The honest defect is narrower and still worth fixing: no drain is scheduled by the mutation that journals the tiles, so reclamation is incidental rather than caused. Rewrite the problem statement to that, or a reviewer will find the counterexample and discount the whole item. (2) Cut part (3). A 'pending cleanup' row bolted onto ProjectDetail.tsx:1502-1524 duplicates the surface idea 3 is proposing; ship parts (1), (2) and (4) — the extracted lenient drain, the debounced post-mutation scheduler past the 60 s grace, and the meter refresh — and let the pending-bytes readout land once, in the storage view. So scoped, M is honest; with the UI row it was drifting to L. The stated risk is the right one: keep two entry points so the strict contract documented at projectDocuments.ts:759-762 stays intact, and mutation-audit that the strict path still goes red.

*Files:* `src/lib/library/projectDocuments.ts`, `src/lib/library/tileIntegrity.ts`, `src/lib/library/libraryDb.ts`, `src/state/libraryStore.ts`, `src/ui/projects/ProjectDetail.tsx`

**Every size figure in the app omits archived version tiles** · M/high · _revise_

`snapshotBytesForRefs` (src/lib/library/projectDocuments.ts:520-556) builds its id set from `ref.source.tileDocumentId` only (:526-530). The deletion journal's own authority disagrees: `collectDocumentTileIds` (src/lib/library/tileIntegrity.ts:146-153) is documented as collecting 'snapshot heads and every retained version' and iterates `document.versions ?? []`. Tiles are keyed `${documentId}:${layerId}:${col}:${row}` (src/lib/tileStore.ts:88) and each version carries its own `tileDocumentId` (types.ts LibraryDocumentVersion; pushed at libraryDb.ts:724-748), so there is no dedupe — every retained version is a full physical copy. With `MAX_DOCUMENT_VERSIONS = 5` (libraryDb.ts:74), a fully-versioned document's true residency is up to 6x what 'Size here' reports (ProjectDetail.tsx:1497) and what `automationProjectAnalytics` hands an agent (src/ui/automation/automationProjectCommands.ts:126-133). The irony is that the version popover already prints each version's `estimatedBytes` (ProjectDetail.tsx:1424) — the bytes are on screen, they are just excluded from the total. Separately, the hub's 'Size' sort (src/ui/hub/ProjectsSection.tsx:25) runs on `projectMetadataBytes` (src/ui/projects/browserModel.ts:120), i.e. JSON + thumbnails capped at 4 MiB, so a 3-document project of thumbnails can outrank a 400 MB snapshot project — the one control labelled 'Size' cannot see the bytes that matter. That comparator also calls `TextEncoder().encode(JSON.stringify(project))` (libraryDb.ts:244-254) twice per comparison inside an unmemoized `visibleProjects` expression (ProjectsSection.tsx:291), so every `createName` keystroke, `dropTargetId` change, and `ingestProgress` tick (state at :94-113) re-serializes the whole library.

*Proposal.* Add `src/lib/library/storageAttribution.ts` with a clean IO/pure split: one `snapshotStore.loadDocuments()` pass yields `Map<tileDocumentId, bytes>`, and a pure `attributeSnapshotBytes(projects, bytesById)` returns per-project `{headBytes, versionBytes, metadataBytes, totalBytes}` plus a top-level `unattributedBytes` (records referenced by no project). Derive the id sets from the existing `collectDocumentTileIds` so the accounting and the GC can never disagree again — that shared call is the actual fix. Reimplement `snapshotBytesForRefs` as a thin wrapper over it (keeping its `null`-on-unavailable contract) so ProjectDetail and `automationProjectAnalytics` become correct with no call-site change, and widen the automation result to `{headBytes, versionBytes}` so an agent can say 'history is 80% of this project'. Split 'Size here' into a total with a 'N MB in N saved versions' sub-line. Then give `sortProjects` an optional `sizeBytes: ReadonlyMap<string, number>` argument (falling back to today's metadata figure when absent, so existing callers and browserModel.test.ts:73-80 compile) and have ProjectsSection pass the attribution map from a `useMemo` — which also kills the per-render re-serialization.

*Skeptic.* Split this. The byte-accounting fix — derive the id set from `collectDocumentTileIds` so accounting and GC share one authority, keep the `null`-on-unavailable contract, add the 'N MB in N saved versions' sub-line, widen the automation result — is a straight correctness fix and is closer to S/M. The `sortProjects` change is a different kind of decision and should not ride along: src/ui/projects/browserModel.ts:101-102 documents the current semantics deliberately ('never the async on-device snapshot bytes'), and src/ui/hub/ProjectsSection.tsx:17-19 repeats it in the sort-option comment. Reversing a twice-documented choice, and making a hub sort depend on an async IndexedDB pass, is a design call that needs its own justification — not a footnote on a bug fix. Also correct the perf claim: `projectMetadataBytes` is only invoked in the `case 'size'` branch (browserModel.ts:120), so the unmemoized `visibleProjects` at ProjectsSection.tsx:291 re-serializes the library on every keystroke ONLY when the user has selected Size sort, not by default. As written the claim overstates a real but conditional cost. Ship this before ideas 3 and 4; both are unsound on head-only sums.

*Files:* `src/lib/library/projectDocuments.ts`, `src/lib/library/tileIntegrity.ts`, `src/lib/library/projectStats.ts`, `src/ui/projects/browserModel.ts`, `src/ui/hub/ProjectsSection.tsx`, `src/ui/projects/ProjectDetail.tsx`, `src/ui/automation/automationProjectCommands.ts`, `src/ui/automation/librarySummaries.ts`

**A storage view for the library, against the ceiling that actually blocks saves** · M/high · _revise_

The meter answers a question the user cannot act on. It reports the whole origin's usage/quota from `navigator.storage.estimate()` (src/lib/library/storageUsage.ts:25-43), rendered once, inside one project's detail pane (ProjectDetail.tsx:1502-1524) — so it is only visible when you have already drilled into a project, and it attributes nothing. The origin holds at least nine IndexedDB databases (`gimpshop-library`, `gimpshop-library-tiles`, `gimpshop-tile-checkpoints`, `gimpshop-generated-references`, `gimpshop-agent-run-history`, `gimpshop-spatial-masks`, `gimpshop-automation-jobs`, `gimpshop-automation-memory`, `gimpshop-creative-studio`), two of which carry independent 512 MB budgets (projectDocuments.ts:49, sessionRecovery.ts:129). Worse, the ceiling shown is the wrong one: what actually refuses a save is `MAX_PROJECT_SNAPSHOT_AGGREGATE_BYTES` via `assessProjectSnapshotCapacity` (projectDocuments.ts:341-376), read only at save time from ProjectDetail.tsx:467 / ProjectPanel.tsx:170,:191 / useDocumentIO.ts:2692. On a machine with a 20 GB quota the meter can read 3% while the next 'Save version' is `blocked` — the user is told they have space and then refused. `storageMeterMeta` also renders '0 B / 0 B, 0%' when `estimate()` reports zeros, because `clampBytes` (storageUsage.ts:76-78) turns unknown into zero and `ProjectDetail.tsx:800` gates only on `storage !== null`. And nothing in the app ever calls `navigator.storage.persist()`, so this entirely-IndexedDB-resident library sits in the browser's evictable best-effort bucket.

*Proposal.* A Storage view for the library, fed by idea 2's attribution map, reachable from the hub rather than buried in one project: (a) a primary meter of aggregate snapshot bytes against the 512 MB snapshot budget — the number that gates saves — with the origin estimate as a secondary line; (b) a largest-first table of projects with per-project bars and the head/version split, each row clicking through to that project; (c) an explicit residual row, originUsage minus attributedBytes, labelled 'Other GIMPshop data (crash recovery, agent runs, generated references)' so the unexplained remainder is named instead of silently inflating the total; (d) idea 1's 'pending cleanup' row with the drain button; (e) a 'Keep this library on device' control calling `navigator.storage.persist()` with `persisted()` state, since without it the browser may evict the only copy of the user's projects. Hide the origin meter when `quotaBytes <= 0` instead of drawing 0 B / 0 B — make `storageMeterMeta` return `null` for an unusable quota rather than teaching `clampBytes` to lie. Placement: a collapsible 'Storage' disclosure in the Projects section header keeps `HUB_SECTION_METAS` (src/ui/hub/hubModel.ts:27-31) and its roving-focus rail contract untouched, which is cheaper than a fourth rail section.

*Skeptic.* Trim hard before this is worth an L. Three of the five parts are self-justifying and cheap: (a) a meter against the 512 MB snapshot budget — the ceiling that actually refuses the save — with the origin estimate demoted to a secondary line; (e) the `persist()` control, which is the only item here that protects data rather than describing it, and is absent from the entire codebase; and the zero-quota fix. Those are M together. The largest-first attribution table with per-project bars, click-through and a computed residual row is the speculative half, it is strictly downstream of idea 2, and it makes this the third link in a serial chain in a repo whose working agreement is one milestone at a time — defer it to a follow-up rather than blocking the persist() fix behind it. Also drop src/ui/hub/hubModel.ts from the file list: the proposal's own placement argument is that HUB_SECTION_METAS (:27-31) stays untouched, so listing the file contradicts the plan and invites a lane to edit the roving-focus rail contract. Keep the stated constraint that `persist()` is user-initiated only — it prompts in some engines.

*Files:* `src/lib/library/storageUsage.ts`, `src/ui/hub/ProjectsSection.tsx`, `src/ui/hub/hubModel.ts`, `src/ui/projects/ProjectDetail.tsx`, `src/lib/library/projectDocuments.ts`

**No way to reclaim: versions cannot be deleted and projects cannot be acted on in bulk** · XL/high · _revise_

A storage view is only actionable if there is something to press. Today the largest reclaimable class of bytes has no delete path at all: `grep -rn "deleteProjectDocumentVersion|removeVersion|discardVersion|version-delete|forgetVersion" src/` returns zero hits. The version popover (src/ui/projects/ProjectDetail.tsx:1382-1462) shows each version's size (:1424) and offers only 'Open a copy' (:1432) and 'Restore' (:1442); the only way a version ever leaves disk is being pushed out as the 6th by `pushProjectDocumentVersion` (src/lib/library/libraryDb.ts:738). So a user can read '184 MB' off five versions and has no button that removes them. The action that creates them — 'Save version' in `src/ui/panels/ProjectPanel.tsx:92,:329` — quotes no cost either. At the library level there is no multi-select: `ProjectsSection.tsx:94-113` holds sort/color/create/drag state and no selection set, `ProjectCard.tsx` renders no checkbox, and deletion is one project at a time from inside detail (`confirmDelete`, ProjectDetail.tsx:826+). The bulk operations that do exist are all single-project and document-scoped — 'Remove rejects' (ProjectDetail.tsx:1139-1147), `batchExport.ts`'s 'Export all documents (PNG)', and `bulkIngest.ts` on the way in. Cleaning up ten stale projects is ten drill-in/confirm/back cycles.

*Proposal.* Two reclaim primitives plus the selection model they need. (1) `pruneProjectDocumentVersions(projectId, refId, versionIds)` in `libraryDb.ts`, built on the existing `mutateProjectTileReferences` tile-aware path with reason `'version-eviction'`, so dropped version tiles land in the same fenced deletion journal that `deleteProjectWithTileIntegrity` (:891-913) uses — never a direct `deleteProjectDocumentSnapshot`. Expose it as a per-version delete button, a per-document 'Keep only the latest', and a per-project 'Discard all saved versions (N MB)' whose byte figure comes from idea 2's `versionBytes`. (2) Multi-select in the hub grid: a `Set<string>` in ProjectsSection, a checkbox affordance on `ProjectCard`, shift-range and Cmd/Ctrl-click, a selection action bar offering Delete (one confirm quoting total reclaimable bytes), Set color, Discard versions, and Export archive, with a pure `browserModel.ts` helper for range selection over the currently visible (sorted+filtered) order so the behaviour is node-testable. Selection is view state, not persisted, and clears on filter/sort change.

*Skeptic.* L is not honest — this is two features. Split and sequence. (1) `pruneProjectDocumentVersions` on the existing `mutateProjectTileReferences` path with reason 'version-eviction' (libraryDb.ts:646-667 already journals through the fenced route, so this is a genuinely small, correct addition), exposed as per-version delete, 'Keep only the latest', and a per-project 'Discard all saved versions (N MB)'. That is M, it is the largest reclaimable byte class, and it is the thing ideas 1 and 3 need the user to be able to press — ship it first. (2) Hub multi-select with shift-range, Cmd/Ctrl-click, a selection action bar and four bulk actions is L on its own and is the riskiest item in the lane: it rewrites the grid's keyboard and focus model and sits on the `data-project-card` e2e contract (ProjectsSection.tsx:133). Note also that IMP8 established hub view state as deliberately ephemeral (ProjectsSection.tsx:90-95), so a selection model needs to respect that, and PLAN.md:5119-5120 shows this grid has already had additions rejected — it needs its own justification, not a ride on the reclaim primitive. Bulk delete should not land before idea 1's debounced drain, or a 20-project delete lands 20 undrained journals at once.

*Files:* `src/lib/library/libraryDb.ts`, `src/state/libraryStore.ts`, `src/ui/projects/ProjectDetail.tsx`, `src/ui/projects/browserModel.ts`, `src/ui/hub/ProjectsSection.tsx`, `src/ui/projects/ProjectCard.tsx`, `src/ui/panels/ProjectPanel.tsx`

## The cross-cutting finding: the sidecar is invisible outside the Layers panel

This is the one conclusion no single lane could reach, and it is not the one the completeness critic
proposed — it is what survived after three independent lenses (feasibility, value, safety/privacy)
were pointed at that proposal and allowed to refute it.

`Layer.ts:984-990` is explicit that a text or shape layer **stays `type: 'raster'`** and carries its
live content as a detachable sidecar (`text?: TextContent`, `vector?: VectorContent`). Exactly one
surface in the product reads that sidecar when deciding what a layer *is*: the Layers panel, which
renders a Type icon at `LayersPanel.tsx:162` and gates five quick actions on `layer.text` at
`:337-361`. Every other place that resolves "which layer may I write to" tests `type === 'raster'`
and stops:

| Resolver | Test | Consequence |
| --- | --- | --- |
| `src/ui/canvas/hooks/useDrawableTarget.ts:9-12` | `layer?.type === 'raster' && !layer.locked` | Every human pixel gesture — brush, pencil, eraser, smudge, clone, heal, dodge/burn, blur — paints onto live type. |
| `src/lib/automation/agent/agentRecipeActionExecution.ts:79` | `layer.type === 'raster' ? layer : 'target-incompatible'` | `apply_portable_look` accepts a live text layer as plain pixels. |
| `src/lib/automation/agent/agentDocumentGraph.ts:47` | `LayerType = 'raster' \| 'group' \| 'adjustment'` | The model cannot tell live type from baked pixels at all. |

What makes the first row worse than a missing guard is the invariant sitting directly underneath it.
`renderTextLayerPixels` (`editorStore.ts:1209-1224`) calls `clearLayer(layer.id)` and re-uploads the
**whole** texture from the sidecar — and the comment on the very next line states the rule as a
deliberate correctness anchor: *"the sidecar and the layer texture may never disagree in a committed
document."* That invariant is right. Its consequence, unguarded, is that paint applied to a live text
layer is discarded the moment anyone edits the type — and since the re-render runs in the undo phase
too, **Ctrl+Z does not bring it back**.

The repo already knows this hazard and refuses it twice, in two different places, for the same reason:

- Replace Contents throws *"Rasterize the text or shape layer before replacing its contents"* —
  `useDocumentIO.ts:2902-2906`, with the reasoning written out and recorded at `PLAN.md:8501`.
- Smart Objects refuse brush/pencil/eraser at the gesture, and `useCanvasInteraction.ts:215-224`
  explains *why* at the gesture rather than in the target resolver: *"returning no target would refuse
  silently, and Photoshop tells you why and offers the way out."*

So the fix is not new machinery. It is widening a refusal seam that already exists, with copy that
already ships, to the layer class that is currently the *least* protected raster layer in the editor —
and `convertToSmartObject` refuses text/vector layers outright (`editorStore.ts:3952-3955`), so the
user cannot even opt into the guard that does exist.

### What the three lenses changed about it

- **Privacy (holds).** A three-value `contentKind` on the agent wire leaks no glyphs — it is the same
  shape as the already-allowlisted `effectTypes` closed enum (`agentDocumentGraph.ts:56`, gated by
  `SAFE_TYPE` at `:29`, re-validated on return at `:455`). But ADR 0004 `:106-110` and
  `docs/manual/performance-and-privacy.md:481` enumerate what crosses the boundary in authoritative
  prose and must be **amended, not silently widened**.
- **Value (halved the claim).** The critic's headline — the model "hallucinates a raster edit" on
  *"fix the headline typo"* — does not survive contact. There is no text-editing verb at all:
  `AGENT_TOOL_NAMES` carries one text entry, `gimpshop.add_text_layer`, and
  `agentCommandParityDecisions.ts:697-702` records the rationale *"the harness only creates text."*
  The request dead-ends in capability-gap with or without the field. The field buys a **sooner and
  more legible refusal**, not a correctness fix.
- **Safety (refuted half of it outright).** The proposed *"this detaches live text and cannot be
  undone"* warning would describe an impossible event. Only two paths clear a sidecar
  (`editorStore.ts:4394`, `:4717`); both already warn; the vector one is classified `reversible-edit`
  with the written rationale *"Undo restores the sidecar."* And `runDocumentCommand` captures whole
  immutable Documents (`:1768-1778`) over a copy-on-write mutation, so plain Ctrl+Z genuinely restores
  live type. The agent cannot reach either path anyway — both rasterize commands are `manual-only`
  (`agentCommandParityDecisions.ts:619`, `:624`).

**Net:** ship the read-side field and the `agentRecipeActionExecution.ts:79` guard; cut the
AgentDiffViewer banner entirely. Roughly one lane, not the sweep headline the critic made it — but
paired with the human-paint guard above it, the *theme* is the sweep headline, because it is one
blind spot expressed in three subsystems.

## Where the sweep corrected itself

Recording these matters more than the rankings do: they are the evidence the verification layers were
load-bearing rather than ceremonial.

**The critic's challenge to agent rank 9 was itself stale.** The completeness critic argued that
*"Put the agentic and shipped artifacts under CI"* must be sequenced behind the Agent Run browser
suite that `PLAN.md:7621` records as red on `main` (2026-08-17) — "unscoped, unowned work". A
dedicated verifier found that suite has been **green since 2026-08-20**: the shared
`openAgentRunLedger`/`closeAgentRunLedger` helpers are on `main` at
`tests/e2e/agent-run.browser.spec.ts:285`, the one spec left red on purpose was settled by
re-authoring the goal (`:5479` now reads "add a mask from the **active** selection **to the active
layer**", the exact phrasing `agentExecutionPolicy.ts:1292` demands), and three later milestones
record the outcome independently — `PLAN.md:9475` (IMP57, 87/87), `:9548` (IMP58), `:9604` (IMP59).
The prerequisite was scoped, owned, done and recorded four days before the sweep ran.

The same verifier did sustain the challenge's *sizing* objection, and unbundled the item into three
pieces of very different size:

- **XS — the Windows prefix.** Real, but mis-cited: `playwright.agentic.config.ts:38`, not `:44`. The
  fix is already a house idiom with written rationale at `playwright.agent.config.ts:29-43`. The same
  defect survives at `package.json:22,34,35`.
- **XS — doc drift nobody had noticed.** `docs/agents/e2e-discipline.md:8` asserts "**Five** config
  files sit at the repo root" and its table omits the agentic suite. Six exist. The document CI treats
  as the e2e contract does not know about the artifact the item wants gated.
- **S/M — the CI wiring.** Honest added cost is ~5–8 min: one genuinely new agentic build plus 14
  serial tests. The `:shipped` half is cheaper than claimed because CI already produces `dist/` and
  could preview it instead of rebuilding.

**The one outright drop.** Across 129 proposals the skeptics dropped exactly one: a live expiry timer
on the trust dial. The reasoning is worth keeping — `AGENT_OPERATION_ALLOWLIST_GRANT_MAX_AGE_MS` is 30
minutes and a run lasts seconds to minutes, so a countdown would read "Expires in 29 minutes"
essentially always, and so cannot inform the decision it exists to inform.

**A circularity artifact, noted for honesty.** The `contentKind` value lens observed that the critic's
paragraph was "verbatim from `.codex/north-star-ux-agent-improvements.md:504`". That is this document:
the critic's output had already been committed before the cross-cut round ran, so the lens rediscovered
it as prior art. It is an artifact of the commit order, not independent corroboration, and should not
be read as two sources agreeing.

## What to ship first

Revised against the verification rounds, not the critic's original list.

1. **Stop the two places the app instructs users to destroy their own data** (UX 4, M). Irreversible
   loss of uniquely-held data outranks everything else here, and it is a decoupling of dismissal from
   destruction at `CanvasView.tsx:7447` plus one rewritten tooltip at `autosaveStatus.ts:196-200`. No
   dependencies. All six e2e specs drive the explicit Discard button, so none of them break.
2. **`pointerPressure()`** (UX 1, S). Every mouse and non-pressure-touch user paints at half the
   configured brush size and half the flow, against a cursor ring drawn at full size and a manual that
   promises the opposite. Independent of item 1 — ship in parallel if two lanes are available.
3. **The sidecar blind spot, human half first** (S). Widen the existing gesture refusal in
   `useCanvasInteraction.ts:215-224` to layers carrying `text`/`vector`, reusing the Smart Object
   toast shape and the Replace Contents wording. Then, as a separate lane, the agent half: the
   `agentRecipeActionExecution.ts:79` guard and the read-side `contentKind` field — sequenced **after**
   the `agentProviderTurn.ts:125` instruction fix, whose widened wire-key contract test
   (`agentProviderTurn.test.ts:311`) is what forces the new field to be taught rather than silently
   added, and **before** the stored-run-row work, since widening the graph changes `graphDigest`.

The ordering dependency in item 3 is the only real one in the document. Everything else in both
rankings is independent and can be lane-parallelised under the repo's one-worktree-per-lane rule —
with one exception worth repeating: the three export proposals all rewrite `ExportDialog.tsx` queue
state and **must** be one spec, or they will collide on merge.

## Appendix — every surviving proposal, by lane

The 109 survivors of the original 28 lanes, with the skeptic's revised sizing. The two recovered
lanes and the three gap lanes are written out in full above and are not repeated here. `E/I` is
effort/impact after revision; `keep` means the skeptic could not improve on the proposal as
written, `revise` means it survived with a changed scope, framing or size.

### Accessibility beyond the existing audit

| Proposal | E/I | Verdict | The defect |
| --- | --- | --- | --- |
| Add a keyboard route to create a Curves control point | S/high | keep | In the Curves widget a new control point can only be created by double-clicking the SVG (`src/ui/panels/properties/ToneWidgets.tsx:222-229`). |
| Ship a numeric geometric selection dialog (Select ▸ Rectangle/Ellipse…) | M/medium | revise | `docs/manual/accessibility.md:223-225` states plainly that freehand and marquee selections are pointer-only: "you cannot drag out a marquee from the keyboard". |
| Announce long CPU ops from an always-mounted canvas live region | M/medium | revise | `CanvasView.tsx:7481-7488` renders the heavy-op busy overlay as `{busyLabel ? <div aria-live="polite" role="status">…</div> : null}` — the region is created together with its text, which the repo's own doctrine (`runWorkspace/RunNarrationLiveRegion.tsx:14-20`, restated in `docs/manual/accessibili… |
| Give the "Agent says" block an on-demand read-out control | S/low | revise | `docs/manual/accessibility.md:443-447` names this gap outright: the streamed "Agent says" text is a labelled `aside`, not a live region, because `runWorkspace/AgentSaysLiveStream.tsx` re-renders on roughly 64 deltas per turn and making it live would be a flood — "there is currently no on-demand w… |

### Adjustments & Properties panel UX

| Proposal | E/I | Verdict | The defect |
| --- | --- | --- | --- |
| Give adjustment parameter number fields the DraftNumberInput contract | M/high | keep | `ScalarSliderControl`'s number box commits on every keystroke: `src/ui/panels/properties/ParamControl.tsx:140` calls `onSet(clampFinite(Number(event.currentTarget.value), spec.min, spec.max))` → `setEffectParam` → `runDocumentCommand('Change effect parameter')`. |
| Give layer-style sliders the preview transaction the effect stack already has | M/high | keep | `LayerStyleSliderControl` (src/ui/panels/PropertiesPanel.tsx:3431-3468) defines `const noop = () => {}` at line 3435 and passes it as both begin and commit to ScrubValue, wires preview={onSet} (line 3450), and gives Slider an onChange={onSet} with no onCommit (line 3457). |
| Make the Levels black/white input and output points numerically editable | S/low | revise | `DualSlider` (src/ui/panels/properties/ToneWidgets.tsx:385-397) renders the Levels Input and Output stop pairs as two bare Sliders plus a read-only formatNumber(values[0]) / formatNumber(values[1]) span — no ScrubValue, no number field, no double-click-to-reset. |

### Agent Run workspace information architecture

| Proposal | E/I | Verdict | The defect |
| --- | --- | --- | --- |
| Give the Watch region the live step log its own summary promises | M/high | keep | The Stream region advertises "Progress, the exact preview, and the live account of each step" (AgentRunStreamRegion.tsx:156, mirrored in docs/manual/agent-run.md:106), but it is structurally handed only `latestTimeline: TimelineEntry / null` (AgentRunStreamRegion.tsx:62) and uses it solely for a … |
| Build the owed "go to the decision" wayfinder as a sticky region rail | L/medium | revise | `focusHandoff.ts:87-105` records an agreed, never-built affordance verbatim: a handoff that returns `"kept-typing"` "should reveal a persistent, focusable 'go to the decision' control rather than force focus... |
| Write an interrupted-run row so a killed run still leaves a receipt | L/medium | revise | `AgentRunWorkspace.tsx:6847` gates the whole history append on `if (stage !== 'finished' && stage !== 'stopped') return;` — history is appended exactly once, at the first terminal stage. |
| Persist one versioned Agent workspace view record instead of two loose keys | S/low | revise | The workspace persists exactly the two least navigational things and forgets everything else. |

### Agent observability and failure forensics

| Proposal | E/I | Verdict | The defect |
| --- | --- | --- | --- |
| Give the run loop's local throws a closed failure-code taxonomy | M/medium | keep | `fixedFailureCode` (src/ui/automation/runWorkspace/copy.ts:484-491) returns a real code only for `AgentCompanionFailureError`; every other throw collapses to the single string `local-action-failed`, which the catch at src/ui/automation/AgentRunWorkspace.tsx:5014-5029 then rewrites to `runPhase + … |
| Persist a durable record for runs that die before their first journal entry | M/high | keep | src/ui/automation/AgentRunWorkspace.tsx:6874-6878 refuses to append a history row when `receipt.journal.length === 0 && receipt.inspections.length === 0`, and src/ui/automation/AgentRunWorkspace.tsx:5586-5589 gates `hasRunReceipt` on the same predicate, which src/ui/automation/runWorkspace/RunRec… |
| Make the operator timeline honest about its 12-entry cap and carry it durably | M/medium | revise | `addTimeline` (src/ui/automation/AgentRunWorkspace.tsx:1143-1153) keeps only `.slice(-12)` entries, and src/ui/automation/runWorkspace/RunReceiptTail.tsx:148-152 labels the disclosure `count={timeline.length} receipts` — so a 32-turn run that emitted 40 timeline events renders "12 receipts" with … |
| Let a downloaded receipt JSON be loaded back into the Replay viewer | S/low | revise | Receipt forensics is one-way. |

### Agent perception of the canvas

| Proposal | E/I | Verdict | The defect |
| --- | --- | --- | --- |
| Echo the measured region into every inspection read result | M/medium | keep | Every agent turn is a stateless single user message — `runOpenAiAutomationInstruction` rebuilds `input` from one instruction per call (responsesProtocol.ts:1007), so `journal` + `readResults` are the model's entire memory. |
| Tell the model which parameter produced the graded outcome | M/medium | revise | `outcomeFeedback` ships signed shortfalls and the system instruction tells the model "Use the shortfall sign and size to choose the corrective parameter; never re-guess blindly" (agentProviderTurn.ts:136). |
| Adopt the A1-F6 vision grid on Agent Run preview parts | XL/medium | revise | Agent Run preview parts are unmarked photographs, so the model must invent document-pixel rects for `inspect_rect` and `request_agent_review.rect` off a ≤1024 px preview using only the numeric mapping in `previewManifest.document` — and grounding is the top agent failure mode this program cites. |
| Stop teaching the model that documentGraph hides effect params | S/high | keep | IMP43 added `effectParams` to every graph layer — always populated (agentDocumentGraph.ts:344), aligned index-for-index with `effectTypes`, and described in the code as "exactly what a `manage_effect` update needs to match the observed stack" (agentDocumentGraph.ts:59-65). |

### Agent test and verification infrastructure

| Proposal | E/I | Verdict | The defect |
| --- | --- | --- | --- |
| Replace substring provider sentinels with a shared provider-traffic ledger | M/medium | revise | The "stays local" fail-closed negatives in the Projects/home-library suites count provider traffic by URL substring: `local-region-cleanup.home-library.spec.ts:196`, `:457` and `:662` increment only when the URL `includes('/__gimpshop/local-ai/')` or lowercases to contain `gemini`, then assert `e… |
| Gate the six-suite Playwright inventory instead of documenting it by hand | M/medium | revise | Six Playwright configs sit at the repo root, but `docs/agents/e2e-discipline.md:8` still opens with "**Five** config files sit at the repo root" and its suite table omits `playwright.agentic.config.ts` entirely — the doc every agent is told to read before touching e2e is wrong about what suites e… |
| Give the agentic and shipped artifacts a CI job of their own | S/high | revise | `.github/workflows/ci.yml` runs `npm run test:e2e` and `npm run test:e2e:agent-run`, plus `npm run privacy:inspect:dist` against the standalone `dist/`. |
| Stamp the proposal's actionId on the Approve control (PLAN's named durable fix) | S/medium | revise | This is the sharpening PLAN.md:7715-7722 explicitly leaves unimplemented. |

### Agent-authoring infrastructure in this repo

| Proposal | E/I | Verdict | The defect |
| --- | --- | --- | --- |
| Gate the agent-playbook index the way docs:check gates the src tree | S/low | revise | docs/agents/ holds seven markdown files but AGENTS.md's "## Agent playbooks" section (AGENTS.md:358-380) and README.md:768 each list only six. |
| Fix the worktree node_modules contradiction and commit `npm run lane:new` | S/medium | revise | CLAUDE.md:28-29 tells the orchestrator to create each lane worktree "with `node_modules` symlinked to the primary checkout". |
| Write the mutation audit down tool-agnostically and give it a harness | S/medium | revise | CLAUDE.md:33-36 makes mutation auditing the way a lane's test claims get verified — "break the source, require the test to go red, restore byte-identically" — and PLAN.md:9759-9765 records it doing real work in IMP59 R4, where replacing PropertiesPanel's `.filter(effect => effect.enabled)` with a… |
| Make the .codex spec anatomy a scaffold instead of a memory test | S/low | revise | docs/agents/spec-authoring.md:8-27 defines an eight-part spec anatomy, but across the 144 committed .codex specs only 44 carry a READ FIRST header, 56 an Acceptance section, and 28 a File ownership block. |

### Batch and multi-image orchestration

| Proposal | E/I | Verdict | The defect |
| --- | --- | --- | --- |
| Seed a fresh reviewed batch from an interrupted batch's remaining targets | L/high | revise | Any per-target throw marks that item `uncertain` (coordinator.ts:830) and transitions the whole job to `interrupted` (:855). |
| Render the per-target ledger in the job row, not only as a CSV download | L/medium | revise | The durable per-target ledger is the only record of which photo diverged, and AutomationJobsDialog.tsx:826-827 states outright that it is never rendered: "Target ledger entries are deliberately read only for this explicit handoff. |
| Expose the adaptive per-image decision that only the integrity checker reads | S/low | revise | Adaptive Batch Treatment gives every photo a *different* result: adaptiveResolver.ts `choose()` (:25-28) maps each photo's own measured opacity onto the envelope bounds, so per-image divergence is the whole point of the feature. |
| Give the recipe lane the target subset its own validator already accepts | M/high | keep | ProjectAutomationWorkspace.tsx:341 calls `validateProjectAutomationPlan(project, selectedRecipe, variables)` with three arguments, so the recipe lane always falls back to `projectAutomationDocumentRefIds` — every document in the project (projectAutomationModel.ts:478, :355-358), including ones th… |

### Canvas viewport & navigation

| Proposal | E/I | Verdict | The defect |
| --- | --- | --- | --- |
| Fix the wheel-zoom pipeline: non-passive listener + deltaMode normalization | M/high | keep | `onWheel` (useCanvasInteraction.ts:5290-5301) computes `Math.exp(-event.deltaY * 0.0015)` from the raw deltaY and calls `event.preventDefault()`. |
| Keep the framing when the canvas region resizes instead of pinning top-left | S/medium | revise | `setCanvasSize` (src/state/slices/viewportSlice.ts:125-136) only recomputes the viewport when `pendingInitialFit` is set; otherwise it stores the new `canvasSize` and leaves `panX`/`panY` untouched. |
| Make guide snapping visible and add canvas/selection snap targets | M/medium | revise | `snapLayerOffsetToGuides` (src/lib/guides.ts:212) returns `{ offset, horizontal, vertical }` where the two `LayerGuideSnapMatch` values name the exact guide, the snapped edge ('start'/'center'/'end') and the pixel distance — but the sole call site (useCanvasInteraction.ts:4537-4550) reads only `.… |
| Let Crop and Transform handles snap to guides, not just layer moves | M/low | revise | Guides exist mainly to plan a crop or align a composite, but both of those tools ignore them completely. |

### Command palette, menus and shortcuts

| Proposal | E/I | Verdict | The defect |
| --- | --- | --- | --- |
| Rank the full match set before the palette's 60-row cap | M/medium | keep | `CommandPalette.tsx:103` calls `rankPaletteCommands(commands, query, 60, …)` and then derives everything downstream from that already-truncated array: the group chips (`:104`), the group-scoped list (`:106-109`), the insight strip (`:143`) and the footer (`:142`). |
| Flag browser-reserved chords instead of publishing keys the tab never receives | S/medium | revise | The app publishes Cmd/Ctrl+N (New document), Shift+Cmd/Ctrl+N (New layer) and Cmd/Ctrl+T (Free transform) in three places — `SHORTCUTS` (`src/lib/keymap.ts:69,86`), the cheat sheet (`KEYBOARD_SHORTCUT_SECTIONS`, `keymap.ts:212,241`), and every menu/palette row — and dispatches them at `keymap.ts:… |
| Route the last hardcoded chord literals through shortcutDisplayLabel and pin it | S/medium | keep | Every chord label is meant to be platform-derived via `shortcutDisplayLabel` (`src/lib/keymap.ts:60-63`), but four sites bypass it. |
| Show a palette row's menu route, not just its top-level menu | S/low | revise | `MenuBar.tsx:3427-3463` builds every palette command with `group: menu.label`, and `forEachDropdownLeaf` (`MenuBar.tsx:332-341`) recurses into `item.children` while discarding the submenu labels it walked through. |

### Creative Studio: candidates, council, evaluators

| Proposal | E/I | Verdict | The defect |
| --- | --- | --- | --- |
| Give the keyless council tier a local V2 spec author | XL/medium | revise | Every V2 capability DT1/DT3/DT7 shipped is gated behind a provider call that most users never make. |
| Implement the typography and copy-fit evaluators from the shipped render records | M/medium | revise | `typography` and `copy-fit` are still listed in `DESIGN_EVALUATOR_PENDING_REASONS_V1` (src/lib/automation/studio/evaluators/evaluatorPort.ts:189-194) with the reason "DT1 record: measured line boxes ... |
| Analyse admitted reference pixels locally instead of discarding them | L/medium | revise | The References stage tells the user the truth and it is a bad truth: "V1 binds their digest and metadata; it does not visually analyze reference pixels" (src/ui/creativeStudio/CreativeStudioRoot.tsx:615). |
| Put the measured number in the verification record, not just a verdict word | M/medium | keep | The authority model rests on the person seeing "the exact preview and its verification record" before approving, but the record shows five words and no numbers. |

### Design tokens, theming, density and motion

| Proposal | E/I | Verdict | The defect |
| --- | --- | --- | --- |
| Tokenize the type scale in rem so a UI text-size / density control becomes possible | XL/medium | revise | Every UI label in the app hard-codes a pixel size as a Tailwind arbitrary value: 2,339 `text-[Npx]` classes across 150 `.tsx` files (944 × `text-[11px]`, 863 × `text-[12px]`, 308 × `text-[10px]`, 146 × `text-[13px]`, plus 26 × 9px and 3 × 8px in `ProjectDetail.tsx:1255` / `CullMode.tsx:673`). |
| Add a contrast preference (prefers-contrast + in-app override) composed with light/dark | M/medium | keep | `--border` is the app's workhorse boundary — 1,281 `border-border` usages across 141 files — and it measures 1.34:1 against `--bg-panel` on dark and 1.32:1 on light. |
| Replace the hard-coded black shadow ramp with theme-aware elevation tokens | M/low | revise | Depth is expressed as literal black alpha: 73 `shadow-black/NN` occurrences across 32 files (31 × `/30`, 14 × `/20`, 10 × `/40`, 9 × `/50`, 6 × `/25`, 3 × `/45`), and `AGENTS.md:243-249` codifies the three-tier ramp in exactly that spelling (`shadow-2xl shadow-black/50`, `shadow-xl shadow-black/3… |

### Errors, recovery, autosave and storage limits

| Proposal | E/I | Verdict | The defect |
| --- | --- | --- | --- |
| Make the crash-recovery restore dialog non-destructive and per-tab | M/high | keep | In `CanvasView.tsx:7446-7452` the "Restore previous tabs?" Dialog wires `onOpenChange` so that ANY dismissal runs `discardRecoverySessions()` (3713-3717), which calls `clearRecoverySession` on every record. |
| Report lost-context tabs as unprotected; cite checkpoint age in the reload banner | S/medium | revise | `autosaveRecovery` returns early at `CanvasView.tsx:3481-3485` when `!compositor // compositor.isContextLost()`, and `reportAutosaveOutcome` is only ever called from `sessionRecovery.ts:325`. |
| Request persistent storage and stop advising users to clear site data | M/medium | revise | Every durable artefact in this 100%-client-side editor lives in best-effort IndexedDB — the seven databases catalogued in `src/lib/hosted/localPrivacy.ts:12-27` plus the deliberately-excluded `gimpshop-library`/`gimpshop-library-tiles`. |
| Salvage a partially corrupt .gimpshop instead of refusing the whole project | M/medium | revise | `validateManifestAssets` in `src/lib/project/gimpshop.ts:1024-1059` is an all-or-nothing preflight: one missing ZIP entry throws and the entire project is unopenable, surfacing as a single transient toast (`useDocumentIO.ts:1199,1226`). |

### External tool surface: MCP catalog and command ids

| Proposal | E/I | Verdict | The defect |
| --- | --- | --- | --- |
| Compile-lock the LLM tool surface to the command manifest | M/medium | revise | `AUTOMATION_COMMAND_MANIFEST` has 30 visible-fallback commands and the MCP catalog emits all 30 mechanically, but the provider-facing surface in `llmToolManifest.ts` is a hand-authored list of 19 tools whose converter (`toolCalls.ts:273-378`) emits only 18 distinct commands. |
| Publish the pinned editor-command index as a generated artifact | M/medium | revise | `preview-editor-command` and `run-editor-command` are the two highest-value MCP tools, and their schemas (`mcpToolCatalog.ts:295-306`) describe `id` only as "A pinned editor command id" — the word points at `editorCommandCatalogPin.ts`, whose 423 ids are published nowhere. |
| Show effect class and payload digest on an MCP arrival card | M/high | keep | The whole safety model is "a person loads and runs it there" — the operator in the tab is the gate. |
| Sweep docs/generated for files no generator writes | S/low | revise | `AGENTS.md:349` and `docs/agents/automation-contracts.md` §3 state the binding rule "Regenerate, don't hand-edit `docs/generated/*` and `automation-agent-kit/*`". |

### First-run, empty states and learning

| Proposal | E/I | Verdict | The defect |
| --- | --- | --- | --- |
| Ship the 25-chapter manual in-app behind Help ▸ User Manual | L/high | revise | docs/manual/ is 25 chapters and 15,649 lines of task-shaped learning material that a running user can never reach. |
| Give Try Sample a flawed photographic document, not a rainbow design mock | M/medium | revise | The only "look around before committing your own photo" path opens a synthetic, fully saturated rainbow gradient plate (src/lib/image/sample.ts:268-278 createBackgroundBitmap, plus procedural blooms/hero-card/markers). |
| Illustrate the manual from the existing docs-screenshot harness | M/low | revise | The 25-chapter manual that README's "Start here" sends every new user to contains zero images across 15,649 lines. |

### Goal composition and intent capture

| Proposal | E/I | Verdict | The defect |
| --- | --- | --- | --- |
| Make the goal preflight follow the planner's real admission ladder | L/high | keep | The composer's verdict and the local planner now disagree in the two cases that matter most. |
| Turn the ambiguous verdict into one-click disambiguation | S/medium | revise | `matchAgentLocalPlannerGoalV1` returns `{kind:'ambiguous', intentIds}` -- the exact tied intents (`agentLocalPlannerLexicon.ts:592`) -- and clause synthesis returns `{kind:'clause-ambiguous', clauseText, intentIds}`. |
| Teach the goal preflight the user's own operation policy | M/medium | revise | A user can set an operation class to `block` in `AgentOperationPolicyEditor.tsx`, and `AgentRunWorkspace.tsx:4014-4018` then refuses the matching proposal at validation -- after consent, a turn, and (on the Gemini source) a provider request. |
| Stop the goal box silently swallowing a pasted brief | M/medium | revise | `GoalComposer.tsx:329` sets `maxLength={2000}` on the textarea, so pasting a longer brief (a client email, a shot list) is truncated by the browser with no signal at all. |

### History, undo and time-travel UX

| Proposal | E/I | Verdict | The defect |
| --- | --- | --- | --- |
| Map the history scrub preview onto the document rect, not the whole viewport | S/medium | revise | The IMP26 scrub preview is rendered as `<img className="pointer-events-none absolute inset-0 z-[4] h-full w-full object-contain bg-canvas">` at src/ui/canvas/CanvasView.tsx:6951-6959. |
| Make named snapshots outrank unbookmarked states in history trimming | M/medium | revise | A history bookmark claims to be the way to "return to a retained timeline state quickly" (HistoryPanel.tsx:568), but it buys the state no protection at all. |
| Give the history timeline one roving tab stop with arrow-key navigation | M/medium | keep | The timeline renders every row as an independently tabbable `<button>` inside a plain `<div className="max-h-[300px] overflow-y-auto …">` (src/ui/panels/HistoryPanel.tsx:459-483) with no list/listbox role, no roving tabindex, and no key handler. |
| Unblock the History recipe recorder when one step in the range is un-mintable | S/medium | keep | `mintHistoryRecipeV1` returns `recipe: null` whenever `blockers.length > 0` (src/lib/automation/recipe/historyRecipeRecorder.ts:113-123), and the dialog opens with the range preset to the entire undo stack (`startIndex 0`, `endIndex commands.length - 1`, HistoryRecipeRecorderDialog.tsx:25-35). |

### Layers panel interaction model

| Proposal | E/I | Verdict | The defect |
| --- | --- | --- | --- |
| Spring-load collapsed groups and make the drop "inside" zone depth-aware | L/medium | revise | `dropPosition` (src/ui/panels/LayersPanel.tsx:205-214) decides "drop inside this group" with a constant `event.clientX - rect.left > 52`, but the row's own content origin is `paddingLeft: 8 + depth * 14 + (clipToBelow ? 8 : 0)` (LayersPanel.tsx:2236). |
| Finish the Layers treegrid keyboard contract: Left/Right, Home/End, keyboard reorder | M/high | keep | The list declares `role="treegrid"` with `aria-multiselectable`, `aria-level` and `aria-expanded` (src/ui/panels/LayersPanel.tsx:1799-1805, 2205-2208), but `handleLayerKeyDown` (LayersPanel.tsx:1173-1220) handles exactly three things: ArrowUp, ArrowDown and Cmd/Ctrl+Space. |
| Fix the layer thumbnail pipeline: per-layer dirty key, aspect, DPR, adjustment glyph | M/medium | revise | The thumbnail effect at src/ui/canvas/CanvasView.tsx:3104-3142 rebuilds every layer's thumbnail whenever `document.revision` changes. |
| Give agents the drag-into-group move: add a reparent action to manage_layer_stack | L/high | revise | `manage_layer_stack`'s `move` action is sibling-only: the schema admits `direction: 'up' / 'down' / 'top' / 'bottom'` (src/lib/automation/agent/agentLayerStack.ts:35, parsed at :70) and the executor's `move()` helper (:81-88) indexes purely into `siblings` — layers sharing the target's `parentId`. |

### Narrow viewport, touch and stylus

| Proposal | E/I | Verdict | The defect |
| --- | --- | --- | --- |
| Normalize pointer pressure by device so a mouse paints the full brush size | M/high | keep | Every paint sample is built as `pressure: event.pressure // 1` at 11 sites in `src/ui/canvas/hooks/useCanvasInteraction.ts` (1429, 1490, 1763, 1797, 2061, 2089, 2123, 2307, 2344, 2424, 2450). |
| Feed coalesced pointer samples into brush strokes for high-rate stylus input | L/low | revise | `onPointerMove` consumes exactly one sample per event (`useCanvasInteraction.ts:1490, 1797, 2123, 2344, 2450`) and `extendBrushStroke` interpolates dabs along a straight line between the previous and current sample (`src/tools/paint/brush.ts:120-130`). |
| Let a tap on the narrow Inspector drawer's scrim dismiss it | S/low | revise | `NarrowPanelDockSheet` renders a full-screen scrim at `src/ui/layout/AppShell.tsx:1333-1339` (`fixed inset-0 z-40 bg-black/45`, pointer-events live while open) that has no `onClick` or `onPointerDown`. |
| Apply coarse-pointer hit targets to the editor chrome, not just the Project Hub | M/medium | revise | The repo already enforces a 40px minimum touch target — but only for the Hub: `tests/e2e/projects-responsive.home-library.spec.ts:52-59` asserts it, and `[@media(pointer:coarse)]` sizing exists in exactly four product files (`ProjectDetail.tsx:895/916/1310/1328`, `CullMode.tsx:490/510/526`, `Proj… |

### Outcome evaluation and the repair loop

| Proposal | E/I | Verdict | The defect |
| --- | --- | --- | --- |
| Persist why the repair loop stopped, and stop labelling give-ups "Repaired" | M/medium | revise | In the default Review Every Change posture the six ADR 0026 terminal outcomes only ever reach `addTimeline('repair-' + outcome, ...)` (src/ui/automation/AgentRunWorkspace.tsx:4903-4910). |
| Fence a byte-identical repair re-attempt before it executes | M/medium | revise | After a proven revert the workspace clears every fence that could recognise a repeat — `rejectedProposalRef.current = null` at AgentRunWorkspace.tsx:4725 and :6219 — and `rejectedProposalRef` only ever fenced *policy-rejected* proposals anyway (its signature is `actionDigest + tool + policy.code`… |
| Make convergence per-assertion, not one summed scalar | L/medium | revise | `agentOutcomeDistanceBpV1` (agentRepairLoop.ts:145-156) sums the miss of every assertion into one number, and `agentRepairDecisionV1` compares only that scalar against the previous attempt (:225-231). |
| Detect the moved goalpost when a re-attempt restates its expectation | S/medium | revise | `agentRepairTargetKeyV1` is the canonicalised expectation text, ranges included (agentRepairLedger.ts:71-75, canonicalAgentOutcomeExpectationV1 at agentOutcomeAssertion.ts:307). |

### Paint tool feel and latency

| Proposal | E/I | Verdict | The defect |
| --- | --- | --- | --- |
| Normalize pointer pressure per device so a mouse paints the full brush size | S/high | revise | Every paint-family tool builds its `BrushSample` as `pressure: event.pressure // 1` (11 sites, `src/ui/canvas/hooks/useCanvasInteraction.ts:1429,1490,1763,1797,2061,2089,2123,2307,2344,2424,2450`). |
| Consume getCoalescedEvents so fast pen and 120 Hz strokes keep their real path | L/medium | revise | `onPointerMove` (`src/ui/canvas/hooks/useCanvasInteraction.ts:4402`) feeds exactly one sample per dispatched event into `continuePaint` (`:4490`), and `continuePaint` (`:1474`) both interpolates dabs and does a full `applyStrokeCoverage` GPU region upload (`:1524`) synchronously on each one. |
| Hoist the per-pixel layer transform out of the stampDab inner loop | S/medium | revise | `stampDab` (`src/tools/paint/brush.ts:254-330`) calls `sourceToDocumentPoint` once per pixel of every dab's bounding box (`:303`), allocating a fresh `{ offset, rotation, size, sourceSize }` geometry literal per pixel, and `sourceToDocumentPoint` itself composes `sourceToLayerPoint` + `layerToDoc… |
| Make the brush ring show the real tip footprint instead of a lying circle | M/medium | revise | `brushCursorMetrics` only sees `brushHardness`/`brushSize`/`liquifySize` (`src/lib/brushCursor.ts:4,11`) and always returns a circle, but `stampDab` shapes the footprint from the active tip: `radiusX *= tip.width/largestTipEdge; radiusY *= tip.height/largestTipEdge` (`src/tools/paint/brush.ts:261… |

### Perceived performance and big-image handling

| Proposal | E/I | Verdict | The defect |
| --- | --- | --- | --- |
| Make the status-bar memory figure agree with the gates that enforce it | M/medium | keep | The "Mem" readout in `StatusBar.tsx:197` (and PerfHud's "Est. |
| Give document open and save the busy affordance heavy CPU ops already have | L/medium | revise | `deferHeavyWork` (CanvasView.tsx:4803-4858) sets a busy label and double-rAF-yields so the overlay at CanvasView.tsx:7481-7488 paints before a long CPU op — but that machinery is a CanvasView-local `useState` and document IO never touches it. |
| Surface why the compositor bailed to a full recomposite | S/low | revise | `planIncrementalComposite` returns a closed 7-value `IncrementalBailReason` (compositeDirtyRegion.ts:39-46) explaining exactly why a document cannot use ADR 0016 incremental compositing, and `Compositor.ts:989-996` reads `plan.mode` and throws `plan.reason` away. |
| Stop charging agent runs a 250 ms spinner yield per heavy op in a hidden tab | M/medium | revise | Every heavy CPU op routes through `deferHeavyWork` (CanvasView.tsx:4803-4858), which yields two animation frames so the busy spinner can paint, with `window.setTimeout(run, 250)` at line 4857 as the fallback "if rAF is paused (backgrounded tab), where the invisible spinner does not matter" (its o… |

### Provider transport, keys and degradation

| Proposal | E/I | Verdict | The defect |
| --- | --- | --- | --- |
| Derive Agent Run status copy from the run's real provider, not "Gemini" | M/high | keep | `src/ui/automation/runWorkspace/copy.ts` hard-codes "Gemini"/"Google" in ~20 operator-facing strings that a BYO-key `openai-browser` run reaches. |
| Give the BYO-key browser turn a client-side deadline | S/medium | keep | Every other provider path enforces a 45 s turn deadline — `agentCompanion.ts:44` (`TURN_TIMEOUT_MS = 45_000`, applied at :502) and `hostedAgentTransport.ts:45,234-237`. |
| Say the key was rejected instead of "the provider is unavailable" | L/high | revise | `failureCodeForStatus` (`agentBrowserProviderTurn.ts:186-190`) folds 401, 403, 404 and every 5xx into one code, and an offline `fetch` TypeError folds into the same one (:196-199). |
| Report the real outcome of Save and Forget for a stored provider key | S/medium | revise | `AgentRunIntakeRegion.tsx:381-392` wraps `setProviderKey` in `try { … } catch { setStatusCode('provider-key-rejected'); }`, and that status renders as "A provider key must be a single unbroken value with no spaces or line breaks" (copy.ts:132-133). |

### Run history, replay, compare and diff

| Proposal | E/I | Verdict | The defect |
| --- | --- | --- | --- |
| Write the outcome verdict to history — nothing produces one today | M/high | keep | `agentOutcomeRecordV1()` (src/lib/automation/agent/agentOutcomeRecord.ts:138), the converter that turns a live outcome evaluation into the durable record, has no production caller — only agentOutcomeRecord.test.ts and agentRunHistoryStore.test.ts import it. |
| Compare Runs refuses every run that made a checkpointed edit | S/high | keep | `decodeRun` in src/lib/automation/agent/agentRunComparison.ts:658-670 reads the whole history entry with `readExactDataRecord(entry, { required: [7 names] })` and no `optional` list. |
| Make the metric comparison measure each run's own effect, not its end level | M/medium | revise | `decodeWholeImageInspection` (src/lib/automation/agent/agentRunComparison.ts:626-651) walks every whole-image reading and keeps only `last`, so `compareInspections` (995-1040) reports two runs' final absolute levels — 'Earlier run 5000 bp · Later run 5200 bp'. |
| Keep the reusable procedure with the stored run, not the live workspace | M/medium | revise | 'Reuse This Run' — Copy/Download Procedure JSON and Save to Skill Library — renders only inside the live run (src/ui/automation/runWorkspace/AgentRunDecisionRegion.tsx:472-486, gated on `terminalStage && hasRunReceipt`) and reads `acceptedMutationLedger`, in-memory workspace state that AgentRunWo… |

### Run transparency: plan, trace, cost

| Proposal | E/I | Verdict | The defect |
| --- | --- | --- | --- |
| Record the provider's own reported token counts as observed run spend | XL/medium | revise | ADR 0025 defines cost budgets as "turns, visual observations, planning rounds, output tokens, and dispatch interval" (docs/adr/0025-cost-budgets-are-not-authority-budgets.md:32-33), but Agent Run never observes what a run actually spent. |
| Show the approved plan's progress instead of deleting the plan on approval | M/medium | revise | Approving a plan makes it invisible. |
| Render the in-flight provider wait the burndown already computes | S/low | revise | While a turn is out, the only in-flight signal is an indeterminate spinner (ActivityIndicator, AgentRunStatusPanel.tsx) whose own docstring concedes "a turn's wall-clock is unbounded, so any percentage here would be invented; the honest quantities live next door". |
| State a finished run's spend where it finished, not only in history | S/medium | keep | The run you just watched tells you less about itself than the same run does once it is filed away. |

### Save, export and format fidelity flows

| Proposal | E/I | Verdict | The defect |
| --- | --- | --- | --- |
| Surface the PSD/ORA fidelity warnings instead of counting them | M/medium | revise | `createPhotoshopDocument` and `createOpenRasterArchive` produce a fully structured `PhotoshopWarning[]` / `OpenRasterWarning[]` — each with a stable code, a written message, a `'lossy' / 'compatibility'` severity, and the layer id/name it applies to. |
| Finish IMP55-B: scaled alpha exports still quantize through canvas2d | L/medium | revise | IMP55-B proved a 2D canvas backing store is premultiplied 8-bit and destroys straight alpha — '25 of 33 straight-alpha samples came back wrong', with error bounded by ≈255/(2α) (PLAN.md:8797-8823). |
| Measure the whole size queue, not just the selected row | M/medium | revise | The dialog is named Export for Web and can queue up to 8 output sizes, but it holds exactly one `byteSize` (`ExportPreviewState`, ExportDialog.tsx:136) and renders exactly one 'Encoded size' figure (747-755), always for `activeTarget` only. |
| Read the composite once for the whole export queue and report partial delivery | M/medium | revise | `submitExport` in `src/ui/layout/MenuBar.tsx:3611-3622` awaits `exportCompositeWithMetadata` once per queued target in a plain for-loop, and each call re-enters `runCompositeExport` (`src/ui/canvas/CanvasView.tsx:3751-3815`), which calls `scopedExportPixels` (`src/ui/canvas/exportRegions.ts:68-71… |

### Selection tooling feedback & refinement

| Proposal | E/I | Verdict | The defect |
| --- | --- | --- | --- |
| Preview Feather/Grow/Shrink/Border on the canvas, not just in prose | L/medium | revise | Select ▸ Feather/Grow/Shrink/Border open `SelectionAdjustDialog`, whose only feedback is a text sentence from `selectionAdjustSummary` ("1200 x 800 px at x 10, y 10 -> outer guide 1224 x 824 px at x -2, y -2 · Border 12 px"). |
| Make the status bar tell the truth about where the brush paints in Quick Mask | S/medium | keep | With Quick Mask on, brush/pencil/eraser write the selection mask instead of the layer (src/ui/canvas/hooks/useCanvasInteraction.ts:3912-3919) and every other raster tool is refused (3922-3926). |
| Fix agent/human Border divergence and pin selection algebra by behaviour | M/medium | revise | `AGENT_COMMAND_PARITY_DECISIONS` asserts `'editor.select.border': { surface: 'manage-selection', op: 'border' }` (src/lib/automation/agent/agentCommandParityDecisions.ts:360) — the same operation by two routes. |
| Report measured soft-edge coverage instead of a feather scalar that combines erase | S/medium | revise | `Selection.feather` is the single number every selection readout uses to say whether an edge is soft — the canvas HUD (src/ui/canvas/CanvasView.tsx:7533 → selectionHud.ts:42), the status bar (src/lib/statusBar.ts:267,273,277), Edit ▸ Copy Selection Status (selectionHud.ts:65, which prints "Feathe… |

### Toolbar & tool options ergonomics

| Proposal | E/I | Verdict | The defect |
| --- | --- | --- | --- |
| Route [ / ] brush-size keys through a registry-declared size channel | S/medium | revise | `src/lib/keymap.ts:788-800` handles `[`/`]` (and Shift+`[`/`]`) by unconditionally writing `brushSize` / `brushHardness`, with no branch on the active tool. |
| Ship tool presets: named, persisted option snapshots plus Reset Tool | XL/medium | revise | `src/state/slices/workspaceSlice.ts:121` seeds `toolOptions: DEFAULT_TOOL_OPTIONS` on every boot while every neighbouring workspace fact on that same line is restored — `loadAppearance()`, `loadExperienceMode()`, `loadSavedColors()`, `loadPanelDockWidth()`, and `loadCustomTextStylePresets()` in `… |
| Give each tool a live modifier legend in the options bar | M/medium | revise | `src/ui/canvas/geometry/rectTransform.tsx:14-16` maps `shiftKey` to square and `altKey` to fromCenter, and that call is used by Marquee (`useCanvasInteraction.ts:4044,4572`), Crop (:4211) and Shape (:4685). |
| Make options-bar overflow visible instead of a silent horizontal scroll | L/medium | revise | The ready-state options bar (`ToolOptionsBar.tsx:249`) is `flex … gap-3 overflow-x-auto` with no responsive rules at all, while the no-document branch 100 lines above it (:159, :162) does hide the "Options" chip below 440px and the shortcut `kbd` below 520px. |

## Reproducing this

The sweep ran as three `Workflow` invocations whose scripts are kept with the session transcript:

- `ux-agent-improvement-sweep` — 30 lanes, each `ideate → verify` as an independent pipeline, then two
  synthesists and a completeness critic. 61 agents.
- `ux-agent-sweep-patch` — the two lanes lost to a transport error, re-run on identical prompts.
- `ux-agent-sweep-gaps` — the three lanes the critic identified as unlaned, plus three
  perspective-diverse lenses on the cross-cutting proposal and one verifier on the challenged
  ranked item. 10 agents.

Totals: 75 agents, ~8.5M subagent tokens, ~3,500 tool calls, 129 proposals, 128 survivors, 1 drop.

The structural choice that mattered was making every lane write `surveyNotes` — *what already exists
here, with paths* — **before** proposing anything, and then handing the result to a skeptic who was
told to run its own greps rather than trust the author. In a repo with 59 completed improvement
phases, an ideation pass without that shape produces a list of things that shipped last month.
