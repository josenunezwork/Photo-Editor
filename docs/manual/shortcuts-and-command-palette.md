# Shortcuts and Search Commands

**Quick start:** press `Cmd/Ctrl+K`, search for the command by name, read any disabled-state explanation, and press Enter only after the active document and layer meet its preconditions.

Almost everything in GIMPshop Web has three ways in: a menu item, a keyboard chord, and a row in Search Commands. This chapter is the reference for the second and third. It covers how to open and
drive the palette, how search and ranking actually work, how to pin and clear commands, the complete
keyboard map as the app itself publishes it, the places where shortcuts deliberately stop working,
and keyboard focus in Ask.

Everything here is local. Your pinned favorites and recent-command list are stored in this browser
on this device and are never uploaded.

---

## Two things, one command list

**Search Commands** (the command palette, called "the palette" below) and the **menu bar** are not two catalogs. The palette is built by walking
the menu tree that the menu bar renders, then adding the tools, the Color Picker tool-option presets,
and every look, layer-style, and Type Style preset — including the ones you saved yourself. A command
that exists in a menu exists in the palette under the menu's name as its group, with the same label,
the same enabled state, and the same reason when it cannot run.

That has a practical consequence: **the total number of commands is not a fixed number.** It changes
with your saved presets and with which surface is on screen. The app tells you the live figure in two
places — the palette launcher's spoken name (*Open Search Commands, N commands, shortcut Cmd+K*; its tooltip reads *Search Commands (Cmd+K)*) and
the palette itself, which states the count once: the **All N** chip, and the page bar
(*Showing 1–60 of N*) when the results run past one page.

---

## Opening Search Commands

Three ways, all equivalent:

- **Cmd+K** (macOS) / **Ctrl+K** (Windows, Linux). In an open menu it takes the words you typed there along.
- The launcher in the top bar. On wide windows it is a box labeled **Search Commands**, with the
  shortcut printed on the right. Below the
  `lg` breakpoint it collapses to a magnifier button.
- **Edit ▸ Search Commands…**

**Esc** closes it, and so does the **×** button in the palette's header; the **Esc** key printed
beside that **×** is the palette's only Esc hint. Cmd/Ctrl+K does *not* close
an open palette: the chord is deliberately refused whenever focus sits in an editable control or
inside a `dialog`, and the open palette is both — its search box has focus the moment it opens.

The palette opens differently in the two workspaces. In Pro it is a dense browser over everything. In
Essentials it opens on an outcome-first home. Both search the same list.

### Essentials: the Search Commands home

With Essentials active, no query typed, and contextual suggestions available, the palette opens on a
card grid instead of a result list:

- **Start here** before any document is open — Open, New, and the guided sample.
- **Start your canvas** on a freshly created blank canvas.
- **Suggested next** once you are editing, with at most three cards.

Each card names the real command, gives a one-line reason, and shows the command's group — plus its
shortcut when it has one.
Press **↓** to step into the cards and the arrow keys to move
between them (**↑** from the first returns to the search box), use **Tab**, or start typing to switch
straight to the full searchable list. The footer says so: *Arrow keys to choose, Enter to run*.

The Pinned and Recent rows are hidden before a document is open. Recents still influence ranking as
soon as you type.

[![Essentials Search Commands showing contextual next-action cards over the sample document](../screenshots/command-center.jpg)](../screenshots/command-center.jpg)

<sub>Outcome-first home on an editable text layer · type to search the full catalog or Tab through the suggested actions · click for full resolution</sub>

### Pro: the palette home

With no query typed, Pro shows, in order: your **Pinned** row, your **Recent** row, and a row of
starter searches — **Adjust**, **Select**, **Layers**, **Filters**, **Text**, **View**, **Export** — each with a live result count. Essentials' equivalent starter chips are outcome
phrases instead: **Enhance**, **Remove object**, **Crop**, **Add text**, **Export**.
The starter row appears only when there is no pinned, recent or previous-search row, and it offers only
searches that find at least one command you can run now.

Below that, the list is a browse of every command: recent ones first, then each menu under its own
heading, then **Unavailable**.

Clicking a starter chip fills the search box with its query (`layer`, `export for web`, and so on)
and returns focus to the input.

---

## Searching

Search **Open Documents** to reach the document finder from the editor, Hub or Zen. The command
only opens navigation input. Search there, inspect results with Up/Down, then press Enter to request
the selected tab. A refused switch keeps the finder and your search available.

Type anything. Letters match when they run together or start words, so `nl` finds *New Layer* and
`expim` finds *Export Image* (the legacy phrase `export for web` also still matches through its
alias). Several words may come in any order and may name the menu or the tool: `blur gaussian`,
`filter blur`, `text tool` and `invert selection` all find their command. *Colour*, *grey* and
*centre* work as well as the American spellings the commands use. Scoring rewards, in rough order of
weight: a match at the very start of the label, a match at the start of a word, whole words, and runs
of consecutive characters; it penalizes large gaps and mildly prefers shorter labels.

Each command is matched against three things, in this order of preference:

1. **Its title.** Title hits are strongly preferred, and the matched characters are highlighted in the
   row.
2. **Its group** — the owning menu, or one of the synthetic groups: `Tools`, `Tool Options`,
   `Look Presets`, `Layer Effects Presets`, `Type Style Presets`.
