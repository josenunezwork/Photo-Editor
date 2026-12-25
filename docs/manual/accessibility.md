# Using GIMPshop Web with assistive technology

**Quick start:** use the generated shortcut reference (`?`), `Tab` / `Shift+Tab` to move through controls, and `Escape` to close or cancel the active surface. Inside a dialog, if a numeric field is holding an edit you have not committed yet, `Escape` puts that field back to its committed value and leaves the dialog open; press `Escape` again to close the dialog. Read the known gaps before planning a visually precise editing workflow.

Accessibility in this app is real in places and incomplete in others, and until now it was documented
nowhere in particular — a sentence about the skip link in one chapter, a note about live regions in
another. This chapter is the consolidated version: how far the keyboard actually reaches, what a
screen reader is actually told, what reduced motion actually changes, where focus goes, and — stated
plainly, with the app's own numbers — where all of that currently stops.

Every claim below was checked against the shipped source. Where a control's behavior could not be
verified from the code, it is not described. Where a known defect exists, it is named in
[Known gaps](#known-gaps) rather than smoothed over.

Nothing in this chapter needs a network connection. There is no accessibility feature that is
hosted-only, and none that requires a Pro subscription; the only workspace-dependent differences are
layout differences, called out where they arise.

---

## Three settings to check first

### Reduced motion

GIMPshop Web has no in-app motion switch. It reads your operating system's
**prefers-reduced-motion** setting, and the rule is global rather than per-component: every CSS
animation and transition in the entire app is collapsed to `0.01ms` and every animation is forced to
run exactly once. That covers the dialog open/close animations, the toast slide-ins, the tooltip
pop, the button hover transitions, the panel-collapse chevrons, and every spinner in the app — a
spinner still shows, it just does not rotate. Smooth scrolling is turned off at the same time.

Marching ants around a selection stop crawling when reduced motion is requested. The dashed outline still marks the selection boundary; the preference is re-read on the next frame.

### Theme

From Start or the editor, **Edit ▸ Preferences…** (**Cmd/Ctrl+,**) under **Appearance** (or
**View ▸ Appearance** directly) offers **Dark**, **Light**, and **System** (**System** is the
default). You can also find Preferences in **Search Commands** before opening
a document. **System** follows `prefers-color-scheme` live when the OS preference changes. The choice
is read by a small script (`public/theme.js`) before the page first paints, so there is no flash of the wrong
palette on boot, online or offline, and it also drives `color-scheme` (native form controls, scrollbars) and the installed-app/mobile browser
chrome color.

### Accent and action contrast

The accent is a neutral graphite ink, dark on the light theme and light on the dark one. It marks
selection, focus and other state, and clears **4.5:1** against the panels it sits on in both themes.
Primary actions use the same ink as a fill with the opposite ink for their labels; destructive
actions have their own red fill.

---

## Getting around with the keyboard

Most menu actions are searchable in Search Commands (`Cmd+K` / `Ctrl+K`), but only the published
subset has a keyboard chord: about 31 distinct menu commands carry one (the pinned menu map's 96
shortcut fields are those commands repeated across its four surface snapshots), compared with
roughly 330 palette commands per surface. If you cannot find a control, search the palette first; it is
built by walking the menu tree, so anything in a menu is in the palette. The complete published key
map lives in [Shortcuts and Search Commands](shortcuts-and-command-palette.md) and is not repeated
here. This section covers the parts that matter specifically for keyboard-only and screen-reader
operation.

### Skip links

The very first Tab stop in the app is a link reading **Skip to canvas**. It is visually hidden until
focused, then slides into the top-left corner. Activating it moves focus to the canvas workspace
region, past the menu bar, tool options bar, tool palette, and document tabs.

The canvas workspace carries `tabindex="-1"` specifically so the skip link can land on it, which
means focus genuinely arrives there rather than being ignored.

There are three of them. **Skip to canvas** is always first. **Skip to tools** and **Skip to
panels** appear beside it whenever the tool rail and the panel dock are actually on screen — they
are never offered for a landmark that is not there, so a skip link can never land on nothing. Each
target carries `tabindex="-1"`, which is what makes focus genuinely arrive rather than being
ignored.

While **Ask** is open, **Skip to Ask** follows **Skip to canvas** and puts the cursor in Ask's box. To go back,
press **Esc** in the empty box when nothing is waiting on the photo: focus returns to the canvas, which shows a
blue ring while it holds keyboard focus.

On the projects screen the first link reads **Skip to Projects**. While a project with photos is open,
**Skip to photos** follows it and moves focus to a photo in the grid (the last one you were on, if it is in
view), or to the project itself when a filter hides every photo.

### Landmarks

The editor shell is built from real landmark elements, so a screen reader's landmark rotor is a
usable way to move around it:

| Landmark | How it is named |
| --- | --- |
| Banner (top bar and menu bar) | unnamed `<header>` |
| Navigation — the menu bar's top-level menus | **Application menus** |
| Navigation — the document tab strip | **Open documents** |
| Complementary — the tool palette | **Editor tools** |
| Main — the canvas stage | unnamed `<main>` |
| Complementary — the Pro dock | **Pro workspace panel dock** |
| Complementary — the Essentials dock | unnamed `<aside>` |
| Content info — the status bar | **Editor status** |
| Tab list — open documents | **Open document tabs** |
| Region — the notification history panel | **Recent notifications** |

Ask and the editor retain their labeled controls and landmarks.

### The tool palette is one Tab stop

The tool palette is a `role="toolbar"` with a roving tab stop: **Tab** enters it once, landing on the
currently active tool, and **↑ / ↓** move between tools with **Home** and **End** jumping to the ends.
Moving with the arrows explores tools without changing the active tool or abandoning an unfinished
path. **Enter** or **Space** chooses the focused tool. **Escape** returns to the visible canvas
with the current tool unchanged. The Essentials **More tools** trigger opens a menu; Escape within
that menu first returns to its trigger. In Pro every stop is a tool; where
related tools share a button, **→** opens the others. Focused tools are revealed
within the rail without scrolling the page.

In Layers, Tab from an unfinished opacity slider reaches **Finish Opacity** and **Cancel Opacity**.
If the image or editing context changes during the gesture, **Keep Current State** preserves that
work before further History navigation. In Color, RGB and HSV fields retain unfinished text;
Enter settles valid input and Escape cancels only a preview that still belongs to that edit.

Each tool button announces itself as *"<Tool> tool, shortcut <key>"* — for example *Brush tool,
shortcut B* — and carries `aria-keyshortcuts` with both the Meta and Control forms of any primary
chord, so a screen reader announces the right modifier regardless of platform. With no document
open the buttons are marked `aria-disabled` and the name gains a reason:
*…. Open, paste, or create a document to start editing.*

The arrow keys are claimed by the toolbar while you are roving it, specifically so they cannot also
nudge the active layer behind you.

### The panel dock

**Pro workspace.** Each open panel's header is a real `<button>` that folds it, and **Option+Up** and
**Option+Down** on it move the panel, announcing its new place. Every panel in the dock also has a toggle
button in the row at the foot, pressed while the panel is open. The whole
36 px header row is the collapse control, not just the text inside it, so pointing anywhere on the
'Layers' or 'Adjust' strip hits the toggle. Two resize separators are keyboard-operable:

| Separator | Its accessible name | Keys |
| --- | --- | --- |
| Dock width | *Resize panel dock, N px wide* | ← → adjust by 16 px, Shift+← → by 48 px, Home 240 px, End 420 px |
| Pro group split | *Resize panel groups: N% Layers, History and Color; M% Adjust and tools* | ↑ ↓ adjust by 4%, Shift+↑ ↓ by 12%, Home and End to the limits |

Both are `role="separator"` with `aria-valuenow` / `aria-valuemin` / `aria-valuemax`, both reset to
their default on double-click, and both carry a keymap boundary so that the arrow keys they do *not*
handle cannot fall through to the canvas. That boundary matters: without it, pressing **↑** on the
dock width handle moved the active layer up by a pixel. That was a live defect and it is fixed.

A sticky panel header never covers a control you have just focused: the dock scrolls the control
clear of the header, and the font browser's family list does the same as you arrow between groups.

**Essentials workspace.** The Focus Dock is a Radix tab list named **Essentials panels**, described by
a screen-reader-only hint reading *Arrow keys switch panels*. One panel is shown at a time.

**Both workspaces.** The Window menu carries **Window ▸ Go to Panel ▸ Go to <panel> Panel** items
(and Search Commands also keeps **Focus <panel> Panel**). **Go to** moves keyboard focus to the
named panel's header in Pro or its selected tab in Essentials while preserving other open panels;
**Focus** in Search Commands expands the requested panel in Pro and collapses the other dock
panels. Both still work when that panel is already selected, and open the Adjust drawer on narrow screens
if it is closed. Ordinary **Window ▸ Panels** commands retain their existing reveal behavior. **Focus Automation Panel** reveals its current destination and keeps the normal menu focus return.

### Returning to the work you were inspecting

- Navigator’s **Remember View**, **Return to View** and **Forget View** are named buttons. A
  remembered destination describes zoom and document coordinates; continuous pan/zoom changes do
  not enter a live region. The memory lasts only for the current Navigator visit.
- The selected effect’s **Hide / Show** eye stays beside its parameters when search
  hides the row. Stored enabled state and temporary Solo visibility are described separately.
- History search includes named snapshots. **Show State in Timeline** reveals and focuses a retained
  state without changing the document; returning to it remains a separate activation.
- Project rename keeps submitted text while pending. An uncertain result offers **Check Project Name** before another write. Activity likewise retains Resume feedback when the row changes section,
  while newer navigation controls whether focus follows it.
- Layered Export shows one step per phase and keeps that step's button mounted (and disabled while
  it cannot act) through preparation and review. **Change Export
  Settings** releases the prepared file before restoring editable settings; Download is explicit.
  Current and reference reports have distinct region and warning-list labels. Comparison stacks
  on narrow screens, and reference feedback uses the existing polite status.
