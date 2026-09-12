# Improvement items I200–I399

> Archived from `PLAN.md` on 2026-09-02 and editorially revised on 2026-09-12. The entries remain
> oldest first, with their original headings, identifiers, status markers, requirements, measurements,
> deviations, and limits preserved. The original wording is recoverable from `ecf9920c`; status markers
> describe the archive date unless a dated *Status note* says otherwise. For current work, use
> [`PLAN.md`](../../PLAN.md) and its archive index.

This archive records panel, canvas, colour, history, and workspace refinements, one item per entry.

> **Reading evidence in this archive.** Validation statements record the checks available when the
> item closed. They do not establish present-day runtime, deployment, browser, or compatibility status.
> Source-verified, manual, CDP, and browser evidence retain those distinct meanings.

---

## I200 — New Document setup summary ✅
The New Document dialog now previews the canvas it will create before users commit. It summarizes final pixel
dimensions, DPI, and fill/background choice in the same compact outcome style as export and save dialogs, making the
first canvas creation feel deliberate instead of field-only. The setup summary formatting is covered by focused
document-preset tests.

## I201 — New Layer setup summary ✅
The New Layer dialog now previews the raster layer it will create before users commit. It summarizes the final layer
name or automatic-name fallback, raster type, document-sized dimensions, and transparent/white/foreground/background
fill behavior, keeping layer creation as explicit as the New Document, Export, and Save dialogs. The setup summary
formatting is covered by focused layer-meta tests.

## I202 — Text Layer setup summary ✅
The Add Text Layer dialog now resolves its name, copy, font, size/style, alignment, line height, and color controls
into a compact preview before users commit. Long or multi-line text is collapsed into a safe snippet, blank names and
empty copy get explicit fallback labels, and custom font/color inputs are normalized in the summary. The setup summary
formatting is covered by focused text-options tests.

## I203 — Layer stack edit summaries ✅
The New Group, Duplicate Layer, and Rename Layer dialogs now show compact outcome previews before users commit stack
changes. Group creation summarizes the empty container and document bounds, duplication previews the source layer's
current metadata, and rename distinguishes a real rename from blank or unchanged names. The Rename button is disabled
for no-op names so the dialog no longer offers an action that the store ignores. The summary formatting is covered by
focused layer-meta tests.

## I204 — Geometry change previews ✅
The Canvas Size and Image Size dialogs now preview whole-document geometry changes before users apply them. Canvas
resizing shows source-to-target dimensions, signed width/height deltas, and the selected anchor, while image scaling
shows source-to-target dimensions, per-axis scale percentages, and whether proportions are locked. The summary cards
use the same compact outcome style as the layer and export dialogs, and the formatting is covered by focused
dimension tests.

## I205 — Selection adjustment previews ✅
The Feather, Grow, Shrink, and Border selection dialogs now preview the adjustment before users apply it. The result
guide shows current bounds, rounded radius, clipped grow/feather/border outer bounds, shrink envelopes, and explicit
may-empty/unchanged states where exact mask shape can differ from rectangular bounds. The summary formatting is
covered by focused selection-adjustment tests.

## I206 — Preferences state summary ✅
The Preferences dialog now opens with a compact current-state summary for workspace visibility and color settings. It
shows ruler, pixel-grid, and panel visibility, normalized foreground/background colors, and whether the workspace has
anything to reset, giving users an immediate read on what the toggles mean before they change settings. The summary
formatting is covered by focused preferences tests.

## I207 — Shortcut search recovery state ✅
The Keyboard Shortcuts dialog now treats a failed search as an actionable state instead of a bare placeholder. Empty
results show the searched term, explain that no shortcut actions or key chords matched, and offer a Clear search
button directly in the result area. The empty-state copy is covered by focused keymap tests.

## I208 — History search recovery copy ✅
The History panel now carries the active search term into its empty state when filtering hides every timeline row.
Instead of a generic no-match message, it says which history query failed and keeps the inline Clear search recovery
action, making history filtering feel as deliberate as shortcut search. The empty-state copy is covered by focused
history tests.

## I209 — Layer filter recovery copy ✅
The Layers panel now carries active search and color-label filters into its empty state when no layers match. The
empty state names the failed query, the selected color label or unlabeled filter, and keeps the Clear filters recovery
action, making layer-stack filtering as explicit as shortcut and history search. The copy is covered by focused
layer-meta tests.

## I210 — Operation search recovery state ✅
The Properties panel's Add filter/adjustment popover now treats a failed operation search as an actionable recovery
state instead of a bare "No matches" line. Empty results name the searched filter/adjustment text, explain that no
operations matched, and offer a Clear search button directly in the result area. The empty-state copy is covered by
focused op-search tests.

## I211 — Recent file search recovery copy ✅
The Open Recent dialog now carries the active search term into its empty state when no remembered files match. Empty
results name the failed recent-file query and keep the Clear search recovery action, making recent-file filtering as
explicit as shortcut, history, layer, and operation search. The copy is covered by focused recent-file tests.

## I212 — Color picker recipe guidance ✅
The Color Picker options now explain the active sampling recipe in plain language instead of shorthand. The guide
spells out which swatch a click updates, which swatch Alt updates, whether sampling reads the merged composite or
active layer, and whether the picker is using a point sample or averaged area. The picker guide now uses the same
compact tooltip-backed pill as the other tool recipes, and the copy is covered by focused tool-status tests.

## I213 — Paint fixed-behavior chips ✅
The Pencil and Eraser options now explain their fixed behaviors instead of showing bare static labels. Pencil's
Hard edge chip clarifies that hardness is locked at 100%, and Eraser's Erases alpha chip clarifies that it removes
layer alpha instead of applying a paint blend mode. Both chips now use the same tooltip-backed treatment as the rest
of the option-bar guidance, with the behavior copy covered by focused tool-status tests.

## I214 — Compact option field labels ✅
The dense numeric fields in the tool options bar now keep their compact visible labels while exposing full accessible
names and hover guidance. Abbreviations like Thr, Fea, and Spc are now backed by tool-specific meanings such as Magic
wand threshold, Selection feather radius, Magic wand feather radius, Bucket fill threshold, and Brush spacing, so the
professional compact layout no longer depends on users guessing the label. The metadata is covered by focused
tool-status tests.

## I215 — Option slider guidance ✅
The tool options bar sliders now keep their compact visible labels while exposing full accessible names and hover
guidance. Size, Hard, Opac, and Flow are now backed by tool-specific meanings such as Brush size, Brush hardness,
Brush opacity, Brush flow, and Fill opacity, so repeated compact labels no longer hide whether a slider affects paint
strokes, fills, or gradients. The slider metadata is covered by focused tool-status tests.

## I216 — Toolbar shortcut accessibility ✅
The main toolbar now exposes the same shortcut affordance to assistive technology that sighted users see in tooltips.
Tool buttons keep their visual shortcut hints, while their accessible labels now include the displayed shortcut and
their aria-keyshortcuts values normalize app-style chords such as Cmd+T into ARIA-friendly Meta+T. The shortcut
normalization and toolbar labels are covered by focused keymap tests.

## I217 — Color shortcut accessibility ✅
The foreground/background color action buttons now expose their shortcut affordances consistently across the main
toolbar and Color panel. Swap and reset still show X and D in their tooltips, and their accessible labels now include
the same shortcut text while aria-keyshortcuts exposes the normalized key chords. The shared color-action labels are
covered by focused toolbar-color tests.

## I218 — Color panel action context ✅
The Color panel's swap and reset color buttons now use the same context-rich tooltip copy as the main toolbar. Swap
shows the current foreground/background HEX values alongside the X shortcut, and reset spells out the default black
and white targets alongside the D shortcut, keeping both color-control surfaces equally explicit. The shared tooltip
copy is covered by focused toolbar-color tests.

## I219 — Color target button context ✅
The Color panel's FG and BG target buttons now keep their compact labels while exposing the current HEX value and
target-selection meaning in accessible labels and tooltips. Active targets are described as the current edit target,
and inactive targets explain that clicking will select them for color edits. The shared target-button copy is covered
by focused toolbar-color tests.

## I220 — Color edit swatch context ✅
The Color panel's large foreground and background edit swatches now use the same HEX-aware labels and edit tooltips as
the main toolbar swatches. The color wells still keep their compact overlapping Photoshop-style layout, but hovering or
focusing them now reveals the normalized foreground/background color being edited instead of generic color labels. The
shared swatch copy is covered by focused toolbar-color tests.

## I221 — Color swatch label normalization ✅
The Color panel's palette, recent, saved, harmony, and tint/shade swatches now share normalized HEX labels and
tooltips instead of mixing raw lowercase color strings with uppercased display copy. Saved color deletion, recent
color reuse, harmony picks, and tone picks now all expose the same polished color naming style. The shared swatch
label helpers are covered by focused toolbar-color tests.

## I222 — Color channel input guidance ✅
The Color panel's compact RGB and HSV fields now keep their R/G/B/H/S/V labels while exposing full
foreground/background channel names and value ranges in accessible labels and tooltips. Red, green, blue, hue,
saturation, and value controls now describe what they edit instead of relying on single-letter labels alone. The
channel metadata is covered by focused toolbar-color tests.

## I223 — Color spectrum interaction guidance ✅
The Color panel's saturation/value field and hue strip now expose the same hover guidance as the rest of the compact
color controls. Their accessible labels still report the current saturation, value, and hue, while their tooltips now
spell out that users can drag or use arrow keys, with Shift for larger steps. The spectrum control copy is covered by
focused color-picker-control tests.

## I224 — Color HEX field guidance ✅
The Color panel's HEX row now names the active foreground/background target instead of relying on a bare compact
label. The field tooltip explains accepted #RGB and #RRGGBB formats plus Enter/Escape behavior, copy and paste buttons
name the active target and normalized HEX value, and invalid drafts now show a small format message linked to the
input. The shared HEX metadata is covered by focused toolbar-color tests.

## I225 — Saved palette action context ✅
The Color panel's Saved palette icon strip now describes the current palette state instead of using generic button
labels. Copy, clear, and sort actions include the saved-color count when available, disabled states explain why there
is nothing to copy, clear, or sort, and the save action names the active HEX value or explains when it is already
saved. The action metadata is covered by focused saved-color tests.

## I226 — Recent color target context ✅
The Color panel's Recent swatches now explain which foreground/background target a picked color will update instead
of using generic recent-color labels. Recent swatches include recency position, normalized HEX, target-aware aria
labels, and hover tooltips, while the empty-state save action now names the active target and HEX value it will send
to Saved colors. The recent-color metadata is covered by focused recent-color tests.

## I227 — Global command palette ✅
A Cmd/Ctrl+K command palette now provides fuzzy search across every menu command, adjustment, filter, and tool from a
single dialog, mirroring the launchers in pro editors and modern IDEs. Commands are derived directly from the existing
data-driven `MenuBar` menus plus the tool registry, so the palette stays in sync automatically and inherits each
action's enabled/disabled state and shortcut hint; disabled commands are shown dimmed and are not runnable. The pure
matching/ranking core (`src/lib/commandPalette.ts`) prioritizes title-prefix over word-boundary over substring over
subsequence matches, highlights matched ranges, and is covered by 17 focused tests. The dialog reuses the Radix
dialog/ARIA combobox+listbox pattern with full keyboard navigation (↑/↓/Home/End/Enter/Esc), an active-row indicator,
group tags, and a query-aware empty state. Commands run on a deferred macrotask after the palette closes so launching a
command that opens another dialog cannot collide with Radix focus/scroll-lock teardown (and, unlike `requestAnimationFrame`,
the macrotask still fires in background/occluded tabs instead of silently dropping the command).

