# Improvement items I400–I489 and R6 (ship it)

> Archived from `PLAN.md` on 2026-09-02 and editorially revised on 2026-09-12. The entries remain
> oldest first, with their original headings, identifiers, status markers, requirements, measurements,
> deviations, and limits preserved. The original wording is recoverable from `ecf9920c`; status markers
> describe the archive date unless a dated *Status note* says otherwise. For current work, use
> [`PLAN.md`](../../PLAN.md) and its archive index.

This archive covers the final numbered improvement items, followed by R6: PWA, deployment,
presentation, and a fresh audit.

> **Reading evidence in this archive.** Validation statements record the checks available when the
> item closed. They do not establish present-day runtime, deployment, browser, or compatibility status.
> Source-verified, manual, CDP, and browser evidence retain those distinct meanings.

---

## I400 — One-step layer centering ✅
Layer > Center Layer in Canvas and Layer > Center Layer in Selection now center an unlocked raster/text
layer on both axes in one undoable command, instead of requiring separate horizontal and vertical
alignment steps. The store command reuses the layer-alignment bounds helpers, skips locked/group/missing
or selectionless targets without history churn, and the Layers panel context menu now exposes the same
full centering actions for canvas and selection targets. Palette aliases route phrases such as
`center layer canvas` and `center layer selection` to the new commands while axis-specific searches
still surface the granular alignment commands.
Verified by focused editor-store tests, focused command-alias tests, production build, live-browser
palette/context-menu smoke on the layered sample, and the full Vitest suite (**1333 tests green**).
Browser smoke confirmed the palette grew to 296 commands, Center Layer in Canvas moved a sample layer
from `x 120, y 60` back to `x 0, y 0`, Text to Selection produced `436 x 111 px at x 227, y 224`,
Center layer in selection from the Layers context menu moved the full-canvas layer to `x -355, y -220`,
and the console stayed clean.

## I401 — Properties layer-position controls ✅
The Properties panel now gives active layers a compact Layer Position section with X/Y offset fields,
1 px / 10 px nudge controls, one-click center-in-canvas and center-in-selection controls, plus canvas
and selection edge/center align icon buttons. The controls reuse the same undoable store commands as the
Layer menu and Layers context menu, while a tested Properties metadata helper keeps unavailable states
honest for no layer, group or adjustment layers, locked layers, and selection-target commands before a selection exists. `setLayerOffset`
now ignores non-finite input before recording history, which keeps transient number-input edits from
poisoning layer geometry. The Position header can also copy absolute-position CSS for the selected layer,
including sanitized selectors, size/offset, opacity, rotation, hidden state, and supported CSS blend modes.
Verified by focused editor-store, Properties metadata, and layer-CSS formatter tests, production build, the
full Vitest suite (**1341 tests green**), and a live dev-server served-module smoke confirming the Layer
Position section, nudge controls, CSS copy action, and canvas/selection alignment controls are present on
`127.0.0.1:5173`.

## I402 — Layer-position CSS command surfaces ✅
Copy Layer Position CSS is now discoverable beyond the Properties panel. The Layer menu, command palette,
and Layers panel context menu all route to the same tested `layerCssClipboardPayload`, so copied geometry
CSS stays identical whether users work from the selected layer panel, menu bar, palette search, or layer-row
context menu. Command aliases rank layer geometry searches such as `layer css handoff`, `position css`, and
`absolute layer style export` to the new command without stealing generic text-CSS handoff searches from
editable text export.
Verified by focused command-alias and layer-CSS formatter tests, production build, the full Vitest suite
(**1342 tests green**), and live dev-server served-module smoke confirming the Layer menu command,
context-menu label, palette alias source, and Properties copy control are present on `127.0.0.1:5173`.

## I403 — Properties layer handoff preview ✅
The Layer Position section now shows the exact handoff payload that its copy button emits, including the
generated class name and formatted geometry snippet. The preview reuses the shared layer handoff payload
instead of rebuilding strings in React, so the visible snippet, Properties copy button, Layer menu,
command palette, and layer-row context menu stay aligned.
Verified by production build, the full Vitest suite (**1342 tests green**), and live dev-server
served-module smoke confirming the `Layer position handoff preview` node and shared payload are present on
`127.0.0.1:5173`.

## I404 — Layer-position HTML handoff formats ✅
Layer-position handoff now matches the text-handoff pattern with CSS, HTML, and HTML+CSS formats. The pure
formatter exports sanitized class names, escaped aria labels, standalone CSS, standalone HTML placeholders,
and paste-ready `<style>` + markup snippets. Properties gets a Layer handoff format selector, while the
Layer menu, command palette, and layer-row context menu expose Copy Layer Position CSS, HTML, and HTML and
CSS commands. Palette aliases route HTML-specific geometry searches to the new commands without stealing
generic text handoff searches.
Verified by focused layer-handoff and command-alias tests, production build, the full Vitest suite
(**1344 tests green**), `npm run stats`, and live dev-server served-module smoke confirming the Properties
format selector/preview plus Layer menu, context-menu, and alias strings are present on `127.0.0.1:5173`.

## I405 — Reset layer transform command ✅
Unlocked raster/text layers now have a one-step Reset Layer Transform command that clears offset and rotation
back to x 0, y 0, and 0 degrees without touching pixels, visibility, effects, or handoff metadata. The command
is undoable in the store, exposed from the Properties Layer Position controls, the Layer menu, the Layers panel
context menu, and command-palette aliases such as `reset layer position` and `clear layer rotation`, with the
same disabled-state rules as existing geometry edits.
Verified by focused editor-store and command-alias tests, production build, the full Vitest suite
(**1346 tests green**), `npm run stats`, and live dev-server served-module smoke confirming the Properties,
Layer menu, context-menu, and alias strings are present on `127.0.0.1:5173`.

## I406 — Properties rotation input ✅
Layer rotation is now directly editable in the Properties panel's Layer Position block, next to X and Y. The
control presents degrees with one decimal of precision, converts back to the radians stored in the layer model,
uses the existing undoable `setLayerRotation` command, and shares the same disabled-state guidance as other
geometry edits for groups, adjustments, and locked layers.
Verified by focused Properties metadata, editor-store, and command-alias tests, production build, the full
Vitest suite (**1348 tests green**), `npm run stats`, and live dev-server served-module smoke confirming the
served Properties module includes the degrees rotation field and conversion helpers on `127.0.0.1:5173`.

## I407 — Properties quick 90-degree rotation controls ✅
The Properties Layer Position block now includes compact rotate-left and rotate-right controls around the
reset action. They apply -90 and +90 degree deltas through the existing undoable `setLayerRotation` path,
share the same locked/group/adjustment disabled guidance as the numeric rotation field, and leave the
existing center and align rows stable.
Verified by focused Properties metadata, editor-store, and command-alias tests, production build, the full
Vitest suite (**1348 tests green**), `npm run stats`, `git diff --check`, and live dev-server
served-module smoke confirming the quick rotation labels and icons are present on `127.0.0.1:5173`.

