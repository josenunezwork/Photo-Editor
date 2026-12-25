# Preferences, the action bar, and handoff

**Quick start:** open **Edit ▸ Preferences…** to change the workspace, use **Window ▸ Reset Workspace** only when the saved layout is unusable, and treat handoff text and notifications as summaries rather than project files.

Four small surfaces that the rest of the manual only mentions in passing: the **Preferences**
dialog, the **next-steps strip** that floats over the canvas in Essentials, the **Editor
Handoff Pack** behind **Shift+Cmd/Ctrl+H**, and the **notification center** behind the bell in the
bottom-right corner.

None of them edit pixels. Preferences changes how the workspace is presented; the action bar is a
shortcut into commands you already have; the handoff pack is a text report about the current state;
the notification center is where messages the app already showed you go to be re-read. On Windows
and Linux, **Cmd** reads as **Ctrl** throughout.

---

## Preferences

### Opening it

Choose **Edit ▸ Preferences…** (**Cmd/Ctrl+,**) from Start or the editor. You can also open **Search Commands**
(**Cmd/Ctrl+K**) and search for **Preferences** under **Edit**. Search also recognizes *settings*,
*options*, *configuration*, and *config*.
In the desktop app **Cmd+,** opens the **Power** screen instead (see [Power](#power)), so the menu row shows no key there and
Keyboard Shortcuts lists the key as **Power**.

The dialog is titled **Preferences**. Close it with **Close** in the footer, the **✕** in the header
(tooltip *Close Preferences (Esc)*), the **Esc** key, or a click outside it. There is no separate
"apply" step — every control takes effect the moment you use it.

[![Preferences dialog showing the workspace, appearance and Ask controls](../screenshots/preferences.jpg)](../screenshots/preferences.jpg)

<sub>Preferences over the layered sample · workspace, appearance and Ask controls · click for full resolution</sub>

Preferences has three sections: **General**, **Ask** and **This device**. General holds four rows:
**Workspace**, **Appearance**, **Show pixel grid** and **Panels and view**. Every control sits at the right edge.

### Workspace

A segmented control, **Essentials** and **Pro**, described everywhere else in the app as:

| Workspace | Description |
| --- | --- |
| **Essentials** | *Shows the core tools and panels. Your photos, history and shortcuts are the same in both.* |
| **Pro** | *Shows every tool, panel and automation. Your photos, history and shortcuts are the same in both.* |

Preferences shows the first sentence for the chosen workspace under the row's name. Each option
carries the part that never changes as its accessible description.

Picking the other workspace switches immediately. The choice is stored on this
device and applied on the next boot.

This is the same switch as the top-bar workspace control and **Search Commands (Cmd+K) → Use Essentials
Workspace** / **Use Pro Workspace**. See
[Overview and first run](overview.md) for what actually differs between the two.

### Appearance

- **Appearance** — a three-way segmented control: **System**, **Light**, **Dark**. On **System** the app
  follows the operating-system preference and re-resolves live when the OS setting changes.
  **View ▸ Appearance** is the same setting, chosen directly.

The theme is saved to this browser's local storage and applied to the page root before the
app paints, which is why there is no flash of the wrong theme on reload. The theme also drives
native form controls and scrollbars, the browser/PWA chrome color, and the WebGL canvas backdrop,
so the solid area around the document matches the surface palette. The accent is
a graphite ink that marks selection, focus, and other state; destructive buttons use a red fill. Fields and segmented controls use a stronger boundary than panel
dividers, making editable controls easier to pick out in either theme.

### Show pixel grid

A switch, reading *Visible at 800% zoom and higher.* It is the same setting as **View ▸ Pixel Grid** and **Cmd+'**.

### Panels and view

**Window ▸ Go to Panel** moves keyboard focus to a panel header or Essentials tab while preserving
the other open panels, Automation, widths and split positions. These same **Go to … Panel** actions
are available in Search Commands. A hidden destination is revealed; on a narrow screen its drawer
opens. Destinations available only in Pro read **in Pro** in the Essentials menu (and **in Pro Workspace** in Search Commands) before switching workspaces.
The existing **Focus … Panel** actions stay in Search Commands to isolate one panel when that is useful.

**Arranging the Pro panels.** Drag a panel's header to put it elsewhere in the column: the others
make way, a line shows where it lands, and **Escape** takes it back. With the header focused,
**Option+Up** and **Option+Down** move it one place. The header's **⋯** menu, also on a right-click,
holds **Hide**, **Fold the Others** and **Reset Panels**.

The row at the foot of the column has one glyph for every panel that is not hidden, named on hover.
A lit glyph is an open panel; click a glyph to open or fold its panel. When a panel you open leaves
too little room, the lowest open panel other than Layers and Adjust folds.

In Pro, a tick in **Window ▸ Panels** means the panel is in the dock, open or folded. Choose a ticked
panel to hide it, and choose it again to bring it back, open, where it was. A command that needs a
hidden panel shows it. Order and hidden panels are saved locally and apply only to Pro.

The row holds one button, **Reset Workspace**, the same as **Window ▸ Reset Workspace**. Rulers and the
panel dock live in **View ▸ Rulers**, **Cmd+R**, and **Window ▸ All Panels** rather than Preferences.

**Reset Workspace** is disabled whenever nothing has drifted, and *Already the default layout.*
appears under the row's name to say so. When it is live, the row reads *Puts panels, rulers,
guides and the pixel grid back to their defaults.* and pressing it opens a confirmation that
names every change it is about to make, for example:

> Reset workspace layout? This will restore panel width to 288 px, expand 2 panels (Layers and
> Adjust), hide rulers, and hide the pixel grid. The current document, layers, and history stay
> unchanged.

The confirm button is labeled **Reset Workspace**. What the reset restores: the panel dock shown,
panel width back to 288 px, the default collapsed/expanded panel set in Pro (Layers and Adjust
expanded; History, Color, Scopes, and Navigator collapsed) or **Layers** as the focused panel in
Essentials, and in Pro the default panel order with no panel hidden — each without rewriting
the other workspace's preserved panel state — rulers and guides on, guide snapping on, annotations
shown, the pixel grid off, the performance HUD hidden, Zen mode off, and the Before/After effects
comparison off with its split centered. It does not change the Essentials/Pro choice, it does not
touch the document, and it does not delete presets or saved colors.

### Ask

| Control | What it does | Equivalent elsewhere |
| --- | --- | --- |
| **Show Ask when a photo opens** | Opens Ask beside imported photos on eligible wide desktops; changing this switch leaves the current layout alone. Sub-description: *Opens Ask beside each photo. Closing Ask turns this off; opening it turns this back on.* | Closing Ask turns it off; manually opening Ask turns it on. [Ask](ask.md#opening-ask) explains session and draft retention |
| **Allow paid images** | Shown in builds with AI providers enabled. Sub-description: *Lets Ask use a paid image service, within your spending limit. Ask names the service that may receive a photo or crop before you send. When off, Ask never uses one. With the image engine on, change the limit from Spending limits… in Ask’s Image Engine panel.* Raising a limit there asks you to confirm the old and new amounts; lowering one does not. | Also adjustable in Ask |

### Power

In the desktop app, the **Ask** section has one more row, *What does the thinking, what makes pictures, and your
accounts.*, with a **Power…** button at its right edge. The button closes Preferences and opens the **Power**
screen, the same one **Settings…** and the engine panel's **Power…** open.

- **Thinking** and **Pictures** are the two large cards. Each names what is used now and what it costs. Click a card to
  see every source, then click one to use it. A source that isn't ready stays in the list with its one next step:
  **Sign In…**, **Add a Key**, **Replace Key** or **Check Again**.
- Choosing a key asks once, saying what it will pay for. **Use This Key** saves the choice and lets the image engine
  spend with that key. Choosing something else, or **Off** for pictures, stops it again. A key used for one of the two
  is never used for the other unless you choose it there too.
- Ask still makes a paid picture only while **Allow paid images** is on, and within your spending limit. While it is off,
  the Pictures card says *Paid images are off in Preferences*.
- When nothing is chosen, one suggestion at the top names a setup from the accounts that are ready. It never suggests a
  key for Thinking. **Use This Setup** chooses it.
- If the image engine has nothing open and hasn't been used for five minutes, it restarts by itself to use the new choice.
  Otherwise the choice is saved and the screen says *Takes effect the next time the engine starts.*
  A Method run or an export in progress counts as open, in any window.
- **Your accounts** shows each AI tool and key with its state. Paste a key and choose **Save**; it stays in this Mac's
  keychain and is never shown again, only its last four characters. **Test** checks a key at no cost.
- **Forget** is in a key's **…** menu and asks first: *Forget the … key on this Mac?* Choose **Forget** to confirm or
  **Don’t forget** (or press **Esc**) to leave the key as it is.
  An engine that is running keeps the key until it restarts. The screen says so, with **Restart Engine**, which restarts it
  only when nothing is open.
- **On this Mac** shows the cut-out helper, with **Start Cut-out Helper** when it is stopped.

### This device

| Row | What it does | Equivalent elsewhere |
| --- | --- | --- |
| **Storage used** | A readout of the space GIMPshop uses on this device and how much it may use: *Projects, recovery copies and app files, not exported photos.* Left out where the browser cannot say | The storage line in a project's details |

### What Preferences persists, and what it does not

| Setting | Survives a reload? |
| --- | --- |
| Workspace (Essentials / Pro) | Yes — saved locally |
| Appearance | Yes — saved locally |
| Show panels, the collapsed/focused panel set, the Pro panel order and hidden panels, panel width | Yes — saved locally |
| The hidden state of the Essentials next-steps strip | Yes — saved locally |
| Show rulers, show pixel grid | Yes — saved locally; malformed or unavailable storage uses the existing defaults |
| Show Ask when a photo opens | Yes — saved locally |
| Allow paid images | Yes — saved locally |

Saved-locally means this browser profile on this device. Nothing here travels in a `.gimpshop`
project file, and nothing here is uploaded. See
[Performance, storage, offline, and privacy](performance-and-privacy.md) for the full storage picture.

---

## The Essentials next-steps strip

A small floating strip over the canvas, one control row high, just above the status bar,
offering up to **six** suggested next commands (its accessible name is **Suggested canvas actions**). It exists
**only in the Essentials workspace** — in Pro it is not hidden but absent, and none of it applies.

### What is in the strip

From left to right:

- The **first suggestion**, with a drawing and its name. Its one-sentence
  rationale, such as *Balance light and contrast.*, is its tooltip and part of
  its accessible name.
- The other suggestions as drawings; each one's name and shortcut are in its tooltip. When the canvas
  is too narrow for all of them, whole suggestions move under **More**; **More** and **Hide**
  stay. With a brush in hand they all wait under **More**.
- **Ask…** — opens Ask on the current photo and
  sends nothing; with a selection active it reads **Ask About This Area…**. It is absent while Ask is
  already open and in builds without Ask; when the canvas is
  narrow, suggestions drop before it does.
- **More** — the remaining steps, then **Search Commands…** (**Cmd/Ctrl+K**). With no steps left over it
  opens Search Commands directly.
- **Hide** — collapses the whole strip.

Collapsed, the strip becomes a single round button; its tooltip counts the steps. Click it
to expand again. Focus moves to the control you just pressed, so the keyboard does not lose its
place across the collapse. Hiding the strip is remembered: it stays hidden the next time you open the
editor until you show it again, and a fresh profile still opens with it visible.

Resting the pointer (or keyboard focus) on an automatic correction, **Vivid Look**, **Add Mask**, **Crop to
Selection** or **Center** for 120 ms previews it on the photo, as the Adjust panel's Looks list does: nothing is written to History, and
moving away restores the exact pixels. Auto Contrast previews the values it would compute from the
layer, so the preview is what a click keeps. Clicking a suggestion runs that command and records it
in the palette's **Recents**, exactly as if you had run it from Search Commands.

### When the bar appears

Seven conditions have to hold at once. Any one of them turns the bar off:

| Condition | Hidden when |
| --- | --- |
| Workspace | You are in **Pro** |
| Document | No document is open |
| Zen mode | Zen mode is on |
| Search Commands | It is open |
| Active tool | **Crop** or **Transform** is active — those tools own the canvas directly |
| Suggestions | The current state produced none |
| A draft on the photo | An Ask draft or engine result is showing and waiting for **Keep** |

It also keeps clear of the right dock while the dock is shown, and of the **Activity** launcher in the corner,
and stops reserving the dock's space at narrow widths where the
dock becomes a drawer.

### How the suggestions are chosen

The latest completed edit helps choose what comes next. The strip avoids offering that same
edit again; **Ask** stays available when it is closed. A draft or reply over the photo makes
the strip step aside. Previewing a suggestion on hover or focus changes no History.

Suggestions are resolved from the live command list by stable command id, and a command that is
currently unavailable is skipped rather than offered grayed-out. The shape of the list depends on
what you are working on:

| Situation | What you get |
| --- | --- |
| No document | **Open**, **New**, **Try Sample** |
| A blank canvas with nothing authored on it yet | **Add Text Layer**, **Place an Image…**, **Fill** (Bucket Fill tool) |
| A selection on an unlocked raster layer | **Content-Aware Fill**, **Add Mask**, **Crop to Selection**, **Invert Selection**, **Deselect**; under More, **Feather…** and **Zoom to Selection** |
| Several layers selected | **Group Layers**, duplicate, show or hide; under More, lock and merge |
| No active layer, or a group is active | **New Layer**, **Add Text Layer**, **Place as Layer** |
| The active layer is locked | **Unlock Layer**, **Duplicate Layer**, **New Layer** |
| A plain raster layer | **Auto Contrast**, **Vivid Look**, **Auto Color**, **Auto White Balance**, **Add Text** |
| A text layer | **Edit Text** (opens the Adjust panel), **Fit to Canvas**, **Center**, **Duplicate**; under More, **Copy Text HTML and CSS** |
| A shape layer | **Fill and Stroke** (opens the Adjust panel), **Center**, **To Selection**, **Duplicate**; under More, **Rasterize** |
| An adjustment layer | **Edit Adjustment** (opens the Adjust panel), **Duplicate Layer**, **New Layer** |

Some steps have a shorter name here than in the menus. **Edit Text**, **Fill and Stroke** and **Edit
Adjustment**, for example, all run **Focus Adjust Panel**.

Four rules layer on top of that. A suggestion that was just run is not offered again while its
change is the newest entry in History (after an undo, or another edit, it returns); the next
suggestion takes its slot. **Content-Aware Fill** is not offered when the selection covers the whole
canvas, because it would have nothing around the hole to sample from. On a fresh blank canvas, saving and photo corrections are
deliberately kept out of the list — they are dead ends as a first step. And once a document has
unsaved changes, **Save Project** joins the row, except for text and shapes, so protecting the work stays one click away.

The list is recomputed as the active layer, selection, lock state, or save state changes, and
nothing is run speculatively to decide it. The blank-canvas "launchpad" has its own advance rules:
tool selection, workspace changes, zoom, guides, selections, layer organization, and saving all keep
it in place; submitting text, completing an image placement, adding a filled layer, or painting
pixels advances it to normal guidance (selecting the Brush leaves it visible until the first
effective stroke). Undoing that first authored content restores the launchpad, and redo advances it
again.

If none of the situational commands are available, the bar falls back to **Add Text Layer**,
**Export Image**, **Quick Export PNG**, and **Fit on Screen**.

---

## The Full Editor Report

One command that copies a plain-text report of the entire current editor state to the clipboard. It
is what you paste into a bug report, a message to a colleague, or a chat with an assistant that
cannot see your screen. It reads state only: it changes no pixels, adds no history entry, and does
not mark the document dirty.

### Two ways to get it

- **Edit ▸ Share Details ▸ Copy Full Editor Report** (Pro menu; Search Commands also finds it as **Copy Editor Handoff Pack**, or by searches such as
  `editor handoff pack` or `review workspace document`)
- **Shift+Cmd/Ctrl+H**

On success a notification says **Copied the full editor report.**

The command works with no document open — the document-specific sections then say *No document
open* rather than being omitted, which is deliberate: the report always has the same shape.

### What is in the pack

The text opens with the line `Editor handoff pack`, then a `Sections:` line naming all seven
sections in order, then the sections themselves:

```
Editor handoff pack

Sections: Workspace, Document status, Navigator view, Layer stack, Active layer, Selection, History
```

| Section | What it carries |
| --- | --- |
| **Workspace summary** | Experience mode; panel dock shown/hidden; panel width (and the default when it differs); in Essentials the **Focus Dock panel**, in Pro the expanded, collapsed, and focused panel lists; **Reset drift** (either `None` or a semicolon-separated list of what a Reset Workspace would do); rulers, guides, guide snapping, effects comparison, pixel grid, and performance HUD |
| **Document status** | Document name, save status, `width x height px @ dpi`, zoom, a structure summary, and estimated memory |
| **Navigator view summary** | Document size, canvas viewport size, zoom, the visible document rect, visible coverage and range, visible origin, and the viewport pan |
| **Layer stack summary** | Canvas size and the counts — total, visible, hidden, locked, groups, collapsed groups, text layers, adjustment layers — the active layer name, then one indented numbered row per layer with its type, state, and per-row metadata |
| **Active layer status** | Name, type, visible/hidden and locked/unlocked, size, position, rotation, opacity, blend mode, and a details line |
| **Selection status** | Either *No active selection*, or: canvas size, bounds, feather, and weighted coverage with a percentage |
| **History summary** | Undo and redo state counts, total commands, retained memory against the limit with a percentage, max depth, the current state, next undo and next redo, then a numbered timeline where each row is tagged `[past]`, `[current]`, or `[future]` |

Everything in the pack is a summary of editor state. It contains no pixels and no file paths.

### If the clipboard is blocked

Browsers can refuse a clipboard write — most often because the page is not focused. When that
happens you get an error notification (*Could not copy the full editor report.*, or, if the browser
reported the focus case, the same sentence plus *Click inside the editor and try again.*) and a
fallback dialog titled **Full Editor Report** opens with the full text so nothing is lost. Its
header shows the size (for example *Clipboard blocked · 214 lines · 8932 characters*), and the
read-only **Report text** field selects all when clicked or focused so you can copy manually.

The dialog has three buttons: **Save Text** downloads the report as a `.txt` file named after the
document (`Campaign Poster.gimpshop` becomes `campaign-poster-handoff.txt`, falling back to
`gimpshop-editor-handoff.txt` when no document is open) and reports **Saved editor handoff text
file**; **Close** dismisses the dialog without copying or saving; and **Copy Again** retries
copying the same report to the clipboard and closes the dialog if it succeeds.

### Smaller status copies

When the whole pack is more than you need, three commands in **Edit ▸ Share Details** (Pro menu; Search Commands in Essentials) copy one
section each:

- **Edit ▸ Share Details ▸ Copy Document Status** (search `doc stats handoff`) — the active
  document's name, save state, size, zoom, layer structure, and memory estimate, for bug reports
  or handoff notes.
- **Edit ▸ Share Details ▸ Copy Active Layer Status** (search `active layer status`) — the
  selected layer's type, state, geometry, opacity and blend mode, and stack details.
- **Edit ▸ Share Details ▸ Copy Selection Status** (search `selection bounds handoff`) — the
  active selection's canvas size, bounds, feather radius, and weighted coverage (see
  [Selections](selections.md)).

---

## The notification center

A message about something you cannot see on screen — an export, a refusal, an error — is a
*notification*. When the result is already in front of you, it is its own confirmation. A notification appears briefly over the canvas, and it is kept in a short local history you can
re-open from the bell.

### Toasts

Notifications appear stacked at the top-center of the canvas area. There are three tones, and the
tone decides both the styling and the least time it stays:

| Tone | Stays at least | Announced |
| --- | --- | --- |
| **Error** | Until you dismiss it | At once |
| **Success** | ~4.2 seconds | When the screen reader is free |
| **Info** | ~5.2 seconds | When the screen reader is free |

A long message stays long enough to read, and one with a button or details stays at least 10 seconds. The
clock stops while the pointer or keyboard focus is on a notification and while the page is hidden. A
message about a lasting condition, such as lost crash protection, stays until the condition ends. Each
message is announced once.

A refusal that asks you to do something first is an **Info** notice, and leaves when you put the tool down.

At most two notifications are shown at once: errors first, though a second error never takes the place of something else that waits, then those with a button, then the newest.
The rest wait in the bell's list. The same message again refreshes its card instead of adding another. Nothing is lost: every notification is in the bell's history either way. The stack
also sits below the selection bar and the zoom readout, so a toast no longer covers their buttons.

Each toast has a **✕** to dismiss it, whose accessible name includes the message text. Some carry an
action button — for example an error that could not open the New Canvas setup offers **Try
Again**. Pressing the action both dismisses the toast and runs the action. Press **F8** to move keyboard
focus to the notification, or to **Recent notifications** when none is showing, and **F8** or **Esc** to
go back. Opening a file raises no toast; it is read aloud and listed in the bell.

### The bell

The bell stands in the bottom-right corner, by the zoom bar, **only while something waits behind it**: a
notice there was no room to show, or one that left before you answered it. **F8** opens the list at any time.

Its tooltip is *Recent notifications* with its key, **F8**, and its accessible name counts what is inside,
e.g. *Recent notifications, 7 total, 2 errors*. A small red count of new errors appears on the
bell when an error arrives, and goes once you open the panel.

Activating it opens a panel headed **Recent notifications**. Anything that needs you, such as a
warning that still holds or a new failure you can act on, comes first under **Needs you**; the rest is newest
first, and unread lines are heavier. Each line has a tone icon, the message, its action if it still applies,
and a relative age. The same message again adds a count (×3) instead of a line. Ages read **Just now**, *3 min ago*, *2 hr ago*, then
*Yesterday*, the weekday, and after a week the date. Hover it for the exact time.
The ages keep up while the panel is open.
Opening the panel moves keyboard focus to its first enabled action, **Copy diagnostics**. The
bell identifies the panel for assistive technology and reports whether it is expanded.
An action that belongs to another document shows again when you return to that document. The panel keeps
every notification of the session.

Three controls in the panel header:

| Control | Tooltip | What it does |
| --- | --- | --- |
| **Copy diagnostics** | *Copy diagnostic details for a bug report* | Writes the diagnostic log — see below |
| **Clear notification history** | *Clear notification history* | Empties the list, closes the panel, and moves focus to the canvas workspace. The bell disappears with it. A warning that still holds stays, with the panel open |
| **Close recent notifications** | — | Closes the panel and returns focus to the bell |

**Esc** also closes the panel and returns focus to the bell, or to where you pressed **F8**; clicking outside it closes it without
moving focus.

After clearing history, a new notification that waits brings back the bell with the panel closed until you
activate it again. The history lives in memory for the life of the tab. Reloading the page empties it.

### Copy diagnostics

**Copy diagnostics** hands you the app's local diagnostic log. It tries the clipboard first and
writes the JSON there; if the clipboard is unavailable it falls back to downloading
`gimpshop-diagnostics.json`. Either way the file never leaves your device — there is no endpoint it
could be sent to.

The log is an in-memory ring buffer of the **50** most recent entries. Five kinds of event are
recorded: uncaught errors, unhandled promise rejections, error-boundary catches, failed module
preloads, and **error-tone notifications only** — success and info notifications are not failures
and are never recorded.

Each entry holds a fixed diagnostic kind, code, and summary, a timestamp, and bounded build
identity. It may also include a recognized error family, such as `TypeError`, and the page’s
HTTP(S) scheme. Free-form messages and stacks are discarded before an entry is retained;
filenames, hostnames, paths, query strings, and fragments are not retained either. The local toast
and notification history still show their original messages so you can act on them.

The envelope adds the app version, build SHA, export time, entry count, and a recognized browser
family and major version when available, instead of the raw user-agent string. The diagnostic log
contains no document pixels or layer contents. Nothing is uploaded automatically.

---

## What can go wrong

**"Reset Workspace is grayed out."** Nothing has drifted from the defaults, so there is nothing to
reset; the dialog says *Already the default layout.* beside the button.

**"I turned the pixel grid on in Preferences and nothing happened."** The grid only draws at **800%**
zoom or higher — the switch says so: *Visible at 800% zoom and higher.*

**"My guides visibility or Performance HUD reset after a reload."** Rulers and the pixel grid are saved
locally, while guides visibility, guide snapping, annotations visibility, the Performance HUD, Zen
mode, and Before/After comparison are session settings and return to their defaults on reload.

**"The next-steps strip vanished."** Several states hide it, and only one of them is a problem: you
switched to **Pro** (where it does not exist), no document is open, Zen mode is on, the command
center is open, the **Crop** or **Transform** tool is active, **Ask** is open without editor panels
visible or an Ask draft or engine result is waiting over the photo, or the current state produced no
suggestions. Press **Hide**'s counterpart — the **3 next actions** pill — if you merely collapsed it.

**"The bar is showing different actions than a minute ago."** That is the design: the suggestions
are recomputed from the active layer, the selection, the tool, and whether the document has unsaved
changes. Once there are unsaved changes, one slot is reserved for **Save Project**.

**"Shift+Cmd/Ctrl+H did nothing."** The global keymap stands down in three places: inside a text
field or rich editor, inside the Automation workspace, and while the **Project Hub** is
open (only the palette, Ask, Preferences, New, Open, Save for an open project photo, the Hub toggle, and the cheat sheet stay live there). Click the canvas
first. Its Search Commands row, **Copy Full Editor Report**, is still listed while the Hub is open, but
disabled with *Return to the editor first*.

**"The handoff pack says 'No document open' everywhere."** It does that on purpose rather than
producing a shorter report — the pack always has the same seven sections. The Workspace section is
still real and still useful.

**"Copying the handoff pack failed."** The browser refused the clipboard write. The
**Full Editor Report** dialog opens with the full text so you can select it manually, or use
**Save Text** to download it, **Copy Again** after clicking inside the page, or **Close** to
dismiss it. If the browser reported the focus case, the error reads *Could not copy the full editor
report. Click inside the editor and try again.*

**"There is no bell in the corner."** Nothing is waiting behind it. The bell appears only for a
notice you have not seen or answered; press **F8** to open the list anyway.

**"My notification history is empty after a reload."** It is per-tab, in-memory state. The
diagnostic log behind **Copy diagnostics** is also in-memory, and also resets on reload — export
it before reloading if you are chasing a bug.

**"Where did Copy diagnostics put it?"** The line under the panel's header says: *Diagnostic details
copied.* means the clipboard, *Diagnostic details downloaded.* means `gimpshop-diagnostics.json` in
your downloads.

**"An error toast won't go away on its own."** Error-tone notifications never auto-dismiss — that is
deliberate, so a failure cannot scroll past unread. Dismiss it with its **✕**.

---

## Boundaries and cross-references

- Nothing in this chapter needs a network. Preferences, the action bar, the handoff pack, and the
  diagnostic log all work in a fully offline build, and none of them upload anything.
- The handoff command and **Shift+Cmd/Ctrl+H** work in both workspaces.
- The **next-steps strip** is Essentials-only in the opposite direction — it does not exist in
  Pro.
- Preferences values are stored per browser profile on this device. They are not part of any project
  file and are not synchronized anywhere.
- For the authoritative statement of what ships versus what is gated — including hosted-only and
  local-development-only surfaces — see [Capability Matrix](../CAPABILITY_MATRIX.md).

Related reading: [Overview and first run](overview.md) ·
[Canvas navigation and view](canvas-and-view.md) ·
[Shortcuts and Search Commands](shortcuts-and-command-palette.md) ·
[Color, profiles, and scopes](color-management.md) ·
[Performance, storage, offline, and privacy](performance-and-privacy.md) ·
[Capability Matrix](../CAPABILITY_MATRIX.md)