## I228 — Command palette search synonyms ✅
The command palette now matches curated synonyms so queries find actions by intent, not just exact wording: "resize"
surfaces Image Size, "grayscale"/"bw" surface Desaturate and Black & White, "soften" surfaces Gaussian Blur,
"eyedropper" surfaces the Color Picker tool, "hotkeys" surfaces Keyboard Shortcuts, and so on across every tool,
adjustment, and filter. Aliases live in a single pure table (`src/lib/commandAliases.ts`) keyed by normalized command
title and flow into the existing `PaletteCommand.keywords` field, so synonym hits still rank below real title matches and
nothing new renders in the row. The alias lookup, keyword merging/de-duplication, and synonym-driven ranking are covered
by 13 focused tests.

## I229 — Palette swatch target context ✅
The Color panel's palette, saved, harmony, and tint/shade swatches now explain which foreground/background target a
selection will update instead of relying on generic color labels. Palette swatches now have hover guidance, saved
swatches keep their delete affordance while making the select action target-aware, and generated harmony/tone swatches
name both their recipe and active target. The shared target-aware swatch metadata is covered by focused toolbar-color
tests.

## I230 — Contrast readout guidance ✅
The Color panel's foreground/background contrast pill now explains the actual color pair behind the ratio instead of
showing a generic AA threshold tooltip. Its accessible label and tooltip include normalized foreground/background HEX
values, the current ratio, the rating, and what Low/AA/AAA means for normal text, while the compact visual row remains
unchanged. The contrast readout metadata is covered by focused color-contrast tests.

## I231 — Command palette footer state ✅
The command palette footer now reflects the current result set instead of showing static shortcut text. It reports how
many commands or filtered results are visible, notes disabled results when present, exposes the existing Home/End jump
navigation, and only promises Enter can run something when an enabled command is selected. The footer metadata is pure
command-palette logic and is covered by focused command-palette tests.

## I232 — Visible command palette launcher ✅
The top app chrome now advertises the global command palette with a compact search-style launcher instead of hiding it
behind a menu item and shortcut knowledge. The launcher shows the Cmd+K shortcut, exposes command-count context in its
accessible label and tooltip, and opens the same data-driven palette from the header while keeping the document status
anchored on the right. The launcher metadata is covered by focused command-palette tests.

## I233 — Command palette close affordance ✅
The command palette now has an explicit close button in its header instead of relying only on Esc or outside clicks.
The close control uses Radix dialog close behavior, carries shortcut-aware accessible labels and tooltip copy, and
keeps the existing Esc hint visible beside the search field. The close metadata is covered by focused
command-palette tests.

## I234 — Command palette clear query affordance ✅
The command palette header now keeps a stable clear-search control beside the input so users can reset a non-empty
query without waiting for the no-results state. The control preserves header layout, returns focus to the search
field, and uses query-aware accessible labels and tooltips. The clear-query metadata is covered by focused
command-palette tests.

## I235 — Command palette alias match cues ✅
The command palette now explains synonym-only results instead of leaving them as mysterious fuzzy matches. Commands
found through hidden aliases show a compact `Alias: ...` chip beside their group, while direct title and menu-group
matches stay visually clean. Keyboard and assistive-tech navigation also gets the same context through row labels,
and the match-source ranking plus accessible-label copy are covered by focused command-palette tests.

## I236 — Empty canvas starter action context ✅
The first-run empty canvas now gives its starter cards and preset buttons the same polished context as the rest of
the editor. New, Open, Paste, Sample, and preset actions use tested metadata for labels, tooltips, and accessible
names, while the drag overlay now distinguishes opening a file from placing an image into an existing document. The
empty-canvas metadata is covered by focused tests and keeps the visual layout stable.

## I237 — Compact command palette launcher ✅
The top app chrome now keeps command search visible on tighter widths instead of hiding the launcher until the full
search field fits. A compact search-icon launcher appears below the `lg` breakpoint, shares the same command-count
tooltip and accessible label as the full launcher, and uses tested launcher metadata so both entry points stay in
sync.

## I238 — Top chrome document status context ✅
The top-right document readout now exposes real document context instead of only showing a terse name and zoom. It
keeps the compact visible label, but its tooltip and screen-reader text now include save state, dimensions, DPI, and
zoom, with a useful startup cue when no document is open. The status metadata is covered by focused document-stat
tests and avoids noisy live announcements during zoom changes.

## I239 — Picker option segment context ✅
The Color Picker tool options now explain their compact segmented controls instead of relying on terse FG/BG,
Merged/Layer, and Point/3x3/5x5 labels alone. Picker target, sample source, and sample-size segments now carry
tested accessible labels plus hover titles describing Alt-target behavior, composite-vs-layer sampling, and averaged
sample footprints. The shared toggle primitive accepts optional item metadata without changing existing groups.

## I240 — Selection option segment context ✅
The Marquee, Lasso, and Magic Wand selection options now explain their compact segmented controls without expanding
the options bar. New/Add/Sub/Int combine modes, Rect/Ellipse marquee shape, and Free/Poly lasso mode now use tested
toggle metadata for accessible labels and hover titles, making selection composition easier to understand while
keeping the dense pro-editor layout intact.

## I241 — Magic Wand option segment context ✅
The Magic Wand's remaining compact option segments now explain their behavior without widening the dense options bar.
Contig/All scope, 4-way/8-way connectivity, Merged/Layer sampling, and Smooth/Hard edge modes now use tested toggle
metadata for accessible labels and hover titles, so the wand reads like a precise selection tool instead of a row of
expert-only abbreviations.

## I242 — Bucket Fill option segment context ✅
Bucket Fill's compact option segments now carry fill-specific context instead of terse pro-editor shorthand alone.
Contig/Similar fill scope, 4-way/8-way connectivity, Merged/Layer sampling, and Smooth/Hard edge modes now use tested
toggle metadata for accessible labels and hover titles, making the fill recipe understandable without expanding the
dense options bar.

## I243 — Gradient option segment context ✅
Gradient's compact recipe segments now explain the rendering choices behind their short labels. sRGB/Linear blend
space, Normal/Reverse direction, and Dither/Clean ramp quality now use tested toggle metadata for accessible labels
and hover titles, so gradient setup communicates color interpolation, direction, and banding tradeoffs while keeping
the dense pro-editor options bar intact.

## I244 — Clone Stamp option segment context ✅
Clone Stamp's compact source controls now explain the sampling behavior behind their short labels. Fixed/Aligned
source alignment and Layer/Merged sampling now use tested toggle metadata for accessible labels and hover titles, so
Alt-click clone setup communicates whether the source restarts from the original point or keeps its offset, and whether
pixels come from the active layer or the visible composite.

## I245 — Text tool style toggle context ✅
The Text tool's quick typography controls now expose their state and intent instead of acting like generic icon
buttons. Bold and Italic report pressed state plus action-aware hover and accessible labels, while Left/Center/Right
alignment segments use tested metadata that explains where text will sit inside the text box, keeping the compact text
options bar precise without adding visual clutter.

## I246 — Text layer dialog style toggle context ✅
Layer ▸ Add Text Layer now uses the same tested typography control metadata as the Text tool options bar. Bold and
Italic buttons report pressed state plus action-aware hover and accessible labels, and the Left/Center/Right alignment
segments explain where text will sit inside the text box, keeping menu-created text layers consistent with
canvas-created text setup.

## I247 — Properties text editor toggle context ✅
The Properties panel text-layer editor now matches the polished typography controls used when creating text. Bold and
Italic editing buttons use icon controls with pressed state plus action-aware hover and accessible labels, and
Left/Center/Right alignment now uses the same contextual segmented control metadata instead of a generic select,
making existing text-layer edits feel like part of the same pro typography workflow.

## I248 — Layers row action context ✅
The Layers panel row controls now expose tested action metadata instead of assembling terse labels inline. Visibility
buttons name the target layer and advertise Option-click isolation, thumbnails describe whether they select raster
pixels, adjustment layers, or groups, and mask thumbnails name the target layer plus Shift-click mask enable/disable
behavior, making dense layer-stack editing clearer without changing the compact panel layout.

## I249 — Layers footer action context ✅
The Layers panel footer icon strip now explains its actions from the current document and active-layer state instead
of using generic labels. Add layer/group controls explain when a document is required, mask creation names the target
layer or why a mask cannot be added, and duplicate/delete/reorder buttons name the active layer or explain that a
layer must be selected, keeping the dense layer-management footer useful even when controls are disabled.

## I250 — Layers header control disabled context ✅
The Layers panel header now treats blend mode, opacity, and lock controls as active-layer controls instead of letting
them look editable while callbacks no-op. The shared Select, Slider, and NumberInput primitives support real disabled
styling, and the layer header controls use tested metadata that names the active layer or explains that a layer must
be selected before blend, opacity, or lock edits can apply.

## I251 — Editable canvas HUD zoom percentage ✅
The always-visible canvas HUD zoom readout is now a compact editable percentage field instead of passive text. Users
can type exact zoom values directly in the viewport chrome, commit with Enter or blur, cancel drafts with Escape, and
the shared zoom helper clamps typed values to the same 2%–6400% range used by wheel, button, and menu zoom behavior.

## I252 — History panel action target context ✅
The History panel's Undo, Redo, and Clear buttons now describe their exact target instead of using generic button copy
alone. Undo and Redo name the next command they will traverse, disabled states explain whether a document or history
state is missing, and Clear summarizes the retained undo/redo counts before opening the destructive-history
confirmation.

## I253 — Saved palette capacity visibility ✅
The Color panel now makes saved-palette capacity explicit instead of quietly relying on the 24-color cap. Saved colors
show a compact count badge beside the section title, full palettes explain that saving a new color removes the oldest
entry, and paste/save action metadata now acknowledges that the palette keeps the newest 24 colors.

## I254 — Generated palette save actions ✅
The Color panel's Harmony and Tints & Shades generators can now save their whole generated palette into Saved colors
with one click. Each generated-palette header exposes a tested save action, uses the existing saved-color import path
for dedupe/order/persistence, and keeps the 24-color cap behavior visible through the saved-palette metadata.

## I255 — Generated palette copy actions ✅
The Color panel's generated palettes can now be copied directly as HEX color lists without first moving them into
Saved colors. Harmony and Tints & Shades each expose tested copy-all metadata, use the existing palette clipboard
writer, and show success/error toasts through the canvas action bridge.

## I256 — Recent color palette management ✅
The Color panel's Recent colors strip is now a managed palette lane instead of a passive history. Recent colors can
be copied as HEX values, saved into Saved colors in one click, or cleared without changing the active foreground or
background color, with tested action metadata and store coverage for the clear behavior.

## I257 — Layer Effects searchable add picker ✅
The Properties panel's Layer Effects add menu now behaves like a professional picker instead of a raw label list.
Layer effects can be searched by label, category, description, or intent keywords; the popover shows visible-result
counts, a clear-search affordance, keyboard navigation, and a query-aware empty state. Each effect row now explains
the finish it creates before adding it to the active raster layer, and the catalog/search metadata is covered by
focused layer-style tests.

## I258 — Live filter picker intent search ✅
The Properties panel's live adjustment/filter picker now explains the creative purpose of each non-destructive op
instead of forcing users to recognize names alone. Operation search now matches label, category, parameter label,
description, and intent keywords such as "soften", "grayscale", "white balance", and "rgb shift"; picker rows show
compact descriptions and the adjustment-layer button names the exact layer it will create. The matching and metadata
contract is covered by focused op-search tests.

## I259 — Layers stack semantic search ✅
The Layers panel search now finds the structure users remember, not only layer names. Layer filtering matches type,
blend mode, visibility, lock state, color labels, real masks, live effects, layer styles, and text-layer content, with
token-prefix matching so partial searches stay useful without confusing opposite states like "locked" and "unlocked".
The document tree filter keeps ancestor/descendant context intact and is covered by focused model tests for mask,
blend, label, effect, style, fx, and typography searches.

