# UI round 4 — say what you are acting on, and open on what matters (2026-09-14)

## Read first

Read `AGENTS.md`, `PLAN.md`, `docs/agents/spec-authoring.md`, and
`docs/agents/e2e-discipline.md`. The three preceding rounds are
`ux-20260912-editor-experience.md`, `ux2-20260912-workflow-clarity.md` and
`ux3-20260913-editor-chrome.md`; read round 3's Outcome before assuming any premise about
the menus, the launcher seat, the viewport rule, the dialogs, the dock or the tokens still
holds. ADR 0068 governs the seven large files: edits inside them are fine, decomposition is
never a goal.

## Baseline and request

The owner asked to keep improving the interface in a loop. The checkout starts clean on
`main` at `dc2f3685`, with round 3 landed and its gate green. Delivery is local; no push or
deployment is requested.

## Ground truth from the orchestrator's tour

Measured on 2026-09-14 against the dev server with a fresh profile and the bundled layered
sample, Pro at 1280 × 720 unless stated.

1. **Export for Web** renders the Width field as `160(` and Height as `100(` — a four-digit
   document dimension does not fit, so the user cannot read the size being exported. The
   dialog is 696 px tall in a 720 px viewport and its right column scrolls, with the
   Responsive Size Queue header at the fold.
2. **The same dialog opens on a picker of nothing**: SAVED PRESET with "No saved presets
   yet" and a disabled Save sit above OUTPUT (file name, format, matte).
3. **The Inspector opens on a feature the session is not using**: "DIGITAL LAYOUT / No
   layout frame / Add frame" precedes a truncated "Adjustments & …" header over
   "CINEMATIC GRADE…", followed by a permanent two-line Solo explainer.
4. **Pro dock panel heights** at 1280 × 720: Color 1295 px and scrolling, Layers 587,
   History 397, Navigator 391, Scopes 344, Channels 316.
5. The Pro dock's groups are named "STACK, HISTORY & COLOR" and "INSPECTOR & PRECISION".
6. **The Project Hub's rendered body text begins with the editor's rulers-and-guides
   sentence**, before any of the product's own content.
7. **Zero page errors** across the hub, the editor, the Inspector, five dock panels, the
   Export dialog and a text layer.

Ten read-only Opus reviewers then surveyed the Inspector, the precision panels, the Project
Hub in depth, saving and interchange, canvas feedback, text and vector authoring, painting,
empty and error states, the scheduled accessibility sweep, and a re-screen of round 3's
fifteen carry-forward candidates. They returned 69 proposals; a designer-judge deduped,
screened them against the merged tree and bucketed the survivors.

## Design brief (binding on every lane)