## I408 — First-class 90-degree layer rotation commands ✅
Quarter-turn layer rotation is now a real command path instead of only a Properties-panel shortcut. The store
has an undoable `rotateLayerByDegrees` action with explicit Rotate layer 90° CW/CCW history labels, the
Properties quick buttons call that action, and the Layer menu, Layers panel context menu, and command palette
all expose matching clockwise and counterclockwise commands with the same locked/group disabled guidance as
other geometry edits.
Verified by focused editor-store, command-alias, and Properties metadata tests, production build, the full
Vitest suite (**1350 tests green**), `npm run stats`, `git diff --check`, and live dev-server
served-module smoke confirming the store action, menu/context labels, Properties quick buttons, and aliases
are present on `127.0.0.1:5173`.

## I409 — Flip selected layer horizontally or vertically ✅
Layer-only pixel flipping is now exposed without requiring a full-document flip. The store has an undoable
`flipLayer` action that calls the compositor resource bridge for the selected raster/text layer's pixels and
mask, with the same operation used for undo and redo. The commands are available from the Properties Layer
Position block, Layer menu, Layers panel context menu, and command palette aliases for mirror/reflect searches,
while locked layers, groups, missing targets, and missing WebGL resources no-op without history churn.
Verified by focused editor-store, command-alias, and Properties metadata tests, production build, the full
Vitest suite (**1352 tests green**), `npm run stats`, `git diff --check`, and live dev-server served-module
smoke confirming the store action, Properties buttons, Layer menu/context labels, and aliases are present on
`127.0.0.1:5173`.

## I410 — Fit pixel layer to canvas or selection ✅
Pixel layers can now be proportionally resized into the canvas or active selection without dragging transform
handles. The undoable `fitLayerToBounds` store action uses the same compositor resample path as Free Transform,
backs up layer and mask resources, centers the fitted result in the target bounds, and leaves editable text layers
on their dedicated text-fit workflow. Properties, the Layer menu, Layers panel context menu, and command-palette
aliases now expose Fit Layer to Canvas and Fit Layer to Selection with honest disabled reasons for text, groups,
locked layers, selectionless targets, and missing WebGL resources.
Verified by focused editor-store, command-alias, and Properties metadata tests, production build, the full
Vitest suite (**1356 tests green**), `npm run stats`, `git diff --check`, and live dev-server served-module
smoke confirming the store action, Properties controls, Layer menu/context labels, and aliases are present on
`127.0.0.1:5173`.

## I411 — Fill pixel layer to canvas or selection ✅
Pixel layers can now cover the canvas or active selection without manual transform handles. The undoable
`fillLayerToBounds` action uses the compositor resource bridge to resample the layer and mask from a centered
source crop, sets the layer geometry to the target bounds, and preserves undo/redo through resource backups.
Properties, the Layer menu, Layers panel context menu, and command-palette aliases expose Fill Layer to Canvas
and Fill Layer to Selection beside the fit commands, with the same disabled guidance for text, groups, locked
layers, selectionless targets, and missing WebGL resources.
Verified by focused editor-store, command-alias, and Properties metadata tests, production build, the full
Vitest suite (**1358 tests green**), `npm run stats`, `git diff --check`, and live dev-server served-module
smoke confirming the store action, Properties controls, Layer menu/context labels, and aliases are present on
`127.0.0.1:5173`.

## I412 — Crop pixel layer to canvas or selection ✅
Pixel layers can now be trimmed to the canvas or active selection without scaling. The undoable
`cropLayerToBounds` action intersects the layer footprint with the target bounds, resamples the layer and mask from
that source rectangle at the same size, and preserves undo/redo through compositor resource backups. Properties, the
Layer menu, Layers panel context menu, and command-palette aliases expose Crop Layer to Canvas and Crop Layer to
Selection beside the fit/fill commands, while disabled tooltips now use action-specific fit/fill/crop wording.
Verified by focused editor-store, command-alias, and Properties metadata tests, production build, the full Vitest
suite (**1360 tests green**), `npm run stats`, `git diff --check`, and live dev-server served-module smoke
confirming the store action, Properties controls, Layer menu/context labels, and aliases are present on
`127.0.0.1:5173`.

## I413 — History transform icons for layer geometry ✅
History panel metadata now treats layer-geometry commands as transform actions instead of generic layer edits. Align,
center, nudge, fit, fill, crop, rotate, flip, reset, canvas-size, and image-size labels all share the transform icon
family, while bucket fills, color fill adjustments, masks, selections, and ordinary layer-property edits keep their
existing semantic icons.
Verified by focused history tests, production build, the full Vitest suite (**1360 tests green**), `npm run stats`,
`git diff --check`, and live dev-server served-module smoke confirming the transform classification terms are
present on `127.0.0.1:5173`.

## I414 — Layer anchor placement grid ✅
Layer positioning now has true 3x3 anchor placement instead of requiring separate horizontal and vertical align
commands. The store exposes one undoable `snapLayerToAnchor` action for canvas or active-selection bounds, with
top/center/bottom and left/center/right combinations covered by focused tests. Properties adds compact Canvas Anchor
and Selection Anchor 3x3 button grids, the Layer menu and layer-row context menu expose matching Snap Layer commands,
and command-palette aliases surface pin/anchor searches such as `pin layer canvas top left corner`.
Verified by focused editor-store and command-alias tests, production build, the full Vitest suite (**1362 tests
green**), `npm run stats`, `git diff --check`, and live dev-server served-module smoke confirming the store action,
Properties anchor grids, Layer menu/context labels, and aliases are present on `127.0.0.1:5173`.

## I415 — Context-menu selection combine variants ✅
Layer-row context menus now expose the same selection-combine workflows as the Layer menu. Text layers can add,
subtract, or intersect rendered type alpha with the active selection directly from the row, and any non-group layer can
add, subtract, or intersect its bounds with the current selection without leaving the Layers panel. Disabled reasons
match the existing selection requirements, so subtract/intersect explain when a selection is needed while add/replace
remain available for valid targets.
Verified by production build, the full Vitest suite (**1362 tests green**), `npm run stats`, `git diff --check`,
and live dev-server served-module smoke confirming the context labels and dispatcher actions are present on
`127.0.0.1:5173`.

## I416 — Semantic History search ✅
History search now understands command families, not just literal labels. Searching `transform` or `geometry`
surfaces snap/fit/fill/crop/align style commands, `adjustment` finds effect and color operations such as Gradient
Map, and `file` includes the opened-document baseline plus save/open/export-style actions. The History search
tooltip and placeholder now advertise label-or-kind search so the behavior is discoverable.
Verified by focused history tests, production build, the full Vitest suite (**1363 tests green**), `npm run stats`,
`git diff --check`, and live dev-server served-module smoke confirming the semantic search terms and History panel
placeholder are present on `127.0.0.1:5173`.

