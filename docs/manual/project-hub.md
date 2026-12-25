# The Project Hub

**Quick start:** create or open a project, add local documents, use ratings and flags to review them, and archive the project only after confirming the archive at its destination.

The Project Hub is where GIMPshop Web starts. It is a full-screen home for your projects,
your recent files, and the ways to begin something new. The editor is a place you *enter*
by opening a document and *leave* again — your open tabs, their pixels, layers, history,
and view are preserved the whole time, so returning to the hub never closes or discards
work.

Everything described here is stored in your browser on this device. The one exception is
**Cloud backup**, which exists only in hosted builds and only for projects you personally
opt in; it is called out explicitly in its own section.

[![Project Hub Start section from an earlier version, with a drop area and an Open File button](../screenshots/project-hub.jpg)](../screenshots/project-hub.jpg)

<sub>Clean-profile Start section in Essentials · the drop area with **Choose Photos…** · the rest closed under **More ways to start** · click for full resolution</sub>

## Getting to the hub, and back to the editor

Every boot lands on the hub. The section you land on depends on what you have: with at
least one project you land on **Projects**; with no projects yet you land on **Start**.
That choice is made once, when the library cache first loads, and only if you have not
already clicked a section yourself.

If the previous session left unsaved tabs, a one-line notice under the header says "Unsaved work
on 3 documents from an earlier session." (or names the one document and its age) with **Restore**,
**Review…** (when a single recovery copy is available), and **Not Now**. It never opens over the Hub
or takes focus. **Restore** opens **Review Recovery Copies** when there are several, or restores a
single copy directly (**Review…** opens the dialog for that one). **Not Now** hides the notice for
this session and leaves the recovery copies in place. **File ▸ Review Recovery Copies…** also
opens the dialog at any time from the Hub menu bar. A list that could not be read is stated there
too, with **Review…**. While the notice shows it stands in for the **Recovery Copies…** button in the left rail; afterwards
the button offers the same review.
The review says that a restore brings back visible pixels, masks and selection; **How it works** holds the limits
(8-bit pixels, no Undo history or full float precision). **Restore** restores the checked documents,
or all of them when none is checked, and says which. **Delete…** follows the same rule and opens a
review before a counted button such as **Delete 3 Recovery Copies** confirms deletion. **Not Now** closes the review.
Older records without an exact saved identity remain restorable but cannot be deleted here.
Failed chosen rows stay checked for retry; unchosen rows remain available. Closing the review leaves
undecided copies stored and does not stop a Restore or confirmed Delete already started.
During restore, the review identifies the current copy and each result. **Stop After This One**
lets that restore finish and leaves later copies unattempted. Unconfirmed and unattempted
choices remain selected for an explicit later attempt; successful results stay visible until close
or refresh. Closing the review still allows an authorized batch to continue.
A failed inventory read shows a reading problem and **Try Again**. **Refresh List**,
under **How it works**, rereads while idle; earlier rows remain read-only until a successful fresh inventory is available.

**Find an open document**, in the hub header, lets you search full tab names, filter to unsaved work, and see each tab's original
position, current state and retained memory. Choosing a tab enters the editor after that tab becomes
active. A refused switch leaves your Hub view available. **Review Recovery Copies** remains
available here even without an open document, so recovery does not require restarting the app.
Search Commands also exposes **Open Documents…**. Its search field supports Up/Down inspection and
Enter activation. Leaving the originating Hub visit retires delayed navigation, including if you
return to the Hub before the request settles.

Four ways to return to the hub from the editor, all of which keep every open tab:

- The **wordmark button** at the far left of the menu bar (accessible name **GIMPshop Web, open
  the Project Hub**). It is inert while the hub is already showing, and names the page you are on
  instead: **GIMPshop Web, Project Hub**, marked as the current page.
- **Window ▸ Project Hub**, or press **Cmd/Ctrl+Shift+P**.
- The **Home button** at the left of the document tab strip (**Back to Projects**, or **Back to “*project*”** when the document came from one).
- Close the last open document — with nothing left open, the hub returns automatically and
  cannot be dismissed.

**Esc inside the hub** does one of three things, in this order: if a project's detail view
is open it returns to the project grid; otherwise, if a document is open it returns you to
the editor; otherwise it does nothing, because there is nowhere to go back to. A dialog
layered over the hub consumes Esc first and closes itself.

