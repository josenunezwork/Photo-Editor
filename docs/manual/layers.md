# Layers, groups, and masks

**Quick start:** select the layer you intend to change, confirm its visibility and mask, then use groups and effects to keep work editable until delivery.

This chapter covers the layer stack: what the layer types are, how to read a row in the Layers
panel, how selection works, and how opacity, blend modes, clipping, groups, masks, and layer styles
combine into the final image. It is the reference to keep open while you build a stack.

Everything here is available in both the **Essentials** and **Pro** workspaces. Layers is the
default tab of the Essentials **Focus Dock**, and a full dock panel in Pro. Nothing in this chapter
is Pro-only, hosted-only, or gated behind a developer flag. (The one gated surface named anywhere in
this chapter is Ask, and only as something annotations stay out of.)

[![Pro workspace showing the layered sample stack and selected text-layer Adjust panel](../screenshots/pro-workspace.jpg)](../screenshots/pro-workspace.jpg)

<sub>Seven-layer sample stack with an editable text layer selected · stack controls above, selected-layer details below · click for full resolution</sub>

## Where the layer stack lives

The **Layers** panel holds the whole stack. In Pro it is a dock panel titled **Layers**; in
Essentials it is one of four Focus Dock tabs (**Layers**, **Adjust**, **History**, **Color**) and
is the tab selected by default. Either way the panel is the same component with the same controls.

The dock tab carries a badge with the total layer count. Its tooltip reads, for example,
"12 layers in the document; 9 visible layers, 3 hidden layers". With no document open, or no
layers, the badge is not drawn; the tooltip and the tab's accessible name keep the full summary
(for example "No document open"). Every dock badge follows the same rule: it shows only a count above zero or a kind.

To reach the panel from the keyboard or the menus:

- **Window ▸ Panels ▸ Layers** in Essentials, where a tick marks the panel that is showing. In Pro the same entry hides or shows the panel; a tick means it is in the dock, open or folded.
  (The "… in Pro" / "… in Pro Workspace" wording belongs to the Pro-only panels — Automation, Scopes,
  Navigator, Channels, and Project — never to Layers.)
- **Window ▸ Go to Panel ▸ Go to Layers Panel** selects Layers and moves keyboard focus to its Pro header or
  Essentials tab, including when Layers is already selected. On narrow screens it opens the drawer.
- Search Commands (**Cmd/Ctrl+K**): search `layers panel`.

Layers composite bottom to top. The panel draws the stack top-down, so the row at the top of the
list is the layer painted last.

## The five layer types

| Type | What it holds | Notes |
| --- | --- | --- |
| Raster | Pixels | The only type you can paint on, clone into, liquify, or transform with the raster tools |
| Group | Other layers | A container; defaults to **Pass-through** compositing |
| Adjustment | A non-destructive effect stack applied to what is beneath | Fixed **Normal** blending; has a *scope* |
| Text | Editable type metadata plus its rendered pixels | Internally a raster layer carrying a text sidecar |
| Vector (shape / path) | Live Bézier geometry plus its rasterized pixels | Internally a raster layer carrying a vector sidecar |

A **Smart Object** is the same pattern again: a raster layer carrying a placed-document sidecar. It
is named by its kind wherever the panel names a layer — the row tooltip, the copyable stack summary,
the copyable active-layer status, the Adjust panel header and the status bar all read *Smart Object
layer* rather than *Raster layer*.

Text and vector layers are raster layers with an extra sidecar, which is why they accept raster
operations (transform, mask, style). **Rasterize Text** and **Rasterize vector layer** keep the
rendered pixels and stop treating the layer as editable type or geometry; both remain undoable from
History.

Layer geometry is non-destructive: a raster layer keeps a canonical `sourceSize` (its true pixel
dimensions) separately from the displayed `size`, so scaling a layer on the canvas does not resample
its stored pixels. A four-corner perspective quad, when present, supersedes offset/rotation/size for
rendering; clearing it restores the previous affine transform.

## Reading a layer row

Each row is a five-cell grid:

1. **Eye** — visibility toggle. Its tooltip reads `Hide <name> (Option-click: show only this layer)`.
   Press an eye and drag up or down the column to show or hide every row you pass; **Escape**
   before you let go leaves them as they were.
   After you hide something, an **Undo** button stays on that row for a few seconds and shows it again.
   A group that is hidden, or held at 0% opacity, stops every layer inside it reaching the canvas
   whatever those layers' own eyes say. Such a row is marked **Group off**, its eye is dimmed, and
   the tooltip names the group that is keeping it off screen.
2. **Thumbnail** — a thumbnail of the layer's own pixels, and the button that makes those pixels the
   edit target. Group rows show a folder icon; adjustment layers, which have no pixels of their own,
   show a placeholder icon. On a masked layer, a ring around the thumbnail or the mask shows which one
   you are painting on. When the pixels are the active target the
   tooltip reads "Layer pixels selected: <name>". A text layer shows a **T** until it is rasterized;
   double-click the T to edit the text on the canvas. Double-click another layer's picture to open its layer
   styles, or the contents of a Smart Object. Thumbnails refresh when an edit commits, not
   during a live slider or scrub drag.
3. **Name** — click to select, double-click (or press **Enter** or **F2** with the row focused) to rename.
   A pencil button at the right end of the row starts the same rename; it appears when you hover
   the row, and it is drawn over the row rather than in it, so it
   spends no width on a name that needs it. On a touch device, where there is no hover, it stays
   visible. While renaming, **Tab** keeps the name and renames the next row down; **Shift+Tab** goes
   up. Under the name is a metadata line.
4. **Mask thumbnail** — present only when the layer has a mask. Click to edit the mask; **Shift-click**
   to enable or disable it. A disabled mask is faded and crossed out. A small broken-link badge marks
   a mask that is unlinked from its layer. Right-click it for the mask commands alone.
5. **Lock** — a padlock, shown while something is locked. Solid: the layer is locked. Solid and quieter: it is in a
   locked group. Checkered: only its transparent pixels are locked. Click it to unlock what it shows.

Cells 4 and 5 take no width at all when they are empty, which is the usual case, so a layer with
neither a mask nor a lock gives that space to its name. A row that does carry a mask is genuinely
narrower — that is the cost of the mask being there, and it is why two rows in the same stack can
truncate differently.

A color label, if set, paints a vertical bar down the left edge of the row. Indentation shows
nesting depth; a clipped layer is indented a further 8 px and shows a corner-arrow glyph whose
tooltip reads "Clipped to <base layer name>". Group rows add a chevron that collapses or expands
the group; **Option/Alt-click** it to do the same to every group.

### The metadata line

The small gray line under the layer name summarizes the state that matters when scanning a stack.
For a non-group layer it lists opacity percentage and blend-mode label only when they are not the
defaults, then any of: `Clipped`, `Mask` or `Mask off`, `N fx` or `fx off`, `N styles` or
`styles off`. It does not name the color label: the stripe down the row's left edge already shows
it, and the row tooltip still spells it out. A layer with nothing unusual to report has no
line, only its name. Hover the line for the full detail, which always includes opacity and blend mode
and names each layer style, marking the hidden ones.
Adjustment layers are prefixed `Adjustment` and, when scoped, `Parent group` or `Clipping base`.

Group rows read `Group · N layers`, then opacity if it is not 100%, then either the blend-mode
label or the word `Isolated`.

A row tooltip opens with the layer’s own kind, so a live text layer reads “Text layer: 100% ·
Normal.” and a vector layer reads “Shape layer: …” or “Path layer: …” — the same names the status
bar and the copied stack summary use.

Hovering the metadata line gives the long explanation. A group row's tooltip always opens with its direct
child count — "Contains 3 direct children. " — before the sentence. The sentences themselves, verbatim:

- "Pass-through group: child blend modes see the layers below the group."
- "Pass-through group is isolated by opacity below 100% and an enabled mask. Reset those modifiers
  to let child blend modes see the backdrop."
- "Clipped group: children render as an isolated stack, then the result is limited to the
  clipping-base alpha."
- "Adjustment layer: … It affects only the sibling clipping run anchored below it."

## Active layer versus layer selection

The panel keeps a real multi-selection alongside a single *active* layer. The active row carries the
stronger accent marker and an inset accent bar; other selected rows carry a lighter tint.

| Gesture | Result |
| --- | --- |
| Click a row | Selects only that row and makes it active |
| **Shift**-click | Selects the visible range from the stable anchor to the clicked row |
| **Cmd**-click (macOS) / **Ctrl**-click | Adds or removes one row from the selection |
| **Shift + Cmd/Ctrl**-click | Adds the range to the existing selection |
| **Arrow Up / Down** with a row focused from the keyboard | Moves *which* layer is active up or down the visible list — it does not reorder the stack |
| **Shift + Arrow Up / Down** | Extends or contracts the range from the anchor |
| **Cmd/Ctrl + Arrow Up / Down** | Moves focus along the list and leaves the selection alone |
| **Space** (or **Cmd/Ctrl + Space**) | Toggles the focused row in or out of the selection |

After a click on a row the keys act on the photo: the arrows nudge, **Space** pans and letters pick tools; **F2** still
renames the layer and **Delete** still removes it. To walk the list with the arrows, come into it with **Tab**.

