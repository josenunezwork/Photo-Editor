# History, undo, and the visual scrubber

**Quick start:** use Undo (`Cmd/Ctrl+Z`) for the last edit, use the History panel to inspect an earlier state, and save the project for a durable recovery point.

Every edit that changes your document becomes a reversible command on a history stack. This chapter
covers how to move along that stack, how to read the History panel, how to name and return to
states, how to preview a past state without committing to it, and how the memory budget decides how
much history you get to keep.

Everything described here runs entirely in your browser. History, its thumbnails, and its named
bookmarks are never uploaded.

---

## What history is in this app

The history stack does not store a copy of your image for every step. It stores **commands**: each
one knows how to apply itself and how to invert itself. Some commands carry raster snapshots (a
paint stroke snapshots the affected tiles); many carry almost nothing (a layer opacity change stores
the two values).

Three consequences follow, and they explain most of the panel's behavior:

- **History is per document and lives in memory.** Each open tab keeps its own undo timeline, and
  switching tabs preserves it. Closing the document, or reloading the page, ends it.
- **History is not part of your saved file.** Saving a `.gimpshop` project stores the document, not
  its undo stack. The automatic crash-recovery copy deliberately does **not** restore undo
  history — it restores 8-bit visible raster data, masks, selection, and document metadata. Treat it
  as a crash net, not as a substitute for Save Project.