## I417 — History kind quick filters ✅
The History panel now exposes semantic search as one-click filters. A compact icon row under Search lets users filter
the timeline by Transform, Layer, Selection, Mask, Brush, Fill, Adjust, or File; pressing an active filter clears it.
The buttons reuse the same icon family as timeline rows and route through the semantic search query, so long edit
timelines can be narrowed without remembering query terms.
Verified by production build, the full Vitest suite (**1363 tests green**), `npm run stats`, `git diff --check`, and
live dev-server served-module smoke confirming the kind filter row and labels are present on `127.0.0.1:5173`.

## I418 — Counted strict History kind filters ✅
History kind filters now behave as real command-family filters instead of just writing text into search. The shared
history model can filter by strict semantic icon family, report per-kind counts, and combine a kind filter with the
existing label-or-kind text search. The History panel shows count badges on Transform, Layer, Selection, Mask, Brush,
Fill, Adjust, and File filters, and clearing an empty filtered state resets both text and kind filters.
Verified by focused history tests, production build, the full Vitest suite (**1364 tests green**), `npm run stats`,
`git diff --check`, and live dev-server served-module smoke confirming the strict filter helpers, count badges, and
History panel filter actions are present on `127.0.0.1:5173`.

## I419 — Direct History filter clearing ✅
The History panel now shows a compact Clear control whenever a text search or kind filter is active. It resets both
the search field and the strict kind filter, so users can recover the full timeline without waiting for the empty-state
recovery action or clearing one control at a time.
Verified by production build, the full Vitest suite (**1364 tests green**), `npm run stats`, `git diff --check`, and
live dev-server served-module smoke confirming the Clear filters control is present on `127.0.0.1:5173`.

## I420 — Copyable History summary ✅
The History panel now has a Copy action that exports the active timeline as a handoff note. The copied text includes
undo/redo counts, total commands, retained history memory and limit, max depth, current state, next undo/redo targets,
and every timeline row with its semantic command family and undo/current/redo phase. The copy button stays disabled
with an explicit no-document reason before a document exists, while an untouched open document still exports the
Opened document baseline.
Verified by focused history-summary/history tests, production build, the full Vitest suite (**1369 tests green**),
`npm run stats`, `git diff --check`, and live dev-server served-module smoke confirming the formatter and History
panel copy wiring are present on `127.0.0.1:5173`.

## I421 — History summary command routing ✅
Copy History Summary is now available from Edit and the command palette, not just the History panel toolbar. The menu
item shares the same clipboard payload and success/error handling as the panel action, disables with explicit
no-document guidance, and curated aliases route searches such as `history handoff`, `undo timeline`, and `copy redo
states` to the command.
Verified by focused command-alias/history-summary tests, production build, the full Vitest suite (**1370 tests green**),
`npm run stats`, `git diff --check`, and live dev-server served-module smoke confirming the Edit menu command and
command-palette alias metadata are present on `127.0.0.1:5173`.

## I422 — Filter-aware History summary copy ✅
The History panel Copy action now follows the timeline currently on screen. With search text or a strict kind filter
active, the copied summary includes a filtered-scope line and exports only the visible matching timeline rows, while
still reporting the full undo/redo counts, current state, retained memory, and next undo/redo targets. Empty filtered
summaries now say that no timeline rows match instead of producing a blank Timeline section; Edit > Copy History
Summary remains the full-timeline route. Filtered copy success toasts report the scoped row count copied.
Verified by focused history-summary/command-alias tests, production build, the full Vitest suite (**1373 tests green**),
`npm run stats`, `git diff --check`, and live dev-server served-module smoke confirming the filtered scope formatter
and History panel copy options are present on `127.0.0.1:5173`.

## I423 — Document-named History handoffs ✅
History summary copies now identify the source document when they come from the live editor. The shared formatter can
include a `Document: ...` line, and both the History panel Copy action and Edit > Copy History Summary pass the active
document name into the payload. Existing pure formatter callers can still omit the name for model-only tests or future
headless uses.
Verified by focused history-summary/command-alias tests, production build, the full Vitest suite (**1374 tests green**),
`npm run stats`, `git diff --check`, and live dev-server served-module smoke confirming the formatter, History panel,
and Edit menu route pass document names on `127.0.0.1:5173`.

## I424 — Copyable Layers stack summary ✅
The Layers panel now has a Copy action beside search for exporting the current stack view. The shared layer-stack
formatter records document name, canvas size, total/visible/hidden/locked/group/text/adjustment counts, active layer,
and each visible row with its type, state, hierarchy indentation, and the same compact row metadata shown in the panel.
When layer search or a color-label filter is active, the copied text marks the filtered scope and exports only those
visible filtered rows instead of the full panel view.
Verified by focused layer-stack/history-summary/command-alias tests, production build, the full Vitest suite
(**1378 tests green**), npm run stats, git diff --check, and live dev-server served-module smoke confirming the
formatter and Layers panel copy route are present on 127.0.0.1:5173.

## I425 — Layer stack summary command routing ✅
Copy Layer Stack Summary is now available from the Layer menu and command palette, not only the Layers panel search
row. The command reuses the shared stack-summary payload, disables with explicit no-document guidance, and curated
aliases route hierarchy and stack handoff searches such as layer stack handoff, copy layer hierarchy, and visible
hidden locked layers to the command.
Verified by focused layer-stack/command-alias tests, production build, the full Vitest suite (**1379 tests green**),
npm run stats, git diff --check, and live dev-server served-module smoke confirming the Layer menu command and
command-palette alias metadata are present on 127.0.0.1:5173.

## I426 — Collapsed group state in layer stack summaries ✅
Layer stack handoff copies now explain panel hierarchy state as well as layer metadata. The shared formatter reports
collapsed-group count and marks group rows as Expanded or Collapsed, so a copied visible stack makes it clear when
hidden child rows are absent because a group is folded rather than missing from the document.
Verified by focused layer-stack/command-alias tests, production build, the full Vitest suite (**1379 tests green**),
npm run stats, git diff --check, and live dev-server served-module smoke confirming collapsed-group counts and row
state are present on 127.0.0.1:5173.

## I427 — Copyable Navigator view summary ✅
Navigator now exports the current view state as a handoff note. A shared pure helper formats document name, document
size, canvas viewport, zoom, visible document size/range/origin, and pan; the Navigator panel exposes it as a Copy
icon beside zoom controls, while View > Copy Navigator View Summary and command-palette aliases such as navigator
handoff, copy viewport zoom, and visible range pan route to the same payload.
Verified by focused Navigator/command-alias tests, production build, the full Vitest suite (**1383 tests green**),
npm run stats, git diff --check, and live dev-server served-module smoke confirming the helper, Navigator panel,
View menu command, and alias metadata are present on 127.0.0.1:5173.

