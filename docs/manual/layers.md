# Layers, groups, and masks

**Quick start:** select the layer you intend to change, confirm its visibility and mask, then use groups and effects to keep work editable until delivery.

This chapter covers the layer stack: what the layer types are, how to read a row in the Layers
panel, how selection works, and how opacity, blend modes, clipping, groups, masks, and layer styles
combine into the final image. It is the reference to keep open while you build a stack.

Everything here is available in both the **Essentials** and **Pro** workspaces. Layers is the
default tab of the Essentials **Focus Dock**, and a full dock panel in Pro. Nothing in this chapter
is Pro-only, hosted-only, or gated behind a developer flag. (The one gated surface named anywhere in
this chapter is Ask, and only as something annotations stay out of.)

[![Pro workspace showing the layered sample stack and selected text-layer Inspector](../screenshots/pro-workspace.jpg)](../screenshots/pro-workspace.jpg)

<sub>Seven-layer sample stack with an editable text layer selected · stack controls above, selected-layer details below · click for full resolution</sub>

## Where the layer stack lives

The **Layers** panel holds the whole stack. In Pro it is a dock panel titled **Layers**; in
Essentials it is one of four Focus Dock tabs (**Layers**, **Inspector**, **History**, **Color**) and
is the tab selected by default. Either way the panel is the same component with the same controls.

The dock tab carries a badge with the total layer count. Its tooltip reads, for example,
"12 layers in the document; 9 visible layers, 3 hidden layers". With no document open, or no
layers, the badge is not drawn; the tooltip and the tab's accessible name keep the full summary
(for example "No document open"). Every dock badge follows the same rule: it shows only a count above zero or a kind.

To reach the panel from the keyboard or the menus:

- **Window ▸ Open Layers Panel** in Essentials, where it is disabled with "Layers is already open in the
  Focus Dock" when Layers is the active tab. In Pro the same entry reads **Window ▸ Show Layers Panel** or
  **Hide Layers Panel**. (The "… in Pro Workspace" wording belongs to the Pro-only panels — Scopes,
  Navigator, and Project — never to Layers.)
- **Window ▸ Focus Layers Panel** selects Layers and moves keyboard focus to its Pro header or
  Essentials tab, including when Layers is already selected. On narrow screens it opens the drawer.
- Command palette (**Cmd/Ctrl+K**): search `layers panel`.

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
the copyable active-layer status, the Properties header and the status bar all read *Smart Object
layer* rather than *Raster layer*.

Text and vector layers are raster layers with an extra sidecar, which is why they accept raster
operations (transform, mask, style). **Rasterize text** and **Rasterize vector layer** keep the
rendered pixels and stop treating the layer as editable type or geometry; both remain undoable from
History.

Layer geometry is non-destructive: a raster layer keeps a canonical `sourceSize` (its true pixel
dimensions) separately from the displayed `size`, so scaling a layer on the canvas does not resample
its stored pixels. A four-corner perspective quad, when present, supersedes offset/rotation/size for
rendering; clearing it restores the previous affine transform.

## Reading a layer row

Each row is a five-cell grid:

1. **Eye** — visibility toggle. Its tooltip reads `Hide <name> (Option-click: show only this layer)`.
   A group that is hidden, or held at 0% opacity, stops every layer inside it reaching the canvas
   whatever those layers' own eyes say. Such a row is marked **Group off**, its eye is dimmed, and
   the tooltip names the group that is keeping it off screen.
2. **Thumbnail** — a thumbnail of the layer's own pixels, and the button that makes those pixels the
   edit target. Group rows show a folder icon; adjustment layers, which have no pixels of their own,
   show a placeholder icon. When it is the active target the border turns accent-coloured and the
   tooltip reads "Layer pixels selected: <name>". Thumbnails refresh when an edit commits, not
   during a live slider or scrub drag.
3. **Name** — click to select, double-click (or press **F2** with the name focused) to rename.
   A pencil button at the right end of the row starts the same rename; it appears when you hover
   the row or focus it from the keyboard, and it is drawn over the row rather than in it, so it
   spends no width on a name that needs it. On a touch device, where there is no hover, it stays
   visible. Under the name is a metadata line.
4. **Mask thumbnail** — present only when the layer has a mask. Click to edit the mask; **Shift-click**
   to enable or disable it. A disabled mask draws with a danger-coloured border at reduced opacity.
5. **Lock indicator** — a padlock glyph, shown only when the layer is locked.

Cells 4 and 5 take no width at all when they are empty, which is the usual case, so a layer with
neither a mask nor a lock gives that space to its name. A row that does carry a mask is genuinely
narrower — that is the cost of the mask being there, and it is why two rows in the same stack can
truncate differently.

A colour label, if set, paints a vertical bar down the left edge of the row. Indentation shows
nesting depth; a clipped layer is indented a further 8 px and shows a corner-arrow glyph whose
tooltip reads "Clipped to <base layer name>". Group rows add a chevron that collapses or expands
the group.

### The metadata line