**The menu bar while the hub is open.** **File**, **Edit** (`Preferences…`), **View**
(`Appearance`), and **Help** are shown. File starts with the hub's own **New Project…** and
**Import Folder…** (the same actions as Start's buttons; Import Folder is left out where Start hides
it), a rule, then its library-relevant items — **New…**, **New from Photos…**, **Open…**, **Open Recent…**, **Review
Recovery Copies…**, **Open Folder in Tabs…**, **Prepare Image Sizes…**, and **Make
Marketplace-Ready Images…**. Every other command stays registered, so
`Cmd/Ctrl+K` still finds them, but document/editor shortcuts are suspended while the hub is open so
hub typing and navigation stay predictable — only the hub-safe global keys still fire:
**Cmd/Ctrl+K**, **Cmd/Ctrl+/**, **Cmd/Ctrl+,**, **Cmd/Ctrl+N**, **Cmd/Ctrl+O**, **Cmd/Ctrl+S**
(when an open document can be saved), **Shift+Cmd/Ctrl+P**, and **?** / **F1**. An editor command
that would target a hidden document is disabled with the reason *"Return to the editor first"*; the palette says it once, above the
results: *Dimmed commands work in the editor.*

## The hub layout

**Navigation rail.** On screens 640 px and wider a left rail lists **Projects**, **Recents**, and
**Start** in that order. Below that width the rail collapses into
a horizontal segmented row. Either way the rail is one Tab stop: arrow keys move between
sections and carry focus with them, **Home** / **End** jump to the first / last section,
and movement wraps at the ends. When the hub opens, focus lands on the active rail item.

**Header.** The section's title and **Ask** sit on the left; on the right are the search field
(*"Search projects and photos"*, once a project or recent file exists) and, while a document is open, **Find an open document**, which lists every open document tab to switch to. On a new device **Ask** also waits for your first photo or project. To start something new, use **Start** or the File menu.

**Continue editing.** With documents open, a strip under the header lists each open document once.
When two open documents share a name (open the sample twice and you have two), each card adds its tab
number, *Tab 2*, *Tab 3*, matching its place in the editor's tab strip.

**Recovery copies.** At startup, waiting recovery copies are told by the one-line notice under the
header (**Restore** · **Not Now**). Otherwise, when a recovery copy is waiting for a tab that is not open,
a **Recovery Copies…** button appears at the bottom of the left rail. It is hidden while the notice or the recovery
review itself is open and returns when you dismiss the notice or close the review with copies still waiting.

**Start.** Until you have a project or a recent file, one line says what the app is for: *Edit one photo, or give a whole set the same look.* Below it Start leads with *Drop photos here* and **Choose Photos…**, with **Import Folder…** beside it
on browsers with a directory picker. Import Folder adds up to 5,000 supported files from six folder
levels to one project, without opening each photo in a tab.

Drop a photo or a `.gimpshop`, `.ora` or `.psd` document anywhere on Start to open it; drop several
photos, or a folder of them, to start a project. Photos picked with **Choose Photos…** each open in their
own tab instead. Dropping or pasting a photo on the Start screen always opens it as a
visible document tab, even if other documents are already open.

**Try a sample** has two tiles. **Sample photo** opens a still life in the editor. **Sample project**
draws six product photos on this device and makes them into a project, so you can try the project
flow without your own photos. Once you have it, the same tile opens it again. When you have recent files
of your own, a **Recent** row with your three newest takes this place (**Show All** opens Recents) and
the two samples move under **More ways to start**. With no recent files, a **Recent projects** row with the
three projects you last worked in stands there instead.

The sample project's suggested look works without downloading the look model, because its six photos have plain
backgrounds. Two short tips show on it, one after the drafts are ready (**See Them Together** opens Review with the most
different first) and one after the export. Each goes away for good once you use or dismiss it.

**More ways to start** is the **…** menu at the end of the drop area's buttons. It holds **New Project…**,
**Import from Photos…** (desktop app only), **Paste Photo**, **Open Folder in Tabs…** (or **Select Multiple Photos…** without a directory
picker), **Blank Canvas** (**Quick Canvas** and the preset sizes), **Make Marketplace-Ready Images…**, **Prepare
Image Sizes…** and **Open Sample Document**, a layered demo.

**Search.** A search box sits in the header and appears only once your library has content
— at least one project or one recent file. Below 640 px it collapses to a magnifier icon
that expands the field when tapped. See *Searching your library* below.

**Continue editing.** Whenever at least one document tab is open, a **Continue editing**
strip appears above the active section with one card per open document — its title and, if unsaved, a dot. With more than one card, the active tab is marked **Current**. Clicking a card activates that tab and
returns you to the editor. The strip is deliberately text-only, not a gallery.

Your current section is remembered while you move in and out of the editor during a
session. It is not persisted across reloads, and neither is the project grid's sort order
or color filter.

### Activity and project review

**Activity** appears while work is running or has stopped. Choose **Open Project** to return to the
project or **Review Results** to inspect a run's results. A project card and its page show the next
thing waiting, such as photos ready to keep, photos that need a check, or new photos that could use
a saved look. Select that line to jump to the relevant section. Use **Keep** in the review to apply
a prepared look to a photo.

## Recents

The **Recents** section shows your twelve most-recent files as thumbnail cards. Each card
shows a thumbnail when one was captured, the file name, its kind when it is not a photo (**Project**
or **Export**), and when you last used it: how long ago, or the date once it is four weeks old. It lists
files: opening a project, or a photo from its saved copy, adds nothing here. A
card that reopens a project's photo also names the project (*"From Spring Shelf"*). To open another
file use **File > Open…**.
With nothing to show, the empty state reads *"No recent files yet"* with *"Files you open, save or export appear here."*, and offers
**Choose Photos…**, which opens the file picker, and **Go to Projects** when you have some. A card whose file must be picked again shows
*"Choose again to open"* under its time.

Clicking a card reopens the file, and the card's own accessible name tells you which
behavior to expect:

- **Chromium browsers (Chrome, Edge, and other Chromium-based browsers)** capture a
  re-openable file handle the first time you open a file, so the card reads **Reopen
  *name*** and can reopen that file. The browser may ask you to confirm read access the
  first time in a new session. If remembered read access cannot be used, an informational
  notice names the file and asks you to choose it again in the file picker. The notice
  is also retained in notification history.
- **Safari and Firefox** cannot persist file handles, so the card reads **Choose *name*
  again** and reopens the file picker. Nothing is disabled; the browser's security model
  requires you to re-select the file.

Recents, their thumbnails, captured file handles, undo history, and crash-recovery data are
never uploaded, in any build.

## Opening files and folders

**Supported formats.** Direct open, place, and folder ingest accept PNG, JPEG, WebP, GIF, BMP, AVIF, TIFF and HEIC, plus
the layered formats `.gimpshop`, `.ora` (OpenRaster), and `.psd` / `.psb`. A `.gimpshoproj`
file is recognized too, but it is a *project* archive and is routed into the Library rather
than a document tab (see *Portable project archives*).

Camera RAW opens and imports as **DNG**, Nikon **NEF** and Sony **ARW**; see
[Camera RAW](documents-and-files.md#camera-raw) for which files that covers. Other RAW formats, such as CR2 and CR3,
are not imported, and the app never opens an embedded preview while claiming the RAW itself was decoded. Unread
RAW files dropped on Start beside two or more photos are left out and named; the photos still become a project.

**Open** accepts more than one file at once; each supported image opens in its own tab,
bounded by the 24-tab live-document limit. When a batch exceeds it you get an
informational toast: *"N files not opened. Up to 24 documents can stay open at once. Close some tabs, then open the rest."*

**Open Folder in Tabs…** (File menu, command id `editor.file.open-folder`) and **Open Folder in Tabs**
under Start's **More ways to start** both open images as tabs. On Chromium, the picker scans up to 200 supported files across the folder
and its immediate subfolders. Opening the files is subject to the 24-tab live-document limit.
On Safari and Firefox, which lack a directory picker, these actions open the multi-file picker
so you can select the images yourself. If a chosen folder holds nothing openable you get
*"There is nothing in that folder the editor can open."*

**Drag and drop** any supported files onto the window to open them; on Chromium the drop
also captures a re-openable handle.

**From Finder or File Explorer.** Once the app is installed from Chrome or Edge 102 or later on a
desktop computer, **Open With** offers it for every format above. Each file opens in its own tab and
the tabs already open stay as they are. The browser asks for your permission the first time. Safari,
Firefox and phones do not offer this.

**Close Photo** (File menu, `editor.file.close-document`) closes the active document.
Closing the last one returns the hub.

## Projects: the grid

The **Projects** section is a full-content view of every project and every document inside
it. It is available in both the Essentials and Pro workspaces — creating, renaming,
deleting, notes, color tags, ratings, analytics, culling, archives, and opening documents
need no workspace switch. The Pro-only extras are the dockable **Project** panel described at
the end of this chapter, its **Export all photos** batch, and the Automation panel's
project-batch tooling (see [Automation recipes](automation-recipes.md#project-batch-automation-queue-to-activity)).

From **Start**, **More ways to start ▸ New Project…** brings you here too.

Reach it by choosing **Projects** in the rail, or from the Pro **Project** panel's **Open in
the Projects browser** button, which opens the hub directly on that project.

**The toolbar** sits above the grid, and only over the grid — never over a project's detail
view, and never over the empty state. The project count (just the number, *"30"*, read out as *"30 projects"*) sits in the top bar. The toolbar carries the color-tag filter chips, a **Sort projects** menu once there are two projects, **Brand Kits**, **Storage**, in a hosted build with a signed-in account a **Refresh cloud projects** button, then **New Project…** and
**Import Folder…** (the one filled button). All but the last are icons; rest the pointer on one to read its name.
Once a color filter narrows the grid the count follows it (*"2 of 12"*), and a signed-in
account with cloud-only projects sees them named too (*"2 of 12 · 3 in cloud"*). The
**Storage** drive icon just after **Brand Kits** shows how much this app has stored here and about how much is left,
the five largest projects, and the way to **Recently deleted**. When this browser has not agreed to keep your Library
storage it also holds **Keep on This Device**, which asks the browser and says what it answered.

### Brand Kits

A brand kit keeps what a shop reuses: a logo, up to eight colors, a heading font and a body font, and, if you
like, one saved look to start a set from. Only a name is needed to save one. Open it from **Brand Kits** in the Projects toolbar, from a project's
options menu, or from **File ▸ Brand Kits…** (also in Search Commands) anywhere in the app.

- **Logo** and **Logo for Dark Backgrounds** take a PNG, JPEG, WebP or SVG, dropped or chosen. Files up to
  20 MB and 8192 pixels are accepted (an SVG up to 1 MB); the kit keeps a PNG no larger than 2048 pixels and
  2 MB, without the file's name or metadata. An SVG is kept as a picture.
- **Heading Font** and **Body Font** come from the Text tool's list, and then come first in it.
- With a photo open, **Place Logo** puts the logo on it as its own layer, in the middle at up to 40% of the
  photo's width or height. A kit with both logos asks which one.

Kits stay on this device: project backups, cloud backup and Ask never include them. **Save to File…** writes the
name, colors, fonts and look to a `.brand-kit.json` file and leaves the logo out. Deleting a kit deletes its
logos; a logo already placed on a photo is that photo's layer and stays.

**Sorting** offers **Needs you first**, **Last edited** (the default when nothing is waiting), **Last opened**, **Name**, **Date created**, **Most photos**, and **Stored size**. Last edited,
Last opened and Date created sort newest first, and a project whose photos were never opened comes after the opened ones; Name is case-insensitive A→Z, with *Shoot 2* before *Shoot 10*. **Stored size** sorts largest-first
by the complete known local Library footprint: snapshot heads and retained versions are counted
once per stored tile, with project metadata included. A legacy record whose snapshot size is not
known sorts after measured projects rather than pretending it is zero bytes. While sorted by Last
opened, Date created or Stored size, each card's line shows that value in place of when it was last edited.

Press **/** on any Hub page to go to the search field; on a project's page it goes to that project's photo search instead,
and in a long **Archived** or **Recently deleted** list to that list's own field.

**Color filter chips** render only the colors actually in use across your projects, after the
status chips and a thin divider; with three projects or fewer, a single color shows only on its card. Picking colors narrows the grid
to projects carrying those tags, ANDed with whatever the header search matches; a pressed color
toggles off on a second click, and **Show All Projects** at the end of the row clears the status
and color filters together. When a filter matches nothing you get *"No projects match the red color label."* (or the wording for several filters), with **Show All Projects** to clear the filter.
If a selected color is no longer used by any project, it is removed from the filter; any remaining
valid colors stay selected. On a narrow window the toolbar wraps gracefully:
the count stays on one line, the color chips wrap first, and **New Project** never truncates.

**Each card** shows a cover thumbnail — the most-recently-added document that has one, or a
folder glyph when none do — the color dot, the project name, a photo count, and "Edited *relative time*". In a hosted, signed-in build a backup-enabled project also shows
its cloud state badge here.

**Card menu.** The “…” button offers **Rename…**, **Duplicate**, **Color Label**, **Archive** and **Delete…**. **Duplicate** makes one copy.
The result stays visible even if the source card moves or is filtered out. **Open Copy** opens the
exact returned project; **Close** returns to the grid. While copying, Close waits for the request
to settle. Leaving the Hub retires its feedback; a started copy can still finish.

The copy is named “&lt;name&gt; copy”, shares its documents’ stored pixels and linked files, and
carries no Cloud-backup state. It is a local project, not an independent backup of those bytes.
If completion is unconfirmed, review the projects before duplicating again: a copy may already
exist. A missing source is reported explicitly. An unavailable copied project keeps its historical
result visible without opening another project with a similar name.

**Creating a project.** **New Project…** (on the toolbar, in the File menu, and in the empty
state when the browser has no folder picker) opens the **New Project** dialog with one **Name** field, placeholder *"Name this project"*. **Create Project** submits the trimmed name once. The dialog keeps the name visible while
creation is pending and prevents repeat submission or dismissal. When creation finishes during the
same Hub visit, the exact returned project opens. Leaving that visit permanently retires its
automatic navigation, even if you return before the write settles; the admitted write may still finish.

If creation is unconfirmed, the dialog retains the submitted name and offers **View Projects** or
**Close**. Inspect the list before creating another project because the first write may already have
completed. If creation succeeded but opening its detail did not, recovery opens the returned project
ID without creating another collection.

**States you may see instead of the grid.** While the library loads the pane draws a skeleton of
project cards; *"Loading projects…"* is announced to assistive technology rather than printed as a
line that flashes and vanishes.
With nothing at all: *"No projects yet — Drop a folder of photos here to edit them as a set."*
with two buttons: a solid **Import Folder…** and a quiet **Try a Sample Project** (without a folder picker, **New Project…** takes the solid place). The note that the browser may clear saved projects is no longer on this screen; a project's own footer carries it.

If storage cannot be read the pane keeps its title, **Projects could not be loaded**, and names
what happened. With browser storage switched off: *Projects can’t save in this browser. Use Save Project As… to keep a file.* — with no **Try Again** button, because retrying calls the same
missing API. With another GIMPshop Web tab holding the database open: *Another GIMPshop Web tab has
the library database open. Close that tab, then try again.* — with **Try Again**. For anything
else: *Reload the page, then choose Try Again.* — with **Try Again**. Except when browser storage
is switched off, a line above the cause says *Your projects are still saved on this device.*

