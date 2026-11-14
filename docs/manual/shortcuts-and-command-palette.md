# Shortcuts and the command palette

**Quick start:** press `Cmd/Ctrl+K`, search for the command by name, read any disabled-state explanation, and press Enter only after the active document and layer meet its preconditions.

Almost everything in GIMPshop Web has three ways in: a menu item, a keyboard chord, and a row in the
command palette. This chapter is the reference for the second and third. It covers how to open and
drive the palette, how search and ranking actually work, how to pin and clear commands, the complete
keyboard map as the app itself publishes it, the places where shortcuts deliberately stop working,
and the separate shortcut set that belongs to the Agent Run workspace.

Everything here is local. Your pinned favorites and recent-command list are stored in this browser
on this device and are never uploaded.

---

## Two things, one command list

The **command palette** and the **menu bar** are not two catalogs. The palette is built by walking
the menu tree that the menu bar renders, then adding the tools, the Color Picker tool-option presets,
and every look, layer-style, and Type Style preset — including the ones you saved yourself. A command
that exists in a menu exists in the palette under the menu's name as its group, with the same label,
the same enabled state, and the same reason when it cannot run.

That has a practical consequence: **the total number of commands is not a fixed number.** It changes
with your saved presets and with which surface is on screen. The app tells you the live figure in two
places — the palette launcher's tooltip (*Search N commands, tools, filters, and menus (Cmd+K)*) and
the palette itself, which states the count once: in the page bar (*Showing 1–60 of N*) when the
results run past one page, otherwise in the footer.

---

## Opening the command palette

Three ways, all equivalent:

- **Cmd+K** (macOS) / **Ctrl+K** (Windows, Linux).
- The launcher in the top bar. On wide windows it is a search box labelled **Search commands** in Pro
  and **What do you want to do?** in Essentials, with the shortcut printed on the right. Below the
  `lg` breakpoint it collapses to a magnifier button.
- **Edit ▸ Command Palette…**

**Esc** closes it, and so does the **×** button in the palette's header; the **Esc** key printed
beside that **×** is the palette's only Esc hint. Cmd/Ctrl+K does *not* close
an open palette: the chord is deliberately refused whenever focus sits in an editable control or
inside a `dialog`, and the open palette is both — its search box has focus the moment it opens.

The palette is named differently in the two workspaces, and the difference is more than a label. In
Pro it is the **command palette** — a dense browser over everything. In Essentials it is the
**command center**, which opens on an outcome-first home. Both search the same list.

### Essentials: the command center home

With Essentials active, no query typed, and contextual suggestions available, the palette opens on a
card grid instead of a result list:

- **Start here** before any document is open — Open, New, and the guided sample.
- **Start your canvas** on a freshly created blank canvas.
- **Suggested next** once you are editing, with at most three cards.

Each card names the real command, gives a one-line reason, and shows the command's group — plus its
shortcut when it has one.
The badge on the right reads *N ready*. Use **Tab** and **Shift+Tab** to move between cards — arrow
keys are not wired on this home — or start typing to switch straight to the full searchable list. The
footer says so: *Tab through controls and actions* and *Type to search N commands*.

Favorites and Recents rows are hidden on this calm home. They still exist, and they still influence
ranking as soon as you type.

[![Essentials command center showing contextual next-action cards over the sample document](../screenshots/command-center.jpg)](../screenshots/command-center.jpg)

<sub>Outcome-first home on an editable text layer · type to search the full catalog or Tab through the suggested actions · click for full resolution</sub>

### Pro: the palette home

With no query typed, Pro shows, in order: your **Favorites** row, your **Recent** row, and a row of
starter searches — **Handoff**, **Text**, **Layers**, **Panels**, **View**, **Color**, **Effects**,
**Benchmark** — each with a live result count. Essentials' equivalent starter chips are outcome
phrases instead: **Enhance**, **Remove object**, **Crop**, **Add text**, **Export**, **Handoff**.

Clicking a starter chip fills the search box with its query (`layer`, `export for web`, and so on)
and returns focus to the input.