## I260 — Status bar professional telemetry ✅
The always-visible status bar now uses tested metadata for its compact layer, edit-target, geometry, picker, tool, and
selection readouts instead of assembling terse inline fragments. Layer status now uses readable layer kinds plus the
same stack metadata as the Layers panel, mask targets distinguish enabled masks from disabled masks, selections show
clear feather units, picker readouts include accessible target/source/sample context, and passive values expose hover
tooltips without pretending to be interactive controls.

## I261 — Open Recent pick-again actions ✅
The Open Recent dialog now turns remembered filenames into an honest recovery workflow instead of a passive list.
Each recent image, project, or export row exposes a compact Pick action that opens the file picker while naming the
remembered item, with tooltip/accessibility copy that avoids pretending the browser can reopen local paths without
the user reselecting the file. Recent-file kind labels and pick-again metadata are covered by focused tests.

## I262 — Live panel dock status badges ✅
The dock headers now carry compact live badges so Layers, Properties, History, and Color remain informative even when
sections are collapsed. Layers shows document stack size, Properties shows the active layer effect count, History shows
undo/redo depth, and Color shows saved-palette size with hover/accessibility copy that expands the counts. The shared
badge metadata is covered by focused panel-dock tests.

## I263 — Open Recent overview telemetry ✅
The Open Recent dialog now summarizes the remembered recovery list before users scan individual rows. It shows the
total recent count, image/project/export mix, and newest remembered filename with tooltip/accessibility copy, while
keeping the honest browser re-pick guidance and per-row Pick actions intact. The overview metadata is covered by
focused recent-file tests.

## I264 — Truthful default color reset copy ✅
The toolbar and Color panel reset-color controls now describe the actual app default swatches instead of stale
black/white copy. The store exports the default foreground/background constants, reset tooltips normalize those values,
and focused toolbar-color tests cover both the real defaults and invalid-color fallback behavior.

## I265 — Contextual toolbar tooltips ✅
Toolbar icon hovers now show the canonical tool name, shortcut, and current-state guidance from the same tested hint
engine used by the status bar. Tooltips can now explain locked-layer blockers, mask-vs-pixel paint targets, clone
source setup, selection shortcuts, and empty-document startup guidance without widening the toolbar or adding new
chrome.

## I266 — Status hint hover recovery ✅
The status bar's active-tool Hint readout now behaves like the rest of the compact telemetry instead of becoming
dead truncated text. It is packaged as tested status metadata with an accessible label and styled hover tooltip, so
long selection, transform, clone, and empty-document guidance remains recoverable even when the bottom chrome is
crowded.

## I267 — Document status tooltip parity ✅
The status bar's document state, structure, and memory readouts now use the same styled metadata/tooltip pattern as
layer, target, tool, selection, and hint telemetry. Truncated stack summaries are recoverable on hover, save-state
copy explains whether a project file exists, and memory labels expose their approximate scope including pixels,
masks, selections, and undo history.

## I268 — Command palette recent-command memory ✅
The global command palette now behaves more like a professional command launcher by remembering recently run
commands. Recently used actions float within the existing enabled/disabled ordering, show a compact Recent badge,
and carry accessible "recently used" context while using best-effort local storage that never blocks command
execution. Focused tests cover MRU normalization, storage failure handling, recent ranking, and aria copy.

## I269 — Styled primitive tooltip parity ✅
Shared segmented controls, dock panel headers, the Layers opacity field, and the Open Recent overview now use the
app's Radix-styled tooltip surface instead of native browser title popups. Options-bar recipes, compact mode toggles,
collapsed panel count badges, and dense dialog summaries now feel like one cohesive pro UI surface while keeping their
existing accessible labels and layout.

## I270 — Styled dropdown trigger tooltips ✅
Dropdown triggers can now opt into the same styled tooltip surface as buttons and segmented controls. The Layers
panel's add-mask dropdown uses it instead of a native browser title, keeping the footer action strip visually
consistent while preserving the existing Radix dropdown trigger behavior and accessibility copy.

## I271 — Contextual options-bar tool header ✅
The options bar header now mirrors the active tool's canonical name, shortcut, and contextual guidance instead of
showing a static duplicated tool label. The visible shortcut chip makes tool switching easier to learn, and hovering
the header shows the same state-aware hint used by the toolbar and status bar, including locked-layer blockers and
mask-vs-pixel targets.

## I272 — Command palette selected-action footer ✅
The command palette footer now names the currently selected command instead of showing a generic "Enter to run" hint.
As users arrow through results, the bottom chrome says exactly what Enter will launch, and disabled selections are
called out as unavailable. The footer metadata is covered by focused command-palette tests.

## I273 — Context-aware dialog close affordance ✅
The shared Dialog primitive now names the modal being closed instead of using a generic "Close dialog" label.
Every app dialog inherits a styled close tooltip such as "Close Export As (Esc)" plus an accessible
"Close Export As dialog" label, with focused metadata tests covering trimming, shortcut copy, and fallback titles.

## I274 — Viewport and color-pipeline status tooltips ✅
The status bar's zoom and RGB/Linear badges now use the same tested metadata and styled tooltip surface as the rest
of the bottom chrome. Hovering the zoom value recovers the exact viewport scale, while the compact color-pipeline
badge explains the linear-light compositing path and sRGB display conversion without adding more visible text.

## I275 — Command palette disabled reasons ✅
Disabled command-palette rows now explain why they cannot run instead of only looking dimmed. Menu-derived commands
carry conservative unavailable-state reasons for missing documents, missing selections, inactive layers, locked raster
edits, mask prerequisites, history emptiness, and default workspace state; those reasons render as compact row badges
and are included in footer/aria metadata so blocked actions remain understandable while browsing or searching.

## I276 — Command palette creation-phrase aliases ✅
The command palette now understands common creation phrases for File ▸ New instead of requiring users to know the
short menu label. Queries like "new document" and "new canvas" surface the New command directly, matching the
first-screen workflow language and covering the real multi-word search path with focused alias-ranking tests.

## I277 — Command palette layer-workflow aliases ✅
The command palette now understands layer workflow intent, not just literal menu labels. Natural queries such as
"create raster layer", "create group", "create text", "histogram adjustment", "mask selection", "solo layer",
and "combine layer below" route to the right Layer commands, with focused alias-ranking tests covering creation,
adjustment, mask, visibility, and merge-down search paths.

## I278 — Disabled-only command palette focus ✅
Command palette searches that return only unavailable commands now keep the first result active instead of leaving the
footer generic. Arrow navigation cycles through disabled-only matches so each row's unavailable reason remains
readable, while mixed result sets still skip disabled rows and keep Enter focused on runnable commands.

## I279 — Responsive shared dialog shell ✅
The shared Dialog primitive now fits narrow and short viewports instead of using a fixed 420px surface. Every app
modal inherits a responsive max width, viewport-bounded height, scrollable content body, fixed header, and truncating
title lane so dense dialogs remain usable without their close control drifting off-screen.

## I280 — Disabled-only command palette pointer inspection ✅
Disabled-only command palette result lists now work for pointer users as well as keyboard users. Hovering disabled
rows can move the active highlight only when every match is unavailable, so the footer follows each row's unavailable
reason, while mixed result sets still keep pointer focus and Enter behavior on runnable commands.

## I281 — Sticky shared dialog action rows ✅
Shared dialog action rows now stay reachable inside the responsive modal body instead of scrolling away on short
viewports. The dialog layout helper owns sticky full-width footer classes, common menu dialogs, confirmation dialogs,
save-preset dialogs, discard confirmation, Preferences, and Open Recent use those classes, and focused layout tests
cover the footer contract.

## I282 — Honest disabled canvas HUD affordances ✅
The bottom canvas HUD no longer advertises zoom, fit, actual-size, ruler, or pixel-grid shortcuts while no document is
open. Those controls now use tested metadata that names the disabled requirement, and their icon buttons sit inside
tooltip trigger wrappers so pointer users can still recover why the controls are unavailable.

## I283 — Disabled menu item reasons ✅
Disabled menu rows now explain why they are unavailable instead of only dimming out. The menu bar reuses the same
state-aware unavailable reasons as the command palette, dropdown rows render compact reason badges with fuller aria
labels, and focused primitive tests cover enabled, unknown-disabled, and reason-backed disabled item metadata.

## I284 — Layer mask disabled reason parity ✅
The Layers panel's mask creation dropdown and layer context menu now explain disabled mask actions instead of showing
silent inactive rows. Mask options name missing selections, existing masks, missing masks, and raster-only apply
requirements, reusing the shared disabled-row badge metadata with focused mask-option tests covering the state copy.

## I285 — Disabled Layers footer tooltip triggers ✅
The Layers footer now keeps disabled action tooltips reachable instead of letting native disabled buttons swallow the
hover target. A reusable tooltip-aware icon button preserves normal enabled button behavior while wrapping disabled
buttons, and dropdown triggers can opt into the same disabled-tooltip wrapper for unavailable actions such as adding a
mask before a document exists.

## I286 — Shared color palette disabled tooltip reachability ✅
The shared tooltip-aware icon button now renders disabled icon actions as focusable aria-disabled controls instead of
nesting disabled buttons inside tooltip triggers. The Color panel's Recent, Saved, Harmony, and Tints & Shades action
buttons use that shared primitive, so empty palettes, one-color sort blockers, duplicate active-color saves, and
generated-palette empty states keep their precise explanatory tooltip copy reachable.

## I287 — Shared canvas HUD icon affordances ✅
The bottom canvas HUD now uses the same tooltip-aware icon button primitive as Layers and Color for zoom out, zoom in,
fit, actual size, rulers, and pixel grid controls. Disabled no-document controls still expose their explanatory
tooltips, but the HUD no longer carries bespoke disabled-button wrapper markup for each action.

## I288 — History toolbar disabled tooltip reachability ✅
The History panel's Undo, Redo, and Clear History toolbar buttons now keep their unavailable-state tooltips reachable
when no document or no history stack is present. The buttons still use native disabled semantics for command safety,
but disabled pointer events are passed through to the styled tooltip trigger so the existing state-aware copy is
recoverable on hover.

## I289 — Layers header lock tooltip reachability ✅
The Layers panel header lock control now uses the shared tooltip-aware icon primitive, so its no-layer disabled state
is still discoverable from the first-screen panel chrome. The control keeps the same lock/unlock action when a layer
is active, while the empty-document state renders as an aria-disabled tooltip trigger instead of an unreachable
disabled icon button.

## I290 — Keyboard-reachable disabled dropdown triggers ✅
Disabled dropdown triggers can now become focusable aria-disabled tooltip targets through the shared Dropdown
primitive. The Layers add-mask footer trigger passes its unavailable-state label into that wrapper, so no-document,
no-active-layer, and already-masked states stay discoverable without relying only on pointer hover.

## I291 — Zoom options actual-size disabled affordance ✅
The Zoom and Hand tool options bar now gives the 100% actual-size button the same keyboard-reachable disabled tooltip
treatment as the viewport icon buttons. Its no-document state uses the tested viewport zoom metadata and renders as a
focusable aria-disabled control instead of a native disabled button hidden inside a tooltip wrapper.

## I292 — History toolbar keyboard-reachable disabled reasons ✅
The History panel toolbar now renders unavailable Undo, Redo, and Clear actions as focusable aria-disabled tooltip
targets instead of native disabled buttons. Enabled actions remain real buttons, while no-document, empty-undo, empty-redo,
and empty-history reasons are reachable from both hover and keyboard focus.

## I293 — Shared viewport zoom options metadata ✅
Viewport zoom action labels and zoom input copy now live in the generic viewport zoom helper instead of being scoped
only to the canvas HUD. The Zoom and Hand tool options bar uses that tested metadata for zoom out, zoom in, fit, the
zoom percentage input, and actual size, so top-bar no-document controls expose the same honest disabled copy as the
canvas HUD.