**In cloud.** In a hosted, signed-in build, projects backed up from another device but not
yet present here appear in a separate **In cloud** group of dimmed cards with
**Download** and delete actions.

## Inside a project

[![Scene Study project with three local sample documents, a blue tag, and rating, pick, and reject metadata](../screenshots/project-detail.jpg)](../screenshots/project-detail.jpg)

<sub>Three bundled local samples added by dropping them on the project · the import result above the project and the reject's saved result above the grid · saved blue color checked under Project options → Color Label · one four-star image, one pick, and one reject · the notes and the **Instructions for Ask** sit below the fold · click for full resolution</sub>

Click a card to open the detail view. **Esc**, or the **All Projects** button, returns to
the grid — and returns keyboard focus to the card you came from. The detail view is laid
out top to bottom as: header, documents, the on-device summary line, Cloud backup
(hosted and signed-in only), **Saved Look** (when there is one), **Instructions for Ask**, and **Notes**. Documents lead, so the photos
are the subject.

**Saved Look.** When the project has saved looks that can still be used, a row names them; click it to
open **Looks…**.
To remove one, choose **Saved Looks ▸ More ▸ Delete…**. It moves the look, with every version,
to **Recently deleted**, and the question says how many photos in this project were made with it. Kept photos stay as they
are, Undo works on them as before, and drafts can still be kept. While a run uses the look it cannot be deleted. A
deleted look is not listed and cannot run, also not in a watched folder or a scheduled run. **Undo** on the line above the
list brings it back. Later, open **Recently deleted** under the saved looks and choose **Restore**, which brings back every
version, or **Delete Permanently…**, which cannot be undone. Deleted looks stay until you delete them permanently, up to 20
in each project; at 20, the next one cannot be deleted until you restore or permanently delete one. If the same look was
saved to the project again meanwhile, Restore says so and keeps both. Under **Show Versions**, **Delete…** removes one
version for good; on a look's only version it deletes the look.

**Instructions for Ask.** The closed row shows the first instruction and how many more there are, or
**Decisions only** or **None yet**. Open it to write a **Goal** and one-item-per-line lists for **Keep**,
**Avoid** and **Final Checks**. Two kinds of line are protected: label or text colors that must not change
(for example *Keep label colors unchanged*), and a white background (*Keep the background white*). **What
Ask Does with These** lists the lines it protects as you type. Each kind you have not protected yet has a
button there that adds its line to **Keep**. Ask refuses a draft it makes on this device
when it would break a protected line; it shows every other line as a note and does not check it. Looks and
engine results are not held to these lines.

Valid instructions save on this device as you type, with **Saving…** and then **Saved** beside **Clear
Instructions**. Text that is too long or looks like a link, a file path or a credential stays visible with
the reason and is not saved; the closed row then says **Unsaved changes**, and the browser asks before the
tab closes. If a save fails, choose **Save Again**. **Clear Instructions** becomes **Undo Clear** until the
next edit. Editing instructions does not send a model request or change a photo.
In a project that has instructions, Ask shows them at the top of the conversation; **Edit** there opens this
section.

**Saved Decisions** keeps your own notes, on this device, of what you kept or undid; **Record Decision** adds one. Ask does not act on them. This section does not itself start work or grant sharing authority.

**Products.** **Products**, beside **View** above the photos, shows the project as a table with one row per product: its
name, code, color, the shots it has, its number of photos and what it still needs. The rows are the groups **By
Product** shows, plus products from your list that have no photos yet. Click a name, code or color to change it. Open a
row to see its photos; press 1 to 9 or use the menu under a photo to set its shot, 0 to clear it, or drag it onto a shot
or another product. A dashed shot is only a guess from the file name until you set it or choose **Use These Shots**.

- **Import List…** takes a table pasted from a spreadsheet, or a CSV or TSV file. You say which column is which. Photos whose
  file name holds a product's code or whole name join it; the ones that could be several products wait for your answer.
- **Shot List…** sets the shots every product should have. **Missing Shots…** lists what is left to take, to print or save as CSV.
- **Rename Photos…** names the products shown from their code, name, color, shot and a number. Files on disk keep their names.
- **Save Product List…** saves the table as CSV with the photo file names.

Product details and shots stay on this device. Every change here is one step of the project's Undo.

**Title row.** The **All Projects** back button, the project **title** as an editable field
(type and press Enter or click away to rename; Esc cancels an unsubmitted edit), **Add** (holding
**Add Photos…** and **Add Folder…** once the project has photos), **Continue This Project** (when a
saved editing session exists), **Export Photos…** (when the project banner is not already offering
an export), **Looks…** (when the project has photos), and **Project options**. **Project options**
is one menu holding the project-wide actions; hairlines group them, and an item that cannot run
now says why in its tooltip:

| Item | Notes |
|---|---|
| **Continue This Project** | Appears here instead of the title row when the title row is busy. |
| **Add “*document*”** | Shown when a document is open in the editor; captures that document into this project. |
| **Add Folder…** | Only where the browser has no folder picker, with the reason *"Folder import needs a Chromium browser"*. Otherwise it sits in the empty project's drop box, then in the header **Add** menu. |
| **Export Photos…** | Appears here while the project banner offers a primary export button; otherwise sits in the title row. |
| **Match to a Product List…** | Match photos to a CSV/TSV product list (SKU, title, view). Unavailable until the project has photos. |
| **Find Duplicates…** | Scan the project for duplicate photos. |
| **Apply Recorded Steps…** | Queues saved steps on the project's photos. Each photo the steps change is saved as a new version. |
| **Run Automation…** | Runs an automation recorded in History on the project's photos. You review the results; no photo is saved until you export. |
| **Project Activity…** | Opens **Activity** filtered to this project. |
| **Copy the Command…** | Copy a saved-look command-line invocation for a folder of photos. |
| **Open Command-Line Results…** | Import CLI saved-look results as their own project. |
| **Back Up Project…** | Writes a portable `.gimpshoproj` archive. Unavailable with no documents and while a backup is running. |
| **Rename** | Puts the cursor in the title field (no dialog opens). |
| **Color Label** | A submenu of the eight colors and **No Color Label**; the current one is checked. |
| **Archive Project** | Moves the project to the Archived view on this device. |
| **Delete Project…** | Opens the confirmation described below. |

An unavailable item stays reachable by keyboard and its name states the reason; choosing it does
nothing.

**The filter row.** Under the title row, one row holds the document filter, **Filters**, the
*"N of M shown"* count, **Cull** (the full-screen review lightbox, shown when documents are
shown), **Sort** and **Select**. The selection toolbar appears below it once you are
selecting.

**Renaming.** The submitted name stays visible and read-only while saving. If the result cannot
be confirmed, the requested name remains available. **Check Project Name** reads that project once: a matching name confirms only what was stored at that
read; a different name offers **Rename Again** or **Use Current Name**. A failed read keeps the
uncertainty. “This project could not be found” means it may have been deleted; checking does not
recreate it. Leaving the view
retires this feedback while an admitted rename can still finish.

**Deleting a project.** **Delete Project** moves the project to **Recently deleted**. Its photos, edits
and saved versions stay there, and you can restore it, until you delete it permanently. Photo files and
exports on your computer and Cloud backups stay where they are.

**Archived and Recently deleted.** Once a project has been archived or deleted, a switch above the list
offers **Active**, **Archived** and **Recently deleted**. Each row shows the photo count, what the project
stores on this device when that is known, and when it was put away. **Unarchive** returns a project to Projects. **Restore** returns
it to where it was: Projects, or Archived if it was archived first. **Delete Permanently…** deletes
everything saved in the project, including its photos, edits, saved versions, notes and saved looks, and cannot be undone.
Its runs go too, even one still working, with their prepared photos. Original files an agent imported into it go too, unless another project uses them. Photo files and exports
on your computer, other projects (including duplicates) and Cloud backups stay where they are.

**Looks…** opens the Saved Looks and catalog consistency workflow (needs at least 3 photos). To
queue a deterministic recipe or run a recorded automation across the project, open **Project options
▸ Apply Recorded Steps…** or **Project options ▸ Run Automation…** (both disabled while files are still
being added).

**Run Automation…** lists your saved automations with their step counts; one that cannot run on a project
says so on its row. The next screen names the automation, opens its steps, and says how many photos it
runs on. **Try on One Photo** (where offered) shows one photo before and after; **Run on the Other N** then runs the
rest. While it runs the one button is **Stop**, which keeps the finished photos, and closing the window
stops the run. When every photo has a result, **Export Ready Photos…** is the main button. Nothing is
saved until you export, and closing the window clears the results.

**An empty project** shows *"Drop photos or a folder here"* with the body *"Add 3 or more and GIMPshop
suggests one look for all of them. Your files stay where they are."* with one solid Add Photos… button and quiet text buttons for a folder or Photos;
this box is the one place to add (Options has no Add Photos… of its own). With 1 or 2 photos, one line
above the grid reads *"Add 2 more photos to get a suggested look."* (or *"Add 1 more photo…"*) followed
by a quiet **Add Photos…**.

### The suggested look

With 3 or more photos and no look yet, the page can offer a **Suggested look**. **Use This Look on All N** makes drafts
first; your photos change only when you press **Keep** on the results. **Adjust** and **Describe a Change in Ask**
change the look before you use it, and **Not Now** puts the offer away.