The active row always remains inside the selection. Removing the active row from a multi-selection
promotes the nearest remaining row instead of leaving nothing active. If a filter or a collapsed
group hides the active row, one visible row still holds the keyboard tab stop without changing which
layer is active.

Selected rows are highlighted in the list, and the blend mode, opacity and lock controls above it
name the batch when more than one row is selected (*Lock 3 selected layers*). Row and context-menu
actions rename themselves when they will act on a batch. The two registers differ, deliberately: the
context menu is Title Case, **Duplicate 3 Selected Layers**, while a row's own controls are named in
sentence case for the screen reader that reads them, *Hide 3 selected layers*.

The short version of what acts on the whole selection: visibility, lock, opacity, blend mode,
delete, duplicate, group, selected-layer naming, color labels and drag/dialog reorder are **set-aware**; row rename, merge
down, ungroup, move up/down/top/bottom, clipping, masks, styles and transform act on **one layer**. The full
table:

| Layer command | Multi-selection behavior |
| --- | --- |
| Delete Selected Layers (panel or the explicit plural command) | Set-aware; deletes the normalized roots and their group descendants in one history step |
| Duplicate Selected Layers (panel, **Cmd/Ctrl+J**, or the plural command) | Set-aware; duplicates each normalized root once at its own source anchor and maps the selection to the copies |
| Show/Hide Selected Layers | Set-aware; assigns the visibility the *initiating row* asked for to the whole normalized property set |
| Lock/Unlock Selected Layers | Set-aware; assigns the initiating row's requested lock state to the normalized property set |
| Group Selected Layers (panel, **Cmd/Ctrl+G**, or the plural command) | Set-aware; moves the normalized roots under one new group at the active root's parent and selects that group — noncontiguous or mixed-parent roots therefore move together deliberately |
| Layer-row drag/reorder | Set-aware; moves the normalized roots as one ordered block and keeps the exact selection |
| Move Selected Layers dialog | Set-aware; choose Above, Below or Inside Group without changing selection while browsing |
| Rename Selected Layers dialog | Renames every selected layer in one Undo step; a selected group and a selected layer inside it each get their own field |
| Color label | Set-aware when the initiating row belongs to the selection; otherwise labels that row only |
| Opacity | Set-aware for direct edits and scrub/slider gestures; a mixed set reads **Mixed** until editing normalizes it, every preview covers the fixed target set, and the commit is one history step |
| Blend mode | Set-aware and all-or-nothing; an adjustment layer in the set makes it ineligible, and Pass-through requires only groups |
| Rename, Merge Down, Ungroup | Single-target; Rename keeps the exact set, Merge Down maps selected participants to the merged result, Ungroup reviews one group before removing its wrapper — both preserve unrelated selected layers and include the replacement active layer |
| Move Up/Down/Top/Bottom | Single-target; moves only the active layer |
| Clipping, adjustment scope, masks, effects/styles, text, rasterize, transform/crop/align/snap/flip/rotate, collapse/expand, layer handoff | Single-target; operates only on the active layer or the explicitly named row |
| Show Only This Layer | Single-target visibility isolation; Show All Layers stays document-wide |

**Rename Selected Layers…**, beside the selection inventory, lists every selected layer from top
to bottom with its group path and original name. Hidden and locked layers, and ones in closed
groups, can be renamed here. A selected group renames only the group; layers inside it appear only
when they are selected too.
Edit each proposed name or use **Number from Base Name** to fill numbered drafts. **Rename Layers**
commits changed names in one Undo step. Duplicate names are allowed; edited names are trimmed and
blank names are refused. Unchanged names stay exact. Filters, collapse and selection remain in place.
If the document or selection changes while the dialog is open, the drafts stay visible but cannot
apply; close it and open it again.

How a batch is normalized before it acts:

- Invalid or duplicate ids are removed in document order.
- A selected group brings the layers inside it along when you move, group, duplicate or delete,
  so nothing inside it is moved, duplicated, grouped or deleted twice. Of a clipping run, only the
  selected layers take part, as one ordered block; an unselected clipped layer is never pulled in.
- Property changes (visibility, lock, opacity, blend mode) apply once to every selected layer,
  including selected layers inside groups and clipped layers, so the active layer is always
  included.
- Each duplicated root is inserted after its own source subtree and complete clipping run; roots
  from separate runs are not collapsed behind one global anchor.
- Every structural result passes through the normal parent/clipping repair.

The stable singular command ids — *Delete Layer*, *Duplicate Layer…*, *Show/Hide Layer*,
*Lock/Unlock Layer*, and *Group Layer* — remain active-layer-only so that saved recipes keep their
original meaning. The additive plural commands in the table are the automation-visible batch
surface; the panel's own controls simply use the current selection.

## Creating layers

From the panel footer (left group of buttons):

**Group Selection…** reviews the selected roots before creating a named group. It leads with the
**Group name** and **Layers in This Group** (the layer names), while the destination (**Where the Group Goes**, with **Top level** for the root) stays under **Details**, and each layer's ID shows only as a hover tooltip; any relevant clipping or
adjustment-scope changes appear before creation. Mixed-parent or separated roots may change
appearance when grouped. **Create Group** makes the named group in one History step and replaces
the form with a compact success message and **Close** button (refused or uncertain outcomes remain
available for review); **Cancel** leaves the stack as it was. Existing immediate grouping commands
and shortcuts remain available. If filters hide the structure, clear them
before reviewing it. A changed selection or document requires a fresh review.