## I428 — Copyable Workspace summary ✅
Workspace layout can now be exported as a handoff note. A shared pure helper formats panel dock visibility, panel
width, expanded and collapsed panels, rulers, pixel grid, and performance HUD state; Window > Copy Workspace Summary
and command-palette aliases such as workspace handoff, copy panel layout, and dock collapsed summary route to that
clipboard payload.
Verified by focused workspace-summary/command-alias tests, production build, the full Vitest suite (**1387 tests
green**), npm run stats, git diff --check, and live dev-server served-module smoke confirming the helper, Window menu
command, and alias metadata are present on 127.0.0.1:5173.

## I429 — Editor handoff pack ✅
Edit > Copy Editor Handoff Pack now composes the existing workspace, document status, Navigator, layer stack, active
layer, selection, and history summaries into one clipboard report. The command works without an open document by
still reporting workspace state and explicit empty document/layer/selection sections, and command-palette aliases such
as editor handoff pack, review workspace document, and copy full status summary route to it.
Verified by focused editor-handoff/command-alias tests, production build, the full Vitest suite (**1390 tests
green**), npm run stats, git diff --check, and live dev-server served-module smoke confirming the helper, Edit menu
command, and alias metadata are present on 127.0.0.1:5173.

## I430 — Top-bar handoff launcher ✅
The editor handoff pack is now visible without opening a menu: a compact clipboard-list button sits beside the
command launcher in the top bar, uses tested accessible labels for document and empty-workspace states, and calls the
same clipboard payload as Edit > Copy Editor Handoff Pack.
Verified by focused editor-handoff/command-alias tests, production build, the full Vitest suite (**1391 tests
green**), npm run stats, git diff --check, live dev-server served-module smoke confirming the launcher metadata and
top-bar ClipboardList button, and in-app browser visual smoke confirming the button is visible and uniquely labelled
on 127.0.0.1:5173. Browser clipboard writes were blocked by the automation tab's document-focus policy and surfaced
the existing focus-error toast.

## I431 — Handoff pack clipboard fallback ✅
Copy Editor Handoff Pack now keeps the generated report recoverable when browser clipboard access is blocked. The copy
failure path opens an Editor Handoff Pack dialog with a read-only, focus-selecting text area and tested line/character
metadata, while preserving the existing error toast.
Verified by focused editor-handoff/command-alias tests, production build, the full Vitest suite (**1392 tests
green**), npm run stats, git diff --check, and live dev-server served-module smoke confirming the fallback metadata,
fallback state, dialog, and read-only handoff text area are present on 127.0.0.1:5173. In-app browser fallback-dialog
DOM verification was attempted twice but the browser-control kernel timed out before returning the dialog state.

## I432 — Handoff fallback Copy Again ✅
The Editor Handoff Pack fallback dialog now has a Copy Again action that retries the same generated payload from the
focused modal. The top-bar/menu command and retry button share one clipboard handler, so successful retries close the
fallback and failed retries keep the report available.
Verified by focused editor-handoff/command-alias tests, production build, the full Vitest suite (**1392 tests
green**), npm run stats, git diff --check, and live dev-server served-module smoke confirming the shared retry
handler, fallback state close path, and Copy Again control are present on 127.0.0.1:5173.

## I433 — Handoff fallback text save ✅
The Editor Handoff Pack fallback dialog now includes Save Text, which writes the generated report to a deterministic
`.txt` file name derived from the document name or `gimpshop-editor-handoff.txt` when no document is open. Filename
normalization is unit-tested, and the export stays fully client-side via a temporary Blob URL.
Verified by focused editor-handoff/command-alias tests, production build, the full Vitest suite (**1393 tests
green**), npm run stats, git diff --check, and live dev-server served-module smoke confirming the filename helper,
Blob save helper, Save Text button, and FileDown icon are present on 127.0.0.1:5173.

## I434 — Handoff pack section index ✅
Editor Handoff Pack payloads now include a compact `Sections:` line before the detailed report body. The section index
lists Workspace, Document status, Navigator view, Layer stack, Active layer, Selection, and History in the same order
the pack renders them, making long fallback previews and copied reports easier to scan.
Verified by focused editor-handoff tests, production build, the full Vitest suite (**1393 tests green**), npm run
stats, git diff --check, and live dev-server served-module smoke confirming the `Sections:` line and section-order
mapping are present on 127.0.0.1:5173.

## I435 — Handoff pack keyboard shortcut ✅
Copy Editor Handoff Pack now has a real shortcut, `Shift+Cmd+H`, shown in the Edit menu and Keyboard Shortcuts dialog.
The global keymap routes the chord to the same top-bar/menu copy handler, and shortcut search can find the action by
handoff intent.
Verified by focused keymap tests, production build, the full Vitest suite (**1393 tests green**), npm run stats, git
diff --check, and live dev-server served-module smoke confirming the shortcut constant, help row, global key handler,
and Edit menu shortcut are present on 127.0.0.1:5173.

## I436 — Command palette starter searches ✅
The command palette now opens with compact starter-search chips for Handoff, Text, Layers, View, Color, and Effects.
Each chip seeds the search box with a tested curated query and then reuses the existing ranking, best-match strip,
group filters, and keyboard navigation. This makes Cmd+K useful before users know exact command names.
Verified by focused command-palette tests, production build, the full Vitest suite (**1396 tests green**), npm run
stats, git diff --check, live dev-server served-module smoke, and in-app browser smoke confirming Cmd+K shows six
starter chips and the Handoff chip seeds the query with Copy Editor Handoff Pack in the results on 127.0.0.1:5173.

## I437 — Command palette recent quick actions ✅
The command palette now surfaces recent commands as quick-action chips when it opens with an empty query. Recent chips
reuse the existing persisted command history, preserve disabled states and reasons, and sit above the starter-search
chips so repeated workflows can run without typing.
Verified by focused command-palette tests (**62 tests green**), production build, the full Vitest suite
(**1399 tests green**), npm run stats, git diff --check, and served-module smoke confirming the recent helper and
recent-chip DOM selectors are present in the live dev-server modules. In-app browser smoke was attempted twice, but
the browser automation layer timed out on basic page/tab operations before returning usable UI evidence, so no browser
pass is counted for this slice.

## I438 — Command palette clear-recent control ✅
The command palette recent-actions row now includes a compact Clear control that removes the local persisted command
history, hides the recent row immediately, and returns focus to the search box so users can reset the quick-action
surface without leaving the palette.
Verified by focused recent-command storage tests (**9 tests green**), focused command-palette tests
(**62 tests green**), production build, the full Vitest suite (**1401 tests green**), npm run stats, git diff
--check, and served-module smoke confirming the live dev server exposes `clearRecentCommands`,
`removeItem(RECENT_COMMANDS_STORAGE_KEY)`, and `data-command-palette-clear-recent`. No browser pass is counted
because the in-app browser automation layer was still timing out on basic tab/page operations.