---

## Searching

Search **Open Documents** to reach the document finder from the editor, Hub or Zen. The command
only opens navigation input. Search there, inspect results with Up/Down, then press Enter to request
the selected tab. A refused switch keeps the finder and your search available.

Type anything. Matching is a **greedy subsequence fuzzy match**, so `nwlyr` finds *New Layer* and
`expwb` finds *Export for Web*. Scoring rewards, in rough order of weight: a match at the very start
of the label, a match at the start of a word, and runs of consecutive characters; it penalises large
gaps and mildly prefers shorter labels.

Each command is matched against three things, in this order of preference:

1. **Its title.** Title hits are strongly preferred, and the matched characters are highlighted in the
   row.
2. **Its group** — the owning menu, or one of the synthetic groups: `Tools`, `Tool Options`,
   `Look Presets`, `Layer Effects Presets`, `Type Style Presets`.
3. **Its hidden aliases.** A curated synonym table maps command titles to words people actually type:
   `resize` reaches Image Size, `grayscale` reaches Black & White and Desaturate, `black and white`
   reaches Black & White, `brightness and contrast` reaches Brightness-Contrast, `mirror` reaches
   Flip Horizontal, `negative` reaches Invert, `demo` reaches the Try Sample commands. The word
   *and* is read as the ampersand and the slash the menu titles use, so typing a command's name the
   way you say it finds it. When a match
   came from an alias rather than the visible label, the row shows a badge reading **Alias: <word>**
   so you can see why it surfaced. Alias matching is token-aware: a precise multi-word query such
   as `css handoff` or `isolated group mode` matches the curated phrase rather than scattering its
   letters across unrelated commands, so the fuzzy subsequence rule above is what drives short
   abbreviations, not phrases.

Outcome phrasing works too. Searches such as `brighten photo`, `remove selected object`,
`add headline`, `crop photo`, and `export for web` find the corresponding live commands and keep
their current enabled or unavailable state; a remove-object search also surfaces **Lasso** when a
selection has to be made first.

Results are sorted **runnable commands first**, then by score. Recently used commands get a small
ranking bonus that decays with age. The visible list holds **60** rows per page, but the complete
filtered corpus is retained: **Next** and **Previous** make results beyond the first page reachable.
The count always covers the full filtered corpus, not merely the visible page, and appears once.
When the results fit on one page, the footer counts them (*N results*, plus *- M disabled* when some
cannot run; with an empty search box, the *N of M commands* form reports the full catalog). When they
run past one page, the page bar above the list carries the count (*Showing 1–60 of N*) and the
footer keeps only *M disabled* when some cannot run.

If the available commands or aliases update while you browse, the highlighted command keeps its
identity. An unavailable command remains inspectable with its reason. If it disappears, Enter stays
inactive until you deliberately navigate to another result; an update cannot silently substitute
the command under your selection.

### Resume a search

The palette opens on its normal home. **Resume Previous Search** restores the last retained query,
group and inspected command using the current command list. It focuses search and runs nothing.
**Forget Previous Search** clears that retained search. The snapshot lasts only in this app session; unusually long
queries still work but are not retained. Agent draft offers are regenerated from current text and
keep their normal review and consent steps.

### Narrowing by group

As soon as a query returns results, an insight strip appears above the list:

- **Best <command title>** — the top runnable result.
- A badge naming why it matched: **Title match**, **Alias: <word>**, or **<Group> match**.
- A count: *N runnable results - M unavailable results*.
- **Filter chips**: **All** and every matching group, each with its own count. Click one to restrict
  the list to that group. Typing anything new clears the filter.

If that group later has no matches, it stays selected with an empty result. Use **Show All** to
broaden the search explicitly, or type a new query.

### When nothing matches

The list is replaced by **No matching commands** and a **Clear search** button. The body text differs
by workspace. Pro: *No commands match "<query>". Clear the search to browse every action.* Essentials
suggests concrete phrasings instead: *No actions match "<query>". Try "remove object", "brighten
photo", or "export for web".*