- Recovery's **Delete…** asks you to confirm the exact copies for the checked rows, or every
  offered row when none is checked. Cancel receives initial focus; leaving returns to the originating control when
  available, otherwise the list of copies. Canceling preserves the checked selection.

### The Layers panel is a treegrid

**Review selected layers** is a separate named member list, preserving the treegrid's keyboard
model; its control appears for a selection of more than one layer, and collapsing it when only one
layer is selected moves focus to **Find layers** (or **Filters**) rather than the page. In a short
stack, **Find layers** reveals search and filters and focuses the search field; **Close Find**
returns focus to it. The toolbar **Move Layer** icon keeps its accessible name. Exact-match collection distinguishes search matches from contextual rows. Ask's comparison
chooser dismisses on Escape from either its trigger or its choices. Plan review controls include
their step heading and target in their accessible description.

Open Recent keeps the initiating row mounted through pending/refused reopening. Shared dialogs
leave composition Escape with the active input. Selected-text formatting opens an immediate
review while first-use controls load; its settled text range stays explicit. Captured-color
comparison similarly keeps a stable Close control during loading. These source contracts still
require native keyboard, IME and assistive-technology acceptance in the next authorized closeout.

The layer stack is a `role="treegrid"` whose rows are `role="row"` with `aria-selected`. From a
focused row:

| Action | Key |
| --- | --- |
| Move to the previous or next layer (and make it active) | ↑ ↓ |
| Extend the multi-selection to the previous or next layer | Shift+↑ ↓ |
| Move focus without changing the selection | Cmd/Ctrl+↑ ↓ |
| Add or remove this layer from the multi-selection | Space (or Cmd/Ctrl+Space) |
| Open a closed group; otherwise enter the row's controls (eye, pixels, mask, lock, and Delete last) | → |
| Close an open group; otherwise go to the parent group | ← |
| Open this layer's menu (hide, lock, group, masks and more) | Shift+F10 |
| Rename this layer | Enter / F2 |
| Commit a rename | Enter |
| Cancel a rename | Esc |

From **Search layers**, **↓** goes to the first match and **Enter** also makes it the active layer. A row's
description says when the layer is hidden or locked, then what its gray line shows.

The list is one Tab stop, on the active layer's row. Among a row's controls, **←** and **→** move
along the row, **↑** and **↓** go to the same control on the next row, and **Esc** returns to the row.
None of these change which layer is active. After **Cmd/Ctrl+[** or **]** a screen reader hears where the
layer went, for example *Shadow moved to 2 of 5.*

Because `role="row"` is one of the roles the editor treats as a shortcut boundary, single-letter tool
shortcuts do not fire while you are navigating the stack.

### Numeric values are sliders

Slider-backed scrubbable controls use `role="slider"`, expose `aria-valuemin`, `aria-valuemax`,
`aria-valuenow` and an `aria-valuetext` carrying the formatted display value with its suffix, and are
named *"<label> value"*.

Where a scrubbable readout sits beside a slider for the **same** value — layer opacity, most tool
options and most effect parameters — the slider owns the keyboard and the accessible name, and the
readout is a pointer-only grip that assistive technology skips. The pair is one stop rather than two
carrying the same name. A readout with no slider beside it, such as the brush spacing and magic wand
fields, keeps the full slider identity itself. The keys below still apply; on a paired control they
reach the slider rather than the readout. Other numeric fields remain ordinary inputs.