## I439 — Command palette counted starter searches ✅
Starter-search chips now show live result counts computed through the same command ranking logic as real palette
queries. Empty starter searches are hidden, and the count is included in each chip's accessible label so users can
prioritize useful entry points before typing.
Verified by focused command-palette tests (**64 tests green**), production build, the full Vitest suite
(**1403 tests green**), npm run stats, git diff --check, and served-module smoke confirming the live dev server
exposes `commandPaletteSuggestedQueryItems`, `resultCount`, `resultLabel`, and the starter-chip count badge
rendering.

## I440 — Command palette recent action hints ✅
Recent command quick-action chips now show a compact shortcut caption when the command has one, or the command group
when it does not. The hint keeps repeated actions scannable without opening the full result list.
Verified by focused command-palette tests (**64 tests green**), production build, the full Vitest suite
(**1403 tests green**), npm run stats, git diff --check, and served-module smoke confirming the live dev server
exposes the recent-chip caption fallback and rendered `item.caption` badge.

## I441 — Status bar selection footprint ✅
The status bar selection readout now includes the selected bounds' canvas footprint percentage beside size and feather
radius. The calculation uses only the selection bounds and document dimensions, avoiding full-mask scans during cursor
updates while still making selection scale obvious at a glance.
Verified by focused status-bar tests (**17 tests green**), production build, the full Vitest suite
(**1404 tests green**), npm run stats, git diff --check, and served-module smoke confirming the live dev server
exposes the bounds-area calculation and the selection footprint label. I442 later moved the shared footprint formatter
into the selection HUD helper so the status bar and canvas HUD use the same calculation.

## I442 — Canvas selection HUD footprint ✅
The floating canvas selection HUD now mirrors the selection bounds footprint percentage from the status bar. The
footprint formatter lives in the selection HUD helper and is reused by the status bar so both surfaces stay consistent
while avoiding full-mask scans.
Verified by focused selection-HUD tests (**7 tests green**), focused status-bar tests (**17 tests green**),
production build, the full Vitest suite (**1406 tests green**), npm run stats, git diff --check, and served-module
smoke confirming `selectionBoundsFootprintPercent`, the status-bar import, and the canvas HUD call with document
dimensions are live on the dev server.

## I443 — Canvas selection status copy ✅
The floating canvas selection HUD now includes a Copy selection status action beside Deselect and Invert. It reuses the
existing selection-status handoff payload and shared clipboard error handling so selection bounds, feather, and weighted
coverage can be copied without opening the Select menu.
Verified by focused selection-HUD tests (**7 tests green**), production build, the full Vitest suite
(**1406 tests green**), npm run stats, git diff --check, and served-module smoke confirming the live dev server
exposes `copySelectionStatusFromHud`, `selectionStatusCopyText`, clipboard error handling, and the Copy icon button
in the selection HUD.

## I444 — Canvas selection fit action ✅
The floating canvas selection HUD now includes a Fit selection in view action that uses the existing Navigator fit-rect
viewport helper. Selection navigation is available directly from the canvas HUD instead of requiring the Navigator
panel.
Verified by focused selection-HUD tests (**7 tests green**), focused Navigator tests (**19 tests green**), production
build, the full Vitest suite (**1406 tests green**), npm run stats, git diff --check, and served-module smoke
confirming the live dev server exposes the `navigatorFitRectViewport` import, `fitSelectionFromHud`, and the HUD
Scan button.

## I445 — Generated palette CSS token export ✅
The Color panel's Harmony and Tints & Shades generated palettes now include a CSS-token copy action alongside raw HEX
copy and Save. The action reuses the saved-palette token formatter so generated palette handoffs match saved palette
exports.
Verified by focused saved-color tests (**18 tests green**), production build, the full Vitest suite
(**1407 tests green**), npm run stats, git diff --check, and served-module smoke confirming the live dev server
exposes `generatedPaletteCssTokensMeta`, `copyGeneratedPaletteCssTokens`, and the Harmony/Tints Code buttons.

## I446 — Recent colors CSS token export ✅
The Color panel's Recent colors row now includes a CSS-token copy action beside raw HEX copy, Save, and Clear. This
keeps recent, generated, and saved palette handoffs consistent.
Verified by focused recent-color tests (**7 tests green**), production build, the full Vitest suite
(**1407 tests green**), npm run stats, git diff --check, and served-module smoke confirming the live dev server
exposes the recent-colors `css` action metadata, `copyRecentPaletteCssTokens`, and the Recent row Code button.

## I447 — Active color CSS token copy ✅
The Color panel active HEX row now includes a Code action that copies the current foreground or background color as a
single CSS custom property. It uses target-aware metadata and normalized HEX output for quick design-token handoff.
Verified by focused toolbar-color tests (**17 tests green**), production build, the full Vitest suite
(**1408 tests green**), npm run stats, git diff --check, and served-module smoke confirming the live dev server
exposes `colorCssTokenCopyLabel`, `colorCssTokenText`, `copyActiveCssToken`, and the active-row Code button.

## I448 — Active color CSS paste affordance ✅
The Color panel active HEX paste button now says it accepts HEX/CSS color snippets, matching the existing clipboard
parser that can read colors from CSS custom-property text.
Verified by focused toolbar-color tests (**17 tests green**), focused clipboard-text tests (**15 tests green**),
production build, the full Vitest suite (**1408 tests green**), npm run stats, git diff --check, and served-module
smoke confirming the live dev server exposes the HEX/CSS paste label and active Color panel paste/copy wiring.

## I449 — Saved palette CSS paste affordance ✅
The Saved palette empty state, paste action label, tooltip, and paste-error fallback now say HEX/CSS palette, matching
the existing clipboard parser that can import colors from CSS custom-property snippets.
Verified by focused saved-color tests (**18 tests green**), focused clipboard-text tests (**15 tests green**),
production build, the full Vitest suite (**1408 tests green**), npm run stats, git diff --check, and served-module
smoke confirming the live dev server exposes the HEX/CSS saved-palette label, tooltip, and paste fallback.

## I450 — Saved palette paste command ✅
Edit > Paste Saved Palette now imports copied HEX lists or CSS color-token snippets into Saved colors, using the same
clipboard parser as the Color panel. The command palette can surface it through searches such as paste saved palette
and paste palette css, completing the menu/search path beside the existing saved-palette copy, CSS-token, and sort
commands.
Verified by focused command-alias tests (**45 tests green**), focused clipboard-text tests (**15 tests green**),
production build, the full Vitest suite (**1408 tests green**), npm run stats, git diff --check, and served-module
smoke confirming the live dev server exposes `Paste Saved Palette`, `pasteSavedPalette`, `readPaletteFromClipboard`,
and the new palette paste aliases.

## I451 — Foreground/background CSS token commands ✅
Edit > Copy Foreground CSS Token and Edit > Copy Background CSS Token now export the individual color CSS custom
properties from the same formatter used by the Color panel active-row code button. Command-palette aliases surface
the commands through searches such as copy fg css token and background variable.
Verified by focused command-alias tests (**45 tests green**), focused toolbar-color tests (**17 tests green**),
production build, the full Vitest suite (**1408 tests green**), npm run stats, git diff --check, and served-module
smoke confirming the live dev server exposes the foreground/background token menu items, formatter wiring, and aliases.