### Requests in Search Commands

A supported on-device request, such as “make the whole photo warmer”, gets a **Draft** row titled
with the planned change. Enter opens Ask and prepares the draft on the photo. **Keep** is still
required to change the document; the palette sends nothing to a provider. The row comes first
unless a command directly matches the words, in which case it follows that command. On a paged
list it stays at the end.

Other request sentences can offer **Continue in Ask…**, with **Draft only** and *Enter to draft
in Ask*. This opens Ask with the words in the composer, without sending. Existing unsent words
or a pending request are never replaced silently. Neither kind of Ask row can be pinned or
enters command Recents.

Rows that immediately change the photo carry **Applies**. Its explanation is *Runs at once and
changes the document; Undo takes it back*. Dialog openers and view-only commands do not carry it.
Aliases include `fix lighting`, `white balance`, `black and white`, and marketplace
terms such as `amazon`, `etsy`, `shopify` and `product listing`; they still reach the existing
commands with their current availability checks.

---

## Running, pinning, and clearing

### Running

Move with **↑** and **↓** (the list wraps across result pages while keeping the active row visible).
**Cmd/Ctrl+Home** jumps to the first *runnable* result and **Cmd/Ctrl+End** to the last row in the
complete filtered corpus, runnable or not — bare Home and End belong to the text caret in the search
box. Press
**Enter** to run the highlighted row, or click it. The footer states exactly what Enter will do:
*Enter to run <command title>*.

The palette closes first and the command runs immediately afterwards, so a command that opens a
dialog gets a clean, un-conflicted modal.

### Unavailable rows

Disabled commands stay in the results. They are dimmed, marked `aria-disabled`, and carry a badge
with the reason — sentences like *Open or create a document before aligning a layer* or *Unlock the
active layer before aligning it*. A command with no stated reason reads **Unavailable**.

You can still arrow onto a disabled row, and the footer explains it: *<title> unavailable - <reason>*.
Enter does nothing there. A disabled command is not a queued command; nothing happens later.

Unavailable Favorites and Recents also remain reachable with Tab so you can read their reason,
shortcut, and group. Clicking or pressing Enter or Space on these chips keeps the palette open
without running or recording the command. While the Project Hub is open, specific prerequisites
remain visible; a general editor-only command explains whether you need a document or need to
return to the editor.

### Favorites (pinning)

Pinning is the palette's persistent shortlist.

- **Pointer:** click the star at the right edge of any result row.
- **Keyboard:** press **Option+S** (macOS) / **Alt+S** (Windows, Linux) with a row highlighted. The
  footer prints this as `⌥S pin`.
- **Footer control:** the button beside the result summary toggles the active row and reads **Pin**
  or **Pinned**.

Pinned commands appear in the **Favorites** row at the top of the Pro palette when the search box is
empty, newest pin first. Up to 24 pins are stored; up to 12 are shown in the row. Pins survive across
sessions in browser local storage (`gimpshop.favoriteCommands.v1`). If storage is unavailable, pinning
silently does not persist — running commands is never blocked by a failed pin.

### Recents

Every command you run from the palette — including a contextual card in Essentials — is recorded.
Up to 20 ids are kept (`gimpshop.recentCommands.v1`); the four most recent appear as chips in the
**Recent** row, each showing its shortcut or its group. Matching rows in search results also carry a
**Recent** badge.

**Clear** at the right end of the Recent row removes the history and returns focus to the search box.
Its tooltip is *Clear recent commands*.

### Keys inside the palette

| Action | Key |
| --- | --- |
| Open or close the palette | Cmd/Ctrl+K |
| Close | Esc |
| Move through results | ↑ ↓ |
| First / last result | Cmd/Ctrl+Home / Cmd/Ctrl+End |
| Move between result pages | Next / Previous, or ↑ / ↓ at a page boundary |
| Run the highlighted result | Enter |
| Pin or unpin the highlighted result | Option+S / Alt+S |
| Move between cards on the Essentials home | Tab / Shift+Tab |

