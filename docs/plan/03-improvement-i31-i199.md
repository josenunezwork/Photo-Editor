# Improvement items I31–I199

> Archived from `PLAN.md` on 2026-09-02 and editorially revised on 2026-09-12. The entries remain
> oldest first, with their original headings, identifiers, status markers, requirements, measurements,
> deviations, and limits preserved. The original wording is recoverable from `ecf9920c`; status markers
> describe the archive date unless a dated *Status note* says otherwise. For current work, use
> [`PLAN.md`](../../PLAN.md) and its archive index.

This archive records clipboard and editing workflows, Clone Stamp, dialogs, accurate tool-option
states, and the long sequence of smaller editor improvements.

> **Reading evidence in this archive.** Validation statements record the checks available when the
> item closed. They do not establish present-day runtime, deployment, browser, or compatibility status.
> Source-verified, manual, CDP, and browser evidence retain those distinct meanings.

---

## I31 — Edit-menu clipboard workflow  ✅
Made the visible Edit clipboard commands real instead of disabled placeholders: Edit ▸ Copy Composite now uses
the existing PNG clipboard export path and Cmd+C dispatches it; Edit ▸ Paste / Place Image reads image blobs
from the async Clipboard API and routes them through the existing open/place importer (open when no document,
place as a new layer when a document exists). The existing browser paste-event path remains intact for Cmd+V.
Verified: `npm run build` clean; `npm run test` green (297 tests).

## I32 — Cut Pixels command  ✅
Edit ▸ Cut Pixels now works for the active unlocked raster layer instead of staying disabled. It copies the
active layer's selected pixels (or the whole layer when there is no selection) to the system clipboard as a PNG,
then clears the exact same selection coverage through the existing GPU paint/erase path so undo/redo uses the
resource-backed command history. Clipboard permission failure leaves pixels untouched. Cmd+X dispatches the same
command and the shortcuts dialog documents it.

## I33 — Clone Stamp tool  ✅
The toolbar's Clone tool is no longer decorative: Alt-click sets a document-space sample source, then dragging
paints sampled pixels from the active unlocked raster layer using the shared brush engine controls (size,
hardness, opacity, flow, spacing), active selection clipping, and the existing GPU image-apply path. Each stroke
is a single undoable resource command (`Clone stamp`). The options bar now shows clone brush controls plus the
Alt-click source hint.

## I34 — Canvas text insertion  ✅
The Text tool now places text where the user clicks instead of only existing as a toolbar shortcut to a
Properties-driven workflow. `addTextLayer` accepts an optional document-space point, clamps it inside the
canvas, creates uniquely named text layers, renders through the existing text-to-raster path, and selects the new
layer for immediate Properties editing. The options bar now tells users to click the canvas to add text.

## I35 — Zoom tool click behavior  ✅
The toolbar's Zoom tool now behaves like a real canvas tool: clicking zooms in around the clicked point,
Alt-clicking zooms out around the clicked point, and both paths reuse the existing viewport-centered
`zoomAtPoint` math plus the transient zoom readout. The options bar now documents the click / Alt-click gesture.

## I36 — Brush/Pencil paint blend modes  ✅
The paint options bar's Normal / Multiply / Screen selector now affects Brush and Pencil strokes instead of
being decorative. The GPU paint-coverage shader blends the selected foreground color against the destination
using Normal, Multiply, or Screen before compositing with brush coverage/opacity. Eraser, mask painting, bucket
fill, cut, and selection-derived coverage paths keep their existing behavior.

## I37 — Tool options honesty polish  ✅
The options bar now hides paint blend mode for Eraser, where it cannot apply, and shows an explicit "Erases
alpha" hint instead. Picker now documents its real gesture split: click samples foreground, Alt-click samples
background. This keeps the visible tool chrome aligned with actual canvas behavior.

## I38 — Honest Open Recent dialog  ✅
File ▸ Open Recent is no longer disabled clutter. It opens a recent-activity dialog showing stored image/project/
export metadata with timestamps, explains the browser security limitation that local files must be re-picked,
offers a direct Open picker button, and adds Clear Recent backed by localStorage cleanup. The app no longer
pretends it can reopen local files without a user gesture and file permission.

## I39 — Preferences dialog  ✅
Edit ▸ Preferences is no longer disabled. It opens a compact workspace dialog backed by existing app state:
show/hide rulers, show/hide panels, foreground/background color pickers, and reset colors. This removes another
dead menu item while keeping preferences scoped to real controls the editor already supports.

## I40 — Save Project As naming workflow  ✅
File ▸ Save Project As is no longer a duplicate of Save Project. It opens a filename dialog, normalizes and
sanitizes the requested name to a `.gimpshop` archive, then uses the existing project writer/download path.
Cmd+S still performs quick Save Project using the current saved name or document-derived default.

## I41 — New Layer dialog  ✅
Layer ▸ New Layer and Shift+Cmd+N now open a real dialog instead of silently creating a default layer. The
dialog offers a unique layer name plus transparent, white, foreground, or background fill options, and the store
creates the layer through the existing undoable resource bridge with linear-light fill colors.

## I42 — Active-layer status feedback  ✅
The status bar now shows the active layer name, type, and opacity beside tool/cursor/selection feedback, with
bounded truncation so long layer names do not shove the rest of the chrome out of view.

## I43 — Constrained Image Size scaling  ✅
Image ▸ Image Size now supports a Constrain proportions checkbox and live scale percentage readout. Width and
height stay linked by the current image ratio while the lock is enabled, while Image ▸ Canvas Size keeps its
independent width/height behavior.

## I44 — Anchored Canvas Size resizing  ✅
Image ▸ Canvas Size now has a nine-point anchor control. Resizing with a non-top-left anchor shifts raster
layer offsets by the appropriate canvas delta while keeping groups and adjustment layers document-aligned.
Focused store tests cover the legacy default and center-anchor offset behavior.

## I45 — Precise selection adjustment dialogs  ✅
Select ▸ Feather, Grow, Shrink, and Border now open radius dialogs instead of applying hardcoded pixel amounts.
Each dialog shows the current selection bounds, accepts a user-controlled radius, and dispatches through the
existing undoable selection commands.

## I46 — High-zoom pixel grid overlay  ✅
View ▸ Show Pixel Grid toggles a zoom-aware canvas overlay for pixel-level editing. The grid appears only at
high zoom, is bounded to the visible document area, and draws underneath selections and active tool overlays.

## I47 — Named custom look presets  ✅
Properties ▸ Presets ▸ Save look now opens a naming dialog instead of silently creating a generic Custom N
preset. The store sanitizes blank names, suffixes duplicates, persists the named preset, and focused tests cover
custom names plus duplicate-name suffixing.

## I48 — Named New Group workflow  ✅
Layer ▸ New Group now opens a naming dialog and creates the group through the existing undoable layer command
path. The store still supports quick unnamed group creation, while focused tests cover requested group names.