3. **Its hidden aliases.** A curated synonym table maps command titles to words people actually type:
   `resize` reaches Image Size, `grayscale` reaches Black & White and Desaturate, `black and white`
   reaches Black & White, `brightness and contrast` reaches Brightness-Contrast, `mirror` reaches
   Flip Horizontal, `negative` reaches Invert, `demo` reaches the Try Sample commands. Explicit
   alias words are preferred before partial or fuzzy fallback (so `text` does not pull in texture
   filters), and the partial fallback runs only when no title matches at all (so `exp` lists
   Exposure and the Export commands, not every command with an alias containing *exp*), and `blur` prefers **Gaussian Blur** regardless of recent brush use (while explicit
   brush requests still find **Blur / Sharpen Brush**). The word
   *and* is read as the ampersand and the slash the menu titles use, so typing a command's name the
   way you say it finds it. When a match
   came from an alias rather than the visible label, the row shows, after its title, *matches “<word>”*
   (the whole alias word, even when you typed part of it) so you can see why it surfaced. Alias matching is token-aware: a precise multi-word query such
   as `css handoff` or `isolated group mode` matches the curated phrase rather than scattering its
   letters across unrelated commands, so the fuzzy subsequence rule above is what drives short
   abbreviations, not phrases.

Outcome phrasing works too. Searches such as `brighten photo`, `remove selected object`,
`add headline`, `crop photo`, and `export for web` find the corresponding live commands and keep
their current enabled or unavailable state; a remove-object search also surfaces **Lasso** when a
selection has to be made first.

### Everyday words, drafts and tool commands

Try “too dark”, “less yellow”, “pink tint”, “richer colors”, “lift the shadows” or “noir with
vignette”. A supported on-device request offers a **Draft** row: choose it to open the draft in
Ask, then decide with **Keep**. An exact command match can appear before that draft. Some
requests instead offer **Continue in Ask…**, with no chip; that route fills Ask's
composer for you to send. Existing unsent words or pending work are preserved.