---

## The keyboard-shortcuts cheat sheet

Press **?** (Shift+/) or **F1** from anywhere, or choose **Help ▸ Keyboard Shortcuts**. The dialog
opens with focus already in a **Search shortcuts** field, and a counter on the right shows how many
of the **90** rows currently match. Searching checks both the action name and the key chord, so
`Cmd+E` and `merge` both find Merge Down; matching a section title shows that whole section.
Searching also accepts a key's spoken name: `escape` finds the rows the sheet prints as **Esc**, and
`option` finds the ones it prints as **Alt**.

With no match the dialog shows **No matching shortcuts** — *No shortcut actions or key chords match
"<query>". Clear search to show the full shortcut map.* — with a **Clear search** button.

Chords are labelled for your platform: every `Cmd` becomes `Ctrl` on non-Apple platforms. Assistive
technology gets both forms, so a screen reader announces primary chords with either modifier.

---

## The full keyboard map

These are exactly the sections the cheat sheet publishes.

### General

| Action | Shortcut |
| --- | --- |
| Keyboard shortcuts | ? |
| Keyboard shortcuts (alternate) | F1 |
| Constrain move to axis | Shift+drag |

Each shortcut is listed in one section: the command palette's chord is under **Command Palette** and
Project Hub's under **Project Hub**.

### Canvas and Pointer

| Action | Shortcut |
| --- | --- |
| Hold to pan the canvas | Space+drag |
| Nudge the active layer or crop | Arrow keys |
| Nudge by 10 px | Shift+Arrows |
| Apply a crop, transform, or path | Enter |
| Cancel a crop, transform, path, or lasso | Esc |
| Leave Zen mode | Esc |
| Set the clone or heal source | Alt+click |
| Sample the opposite color target | Alt+click |
| Zoom out with the Zoom tool | Alt+click |
| Zoom and pan the canvas by touch | Pinch or drag with two fingers |