The small grey line under the layer name summarises the state that matters when scanning a stack.
For a non-group layer it lists opacity percentage and blend-mode label only when they are not the
defaults, then any of: `Clipped`, `Mask` or `Mask off`, `N fx` or `fx off`, `N styles` or
`styles off`. It does not name the colour label: the stripe down the row's left edge already shows
it, and the row tooltip still spells it out. A layer with nothing unusual to report reads `Normal`.
Hover the line for the full detail, which always includes opacity and blend mode.
Adjustment layers are prefixed `Adjustment` and, when scoped, `Parent group` or `Clipping base`.

Group rows read `Group · N children`, then opacity if it is not 100%, then either the blend-mode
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
| **Arrow Up / Down** with a row focused | Moves *which* layer is active up or down the visible list — it does not reorder the stack |
| **Shift + Arrow Up / Down** | Extends or contracts the range from the anchor |
| **Cmd/Ctrl + Space** | Toggles the focused row in or out of the selection |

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
delete, duplicate, group, selected-layer naming, colour labels and drag/dialog reorder are **set-aware**; row rename, merge
down, ungroup, move up/down/top/bottom, clipping, masks, styles and transform act on **one layer**. The full
table:

| Layer command | Multi-selection behaviour |
| --- | --- |
| Delete Selected Layers (panel or the explicit plural command) | Set-aware; deletes the normalized roots and their group descendants in one confirmed history step |
| Duplicate Selected Layers (panel, **Cmd/Ctrl+J**, or the plural command) | Set-aware; duplicates each normalized root once at its own source anchor and maps the selection to the copies |
| Show/Hide Selected Layers | Set-aware; assigns the visibility the *initiating row* asked for to the whole normalized property set |
| Lock/Unlock Selected Layers | Set-aware; assigns the initiating row's requested lock state to the normalized property set |
| Group Selected Layers (panel, **Cmd/Ctrl+G**, or the plural command) | Set-aware; moves the normalized roots under one new group at the active root's parent and selects that group — noncontiguous or mixed-parent roots therefore move together deliberately |
| Layer-row drag/reorder | Set-aware; moves the normalized roots as one ordered block and keeps the exact selection |
| Move Selected Layers dialog | Set-aware; choose Above, Below or Inside Group without changing selection while browsing |
| Rename Selected Layers dialog | Names every explicitly selected member in one Undo step, including selected groups and children as separate targets |
| Colour label | Set-aware when the initiating row belongs to the selection; otherwise labels that row only |
| Opacity | Set-aware for direct edits and scrub/slider gestures; a mixed set reads **Mixed** until editing normalizes it, every preview covers the fixed target set, and the commit is one history step |
| Blend mode | Set-aware and all-or-nothing; an adjustment layer in the set makes it ineligible, and Pass-through requires only groups |
| Rename, Merge Down, Ungroup | Single-target; Rename keeps the exact set, Merge Down maps selected participants to the merged result, Ungroup reviews one group before removing its wrapper — both preserve unrelated selected layers and include the replacement active layer |
| Move Up/Down/Top/Bottom | Single-target; moves only the active layer |
| Clipping, adjustment scope, masks, effects/styles, text, rasterize, transform/crop/align/snap/flip/rotate, collapse/expand, layer handoff | Single-target; operates only on the active layer or the explicitly named row |
| Show Only This Layer | Single-target visibility isolation; Show All Layers stays document-wide |

**Rename Selected Layers…**, beside the selection inventory, lists the complete explicit selection
from top to bottom with ancestry and original names. Hidden, collapsed and locked members remain
available. Selecting a group includes its own name; children appear only when explicitly selected.
Edit each proposed name or use **Number from Base Name** to fill numbered drafts. **Rename Layers**
commits changed names in one Undo step. Duplicate names are allowed; edited names are trimmed and
blank names are refused. Unchanged names stay exact. Filters, collapse and selection remain in place.
If the document or selection changes during review, the drafts remain visible but cannot apply;
close and reopen the review against the current selection.

How a batch is normalized before it acts:

- Invalid or duplicate ids are removed in document order.
- Structural actions (delete, duplicate, group, reorder) treat a selected ancestor group as the
  owner of its selected descendants, so a subtree is never moved, duplicated, grouped, or deleted
  twice. They preserve only the explicitly selected members of a clipping run, as one ordered block,
  and never pull an unselected dependent into the action.
- Absolute property changes (visibility, lock, opacity, blend mode) apply once to every explicitly
  selected layer, including selected children and clipping dependents, so the active layer is always
  inside the write set.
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
**Group name** and **Layers in This Group** (the layer names), while structural identifiers
(`Layer ID`) and **Destination and Placement** stay under **Details**; any relevant clipping or
adjustment-scope changes appear before creation. Mixed-parent or separated roots may change
appearance when grouped. **Create Group** makes the named group in one History step and replaces
the form with a compact success message and **Close** button (refused or uncertain outcomes remain
available for review); **Cancel** leaves the stack as it was. Existing immediate grouping commands
and shortcuts remain available. If filters hide the structure, use **Clear Filters to Organize**
before reviewing it. A changed selection or document requires a fresh review.

- **Add raster layer** (plus icon) — adds an empty raster layer immediately.
- **Group Options** (folder-plus icon): **New Empty Group** or **Group Selection…**.
- **Add layer mask** (dashed-square icon) — opens a small menu, covered under *Layer masks* below.
- **Duplicate layer** (copy icon).
- **Delete layer** (trash icon) — always asks for confirmation.