## I49 — Confirmed Clear History  ✅
Edit ▸ Clear History and the History panel Clear button now open a shared confirmation dialog before permanently
disposing undo/redo history. The current canvas remains unchanged, but the destructive history cleanup is no
longer a single accidental click.

## I50 — Confirmed custom look deletion  ✅
Custom look preset delete buttons now open a confirmation dialog before removing the preset from localStorage.
The saved-look lifecycle now has focused tests for naming, duplicate suffixes, and deletion by id.

## I51 — Layer menu active-layer controls  ✅
Layer ▸ Rename Layer, Show/Hide Layer, and Lock/Unlock Layer now expose active-layer controls that previously
required the Layers panel. Rename uses a dialog, all commands flow through the existing undoable store actions,
and focused store tests cover rename, visibility, and lock state changes.

## I52 — Add Text Layer dialog  ✅
Layer ▸ Add Text Layer now opens a dialog for initial layer name and text content instead of inserting the
default placeholder immediately. Canvas click-to-place text still works via the point-based API, and focused
tests cover both custom content/name and point-placement compatibility.

## I53 — Export As filename control  ✅
File ▸ Export As now includes a filename field, keeps the visible extension in sync with the chosen PNG/JPEG/WebP
format, and passes the requested name into the export pipeline. The exporter normalizes/sanitizes the final
download filename while Quick Export PNG keeps its fast document-name default.

## I54 — Duplicate Layer naming workflow  ✅
Layer ▸ Duplicate Layer now opens a naming dialog for deliberate menu-driven duplication, while Cmd+J and the
Layers panel still keep the fast duplicate behavior. The store accepts an optional duplicate root name and
focused tests cover named duplicates.

## I55 — Searchable Layers panel  ✅
The Layers panel now has a compact search field for dense documents. Filtering is case-insensitive, preserves
group ancestry, reveals matches inside collapsed groups without changing the saved collapsed state, highlights
direct matches, and disables drag-reorder while filtered so hierarchy edits stay predictable.

## I56 — Layer visibility isolation  ✅
The Layers panel and Layer menu now support Show Only This Layer plus Show All Layers, with Option-click on a
row eye icon as the fast solo shortcut. Visibility isolation is undoable, keeps parent groups visible for nested
targets, and avoids rewriting hidden descendants inside an isolated group.

## I57 — Layer color labels  ✅
Layers and groups can now be tagged with persistent color labels from the Layer menu or Layers panel context
menu. The Layers panel renders a compact color rail plus label text for fast stack scanning, the change is
undoable, and .gimpshop project loading validates unknown labels back to None for compatibility.

## I58 — Layer color filtering  ✅
The Layers panel now has a compact swatch filter for color labels, including All and unlabeled layers. Color
filters combine with text search, preserve parent-group context, reveal matches inside collapsed groups without
mutating collapse state, highlight direct matches, and disable drag-reorder while filtered.

## I59 — Layer stack jump ordering  ✅
Layer ordering now includes Move Layer to Top and Move Layer to Bottom in the Layer menu plus footer icon
buttons in the Layers panel. The commands are undoable, keep nested layers inside their parent group, preserve
the active layer, and focused tests cover top, bottom, and grouped-sibling behavior.

## I60 — Searchable History panel  ✅
The History panel now includes compact text search for dense edit timelines. Filtering is case-insensitive,
preserves original jump indices, includes the opened-document baseline, shows match counts, and keeps history
jumps wired to the exact underlying command state.

## I61 — Synced keyboard shortcut reference  ✅
Help ▸ Keyboard Shortcuts now renders from the same shortcut catalog used by the keymap, covering Clone Stamp,
Text, Free Transform, file/edit/layer/view commands, brush controls, and color shortcuts. Cmd+R now actually
toggles rulers to match the View menu, and focused tests guard that the dialog documents every declared command
and tool shortcut.

## I62 — Feathered lasso and marquee selections  ✅
Marquee and Lasso now expose a feather radius directly in the tool options bar, turning an existing hidden
selection parameter into an obvious professional control. Marquee, freehand lasso, polygon lasso, and wand
selection commits now share the same feather-application helper, so soft-edged selections behave consistently
whether they are dragged, double-clicked closed, or confirmed with Enter.

## I63 — Editable numeric color controls  ✅
The Color panel's RGB and HSV foreground fields are now real controls instead of read-only readouts. Editing R/G/B
updates the foreground swatch through clamped sRGB bytes, editing H/S/V updates it through a shared HSV-to-RGB
utility, and focused color tests cover primary hues, hue wrapping, clamping, and representative round-trips.

## I64 — Visible foreground/background swatch actions  ✅
Foreground/background swap and default-color reset now live in shared editor-store actions used by the X/D
keyboard shortcuts, Preferences, the Toolbar swatches, and the Color panel. The Toolbar and Color panel expose
compact icon buttons with shortcut-aware tooltips, so standard desktop color muscle memory is visible instead
of hidden behind the keyboard, and focused store tests cover swap/reset behavior.

## I65 — Active foreground/background numeric editing  ✅
The Color panel now has an explicit FG/BG target selector, and the RGB/HSV number fields edit the selected
foreground or background swatch. The active swatch is highlighted in both the stacked swatches and selector row,
so background color editing is no longer hidden behind the native color picker while foreground editing gets all
the precision controls.

## I66 — Reset Workspace command  ✅
Window ▸ Reset Workspace and Preferences now restore the default visible workspace chrome in one action: panels
shown, panel sections expanded, rulers on, and the pixel grid off. The command lives in the editor store so menu
and dialog controls share the same behavior, with focused store coverage for the full reset state.

## I67 — Active swatch HEX color entry  ✅
The Color panel now includes a HEX field for the selected FG/BG swatch. The field drafts typed input without
fighting partial values, commits valid 3- or 6-digit hex on Enter or blur, shows an invalid state for malformed
values, and shares a tested hex normalizer that canonicalizes colors to the app's #rrggbb format.

## I68 — Crop aspect ratio presets  ✅
The Crop tool now exposes Free, Square, 4:3, 3:2, and 16:9 ratio presets in the tool options bar. Crop drag
previews honor the selected ratio while retaining Shift-for-square and Alt-from-center modifiers, backed by a
shared tested rectangle constraint helper so future rectangular tools can reuse the same geometry.

## I69 — Marquee aspect ratio presets  ✅
Rectangular and elliptical marquee selections now share the same Free, Square, 4:3, 3:2, and 16:9 ratio presets
as Crop. The marquee tool keeps its own saved ratio preference, Shift still forces a square, and both selection
shapes use the shared tested rectangle constraint helper for predictable fixed-ratio selection bounds.

## I70 — Live rectangle measurement overlay  ✅
Marquee, Crop, and Free Transform previews now show a compact live pixel-size readout beside the active rectangle.
The overlay clamps inside the canvas viewport, uses the existing crisp pro chrome styling, and gives precision
feedback without changing the underlying document or history behavior.