## I294 — Keyboard-reachable disabled select triggers ✅
The shared Select primitive can now render disabled selects as focusable aria-disabled tooltip targets while preserving
normal Radix select behavior when enabled. The Layers blend-mode dropdown uses that path, so the no-layer state explains
itself from both hover and keyboard focus without pretending the menu can open.

## I295 — Keyboard-reachable disabled numeric controls ✅
The shared NumberInput primitive now renders disabled numeric fields with tooltip copy as focusable aria-disabled
readouts while preserving native inputs when enabled. Layers opacity plus Zoom, Move, and Free Transform numeric
controls use that path, and the bottom canvas HUD zoom field now exposes its no-document reason from keyboard focus too.

## I296 — Geometry options disabled field reasons ✅
Move and Transform numeric geometry fields now explain their unavailable state instead of showing silent disabled X, Y,
or angle inputs on the first screen. Shared geometry-control metadata names no-layer, non-raster, locked-layer, and
editable states, and the Tool Options Bar wraps X, Y, and rotation fields in styled tooltips with state-aware aria
labels.

## I297 — Keyboard-reachable disabled slider readouts ✅
The shared Slider primitive can now render disabled sliders with tooltip copy as focusable aria-disabled readouts while
preserving Radix slider behavior when enabled. The Layers opacity slider uses that path, so the no-layer state is
discoverable from keyboard focus as well as hover without pretending opacity can be dragged.

## I298 — Panel search disabled-state clarity ✅
Layers and History search now use a shared compact SearchInput primitive with a focusable disabled readout path. The
no-document layer search and no-document/no-edits history search states carry tested reason copy, so dimmed search
fields explain themselves from keyboard focus instead of becoming silent panel chrome.

## I299 — Panel header toggle context ✅
Panel dock headers now announce the action they perform, not just the panel name. Expanded panels expose Collapse
copy, collapsed panels expose Expand copy, and the tooltip/accessibility text carries the live badge context such as
layer counts, effect counts, history depth, or palette size. The primitive metadata is covered by focused tests so
future panel badges keep the same action-first behavior.

## I300 — Panel dock accordion semantics ✅
The collapsible panel headers now expose proper accordion semantics with aria-expanded and aria-controls, and panel
bodies receive stable React-generated ids even while collapsed. Hidden panels keep an empty controlled region mounted
without rendering the expensive panel content, so Layers, Properties, History, Color, Scopes, and Navigator announce
their collapsed/expanded relationship cleanly to assistive tech while preserving the previous lazy panel behavior.

## I301 — Panel dock badge state tones ✅
Panel dock badges now distinguish active counts from empty or unavailable states. Layer, Properties, History, and Color
badges pick up the accent tone only when they have meaningful live counts, no-document/empty states mute themselves,
and utility panels such as Scopes and Navigator stay neutral while available. Badge-tone metadata and primitive class
mapping are covered by focused tests.

## I302 — Window panel collapse/expand all ✅
The Window menu now includes Collapse All Panels and Expand All Panels actions for quick dock cleanup or full-panel
recovery. The actions route through a shared editor-store setter, disable themselves when every panel is already in
the requested state, and provide command-palette disabled reasons so the new commands explain their current state.
Focused store coverage verifies all six dock panels collapse and expand together.

## I303 — Option-click panel focus gesture ✅
Panel headers now support an Option-click focus gesture: normal click still expands or collapses the chosen panel,
while Option-click expands that panel and collapses the other five dock sections. Header tooltips advertise the
gesture alongside the live badge context, and focused store coverage verifies the shared focus-panel state.

## I304 — Resizable panel dock ✅
The right panel dock is now user-resizable instead of fixed at 288 px. A slim keyboard-accessible separator between
canvas and panels supports drag resizing, ArrowLeft/ArrowRight nudges, Shift+Arrow larger nudges, Home/End bounds,
and double-click reset. Width is clamped to a tested 240-420 px range, reset-workspace restores the default width and
accurately reports that change, and focused tests cover clamp, store, and reset-summary behavior.

## I305 — Persistent panel dock width ✅
Panel dock width now persists as a workspace preference. The store loads a defensively parsed saved width on startup,
resizes write the clamped value back to localStorage, and Reset Workspace persists the default 288 px width. Storage
helpers tolerate malformed values and unavailable/quota-limited storage, with focused tests covering load, clamp, and
persist behavior.

## I306 — Persistent panel dock layout ✅
Panel visibility and collapsed/expanded state now persist with the same defensive workspace-preference discipline as
panel width. The store loads saved panel layout on startup, writes changes from individual toggles, collapse/expand-all,
Option-click focus, and the panel-dock show/hide control, and Reset Workspace persists the default visible layout.
Malformed or partial saved layout data falls back safely, with focused tests covering parser and persistence behavior.

## I307 — First-run sample tour strip ✅
The empty canvas now makes the strongest demo path visible before a file is open. A compact Sample tour strip under
Try Sample calls out editable type, the live grouped/masked/effects stack, and export handoff coverage, with shared
metadata for labels, tooltips, and aria copy so the first screen stays consistent with the sample document's actual
showcase value. Verified by focused empty-canvas tests, production build, and live-browser smoke: the tour renders as
three accessible list items, the sample action remains present, the panel fits inside the default 1280 x 720 viewport,
and the console stays clean.

## I308 — Guided sample tour actions ✅
The Sample tour strip now behaves like a guided entry point instead of static copy. Each tour card is a keyboard
reachable button that opens the layered sample, restores the panel dock if it was hidden, and focuses the panel that
matches the promise: Properties for editable type and handoff, Layers for the live stack. The action labels and target
panels live in the same tested metadata as the visible tour copy. Verified by focused empty-canvas tests, production
build, and live-browser click-through: all three tour buttons open the sample, the empty state disappears, the target
panel is expanded while the sibling panel is collapsed, and the console stays clean.

## I309 — Window panel focus commands ✅
Panel focus is now explicit for keyboard and menu users instead of relying on the Option-click header gesture alone.
The Window menu exposes Focus Layers/Properties/History/Color/Scopes/Navigator Panel commands, each restores the dock
if panels were hidden, expands the target panel, and collapses the rest. Already-focused panels disable with direct
reason copy, and command-palette aliases surface the commands for dock, stack, handoff, overview, histogram, and
palette workflow intent. Verified by focused alias tests, production build, and live-browser smoke through both Window
menu and command palette: focus commands appear, disabled reason copy is announced, executing Layers/Properties focus
updates the dock state, and the console stays clean.

## I310 — Responsive sample-tour cards ✅
The empty-state tour buttons now read like real editor controls: each carries a compact lucide icon for type, layer
stack, or code handoff plus a target-panel cue, and the first-run panel adapts to narrow viewports instead of assuming
a 500 px desktop card. The action grid, sample tour, and presets collapse to one column below the small breakpoint,
the panel scrolls internally when the viewport is tight, and its max width is constrained against the visible viewport
beside the fixed toolbar. Verified by production build and live-browser responsive smoke: the desktop panel stays
centered at 500 px without internal scroll, the 390 x 844 viewport keeps the panel fully onscreen with deliberate
internal scrolling and three icon-bearing tour buttons, and the console stays clean.

## I311 — Guided sample commands ✅
The guided sample paths are now available from File and the command palette, not only the empty-state tour strip. File
adds Try Sample: Editable Type, Try Sample: Live Stack, and Try Sample: Handoff, all sourced from the same tour
metadata as the first-run cards. The sample loader now reports whether it actually opened so a canceled discard prompt
does not trigger panel focus, and palette aliases surface the variants for editable type, live stack/mask, and CSS
handoff intent. Verified by focused metadata/alias tests, production build, and live-browser smoke: File shows all
three variants, searching `handoff css sample` runs Try Sample: Handoff, the layered sample opens with Properties
focused and Layers collapsed, and the console stays clean.

## I312 — Guided workflow documentation ✅
The README and user guide now describe the guided sample and panel-focus workflows that were added in I307-I311. The
User Guide's Starting A Document section explains the Sample tour cards, File > Try Sample variants, and useful
command-palette phrases, while a new Workspace And Panels section documents dock resizing, persistent panel layout,
collapse/expand-all, Window > Focus Panel commands, and the Option-click header focus gesture. README highlights now
call out the guided sample tour as a showcase path.

## I313 — Pass-through group compositing ✅
Pass-through groups now let child layers blend directly against the outer backdrop instead of rendering into an
isolated transparent group and then compositing the group as Normal. The compositor detects plain pass-through groups,
seeds the child render with the current accumulator, and copies the child result back into the normal render target;
groups with aggregate opacity, masks, enabled effects/styles, or transforms stay on the isolated path until those
modifiers can be applied faithfully. Verified by focused eligibility tests, production build, full suite
(**1184 tests green**), and a live-browser WebGL harness: a 1 x 1 isolated Normal group with a mid-gray Multiply child
stayed 128/128/128, while the same child in a pass-through group darkened the gray backdrop to 61/61/61 with a clean
console.

## I314 — Pass-through group defaults and blend picker filtering ✅
New group layers now default to Pass-through, matching desktop editor expectations now that the compositor path is
implemented. The Layers panel blend-mode picker filters its options by active layer type, so Pass-through appears for
groups but is hidden from raster/adjustment/empty states where it behaves like Normal. Layer-row metadata now treats
Pass-through as the compact group default and calls out Normal or other non-default group compositing modes instead.
Verified by focused model/blend-option/layer-meta/compositor tests, production build, full suite (**1187 tests
green**), and live-browser smoke: adding a layer group creates `Group 2 · Group layer · Group · Pass-through`, the
group blend dropdown exposes Pass-through, and the console stays clean.

## I315 — Pass-through docs and public test-count refresh ✅
The user-facing docs now describe the practical pass-through group behavior: new groups default to Pass-through, child
blend modes can interact with the visible backdrop, and groups with aggregate opacity, masks, enabled effects/styles,
or transforms still use the isolated fallback path. README's public test badge, feature table, and Testing & quality
section now match the latest full suite count (**1187 tests green**), while the stats footnote now distinguishes
runtime feature counts from the Vitest total. Verified by `npm run stats` and stale-count searches across README and
the user guide.

## I316 — Pass-through isolation row chip ✅
Pass-through groups now explain their compositor fallback directly in the layer stack. A pass-through group stays
compact as `Group` while it can blend children against the outer backdrop, but the row/status metadata adds
`Isolated` when opacity, an enabled mask, enabled effects/styles, or a transform forces the safe isolated group path.
The chip reuses the same `passThroughGroupEligibility` helper as the WebGL compositor so UI copy and render behavior
share one definition. README's live test count is refreshed to **1188**. Verified by focused layer-meta/compositor
tests, production build, full suite (**1188 tests green**), and live-browser smoke: creating a group, setting opacity
to 50%, and reading the status row shows `Group 2 · Group layer · Group · 50% · Isolated` with a clean console.

## I317 — New Group pass-through setup cue ✅
The Layer > New Group dialog now previews the new pass-through default before creation. Its setup summary includes
`Pass-through default` beside the empty-stack and document-size cues, so users see the group compositing behavior at
the same decision point where they name the group. Verified by focused layer-meta tests, production build, and
live-browser smoke through Layer > New Group: the dialog summary reads
`Group 2 · Group layer · Empty stack container · Pass-through default · 1600 x 1000 px` with a clean console.

## I318 — Project blend-mode import guardrails ✅
Native .gimpshop project loading now validates blend-mode ids instead of trusting arbitrary manifest strings. Unknown
or missing modes fall back to Normal, while Pass-through is preserved only for group layers and normalized back to
Normal for raster or adjustment layers where the UI cannot expose that group-only mode. This keeps hand-edited or old
project files from creating impossible layer states after the pass-through rollout. Verified by focused project-format
tests, production build, and the full suite (**1191 tests green**). README's live test count now matches the suite.

