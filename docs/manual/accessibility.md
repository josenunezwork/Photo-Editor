# Using GIMPshop Web with assistive technology

**Quick start:** use the generated shortcut reference (`?`), `Tab` / `Shift+Tab` to move through controls, and `Escape` to close or cancel the active surface. Inside a dialog, if a numeric field is holding an edit you have not committed yet, `Escape` puts that field back to its committed value and leaves the dialog open; press `Escape` again to close the dialog. Read the known gaps before planning a visually precise editing workflow.

Accessibility in this app is real in places and incomplete in others, and until now it was documented
nowhere in particular — a sentence about the skip link in one chapter, a note about live regions in
another. This chapter is the consolidated version: how far the keyboard actually reaches, what a
screen reader is actually told, what reduced motion actually changes, where focus goes, and — stated
plainly, with the app's own numbers — where all of that currently stops.

Every claim below was checked against the shipped source. Where a control's behaviour could not be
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

Three pieces of motion are driven by JavaScript rather than CSS, so they are handled separately and
each one is verified in source:

- **Marching ants** around a selection stop crawling. The dashed outline still marks the selection
  boundary exactly as before; only the crawl is pinned. The preference is re-read on the next frame,
  so toggling it at the OS level takes effect without a reload.
- **The Agent Run replay dialog** withholds automatic playback entirely rather than slowing it down.
  The **Play Replay** button is not rendered at all, and the dialog says why in its own copy:
  *Automatic playback is off because this device requests reduced motion.* You step through frames
  by hand instead — see [the replay dialog](#stepping-through-a-run-without-motion).
- **The Agent Run budget meters** skip their width transition, so a bar changes length in one step.

### Theme

After you open or continue a document, **Edit ▸ Preferences… ▸ Appearance ▸ Theme** offers **dark**,
**light**, and **system**. While the Project Hub is open, the menu bar shows only **File** and
**Help**, so Preferences is unavailable there. `system` follows `prefers-color-scheme`, and it
re-resolves live when the OS preference changes — you do not have to reload. The choice is applied
to the document root before React renders, so there is no flash of the wrong palette on boot, and it
also drives `color-scheme` (native form controls, scrollbars) and the installed-app/mobile browser
chrome colour.

### Accent colour and action contrast

The same Preferences section offers eight accent presets and a custom colour picker. Whatever you
choose is **automatically adjusted to clear a contrast floor** before it is applied — this is not a
suggestion in the UI, it is arithmetic in the code:

- On the **light** theme the accent is darkened until it clears **4.5:1** against the panel surface,
  where it is used for state and focus. On the **dark** theme it stays recognisably close to the
  hue you chose; its derived hover/focus-ring colour is still floored at **3:1**, which rescues a
  near-black custom hue.
- Accent is not used under white primary-button labels. Primary actions have a stable blue action
  fill, and destructive actions have their own stable red fill; both are measured for white-label
  contrast in both themes. Your personalised accent therefore stays a state and focus cue rather
  than becoming a variable text-background pair.

The adjustment walks your hue toward black or white in fine steps and stops at the first value that
clears the floor, so the accent stays recognisably the colour you picked.

---

## Getting around with the keyboard

Most menu actions are searchable in the command palette (`Cmd+K` / `Ctrl+K`), but only the published
subset has a keyboard chord: about 31 distinct menu commands carry one (the pinned menu map's 96
shortcut fields are those commands repeated across its four surface snapshots), compared with
roughly 330 palette commands per surface. If you cannot find a control, search the palette first; it is
built by walking the menu tree, so anything in a menu is in the palette. The complete published key
map lives in [Shortcuts and the command palette](shortcuts-and-command-palette.md) and is not repeated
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

Inside Agent Run there are three further `<section>` landmarks, each labelled by its own heading:
**Ask**, **Watch**, and **Decide**. They render unconditionally — a region never disappears when its
contents happen to be empty, so the structure you learned does not change shape mid-run.

### The tool palette is one Tab stop

The tool palette is a `role="toolbar"` with a roving tab stop: **Tab** enters it once, landing on the
currently active tool, and **↑ / ↓** move between tools with **Home** and **End** jumping to the ends.
Moving with the arrows explores tools without changing the active tool or abandoning an unfinished
path. **Enter** or **Space** chooses the focused tool. **Escape** returns to the visible canvas
with the current tool unchanged. The Essentials **More tools** trigger opens a menu; Escape within
that menu first returns to its trigger. In Pro every stop is a tool. Focused tools are revealed
within the rail without scrolling the page.

In Layers, Tab from an unfinished opacity slider reaches **Finish Opacity** and **Cancel Opacity**.
If the image or editing context changes during the gesture, **Keep Current State** preserves that
work before further History navigation. In Color, RGB and HSV fields retain unfinished text;
Enter settles valid input and Escape cancels only a preview that still belongs to that edit.

Each tool button announces itself as *"<Tool> tool, shortcut <key>"* — for example *Brush tool,
shortcut B* — and carries `aria-keyshortcuts` with both the Meta and Control forms of any primary
chord, so a screen reader announces the right modifier regardless of platform. With no document
open the buttons are marked `aria-disabled` and the name gains a reason:
*…. Open or create a document to use this tool.*

The arrow keys are claimed by the toolbar while you are roving it, specifically so they cannot also
nudge the active layer behind you.

### The panel dock

**Pro workspace.** Each panel header is a real `<button>` with `aria-expanded` and `aria-controls`,
so collapsing and expanding a panel is a normal keyboard toggle and the state is announced. The whole
36 px header row is the collapse control, not just the text inside it, so pointing anywhere on the
'Layers' or 'Inspector' strip hits the toggle. Two resize separators are keyboard-operable:

| Separator | Its accessible name | Keys |
| --- | --- | --- |
| Dock width | *Resize panel dock, N px wide* | ← → adjust by 16 px, Shift+← → by 48 px, Home 240 px, End 420 px |
| Pro group split | *Resize Pro dock groups, N% stack and M% Inspector* | ↑ ↓ adjust by 4%, Shift+↑ ↓ by 12%, Home and End to the limits |

Both are `role="separator"` with `aria-valuenow` / `aria-valuemin` / `aria-valuemax`, both reset to
their default on double-click, and both carry a keymap boundary so that the arrow keys they do *not*
handle cannot fall through to the canvas. That boundary matters: without it, pressing **↑** on the
dock width handle moved the active layer up by a pixel. That was a live defect and it is fixed.

A sticky panel header never covers a control you have just focused: the dock scrolls the control
clear of the header, and the font browser's family list does the same as you arrow between groups.

**Essentials workspace.** The Focus Dock is a Radix tab list named **Essentials panels**, described by
a screen-reader-only hint reading *Arrow keys switch panels*. One panel is shown at a time.

**Both workspaces.** The Window menu carries **Focus <panel> Panel** items (also reachable from the
command palette). They move keyboard focus to the named panel's header in Pro or its selected tab
in Essentials. Pro expands the requested panel and collapses the other dock panels. The command
still works when that panel is already selected, and opens the Inspector drawer on narrow screens
if it is closed. Ordinary Show/Open commands retain their existing reveal behavior. **Focus
Automation Panel** keeps its separate route to the dedicated Agent workspace; in builds with
Agent Run disabled, it only reveals Automation and keeps the normal menu focus return.

### Returning to the work you were inspecting

- Navigator’s **Remember View**, **Return to View** and **Forget View** are named buttons. A
  remembered destination describes zoom and document coordinates; continuous pan/zoom changes do
  not enter a live region. The memory lasts only for the current Navigator visit.
- The selected effect’s **Enable Effect / Disable Effect** stays beside its parameters when search
  hides the row. Stored enabled state and temporary Solo visibility are described separately.
- History search includes named snapshots. **Show State in Timeline** reveals and focuses a retained
  state without changing the document; returning to it remains a separate activation.
- Project rename keeps submitted text while pending. An uncertain result offers **Check Stored
  Name** before another write. Jobs likewise retains Resume feedback when the row changes section,
  while newer navigation controls whether focus follows it.
- Layered Export shows one step per phase and keeps that step's button mounted (and disabled while
  it cannot act) through preparation and review. **Change Export
  Settings** releases the prepared file before restoring editable settings; Download is explicit.
  Current and reference reports have distinct region and warning-list labels. Comparison stacks
  on narrow screens, and reference feedback uses the existing polite status.