## I71 — Move tool precision position controls  ✅
The Move tool options bar now exposes undoable X/Y position fields for the active unlocked raster layer instead
of falling back to generic Ready text. The shared editor store owns the rounded layer-offset command, locked
layers stay protected, and focused store tests cover precise positioning plus undo behavior.

## I72 — Free Transform numeric position and angle controls  ✅
Free Transform now exposes the active layer's X/Y position plus a numeric degree-based angle control in the tool
options bar. Rotation edits use an undoable editor-store command, locked layers remain protected, and focused
store tests cover rotate, undo, and locked-layer no-op behavior.

## I73 — Live pan-and-zoom-aware rulers  ✅
The canvas rulers now render real document ticks instead of hardcoded placeholder labels. A shared tested ruler
helper chooses readable 1/2/5-style intervals from the current zoom, clamps ticks to the visible document span,
and CanvasView maps those ticks to horizontal and vertical ruler chrome as the user pans and zooms.

## I74 — Active layer geometry status readout  ✅
The status bar now mirrors the active layer's rounded X/Y position, pixel size, and rotation angle beside the
layer name/type/opacity summary. This keeps the new Move and Free Transform precision controls visible in the
global editor chrome without opening an additional panel.

## I75 — Color panel swatches and recent colors  ✅
The Color panel now includes a compact professional swatch grid plus a recent-colors row for the active FG/BG
target. Foreground/background color updates are normalized through the editor store, recent colors dedupe with
most-recent-first ordering, invalid color writes no-op safely, and focused store tests cover history limits.

## I76 — Zoom and Hand precision viewport controls  ✅
Zoom and Hand tool options now expose an editable zoom percentage plus Fit and 100% viewport commands instead
of passive helper text or generic Ready state. The controls reuse the existing viewport store actions and stay
disabled when no document is open, keeping navigation controls available right where users expect them.

## I77 — Explicit Color Picker target controls  ✅
The Color Picker tool options now expose FG/BG target toggles instead of relying on passive helper text. Canvas
sampling uses the selected target by default while Alt temporarily flips to the alternate swatch, preserving the
fast desktop gesture and making the default behavior visible.

## I78 — Text tool content and size controls  ✅
The Text tool options bar now exposes initial text content and font size controls instead of passive helper text.
Click-to-place text uses those options plus the current foreground color, while the store still preserves the
existing menu/dialog and point-based text-layer APIs with focused tests for custom content, color, font size, and
clamping.

## I79 — Editable text position and line spacing  ✅
Text layers now expose precise X/Y position, font size, and line-height controls in the Properties panel instead
of hiding text geometry inside the model. Text edits are normalized in the editor store, clamping position and
typographic values to safe ranges while preserving invalid color/font updates, with focused tests covering the
new editable text path.

## I80 — Text-first Properties panel polish  ✅
Selecting a text layer now reads as a text-layer editing workflow instead of a generic raster/effects surface.
The Properties header labels text layers correctly, the text editor appears before histogram/adjustment details,
and the redundant adjustment empty state is hidden when text controls are already available.

## I81 — Text layer dialog style controls  ✅
Layer ▸ Add Text Layer now captures initial font size and color in the dialog instead of only name/content.
The dialog seeds size from the Text tool options and color from the current foreground swatch, then passes those
values through the existing undoable text-layer creation path so menu-created text matches canvas-created text.

## I82 — Text tool quick typography controls  ✅
The Text tool options bar now exposes bold, italic, and left/center/right alignment controls alongside content
and size. Canvas click-to-place text passes those choices into the existing text-layer model, with focused store
coverage proving initial alignment and style are preserved at creation time.

## I83 — Font-aware text creation  ✅
Text creation now carries font family through the same model path as content, size, color, and style. The Text
tool options bar and Layer ▸ Add Text Layer dialog share the same font list used by Properties, menu-created text
seeds from the active Text tool font, and focused store coverage proves custom font families survive creation.

## I84 — Styled Add Text Layer dialog parity  ✅
Layer ▸ Add Text Layer now also exposes bold, italic, and left/center/right alignment controls. The dialog seeds
those values from the current Text tool options and passes them through the existing text-layer creation path, so
menu-created text has the same up-front typography control as canvas click-to-place text.

## I85 — Line-height-aware text creation  ✅
Text creation now exposes line-height control before placement, not only after selecting an existing text layer.
The Text tool options bar and Layer ▸ Add Text Layer dialog both seed and pass line height into the text model,
with focused store coverage proving creation-time line height is preserved and clamped to the same safe range as
Properties edits.

## I86 — First-screen paste quick action  ✅
The empty canvas start panel now exposes Paste as a first-class quick action alongside New, Open, and Try Sample.
It reuses the existing clipboard image import path and turns the previous hidden "paste an image" hint into a
visible professional workflow, while the drag/drop hint now focuses on dropping images or .gimpshop projects.

## I87 — Honest first-screen project restore copy  ✅
The empty canvas start panel now explicitly says Open handles both regular images and .gimpshop projects. This
aligns the first-screen wording with the actual picker support and makes project restore discoverable without
requiring users to inspect the File menu first.

## I88 — First-screen recent activity  ✅
The empty canvas start panel now surfaces the three most recent image/project/export entries when recent activity
exists. It keeps browser limitations honest by asking users to pick the file again, while making prior work
visible immediately instead of burying it under File ▸ Open Recent.

## I89 — First-screen canvas presets  ✅
The empty canvas start panel now exposes HD, Print, and Square document presets directly below the primary New,
Open, Paste, and Sample actions. The presets reuse the same shared definitions as the New Document dialog, so
startup creation feels intentional and the preset vocabulary stays consistent.

## I90 — Explicit default canvas size copy  ✅
The empty canvas start panel's primary New action now states that it creates a 1600 x 1000 transparent document.
This removes the last mystery default from the startup panel and keeps the default action as transparent as the
new preset buttons.

## I91 — Wand and bucket edge quality controls  ✅
Magic Wand and Bucket Fill now expose Smooth/Hard edge toggles in the tool options bar instead of hiding their
existing antialias behavior in state. The controls wire directly into the fuzzy selection/fill engine, giving
users explicit control over soft region edges versus crisp hard fills.

## I92 — Alpha-aware fuzzy tool criteria  ✅
Magic Wand and Bucket Fill now expose Alpha as a first-class selection/fill criterion alongside Composite, RGB,
and HSV channels. This makes transparent-edge cleanup and opacity-based region work discoverable in the visible
tool chrome, backed by focused fuzzy-selection coverage for alpha-only matching.

## I93 — Contiguous fuzzy connectivity controls  ✅
Magic Wand and Bucket Fill now expose 4-way versus 8-way connectivity when contiguous mode is active, wiring the
existing diagonal-connectivity fuzzy-select engine option into visible tool chrome. The default remains the
previous 4-way behavior, while users can deliberately include corner-touching regions for faster cleanup work.

