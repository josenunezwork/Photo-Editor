# Projects

A project holds photos that belong together: one shoot, a shop's new products, the pictures for a client. In a project
you give all of them the same look, pick the best, see what is still to do, and export in one go. It is kept on this
device, and your original files are never changed.

![The Projects screen: a card for each project with some of its photos, and under its name what comes next](../screenshots/projects.webp)

- [Start a project](#start-a-project)
- [What the page shows](#what-the-page-shows)
- [Give every photo the same look](#give-every-photo-the-same-look)
- [Pick the best photos](#pick-the-best-photos)
- [Work with a few photos, or one](#work-with-a-few-photos-or-one)
- [Group photos by product](#group-photos-by-product)
- [Export](#export)
- [Undo, versions and deleted projects](#undo-versions-and-deleted-projects)
- [Back up a project, or move it to another Mac](#back-up-a-project-or-move-it-to-another-mac)

## Opening files and folders

The app opens on **Projects**, or on **Start** while you have none. From the editor, click the app's name at the top left
or press **⇧⌘P** (Ctrl+Shift+P); **Esc** takes you back to your photo.

- **Start** opens a photo, a new canvas or a folder, and has a sample project to try things on.
- **Projects** has a card for each project, with what comes next under its name. The menu on a card renames, copies,
  colors, archives or deletes it.
- **Recents** lists photos you opened before. Hover a card or press **Delete** to take one off the list; it confirms first and never touches files on your computer.
- **/** goes to the search field, which finds projects by name and notes, and photos by name.

## Start a project

Drop a folder, or several photos, anywhere on the window. One photo opens in the editor instead. Or use **Import
Folder…**, or **New Project…**, where you can start from a ready-made setup such as **Product Catalog on White**.

Add more at any time with **Add** on the project's page, or by dropping them there: up to 5,000 photos, folders inside
folders too. Files that cannot be read are skipped, never changed; **View Import Results…** says which and why. In Chrome
and the desktop app the project remembers where your files are and copies nothing until you edit; other browsers keep a
copy.

## What the page shows

![A project with eight product photos, some with stars, one marked and one rejected; above them the line of steps from Added to Delivered](../screenshots/project-photos.webp)

The line of steps above the photos counts how far you are. Click a number to see only those photos.

| Step | Counts |
| --- | --- |
| **Added** | All photos |
| **Chosen** | All but the ones you rejected or left out |
| **Edited** | Photos with a look you kept, or that you changed in the editor |
| **Checked** | Photos you decided about: kept, sent as the original, or left out |
| **Delivered** | Photos that were exported and have not changed since |

Once you have edited or exported some photos, a **to do** count beside the progress bar filters to the chosen photos still untouched; press Escape to clear a filter before leaving the project.

Double-click a photo to work on it in the editor. With several chosen, **Open** puts each in a tab of its own, 12 at a
time.

Below the photos are the project's size and dates (**Project Info**), **Notes**, and **Instructions for Ask**: what to
keep and what to avoid. Two kinds of lines are enforced, "Keep the background white" and "Keep label colors unchanged": a
draft that Ask makes on this device is refused when it breaks one. Other lines are shown as notes.

## Give every photo the same look

With three photos or more, the page suggests a look, such as *White · Square · Medium framing*, and shows it on three
untouched photos. When every photo is already edited, the strip stays out of the way and **Looks…** remains in the header.

1. Change it with **Adjust** (size, background, room around the product, shadow), or say what you want in **Ask**.
2. Press **Use This Look on All**. The results are drafts: your photos do not change yet.
3. Look through them. Hold **Before** to compare, **Set Aside** what you do not like, and open **See Them Together** to
   see all of them the way a shopper would, the ones that differ most first.
4. Press **Keep**. Every photo gets a new version; the one before stays.

Photos that are doubtful are never kept by themselves. They stand under **Needs you** with the reason, and you can let
them be, fix them, or use the original. The first time, the page may ask to download the part that finds products (176
MB, once). It works on this device, and no photo is sent.

When a photo is held because the product was not found, press **Show the Product…** beside its reason, or choose it in the
photo's **Fix This Photo…** menu in **Review Results**. Press **This Is All of It**, drag a box around the product, or click a part to add it or take it
away. The look runs again with your outline, the next held photo opens, and the result says **Outline shown by you**.
A set is a product too: drag the box around all its things, or click each one. A thing in the box that was left out is
drawn in coral; click it to add it. A book, a card or a box seen from the front keeps its four straight sides. Click a
scrap that touches the product to take only the scrap away. A poster or an advertisement is held as **Words and pictures,
not a product photo**; choose **Leave It Out** in the same menu, or show the product in it.
Where the photo does not show the edge clearly, that stretch of the outline is coral: press **N** to see each such place up
close, at most three. If the look would still hold the photo, the window says why before you go on.
A cutout whose edge is ragged where the photo shows none, or that has a torn or floating part, is held as **Ragged edge**.
The window shows the place in coral; add or take away what is wrong, or press **Use It Anyway** if it is right.

**Looks…** is the same with more choice: pick your own samples, try the look on them, save it under a name, and use it
again in this or another project. A project without a look of its own lists the ones from your other projects. When fewer
than three samples pass, **Find Photos That Work** tries up to 15 more and shows those that do; you still accept them
yourself. Close the window during a run and it goes on when you open the app again. A look can also be saved to a file and
[run on a folder from the command line](saved-look-cli.md).

### Make a whole project shop-ready

**Project options ▸ Make Shop-Ready** (or **Make Shop-Ready** on the **Suggested look** strip) puts every product on a white square at the same size, with a soft shadow. It
starts at once, leaves out photos you have already edited, and shows each photo as it is done. Press **Keep Working**
(or close the window) to rate, rename, search, or open photos while it finishes on one line above the grid. **Undo All**
puts everything back. A photo with a doubtful cut-out stays as it was and is listed; press **Go Through These** or any
listed photo to open it ready to mend and step through the rest with **Save & Next Photo**.

It is made for products on a plain background, and it is strict: of 24 test photos it finished 9 and left 15 as they were,
each with the reason. A white product on a pale background may be left, because parts of it look just like the background.
Some edges come out a little rough, so look at the results large before you use them.

![Eight products in a project, each on a white square at the same size](../screenshots/shop-ready.webp)

### Find the photos that do not match

**Check Consistency** measures background, light, size, position and shape, and names the photos that differ from the rest
of the set. For each you can say **Fine, Leave It** or **Draft the Fix**. **Match All** drafts light, tint, background and size
for the whole set at once, and leaves the products' own colors alone. In Ask, "make them all look the same" does it too, and
"match them to the first photo" follows one photo. A pale thing never gets so much light that it turns plain white: its background is
changed instead, or the photo stays a little darker and the answer names it.

## Pick the best photos

<a id="cull"></a>

**Cull** shows one photo at a time, large, and goes to the next one as soon as you decide.

| Key | Does |
| --- | --- |
| **P**, **X**, **U** | Pick, reject, clear |
| **1** to **5**, **0** | Rate with stars, clear the rating |
| **←** **→** | Go back and forth |
| **Z** | See it at 100% |
| **C** | Compare two photos side by side |
| **⌘Z** | Take back the last mark |
| **?** | All keys |

The same keys work on a selected photo in the project, and **Space** opens Quick Look there. **Filters** shows only picks,
rejects, a rating, a shape, photos that are too small, and more. Rejected photos stay in the project but are not exported.

Turn on **View ▸ Group similar shots** to stack repeated shots of the same moment with the sharpest or best-framed guess first, compare a stack side by side with synced zoom, press **K** to keep one and set the others aside, or press **Keep the best of each** with one Undo (photos you already picked or rated stay unchanged).

## Work with a few photos, or one

- **Double-click** a photo to open it in the editor. Edit it and press **⌘S**: the edit becomes the project's photo.
- Click, **Shift**-click or drag a box around photos to select them. The bar at the bottom exports them, asks for a change
  in Ask, leaves them out of the look, or, under **More**, renames them, makes them shop-ready or puts them into another
  project.
- **Project options ▸ Run Automation…** and **Apply Recorded Steps…** repeat what you recorded in the editor on every photo.
  See [Repeat your steps](automations.md).

## Group photos by product

**Products** turns the page into a table with one row for each product and the photos that belong to it. Bring your list
with **Import List…**, pasted from a spreadsheet or as a CSV file; photos with a matching name or code join their product.
Importing an updated list asks before moving a photo whose product number changed, marks saved products missing from the new
list, and offers to rename photos still carrying an old number.
A cell you emptied in the new list empties that detail here too, and the window names what becomes empty before you import.
A column the list does not have leaves the saved details alone.
**Shot List…** says which photos every product needs (front, side, detail), **Missing Shots…** lists what is still to be
taken, and **Rename Photos…** names photos after code, color and shot.

If you have a product export from your shop, **Project options ▸ Match to a Product List…** fills in codes and titles.

## Export

When the photos are kept, the page offers **Export 6 Photos** with this project’s own last settings, never another project’s; **Change…** opens all of them. In a project without settings of its own, a line names what another project was last exported with; **Use These** takes it over. If a preset this project uses was changed or deleted, the export window opens first and says what is different. Before
that, **Export Photos…** stands at the top. While the page makes its own offer, you find it under **Project options**.

- JPEG, PNG or WebP, at full size, a long edge, or a square (with **Enlarge Them** when smaller photos should fill the square), and if you like a second size in the same export.
- **Keep each file under** a number of KB, for shops that set a limit.
- File names from the photo's name, a number, or product details.
- One ZIP file, or straight into a folder where the browser allows it.

Location and camera details are always removed. After a change, **Export 3 Changed** sends only what changed; **Export 24 Again** sends every photo once more. If the browser closes during a folder export, the page offers **Export Remaining Photos** and opens on the folder with **Skip it** chosen, leaving finished files alone and filling any empty one.

A photo kept from a look and exported as a PNG at full size is the same file the command line writes for it. Once you edit the
photo, the export shows your edit.

**Project options ▸ Destinations…** remembers where the photos go, such as a web shop, a marketplace and social media, each
with its own size (exact size, longest side, width, or own size), and shows what each one still needs. Before exporting, it
notes photos whose light edge differs from an added background, and afterwards it keeps track of files that stayed over a
size limit. To hand over several projects at once, select them on Projects and choose **Export to Destinations…**: choose
one folder once and each project gets its own folder and one combined report.

After such an export, **See Report ▸ Shop List…** saves a product list (CSV) in the form Shopify imports, with the new pictures. Choose
the list you exported from the shop, and everything else in it stays as it is. Shopify takes pictures only from web addresses, so
upload the files there first and paste the address of one of them. Nothing is sent.

## Brand kits

A brand kit holds a shop's logo (one for light and one for dark backgrounds), up to eight colors, two fonts and a saved
look. Make it with **File ▸ Photo & Brand ▸ Brand Kits…**. A kit changed in two windows keeps both changes; where both changed the same part, you choose. The colors and fonts then come first in the editor, and **Place Logo** puts the
logo on the open photo as its own layer. Each project remembers the kit whose logo you last placed in it and lists it first
as **Used in this project**. Kits stay on this device; **Save to File…** keeps everything but the logo.

## Undo, versions and deleted projects

<a id="version-history"></a>

| To take back | Do this |
| --- | --- |
| The last thing done in a project: a rating, a flag, a name, notes, the color, added photos, a product detail, Make Shop-Ready | **⌘Z** on the project's page. What it cannot take back, it says, and the next **⌘Z** goes on to the step before |
| The last thing done to a project on the Projects screen: a name, the color, Archive, Delete, dropped photos | **⌘Z** there |
| Photos that are still being added | **⌘Z**, then **Stop and Keep Photos** or **Stop and Take Out** |
| A look you kept, or an edit you saved | The details button (**…**) on the photo, then **Versions**: open an earlier one as a copy, or restore it |
| Everything done to some photos | Select them, then **More ▸ Back to Original** |
| Deleting a project | **Recently deleted** on the Projects screen, then **Restore** |
| Removing a photo from a project | Not possible. Your file on the computer is still there: add it again |

Restoring a version keeps the photo's current name and any Keep forever pin, and leaves the photo alone if that version's stored picture is no longer on this device. An archived project is only out of the way: **Archived** on the Projects screen brings it back.

## Back up a project, or move it to another Mac

<a id="portable-project-archives-gimpshoproj"></a>

1. **Project options ▸ Back Up Project…**, then **Back Up**. You get one `.gatesproject` file.
2. Copy it to the other Mac or browser and open it with **File ▸ Open…**. It becomes a new project there. Older backups, which end
   in `.gimpshoproj`, open the same way.

The file holds the photos with their layers, your original files where they can be read, ratings, products, notes and
looks. It does not hold earlier versions, export history, brand kits, looks from Adjust, text styles, layer styles,
export presets or conversations with Ask. If a photo could not be read, or if a 16-bit photo's 16-bit copy cannot be read and is
saved in 8 bits, the app says so before it saves. Whoever gets the file can read everything in it.

## Keep safety copies in a folder

Projects live in the browser's storage, and clearing that deletes them. **Storage ▸ Safety Copies…** on the Projects screen (also
in Settings) lets you pick a folder once. While the app is open, every changed project is copied there by itself. A line on the
Projects screen says when that last happened, or what is in the way. The app also looks at the copies again when it starts and in
quiet times, and copies again what is missing or damaged. If a photo is empty, cannot be read or does not open any more, its earlier
copy stays, and the line says so. Several computers can use one folder; each keeps copies of its own.
A photo changed in another app is copied when this app may read it. If the app is closed in the middle, copying goes on later where
it stopped. If the drive does not answer, the line says so after a few seconds, and copying is tried again later.

Beside the projects, the folder holds your looks, styles, recipes, presets, templates, colors, brush tips, brand kits with their logos,
pins and export settings of projects, and edits you have not saved yet. The window lists them, and **What stays on this computer** says what is left out and why.

**Bring Back Projects…** in the same window adds the projects and these things again, also on another Mac or after the browser's
data was cleared. Nothing here goes to **Recently Deleted**. A project that you changed on the other computer only is marked **Newer
than here**, and everything that will change is listed under **Will change here** before you press the button. The project stays the
same one, with its film, pin and exports; a photo that was edited there gets the edit, and the one before is kept under its versions.
If you changed it on both, both stay, and the list says what differs. Brand kits are added together: a color, font or logo from the
other computer joins yours. If the app closes while a project is coming back, bring it back again, and it goes on where it stopped.
Unsaved edits wait under **Recovery Copies…**, and **Save** puts them into their photo in the project. A deleted project's copy stays in the folder until you delete it
there. Browsers that cannot write into a folder, such as Safari and Firefox, need **Back Up Project** from time to time.

**Storage** also shows how much the projects take, and can ask the browser not to clear them.

## In the desktop app

- **Project options ▸ Watch Folder…** adds every photo you put into a folder to the project while the app is open. If you
  tick it, your look runs on new photos too, as drafts. A result is written into the output folder only after you keep it.
  Keep a photo again and its file there is replaced, unless you changed that file yourself: then the new one goes beside
  it. Saving a change you made by hand to such a photo replaces the file too. Several projects can watch the same
  folder: each gets all its photos, and a result file of its own.
- **Project options ▸ Schedule…** runs a saved look at a time you choose, on photos that do not have it yet.

## When something is not right

| You see | What to do |
| --- | --- |
| *Projects can't save in this browser* | Private windows and switched-off storage cannot keep projects. Use a normal window |
| *Another Creative Gates tab has the library database open* | Close the other tab, then **Try Again** |
| *Permission to read the file was denied* | The browser asks again after a restart. Allow it, or open the project from the same folder |
| *This photo's saved copy is no longer on this device* | The browser's storage was cleared, or the file moved. Add the file again |
| *The files for “…” were replaced after they were added* | Click **Say What They Are…** and choose for each photo: the same product, or another photo. Until then no edit goes onto it, and an unedited one is not exported |
| *Photos from an earlier version: nobody can check whether their files are still their own* | The export of originals says it once. Look at these photos if you copied new files over the old ones |
| Storage is full | Delete old projects under **Recently deleted**, or earlier versions of large photos |
| *Could not add* under **Watch Folder** | Make room or repair the file, then press **Pause** and **Resume**: these photos are tried again |
| *Could not save* under **Watch Folder** | Make room on the disk that holds the folder, or unlock the folder. The kept photos are then saved by themselves |

A project holds up to 5,000 photos. Cloud backup exists only in the [hosted version](hosted-access.md).