## I452 — Recent color menu commands ✅
Edit now mirrors the Recent row actions with Copy Recent Colors, Copy Recent Colors CSS Tokens, Save Recent Colors
to Palette, and Clear Recent Colors. The command palette can surface each workflow through searches such as copy
recent hex, recent css tokens, save recent palette, and clear recent swatches.
Verified by focused command-alias tests (**46 tests green**), focused recent-color tests (**7 tests green**),
focused editor-store tests (**114 tests green**), production build, the full Vitest suite (**1409 tests green**),
npm run stats, git diff --check, and served-module smoke confirming the live dev server exposes the Recent color
menu commands, callbacks, and aliases.

## I453 — Recent color count badge ✅
The Color panel Recent header now shows a compact session-count badge with a tooltip, making it clear how many
recent colors are available for copy, CSS-token export, saving, or clearing.
Verified by focused recent-color tests (**8 tests green**), production build, the full Vitest suite
(**1410 tests green**), npm run stats, git diff --check, and served-module smoke confirming the live dev server
exposes `recentColorsCountMeta` and the Recent header `countMeta` badge wiring.

## I454 — Recent color capacity badge ✅
Recent color capacity now lives in the recent-color helper module and is shared by the editor store. The Color panel
Recent badge shows count/max, with tooltip copy for empty, remaining-slot, and full states so the 12-color session
history limit is visible.
Verified by focused recent-color tests (**8 tests green**), focused editor-store tests (**114 tests green**),
production build, the full Vitest suite (**1410 tests green**), npm run stats, git diff --check, and served-module
smoke confirming the live dev server exposes shared `MAX_RECENT_COLORS` usage in recent-color helpers and editor state.

## I455 — Navigator visible coverage readout ✅
Navigator summaries now include the percentage of the document currently visible in the viewport. The panel shows a
Coverage row beside document and visible-span readouts, and Copy Navigator View Summary includes the same coverage
line for handoff notes.
Verified by focused Navigator tests (**20 tests green**), production build, the full Vitest suite
(**1411 tests green**), npm run stats, git diff --check, and served-module smoke confirming the live dev server
exposes Navigator coverage labels, copy-payload coverage, and the panel Coverage row.

## I456 — Status-bar zoom coverage tooltip ✅
The status-bar zoom readout now reuses Navigator visible-coverage math in its aria label and tooltip, giving users
viewport coverage context even when the Navigator panel is collapsed.
Verified by focused status-bar tests (**18 tests green**), focused Navigator tests (**20 tests green**), production
build, the full Vitest suite (**1412 tests green**), npm run stats, git diff --check, and served-module smoke
confirming the live dev server exposes the zoom coverage metadata and StatusBar `navigatorViewSummary` wiring.

## I457 — Navigator coverage command search ✅
Command-palette aliases for Copy Navigator View Summary now include coverage/percent/area terms, so searches such as
viewport coverage surface the copied Navigator handoff summary that includes the new visible-coverage line.
Verified by focused command-alias tests (**46 tests green**), production build, the full Vitest suite
(**1412 tests green**), npm run stats, git diff --check, and served-module smoke confirming the live dev server
exposes the Navigator coverage alias terms.

## I458 — Editable text plain-content handoff ✅
Editable text handoff now includes a plain Text format that copies the literal layer content without HTML/CSS/SVG
wrapping. Properties exposes the format in the handoff preview and header button, while Layer menu, command palette,
and Layers-panel context menu expose Copy Text Content alongside the existing CSS/HTML/SVG exports.
Verified by focused text-handoff tests (**9 tests green**), focused command-alias tests (**46 tests green**),
production build, the full Vitest suite (**1413 tests green**), npm run stats, git diff --check, and served-module
smoke confirming the live dev server exposes the text formatter, Properties button/format, Layer menu command,
Layers context-menu action, and command aliases.

## I459 — Text handoff preview detail label ✅
The Properties text handoff preview now labels plain Text exports as literal content and keeps the generated class
selector label for CSS/HTML/SVG formats, so the preview header matches the selected export format.
Verified by focused text-handoff tests (**10 tests green**), production build, the full Vitest suite
(**1414 tests green**), npm run stats, git diff --check, and served-module smoke confirming the live dev server
exposes `textLayerHandoffDetail` and Properties handoff-detail wiring.

## I460 — README handoff and Navigator copy sync ✅
The README portfolio summary now reflects the current Text/HTML/CSS/SVG handoff preview, Copy Text Content flow,
Navigator visible coverage, and current 1414-test suite count.
Verified by README/plan grep, production build, the full Vitest suite (**1414 tests green**), npm run stats, and
git diff --check.

## I461 — Layers stack composition readout ✅
The Layers panel now shows a compact stack readout below search with visible, hidden, group, and text-layer counts.
Its tooltip summarizes the same stack composition used by Copy Layer Stack Summary, including locked, collapsed-group,
and adjustment-layer counts, so dense documents are scannable before copying a handoff block.
Verified by focused layer-stack tests (**6 tests green**), production build, the full Vitest suite
(**1416 tests green**), npm run stats, git diff --check, and served-module smoke confirming the live dev server
exposes `layerStackStatusMeta` and Layers panel status-strip wiring.

## I462 — History memory usage meter ✅
The History panel Memory stat now shows retained snapshot usage as both bytes and a percent-of-limit meter, with
tooltip text that names the configured cap. This makes undo-budget pressure visible during large raster or GPU
snapshot-heavy editing sessions without opening the copied history summary.
Verified by focused history-summary tests (**12 tests green**), production build, the full Vitest suite
(**1419 tests green**), npm run stats, git diff --check, and served-module smoke confirming the live dev server
exposes `historyMemoryUsageMeta` and History panel memory-meter wiring.

## I463 — History summary memory percent ✅
Copy History Summary now includes the same percent-of-limit readout as the History panel memory meter, so pasted
timeline handoffs preserve both retained bytes and undo-budget pressure.
Verified by focused history-summary tests (**12 tests green**), production build, the full Vitest suite
(**1419 tests green**), npm run stats, git diff --check, and served-module smoke confirming the live dev server
exposes the retained-memory percent line in `historySummaryPayload`.

## I464 — Scopes sample resolution readout ✅
The Scopes panel now shows a compact sample/output readout after drawing a waveform, RGB parade, or vectorscope.
The readout names the composite sample size and rendered scope resolution, with tooltip copy tied to the active scope
mode, so analysis panels are easier to explain in reviews and bug reports.
Verified by focused Scopes tests (**9 tests green**), production build, the full Vitest suite (**1421 tests green**),
npm run stats, git diff --check, and served-module smoke confirming the live dev server exposes `scopeSampleMeta`
and Scopes panel sample/readout wiring.