Round 3's rule was "the chrome must not lie, and it must not stand on the picture." Six
days on, the chrome no longer lies about ITSELF. What this survey found is that it still
mis-states the OBJECT — and it still opens on the wrong thing.  Round 4 enforces three
principles.  1. NAME THE THING YOU ARE ACTING ON. Ten reviewers independently found the
same shape: a control that is correct in the abstract and wrong about its target. A live
text layer's row tooltip says "Raster layer". Five effect rows offer five identical
"Delete node" buttons. Heal's guide pill advertises Aligned/Flow/Spacing — three options
the Heal bar does not render and the heal code never reads. Delete Project promises "The
original files stay on your device" for a project whose snapshot tiles are the only copy
of those pixels. Solo is greyed out and says "Select an effect" about the effect the
panel is visibly showing as selected. Cull opens the whole project in storage order
after the user narrowed the grid. In every case the fix is to derive the string from the
thing rather than from its category — and in almost every case the truthful helper
already ships one function away (layerTypeLabel, vectorLayerKindLabel, selectedNode, the
per-document Remove branch, the manual's own heal sentence). Invent no copy this round;
reach for the sibling that is already right.  2. THE FIRST SCREEN BELONGS TO WHAT THE
USER BROUGHT. G1, G2 and G3 are one finding measured three times. The Inspector opens on
"DIGITAL LAYOUT / No layout frame" for a feature this session is not using. Export for
Web opens its right column on a picker of presets the user has never made, while the
Width field renders "160(" because a four-digit document dimension does not fit.
Precedence is a design decision, and today it is accidental — sections sit where they
were written. Order by the decision the user is actually making, and give the fields
that state the result enough room to state it.  3. ONE GESTURE, ONE UNDO ENTRY. Dragging
a Drop Shadow Distance slider mints ~35 History commands; the Angle range mints
hundreds; typing "2.5" into any of 143 effect parameters mints two and clearing the
field snaps the value to its minimum. Round 3 settled this for dialogs and round 2 for
property sliders; the Inspector's own two hot paths were left behind, next to
BlendIfWidget and DraftNumberInput, which are the shipped answers. Undo must be able to
reach the pre-drag look.  Underneath all three: G7 recorded zero page errors across
every surface toured. Nothing here is a crash. Every item is a sentence that is false, a
control that cannot be reached or read, or a state the user cannot get out of — and per
G8, taste alone did not qualify this round.


## Coordination and constraints

Each lane runs in its own isolated worktree with cloned dependencies and the file ownership
below. Root owns this spec, its index, `CHANGELOG.md`, `docs/manual/*`, `PLAN.md`, serial
integration, the landing gate, and browser verification.

1. Preserve what rounds 1-3 shipped unless a verified problem requires a bounded correction.
2. Retain theme tokens, the Essentials/Pro distinction, and every copy convention in
   `AGENTS.md`. No lane needs a token this round; a lane that thinks it does has a defect in
   its plan and must stop and report.
3. Keep document, history and resource semantics, command ids, consent and execution gates
   unchanged. Presentation grants no file, provider or agent authority.
4. Do not alter image algorithms, dependency versions, npm scripts, lazy routing or bundle
   limits. Headroom at the round's base: install-precache 1096.60/1126 kB gzip, boot
   524.48/700, entry 203.43/340, non-Agent on-demand 346.05/351.
5. One writer per checkout. `CanvasView.tsx` has exactly one writer this round — lane J —
   and every other lane carries it in `forbiddenFiles`.
6. Lanes run scoped Vitest, scoped ESLint and `npm run typecheck`; they do not run
   Playwright. New browser specs are listed with `--list` and executed by root.
7. Root integrates serially, hunts cross-lane contradictions in the browser, then freezes
   executable source for the shared final checks.

## Selected implementation


### Lane A — Inspector: one meaning of "selected", one undo entry per drag (L)

PropertiesPanel.tsx is a single-writer file and four independent high-value defects live
inside it, all about the panel disagreeing with itself: the header shows an effect as
selected that Solo calls unselected, a style drag floods History, the row actions do not
name their effect, and the panel opens on a feature the session is not using.
editorStore.ts and layerStyleMeta.ts are pulled in only by the coalescing change and
belong with it.

- e1-solo-dead-on-layer-select: Solo is dead on every freshly selected layer while the
panel shows that layer's first effect as selected.
- e1-style-slider-history: A layer-style slider drag mints one History command per step;
Undo cannot reach the pre-drag look.
- e1-row-action-labels: Duplicate and Delete on an effect row never say which effect
they act on.
- E8-1+e1-layout-frame-owns-the-top: A digital layout frame is the first thing the
Inspector shows for every layer, and for no layer at all.
- e1-effect-card-permanent-copy: The effects card stacks two permanent copy blocks,
including a second empty state under the first.

Owns: `src/ui/panels/PropertiesPanel.tsx`, `src/state/editorStore.ts`,
`src/lib/layer/layerStyleMeta.ts`.

### Lane B — Inspector parameter fields, and the label that calls live text “Raster” (M)

The two Inspector parameter controls and the primitive they share are a closed set of
three files, disjoint from lane A's PropertiesPanel. Keeping the shared NumberInput edit
here rather than in lane C means exactly one lane reasons about the primitive's width
behaviour, while lane C independently fixes the export layout — see the cross-lane note
about G1.

- e1-param-numeric-draft: Every Inspector parameter number field commits on each
keystroke, and clearing one snaps the value to its minimum.
- e1-numeric-cell-empty-label+D6-4: An empty label span and a missing min-w-0 clip the
Inspector's two most-used numeric cells.
- E6-1: Live text and shape layers stop being called “Raster layer”.

Owns: `src/ui/primitives/NumberInput.tsx`,
`src/ui/panels/properties/ParameterSliderControls.tsx`,
`src/ui/panels/properties/ParamControl.tsx`, `src/lib/layer/layerMeta.ts`,
`src/lib/layer/layerMeta.test.ts`, `src/lib/layer/layerStackSummary.ts` and 1 more.

### Lane C — Export for Web and the shell: state the result, offer the exit (L)

ExportDialog.tsx carries three of the round's measured defects (G1 and G2) and is a
single file; MenuBar.tsx and AppShell.tsx are single-writer files whose remaining items
are one- and two-line edits, so they ride here rather than opening two more worktrees
for six lines.

- E4-1+E4-5: The Width and Height fields cut off a four-digit dimension, and a failed
export's reason is a single truncated line.
- E4-2+E8-5: The export panel asks for a saved preset before it asks what you are
exporting.
- E4-3: The size queue advertises eight slots and ships only four ways to fill them.
- E8-2: Creative Studio's cold-open loading state is a full-screen dead end with no
cancel.
- D3-6: The service-worker update banner cannot be put away, and sits on the status bar.
- D9-4+E9-1-menubar: Two MenuBar one-liners: the workspace toggle never says what Pro
adds, and a dead aria-label sits beside a working sr-only sibling.
- E4-6: A PSD or OpenRaster export says what the warning said, not how many there were.

Owns: `src/ui/dialogs/ExportDialog.tsx`, `src/lib/export/workspace.ts`,
`src/ui/layout/MenuBar.tsx`, `src/lib/shell/experienceMode.ts`,
`src/ui/layout/AppShell.tsx`, `src/lib/platform/swUpdate.ts` and 2 more.

### Lane D — Project Hub: say what you are deleting, walk what you were looking at (L)

All four items are truthfulness or reachability defects on the surface a user meets
before the editor, and they share ProjectDetail.tsx and libraryStore.ts. Keeping
libraryStore.ts to one lane is what forced E8-4 (library hydration failure causes) out
of this round — see dropped.

- e3-1: Delete Project promises originals that snapshot documents never had.
- e3-2: Cull walks the whole project in storage order, not the grid you were looking at.
- e3-3: A search jump into an already-open project can land on a tile the active filter
hides.
- e3-4: "Add folder…" and "Import folder" promise every image and silently stop at 200.
- E8-4: The Library says which storage failure it hit, and stops offering a retry that
cannot work.

Owns: `src/ui/projects/ProjectDetail.tsx`, `src/ui/projects/projectDeleteCopy.ts`,
`src/ui/projects/CullMode.tsx`, `src/ui/projects/browserModel.ts`,
`src/ui/projects/detailModel.ts`, `src/ui/panels/ProjectPanel.tsx` and 9 more.

### Lane F — Accessible naming: finish the sweep and add the rule that ends the class (L)

ARIA 1.2 maps a roleless div/span/p/pre to role=generic, where aria-label is PROHIBITED
— Chromium discards the name. jsdom does not implement the prohibition and Playwright's
getByLabel matches the attribute, so every existing assertion passes on markup the
browser drops. Round 3 fixed two files and recorded the rest as follow-up. This lane
finishes its own files, adds the AST contract rule, and fixes the sticky-header scroll
padding that round 3's own sticky headers introduced.

- E9-1: 48 curated sentences ride on hosts that cannot carry them; add contract rule 11
so the class cannot come back.
- E9-2: The sticky-header scroll viewports have no scroll-padding, so focus lands under
a header.
- E2-7: The History surface uses the product's curly quotes, in copy constants tests can
import.

Owns: `scripts/check-ui-contract.ts`, `src/ui/panels/ColorPanel.tsx`,
`src/ui/panels/HistoryPanel.tsx`, `src/ui/panels/LayersPanel.tsx`,
`src/ui/panels/FontBrowser.tsx`, `src/ui/panels/properties/GradientRampWidget.tsx` and
17 more.

### Lane G — Precision panels: the eyeball, the minimap and the empty state (M)

Channels and Navigator are a small, self-contained pair with one genuine state-
corruption bug (the composite eyeball silently clearing a paint restriction the panel's
own doc comment promises to preserve), one out-of-bounds pan, and three cheap
corrections. Taking NavigatorPanel.tsx and ScopesPanel.tsx out of lane F's sweep keeps
both lanes single-writer.

- E2-1: The Channels composite eyeball silently clears the paint restriction the panel
promises to preserve.
- E2-2: Clicking the Navigator minimap can pan past the document edge, and the rectangle
then stops matching the view.
- E2-5: The Navigator minimap is a fixed 240 px canvas in a dock the user can drag to
240 px.
- E2-4: The Navigator readout is a live region that announces on every pan and zoom
frame.
- E8-6: Channels is the only dock panel that goes silent when no document is open.

Owns: `src/ui/panels/ChannelsPanel.tsx`, `src/state/slices/channelsSlice.ts`,
`src/ui/panels/NavigatorPanel.tsx`, `src/lib/shell/navigator.ts`,
`src/ui/panels/ScopesPanel.tsx`.

### Lane H — Tool readouts: describe the gesture the tool actually has (L)

Every item here is one defect class measured on four tools: the status-bar Hint, the
Tool Options guide pill and the paint status chip describe a gesture, an option set or a
footprint the code does not have. They share the two pure copy modules and the three
bars that build the ToolHintContext, so they cannot be split without two writers on
ToolOptionsBar.tsx.

- e7-heal-readouts-lie: Every Heal readout describes a drag stroke with
Aligned/Flow/Spacing the tool has neither.
- e7-heal-ring-overstates-footprint: The Heal ring draws the full Size while the repair
is capped at a 96 px radius.
- E5-2: In Quick Mask the one sentence about the current tool says you are painting
pixels while every stroke writes the selection mask.
- E6-3: Direct Selection — the tool whose only job is path editing — shows "Ready" and
never states its precondition.
- e7-brush-size-clamp-split: ] runs the brush to 512 px while the only slider stops at
256, and one ArrowDown then halves it.