From the **Layer** menu, with more options:

- **Layer ▸ New Layer…** (**Shift+Cmd/Ctrl+N**) opens a dialog with a **Name** field and a **Fill**
  choice of Transparent, White, Foreground, or Background. A summary line previews the result, for
  example `Automatic name · Raster layer · 1600 × 1000 px · Transparent pixels`.
- **Layer ▸ New Group…** opens a dialog with a **Name** field; the name is required. Its summary
  reads `… · Group layer · Empty stack container · Pass-through default · 1600 × 1000 px`.
- **Layer ▸ Add Text Layer…**
- **Layer ▸ New Adjustment Layer ▸ New Curves Adjustment Layer** or **New Levels Adjustment Layer**.
  Those two are the adjustment-layer kinds the menu creates.
- **Layer ▸ Duplicate Layer…** opens a naming dialog. It carries no shortcut: **Cmd/Ctrl+J** duplicates
  straight away with no dialog, and is set-aware. **Duplicate Selected Layers** duplicates a whole
  selection in one step and is disabled with the reason "Select multiple layers first" when only one
  row is selected.

The named dialog leads with its **Name** field, then names the **Source** path and says that the
copy is placed after the source and its clipping run, where clipping relationships may change. The
**Inspect Included Layers** disclosure holds the rest of the review: the active layer and its
descendants are copied, with their raster/mask counts. Other selected roots are excluded. If the source or selection changes, the
entered name stays available for reference, but **Review Current Layer** is required before a new
duplication decision. A refused or uncertain operation keeps its outcome available for inspection.
The structural result does not establish pixel equivalence; inspect the copy on canvas as well.

When the layer list is empty the panel shows **No layers yet** — "Add a raster layer or group to
start building the stack." — with **Add layer** and **Add group** buttons. With no document open it
shows **No document** — "Open or create a document to build a layer stack."

You can also drop a file straight onto the layer list. While an OS file drag is over it, the list
shows a dashed overlay reading **Drop to place as a new layer** (or **Drop to open image** when no
document is open).

## Reordering and nesting

**Drag a row** to move it. A one-pixel accent line shows where it will land:

- Line at the top or bottom edge — the layer drops above or below that row, as a sibling.
- A thicker line across the middle of a **group** row — the layer drops *inside* that group. The
  drop only registers as "inside" when the pointer is more than 52 px from the row's left edge and
  within the middle band of the row height.

Dragging a selected row moves the whole normalized selection as one ordered block; dragging an
unselected row first makes it the only selection. A group can never be dropped into itself or into
one of its own descendants; unavailable destinations do not show an insertion indicator.

The drag belongs to the stack and selection where it began. Changing documents, editing the stack,
changing the selection or filters, or leaving the window retires it. Start a new drag from the
current stack. Text dragged from another application cannot reorder layers. After a drop, the
panel reports the native result; an uncertain result asks you to inspect Layers and History before
trying again. Moving the pointer over a destination alone never changes the document.

**Drag is disabled while a search, label, type or state filter is active.** Rows then show the title
"Clear filters to reorder layers". Clear the filters first.

The footer's right-hand button group starts with the **Move Layer** icon (below). Its arrow buttons
move the active layer only, and only within its own parent's list of siblings:

- **Move layer down** / **Move layer up**.
- The same actions are **Layer ▸ Move Layer Up**, **Move Layer Down**, and
  **Layer ▸ Move to Boundary ▸ Move Layer to Top / Move Layer to Bottom**. The two boundary moves
  are on that menu only; the footer carries the one-step moves.