- Recovery's **Delete…** enters the exact-checkpoint confirmation for the checked rows, or every
  offered row when none is checked. Cancel receives initial focus; leaving returns to the originating control when
  available, otherwise the checkpoint inventory. Cancelling preserves the checked selection.

### The Layers panel is a treegrid

**Review Selected Layers** is a separate named member list, preserving the treegrid's keyboard
model; its control appears for a selection of more than one layer, and collapsing it when only one
layer is selected moves focus to **Find Layers** (or **Filters**) rather than the page. In a short
stack, **Find Layers** reveals search and filters and focuses the search field; **Hide Find Layers**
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
| Add or remove this layer from the multi-selection | Cmd/Ctrl+Space |
| Commit a rename | Enter |
| Cancel a rename | Esc |

Each row's grid cells — visibility, target, rename, and mask controls — remain independently
reachable and operable, so a multi-selection never hides a per-row control behind the row itself.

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
names its dialog (for example *Close Pixel Provenance Inspector dialog*). When a dialog places focus
on its × as it opens, the × tooltip stays hidden until your first key press or pointer movement in
the dialog, so it never covers the title; hovering the × or tabbing back to it shows the tooltip as
usual. A dialog opens with its
first meaningful field focused and its existing value selected, so the first thing you type replaces
it rather than being appended. Confirmations are the deliberate exception: Close Document and the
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
  membership. **Create Result**, **Close** and **Review Current Selection** are explicit controls;
  an unavailable or stale decision does not dispatch from a later loading completion.
- **Use Settings From…** labels source positions and presents **Current / Source / Result** values
  with individual Reuse checkboxes. Composition and an unfinished search own Escape before dialog
  dismissal. Oversized composed text remains intact, with shortening/text-Undo guidance. Overall
  effect opacity is distinct from a transferable parameter labelled Strength.