For a direct tool, try “rotate left”, “crop to square”, “crop 16:9”, “remove the background” or
“marketplace images”. Ask and Search Commands share these everyday tool aliases. Crop presets
open a centered frame for review and **Apply crop**; they do not crop immediately. Commands that
change the photo immediately carry **Applies**. Check that distinction before choosing a row.
Use [Ask](ask.md) for the supported phrases and [Crop presets](transform-and-crop.md#crop-presets-from-ask-or-search-commands)
for all ratios.

An **exact title match** stays first and selected with its reason even when it is currently
unavailable. Pressing Enter or clicking an unavailable command runs nothing and says why at the foot of the
list: *“Undo” can’t run now: Nothing to undo.*
Otherwise results are sorted by how directly the words name the command: first a title where your
letters start the title or one of its words, a shortcut, or a curated phrase; then a whole alias
word; then a mid-word title hit, the group, or part of an alias word. Within each of those, a command
with its own reason not to run comes **after the ones that can**, then the stronger score decides. When the first row is in the first of
those classes it is selected even if unavailable, so its reason shows; otherwise the first runnable
row is selected.

Each row names its place in the menus (**View › Appearance**) and its shortcut. A panel is listed once,
under one name: **Show History Panel** while it is hidden, **Go to Layers Panel** (with **Hide Layers
Panel**) while it shows. The appearance rows read **Light Appearance**, **Dark Appearance** and
**Follow System Appearance**; the one in use says *Already in use*.

Rows print the same plain words as the menus (**Local Contrast**, **Rotate Layer 90° Left**, **Copy
Full Editor Report**). The registered names those commands keep for Ask, recipes and pins
(**Adaptive Equalize (CLAHE)**, **Rotate Layer 90° CCW**, **Copy Editor Handoff Pack**) still find
them, and the row then shows *matches “clahe”*. Recently used commands get a small
ranking bonus that decays with age. The visible list holds **60** rows per page, but the complete
filtered corpus is retained: **Next** and **Previous** make results beyond the first page reachable.
The count always covers the full filtered corpus, not merely the visible page, and appears once.
The **All N** chip carries the count; the footer carries none. When the results run past one page,
the page bar above the list adds *Showing 1–60 of N* with **Previous** and **Next**.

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

- A badge naming why it matched: **Title match**, **Alias: <word>**, or **<Group> match**.
- A count: the **All N** filter chip is the one visible count. Screen readers hear *N results* or *N results, M unavailable*.
- **Filter chips**: **All** and up to the four largest matching groups that hold two or more results,
  each with its own count (no chips when fewer than two groups do). Click one to restrict the list to
  that group; its chip stays while it is chosen. Typing anything new clears the filter.

If that group later has no matches, it stays selected with an empty result. Use **Show All** to
broaden the search explicitly, or type a new query.

### When nothing matches

A slip in a longer word is read as the nearest command word: `gausian blur` lists Gaussian Blur, with
*Showing results for “gaussian blur”* under the search field.

Otherwise the list is replaced by **No commands match “<query>”.**, the line *Try a shorter word, such as “blur” or
“export”.* (the same in both workspaces) and a **Clear Search** button.

### Requests in Search Commands

A supported on-device request, such as “make the whole photo warmer”, gets a **Draft** row titled
with the planned change. Enter opens Ask and prepares the draft on the photo. **Keep** is still
required to change the document; the palette sends nothing to a provider. The row comes first
unless a command directly matches the words, in which case it follows that command. On a paged
list it stays at the end.

Other request sentences can offer **Continue in Ask…**, with *Enter to draft
in Ask* in the footer. This opens Ask with the words in the composer, without sending. Existing unsent words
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

Disabled commands stay in the results. They are dimmed, marked `aria-disabled`, and carry
the reason in plain words — sentences like *Open or create a document first* or *Unlock the
active layer before aligning it*. A command with no stated reason reads **Unavailable**. When commands wait on an open document or on
the editor, one line under the search field says so for all of them.

You can still arrow onto a disabled row, and the footer explains it by reading the reason alone (or *Unavailable* when none is stated).
Enter does nothing there. A disabled command is not a queued command; nothing happens later.

With a chip focused, typing goes back to the search box.

Unavailable pinned and recent commands also remain reachable with Tab so you can read their reason,
shortcut, and group. Clicking or pressing Enter or Space on these chips keeps the palette open
without running or recording the command. While the Project Hub is open, specific prerequisites
remain visible; a general editor-only command explains whether you need a document or need to
return to the editor. Opened on the Hub with nothing typed, Search Commands lists only what runs
there, and the line under the search field counts the rest (*450 more commands need an open
document. Type to find one.*); any typed word finds them again.

### Pinning

Pinning is the palette's persistent shortlist.

- **Pointer:** click the star at the right edge of a result row. It shows on pinned rows, on the highlighted row, and when you point at it.
- **Keyboard:** press **Option+S** (macOS) / **Alt+S** (Windows, Linux) with a row highlighted. The
  footer's Pin button shows the same key.
- **Footer control:** the button at the right of the footer toggles the active row and reads **Pin**
  or **Pinned**, followed by its key (`⌥S` on macOS, `Alt+S` elsewhere).

Pinned commands appear in the **Pinned** row at the top of the Pro palette when the search box is
empty, newest pin first. Up to 24 pins are stored; up to 12 are shown in the row. Pins survive across
sessions in browser local storage (`gimpshop.favoriteCommands.v1`). If storage is unavailable, pinning
silently does not persist — running commands is never blocked by a failed pin.

### Recents

Every command you run from the palette — including a contextual card in Essentials — is recorded.
Up to 20 ids are kept (`gimpshop.recentCommands.v1`); the four most recent appear as chips in the
**Recent** row, each showing its shortcut or its group.

**Clear Recent** at the right end of the Recent row removes the history and returns focus to the search box.
Its tooltip is *Clear recent commands*.

### Keys inside the palette

| Action | Key |
| --- | --- |
| Open the palette | Cmd/Ctrl+K |
| Close | Esc |
| Move through results | ↑ / ↓ |
| First / last result | Cmd/Ctrl+Home / Cmd/Ctrl+End |
| Move between result pages | Next / Previous, or ↑ / ↓ at a page boundary |
| Run the highlighted result | Enter |
| Pin or unpin the highlighted result | Option+S / Alt+S |
| Move between cards on the Essentials home | Arrow keys, or Tab / Shift+Tab |

---

## The keyboard-shortcuts cheat sheet

Press **?** (Shift+/) or **F1** from anywhere, or choose **Help ▸ Keyboard Shortcuts**. The dialog
detects which screen you are on (**Editor**, **Ask**, **Project photos**, **Project Hub**, **Quick Look**,
**Checking photos**, or **Review**) and opens with focus already in a **Search shortcuts** field. A
context switcher lets you browse **Editor**, **Ask**, and **Project photos** (plus the active screen if
different), and the subtitle and search counter report how many rows are shown for that context.
Searching checks both the action name and the key chord, so
`Cmd+E` and `merge` both find Merge Down; matching a section title shows that whole section.
Searching also accepts a key's spoken name: `escape` finds the rows the sheet prints as **Esc**, and
`option` finds the ones it prints as **Alt**. A single character is read as a key (`b` finds Brush and
Color Balance), and several words match in any order.

With no match the dialog shows *No shortcuts match “<query>”.* with a **Clear Search** button. When
another screen has the key, a button such as **Show 1 in Project photos** goes there with your words kept.
Beside matches on this screen, **Show 2 more in Project photos** does the same for keys this screen does not list. Close it with **Close**, **Esc**, or the **×** button.

Chords are labeled for your platform: every `Cmd` becomes `Ctrl` on non-Apple platforms (and macOS
renders Apple modifier glyphs in the dialog chips). Assistive
technology gets both forms, so a screen reader announces primary chords with either modifier.

---

## The full keyboard map

These are the sections the cheat sheet publishes across the editor and its screen contexts.

### General

| Action | Shortcut |
| --- | --- |
| Open Ask | Cmd/Ctrl+/ |
| Preferences | Cmd/Ctrl+, |
| Keyboard shortcuts | ? |
| Keyboard shortcuts (alternate) | F1 |
| Go to notifications, and back | F8 |

In the editor a bare **/** opens Ask too. The sheet prints a second key beside the first: **?** / **F1**, and
the two Redo chords.

In the desktop app the **Preferences** row reads **Power**: there **Cmd+,** opens the Power screen.

Each shortcut is listed in one section: the palette's chord is under **Search Commands** and
Project Hub's under **Project Hub**.

### Canvas and Pointer

| Action | Shortcut |
| --- | --- |
| Hold to pan the canvas | Space+drag |
| Use a tool once: the tool before comes back when you let go | Hold its key, use it on the photo |
| Constrain move to axis | Shift+drag |
| Nudge the layer, crop, selection or focused gradient handle | Arrow keys |
| Nudge by 10 px | Shift+Arrows |
| Apply Free Transform | Release drag |
| Apply a crop or path, or finish Free Transform | Enter |
| Cancel a crop, path, lasso, or active transform drag | Esc |
| Put the gradient handles away and keep the gradient | Enter / Esc |
| Remove the last lasso point | Delete / Backspace |
| Remove the focused gradient color stop | Delete / Backspace |
| Delete the focused guide | Delete / Backspace |
| Leave Zen mode | Esc |
| Join to the last stroke with a straight line | Shift+click |
| Zoom in or out with any tool while Space is held | Cmd/Ctrl+click / Alt+click |
| Move the layer with a paint or selection tool in hand | Cmd/Ctrl+drag |
| Copy the layer as you move it | Alt+drag |
| Set the clone or heal source | Alt+click |
| Sample the opposite color target | Alt+click |
| Sample color with Eyedropper while painting or filling | Alt+click |
| Zoom out with the Zoom tool | Alt+click |
| Bold or italic while typing text on the photo | Cmd/Ctrl+B / Cmd/Ctrl+I |
| Move the text you are typing | Cmd/Ctrl+drag |
| Zoom smoothly with the Zoom tool | Alt+drag |
| Put the view back during a Zoom tool drag | Esc |
| Zoom and pan the canvas by touch | Pinch or drag with two fingers |

Brush, Pencil, Bucket Fill, and Gradient also support **Alt/Option-click** on the canvas as a
temporary Eyedropper to sample the foreground color without changing tools, mutating pixels, or
writing History.

Brush, Pencil, Eraser, Clone, Healing Brush, Dodge / Burn, Sponge, Blur / Sharpen and Smudge also support **Shift-click** with a mouse or pen to connect from the last
confirmed stroke endpoint. Hold Shift to see the guide; Space-pan hides it. It does not supply keyboard-only segment placement. See
[Connecting straight strokes](painting.md#connecting-straight-strokes) for scope and current
acceptance limits.

### Project Hub

| Action | Shortcut |
| --- | --- |
| Open or close Project Hub | Cmd/Ctrl+Shift+P |
| Find a project or photo | / |
| Move between hub sections | Arrow keys |
| Jump to first or last section | Home / End |
| Move through search results | ↑ / ↓ |
| Open search result | Enter |
| Clear or close search | Esc |

Cmd/Ctrl+Shift+P is the "Project" mnemonic because Shift+Cmd/Ctrl+H — the natural "Hub" chord — is
already taken by **Copy Full Editor Report** (Search Commands also finds it by its registered name, **Copy Editor Handoff Pack**). The same route is on **Window ▸ Project Hub**.

### Document Tabs

These bare keys apply while focus is inside the document tab strip:

| Action | Shortcut |
| --- | --- |
| Switch to the previous or next document tab (wraps) | ← / → |
| Switch to the first or last document tab | Home / End |
| Move the focused document tab left or right | Shift+← / Shift+→ |
| Close the focused document tab | Delete / Backspace |
| Open the focused document tab’s menu | Shift+F10 |

### Search Commands

Cmd/Ctrl+K opens the palette, which owns five keys of its own. Arrow keys walk the results and Enter runs the active one;
Alt+S pins or unpins it without leaving the keyboard; Cmd/Ctrl+Home and Cmd/Ctrl+End jump to the first and last
result, while the bare keys stay with the text caret; Esc closes the palette.

| Action | Shortcut |
| --- | --- |
| Open Search Commands | Cmd/Ctrl+K |
| Move through results | ↑ / ↓ |
| Run the active result | Enter |
| Pin or unpin the active result | Alt+S |
| Jump to first or last result | Cmd/Ctrl+Home / Cmd/Ctrl+End |
| Close Search Commands | Esc |

### Cull

Cull is the keyboard-first review overlay, opened from a project's **Cull** button in the Project
Hub. Its keys are its own; the editor keymap does not apply.

| Action | Shortcut |
| --- | --- |
| Previous or next photo | ← → |
| Next photo | Space |
| First or last photo | Home / End |
| Next unflagged photo | Shift+→ |
| Rate, then next photo | 1–5 |
| Clear rating | 0 |
| Pick, then next photo | P |
| Reject, then next photo | X |
| Clear flag | U |
| Undo last mark | Cmd/Ctrl+Z |
| Zoom to 100% | Z |
| Keep 100% between photos | L |
| Compare two photos | C |
| Choose the other photo in Compare | ↑ / ↓ |
| Swap the two photos in Compare | S |
| Choose which photos to go through | F |
| Photo Info | I |
| Show these keys | ? |
| Close Cull | Esc |

Setting a rating or a flag **advances** to the next photo in single view; clearing one does not, so you can re-judge
in place. Clicking **Pick** or **Reject** moves on too; clicking a star stays. The digits **6–9** are deliberately swallowed inside Cull so they cannot set a
background layer's opacity behind the overlay.

### Ask

These keys act while focus is in Ask, its draft bar, or the engine's result review (`/` also focuses
the request box from anywhere outside typing). After a click on the photo, letters and digits are the editor's
tool keys, with Ask open too; press **/** or click the box to type to Ask:

| Action | Shortcut |
| --- | --- |
| Open Ask | Cmd/Ctrl+/ |
| Go to the request box | / |
| Send the request | Cmd/Ctrl+Enter |
| Keep the draft or result | K · Enter in the empty request box |
| Discard the draft or result; with none, leave the request box or the Send card | Esc |
| Hold to see Before | H |
| Next or previous look, option or set photo | ] [ |
| Show or hide outlines under the pointer | Cmd/Ctrl+Shift+O |
| Turn Brush on or off | Cmd/Ctrl+Shift+B |

### File

| Action | Shortcut |
| --- | --- |
| New canvas | Cmd/Ctrl+N |
| Open file | Cmd/Ctrl+O |
| Save | Cmd/Ctrl+S |
| Save Project As | Shift+Cmd/Ctrl+S · Alt+Cmd/Ctrl+S |
| Export Image | Shift+Cmd/Ctrl+E · Alt+Shift+Cmd/Ctrl+S |
| Quick Export | Shift+Cmd/Ctrl+' |

### Edit

| Action | Shortcut |
| --- | --- |
| Cut pixels | Cmd/Ctrl+X |
| Copy selected area (the whole image when nothing is selected) | Cmd/Ctrl+C |
| Copy adjustments | Shift+Cmd/Ctrl+C |
| Paste adjustments | Shift+Cmd/Ctrl+V |
| Copy full editor report | Shift+Cmd/Ctrl+H |
| Paste or place photo | Cmd/Ctrl+V |
| Paste into the selection | Alt+Shift+Cmd/Ctrl+V |
| Transform again / on a copy | Alt+Cmd/Ctrl+T / Alt+Shift+Cmd/Ctrl+T |
| Clear selected pixels | Delete |
| Fill selection or layer with foreground color | Alt+Backspace |
| Fill selection or layer with background color | Cmd/Ctrl+Backspace |
| The same two fills, keeping what is transparent | Alt+Shift+Backspace / Shift+Cmd/Ctrl+Backspace |
| Fill with a color, black, white, gray or what is around | Shift+Backspace |
| Undo | Cmd/Ctrl+Z · Alt+Cmd+Z on a Mac |
| Redo | Shift+Cmd/Ctrl+Z |
| Redo alternate | Ctrl+Y |

Paste is handled by the browser's own paste event rather than by the keymap: the app looks for an
image file on the clipboard and places it as a layer, or opens it when no document exists. Pixels copied
from the same photo land where they came from. Anything else lands in the middle of the selection, or of
the part of the photo on screen, scaled down only when it is larger than the photo. A clipboard
without an image is left alone.

### Image

| Action | Shortcut |
| --- | --- |
| Image size | Cmd/Ctrl+Alt+I |
| Canvas size | Cmd/Ctrl+Alt+C |
| Levels adjustment | Cmd/Ctrl+L |
| Curves adjustment | Cmd/Ctrl+M |
| Hue-Saturation adjustment | Cmd/Ctrl+U |
| Color Balance adjustment | Cmd/Ctrl+B |
| Invert colors | Cmd/Ctrl+I |
| Desaturate | Shift+Cmd/Ctrl+U |
| Black & White adjustment | Alt+Shift+Cmd/Ctrl+B |
| Auto Levels | Shift+Cmd/Ctrl+L |
| Auto Contrast | Alt+Shift+Cmd/Ctrl+L |
| Auto Color | Shift+Cmd/Ctrl+B |
| Content-Aware Scale | Alt+Shift+Cmd/Ctrl+C |
| Repeat last filter with the same settings | Cmd/Ctrl+F |

### Select

| Action | Shortcut |
| --- | --- |
| Select all | Cmd/Ctrl+A |
| Select none (deselect) | Cmd/Ctrl+D |
| Reselect the last selection | Shift+Cmd/Ctrl+D |
| Invert selection | Shift+Cmd/Ctrl+I |
| Quick mask | Shift+Q |
| Feather the selection | Shift+F6 |
| Refine the edge of the selection | Alt+Cmd/Ctrl+R |
| Select the bright parts (luminosity) | Alt+Cmd/Ctrl+2 |
| Select the outline of a shape | Cmd/Ctrl+Enter |
| Switch an active Marquee between rectangle and ellipse | M |
| Add to, subtract from or intersect a selection | Shift+drag / Alt+drag / Shift+Alt+drag |
| Draw a marquee with equal sides, or from its center | Shift+drag / Alt+drag |
| Move a marquee or lasso outline while drawing it | Space+drag |
| Snap a Polygon Lasso edge to 45° | Shift+click |
| View layer mask alone | Alt+click mask |
| Enable or disable layer mask | Shift+click mask |
| Mask to selection (replace / add / subtract / intersect) | Cmd/Ctrl+click / Cmd/Ctrl+Shift+click / Cmd/Ctrl+Alt+click / Cmd/Ctrl+Shift+Alt+click mask |
| Layer alpha to selection (replace / add / subtract / intersect) | Cmd/Ctrl+click / Cmd/Ctrl+Shift+click / Cmd/Ctrl+Alt+click / Cmd/Ctrl+Shift+Alt+click layer thumbnail |
| Copy mask to another layer | Alt+drag mask |
| Duplicate a layer where you drop it | Alt+drag layer |

**Cmd/Ctrl-click** also works on a **pixel layer thumbnail** in the Layers panel to load that layer's
alpha as a selection (with the same Shift / Alt / Shift+Alt combine modifiers) without switching the
active layer. With a layer mask targeted, `\` toggles rubylith; with pixels targeted it retains the
before-effects hold-to-peek behavior.

Shift+Q is GIMP's own Quick Mask binding and needs an open document.

### Layer

| Action | Shortcut |
| --- | --- |
| New layer | Shift+Cmd/Ctrl+N |
| New layer without the dialog | Alt+Shift+Cmd/Ctrl+N |
| New layer via copy (duplicates the layer when nothing is selected) | Cmd/Ctrl+J |
| New layer via cut: moves the selected pixels to their own layer | Shift+Cmd/Ctrl+J |
| Group selected layers | Cmd/Ctrl+G |
| Ungroup layer | Shift+Cmd/Ctrl+G |
| Move layer down | Cmd/Ctrl+[ |
| Move layer up | Cmd/Ctrl+] |
| Move layer to bottom | Shift+Cmd/Ctrl+[ |
| Move layer to top | Shift+Cmd/Ctrl+] |
| Select layer below | Alt+[ |
| Select layer above | Alt+] |
| Add the layer below or above to the selected ones | Alt+Shift+[ / Alt+Shift+] |
| Select the bottom or top layer | Alt+, / Alt+. |
| Stamp the visible layers into a new one | Alt+Shift+Cmd/Ctrl+E |
| Stamp the selected layers into a new one | Alt+Cmd/Ctrl+E |
| Lock or unlock transparent pixels | / |
| Create or release clipping mask | Cmd/Ctrl+Alt+G |
| Merge down | Cmd/Ctrl+E |
| Move through the layer list without selecting | Cmd/Ctrl+Arrows |
| Add or remove the focused layer from the selection | Space |
| Open a group, or go to the focused layer’s controls | → |
| Close a group, or go to its parent group | ← |
| Go back from a layer’s controls to its row | Esc |
| Go from Search layers to the first match | ↓ |
| Make the first match in Search layers active | Enter |
| Move through channels or history bookmarks | ↑ / ↓ |
| Open the focused layer’s menu | Shift+F10 |
| Rename focused layer | F2 / Enter |
| Delete focused layer | Delete / Backspace |
| Set layer or active paint tool opacity | 1–9, 0 |
| Next or previous layer blend mode | Shift++ / Shift+- |
| Blend mode by its Photoshop letter (M Multiply, S Screen, O Overlay, N Normal, and so on) | Alt+Shift+letter |
| Select every layer | Cmd/Ctrl+Alt+A |

Bare digits set the active paint or fill tool's opacity when one is active, or the active layer's
opacity otherwise: **1**–**9** give 10%–90%, **0** gives 100%, and two quick digits give the exact figure
(**4** **5** is 45%). **Shift** with the digits does the same for a paint tool's flow.

### View

| Action | Shortcut |
| --- | --- |
| Fit on screen | Cmd/Ctrl+0 |
| Actual size | Cmd/Ctrl+1 · Alt+Cmd/Ctrl+0 |
| Zoom in | Cmd/Ctrl++ |
| Zoom out | Cmd/Ctrl+- |
| Show or hide rulers | Cmd/Ctrl+R |
| Show or hide guides | Cmd/Ctrl+; |
| Show or hide pixel grid | Cmd/Ctrl+' |
| Snap to guides | Shift+Cmd/Ctrl+; |
| Show or hide the Layers panel | F7 |
| Show or hide the Color panel | F6 |
| Show or hide the outline of the selection | Ctrl+H, on a Mac too |
| Compare Before and After | Y |
| Hold to see Before; with a mask targeted, show its overlay | \ |
| Hold to see Before for the selected adjustment only | Shift+\ |
| Two Up: another open document beside this one | Shift+Y |
| Zen mode (distraction-free) | F |

**Y** toggles a persistent Before/After split; **\\** (on pixels) and **Shift+\\** (for the selected
adjustment) are held, not toggled — release to return. While peeking, the photo is labeled *Before*. The peek is also cleared if the window loses focus or the tab is hidden, so a
chord that steals focus cannot strand you in it.

### Project, Quick Look, Checking, and Review contexts

When you press **?** inside a project page, Quick Look, the check strip, or Review, the dialog shows
the keys that work on that screen. Its subtitle reads *Keys for <screen>*, and the search field
counts the rows once:

- **Project photos**: Arrow keys (move), Home / End (first/last), Shift+Arrows (extend selection),
  Space (Quick Look), Enter (open in editor), F2 (rename), I (Photo Info), 1–5 (rate), 0 (clear the rating), P (pick),
  X (reject), U (clear the flag), Cmd/Ctrl+A (select all photos shown), Shift+Cmd/Ctrl+I (invert the
  selection), Esc (clear the selection), / (find a photo), B (hold to see originals while
  results show), G (make the selected photos one product, in **By Product** view), Cmd/Ctrl+Z (undo last
  project change), Shift+Cmd/Ctrl+Z (redo it).
- **Quick Look**: Arrow keys (previous/next), 1–5 (rate), 0 (clear the rating), P (pick), X (reject), U (clear the flag),
  Z (fit/actual size), B (before/after), I (Photo Info), Space or Esc (close), ? (shortcuts).
- **Checking photos**: O (use original), L (leave out), Shift+O / Shift+L (apply to all held for
  the same reason), A (fix with Ask), Arrow keys / J / K (previous/next), U (undo), Esc (close).
- **Review photos**: J / K (next/previous), Home / End (first/last), Enter (inspect), H (set aside, or bring back), X (fix menu), Space
  (tick a photo that needs a check).
- **Review inspector**: Enter (keep), F (fit/actual size), Arrow keys (move around the photo), B (before/after), S (split view), G
  (guides), A (move on after each Set Aside), J / K (next/previous), H (set aside, or bring back), R (swap sides with
  pinned Reference), E (open in editor), ? (shortcuts), Esc (close). Review is a dialog, so Search
  Commands, Ask and Preferences keys do nothing there and are not listed.

### Tools

| Tool | Shortcut |
| --- | --- |
| Move | V |
| Free transform | Cmd/Ctrl+T |
| Marquee | M |
| Lasso | L |
| Magnetic lasso | Shift+W |
| Magic wand | W |
| Quick selection | Q |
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

**Shift** with the letter of the tool in hand goes on to the next tool in the same place in the rail: Brush and
Pencil, Healing Brush and Clone, Bucket and Gradient. From Move it picks Free Transform, which is the way to it in a
browser tab that keeps **Cmd/Ctrl+T** for itself.

Pressing **M** while the Marquee is already active cycles its shape between rectangle and ellipse.
Toolbar buttons announce themselves to screen readers as *"<Tool> tool, shortcut <key>"*.

### Brush and Color

| Action | Shortcut |
| --- | --- |
| Brush size down | [ |
| Brush size up | ] |
| Size, hardness and tips of the brush in hand | Right-click |
| Previous or next brush tip; with Shift the first or last | , / . |
| Resize the brush on the photo; drag up or down for hardness (Control on a Mac too) | Ctrl+Alt+drag |
| Brush hardness down | Shift+[ |
| Brush hardness up | Shift+] |
| Set brush flow | Shift+0–9 |
| Swap colors | X |
| Reset colors | D |

Brush size steps adapt to the current size: 1 px below 10, 2 px from 10, 5 px from 30, 10 px from 100, 20 px from 200 and 50 px from 500,
clamped to 1–1000. Hardness moves in 5% steps, clamped to 0–100.

**Ctrl+Alt+drag** (Control+Option on a Mac; Alt with the right button also works) changes the brush on
the photo. Drag sideways for size, up for a harder edge or down for a softer one. The ring stays put and
shows the new brush as you drag; **Esc** puts the old one back. It works with every tool that shows a
brush ring, changes no pixels and adds no Undo step.

### One more global key

**Space**, held, temporarily pans the canvas. Release to return to the active tool. **Caps Lock** swaps the
brush ring for a fine crosshair. The cheat sheet
lists them under **Canvas and Pointer** and **Brush and Color**.

---

## Chords that look like collisions but are not

Several letters mean one thing bare and something else with the command modifier. This is
intentional and worth memorizing:

| Bare | With Cmd/Ctrl |
| --- | --- |
| **D** — default colors | **Cmd/Ctrl+D** — deselect |
| **X** — swap colors | **Cmd/Ctrl+X** — cut pixels |
| **J** — healing brush | **Cmd/Ctrl+J** — layer via copy |
| **G** — gradient | **Cmd/Ctrl+G** — group layer |
| **T** — text tool | **Cmd/Ctrl+T** — free transform |
| **E** — eraser | **Cmd/Ctrl+E** — merge down |
| **N** — pencil | **Cmd/Ctrl+N** — new canvas |
| **0**–**9** — layer or active paint tool opacity | **Cmd/Ctrl+0** / **Cmd/Ctrl+1** — fit / actual size |

While you type text on the photo, **Cmd/Ctrl+B** and **Cmd/Ctrl+I** turn bold and italic on and off
instead of opening Color Balance or inverting colors.

Note also that **Ctrl+Y** is redo on every platform, but **Cmd+Y** is not — on macOS use
**Shift+Cmd+Z**.

Aside from **Alt+[** and **Alt+]** (select the layer below or above) in the global keymap and
**Alt+Backspace** (fill selection or layer with foreground color) on the canvas, bare **Alt/Option**
chords are unclaimed — other Alt keystrokes without the command modifier are passed over.
That is why the palette's pin (Option+S) and other focused controls can safely live there without
shadowing an editor shortcut.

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

The Layers and History lists are qualified cases. Both let **command chords** cross the boundary, so
**Cmd/Ctrl+Z**, **Cmd/Ctrl+K**, and **Cmd/Ctrl+S** work with a layer or history row focused. Focused
Layers rows also pass unclaimed single-letter tool shortcuts through (and `\` when targeting a layer
mask) while keeping row navigation and opacity keys local.

**The Project Hub is open.** The editor surface is unmounted, so hub-focused keystrokes cannot flip
zen mode, swap colors, pick a tool, or set a layer's opacity behind the hub. Only a small allowlist
stays live: **Cmd/Ctrl+K**, **Cmd/Ctrl+/**, **Cmd/Ctrl+,**, **Cmd/Ctrl+N** (without Shift),
**Cmd/Ctrl+O**, **Cmd/Ctrl+S** (when a project photo is open), **Cmd/Ctrl+Shift+P**, and **?** /
**F1**. Every other editor command remains listed in the palette so it stays discoverable, but dimmed, with
one line above the results: *Dimmed commands work in the editor.* The row's tooltip and the footer give
its reason, *Return to the editor first*. With no document open the line reads *Dimmed commands need an
open document.* and the reason *Open or create a document first*.

**Automation or Ask has focus.** The Automation and Creative Studio workspaces are fenced off
completely so keys there cannot mutate the editor behind them. While **Ask** is open, editable
fields keep all typing keys, non-editable controls keep **?** / **F1** available across Ask states
(including drafts, set review, and engine tasks) alongside Ask's own review keys, and editor command
chords (such as **Cmd/Ctrl+Z** and **Cmd/Ctrl+K**) are shared while Ask sits beside the live photo
without an active draft, set review, or engine task.

### Escape has an order

When several things could respond to **Esc**, they are resolved outermost-last:

1. An effect **solo preview** exits first.
2. Then the **Before/After comparison** (whether toggled or peeking).
3. Then **Mask View** (when no active canvas gesture claims Esc first).
4. Then **Zen mode**.
5. If none of those is active, Esc falls through to the canvas tools' own handling.

Annotation placement and Pixel Provenance placement also cancel on Esc while they are armed.

---

## Keys owned by a focused control

Some keys belong to whatever you have focused rather than to the app.

- **The tool rail**: **Up/Down**, **Home** and **End** explore tools; **Enter** or **Space** chooses
  one. **Escape** returns to the current visible canvas without switching tools. Merely browsing
  tools preserves an unfinished path or boundary. The More Tools menu keeps its own navigation.
- **A canvas guide** (focusable with the Move tool active): arrow keys nudge it, **Shift+arrow** moves
  10 pixels, **Delete** removes it. The canvas states this in its own instructions: *Focus a guide to
  nudge it with arrow keys, hold Shift to move 10 pixels, or press Delete to remove it. Hold Cmd or
  Ctrl while dragging a layer, or Alt while dragging a guide, to turn off snapping.*
- **A gradient handle** (on the canvas after a Gradient drag): arrow keys move it, **Shift+arrow** ten times
  as far, **Delete** or **Backspace** removes a color stop while more than two are left, **Enter** opens its color
  if it has one, and **Esc** puts the handles away and keeps the gradient.
- **The Before/After divider**: arrow keys move the split by 1%, **Shift+arrow** by 10%, **Home** and
  **End** send it to the far left and far right, **Esc** leaves the comparison entirely, and
  double-clicking recenters it at 50%.
- **The on-canvas text editor**: **Esc** cancels the edit, **Cmd/Ctrl+Enter** commits it, and
  **Cmd/Ctrl+B** and **Cmd/Ctrl+I** turn bold and italic on and off.
- **The color picker**: **Enter** applies a typed value, and pressed again closes the picker. **Esc** reverts
  a value you are typing, or else closes the picker and puts the old color back.
- **Saved palette swatches**: arrow keys move between colors, **Shift+arrow** moves the color itself.
- **The small preview in a filter dialog**: arrow keys move the area shown at 100%, **Shift+arrow** moves
  it a whole area at a time.
- **History rows**: focusing a row with Tab scrubs that past state onto the canvas as a preview.
  Moving focus away restores the live canvas; nothing is committed. See the history chapter.

---

## Ask and keyboard focus

Open Ask through the top bar, **Window ▸ Ask…**, or Search Commands. While focus is in an editable field or an automation surface, editor shortcuts are fenced to avoid changing the document while you type. See [Ask](ask.md).

## What can go wrong

**Cmd/Ctrl+K does nothing.**
Focus is in an editable control, a dialog, a menu, or a listbox, or it is inside the Ask / Automation surface. Click the canvas or the palette launcher in the top bar instead.

**A shortcut typed nothing but the tool changed.**
You were outside a text field. Single-letter tool shortcuts are live any time focus is not in an
editable control — this is why Ask declares a keymap boundary around itself. A click on the photo takes focus out
of Ask's box and keeps your words; press **/** to go back to it.

**The command I searched for is grayed out.**
Read the reason on the row. The reasons are specific sentences — *Open or create a document first*, *Unlock
the active layer first*, *Automation is already focused*. The
footer repeats the reason for the highlighted row. A disabled command is not
deferred; it will not run later.

**The palette says "Dimmed commands work in the editor."**
The Project Hub is open. Return to the editor with **Cmd/Ctrl+Shift+P**, or pick one of the hub-safe
commands (New Project, Import Folder, New, New from Photos, Open, Open Recent, Review Recovery Copies, Open Folder in Tabs, Prepare Image Sizes, Make Marketplace-Ready Images, Preferences, Appearance, and Help).

**Undo did nothing.**
Same three boundaries: focus is in a text control that owns its own undo, the Project Hub is open, or
focus is inside the Ask / Automation workspace, which must never undo the isolated editor
document.

**My pins or recents disappeared.**
Both live in this browser's local storage. Clearing site data removes them. If storage is unavailable,
full, or blocked, writes are skipped silently on purpose — running a command is never allowed to fail
because a pin could not be saved. **Clear Recent** also removes recents deliberately.

**I pressed a digit and the layer went semi-transparent.**
Bare digits set the active layer's opacity. Use **Cmd/Ctrl+0** and **Cmd/Ctrl+1** for fit and actual
size. Inside Cull the digits mean ratings, and 6–9 are swallowed so they cannot reach the layer.

**An editor shortcut did nothing.** Check whether focus is inside a text field, dialog, menu, or automation surface.

## Boundaries and cross-references

- Nothing in this chapter needs a network. The palette, the shortcut map, favorites, and recents all
  work in a fully offline build.
- Ask provides an on-device editing route; see [Ask](ask.md) for sharing boundaries.

- The palette exposes **more** commands than the agent-facing catalog does. Human-only commands, such
  as annotation placement and visibility, stay in the palette for you and are withheld from the
  automation registry.
- Shortcut labels are derived from the platform at load time; there is no user-facing rebinding
  surface. The map above is the whole map.

Related reading: [Overview and first run](overview.md) · [Project Hub](project-hub.md) ·
[History, undo, and the visual scrubber](history-and-undo.md) ·
[Pixel provenance inspector](provenance-inspector.md) · [Manual index](README.md) ·
[Capability Matrix](../CAPABILITY_MATRIX.md)