Finding the product in a photo can need a one-time 176 MB download that then runs on this device. The page asks first,
with **Download** and **Not Now**. After **Not Now** you can still apply the look: photos that need the download wait for a
check, and are never skipped or marked done. The line that counts them has **Download…**, which asks again. When it says
*Download finished. Apply the look again to do the photos that were waiting.*, apply the look once more. Your **Not Now**
lasts until you press **Download…** or leave the page. The download carries no photo or project data.

### Watch a folder, and schedule a run (desktop app)

These two are only in the desktop app. Open them from **Project options**; while one is on, its button also sits in the
project's header.

- **Watch Folder…** adds the photos in a folder you choose, and any you put there later, to this project. It works
  while the app is open, even with this project closed. After the app closes nothing is watched until you press
  **Start Watching** again. Originals are never changed; results you keep are saved in a folder inside the watched one,
  which you make first. Photos stay on this device. A tick lets the look run by itself when photos arrive: it makes
  drafts only, and nothing is kept, sent or paid for without you.
- **Schedule…** runs a saved look at a time you set, on photos that don’t have the look yet. You tick a box that lets the
  run start by itself; without it, nothing can be scheduled. It makes drafts only, and nothing is kept, sent or paid
  for without you. A run starts only while the app is open, on any screen; **Run when the app next opens if missed**
  covers the rest. If several runs of one look were missed in one project, the look runs once and the others say *Missed*.
  **Cancel Run** removes it.

## Adding files to a project

Adding files to a project **never opens a document tab**. Every file lands as a project
document, the editor stays where it is, and the GPU compositor is not touched. Three ways
in:

- **Add Photos…** — the file picker; select one or many supported images.
- **Add Folder…** — up to 5,000 photos from a folder, through six levels of sub-folders. Chromium
  only. The tooltip states the limit, and a larger folder says *The folder scan reached the limit of
  5,000 photos.*
- **Drag and drop** files — or, on Chromium, a whole folder — onto a project card in the
  grid or anywhere in a project's detail pane. A dashed accent affordance appears while you
  hover, reading *"Drop to add to &lt;project&gt;"* over the detail pane.

Ingest runs one file at a time, so one unreadable file never aborts the rest. A progress
line reads **"Adding K of N…"**. A project card exposes a named progress bar and
**Processed K of N files**, counting processed files whether added or skipped. The
whole batch is reported in a single toast of at most three sentences, for example
*"Added 3 of 40 photos. 4 files were skipped and are unchanged. Choose View Import Results… to
see why."* The toast never lists reasons; they, and photos already in the project, are in
Import Results. Where no Import Results is kept (you had left the project, or a picked folder held
no usable photos), the toast ends with the reason instead when every skipped file shares one, for
example *"Reason: camera RAW — convert to JPEG, PNG or TIFF to import."* When storage runs out it reads *"Storage is full, so the import stopped after
3 of 40 photos. The other files are unchanged. Remove saved photos or versions you no longer
need, then add them again."* On a project card, preparation with no usable sources gives
*"This file type is not supported. Drop an image, .gimpshop, .ora, or .psd/.psb file."*
In Project Detail, a file or folder drop that resolves to no files reports that nothing
was added and suggests dropping supported files directly or placing them near the top
of the folder. Per-file aggregate summaries retain the behavior described above.

**Import Results** retains up to four reports during the current Projects visit, across
grid/detail navigation. Choose **View Import Results…** to see the project, how many photos were
added, each skipped file with its reason, and any files not reached. It opens only when requested.
Leaving Projects for Start, Recents or Review, or leaving the Hub, clears these reports.

A normally returned importer summary supports the tail count; an unexpected failure is marked
incomplete and supplies no invented per-file outcomes. Reported additions do not certify durable
storage, and a skipped entry does not prove nothing was written. Inspect the destination before
explicitly reselecting files; there is no automatic or duplicate-safe retry. Folder reports describe
resolved inputs and known scan limits, not every excluded or unreadable entry.

Each report retains up to 100 diagnostic rows, with 50 per page. Duplicate names keep separate rows.
Names and project titles are limited to 256 UTF-16 units and reasons to 512, with shortening and
omission disclosed. Existing import progress and Stop remain available independently of the report.

While files are being added, a **Stop** button sits beside the progress line, and on each project
card mid-drop. Stopping finishes the file being added and leaves the rest untouched; the summary
then reads *"Stopped after adding 4 of 30 photos."* Leaving a project also stops anything still being added to
it.

**How a document is stored** depends on whether a re-openable handle is available:

- **File** (Chromium picks and drops): a cheap reference to your file on disk plus a small
  thumbnail. Adding hundreds of photos does not copy their pixels onto the device. These
  tiles carry a **File** badge.
- **Snapshot** (Safari/Firefox picks and drops, and portable-archive import): a durable
  copy in the library's tile database. Layered `.gimpshop`, OpenRaster, and PSD files keep
  real per-layer pixels here; flat rasters store their composite.

For flat photo files (PNG/JPEG/WebP) the app also reads EXIF capture facts locally at
ingest — the capture date, camera make/model, and orientation. Layered project containers
are not probed. These values stay on this device and drive the tile's *Captured* line and
the **Captured** sort.

**Add “*document*”**, in **Project options**, captures whatever you are editing. The normal capture is
*editable* — layer sources and declared masks as well as the composite. If that will not
fit the library budget but a rendered capture will, a **Save Flattened Version?** confirmation appears: *"This saves the photo as one layer. Its layers, masks, and effects won’t stay separately editable in this version."* It never downgrades
on its own. If storage is unavailable or the document exceeds the budget outright, the
capture is refused with an explanation instead.

## Document tiles

Each document is a tile showing its thumbnail, title, `width×height · N layers`, and — when
known — a *Captured* date, the camera, *"Opened *relative time*"*, and *"N edits since
added"*. Badges appear only where they carry information:

- Top-left: **File** or **On another device**. Ordinary snapshot documents carry no source
  badge.
- Bottom-right, on snapshot documents: **Editable**, **Flattened**, or **Legacy snapshot**.
- Top-right: **Pick** or **Reject** when flagged.
- Bottom-left: the star rating when rated.

The tile's action row offers:

- **Continue Editing** — shown when an open tab has an exact origin link to this Library photo.
  Current-tab and unsaved-change summaries help identify the session. One match continues directly;
  multiple matches open **Choose an Editing Session**, ordered by tab position. Continuing uses
  the existing tab and works even when no new tab can be added. Its edits may differ from the saved
  Library source. The Hub closes only after activation is confirmed and this navigation still owns
  the view. A failed or uncertain activation leaves a visible outcome.
- **Open in Editor** — opens the document in a new tab. When the photo is already open, this reads **Open Saved Version** and opens
  the saved photo in a second tab; every other way of opening the photo shows the tab it already has. The hub closes after success if you are still
  viewing the same project and section. Navigating elsewhere while opening continues keeps
  your chosen destination. Snapshot documents reopen from their stored snapshot; File documents
  reopen the original after a read-permission re-grant. A successful head open links the tab before
  updating its open counters. A document that lives **On another device** cannot be opened here.
- **Recover Sources…** — hosted builds only, on missing-source tiles and at project level.
  Review which documents have a downloadable Cloud copy. Originals held on another device
  remain unavailable here until their source is provided; they do not have an archive to download.
- **Export** — downloads this one document. A File-backed document exports its original
  bytes; a snapshot rebuilds and encodes a PNG.
- **Photo Info** (or **I** on the photo, and in its right-click menu) — the file's name, type, size and date, the
  camera, where the photo is stored, its marks in the project and its saved versions, each with its own copy button.
  It reads a linked file only when access is already granted. Location is never read or shown; the last line says
  which exports leave it out and which copy the linked file unchanged.
- **Versions (N)** — snapshot documents only; see *Version history*.
- **Remove from project** — asks first. For a photo stored in the project: *"The copy stored in this project is deleted, with its
  edits and saved versions."* For a linked photo: *"The linked file stays on your device. Any edits and saved versions
  this project has of it are deleted."* For a photo on another device, or several at once: *"Any saved copy in this project
  is deleted, with the edits and saved versions. Original files stay, linked or imported."* An imported original stays
  until the project is deleted permanently. Each ends *"This can’t be undone. Photo files and exports on your
  computer are not deleted."* While Cloud backup is on
  for the project, it adds *"The next Cloud backup makes the same removal in your account."*

Document actions are mutually exclusive: while a snapshot capture, reopen, or export is in
flight, the other buttons on every tile are disabled. An opening document stays named above the
tiles even when a filter hides its tile. If opening is refused or cannot finish, the same area
keeps the outcome with **Try Again** and **Dismiss**. Try Again first confirms that the tile, version or
file reference is still available; it does not silently substitute a different source.

### Recovering missing sources

In **Recover Sources**, review the captured rows and choose the Cloud copies to recover.
**Recover Reviewed Sources** downloads them one at a time into local Library storage. It does not
enable Cloud backup, and the content is fetched when each file runs. **Stop After This File** or
**Return to Project** prevents the next transfer; the admitted file may finish and stay in Library.

Read each result before another attempt. **Review Remaining Sources** starts a fresh review and
keeps confirmed or uncertain attachments out of automatic retry. An uncertain result asks you to
inspect Library storage. **Open Local Source** is a separate action for a confirmed current copy.
Recovery preserves the project's filters and selected-document set.

## Culling: star ratings and pick/reject flags

Every project document can carry a **star rating** (1–5) and a **pick** or **reject** flag
— the editorial pass a photographer makes before editing.

**On a tile.** Hover or move keyboard focus into an unrated tile and its star row fades in;
a tile that already carries a rating keeps its stars visible. Click a star to set that
rating; clicking the star that is already set clears the rating. The flag button beside the
stars cycles **none → pick → reject → none**.

A compact result near the grid keeps the latest tile edit visible, including unchanged or missing
items and a write whose result could not be confirmed. When a keyboard rating or flag edit removes
its tile from the current filter, focus moves to the next available neighbor, then the previous
one, or the title filter if neither remains. Pointer edits keep their normal focus behavior.
Changing filters, moving focus elsewhere or leaving the project prevents that handoff; the app
keeps your current filters, sort order and selected documents.