## I94 — Explicit fill opacity controls  ✅
Bucket Fill and Gradient now expose their own opacity control instead of silently borrowing Brush opacity. Fresh
sessions keep the previous full-strength fill behavior, while fill-tool opacity can now be adjusted without
surprising the next brush stroke.

## I95 — Honest Pencil hardness chrome  ✅
The Pencil tool no longer shows a Hardness slider that the paint engine ignores. Its options now show the fixed
hard-edge behavior directly, while Brush, Eraser, and Clone retain the real hardness control.

## I96 — Clone stamp canvas feedback  ✅
Clone Stamp now shows the active brush-size cursor ring like the other brush tools, and Alt-clicking a source
leaves a crisp blue source marker on the canvas overlay. This makes the clone workflow visible before dragging,
instead of hiding the sampled point behind a toast.

## I97 — Clone source resets on document change  ✅
Clone Stamp now clears its sampled source point when a different document is opened, created, or restored. The
new visible source marker can no longer linger from a previous canvas, keeping clone feedback tied to the active
document instead of stale ref state.

## I98 — Honest layer-mask commands  ✅
Layer-mask creation now refuses duplicate masks and requires a real active selection before creating a mask from
selection. The Layer menu, Layers panel footer, and layer context menus disable those commands up front, so mask
actions no longer appear available when they would silently overwrite or fall back to a plain white mask.

## I99 — Visible mask edit target  ✅
The status bar now reports whether the active layer target is Pixels, Mask, or Mask disabled, matching the
layer-mask thumbnail selection used by paint and fill tools. Mask thumbnails also gain explicit accessible labels
and hover titles, so the active paint target is no longer conveyed only by a small border highlight.

## I100 — Layer thumbnail pixel-target selection  ✅
Layer rows now treat the layer thumbnail and mask thumbnail as paired edit-target controls: clicking the layer
thumbnail explicitly returns painting and fills to layer pixels, while clicking the mask thumbnail targets the
mask. The active thumbnail gets the same accent ring in either mode, and deleting an active mask automatically
falls back to the layer pixel target so paint commands cannot hold a stale mask target.

## I101 — Fast mask enable toggle  ✅
Layer-mask thumbnails now follow the desktop-editor Shift-click gesture: normal click selects the mask for
editing, while Shift-click toggles whether the mask is enabled. The thumbnail hover copy exposes the gesture, and
the store now refuses mask-enable toggles when a layer has no mask so future callers cannot create invisible
mask state through a no-op-looking command.

## I102 — Newly added masks become the edit target  ✅
Adding a layer mask now immediately selects that mask as the active paint/fill target, matching the workflow users
expect when they add a mask and start brushing. Undo restores the previous pixel target, redo selects the mask
again, and undoing mask creation now also removes the transient GPU mask resource instead of leaving it hidden
behind document state.

## I103 — Color Picker sample source control  ✅
The Color Picker now exposes a Merged/Layer source toggle beside the foreground/background target control. Merged
keeps the previous composite sampling behavior, while Layer samples the active raster layer directly, giving
retouching and color-matching workflows the standard desktop-editor choice between visible result and source
pixels.

## I104 — Color Picker sample size control  ✅
The Color Picker now offers Point, 3x3, and 5x5 sample sizes. Point preserves the previous exact-pixel behavior,
while the averaged modes smooth noisy pixels from either the merged composite or active-layer source, making the
eyedropper more useful for real retouching and color-matching work.

## I105 — Honest default text-layer copy  ✅
Blank or fallback text layers now use New text instead of the stale Double-click to edit phrase. This keeps the
canvas content aligned with the real editing workflow, where text is edited through the Text tool options, Add
Text Layer dialog, and Properties panel rather than an unimplemented canvas double-click editor.

## I106 — Color Picker sample footprint overlay  ✅
The canvas now shows the Color Picker's actual sampling footprint under the cursor. Point, 3x3, and 5x5 modes
draw a crisp blue sample box, and active-layer sampling clips that box to the active raster layer's bounds so the
visual feedback matches the pixels being averaged.

## I107 — Color Picker sampled-color readout  ✅
Color Picker clicks now record the sampled hex color together with the target, source, sample size, and document
coordinate used for the pick. The status bar shows a compact swatch-backed Last pick readout while the picker is
active, and before the first pick it shows the current FG/BG, Merged/Layer, and Point/3x3/5x5 sampling setup.

## I108 — Color Picker on-canvas sample HUD  ✅
The Color Picker now anchors the last sampled color directly on the canvas with a crisp picked-pixel marker and a
compact swatch/hex HUD. The HUD reuses the existing sampled-color readout metadata, clamps inside the viewport,
and avoids extra hover readbacks so the confirmation is visible without adding sampling cost.

## I109 — Clone Stamp aligned source mode  ✅
Clone Stamp now exposes Fixed versus Aligned source behavior in the tool options bar. Fixed preserves the prior
repeat-from-source behavior for each new stroke, while Aligned records the first source-to-brush offset and reuses
it across later strokes until the source or active layer changes, matching a standard pro retouching workflow.

## I110 — Clone Stamp source HUD  ✅
Clone Stamp now labels the sampled source directly on the canvas with a compact HUD showing Fixed or Aligned mode
and the source coordinate. The HUD is clamped to the visible viewport and builds on the existing source marker, so
retouching state stays legible while painting without adding document mutations or extra sampling work.

## I111 — Clone Stamp layer/merged source control  ✅
Clone Stamp now exposes Layer versus Merged sample source controls. Layer preserves the prior active-layer source
behavior, while Merged samples the rendered document composite in document coordinates; switching source modes
clears aligned-stroke tracking so offsets cannot leak between incompatible source spaces.

## I112 — Confirmable crop preview controls  ✅
Crop no longer commits destructively on pointer release. Dragging now leaves a live crop preview with on-canvas
Apply and Cancel controls, while Enter and Escape keep their keyboard behavior. This makes crop edits deliberate
and reversible before the undoable crop command is created.

## I113 — Crop preview outside-area dimming  ✅
Crop previews now dim the document area outside the pending crop while keeping the selected crop, handles,
rule-of-thirds grid, measurement, and Apply/Cancel controls clear. The overlay clips to the real document bounds
so the viewport chrome stays clean while the soon-to-be-discarded pixels are visually obvious.

## I114 — Document-clamped crop preview chrome  ✅
Crop preview chrome now uses the same document-clamped rectangle as the crop command. Handles, rule-of-thirds
guides, measurements, and the Apply/Cancel action bar stay aligned with the pixels that will actually be kept,
and a drag entirely outside the document no longer presents a no-op Apply control.

## I115 — Adjustable crop preview handles  ✅
Live crop previews are now stable after pointer release and can be adjusted before Apply. Drag inside the crop
box to move it within the document, drag any of the eight handles to resize it, use the active crop ratio preset
or Shift-for-square while resizing, and get directional cursor feedback on every handle.