Brush, Pencil and Eraser also support **Shift-click** with a mouse or pen to connect from the last
confirmed stroke endpoint. Hold Shift to see the guide; Space-pan hides it. This is a canvas gesture,
outside the generated command list. It does not supply keyboard-only segment placement. See
[Connecting straight strokes](painting.md#connecting-straight-strokes) for scope and current
acceptance limits.

### Project Hub

| Action | Shortcut |
| --- | --- |
| Open or close Project Hub | Shift+Cmd/Ctrl+P |
| Move between hub sections | Arrow keys |
| Jump to first or last section | Home / End |
| Move through search results | ↑ ↓ |
| Open search result | Enter |
| Clear or close search | Esc |

Shift+Cmd/Ctrl+P is the "Project" mnemonic because Shift+Cmd/Ctrl+H — the natural "Hub" chord — is
already taken by **Copy Editor Handoff Pack**. The same route is on **Window ▸ Project Hub**.

### Command Palette

Cmd/Ctrl+K opens the palette, which owns five keys of its own. Arrow keys walk the results and Enter runs the active one;
Alt+S pins or unpins it without leaving the keyboard; Cmd+Home and Cmd+End jump to the first and last
result, while the bare keys stay with the text caret; Esc closes the palette.

| Action | Shortcut |
| --- | --- |
| Open the command palette | Cmd/Ctrl+K |
| Move through results | ↑ ↓ |
| Run the active result | Enter |
| Pin or unpin the active result | Alt+S |
| Jump to first or last result | Cmd+Home / Cmd+End |
| Close the palette | Esc |

### Cull Mode

Cull Mode is the keyboard-first review overlay, opened from a project's **Cull** button in the Project
Hub. Its keys are its own; the editor keymap does not apply.

| Action | Shortcut |
| --- | --- |
| Previous or next photo | ← → |
| Keep going to next photo | Space |
| Set star rating | 1–5 |
| Clear rating | 0 |
| Flag as pick | P |
| Flag as reject | X |
| Clear flag | U |
| Close cull mode | Esc |

Setting a rating or a flag **advances** to the next photo; clearing one does not, so you can re-judge
in place. The digits **6–9** are deliberately swallowed inside Cull Mode so they cannot set a
background layer's opacity behind the overlay.

### File

| Action | Shortcut |
| --- | --- |
| New document | Cmd/Ctrl+N |
| Open file | Cmd/Ctrl+O |
| Save project | Cmd/Ctrl+S |
| Export for Web | Shift+Cmd/Ctrl+E |

### Edit

| Action | Shortcut |
| --- | --- |
| Cut pixels | Cmd/Ctrl+X |
| Copy composite | Cmd/Ctrl+C |
| Copy editor handoff pack | Shift+Cmd/Ctrl+H |
| Paste or place image | Cmd/Ctrl+V |
| Undo | Cmd/Ctrl+Z |
| Redo | Shift+Cmd/Ctrl+Z |
| Redo alternate | Ctrl+Y |

Paste is handled by the browser's own paste event rather than by the keymap: the app looks for an
image file on the clipboard and places it as a layer, or opens it when no document exists. A clipboard
without an image is left alone.

### Select

| Action | Shortcut |
| --- | --- |
| Select all | Cmd/Ctrl+A |
| Deselect | Cmd/Ctrl+D |
| Invert selection | Shift+Cmd/Ctrl+I |
| Toggle quick mask | Shift+Q |

Shift+Q is GIMP's own Quick Mask binding and needs an open document.

### Layer

| Action | Shortcut |
| --- | --- |
| New layer | Shift+Cmd/Ctrl+N |
| Duplicate layer | Cmd/Ctrl+J |
| Group layer | Cmd/Ctrl+G |
| Merge down | Cmd/Ctrl+E |
| Set layer opacity | 1–9, 0 |

Bare digits set the active layer's opacity: **1**–**9** give 10%–90%, **0** gives 100%.

### View

| Action | Shortcut |
| --- | --- |
| Fit on screen | Cmd/Ctrl+0 |
| Actual size | Cmd/Ctrl+1 |
| Zoom in | Cmd/Ctrl++ |
| Zoom out | Cmd/Ctrl+- |
| Show or hide rulers | Cmd/Ctrl+R |
| Show or hide guides | Cmd/Ctrl+; |
| Show or hide pixel grid | Cmd/Ctrl+' |
| Compare effects before and after | Y |
| Hold to peek before effects | \ |
| Zen mode (distraction-free) | F |

**Y** toggles a persistent Before/After split; **\\** is held, not toggled — release it and the canvas
returns. While peeking, a label reads *Before effects · release \ to return*. The peek is also cleared
if the window loses focus or the tab is hidden, so a chord that steals focus cannot strand you in it.

### Tools

| Tool | Shortcut |
| --- | --- |
| Move | V |
| Free transform | Cmd/Ctrl+T |
| Marquee | M |
| Lasso | L |
| Magnetic lasso | Shift+W |
| Magic wand | W |
| Crop | C |
| Brush | B |
| Pencil | N |
| Eraser | E |
| Gradient | G |
| Bucket fill | Shift+G |
| Clone stamp | S |
| Healing brush | J |
| Dodge / Burn | O |
| Sponge | Shift+O |
| Blur / Sharpen | Shift+U |
| Smudge | U |
| Liquify | Shift+L |
| Text | T |
| Pen | P |
| Direct Selection | A |
| Shape | Shift+P |
| Color picker | I |
| Zoom | Z |
| Hand | H |

Pressing **M** while the Marquee is already active cycles its shape between rectangle and ellipse.
Toolbar buttons announce themselves to screen readers as *"<Tool> tool, shortcut <key>"*.

### Brush and Color

| Action | Shortcut |
| --- | --- |
| Brush size down | [ |
| Brush size up | ] |
| Brush hardness down | Shift+[ |
| Brush hardness up | Shift+] |
| Swap foreground/background | X |
| Default colors | D |

Brush size steps adapt to the current size: 1 px below 32, 5 px from 32 to 95, 10 px at 96 and above,
clamped to 1–512. Hardness moves in 5% steps, clamped to 0–100.

### One more global key

**Space**, held, temporarily pans the canvas. Release to return to the active tool. The cheat sheet
lists it under **Canvas and Pointer**.

---

## Chords that look like collisions but are not

Several letters mean one thing bare and something else with the command modifier. This is
intentional and worth memorising:

| Bare | With Cmd/Ctrl |
| --- | --- |
| **D** — default colors | **Cmd/Ctrl+D** — deselect |
| **X** — swap colors | **Cmd/Ctrl+X** — cut pixels |
| **J** — healing brush | **Cmd/Ctrl+J** — duplicate layer |
| **G** — gradient | **Cmd/Ctrl+G** — group layer |
| **T** — text tool | **Cmd/Ctrl+T** — free transform |
| **E** — eraser | **Cmd/Ctrl+E** — merge down |
| **N** — pencil | **Cmd/Ctrl+N** — new document |
| **0**–**9** — layer opacity | **Cmd/Ctrl+0** / **Cmd/Ctrl+1** — fit / actual size |

Note also that **Ctrl+Y** is redo on every platform, but **Cmd+Y** is not — on macOS use
**Shift+Cmd+Z**.

Bare **Alt/Option** chords are unclaimed by the editor keymap — an Alt keystroke without the command
modifier is passed over. That is why the palette's pin (Option+S) and the Agent Run set (Option+R,
Option+F, Option+P, Option+S, Option+K) can safely live there without shadowing an editor shortcut.