## I319 — Add Group footer pass-through cue ✅
The Layers panel footer now labels its quick group action as `Add pass-through layer group`, with matching tooltip copy
that says it creates a new pass-through group to organize layers. This lines up the one-click footer path with the
Layer > New Group dialog and the new default group compositor semantics. Verified by focused layer-meta tests,
production build, and live-browser smoke: the Layers footer exposes exactly one `Add pass-through layer group` button
with a clean console.

## I320 — Group compositing mode commands ✅
Layer menu and command-palette users can now switch selected groups between Pass-through and Normal without opening
the blend-mode dropdown. The new Set Group Pass-through and Set Group Normal commands disable with direct reasons
when no group is selected or the group already uses that mode, and curated aliases surface them for searches such as
`passthrough group` and `isolated group mode`. Verified by alias tests, production build, full suite (**1192 tests
green**), and live-browser palette smoke: Set Group Normal changed `Group 2` to `Group · Normal`, Set Group
Pass-through restored compact `Group`, and the console stayed clean. README's live test count now matches 1192.

## I321 — Group compositing command guide note ✅
The user guide's Layers section now documents the new group compositing mode commands beside the pass-through behavior
explanation. It names Layer > Set Group Pass-through, Layer > Set Group Normal, and the command-palette search phrases
`passthrough group` and `isolated group mode`, so the keyboard path is discoverable without reading the PLAN.

## I322 — Quiet deterministic Vitest localStorage ✅
Vitest now installs a tiny in-memory `localStorage` before test modules load and resets it before each test. This
keeps storage-backed preferences and custom presets deterministic in the Node environment while removing Node's
experimental localStorage warnings from full-suite output. Verified by focused storage-heavy tests, the full suite
(**1192 tests green**, with no localStorage warning noise), and production build.

## I323 — Pass-through isolation reason tooltips ✅
Pass-through group rows now explain why they become isolated instead of only showing the compact Isolated chip. The
compositor exposes every aggregate modifier that forces isolation (opacity, enabled mask, enabled effects, enabled
styles, or transform), layer metadata turns those into concise tooltips, and the Layers panel attaches that explanation
to the row metadata. Verified by focused compositor/layer-meta tests, production build, and full suite (**1198 tests
green**).

## I324 — Group compositing context-menu switches ✅
Group compositing is now reachable from the layer row itself. The Layers panel context menu includes Set group
Pass-through and Set group Normal, with disabled reasons for non-groups and already-current modes, and both commands
route through the same blend-mode store action as the Layer menu and command palette. Verified by focused layer-meta
tests, production build, and full suite (**1200 tests green**).

## I325 — Status-bar group compositing detail ✅
The active-layer status tooltip now reuses the same group compositing explanation as the Layers row, so isolated
pass-through groups are explained from the bottom status strip as well as the layer stack. Group metadata appends the
pass-through detail to tooltip and aria text while raster/adjustment status output stays unchanged. Verified by focused
status-bar tests, production build, and full suite (**1201 tests green**).

## I326 — Reachable locked-text quick-action tooltips ✅
Properties-panel text quick actions now keep their locked-state guidance reachable. Disabled text actions render as
focusable aria-disabled tooltip triggers instead of native disabled buttons, so locked text layers can still explain
why Center, Fit, and Rasterize actions are unavailable. Verified by production build, live-browser locked-text smoke
showing the Unlock tooltip with no new console logs, and full suite (**1201 tests green**).

## I327 — Properties disabled-preset tooltip reachability ✅
More Properties-panel unavailable controls now keep their explanation reachable. Empty effect-stack and layer-style
toggle buttons use the shared disabled-aware tooltip icon button, while Save look and Save FX render as focusable
aria-disabled tooltip triggers when there is nothing to save. Verified by production build, live-browser Save look
tooltip smoke with no new console logs, and full suite (**1201 tests green**).

## I328 — Scroll-safe layer context menus ✅
Layer context menus now cap themselves to the viewport and scroll internally, preventing long text/mask/group command
sets from placing lower actions below the in-app browser window. This complements the earlier group-command placement
fix and keeps right-click workflows usable on shorter viewports. Verified by production build, live-browser context
menu inspection showing max-height 696px and overflow-y auto with no new console logs, and full suite (**1201 tests
green**).

## I329 — Ungroup context disabled reason ✅
The Layers panel context menu now explains why Ungroup is unavailable on non-group layers instead of presenting a
silent disabled row. The row uses the same compact disabled-reason badge pattern as the newer group compositing
commands. Verified by production build, live-browser text-layer context-menu smoke showing Ungroup unavailable with
Select a group layer first, no new console logs, and full suite (**1201 tests green**).

## I330 — Layer-row style stack summaries ✅
Layer row and active-layer status metadata now surface layer styles alongside masks, effects, blend modes, and color
labels. Enabled style stacks show compact counts such as 1 style or 2 styles, while present-but-disabled style stacks
show styles off; pass-through groups with enabled styles still show their isolated fallback plus the style count.
Verified by focused layer-meta tests, production build, and full suite (**1202 tests green**).

## I331 — Type Styles count includes custom presets ✅
The Type Styles header count now reflects the full available preset set instead of only the six built-in styles.
A small helper counts built-in plus custom presets, keeping the Properties panel badge accurate after users save
their own reusable typography styles. Verified by focused text-style preset tests, production build, full suite
(**1203 tests green**), and live-browser smoke: saving a temporary custom Type Style moved the badge from 6 to 7,
deleting it restored 6, and the console stayed clean.

## I332 — Layer search matches styles-off chips ✅
Layer search terms now line up with the new style-stack row chips. Disabled layer styles add styles off to the
search index, so searching the phrase shown in the Layers panel finds the corresponding layer. Verified by focused
document-filter tests, production build, live-browser search smoke on the editable-type sample, and full suite
(**1203 tests green**).

## I333 — Layer search matches numeric fx/style chips ✅
Layer search now understands the compact numeric chips shown in layer rows. Enabled effect and style stack counts add
search terms such as 1 fx and 2 styles, so users can filter by the exact stack summaries they see in the Layers panel.
Verified by focused document-filter tests, production build, live-browser search for 2 styles on the editable-type
sample, and full suite (**1203 tests green**).

## I334 — Layer search matches group compositing chips ✅
Layer search now indexes group compositing behavior terms. Pass-through groups match pass through/pass-through terms,
plain pass-through groups match backdrop, and isolated groups match isolated, including pass-through groups isolated by
opacity, masks, effects/styles, or transforms. Verified by focused document-filter tests, production build,
live-browser search for isolated on an opacity-isolated pass-through group, and full suite (**1204 tests green**).

## I335 — Layer search tooltip reflects metadata search ✅
The Layers panel search tooltip now accurately describes the widened search index. Instead of saying search only works
by layer name, it now calls out names, masks, effects, styles, labels, and state so the UI copy matches the metadata
chips and behavior terms added in recent passes. Verified by focused layer-meta tests, production build, and full
suite (**1204 tests green**).

## I336 — Layers-panel Merge Down context action ✅
The Layers panel context menu now exposes Merge Down directly on layer rows, opening the same guarded rasterization
confirmation used by the Layer menu and Cmd+E shortcut. The item is disabled with row-specific explanations for groups,
missing same-level lower layers, and lower group blockers, while mergeable raster/adjustment/text pairs still flow
through the canvas compositor action so the visible two-layer composite is baked consistently. Verified by focused
merge-helper tests, production build, live-browser context-menu smoke on the editable sample, and the full Vitest suite
(**1205 tests green**).

## I337 — Merge Down menu disabled reasons ✅
Layer menu and command-palette Merge Down entries now reuse the same layerMergeDownActionMeta reasoning as the Layers
panel context menu. Disabled states call out the real blocker, such as selecting a group, having no same-level lower
layer, or sitting above a group, instead of using a generic non-group-layer message. Verified by production build,
live-browser Layer menu and command-palette smoke on a selected group, and the full Vitest suite (**1205 tests green**).

## I338 — Stamp Visible composite layer ✅
Layer > Stamp Visible now captures the current visible composite into a new full-document raster layer while leaving
the original stack intact. The command inserts the stamped layer above the active layer's top-level stack block, uses a
collision-free Stamped visible name, records a normal undoable history command, and is searchable from Cmd+K with
merge-visible/composite/snapshot aliases. Verified by focused stamp-visible and alias tests, production build,
live-browser Layer menu smoke on the layered sample, and the full Vitest suite (**1211 tests green**).

## I339 — Scroll-safe app dropdown menus ✅
Shared Radix dropdown menus now use the same viewport-aware max height and vertical scrolling as layer-row context
menus. Long application menus such as Layer stay reachable on desktop-height windows, which kept Stamp Visible
clickable from its actual menu location instead of only through search. Verified by production build, live-browser
computed-style/menu smoke showing 696 px max-height with overflow auto, successful Layer > Stamp Visible execution,
and the full Vitest suite (**1211 tests green**).

## I340 — Layers-panel Stamp Visible context action ✅
Layer rows now expose Stamp Visible in their context menu beside Merge Down. Right-clicking a target row can stamp the
current visible composite above that row's top-level stack block, while the original layers remain editable and the
operation stays undoable through the shared canvas action. Verified by production build, live-browser context-menu
smoke on the layered sample, and the full Vitest suite (**1211 tests green**).

## I341 — Collapse and expand all layer groups ✅
Layer > Collapse All Groups and Layer > Expand All Groups now fold or reveal every group in the document through a
single undoable store command. The commands are disabled with precise reasons when there is no document, no group, or
the stack is already fully collapsed/expanded, and Cmd+K can find them through fold/unfold/open/close aliases. Verified
by focused group-collapse helper/store tests, production build, live-browser command-palette smoke on the layered
sample, and the full Vitest suite (**1216 tests green**).

## I342 — Layers-panel collapse/expand all group context actions ✅
Layer-row context menus now include Collapse All Groups and Expand All Groups beside the existing group actions. Pointer
workflow users can fold or reveal the full layer tree without leaving the stack panel, and the entries reuse the same
disabled reasons as Layer menu and Cmd+K. Verified by production build, live-browser context-menu smoke on the layered
sample, and the full Vitest suite (**1216 tests green**).

## I343 — Group row child-count metadata ✅
Group rows now include a direct child-count chip in their layer metadata, so collapsed stacks still advertise how many
layers they contain. The count is supplied by the Layers panel from the document tree while the shared metadata helper
keeps existing non-panel summaries unchanged unless a count is provided. Verified by focused layer metadata tests,
production build, live-browser group-row smoke on the layered sample, and the full Vitest suite (**1217 tests green**).

## I344 — Layer search matches group child-count chips ✅
Layer search now indexes the same direct child-count chips shown on group rows, so queries like 4 children or 1 child
surface the matching stack while preserving the normal ancestor/descendant context. Verified by focused document-filter
tests, production build, live-browser group-search smoke on the layered sample, and the full Vitest suite
(**1218 tests green**).

## I345 — One-click layer filter reset ✅
The layer filter strip now includes a compact clear-filters icon beside the color-label swatches. It clears both the
text query and label filter in one action, while disabled tooltip copy explains the no-document and no-active-filter
states. Verified by focused layer-meta tests, production build, live-browser combined-filter smoke on the layered
sample, and the full Vitest suite (**1221 tests green**).

## I346 — Count-aware layer label filters ✅
Layer color-label filter swatches now expose count-aware tooltip and aria-label copy, including active-state wording
for the selected label. The swatches also report pressed state for assistive tech while keeping the compact color-chip
layout intact. Verified by focused layer-meta tests, production build, live-browser label-count smoke on the layered
sample, and the full Vitest suite (**1224 tests green**).