**Filter and sort.** Search document titles above the grid, then open **Filters** to combine
flag, rating, camera, capture-date and **Saved Sources** criteria. Ratings are minimums, with a
separate Unrated choice. Unknown camera and capture dates are explicit choices. Date ranges include both local
calendar days; incomplete or inverted dates keep results empty until corrected. A camera that
no longer has matching documents remains selected until you change it. **Clear Filters** clears
the criteria while keeping sort order. **Sort documents** orders by:

| Sort | Order |
|---|---|
| **Added** | Most recently added first (the default); photos added together keep the order they came in |
| **Captured** | EXIF capture time, **oldest first** — walk the shoot in order. Documents with no capture time sort last |
| **Rating** | Highest first; unrated documents last |
| **Name** | Case-insensitive A→Z |

The quick filters at the top of the drawer (**Needs you**, **Ready**, **Kept**, **Picks**, **Rejects** and
more) each show how many photos the grid holds with that one on. Every filter that is on stays named under the
filter row, with the drawer open or closed; click its × to end just that one.

An empty result names the filters that are on. With several on, it also names the one hiding the most
photos and offers to clear only that one, beside **Clear Filters**. Unrated and unflagged describe stored
metadata; they do not establish whether a photo has been reviewed.

Within **Saved Sources**, combine three more choices:

- **Source**: any source, saved snapshot, linked file, Cloud-copy placeholder or file on another
  device.
- **Snapshot Structure**: any structure, editable, flattened or legacy/unspecified. A specific
  structure matches saved snapshots only; a legacy record is not assumed to be editable.
- **Saved Versions**: any saved-version state, has recorded versions or no recorded versions.
  This reads recorded metadata rather than opening the version's saved tiles.

**Project Source Counts** expands to show every document in the project, independently of the
current filters. Source, snapshot-structure and version counts describe saved records; they do not
prove file readability, snapshot integrity or Cloud availability. Open the document or version to
check it. Choices remain selected even when nothing matches. **Clear Filters** and **Reveal Hidden**
also clear these criteria while keeping sort order. Filters preserve the complete selected set,
including hidden members; **Recover Sources** still reviews the whole project.