---

## Where shortcuts stop working, on purpose

Four boundaries absorb keystrokes. Each is deliberate, and knowing them saves a lot of confusion.

**You are typing.** Shortcuts do not fire while focus is in a text input, number input, select, or
contenteditable element. That includes **Cmd/Ctrl+K**: the palette shortcut is global everywhere
*except* inside an editable control, so it never steals the chord from a rich editor.

**A dialog, menu, or listbox owns the keyboard.** Elements inside `dialog`, `alertdialog`, `menu`,
`menuitem`, `listbox`, `option`, `treegrid`, `row`, or any `combobox` are treated the same way —
those surfaces run their own key models. (The combobox does not have to be open: the boundary is the
role, not its expanded state.)

The Layers list is the one qualified case. It keeps the single-letter tool shortcuts to itself — a
focused row runs its own model for bare keys — but **command chords** now cross the boundary, so
**Cmd/Ctrl+Z**, **Cmd/Ctrl+K** and **Cmd/Ctrl+S** work with a layer row focused. Selecting a layer
used to disarm every chord until you clicked the canvas again.

**The Project Hub is open.** The editor surface is unmounted, so hub-focused keystrokes cannot flip
zen mode, swap colors, pick a tool, or set a layer's opacity behind the hub. Only four things stay
live: **Cmd/Ctrl+K**, **Cmd/Ctrl+N** (new document, without Shift), **Shift+Cmd/Ctrl+P**, and **?** /
**F1**. Every other editor command remains listed in the palette so it stays discoverable, but shows
the reason *Continue editing before using this command*.

**The Agent Run or Automation workspace has focus.** These surfaces are fenced off completely: the
global editor keymap hands the whole event over rather than acting on it. That is what stops a bare
letter typed into the goal field from switching the editor's tool, and what stops Cmd/Ctrl+Z there
from undoing the document behind the workspace. It also means Cmd/Ctrl+K does not open the palette
from inside them.

### Escape has an order

When several things could respond to **Esc**, they are resolved outermost-last:

1. An effect **solo preview** exits first.
2. Then the **Before/After comparison** (whether toggled or peeking).
3. Then **Zen mode**.
4. If none of those is active, Esc falls through to the canvas tools' own handling.

Annotation placement and Pixel Provenance placement also cancel on Esc while they are armed.

---

## Keys owned by a focused control

Some keys belong to whatever you have focused rather than to the app.