## I347 — Group tooltips include child counts ✅
Group row metadata tooltips now include the supplied direct-child count before the compositing explanation, keeping the
hover/focus details aligned with the visible row chip. Non-panel tooltip callers keep their previous copy unless they
pass a count. Verified by focused layer-meta tests, production build, live-browser tooltip smoke on the layered sample,
and the full Vitest suite (**1225 tests green**).

## I348 — Layer search count tooltip explains context rows ✅
The compact layer search count now has tooltip metadata that distinguishes direct matches from ancestor/descendant rows
shown for context, while preserving the concise 1/7-style badge. SearchInput exposes an optional count tooltip for other
callers. Verified by focused layer-meta tests, production build, live-browser count-tooltip smoke on the layered sample,
and the full Vitest suite (**1228 tests green**).

## I349 — Status bar reports groups and collapsed groups ✅
The document structure status readout now includes group counts and collapsed-group counts alongside layer visibility,
masks, effects, and styles. This makes complex grouped stacks legible from the footer without opening every group.
Verified by focused document-stats tests, production build, live-browser footer smoke on the layered sample, and the
full Vitest suite (**1229 tests green**).

## I350 — Active group status includes child counts ✅
The active-layer section of the status bar now receives the selected group's direct-child count from the document tree,
so group rows and footer metadata stay consistent. Group status tooltips also inherit the child-count context. Verified
by focused status-bar tests, production build, live-browser active-group smoke on the layered sample, and the full
Vitest suite (**1230 tests green**).

## I351 — Portra Soft one-click look preset ✅
The built-in look presets now include Portra Soft, a gentle editable portrait/product look made from Exposure, Color
Temperature, Vibrance, negative Clarity, Film Grain, and Vignette nodes. Registry tests assert the preset exists and
that every node stays wired to real operation parameters; stats now report 21 one-click looks. Verified by focused
registry tests, stats, production build, live-browser preset-application smoke on the layered sample, and the full
Vitest suite (**1231 tests green**).

## I352 — Look preset buttons explain editable node counts ✅
Look preset buttons now use shared metadata for aria labels and tooltips, naming the editable adjustment-node count and
explaining disabled states when the active layer cannot host live effects. Built-in and custom preset buttons share the
same copy path. Verified by focused registry/preset metadata tests, production build, live-browser tooltip smoke on
Portra Soft, and the full Vitest suite (**1233 tests green**).

## I353 — Effect stack toggle names node counts ✅
The Properties panel effect-stack bypass control now uses shared metadata that names how many effect nodes will be
bypassed or re-enabled, including mixed enabled/disabled stacks and empty-stack disabled copy. Verified by focused
effect-meta tests, production build, live-browser stack-toggle smoke on the layered sample, and the full Vitest suite
(**1237 tests green**).

## I354 — Layer effects preset buttons explain style counts ✅
Layer effects preset buttons now expose tooltip and aria-label copy naming how many editable layer effects they append,
with built-in and custom FX presets sharing the same metadata helper. Verified by focused layer-style metadata tests,
production build, live-browser Frosted Glass tooltip smoke on the layered sample, and the full Vitest suite
(**1239 tests green**).

## I355 — Save-preset buttons name stack sizes ✅
The Properties panel save-look and save-FX controls now use count-aware metadata: populated stacks name how many nodes or
layer effects will be saved, while empty stacks explain what must be added before saving. Verified by focused
effect/layer-style metadata tests, production build, live-browser save-button smoke on the layered sample, and the full
Vitest suite (**1243 tests green**).

## I356 — Layer effects stack toggle names style counts ✅
The Layer Effects bypass control now mirrors the live-adjustment stack toggle with count-aware labels for bypassing or
re-enabling style effects, including mixed enabled/disabled stacks and empty-stack disabled copy. Verified by focused
layer-style metadata tests, production build, live-browser styled-layer toggle smoke on the layered sample, and the full
Vitest suite (**1247 tests green**).

## I357 — Gold Foil layer effects preset ✅
Layer Effects now include a Gold Foil preset for editable metallic title/card treatments, built from Gradient Overlay,
Bevel & Emboss, Inner Shadow, and Drop Shadow. Stats now report 11 layer-style presets. Verified by focused
layer-style metadata tests, stats, production build, live-browser preset-application smoke on the layered sample, and
the full Vitest suite (**1248 tests green**).

## I358 — Searchable look and FX preset chips ✅
The Properties panel preset chip rows are now searchable. Look presets filter by preset name, editable node count,
nested adjustment type, and operation category, so Portra, grain, Stylize, and 3 nodes all narrow the list. Layer Effects
presets get the same treatment for preset names, style counts, and nested style types such as bevel, shadow, and
outer-glow. Both rows show visible/total counts, clear buttons, and empty-search recovery while keeping save-preset
actions reachable. Verified by focused effect/layer-style metadata tests, production build, stats, and the full Vitest
suite (**1256 tests green**).

## I359 — Searchable Type Style chips ✅
Editable text Type Styles now get the same preset-discovery treatment as look and FX presets. The Properties text
section filters built-in and custom Type Styles by style name plus typography traits including font family labels,
alignment, weight/style, color, size, line height, and tracking; the row shows visible/total counts, a clear action, and
an empty-search recovery state while leaving Save Type reachable. Focused Type Style tests cover label, Display font,
italic, center alignment, tracking, custom color, custom alignment, defensive blank-search copies, and empty-state copy.
Verified by focused text-style preset tests, production build, full Vitest suite (**1259 tests green**), and live-browser
smoke on the layered sample: Display filters to Poster at 1/6, an empty query shows 0/6 recovery, clear restores 6/6,
and the console stays clean.

## I360 — Type Style chips describe their typography ✅
Type Style chips now share tested button metadata that names the exact typography a preset will apply before the user
clicks it: font family, size, weight/style, alignment, line height, tracking, and color. Built-in and custom Type Style
chips use the same metadata path through the Properties panel's tooltip-capable chip control, so searched rows remain
accessible and self-describing. Verified by focused text-style preset metadata tests, production build, full Vitest suite
(**1260 tests green**), and live-browser smoke on the layered sample: Display filters to Poster at 1/6, the Poster
chip exposes the full typography aria label, the matching tooltip appears on hover, and the console stays clean.

## I361 — Command palette preset commands ✅
Look presets, Layer Effects presets, and Type Style presets are now first-class command-palette actions. Built-in and
custom presets are injected alongside menu/tool commands with state-aware disabled reasons, stable ids, and hidden
keywords from their nested adjustment nodes, layer-style nodes, and Type Style typography summaries. This means searches
such as grain, Portra Soft Look, bevel, Gold Foil FX, Display, or Poster Type Style can apply the right preset directly
from Cmd/Ctrl+K. Verified by focused preset-palette metadata tests, production build, stats, and the full Vitest suite
(**1264 tests green**), plus live-browser command-palette smoke on the layered sample: Gold Foil FX appears under Layer
Effects Presets, Poster Type Style appears under Type Style Presets with the correct text-layer disabled reason on a
raster layer, Portra Soft Look applies from the palette, the active base layer reaches 8 fx, and the console stays clean.

## I362 — Token-aware command palette keyword matching ✅
Hidden command-palette keywords now match multi-word queries by real keyword tokens instead of allowing a whole long
keyword string to satisfy a query as a scattered subsequence. Phrase aliases such as white balance still work, curated
workflow aliases such as isolated group mode and css handoff stay covered with explicit terms, and precise preset queries
such as Portra Soft Look no longer surface unrelated Type Style presets just because their typography summaries contain
scattered matching letters. Verified by focused command-palette, command-alias, and preset-palette tests, production
build, stats, and the full Vitest suite (**1266 tests green**), plus live-browser command-palette regression smoke on
the layered sample: the exact "portra soft look" query showed only "Apply Portra Soft Look", no Type Style preset false
positives, applied from the palette to the selected Base gradient plate, moved the active layer from 2 fx to 8 fx, closed
the palette, and left the console clean.

## I363 — Command palette query insight strip ✅
Active command-palette searches now get a compact insight strip above the results. It names the current best runnable
match, explains whether the hit came from the title, a hidden alias, or a command group, summarizes runnable versus
unavailable results, and shows the leading result groups so preset-heavy searches feel easier to trust at a glance.
Verified by focused command-palette tests, production build, stats, and the full Vitest suite (**1271 tests green**),
plus live-browser smoke on the layered sample: the exact "portra soft look" query showed Best Apply Portra Soft Look,
Alias: portra soft look, 1 runnable result, Look Presets 1, no Type Style false positives, then Enter applied the preset
to the selected Base gradient plate, moved it to 8 fx, closed the palette, and left the console clean.

## I364 — Command palette result group filters ✅
The command-palette insight strip now turns leading result groups into accessible filter chips. Active searches show
All plus the top groups with counts, clicking a group scopes the current result list without rewriting the query, and
typing a new query resets the filter back to All. The chip labels are command-palette-specific and the buttons carry a
stable data attribute so they do not collide with other toolbar controls that also start with "Show". Verified by
focused command-palette tests, production build, stats, and the full Vitest suite (**1275 tests green**), plus
live-browser smoke on the layered sample: searching "preset" showed All 39, Look Presets 21, Image 1, and Layer Effects
Presets 11; clicking Look Presets scoped all 21 visible options to that group, All restored 39 options, a new "portra
soft look" query reset All while keeping the token-aware Portra result clean, and the console stayed clean.

## I365 — Command palette group buckets prioritize useful result density ✅
Command-palette group chips now sort by result count, with original result order only used as a tie breaker. This keeps
rich buckets such as Look Presets, Layer Effects Presets, and Type Style Presets ahead of incidental one-result groups
when a broad query such as "preset" matches many command families. Verified by focused command-palette tests,
production build, stats, and the full Vitest suite (**1276 tests green**), plus live-browser smoke on the layered
sample: searching "preset" showed All 39, Look Presets 21, Layer Effects Presets 11, and Type Style Presets 6 in that
order, with no Image chip crowding the top buckets and a clean console.

## I366 — Color Picker click-target swatch intent ✅
The Color Picker options bar now makes the actual click behavior visible instead of hiding it in long tooltip copy.
A compact intent pill shows Click and Alt-click targets with live foreground/background swatches, while the existing
target, source, and sample-size controls remain beside it. The pure picker-intent metadata uppercases swatch colors,
flips correctly when the primary picker target is Background, and names the merged/layer source plus sample footprint.
Verified by focused tool-status tests, production build, stats, and the full Vitest suite (**1278 tests green**), plus
live-browser smoke: selecting the Color Picker tool showed one intent pill with Click FG and Alt-click BG, default
swatches #F2F2F4/#17171A, the existing FG/BG/Merged/Layer/Point/3x3/5x5 controls, and the long picker guide text; a
second browser check switched the picker target to Background and verified the pill flipped to Click BG / Alt-click FG
with swatches swapped, all with a clean console.

## I367 — Color Picker next-pick status swatch preview ✅
The status bar now mirrors the Color Picker's next-pick target before any sample has been taken. When no last-picked
color exists, the compact picker readout shows the selected foreground/background swatch color with accessible copy
that names the target, source, and sample footprint; once a color is picked, the existing Last pick readout still wins.
Verified by focused status-bar metadata tests, production build, stats, and the full Vitest suite (**1279 tests green**),
plus live-browser smoke: selecting the Color Picker with Background active showed the status bar's next-pick swatch as
#17171A, then switching back to Foreground changed it to #F2F2F4, all while preserving the target/source/sample text and
keeping the console clean.

## I368 — Color Picker last-pick options chip ✅
The Color Picker options bar now keeps the latest sampled color visible beside the click-intent pill. After a successful
sample, a compact Last pick chip shows the sampled swatch and hex plus target/source/sample-size/position details, with
full accessible copy for the exact swatch, source, footprint, and document coordinate. Verified by focused tool-status
metadata tests, production build, stats, and the full Vitest suite (**1281 tests green**), plus live-browser smoke on
the layered sample: before sampling there was no Last pick chip, after clicking the canvas the chip showed the sampled
#C6E41A foreground/merged/point readout at x 840, y 520, the status bar matched the same sample, and a filtered
finished-code console check reported zero new warnings or errors.

