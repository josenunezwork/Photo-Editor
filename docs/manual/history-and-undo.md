# History, undo, and the visual scrubber

**Quick start:** use Undo (`Cmd/Ctrl+Z`) for the last edit, use the History panel to inspect an earlier state, and save the project for a durable recovery point.

Every edit that changes your document becomes a reversible command on a history stack. This chapter
covers how to move along that stack, how to read the History panel, how to name and return to
states, how to preview a past state without committing to it, and how the memory budget decides how
much history you get to keep.

Everything described here runs entirely in your browser. History, its thumbnails, and its named
snapshots are never uploaded.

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
  its undo stack. The automatic crash-recovery checkpoint deliberately does **not** restore undo
  history — it restores 8-bit visible raster data, masks, selection, and document metadata. Treat it
  as a crash net, not as a substitute for Save Project.
- **Retention is budgeted.** The timeline has a depth limit and a memory limit, and the oldest
  entries are dropped first when either is reached. See [Memory accounting](#memory-accounting).

The timeline always begins with a synthetic first row, **Earliest available state**. It represents
the state before the first retained command, or the current canvas when no commands remain.
It is row 1; the first retained command is row 2.

---

## Where the History panel lives

| Workspace | Where it is | How to open it |
| --- | --- | --- |
| Pro | Right dock, in the **Stack, history & color** group, under **Layers** and above **Color** | **Window ▸ Panels ▸ Show History Panel** (the item reads **Hide History Panel** when it is already expanded) |
| Essentials | The compact **Focus Dock**, as one of four tabs — Layers, Inspector, History, Color | **Window ▸ Panels ▸ Open History Panel**; when it is already the active tab the item is disabled with the reason *History is already open in the Focus Dock* |

To give History the whole dock height, use **Window ▸ Focus Panel ▸ Focus History Panel**. In the
command palette (**Cmd/Ctrl+K**), search `focus history panel` — the alias list also matches
`dock`, `undo`, `timeline`, and `edits`.

The panel header carries a **badge** reading `undo/redo` — for example `12/3` for twelve undo states
and three redo states. Its tooltip spells the counts out and appends the history memory percentage,
for example *12 undo states and 3 redo states; history memory 41%*. With no undo or redo states
the badge is not drawn (no `0/0`); the tooltip and the accessible name still state the counts.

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

**Edit ▸ Step Backward** and **Edit ▸ Step Forward** are Photoshop-style aliases for the same two
actions. *Step Forward* also displays the **Ctrl+Y** shortcut.

### Command palette

Press **Cmd/Ctrl+K** and type `undo` or `redo`. The palette also matches the curated synonyms
`revert`, `back`, `step`, `forward`, and `again`, so `step backward` and `step forward` find the
same commands.

### Panel buttons

The top of the History panel has a row of **Undo**, **Redo**, **Clear** and **Copy**, then a **More
history actions** menu holding **Save These Steps as a Recipe…**, then (on a short timeline) **Find
in History**. The Undo and Redo tooltips name the step they would act on (*Undo Brush stroke*). When there is nothing
to act on, the button becomes a disabled control that still explains itself: *No edits to undo*,
*No edits to redo*. With no document open, every one of the four reads *Open or create a document
to …*.

### Automation command ids

For scripted or agent-driven use the semantic ids are `editor.edit.undo`, `editor.edit.redo`,
`editor.edit.step-backward`, `editor.edit.step-forward`, `editor.edit.clear-history`,
`editor.edit.copy-history-summary`, `editor.window.toggle-history-panel`, and
`editor.window.focus-history-panel`. Undo and redo are classed as `reversible-edit`; Clear History
is `destructive` and requires confirmation.

---

## Reading the timeline

The scrolling list at the bottom of the panel is the timeline. Each row shows, left to right:

1. **A state number.** *Earliest available state* is 1; commands count up from 2.
2. **A composite thumbnail** of that state, or a placeholder (see the scrubber section below).
3. **A kind icon** — brush, fill, layer, mask, adjustment, selection, transform, file, or a generic
   fallback. A command can declare its own icon; otherwise the kind is inferred from the command
   label.
4. **The command label**, truncated if long.
5. **A phase badge**: **Current** (with a check icon) for the state on canvas, **Undo** for states
   behind it, **Redo** for states ahead of it. Redo rows are dimmed.

Rows behave as buttons. The tooltip includes the state number, complete edit label and action:
*Undo to this state*, *Redo to this state*, or *Current state*. The accessible name includes the label
and action, and the current row is marked `aria-current="step"` for screen readers.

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

While a preview is showing, a polite live-region announcement reads: *Previewing history state:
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

When there is no image for a row, the thumbnail slot shows a small marker instead:

| Marker | Accessible label | Meaning |
| --- | --- | --- |
| `…` | *History thumbnail placeholder* | A capture is in flight |
| `—` | *History thumbnail placeholder* | Nothing captured yet for this state |
| `—` | *History thumbnail unavailable* | A capture was attempted and could not be produced |

An *unavailable* result is not permanent: when that state becomes current again, the app clears the
failure marker and lets a fresh capture try once more.

A row with no cached thumbnail simply shows no canvas preview on hover. The panel does not block,
and it does not substitute a different state's image.

### Annotations are never in the thumbnail

Canvas annotations are pinned review notes, not pixels. They do not appear in exports, copied
composites, flattened images, snapshots, **history thumbnails**, or Agent Run previews. Adding,
moving, editing, or deleting an annotation *is* undoable — those actions push the commands **Add
annotation**, **Move annotation**, **Edit annotation**, and **Delete annotation** — but toggling
**View ▸ Show/Hide Annotations** changes neither the document nor its history.

---

## Searching and filtering the timeline

With fewer than twelve timeline entries and no active search or kind filter, the search box and
the kind filters wait behind **Find in History** (the magnifier at the end of the button row).
Opening it focuses the search box; closing it clears the search and the kind filter. Typing or
choosing a kind keeps it open. At twelve or more entries, or while a search or filter is active,
search and filters always show.

### Search

The **Search history, kind or snapshot name** box filters rows by command label, kind and named
snapshot. A matching snapshot includes its retained target in the timeline, once even if several
names point to it. The snapshot list follows the same filters and shows its matching count
separately from the total retained count. Searching `mask`
matches rows labeled with "mask" and rows whose inferred kind is mask; searching `tone` or `filter`
matches adjustment-kind rows through their kind synonyms. When a search or filter is active, the box
shows a `matched/total` count. Press plain **ArrowDown** while typing in Search to focus the
current result seat directly, without traversing snapshot controls. This moves focus only; use
**Enter** or **Space** to jump to the focused state.

The box is disabled until there is something to search. With no document its tooltip is *Open or
create a document to search history*. A named snapshot makes the initial state searchable even
before the first edit; otherwise an empty timeline asks you to make an edit. Available search
includes labels, kinds and named snapshots.

### Kind filters

Under the search box is a row of counted quick filters: **Transform**, **Layer**, **Selection**,
**Mask**, **Brush**, **Fill**, **Adjust**, **File**. Each chip shows how many states of that kind
exist; a kind with no states has no chip (the active chip always shows). Click one to filter; its tooltip switches from *Filter history by transform (4 states)* to
*Clear transform (4 states)* while active. Only one kind filter is active at a time, and it combines
with the text search.

A **Clear** chip appears whenever a search or kind filter is active and resets both at once.

### When nothing matches

The list is replaced by an empty state titled **No matching history**, with the body *No history
states match “blur”. Clear search to return to the full timeline.* and a **Clear search** button
that resets the search and the kind filter together.

With no document open, the empty state is titled **No document**: *Open or create a document, then
edits will appear as undoable states.*

---

## Named snapshots

Saved selections are separate from named History snapshots: **Select → Save Selection**,
Replace and Delete now create ordinary document History entries. Undo/Redo restores only that
document's named-selection records. Compressed buffers retained for those entries count toward
History memory and the saved-selection session limit; permanent History retirement releases them.

The **Snapshots** section sits above the timeline. It is a way to name a point in the timeline and
come back to it, and the panel says what that means in one sentence:

> A snapshot names a retained Undo or Redo state for this editor session, not a copy of its pixels.

A snapshot is a pointer into the undo timeline. If that state is trimmed out by the depth or memory
budget, or its branch is discarded by a divergent edit, the snapshot goes with it.

### How do I create one?

1. Press **New** in the Snapshots header. The tooltip reads *Name a retained history state*.
2. The **Create History Snapshot** dialog starts with the current state and a pre-filled name such
   as `Snapshot 3` (it skips names already in use). The **State** chooser also offers retained Undo
   and Redo states, with their state number and command title. Choosing a state keeps the canvas
   where it is; no preview or History replay runs.
3. Edit **Name** and press **Create Snapshot**. If the document or timeline changes while naming,
   **Refresh Retained States** keeps your name and follows the chosen state if it survives. If it
   no longer exists, choose another explicitly. Leaving or replacing the document retires review.

These names mark states retained for the current editor session. They hold no separate raster copy
or recovery archive. If a state is trimmed or its branch is discarded, its snapshot is removed.

On success a toast confirms: *Created history snapshot “Before regrade”.*

Limits: **24 snapshots per document**, names up to **80 characters** with control characters and
runs of whitespace normalized away. The header shows the count as `3/24`. At the limit the **New**
control becomes a disabled control labeled *History snapshot limit reached (24)*; submitting anyway
raises the toast *History snapshot limit reached.* An empty name raises *Enter a snapshot name.*

### How do I use one?

- **Jump**: click the snapshot row. Its subtitle shows the target, for example `State 5 · Brush
  stroke`, and the row for the current state is marked **Current**. A completed return confirms
  *Jumped to history snapshot “Before regrade”.* Finish an active adjustment in the Inspector before
  returning forward. A blocked, partial or unconfirmed return leaves guidance in the panel; inspect
  the current state before trying again.
- **Show State in Timeline**: focus and reveal the snapshot’s currently retained target without
  returning to it or changing the document. Use the focused row’s Enter/Space action for a separate
  return. If that target is no longer available in the current timeline, the panel explains it.
- **Review Return**: inspect the intended command interval before making a separate native return,
  as described below. The ordinary row-click return remains available.
- **Rename**: the pencil button opens **Rename History Snapshot**; the submit button reads **Save
  Name**. Toast: *Renamed history snapshot to “Before regrade”.*
- **Delete**: the trash button removes it immediately. Toast: *Deleted history snapshot “Before
  regrade”.*

Newest snapshots are listed first. With none created, the section reads *No snapshots yet.* beside
**New**.

### Reviewing a named return

Choose **Review Return** beside a snapshot to see **Reviewed current state**, **Named destination**
and **Commands in return order**. Undo lists newest commands first; Redo lists them in replay order.
Pages show at most 50 command labels. An already-current destination needs no replay. This is an
intended sequence, not an image comparison or a guarantee that every command can complete.

**Return to This State** issues one existing native return. Finish an active effect draft first.
Native History can refuse or stop before the destination; the retained result distinguishes reaching
the named state from a refused/stopped or unconfirmed return. No automatic retry or compensating
Undo follows uncertainty. Inspect the actual state before reviewing another return.

If History or the bookmark changes before submission, **Review Current History** refreshes the same
surviving bookmark. A removed or replaced bookmark requires another explicit choice; a replacement
with the same identifier is not silently adopted. Document or presentation departure retires review.

After settlement, **Show Current State** reveals and focuses the current timeline state without
another replay. When filters hide it, the action becomes **Clear Filters and Show Current State**.
Later edits can change that state; the retained result describes the attempt, not a permanent
destination. A failed reveal leaves guidance for inspecting the timeline directly. The interval
surface loads on first use; loading or dismissal does not replay commands or restore pixels.

### When snapshots disappear

Snapshots are reconciled against the live timeline continuously. When one can no longer be resolved,
it is removed and a status line appears in the Snapshots section:

> Removed 2 history snapshots because the marked state is no longer retained.

This happens when the marked command was trimmed away, when its branch was discarded by a new
edit from an earlier state, when history was cleared, and — importantly — **after a page reload**.
Snapshot records are written to browser local storage under `gimpshop.historyBookmarks.v1`, keeping
the 24 most recently updated documents. Serialized names and anchors have a limit of 262,144
UTF-16 code units across those documents: a larger write is refused, and a larger stored payload
is ignored. Each anchor is nevertheless bound to the in-memory history session. Commands cannot
survive a reload, so stored snapshots from a previous session are pruned rather than resolved to the
wrong state. If local storage is unavailable, full, blocked, or the new metadata exceeds that limit,
the app preserves earlier stored metadata and uses a bounded 24-document runtime fallback for the
latest names. The panel identifies that state as runtime-only: it can survive panel remounts within
that bound, but does not survive a reload or archive pixels. Shortening names or deleting unneeded
snapshots may allow a later write to fit. Save Project preserves document work, not these anchors.

---

## Saving a reusable treatment

Choose **Save These Steps as a Recipe…** from History's **More history actions** menu. Select **From** and **Through** to review
the intended contiguous interval of applied commands. No interval is chosen automatically.
The review lists every unsupported command that blocks saving, along with the emitted steps'
frozen values and replay scope. Several tuning commands may become one step with their final values.

If History changes, **Review Current History** renews the source while preserving your name,
description and surviving endpoint identities. A removed endpoint requires a new explicit choice.
Saving creates a device-local recipe; it does not run or queue it, and the saved name, ID and
step count remain visible until you close the review.

An uncertain save offers **Check Saved Recipe** for that exact attempted ID and content.
**Retry This Save** keeps the same identity and frozen content. A conflicting ID or unreadable
library refuses the write. Reading the recipe now does not prove how the original write settled,
and localStorage does not provide a transaction across browser windows.

## Copying a history summary

The panel's **Copy** button puts a plain-text summary of the timeline on the clipboard, for bug
reports and handoff notes. The same text is available from
**Edit ▸ Handoff & Status ▸ Copy History Summary**, and from
the command palette by searching `copy history summary` (aliases include `history`, `timeline`,
`undo`, `redo`, `states`, `memory`, `handoff`).

The copied text contains:

```
History summary
Document: <name>
Undo states: <n>
Redo states: <n>
Total commands: <n>
Retained memory: <used> / <limit> limit (<percent>)
Max depth: <n> states
Current state: State <n> · <label>
Next undo: <label or None>
Next redo: <label or None>

Timeline
State 1. [undo target] Earliest available state (file)
State 2. [current] Brush stroke (brush)
State 3. [redo target] Gaussian Blur (adjustment)
```

If a search or kind filter is active when you use the **panel's** Copy button, only the visible rows
are exported with their original retained state numbers. An extra line records the scope, for example
`Timeline scope: Filtered timeline
(4/23 rows)`. The success toast then reads *Copied filtered history summary (4 rows).* Unfiltered,
it reads *Copied history summary (22 states).* The scope count is timeline rows, so it includes the
*Earliest available state* row; the unfiltered state count is commands only, so it does not.

**Edit ▸ Handoff & Status ▸ Copy History Summary** always exports the full timeline, regardless of
the panel's filters.

If the clipboard write fails, the toast reads *Could not copy history summary.*

---

## Memory accounting

One quiet line under the timeline shows the **Undo** and **Redo** counts and **Memory**.

The Memory readout shows the retained byte total, a colored usage bar, and a percentage; the limit
itself appears only in its tooltip and accessible label. The tooltip reads *History memory
uses 41 MB of 512 MB (8%).* and the accessible label reads *History memory usage: 41 MB of 512 MB
(8%)*. The bar changes color with pressure: accent below 70%, a brighter accent from 70%, and the
danger color from 90%.

GIMPshop Web keeps about 512 MB of undo history per document. When that fills, the oldest edits are
released to make room for new ones, and you are told once: *Undo history is full — the oldest edits
on this document can no longer be undone.* The Memory readout in the History panel says the same
thing quietly once the meter is nearly full. Clearing history re-arms the message, so you are told
again the next time it happens.

### What counts toward it

| Budget | Default | Notes |
| --- | --- | --- |
| Maximum history depth | **120 commands** | Plus the *Earliest available state* row, so 121 timeline rows |
| Maximum retained history memory | **512 MiB** | Sum of the `memoryBytes` each retained command declares |
| Visual thumbnail cache ceiling | **32 MiB**, and never more than the history budget's unused headroom | 6.25% of the undo budget; enough for roughly 250 maximum-size thumbnails |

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

**History panel → Clear** and **Edit → Clear History** open the same review. It identifies the
document, Undo and Redo counts, and declared retained-command memory. That accounting is not a
promise of an exact GPU-memory release. The review explains that clearing is irreversible, leaves
the current canvas unchanged and removes named snapshots tied to that timeline.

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
longer undo them. The panel's Clear button is disabled when there is nothing to clear, with the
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
Essentials/Pro switching, showing or hiding panels and annotations, effect **Solo** and effect
**Compare** viewing modes, look-preset previews before you apply them, the pixel provenance
inspector, and the history scrubber preview itself. Switching workspace never changes pixels or
clears history.

### Agent Run and history

Agent Run ships in every build — it is opt-*out*, not opt-in — so a static or hosted build has the
workspace and its keyless on-device planner. The Gemini companion needs a local Vite `serve`; the
separate `agentic` artifact may offer explicitly selected BYO-key browser sources.
Wherever it runs, it is bound to the same native history you use:
its admitted mutations create ordinary undoable commands, and its checked whole-layer flip
transaction is one history command with byte-exact undo and redo on the current renderer.

Agent Run also has an explicit **repair** path (ADR 0026): when an edit states an expected
measurement and misses it, the workspace offers **Undo & Try Again** beside **Keep Reviewing**,
showing the measured shortfall in basis points. Under the default *Review Every Change* posture your
own click performs the revert — the app does not undo agent work behind your back. A repair is
capped at three attempts for one expectation and eight reverted attempts per run.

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
  **Cmd/Ctrl+N**, **Shift+Cmd/Ctrl+P**, and **?** / **F1** stay live.
- Focus is inside the Automation or Agent Run workspace, which owns its own surfaces so that
  Cmd/Ctrl+Z there cannot undo the isolated editor document.

**A history row shows `—` and hovering previews nothing.**
No thumbnail exists for that state — either it has never been the current state since the document
opened, or a capture was attempted and could not be produced (the row then reads *History thumbnail
unavailable*). Jump to the state instead; once it is current, a fresh capture is attempted and the
row gets its picture.

**Snapshots vanished after a reload.**
Expected. Commands do not survive a page reload, so the stored snapshots cannot resolve and are
pruned with the notice *Removed N history snapshots because the marked state is no longer
retained.*

**Undo history is missing after a crash restart.**
Also expected. The crash-recovery checkpoint restores visible 8-bit raster data, masks, selection,
and metadata, and explicitly does not restore undo history or promise float precision. A separate
exact raw WebGL checkpoint can restore live texture precision and GPU-backed history after a
**context loss** — but only while its state signature still matches, and that is a different event
from a browser restart.

**The oldest rows quietly disappeared while I worked.**
The timeline is capped at 120 commands and at its memory budget; the oldest states are trimmed
first. Watch the Memory readout — its bar turns the danger color at 90% — and use **Save version** or
Save Project before long snapshot-heavy sessions.

**Snapshot names could not be saved to browser storage.**
Snapshot names normally use browser local storage. If it is unavailable, full, blocked, or the
serialized names and anchors exceed the 262,144 UTF-16 code-unit limit, the app preserves earlier
stored metadata and keeps the latest names in the existing bounded runtime fallback. Shortening
names or deleting unneeded snapshots may allow a later write to fit. The fallback can retain up to
24 documents across panel remounts in this runtime. Reloading still removes their in-memory anchors,
and browser storage can be cleared outside the app. Save Project preserves document work, not these
snapshot anchors; neither path promises indefinite retention of names.

---

## Boundaries and cross-references

- History, thumbnails, snapshots, recovery data, and file handles are **never uploaded**, including
  in hosted builds with Cloud backup enabled. Cloud backup covers project metadata and snapshot
  sources; recovery and history-class data stay on the device.
- Per-document **version history** (**Save version**, **Open a copy**, **Restore**, up to five
  on-device versions) is a separate, durable mechanism from the undo timeline. Use it when you need
  a state to survive the session; use history snapshots for in-session navigation.
- Portable `.gimpshoproj` projects and `.gimpshop` documents do not carry undo history.

Related reading: [Manual index](README.md) · [Capability Matrix](../CAPABILITY_MATRIX.md) ·
[Architecture](../ARCHITECTURE.md) · [ADR 0026 — repair attempts refund on proven
revert](../adr/0026-repair-attempts-refund-on-proven-revert.md)