**Export Photos.** Under **Photos to include**, one line says what the export is before it starts: how many
photos go out, how many are left out, and why (*"38 photos · 4 left out: still need you"*). **Show** lists
their names. A photo you settled with **Use the Original** goes out as it is, and the line counts it (*"36 photos: 30
results and 6 originals"*). A photo you settled with **Leave Out**, here or in Full Review, stays out of this sheet, the
one-click **Export** and every destination, even under **All photos**. Undo either choice and the photo waits for you
again, unless an answer you gave about it in another run still stands. After an earlier export, **Changed or new since
last export** is one of the choices. The finished export's receipt repeats what was left out. **Add a Second Size**
writes every photo in two sizes, each in a folder of its own; **Export Again** then repeats both.

Some other ways out do not read **Use the Original** or **Leave Out** yet, and can still send a photo you left out:

- **Project options ▸ Run Automation…**, with **Export Ready Photos…** or **Export Copy**
- **Project options ▸ Apply Recorded Steps…**, when the steps include an export
- an export you type into Ask
- **Export all photos** in the editor's Project panel
- **Make Marketplace-Ready Images…** with a project added
- **Export** on the photo's own tile

**Batch actions.** While a filter is narrowing the grid and nothing is selected, a bar floats at the foot of the page
with one or two actions, so the photos never move:

- When an open photo has unsaved changes, an export asks first: **Save All and Export**, or **Export as Saved**, which
  leaves those changes out of the files.
- **Export Picks…** (with the Picks filter on) / **Export Shown…** (any other filter) —
  downloads the filtered set, without photos you left out, one file each. Stored snapshots become PNG; linked files
  keep their original bytes and a final filename suffix of 1–16 ASCII letters or digits, or `.bin`
  when that suffix is absent or unsafe. Planned stem collisions get ` (2)`, ` (3)` ordinals.
  The result is summarized, for example *"3 photos exported · 2 not exported."* A failed batch also names its first failed document
  with a short title and explains known read-permission or unavailable-pixel refusals. Other
  failures ask you to check that document and browser downloads before trying again. Long titles
  are shortened in the middle, so use the Library title to identify the full name; duplicate
  titles remain possible. File arrival on disk remains unconfirmed.
- **Remove All Rejected from Project** — targets every
  rejected document in the project, whether or not the current filter shows it, and
  the confirmation names that count. It confirms first, with the same consequences as
  **Remove from project** above, then removes them in batches; **Stop** ends it between batches. The outcome is reported in a **Rejects Removed** dialog, or **Reject
  Removal Needs Attention** when a removal was not confirmed. Review the named entries and the
  current project before trying again; a failed update can follow a completed removal.

Ratings and flags are editorial metadata. Like notes and color tags they **do** travel
with a portable `.gimpshoproj` archive and with Cloud backup.

### Work with a chosen set

Choose **Select**, then use tile checkboxes or **Select All** on the selection bar. While filters hide some
photos the button reads **Select Shown** and takes only the ones on the page. Sorting and filtering
retain the chosen set, and a suggested look above the grid stays in place. With one photo selected the bar also
offers **Open**, the same as double-clicking it, and while a look is suggested it offers **Leave Alone**, which keeps the
selected photos out of that look. The count tells you how many selected documents are hidden. **Reveal Hidden**
clears every filter without changing sort order, and **Clear Selection** removes the selection.
Later imports are not selected automatically.

Photos select as files do on the desktop. A click selects one, **Shift-click** a range, and **Cmd/Ctrl-click** adds or
removes one. Drag from empty space to draw a box around photos: a plain box replaces the selection, **Shift** adds to
it, and **Cmd/Ctrl** flips the photos it touches; the page scrolls when the box reaches an edge, and **Esc** puts back
what was selected. A click on empty space clears the selection, except while **Select** is on. The arrow keys move
the selection and **Shift** with an arrow extends it; **Cmd/Ctrl+A** selects everything shown, **Shift+Cmd/Ctrl+I**
inverts, and **Esc** clears. **Space** opens Quick Look; with several photos selected its arrows step through those.
The rating and flag keys work there too, on the photo you are looking at, and **Z** or a click shows it at actual size.

The count on the selection bar (**20 selected**, named **Selected Photos**) opens a list of the complete current selection in the existing sort order, including
items hidden by filters. Each row shows its source, dimensions, rating and flag. **Exclude from
Selection** removes only that member from the working set. Filters stay in place, and pages show
up to 50 selected documents at a time. Reviewing or excluding a member does not delete its data.

**Select Shown** adds to the existing selection. To remove only the shown set, enter selection
mode, choose **Clear Selection**, then **Select Shown**, and choose **Remove from Project…**.
Hidden selections otherwise remain included. Ordinary Cull cannot start from an empty shown set.

Selected actions include hidden selected documents. **Cull Selected** reviews them in the current
sort order. **Export Selected…** exports them the same way as Export Shown.
You can apply or clear a rating, set Pick or Reject, or clear flags across the set.

**Open Selected…** reviews up to 24 selected local snapshot heads in the captured order, including
hidden selections. **Open Tabs** opens them one at a time while keeping the Hub visible. A photo that is
already open keeps its own tab, with its unsaved edits, instead of opening twice. Linked-file
originals and missing-source placeholders require their individual Open or recovery route; they are
never silently omitted from a selected set.

**Stop After This Document** or leaving the project prevents later opens. A document already being
opened may finish, and successful tabs remain available. The results distinguish confirmed openings,
refusals, unconfirmed outcomes and documents not started. **Continue Editing** is a separate action.
Current tab capacity is advisory; the native opener still enforces its memory and tab limits.

**Create Project from Selected…** turns the captured selection, including hidden members, into a
named local collection. Review the count and name before **Create Project**. The new project shares
the stored snapshots, retained versions and linked files; it is not an independent backup. Member
ratings and flags are kept. Project notes, briefs, decisions and Cloud backup settings are not copied.
All captured members must still be available locally when the project is created. Missing or
unavailable members cause the request to be refused without creating a partial collection.

After creation, **Open Project** is a separate choice. If creation is unconfirmed, inspect the Library
before trying again; an admitted write may finish after leaving the view. A display failure after a
confirmed save does not mean that another copy needs to be created.

**Add Selected to Existing Project…** captures the complete selection, including hidden members,
and opens a searchable destination review. Choose another local project, review its identity and
existing count, then choose **Add Photos**. Every selected member must be available locally;
the complete append is refused if its membership or destination changes before admission.
The references share stored snapshots, retained versions and linked files. This is a collection,
and does not create an independent backup or request Cloud upload permission.

Only destinations with no currently recorded Cloud backup state or consent records are eligible.
That eligibility does not prove the project has never been backed up. **Open Project** checks the
saved destination before navigating. If storage confirms the additions but their display cannot
be confirmed, use **Refresh Projects** to reload and recheck local records. Refresh and Open Project
do not add references again. If the append itself is unconfirmed, inspect the destination before
starting another append. An admitted write can finish after leaving the review.

**Remove from Project…** first lists the selected photos and explains which stored copies will be
deleted and which linked files will remain on your device. Results distinguish confirmed changes,
unchanged or absent entries, unconfirmed outcomes and work not attempted. Retry is limited to the
original failed targets still present, even if the selection changes afterward.

Leaving the project stops a metadata/removal batch before its next target, after any admitted target
settles. Leaving during an export asks *"Stop the export and leave?"* first. Export Shown/Picks and Export Selected show their captured scope, progress and **Stop Export**.
Stop or departure prevents further download requests. Permission prompts, reads or preparation
already in progress may finish, but their file is discarded before another handoff. Requests already
sent to the browser cannot be undone here; check Downloads for delivery. Stopped targets remain
separate from failures, and retry remains an explicit choice over the original failed targets.
Selection is local to this project visit and does not narrow whole-project archives, automation or
Cloud backup.

### Make a whole project shop-ready

**Make Shop-Ready** puts every product of a project on a white square, all at the same size, with a soft shadow.

1. For all photos, choose **Project options ▸ Make Shop-Ready**. For some, select them and choose **More ▸ Make
   Shop-Ready** on the selection bar.
2. It starts at once and shows each photo as it is made. **Cancel** puts back what was made so far.
3. Look through the results; **Show Before** switches between the two.
4. Choose **Done**, or **Undo All** to put every photo back.

Each photo is saved as a new version, so the one before stays. A photo with a doubtful cut-out, more than one layer, a mask
or a lock is left as it was and listed with the reason, and so is one that is open in the editor. Open it and use
**Image ▸ Make Shop-Ready** there to mend the cut-out by hand
(see [Make a product photo ready for a shop](common-workflows.md#make-a-product-photo-ready-for-a-shop)).

All of it happens on this device. It does not remove logos or text, and it cannot tell which of several products you mean.

## Undo on the project page

**Cmd/Ctrl+Z** takes back the last light change you made on this page, one step at a time, and
**Shift+Cmd/Ctrl+Z** makes it again. **Edit** shows both with the change they act on, such as *Undo Rating*.
They cover ratings, flags, photo names, the project's name, product details, product groups, and
**Use the Original** or **Leave Out** pressed on this page or in Full Review, which also has its own Undo. **Make
Shop-Ready** and **Give This Edit to…** are each one step for all their photos; Make Shop-Ready has no redo. A change to a whole selection is one step.
Taking one of those two back also takes it out of the choices the page offers to remember.

- Undo never replaces something newer. A photo changed since, in another tab or on another device, is left
  as it is and the page says so. Redo works on every photo of the step or on none.
- The steps last until you leave the project. Opening one of its photos in the editor keeps them.
- Keep, saved versions, notes, the project color, archive and delete have their own way back and are not
  part of this. Exports cannot be undone.
- Removing photos cannot be undone either. The first Undo after it says so and changes nothing; the next one
  takes back the step before.
- In a text field, a dialog, Ask, or the editor, the same keys belong to that place.

## Find saved sources

Expand **Filters** and use **Saved Sources** to combine source type, snapshot structure and
recorded-version criteria with the other photo filters. Snapshot structure applies only to saved
snapshots. **Project Source Counts** shows counts for the whole project, including hidden documents.
These counts describe saved metadata; opening a source or version still performs its native checks.

Filtering preserves selected documents, including hidden members. To prepare a new selection from
the results, use **Clear Selection**, then **Select Shown**. **Clear Filters** and **Reveal Hidden**
reset the source criteria as well. **Recover Sources** continues to review the whole project.

## Cull

The **Cull** button opens a full-screen review surface — an opaque, edge-to-edge place, not
a translucent overlay you can see the editor through. It is laid out in three rows.

Cull walks the documents the grid is showing, in the order it is showing them, and opens on the
first tile rather than the oldest photo in the project. Narrow to Picks, Rejects or a star rating
first and Cull reviews only those — the tooltip counts them, reading *Go through
the 12 documents shown one by one: pick, reject or rate*. A document removed
while cull is open simply drops out of the strip.

**Control bar** (top): a project title and an "N of M" position counter, the current
document's title, the picks and rejects so far, the photos to go through (**All Photos**, **Unflagged**,
**Picks**, **Rejects** or **Unrated**, taken as they stand when you choose), five click-to-set rating stars, **Pick** and
**Reject** buttons, **Compare** and **Keep 100%** on wider windows, the full key list (**?**) and a
**Close** button. The main keys also stand in one line under the photo. When Cull reopens where you
left it, that line says which photo it picked up at until you press a key.

**Preview** (middle): the document letterboxed against a neutral canvas backdrop. Snapshot
documents load their stored composite, and the next two are warmed in the background so
moving forward feels instant. A **File** document starts with its stored thumbnail. Its explicit
load action requests read permission and loads the original raster or the saved composite from
a PSD, PSB, OpenRaster or GIMPshop project. A layered file without a saved composite remains
unavailable; Cull does not render its layers to invent one. A document that lives elsewhere shows
its thumbnail with an **On another device** note.

An unavailable snapshot preview offers an in-place retry. Load and Retry stay in place while their
request settles. Navigation retires the old request's presentation; returning starts a new visit.
If navigation removes the focused preview control, focus stays inside Cull. Only one linked-file
decode can run at a time, including a decode still settling after Cull closes. Busy feedback asks
for another explicit attempt. The optional layered-file adapter loads on first use, so an uncached
first use needs connectivity even when the project itself is local.

**Filmstrip** (bottom): a horizontally scrolling strip of thumbnails, with flag and rating
badges, marking the current document. It is a single Tab stop; the current thumbnail is the
tabbable one, and it scrolls itself into view as you advance. Its name includes the document title,
rating, and pick/reject state. Clicking a thumbnail jumps straight to it.

Keys:

| Key | Action |
|---|---|
| **←** / **→** | Previous / next document |
| **Space** | Next document |
| **Home** / **End** | First / last document |
| **Shift+→** | Next unflagged document, starting over after the last |
| **1**–**5** | Set that star rating, then advance |
| **0** | Clear the rating (stay here) |
| **P** | Flag as pick, then advance |
| **X** | Flag as reject, then advance |
| **U** | Clear the flag (stay here) |
| **Cmd/Ctrl+Z** | Undo the last rating or flag mark |
| **Z** | Zoom to 100%, or back to fit |
| **C** | Compare side by side; zoom and pan then move both photos together |
| **↑** / **↓** | In Compare, choose the other photo |
| **S** | In Compare, swap the two photos, which pins the one on the right |
| **L** | Keep 100% between photos |
| **F** | Choose which photos to go through: all, unflagged, picks, rejects or unrated |
| **I** | Photo Info |
| **Esc** | Close Cull |

Rating and flagging from the keyboard **auto-advance** so you can keep judging without
reaching for the mouse; clearing deliberately stays put so you can re-judge. After a keyboard
rating or pick/reject on the final photo, Cull shows its result: the picks, rejects and unflagged
photos, with **Go to Unflagged** when some were passed by, **Show Rejects in Grid**, **Show Picks in Grid** and
**Done**. Moving past the last photo with **→** or **Space** shows the same result. Press **←** to go back
to the last photo and change it.
Clicking **Pick**
or **Reject** advances in the same way, except in Compare; clicking a flag again clears it and
stays, and clicking a star never advances, so you can keep adjusting the same photo. The digits **6**–**9** are deliberately swallowed while culling so the global
opacity shortcuts cannot change a layer underneath you. Keys typed into a text field are
never intercepted, and Esc yields to any dialog stacked above cull. Native Space/Enter activation
on a focused control is preserved; the Cull keys remain available on its controls and filmstrip
except while a dialog or other focus layer is above Cull. Closing returns focus to the **Cull**
button you opened it from.

## Version history

Open a photo from a project and choose **File ▸ Save** or press **Cmd/Ctrl+S** after editing it.
The current edit becomes the saved photo, and the previous snapshot remains in **Versions**.
The grid shows the new thumbnail and **V2** when the photo has two saved states. The **Project**
panel in Pro also offers **Save a new version of *photo*** in the **…** menu on its project row.

The capture is *editable* by default. If it will not fit the transient or durable Library
budget but a rendered capture will, the same **Save Flattened Version?** confirmation appears
(it never downgrades automatically); confirming saves one
rendered layer, and its layers, masks, and effects are no longer separately editable in
that version. The panel retains the outcome with the captured document revision, fidelity and count
of earlier versions retained. A captured snapshot that was not attached and an unconfirmed attachment
have distinct explanations. Inspect Versions before repeating an unconfirmed save.

**View Versions** opens the target's current cached Library list. It clears photo filters to reveal
the target while preserving selected documents, and performs no save or restore. If the target is
missing or busy, the notice explains that Versions could not be opened.

The editor's **Save** preserves earlier versions. If the photo's version slots are full, it
explains why the edit could not be saved. The Pro panel can ask what to do with the oldest
version before saving.

Choose **Review Versions…** in the Versions popover to compare the current saved Library head with
one saved version. Each preview fits its own dimensions; this is not an aligned pixel comparison.
Unsaved editor changes are not shown. The head identifies when its Library reference was added,
since its own save time is not recorded; archived versions show their recorded timestamps.

Reviewing reads local saved composites without opening a tab, changing the project or transferring
Cloud content. Missing, unreadable or oversized composites have an explanation instead of a
substitute thumbnail. **Open Copy** uses the existing tab-opening action; **Restore…** opens its
separate confirmation and rechecks the saved source. A changed inventory requires a fresh review.
The direct Open Copy and Restore actions remain available from the popover.

On a snapshot document's tile, the **Versions (N)** button opens a popover listing each
saved version by number, date, stored size, and fidelity (**Editable**, **Flattened**, or
**Legacy snapshot**), with three actions each:

- **Pin** — keeps that version from being removed automatically when the version limit is reached.

- **Open a copy** — opens that version in a new tab as an independent document. The
  project's current document is untouched: no head swap, no open counter bump. It uses the same
  opening status and navigation rule as **Open**.
- **Restore** — makes that version the document's current head. A confirmation spells it out: *"Restore *version* for “*title*”? The current version will become a saved version."* Because the outgoing head is archived rather than deleted, a restore is
  reversible and discards nothing. If the selected version is no longer available,
  the confirmation reports that it was not restored and stays open while Project
  Detail remains available. A rejected call is reported as unconfirmed because the project may
  already have changed. **View Versions** opens that document's existing Versions list when it is
  still available, revealing the tile if filtered out. This inspects the displayed list without
  refreshing stored data. Choose a version there for a fresh confirmation, or **Close**. Each visit
  starts without a previous attempt's error. If the document or Versions control is unavailable,
  the result stays visible while Project Detail remains open.

With no versions yet the popover reads *"No earlier versions yet. Save an edit to this photo to keep a version."* The popover's footer is the honest boundary:
**"Versions are stored on this device only."** Versions are history-class data and are
never uploaded, even for a Cloud-backed project, and they are deliberately excluded from
portable `.gimpshoproj` archives.

## Using a kept edit across a series

Ask can offer **Do the rest like this** for an eligible kept edit. Review the exact target set and drafts before choosing Keep; see [Ask: Review a Series](ask.md#review-a-series).

## On this device: the project summary

Below the documents grid, a line sums up the photo count, the project's size here and when it was
last edited. The size counts only what is stored in the project, so linked photos are named beside it: *"5 photos ·
linked, 2.3 KB stored"*, or *"2 linked, …"* when only some are. Open **Project Info** for **Layers**, **Megapixels**, **Created**, **Last opened**, and
**Times opened**. The three timestamps show a relative label; hover or focus one to see
the absolute date. **Times opened** reads *"Never"* until the project has been opened.
Where the browser exposes a storage estimate, a **GIMPshop storage** meter follows (**GIMPshop on this Mac** in the desktop app), showing
used against quota. From 80% used, a bar shows it under the photos too.

Every number here is computed on your device from data the app already stores — the
project's document list, each snapshot's stored byte estimate, and the document revision
captured when each document was added. None of it is telemetry, and the analytics counters
are never uploaded, even for a project opted into Cloud backup.

## Notes

At the bottom of the detail view, **Notes** is a collapsible plain-text area. It starts
collapsed on a project with no notes and expanded when the project already has notes, so an
empty field never pushes the documents down. Typing autosaves about six-tenths of a second
after you stop, and also on blur and when you switch projects. The cap is 10,000
characters; a counter appears once you are within 500 characters of it.

If the browser refuses to store notes, the app reports it. Rename has its own retained outcome
and explicit stored-name check, described above; an uncertain request never retries on blur.

## Searching your library

The hub header's search box is the single search surface for the whole library. It appears
once you have any project or recent file, is available from every section, and searches
**project names**, **project notes**, **document titles**, and recent-file names and types at once.
Its accessible label is **Search projects, photos, and recent files**.

Results appear as you type, grouped under **Projects**, **Photos**, and **Recent** headings and
ranked in tiers: project-name matches first, then document titles, then notes matches, then recents.
Ties use the project's update or recent file's timestamp. Matched characters are highlighted; a
notes match shows a short excerpt around the first hit. Under its name a project row shows its photo
count (and *Archived*), a document row shows *"in &lt;project name&gt;"*, and a recent row its kind of file.

All matching kinds are available before the twenty-row presentation cap. Use the **All**,
**Projects**, **Photos**, or **Recent** filter to reach a matching kind that would otherwise be
below the initial rows. The filter row appears only when more results exist than are shown, or while
a filter other than **All** is selected, and it lists only kinds with at least one match (plus the
selected one). When more results remain in the selected filter, the list says so — for
example, *"Showing 20 of 37 for “sunset”."* with a **Show 17 more** button — and screen
readers hear the same sentence. Arrowing through the results keeps the highlighted row in view.

Keys inside the search field:

| Key | Action |
|---|---|
| **↑** / **↓** | Move through results |
| **Enter** | Open the highlighted result |
| **Esc** | First press clears the query; a second press leaves the field |

Opening a project result switches to Projects and opens that project. Opening a document
result opens its project, scrolls the document's tile into view, and briefly highlights it. If a
Picks, Rejects or rating filter was narrowing that project's grid and would have hidden the hit,
the filter chips snap back to **All** so the tile you were sent to actually appears; a hit the
filter already showed leaves the chips where they are.
For these Library results, focus lands on the project's title field so the destination is announced.
A recent result follows the same reopening path as its Recents card. A same-named Library document
and recent file remain distinct results with their context shown. A
query with no hits reads *No projects or photos match “…”.*, and the result count is announced to
assistive technology as you type. Search is entirely in-memory and is not saved between
sessions.

## Portable project archives (.gimpshoproj)

Open a saved-look CLI review archive with **File > Open…**, then choose **Done**.
It can contain editable results, held drafts, and originals for holds without drafts. Filter document
titles for `Needs check`, then open **Cull** to review the filtered photos with the keyboard.
See the [saved-look CLI guide](saved-look-cli.md) for creating the review archive.

**Project options ▸ Back Up Project…** in the detail header writes a single portable `.gimpshoproj` file you
can move between devices or browsers with no account and no cloud. It first opens a dialog that lists what the
file holds and what it leaves out; press **Back Up** to make it. The dialog shows how many photos are done, and
**Stop** ends the work without saving anything. The file contains:

- the project's metadata — name, notes, color tag, timestamps;
- per-document metadata **including each document's rating and flag**;
- each photo's **product group** and its details from a product list (SKU, web handle, title, image position);
- **products** with their codes, notes and shots;
- the **Instructions for Ask** and **Saved Decisions**;
- the settings of **saved looks**, as the same text a look file holds: no sample photos, photo names or proof;
- how the photo grid is shown: sort order, photo size, square photos and Group by Product;
- a full-fidelity `.gimpshop` archive for each readable snapshot document;
- the original bytes for each readable File-backed document, with the camera and location details inside them.

Anyone who opens the file can read all of it.

Deliberately excluded: per-document **version history** (history-class data that stays
local); Ask conversations, drafts and past runs; accounts, keys, spending and answers about sending photos; links to
files and folders on this device, watched folders and schedules; export history, export presets and brand kits; photos
left out of looks and remembered choices; looks with steps the engine wrote, and details only a newer version of the
app knows (the result says so); the date a photo saved in the project was taken; device-local analytics such as stored bytes and open
counts; and documents whose bytes are not on this device.

### Move a project to another Mac

1. On this Mac, choose **Project options ▸ Back Up Project…** and press **Back Up**.
2. Copy the `.gimpshoproj` file to the other Mac, for example with AirDrop or a USB drive.
3. On the other Mac, choose **File > Open…** and pick the file. It opens as a new project; nothing already there changes.
4. To use one of its looks, open **Looks**. Under **From your project backup**, pick the look and try it on three
   photos. A look cannot run on the other Mac until it has passed there.

The project stays on the first Mac too. The two copies are separate: later changes to one do not reach the other.

This is a portable transfer, not an unconditional complete-backup guarantee. If any
document has to be skipped — a denied or missing file, a document that lives on another
device — the archive is not downloaded silently. A **Partial Backup** dialog says how many
photos the backup includes and skips, lists the skipped ones, and asks you to choose
**Download** or cancel. If nothing could be included, **Backup Has No Photos** asks you
to grant access to the original files or add saved copies before backing up
again. Complete archives request their download immediately. A request error is uncertain: the
browser may already have received it, so inspect downloads before retrying.

One receipt remains in this Project Detail visit. **View Backup Details** shows its captured name,
suggested filename, byte count, source types, included documents, exclusions and request status.
Duplicate titles remain separate entries. Very large metadata can exceed the detail limits; in
that case the receipt retains totals and status and explicitly says the full list is unavailable.
It never presents a shortened list as complete.

Closing delivery releases the prepared bytes. Detached details offer **Back Up Again…**,
which builds from current sources, and **Recover Sources…** when hosted access and the source
service are available. While a delivery attempt still owns its prepared bytes, an explicit retry
uses those same bytes and may create another download. A previous receipt remains available if
preparing its replacement fails. Leaving Project Detail clears the receipt.

Archives read sources one at a time. They contain stored Library snapshots and readable originals,
excluding saved versions, Undo history and unsaved live-tab edits. The receipt does not establish
an atomic project checkpoint or that the browser saved a file to disk.

Archive reading and writing are bounded: at most 5,000 project documents, 512 MiB per expanded entry,
and 64 GiB in all. A readable
document that would breach a limit fails the export rather than being silently omitted.

**To import**, open or drag-and-drop a `.gimpshoproj` file the same way you open an image.
It is brought in as a **fresh Local project** — never a document tab — with fresh ids for
the project and every document, so re-importing is safe. If the name already exists it is
de-collided with a ` (2)`, ` (3)`… suffix. The hub then jumps to the imported project. A **Restoring Project** dialog
counts the photos; **Hide** closes it and the restore goes on.

The result is reported honestly:

- **Import Complete** (or **Import Completed With Skips**) says how many photos came back and lists what was
  skipped, with **Done** to dismiss. **Also restored** names the product groups, instructions, decisions
  and looks that came back, and **Not restored** says what could not be read or saved. A damaged part is left out by
  itself; the rest still comes back.
- **Import Added No Documents** appears when nothing could be materialized. The empty Local
  project is preserved so you can inspect its metadata or recover the sources; you can
  **Open Empty Project** or **Delete Empty Project** (which asks to confirm).

A backup made by an older version still opens, and the result says that it never held product groups, instructions,
decisions or looks. An older version also opens a newer backup, without those parts.

If the file came from someone else, read its Instructions for Ask before you use Ask in the restored project.

A `.gimpshoproj` archive and Cloud backup cover different material, and neither is a strict
superset of the other: a portable archive can carry readable File-backed originals that
Cloud backup never uploads, while it can skip unreadable or remote-only documents that a
cloud copy may already hold.

Snapshot documents restored from an archive arrive without a stored thumbnail, so their
tiles show the generic image glyph. Nothing back-fills it later — opening the document does
not regenerate a stored thumbnail.

## Cloud backup (hosted builds only)

**Cloud backup** lets a signed-in user of a hosted deployment back a project up and restore
it on another device. It exists **only in hosted builds**: the standard offline build shows
no Cloud backup controls at all and loads none of the sync code. It is not workspace-gated
— any signed-in hosted user can use it in either Essentials or Pro. The word is
deliberately "backup", not "sync": conflicts resolve last-write-wins at project
granularity, so the honest promise is a restorable copy, not live multi-device merging.

**Turning it on.** In a project's detail view, the **Cloud backup** section carries a
switch labeled *"Back up this project to your account."* While it is off, the section
reads *"Off — this project stays on this device only. Turn on backup to keep a copy in your
account and restore it on any device."* Turning it on runs a backup immediately.

**State badges** appear on the card and in the detail view:

| Badge | Meaning |
|---|---|
| **Local only** | Never backed up (the default) |
| **Backing up N of M…** | An upload is in progress |
| **Backed up · *relative time*** | The last backup succeeded |
| **Backup error** | The last attempt failed. Hover the badge for the recorded reason; the button beside it becomes **Retry Backup** |
| **Cloud copy replaced** | Informational: your newer local copy overwrote a cloud copy that had advanced elsewhere. **Dismiss** clears it |
| **Cloud backup removed** | The cloud copy disappeared (deleted from another device or from a remote card); the local project keeps everything |

**When backups happen.** When you press **Back Up Now**, when you first enable backup, and
automatically about three seconds after you change a backup-enabled project. The sync
engine pulls the remote list once when it connects (that is, when you sign in), again when
you open the hub's **Projects** section, and the
header **Refresh cloud projects** button pulls it on demand. While the engine is
still connecting, the cloud controls stay visible but non-operable with the tooltip *"Cloud
backup unavailable."* If initialization fails, it settles on an error rather than checking
indefinitely. **Retry checking Cloud backup** starts a fresh account-bound check; Cloud actions stay
unavailable until that exact check succeeds.

**What uploads, per opted-in project:** the project's metadata (name, notes, color tag,
timestamps, and each document's metadata including its small thumbnail), plus one lossless
`.gimpshop` archive per **snapshot** document. Each document archive is capped at **50
MiB**. The backup preflight completes for every included snapshot before it starts a Cloud write;
an oversized archive leaves the backup in **Backup error** and names the affected document, its
measured archive size, and the limit. Reduce that document's size and retry. Other archive failures
remain generic rather than being misreported as a size problem.

**What never uploads:** documents backed by an on-disk **File** handle — those are your own
files and stay on the device that holds them. When a project has any, the section says so: *"N photos are linked files on this device and aren’t backed up. Save them in the project to include them."* Analytics counters, sync bookkeeping, version history, recents, undo
history, crash-recovery data, file handles, the Instructions for Ask, and Saved Decisions are not included in Cloud backup. Ask model sharing is a separate explicit review. Each uploaded snapshot archive is a
lossless `.gimpshop` (layers, masks, ICC, and selection intact, plus a flattened composite).

**Remote-only projects** — backed up elsewhere and not yet on this device — appear in the
**In cloud** group with **Download** and a delete button.

**Deleting.**

- Turning the switch off opens **Turn Off Cloud Backup**: *"Keep the cloud copy of “*name*”, or delete it? Your project stays on this device either way."* Turning off backup stops future uploads either way. Choose **Keep cloud copy** or **Delete cloud copy**. Keeping a copy turns
  uploads off and leaves an account-bound local management state; **Delete cloud copy** is available
  only while that state still matches the signed-in account. A failed deletion stays available as
  **Retry deleting cloud copy**.
- Deleting a project on this device, even permanently, leaves its cloud copy. To delete that too, turn
  backup off and choose **Delete cloud copy** first, or use the delete button on its **In cloud** card
  after deleting the project permanently.
- Removing a photo from a project with backup on also removes it from the cloud copy at the next backup.
- **Delete from Cloud** on a remote card is a real deletion, confirmed by a dialog that
  states it "removes the stored copy and its files from your account. Copies already on
  other devices are untouched."

A cloud deletion never destroys local data: if the cloud copy disappears, the local project
simply flips to **Cloud backup removed** and keeps everything. Deleting your hosted account
removes all of your backed-up projects and their stored files (see
[Hosted access](hosted-access.md)).

## The Project panel (Pro dock)

The Pro workspace adds a dockable **Project** panel for working with projects without
leaving the editor. Switch to Pro from the top-bar mode control, the View menu, or
Preferences. This is a presentation choice: Essentials and Pro are a free, local device
preference.

Per project row the panel offers **Open in the Projects browser** (which opens the hub on
that project) and a **…** menu: **Add current document to *project***, **Save a new version of
*photo*** (only when the active document was opened from that project's snapshot), **Export all
photos in *project***, **Rename project**, and **Delete project**. Individual documents can be opened or removed from the
rows below. **New Project** sits in the panel header.

Export All uses the same scope, progress and Stop controls as the project browser. Closing the dock
or leaving its project view prevents later download requests. Reopening the dock does not restart
the earlier export; already requested files must be checked in Downloads.

New Project uses the same pending and outcome dialog as the Hub. Successful creation keeps you in
the editor and returns to the project list. An unconfirmed result retains the submitted name for
inspection; reopening creation is a new explicit request.

**Rename Project** stays open until the request settles. A returned success closes the dialog; an
unconfirmed result keeps the name and the same Check Project Name recovery offered in project
detail. Closing retires the feedback and does not cancel an already-admitted write.

Local projects hold up to 5,000 photos. They are also bounded by the library's
per-project metadata budget (16 MiB), per-snapshot and aggregate storage checks, the
browser's own quota, the 24-live-document limit (the panel tells you when it is reached so
you can close a tab first), and the same 5,000-photo ceiling on portable archives.

## What can go wrong

**"Up to 24 documents can stay open at once. Save and close a tab before opening another."** Close a
tab and try again. A bulk open reports the remainder separately:
*"N files not opened. Up to 24 documents can stay open at once. Close some tabs, then open the rest."*

**"Permission to read the file was denied."** A File-backed document needs a fresh
read-permission grant from the browser each session. Approve the prompt, or use **Load Full Preview** in Cull to re-request it. Denying it means that document is skipped from a
portable export rather than failing the whole archive.

**"This photo’s saved copy is no longer on this device. Nothing else in the project changed. Add
the original file to the project again."** The photo's saved data is gone (for example, browser
storage was cleared, or the original file behind a reference moved). Add the original file again.

**"This photo’s saved copy is not on this device."** / **"The Library snapshot is
corrupt."** Opening stops with an error instead of pretending the document is editable or
silently flattening it. Snapshot headers are checked before any large raster allocation, so
a damaged record fails safely.

**"This photo is too large to save with its layers on this device. Choose Save Flattened to continue."** The app offers
**Save Flattened** — one rendered layer — and never takes that step on its own. If neither fits, you get a message that says how much more room
is needed, or *"This photo is too large to save as a version on this device. Use Save Project As to keep it as a file."* If the browser has no storage available:
*Projects can’t save in this browser. Use Save Project As… to keep a file.*
In the desktop app: *Projects can’t save on this device right now. Restart the app and try again.*

**"The photo changed before you confirmed, so nothing was added. Review it and try again."** A flattened
capture is bound to the exact document revision it was assessed against. Review the
document and try again.

**"Projects could not be loaded."** The library database could not be read, and the pane says
which failure it hit. *Projects can’t save in this browser. Use Save Project As… to keep a file.* means this browser exposes no local
database at all — private browsing, or storage switched off — and no retry is offered, because
none can succeed; enable browser storage and reload. *"Another GIMPshop Web tab has the library
database open"* means an older tab is holding the database against an upgrade; close it and
press **Try Again**. Otherwise **Try Again** retries. Browser storage can be cleared or
disabled outside the app, and survival of browser-managed IndexedDB is not guaranteed; a
portable `.gimpshoproj` export is the local answer to that.

**"N files were skipped and are unchanged."** Ingest never aborts on one bad file. Choose
**View Import Results…** to see each skipped file and its reason; without Import Results, a reason
shared by every skipped file follows in the toast.

**Reject Removal Needs Attention.** Some removals were not confirmed. Review the named documents
and the current project before retrying; an interrupted update does not prove the data stayed put.

**"Cloud backup unavailable."** The hosted sync engine has not finished connecting. The
controls stay focusable and explain themselves rather than disappearing.

**Backup error.** The badge keeps the terse label; hover it to read the transport's recorded reason. **Retry Backup** re-runs the backup.

**A browser download is a request, not a receipt.** Exporting a document, a filtered batch,
or a portable archive issues browser download requests. The app cannot prove the operating
system wrote the files; confirm them yourself.

## Boundaries

- Project data — metadata, thumbnails, snapshots, versions, ratings, notes, analytics, and
  captured file handles — stays in this browser on this device. A project leaves
  only when you opt it into **Cloud backup** in a hosted build, and even then only its
  metadata and snapshot documents. In the `agentic` build, photos you choose to send with Ask's model or the image
  engine go to the service named before you send.
- **Cloud backup is absent from standalone builds** and off by default in hosted builds. It
  is backup, not conflict-free sync: last-write-wins, no live merging, and multi-user
  collaboration is not offered.
- A portable archive is **not guaranteed** to contain remote-only, unreadable,
  permission-denied, or intentionally excluded documents. Inspect the result dialog before
  treating the file as a complete backup.
- Camera RAW other than DNG, NEF and ARW is not supported. For a RAW in a project, culling's large preview, version
  review and photo measurements show nothing; open the photo to see it at full size.
- Survival of browser-managed IndexedDB is not guaranteed if the browser clears site data or
  disables storage.