| Action | Key |
| --- | --- |
| Decrease / increase by one step | ← ↓ / → ↑ |
| Decrease / increase by ten steps | Shift + the same |
| Jump to the minimum / maximum | Home / End |

Reaching a value's minimum or maximum from the keyboard is therefore always possible without dragging.
The double-click reset is pointer-only; there is no keyboard equivalent for it.

Curves point buttons use arrows for movement and Shift for a larger step. Held movement keys form
one gesture, with Escape cancellation. Coordinate fields preserve unfinished text and composition;
blank completion cancels the field's owned preview. A failed settlement keeps recovery available
before another point or channel is chosen. See [Curves](adjustments.md#the-curves-editor).

### Dialogs

Dialogs are Radix modals: focus is trapped inside while one is open, **Esc** closes it, and clicking
outside closes it — except where a dialog is deliberately non-dismissable, in which case both gestures
are refused rather than silently ignored. The close **×** is a 44×44 px button whose accessible name
names its dialog (for example *Close Pixel provenance dialog*). When a dialog places focus
on its × as it opens, the × tooltip stays hidden until your first key press or pointer movement in
the dialog, so it never covers the title; hovering the × or tabbing back to it shows the tooltip as
usual. A dialog opens with its
first meaningful field focused and its existing value selected, so the first thing you type replaces
it rather than being appended. Confirmations are the deliberate exception: Close Photo and the
other destructive confirmations open on **Cancel**.

Clear History identifies the reviewed document and timeline and opens on Cancel. A changed timeline
requires explicit renewed review. New Project retains its name and pending status while the write
finishes; an unconfirmed result remains available for inspection without submitting another creation.

The Open Documents finder can be reached through Search Commands. Its search field exposes the
inspected result, supports arrows and Enter, and preserves text-editing keys and composition.
Inventory updates preserve result identity; a disappearing result requires a deliberate new choice.

### Workflow review controls

- **Review Tabs to Close…** uses labeled checkboxes and a separate complete chosen set. Search and
  Unsaved only do not hide membership from that review. Inspecting a row is separate from **Close
  This Tab**; every native close has its own decision. Results remain readable after the last tab
  returns to Hub. Finish composition before choosing or closing; source/context retirement ends
  close admission while keeping earlier results available for dismissal.
- **Photographic Merge…** reviews all selected members, with named eligibility reasons and paged
  membership. **Merge**, **Close** and **Review Current Selection** are explicit controls;
  an unavailable or stale decision does not dispatch from a later loading completion.
- **Use Settings From…** labels source positions and presents **Current / Source / Result** values
  with individual Reuse checkboxes. Composition and an unfinished search own Escape before dialog
  dismissal. Oversized composed text remains intact, with shortening/text-Undo guidance. Overall
  effect opacity is distinct from a transferable parameter labeled Strength.
- **Saved Sources** groups three labeled filter controls. **Project Source Counts** is a disclosure;
  its metadata counts remain independent of the shown grid. Filter changes cancel a pending tile
  focus handoff and preserve hidden selections.
- Raster export keeps the primary button mounted when complete delivery changes it to **Export
  Again**, with **Done** alongside. Configuration moves to the visible filename field only
  while its originating control still owns focus. Detail loading never claims focus when it settles;
  historical-review close uses a guarded return to its connected opener.
- **Preview the return** keeps Close available while loading and preserves the Return control's focus
  seat after settlement with `aria-disabled`. Command paging does not replay History. **Show Current
  State** is a separate guarded focus action, and repeated reveal failures change the polite status
  announcement without moving focus.

- **Follow This Edit** radios stage a chronological range; **Check Selected Steps** starts checking.
  **Return to Checked Steps** and **Use Previous Note** remain separate controls. Restore cannot
  overwrite a new explanation. Composition guards protect checking, returning, restoring and
  adopting. A newer outside pointer, wheel or keyboard gesture retires pending check-focus intent,
  while the native check can still settle normally.

These describe source behavior for the workflow-reach changes. Real keyboard, IME, speech,
assistive-technology, narrow-layout and focus acceptance are separate qualification work.

**Escape and an uncommitted numeric draft.** A numeric field commits on blur or `Enter`; in the options row
and the panels `Enter` also hands the keyboard back to the photo. While it
is holding an uncommitted edit the first `Escape` belongs to the field: it reverts to the committed
value and leaves the dialog open, so a stray keypress cannot discard every other value you had set
up. The second `Escape`, with the draft gone, closes the dialog as before. A committed value is also
clamped into the field's own minimum and maximum, so a dialog can never describe a size it would then
refuse.

**Unavailable commands explain themselves.** An unavailable menu command carries a chip beside its
name giving the reason. The chip is truncated when the explanation is long, and hovering it now shows
the whole sentence; the complete sentence has always been on the item's accessible name.

**Closing a dialog gives focus back.** Whichever control opened a dialog receives focus again when it
closes — the menu item, the panel button, the layer row. If that control has gone while the dialog was
open (a layer you just deleted, a recent file you just removed), focus lands on the canvas workspace
instead. It never lands on the page body, which would restart the Tab walk from the first skip link.

Dialogs, menus, and open lists keep their own keys, so a bare letter typed in a dialog cannot switch
tools behind it. Outside those surfaces, editor shortcuts still work when focus returns to a closed
list button. In Layers, for example, Cmd+Z undoes a blend mode change and B switches to Brush.
Use Enter, Space, Up, or Down to open the list, then type to jump to an option.

### Moving pixels without a pointer

The canvas itself is not a keyboard drawing surface, but several editing gestures are keyboard-only
operable:

| Action | Key | Notes |
| --- | --- | --- |
| Nudge the active layer | ← → ↑ ↓ | Move tool only; 1 px, or 10 px with Shift |
| Nudge the selected pixels | ← → ↑ ↓ | Move tool with an area selected; 1 px, or 10 px with Shift |
| Nudge a guide | ← → ↑ ↓ | Focus the guide first, Move tool active; Shift for 10 px |
| Delete a focused guide | Delete | |
| Commit a Free Transform | Enter | |
| Close a polygon lasso | Enter | Needs at least three points |
| Move the Before/After divider | ← → | 1%, or 10% with Shift; Home and End send it to the ends |
| Set the active layer's opacity | 1–9, 0 | 10%–90%, and 0 for 100% |
| Preview and apply a look | arrow keys, then Enter | The looks are one Tab stop; Home and End go to the ends; Esc restores |
| Browse history states | Tab or arrows; ArrowDown from History Search enters results | Focus only browses; Enter or Space previews and jumps to the selected state |

The canvas publishes its own guide instructions to screen readers as hidden text: *When rulers and
guides are visible, drag from the top ruler for a horizontal guide or the left ruler for a vertical
guide. Use the Move tool to drag an existing guide, or double-click it to type a position. Focus a
guide to nudge it with arrow keys, hold Shift to move 10 pixels, or press Delete to remove it. Hold
Cmd or Ctrl while dragging a layer, or Alt while dragging a guide, to turn off snapping.*

That description is published only while a document is on the canvas. On the Project Hub, where
there is no ruler, no guide and no Move tool, the canvas workspace has no description, so a screen
reader hears the Hub's own content first.

A nudge on a locked layer names the lock and offers **Unlock**; on an adjustment layer it does nothing.

### Where the keyboard stops

Stated plainly, because guessing wastes time:

- **Painting is pointer-only.** Brush, Pencil, Eraser, Clone, Healing, Smudge, Blur/Sharpen,
  Dodge/Burn, Sponge, and Liquify have no keyboard stroke gesture. Their *options* are fully
  keyboard-adjustable; the stroke is not.
- **Freehand drawing and marquee drag gestures are pointer-only.** For a positioned rectangle or
  ellipse, use **Exact size…** (Exact Size Selection) in the Marquee options: its labeled numeric fields,
  combine mode, feather and explicit Apply are keyboard-reachable. Select All, Invert, Color Range,
  numeric feather/grow/shrink/border dialogs and saved selections provide other keyboard paths.
  Browser accessibility acceptance for the new shape review remains pending.
- **Crop and transform handles are pointer-only** as handles. Free Transform can be committed with
  Enter, and Canvas Size / Image Size are numeric dialogs.
- **There is no shortcut rebinding surface.** The published map is the whole map.
- **Double-click resets** (ScrubValue defaults, both dock separators, the Before/After divider
  recenter) have no keyboard equivalent.

---

## What a screen reader is told

### The canvas

Five hidden polite live regions sit on the canvas workspace and announce transient canvas state.
Each is a region that is always mounted and only its *text* changes — which is the shape assistive
technology reliably announces:

- a nudged guide's new position — the guide's full description stays on the guide's own accessible
  name, so reaching it reads the instructions once and moving it does not repeat them;
- entering and leaving the Before/After comparison, including *Showing Before. Release
  Backslash to return to After.* while you hold `\`;
- auditioning a look preset — *Previewing <preset>. <node>. Enter or Space applies. Esc restores.*;
- entering and leaving an effect solo preview;
- scrubbing history — *Previewing history step: <label>. Release or move focus away to restore the
  current canvas.*

### Switching tools

Switching tools with a shortcut is announced. The Tool Options bar names the active tool politely, so
pressing `B`, `E` or `V` tells you what you switched to without moving focus off the canvas.
Activating a tool button that already has focus announces the button first and the tool name a moment
later. Every tool in the rail is announced as a toggle in both states — 'not pressed' before you
select it, 'pressed' after — rather than changing from a plain button into a toggle at the moment you
activate it.

### Notifications

Toasts are split across two channels on purpose: errors go to an **assertive** `role="alert"` region
and everything else to a **polite** `role="status"` region, so a failure interrupts and a success
does not. The notification history panel is a region named **Recent notifications**; **Esc** closes
it and returns focus to the bell that opened it.

### Undo and Redo

Undoing or redoing a step says what it did: *Undid Brush stroke.*, *Redid Add layer.* The name is the
same one the History panel shows. Only a real undo or redo speaks — making a new edit after an undo, a
history trim for memory, and an agent reverting its own work are all silent — and the announcement
never moves focus off what you were doing.

### Panels and dialogs

The History panel announces its own notices politely. The Adjust panel announces look-preset
auditions and adjustment recovery outcomes. Its recovery status stays mounted through Finish,
Cancel and Keep Current State; preview value updates do not each produce an announcement. A
successful recovery action can return focus from its still-focused numeric editor or button to the
recovery summary. Focus moved elsewhere is preserved. Later gestures and document changes retire
earlier completion feedback. Turning a layer's visibility on or off is announced: the Layers panel states the result —
including how many selected layers changed, and whether a group above is still keeping the layer off
the canvas. Lazy panels announce their loading state (*Loading automation…*, *Loading projects…*). A wait shows nothing for its
first 0.3 seconds, then a placeholder in the shape of what is coming, and after eight seconds a sentence saying why. The
service-worker update banner announces that a new version is ready politely, with a
**Reload** button beside it. While an automation runs an isolated variant, a polite status says
*Working on your image. Editing is temporarily unavailable.*

### Color and contrast readouts

The Color panel carries a contrast readout for the current foreground/background pair. Its
accessible name is a full sentence — *Foreground #RRGGBB on background #RRGGBB contrast 4.6:1, AA* —
and the rating is one of **AAA** (≥ 7:1), **AA** (≥ 4.5:1), or **Low**, described in the tooltip as
*passes WCAG AAA for normal text*, *passes WCAG AA for normal text*, or *below AA contrast for normal
text*. Beside it are a button that sets the foreground to whichever of black or white is more
readable on the current background (*Set foreground to readable #000000 for background #RRGGBB*),
and a **More contrast actions** menu that copies the summary, copies it as CSS tokens, or saves the
pair to the palette.

Color panel Paste, Contrast Pair, Recent, Harmony, Tints & Shades and captured sample additions
open a named **Review Saved Palette** dialog with Cancel as its initial focus. A polite status reports when captured colors are ready and when the proposal needs
recalculation. The proposed palette and displaced colors have visible HEX values. Last pick and
saved picks offer separately reachable **Copy HEX** and **Save to Palette…** controls.

This is a tool for judging *your image's* colors. It says nothing about the app's own chrome.

### Focus rings, including high contrast

Focus is drawn with an inset ring plus an outer halo rather than a plain outline, so it survives an
ancestor's `overflow: hidden`. The ring uses the derived accent-hover color, which is contrast-floored
as described above. Destructive controls get a separate variant — a bright inset ring that stays
legible on the destructive-action fill, with a danger-tinted halo — because a blue ring on a red
button is both a color clash and low contrast. Fields and segmented controls have a dedicated,
high-visibility boundary role, separate from ordinary panel dividers.

Under **Windows High Contrast / forced colors**, CSS shadows are suppressed by the OS, so all three
focus treatments fall back to a `CanvasText` outline instead. This is handled explicitly rather than
left to chance.

---

## Ask with assistive technology

Open **Ask** from the top bar, **Window ▸ Ask…**, or Search Commands. Ask labels its controls and reports status as the request progresses. A draft does not change the document; choose **Keep** to apply it and use **Undo** to reverse the kept change. See [Ask](ask.md) for available controls and decisions.

## Current local workflow additions

The current local improvement round adds named controls for vector anchor coordinates, layer criteria and alignment,
effect color and Channel Mixer editing, export formats and report references, collection and
import-result review, recovery batch stopping and exact deletion, run earliest-start review,
checkpoint lifecycle and saved Ask questions/draft recovery. They use the existing form, dialog
and focus patterns. Their keyboard,
focus, composition, screen-reader and layout behavior has source review only; browser and
assistive-technology acceptance remains deferred until the owner authorizes closeout.

The straight-stroke guide is described by the canvas and uses Shift with a mouse or pen. Arbitrary
endpoint placement remains pointer-only, as does the area-zoom gesture. These additions do not
establish keyboard equivalence for canvas geometry. The optional effect color dialog must load
before it is available offline; cold first use can require a connection.

## Known gaps

These are measured, current, and named here rather than hidden. Some are being worked on; what is
described is the state that is verifiable in the shipped source at the time of writing.

**Batch-run narration is milestone-gated (previously a gap).** A run card keeps visible per-target
progress, but its polite live region swallows ordinary ticks and announces milestones only. The Activity
dialog's separate polite region announces summary counts. Large batches therefore do not enqueue one
screen-reader announcement per completed target.

**Editor chrome icon buttons are 28–36 px.** Toolbar tools and most icon buttons in the editor shell
are 36×36 px, and the small variant is 28×28 px. That clears WCAG 2.2 SC 2.5.8's 24×24 minimum but not
the 44 px target the automation surfaces use. Dialog close buttons are the exception at 44×44 px, and
dialog action buttons — **Cancel** and the primary action, in the shared footer and in the Close
Document, Save Project As, Preferences, Open Recent and Export Image footers — are at least 44 px
high whenever the device reports a coarse pointer, and below the 768 px breakpoint on any device.
A tablet in landscape is a coarse pointer at desktop width, so it keeps the 44 px targets; a mouse
above the breakpoint still gets the 32 px desktop density. The smaller controls beneath that family
follow on a coarse pointer too: Canvas Size's anchor cells and Preferences' theme
toggles and workspace rows reach the floor, and Export Image's Add-size and quick-scale chips
grow to 36 px beside the dialog's 44 px actions.

**Controls that a hover would reveal are not hidden from a finger.** The Remove badge on a saved
color, a layer row's actions, a project card's menu and the cull ratings are all drawn at full
opacity on a coarse-pointer device, and appear on keyboard focus, rather than waiting for a hover a
touch screen cannot give.

**The canvas says when it is working.** While a named operation runs — a whole-layer filter, a geometry
command, a heavy adjustment — the canvas workspace carries `aria-busy="true"` and a polite live
region announces the operation by name, for example *Denoise…*. The region is mounted
empty and always present rather than created together with its text, which is what makes a screen
reader read it; it empties and `aria-busy` returns to `false` when the operation ends.

**Recent Notifications sits before its own trigger in DOM order.** Entry is fixed: opening the panel
moves focus into it, the bell exposes `aria-controls` while it is open, and **Esc** closes the panel
and returns focus to the bell. What remains is the reading order — the panel is drawn before the bell
in the DOM, so if focus is back on the bell with the panel still open, forward **Tab** continues past
the panel rather than into it; **Shift+Tab** reaches it.

**Command-palette result state is announced; pin state is not.** The combobox exposes its active
listbox option with `aria-activedescendant`, and a polite status region beside the input reports the
settled result summary, names the group when a filter chip narrows the list, and reads the no-match
title when the results empty. It waits for a pause in typing, so a search reports once rather than
once per keystroke. Pinning and unpinning a command is still silent.

**State colors: both halves of this gap are now closed.** Two separate defects used to live here, and
this entry is kept rather than deleted so the history is legible.

The first was tinted state backgrounds and borders that *did not render at all* — Tailwind 3 cannot
apply an opacity modifier to a bare `var(--token)` color, so a class like `bg-danger/10` emitted no
CSS and the element fell back to plain gray chrome. That is fixed: those sites use named surface
tokens (`danger-surface`, `warn-surface`, `accent-surface`), and **rule 5** of
`scripts/check-ui-contract.ts` derives its ban list from `tailwind.config.js`, so the dead form cannot
return.

The second was status words set in fixed Tailwind palette hues — legible on the dark theme, very low
contrast on the light one. Those now use the theme-aware semantic tokens, whose contrast is measured
per theme in `src/theme/tokens.css` (`--warn` measures 6.17:1 on the light panel and 7.01:1 on the
dark). **Rule 6** of the same gate bans fixed palette colors in theme-aware surfaces outright. The
one deliberate exception is a fixed foreground over a fixed `bg-black/…` scrim — a rating overlay on a
thumbnail — which is theme-independent by construction.

Both themes are now equally safe on these surfaces. The underlying design principle has not changed:
**state is always written in words in the body copy as well as carried in color**, so no meaning
depends on hue alone.

**A wider contrast exposure remains, and it is not this one.** `AGENTS.md` records `--accent` at
4.09 / 3.67 / 3.35 and `--danger` at 4.00 / 3.59 / 3.28 against panel / raised / hover. Both clear the
3:1 floor for borders, icons, and UI components (SC 1.4.11) but fall below the 4.5:1 floor for body
text (SC 1.4.3), and both are still used as text color in a number of places. Where a state matters,
read the words rather than the hue.

**The manual cannot tell you about screen-reader software differences.** Everything above describes
what the app publishes to the accessibility tree. How a particular screen reader and browser
combination renders it has not been tested and is not claimed here.

---

## What can go wrong

**Tab does not reach the canvas.**
Use the **Skip to canvas** link — it is the first Tab stop from a fresh page load. If focus is already
deep in a panel, Shift+Tab back to the top or press `Cmd/Ctrl+K` and run a command instead.

**A single-letter shortcut typed nothing, but the tool changed.**
You were outside a text field. Single-letter tool shortcuts are live whenever focus is not in an
editable control and not inside a dialog, menu, listbox, treegrid row, or the Ask / Automation
workspace. With Ask open they are live on the photo; press **/** or click Ask's box to type to Ask.

**Arrow keys moved my layer instead of the control I was focused on.**
If it happens, that is a defect — report it. Every focusable control in the app that owns arrow keys
is protected from the Move-tool nudge, and the two separators where this used to happen (the dock
width handle and the Pro split handle) are fixed.

**Cmd/Ctrl+K does nothing.**
Focus is in an editable control, a dialog, a menu, a listbox, or inside the Ask / Automation
workspace. Click the canvas or use the palette launcher in the top bar.

**Reduced motion is on but something still animates.**
Check that it is not one of the JavaScript-driven marching ants described above, which are handled individually. An animated element outside those is a
defect worth reporting — the global CSS rule is supposed to cover everything else.

**The theme did not follow my system setting.**
**System** is the default on a fresh profile, so a saved **Dark** or **Light** choice overrides it.
Switch it back to **System** from **View ▸ Appearance ▸ System** or **Edit ▸ Preferences…**
(**Cmd/Ctrl+,**) under **Appearance** — both work from the Project Hub as well as the editor.

**A dialog will not close on Esc.**
A few dialogs are deliberately non-dismissable, most notably **Automation Recovery Required**, which
is keyboard-contained by design and blocks editing until you choose one of its two buttons.

---

## Boundaries and cross-references

- **Everything here works offline and in every build.** No accessibility feature depends on a hosted
  build, a subscription, a developer flag, or a network call.
- Ask offers an on-device route; optional sharing requires a separate review. See [Ask](ask.md).

- **There is no shortcut rebinding.** Chords are derived from the platform at load time; the published
  map is the whole map.
- **There is no in-app motion, text-size, or contrast override.** Reduced motion and color scheme come
  from the OS; text size comes from browser zoom. One surface is explicitly built for high browser
  zoom at narrow widths — the **Automation Recovery Required** dialog — and the Project Hub is
  explicitly built to work at narrow widths with its rail kept keyboard-reachable. The editor at
  large has not been verified at extreme zoom and no claim is made about it here.
- **Nothing on this page is a WCAG conformance claim.** Specific criteria are cited where a specific
  behavior was measured. The gaps section names the failures that are known.

Related reading: [Shortcuts and Search Commands](shortcuts-and-command-palette.md) ·
[Overview and first run](overview.md) · [The Project Hub](project-hub.md) ·
[Ask](ask.md) · [Canvas and view](canvas-and-view.md) ·
[Layers, groups, and masks](layers.md) ·
[Color management](color-management.md) · [Capability Matrix](../CAPABILITY_MATRIX.md)