## I116 — Pixel-precise crop preview nudging  ✅
Live crop previews now respond to arrow keys before Apply. Arrow keys nudge the pending crop by 1 px, Shift+Arrow
nudges by 10 px, movement stays clamped inside the document, and the preview remains non-destructive until Enter
or the Apply control commits the crop command.

## I117 — On-canvas crop geometry controls  ✅
The live crop action bar now includes precise X, Y, W, and H numeric fields. Editing geometry reshapes the
pending crop preview inside document bounds without committing pixels, while the existing Apply/Cancel controls
and Enter/Escape shortcuts keep the destructive crop command deliberate.

## I118 — Paint tool status readout  ✅
Brush, Pencil, Eraser, and Clone now surface live brush settings in the status bar: size, hardness, opacity,
flow, spacing, plus Clone's Fixed/Aligned and Layer/Merged source state. Bracket-key size/hardness shortcuts and
slider edits now have immediate numeric feedback in the persistent editor chrome.

## I119 — Brush cursor hardness ring  ✅
Brush, Eraser, and Clone cursors now show a dashed inner hardness ring when the brush has a soft edge, while
Pencil keeps a single hard footprint. The canvas cursor now reflects both brush size and hardness directly,
including bracket-key and Shift+bracket adjustments.

## I120 — Clone Stamp linked source preview  ✅
Clone Stamp now previews the source footprint that corresponds to the current brush destination. The overlay draws
a dashed link from the clone brush cursor to the sampled source footprint, follows Fixed versus Aligned offsets,
respects Layer versus Merged source bounds, and reuses the same size/hardness rings as the destination cursor.

## I121 — Polished layer row metadata  ✅
Layer rows now show human blend mode names and compact state chips instead of internal blend IDs. Raster,
adjustment, and group rows summarize opacity, non-default group compositing, masks, enabled or paused effects,
and color labels in the same calm metadata line used throughout the panel.

## I122 — Layer target tooltips  ✅
Layer rows now use the app's styled tooltip system for visibility, pixel-target, and mask-target controls. The
tooltips reflect the current row state, expose Option-click solo visibility and Shift-click mask toggling, and
replace browser title popups with consistent pro-editor chrome.

## I123 — Legible history timeline phases  ✅
The History panel now labels every timeline row as an undo target, the current state, or a redo target. Rows expose
matching tooltip actions, mark the active state with aria-current, and dim future redo entries so history jumping
feels like a deliberate pro-editor timeline instead of a plain command list.

## I124 — History depth and memory stats  ✅
The History panel now surfaces compact Undo, Redo, and retained snapshot memory stats, including the configured
history memory limit in a tooltip. History accounting now includes redo-stack snapshots too, so the visible memory
number matches the GPU resources still retained for redo instead of underreporting after stepping backward.

## I125 — Effect stack row metadata  ✅
Properties effect rows now expose category, node opacity, and disabled state directly in the stack list, so the
non-destructive pipeline is scannable before selecting a node. The same tested opacity formatter feeds both the
row metadata and the detailed node editor, and Save Look now uses the app tooltip system instead of a browser title.

## I126 — Layer Effects card summaries  ✅
Layer Effects cards now show compact, tested summaries for opacity plus the most important style-specific values:
shadow distance/blur, glow size, stroke width/placement, overlay color, gradient angle, and disabled state. Style
labels now come from one shared helper, and enable/delete controls have state-aware tooltips and aria labels.

## I127 — Color harmony swatches  ✅
The Color panel now generates complementary, analogous, and triadic harmony swatches from the active foreground or
background color. Harmony swatches behave like regular swatches, include tooltip labels with exact hex values, and
share tested HSV rotation logic so color exploration is visible instead of hidden in manual channel edits.

## I128 — Foreground/background contrast readout  ✅
The Color panel now shows a live foreground/background contrast ratio with Low, AA, or AAA status and a compact
two-chip color preview. The ratio uses tested relative-luminance math, updates when either color changes, and keeps
the color relationship visible next to the existing swap/reset controls.

## I129 — Active color tint and shade ramp  ✅
The Color panel now generates a tested Tints & Shades row from the active foreground or background color. Three
lighter tints and three darker shades behave like normal swatches, include exact hex tooltips, and make tonal
exploration visible without manual RGB/HSV channel editing.

## I130 — Interactive HSV color field  ✅
The Color panel's spectrum area is now a real color control instead of decorative chrome. A saturation/value
field and hue strip update the selected foreground or background color by pointer drag or keyboard nudging,
with tested coordinate helpers for hue wrapping, clamped pointer offsets, and HSV plane mapping.

## I131 — Saved color palette  ✅
The Color panel now has a durable saved-colors palette in addition to transient recent colors. Users can pin the
active foreground or background color, reuse saved chips like normal swatches, and remove stale chips; the store
normalizes, dedupes, caps, persists, and ignores malformed palette writes through tested helpers.

## I132 — Copy active HEX color  ✅
The Color panel now has a Copy HEX action beside the editable HEX field. It copies the selected foreground or
background color as canonical uppercase #RRGGBB, reports success or browser clipboard errors through the app's
toast system, and uses a tested clipboard helper so normalization and unsupported-browser behavior stay reliable.

## I133 — Saved palette hue sorting  ✅
The saved-colors palette now includes a Sort by Hue control so curated colors can be organized deliberately after
capture. The tested sort keeps chromatic colors in hue-wheel order, places neutral colors afterward from light to
dark, normalizes/dedupes malformed input through the existing saved-color pipeline, and persists the sorted order.

## I134 — Copy saved palette  ✅
The saved-colors palette now has a Copy Palette action that exports the current saved colors as uppercase HEX
lines for design handoff, notes, CSS, or chat. The shared clipboard helper normalizes and dedupes palette text,
rejects empty palettes before touching the clipboard, and reports browser clipboard support errors through toasts.

## I135 — Paste saved palette from clipboard  ✅
The saved-colors palette now has a Paste Palette action that reads text clipboard HEX colors, imports them in
source order, moves existing matches forward, and keeps the existing saved-palette cap. Palette parsing accepts
copied lines, comma-separated values, CSS-style snippets, and shorthand HEX while avoiding false positives inside
ordinary words such as "background"; empty or unsupported clipboard reads report through the existing toast path.

## I136 — Confirmed clear saved palette  ✅
The saved-colors palette now has a guarded Clear Palette action for cleaning up imported or stale palette chips in
one step. The button is disabled for empty palettes, opens a confirmation dialog with the exact saved-color count,
clears through a tested store action, and reports the cleanup through the same toast system as copy/paste actions.

## I137 — Filter Add search count and clear  ✅
The Properties panel Add popover now makes filter discovery more deliberate: search uses a tested category helper,
shows the visible/total operation count, and exposes an inline clear button when filtered. Empty-result behavior is
unchanged, but users can now see search scope and reset quickly while browsing the 50+ operation library.