- **New layer** (plus icon) — adds an empty raster layer immediately.
- **New group** (folder-plus icon): **New Empty Group** or **Group Selection…**.
- **Add layer mask** (dashed-square icon) — opens a small menu, covered under *Layer masks* below.
- **Duplicate layer** (copy icon): copies the whole layer, even when pixels are selected.
- **Delete layer** (trash icon, at the far edge) — deletes at once, as do **Delete**/**Backspace** and the
  row menu. A notice names what went and offers **Undo**. **Layer ▸ Delete Layer** in the menu bar asks
  first.

From the **Layer** menu, with more options:

- **Layer ▸ New Layer…** (**Shift+Cmd/Ctrl+N**) opens a dialog with a **Name** field and a **Fill**
  choice of Transparent, White, Foreground, or Background. A summary line previews the result, for
  example `Automatic name · Raster layer · 1600 × 1000 px · Transparent pixels`.
- **Layer ▸ Groups ▸ New Group…** opens a dialog with a **Name** field; the name is required. Its summary
  reads `… · Group layer · Empty, blends with layers below · 1600 × 1000 px`.
- **Layer ▸ Add Text Layer…**
- **Layer ▸ Add Badge…** puts a price, a discount or a "New" on the photo; see
  [Badges](text-and-vector.md#badges).
- **Layer ▸ Add Contact Shadow** lays a soft shadow under the active raster layer, where it touches the ground: under every leg of a
  chair or table.
- **Layer ▸ New Adjustment Layer** offers **New Curves Adjustment Layer**, **New Levels Adjustment Layer**,
  **New Exposure Adjustment Layer**, **New Hue-Saturation Adjustment Layer**, and **New White Balance Adjustment Layer**.
- **Layer ▸ Duplicate Layer** duplicates the whole layer straight away with no dialog and is set-aware;
  **Layer ▸ Layer via Copy** (**Cmd/Ctrl+J**) copies only the selected pixels to a new layer, or duplicates
  the layer when nothing is selected. **Layer ▸ Layer via Cut** (**Shift+Cmd/Ctrl+J**) moves the selected pixels to a new layer.
  **Layer ▸ Duplicate Layer With Options…** opens a naming dialog. **Layer ▸ Selected Layers ▸ Duplicate Selected Layers** duplicates a whole
  selection in one step and is disabled with the reason "Select multiple layers first" when only one
  row is selected.

The named dialog leads with its **Name** field, then names the **Source** path and says that the
copy is placed after the source and its clipping run, where clipping relationships may change. The
**Inspect Included Layers** disclosure holds the rest of the review: the active layer and its
descendants are copied, with their raster/mask counts. Other selected roots are excluded. If the source or selection changes, the
entered name stays available for reference, but **Review Current Layer** is required before a new
duplication decision. A refused or uncertain operation keeps its outcome available for inspection.
The structural result does not establish pixel equivalence; inspect the copy on canvas as well.

When the layer list is empty the panel shows **No layers yet** — "Add a layer to paint on, or a group to
organize your layers." — with **New Layer** and **New Group** buttons. With no document open it
shows **No photo open** — "Layers let you edit parts of a photo separately." (no button; the canvas is where you open a photo).

You can also drop a file straight onto the layer list. While an OS file drag is over it, the list
shows a dashed overlay reading **Drop image to place as layer, project to open** (or **Drop image or project to open** when no document is open).

## Reordering and nesting

**Drag a row** to move it. A thin accent line shows where it will land:

- Line at the top or bottom edge — the layer drops above or below that row, as a sibling. Beside a
  nested row the line starts at that row's name.
- A ring around a **group** row — the layer drops *inside* that group. This is the middle half of
  the row's height.
- Rest on a closed group for a moment and it opens, so you can drop between its layers. It closes
  again when the drag ends, unless you dropped inside it.
- In the space under the last row — the layer drops at the bottom of the stack.

**Hold Alt/Option** as you drop to leave the layer where it is and put a copy at the line instead; the
line then carries a plus. The copy, or copies of the whole selection, is one History step.

A drag can also end on three footer buttons, which light up under it and do what a click does:
**Duplicate**, the folder (**Group**), and the trash.

Dragging a selected row moves the whole normalized selection as one ordered block; dragging an
unselected row first makes it the only selection. A group can never be dropped into itself or into
one of its own descendants; unavailable destinations do not show an insertion indicator.

The drag belongs to the stack and selection where it began. Changing documents, editing the stack,
changing the selection or filters, or leaving the window ends it. Start a new drag from the
current stack. Text dragged from another application cannot reorder layers. After a drop, the
panel reports the result; if it cannot be confirmed, check Layers and History before trying
again. Moving the pointer over a destination alone never changes the document.

**Drag is disabled while a search, label, type or state filter is active.** Rows then show the title
"Clear filters to reorder layers". Clear the filters first.

The **Layer tools** row holds the one **Move Layer** icon (below); the one-step moves are not
buttons. They move the active layer only, and only within its own parent's list of siblings:

- **Layer ▸ Arrange ▸ Move Layer Up** (**Cmd/Ctrl+]**), **Move Layer Down**
  (**Cmd/Ctrl+[**), **Move Layer to Top** (**Shift+Cmd/Ctrl+]**), and **Move Layer to Bottom**
  (**Shift+Cmd/Ctrl+[**), all on that menu.

For a keyboard route, choose the **Move Layer** icon (named **Move Selected Layers** when more than
one layer is selected) on the **Layer tools** row. Search
full destination paths, choose a layer and **Above** or **Below**, or choose a group and **Inside
Group**, then press **Move**. The numbered paths distinguish repeated names, including destinations
inside collapsed groups. Selected groups move with their children. Browsing leaves selection and
History unchanged; an applied move is reversible with Undo.

To move out of a group, choose a destination outside it. If the document, selection or filters change
while the dialog is open, review the current stack and open a fresh destination choice. An uncertain
result asks you to inspect the stack and History before another move.

While a layer filter is on, the arrange buttons are unavailable: reordering would move a layer
somewhere the filtered list cannot show it. Clear the filters to reorder.

## Groups

**Group Layer** wraps the active layer in a new group; **Group Selected Layers**
(**Cmd/Ctrl+G**) wraps the whole selection. Both are under **Layer ▸ Groups**, and **Group layer** /
**Group 3 Selected Layers** appear in the layer-row context menu. The new group is created at the
active root's parent, so a noncontiguous or mixed-parent selection deliberately moves together.

**Ungroup Layer** opens **Review Ungroup Impact** from either **Layer → Groups** or the row menu.
Review the group path, destination, the order of the layers directly inside it, and how many layers it holds. The review
names group settings that will be removed, including enabled or disabled masks, effects and styles,
as well as modified appearance settings. It also lists clipping and adjustment-scope changes inside
and outside the group.

**Ungroup** removes this one wrapper and reparents its direct children. Other selected groups stay
grouped. Group treatment does not transfer to the children, so appearance can change; for example,
ungrouping a hidden group may reveal children that are individually visible. Plain organizational
groups get a short explanation. **Cancel** leaves the document unchanged.

The result stays visible. From a row, **Return to Layers** follows a confirmed change and
**Inspect Layers** follows uncertainty, without repeating it. Menu-origin results offer **Done**
or **Close**. A refused action offers **Review Again**. If the
document, History or target changes, the old review cannot apply to the new state. The command is
unavailable for a nongroup target, with the explanation “Select a group layer first”.

**Layer ▸ Groups ▸ Collapse All Groups** and **Expand All Groups** (also under **Groups** in any
layer row's context menu) fold or reveal every group
without touching visibility or compositing. Folding is a view of the list: it adds no History step, Undo and
Redo leave it as you set it, and it is saved with the project the next time you save. They are disabled with an explicit reason when there
are no groups ("Add a group first") or when nothing would change ("All groups are already
collapsed").

### Pass-through versus isolated

A new group's blend mode is **Pass-through**. In pass-through mode the group is a purely
organisational container: its children blend against the layers *below the group*, exactly as they
would if the group were not there.

Set the group's blend mode to **Normal** — or any other mode — to make it render as its own isolated
stack, which is then composited into the document as a unit. Quick switches:

- **Layer ▸ Groups ▸ Set Group Pass-through** and **Set Group Normal**.
- **Set Group Pass-through** and **Set Group Normal** under **Groups** in a group row's context
  menu. They disable themselves when the group already uses that mode ("Group already uses
  Pass-through") and when the row is not a group ("Select a group layer first").
- Search Commands: search `passthrough group` or `isolated group mode`.

A pass-through group is **automatically isolated** when it carries an aggregate modifier that cannot
be applied to pass-through output. The six modifiers are: opacity below 100%, an enabled mask, enabled
effects, enabled layer styles, a group transform (non-zero rotation or offset), and Blend If. When that
happens the row metadata reads `Isolated` and the tooltip names the exact modifier(s) and tells you
to reset them to let child blend modes see the backdrop. A clipped group is also isolated.

Groups can nest. Parentage is repaired on load and after every structural change: a dangling,
non-group, self-referencing, or cyclic parent is reset so the layer re-roots at the top level.

## Clipping masks

A clipping mask limits a layer to the alpha of the nearest *unclipped* sibling below it in the same
parent. That sibling is the **clipping base**; a run of consecutive clipped layers all share one
base.

To clip the active layer, use the **Clip** button on the **Layer tools** row (a corner-arrow icon
labeled `Clip`, or `Release` when it is already clipped). Its tooltip is one of:

- "Clip <name> to the nearest raster or group below"
- "Release <name> from its clipping base"
- "Move this layer above a raster or group in the same parent first" — shown when there is nothing
  eligible below, and the button is disabled.

The same toggle is **Layer ▸ Create Clipping Mask** / **Release Clipping Mask**
(**Cmd/Ctrl+Alt+G**), also in a row's context menu. **Option/Alt-click** the line between two rows clips the
upper layer to the lower one, or releases it; holding the key over the line names what will happen.

Rules worth knowing:

- An **adjustment layer cannot be a clipping base**, because it consumes an input rather than
  contributing its own alpha. The disabled reason reads "Needs a raster or group below".
- Clipping metadata is canonicalized after every layer-tree change. A clip flag with no valid base
  below it is dropped rather than left dangling.
- Moving, grouping, duplicating or deleting takes only the selected layers of a clipping run, as
  one ordered block; an unselected clipped layer is never dragged along.
- If other layers are clipped to the layer you are deleting, the confirmation says so before you
  commit: the lowest one is released onto the backdrop and the rest re-anchor to it.

### Photo frames and layouts

A photo frame is a shape layer with a photo clipped to it, so a project with frames opens like any other.

- **File ▸ New from Photos…** makes a new image from a layout: two, three or four photos, one large with
  three small, before / after with a dividing line, or a row. **Gap** (or **Line**), **Margin** and
  **Corners** act on the preview while you drag; the background is a color or none.
- **Layer ▸ New Frame** adds one rectangle, rounded or circle frame, in the selection's box if there is one.
- Drop or paste a photo and it fills the frame. Several photos fill the empty frames in order. A photo
  dropped on a full frame replaces the one in it, as one Undo step.
- With the **Move** tool, drag one frame's photo onto another frame to swap them. Double-click a frame to
  move and scale the photo inside it, or, when it is empty, to choose a photo.
- **Layer ▸ Change Photo Layout…** rearranges the frames that are there. The photos keep their order.

"Drop a photo" is a hint over the canvas. An empty frame is exported in its own color, white at first.

### Reviewing a clipping relationship change

Choose **Review Clipping…** to see which layers clip to which before changing one. The
list shows the related layers in stack order, including hidden ones. Picking a row changes nothing
until you apply; it does not select the layer in the document.

Review the proposed bases and adjustment scopes, then apply one Create/Release Clipping or scope
change. A middle member can become the base for later members even when their clip flags do not
change; the before-and-after review includes those dependencies. A confirmed change is one Undo
step. Use **Refresh** before another change.

The list shows up to 64 layers and refuses locked layers. Clipping can change how the image looks;
the list shows the layer links, not a preview. The usual clipping controls still work.

## Adjustment layers and scope

An adjustment layer applies its non-destructive effect stack to what is beneath it. It always uses
**Normal** blending — the blend-mode control is disabled for it, with the tooltip "Adjustment layers
use Normal blending. Use layer or effect opacity to control intensity." Use layer opacity or the
individual effect parameters to control strength.

What an adjustment layer *reaches* is its **scope**. When an adjustment layer is active, the panel's
**Layer tools** row replaces the Clip button with a scope menu offering:

| Option | Meaning |
| --- | --- |
| **Everything below** | Affects the composited backdrop below it (the default) |
| **This group only** | Affects only content inside its parent group; offered only when its parent is a group |
| **Clipped layer only** | Affects only the sibling clipping run anchored below it; offered only when a valid base exists |

The same three are **Layer ▸ Adjustment Scope ▸ Backdrop / Parent Group / Clipping Base**, and
the row context menu has the same **Adjustment Scope** submenu, with a ✓ on the current one. The unavailable ones carry a reason. In the row context menu it is
"Move into a group first", "Needs a raster or group below", or "Current scope"; the **Layer** menu
spells the same two out longer — "Move the adjustment into a group first" and "Place the adjustment
above a raster layer or group first".

Scope and clipping cannot disagree. Setting an adjustment layer to clip forces its scope to
`clipping-base`, and a scope of `group` is dropped if the layer is not actually inside a group.

## Opacity

The opacity control sits at the top right of the panel: a slider plus a scrubbable numeric field
showing a percentage. Drag either; the canvas previews continuously and the change commits as one
**Change layer opacity** history step when you release. The numeric field behaves like every other
scrubby readout in the app: drag left/right, hold **Shift** for ×10 steps or **Alt** for ×0.1 steps,
and double-click to reset to the default. Click it to type a number (sums such as `*2` work too):
**Enter** keeps it as one History step and **Esc** drops it. The figure is not a Tab stop; from the
keyboard, use the arrow keys on the slider beside it, or press a digit there to type.

The preview belongs to the layer selection and editing context where the gesture began. Escape
cancels an owned preview. **Finish Opacity** and **Cancel Opacity** let you settle an outstanding
gesture from the panel. If another edit changes that context, the panel preserves current work
and offers **Keep Current State**; it does not invent an Undo step for the interrupted gesture.
Undo settles an exact active opacity preview before traversing History. Unresolved recovery keeps
the History cursor in place, and Redo waits until the draft is settled. Save and document changes
may also require this recovery first.

While a preview is outstanding, Tab from its slider reaches the recovery controls before layer
lock and clipping controls. Home or End also applies 0% or 100% to all selected targets when the
active layer already has that value and the selection is Mixed.

- **Digit keys 1–9 set 10%–90%, and 0 sets 100%** on the current layer selection. This matches the
  Photoshop and GIMP shortcut.
- With several layers selected the readout shows **Mixed** until you edit it; the edit then applies
  one value to every selected layer, including selected layers inside groups and clipped layers,
  in a single history step.
- With no layer selected the field reads `--` and the control is disabled with the tooltip "Select a
  layer to edit opacity".

## Blend modes

The blend-mode menu is at the top left of the panel. It is grouped, and the groups are:

**Normal** · **Darken** · **Lighten** · **Contrast** · **Inversion** · **Component** · **LCh** ·
**Group**, followed by the legacy family as **Legacy Normal**, **Legacy Darken**, **Legacy
Lighten**, **Legacy Contrast**, **Legacy Inversion**, and **Legacy Component**.

There are 40 default modes and 21 legacy modes.

| Group | Modes |
| --- | --- |
| Normal | Normal, Dissolve, Color Erase, Erase, Merge, Split, Anti-erase |
| Darken | Multiply, Burn, Linear Burn, Darken, Luma Darken |
| Lighten | Screen, Dodge, Addition, Lighten, Luma Lighten |
| Contrast | Overlay, Soft Light, Hard Light, Vivid Light, Linear Light, Pin Light, Hard Mix |
| Inversion | Difference, Exclusion, Subtract, Grain Extract, Grain Merge, Divide |
| Component | Hue, Saturation, Color, Luminosity / Value, Luminance |
| LCh | LCh Hue, LCh Chroma, LCh Color, LCh Lightness |
| Group | Pass-through (offered only for group layers) |

**Erase, Merge, Split, and Anti-erase are structural modes**: they act on alpha rather than color,
and the compositor intercepts them before any blend-space mixing. **Color Erase** is GIMP's
subtractive color-removal mode and likewise bypasses the ordinary mixing path. None of these four
has a legacy twin.

### Default versus Legacy

The difference is the space the math runs in, not the formula. Default modes blend in linear light
(or in perceptual sRGB, or in CIE Lab for the LCh group) as GIMP 2.10+ specifies; every Legacy mode
is forced into perceptual sRGB for both blending and compositing, with the old clamping. One
deliberate exception is preserved for file fidelity: **Legacy Overlay reproduces GIMP's legacy
Overlay-equals-Soft-Light bug.** The legacy set has no LCh, Luminance, Linear Burn, Vivid/Linear/Pin
Light, Hard Mix, Exclusion, or Luma Darken/Lighten equivalents, matching GIMP.

### Previewing a mode on the canvas

Open the blend-mode menu and hover a mode, or move through the list with **Arrow Up / Down**: the
canvas previews that mode on every selected layer, including ones hidden by filters or inside
closed groups. A selected group and a selected layer inside it each count once; unselected layers
inside a group are not added. The menu footer
names the mode being previewed while the trigger, the checkmark, the row metadata, history, save
state, and project data all continue to show the *applied* mode.

- **Enter**, **Space**, or a click applies it as one undoable **Change blend mode** command.
- **Escape** or dismissing the menu restores the applied result without creating history or marking
  the document dirty.

Applying a mode to several layers is one undoable step. An unchanged choice creates no History
entry. If the selection or document changes, you leave the panel, or another preview takes over,
the menu closes; open it again. Finish any other edit or preview before opening it. If the change
cannot be confirmed, check Layers and History before trying again. If any selected layer is an adjustment layer the
control is disabled with the tooltip "Remove adjustment layers from the selection before changing
blend mode", and **Pass-through** is offered only when every selected layer is a group. A selection
whose layers disagree shows **Mixed** in the trigger until you choose a mode.

The full Default and Legacy list stays bounded to the available viewport: scroll it, or move through
it with the keyboard, to reach every mode without the menu pushing the editor wider or taller than
the window.

Modes that blend only over visible pixels below (or remove pixels from layers below, such as Erase)
show a short note beneath the blend-mode control explaining that empty areas below show the
checkerboard and pointing to adding content below or choosing **Normal**, without changing blend
math.

## Layer masks

A layer mask is a grayscale channel that controls the layer's coverage without destroying pixels.
Any layer that does not already have one can get a mask — raster, group, adjustment, text, or vector.

### Adding a mask

The panel footer’s dashed-square button (and row context menu) and **Layer ▸ Masks** offer four choices:

- **Reveal All** (**Add Mask** in **Layer ▸ Masks**) — starts with a white mask.
- **Hide All** — starts with a black mask. **Alt/Option-click** the Add Mask button does this at once; with a selection
  it hides the selected area.
- **Reveal Selection** — reveals the current selection, including its soft edges.
- **Hide Selection** — hides the current selection, including its soft edges.

The selection choices explain “Make a selection first” when no selection exists. All four
explain “Active layer already has a mask” once one exists, and “Select a layer first” when
nothing is active. A row’s **Masks** context submenu offers the same choices.

Adding a mask switches the edit target to the mask automatically. A mask made from the selection also takes the
selection off the photo, so you can paint on both sides of the mask's edge. **Select ▸ Reselect** brings it back.

### Reusing mask coverage

With a masked layer active, choose **Reuse Mask Coverage** to copy this layer's mask shape to
another layer. Choose **Make Selection** to replace the document selection with the mask's shape. A
turned-off mask still supplies its shape. Closing the dialog before a mask is added leaves that selection in place.

Then search the layer paths, including hidden layers and ones in closed groups. Choosing a row
only picks the layer. **Add Mask** makes it the active and only selected layer and adds a mask from
the selection; you are then painting on that mask. Locked layers and layers that already have a
mask are unavailable. This adds two Undo steps: one for the selection, then one for the mask.

The mask is resized to fit the other layer, so its edges may look slightly different. If the editor
changes while the dialog is open or a result cannot be confirmed, check Layers and History before
trying again.

### Editing a mask

The mask thumbnail in the row is the edit target switch:

- **Click** it to paint on the mask. The status bar's target readout changes from **Pixels** to
  **Mask**, with the tooltip "Editing layer mask for <name>".
- **Click the layer thumbnail** to go back to painting the layer's pixels.
- **Shift-click** the mask thumbnail to enable or disable the mask. A disabled mask still exists and
  is still editable, but stops affecting the picture; the status target reads **Mask off** with the
  tooltip "Editing disabled layer mask for <name> · enable the mask to see it".

**Alt/Option-click** the mask thumbnail to inspect it alone in grayscale; repeat to return.
With the mask targeted, `\` toggles a color overlay over the hidden coverage: red, or the color you pick
in the notice above the photo. With
pixels targeted the same key retains the before-effects hold-to-peek behavior. Both mask views
are inspection only and write no History.

The **Mask Properties** button, under the layer list, names the current paint target explicitly and opens controls beside the dock, keeping the layer rows reachable. **Invert Mask**,
**Mask feather (px)** and **Mask density (%)** stay live and leave painted coverage intact.
**View** switches the canvas between the photo, the mask alone and the color overlay.
Commit a numeric field with Enter or by leaving it; Escape cancels an uncommitted number.
Each committed property change has one Undo step. Density 0% reveals everything and 100%
uses the full mask.

**Unlink Mask** lets the Move tool drag or nudge the targeted mask independently of the pixels.
Target the pixels to move them while the mask stays in place; **Link Mask** moves them together.
**Ctrl/Cmd-click** the mask thumbnail makes a selection; add Shift to add, Alt/Option to subtract,
or both to intersect. Each selection change is one Undo step. **Alt/Option-drag** a mask thumbnail
onto another layer to copy it in document coordinates, replacing an existing mask if present.
Undo restores the destination’s original mask and properties in one step. The **Copy Mask…**
controls offer the same action without dragging, with keyboard-accessible destination selection.

### The other rows of Layer ▸ Masks

- **Mask to Selection**, **Add Mask to Selection**, **Subtract Mask from Selection** and **Intersect Mask with Selection**
  do what Ctrl/Cmd-clicking the thumbnail does.
- **Copy Mask**, then **Paste Mask** on another layer; **Copy Mask to Layer…** does both in one step.
- **Feather Mask…** and **Mask Density…** ask for one figure and keep it live, as in **Mask Properties**.
- **Show Mask Alone** and **Show Mask Overlay** are the two mask views above.

### Disabling, applying, deleting

These rows appear once the layer has a mask; without one the menu lists the ways to add it.

- **Layer ▸ Masks ▸ Disable Layer Mask / Enable Layer Mask**, also in the row context menu.
- **Layer ▸ Masks ▸ Apply Layer Mask** makes the masked areas part of the layer’s transparency and removes
  the editable mask. It includes live inversion, feather, density and mask placement. It is available for raster layers only. A disabled mask’s stored coverage is
  still applied; enabled effects can look different when coverage becomes part of their source.
- **Layer ▸ Masks ▸ Delete Layer Mask** discards the editable mask and keeps the layer.

Both actions open one review naming the exact document and qualified layer, including when several
layers are selected. It shows mask state, effects/styles, clipping relationships and group scope.
These facts explain what may change; they are not a pixel preview or a promise of unchanged
appearance. For a pass-through group, removing an enabled mask removes one reason for isolation;
other settings may still require it.

**Cancel** is initially focused. Changing the reviewed document, mask, selection or editing context
expires the decision permanently. **Review Current Mask** starts a fresh review of the same eligible
target. After submission, review the canvas and History. An unconfirmed result asks for inspection
and never repeats the action automatically. **Inspect Layer** uses the existing visible target;
it does not clear your filter, expand groups or select a different layer to finish an old decision.

### Boundary

Masks start linked to their layer so they travel with the layer's transform. Use **Unlink Mask** in
**Layer ▸ Masks** (or **Mask Properties**) when you want the Move tool to drag or nudge the mask
independently of the pixels, and **Link Mask** to re-link them.

## Layer styles

Layer styles are the non-destructive "layer effects" family: shadows, glows, bevels, strokes, and
overlays. They live in the **Adjust** panel, in the **Layer Styles** disclosure, whose summary
shows a count such as `3 styles`.

**Layer Styles are offered for raster layers only.** The disclosure is not rendered for group or
adjustment layers.

For a group the panel says that it has no styles of its own and offers two ways on: **Style “…”** selects the
group's bottom visible layer, where a shadow or outline usually looks the same, and **Merge Group** makes one
layer of it that can carry a style.

The eight style types, with the categories and one-line descriptions shown in the picker:

| Style | Category | What it does |
| --- | --- | --- |
| Drop Shadow | Shadow | Cast depth behind the layer with distance, angle, blur, and opacity controls |
| Inner Shadow | Shadow | Shade the inside edge for inset depth and pressed-surface treatments |
| Outer Glow | Glow | Add a soft halo around transparent edges for light, neon, or bloom finishes |
| Inner Glow | Glow | Glow inward from the layer edge for glass, light leak, and rim treatments |
| Bevel & Emboss | Surface | Model raised or engraved edges with highlight, shadow, depth, and size |
| Stroke | Edge | Draw a configurable outline inside, centered on, or outside the layer edge |
| Color Overlay | Overlay | Tint the layer with a solid color while preserving the original alpha |
| Gradient Overlay | Overlay | Blend a two-color gradient across the layer with angle and opacity controls |

### Adding and editing

Press **Add** in the Layer Styles header. A popover opens with a search field ("Search layer
styles…") that matches label, category, description, and keywords such as `neon`, `keyline`, or
`duotone`. **Arrow Up / Down** move the highlight, **Enter** adds the highlighted style. When
nothing matches, an empty state offers to clear the search.

On an empty stack the section shows **No layer styles yet** — "Add a common finish, or use presets
for full style stacks." — with three one-click starters: **Drop Shadow**, **Stroke**, **Outer Glow**.

Each style in the stack is a card with its label, a live parameter summary (for example
`55% · 8 px distance · 8 px blur`), and six controls: **Move up**, **Move down**, **Reset … to
defaults** (disabled when already at defaults), **Hide/Show**, **Duplicate**, and **Delete**.
Cards can also be dragged by their grip handle to reorder. An eye button in the section header
hides or shows the whole stack at once.

Click a card's name to fold it to its summary or open its controls. A layer opens on its newest
style with the rest folded; a style you add opens and scrolls into view. Hide/Show and Delete stay on
folded cards; the other actions sit under the open card's controls.

An **Angle** row also has a dial: it points where the shadow falls, where a bevel's highlight sits, or
towards Color 2 of a gradient. Drag it to turn, hold **Shift** for 15° steps, and press **Escape** to
put the angle back.

**Copy** in the section header copies every style on the layer. Select another layer and **Paste**
appears there; it replaces that layer's styles as one undoable step.

From the Layers panel, right-click a layer and open **Layer Styles** to **Add Soft Shadow**, **Add
Stroke**, or **Hide Layer Styles**. Adding one opens its controls.

On a coarse pointer, the style controls use 44 px targets inside the Adjust panel. Every color, choice, slider, and numeric control names its style, so equivalent
parameters on different cards remain distinguishable.

Dragging any of these parameters is one undoable gesture, not one History entry per step: the drag
commits a single History entry named for the style and the parameter (for example *Drop Shadow
Opacity*) and Undo returns to the look you had before you started. Each number appears once: drag it or its name, or click it to
type. The name reads brighter while the value is off its default, and double-clicking the name resets
it. A typed value and a reset each commit their own separate entry; Escape during a drag restores
the starting value.

Parameter ranges, exactly as shipped:

- Shadows: Color, Opacity 0–1, Distance 0–100, Angle −180–180, Size 0–100.
- Glows: Color, Opacity 0–1, Size 0–100.
- Bevel & Emboss: Highlight, Shadow, Angle −180–180, Size 1–60, Depth 0–3, Opacity 0–1.
- Stroke: Color, Opacity 0–1, Width 1–50, Placement Outside / Center / Inside.
- Color Overlay: Color, Opacity 0–1.
- Gradient Overlay: Color 1, Color 2, Angle −180–180, Opacity 0–1.

### Style presets

Below the stack is a preset row with a search field ("Search style presets…"). The built-in presets
are **Soft Shadow**, **Hard Shadow**, **Outline**, **Neon Glow**, **Sticker**, **Glow Pop**,
**Embossed**, **Chrome**, **Gold Foil**, **Beveled Button**, and **Frosted Glass**. Each is a tile of letters wearing the style;
rest on one, with the pointer or the keyboard, to see it on the photo. Clicking one
applies its whole style stack in place of the styles an earlier preset added since you opened the app;
styles you added yourself stay.

**+ Save styles** opens *Save Layer Styles Preset* with a captured whole stack. Review its ordered
parameters and enabled states, then Save. Changed source settings require **Refresh**. Save keeps its result visible; **Show in Presets** reveals the exact preset without applying it.
Refused or unconfirmed writes remain in the dialog, and **Retry Save** keeps the same pending save.
Custom presets appear beside the built-ins with a `×` to delete them. Deletion reports unavailable
or uncertain storage outcomes while leaving applied document settings intact.

To add one preset to every selected layer, use **Style Selected Layers…** in Layers. Choose a
built-in or custom preset and check each layer, its group path, current styles and the styles to be
added. Layers hidden by filters or inside closed groups are included. Paging changes only the view.
A selected group or adjustment layer stops the whole set. Locked layers can still get styles;
pixels and positions do not change. Apply adds the preset's styles after each layer's existing ones
in one Undo step. Cancel and an empty preset make no change. If the layers or preset change, open
it again; if the result cannot be confirmed, check History before trying again.

## Blend If

**Adjust ▸ Blend If** hides parts of a layer by *tone* instead of by mask — Photoshop's Blending
Options control, in the panel rather than a modal. It is the fast way to drop a sky in, knock a
black background out of scanned line art, or keep a texture out of the highlights.

Two bands, each with four stops in 0–255 display values:

- **This Layer** tests the layer's own pixels. Raising its black stops hides the layer's shadows.
- **Underlying Layer** tests everything composited beneath. Raising its black stops keeps the layer
  off dark backdrops.

Each band has a **Black** row and a **White** row, and each row is a `from`/`to` pair. Leave the pair
equal for a hard cut. Drag the halves apart and the cut becomes a linear ramp between them, which is
what keeps an edge from looking stair-stepped — the same thing Alt-dragging a stop does in Photoshop,
except that both halves are always visible and both are reachable from the keyboard. The accent
bracket on the track marks the fully opaque span between the inner stops.

The **channel** menu chooses what is tested: Gray, or a single Red, Green, or Blue channel. Gray uses
Rec.709 luma on display values — exactly what the Histogram panel plots, so a stop tests the tone you
can already see there. Photoshop's own Gray weights differ slightly, so a saturated color can fall
on the other side of a stop there.

Blend If changes coverage, never color, so it composes with layer opacity, masks, and clipping
exactly as opacity does, and every blend mode honors it. Dragging a stop is one undo step for the
whole drag. **Reset** (beside **Edit ranges…**) returns both bands to fully open, which is identical to the layer
never having carried the property.

### Editing both Blend If bands together

With one unlocked image layer selected, choose **Edit ranges…**. Edit the channel
and all eight values; nothing changes until you apply. Blank or crossed values can stay while you type; **Apply Ranges** needs
whole numbers from 0–255, in order (Black start ≤ Black end ≤ White start ≤ White end). Equal values still make a hard cut.
The range strips show the ranges, not a preview of the photo.

Resetting a range or restoring the original values changes only what is in the dialog. **Apply Ranges** commits both bands
and the channel as one edit with one Undo step; if nothing changed, nothing is added.
Closing without applying leaves the layer unchanged. If the layer changes while the dialog is open,
close it and open it again from the Adjust panel. The quick tracks and their controls still work.

Boundaries worth knowing:

- Layer styles are **not** attenuated by Blend If — a drop shadow stays put when the layer's own
  pixels are cut.
- On a clipping-mask base, the This Layer band tests the flattened clipping run rather than the
  base's own pixels.
- A pass-through group that carries Blend If is isolated (see *Pass-through versus isolated* above).
- Blend If round-trips through PSD. Photoshop can store a gray band *and* a band per channel and
  multiplies them all; this editor carries one selector, so a file using more than one reports the
  extra bands as lossy on import rather than rendering only part of what the file asked for.
- A project that uses Blend If is written as `.gimpshop` format version 5, so keep a copy if you need
  to open it in an older build (see [Documents, tabs, and file formats](documents-and-files.md)).

## Smart Objects

**Layer ▸ Specialist Tools ▸ Smart Object ▸ Convert to Smart Object** (Pro menu; Search Commands in Essentials) protects a raster layer's pixels. Once marked,
Brush, Pencil, Eraser, Bucket Fill, Gradient, Clone, Healing Brush, Dodge / Burn, Sponge,
Blur / Sharpen, Smudge, and Liquify all refuse the layer and say why. **Rasterize Smart Object**
removes the marker when you do want to paint. Both are single undo steps, and neither touches a
pixel.

Everything non-destructive stays available and unchanged: transform, warp, adjustments and filters,
masks, layer styles, opacity, blend mode, and Blend If. The layer's **mask** is still paintable — only
the layer's own pixels are protected.

This is deliberately narrower than Photoshop's Smart Objects, and the reason is worth knowing: the
things most people convert a layer *for* are already true of every layer here. Scaling, rotating, and
warping never resample the stored pixels, and adjustments are already live, editable nodes. So a
Smart Object in this editor is the **contract** — a promise that the placed pixels stay the placed
pixels — rather than a wrapper you need in order to work non-destructively.

**Edit Contents** opens the Smart Object's pixels as their own document tab, where you get the whole
editor — layers, adjustments, every tool. **Commit Contents** flattens that tab back into the Smart
Object and closes it, as a single undo step on the parent document. The contents must still be the
same size when you commit; resize them back first if you changed the canvas.

Two limits worth knowing. The contents are the layer's own pixels, so the layers you add while
editing are flattened on commit rather than kept — reopening Edit Contents gives you the committed
result, not the stack you built. And a PSD's smart objects import with the marker set and
Photoshop's rendered preview as their pixels; their embedded source is stored as a PSB, which this
editor does not read. See [ADR 0045](../adr/0045-smart-objects.md).

To swap the pixels behind an already positioned and masked layer without losing its geometry, mask,
styles, or stack position, use **File ▸ Replace Contents…**, described under
[Documents, tabs, and file formats](documents-and-files.md#replace-contents). To view or paint a
single color channel, see the Channels panel in
[Color management](color-management.md#the-channels-panel-pro).

## Put a layer behind something in the photo

**Put Behind…** lets a person, a product or a tree in the photo stand in front of a layer above it, such as words
behind a person's head.

1. Place the words, picture or shape over the photo and select its layer.
2. Choose **Layer ▸ Put Behind…**, or the same row when you right-click the layer or the photo.
3. Press what should stand in front. **Esc** stops.
4. To let a second thing stand in front too, choose **Put Behind…** again and press it.

The layer goes into a group named *Behind: …*, whose mask holds back what stands in front. Move, resize or edit the
layer inside the group and it stays behind. Each use is one Undo step, and the thing is found on this device.

- Press the middle of a thing that stands out. On a bare wall it says *Nothing stands out there* and changes nothing.
- Where nothing is found, it offers the object finder, a one-time download that runs on this device. **Not Now** goes on
  without it, by the colors around your next press. Once the finder is here, Put Behind uses it by itself.
- The mask stays where the thing was. If you move the photo itself, undo and put the layer behind again.
- It is dimmed for an adjustment, a locked, hidden or clipped layer, and when nothing lies below the layer.
- A wrong edge is mended like any mask: select the group and paint on its mask (see [Editing a mask](#editing-a-mask)).

## Merging, stamping, and photographic merges

**Merge Down** (**Cmd/Ctrl+E**, **Layer ▸ Merge ▸ Merge Down**, or **Merge Down** in a row's context menu)
rasterizes the visible composite of the active layer and the same-level layer below it into a new
layer named `<lower layer name> merged` (a lower layer already named that way keeps its name). It asks first, and the confirmation states exactly what is
being baked, for example: "Merge "Type" down into "Sky"? The current visible composite of the two
layers will be rasterized into "Sky merged". This bakes 1 mask and 2 live effects into pixels. This
can be undone from History."

Merge Down refuses, with a named reason, when:

- the active layer is a group — "Group layers cannot merge down directly";
- there is nothing at the same level beneath it — "No same-level layer below";
- the layer beneath is a group — "Layer below is a group".

**Merge Layers** (**Layer ▸ Merge ▸ Merge Layers**, or **Merge 3 Selected Layers** in a row's context menu) turns
the selected layers into one, at the top one's place. With one group selected it reads **Merge Group**.
**Cmd/Ctrl+E** does this whenever several layers or a group are selected. A single base with layers
clipped to it, or a group, keeps its blend mode, opacity and Blend If on the merged layer. Hidden
layers in the set are left out, and the message says so; it also says when the photo looks different,
which happens when a blend mode or adjustment had been reaching layers that were not merged.

**Merge Visible** (**Layer ▸ Merge ▸ Merge Visible**, or the context menu) turns everything showing into one layer
without changing how the photo looks, and keeps hidden layers where they are. Photoshop's
**Shift+Cmd/Ctrl+E** is **Export Image** here, so Merge Visible has no key.

Neither asks first. Each is one History step. Both refuse a locked layer by name.

**Stamp Visible** (**Layer ▸ Merge ▸ Stamp Visible**, **Alt+Shift+Cmd/Ctrl+E**, or **Stamp Visible** in the context menu) creates a new
raster layer from the current visible composite while leaving every source layer, live effect, mask,
style, and hidden layer intact. It is disabled with "Show at least one layer first" when nothing is
visible.

**Stamp Selected Layers** (**Layer ▸ Merge ▸ Stamp Selected Layers**, **Alt+Cmd/Ctrl+E**) does the same for the
selected layers alone: they stay, locked ones too, and one new layer above them shows what they show together. Use it to
retouch or export a few layers as one. Hidden layers are left out.

**Photographic merges** combine 2–8 visible raster inputs. The existing immediate menu paths are:

- **Layer ▸ Selected Layers ▸ Merge Selected as HDR (Exposure Fusion)** combines an exposure
  bracket into one well-exposed frame.
- **Layer ▸ Selected Layers ▸ Focus Stack Selected Layers** combines a focus bracket into one frame
  sharp throughout.

These menu paths keep their existing eligibility filtering. To combine the selected photos into
one new layer after checking each one, use **Photographic Merge…** in the Layers panel. Every
selected layer is listed, including ones hidden by filters or inside closed groups, with its group
path, whether it is **Ready to merge**, and its order from bottom to top. All of them must be ready: 2–8 visible
raster layers. A hidden or unsupported layer, or one whose group cannot be read, stops the merge
rather than merging only some of them.

Choose **Exposure Fusion** or **Focus Stack**, then check **Result** for the new layer's name,
the layer it goes above, its group (**Placed in**, shown only inside a group) and its size. If a layer cannot be merged,
**Fix first** lists it and why instead. The **Image memory** estimates show the existing
limits; they are not measured peak usage, and the graphics card, browser and History use more.
**Merge** runs one merge. Source layers stay where they are, the new layer is inserted
directly above the topmost source, and only the new layer is selected. You
can undo it; Undo removes the new layer and restores the selection.

Each input is rendered **alone in document space**, including its transform, enabled mask, opacity,
blend mode, enabled styles and effects. Other layers, groups and clipping are left out, so the result can look different from the canvas. A raster inside a hidden group can therefore still be used as an input. This is not the current whole-stack appearance. Inputs and output use **8-bit sRGB**; Exposure
Fusion is not a radiance HDR or float-output workflow. Both algorithms assume aligned frames and
do not align, scale-correct or remove motion ghosts.

Refused, out-of-date and unconfirmed outcomes stay visible. If the layers change while it is open, it says *The layers changed while this was open. Review the current selection again.* and offers **Review Current Selection**, which opens a fresh review. If the merge cannot be confirmed, check Layers and
History before trying again; nothing is retried or undone automatically. After a merge the only button is **Done**. Closing cancels the merge
unless the calculation has already started. The dialog loads on first use, separately from the
existing photographic code; if it cannot load, nothing changes.

## Visibility, locking, and color labels

- **Eye icon** toggles visibility. **Option-click** (Alt-click) it to *solo* the layer — the same as
  **Show only this layer**. Solo shows any clipping base needed by the selected layer or its parent groups.
  **Show all layers** restores everything.
- Press a row's eye or lock and drag along the column to change several rows.
- **Lock** is the padlock button on the **Layer tools** row, **Layer ▸ Visibility, Lock & Label ▸ Lock Layer** / **Unlock Layer**, or
  **Lock** / **Unlock** in the context menu. A locked layer cannot be painted, transformed, cropped,
  fitted, flipped, rotated, or reset. A tool or key that would change it says what is locked, with an **Unlock**
  button; for a layer in a locked group the button is **Unlock Group**. Menu commands are dimmed and say why.
- **Lock Transparent Pixels** (`/`, the button beside the padlock, or **Layer ▸ Visibility, Lock & Label**) lets you
  recolor what is on a pixel layer without painting past its edge. Brush, Pencil, Clone and the fills change color
  and leave clear areas clear; the Eraser paints the background color instead. Gradient, Healing Brush, Blur / Sharpen,
  Smudge and Liquify refuse such a layer and offer **Unlock**; **Crop Layer** is dimmed. `/` again, or a click on the row's checkered padlock, unlocks it. Text, shapes and Smart Objects have no such lock.
- Both visibility and lock are set-aware: with several rows selected the row controls are named
  *Hide 3 selected layers* / *Lock 3 selected layers*, the context menu reads **Hide 3 Selected
  Layers** / **Lock 3 Selected Layers**. Locking the set is one history step.
- **Color labels** are set from **Layer ▸ Visibility, Lock & Label** or the **Labels** submenu of the row context
  menu (each with its color, and a ✓ on the current one; with several rows selected the submenu reads
  **Label 3 Selected Layers**). The eight values are
  None, Red, Orange, Yellow, Green, Blue, Purple, and Gray. Choosing a color label applies it to
  every selected layer, the same way Lock and Visibility do. If you right-click a layer that is not
  part of the current selection, only that layer is labeled.

Showing or hiding a layer or a group adds no History step, whichever way you do it: Undo and Redo leave
each eye as you set it, and the steps you can redo stay. Click the eye again to put a layer back. It is
still part of the document: it is saved, marks the photo as changed, and changes what merges and exports.
Undoing **Revert to Saved** brings the layers back shown or hidden as they were before it.

## Searching and filtering the stack

Below the blend mode and opacity controls is a **Search layers** field. The compact row beneath it combines stack
counts with **Filters**, which opens the color-label swatches.

With fewer than eight layers and no active search or filter, the search field, the counts-and-Filters
row and **Select Matches** / **Add Matches** wait behind one **Find Layers** control. Choosing it shows
them and moves focus to the search field, as does **Cmd/Ctrl+F** while Layers has focus; they stay until you
choose **Close Find** (the same button), which clears any active search or filter and returns focus to **Find
Layers**. At eight or more layers, or while a search or filter is active, they always show.

**Search** matches far more than names. The indexed text for each layer includes:

- the layer name and its type words (`raster pixel image paint layer`, `group folder stack
  container`, `adjustment adjustment layer live filter`, `text type typography font`,
  `vector shape path bezier`);
- state words: `visible`/`shown` or `hidden`/`invisible`; `locked`/`protected` or
  `unlocked`/`editable`; `collapsed`/`closed` or `expanded`/`open`; `unmasked`/`bare`;
- the blend mode, both hyphenated and spaced (`soft-light` and `soft light`);
- mask state (`mask enabled`, `mask disabled`, `mask off`);
- clipping state (`clipped`, `clipping mask`, `clipping base`, `unclipped`, `independent`);
- adjustment scope words (`adjustment scope parent group`, `adjustment scope clipping base`);
- group compositing words (`pass through`, `passthrough`, `isolated`, `backdrop`, `default`);
- a group's direct layer count (`4 layers` or `4 children`);
- effect and style types and counts (`2 fx`, `effects off`, `3 styles`, `styles off`);
- the color label name;
- text-layer content, font family, alignment, and `bold` / `italic`.

Matching is token-prefix based: every word you type must prefix-match some token, so `iso` finds
`isolated` and `mask dis` finds a layer with a disabled mask. Matching rows are tinted and their
names drawn in the accent color; ancestors and descendants of a match are shown as context. The
count chip beside the field reads `4/17`, and its tooltip distinguishes matches from context rows:
"Showing 9 layers with context for 4 layers matching out of 17 layers total."

Open **Filters** to combine an exact **Type**, **Visibility**, **Lock** and **Mask** with search and
color label. All chosen criteria must match. Type and state choices read layer properties rather
than words in names: a raster layer named “Text” does not match the Text type. Eye On/Off is each
layer's own eye; a hidden group still hides an Eye On layer inside it. Enabled/Disabled Mask needs
a real mask, so a clipping relationship alone does not match Has Mask.

The first label swatch is **All labels**; the dashed swatch is “unlabeled layers”. Each tooltip
includes its count. The **X** beside Filters clears every criterion and remains available when the
disclosure is collapsed. Clearing only the search field preserves the other choices. The disclosure
reports active criteria; the clear action is unavailable when none are active.

When nothing matches, the list shows **No matching layers** and a **Clear filters** button.
Search and label filters alone name those values in the explanation. If a type or state filter is
active, the explanation refers to the combined criteria in general.

While any filter is active, groups are force-expanded and drag-reordering is disabled. Clearing
filters restores each group's stored expansion state and returns keyboard focus to **Filters**
(or to **Find layers** while the find tools are hidden). If an eye or Shift-click mask action removes
the focused row from the filtered list, focus moves to the next surviving row, then the previous row,
or **Filters** (**Find layers**) if neither remains. This handoff
keeps layer selection unchanged and yields when you move focus or start another action.

### Collecting search matches

With any layer filter active, **Select matches** replaces the selection with exact matches;
**Add matches** adds them to the existing selection. Contextual ancestors and descendants are
included only if they match too. An empty match set leaves the selection alone.

**Review selected layers** appears when more than one layer is selected; once open, it stays until
you collapse it. Collapsing it with one layer left selected removes the control and moves focus to **Find layers** (or **Filters**). It lists every selected layer with its numbered group path, whether
it is active and whether it sits outside the current filter. It says how many layers inside each
selected group come along, and lets you deselect individual layers while keeping at least one
selected. After Select Matches, Add Matches or a removal, edits go to layer pixels; changing the
active layer may clear the selected effect and Solo preview.

Clearing the filters keeps that selection and the groups' stored expansion state, so you can then
use the Move or Group controls. Reviewing or collecting never moves or groups layers.

### Aligning the complete selection

**Align Selected Layers…** lines up every selected layer, including ones hidden by filters or
inside closed groups. Choose **Canvas** or **Current Selection Bounds**, then an edge or center.
The list shows each layer's group path and its current and new position. Apply moves them all in
one Undo step; if nothing would move, nothing is added.

Alignment uses stored layer boxes and rounds both coordinates through the existing alignment
operation. It does not align a rotated silhouette or a perspective outline. Selection bounds are
their bounding rectangle, not a mask contour. A selected group or adjustment layer, a locked layer
or a layer in a locked group, or a layer whose position cannot be read stops the whole set; no
layer is skipped. If the document or selection changes, the dialog says *The selection changed. Close this and try again.* If the result cannot be
confirmed, check Layers and History before trying again.

### The stack status readout

Beside **Filters** is a compact icon-and-count readout for visible layers (`9/17`), hidden layers,
groups, and text layers. Focus or hover this readout for the full summary, including locked layers,
collapsed groups, and adjustment layers. The compact row leaves more room for the layer list.

## Copying stack information out

The **Copy** button beside the search field copies a plain-text layer stack summary for handoff
notes: document name, canvas size, total/visible/hidden/locked/group/collapsed-group/text/adjustment
counts, the active layer, and one line per row (group rows note whether they are expanded or
collapsed). When a search, label, type or state filter is active it copies
the filtered rows and marks the scope in the text, for example
`Stack scope: Filtered layers (6/17 rows)`.

The same is **Layer ▸ Specialist Tools ▸ Copy as Code ▸ Copy Layer Stack Summary** (Pro menu; Search Commands in Essentials), or Cmd+K searches such as
`layer stack handoff` or `copy layer hierarchy`.

The **Specialist Tools ▸ Copy as Code** submenu also copies the active layer's geometry as **Copy Layer Position CSS**,
**Copy Layer Position HTML**, or **Copy Layer Position HTML and CSS**, and — for text layers —
**Copy Text Content**, **Copy Text CSS**, **Copy Text HTML**, **Copy Text HTML and CSS**, and
**Copy Text SVG**. All are also in the row context menu under **Handoff**.

## The layer-row context menu

Right-clicking a row opens the largest single surface for layer work. Opening it also makes that row
the action target. Its top level is:

Rename · Duplicate · Copy Pixels · Merge Down (or Merge Layers / Merge Group) · Merge Visible · Stamp Visible · Delete — then Lock/Unlock · Hide/Show ·
Show only this layer · Show all layers — then **Create Clipping Mask** (or the **Adjustment Scope** submenu on an
adjustment layer), then the submenus **Transform**,
**Align & Snap**, **Selection**, **Text** (text layers only), **Vector** (vector layers only),
**Copy as Code**, **Groups**, **Labels**, and **Masks**.

Type-inapplicable entries are hidden rather than shown broken — a group row has no Transform or
Selection submenu — and entries that are merely unavailable right now stay visible with their reason
printed beside them in a small chip.

## Undo, history, and the provenance inspector

Every layer action described here, except folding a group and showing or hiding a layer, is a
single, named history command, and Undo/Redo restore the document, the active layer, and the layer selection together. Named commands you will see in History
include *Reorder layer*, *Lock layer*, *Change layer opacity*, *Change blend mode*,
*Add white mask*, *Add mask from selection*, *Disable layer mask* / *Enable layer mask*,
*Feather layer mask*, *Unlink layer mask* / *Link layer mask*, *Apply layer mask*,
*Delete layer mask*, *Group layer*, and *Ungroup layer*. Layer
style rows name the style: *Add Drop Shadow*, *Hide Drop Shadow*, *Delete Drop Shadow*.

Two related tools help when a stack does not look the way you expect:

- **History rows carry composite thumbnails.** Hovering a row — or focusing it from the keyboard —
  scrubs that past state onto the canvas without committing anything. Move away and the current
  state returns.
- **View ▸ Inspect Pixel Provenance**, then click one image pixel, explains every stage that
  produced it. The read-only dialog walks the stack layer by layer and lists each checkpoint by
  kind — source, adjustment, layer style, mask, opacity, and blend — with the layer name, the color
  after that stage, and how far it moved the result. No document change, history entry, or export is
  created. This is the fastest way to answer "which layer, mask, or blend mode actually did this?"
  The inspection is bounded to 64 checkpoints and reports how many stages were omitted if a very
  deep document exceeds that.

Canvas annotations (**View ▸ Add Annotation**) are review pins anchored to document coordinates.
They are not layers, do not appear in the stack, and are never image content: they do not appear in
exports, copied composites, flattened images, snapshots, or history thumbnails. Annotations do save in native `.gimpshop` projects.

## What can go wrong

**"Clear filters to reorder layers."** Drag is deliberately disabled while a search or label filter
is active, because the visible order is not the document order. Clear the filters with the **X**
button and drag again.

**The Clip button is grayed out.** The tooltip reads "Move this layer above a raster or group in the
same parent first". There is no eligible base below the layer *within the same parent*, or the only
layer below is an adjustment layer, which cannot anchor a clipping run.

**Merge Down is disabled.** The reason chip names which of the three cases applies: "Group layers
cannot merge down directly", "No same-level layer below", or "Layer below is a group".

**A pass-through group is not passing through.** The row metadata says `Isolated`. Hover it: the
tooltip names the modifier — enabled effects, an enabled mask, opacity below 100%, enabled layer
styles, or a group transform — and tells you to reset it. Removing the modifier restores
pass-through behavior.

**Painting does nothing.** Either the layer is locked (a padlock in its row, and **Unlock** in the notice),
or it is not a raster layer, or the edit target is the mask rather than the pixels. The status bar
shows the current target as **Pixels**, **Mask**, or **Mask off**; click the layer thumbnail in the
row to switch back to pixels.

**Mask edits have no visible effect.** The mask is disabled. The status target reads **Mask off**
and the tooltip says "enable the mask to see it". Shift-click the mask thumbnail, or use
**Layer ▸ Masks ▸ Enable Layer Mask**.

**Apply Layer Mask is unavailable.** It bakes mask into pixels and therefore needs pixels: for a group or
adjustment layer the reason reads "Select a raster layer with a mask first".

**The blend-mode menu is disabled with several layers selected.** "Remove adjustment layers from the
selection before changing blend mode" — adjustment layers use fixed Normal blending, so a mixed
batch is ineligible. Blend preview on the canvas is also unavailable for a multi-selection by
design.

**A new layer or mask is refused with a size message.** The session has a document-byte ceiling. The
message reads: "This change would take the photo to about … of memory, above the … in-session safety
limit, so nothing was changed. Merge or delete layers you no longer need, or work at a smaller size, then try again." If the cost could not be
estimated at all, the message is "The memory this change would retain could not be estimated safely,
so nothing was changed." Nothing is changed in either case.

**A file dropped on the layer list is rejected.** The toast names the file, says why it cannot be
opened, and says which kinds of file can.

**A Copy action fails.** Clipboard writes report the browser's own reason, or a fallback such as
"Could not copy layer stack summary." If the browser reports the document is not focused, the
message appends "Click inside the editor and try again."

**Deleting a group deletes its contents.** The confirmation says so explicitly — *Delete Layer
Group*, "Delete "Titles" and its 4 nested layers? This can be undone from History." — and a
multi-row delete says "Delete 3 selected layers and 5 nested layers? This can be undone from
History."

**Layers imported from PSD or OpenRaster do not match the original.** PSD/PSB and ORA are
interchange paths with documented compatibility warnings, not a promise that every native feature or
plug-in round-trips. See `docs/CAPABILITY_MATRIX.md`.

**A flattened snapshot is not an editable stack.** If an editable Library capture exceeds the
storage budget, the app offers **Save Flattened**. That saved version is one rendered layer:
original layers, masks, and effects are not independently editable in it.

## Keyboard reference

| Action | Shortcut |
| --- | --- |
| New Layer… | **Shift+Cmd/Ctrl+N** |
| Layer via Copy (duplicates the layer when nothing is selected) | **Cmd/Ctrl+J** |
| Layer via Cut (moves the selected pixels) | **Shift+Cmd/Ctrl+J** |
| Stamp Visible | **Alt+Shift+Cmd/Ctrl+E** |
| Group Selected Layers | **Cmd/Ctrl+G** |
| Ungroup Layer | **Shift+Cmd/Ctrl+G** |
| Move Layer Down / Up | **Cmd/Ctrl+[** / **Cmd/Ctrl+]** |
| Move Layer to Bottom / Top | **Shift+Cmd/Ctrl+[** / **Shift+Cmd/Ctrl+]** |
| Select layer below / above | **Alt+[** / **Alt+]** |
| Create or release clipping mask | **Cmd/Ctrl+Alt+G** |
| Clip a layer to the one below it, or release it | **Option/Alt-click** the line between their rows |
| Expand or collapse every group | **Option/Alt-click** a group's chevron |
| Show or hide several layers | Drag along their eye icons |
| Merge Down, or Merge Layers / Merge Group when several layers or a group are selected | **Cmd/Ctrl+E** |
| Set layer opacity (applies to the current selection; or active paint tool opacity when a paint/fill tool is active) | **1**–**9** (10%–90%), **0** (100%) |
| Rename the active layer | **F2** |
| Keep the name and rename the next / previous row | **Tab** / **Shift+Tab** |
| Move the active-layer highlight up / down the list (not a reorder) | **Arrow Up / Down** |
| Extend layer selection | **Shift + Arrow Up / Down** |
| Toggle focused row in the selection | **Cmd/Ctrl + Space** |
| Solo a layer | **Option/Alt-click** its eye icon |
| Enable/disable a mask | **Shift-click** its mask thumbnail |
| Inspect mask alone | **Alt/Option-click** its mask thumbnail |
| Toggle rubylith (mask targeted) | `\` |
| Mask or layer alpha to selection (without switching layer) | **Cmd/Ctrl-click** a mask or pixel thumbnail |
| Add / subtract / intersect mask or alpha selection | **Cmd/Ctrl+Shift / Cmd/Ctrl+Alt / Cmd/Ctrl+Shift+Alt-click** |
| Copy mask to another layer | **Alt/Option-drag** its mask thumbnail |
| Add an empty layer below the active one | **Cmd/Ctrl-click** the New Layer button |
| Duplicate a layer where you drop it | **Alt/Option-drag** its row |
| Search Commands | **Cmd/Ctrl+K** |

Useful command-palette searches: `new layer`, `group layer`, `ungroup`, `passthrough group`,
`isolated group mode`, `collapse all groups`, `stamp visible`, `merge down`, `add white layer mask`,
`add mask from selection`, `apply layer mask`, `copy layer stack summary`, `show only this layer`,
`focus stack`, and `hdr`.