## I369 — Copy last picked color ✅
The Color Picker's Last pick chip now includes a compact copy button that writes the sampled HEX value to the clipboard
and reports success through the existing toast system. The shared text clipboard helper now falls back to the
textarea/execCommand path when navigator.clipboard.writeText is denied, improving copy reliability for the new chip and
existing text/HEX/palette copy flows. Verified by focused tool-status and clipboard tests, production build, stats, and
the full Vitest suite (**1282 tests green**), plus live-browser smoke on the layered sample: after sampling #88BC15,
the options bar exposed Copy last picked color #88BC15 to clipboard, clicking it produced Copied #88BC15, the browser
clipboard contained #88BC15, and a filtered finished-code console check showed zero new warnings or errors.

## I370 — Save last picked color ✅
The Color Picker's Last pick chip now also includes a compact save action for sending the sampled HEX value directly to
the saved palette. The save button uses the same metadata as the chip, moves existing saved colors back to the top, and
reports either Saved or Moved through the shared toast system. Verified by focused tool-status tests, production build,
stats, and the full Vitest suite (**1282 tests green**), plus live-browser smoke on the layered sample: after sampling
#88BC15, the options bar exposed Copy and Save actions, clicking Save produced Saved #88BC15 to palette, and a filtered
finished-code console check showed zero new warnings or errors.

## I371 — Color Picker layer-sampling availability warning ✅
The Color Picker options bar now explains the inactive Layer source state instead of letting users discover it only
after a failed canvas click. When Layer sampling is selected without an active raster layer, a compact warning pill says
Layer sample unavailable and points users toward selecting a raster layer or switching back to Merged. Verified by
focused tool-status tests, production build, stats, and the full Vitest suite (**1285 tests green**), plus live-browser
smoke on the empty editor: Color Picker opened with no warning in Merged mode, switching the source to Layer produced
one warning pill, the Layer radio was selected, and a filtered finished-code console check showed zero new warnings or
errors.

## I372 — Color Picker locked-layer sample warning ✅
Layer-source picker guidance now follows the sampler's real availability rule: the active layer must be raster-backed
and unlocked. Locked active raster layers now show a distinct Layer sample locked warning with guidance to unlock the
layer, pick another raster layer, or return to Merged. Verified by focused tool-status tests, production build, stats,
and the full Vitest suite (**1286 tests green**), plus live-browser smoke on the layered sample: locking the active
editable text layer, switching the Color Picker source to Layer, and reading the options bar produced one Layer sample
locked pill, no missing-layer warning, and zero new filtered console warnings or errors.

## I373 — Color Picker Layer-source recovery action ✅
Layer-source picker warnings now include a compact Use Merged action, turning the warning from passive explanation into
a one-click recovery path. The action reuses tested warning metadata and switches the Color Picker source back to the
visible merged composite without requiring users to re-find the source segmented control. Verified by focused
tool-status tests, production build, stats, and the full Vitest suite (**1286 tests green**), plus live-browser smoke on
the empty editor: switching Color Picker source to Layer showed one warning with Use Merged, clicking it selected
Merged, cleared the warning/action, and produced zero new filtered console warnings or errors.

## I374 — Color Picker option palette commands ✅
The command palette now exposes the Color Picker's target, source, and sample-footprint setup as direct Tool Options
commands. Searches such as sample background, picker merged, active layer sample, and 5x5 average can switch the
picker into the requested mode and bring the Color Picker tool forward without hunting through the options bar. Verified
by focused command-alias tests, production build, stats, and the full Vitest suite (**1287 tests green**), plus
live-browser smoke on the empty editor: palette commands selected the Color Picker, switched to 5x5 average sampling,
changed the target to Background with the intent pill updated, switched source to Layer, showed the layer-sampling
warning/recovery action, and produced zero new filtered console warnings or errors.

## I375 — Color Picker send last pick to opposite swatch ✅
The Color Picker's Last pick chip now includes a direct transfer action for the opposite swatch. After sampling into
Foreground, the new action sends that exact HEX to Background; after sampling into Background, it sends the sample to
Foreground. The action uses tested metadata for its accessible label and tooltip, reuses the existing color-store
setters, and reports the result through the shared toast system. Verified by focused tool-status tests, production
build, stats, and the full Vitest suite (**1288 tests green**), plus live-browser smoke on the layered sample: sampled
#88BC15, confirmed the transfer button read "Send last picked color #88BC15 to the background swatch", clicked it,
confirmed both foreground and background inputs read #88BC15, saw the transfer toast, and produced zero new filtered
console warnings or errors.

## I376 — Color Picker Last pick menu and palette actions ✅
The Color Picker's latest sample is now reachable from the Edit menu and command palette, not only the options-bar
chip. Copy Last Picked Color, Save Last Picked Color, and Send Last Pick to Opposite Swatch stay disabled with a direct
"Sample a color with the Color Picker first" reason until a sample exists, then reuse the same normalized Last pick
metadata as the chip for HEX copy, palette save, and opposite-swatch transfer. Curated aliases surface the commands
from sampled-color intent phrases such as copy sampled hex, save picked color, and send sample to background swatch.
Verified by focused command-alias tests, production build, stats, and the full Vitest suite (**1289 tests green**),
plus live-browser command-palette smoke on the layered sample: sampled #88BC15, searched "send sample to background
swatch", ran Send Last Pick to Opposite Swatch from a 265-command palette, confirmed both color inputs read #88BC15,
saw the transfer toast, and produced zero new filtered console warnings or errors.

## I377 — Color panel readable foreground action ✅
The Color panel's foreground/background contrast readout is now actionable. A compact readable-foreground button
chooses black or white, whichever produces stronger WCAG contrast against the current background, and applies it to the
foreground swatch without changing the background. The suggestion metadata is tested in the color-contrast helper so
the UI can expose a stable aria label and tooltip with the chosen HEX, ratio, and rating. Verified by focused
color-contrast tests, production build, stats, and the full Vitest suite (**1290 tests green**), plus live-browser
smoke in the Color panel: set FG and BG to #808080, saw Low contrast at 1.0:1, clicked
"Set foreground to readable #000000 for background #808080", confirmed foreground #000000, background #808080, and
the contrast readout improved to 5.3:1 AA with zero new filtered console warnings or errors.

## I378 — Set Readable Foreground command ✅
The readable-foreground contrast fix is now available from the Edit menu and command palette, so keyboard users can
apply the same black/white foreground suggestion without opening the Color panel. The command uses the tested contrast
suggestion helper against the current background swatch, updates foreground, and reports the chosen HEX plus contrast
ratio through the toast system. Curated aliases surface it from accessibility phrases such as wcag contrast fix and
readable text color. Verified by focused command-alias tests, production build, stats, and the full Vitest suite
(**1291 tests green**), plus live-browser command-palette smoke on the empty editor: the 266-command palette found Set
Readable Foreground from "wcag contrast fix", ran it, changed foreground to #FFFFFF against background #17171A, showed
the 18:1 contrast toast, and produced zero new filtered console warnings or errors.

## I379 — Color panel copy contrast summary ✅
The Color panel's contrast readout now includes a compact copy action for design handoff. It copies a normalized
summary such as `FG #F2F2F4 on BG #17171A - contrast 16:1 (AAA)`, with tested metadata for the accessible label and
tooltip so the action names the exact foreground/background pair before users click it. Verified by focused
color-contrast and clipboard helper tests, production build, stats, and the full Vitest suite (**1292 tests green**).
Live-browser smoke confirmed the button rendered for `#F2F2F4` on `#17171A`, the readout reported `16:1, AAA`, the
click reached the app with zero new filtered console warnings or errors, and the in-app browser surfaced its expected
background-focus Clipboard API limitation as a toast during automated verification.

## I380 — Friendly clipboard focus errors ✅
Clipboard actions now normalize the common browser `Document is not focused` failure into actionable UI copy instead
of surfacing a raw DOMException. A shared `clipboardErrorMessage` helper preserves specific validation errors but turns
focus-denied clipboard writes into "Click inside the editor and try again." Color panel copy/paste actions, the
Color Picker Last pick chip, and the related Edit-menu copy commands now use the helper. Verified by focused clipboard
tests, production build, stats, and the full Vitest suite (**1293 tests green**), plus live-browser smoke of the
contrast-copy denial path: the toast read "Could not copy contrast summary. Click inside the editor and try again."
with zero new filtered console warnings or errors.

## I381 — Clipboard copy error consistency ✅
The friendly clipboard-focus formatter now covers the remaining text-handoff copy surfaces as well. Properties-panel
text export buttons and Layers-panel text handoff actions now use `clipboardErrorMessage`, matching the Color panel,
Color Picker Last pick chip, and Edit-menu copy commands. Specific validation errors still pass through unchanged,
while browser focus-denied clipboard writes get the actionable "Click inside the editor and try again" copy. Verified
by focused clipboard tests, production build, grep verification that text-copy UI handlers use the helper, stats, and
the full Vitest suite (**1293 tests green**).

## I382 — Copy Contrast Summary command ✅
The Color panel's contrast handoff copy is now reachable from the Edit menu and command palette. Copy Contrast Summary
uses the same normalized `colorContrastCopyText` payload as the panel button, routes through the shared clipboard
helper, and reports friendly clipboard-focus errors through `clipboardErrorMessage`. Curated aliases surface it from
phrases such as copy wcag contrast and ratio handoff. Verified by focused command-alias tests, production build, stats,
and the full Vitest suite (**1294 tests green**), plus live-browser command-palette smoke on the empty editor:
Cmd+K opened the 267-command palette, "copy wcag contrast" ran Copy Contrast Summary, the friendly clipboard-focus
toast appeared, and zero new filtered console warnings or errors were produced.

## I383 — Set Readable Background command ✅
Contrast fixing now works from either side of the foreground/background pair. `readableBackgroundSuggestionMeta`
chooses black or white for the background behind the current foreground, matching the readable-foreground helper's
normalized ratio/rating metadata. Edit > Set Readable Background and command-palette aliases such as readable
background color and wcag background fix apply the chosen background swatch and report the resulting contrast ratio.
Verified by focused color-contrast and command-alias tests, production build, stats, and the full Vitest suite
(**1296 tests green**), plus live-browser command-palette smoke on the empty editor: the new command ranked first for
readable background color, set both background swatch inputs to `#000000` behind the default light foreground, and
produced zero new filtered console warnings or errors.

## I384 — Copy Color CSS Tokens ✅
The Color panel's contrast row now has a code copy action for prototype handoff. `colorContrastCssTokensText` exports
the current foreground/background pair as `--gimpshop-fg` and `--gimpshop-bg`, includes a sample
`.gimpshop-color-pair` rule, and preserves the contrast ratio/rating as a CSS comment. The same action is available
from Edit > Copy Color CSS Tokens and command-palette aliases such as css color tokens and theme handoff. Verified by
focused color-contrast and command-alias tests, production build, live-browser smoke, stats, and the full Vitest suite
(**1298 tests green**). Browser smoke confirmed the Color panel rendered exactly one CSS-token button, the 269-command
launcher found Copy Color CSS Tokens from css color tokens, the copy action reached the expected toast path, and zero
new filtered console warnings or errors were produced.

## I385 — Save Contrast Pair ✅
The Color panel's contrast row can now stash the current foreground/background pair directly into Saved colors. The
new plus action shares tested `colorContrastSavePairMeta` copy with Edit > Save Contrast Pair, while command-palette
aliases such as save wcag pair and save palette contrast route keyboard users to the same bulk `addSavedColors`
workflow. Verified by focused color-contrast and command-alias tests, production build, live-browser smoke, stats, and
the full Vitest suite (**1300 tests green**). Browser smoke confirmed one save-pair button rendered, the 270-command
launcher found Save Contrast Pair from save wcag pair, the success toast appeared, both `#F2F2F4` and `#17171A`
appeared in Saved colors, and zero new filtered console warnings or errors were produced.