## I138 — Keyboard-fast Add filter search  ✅
The Properties panel Add popover now focuses the search field when opened and supports keyboard-fast insertion:
Enter applies the first visible filter to the active raster/adjustment layer, while Shift+Enter creates it as an
adjustment layer. A tested first-match helper keeps the shortcut path aligned with the visible filtered results.

## I139 — Arrow-key Add filter picker  ✅
The Properties panel Add popover now behaves more like a command picker: the first visible operation is highlighted
when search opens, ArrowUp/ArrowDown move through the visible filter list with wraparound, mouse hover syncs the
active row, and Enter/Shift+Enter apply the highlighted operation. Tested list and adjacency helpers keep keyboard
selection aligned with the filtered category order.

## I140 — Layers panel rename polish  ✅
Layer renaming is now an explicit, discoverable Layers panel action instead of a hidden double-click trick. Each
row exposes a compact Rename button and context-menu item, F2 starts renaming from the name control, edit fields
select their text on focus, Escape cancels safely, and blank/unchanged names no longer create undo-history noise.

## I141 — Smart duplicate layer naming  ✅
Duplicating layers now keeps the Layers panel readable by assigning sibling-aware copy names. Repeated duplicates
advance from "Layer copy" to "Layer copy 2" and beyond, while duplicating an existing copy continues the same
series instead of producing awkward names like "Layer copy copy". Store coverage verifies requested names still win
and default duplicate names stay predictable.

## I142 — Confirmed layer deletion  ✅
The Layers panel now routes destructive delete actions through a confirmation dialog that names the target layer and
warns when deleting a group will also remove nested layers. Bottom-toolbar deletes and row context-menu deletes share
the same path, with tested summary copy so single-layer and group deletes stay clear and undo-friendly.

## I143 — Confirmed Layer menu deletion  ✅
The top Layer menu now uses the same named delete confirmation as the Layers panel instead of deleting the active
layer immediately. Menu-driven deletes preserve the active target before confirming, warn about nested group
children through the shared summary helper, and keep destructive layer removal consistent across visible entry points.

## I144 — Smart Duplicate Layer dialog names  ✅
The Duplicate Layer dialog now proposes the same sibling-aware copy name that the duplicate command uses internally.
A shared, tested name-drafting helper prevents the dialog from suggesting awkward names like "Layer copy copy",
keeps copy numbering scoped to sibling stacks, and preserves requested custom duplicate names.

## I145 — Confirmed layer mask deletion  ✅
Layer mask deletion now uses the same deliberate confirmation pattern as layer deletion. The Layers panel context
menu and top Layer menu both name the masked layer before deleting its mask, with tested summary copy that rejects
missing or unmasked targets and reminds users the mask can be restored through History.

## I146 — Confirmed layer mask application  ✅
Applying a layer mask now asks for confirmation before baking the mask into raster pixels. The Layers panel context
menu and top Layer menu share tested confirmation copy that names the target layer, rejects invalid or non-raster
targets, and explains that the editable mask will be removed but can still be recovered through History.

## I147 — Confirmed image flattening  ✅
Flatten Image now asks for confirmation before collapsing the document into a single Background layer. The dialog
summarizes the visible layer count, masks, live effects, layer styles, hidden layers, and active selection state so
users understand exactly what will be rasterized or discarded while keeping the action undoable through History.

## I148 — Confirmed Merge Down  ✅
Merge Down now opens a named confirmation from both the Layer menu and Cmd+E before replacing the active/lower
source pair with a single raster layer. The dialog describes the destination layer name, visible-source compositing,
hidden source behavior, and any masks, live effects, or layer styles that will be baked into pixels.

## I149 — Confirmed Crop to Selection  ✅
Crop to Selection now asks for confirmation from the Image menu before changing document dimensions. The dialog
summarizes the original canvas size, target selection origin and size, raster layers and masks that will be cropped,
and the offset/selection cleanup that happens while keeping the command undoable through History.

## I150 — Confirmed Clear Recent  ✅
Open Recent now asks for confirmation before clearing the recent-file list. The dialog summarizes the number and
types of recent entries and reassures users that clearing the list does not delete files from disk or alter the
current document, making app-state cleanup feel deliberate instead of abrupt.

## I151 — Confirmed Reset Workspace  ✅
Reset Workspace now disables itself when the layout is already at defaults and asks for confirmation before changing
panel/ruler/grid state. The shared dialog explains exactly which workspace settings will be restored while reassuring
users that the current document, layers, and history remain untouched.

## I152 — Duplicate adjustment nodes  ✅
The Properties panel effect stack now supports duplicating an adjustment node directly from each row. Duplicates are
deep-cloned, inserted immediately after the source node, selected for editing, and tracked as undoable history, making
non-destructive look-building faster without forcing users to recreate tuned parameters by hand.

## I153 — Effect stack bypass  ✅
The Properties panel now has a stack-level bypass/enable control for the active layer's adjustment nodes. It reflects
all-active, all-bypassed, and mixed stacks, flips the whole stack in one undoable history command, and skips no-op
history entries when the requested stack state is already current.

## I154 — Duplicate layer effects  ✅
Layer Effects cards now expose a duplicate action for tuned shadows, glows, strokes, overlays, and bevels. Duplicates
are deep-cloned, inserted immediately after the source style, preserve enabled state and params, and are undoable as a
single named history command so users can build style variants without recreating settings by hand.

## I155 — Layer effects stack bypass  ✅
The Layer Effects section now has a stack-level bypass/enable control that mirrors the adjustment stack workflow. It
reflects all-enabled, all-bypassed, and mixed style stacks, flips every layer style in one undoable history command,
and avoids no-op history entries when the requested state is already current.

## I156 — Reorder layer effects  ✅
Layer Effects cards now support drag reordering through a dedicated grip handle, matching the adjustment-node stack
workflow without making sliders or color inputs draggable. Reorders are tracked as one undoable history command and
self-drops are ignored so the history stack stays clean.

## I157 — Custom layer effects presets  ✅
The Layer Effects section now lets users save the active layer's tuned style stack as a reusable custom preset. Custom
style chips persist in localStorage, preserve ordering plus enabled/disabled state, apply as fresh undoable layer
effects, and can be deleted with the same confirmation pattern used by adjustment looks.

## I158 — Full-fidelity saved looks  ✅
Custom adjustment looks now preserve per-node Fade opacity and enabled/bypassed state when saved and reapplied. Saved
looks still instantiate fresh nodes and remain undoable, but a deliberately muted or partially faded stack now comes
back exactly as tuned instead of silently resetting to fully enabled, full-strength nodes.

## I159 — Smarter History icons  ✅
The History panel now uses a shared, tested command-icon classifier instead of local label guessing. Timeline rows
honor explicit command icons, distinguish masks, selections, transforms, file commands, paint/fill actions, layers,
adjustments, and layer effects, and keep tricky labels like Paint stroke, Crop to Selection, and Change layer opacity
under the icon family users expect.