- **The tool rail**: **Up/Down**, **Home** and **End** explore tools; **Enter** or **Space** chooses
  one. **Escape** returns to the current visible canvas without switching tools. Merely browsing
  tools preserves an unfinished path or boundary. The More Tools menu keeps its own navigation.
- **A canvas guide** (focusable with the Move tool active): arrow keys nudge it, **Shift+arrow** moves
  10 pixels, **Delete** removes it. The canvas states this in its own instructions: *Focus a guide to
  nudge it with arrow keys, hold Shift to move 10 pixels, or press Delete to remove it. Hold Alt while
  moving a layer to bypass guide snapping.*
- **The Before/After divider**: arrow keys move the split by 1%, **Shift+arrow** by 10%, **Home** and
  **End** send it to the far left and far right, **Esc** leaves the comparison entirely, and
  double-clicking recentres it at 50%.
- **The on-canvas text editor**: **Esc** cancels the edit, **Cmd/Ctrl+Enter** commits it.
- **History rows**: focusing a row with Tab scrubs that past state onto the canvas as a preview.
  Moving focus away restores the live canvas; nothing is committed. See the history chapter.

---

## The Agent Run shortcut set

Agent Run has its own full-height workspace with three regions — **Ask**, **Watch**, **Decide** —
and a **Ledger** drawer along the bottom. Reach it from the **Ask** button in the top bar (accessible
name **Open Ask**) or **Window ▸ Panels ▸ Ask…**, then, in Ask, **More Options ▸ End Ask &
Open Agent Run**. Opening it changes exactly one thing: the workspace opens. It does not switch
you to the Pro workspace, does not force the panel dock open, and does not rearrange your panels.
Closing it changes exactly that one thing back; your dock and panels are untouched throughout, and
Essentials stays Essentials.

Its shortcuts are a separate, self-contained set. They are matched on the *physical* key rather than
the produced character, so an Option chord on macOS still works even though it rewrites the character
(Option+R would otherwise arrive as `®`).

| Phase | Action | macOS | Other |
| --- | --- | --- | --- |
| Before the run | Prepare the exact preview when it is the next primary action | ⌘↩ | Ctrl+Enter |
| Before the run | Prepare or refresh the exact local preview | ⌥P | Alt+P |
| While the run is working | Stop the active run | ⌥S | Alt+S |
| When a proposal is waiting for you | Approve the proposal under review | ⌘↩ | Ctrl+Enter |
| When a proposal is waiting for you | Start over instead of approving | ⌥R | Alt+R |
| When a proposal is waiting for you | Move focus to the reject-with-feedback field | ⌥F | Alt+F |
| In an open sheet | Return from the open Compare Options sheet | Esc | Esc |
| Any time | Open this shortcut list | ⌥K | Alt+K |

Note that **?** is *not* rebound inside Agent Run — the cheat sheet there is on Option/Alt+K so that
**?** keeps one meaning everywhere in the app.

### The Agent Run cheat sheet

The **Keyboard Shortcuts** button inside the workspace (or Option/Alt+K) opens **Agent Run Keyboard
Shortcuts**. Its rows are generated from the same binding table the keystrokes are resolved from, so
it cannot document a shortcut that does not exist or omit one that does. It is grouped by phase in run
order — before the run, while it works, when a proposal is waiting, in an open sheet, any time — so
reading it top to bottom is the keyboard path through a run.

Each row states whether it is usable *right now*, in words rather than by dimming alone: a row that is
currently dead reads **Not available right now**. The dialog's description is explicit about what
these keys are and are not:

> These shortcuts are live only while the Agent Run panel has focus, and never while you are typing in
> a field. Each one stands for a control on this panel; none of them approves, consents, or starts
> anything on its own.

and, at the foot of the sheet:

> A shortcut whose control is unavailable right now does nothing at all; it never queues an action
> for later.

Each binding stands for a button that already exists on the panel, and it is inert whenever that
button would be. Approving with ⌘↩ / Ctrl+Enter is the same gesture as clicking Approve; it does not
bypass a preview, a consent step, or a budget. **Stop** binds only to stopping an in-flight run — the
control's other face, *Clear Run & Receipts*, is deliberately unreachable from the keyboard.