- **Saved Sources** groups three labeled filter controls. **Project Source Counts** is a disclosure;
  its metadata counts remain independent of the shown grid. Filter changes cancel a pending tile
  focus handoff and preserve hidden selections.
- Raster export keeps the primary button mounted when complete delivery changes it to **Configure
  New Delivery**, with **Done** alongside. Configuration moves to the visible filename field only
  while its originating control still owns focus. Detail loading never claims focus when it settles;
  historical-review close uses a guarded return to its connected opener.
- **Review Return** keeps Close available while loading and preserves the Return control's focus
  seat after settlement with `aria-disabled`. Command paging does not replay History. **Show Current
  State** is a separate guarded focus action, and repeated reveal failures change the polite status
  announcement without moving focus.
- **Find a Saved Procedure** retains the selected draft when search hides its version. Percentages
  are decimal textboxes that preserve incomplete input, without number spinners. **Saved / Draft**,
  per-parameter Reset and **Reset All Parameters** precede Load for Review. **Keep Editing** and
  **Discard Changes and Switch** make draft loss explicit. Exact-artifact retirement and deletion
  use guarded library focus recovery; they do not select replacement source automatically.
- **Follow This Edit** radios stage a chronological range; **Check Selected Steps** starts checking.
  **Return to Checked Steps** and **Use Previous Note** remain separate controls. Restore cannot
  overwrite a new explanation. Composition guards protect checking, returning, restoring and
  adopting. A newer outside pointer, wheel or keyboard gesture retires pending check-focus intent,
  while the native check can still settle normally.

These describe source behavior for the workflow-reach changes. Real keyboard, IME, speech,
assistive-technology, narrow-layout and focus acceptance are separate qualification work.

**Escape and an uncommitted numeric draft.** A numeric field commits on blur or `Enter`, and while it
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

While a dialog has focus the editor's global keymap stands down entirely — `dialog`, `alertdialog`,
`menu`, `menuitem`, `listbox`, `option`, `treegrid`, `row`, and `combobox` are all treated as
boundaries — so a bare letter typed in a dialog cannot switch tools behind it.

### Moving pixels without a pointer

The canvas itself is not a keyboard drawing surface, but several editing gestures are keyboard-only
operable:

| Action | Key | Notes |
| --- | --- | --- |
| Nudge the active layer | ← → ↑ ↓ | Move tool only; 1 px, or 10 px with Shift |
| Nudge a guide | ← → ↑ ↓ | Focus the guide first, Move tool active; Shift for 10 px |
| Delete a focused guide | Delete | |
| Commit a Free Transform | Enter | |
| Close a polygon lasso | Enter | Needs at least three points |
| Move the Before/After divider | ← → | 1%, or 10% with Shift; Home and End send it to the ends |
| Set the active layer's opacity | 1–9, 0 | 10%–90%, and 0 for 100% |
| Preview and apply a look preset | focus, then Enter | Esc restores; the panel states this: *Hover or focus to preview · click or press Enter to apply · Esc restores* |
| Browse history states | Tab or arrows; ArrowDown from History Search enters results | Focus only browses; Enter or Space previews and jumps to the selected state |

The canvas publishes its own guide instructions to screen readers as hidden text: *When rulers and
guides are visible, drag from the top ruler for a horizontal guide or the left ruler for a vertical
guide. Use the Move tool to drag an existing guide. Focus a guide to nudge it with arrow keys, hold
Shift to move 10 pixels, or press Delete to remove it. Hold Alt while moving a layer to bypass guide
snapping.*

That description is published only while a document is on the canvas. On the Project Hub, where
there is no ruler, no guide and no Move tool, the canvas workspace has no description, so a screen
reader hears the Hub's own content first.

A nudge refuses silently on a locked layer and on an adjustment layer.

### Where the keyboard stops

Stated plainly, because guessing wastes time:

- **Painting is pointer-only.** Brush, Pencil, Eraser, Clone, Healing, Smudge, Blur/Sharpen,
  Dodge/Burn, Sponge, and Liquify have no keyboard stroke gesture. Their *options* are fully
  keyboard-adjustable; the stroke is not.
- **Freehand drawing and marquee drag gestures are pointer-only.** For a positioned rectangle or
  ellipse, use **Create Shape Selection…** in the Marquee options: its labelled numeric fields,
  combine mode, feather and explicit Apply are keyboard-reachable. Select All, Invert, Color Range,
  numeric feather/grow/shrink/border dialogs and saved selections provide other keyboard paths.
  Browser accessibility acceptance for the new shape review remains pending.
- **Crop and transform handles are pointer-only** as handles. Free Transform can be committed with
  Enter, and Canvas Size / Image Size are numeric dialogs.
- **There is no shortcut rebinding surface.** The published map is the whole map.
- **Double-click resets** (ScrubValue defaults, both dock separators, the Before/After divider
  recentre) have no keyboard equivalent.

---

## What a screen reader is told

### The canvas

Five hidden polite live regions sit on the canvas workspace and announce transient canvas state.
Each is a region that is always mounted and only its *text* changes — which is the shape assistive
technology reliably announces:

- a nudged guide's new position — the guide's full description stays on the guide's own accessible
  name, so reaching it reads the instructions once and moving it does not repeat them;
- entering and leaving the Before/After comparison, including *Showing Before effects. Release
  Backslash to return to After.* while you hold `\`;
- auditioning a look preset — *Previewing <preset>. <node>. Press Enter or Space to apply, or Escape
  to restore.*;
- entering and leaving an effect solo preview;
- scrubbing history — *Previewing history state: <label>. Release or move focus away to restore the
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

The History panel announces its own notices politely. The Inspector announces look-preset
auditions and adjustment recovery outcomes. Its recovery status stays mounted through Finish,
Cancel and Keep Current State; preview value updates do not each produce an announcement. A
successful recovery action can return focus from its still-focused numeric editor or button to the
recovery summary. Focus moved elsewhere is preserved. Later gestures and document changes retire
earlier completion feedback. Turning a layer's visibility on or off is announced: the Layers panel states the result —
including how many selected layers changed, and whether a group above is still keeping the layer off
the canvas. Lazy panels announce their loading state (*Loading automation…*, *Loading projects…*). The
service-worker update banner announces *A new version of GIMPshop Web is available.* politely, with a
**Reload** button beside it. While an automation runs an isolated variant, a polite status says
*Automation is running an isolated variant. Editing is temporarily unavailable.*

### Colour and contrast readouts

The Color panel carries a contrast readout for the current foreground/background pair. Its
accessible name is a full sentence — *Foreground #RRGGBB on background #RRGGBB contrast 4.6:1, AA* —
and the rating is one of **AAA** (≥ 7:1), **AA** (≥ 4.5:1), or **Low**, described in the tooltip as
*passes WCAG AAA for normal text*, *passes WCAG AA for normal text*, or *below AA contrast for normal
text*. Beside it are four keyboard-reachable buttons: copy the summary, copy it as CSS tokens, save
the pair to the palette, and one that sets the foreground to whichever of black or white is more
readable on the current background (*Set foreground to readable #000000 for background #RRGGBB*).

Color panel Paste, Contrast Pair, Recent, Harmony, Tints & Shades and captured sample additions
open a named **Review Saved Palette** dialog with Cancel as its initial focus. A polite status reports when captured colors are ready and when the proposal needs
recalculation. The proposed palette and displaced colors have visible HEX values. Last-pick and
pinned readouts offer separately reachable **Copy HEX** and **Save to Palette…** controls.

This is a tool for judging *your image's* colours. It says nothing about the app's own chrome.

### Focus rings, including high contrast

Focus is drawn with an inset ring plus an outer halo rather than a plain outline, so it survives an
ancestor's `overflow: hidden`. The ring uses the derived accent-hover colour, which is contrast-floored
as described above. Destructive controls get a separate variant — a bright inset ring that stays
legible on the destructive-action fill, with a danger-tinted halo — because a blue ring on a red
button is both a colour clash and low contrast. Fields and segmented controls have a dedicated,
high-visibility boundary role, separate from ordinary panel dividers.

Under **Windows High Contrast / forced colors**, CSS shadows are suppressed by the OS, so all three
focus treatments fall back to a `CanvasText` outline instead. This is handled explicitly rather than
left to chance.

---

## Agent Run with assistive technology

Agent Run — the natural-language automation surface — **ships by default in every build**: hosted,
installed, offline, and static, with its keyless on-device planner. An operator can explicitly
compile it out with `GIMPSHOP_AGENT_RUNS=0`. The optional Gemini companion is
local-development-only; the separate `agentic` artifact may additionally expose operator-selected
BYO-key sources. For the authoritative statement of what it may and may not do, see
[Capability Matrix](../CAPABILITY_MATRIX.md); this section is only about operating it.

Reach it from the **Ask** button in the top bar (accessible name **Open Ask**) or
**Window ▸ Panels ▸ Ask…**, then, in Ask, open **Advanced Details** and choose **End Ask & Open
Agent Run**.

### It fences off the editor keymap, deliberately

The whole Agent Run and Automation surface declares a keymap boundary: the editor's global keymap
hands the entire keystroke over rather than acting on it. That is what stops a bare letter typed into
the goal field from switching the editor's tool, and what stops `Cmd/Ctrl+Z` there from undoing the
document behind the workspace. It also means `Cmd/Ctrl+K` does not open the command palette from
inside Agent Run.

### The shortcut set

Agent Run has its own small, self-contained set, matched on the *physical* key so an Option chord on
macOS still works even though it rewrites the produced character:

| Phase | Action | macOS | Other |
| --- | --- | --- | --- |
| Before the run | Prepare the exact preview when that is the next step | ⌘↩ | Ctrl+Enter |
| Before the run | Prepare or refresh the exact local preview | ⌥P | Alt+P |
| While the run is working | Stop the active run | ⌥S | Alt+S |
| When a proposal is waiting | Approve the proposal under review | ⌘↩ | Ctrl+Enter |
| When a proposal is waiting | Start over instead of approving | ⌥R | Alt+R |
| When a proposal is waiting | Move focus to the reject-with-feedback field | ⌥F | Alt+F |
| In an open sheet | Return from the open Compare Options sheet | Esc | Esc |
| Any time | Open this shortcut list | ⌥K | Alt+K |

**Option/Alt+K** — or the **Keyboard Shortcuts** button on the panel — opens **Agent Run Keyboard
Shortcuts**. Two things about that sheet are worth knowing:

- **Availability is stated in words, not by dimming.** A binding whose gate is closed right now reads
  **Not available right now** beside its description; one that is live carries a screen-reader-only
  *"— available right now"*. Dimming alone is not a state you can hear.
- **The printed chord and the spoken chord are separate.** The `⌘ ⌥ ↩` glyphs are `aria-hidden`,
  because they are announced as punctuation names or as nothing at all; a spelled-out chord is
  supplied for assistive technology alongside them.

The sheet's own description states the boundary: *These shortcuts are live only while the Agent Run
panel has focus, and never while you are typing in a field. Each one stands for a control on this
panel; none of them approves, consents, or starts anything on its own.* And at the foot: *A shortcut
whose control is unavailable right now does nothing at all; it never queues an action for later.*

Shortcuts also refuse — always to nothing, never to a guess — while an input-method composition is in
progress, on an auto-repeat from a held key (so a held key cannot re-approve or re-stop), when focus
is in a text field, and when focus belongs to a modal.

Note the deliberate layering: `Cmd/Ctrl+Enter` names the *current primary action*. Outside any
field it appears twice in the table above — it approves while a proposal is waiting, and otherwise
prepares the exact preview when that is the next step; the two gates can never be open at once, and
the cheat sheet lists both rows with their own availability. **Inside the goal textarea** the same
chord is a separate field-owned binding following the same rule: it prepares before a preview
exists, submits the run once preview and consent are current, and moves focus to a waiting proposal
review.

### The narration channel

One always-mounted polite region narrates the run. Its vocabulary is closed and local — model text can
never reach it, because there is no prop through which it could — and identical consecutive messages
are suppressed so a re-render does not re-announce. The things it says:

- *A proposal is ready for your review. Approve it, start over, or stop.*
- Stage transitions: *Preparing the exact preview on this device.* · *Exact preview ready. It needs
  your consent before anything is sent.* · *Waiting for one proposed next action.* · *Applying the
  change you approved.* · *Paused for your review.* · *Agent Run finished. Review the result.* ·
  *Agent Run stopped.*
- The advisory verdict: *Advisory check passed / failed / could not be verified either way.*

The budget meters are a separate `role="progressbar"` per axis with an `aria-valuetext`, but have no
live region of their own. Budget pressure is announced once through the run narration channel — at
elevated and critical pressure, with a separate terminal continuation if the budget is exhausted —
rather than on every meter tick.

### Look findings, and the pins on the photograph

**Look** — the on-device photo check offered in an empty keyless intake — puts at most three
numbered pins on the canvas, and every one of them has a twin you can reach without a pointer.

- The pins live in their own region named **Look findings**, and each pin is an ordinary ≥ 44 px
  button whose accessible name carries its ordinal, the measured sentence, the whole-layer scope,
  and the current verb: *Look finding 1 of 3. Highlights are clipped 9.0% in the upper left.
  Preview Auto Levels for the whole active photo layer. Press Enter or Space to Approve.*
- The same three findings are also rows in a **Look findings** region inside the workspace column,
  in the same rank order. A pin whose anchor is scrolled or panned off the canvas simply is not
  drawn — the row stays, so nothing becomes unreachable by moving the image.
- **Focus is the keyboard twin of hover.** Moving focus to a row or a pin previews the correction
  on the canvas immediately; it changes no document, no revision and no History. Touch never
  synthesises hover: on a phone the first tap is the preview, and a second tap on the *same* finding
  is the approval. Neither modality can approve on the first press.
- **Enter or Space on an already-previewed finding approves it**, and so does the **Approve** button
  that appears beside the audition. **Escape** clears the audition and returns the committed photo;
  a second **Escape** cancels Look and puts focus back on the button that opened it.
- Moving focus between a row and the Approve button beside it does **not** flash the preview off and
  on again: the region is one shared focus-within boundary.
- The region carries **one** polite status line — the loading, ready, kept and check sentences all
  arrive there. The canvas's own five live regions are unchanged; Look's audition is announced
  through the existing transient-preview channel rather than a sixth region.
- The tint drawn under an active pin is never the only signal: the state is in `aria-pressed` and
  in the sentence, and under reduced motion the settling transition is removed.
- The marks are withheld — pins and tint together — whenever the canvas is showing pixels they were
  not measured on: a history scrub, a Before/After comparison, or Quick Mask. The rows stay
  reachable throughout; a mark drawn over unmeasured pixels would be a false statement.

### Try These Options — the refusal fan

When the on-device planner refuses a goal it cannot place, two of its refusals offer a small group
of shipped Looks beneath the unchanged refusal sentence and its **Show What It Can Do** button.

- The group is a `role="radiogroup"` named **Try These Options**. **Tab** enters it once; **Left**
  and **Up**, **Right** and **Down** move between the two to four options and preview each one on
  the canvas as they land; **Home** and **End** go to the first and last. Every option is an
  ordinary ≥ 44 px control on both axes.
- **Focus is the keyboard twin of hover**, and neither approves. The option's accessible name says
  which act the next press performs: *Preview “Clarity Pop” on the canvas* before it is showing,
  and *Approve “Clarity Pop” as one undoable edit* once it is.
- **Enter on the option that is already showing approves it**, and so does the **Approve** button
  beside the group. **Space is never a fan shortcut** — with canvas focus it pans, and here it is
  only the focused control's own key. On a phone the first tap previews and a second tap on the
  *same* option approves; tapping a different option starts the pair over.
- **Escape** clears the preview and restores your document; a second **Escape** closes the group.
  Moving focus between an option and the **Approve** button beside it does not flash the preview
  off and on again — the group is one shared focus-within boundary.
- The audition is announced through the canvas's existing transient-preview channel, so the five
  live regions stay five. The fan's own sentence ends *“Press Enter to approve it, or Escape to
  restore.”* — never the look-preset region's *“Enter or Space”*, because Space pans the canvas.
  It also carries the position and the source: *Previewing “Clarity Pop” on the canvas, 1 of 2,
  shipped Look. Nothing has been applied.*
- The group carries **one** polite status line of its own, where the stale, unavailable and kept
  sentences arrive. After a Look is approved the options retire and the line reads *Kept “Clarity
  Pop” as one undoable edit.*

### Frame readings, and the Guard on the canvas

Eight deterministic checks measure how pixels moved between two committed states. They speak in two
places, and neither of them can resolve anything: a reading is copy.

- **On a frame you are auditioning**, at most two readings appear in a region named **Frame
  suggestions**, a sibling of the frame chip's listbox rather than something nested inside it. The
  listbox, its options and their roles are unchanged; a reading is attached to its frame with
  `aria-describedby`, so arrowing through frames reads the measurement with the frame. Where a
  reading points at a frame you could commit, it does so through one ordinary button whose
  accessible name states the commit — *Approve frame 2 of 4: Highlight clipping increased 2.4%.* A
  reading with no frame to point at is plain text, never a disabled control you cannot explain.
- **On the editor canvas**, the same checks describe a hand edit you just made, in a labelled group
  named **Guard**. It is an ordinary group, deliberately **not** `role="alert"`: an advisory
  measurement about an edit you made on purpose must not interrupt you mid-task. Its sentence
  arrives through the canvas's existing transient-preview channel, so the five live regions stay
  five.

Guard appears only while this session retains an Agent Run source you explicitly chose as the
on-device planner. It is never inferred from a missing key, an absent companion, a transport
failure, or a default; changing the source removes it in the same breath. Its sentence is one of
four, and they are four different facts:

- a measured clause with the magnitude, when a check found movement — *Guard · Highlight clipping
  increased 2.4%.*;
- *Guard · Measured. No check reported a movement.* when the checks ran and found nothing;
- *Guard · Measured. The readings are below.* when a check found something this release does not yet
  speak as a headline, so the detail beneath carries it;
- *Guard · This edit was not measured.* only when no check could run at all.

Every check that could not be measured is stated under the sentence in its own line, once. Under the
whole group sits the standing scope line: these are measurements of how pixels moved between
committed states, not of the photograph.

- **The one control this release renders** is **Hide `<condition>` notices for 7 days**, an ordinary
  button naming the condition rather than a persona. It announces *Highlight clipping Guard notices
  are hidden for seven days.*, and **Show All Guard Notices** brings them back with *Guard notices
  are available again.* A suppression expires on its own; pressing it again cannot lengthen a row
  that is already running.
- **Corrections are not offered yet.** When a correction becomes available it will be exactly one
  button per finding, named for the shipped command it would run — *Approve Auto White Balance* —
  with **Back to Review** beside it. Focus or hover stages the preview and commits nothing; Enter,
  Space or a click on the staged control commits; **Escape** or **Back to Review** returns the
  committed canvas. There is deliberately no control labelled *Preview*: the press that resolves a
  decision carries the action in its name.
- **The group is one focus-within boundary.** Moving focus among its children does not flash the
  preview off and on; the committed canvas returns only when focus and pointer have both left, or
  when Escape is handled. On a phone the first tap auditions and a second tap on the same,
  still-current control commits — no swipe, fling, drag or long press resolves anything, and a
  target that has drifted starts again at audition.

### Focus never interrupts typing

Agent Run's focus handoffs — after a dialog closes, after a tab swaps, when a review surface mounts —
go through one named registry with two rules built in: a handoff **never interrupts typing** (it is
declined, not deferred and not forced, if you are composing in a field when the moment arrives), and a
focused target is **never left off-screen** (suppressing the browser's focus scroll implies a
`block: "nearest"` scroll instead).

The trade-off is deliberate and worth knowing: a run is asynchronous, so a proposal can land while you
are mid-sentence. Losing your caret is treated as the worse failure. The cost is that a decision can
be waiting without focus having moved to it — see [Known gaps](#known-gaps).

Closing the Agent Run shortcut sheet returns focus to whatever opened it, whether that was the button
or a keystroke.

### Stepping through a run without motion

The replay dialog is keyboard-driven and states its own keys in visible copy: *← and → step one frame,
Home and End jump to the ends, and Page Up and Page Down jump between turns.* Under reduced motion the
Play button is not rendered and auto-advance is withheld entirely.

Each filmstrip frame is a 24×24 px button with 4 px between neighbours. Its accessible name is
*Step N of M: <headline>*, and a frame that consumed mutation authority appends *— consumed mutation
authority* to that name. The colour is therefore not the only channel for "this step changed the
image", and the pointer target meets WCAG 2.2 SC 2.5.8's 24×24 px floor.

---

## Current local workflow additions

The current local improvement round adds named controls for vector anchor coordinates, layer criteria and alignment,
effect-color and Channel Mixer recipe review, export formats and report references, collection and
import-result review, recovery batch stopping and exact deletion, job earliest-start review,
checkpoint lifecycle and saved Ask questions/draft recovery. They use the existing form, dialog
and focus patterns. Their keyboard,
focus, composition, screen-reader and layout behavior has source review only; browser and
assistive-technology acceptance remains deferred until the owner authorizes closeout.

The straight-stroke guide is described by the canvas and uses Shift with a mouse or pen. Arbitrary
endpoint placement remains pointer-only, as does the area-zoom gesture. These additions do not
establish keyboard equivalence for canvas geometry. The optional effect-color review must load
before it is available offline; cold first use can require a connection.

## Known gaps

These are measured, current, and named here rather than hidden. Some are being worked on; what is
described is the state that is verifiable in the shipped source at the time of writing.

**Batch-job narration is milestone-gated (previously a gap).** A job card keeps visible per-target
progress, but its polite live region swallows ordinary ticks and announces milestones only. The Jobs
dialog's separate polite region announces summary counts. Large batches therefore do not enqueue one
screen-reader announcement per completed target.

**Agent Run attention narration is wired (previously a gap).** The narration channel announces the
plan-review card, deferred milestone review, repair offer, and continuation reasons as well as
proposals and stage transitions. Focus still stays where it is when you are typing; the live-region
announcement is the non-stealing notification path.

**Budget narration is unified (previously a gap).** An earlier version of this entry reported that
the workspace did not pass budget pressure to the narration channel, leaving its two budget lines
dead. That was true when written and is not now: the workspace passes the live burndown pressure to
narration, which announces *Run budget is getting low.* and *Run budget is nearly gone.* from the
same projection the meters render — so the two surfaces cannot disagree. The meters have no live
region of their own, avoiding a double announcement.

**Replay and consent targets now meet their documented floors (previously gaps).** Replay frames are
24×24 px with 4 px gaps. Both plan- and segment-preview consent chips and their **Stop** buttons use a
44 px minimum height.

**The Agent Run goal's descriptive wiring is complete (previously a gap).** Its preflight verdict,
at-cap warning, and character counter are all included in the textarea's `aria-describedby` value.

**The streamed "Agent says" text is deliberately not announced.** It is a labelled `aside`, not a live
region, because it re-renders on roughly 64 deltas per turn and making it live would be a textbook
flood. The trade-off is the right one, but the consequence is real: there is currently **no on-demand
way to have the streamed agent message read out**. The finalized text remains in the conversation
thread once the turn ends.

**Editor chrome icon buttons are 28–36 px.** Toolbar tools and most icon buttons in the editor shell
are 36×36 px, and the small variant is 28×28 px. That clears WCAG 2.2 SC 2.5.8's 24×24 minimum but not
the 44 px target the automation surfaces use. Dialog close buttons are the exception at 44×44 px, and
dialog action buttons — **Cancel** and the primary action, in the shared footer and in the Close
Document, Save Project As, Preferences, Open Recent and Export for Web footers — are at least 44 px
high whenever the device reports a coarse pointer, and below the 768 px breakpoint on any device.
A tablet in landscape is a coarse pointer at desktop width, so it keeps the 44 px targets; a mouse
above the breakpoint still gets the 32 px desktop density. The smaller controls beneath that family
follow on a coarse pointer too: Canvas Size's anchor cells and Preferences' accent swatches, theme
toggles and workspace rows reach the floor, and Export for Web's Add-size and quick-scale chips
grow to 36 px beside the dialog's 44 px actions.

**Controls that a hover would reveal are not hidden from a finger.** The Remove badge on a saved
colour, a layer row's actions, a project card's menu and the cull ratings are all drawn at full
opacity on a coarse-pointer device, and appear on keyboard focus, rather than waiting for a hover a
touch screen cannot give.

**The canvas says when it is working.** While a named job runs — a whole-layer filter, a geometry
command, a heavy adjustment — the canvas workspace carries `aria-busy="true"` and a polite live
region announces the job by name, for example *Denoise (Non-Local Means)…*. The region is mounted
empty and always present rather than created together with its text, which is what makes a screen
reader read it; it empties and `aria-busy` returns to `false` when the job ends.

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

**State colours: both halves of this gap are now closed.** Two separate defects used to live here, and
this entry is kept rather than deleted so the history is legible.

The first was tinted state backgrounds and borders that *did not render at all* — Tailwind 3 cannot
apply an opacity modifier to a bare `var(--token)` colour, so a class like `bg-danger/10` emitted no
CSS and the element fell back to plain grey chrome. That is fixed: those sites use named surface
tokens (`danger-surface`, `warn-surface`, `accent-surface`), and **rule 5** of
`scripts/check-ui-contract.ts` derives its ban list from `tailwind.config.js`, so the dead form cannot
return.

The second was status words set in fixed Tailwind palette hues — legible on the dark theme, very low
contrast on the light one. Those now use the theme-aware semantic tokens, whose contrast is measured
per theme in `src/theme/tokens.css` (`--warn` measures 6.17:1 on the light panel and 7.01:1 on the
dark). **Rule 6** of the same gate bans fixed palette colours in theme-aware surfaces outright. The
one deliberate exception is a fixed foreground over a fixed `bg-black/…` scrim — a rating overlay on a
thumbnail — which is theme-independent by construction.

Both themes are now equally safe on these surfaces. The underlying design principle has not changed:
**state is always written in words in the body copy as well as carried in colour**, so no meaning
depends on hue alone.

**A wider contrast exposure remains, and it is not this one.** `AGENTS.md` records `--accent` at
4.09 / 3.67 / 3.35 and `--danger` at 4.00 / 3.59 / 3.28 against panel / raised / hover. Both clear the
3:1 floor for borders, icons, and UI components (SC 1.4.11) but fall below the 4.5:1 floor for body
text (SC 1.4.3), and both are still used as text colour in a number of places. Where a state matters,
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
editable control and not inside a dialog, menu, listbox, treegrid row, or the Agent Run / Automation
workspace.

**Arrow keys moved my layer instead of the control I was focused on.**
If it happens, that is a defect — report it. Every focusable control in the app that owns arrow keys
is protected from the Move-tool nudge, and the two separators where this used to happen (the dock
width handle and the Pro split handle) are fixed.

**Cmd/Ctrl+K does nothing.**
Focus is in an editable control, a dialog, a menu, a listbox, or inside the Agent Run / Automation
workspace. Click the canvas or use the palette launcher in the top bar.

**An Agent Run shortcut did nothing.**
Its gate is closed in the current state. Press **Option/Alt+K** and look for **Not available right
now** beside that row. Held keys are ignored, as is any keystroke while an IME composition is in
progress or while focus is in a field or a modal.

**A decision seems to be waiting but focus never moved to it.**
Expected, if you were typing when it arrived: a focus handoff is declined rather than allowed to steal
your caret. Move to the **Decide** region — it is a landmark and it is always present — to find it.

**Reduced motion is on but something still animates.**
Check that it is not one of the three JavaScript-driven cases listed above (marching ants, replay
auto-advance, budget bars), which are handled individually. An animated element outside those is a
defect worth reporting — the global CSS rule is supposed to cover everything else.

**The theme did not follow my system setting.**
The **system** option is not the default; the default is **dark**. If the Project Hub is open, open or
continue a document first; Preferences is unavailable while the Hub covers the editor. Then set
**Edit ▸ Preferences… ▸ Appearance ▸ Theme** to *system*.

**I picked an accent colour and got a different one.**
Expected. Accents are adjusted toward black or white until they clear their contrast floor. The
adjustment is minimal — it stops at the first value that passes.

**A dialog will not close on Esc.**
A few dialogs are deliberately non-dismissable, most notably **Automation Recovery Required**, which
is keyboard-contained by design and blocks editing until you choose one of its two buttons.

---

## Boundaries and cross-references

- **Everything here works offline and in every build.** No accessibility feature depends on a hosted
  build, a subscription, a developer flag, or a network call.
- **Agent Run's UI ships in the default build**, with its keyless on-device planner. The optional
  Gemini companion is local-development-only, while the separate `agentic` artifact has its own
  BYO-key consent controls. For what Agent Run may and may not do — authority,
  budgets, consent, refusals — defer to [Capability Matrix](../CAPABILITY_MATRIX.md).
- **There is no shortcut rebinding.** Chords are derived from the platform at load time; the published
  map is the whole map.
- **There is no in-app motion, text-size, or contrast override.** Reduced motion and colour scheme come
  from the OS; text size comes from browser zoom. One surface is explicitly built for high browser
  zoom at narrow widths — the **Automation Recovery Required** dialog — and the Project Hub is
  explicitly built to work at narrow widths with its rail kept keyboard-reachable. The editor at
  large has not been verified at extreme zoom and no claim is made about it here.
- **Nothing on this page is a WCAG conformance claim.** Specific criteria are cited where a specific
  behaviour was measured. The gaps section names the failures that are known.

Related reading: [Shortcuts and the command palette](shortcuts-and-command-palette.md) ·
[Overview and first run](overview.md) · [The Project Hub](project-hub.md) ·
[Agent Run](agent-run.md) · [Canvas and view](canvas-and-view.md) ·
[Layers, groups, and masks](layers.md) ·
[Colour management](color-management.md) · [Capability Matrix](../CAPABILITY_MATRIX.md)