## I386 — Saved palette CSS token export ✅
Saved colors now have a CSS-token handoff path in addition to the existing HEX-list copy. `savedPaletteCssTokensText`
normalizes, dedupes, caps, and exports the palette as numbered variables such as `--gimpshop-palette-01`, while
`savedPaletteCssTokensMeta` gives the Saved header's code action exact count-aware labels and disabled copy for empty
palettes. Verified by focused saved-colors tests, production build, live-browser render smoke, stats, and the full
Vitest suite (**1302 tests green**). Browser render smoke confirmed the Saved header exposed exactly one "Copy 3 saved
colors as CSS tokens" action beside the regular HEX copy, the saved contrast pair remained visible as `#F2F2F4` and
`#17171A`, and zero new filtered console warnings or errors were produced.

## I387 — Saved palette CSS token command ✅
The Saved palette CSS export is now keyboard-discoverable. Edit > Copy Saved Palette CSS Tokens runs the same
`savedPaletteCssTokensText` formatter as the Color panel code action, carries an explicit disabled reason when no
saved colors exist, and is searchable through command-palette aliases such as saved palette css and swatches theme
tokens. Verified by focused command-alias tests, production build, live-browser command-palette smoke, stats, and the
full Vitest suite (**1303 tests green**). Browser smoke confirmed the launcher reported 271 commands, the saved-palette
CSS action existed beside three saved colors, saved palette css found the command, the copy action reached the expected
toast path, and zero new filtered console warnings or errors were produced.

## I388 — Saved palette command parity ✅
The existing Saved palette HEX copy and hue sort actions are now keyboard-discoverable too. Edit > Copy Saved Palette
uses the same HEX clipboard helper as the Color panel, Edit > Sort Saved Palette by Hue calls the existing store sort,
and both commands carry explicit disabled reasons for empty or single-color palettes. Aliases such as copy saved hex
and sort saved hue route directly to the right actions. Verified by focused command-alias tests, production build,
live-browser command-palette smoke, stats, and the full Vitest suite (**1304 tests green**). Browser smoke confirmed
the launcher reported 273 commands, sort saved hue found and ran Sort Saved Palette by Hue, the saved palette reordered
with `#88BC15` first, copy saved hex found Copy Saved Palette and reached the expected toast path, and zero new
filtered console warnings or errors were produced.

## I389 — Copy Document Status command ✅
Document state can now be copied as a compact handoff block. `documentStatusCopyText` exports the active document name,
save state, pixel dimensions, DPI, zoom, layer/group/mask/effect/style structure, and estimated memory including undo
history. Edit > Copy Document Status is disabled with explicit no-document guidance and is searchable through aliases
such as doc stats handoff and copy document memory. Verified by focused document-stats and command-alias tests,
production build, live-browser command-palette smoke on the layered sample, stats, and the full Vitest suite
(**1307 tests green**). Browser smoke confirmed the sample opened, the launcher reported 274 commands, doc stats
handoff found Copy Document Status, the copy action reached the expected toast path, and zero new filtered console
warnings or errors were produced.

## I390 — Copy Active Layer Status command ✅
The selected layer now has its own copyable handoff block. `activeLayerStatusCopyText` reports the layer name, type
(including editable text layers), visible/locked state, size, position, rotation, opacity, blend mode, and the same
mask/effect/style/color-label detail string used by the Layers panel. Edit > Copy Active Layer Status is disabled with
explicit no-layer guidance and is searchable through aliases such as active layer status and copy layer state. Verified
by focused layer-meta and command-alias tests, production build, live-browser command-palette smoke on the layered
sample, stats, and the full Vitest suite (**1310 tests green**). Browser smoke confirmed Try Sample opened, the
launcher reported 275 commands, active layer status found Copy Active Layer Status ahead of Document Status, the copy
action reached the expected toast path, and zero new filtered console warnings or errors were produced.

## I391 — Copy Selection Status command ✅
Selections now have a copyable status block for mask/crop/debug handoff. `selectionStatusCopyText` reports whether a
selection is active, the selection canvas size, bounds origin and dimensions, feather radius, and weighted coverage so
antialiased or feathered selections stay meaningful outside the editor. Edit > Copy Selection Status is disabled with
explicit no-selection guidance and is searchable through aliases such as selection bounds handoff and copy selection
coverage. Verified by focused selection-HUD and command-alias tests, production build, live-browser smoke on the
layered sample after Text to Selection, stats, and the full Vitest suite (**1313 tests green**). Browser smoke confirmed
the launcher reported 276 commands, Text to Selection created an active selection, Copy Selection Status was found from
selection bounds handoff, the copy action reached the expected toast path, and zero new filtered console warnings or
errors were produced.

## I392 — Layer-status alias collision fix ✅
The document-status alias no longer steals layer-status searches after Copy Document Status becomes recent. Copy
Document Status now advertises document structure instead of the broader hidden keyword layers, and the command-alias
tests include a recency-aware regression proving layer status handoff still ranks Copy Active Layer Status first even
when Copy Document Status has MRU bonus. Verified by focused command-alias tests, production build, live-browser
command-palette smoke, stats, and the full Vitest suite (**1313 tests green**). Browser smoke confirmed layer status
handoff surfaces Copy Active Layer Status without Copy Document Status intruding, and zero new filtered console warnings
or errors were produced.

## I393 — Navigator quick zoom controls ✅
The Navigator panel is now an active navigation control instead of only a minimap. When expanded, it shows Zoom out,
Zoom in, Fit, and 100% controls under the composite thumbnail, plus a tested document/view summary with the current
zoom, document dimensions, visible pixel span, and visible coordinate range. The summary math lives in
`src/lib/navigator.ts` beside the existing minimap geometry so partial-pixel and edge-clamped views stay deterministic.
Verified by focused Navigator tests, production build, live-browser smoke on the layered sample, and the full Vitest
suite (**1318 tests green**). Browser smoke confirmed the expanded Navigator rendered a 240 x 150 minimap, exposed the
four zoom controls, showed `Document 1600 x 1000 px` / `Visible View 1600 x 1000 px`, then Zoom in updated the readout
to `60%` with `View 1447 x 927 px`, and the console stayed clean.

## I394 — Navigator fit selection and layer targets ✅
Navigator now has direct Fit Selection and Fit Layer target controls under the minimap, so users can jump the viewport
to the thing they are editing instead of panning manually after creating a precise selection. The shared Navigator fit
helper clamps targets to document bounds, centers them with a dock-friendly margin, and rejects invalid or fully
off-document rectangles; focused tests cover normal fit, clipped targets, invalid targets, and max-zoom clamping.
The panel keeps disabled states honest: Fit Selection explains that a selection is required, while Fit Layer requires
an active non-group layer with usable bounds. Verified by focused Navigator tests, production build, live-browser smoke
on the layered sample, and the full Vitest suite (**1322 tests green**). Browser smoke confirmed Selection was disabled
before a selection existed, Text to Selection enabled it, Fit Selection zoomed to `200%` with `View 468 x 307 px`,
Fit Layer returned to the full active-layer span at `55%`, and the console stayed clean.

## I395 — View and palette fit-target commands ✅
View > Fit Selection and View > Fit Active Layer now expose the Navigator target-fit workflow outside
the dock, and the command palette inherits both commands with state-specific disabled reasons. Natural
queries such as `zoom to selection` and `fit layer bounds` rank the right command first, so users can
jump from keyboard search directly to the current selection or active layer without hunting through the
Navigator panel. The menu callbacks reuse the shared Navigator fit helper, keeping clamping, margins,
and viewport centering identical across the dock, menu, and palette.
Verified by focused command-alias tests, production build, live-browser smoke on the layered sample,
and the full Vitest suite (**1323 tests green**). Browser smoke confirmed the palette shows Fit
Selection as unavailable with `Make a selection before fitting the view to it`, Text to Selection then
enables it, `zoom to selection` zooms to `200%` with `View 468 x 307 px`, `fit layer bounds` returns
the active-layer span at `55%`, and the console stayed clean.

## I396 — Layer bounds to selection ✅
Layer > Layer Bounds to Selection now turns the active non-group layer's document footprint into an
undoable rectangular selection, using the existing selection rasterizer and history path instead of a
parallel mask implementation. The command clips partially off-canvas layers to the document, ignores
group or fully off-document targets without history churn, and is also available from the Layers panel
context menu. The command palette indexes it with natural phrases such as `select layer bounds` and
`layer footprint ants`, so the new workflow pairs directly with Navigator's Fit Selection command.
Verified by focused editor-store tests, focused command-alias tests, production build, live-browser
smoke on the layered sample, and the full Vitest suite (**1327 tests green**). Browser smoke confirmed
the palette count increased to 279 commands, `select layer bounds` ran Layer Bounds to Selection,
the selection readout became `1600 x 1000 px at x 0, y 0`, the Navigator Fit Selection control enabled,
the Layer menu exposes the command, and the console stayed clean.

## I397 — Layer context fit in view ✅
The Layers panel context menu now includes Fit layer in view for non-group layers, giving users a direct
right-click route from the layer stack to the same viewport targeting used by Navigator and View > Fit
Active Layer. The action reuses the shared Navigator fit helper, so document clipping, margins, and
centering remain consistent across the dock, View menu, command palette, and layer-row context menu.
Verified by production build, live-browser context-menu smoke on the layered sample, and the full
Vitest suite (**1327 tests green**). Browser smoke expanded the Layers panel, opened the active layer's
context menu, confirmed Fit layer in view was present, ran it, and verified the Navigator/viewport
readout changed to `55%` with `View 1600 x 1000 px`; the console stayed clean.

## I398 — Layer-bounds selection combine commands ✅
The Layer menu now exposes Add Layer Bounds to Selection, Subtract Layer Bounds from Selection, and
Intersect Layer Bounds with Selection alongside the base Layer Bounds to Selection command. These use
the same tested store action and selection-combine labels as the hidden implementation, with subtract
and intersect disabled until a real selection exists. Command-palette aliases cover natural workflow
phrases such as `add layer footprint`, `subtract layer footprint`, and `intersect layer footprint`.
Verified by focused command-alias tests, production build, live-browser palette smoke on the layered
sample, and the full Vitest suite (**1327 tests green**). Browser smoke confirmed the palette grew to
282 commands, Subtract Layer Bounds from Selection is unavailable before a selection with the expected
reason, Add Layer Bounds to Selection creates a `1600 x 1000 px at x 0, y 0` selection, Subtract Layer
Bounds from Selection clears it back to No selection, and the console stayed clean.

## I399 — Layer alignment commands ✅
The Layer menu now includes six canvas alignment commands and six selection-target alignment commands for
unlocked raster/text layers: left, horizontal center, right, top, vertical center, and bottom. The store
path is undoable, rounds offsets consistently with manual layer movement, skips locked/group/missing
targets without history churn, and uses the active selection bounds when the selection-target commands
run. The Layers panel context menu also exposes quick Center layer horizontally in canvas/selection
shortcuts for common layer-stack positioning work.
Verified by focused editor-store tests, focused command-alias tests, production build, live-browser
palette/context-menu smoke on the layered sample, and the full Vitest suite (**1331 tests green**).
Browser smoke confirmed the command palette grew to 294 commands, Align Layer Left snapped a moved
sample layer from `x 120` back to `x 0`, Text to Selection produced `436 x 111 px at x 227, y 224`,
Align Layer to Selection Right moved the layer to `x -937`, the context-menu Center layer horizontally
in canvas action returned it to `x 0`, and the console stayed clean.