- **Retention is budgeted.** The timeline has a depth limit and a memory limit, and the oldest
  entries are dropped first when either is reached. See [Memory accounting](#memory-accounting).

The timeline always begins with a synthetic first row, **Starting point**. It represents
the state before the first retained command, or the current canvas when no commands remain.
It is row 1; the first retained command is row 2.

---

## Where the History panel lives

| Workspace | Where it is | How to open it |
| --- | --- | --- |
| Pro | Right dock, under **Layers** and above **Color** until you move it | The **History** glyph at the foot of the dock, or **Window ▸ Go to Panel ▸ Go to History Panel** |
| Essentials | The compact **Focus Dock**, as one of four tabs — Layers, Adjust, History, Color | **Window ▸ Panels ▸ History**; a tick marks the tab that is showing |

To give History the whole dock height, use **Window ▸ Go to Panel ▸ Go to History Panel**. In Search Commands (**Cmd/Ctrl+K**), search `focus history panel` — the alias list also matches
`dock`, `undo`, `timeline`, and `edits`.

The panel header carries a **badge** counting the undo steps — for example `12 steps`. Its tooltip gives both counts, for example *12 undo · 3 redo*. With no undo or redo steps the badge is not drawn; the tooltip and
the accessible name still state the counts.

---

## Undo and redo

### Keyboard

| Action | Shortcut |
| --- | --- |
| Undo | **Cmd/Ctrl+Z** |
| Redo | **Shift+Cmd/Ctrl+Z** |
| Redo (alternate) | **Ctrl+Y** |

Press **?** or **F1** anywhere to open the searchable shortcut cheat-sheet; Undo, Redo, and *Redo
alternate* are listed in its **Edit** section.

### Menus

**Edit ▸ Undo** and **Edit ▸ Redo** name the exact step, so the menu reads *Undo Brush stroke* or
*Redo Gaussian Blur* rather than a bare verb. When there is nothing to reverse, the item is disabled
with the reason **Nothing to undo** or **Nothing to redo**.

**Search Commands (Cmd+K) → Step Backward** and **Step Forward** are Photoshop-style aliases for the same two
actions. *Step Forward* also displays the **Ctrl+Y** shortcut.

### Search Commands

Press **Cmd/Ctrl+K** and type `undo` or `redo`. The palette also matches the curated synonyms
`revert`, `back`, `step`, `forward`, and `again`, so `step backward` and `step forward` find the
same commands. `revert` lists **File ▸ Revert to Saved** first; that is also one History step, so Undo reverses it.

### Panel buttons

The top of the History panel has a row of drawn buttons: **Undo**, **Redo**, one that adds a bookmark, **Save
These Steps**, **Record** and, on a short timeline, **Find in History**. The **More
history actions** menu holds **Save These Steps…**, **Copy Summary** and **Clear History…**. **Record** needs an open photo; with none, it is dimmed and its tooltip reads *Open a photo to record steps*. The Undo and Redo tooltips name the step they would act on (*Undo Brush stroke*). When there is nothing
to act on, the button becomes a disabled control that still explains itself: *No edits to undo*,
*No edits to redo*. While a path, lasso or canvas text edit is unfinished, both buttons step that draft, exactly as the keys do. With no document open, each tooltip says so.

### Automation command ids

For scripted or agent-driven use the semantic ids are `editor.edit.undo`, `editor.edit.redo`,
`editor.edit.step-backward`, `editor.edit.step-forward`, `editor.edit.clear-history`,
`editor.edit.copy-history-summary`, `editor.window.toggle-history-panel`, and
`editor.window.focus-history-panel`. Undo and redo are classed as `reversible-edit`; Clear History
is `destructive` and requires confirmation.

---

## Reading the timeline

The scrolling list at the bottom of the panel is the timeline. Each row shows, left to right:

1. **A step number.** *Starting point* is 1; commands count up from 2.
2. **A composite thumbnail** of that state, or a placeholder (see the scrubber section below).
3. **A kind icon** — brush, fill, layer, mask, adjustment, selection, transform, file, or a generic
   fallback. A command can declare its own icon; otherwise the kind is inferred from the command
   label.
4. **The command label**, truncated if long. Effect-parameter edits name both the effect and the
   control that changed (for example, *Gaussian Blur: Horizontal radius*), including slider drags.

A step you kept from Ask shows a sparkle instead of a kind icon. The step on the canvas has an accent
bar and a tinted row. Undone steps are dimmed under one line, *Undone · your next edit removes these*.

Three or more of the same action in a row fold into one row, such as *Brush · 12 strokes*, that you can open.
Press and drag along the timeline and the photo follows; **Escape** goes back to where you started.

Rows behave as buttons. The tooltip includes the step number, complete edit label and action:
*Undo to this step*, *Redo to this step*, or *Current step*. The accessible name includes the label
and action, and the current row is marked `aria-current="step"` for screen readers.

Opening the History panel scrolls the timeline to reveal the marked **Current** row (including edits
made while its tab was hidden) without moving keyboard focus or overriding deliberate timeline or
dock scrolling. Undoing back to the exact opened or saved state clears the tab's unsaved mark, and
redoing marks it unsaved again.

A readout above the timeline keeps the current state number and label visible. If search or kind
filters hide that row, it says so without clearing your filters. State numbers describe the currently
retained timeline; older-state trimming can change them.

### How do I jump to an earlier state?

Click the row. The app steps undo (or redo) one command at a time until that state is installed, so
a jump goes through exactly the same publication path as pressing Cmd/Ctrl+Z repeatedly — nothing is
skipped or applied twice. A jump may be refused or stop before its requested state. The panel keeps
that outcome beside the timeline, and distinguishes an unconfirmed traversal from a confirmed
arrival. The current-state action clears a thumbnail preview and reveals the actual current row;
it does not perform another Undo or Redo. If filters hide that row, the action explains that it
will clear them. Later History changes retire the earlier outcome.

Jumping is not branching: once you are on an earlier state, the rows ahead of you stay available as
**Redo** until you make a new edit. Making a new edit from an earlier state discards the redo
entries permanently, and any resources they owned are released.

---

## The visual scrubber

This is the newest part of the panel. It lets you *look* at a past state without moving to it.

[![Pro History panel previewing an earlier opacity state as a visibly soft enlarged canvas preview](../screenshots/history-scrubber.jpg)](../screenshots/history-scrubber.jpg)

<sub>Two real history steps · earlier opacity state previewed without changing the current revision or undo stack · the current 112 px thumbnail is visibly soft when enlarged · click for full resolution</sub>

### How do I preview a past state?

**Hover** a history row. If a thumbnail for that state is cached, its composite appears over the
canvas; moving the pointer away restores the live canvas. Keyboard focus and arrow navigation browse
rows without previewing or changing the document. **Enter** or **Space** activates the focused row:
it requests the thumbnail preview and jumps to that state. Releasing the key clears that keyboard
preview; the document remains at the state you selected.

While a preview is showing, a polite live-region announcement reads: *Previewing history step:
Brush stroke. Release or move focus away to restore the current canvas.*

### What the preview does and does not touch

The overlay is a rendered image placed above the canvas. It is explicitly view-only:

- It does **not** run undo or redo, and does not change which state is current.
- It does **not** change the document revision, the dirty/save state, the undo or redo stacks,
  recovery data, or project content.
- It is dropped automatically if the active document changes underneath it, and it is cleared when
  the History panel unmounts.

To actually move to the state you are previewing, click the row.

### Where thumbnails come from

Thumbnails are captured from the renderer **only for the state that is currently installed on the
canvas**, and only after the frame has been composited and the browser is idle. There is no
replaying of commands to manufacture an image for a state you are not on — replaying would mutate
the document, which would break the whole point of a non-committing preview.

Practical consequences:

- Thumbnails accumulate as you work. A state you have actually been on gets a picture; states you
  have never occupied since opening the document may not have one.
- Captures are coalesced. During a rapid stream of edits, a queued capture is replaced by the newest
  state rather than piling up, and already-completed thumbnails are kept.
- A capture is discarded if the document or its revision changed while it was being read back.
- Thumbnail identity follows the **command**, not the row index, so a thumbnail survives undo and
  redo of that command rather than being mismatched after the timeline shifts.

Capture parameters from `src/lib/history/historyVisuals.ts` and the canvas capture path cap the longest edge
at 112 px. Completed data-URL thumbnails share a 32 MiB UTF-16 LRU cache; the source does not impose
a separate 48 KB per-thumbnail encode budget or a 64 px minimum edge.

### Placeholder states

When there is no image for a row, the thumbnail slot shows a plain tile instead:

| Tile | Accessible label | Meaning |
| --- | --- | --- |
| Pulsing | *History thumbnail placeholder* | A capture is in flight |
| Plain | *History thumbnail placeholder* | Nothing captured yet for this state |
| Plain | *History thumbnail unavailable* | A capture was attempted and could not be produced |

An *unavailable* result is not permanent: when that state becomes current again, the app clears the
failure marker and lets a fresh capture try once more.

A row with no cached thumbnail simply shows no canvas preview on hover. The panel does not block,
and it does not substitute a different state's image.

### Annotations are never in the thumbnail

Canvas annotations are pinned review notes, not pixels. They do not appear in exports, copied
composites, flattened images, snapshots, **history thumbnails**, or Ask drafts. Adding,
moving, editing, or deleting an annotation *is* undoable — those actions push the commands **Add
annotation**, **Move annotation**, **Edit annotation**, and **Delete annotation** — but toggling
**View ▸ Annotations** changes neither the document nor its history.

---

## Searching and filtering the timeline

With fewer than twelve timeline entries and no active search or kind filter, the search box and
the kind filters wait behind **Find in history** (the magnifier at the end of the button row).
Opening it focuses the search box; closing it clears the search and the kind filter. Typing or
choosing a kind keeps it open. At twelve or more entries, or while a search or filter is active,
search and filters always show.

### Search

The **Search steps and bookmarks** box filters rows by command label, kind and named
bookmark. A matching bookmark includes its step in the timeline, once even if several
names point to it. The bookmark list follows the same filters and shows its matching count
separately from the total count. Searching `mask`
matches rows labeled with "mask" and rows whose inferred kind is mask; searching `tone` or `filter`
matches adjustment-kind rows through their kind synonyms. When a search or filter is active, the box
shows a `matched/total` count. Press plain **ArrowDown** while typing in Search to focus the
current result seat directly, without traversing bookmark controls. This moves focus only; use
**Enter** or **Space** to jump to the focused state.

The box is disabled until there is something to search. With no document its tooltip is *Open or
create a document to search history*. A bookmark makes the initial state searchable even
before the first edit; otherwise an empty timeline asks you to make an edit. Available search
includes labels, kinds and bookmarks.

### Kind filters

Under the search box is a row of drawn quick filters, each with its count: **Transform**, **Layer**, **Selection**,
**Mask**, **Brush**, **Fill**, **Adjust**, **File**. Each chip shows how many steps of that kind
exist; a kind with no steps has no chip (the active chip always shows). Click one to filter; its tooltip switches from *Filter history by transform (4 steps)* to
*Clear transform (4 steps)* while active. Only one kind filter is active at a time, and it combines
with the text search.

A **Clear** chip appears whenever a search or kind filter is active and resets both at once.

### When nothing matches

The list is replaced by an empty state titled **No matching steps**, with the body *No steps
match “blur”. Clear Search to return to the full timeline.* and a **Clear Search** button
that resets the search and the kind filter together.

With no document open, the empty state is titled **No photo open**: *Your edits appear here so you
can go back.* It has no button; the canvas is where you open a photo.

---

## Bookmarks

Saved selections are separate from History bookmarks: **Select → Save Selection**,
Replace and Delete now create ordinary document History entries. Undo/Redo restores only that
document's named-selection records. Compressed buffers retained for those entries count toward
History memory and the saved-selection session limit; permanent History retirement releases them.

The **Bookmarks** section sits below the timeline once you have made an edit. It is a way to name a
point in the timeline and come back to it. Its **About bookmarks** button (?) says what that means:

> A bookmark marks a step in Undo history for this session. It is not a copy of the image.

A bookmark is a pointer into the undo timeline. If that state is trimmed out by the depth or memory
budget, or its branch is discarded by a divergent edit, the bookmark goes with it.

### How do I create one?

1. Press **Add** in the Bookmarks header. The tooltip reads *Add bookmark*.
2. The **Add bookmark** dialog starts with the current state and a pre-filled name such
   as `Bookmark 3` (it skips names already in use). The **Choose a step** list also offers Undo
   and Redo steps, with their state number and command title. Choosing and naming a step leaves
   the canvas as it is now. Nothing is undone or redone.
3. Edit **Name** and press **Add bookmark**. If the document or timeline changes while naming,
   **Refresh steps** keeps your name and follows the chosen step if it is still there. If it
   no longer exists, choose another. Leaving or replacing the document retires review.

A bookmark lasts for the current session. It holds no separate copy of the image and is not a
recovery archive. If that step is trimmed from History or its Redo branch is discarded, the
bookmark is removed.

On success a toast confirms: *Created history bookmark “Before regrade”.*

Limits: **24 bookmarks per document**, names up to **80 characters** with control characters and
runs of whitespace normalized away. From 20 bookmarks the header shows the count, as *20 of 24*. At the limit **Add** is dimmed and reads
*Bookmark limit reached (24). Delete one to add another.* An empty name raises *Enter a bookmark name.*

### How do I use one?

- **Jump**: click the bookmark row. Its subtitle shows the target, for example `Step 5 · Brush
  stroke`, and the row for the current state is marked **Current**. A completed return confirms
  *Jumped to history bookmark “Before regrade”.* Finish an active adjustment in the Adjust panel before
  returning forward. A blocked, partial or unconfirmed return leaves guidance in the panel; inspect
  the current state before trying again.
- **Show step in timeline**: focus and reveal the bookmark’s step in the current timeline without
  returning to it or changing the document. Use the focused row’s Enter/Space action for a separate
  return. If that target is no longer available in the current timeline, the panel explains it.
- **Preview the return**: inspect the intended command interval before making a separate native return,
  as described below. The ordinary row-click return remains available.
- **Rename**: the pencil button opens **Rename history bookmark**; the submit button reads **Save name**. Toast: *Renamed history bookmark to “Before regrade”.*
- **Delete**: the trash button removes it immediately. Toast: *Deleted history bookmark “Before
  regrade”.*

Newest bookmarks are listed first. From the keyboard the list is one Tab stop: **↑** and **↓** change bookmark,
**→** goes to its menu button and **←** back to the bookmark.

### Take one step out, or compare with it

Right-click a row of the timeline, or press **Shift+F10** on it.

- **Take Out This Step** removes one added adjustment, filter or adjustment layer and keeps every step after it. It is a
  new step of its own, so Undo brings it back. Paint, crops, fills and other changes to pixels cannot be taken
  out, because the later steps were made on top of them: go back to an earlier step instead. The row says why when it
  is dimmed, for example *Its layer is locked*.
- **Show as Before** makes the photo at that step the **Before** side of
  [Before and After](canvas-and-view.md#beforeafter-effects-comparison). **Show the Opened Photo as Before**, on the same
  row, goes back to the usual one.

### Reviewing a named return

Choose **Preview the return** from a bookmark's menu to see **Reviewed current state**, **Named destination**
and **Commands in return order**. Undo lists newest commands first; Redo lists them in the order they will be redone.
Pages show at most 50 command labels. An already-current destination needs no steps. This is an
intended sequence, not an image comparison or a guarantee that every command can complete.

**Return to this step** issues one existing native return. Finish an active effect draft first.
Native History can refuse or stop before the destination; the outcome shown distinguishes reaching
the named state from a refused/stopped or unconfirmed return. No automatic retry or compensating
Undo follows uncertainty. Inspect the actual state before reviewing another return.

If History or the bookmark changes before submission, **Review Current History** refreshes the same
surviving bookmark. A removed or replaced bookmark requires another explicit choice; a replacement
with the same identifier is not silently adopted. Document or presentation departure retires review.

After settlement, **Show Current State** reveals and focuses the current timeline state without
redoing anything. When filters hide it, the action becomes **Clear Filters and Show Current State**.
Later edits can change that state; the outcome shown describes the attempt, not a permanent
destination. A failed reveal leaves guidance for inspecting the timeline directly. The interval
surface loads on first use; loading or dismissal does not redo commands or restore pixels.

### When bookmarks disappear

Bookmarks are reconciled against the live timeline continuously. When one can no longer be resolved,
it is removed and a status line appears in the History Bookmarks section:

> Removed 2 history bookmarks because the marked step is no longer in History.

This happens when the marked command was trimmed away, when its branch was discarded by a new
edit from an earlier state, when history was cleared, and — importantly — **after a page reload**.
Bookmark records are written to browser local storage under `gimpshop.historyBookmarks.v1`, keeping
the 24 most recently updated documents. Serialized names and anchors have a limit of 262,144
UTF-16 code units across those documents: a larger write is refused, and a larger stored payload
is ignored. Each anchor is nevertheless bound to the in-memory history session. Commands cannot
survive a reload, so stored bookmarks from a previous session are pruned rather than resolved to the
wrong state. If local storage is unavailable, full, blocked, or the new metadata exceeds that limit,
the app preserves earlier stored metadata and keeps the latest names in memory for up to 24 documents. The panel then says *Bookmark names will be lost when you close the app: the browser didn’t let us save them.* The names can survive panel remounts within
that bound, but not a reload. Shortening names or deleting unneeded
bookmarks may allow a later write to fit. Save Project preserves document work, not these anchors.

---

## Saving a reusable treatment

Choose **Save These Steps…** from History's **More history actions** menu. Select **From** and **Through** to review
the steps to save. It starts on every step in History, or, when some of them cannot be repeated on other photos, on the longest
part that can, and says so.
The review lists every unsupported command that blocks saving, along with the emitted steps'
frozen values and replay scope. Several tuning commands may become one step with their final values.

If History changes, **Review Current History** renews the source while preserving your name,
description and surviving endpoint identities. A removed endpoint requires a new explicit choice.
Saving keeps the steps on this device; it does not run them. If the photo belongs to a project,
**Apply to Photos…** then opens **Apply Recorded Steps** on that project, with this photo unticked.

An uncertain save offers **Check Saved Steps** for that exact attempted ID and content.
**Retry This Save** keeps the same identity and frozen content. A conflicting ID or unreadable
library refuses the write. Reading the recipe now does not prove how the original write settled,
and localStorage does not provide a transaction across browser windows.

## Copying a history summary

The **Copy Summary** item in the panel's **More history actions** menu puts a plain-text summary of the timeline on the clipboard, for bug
reports and handoff notes. The same text is available from
**Edit ▸ Share Details ▸ Copy History Summary**, and from
Search Commands by searching `copy history summary` (aliases include `history`, `timeline`,
`undo`, `redo`, `states`, `memory`, `handoff`).

The copied text contains:

```
History summary
Document: <name>
Undo steps: <n>
Redo steps: <n>
Total commands: <n>
Retained memory: <used> / <limit> limit (<percent>)
Max depth: <n> steps
Current step: Step <n> · <label>
Next undo: <label or None>
Next redo: <label or None>

Timeline
Step 1. [undo target] Starting point (file)
Step 2. [current] Brush stroke (brush)
Step 3. [redo target] Gaussian Blur (adjustment)
```

If a search or kind filter is active when you use the **panel's** Copy Summary item, only the visible rows
are exported with their original retained state numbers. An extra line records the scope, for example
`Timeline scope: Filtered timeline
(4/23 rows)`. The success toast then reads *Copied filtered history summary (4 rows).* Unfiltered,
it reads *Copied history summary (22 steps).* The scope count is timeline rows, so it includes the
*Starting point* row; the unfiltered state count is commands only, so it does not.

**Edit ▸ Share Details ▸ Copy History Summary** always exports the full timeline, regardless of
the panel's filters.

If the clipboard write fails, the toast reads *Could not copy history summary.*

---

## Memory accounting

One quiet line under the timeline shows the undo and redo counts and memory, such as
*12 undo · 3 redo* and *Memory 41 MB*.

The Memory readout shows how much is kept, and from half of the limit also the percentage. Its
tooltip gives the limit: *History memory usage: 41 MB of 1.0 GB (4%)*.

GIMPshop Web sizes each document's undo history from your device: between 256 MB and 4 GB, and 1 GB when the browser
does not say how much memory there is. When that fills, the oldest edits are
released to make room for new ones, and you are told once: *Undo history is full — the oldest edits
on this document can no longer be undone.* The Memory readout in the History panel says the same
thing quietly once the meter is nearly full. Clearing history re-arms the message, so you are told
again the next time it happens.

### What counts toward it

| Budget | Default | Notes |
| --- | --- | --- |
| Maximum history depth | **2,000 steps** | Plus the *Starting point* row. Once it is reached, the panel says so under the timeline |
| Maximum retained history memory | **256 MiB to 4 GiB**, by device; **1 GiB** when the browser does not say | Sum of the `memoryBytes` each retained command declares |
| Visual thumbnail cache ceiling | **32 MiB**, and never more than the history budget's unused headroom | Enough for roughly 250 maximum-size thumbnails |
| Visual thumbnail cache ceiling | **32 MiB**, and never more than the history budget's unused headroom | Enough for roughly 250 maximum-size thumbnails |

The Memory readout includes both the command snapshots and the thumbnail cache. The thumbnail cache
only ever competes for whatever bytes the commands are not using: its live ceiling is
`min(32 MiB, history limit − retained command bytes)`. It is a least-recently-shown LRU — showing a
thumbnail refreshes its position, and the oldest entries are evicted first to make room. Thumbnails
never change which commands are admitted or retained.

The thumbnail cache is document-scoped. Switching to a different document drops the previous
document's cache entirely, and clearing history clears it too.

### How trimming works

When a push would exceed the depth limit, the oldest commands are dropped. When it would exceed the
memory limit, the oldest commands are dropped one at a time — but **never the newest one**. The edit
has already been applied to your pixels, so discarding its inverse would leave you with a change you
could not take back. The app keeps that single entry and lets the budget be temporarily exceeded,
then tells you (see below).

Commands that leave history permanently — through depth or memory trimming, through a redo stack
discarded by a divergent edit, or through Clear History — release their GPU snapshot textures at
that moment. Ordinary undo and redo never release them, because they are still needed.

---

## Clearing history

**History panel → More history actions → Clear History…** and **Edit → Clear History** open the same review. It identifies the
document, Undo and Redo counts, and declared retained-command memory. That accounting is not a
promise of an exact GPU-memory release. The review explains that clearing is irreversible, leaves
the current canvas unchanged and removes bookmarks tied to that timeline.

Both confirm with a button labeled **Clear History**. The palette finds this under `clear history`
(aliases `reset`, `undo`, `purge`).

If the timeline changes during review, **Review Current History** captures a new review explicitly.
Changing or replacing documents retires the old review permanently. Confirmation applies only to
the reviewed document and timeline; returning to an earlier tab does not revive it.

If history is already empty but cleanup or notification could not be confirmed, the dialog reports
that distinction. It does not offer an automatic repeat or attempt to restore detached commands.
Other uncertain outcomes remain visible for inspection. Cancel receives initial keyboard focus.
If the review dialog cannot load, a dismissible notice leaves the editor available and no History
clear is submitted. Continuing elsewhere while it is still loading retires that pending review.

Clearing detaches the whole timeline, clears the thumbnail cache, and releases the snapshot
resources those commands owned. Your pixels, layers, and selection are untouched — you simply can no
longer undo them. The panel's Clear History… item is disabled when there is nothing to clear, with the
tooltip *No history to clear*; when there is, the tooltip counts it: *Clear history (12 undo, 3
redo).* In the Edit menu the disabled reason is **No undo or redo history**.

---

## What does and does not create a history step

**Creates an undoable step:** paint and erase strokes, fills and gradients, transforms and crops,
canvas and image size changes, selection operations, layer creation/deletion/reorder/opacity/blend
changes, mask edits, non-destructive effect and adjustment changes, text edits, placing an image,
and annotation add/move/edit/delete. Set-aware actions on a multi-layer selection are **one** history
command for the whole action, and undo restores the exact prior set.

**Does not touch history:** viewport changes (zoom, pan, fit), theme and workspace changes,
Essentials/Pro switching, showing or hiding panels, annotations and layers, folding or opening layer groups, effect **Solo** and effect
**Compare** viewing modes, look-preset previews before you apply them, the pixel provenance
inspector, and the history scrubber preview itself. Switching workspace never changes pixels or
clears history.

### While a path, lasso or text edit is unfinished

Until you finish it, a Pen path, a Polygon Lasso or a Magnetic Lasso takes **Undo** and **Redo**: each press removes or
puts back its last point, and **Edit ▸ Undo** names it (*Undo Pen anchor*, *Undo Lasso point*). The document and this
panel do not change. When no points are left, the next Undo is the document's again.

Text being edited on the canvas works the same way: Undo and Redo, by key, by **Edit** menu (*Undo Text edit*) or by the
panel's buttons, step the typing and styling of that edit only, wherever in the editor you last clicked. With nothing of the edit left to undo, Undo is dimmed
until you apply or cancel the text. Clicking a timeline row, a bookmark, or an **Undo** button in Ask, a notice or the Adjust panel meanwhile asks you to finish the text first,
because the text could not be applied to a different state of the photo. Applying it is one step.

### Ask and history

An Ask draft does not create a History entry. Choosing **Keep** applies the checked edit as an ordinary History command; **Undo** reverses it. See [Ask](ask.md).

---

## What can go wrong

**The edit was too large to keep any earlier history.**
A single edit whose snapshot exceeds the whole memory budget causes every older entry to be trimmed.
A toast appears once: *This edit is too large to keep earlier undo history — only this step can be
undone.* Your latest edit remains undoable; the steps before it are gone. If you expect to work at
this scale, save a project version before the heavy step.

**A snapshot texture could not be released.**
If a GPU resource disposer fails during cleanup, the app reports it locally and continues: *An older
undo snapshot could not be fully released. Your latest edit is still saved.* This is a cleanup
warning, not lost work.

**Cmd/Ctrl+Z did nothing.**
Three deliberate boundaries can absorb it:
- Focus is inside a text field, the inline text editor, or another editable control — that control
  owns its own text-editing undo.
- The **Project Hub** is open. Editor shortcuts are suspended there; only **Cmd/Ctrl+K**,
  **Cmd/Ctrl+/**, **Cmd/Ctrl+,**, **Cmd/Ctrl+N**, **Cmd/Ctrl+O**, **Cmd/Ctrl+S** (for an open project photo), **Cmd/Ctrl+Shift+P**, and **?** / **F1** stay live.
- Focus is inside the Automation or Creative Studio workspace, or an editable field in Ask, which owns its own undo so that
  Cmd/Ctrl+Z there cannot undo the editor document. (Outside editable fields, Ask shares editor command chords.)

**A history row shows `—` and hovering previews nothing.**
No thumbnail exists for that state — either it has never been the current state since the document
opened, or a capture was attempted and could not be produced (the row then reads *History thumbnail
unavailable*). Jump to the state instead; once it is current, a fresh capture is attempted and the
row gets its picture.

**Bookmarks vanished after a reload.**
Expected. Commands do not survive a page reload, so the stored bookmarks cannot resolve and are
pruned with the notice *Removed N history bookmarks because the marked step is no longer in
History.*

**Undo history is missing after a crash restart.**
Also expected. The crash-recovery copy restores visible 8-bit raster data, masks, selection,
and metadata, and explicitly does not restore undo history or promise float precision. A separate
exact raw WebGL checkpoint can restore live texture precision and GPU-backed history after a
**context loss** — but only while its state signature still matches, and that is a different event
from a browser restart.

**The oldest rows quietly disappeared while I worked.** The timeline is capped at 2,000 steps and at its memory budget; the oldest states are trimmed
first. Watch the Memory readout — it adds its share of the limit from 50%, and a warning at 90% — and use **File ▸ Save** in a project photo or Save Project before long bookmark-heavy sessions.

**Bookmark names could not be saved to browser storage.**
Bookmark names normally use browser local storage. If it is unavailable, full, blocked, or the
serialized names and anchors exceed the 262,144 UTF-16 code-unit limit, the app preserves earlier
stored metadata and keeps the latest names in memory. Shortening
names or deleting unneeded bookmarks may allow a later write to fit. The in-memory names cover up to
24 documents across panel remounts. Reloading still removes them,
and browser storage can be cleared outside the app. Save Project preserves document work, not these
bookmark anchors; neither path promises indefinite retention of names.

---

## Boundaries and cross-references

- History, thumbnails, bookmarks, recovery data, and file handles are **never uploaded**, including
  in hosted builds with Cloud backup enabled. Cloud backup covers project metadata and snapshot
  sources; recovery and history-class data stay on the device.
- Per-document **version history** (**Versions** on a project photo, with open-a-copy and restore) is a separate, durable mechanism from the undo timeline. Use it when you need
  a state to survive the session; use history bookmarks for in-session navigation.
- Portable `.gimpshoproj` projects and `.gimpshop` documents do not carry undo history.

Related reading: [Manual index](README.md) · [Capability Matrix](../CAPABILITY_MATRIX.md) ·
[Architecture](../ARCHITECTURE.md) · [ADR 0026 — repair attempts refund on proven
revert](../adr/0026-repair-attempts-refund-on-proven-revert.md)