## I465 — Performance benchmark detail line ✅
The Performance HUD benchmark result now includes a second detail line with measured frame count and total benchmark
duration, making sustained-throughput results easier to compare in reviews without guessing from avg ms/frame alone.
Verified by focused perf-stat tests (**8 tests green**), production build, the full Vitest suite
(**1422 tests green**), npm run stats, git diff --check, and served-module smoke confirming the live dev server
exposes `formatBenchmarkDetail` and Performance HUD detail rendering.

## I466 — Workspace summary focused-panel field ✅
Copy Workspace Summary now reports the focused dock panel when exactly one panel is expanded and the dock is visible.
This makes Window > Focus Panel workflows explicit in handoff notes instead of forcing reviewers to infer focus state
from expanded/collapsed panel lists.
Verified by focused workspace-summary tests (**4 tests green**), production build, the full Vitest suite
(**1423 tests green**), npm run stats, git diff --check, and served-module smoke confirming the live dev server
exposes the `Focused panel` workspace summary field.

## I467 — Scopes sample summary copy ✅
The Scopes panel sample/output readout now includes a copy action that exports the active scope mode, composite sample
size, and rendered scope resolution through the shared clipboard/toast path.
Verified by focused Scopes tests (**9 tests green**), production build, the full Vitest suite (**1423 tests green**),
npm run stats, git diff --check, and served-module smoke confirming the live dev server exposes scope summary text
and Scopes panel copy wiring.

## I468 — Performance benchmark summary copy ✅
The Performance HUD now exposes a copy action after a benchmark runs. The copied block includes the benchmark header,
document/layer/fps line, measured frame count, and total benchmark duration through the shared clipboard/toast path.
Verified by focused perf-stat tests (**9 tests green**), production build, the full Vitest suite
(**1424 tests green**), npm run stats, git diff --check, and served-module smoke confirming the live dev server
exposes `formatBenchmarkSummaryText` and Performance HUD benchmark-copy wiring.

## I469 — Focused-panel workspace alias ✅
Command-palette aliases for Copy Workspace Summary now include focused/single-panel terms, so searches like focused
panel handoff surface the copied workspace summary that reports the new focused-panel field.
Verified by focused command-alias tests (**46 tests green**), production build, the full Vitest suite
(**1424 tests green**), npm run stats, git diff --check, and served-module smoke confirming the live dev server
exposes focused/single-panel alias terms for Copy Workspace Summary.

## I470 — Scopes dock badge count ✅
The Scopes dock header badge now uses a count-style `3` label with tooltip copy for waveform, RGB parade, and
vectorscope availability, instead of the less explicit `RGB` label. No-document copy now explains the document
requirement directly.
Verified by focused panel-dock tests (**15 tests green**), production build, the full Vitest suite
(**1424 tests green**), npm run stats, git diff --check, and served-module smoke confirming the live dev server
exposes the count-style Scopes badge metadata.

## I471 — Navigator dock coverage badge ✅
The Navigator dock header badge now shows the current visible-coverage percentage when a document is open, using the
same Navigator summary math as the panel, status-bar zoom tooltip, and copied Navigator summary. It falls back to Map
when coverage cannot be computed.
Verified by focused panel-dock and Navigator tests (**32 tests green**), production build, the full Vitest suite
(**1424 tests green**), npm run stats, git diff --check, and served-module smoke confirming the live dev server
exposes Navigator coverage badge metadata and PanelDock `navigatorViewSummary` wiring.

## I472 — History dock memory tooltip ✅
The History dock header badge now keeps its compact undo/redo count label but adds retained-history memory percentage
to its accessible label and tooltip, using the same memory meta as the History panel meter and copied summary.
Verified by focused panel-dock and history-summary tests (**24 tests green**), production build, the full Vitest suite
(**1424 tests green**), npm run stats, git diff --check, and served-module smoke confirming the live dev server
exposes History badge memory metadata and PanelDock `historyMemoryUsageMeta` wiring.

## I473 — Properties dock style-count badge ✅
The Properties dock header badge now combines live AdjustmentNode effects and layer styles for the active layer,
keeping a compact total `fx` label while the tooltip names both counts when styles are present.
Verified by focused panel-dock tests (**12 tests green**), production build, the full Vitest suite
(**1424 tests green**), npm run stats, git diff --check, and served-module smoke confirming the live dev server
exposes Properties badge style-count metadata and PanelDock style-count wiring.

## I474 — Color dock saved/recent badge ✅
The Color dock header badge now shows saved/recent palette counts in its compact label, matching the tooltip and
accessible label that already name both saved and recent colors.
Verified by focused panel-dock tests (**12 tests green**), production build, the full Vitest suite
(**1424 tests green**), npm run stats, git diff --check, and served-module smoke confirming the live dev server
exposes the Color badge saved/recent count label.

## I475 — Complete panel-restore tooltip ✅
The hidden-panel restore button now names every docked panel it brings back, including Scopes and Navigator, instead
of the older four-panel tooltip copy.
Verified by focused panel-dock tests (**12 tests green**), production build, the full Vitest suite
(**1424 tests green**), npm run stats, git diff --check, and served-module smoke confirming the live dev server
exposes the corrected six-panel restore tooltip.

## I476 — Layers dock visible/hidden tooltip ✅
The Layers dock header badge now keeps the total layer count visible while its accessible label and tooltip report
the visible/hidden split, so users can spot hidden layer state without expanding the panel.
Verified by focused panel-dock tests (**12 tests green**), production build, the full Vitest suite
(**1424 tests green**), npm run stats, git diff --check, and served-module smoke confirming the live dev server
exposes Layers badge visible/hidden metadata and PanelDock layer-count wiring.

## I477 — Scopes and Navigator focus aliases ✅
Command-palette aliases now route panel-search phrases like vectorscope panel and minimap panel to the Scopes and
Navigator focus commands, matching the newer dock panels and their visual vocabulary.
Verified by focused command-alias tests (**46 tests green**), production build, the full Vitest suite
(**1424 tests green**), npm run stats, git diff --check, and served-module smoke confirming the live dev server
exposes the vectorscope and minimap alias terms.

## I478 — README test-count badge refresh ✅
The public README test badge and Testing & quality section now report the current 1424-test Vitest suite, matching
the feature-count table and latest full-suite verification.
Verified by production build, the full Vitest suite (**1424 tests green**), npm run stats, git diff --check, and
README content smoke confirming the 1424 badge and Testing & quality count with no stale 1313 count left.

## I479 — Command palette Panels starter chip ✅
The command palette starter chips now include Panels, giving users a one-click search seed for dock focus and workspace
commands alongside Handoff, Text, Layers, View, Color, and Effects.
Verified by focused command-palette tests (**64 tests green**), production build, the full Vitest suite
(**1424 tests green**), npm run stats, git diff --check, and served-module smoke confirming the live dev server
exposes the Panels starter-chip metadata.