## I160 — Paste HEX active color  ✅
The Color panel's active FG/BG HEX control now has a visible Paste action beside Copy. Pasted clipboard text flows
through the shared palette parser, accepts CSS snippets or shorthand HEX, applies the first normalized color to the
currently selected foreground/background swatch, and reports success or clipboard errors through the existing toast
path so color transfer feels like a real desktop-editor workflow.

## I161 — Layered sample project  ✅
Try Sample now opens a real layered demo instead of one flat generated raster. The sample contains a base plate,
a grouped design stack, separate screen/soft-light raster layers, a styled hero card, color labels, live layer
effects, and a top cinematic adjustment layer, with focused model tests proving the sample advertises the editor's
actual non-destructive layer workflow.

## I162 — Editable sample text layer  ✅
The layered sample now includes a real editable text layer selected on open, instead of baking all headline copy
into the hero card pixels. The text layer keeps its Text panel metadata, uploads rendered text pixels as its own
raster resource, carries visible layer styles, and is covered by sample-model tests so Try Sample immediately
lands users on a workflow they can edit.

## I163 — Masked sample bloom layer  ✅
Try Sample now demonstrates an enabled layer mask on the Screen light blooms layer instead of leaving masks out of
the demo project. The bloom layer uploads a generated feathered spotlight mask, keeps the mask linked and enabled
on open, and has focused sample tests covering both mask metadata and the procedural mask data shape.

## I164 — Polished creation dialog controls  ✅
The New Document dialog now presents preset tiles with their exact pixel dimensions and highlights the currently
matching size, so HD/Print/Square are self-explanatory instead of cryptic labels. Text styling and canvas-anchor
icon controls now use the app's styled tooltip system instead of native browser title popups, keeping dialog chrome
consistent with the rest of the editor.

## I165 — Visible layer mask creation menu  ✅
The Layers panel bottom toolbar now opens a mask creation menu instead of only offering a white mask shortcut.
Users can create white masks, black masks, or masks from the current selection from the always-visible layer
controls, with tested enablement logic so selection masks only activate when a selection exists and masked layers
do not offer duplicate mask creation.

## I166 — Pixel Grid preference  ✅
Preferences now includes the Pixel Grid workspace display toggle alongside rulers and panels, with helper text that
explains the grid appears at high zoom. Workspace checkboxes also get a real focus-border state, making the dialog a
more complete and keyboard-friendly place to tune editor chrome instead of leaving Pixel Grid hidden only in View.

## I167 — Searchable keyboard shortcuts  ✅
The Keyboard Shortcuts dialog now has a search field, visible/total shortcut count, clear action, and empty state so
users can find actions or key chords like Brush, Duplicate layer, or Cmd+J without scanning every section. Shortcut
filtering is covered by keymap tests and resets when the dialog closes, keeping the power-user help surface tidy.

## I168 — Searchable Open Recent  ✅
Open Recent now has a search field, visible/total count, clear action, and no-match state so a longer recent list
can be narrowed by file name or kind while keeping the browser re-pick explanation honest. Recent filtering is
covered by focused tests and resets when the dialog closes, matching the polish of the searchable shortcuts dialog.

## I169 — Adjustment stack quick starts  ✅
The Properties panel no longer leaves an empty live-adjustment stack as a dead text row. Empty stacks now show a
polished empty state with one-click Brightness-Contrast, Levels, and Curves quick starts, falling back to creating an
adjustment layer when the active target cannot host effects directly. The quick-start metadata is covered by tests.

## I170 — Layer effects quick starts  ✅
The Properties panel now treats an empty Layer Effects stack as an invitation to style, not a dead placeholder.
Empty stacks show a polished state with one-click Drop Shadow, Stroke, and Outer Glow actions while preserving the
full Add menu, preset chips, and save-preset workflow. The quick-start metadata is covered by focused tests.

## I171 — Actionable Layers empty state  ✅
The Layers panel no longer leaves empty layer lists or filter misses as plain labels. Empty documents now offer
one-click Add Layer and Add Group actions from the list area itself, while search or color-label misses explain the
filter state and provide a Clear filters recovery action. The empty-state decision copy is covered by focused tests.

## I172 — Actionable History empty state  ✅
The History panel now uses the same polished empty-state treatment as the other pro panels. With no document it
explains why no timeline is available, and when a history search hides every row it shows a focused no-match state
with a Clear search recovery action. The state decision copy is covered by focused history tests.

## I173 — Saved palette starter state  ✅
The Color panel's empty Saved palette is now a real starter workflow instead of a lone low-context button. It explains
saved palettes, previews the active color, offers a labeled Save action for that exact HEX value, and keeps Paste
palette available from the empty state itself. The empty-state copy and color normalization are covered by tests.

## I174 — Actionable Open Recent empty state  ✅
The Open Recent dialog now treats empty and no-match states as recoverable workflow states. A new empty recent list
offers an Open file action directly in the dashed state, while filtered misses explain the search state and provide a
Clear search action. The empty-state decision copy is covered by focused recent-file tests.

## I175 — Actionable Properties empty state  ✅
The Properties panel no longer stops at a passive “select a layer” message when nothing can be edited. With no
document, it offers Open image and Try sample actions through the canvas action bridge; with a document but no active
target, it offers Add layer and Add Curves actions from the panel itself. The empty-state action metadata is covered
by focused tests.

## I176 — Clear picker target guidance  ✅
The Color Picker options now explain the actual click behavior inline: normal clicks write to the selected FG/BG
target, while Alt-click temporarily samples the opposite target. The guide also reflects merged-vs-layer sampling and
point/area sample size, with focused tests covering both foreground and background primary targets.

## I177 — Tool-specific paint status labels ✅
The status bar no longer labels every paint-like tool as "Brush". Shared paint settings now display under Brush,
Pencil, Eraser, or Clone according to the active tool, keeping eraser and clone feedback semantically honest while
preserving the existing compact size/hardness/opacity/flow/spacing readout. The label mapping is covered by focused
tool-status tests.

## I178 — Selection and fill option guide chips ✅
Magic Wand and Bucket Fill now explain their dense option state directly in the options bar. Dynamic guide chips
summarize threshold, all-similar versus contiguous behavior, 4-way/8-way connectivity, layer versus merged sampling,
edge smoothing, and wand feathering, so selection and fill tools read like deliberate pro controls instead of
abbreviations. The summary text is covered by focused tool-status tests.

## I179 — Gradient recipe guide chip ✅
The Gradient tool now gets the same scan-friendly treatment as selection and fill tools. A dynamic options-bar chip
summarizes the active shape, FG/BG versus transparent ramp, sRGB versus linear-light interpolation, direction, dither
state, and fill opacity, so the gradient recipe is readable without mentally stitching together every compact
control. The summary text is covered by focused tool-status tests.

## I180 — Selection intent guide chips ✅
Marquee and Lasso now expose the same scan-friendly summary treatment as the other dense tool options. Their guide
chips summarize selection combine intent, shape or lasso mode, marquee ratio, and feather edge, while Magic Wand's
existing guide now includes New/Add/Subtract/Intersect intent as part of its summary. The selection guide text is
covered by focused tool-status tests.