Owns: `src/lib/shell/toolHints.ts`, `src/lib/shell/toolStatus.ts`,
`src/lib/shell/brushCursor.ts`, `src/lib/shell/keymap.ts`,
`src/ui/layout/ToolOptionsBar.tsx`, `src/ui/layout/StatusBar.tsx` and 1 more.

### Lane I — Canvas gesture refusals: say it again when the situation is new (M)

useCanvasInteraction.ts is the single busiest shared file in the canvas and three
refusal defects live in it, all the same shape: the code knows exactly why it refused
and the user is told once, or not at all. Isolating it to one worktree is what lets
lanes A, D and H run in parallel.

- E6-2: The one sentence that explains live text and shape content is shown once per
session, then the tool goes silent forever.
- E6-4: Clicking a locked text layer with the Text tool does nothing and says nothing.
- e7-clone-refusal-toast: Clone's refusal toast tells the user to Alt-click the tool,
not the canvas.

Owns: `src/ui/canvas/hooks/useCanvasInteraction.ts`, `src/ui/canvas/textEditCopy.ts`.

### Lane J — CanvasView: the ring, the hub description, and the states with no way out (L)

Nine verified defects were dropped by the judge for one reason only: this round gave
CanvasView.tsx no writer. ADR 0068 forbids DECOMPOSING that file, not editing it, and a
single dedicated lane has no conflict to avoid — every other lane lists CanvasView in
forbiddenFiles. Six of the nine land here; E4-4 and E5-7 stay deferred because they span
another lane's file, and E6-6's one CanvasView line is applied by root after lane I
ships its constant.