## I480 — Bounded dock badge labels ✅
Panel header badges now use a fixed compact max width with truncation, so wider live labels such as saved/recent
counts or coverage percentages cannot crowd panel titles while full detail remains in tooltip and aria copy.
Verified by focused panel primitive tests (**4 tests green**), production build, the full Vitest suite
(**1425 tests green**), npm run stats, git diff --check, README count smoke for the 1425 badge/table/testing
section, and served-module smoke confirming the live dev server exposes the bounded badge class.

## I481 — Workspace reset six-panel summary ✅
Workspace reset copy now compares all six dock panels against the persisted defaults, including collapsing default-
collapsed Scopes and Navigator when they are open instead of only expanding the original four panels.
Verified by focused workspace-reset tests (**5 tests green**), production build, the full Vitest suite
(**1426 tests green**), npm run stats, git diff --check, README count smoke for 1426, and served-module smoke
confirming the live dev server exposes the six-panel reset summary logic.

## I482 — Reset Workspace dock-default aliases ✅
Command-palette aliases now surface Reset Workspace for dock-default cleanup phrases such as restore panel defaults
and collapse scopes navigator, matching the six-panel reset summary behavior.
Verified by focused command-alias tests (**47 tests green**), production build, the full Vitest suite
(**1427 tests green**), npm run stats, git diff --check, README count smoke for 1427, and served-module smoke
confirming the live dev server exposes Reset Workspace dock-default alias terms.

## I483 — Workspace summary reset-drift field ✅
Copy Workspace Summary now reports reset drift from the persisted defaults, using the same six-panel reset summary
logic so handoff notes show whether reset would show the dock, restore width, expand panels, collapse Scopes/Navigator,
show rulers, or hide the pixel grid.
Verified by focused workspace summary/reset/editor-handoff tests (**14 tests green**), production build, the full Vitest suite
(**1427 tests green**), npm run stats, git diff --check, README count smoke for 1427, and served-module smoke
confirming the live dev server exposes the reset-drift summary field.

## I484 — Reset Workspace hides Performance HUD ✅
Reset Workspace now treats the opt-in Performance HUD as workspace chrome: the reset summary says when it will be
hidden, the store reset turns it off, and workspace handoff reset-drift lines include that HUD cleanup.
Verified by focused workspace reset/summary/editor-handoff/store tests (**128 tests green**), production build, the
full Vitest suite (**1427 tests green**), npm run stats, git diff --check, README count smoke for 1427, and
served-module smoke confirming the live dev server exposes Performance HUD reset summary and store wiring.

## I485 — Performance HUD reset alias ✅
Command-palette aliases now surface Reset Workspace for Performance HUD cleanup phrases such as reset performance hud,
matching the reset action that hides the opt-in overlay.
Verified by focused command-alias tests (**47 tests green**), production build, the full Vitest suite
(**1427 tests green**), npm run stats, git diff --check, README count smoke for 1427, and served-module smoke
confirming the live dev server exposes Performance HUD reset alias terms.

## I486 — Performance HUD benchmark aliases ✅
Command-palette aliases now surface Show/Hide Performance HUD for benchmark-oriented phrases such as run benchmark
and fps overlay, making the built-in throughput test easier to discover.
Verified by focused command-alias tests (**48 tests green**), production build, the full Vitest suite
(**1428 tests green**), npm run stats, git diff --check, README count smoke for 1428, and served-module smoke
confirming the live dev server exposes Performance HUD benchmark alias terms.

## I487 — Benchmark starter search chip ✅
The command palette starter chips now include Benchmark, giving users a one-click seed for the Performance HUD and
built-in throughput test alongside Handoff, Text, Layers, Panels, View, Color, and Effects.
Verified by focused command-palette tests (**64 tests green**), production build, the full Vitest suite
(**1428 tests green**), npm run stats, git diff --check, README count smoke for 1428, and served-module smoke
confirming the live dev server exposes the Benchmark starter-chip metadata.

## I488 — Reset-drift workspace summary alias ✅
Command-palette aliases now surface Copy Workspace Summary for reset-drift handoff phrases, matching the new copied
workspace summary field that explains how far the current layout differs from reset defaults.
Verified by focused command-alias tests (**48 tests green**), production build, the full Vitest suite
(**1428 tests green**), npm run stats, git diff --check, README count smoke for 1428, and served-module smoke
confirming the live dev server exposes reset-drift workspace summary alias terms.

## I489 — README Benchmark command-palette path ✅
The README Performance section and feature list now mention that the built-in throughput benchmark is reachable from
the command palette Benchmark starter chip, not only through View > Show Performance HUD.
Verified by production build, the full Vitest suite (**1428 tests green**), npm run stats, git diff --check, README
count smoke for 1428, and README content smoke confirming the Benchmark command-palette wording.

---
**Phase — Resume-grade hardening (R6)**

## R6 — Ship it: PWA, deploy, presentation, and a fresh audit  ✅
Turned the editor from a local-only dev app into a presentable, shippable product, and re-audited the
post-I116 surface.
- **Installable PWA + offline.** `public/manifest.webmanifest` (standalone, theme/background colors,
  categories) + app icons (SVG, 192/512 PNG, 512 maskable, rasterized from the source mark). `public/sw.js`
  is a stale-while-revalidate service worker registered from `main.tsx` in production only (resolved against
  `BASE_URL`). Verified end-to-end on the production preview: manifest + all four icons resolve, the SW
  activates and controls the page, and a reload caches the full app shell (HTML + every JS/CSS chunk) for
  offline use.
- **Deploy (historical R6 state).** `base: './'` originally let one build run from a Pages subpath, a root domain, or
  local preview; the R6 workflow published `dist/` to GitHub Pages. PT71 later replaced that public path with the
  fail-closed hosted Cloudflare workflow described below.
- **Build chunking.** Rollup `manualChunks` peels Radix + the icon set into long-lived cache chunks; the main
  app chunk drops 940 kB → 605 kB and the bundle-size warning is gone (no circular-chunk warning either).
- **Feature-stat generator.** `scripts/stats.ts` (`npm run stats`) computes ops/blend-modes/presets/styles
  counts from the runtime registries so docs can't drift; it immediately caught a stale "50 ops" (actually 52
  — Tone has Invert + Linear Invert). README/USER_GUIDE/ARCHITECTURE corrected.
- **Coverage gate.** `vitest` coverage thresholds (78% stmts / 85% branch / 80% fn, below current 82/90/87);
  CI now runs `test:coverage` + `stats` + build.
- **README rebuilt** for reviewers: live-demo + PWA story, accurate generated counts, "why this is hard",
  Mermaid architecture/pipeline diagrams, badges.
- **Adversarial a11y/correctness audit** (8-agent workflow, 6 dimensions, adversarial verification) of the
  whole I31–I298 surface + core engine: **2 confirmed findings, 0 false positives** — both in the command
  palette (Home/End swallowed the text caret; `aria-expanded`/`aria-controls` were static). Both fixed and
  runtime-verified. Clean bill of health on engine/FBO lifecycle, serialization round-trip, store/history,
  and tool math.

---