## I181 — Text typography guide chip ✅
The Text tool now summarizes its typography recipe directly in the options bar. The guide chip shows the active
font, rounded size, regular/bold/italic style, alignment, and line-height value alongside the existing content,
font, size, line, style, and alignment controls, so click-to-place text reads like a deliberate design workflow.
The text summary is covered by focused tool-status tests.

## I182 — Move and transform target guide chip ✅
Move and Free Transform now explain their numeric geometry target state in the options bar. Editable raster layers
show the active layer name, rounded x/y position, pixel dimensions, and transform angle where relevant, while empty,
locked, group, and adjustment targets explain why numeric controls are unavailable instead of leaving disabled fields
to speak for themselves. The target summary is covered by focused tool-status tests.

## I183 — Crop workflow guide chip ✅
The Crop tool now explains its workflow before a crop box exists. The options bar pairs the existing ratio selector
with a guide chip that summarizes draw-to-start, the active ratio, handle/field refinement, Enter to apply, and Esc
to cancel, making the crop workflow discoverable before the in-canvas geometry HUD appears. The crop guide text is
covered by focused tool-status tests.

## I184 — Viewport zoom step buttons ✅
Zoom and Hand tool options now expose icon buttons for zooming out, zooming in, and fitting the document alongside
the exact zoom percentage and 100% controls. The step buttons reuse the editor's 1.2 zoom factor and 2%-6400% bounds,
with focused helper tests covering stepping, clamping, and non-finite zoom recovery.

## I185 — Context-rich toolbar color well ✅
The side toolbar color well now behaves more like a pro editor control: foreground and background swatches expose
normalized HEX values in their accessible labels and tooltips, while swap and reset controls show the active FG/BG
context alongside their shortcuts. The label formatting is covered by focused toolbar color tests.

## I186 — Canvas viewport control cluster ✅
The always-visible canvas HUD now acts like a real viewport control cluster with zoom out, live zoom percent, zoom in,
fit, and actual-size controls. The HUD, Zoom/Hand options, and View menu all reuse the same tested zoom-step helper,
keeping the editor's 1.2 zoom factor and 2%-6400% bounds consistent across visible entry points.

## I187 — Canvas inspection toggles in the HUD ✅
The canvas HUD now brings ruler and pixel-grid toggles into the same always-visible viewport cluster instead of
leaving them buried in View or Preferences. The toggles show active pressed state, keep shortcut-aware tooltips for
rulers, explain the pixel-grid zoom threshold, and wrap safely on narrow canvases. HUD toggle labels are covered by
focused tests.

## I188 — Contextual status-bar tool hints ✅
The status bar now includes a compact Hint readout that changes with the active tool and document state. It tells
users the next useful gesture for paint, clone, move, transform, selection, crop, fill, gradient, text, picker, zoom,
and hand workflows, including blocked-layer guidance and selection-clear hints when relevant. The hint copy is
covered by focused tests.

## I189 — Pixel Grid keyboard path ✅
Pixel Grid now has a pro-editor keyboard shortcut, Cmd+', that is advertised in the View menu, Keyboard Shortcuts
dialog, and canvas HUD tooltip. The global keymap toggles the grid only when a document is open, and keyboard zoom
commands now reuse the same tested zoom-step helper as the HUD, options bar, and View menu.

## I190 — Selection quick actions on canvas ✅
Active selections now get a compact canvas HUD that shows the selection bounds and feathering beside quick Deselect
and Invert buttons. The actions use the editor's undo-safe selection commands, advertise their keyboard shortcuts in
tooltips, and keep common selection cleanup available without leaving the canvas. The HUD text is covered by focused
tests.

## I191 — Visible panel restore rail ✅
Hiding the right panel dock no longer leaves the workspace without an obvious way back. When panels are hidden, the
canvas gains a slim right-edge restore button with a tooltip for Layers, Properties, History, and Color, preserving
the expanded canvas workspace while making the action reversible without a menu dive. The restore copy is covered by
focused tests.

## I192 — Clone tool recipe guide chip ✅
The Clone tool options now explain the full retouching recipe in the same scan-friendly format as selections, fill,
gradient, text, crop, and geometry tools. Its guide chip summarizes Alt-click source setup, fixed versus aligned
sampling, layer versus merged sampling, size, hardness, opacity, and flow, replacing the loose one-off source hint
with tested copy that matches the active controls.

## I193 — Paint-family recipe guide chips ✅
Brush, Pencil, and Eraser now get the same scan-friendly recipe treatment as Clone and the other dense tools. Brush
and Pencil chips summarize pixel painting, active blend mode, size, edge behavior, opacity, flow, and spacing, while
Eraser explicitly says it removes alpha instead of implying a blend mode applies. Clone's chip now sits with the rest
of the paint dynamics and includes spacing too. The paint-family guide copy is covered by focused tool-status tests.

## I194 — Actionable Recent colors empty state ✅
The Color panel's Recent strip no longer collapses to a bare placeholder before color history exists. Empty Recent now
explains how the session history fills, previews the active color, and offers a Save action that promotes the current
color into the saved palette, matching the more polished Saved palette starter treatment. The recent empty-state copy
is covered by focused tests.

## I195 — Document structure status readout ✅
The status bar now summarizes the document structure alongside size, DPI, and memory. It reports layer count,
visibility, hidden layers, masks, live effect nodes, and layer styles in one compact readout, giving users a quick
pro-editor sense of document complexity without opening panels. The summary formatting is covered by focused
document-stats tests.

## I196 — Explicit document save-state readout ✅
The status bar no longer relies on a tiny filename asterisk as the only save-state signal. It now shows a clear
State readout for unsaved new documents, dirty saved projects, clean saved projects, clean opened images, and the no
document state, making project risk visible in the same place as document size, structure, and memory. The copy is
covered by focused document-stats tests.

## I197 — Export outcome summary ✅
The Export As dialog now shows a compact outcome summary instead of leaving users to infer consequences from separate
fields. It reports the final pixel dimensions, native versus scaled output, PNG/JPEG/WebP encoding, quality for lossy
formats, and whether alpha is preserved or flattened to the chosen matte. The summary formatting is covered by focused
export tests.

## I198 — Export filename download preview ✅
The Export As dialog now previews the exact sanitized download name below the file-name field. It reflects extension
changes when switching PNG/JPEG/WebP, sanitizes unsupported filename characters, and explains the Untitled fallback
for blank names, so the export path no longer hides a last-second rename behind the browser download. The preview
logic is covered by focused export tests.

## I199 — Save Project filename download preview ✅
The Save Project As dialog now mirrors the export flow by previewing the exact sanitized .gimpshop download name.
It strips repeated project extensions, sanitizes unsupported filename characters, and explains the Untitled fallback
for blank names, making project-archive saves as transparent as image exports. The preview logic is covered by focused
project tests.