Shortcuts also refuse in several situations rather than guessing: while an input method composition is
in progress, on an auto-repeat from a held key (so a held key cannot re-approve or re-stop), when the
focused element is a text field, and when the focused element belongs to a modal.

### Other keys inside the workspace

On narrow viewports where Agent Run is presented as a sheet over the canvas, **Esc** on the sheet's
own chrome closes it — but not from inside the run surface, where Esc keeps its local meaning.

---

## What can go wrong

**Cmd/Ctrl+K does nothing.**
Focus is in an editable control, a dialog, a menu, or a listbox, or it is inside the Agent Run /
Automation workspace. Click the canvas or the palette launcher in the top bar instead.

**A shortcut typed nothing but the tool changed.**
You were outside a text field. Single-letter tool shortcuts are live any time focus is not in an
editable control — this is why the Agent Run workspace declares a keymap boundary around itself.

**The command I searched for is greyed out.**
Read the badge on the row. The reasons are specific sentences — *Open or create a document before …*,
*Unlock the active layer before …*, *Make a selection before …*, *Automation is already focused*. The
footer repeats it for the highlighted row: *<title> unavailable - <reason>*. A disabled command is not
deferred; it will not run later.

**Every editor command in the palette says "Continue editing before using this command".**
The Project Hub is open. Return to the editor with **Shift+Cmd/Ctrl+P**, or pick one of the hub-safe
commands (New, Open, Open Recent, Open Folder, the workspace switches, and Help).

**Undo did nothing.**
Same three boundaries: focus is in a text control that owns its own undo, the Project Hub is open, or
focus is inside the Agent Run / Automation workspace, which must never undo the isolated editor
document.

**My pins or recents disappeared.**
Both live in this browser's local storage. Clearing site data removes them. If storage is unavailable,
full, or blocked, writes are skipped silently on purpose — running a command is never allowed to fail
because a pin could not be saved. **Clear** in the Recent row also removes recents deliberately.

**I pressed a digit and the layer went semi-transparent.**
Bare digits set the active layer's opacity. Use **Cmd/Ctrl+0** and **Cmd/Ctrl+1** for fit and actual
size. Inside Cull Mode the digits mean ratings, and 6–9 are swallowed so they cannot reach the layer.

**An Agent Run shortcut did nothing.**
Its gate is closed in the current state. Open **Option/Alt+K** and look for **Not available right
now** beside that row. Held keys are also ignored, as is any keystroke while an IME composition is in
progress or while focus is in a field or a modal.

**The Before-effects view is stuck.**
`\` is hold-to-peek. It also clears when the window loses focus or the tab is hidden. If a persistent
split is on screen, that is **Y**; press **Y** again or **Esc**.

---

## Boundaries and cross-references

- Nothing in this chapter needs a network. The palette, the shortcut map, favorites, and recents all
  work in a fully offline build.
- The **Agent Run** UI ships in the default build. Its optional local companion is a separate,
  development-only boundary, and the `agentic` artifact has distinct BYO-key consent controls: what
  is documented above is the workspace's keyboard surface, not a claim
  about what any provider-backed run can do. For the authoritative statement of Agent Run's authority,
  budgets, and refusals — including outcome repair under ADR 0026 — see
  [Capability Matrix](../CAPABILITY_MATRIX.md).
- The palette exposes **more** commands than the agent-facing catalog does. Human-only commands, such
  as annotation placement and visibility, stay in the palette for you and are withheld from the
  automation registry.
- Shortcut labels are derived from the platform at load time; there is no user-facing rebinding
  surface. The map above is the whole map.

Related reading: [Overview and first run](overview.md) · [Project Hub](project-hub.md) ·
[History, undo, and the visual scrubber](history-and-undo.md) ·
[Pixel provenance inspector](provenance-inspector.md) · [Manual index](README.md) ·
[Capability Matrix](../CAPABILITY_MATRIX.md)