For a keyboard route, choose the **Move Layer** icon (named **Move Selected Layers** when more than
one layer is selected) at the start of the footer's right-hand group. Search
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
Review the captured group path, destination, direct-child order and descendant count. The review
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
without touching visibility or compositing. They are disabled with an explicit reason when there
are no groups ("Add a group first") or when nothing would change ("All groups are already
collapsed").

### Pass-through versus isolated

A new group's blend mode is **Pass-through**. In pass-through mode the group is a purely
organisational container: its children blend against the layers *below the group*, exactly as they
would if the group were not there.

Set the group's blend mode to **Normal** — or any other mode — to make it render as its own isolated
stack, which is then composited into the document as a unit. Quick switches:

- **Layer ▸ Groups ▸ Set Group Pass-through** and **Set Group Normal**.
- **Set group Pass-through** and **Set group Normal** under **Groups** in a group row's context
  menu. They disable themselves when the group already uses that mode ("Group already uses
  Pass-through") and when the row is not a group ("Select a group layer first").
- Command palette: search `passthrough group` or `isolated group mode`.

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

To clip the active layer, use the **Clip** button on the **Layer Tools** row (a corner-arrow icon
labelled `Clip`, or `Unclip` when it is already clipped). Its tooltip is one of:

- "Clip <name> to the nearest raster or group below"
- "Release <name> from its clipping base"
- "Move this layer above a raster or group in the same parent first" — shown when there is nothing
  eligible below, and the button is disabled.

The same toggle is **Layer ▸ Clipping & Scope ▸ Create Clipping Mask / Release Clipping Mask**, and
**Clipping & Scope** in a row's context menu.

Rules worth knowing:

- An **adjustment layer cannot be a clipping base**, because it consumes an input rather than
  contributing its own alpha. The disabled reason reads "Needs a raster or group below".
- Clipping metadata is canonicalized after every layer-tree change. A clip flag with no valid base
  below it is dropped rather than left dangling.
- Structural actions preserve only the explicitly selected members of a clipping run as one ordered
  block; they never drag an unselected dependent along.
- If other layers are clipped to the layer you are deleting, the confirmation says so before you
  commit: the lowest one is released onto the backdrop and the rest re-anchor to it.

### Reviewing a clipping relationship change

Choose **Clipping Relationships…** to inspect the current base and members before changing a
relationship. The review shows affected layers in their native order, including hidden members.
Choosing a member here does not activate or select it in the document.

Review the proposed bases and adjustment scopes, then apply one Create/Release Clipping or scope
change. A middle member can become the base for later members even when their clip flags do not
change; the before-and-after review includes those dependencies. A confirmed change is one Undo
step. Use **Review Current Relationships** before another change.

The review requires a complete, unambiguous set of at most 64 members and refuses locked targets.
It does not promise unchanged appearance. Existing clipping controls keep their usual behavior.

## Adjustment layers and scope

An adjustment layer applies its non-destructive effect stack to what is beneath it. It always uses
**Normal** blending — the blend-mode control is disabled for it, with the tooltip "Adjustment layers
use Normal blending. Use layer or effect opacity to control intensity." Use layer opacity or the
individual effect parameters to control strength.

What an adjustment layer *reaches* is its **scope**. When an adjustment layer is active, the panel's
**Layer Tools** row replaces the Clip button with a scope menu offering:

| Option | Meaning |
| --- | --- |
| **Backdrop below** | Affects the composited backdrop below it (the default) |
| **Parent group only** | Affects only content inside its parent group; offered only when its parent is a group |
| **Clipping base** | Affects only the sibling clipping run anchored below it; offered only when a valid base exists |

The same three are **Layer ▸ Clipping & Scope ▸ Backdrop / Parent Group / Clipping Base**, and
appear as `Scope: Backdrop`, `Scope: Parent Group`, `Scope: Clipping Base` in the row context menu
with a ✓ on the current one. The unavailable ones carry a reason. In the row context menu it is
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
and double-click to reset to the default. It takes no keyboard focus of its own — the slider beside
it owns the keyboard and the accessible name, so the two do not read as one value announced twice.
Use the arrow keys on that slider.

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
  one value to every explicitly selected layer, including selected children and clipping
  dependents, in a single history step.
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

**Erase, Merge, Split, and Anti-erase are structural modes**: they act on alpha rather than colour,
and the compositor intercepts them before any blend-space mixing. **Color Erase** is GIMP's
subtractive colour-removal mode and likewise bypasses the ordinary mixing path. None of these four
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
canvas previews that mode on every explicitly selected property target. Hidden, filtered and
collapsed selected members remain part of the set. A selected group and its selected child are
separate targets; unselected descendants are not added. The menu footer
names the mode being previewed while the trigger, the checkmark, the row metadata, history, save
state, and project data all continue to show the *applied* mode.

- **Enter**, **Space**, or a click applies it as one undoable **Change blend mode** command.
- **Escape** or dismissing the menu restores the applied result without creating history or marking
  the document dirty.

Applying a mode to several layers is one native undoable command. An unchanged choice creates no
History entry. Changing the selection or document, leaving the panel, or another preview taking
over retires the open exploration; reopen it from the current state. If the native outcome cannot
be confirmed, inspect Layers and History before trying again. If any selected layer is an adjustment layer the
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

The panel footer’s dashed-square button and **Layer ▸ Masks** offer four choices:

- **Reveal All** — starts with a white mask.
- **Hide All** — starts with a black mask.
- **Reveal Selection** — reveals the current selection, including its soft edges.
- **Hide Selection** — hides the current selection, including its soft edges.

The selection choices explain “Make a selection first” when no selection exists. All four
explain “Active layer already has a mask” once one exists, and “Select a layer first” when
nothing is active. A row’s **Masks** context submenu offers the same choices.

Adding a mask switches the edit target to the mask automatically.

### Reusing mask coverage

With a masked layer active, choose **Reuse Mask Coverage**. Review the source and choose
**Make Selection** to replace the document selection with its stored mask coverage. A disabled
mask still supplies its stored coverage. Closing the review leaves that selection in place.

Then search the complete destination paths, including hidden layers and collapsed groups.
Choosing a row only prepares the destination. **Add Mask** activates it, makes it the sole selected
layer and creates a mask from the selection. Locked destinations and layers with an existing mask
are unavailable. Successful completion normally has two separate Undo steps: selection, then mask.

Coverage passes through the source, document and destination grids, so transformed layers can
resample it. This is not a promise of identical mask bytes or appearance. If the editing context
changes or a result cannot be confirmed, inspect the canvas and History before starting again.

### Editing a mask

The mask thumbnail in the row is the edit target switch:

- **Click** it to paint on the mask. The status bar's target readout changes from **Pixels** to
  **Mask**, with the tooltip "Editing layer mask for <name>".
- **Click the layer thumbnail** to go back to painting the layer's pixels.
- **Shift-click** the mask thumbnail to enable or disable the mask. A disabled mask still exists and
  is still editable, but stops affecting compositing; the status target reads **Mask off** with the
  tooltip "Editing disabled layer mask for <name> - enable the mask to affect compositing".

**Alt/Option-click** the mask thumbnail to inspect it alone in greyscale; repeat to return.
With the mask targeted, `\` toggles a red rubylith overlay over the hidden coverage. With
pixels targeted the same key retains the before-effects hold-to-peek behavior. Both mask views
are inspection only and write no History.

The **Mask Properties** button names the current paint target explicitly and opens controls beside the dock, keeping the layer rows reachable. **Invert Mask**,
**Mask feather (px)** and **Mask density (%)** stay live and leave painted coverage intact.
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

### Disabling, applying, deleting

- **Layer ▸ Masks ▸ Disable Layer Mask / Enable Layer Mask** (context menu: **Disable mask** /
  **Enable mask**).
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

Masks are stored as linked to their layer and there is **no unlink control in the interface**: a
mask always travels with its layer's transform. If you need a mask that moves independently, use a
separate layer.

## Layer styles

Layer styles are the non-destructive "layer effects" family: shadows, glows, bevels, strokes, and
overlays. They live in the **Inspector** panel, in the **Layer Styles** disclosure, whose summary
shows a count such as `3 styles`.

**Layer Styles are offered for raster layers only.** The disclosure is not rendered for group or
adjustment layers.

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
defaults** (disabled when already at defaults), **Enable/Disable**, **Duplicate**, and **Delete**.
Cards can also be dragged by their grip handle to reorder. An eye button in the section header
enables or disables the whole stack at once.

On a coarse pointer, the style controls use 44 px targets in a three-column layout inside the
Inspector dock. Every color, choice, slider, and numeric control names its style, so equivalent
parameters on different cards remain distinguishable.

Dragging any of these parameters is one undoable gesture, not one History entry per step: the drag
commits a single `Change layer style` command and Undo returns to the look you had before you
started. Typing a value into a style's numeric field, and double-clicking its scrubby readout to
reset it, each commit their own separate entry.

Parameter ranges, exactly as shipped:

- Shadows: Color, Opacity 0–1, Distance 0–100, Angle −180–180, Size 0–100.
- Glows: Color, Opacity 0–1, Size 0–100.
- Bevel & Emboss: Highlight, Shadow, Angle −180–180, Size 1–60, Depth 0–3, Opacity 0–1.
- Stroke: Color, Opacity 0–1, Width 1–50, Placement Outside / Center / Inside.
- Color Overlay: Color, Opacity 0–1.
- Gradient Overlay: Color 1, Color 2, Angle −180–180, Opacity 0–1.

### Style presets

Above the stack is a preset row with a search field ("Search style presets…"). The built-in presets
are **Soft Shadow**, **Hard Shadow**, **Outline**, **Neon Glow**, **Sticker**, **Glow Pop**,
**Embossed**, **Chrome**, **Gold Foil**, **Beveled Button**, and **Frosted Glass**. Clicking one
applies its whole style stack.

**+ Save styles** opens *Save Layer Styles Preset* with a captured whole stack. Review its ordered
parameters and enabled states, then Save. Changed source settings require **Refresh Capture**.
Save keeps its result visible; **Show Saved FX** reveals the exact preset without applying it.
Refused or unconfirmed writes remain in the dialog, and **Retry Save** keeps the same pending save.
Custom presets appear beside the built-ins with a `×` to delete them. Deletion reports unavailable
or uncertain storage outcomes while leaving applied document settings intact.

For a complete explicit selection, use **Style Selected Layers…** in Layers. Choose an existing
built-in or custom preset and review every member, its ancestry, current stack and appended styles.
Hidden, filtered and collapsed selected layers remain included. Pagination changes only the view.
Groups and adjustment layers refuse the whole application; layer locks follow the existing style
metadata policy and do not block it. Apply appends fresh style instances in one Undo step, preserving
each existing stack. Cancel and an empty preset make no change. A changed source or preset requires
a fresh review; uncertain application asks you to inspect History instead of automatically retrying.

## Blend If

**Inspector ▸ Blend If** hides parts of a layer by *tone* instead of by mask — Photoshop's Blending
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
can already see there. Photoshop's own Gray weights differ slightly, so a saturated colour can fall
on the other side of a stop there.

Blend If changes coverage, never colour, so it composes with layer opacity, masks, and clipping
exactly as opacity does, and every blend mode honours it. Dragging a stop is one undo step for the
whole drag. **Reset Blend If** returns both bands to fully open, which is identical to the layer
never having carried the property.

### Editing both Blend If bands together

For one unlocked, solely selected raster-family layer, choose **Edit Ranges…**. Edit the channel
and all eight endpoints as drafts. Blank or crossed values can remain while you type; **Apply Ranges** requires
whole values from 0–255 in the named endpoint order. Equal endpoints remain valid hard cuts.
The range strips describe tonal coverage, without previewing the photo.

Resetting a band or restoring the original values changes only the draft. **Apply Ranges** commits both bands
and the channel as one native edit with one Undo step; an unchanged setting adds no command.
Closing without applying leaves the layer unchanged. A changed document, target or preview context retires the review.
The quick tracks and their existing controls remain available.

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

**Layer ▸ Smart Object ▸ Convert to Smart Object** protects a raster layer's pixels. Once marked,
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
single colour channel, see the Channels panel in
[Colour management](color-management.md#the-channels-panel-pro).

## Merging, stamping, and photographic merges

**Merge Down** (**Cmd/Ctrl+E**, **Layer ▸ Merge Down**, or **Merge Down** in a row's context menu)
rasterizes the visible composite of the active layer and the same-level layer below it into a new
layer named `<lower layer name> merged`. It asks first, and the confirmation states exactly what is
being baked, for example: "Merge "Type" down into "Sky"? The current visible composite of the two
layers will be rasterized into "Sky merged". This bakes 1 mask and 2 live effects into pixels. This
can be undone from History."

Merge Down refuses, with a named reason, when:

- the active layer is a group — "Group layers cannot merge down directly";
- there is nothing at the same level beneath it — "No same-level layer below";
- the layer beneath is a group — "Layer below is a group".

**Stamp Visible** (**Layer ▸ Stamp Visible**, or **Stamp Visible** in the context menu) creates a new
raster layer from the current visible composite while leaving every source layer, live effect, mask,
style, and hidden layer intact. It is disabled with "Show at least one layer first" when nothing is
visible.

**Photographic merges** combine 2–8 visible raster inputs. The existing immediate menu paths are:

- **Layer ▸ Selected Layers ▸ Merge Selected as HDR (Exposure Fusion)** combines an exposure
  bracket into one well-exposed frame.
- **Layer ▸ Selected Layers ▸ Focus Stack Selected Layers** combines a focus bracket into one frame
  sharp throughout.

These menu paths keep their existing eligibility filtering. To review every selected member before
merging, use **Photographic Merge…** in the Layers panel. It includes members hidden by the list
filter or inside collapsed groups, with ancestry, eligibility and bottom-to-top native input order.
The entire reviewed selection must contain 2–8 visible raster layers. Hidden or unsupported members,
or ambiguous ancestry, block this reviewed merge instead of silently reducing it to a subset.

Choose **Exposure Fusion** or **Focus Stack**, then inspect **Result** for the generated name,
parent, placement and document-sized dimensions. The memory estimates show existing admission
limits; they are not measured peak usage. GPU textures, browser overhead and History add costs.
**Create Result** requests one native merge. Sources keep their positions, the result is inserted
directly above the topmost input in the reported parent, and only the result becomes selected.
One native History command supports Undo and Redo; Undo removes the result and restores selection.

Each input is rendered **alone in document space**, including its transform, enabled mask, opacity,
blend mode, enabled styles and effects. Other layers, parent-group compositing and clipping to a
lower layer are absent. A raster inside a hidden parent can therefore still be an eligible isolated
input. This is not the current whole-stack appearance. Inputs and output use **8-bit sRGB**; Exposure
Fusion is not a radiance HDR or float-output workflow. Both algorithms assume aligned frames and
do not align, scale-correct or remove motion ghosts.

Refusal, retirement and unconfirmed outcomes remain visible. **Review Current Selection** opens a
fresh review after source or context changes. If creation is unconfirmed, inspect Layers and History
before making another result; no automatic retry or compensating Undo occurs. Closing retires work
that has not started, but the pixel calculation cannot be interrupted once it starts. The review
loads on first use, separately from the existing photographic kernels; loading failure starts no
pixel work.

## Visibility, locking, and colour labels

- **Eye icon** toggles visibility. **Option-click** (Alt-click) it to *solo* the layer — the same as
  **Show only this layer**. Solo shows any clipping base needed by the selected layer or its parent groups.
  **Show all layers** restores everything.
- **Lock** is the padlock button on the **Layer Tools** row, **Layer ▸ Lock Layer / Unlock Layer**, or
  **Lock** / **Unlock** in the context menu. A locked layer cannot be painted, transformed, cropped,
  fitted, flipped, rotated, or reset; those commands report "Unlock the layer first". Tool hints say
  things like "Select an unlocked raster layer to paint."
- Both visibility and lock are set-aware: with several rows selected the row controls are named
  *Hide 3 selected layers* / *Lock 3 selected layers*, the context menu reads **Hide 3 Selected
  Layers** / **Lock 3 Selected Layers**, and the change is one history step.
- **Colour labels** are set from **Layer ▸ Labels** or the **Labels** submenu of the row context
  menu (`Label: Red`, `Label: Blue`, and so on, with a ✓ on the current one). The eight values are
  None, Red, Orange, Yellow, Green, Blue, Purple, and Gray. Choosing a colour label applies it to
  every selected layer, the same way Lock and Visibility do. If you right-click a layer that is not
  part of the current selection, only that layer is labelled.

Layer visibility is document state, not a view setting: showing or hiding a layer lands on the undo
stack and changes what exports.

## Searching and filtering the stack

Below the blend mode and opacity controls is a **Search layers** field. The compact row beneath it combines stack
counts with **Filters**, which opens the colour-label swatches.

With fewer than eight layers and no active search or filter, the search field, the counts-and-Filters
row and **Select Matches** / **Add Matches** wait behind one **Find Layers** control. Choosing it shows
them and moves focus to the search field; they stay until you choose **Hide Find Layers** (the chevron
beside the copy button), which clears any active search or filter and returns focus to **Find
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
- a group's direct child count (`4 children`);
- effect and style types and counts (`2 fx`, `effects off`, `3 styles`, `styles off`);
- the colour label name;
- text-layer content, font family, alignment, and `bold` / `italic`.

Matching is token-prefix based: every word you type must prefix-match some token, so `iso` finds
`isolated` and `mask dis` finds a layer with a disabled mask. Matching rows are tinted and their
names drawn in the accent colour; ancestors and descendants of a match are shown as context. The
count chip beside the field reads `4/17`, and its tooltip distinguishes matches from context rows:
"Showing 9 layers with context for 4 layers matching out of 17 layers total."

Open **Filters** to combine an exact **Type**, **Visibility**, **Lock** and **Mask** with search and
colour label. All chosen criteria must match. Type and state choices read layer properties rather
than words in names: a raster layer named “Text” does not match the Text type. Eye On/Off describes
the layer's own flag; a hidden parent can still hide an Eye On child. Enabled/Disabled Mask requires
a stored mask, so a clipping relationship alone does not match Has Mask.

The first label swatch is **All labels**; the dashed swatch is “unlabeled layers”. Each tooltip
includes its count. The **X** beside Filters clears every criterion and remains available when the
disclosure is collapsed. Clearing only the search field preserves the other choices. The disclosure
reports active criteria; the clear action is unavailable when none are active.

When nothing matches, the list shows **No matching layers** and a **Clear filters** button.
Search and label filters alone name those values in the explanation. If a type or state filter is
active, the explanation refers to the combined criteria in general.

While any filter is active, groups are force-expanded and drag-reordering is disabled. Clearing
filters restores each group's stored expansion state and returns keyboard focus to **Filters**
(or to **Find Layers** while the find tools are hidden). If an eye or Shift-click mask action removes
the focused row from the filtered list, focus moves to the next surviving row, then the previous row,
or **Filters** (**Find Layers**) if neither remains. This handoff
keeps layer selection unchanged and yields when you move focus or start another action.

### Collecting search matches

With any layer filter active, **Select Matches** replaces the selection with exact matches;
**Add Matches** adds them to the existing selection. Contextual ancestors and descendants are
included only if they match too. An empty match set leaves the selection alone.

**Review Selected Layers** appears when more than one layer is selected; once open, it stays until
you collapse it. Collapsing it with one layer left selected removes the control and moves focus to
**Find Layers** (or **Filters**). It lists every selected member with its numbered ancestry path, active
state and whether it sits outside the current filter. It explains the descendants covered by
selected groups and lets you remove individual members while keeping at least one selected.
Changing the active member targets layer pixels and may clear effect targeting or Solo preview.

**Clear Filters to Organize** preserves that selection and the groups' stored expansion state.
Then use the existing Move or Group controls. Reviewing or collecting never moves or groups layers.

### Aligning the complete selection

**Align Selected Layers…** reviews every explicitly selected member, including filtered-out layers
and members inside collapsed groups. Choose **Canvas** or **Current Selection Bounds**, then an
edge or center. The review shows each member's ancestry and current/proposed position. Apply changes
the complete eligible set in one Undo step; an unchanged proposal adds no command.

Alignment uses stored layer boxes and rounds both coordinates through the existing alignment
operation. It does not align a rotated silhouette or a perspective outline. Selection bounds are
their bounding rectangle, not a mask contour. Group and adjustment layers, locked members or
ancestors, and invalid geometry block the entire proposal; no member is silently skipped. The
review retires when its document, selection or editing context changes. An uncertain outcome asks
for inspection instead of offering a blind repeat.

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

The same is **Layer ▸ Handoff ▸ Copy Layer Stack Summary**, or Cmd+K searches such as
`layer stack handoff` or `copy layer hierarchy`.

The **Handoff** submenu also copies the active layer's geometry as **Copy Layer Position CSS**,
**Copy Layer Position HTML**, or **Copy Layer Position HTML and CSS**, and — for text layers —
**Copy Text Content**, **Copy Text CSS**, **Copy Text HTML**, **Copy Text HTML and CSS**, and
**Copy Text SVG**. All are also in the row context menu under **Handoff**.

## The layer-row context menu

Right-clicking a row opens the largest single surface for layer work. Opening it also makes that row
the action target. Its top level is:

Rename · Duplicate · Merge Down · Stamp Visible · Delete — then Lock/Unlock · Hide/Show ·
Show only this layer · Show all layers — then the submenus **Clipping & Scope**, **Transform**,
**Align & Snap**, **Selection**, **Text** (text layers only), **Vector** (vector layers only),
**Handoff**, **Groups**, **Labels**, and **Masks**.

Type-inapplicable entries are hidden rather than shown broken — a group row has no Transform or
Selection submenu — and entries that are merely unavailable right now stay visible with their reason
printed beside them in a small chip.

## Undo, history, and the provenance inspector

Every layer action described here is a single, named history command, and Undo/Redo restore the
document, the active layer, and the layer selection together. Named commands you will see in History
include *Reorder layer*, *Show layer*, *Lock layer*, *Change layer opacity*, *Change blend mode*,
*Add white mask*, *Add mask from selection*, *Toggle layer mask*, *Apply layer mask*,
*Delete layer mask*, *Group layer*, and *Ungroup layer*.

Two related tools help when a stack does not look the way you expect:

- **History rows carry composite thumbnails.** Hovering a row — or focusing it from the keyboard —
  scrubs that past state onto the canvas without committing anything. Move away and the current
  state returns.
- **View ▸ Inspect Pixel Provenance…**, then click one image pixel, explains every stage that
  produced it. The read-only dialog walks the stack layer by layer and lists each checkpoint by
  kind — source, adjustment, layer style, mask, opacity, and blend — with the layer name, the colour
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

**The Clip button is greyed out.** The tooltip reads "Move this layer above a raster or group in the
same parent first". There is no eligible base below the layer *within the same parent*, or the only
layer below is an adjustment layer, which cannot anchor a clipping run.

**Merge Down is disabled.** The reason chip names which of the three cases applies: "Group layers
cannot merge down directly", "No same-level layer below", or "Layer below is a group".

**A pass-through group is not passing through.** The row metadata says `Isolated`. Hover it: the
tooltip names the modifier — enabled effects, an enabled mask, opacity below 100%, enabled layer
styles, or a group transform — and tells you to reset it. Removing the modifier restores
pass-through behaviour.

**Painting does nothing.** Either the layer is locked ("Select an unlocked raster layer to paint"),
or it is not a raster layer, or the edit target is the mask rather than the pixels. The status bar
shows the current target as **Pixels**, **Mask**, or **Mask off**; click the layer thumbnail in the
row to switch back to pixels.

**Mask edits have no visible effect.** The mask is disabled. The status target reads **Mask off**
and the tooltip says "enable the mask to affect compositing". Shift-click the mask thumbnail, or use
**Layer ▸ Masks ▸ Enable Layer Mask**.

**Apply Mask is unavailable.** It bakes mask into pixels and therefore needs pixels: for a group or
adjustment layer the reason reads "Select a raster layer with a mask first".

**The blend-mode menu is disabled with several layers selected.** "Remove adjustment layers from the
selection before changing blend mode" — adjustment layers use fixed Normal blending, so a mixed
batch is ineligible. Blend preview on the canvas is also unavailable for a multi-selection by
design.

**A new layer or mask is refused with a size message.** The session has a document-byte ceiling. The
message reads: "This change would grow the document to about … , above the … in-session safety
limit. Reduce the target size, or remove layers, masks, or history first." If the cost could not be
estimated at all, the message is "The memory this change would retain could not be estimated safely,
so nothing was changed." Nothing is changed in either case.

**A file dropped on the layer list is rejected.** The toast reads "This file type is not supported.
Drop an image, .gimpshop, .ora, or .psd/.psb file."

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
storage budget, the app offers **Save Flattened Snapshot**. That snapshot is one rendered layer:
original layers, masks, and effects are not independently editable in it.

## Keyboard reference

| Action | Shortcut |
| --- | --- |
| New Layer… | **Shift+Cmd/Ctrl+N** |
| Duplicate layer or selection, with no dialog | **Cmd/Ctrl+J** |
| Group Selected Layers | **Cmd/Ctrl+G** |
| Merge Down | **Cmd/Ctrl+E** |
| Set layer opacity (applies to the current selection) | **1**–**9** (10%–90%), **0** (100%) |
| Rename, with the layer's name button focused | **F2** |
| Move the active-layer highlight up / down the list (not a reorder) | **Arrow Up / Down** |
| Extend layer selection | **Shift + Arrow Up / Down** |
| Toggle focused row in the selection | **Cmd/Ctrl + Space** |
| Solo a layer | **Option/Alt-click** its eye icon |
| Enable/disable a mask | **Shift-click** its mask thumbnail |
| Inspect mask alone | **Alt/Option-click** its mask thumbnail |
| Toggle rubylith (mask targeted) | `\` |
| Mask to selection | **Cmd/Ctrl-click** its mask thumbnail |
| Add / subtract / intersect mask selection | **Cmd/Ctrl+Shift / Cmd/Ctrl+Alt / Cmd/Ctrl+Shift+Alt-click** |
| Copy mask to another layer | **Alt/Option-drag** its mask thumbnail |
| Command palette | **Cmd/Ctrl+K** |

Useful command-palette searches: `new layer`, `group layer`, `ungroup`, `passthrough group`,
`isolated group mode`, `collapse all groups`, `stamp visible`, `merge down`, `add white layer mask`,
`add mask from selection`, `apply layer mask`, `copy layer stack summary`, `show only this layer`,
`focus stack`, and `hdr`.