- e7-effect-brush-ring: Give the four effect brushes the size ring their registry family
declares.
- E5-3: The Project Hub stops being described by the editor's ruler-and-guide
instructions.
- E5-4: The canvas Actual size control stops wearing the glyph that means Fit selection
in view.
- E5-6: A focused or snapped guide is visible: double the stroke, and give the hit strip
a focus ring.
- E8-3: A browser without WebGL2 is told what actually fixes it, and a transient wait
stops looking like a verdict.
- E8-7: A failed or dismissed restore says the checkpoints are kept.

Owns: `src/ui/canvas/CanvasView.tsx`, `src/ui/canvas/engineErrorCopy.ts`,
`src/ui/canvas/overlay/overlayPainters.tsx`,
`src/ui/canvas/overlay/overlayPainters.test.tsx`,
`src/ui/canvas/recoverySessionCopy.ts`, `src/lib/shell/guides.ts` and 4 more.

### Integration order and the contradiction hunt


Merge serially into `main` in the order A, B, G, I, H, J, D, C, then F last — lane F's
new contract rule asserts the whole shipping tree is clean and its population spans
files owned by A, C, D, G and H, so it cannot pass until they have landed. Lane H merges
before lane I: H exports the quick-mask refusal sentence that I repoints at. Run `npm
run typecheck` and the merged lanes' focused tests between merges. After lane I lands,
root applies E6-6's one CanvasView line (the inline text strip's ⌘/Ctrl+Enter constant).

Then hunt, in a browser on the merged tree: (1) the export Width/Height fields and every
NumberInput in Tool Options and the Inspector at 375 px and 1280 px, since lanes B and C
fix the same symptom by two different causes; (2) two History entries, not one, after a
layer-style drag followed by an effect-parameter edit; (3) the Inspector and Channels
together after a layer change with a paint restriction active; (4) lane F's rule run
against the fully merged tree, never against F alone; (5) the export column's queue row
after its move; (6) the brush ring following the pointer for Dodge/Burn, Sponge,
Blur/Sharpen and Smudge, and clearing on pointer-leave.

Receipts that must pass byte-unchanged:
`transientDocumentPreviewWiring.contract.test.ts`'s five-aria-live-channel slice,
`protectedLayerGesture.test.ts`'s token-order pin, the nine `getByLabel('Current
proposal review')` assertions, `ProjectPanel.test.tsx`'s zero-document delete sentence,
the cull 'N of M' counter text, `toolStatus.test.ts`'s CROWDED_THE_HINT ordering, the
three MenuBar pins, `vectorToolWiring.test.ts`'s no-generic-hint assertion, and the
exact string 'Switch to Pro workspace. Current workspace: Essentials.'


## Verification

On the integrated source run Node 24 `npm run verify`,
`npx vitest run --no-file-parallelism`, then the default and Agent Run Playwright suites
sequentially with `--workers=2`, then `vite-node scripts/check-bundle-budget.ts` against a
Node 24 build. Record exact totals, skips, exits, revisions, browser observations, scope
exclusions and remaining qualification limits. Evidence logs belong under
`/private/tmp/photo-ux4-evidence-20260914/`.
