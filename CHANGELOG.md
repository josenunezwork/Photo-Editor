# Changelog

All notable, user-visible changes to GIMPshop Web are recorded here.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).
This project is pre-1.0 and does **not** yet follow Semantic Versioning; the
`version` field in `package.json` stays `0.0.0` until a first tagged release.
Production releases are cut by `.github/workflows/deploy.yml`, which stamps a
`release-YYYYMMDD-<sha>` git tag on each verified deploy (see `AGENTS.md`).

Add an entry under `[Unreleased]` for any change a user would notice — a new op
or tool, a workflow or shortcut change, a file-format change, or a fixed bug that
altered behavior. Internal refactors, tests, and docs-only changes don't need one.

## [Unreleased]

### The night to 25 December (2026-12-25)

#### Layers and light
- **Layer > Put Behind…** sets a layer, such as words, behind the person or thing you press in the photo. It stays behind when you move it.
- **Lock Transparent Pixels** (`/`) lets you recolor a layer without painting past its edge.
- **Stamp Selected Layers** makes one new layer of the selected ones and keeps them.
- **Paste Into Selection** puts a copied picture inside the selected area.
- **Transform Again** repeats your last move, turn or resize, also on a copy.
- **Match Color** gives a placed thing the light of its scene and leaves it its own color.
- **Add Contact Shadow** lies where the thing stands, seen from any angle.
- A press on the end of a layer's name no longer deletes the layer.
- A mask gets room when a blur is added or made wider, and moving clipped or masked layers redraws only what changed.

#### Filters and painting
- **Color Temperature** is now called **White Balance**. Search finds it by both names.
- **Smooth Skin** evens out blotches, redness and shine and keeps the pores. It finds the skin by itself, or uses your selection.
- The **Brush** and **Pencil** also paint with **Overlay**, **Soft Light**, **Color** and **Luminosity**.
- **Filter > All Filters…** shows every filter as a picture of your own photo before you choose one.
- Stipple, halftone, crosshatch, ink lines, grain and scanlines start at a size that suits the photo.

#### Projects
- **Make Shop-Ready** works on a whole project or the selected photos: every product at one size, with one **Undo All**. Doubtful cut-outs stay as they are.
- **Give This Edit to…** gives one photo's edit to the project's other photos, with one Undo. A photo that joins later is offered it too.
- An export asks about unsaved changes first: **Save All and Export**, or **Export as Saved**.
- **Back to Original** brings several selected photos back at once.
- Imported photos stand in the order they came.

#### Saving
- **File > Save All** saves every open photo that has changes and names what could not be saved. **Close All Photos** can save them all in one answer.
- **Save** never replaces a project file that another program changed since you opened it, and says so.
- A damaged photo is refused in one sentence.

#### History and Before
- **Before** shows the photo as it was opened, fitted to every crop and turn since.
- Right-click a step in **History** to take an added adjustment out and keep the later steps, or to show that step as **Before**.
- **Save These Steps** can repeat a Look.

#### Cut-outs and repair
- **Refine Edge** has a **Hair Brush**: paint over hair and its strands come out.
- Cut-outs lose the pale line of their old background, and a new background color replaces the last one. Double-click it to change the color.
- **Select Subject** keeps a product apart from the board it stands on, keeps a person's whole shirt, reads a placed photo by itself, and says when a piece may be missing.
- **Replace Contents** on a cut-out cuts the new photo out too, and stands it in the old one's place.
- One click of the **Healing Brush** takes a soft spot with its edge, also with a ring smaller than the spot.
- **Content-Aware Fill** takes a hair, a wire or a whole cord away, and no longer copies other drawings into print.
- **Auto** keeps grays, skin and sand as they are, and brings dark photos up.

#### Size, export and text
- **Same in Another Size…** makes the open picture again as a square, a story, a banner or your own size.
- **Canvas Size** offers to fit the photo in when a size would cut it.
- The **Print** preset writes 300 ppi and says how large the photo is on paper, and whether it is sharp at that size.
- **Add a Second Size** writes the same picture once more, smaller, in the same export.
- **Export Photoshop** is in the **File** menu of Essentials too.
- A text layer grows with its words, and long lines wrap at the photo's edge when you open them again.
- Dashes with round or square ends show their gaps.

#### Moving about
- **Two Up** starts in step: both photos at 100% in the same place, or each fitted to its half.
- Changing photos is quicker, and keys pressed meanwhile count for the new photo.
- `,` and `.` step through the brush tips, and imported tips stand in the right-click menu at once.
- Below 100% the canvas is smoother between whole zoom steps.

#### Ask
- Ask's ideas stay in place and work without an image engine, and a picture you add goes in as a layer.

### The evening of 24 December and the night after (2026-12-25)

#### Finding your way
- **Help > What's New** shows the latest things the app can do, each with a small drawing and a **Try It**.
- **Command+K** opens **Search Commands** from an open menu, with the words you typed there. A menu or shortcut list that finds nothing leads there too.
- After a command from **Search Commands**, the keyboard is back where it was.
- Screen readers hear every new step once, and a layer that was shown or hidden.
- The focus ring shows on refused buttons and chosen cards.

#### Opening, closing and coming back
- After a crash, one press on **Restore All** brings every unsaved photo back, each shown by its picture, with the one you worked on last in front.
- **File > Close All Photos** closes everything, and asks about each unsaved photo first.
- Photos dropped on **Start** while another opens wait their turn, and a folder comes in by name.
- A photo you saved is listed once on **Start** and opens at once.
- **New Canvas** offers a post, a story, a banner and a postcard.
- Changing photos quickly always opens the one you asked for last, and the zoom, the title and **Undo** never belong to another photo.
- When the browser's storage is full, going to another photo says why it cannot, and offers a copy as a file.

#### Photoshop's keys
- Hold **Command** to move a layer with a paint, fill or selection tool in hand, and **Option**-drag to copy it.
- **Shift+Option** with a letter sets the blend mode, and two quick digits set an exact opacity or flow.
- **Shift+Delete** opens **Fill**, **Shift+Command+J** cuts the selection to a new layer, and **Control+H** hides the selection outline.
- About twenty more keys work and stand in the menus, for **Auto Levels**, **Feather**, **Refine Edge** and **Stamp Visible** among others.
- **Quick Export** moved to **Shift+Command+'**. Its old key now stamps the visible layers, as in Photoshop.
- Right-click with a brush for its size, hardness and tips.
- Right-click also offers **Fill**, **Cut to New Layer**, **Convert to Smart Object** and **Flatten Image**.

#### A product photo, ready for a shop
- **Image > Make Shop-Ready** puts a product straight, on a white square, with a soft shadow. Each part has a switch, and a doubtful cut-out waits for your look.
- **Add Contact Shadow** lays the shadow under every leg of a chair or table.

#### Selecting and cut-outs
- **Select Subject** and **Replace Background** give products a clean, smooth edge, and keep a two-toned product whole in front of a wall and a table.
- White plates and panels on white are cut out whole. A doubtful cut-out says that it may be wrong.
- **Mend Cut-Out** follows the edges in the photo, so a loose stroke adds or takes away just the thing it lies on.
- **Color Range** takes several colors: **Shift**-click adds one, **Option**-click takes one away.
- A marquee or freehand lasso can start beside the photo, and draws a new area after **Select All**.
- **Add Mask** takes the selection with it, so you can paint on both sides of the mask's edge.
- The **Channels** panel loads a channel, or the brightness, as a selection.

#### Repairing and painting
- One click of the **Healing Brush** removes a spot up to 384 px wide. Where nothing nearby fits, it says so instead of smearing.
- One stroke takes a scratch across print off as one piece, and healing works right up to the photo's border.
- **Find Specks** leaves rivets, locks and the holes of printed letters alone.
- **Content-Aware Fill** on a plain background no longer copies other objects in, and works on an empty layer above the photo.
- A stroke keeps its tool, color and opacity when you press the next key a moment early.

#### Text and shapes
- Twelve text styles and a set of labels are shown with your own words, sized for the photo.
- The font list draws each name in its own font, has favorites, and previews on the photo.
- **Readable** picks the ink that shows up under your words, light or dark, and adds only as much shadow as they still need.
- Long text wraps at the edge of the photo.
- A shape's stroke width, dashes and corners are sliders you see live on the photo.

#### Layers, color and adjustments
- A layer's small picture shows its own Levels, Curves and Looks.
- A photo you drop or place arrives with the transform frame on it, and **Enter** gives your tool back.
- **Replace Contents** keeps a picture's proportions behind a mask and in perspective.
- Press a color swatch to color the selected text and shapes, or drop it on one. Saved colors can have names.
- **Match Color** reads only the visible part of a cut-out, and starts it at half strength.
- **Curves** takes one tone after another straight from the photo.
- **Add** in **Adjust** finds adjustments by everyday words such as brighter or warmth, and the list stays still while you work in it.
- Filter previews on large and masked photos look like the result.

#### Crop and canvas
- An unfinished crop is there again after another tool, whichever ratio began it.
- A crop to a ratio keeps that ratio to the nearest pixel, and a second **Enter** cuts nothing more.
- Making the canvas larger again in the same color stretches the **Canvas Fill** that is there.
- In **Two Up** both photos are equally sharp when you zoom in.
- A guide's position takes sums such as `+10` or `*2`.

#### Export
- Type the **Largest file** you can use, and the best quality that fits is found for you.
- One file that is too large no longer holds back the others, and a refused export says why.
- **Quick Export** writes every size and format of your last export again.
- A Photoshop file holds each layer at the size, angle, color and mask you see in the editor.
- A hidden layer can be exported on its own.

#### History and notices
- **Save These Steps** opens on the steps that can be repeated, and names each setting as its slider does.
- **History** opens on the step you are on.
- Notices no longer cover the crop bar, and leave once you have done what they ask.

#### Ask
- Ask for an arrow and Ask hands you the arrow tool, so what you draw stays a line you can edit.
- Ask straightens a photo as **Auto** in **Crop** does, or says that it is not sure the photo is crooked.
- **Keep** works again for results made before 16 December on a photo with a turned small layer.
- Picking a gray or a tone on the photo while Ask is open no longer marks an object for Ask.
- A photo you open always shows as it is, even when the pointer rests on an idea.

#### Projects
- Project photos have sharp small pictures. One whose file is gone offers its kept copy or another file.
- A project opens at its top, and filters stand in a row of their own.
- An export shows its progress in the tab title, and on the Dock icon in the Mac app.
- A ragged outline is mended from the photo first, and held when it still looks wrong, never marked **Ready**.

#### Speed
- The first brush stroke starts without a pause, and shadows, strokes and glows cost only what they cover.
- The editor starts with less code, and the offline install is smaller again.

#### For an agent working on the code
- One table says which files every lazy part needs, and a worker reads the imports of the files it downloads (`scripts/sw-build.ts`).
- The chunk lists are checked by their rule, not by their length, so a new file no longer stops a landing for the count alone.
- Painting, healing and selection code loads with the renderer. A test that drives a tool loads that code itself.
- `src/lib/shell/commandKeys.ts` gives a menu command a key: one row runs it and prints it in the menu.
- The set-up check follows what the test set-up imports, not what it only stands in for.

#### For other parts of the repo
- Folder batches and saved Looks use the mended outline, so a photo with a ragged outline can come out differently, or be held (ADR 2121).
- Text styles in a recipe choose an ink that reads on the photo.
- Ask, the engine and batch runs keep their own outline of a product. The smoother edge is only in **Select Subject** and **Replace Background**.
- A Photoshop file writes a scaled, turned or adjusted layer as finished pixels, with a warning that names it.

### The rest of the same day (2026-12-24)

What landed after the section below.

#### Opening, tabs and finding work
- **Recents**, **Open Recent** and the search on **Start** open the photo with your last edits, not the untouched file.
- Unsaved work that can come back always offers **Restore**, and shows its own picture and its project.
- A slow opening shows a card that says what it waits for, with **Cancel**.
- A file whose photo is already in the project is recognized, with **Add as a Copy**.
- **Save** stores the photo as it was when you asked, whatever you do next, and the tab shows that it is saving. Asked for during a stroke, it runs when the stroke ends.
- Going to another photo works with text, a lasso or a crop still open, and keys pressed while it arrives count.
- **View > Two Up** shows two open photos side by side, both live. Drag a layer from one to the other, or onto a tab.
- **Search Commands** understands plain wishes such as "remove the cable" or "bigger canvas", shows each command's picture, and says when the app cannot do something.
- Closing says **Close Photo** everywhere.

#### Putting photos together
- **File > New from Photos** has layouts for two, three or four photos, before / after and a row. A photo dropped on a frame fills it.
- Photos placed together stand side by side, all selected, with one **Undo**.
- Drag the small picture of the photo in the top bar, or a layer from **Layers**, out of the window to get a file.

#### The photo and the tools
- **Edit > Find Specks** rings dust, lint and small scratches and cleans them in one step.
- **Healing Brush**: a ring only as large as the spot cleans it whole, with no gray disc left.
- **Blur** and **Sharpen** brushes make a clear change at any photo size.
- Brush tips show a stroke in your color and a dab at its size on the photo.
- **Shift**-click lines work on large photos, with a preview as wide as the brush.
- **Liquify**: Twirl, Grow and Shrink go on for as long as you hold the button.
- **Crop**: **Auto** straightens only when the photo's own lines settle the angle. You can type the angle, or use **Draw Horizon**.
- **Crop**: **Enter** in a size shows the frame, and **Enter** again crops.
- After a click in **Layers** or **History**, or a number you typed, the next key acts on the photo.
- Hold a tool's key while you use it, and letting go brings back the tool you had.

#### Selecting and cut-outs
- **Magnetic Lasso** follows an edge by itself.
- **Select > Smooth** rounds corners, and **Grow**, **Shrink** and **Border** no longer make them square.
- A cut-out from **Replace Background** or **Select Subject** can be mended on the photo before you keep it: click a product to keep or drop it, or brush parts in and out.
- **Replace Background** keeps the subject of the photo you see, whichever layer is selected.
- **Load Selection** closes once the selection is loaded, and lists of saved selections keep themselves current.

#### Layers
- **Move** takes the layer you see under the pointer, not a clear or masked part above it.
- **Move**'s position and size fields act on several layers or a group as one.
- **Ungroup**, **Merge Down**, **Flatten Image** and **Delete Mask** work at once, with **Undo**. Ungroup asks only when the photo would change or something would be lost.
- On a mask, white always reveals and black always hides, on an inverted mask too.
- **Add Mask** with an empty layer selected masks the photo and says so.
- Pixels moved out of a masked layer are no longer cut off by its mask.
- Turned, skewed and warped layers end in a smooth edge, on the photo and in exports.
- Blend mode pictures show the layer itself.

#### Adjust and Looks
- **Edit > Copy Adjustments** takes the adjustments of one photo, and **Paste Adjustments** puts them into other open photos, each shown before and after.
- A run of arrow-key taps on a slider, dial or number is one **Undo**.
- A double-click puts more sliders back, Export's quality too.

#### Shapes, badges and SVG
- Draw arrows: a line can have arrowheads at its start, its end or both.
- **Layer > Add Badge** puts a price, a discount or a New on the photo. Its words shrink to fit the shape.
- An SVG logo opens, drops and pastes as shapes that stay sharp at every size. A photo or chosen layers can be exported as SVG.
- Hundreds of small shapes and arrows fit on a large photo, where about ten did.
- The **Pen** goes on from an open end, and adds or takes away points on a drawn path.
- **Add Text Layer** starts at a size that fits the photo.

#### Color
- **Esc** after **Enter** closes the picker and keeps the color you confirmed.

#### Export
- The first export keeps the photo's size, and a smaller one says so.
- Choosing a preset no longer moves the other settings, and each choice shows its size in pixels and on disk.
- A second size of the same photo gets a name of its own.
- **Compare Formats** shows two formats side by side.

#### Ask
- Cut-outs leave no pale line of the old backdrop around products, lettering and gaps. On large photos a paid cut-out takes its edge from the original photo.
- Recoloring a marked object reaches its edge and does not stain the backdrop.
- A paid picture that came back but was not used is headed **Image edit not used**, not as a declined request.
- After a contact shadow the product stays the chosen layer.

#### Projects
- The list of looks and the proof sheet count kept photos as the project page does, and a rejected photo is no longer called kept.
- The editor's button back reads **Projects** when the project holds only this photo.

#### Panels and notices
- In Pro, drag a panel's header to move it, or press **Option+Up** and **Option+Down** on it.
- **Window > Panels** hides a panel and brings it back where it was. Folded panels share one row of pictures at the foot.
- Each problem shows one card with one reason, and the card leaves once the edit works.
- Boxes for a palette, a guide or a saved selection close when their work is done, with **Undo** in the notice.

#### When memory runs out
- An edit the graphics card has no room for is refused whole, never half made, and the photo and **History** stay true.
- When a photo reaches its limit, the card offers to clear the oldest **Undo** steps and says how many.
- **Undo** no longer gets stuck after a mask or a layer is deleted.
- Changing photo no longer stops the whole editor when a photo was put aside to save memory.

#### The Mac app
- **Command+W** closes the photo, **Shift+Command+W** the window, and **Control+Tab** goes to the next photo.
- Files opened from Finder get tabs of their own and stay in Recents, in the Dock too.
- The app can share a photo, and quitting loses no work.
- **Power** offers your own Antigravity for making pictures. It is off until you choose it, and says first what is sent.
- **Power** shows what the running engine itself makes pictures with.

#### Speed
- The editor starts with less to load, and the offline install is about 100 kB smaller. Rarely used dialogs and file readers are stored soon after the first visit, and say so if you need one before that.

#### For an agent working on the code
- `npm run app:walk` works through the editor at random and writes down the shortest steps to whatever breaks (`docs/agents/walking-the-editor.md`).
- `npm run app:drive` drags any control, photographs one part, films a movement as a strip and pairs before with after.
- `docs/agents/lanes-and-landing.md` says on one page how a branch lands and where each check lives.
- Landings no longer rewrite the long lists of sizes and sources, and a merge finishes by itself when only generated files conflict.
- The stored copy of the menus is gone. Command ids and danger classes stay pinned.
- One typed table lists the dock panels and one says how each tool behaves on the canvas.
- Files and folders carry the names on screen: the Ask panel, Activity, Looks, Destinations, Check Consistency, Apply Recorded Steps, the project status line and the export formats.
- The canvas, the app shell, the store and the renderer gave more named parts to files of their own.

#### For other parts of the repo
- `window.gimpshopAutomation` now loads in the background just after the first screen. A script waits until its `readiness.state` is `ready` before the first call.
- A line's stroke has a new optional field, `heads`, in saved files. An older build shows the arrow, but loses the heads when it edits or saves the shape (ADR 2114).
- A new shape's layer is as large as the shape, not the photo, so code that keeps a shape's points over several edits must follow its layer (ADR 2116).
- A photo frame is a shape layer with a photo clipped to it, so saved files have no new kind of layer.
- Ask and cut-out code keeps the square way of growing and shrinking a selection. Only the **Select** menu changed.
- An agent adds a badge as a shape and a text with its own tools. **Add Badge** itself stays with the person.
- The sample checking and photo preparation workers are smaller and give the same answers.

### One day of changes to the editor (2026-12-24)

#### Opening and tabs
- On **Start**, drop photos anywhere: the whole window becomes one target that says what will happen.
- **Start** shows your recent files as large pictures you can walk with the arrow keys.
- **New Canvas** draws each size as a page in its own proportions, with the sizes you used last first.
- Opening a project photo that is already open shows its tab, with your unsaved edits, instead of opening it twice.
- **Save Project As…** says **Saving…** while the file is written.
- A picture you paste as a new document, and text you are still typing, are asked about before they are closed or lost.
- A canvas or project photo you have not changed closes without a question.
- Hold **Option** while dropping a photo to open it in its own tab.

#### The photo and the tools
- In Pro, the tools stand in one column. Related tools share a place: hold it to see the others.
- The first time you pick a tool, a small drawing shows its gesture. **Show hints** behind **?** in the status bar turns these off.
- Each tool's options are one short row, with the rest behind **More** and a dot there when something in it is changed.
- The brush starts at **Flow** 100%, so one pass is solid. It was 35%.
- The brush ring shows the paint, a new size or hardness, and whether the tool adds or takes away.
- **Caps Lock** swaps the brush ring for a fine crosshair.
- **Crop** is ready as soon as you pick it, and picking it no longer moves the photo.
- Every crop ratio is drawn as its shape, and dragging outside the frame straightens the photo.
- Right-click on the photo names what is under the pointer and offers what fits it.
- **Canvas Size**: pull the new edges on the photo itself.
- **Image Size**, **Rotate** and **Trim** stand beside the photo, show the result on it, and keep their settings when you press the photo.
- Drag the zoom figure to zoom, or open a small map of the photo from the view bar to move around.
- A guide you drag says how far it is from its neighbors and catches at the thirds.
- After a click on the photo, letters pick tools even with **Ask** open. Press **/** or click the box to type to Ask.
- Holding **Space** and dragging pans the photo right after it opens.
- **Clone**, **Healing Brush** and **Remove Red-eye** work on a layer that is turned, resized or flipped.
- A press while the photo is still gliding stops it and paints, selects or types right there.

#### Selecting and moving
- While you drag a selection, the pointer shows whether it adds, subtracts or intersects.
- The strip over the photo offers next steps for what is in hand: a selection, a shape, text or several layers.
- Rest on a next step such as **Crop to Selection** to see it on the photo first.
- A handle grows and takes color under the pointer, and a snap line lights up as it catches.
- The rulers mark the reach of a layer while you drag it.
- With an area selected, the **Move** tool and the arrow keys move its pixels. Hold **Option** while dragging to copy them.

#### Layers
- Deleting a layer in the **Layers** panel no longer asks first. The notice offers **Undo**.
- Hiding a layer puts an **Undo** on its row that shows again exactly what you hid.
- Drag down the locks to lock several layers.
- Rest on a layer's row to see its outline on the photo.
- **Delete** on the photo removes the chosen layer, with **Undo**, or says why it cannot.
- Thumbnails show the whole layer, and small layers are shown close up.
- Each blend mode in the list shows this photo wearing it.
- In Pro, the **Layers** panel keeps rows in sight whatever else is open.
- In Pro, **Adjust** takes the height its settings need while you work in them and gives it back when you leave. A divider you placed stays.
- **History** has a timeline to drag along, puts runs of one action in one row, and says what changed with the figure.

#### Adjust and Looks
- Each look is a small picture of the open photo, and so is each choice in **Add adjustment**.
- Choosing another look replaces the one before it, from the grid, Search Commands or the strip, and a reopened project still shows which look is on.
- Rest on a choice in **Add adjustment** to try it on the photo.
- Style presets show on the photo while you rest on them, and picking a second one replaces the first.
- Reset or delete any adjustment from its own row.
- **Curves** and **Levels** show the tone under the pointer.
- Any value can be dragged, typed as a sum such as 20+5, or put back with a double-click on its slider.
- Slider tracks show what they measure, and every angle uses the same dial, which catches at right angles.
- A mask's feather and density show on the photo as you set them.
- **Scopes** mark lost shadows and highlights, read the value under the pointer, and follow a slider without stutter.

#### Text and shapes
- A shape or text keeps its handles after you make it. Arrow keys move it and **Delete** removes it.
- The options row changes the framed shape or text live, with one **Undo** step for each drag.
- Fill, outline and width can be changed on 12 and 24 MP photos too.
- Text keeps one frame while you type and after, its corners scale it, and **Esc** keeps the words.

#### Color
- The picker has a larger square, colors from the photo, and an eyedropper that reads the photo.
- Rest on a swatch to try the color and read its name.
- White and black swatches keep a visible edge.

#### Filters
- Filters show on the photo itself while you set them, with presets as pictures of this photo.
- A click outside a filter no longer closes it.
- Recent filters are listed in the **Filter** menu.

#### Export
- **Export** opens ready to save, with less-used settings under **More options**.
- Each format shows the size of its file.
- Zoom and drag the preview, and compare it with the original across a divider at 100%.

#### Ask
- For a set of photos, look at the first result and use **Say What's Wrong** to correct it before the rest are sent.
- Words such as "this" and "here" mean the area you marked, and after a **Keep** the next request uses the area marked now.
- Paid pictures keep more fine detail, and large photos keep their own shape.
- Dark things added on a plain background keep their true color.
- When the first paid try at removing something fails, the second says what was wrong with it.
- When a plan is used up, Ask names it, says when it is back if that is known, and holds **Send Again** until then.

#### Preferences and layout
- Dialogs can be dragged by the header, reopen where you left them, and no longer blur the photo.
- Type in an open menu to filter it, and read under an unavailable row why it is off.
- Notices that only ask you to do something first leave by themselves. Real failures stay until you dismiss them or the attempt works.
- **Keyboard Shortcuts** jumps to a group, and the status bar's **?** lists what the tool in hand can do.
- Scroll bars are easier to see in both themes, and so are unavailable words and the keyboard ring in the light theme.
- At most three notices show at once; the rest fold into one line.

#### The Mac app
- The window buttons sit in the app's top row, which drags the window, and the window reopens where it was.
- The menu bar has the editor's commands, and the window is named after the photo.
- **Command+M** opens **Curves**, and **Control+Command+M** minimizes the window.
- One **Power** screen says what does the thinking, what makes pictures and which accounts are ready.
- AI tools installed with a version manager are found, and a tool that is refused says why.

### Two days of changes across the app (2026-12-20 to 2026-12-22)

#### Ask
- When **Ask** opens the image engine because it cannot make a change on this device, it always stops at the Send card and says why.
- The line under the box names the image service that paid images go to, with the most it may spend.
- **Send** waits for an object you just marked. Pressing it again sends without the mark.
- Keeping one photo of a set leaves you in the review, and a Send card you closed comes back with your edited words and references.
- On a set, **Try One First** names the photo it will draft, photo numbers match the drafts, and **Esc** asks before dropping drafts you have not kept.
- On a set, Ask can crop and straighten, brighten only the dark ones, repeat your last request, and answer which photos are too dark. A photo that could not be drafted keeps its place with **Try Again**.
- Keeping a set leaves the project page in view, with **Stop** beside the count.
- A late second click no longer starts, sends, keeps or undoes something that has just appeared under the pointer.

#### Projects
- **Undo** and **Redo** work on the project page for ratings, flags, names, product details and groups.
- Select photos with a dragged box, arrow keys and **Shift**, find one with **/**, and open **Photo Info** with **I**.
- A saved look can be deleted from **Saved Looks ▸ More ▸ Delete…**, after a question that says how many photos were made with it.
- **Check Consistency** finds the photos that do not match the rest in light, color, background or framing, and drafts a fix for each on this device.
- **Run Automation** includes the samples you approved, and its results open full size.
- Selecting or filtering photos no longer moves the grid, and **Activity** sits in the project list's side rail.
- The project page shows how far along the photos are: chosen, edited, checked and delivered, with what needs you and what happened while you were away.
- **Products** shows a project as a table with codes, colors and shots. Import a product list, set a shot list, see what is missing, and rename photos from product details.
- **Destinations…** remembers each place a project is exported to, its settings, and which photos it still needs.
- **Save as Template…** and duplicating a setup start the next project the same way. The Projects page can show a list as well as tiles.
- **Back Up Project…** now carries product groups and details, instructions, saved decisions and saved looks, and lists what it holds first.
- A brand kit holds a logo and two fonts, and **Place Logo** puts the logo on the open photo.
- **Quick Look** takes rating and flag keys, and large projects scroll and mark photos faster.
- **Run Automation…** can try one photo first, and **Stop** keeps the finished ones.
- The desktop app's **Watch Folder…** and **Schedule…** buttons say what each is doing.
- After you replace, add or remove photos, `catalogue:release` makes only those photos again. A finished release with no changes returns in seconds, and answers about a replaced photo no longer count.

#### Editor
- **Canvas Size** has margins, shapes, fills and units. **Trim** and **Revert to Saved** are new.
- Style only the letters you select, with **Cmd/Ctrl+B** and **Cmd/Ctrl+I**. The color picker keeps recent colors, and **Esc** puts the old color back.
- Moving, aligning and transforming go by the visible artwork. Filter dialogs show an area at 100%.
- Flipping a painted layer keeps the paint where it is, and restyling part of a text line no longer moves the line.
- **Effect Presets** in the editor are now called **Looks**.
- Showing or hiding a layer is no longer an **Undo** step, and it no longer clears **Redo**.
- **Undo** and **Redo** step an unfinished text edit from the menu and the **History** panel as well as the keys. Undo buttons elsewhere ask you to finish the text first.
- A 16-bit photo stays 16-bit in the project file, in a duplicate and in a recovery copy.
- **Image Size** takes a resolution and print size in inches or centimeters, and can keep hard edges. **Rotate Image by Angle** and **Reveal All** are new.
- **Merge Layers**, **Merge Group** and **Merge Visible** join **Merge Down**, and **Cmd/Ctrl+E** follows the selection.
- **Free Transform** snaps to guides, edges and equal spaces, and works on several selected layers from the Inspector too.
- **View ▸ Two Up** shows another open tab beside the canvas, with its own zoom.
- Document tabs have a menu: **Close Others**, **Close to the Right**, **Close Saved**, **Duplicate** and **Show in** its project.
- **Film Grain** no longer repeats as a visible pattern. Photos that already use it look the same.
- Dragging opacity or a layer in a deep stack is smoother on large photos.
- A file over the size limits can be opened as a reduced copy, and a save that could not be opened again is refused before it replaces anything.

#### Look and feel
- US spelling, icons, cursors and button styles match across the app. Fewer notices interrupt, and recent ones stay in a list.

#### Privacy and consent
- Both large on-device models, the one looks use to find the product and the one behind Ask's marks, ask before they download. After **Not Now**, photos that need the first one wait for a check.
- **Photo Info** says which exports carry a photo's location.
- When storage is full, the crash-recovery notice says what to delete, then saving tries again by itself.

### Added
- **Save as Project Look…** turns a compatible framing kept in **Ask** into a reusable Project Look after you review and accept three passing samples.
- In look review, **Need a check** supports J/K navigation, exports the held photos and reasons as CSV, and lets you retry a cutout on one photo by marking the product.
- On-device Project Looks can match exposure and white balance to a reference photo and add a contact shadow. **Logo Detail** can show a whole review section at once.
- **Ask removes small logos and watermarks on this device.** Review the repair on the photo, then **Keep** to add an editable repair layer in one step with **Undo**.
- **Copy selected pixels** copies the marked area. **Match Color to Reference**, **Replace Background** and **Add Contact Shadow** add editable treatments, **Refine Edge** can refine part of a selection, and Exposure, Saturation and White Balance are available as adjustment layers.
- **Import Folder as Project…** in the Project Hub opens a folder as a project with linked originals. An existing project can add a folder alongside individual photos.
- **Catalogue export** offers JPEG, PNG and WebP, long-edge presets, background settings and a filename preview with optional suffixes. Review what was delivered and resume an interrupted folder export using the same filenames.
- The saved-look CLI plans folder batches with `--dry-run`, reports exit status and grouped holds, and verifies earlier outputs before continuing with `--resume`. Use `--allow-smaller` to opt in to a smaller frame when enlargement is the only hold. [Saved-look CLI](docs/manual/saved-look-cli.md)
- The saved-look CLI can author a look, package verified results under SKU names and open a run as an editable Local review project with its held photos. [Saved-look CLI](docs/manual/saved-look-cli.md)
- **Save to Projects** saves an open standalone photo as an editable local project. Later saves update that project photo. **Save Project File** is available for an archive copy.
- **Image engine sets** prepare separate drafts across photos under one confirmed allowance. A Collection starts with one test photo and can work on up to four at once after you continue.
- **Keep editable Ask results across photos.** Keep native adjustments, editable layer compositions, and edits limited to a selected area. Each open photo has its own Undo, and closed project photos save an editable version you can undo independently.
- When configured with both image providers, Ask can offer **New Request** with OpenAI after an eligible Gemini refusal. The new Send card names OpenAI and requires fresh sharing consent and a sufficient spending limit.
- In the agentic build, **Teach a Step** can use the optional image engine to write a step for a saved look. The editor checks sample and held-out photos on this device before you can save the step. Saved steps run locally, and portable look files leave out photo-specific proofs.
- The optional **image engine** can use OpenAI Images with any supported planner. Its standalone image service can use reference photos explicitly selected for sending. The evaluation bench can select its image service and rubric judge separately.
- **Ask** can edit single-layer transparent cutout PNGs on this device, using their own transparency as the subject boundary. Ask can also add a grounded product shadow and extend cutouts or simple studio backdrops to a square.
- **Make These Consistent** recognises shared corner logos across a photo set on this device so a look can keep, remove, or replace them, and puts the logo on its own editable **Logo** layer when you **Keep** a result.
- On-device look settings support modest enlargement up to a cap and a **keep at its own size** option for smaller photos.
- **Group by product** in project **View** arranges product angles and detail shots into product rows on this device, flags rows whose photos are framed differently, starts **Make These Consistent…** for one product, and lets you drag photos between rows or adjust grouping from each photo’s **More** menu (**Not This Product**, **Move to…**, and **Group Automatically**) with **Undo**.
- **Options → Match to a Product List…** matches project photos on this device to SKUs and product titles from a shop CSV with a tickable preview and **Undo**, shows SKUs on tiles and in search, adds **Clear Product Details** in **Selection Actions**, and lets **Export Selected** name files by SKU and include an `export-list.csv` manifest.
- **Replace N with the New Files…** after importing matching files replaces existing project photos in place while keeping ratings, flags, product details, and the earlier file in **Versions**, with a reviewed pair list, unticked warnings on smaller or reshaped files, and **Undo Replace**.
- When a catalogue mixes large and small photos, **Make These Consistent** can split the set into size-matched looks instead of enlarging smaller photos, and warns when a prepared result is much smaller than its original.
- **Proof Sheet…** in the look review’s **More** menu, the saved-looks list, and the `method` command prepares before-and-after contact sheets on this device (6 or 12 pairs per page across kept, kept-and-ready, or all results) and saves them as PDF, PNG, or JPEG without changing the project.
- **Use a Look from Another Project…** and **Open a Look File…** try another project’s saved look or a JSON look file on sample photos in the current project, and **Save Look to a File…** saves any saved look’s settings to share.
- Project **Filters** add **Size** (smaller than 500 px, smaller than 1000 px, or 1000 px and larger), **Shape** (square, wide, or tall), and **Look** state (**Has a kept look**, **Ready to keep**, **Needs a check**, or **No look yet**). Plain-background product sets in **Ask** also offer shop starting points (**White background**, **Even out the lighting**, and **Sharper**) and show sharpening in set previews.
- **Undo All Kept** in the look review's **More** menu puts back every kept result of that look after one confirmation, with a moving count, **Stop**, and a summary that lists any photos still kept.
- **Export Kept Photos…** in the look review and **Export Photos with This Look…** in the saved-looks list open the usual export with just those photos.
- **Make These Consistent…** from a Check group works only on that group's photos, on this device, from samples to results.
- **Check** beside **Cull** opens a storefront grid immediately. Groups of photos that stand out appear as the on-device check runs. Select a group or start a consistent look for it.
- **Options → Find Duplicates…** groups matching photos even if their dimensions or quality differ. Review which to keep, compare dimensions and useful size differences, and confirm which copies to remove.
- A saved look can choose a square, a 4:5 portrait, or a custom output size and an exact background color. The result size appears in the summary and the suggested look name.
- After undoing a kept look, you can keep that result again from its own card while the photo is unchanged. **Keep All Ready** leaves undone results alone.
- Saved looks show which photos have already been processed and can be applied to photos added later.
- When a saved look was made with an earlier editor, the project explains why it needs to be tried again. **Try Again on Samples** opens sample selection with the saved settings, and you can save a new version after reviewing the results.
- Project look review shows the result size and compares each prepared photo with its original. Keep one photo or all the ready ones, and undo an individual Keep to restore the original. If browser storage is short, the review shows how many fit and lets you check again after freeing space.
- Make These Consistent shows each sample result as soon as it is ready instead of all at the end. Replacing a sample keeps the results and decisions of the others and tries only the new one. A sample the method could not start on shows its reason without a list of unmeasured checks. With no image engine connected, the engine choice is one line and a way to connect, not its sharing and spending terms; the on-device choice says it uses its own settings rather than the description.
- Appearance follows the system for new installations, with remembered System, Light and Dark choices in View → Appearance. Light chrome uses neutral greys and a dark grey canvas surround.
- Empty Recents opens the photo picker directly. Commands that need a selected area explain the M shortcut and drag gesture. Empty projects give Add Photos the primary action.

- First-run photo entry and empty projects have one prominent next action. Empty layer, Inspector and History panels explain their purpose and offer a way to begin; an empty project can add photos directly. Selection help explains how to mark an area.

- Ask without a photo leads with Open Photo; looks and engine setup appear after opening a photo. Unavailable send explains why on hover and keyboard focus; the request example stays still and More Options no longer repeats the introduction.

- Dropping a photo over the app header or Ask now uses the same import path as the canvas, with a window-wide drop hint that clears after dropping or cancelling.

### Changed
- **Flow** builds up within one stroke: going back and forth over a spot without lifting keeps adding toward **Opacity**. Before, a stroke stopped at the Flow, so at the default 35% it could never cover. Flow 100% paints as before.
- **Gradient** paints as you drag, then leaves its line and color stops on the canvas to adjust by mouse or arrow keys. It all stays one History step. **Bucket Fill** outlines the area a click would fill.
- **Content-Aware Fill** and **Smooth Fill** work at full size and match the light, colour and grain around the selection, blending a feathered edge by its own strength. Before, both filled a small copy and enlarged it, so a large fill came back as a soft patch with a hard outline. Both work offline from the first use. A large fill on a large photo takes a few seconds, with progress and **Cancel**; where several things meet, the fill can still invent odd shapes.
- **Sharpen** (Filter ▸ Sharpen), **Clarity** (Image ▸ Tone) and Ask's “sharper” and “clarity” no longer draw coloured outlines or glowing edges: they change lightness only, within the range of the neighbouring pixels. Before, dark grey print could turn black or navy and coloured edges changed hue. Edits made before this, built-in looks and saved recipes keep their earlier look. **Unsharp Mask** is unchanged.
- **Denoise…** (Image ▸ Repair & Detail) cleans the full-size photo and sets its strength from the noise it measures, so a clean photo hardly changes. Before, it cleaned a 1024 px copy and enlarged it, which on a large photo lost more detail than the noise did. It now stays inside the selection, as its dialog said; before, it changed the whole layer. **Ask**'s noise reduction uses the same filter. Saved recipes keep their earlier result.
- **Ask** applies a look and a crop or turn in the order you ask, in one message (“rotate it 3 degrees and make it warmer”) or one after the other. Before, the look was laid on the old frame and the draft was usually refused. On a light background a look kept to the product stays on the product, so the white stays white. A turn with a vignette, grain or pixel pattern on a photo with a see-through background is still refused, and Ask says to turn it and Keep first.
- **Prepare Image Sizes…**, **Make Marketplace-Ready Images…** and the catalogue command-line tools shrink photos with the same sharper filter as **Export Image**. Before, small print, fabric and engraved metal came out soft. Saved looks give the same pixels as before.
- The first project or photo you save asks the browser to keep this site's storage, so projects are not cleared when space runs low. Before, only an icon in the Projects header asked. The browser may refuse; the project page then says it may clear saved projects.
- **The image engine now runs one unified layer program for every request.** Drafts are keepable on arrival with a clear three-state review verdict (**Ready to keep**, **Have a look before keeping**, or **Partially complete**), non-destructive adjustment layers stay editable after **Keep**, follow-up directions update the active layer program as a diff rather than flattening and starting over, and batch catalogue runs can compile and execute reusable layer programs deterministically.
- **Ask** can draft an exact square crop with an editable mask, carry a draft to another open photo, and add a contact shadow as a separate editable treatment. Gentle exposure and warmth requests retain their amounts when combined with other edits.
- The **image engine** shows what it is doing, elapsed time and **Stop**, with spending in **Details**. **Reconnect** keeps your request and reopens Send review so you can confirm sharing again.
- Engine previews can appear during required photo checks. **Keep** becomes available when those checks pass, even while model review is running. If a measured photo defect sends the draft back for repair, the draft verdict explains what the check found.
- **Teach a Step** puts suggested samples first, lets you replace a sample by keyboard, and shows clearer mask overlays with a matching legend. A held result opens with the corresponding step type selected, and the sharing prompt names the connected recipient.
- Catalogue export can deliver a fixed square, with matching linear-light resizing for saved and linked photos. Choose a white background for exact-white padding. A compatible PNG can be delivered byte for byte with the original metadata when no conversion is required.
- **Export Image** uses full-chroma JPEG at 90% quality or higher and lossless WebP at 100%. Opaque mattes for transparent edges are composited in linear light, including in 16-bit exports.
- **Ask shows compound drafts step by step.** Follow up on a named step or keep the steps that can run on this device while reviewing what still needs the image engine.
- Explicit image-engine and glass-reconstruction requests in **Ask** open Send review. The card names the image service and says when it can receive the whole photo and approved references.
- **Apply Look** in Projects prepares the full selected set on this device, including selections above 256 photos. One **Review** brings the results together for **Keep All Ready** and **Undo All Kept**. Existing Jobs are retained through the local database upgrade. Reload an older editor tab to use Jobs after the upgrade.
- **Keep All Ready** prepares several photos in the background and publishes ready results in order. Review keeps navigation in view, can show only smaller results, and moves focus to the Undo All receipt.
- Large linked projects do less repeated work during Apply, Keep and Undo. The Cull filmstrip draws thumbnails near the current view as you scroll or move with the arrow keys. Opening the upgraded Library requires the current editor.
- **Saved Looks** opens **Teach a Step** directly and can re-teach an existing step using a reviewed replacement.
- Project export starts with the visible filtered photos and names photos whose unsaved edits are excluded. Grid **Cull** returns to the last viewed photo, and Hub search includes archived projects.
- Press Enter in the **New Guide** position field to add a guide. Brush options let you choose what pen pressure controls, and committing Smart Object contents asks for confirmation when it would flatten layers.
- **Keyboard navigation** reaches project photos, Cull and look review, and **Ask** returns focus to its composer after **Keep** and **Undo**.
- **Ask background drafts** appear before full-size mask refinement, which runs on **Keep**. Starting points show live previews on the open photo.
- **Editor startup** loads editor controls when opening a photo and defers the image task panel until it is needed. The configurable export action is named **Export Image**.
- **Engine evaluation** sends paired native-scale preservation crops to the selected judge.
- **Engine evaluation** adds everyday requests, a difficulty ladder and follow-ups. It checks that managed workers are ready before dispatch and stops starting new work after qualifying billing or quota refusals while calls already sent settle.
- **Project photos** can be prepared on this device while the grid is idle. Review updates as each Keep settles.
- The **image engine** can finish a parallel round after one locally prepared draft passes its checks, and offers **Keep Going** when it stops because another approach is needed.
- **Project looks** carry the chosen samples and size group into Proof and Apply. Review links jump to the matching result group, and older checks remain available by batch.
- **Teach a Step** asks again before sharing when the sample list or engine recipient changes. **Export Photos** uses the confirmed photo scope and saved appearance, and retries confirm only the files that failed.
- The **image engine** can compare several local approaches for difficult glass and composite edits. It retains the best checked draft through a stalled repair and limits suitable local repairs to the area where the reviewer found a problem.
- **Ask** follows the requested set when you say “every photo” and carries the displayed or kept edit to other photos when you ask for the same change. **Match to Others** names the matching product group and what it adjusted. Set review distinguishes edge checks, photos that need you to choose the product, and scene photos you can skip.
- Returning to the **Project Hub** keeps unsaved photo tabs open. Dropping multiple photos into the Hub opens the full project grid with **Make These Consistent** available.
- The **image engine** tries local relighting for items behind glass. An automatic paid fallback on a worker that supports local relighting waits for two failed local attempts and sends a single masked cubby crop under the approved allowance.
- In **Ask**, “pure white” requests a solid white backdrop. If a square crop would clip the product, Ask can warn and offer a full-product framing draft alongside the requested crop.
- On-device looks send photos with overlay text, clipped captions at the frame edge, or stray fragments to **Need a check**, and older saved looks are retried on samples before applying.
- Each saved look row has one **Apply…** button that opens the scope step with the most useful scope preselected, an **Apply to N New Photos** shortcut when newly added or replaced photos need that look, and secondary look actions under **More**.
- **Need a check** in look review groups photos by plain-word reason with the closest misses first, labels originals when no draft was prepared, and offers group actions to try again with other settings or select those photos in the project.
- The **Automation** panel, the **Clear History** confirmation, and the project save-conflict controls load when first used instead of during initial installation, reducing the offline install download.
- A new look's output size and margin start from the photos themselves, so ordinary catalogue photos pass with the default settings. A sample refused for its size offers the fix in one click, photos smaller than the output are counted before anything runs with a way to select them, and sample cards no longer overlap.
- **Save** saves a photo opened from a project as a new version in that project. The editor shows where it saved, and **Save a Copy as File…** writes a separate file.
- Photo removal names the project, explains what happens to files on your computer, and puts the list of selected photos under **Details**.
- Ask’s starting points load on a neutral background. The look form shows when its request conflicts with the project’s **Instructions for Ask**.
- Project instructions are labeled **Instructions for Ask**, with plain field labels.
- Projects, waiting counts, look reviews, and Activity update across browser tabs. A visible tab gets first chance to start a new **Apply Look** job.
- The editor downloads less JavaScript when opening and working with photos. The Activity detail opens on the settled History entry.
- **Make These Consistent** asks how every photo should look and puts the on-device settings first when the image engine is unavailable.
- The sample picker opens as soon as thumbnails are available. It checks uncertain thumbnails against the originals in the background and explains why a photo needs a check.
- **Check the Samples** fits three cards across on desktop, shows whole photos without cropping, and keeps Save in reach. Checks start collapsed, and you name the look when you save it.
- The project header gives **Make These Consistent** the main action. **Options → Run Recipe…** opens saved recipes, and saved Ask context is under **Options**.
- **Ask** opens beside the project grid with the selected photos. The selection bar puts **Ask** and **Make These Consistent** ahead of **Selection Actions**.
- Project screens share one image engine status and setup. Before requesting a look, you can see the total and per-step spending limits. The engine respects a lower session limit, and you can stop the request and return to your on-device settings.
- The project toolbar labels photo sets as photos and shows the visible count when the grid hides items. Thumbnail size, crop and shortcuts are available from toolbar controls.
- Project cards and pages show the next thing waiting and open directly at the relevant review section or culling view. Kept looks still count as photos, and the project shows one import result at a time.
- The project page gives its waiting status one line with an action such as **Review** or **Apply to 2 Photos**. Look review counts the photos still waiting for Keep, then shows the total kept. A one-photo project cover shows the whole photo.
- The Project Hub uses a compact photo-opening row above saved projects. Activity appears while work is running or has stopped and links to its project or results. Opening Ask from the Hub keeps the current project selected.
- Activity shows progress and the main actions first, with secondary controls under **More**. Closing Activity from a project recipe returns focus to **Options**, and the project header stays in place while the recipe runs.
- Ask loads when you open it. For a selected set it counts only photos with actual drafts and tells you once when a request needs the image engine, using the current connection status.
- Hub search has one clear button. Live notifications appear in the Hub, and the notification history stays beside the editor.
- The project footer summarizes the set in one line. **Details** opens the device information, and the storage bar appears when space needs attention.
- The older AI Treatment, Full Project Request, Batch Treatment Scope, Local Region Cleanup and Adaptive Batch screens have retired. **Run Recipe** and **Jobs** remain available for recipe batches.
- **Panning, zooming and brushing large photographs stay smooth at display frame rate.** Working on 12–48 MP photographs with adjustment layers keeps pan, zoom, brush, eraser and healing gestures fluid without stroke-start pauses, mid-gesture autosave stalls, or full-layer readbacks, while preserving identical composite pixels and exact one-step Undo.
- Select > Subject and Select > Background apply a normal, undoable selection in one click, including on large photographs, using the same cached local cutout as Ask. Selection tool options offer both actions with add, subtract and intersect modifiers; no photo leaves the device.
- **Background changes in Ask preview as real before/after starting tiles at any photo size.** When an open photo has a clear subject, Ask prepares the subject cutout once in idle time after the first starting tiles paint, ranks **Blur background**, **Darken background**, and **Colour pop** alongside the whole-photo starters (showing at most one background tile in the primary row and any others under **More Starting Points**), reuses that cutout immediately on click without recomputing it, and silently omits background tiles on photos with no clear subject.
- **Image engine cleanups, straightening, framing and recolour edges are cleaner and stay sharper.** Neutral margin captions clean cleanly against uniform borders, auto-straighten aligns plumb verticals on architectural and furniture scenes without locking onto receding perspective lines, explicit-margin framing can enlarge small photos up to 4× while 1:1 canvas extensions snap to integer pixels, opaque sticker and corner-speck removals stay tight to the mark without corner streaks, recolouring uses soft rim matting around hardware and specular seams, and white-product background isolation avoids false colour-drift vetoes while keeping colour-shift checks strict.
- Opening Ask downloads less JavaScript by removing the unused predecessor creative-session workspace and Autopilot output runtime; the other-photo review and recipe saver load when you choose Apply to Other Photos.
- **Keeping on-device Ask background and area edits on 12–50 MP photographs stays fast and responsive.** Local **Keep** verifies full-size layer masks on the GPU instead of reading tens of megabytes back to the main thread, keeping the editor responsive with identical full-resolution pixels, one History step, and exact **Undo**.
- Background edits recognize sharply enclosed patches of the measured studio backdrop, preserve small attached high-contrast subject details, and retain those details at full size when kept. Ambiguous white areas remain protected.
- Applying a kept Ask look to a large set pages inactive photo sources to this device, shows the current photo and count, and keeps each completed photo independently undoable without raising the session memory limit.
- **Opening a photo from the Project Hub feels instant, even at 12–48 MP.** Hovering or pressing a photo or sample starts preparing the editor right away, the Hub’s preview carries directly onto the canvas without an empty flash or layout jump, and large photographs appear at screen resolution first before swapping seamlessly to full detail while tools are ready to use.
- Editing Gradient Map stops preserves the photograph beneath the color ramp, including on the first preview.
- Adjustment drags preview at display resolution and settle at full resolution on release; opening their recovery controls no longer moves the sliders. Double-click a parameter label to reset it, scrub its numeric field, or type a value; Levels endpoints now have numeric entry. Hold `\\` to compare all effects, or `Shift+\\` to compare the selected adjustment. [Measurements and acceptance limits](docs/plan/24-adjustment-feel-measurements.md).
- Crop adds session custom ratios and orientation, a live straighten slider, a horizon-line gesture and local Auto suggestions, with empty-corner protection by default and one-step Undo. Double-click also applies the crop.
- Export prepares large photos in a worker, measures the full encoded file up to 64 MP, offers a 100% preview, long-edge sizing, For Web and Full Quality presets, and remembers settings per format. Metadata choices explain what is kept; batch recipes accept the same resize and preset options. Resizing now preserves soft transparency in linear light.
- **Cinematic and Moody in Ask shape high-range photos with tone curves instead of flat washes.** Cinematic pairs a filmic shoulder-and-toe tone curve with teal-and-amber split toning and selective desaturation, and Moody pairs a brooding tone curve with selective desaturation and a gentle vignette, giving sunsets, backlit portraits, bright-windowed rooms and flat scenes alike distinct character without clipping skies or crushing shadows.
- **Ask follow-ups steer the current draft in plain words.** Follow-up messages adjust strength (*a bit less*, *much more*, *too much*, *half that*), steer individual qualities (*not so warm*, *lift the shadows too*), narrow or restore areas (*only the background*, *keep the sky as it was*, *only the left side*, *the whole photo instead*), step back (*undo that*, *go back to the first one*, *start over*), layer looks (*the same but black and white*), try a genuinely different look (*try something else*), or explain the draft in one sentence (*what did you change?*), while unsupported requests name the nearest tool or edit Ask can do and **Keep** applies the whole conversation as one History step with exact **Undo**.
- Ask chooses a stable row of visibly different starting points for each photo, balancing quick fixes, moods and finishing touches; similar and already-satisfied looks disappear. Background choices stay beside the row when supported, and more starting points open on demand.
- Project edit and open times read naturally within their sentences, including “Edited just now”.
- **Keeping an image-engine edit on a large photograph stays responsive.** Full-size Keep overlaps async GPU strip readbacks across parallel workers, verifies installed layer pixels on the GPU instead of reading the full layer back to the main thread, and shows `"Applying full-size edit…"` with live progress on the photo whenever Keep takes longer than 300 ms, preserving identical full-resolution pixels, one History step, and exact Undo.
- **Subject and background requests in Ask draft as fast as tone edits and keep cleaner edges at full size.** On-device background blur, darken, and colour-pop requests compute the subject cutout once per document version on a working copy, reuse it across follow-up steering, Ask re-entry, and Undo, and refine edges at full resolution on Keep without white halos around studio product shots.
- JPEG and WebP opening skip loading the optional PNG decoder.
- The opening screen puts Open File, paste, and a blank canvas together, explains Ask, and offers two local illustrated samples. Recent projects have a roomier thumbnail grid with edit times and actions on hover; project management and storage controls remain available.
- **Ask moods protect bright skies, studio sweeps and dark interiors.** Cinematic, Moody and Noir adapt their contrast and exposure to the photo’s highlight and shadow headroom so skies, sunlit faces and off-white paper stay unbleached and dim shadows keep detail unless stark contrast or darkness is explicitly asked for.

### Fixed
- **Pen** draws the Fill and Stroke its options show, on open and closed paths.
- **Esc** closes the image engine's Send card; nothing leaves this computer. It also puts the keyboard back where it was.
- Paid image-engine removals of an object with its shadow, such as “the cable and its shadow”, are no longer cut off in a straight line across the shadow with a dark block at the edge. The far end of a long shadow can still be left behind. What is sent and what it costs are unchanged.
- The installed app works offline after one online visit. Before, a photo edited offline could not autosave or recover, draw the selection outline, use the Magic Wand or save to a project, because those parts were fetched only on first use. They are now stored at install. Larger everyday parts, such as Ask and opening HEIC and Photoshop files, download in the background once the page is idle, but not under data saver or on a 2G connection. The cut-out, Point and enlarging models still need a connection the first time you use them. An update downloads only the files that changed and keeps what you already downloaded.
- Crash recovery keeps saving after 24 copies. Before, autosave stopped storing new copies once 24 were kept, counting earlier crashes and other windows, so the newest work had none. Free storage is now the only limit, and when it is full the notice says you can delete old copies in **Review Recovery Checkpoints**. Two windows saving at the same moment no longer make a save fail.
- **Image Size**, crops to a set size, layers placed smaller than their pixels and the canvas below 100% zoom no longer turn fine lines and small lettering into moiré. Before, each result pixel read only four source pixels; now every pixel underneath counts, on screen and in exports, and cut-out edges take no colour from hidden pixels. Documents with small placed layers look smoother than before; saved looks keep their pixels.
- **Ask** works on photos reopened from a project file and on photos with a mask you added or painted. Before, every request on them was refused with “Your photo changed”, and a photo whose mask hides part of it was refused outright. Looks, crops and turns now draft and keep; noise reduction, mark removal and background work say the mask is the reason.
- **Surface Blur…**, **Edge-Preserving Smooth…**, **Flatten Noise…**, **Remove Specks…**, **Cell Mosaic…**, **Low Poly…**, **Ink Sketch…**, **Painterly…**, **CMYK Halftone…**, **Crosshatch Sketch…** and **Normal Map…** stay inside the selection, in their preview too, as **Denoise…** already did. Before, their dialogs said they respected the selection, but they changed the whole layer. Filters that work from the whole photo, such as **Pixel Sort…**, **Equalize** and **Dehaze…**, say **Runs on full layer**. Recipes and project batches always use the whole photo.
- Cropping or straightening keeps the mask of a look or group whole after you moved it. Before, the part the move had brought in from outside the new frame was lost, and the Crop tool turned **Straighten** off for any masked look or group.
- Paid image-engine removals name the object to remove in the instruction sent to the image service, so fewer replies come back unchanged or remove the wrong thing. Before, a long name became “the marked object” and some requests sent a reviewer's note instead. The image service named on the Send card now receives the object's name and the names of up to three things beside it, in place of reviewer notes and follow-up text. A reply that leaves the object in place counts as a failed draft.
- The image engine keeps running when its provider lists a newer model, and its status line names the newer one. Gemini planning also no longer stops on 1 January 2027.
- If another model answers for the one the engine has a price for, the engine stops calling it at once and says why, with OpenAI as with Gemini, and even when you press Stop as the reply arrives. A dated or numbered name of the same model, such as `-2026-11-17` or `-001`, no longer counts as another model: those replies are used and charged as usual.
- The most one Gemini planning call may cost is now $0.484 for Carbon (was $0.42) and $0.158 for 3.8 Flash (was $0.079). **A Gemini batch paused before this update can’t be resumed after it:** its saved settings include the old limit. Finished photos stay; start a new batch for the rest.
- Image-engine status lines and the manual say “result” and “model review” instead of “candidate” and “critic”.
- Keyboard users reach **Ask** from the top of the page with **Skip to Ask**, and **Esc** in Ask's empty box returns focus to the canvas, which now shows a focus ring.
- **Ask** no longer recolours the whole product when you name one part of it (“recolor the cap dark green”). It asks you to point at or brush over that part first.
- A request sent to **Ask** right after **Undo** is no longer lost while the photo is re-read; it goes out as soon as Ask is ready.
- After keeping an **Ask** set on closed project photos, the kept count replaces the earlier draft guidance. Undo restores the originals, thumbnails and saved versions.
- After an interruption during **Keep All Ready**, completed photos stay saved. Review can distinguish a photo that is still ready from one whose save needs a check.
- Local image-engine edits separate neighbouring glass panes, keep reflections coherent, and seat objects on their shelves. Composite repairs smooth the floor seam and reduce halos near protected people. Recolouring with detail preservation keeps silver handle rims continuous.
- The **image engine** checks that overlay text removal preserves underlying seams, locks and original plates before offering a result to Keep. Local cleanup fits the overlay shadow to the source photo and reduces traces beside protected edges.
- Switching Ask candidates keeps the selected result on the photo, and the selection controls clear the draft bar. Local cutouts remove more studio background spill at the edges.
- Duplicate review leaves differently sized files unchecked for removal. Batch export includes supported PNG variants and shows incomplete photos first in its receipt.
- When storage fills during import, project review or export, the editor explains what was saved and where to clear space. A refusal to write the CSV leaves completed folder exports available.
- **Editor recovery.** **Image Size** refits the photo, success notices clear when their edit is undone, and file, project and confirmation errors explain how to recover.
- An initial, standalone request **Ask** cannot fulfil stays in the conversation without leaving an unrelated **Still to Address** item on the next draft. Inline **Undo** reopens the draft for refinement, and keyboard or menu Undo restores the photo and opens Ask ready for a new edit.
- **Ask** shows engine starting points only while connected. A small corner mark leads straight to **Healing Brush** and **Clone**. Larger retouch requests can also open a fresh Send review.
- The project title and its actions stay on one row with Ask open. The compact **Add Photos** button meets the touch target minimum on phones.
- Saving an edited photo checks the version you opened. If another tab saved it first, the editor shows **Reload Latest** and **Save as New Version** above the canvas. Changes to other photos no longer block the save.
- Look Keep, Undo, and Restore Version protect a photo open in another tab. Two open reviews can follow the same Undo, and an interrupted Keep that saved nothing returns the result to its previous state.

### Added

- Local catalogue consistency reports measure product sets, show numerical outliers and contact sheets, and feed a second command for deterministic white-background, framing and bounded tone corrections without overwriting originals or using a provider.

- Apply a kept on-device Ask look to other open photos, with per-photo previews, Same Settings or measured tone matching, Stop, independent Undo, and a named local recipe.
- Ask finds a running local image engine with one Connect button, shows its status beside the composer and estimates time before sending. First-send sharing choices and spending limits stay visible.
- Engine results can be refined in Ask through a short step strip, local result strength, and repeat attempts within the same spending limit. Keep applies the shown step once; Discard releases the unkept chain.
- Ask can request three image-engine options with a remembered 1-or-3 choice and an upfront cost disclosure. Hover or use the keyboard to compare options on the photo; Keep adds only the selected one, with Undo.
- **Area edits in Ask and the image engine preserve everything outside.** Mark an area from Ask with **Point at Object**, **Brush Area**, or any selection tool to see a soft feathered `--ask` wash on the photo and a **This area** chip in the composer. Engine requests send a padded crop around the marked area at the provider’s best resolution and composite the result back through the feathered mask at full photo size so every pixel outside the feather stays bit-identical after **Keep**, with hold-to-see **Before** and one-step **Undo**.

- Local `photos:judge` reports compare Ask starting points and typed requests on real photographs, with contact sheets, timings and review flags; nothing is kept or uploaded.

- Bounded, provider-free catalogue tone correction with explicit policies, native editable effects, per-image operation reports and failure continuation.

### Changed

- Ask suggestions compare the original and fix in a split thumbnail cropped to the most changed area. Ineffective suggestions disappear, and hovering or focusing previews immediately on the photo without History.
- **Whole-photo image engine requests work on full-resolution photographs.** Sending a whole-photo request on a 12–50 MP photo (or any document size the editor opens) scales a bounded working copy for the engine without increasing what is shared or spent, previews on the photo with a brief `"New areas are lower resolution than your photo."` note, and composites changed areas back at full document size off the main thread on **Keep** while keeping untouched native-resolution detail intact and **Undo** exact.
- **On-device Ask drafts open in under a second on large photographs and stay sharp at 100% zoom.** Ask analyses a bounded copy cached per document version, verifies large native sources on the GPU instead of reading hundreds of megabytes back to the main thread, refines only the visible region when zoomed in, and still applies Keep at full resolution as one History step with exact Undo.

- **Ask quick fixes protect highlights, shadows and clean studio borders.** On-device tone, colour and background-blur requests reply in one plain sentence when a photo already has what you asked for instead of staging an invisible draft, roll off highlight and shadow clipping by edit category while keeping full contrast on flat photos, and keep neutral white borders untinted on Enhance, white balance and Matte Fade.
- **Image engine progress and reveal live on the photo.** While the image engine works, the photo shows a soft Ask-signature sheen (or over the chosen area when masked) and a compact pill with plain step words and elapsed / measured expected time, sharpens streamed partial previews in place without making them keepable, wipes the finished result in across the photo, marks the tab title (and notifies only if browser permission was already granted) when you are away, and ends refused, failed or timed-out runs with one plain sentence and one next action.

- Ask has a warm coral signature, a quieter top-bar pill and labelled photo drafts. Manual tools recede while reviewing a draft, returning on hover or keyboard focus; increased contrast keeps them fully visible. Workspace controls stay neutral and manual actions keep blue.

- Tooltip positioning wrappers let clicks reach nearby controls, including panel tabs and blend guidance.
- Ask look tile labels wrap at phone widths so the complete look name stays readable.
- **Pro controls stay reachable.** Rounded panel cards preserve sticky headers and the Layers footer; tool rail targets retain their 36px size and two-column Pro layout.

- **Graphite structure.** Filled fields and quiet secondary actions replace bright outlines in dark mode; increased contrast restores them. Continuous top chrome, inset layer selection and calmer panel cards keep attention on the photo. Shared compact controls follow a 28px rhythm.
- Ask visibly explains subject and background requests it cannot prepare, including transparent photos, instead of leaving the reason only in a screen reader announcement. The reason follows the actual source refusal rather than guessing from the photo’s size.

- Opening Ask folds the right dock to reachable panel icons, enlarges and refits the photo, and gives the canvas controls one quiet row. Panels you open stay open for that Ask session; closing Ask restores the dock.
- **Graphite chrome.** Quiet dark surfaces, system typography with a 13px base, softer control and panel corners, and translucent floating chrome keep attention on the photo. Selection uses system blue; action labels and dense text retain measured contrast, with solid material when reduced transparency is requested.
- **Ask starting points preview on your photo.** When a photo is open, Quick fixes, Moods, More Moods and Finishing touches show live thumbnails of your photo with that exact look, rendered locally from one shared preview source while keeping the composer immediately ready to type; image-engine and subject actions stay separate text choices, and Ask without a photo keeps its text pills.

- **Pro gives layers room.** Compact blend-mode guidance keeps the full explanation on hover, focus or click. The default dock split shows several whole layer rows while keeping Inspector controls visible; dragged splits stay yours.

- **Automation uses the values you supply.** Color Range and all 21 parameterized photo filters complete without opening controls, preserve their result receipts, and retain native Undo. Empty Color Range matches respect Replace and Intersect. Command results distinguish unverified callbacks from witnessed edits, and preparation refusals retain their machine-readable codes.
- **Local batch cutouts carry uncertainty.** Marketplace preparation tries a full-resolution plain-background flood before an explicitly configured local model, saves mattes and foregrounds, removes compact debris, refines and decontaminates edges, and writes review exceptions for ambiguous holes, thin parts, shadows and clutter. Subject and hole policies are explicit; provider requests remain zero.
- **Prepare local shop catalogues from one command.** `catalogue:prepare` retains listing facts across marketplace framing, exact sizing and supplied marks, with deterministic filenames, selective retries and an exception ledger. Outputs remain unapproved candidates and provider calls stay at zero.
- Coding agents can use generated Codex and Antigravity headless batch recipes, shared short rules, a bounded launcher and an agent availability preflight.

- **Blend modes explain empty results.** Modes that blend only over content below explain the checkerboard and point to adding content below or choosing Normal, without changing blend math.

- **Inspector puts effect parameters first.** A compact Effect actions disclosure holds management and settings reuse, while available Undo stays beside the result and unavailable Undo and Reveal controls take no space.

- **Grouping speaks in layer names.** Group Selection leads with the group name and included layers; structural identifiers and placement facts stay under Details, with relevant relationship changes shown before creation.
- **Group creation confirms in view.** A confirmed group replaces the form with a compact success message and Close action; refused or uncertain outcomes remain available for review.

- **Effects projects reopen safely.** Inspector waits for document loading to finish before selecting an effect, preserving the document transition guard and Undo history.
- **Tooltips leave menus usable.** Tooltips never take mouse clicks and stay closed while their trigger’s menu is open.

- **Every Essentials tool at desktop height.** Zoom, Hand and More tools fit without rail scrolling at 1280 × 720, with the same 36 px mouse targets.

- **Readable tool options.** Tool controls spell out Threshold, Opacity, Spacing, Feather, Subtract and Intersect, with extra controls available under More when space is tight.
- Search Commands and Ask prefer explicit alias words before partial or fuzzy fallback, so “text” no longer brings in texture filters.

- Searching “blur” prefers Gaussian Blur; the local tool is clearly named Blur / Sharpen Brush and remains first for explicit brush requests.

- Search Commands keeps an unavailable exact request first with its reason; Enter on Undo with empty History leaves the document and clipboard alone.
- **Ask drafts large photos.** On-device native edits preview at display resolution; Keep applies the same editable operations at full size in one reversible change. Subject masks refine against the full photo while Keep works.
- **Keep an engine result as soon as it appears.** **Keep This Result** works while the model checks it; keeping stops that review. Completed checks appear as advice, while browser integrity and publication checks still protect the document. One Undo removes the kept edit.

- **Ask starts beside your photo.** A short invitation and compact, labelled starting points sit under the header, with the composer at the bottom. Eligible photos offer subject and background drafts; connected image-engine starters open the send card for review.

- **Ask opens with photos.** Imported photos show Ask beside the dock on eligible desktop layouts, reserving space before the first fit. Automatic opening preserves focus and defers photo preparation until interaction. Close Ask remembers the closed choice and retains drafts; manual reopening enables the preference again. Offline chunk failures stay quiet.

- **The engine's result is what you see.** A finished result shows in full on the photo with hold-to-see **Before** and an optional **Compare** divider; the panel shows the stage, the time and one short description, with everything else under **Details**; **Keep** and **Discard** return to Ask.
- **Ask keeps the conversation compact.** Earlier requests and replies stay together in quiet summaries; the latest exchange stays prominent, and discarded drafts are marked.
- **Ask keeps Send beside your words.** The composer’s send button stays in its row, while long draft replies keep their full text available in the draft bar.
- **Enhance answers to the photo.** Hover auditions a correction from ready local measurements; selected areas offer Enhance when the correction works within the area.
- **One answer when an edit needs the image engine.** A disconnected engine gets one reply and a Connect Image Engine action; unmet-work cards stay with drafts that made part of the requested change.
- Ask is the AI surface. The older reviewed Agent Run workspace, Autopilot and its Steps interface are retired; saved records are not deleted or migrated.

### Added

- **Subject and background drafts in Ask.** “Blur the background”, “darken the background” and “colour pop” draft on the device when the photo has a clear subject; nothing is uploaded.
- **Keyboard flow in Ask.** Enter sends, Shift+Enter starts a new line, and Up arrow recalls the previous request.
- **The photo clears the draft bar.** Fit leaves room below Ask’s draft bar, keeping the photo visible while you review the change.
- **Ask beside your panels from 1280 px.** Ask and the panel dock share the row when at least 560 px remains for the canvas.

- **Native Shadows-Highlights.** Lift shadows and recover highlights with an editable local tone effect, an image-relative radius, exact neutral output, and the standard preview, strength and Undo controls.

- **Ask's first screen shows its range.** Enhance is one click; rows of fixes, moods and finishing touches draft on click and audition on hover; with a selected area only the changes that work on an area are offered.
- **Shadows and highlights in Ask.** "Lift the shadows", "recover the highlights" and "hdr" draft on the device, and Enhance prefers them over a global exposure change when only one end of the range needs help.
- **Colours by name in Ask.** "Make the sky bluer", "greener grass", "less red" and "teal and orange" draft on the device; a named thing is served by its colour range and the reply says the change applies to all of that colour in the photo.
- **Ask reads the photo.** "Enhance", "fix the lighting", "fix the colours" and "make it better" draft a correction chosen from the photo's own light and colour, computed on the device; a photo that is already balanced is left alone and Ask says so.
- **Combined requests.** "Noir with vignette" or "golden hour with grain" draft both parts together.
- **Shadows-Highlights** (Image → Tone): lift shadows and recover highlights, following GEGL's algorithm.
- **Crop preset commands.** "Crop to square", "crop 16:9" and other ratios, from Ask or Search Commands, arm Crop with a centred frame to review before applying.
- **Everyday words in Ask.** "Too dark", "less yellow", "pink tint", "richer colours" and named moods (Golden hour, Winter tones, Autumn tones, Pastel, Night look, High key, Low key, Noir) draft on the device.
- **Ask offers the editor's tools.** A request Ask cannot draft but the editor has a tool for ("rotate left", "crop", "remove the background") shows that tool as a button; Search Commands and Ask share the same everyday-word table.
- **Try Again for surfaces that failed to load.** Dialogs and panels recover without a full reload; a reload is offered only after the recovery checkpoint for every open tab is confirmed.
- **Marketplace images on product photos.** A subject on a plain background is cut out on the device; when no subject is found the dialog says so and offers to continue without background removal.
- Effect preview shaders are prepared while idle and when an effect menu opens.
- **On-device finishing drafts in Ask.** Draft vignette, film grain, sepia, glow and inversion with native effects; steer and Keep explicitly. Reviewed regions support grain, sepia, glow and inversion.

- **Drafts directly on the photo.** Ask's on-device starting points act on one click; the photo bar offers **Hold to See Before**, **Discard** and **Keep**, followed by **Kept.** and **Undo** after keeping.
- **Relative directions in Ask.** Follow a draft with “less”, “more”, “half as much” or “undo that”; Ask resolves the last change or asks which change you mean.
- **Wider on-device adjustments.** Ask can use the native warmth, brightness, contrast, colour and exposure ranges, and “black and white” removes colour without needing the engine.
- **One engine send card.** Review the photo, model recipient and spending limit, then choose **Send, and Let It See the Photo** or **Send Without Showing It**; subsequent requests reuse your tab's choices.
- **See the engine's work.** Reported object regions appear on the photo while a request runs; after **Keep**, the panel shows **Kept.** with **Undo** while that change remains newest.
- **Steer an instant effect.** Eligible effect additions and multi-effect looks offer **Less**, **More** and **Undo** over the photo, with their name opening the Inspector.
- **Requests in Search Commands.** Supported on-device requests offer a **Draft** row that opens the draft in Ask; immediate photo-changing commands are marked **Applies**.
- **Marketplace images from the open photo.** **File → Make Marketplace-Ready Images…** captures the current pixels when run, and **Open Result** opens a rendered PNG in a new tab.

- **Ask can use the image service (2026-11-12).** Ask can now place a product in a scene or remove something through
  the image service. Allow it once in the engine setup's **What Is Shared** (a $1.00 image limit by default), and
  Ask's box uses it for the rest of the tab, with **Place in a Scene…** and **Remove…** starters. The task panel shows
  what a task has reserved against its model and image limits. The live-task tool takes an image allowance and
  records spend and step timings, and `npm run engine` says whether an image service is on. Spec:
  [.codex/gia-ask-image-services.md](.codex/gia-ask-image-services.md).
- **SAM regions are cross-checked by name (2026-11-12).** A box may carry the object's name; the worker also asks by
  name and, when the box mask disagrees (IoU < 0.85), returns the named detections instead. Rough regions are marked
  unreliable, and text answers keep up to twelve detections, returning their union first when there are more than
  four. On eleven photos the three wrong box masks were repaired with no false alarm. Half precision and the
  1008-pixel working size were measured and kept. Spec: [.codex/gia-sam-cross-check.md](.codex/gia-sam-cross-check.md).

### Changed

- **Quieter recovery at startup.** A notice offers recovery without opening a dialog automatically; **Dismiss** leaves the checkpoints available for later review.
- **Next follows your work.** Suggestions react to the newest edit, avoid repeating it, preview supported changes on hover or focus, and offer **Ask** when it is closed.
- **Simpler web export.** Essentials opens **Export for Web** with a compact form; **More export options** reveals the full settings without dropping active options.
- **More room for Pro tools and layers.** The tool rail uses two columns when needed; Layers drops its repeated name row and places Lock and Clip alongside Layer Tools.
- **Tool options fit in groups.** Controls that do not fit move together into **More**, then return to the bar when space is available.
- **A clearer Start screen.** Open File leads, with New Canvas, Paste Image and Open Sample Document below; secondary workflows stay in **More starting options**.
- **Quieter dialogs.** The close-button tooltip no longer covers the title on initial focus, and Pixel Provenance opens with its answer before the detailed stage tables.
- **Project details leave room for photos.** Secondary actions share **Project options**, while the title row keeps **Continue This Project** and the document controls share a row.
- **Smaller panels stay quiet.** **Find Layers** reveals search for short stacks, **Find in History** reveals search for short histories, and Essentials keeps advanced Color controls in **More**.
- **Search more naturally.** Search Commands recognizes additional phrases for lighting, white balance, monochrome, crops and marketplace images.

### Fixed

- Engine result controls and small option thumbnails fit in the canvas margin, with advice and costs in the panel, one refinement input, even-height suggestion buttons, and a quiet Jobs button. Keyboard comparison keeps the bottom controls in place on zoomed photos. Partial previews shimmer only where the edit differs, keeping untouched parts sharp.

- Image-engine money is shown to the cent: remaining allowances round down and request costs round up.

- Hub photo drops and image pastes open a visible document while canvas imports still place a layer.
- Undo and Redo track the exact opened or saved state for the unsaved mark, including trimmed and coalesced History.
- Unsaved-close offers Save a Copy and returns to the close decision after delivery; browser downloads keep unsaved state and recovery data until a confirmed file write.
- New effect-parameter History entries name the effect and edited control, including slider drags.

- Pro gives the Inspector more editing space by default and reveals effect parameters and newly expanded dock panels; saved divider positions stay intact.
- Opening History reveals the marked current state, including edits made while its tab was hidden, without moving keyboard focus or overriding deliberate timeline or dock scrolling.
- Export format, quality and size stay above independently collapsible source, batch, metadata, preset and delivery sections; the preview fits short desktop screens.
- Completed exports lead with the filename, encoded size and browser-download destination, with Done and delivery details on demand.
- Export preview shows loading until encoding settles and offers Try Again after a failure.

- **Discard in Ask drops the whole unkept draft.** The next request no longer builds on values that were discarded.
- The Layers list shows only whole rows in both workspaces, its scrollbar no longer narrows the rows, and the status line shortens to the layer name when the canvas is narrow.
- Ask keeps learning after its remembered examples expire, and unreferenced region masks are reclaimed with their storage limit enforced while live workspaces stay protected.
- **A recolour keeps the surface's texture.** `recolor_to_target` (v8) carries a surface's fine texture across at its
  own lightness amplitude, so a pale fabric recoloured dark no longer looks smoothed and a dark one recoloured pale no
  longer looks grainy; seams stay shading, edges and kept details are untouched, and `texture=0` gives the previous
  result. It reports `textureRatio`, the result's texture over the source's.

- **First full gate run after the UI rounds (2026-11-12).** The browser suites passed 492 of 496: two editor specs
  now open **Layer Tools** before reaching a layer launcher, and two Ask checks scroll to the Agent Run exit, which
  sits below the photo. The Start screen's drop area is shorter on phones and short windows, where it had pushed the
  workflow buttons across the fold; the census baseline records one more truncated layer line on tablet alongside
  five improvements. The mounted-evidence snapshot skips directories git lists for untracked nested repositories.

- **The delivery check cleans its masks too.** The identity gate's SAM 3.1 masks now pass through the same
  cleanup as every other mask, so a stray speck is not protected as product.

- **A refused model turn says why and what to do next (rough edges, Lane 1).** The worker now sends a closed cause
  beside the refusal where it knows one — the request was too large, one call would cost more than a call may spend,
  the task's allowance ran out, the model service rejected the request (HTTP 400/404/422), did not accept the key or
  sign-in (401/403), was busy or at its usage limit (429), or could not be reached (5xx, network, timeout). The task
  summary names it in one plain sentence and **What You Can Do** names the next step. The OpenAI pre-flight's combined
  cost check is split so a per-call ceiling and an exhausted allowance are told apart. The browser reads the refusal
  with exact keys; an unknown cause is an unrecognised body. No provider text reaches the cause, the panel or the
  logs, and the protocol stays `general-image-v13`.
- **The model allowance defaults to $1.50** instead of $5.00; three live tasks finished inside it, and the existing
  minimum check still applies.
- **`npm run engine` can offer the named helpers.** With `docker-image` set, `qualified-python-tools installed` reads
  the image id from the container runtime, writes the qualification to an owner-only temporary file for the run and
  says so; the startup check gains a **Named helpers** line. The raw worker script is unchanged.
- **SAM 3.1 masks arrive without specks (rough edges, Lane 2).** Selection and task-region masks lose isolated specks
  and pinholes smaller than 0.2 % of the subject (at least 24 px) before anything measures them; a mask that this would
  change by more than 5 % is returned as the model produced it. Scores are unchanged.
- **Recolours follow the object's own edge.** A new planner helper, `refine_mask_edges`, moves a hard mask's edge onto
  the photo's edge within a few pixels and leaves everything else as it was; `recolor_to_target` uses it by default
  (`refine_edges=False` gives the previous result exactly).
- **A recolour leaves no rim of the old colour around a label it keeps (rough edges, Lane 3).**
  `recolor_to_target` takes `protect_mask=` (one mask or up to four) for the parts to keep — a label, handles, legs.
  Those pixels never change, and the soft border between them and the surface is recoloured only in proportion to how
  much of each pixel is surface, so the detail keeps its own colour without a cut-out step or an orange fringe. The
  planner is told to pass the region and what to keep instead of cutting the details out of the mask by hand. Without
  `protect_mask` the result is exactly as before.
- **A recolour leaves no rim of the old colour along the object's outline either (rough edges, Lane 4).**
  `recolor_to_target` (`recolor-to-target-v7`) now reads the anti-aliased pixels on the region's outline as part
  surface, part background and recolours only the surface part, so a tote recoloured navy on white keeps no
  red-orange edge; a kept label's light border that the label mask misses by a pixel stays whole instead of turning
  into a dashed line. The result counts edge pixels still carrying the old hue and stray light or dark flecks, and the
  planner is told to extend the region rather than patch edges by hand. `unmix_edges=False` gives the previous result
  exactly.
- **The review keeps its own words.** When the reviewer asks for a revision and also marks preservation as regressed,
  the person and the receipt now see the reviewer's summary instead of one generic sentence.
- **Contact shadows are a little darker by default.** `add_contact_shadow` now defaults to `contact_strength=0.5`
  (was 0.45): on a white ground the darkest point under the base sits about 25–30 % below the ground in lightness.

- **Engine tasks started from the app no longer fail at the second step (live run, 2026-11-12).** Once a region
  existed, the planner's schema carried a native-adjustment branch using `uniqueItems`, which the provider's strict
  format refuses with HTTP 400; every app-side task stopped there as "the selected model was unavailable or refused
  the request". The keyword is gone, the host holds the uniqueness rule, and a test scans the schema for refused
  keywords. The worker now prints one line saying why a model turn was refused (a check name, an HTTP status and an
  image count; never provider text).
- **Sending from Ask's own box connects in development builds.** React's development remount aborted the only
  connect attempt, so the express start fell back to the setup form and forgot the connection; the same abort
  stopped a worker link from connecting on its own. Both are deferred past the remount and covered by tests.
- **The result on the photo no longer covers it.** The actions are one compact bar above the photo and the slider
  sits on the image's bottom edge; both bars sit inside the rulers instead of being clipped by them.
- **The engine link's token leaves the address bar when the page starts**, not when Ask is first opened; **Ask's
  photo preview follows edits** (it showed the pre-Keep photo after a Keep); and `npm run engine` no longer trips
  over a saved CLI planner path when one run names an API planner.

- **Ask explains source limits.** A request on an unsupported layered or transparent source keeps the words and explains how to prepare a supported photo; flattening remains an explicit, undoable action.

### Added

- **`npm run engine` starts the image worker from saved settings, after a startup check (2026-11-12).** The flags a
  run needs are saved once with `npm run engine -- --save-settings <flags>` in `~/.config/gimpshop/engine.json`
  (or `GIMPSHOP_ENGINE_SETTINGS`); a flag on the command line wins. Before starting, the check names a container
  runtime that does not answer, a missing sandbox image, a missing segmentation path or an unusable planner, each
  with one thing to do; `npm run engine:doctor` runs only the check. `planner-executable-profile installed`
  approves the planner CLI build that is installed for that run, so a CLI update no longer needs a new hash typed
  by hand; the raw `automation:image-worker` script keeps the reviewed pin and reads no settings file. The file
  holds paths and choices, never a key.

### Changed

- **Ask keeps setup one step away.** The first screen shows starting points and the request box; **More Options** holds secondary controls, and source or connection blockers answer the request instead of filling the initial panel.

### Removed

- **Private intermediate images (2026-11-12).** The opt-in **Private Intermediate Images** choice under **More Ways
  to Work**, its activity strip, the controller's intermediate stages, the worker's `/v1/intermediate/*` routes and
  the `--intermediate-stage-bytes` flag are gone, with the composite-output adoption that existed only for them.
  Ordinary tasks, their expert review, the delivery gate, Keep and budgets are unchanged. The protocol stays
  `general-image-v13`, because saved collection records carry that string.
  ADRs 0092, 0093 and 0096 keep their amendments with a withdrawal note ([spec](.codex/gia-harness-reduction.md)).
- **Edit a Set (2026-11-12).** The **Edit a Set** choice under **More Ways to Work**, its set task, representative
  photo choice and **Repair Individually** hand-off, and the worker's `/v1/cohort/*` routes and Set journal are gone.
  **Saved Set history is deleted:** the first time collections are opened, the Library removes every saved Set and
  its results and recomputes the shared 128 MiB image-storage quota from collections alone. **Edit a Collection**,
  its optional sample trial and saved methods are unchanged. A worker started before this change is refused at
  pairing until it is restarted. ADR 0093 keeps its image-set amendments with a withdrawal note
  ([spec](.codex/gia-harness-reduction.md)).
- **SAM 2.1 (2026-11-12).** SAM 3.1 is now the only segmentation model ([ADR 0098](docs/adr/0098-sam-3-1-only-segmenter.md)).
  **Select → SAM 2.1 Object…** is **Select → SAM 3.1 Object…**, with the same prompts, limits, review and Undo; each
  candidate shows the model's predicted mask quality. Image-task point and box regions run on SAM 3.1. The worker's
  `--sam-python`, `--sam-checkpoint` and `--sam-code-root` flags are removed: start it with the `--sam31-*` flags,
  and a removed flag (these, or `--intermediate-stage-bytes`) now stops the worker with a sentence naming what to
  use. The marketplace batch takes `--sam none|sam31`; its box and point fallback runs on SAM 3.1, is reported as
  `sam31-box`, and does not reuse masks cached from the SAM 2.1 box. A stopped SAM 3.1 process now also stops object
  selection until the worker restarts. The command id `editor.select.sam2` is unchanged.

### Added

- **The engine experience, round 4 (ASK4, 2026-11-12).** While a task works, the canvas area names the step
  (**Planning**, **Trying an edit**, **Checking it**) with the time left and **Stop**, and draws each new attempt
  over the photo. After **Keep**, **Do the Same to Other Photos** opens the same request for a set. The engine
  connection is kept for the browser tab, and the worker prints a link that opens the editor already pointed at it
  ([ADR 0097](docs/adr/0097-engine-connection-for-the-tab.md)); `npm run engine` starts the worker. Ask offers
  **Try a Sample** when no photo is open, and the Agent Run exit is inside **More Options**. The Start
  screen's drop area is its first and largest element; the Layers panel's selection launchers sit in one
  **Layer Tools** disclosure; a quiet **Jobs** launcher is icon-only in the editor. Spec:
  [.codex/ask4-engine-experience.md](.codex/ask4-engine-experience.md).

- **The engine's result appears over the photo (ASK3, 2026-11-12).** A ready result is drawn over the document in
  the canvas area with a before/after slider — the live photo on the left, the result on the right — and a card
  with the plain headline, **Keep**, **Try Again** and **Discard**. **Try Again** offers five one-tap reasons that
  are sent as a correction; **Discard** stops the task and removes the layer. It is a view only: it follows pan and
  zoom, takes no pointer input outside its card, and adds nothing to the document until Keep. Spec:
  [.codex/ask3-result-on-canvas.md](.codex/ask3-result-on-canvas.md).

- **Ask's own box sends to the image engine (ASK2, 2026-11-12).** After one engine task has been set up by hand,
  Ask shows **Engine connected** and **Show Me** — and every starting point — starts an engine task directly: it
  reconnects to the same worker, captures the current photo and starts with the sharing, allowance and pace of that
  first task, showing one status line instead of the setup form. The connection and kept choices last for the browser tab, including reloads;
  **Disconnect** forgets them, and a worker that has gone away brings back the ordinary form with the
  request intact. Full setup remains available through **Set Up the Engine** before configuration and **Engine Options** afterwards. Spec:
  [.codex/ask2-one-box.md](.codex/ask2-one-box.md).

### Changed

- **Plain words and a shorter task view (simpler-UI round 2, 2026-11-12).** In the General Image Task panel a
  "candidate" is now a **result**; **Keep Selected Candidate** is **Keep This Result**, **Keep After My Review** is
  **Keep — I’ve Checked It**, **Hold at Next Step** / **Cancel Hold** are **Pause** / **Cancel Pause**, and
  **Send Direction** is **Send**. A delivered result carries one plain headline saying whether it passed review, nearly
  did, or is a best attempt. While a task runs the panel shows the image, status, progress, results and actions; the
  methods, detected objects, review basis, setup, requirements, diagnostics, measurements and activity sit in one
  **Details** disclosure whose open state is remembered. In Ask, *Assignment photo* is *Photo*, **Involvement** is
  **How Ask Works With You**, **Working Understanding** is **What I Understood**, **Withdraw** is **Remove**, and the
  starting points sit directly above the text box. On the Start screen the two workflow buttons share one style.

### Added

- **Ask's first screen is the photo, three starting points and the composer (ASK1, 2026-11-12).** Before a first
  request the header keeps **Show Editor Panels** in the open and folds the view switcher and Involvement into one
  closed **More Options** disclosure; the conversation offers **White Background**, **Add a Shadow** and
  **Recolor…**, which write an editable request into the composer and send nothing; the explainer card is one line
  (nothing changes until Keep); the Agent Run exit moves into **Advanced Details** until a request exists; and with
  no photo open the panel shows a drop target. Once a request exists the panel is unchanged. Spec:
  [.codex/ask1-first-screen.md](.codex/ask1-first-screen.md).
- With the local image worker's toolkit image, image tasks can frame a product to a stated fill on a flat background and recolour a surface to a stated colour as measured, repeatable steps, and can ground a product with a contact shadow using separate subject and floor regions.
- Supported Photoshop imports can retain bounded embedded Smart Object originals as inert provenance in native version 7 projects; preview edits do not change those originals.
- Eligible non-clipped RGB8 composite Levels layers in Photoshop files import as editable native adjustments. Import warnings identify unsupported settings, discarded Fill opacity and adjustments omitted when only a flattened composite is available.
- Recent notifications retains the complete layer-specific PSD import warning list behind **Details**, including after the brief notification is dismissed. **Clear History** removes those session records.
- **Prepare Image Sizes…** creates named white-background PNG sizes from supported local JPEG and PNG files, including Full HD landscape and portrait. Select ready outputs together, inspect them at Fit or Native size and deliver an exact subset as a ZIP or folder. Available from File and the Project Hub. [Prepare Image Sizes](docs/IMAGE_SIZE_PACK.md).
- Photo crop jobs can reuse exact protected areas, focal points and margins from a completed earlier job when the source photos match. The imported markings become drafts for fresh review at the new sizes. [Reuse Framing](docs/PHOTO_CROPS.md).
- Selected product feature cards can become editable native working files in batches of up to four on the qualified local runtime. Each file contains separate text, photo and vector layers for further editing. [Editable Feature Projects](docs/FEATURE_PROJECTS.md).
- Local Web Delivery prepares native-size JPEGs within chosen byte caps and retains eligible lossless artwork as exact PNGs. An offline comparison supports individual output decisions, and delivery includes only the accepted files. [Web Delivery](docs/WEB_DELIVERY.md).
- Protected Photo Crops creates several requested sizes from each photo while retaining marked content and margins. Designers can correct rectangle coordinates, save framing drafts, and select the exact finished crops. [Photo Crop Workflow](docs/PHOTO_CROPS.md).
- A private campaign comparison puts changed graphics, prices and buyer-sheet positions together before the next edition is approved. [Campaign Review Changes](docs/CAMPAIGN_REVIEW_CHANGES.md).
- Designers can draw listing details, crop approved white margins and mark packaging areas to keep clear of callouts in an offline browser proof. Drafts preserve unfinished work. The next anchor step opens automatically after drawing each detail. [Feature Annotation](docs/FEATURE_ANNOTATION.md).
- Designers can create square and landscape product gallery cards from an approved photo and two marked details. The layout can keep callouts clear of specified packaging text. [Product Feature Graphics](docs/PRODUCT_FEATURES.md).
- [Campaign Packets by Location](docs/CAMPAIGN_LOCATIONS.md) lets a designer assign promotions to stores and publish a separate ZIP and offline proof for each. Each store sees its own offers, prices and available artwork.
- [Local Camera Intake](docs/CAMERA_INTAKE.md) prepares supported JPEGs at native resolution. A photographer can inspect eligible progressive or color-profiled files one at a time and publish selected appearances as sRGB PNGs.
- [Client Retouch Requests](docs/CLIENT_RETOUCH.md) lets clients mark a photo and describe each requested change in the offline proof. The studio receives numbered previews, instructions and matching coordinates on each original.
- Retail shelf tickets turn an approved price list into printable US Letter sheets with Code 128 barcodes for internal SKUs. [Replacement Shelf Tickets](docs/RETAIL_REPRINTS.md) compares two approved editions, prints the cards that changed and lists old cards to pull. Ambiguous SKUs go to manual review.
- Local catalog cards compose exact SKU product photos into audited CSV masters, with a complete offline contact sheet, explicit partial holds and reconstruction verification. Checked cards feed the existing bulk graphics workflow. See [Catalog Cards](docs/CATALOG_CARDS.md).
- Recurring campaign editions can reuse previously approved PNGs after checking the current products, prices and layout. In a 183-image revision, the engine rendered 12 new images and reused 171. [Campaign Editions](docs/CAMPAIGN_EDITIONS.md#optional-exact-png-reuse).
- Campaign Editions builds three product graphics and a multi-product buyer line sheet from a verified catalog. Review the outputs offline, publish a client ZIP, and send changed files with removal instructions when an offer changes. See [Campaign Editions](docs/CAMPAIGN_EDITIONS.md).
- [Studio Assets](docs/STUDIO_ASSETS.md) trims and pads transparent PNGs and applies a supplied logo to photo sets. [Client Selects](docs/CLIENT_SELECTS.md) creates an offline gallery and collects the originals a client approves.
- Local production tools can turn a CSV of offers, prices and locations into campaign graphics using a reviewed design and font. Operators can export verified graphics or a folder of approved originals at several named sizes, with a proof page and reasons for withheld outputs. See the [operator guide](docs/BULK_GRAPHICS.md).
- Project Hub’s **Make Marketplace-Ready Images** checks already-cut-out transparent sRGB PNGs against selected marketplace profiles, shows failures first, and exports passing PNGs and a report. Stopped batches report how many outputs remain unfinished.
- With a capable paired local image worker, automated image deliveries now check detected product colour, lettering and person identity before offering a result. If the worker’s capability status is inconclusive, the editor asks the user to retry pairing.
- Source-only implementation: Collection Editions can repair an exact selected version through a fresh ordinary task, prepare a reviewed repair subset, and merge selected checked replacements into a complete new draft while preserving frozen editions. Explicit per-version delivery releases retained pixel space only after file verification; complete frozen-edition export has its own folder grant and checked delivery ledger. Runtime, browser, export and full 500-image qualification remain outstanding.
- Source-only implementation: planners and critics can receive host-bound mask occupancy and omitted-support observations for live regions or exact retained outputs. These advisory measurements do not establish semantic completeness, require all permitted pixels to change, or expand edit permission.
- Source-only implementation: an explicitly enabled image service can offer the immutable task original as optional reference evidence for eligible CURRENT/REPAIR edits, under exact image-recipient sharing and per-call binding. The default transport remains unchanged; reference pixels grant no additional edit permission.
- Source-only implementation: optional diagnostics can compare the original with an exact registered output using matched original/output/map crops. Findings remain read-only, share existing diagnostic limits, and grant no edit, acceptance or method-proof authority; browser execution remains unverified.
- Source-only implementation: computed diagnostic maps appear beside exact original crops as read-only findings, with tool-provided encoding/report labels and provenance. Sharing uses existing image/model limits; maps are not edited results, masks or correctness proof.
- Source-only research implementation: an explicit full-frame Gemini factory can include one separately selected, disclosed reference with bound task/source/mask identity and distinct execution revision. Ordinary launcher, default transport and public request grammar remain unchanged.
- Source-only implementation: a registered image-derived composition can receive bounded local correction after a genuine revise review. Descendants retain their generated ancestry and require fresh expert review before acceptance or Keep; private intermediates are not revived.
- Source-only implementation: private image work has separate logical registry, scratch and retained-final pools. A trusted startup option may raise scratch capacity without changing source, permission, request or financial limits.
- Source-only implementation: ordinary image tasks can explicitly opt in at Start to bounded private auxiliary image work, with independent use review, held review capacity and stage activity. Only the final composition becomes a candidate, requires expert review and remains subject to explicit Keep. Broader ordinary execution and browser qualification remain outstanding.
- Research-only implementation: private image intermediates have separate auxiliary-synthesis and final-edit bounds, one-use host admission, independent use review and isolated local composition. The initial implementation was research-only; ordinary source integration is listed above. The actual box-label trial reached final review and still required seam repair.
- Experimental Gemini transport can fill a fixed carrier with the whole source frame and restore native protected pixels. One fabric comparison improved registration while remaining partial on strict structural preservation; the ordinary transport remains unchanged.
- Unqualified implementation: optional local runtime tools are disclosed to an ordinary image planner only for an explicitly configured, exactly matched container image. The bounded toolkit estimates foreground/alpha, composes explicit foreground/background pixels, warps planar artwork and transfers sampled color while preserving source luminance; scene quality still requires independent review.
- Unqualified implementation: layered PSD export retains editable metadata and a raster preview for supported plain single-line point text. Unsupported typography keeps the explicit raster fallback; cross-application redraw may change layout.
- An ordinary image task can segment an accepted working image with SAM and use that region for a local Python edit while retaining original protection and verified parent context.
- An ordinary image task can finish a reviewed unsuccessful generation locally using that exact proposal and its retained starting image, with unchanged edit protection and independent expert review.
- Reviews of continued image-service edits can compare the verified starting image with the original and result, keeping intended changes separate from lost scene details.
- Supported image-service failures provide bounded refusal details, including expected and returned dimensions, while retaining existing accounting and retry rules.
- Unqualified implementation: image critics retain source-relative localized findings and valid-feature observations with the exact offered review coverage, without turning diagnostic boxes into edit masks.
- Gemini image-service reports include actual source and carrier dimensions, offsets and source-area fraction to make transport-related quality problems inspectable.
- Collection progress separates settled processing, requirement-verified results and confirmed file delivery, retaining repair, unresolved, unsupported and unattempted entries in the original census.
- Unqualified implementation: image tasks can stage several ordered editable adjustments on the original source or an accepted working result, retaining the exact permitted edit area and one Keep/Undo transaction.
- Unqualified implementation: accepted worker results can become the input to a later image-service edit in the same task, with independent original-pixel and current-result preservation checks.
- Unqualified implementation: reusable source methods can prepare named groups of SAM objects and reuse exact same-task support without charging another segmentation operation.
- Unqualified implementation: Agent Run can replace exact requested copy on the active editable text layer while preserving uniform formatting, placement and native Undo. Mixed formatting and replacements that cannot fit remain unavailable.
- Unqualified implementation: reusable prepared-reference methods combine one exact reference with fresh source-only SAM localization and independent review. A changed reference needs a new reviewed example; inspectable history does not grant current execution authority.
- Collection history provides a paged Before/After review sheet with bounded retained previews and distinct full-size availability.
- Inactive collection exceptions can open their exact original for individual editing with fresh task controls, while the original outcome and charges remain intact.
- Collection progress separates verified results, delivered files, accounted holds and remaining allowance, and shows configured model recipients.
- Collections can supply one fixed PNG reference to a compatible saved Python method, retaining its exact identity across pause and explicit reattachment.
- A collection draft can open one selected photo for method development and retain its sources while the user saves a method and returns. Starting the collection remains explicit.
- Large collections can optionally choose one trial photo from a bounded contact-sheet sample under the original allowance. Selection uncertainty keeps the collection stopped, and each processed image still receives independent review.
- Ordinary image tasks can stage editable masked Color Balance with luminosity preservation, adding a local recoloring option for neutral objects.
- Image sets can use one disclosed contact-sheet call to choose their trial photo under the existing allowance. The chosen photo receives expert review; advisory groups never skip individual checks.
- Retained candidates open in an enlarged comparison dialog with synchronized inspection controls and honest image dimensions.
- Method inspection explains structural compatibility, and task details separate recorded elapsed time, observed model usage and conservative reservations.
- The Node worker has an explicit Photo Editor session-credential option that requires a ready-only cache protocol and refuses cold lookup or shared-key fallback.
- Reusable regional methods can include a bounded SAM target-discovery recipe. Each use prepares a fresh source-bound mask; image-set canaries show checked target support before continuation.
- Exact saved method versions can retain bounded local observations through explicit actions. Planner reuse receives only structural outcome hints; local summaries and qualification evidence stay separate.
- Image sets provide state filters, full-size source/result inspection, and fresh set drafts from explicitly selected retained originals. Previous outcomes and charges stay intact; the new set requires fresh method selection, sharing and first-photo review.
- The paired worker can explicitly select Gemini for all planner/critic stages while keeping OpenAI as the default. Planner recipient and reviewed adapter revision are bound into task policy identity.
- Clarification can fill an answer draft from the submitted request; task blockers, historical critiques and the retained working result are presented separately.
- Failed or interrupted image-set items can open their original photo in a new document for individual repair. The new task retains its goal and visual requirements, with a fresh Start and sharing choices.
- Image tasks can test, version and explicitly save reusable project methods, including bounded image-service recipes. A new or unqualified method example receives goal-bound expert review; compatible reuse still receives a fresh review.
- **Edit a Set** pilots a saved source-only method on up to 12 selected photos. Test and review the first photo before continuing, then open accepted results as new single-layer editable documents. Provider sharing and allowances are disclosed before work starts.
- Image tasks disclose their model routes and retain a separate editable model allowance with per-request receipts. Familiar methods use Terra — latest; novel method development and repairs use Sol — latest. Independent tasks can run model calls in parallel without overlapping their dependent steps.
- Image tasks can use a captured selection, request and refine local SAM object masks, inspect overlays, combine regions, and constrain local or optional image-service edits without widening the original edit area. A separately configured SAM 3.1 MPS backend adds text-based instance discovery alongside SAM 2.1.
- Image tasks can stage editable masked adjustments, object cutouts, text behind a subject, and isolated-object framing. Keep preserves the reviewed native layer stack in one reversible history command.
- The optional agentic build can use a paired local SAM 2.1 worker to preview point- or rectangle-prompted object masks and apply an ordinary selection with Undo. Inference runs on the Mac GPU; the existing offline selection model remains available.

### Fixed
- An image task whose model provider fails mid-task, or whose best-of batch has no accepted rendering, now hands over its best checked result instead of ending with nothing. The local image worker no longer refuses new tasks after its 128th.
- Replacement history checks native resources in bounded tiles to reduce working memory for same-size unmasked replacements; a prescribed pouch trial completed two replacement and history cycles; broader capacity remains under qualification.
- Fit Text measures supported point-text sizes before placement, preserving the original when no allowed size fits.
- Editing eligible single-line point text grows its source while retaining its anchor and native Undo and Redo resources.
- Replace Contents preserves the surrounding layered scene and supports Undo and Redo of source replacements.
- Adding independent layers preserves clipping runs, and display sampling no longer changes later composites.
- Project Hub keeps Create a Project fully visible on short desktop screens by placing the two batch launchers side by side. Narrow screens retain the stacked layout.
- Image tasks stop reliably when observers interrupt teardown and retain queued directions during startup. Reviews honor the remaining inspection allowance and preserve the prior useful candidate when it is exhausted.
- Layered PSD export reports a separate lossy warning for each Smart Object preview layer, identifying the raster-only result and unavailable embedded source.
- Edits to existing text retain the original native pixels for Undo and the first edited raster for Redo. Content, formatting, presets, centering and fitting use the same resource-backed history, including cursor recovery after a completed publication triggers a subscriber error. Text keeps its existing source dimensions.
- Image diagnostic and marketplace size messages use the shared dimension formatter.
- Persisted bitmap masks retain their saved orientation when opening PSDs, native projects, Library snapshots and recovered documents.
- Complex nested layer compositions render and export without the stale optional-sampler feedback error reproduced on a layered branding design.
- Distinct generated image variants can consume their reserved expert reviews and reach the selector under the existing task budget.
- Local Camera Intake supports additional progressive JPEG scan selectors and bounded ICC v2 metadata during appearance review. Two previously held product photos passed full-resolution comparison against independent sRGB decodes. [Supported Camera Inputs](docs/CAMERA_INTAKE.md).
- Editing a vector marker keeps its authored color. Undo restores the original edge pixels, including those in projects opened on a different graphics backend. The editor checks available memory before allocating the edit and its history.
- Catalog cards publish the final report and proof only after every ready PNG is checked on disk and staging is drained, so interrupted publication cannot advertise missing cards.
- Catalog card evidence excludes unrelated photo-folder bytes, and nearly blank compositions are held using measured delivery-well pixels.
- Source-only implementation: General Image steering no longer reports a direction as started when the task has expired or used all of its model calls; the refusal names that reason, the draft stays in the composer, and Continue Assignment clears the stale refusal. Late directions are refused before any queue or image-variant revocation side effect. Unit and browser coverage is written but not yet run.
- Source-only implementation: OpenAI model-catalog and input-token-count preflights can retry transient failures up to three total attempts within one bounded operation deadline. Valid Retry-After delays are honored in full or the retry is refused. Paid generation remains single-dispatch; provider reliability remains unmeasured.
- Source-only implementation: localized critic response schemas encode the validator’s existing finding combinations, keeping nonissues free of severity/intervention and sheet citations limited to uncertain evidence requests. Invalid responses remain invalid; live provider compatibility and quality effects remain unverified.
- Source-only implementation: independent tasks can use up to four remote image requests concurrently, retaining per-task ordering, existing queue limits, allowances and Stop/deadline checks. Higher adapter memory demand and provider rate limits remain possible; throughput and runtime behavior are unmeasured.
- Source-only implementation: a critic can receive a fresh duplicate-inspection reminder after a genuinely new crop is accepted. Invalid or duplicate captures retain the prior reminder state; existing evidence, inspection and financial limits remain unchanged. Runtime and review-quality effects remain unmeasured.
- Source-only implementation: native composition proposals describe the argument bounds already admitted by the parser, including region handles, layer names, text/color values and transform units. All seven existing actions retain their execution and Keep checks; runtime and visual qualification remain outstanding.
- Source-only implementation: planners distinguish current-route capacity from critic/expert-critic alternatives within the same shared allowance after that call, with explicit worker compatibility negotiation. Bounded inspected crops can persist across unchanged planner inputs; new ordinary tasks allow 16 inspection requests while saved earlier allowances remain unchanged. Runtime, call savings and visual-quality improvements remain unmeasured.
- Source-only implementation: an initial plan receives a compact overview of already-qualified Python helpers, retaining their inputs, limits and composition constraints. Execution-capable planning receives the full return and handoff contracts; tool availability and execution permission are unchanged. Request-size, cost and quality improvements remain unmeasured.
- Source-only implementation: retired worker tasks refuse further same-task directions or recovery. Recovery controls direct users to fresh task setup; uncertain retirement requires pairing again, and opening setup starts no work.
- Source-only implementation: cohort reservations keep task identities unavailable after restart without restoring grants. Original-map inspection uses the same bounded request shape in planner and controller; progress labels distinguish admitted requests from distinct delivered views or completed model reviews.
- Source-only implementation: planner learning retains trial feedback for admitted newly created methods; method relevance ignores listed metadata exclusions. Recovery distinguishes exhausted calls from reserved allowance, shows missing or outdated candidate review, and keeps unmet method proof separate from image results.
- Source-only implementation: passive diagnostic observations preserve CURRENT planning availability. Planner guidance now states that the remaining model allowance includes the current request and subsequent planning/review, without adding calls or skipping QA; savings are unmeasured.
- Source-only implementation: localized quality findings allow normalized coordinate rounding capped at one quarter of a native pixel, while requiring positive overlap with the common intersection of cited crops. Reported boxes and edit authority remain unchanged.
- Source-only implementation: collection delivery backpressure gates a child’s first execution; an exactly verified untouched admission can close as unresolved and never dispatched with zero retained charge, recorded in the collection journal first. Journal directory creation now syncs and rechecks the ancestor chain before admission.
- Source-only implementation: after an explicit task correction, the planner can reconcile existing visual criterion wording once against the current intent. Criterion identities, method-proof links, original goal, assets, permissions and budgets remain fixed; the initial plan and fresh current-intent review are still required.
- Source-only implementation: image-service requests always carry the immutable task permission mask, independently of the planner’s optional mask selector or target region; the worker still verifies the original permission before intersecting the selected region.
- Source-only implementation: independent collection work can continue after a result is safely retained and its source retired, while a bounded queue delivers retained files serially. Stop and delivery failures drain or pause the queue; throughput improvement is unmeasured.
- Intermediate use review accepts the recognized all-zero tool-usage object as no-tool evidence. Unknown, malformed or nonzero tool reports remain conservative; previously rejected responses are not retroactively accepted.
- Unsupported foreign PSD text styling retains its rendered layer instead of silently becoming simplified editable text on save. Hidden layers retain visibility; unsupported text without a preview rejects import. Supported plain and mapped character-run imports stay editable.
- Source-only implementation: collection and cohort journals can acquire a verified empty ownerless lock directory after interrupted initialization, while malformed owners and live leases remain blocked.
- Source-only implementation: localized critic citations allow bounded six-decimal crop rounding while retaining matched-view identity, positive overlap and native-pixel limits; this does not change edit permission or retroactively accept rejected reviews.
- Source-only guidance: qualified local tools distinguish boundary illumination mismatch from registration or missing semantic anchors before proposing another generation; final visual review remains required.
- Source-only research implementation: private intermediate retirement waits for owned stages and cleanup before acknowledging completion, and review dispatch rechecks task validity after evidence encoding. Dispatched charge holds remain unchanged.
- Source-only implementation: recorded image-task outcomes hide stale activity while keeping the original deadline visible as time to review or continue; Keep and correction limits are unchanged.
- Source-only implementation: retained collection delivery reports the full requested census, distinguishing written, uncertain, ineligible, unvisited and unfinished items instead of implying a partial batch is complete.
- Source-only guidance: material-change planning and critique distinguish intended texture, reflectance and local shading changes from geometry damage, retain explicit preservation requirements, and expose conflicts with the user’s goal.
- Editable PSD point text falls back to raster when measured ink is clipped by its layer source texture or enters the conservative edge margin. Contained supported text stays editable; source pixels and the composite preview are preserved.
- Source-only implementation: cohort and image-service candidates are refused when parent or broker admission is no longer valid; continued CURRENT/REPAIR results require registered continuity proof.
- PSD text import converts explicit horizontal scaling factors to percentages, so factor 1 imports at 100% and 1.25 at 125%, within the existing range. Stored raster previews remain unchanged.
- Source-only implementation: image tasks refuse stale working-image retention, late review adoption and invalid parent or region identities; successful localization preserves unrelated repair escalation.
- Source-only implementation: saved image-method deletion invalidates older writes, malformed learning snapshots cannot clear unrelated data, and visual acceptance without qualification remains unreviewed.
- Source-only implementation: collection delivery checks the complete result identity, while durable worker journals stop acknowledging changed storage or lease identities and retain uncertain recovery holds.
- Source-only implementation: local JPEG infrastructure failures preserve known provider dispatch, and task timing remains tied to recorded outcomes.
- Source-only implementation: recovery guidance follows actual pause, continuation and retained-result controls, including inspection after Stop, without asking users to restate an unchanged request.
- Insufficient-evidence reviews retain the critic's actual explanation instead of incorrectly saying that individual image evidence was missing.
- Image critics retain bounded detail inspections for the current candidate instead of losing earlier comparisons; a single source or candidate crop uses its available second slot for the matching counterpart.
- Localized review schemas offer only supported comparison views, while preserving empty findings for contexts without matching detail pairs.
- A local repair observation can be followed by another operation on the same reviewed proposal using a fresh one-use activation.
- Image planners receive the actual remaining call capacity for their current route, including explicitly configured tighter repair limits.
- Ordinary image tasks begin with the configured routine planner; actual method-development obligations and repair outcomes still select the repair route.
- Local image repair can continue after a conclusive image-service refusal, and retiring an older parent no longer invalidates a retained accepted result.
- Localized review boxes use a defined decimal precision for crop-edge comparisons, avoiding rejection from tiny coordinate-rounding differences while retaining actual coverage requirements.
- A continued edit whose required starting-image evidence cannot be verified remains unreviewed instead of receiving an automatic review without that context.
- Neutral and intentional preservation observations are no longer automatically copied into blocking QA issues.
- Localized QA notes no longer force a failed result when the actual requirements are satisfied. Required uncertainty and demonstrated unmet requirements still block acceptance.
- Canonical reviews of regional image candidates omit incompatible region overlays and metadata, allowing the retained candidate to receive its independent review.
- Native staging refuses occupied resource IDs regardless of texture dimensions, and failed History replay retains recovery state until the full predecessor is verified.
- Staged native compositions account for their GPU document growth before installation under the shared staging limit.
- Image task status shows a selected critique once when the current summary repeats it, while retaining distinct blockers and earlier-direction labels.
- Standalone builds omit collection source-opening helpers whose controls are available only in the agentic build, reducing optional download size while preserving ordinary Library opening.
- Multi-image intake gives each image its own source and invocation records, including shared-reference bindings, so valid sets are not rejected as aliased input.
- Collection reference registration and Resume retain exact admission projections without accepting extra fields or changing the original grant.
- Cohort digests initialize correctly across the manifest and selection module cycle without changing budget limits.
- Collection file selection exposes a concise accessible label and a separate description.
- Delivering a collection trial photo retains the pixels needed to review it before Continue; stopping and resuming does not discard that review.
- A stopped representative intake no longer appears to be choosing a photo. Known selection cost overages remain recorded in full while further work stops.
- Recovery advice uses closed host states and model limits instead of interpreting or exposing raw action errors.
- Image-service feedback distinguishes missing consent from exhausted allowances and provider failures, avoiding requests to enable an already enabled service.
- Automatic method selection omits known structurally unavailable inputs before its cutoff. Reordered named inputs cannot bypass a failed composition or image-service invocation.
- Retained set settings carry forward only for the exact source method content; choosing different content restores its own defaults.
- Gemini image edits omit an unsupported output-delivery option while retaining validated inline image responses and region protection.
- Image-task Python instructions use dictionary access for task context, avoiding invalid generated attribute access and unnecessary method repair. New mask uncertainty prompts a matching overlay inspection.
- PSD import and export preserve bottom-to-top sibling order, including nested groups and clipped layers, so an opaque fill stays beneath the artwork it supports.

### Changed
- With the local image worker's identity check available, an image task now finishes when its review asks only for minor revisions, instead of spending further review cycles. A result that changes the product or a person is still refused.
- Ordinary critic close-ups track actual native coverage, retain one focus-only request and stop repeated covered requests without accepting the candidate. Planner call guidance reflects current route affordability. One bounded hair run reached ready with fewer inspections; general improvement and isolated causal effects remain unproven.
- Source-only implementation: planners and critics receive source-grounded visual guidance, and verified working-input reviews may include advisory permission-boundary cues. Qualified Python helper descriptions clarify optional composition handoffs without adding authority.
- Source-only implementation: contact sheets use area-weighted linear-light downsampling and immutable layout geometry; resulting readability and processing cost remain unmeasured.
- Unqualified implementation: image critics compare apparent defects with source context and tie severity to demonstrated visual impact. Planners inspect a claimed defect before committing a repair; general critic accuracy remains unproven.
- New ordinary image tasks allow eight read-only inspection requests, and expert reviews share the existing total-call and cost limits. Per-request and retained-evidence bounds remain unchanged; inspection availability reserves capacity for a verdict and an available response correction.
- The default repair-model allowance shares the existing 24-call task ceiling. Explicit tighter limits, total cost allowances and Stop remain enforced.
- One-off image-service results receive the paired expert review directly when automatic visual review is enabled. Required peer support and review allowance are checked before generation; manual review choices remain available.
- Mask planning checks actual defect and multipart coverage before editing; independent critique checks remnants and omitted parts separately from outside-mask protection.
- Image worker peers use V13 recipient-bound policies and closed fresh-region preparation. Existing OpenAI set history remains readable without retroactively inventing adapter identity or execution authority.
- Image tasks favor structure-preserving operations for appearance edits and independently check object identity inside the edited area. Repeated reviewed failures inform the next planning turn; automatic method trials check required review capacity before computing.
- Settled set items retain bounded negative critic findings, and stopped or interrupted items show readable states without automatic repair.
- Task-created masked adjustments retain their captured edit area independently of the live selection. Native projects containing this setting use format version 6; ordinary documents retain their previous format version.
- Image-task routine review uses Luna — latest; new or unqualified method examples and each new set's first photo receive decisive Sol — latest review. Optional image editing retains Sunburst — latest.
- Image-task steering distinguishes work started immediately from a queued direction, labels queued replacements clearly, and shows the selected review verdict and summary once beside the image. Pending reviews no longer imply that stopped work is still running.
- Image tasks place the selected result’s outcome and review evidence beside the image, with quieter framing and a shorter, clearly described image-service cost field.
- Image tasks lead with the captured photo, keep the current source visible while planning, and use a quieter setup and activity layout. Review decisions sit above a stable direction field; selected-result labels identify what Keep will use. Finished tasks retain their records without a running countdown.
- Image-task retries include historical review verdicts and attempted requirements. Clarification questions appear before image comparison, with a connected answer field and focus that respects ongoing typing.
- Image tasks retain repair objectives while inspecting or measuring, identify the accepted working image and its method context, and present compact progress controls with distinct candidate identities.


### General image tasks (2026-10-25)

- Choose All requirements to continue within the same bounded task, retain an accepted result,
  and use Keep Going for explicit continuation without renewing time or requests.
- Avoid repeated review of unchanged or already rejected identical output, with a bounded
  attempt history and private findings kept behind the existing visual-sharing choice.
- Review candidates in a calmer image-focused workspace with compact setup, progress,
  comparison controls and separate current requirements and historical kept steps.

- Hold at a safe step, resume the same task, or pause before each candidate's model review.
- Send or replace a direction while work runs, with queued/delivered status and current-intent review.
- Follow real request timing, remaining task time and usage in a dedicated task workspace with
  persistent controls, collapsible setup, candidate comparisons and a timestamped activity history.
- Compare source and candidate side by side, with a swipe, a toggle, or exact change/protection overlays.

- Carry a compound request through a visible requirement ledger and up to eight explicit tasks in
  one assignment, retaining references, directions and the admitted method between tasks.
- Keep each reviewed result as a separate Undo/Redo step, preserving existing layer visibility
  when an opaque-change overlay can represent the result exactly.
- Recheck current requirement completion after follow-up edits, retain historical Keep receipts,
  and share one image-service allowance across the assignment.

- Describe a broader image-editing goal in the agentic build, pair an optional local worker,
  and let a planner test custom image-processing programs, review candidates, and revise them.
- Add reference images and a protection mask, review optional model-preview and image-service
  sharing and allowances, stop work, and keep a selected candidate with native Undo and Redo.
- Inspect exact close-ups, retain local program findings, and repair bounded malformed model turns.
- Return prior generated code to the same model provider for debugging even with visual sharing off,
  while continuing to withhold images and local findings and rejecting provider redirects.
- Distinguish model-reviewed candidates from unreviewed results, with explicit human Keep when
  browser checks pass and the visual critic is unavailable or disagrees.
- Reopen tooltips reliably when keyboard configuration changes are followed immediately by hover.

UX255–UX269 are qualified together in the [final closeout receipt](.codex/ux269-closeout.md).
The improvement loop has ended. The receipt records the complete gate, production/offline
checks, approved size budgets and manual verification limits.

### Final workflow qualification repairs (2026-10-03)

- Keep grouped layers visible when preparing isolated Exposure Fusion and Focus Stack inputs.
- Return focus to the reviewed tab after a native close decision and to Close when effect-settings
  review loses its source while Apply is focused.
- Restore the owned export action after encoding completes while respecting newer user focus.
- Keep the Pro dock splitter reachable by mouse, keyboard and touch, and keep tablet text,
  captured-color and canvas controls inside their available space.
- Explain comparison availability without contradicting an Ask edit that has already been kept.

### Workflow reach (2026-10-03, UX269)

- Choose a complete tab set in **Review Tabs to Close…**, then close each with a separate native
  decision. Retain close outcomes, including the final return to Project Hub.
- Review the complete selected layer set in **Photographic Merge…** before creating an Exposure
  Fusion or Focus Stack result with the existing algorithm and native Undo.
- Compare compatible installed effects with **Use Settings From…** and transfer an explicit
  parameter subset into the selected effect through one native adjustment.
- Find Library documents by saved source, snapshot structure and recorded versions while keeping
  the complete selection intact. Inspect project source counts in a compact disclosure.
- Keep successful raster exports open with **Done** and **Configure New Delivery**. Inspect one
  bounded historical delivery report across Export visits without restoring retry authority.
- Use **Review Return** beside a named History snapshot to inspect the exact Undo/Redo interval,
  refresh stale review and retain the actual native return outcome.
- Find and tailor an exact saved procedure version with saved-versus-draft comparison, parameter
  resets and an explicit decision before discarding a draft to switch versions.
- Stage a **Follow This Edit** range before **Check Selected Steps**, retain the checked review
  while exploring, and explicitly reuse one displaced note in a fresh empty review.

### Editing and recovery continuity (2026-10-03, UX268)

- Settle Move and Transform coordinates with Enter or blur, with Escape to discard a draft.
- Preview blend modes across the complete explicit layer selection before applying one Undo step.
- Enter Inspector text metrics as drafts, avoiding edits for incomplete or unchanged values.
- Load saved composites from linked layered files in Cull and retry unavailable snapshot previews.
- Revise quality and byte limits for unfinished exports while retaining previous delivery receipts.
- Restore tiled recovery metadata and pixels from one coherent capture, then clean up only the
  offered checkpoint identity.
- Keep Jobs cancellation outcomes visible alongside explicit saved-state recovery.
- View either Ask comparison candidate on the photo separately from choosing a preference.

### Complete everyday workflows (2026-10-03, UX267)

- Create a rectangle or ellipse selection with precise position, size, combine mode and feather.
- Apply a complete style preset to the explicit selected layer set in one native Undo step.
- Choose which extracted image colors enter Saved and review the exact resulting palette.
- Retain archive source, exclusion and browser-request details during a Project Detail visit.
- Save export companions, size inclusion, authored matte and per-file limits in delivery presets.
- Preserve named selections in new tiled crash checkpoints, including parked documents.
- Recover a settled Agent Run recipe handoff without creating another recipe or adding its photo again.
- Review edits to saved Ask question and veto wording while preserving record metadata.

### Reviewed editing workflows (2026-10-03, UX266)

- Enter precise vector anchor and handle coordinates through native reversible edits.
- Align the complete explicit layer selection in one Undo step, including filtered members.
- Review all Channel Mixer weights and Monochrome as one recipe.
- Inspect retained import results across Projects grid/detail navigation.
- Keep one layered-export metadata report for comparison with the current prepared file.
- Review exact checkpoint versions before selected or bulk recovery deletion.
- Set or change a queued project batch's earliest start with an explicit fixed-time review.
- Review historical Ask draft replacement and retain one previous draft for explicit recovery.

All eight packages are integrated locally after independent package and combined source review.
Focused fixes include returning keyboard focus after discarding retained Ask words. Tests,
browser/accessibility acceptance, builds, emitted measurements and publication remain deferred
until the owner authorizes closeout.

### Workflow reach and control (2026-10-03, UX265)

- Connect Brush, Pencil and Eraser strokes with a Shift-click guide for mouse and pen.
- Filter Layers by type, visibility, lock and stored mask alongside search and color labels.
- Review and reuse retained colors in scalar effect parameters.
- Add a complete selected Library set to an existing local collection, with explicit stale-cache recovery.
- Export prepared sizes in selected PNG, JPEG and WebP formats with each file's settings retained.
- Stop a recovery batch after its current checkpoint and distinguish later unattempted work.
- Delete an exact recovery checkpoint and explicitly save a replacement when a live run confirms it is missing.
- Inspect saved open Ask questions before choosing how to use or resolve them.

### Everyday editing reach (2026-10-03, UX264)

- Frame a document area with Shift-drag using the Zoom tool and a mouse or pen.
- Rename the complete explicit layer selection, with numbered drafts and one Undo step.
- Edit related color-adjustment controls together by color or tonal range.
- Continue an origin-linked editing session directly from a Library photo.
- Export chosen prepared sizes while retaining queue settings and reviewed filenames.
- Name retained Undo or Redo states without moving the canvas through History.
- Keep newer safe checkpoint requests while earlier saves settle, with honest coverage for Park.
- Adapt saved written Ask context into an editable draft before sending it.

### Workflow clarity and reach (2026-10-03, UX263)

- Start a precise Crop preview from the canvas or selection without drawing first.
- Review selected layers' placement and structural consequences before creating a named group.
- Edit all five Levels channels, including Alpha, as one reviewed change.
- Compare saved Library heads and versions before opening or restoring them.
- Set an optional maximum size for each exported file, enforced before its download request.
- Rename or delete stored selections through a continuing metadata review.
- Compose an ordered local Agent Run request with exact numeric values and explicit goal replacement.
- Stage the complete Ask context selection before applying it once.

### Everyday workflow continuity (2026-10-03, UX262)

- Explore tools with the keyboard before choosing one, preserving unfinished canvas work.
- Keep opacity previews tied to their exact layer selection, with explicit Finish, Cancel and recovery.
- Keep unfinished RGB/HSV text and retain hue at gray or saturation at black while editing.
- Retain rating and flag outcomes when Library filters remove the edited tile, with keyboard focus recovery.
- Recover export-preset reads and preserve other stored presets when saving or deleting a reviewed entry.
- Combine stored selections in one continuing review, with one Undo step per confirmed Apply.
- Keep job acknowledgement outcomes visible when jobs move between sections or filters.
- Cancel a pending first Ask request while its photo check settles, preserving newer composer text.

### Editing flow across the app (2026-10-03, UX261)

- Inspect, locate and precisely edit existing guides through a dedicated review.
- Review complete clipping relationships before changing a base or adjustment scope.
- Draft both Blend If bands and apply them together as one edit.
- Open a reviewed selection of local Library snapshots as a sequence of editor tabs.
- Prepare and review an export size queue from explicit pixel widths.
- Distinguish failed recovery inventory reads from empty storage and refresh inside the review.
- Inspect retained project-batch attempts, current phases and explicitly requested recorded events.
- Return to an already reviewed Ask area without marking and accepting another boundary.

### Workflow reach across the editor (2026-10-03, UX260)

- Keep the current canvas center in place when using zoom fields, steps, menu commands and shortcuts.
- Review mask coverage reuse from one layer to another, with explicit selection replacement and destination choice.
- Compose a Gradient Map ramp in a detached review and apply it as one native effect edit.
- Recover reviewed Cloud sources sequentially, distinguish other-device originals, and preserve attached data across cache-notification failure.
- Hold and compare confirmed encoded export previews in a stable frame.
- Review exact History treatment ranges and frozen replay values, with guarded recipe append and retained save outcomes.
- Search and filter captured batch targets, navigate original target numbers and download matching reports.
- Recover a previous Ask boundary when replacing or canceling a drawn area, keeping numeric drafts explicit.

### Broader editing and recovery workflows (2026-10-03, UX259)

- Refine a selection through several explicit adjustments in one panel, then save the result through the existing naming review.
- Create a named local project from a chosen set, including hidden members, while sharing its existing stored sources.
- Retain Save Version outcomes and open the target's Versions list after confirmed or uncertain attachment.
- Review and delete selected recovery checkpoints while retaining unselected and unsupported records.
- Go directly to a panel from Window or Search Commands while keeping the rest of the workspace open.
- Compare Series drafts with Previous/Next and choose them beside their images before separate Keep review.
- Preserve unsent proposal feedback during Preview and Compare Options, with explicit reuse after changing proposals.
- Choose and style any shape within a vector layer while keeping anchor selection and whole-layer actions distinct.

### Everyday workflow continuity (2026-10-03, UX258)

- Retain interrupted tab actions with their intended document and a fresh, explicit retry.
- Review the exact source and subtree before named layer duplication, retaining the name after refusal.
- Keep effect drags attached to their original stack and report the result of the native move.
- Review hidden members of a Library selection without clearing filters.
- Stop human Library exports before further download requests, with captured scope and progress.
- Explain ordinary History returns and reveal the actual current state after an interrupted jump.
- Retain foreground checkpoint recovery refusals separately from background saving, with a return to the saved job.
- Recheck an eligible stopped manual-edit review in Ask, then explicitly reuse its note before a separate direction decision.

### Broader editor workflows (2026-10-03, UX257)

- Open Recent retains failed attempts and offers explicit retry or file-picker recovery.
- Collect exact layer matches, inspect the complete selection, and reveal hidden members before organizing.
- Format selected words in the Inspector through one explicit History operation.
- Combine title, rating, flag, camera and capture-date filters across Library shown-set actions.
- Inspect ordinary Save destination and delivery details before deliberate recovery.
- Keep an opened project's file association through native edits, layer selection and Undo/Redo.
- Compare two captured colors without replacing working swatches.
- Tailor an ordinary Agent Run plan's approved prefix and exact step reviews before approval.
- Choose Exposure or Warmth for an eligible Ask treatment comparison.
- Selection Border correctly describes an empty result at radius 0 before applying it.
- Dialogs preserve active composition when Escape belongs to the input.

### Workflow depth across the editor (2026-10-03, UX256)

- Remember a temporary Navigator view, explore elsewhere, and return to its zoom and centre after a resize.
- Apply/Delete Mask reviews identify one exact target and explain disabled-mask, effect, clipping and group consequences.
- Enable or disable the selected effect beside its editor, even when search hides its row; Solo visibility stays distinct from stored state.
- Project rename retains uncertain requests and offers an explicit stored-name check before retrying or accepting the stored name.
- Layered Export supports format and filename revision in place, releasing the previous prepared file before another capture.
- History search includes named snapshots and can reveal their timeline state without returning to it.
- Resume results stay visible as Jobs move between sections, with independent cancellation and current-owner focus.
- Ask Activity reopens exact retained Series choices, preserves saved-only review, and keeps Stop attached to the matching live work.

### Workflow continuity and explicit recovery (2026-10-03, UX255)

- Find open documents through Search Commands, inspect results with the keyboard, and retain the search when switching is refused.
- Layer drags stay tied to the originating stack and selection, show eligible destinations, and report the native move outcome.
- Curves retains unfinished coordinate text, groups held-key movement into one History step, and refuses edits that exceed valid point limits.
- New Project keeps pending and uncertain outcomes visible in both the Hub and dock, and delayed completion respects later navigation.
- Export records each file's browser handoff separately and offers explicit retry or omission before continuing, preserving earlier uncertainty and avoiding automatic duplicate downloads.
- Clear History reviews the exact document and timeline and distinguishes an empty timeline from uncertain cleanup.
- Jobs continues through failures of optional change notifications while preserving native execution and lease failure handling.
- Ask offers explicit saved-context refresh and renewed review of changed queued selections before inclusion.

### Final workflow repairs (2026-10-03)

- Saved-selection Undo and Redo remain available after changing layer focus or undoing a paint operation, while Save still follows the exact document state.
- Ungroup Undo restores the group mask and editing target. Failed mask restoration releases partial resources, and uncertain cleanup blocks further edits until recovery.
- Unavailable effect and export actions explain their requirements to keyboard and assistive-technology users.
- Ungroup review returns keyboard focus to the surviving layer without the dialog moving it back to the canvas.
- Acknowledging a Jobs result keeps the intended next control focused when its row moves; closing the dialog still revokes that focus handoff.
- The open-document finder fits its full touch target on phones and tablets. Compact phone Start cards keep project creation visible without scrolling.
- Creative Studio keeps its discard confirmation and reference review above the workspace, with keyboard focus and explicit approval retirement preserved.

### Captured styles, exports and snapshot intent (2026-10-03)

- Saving, replacing and deleting named selections become reversible document edits with unsaved-state tracking. Project Save follows the exact stored records, and opening refuses an over-capacity set instead of silently truncating it.
- Review Ungroup's destination, surviving children, removed group treatment and clipping/scope changes before applying it. Results remain inspectable, with explicit review or Layers recovery when correspondence changes.
- Review captured FX stacks and Type typography before saving, retain storage outcomes, retry the same candidate and reveal the exact saved preset without applying it.
- Export previews and queued files follow an explicit source review. Source changes retire old previews; Use Current Source keeps settings and starts a new review. Already captured files can finish while uncaptured files remain unrequested.
- Name the History state captured when New was pressed. Refresh changed state explicitly while keeping the name, and receive factual feedback when a snapshot return is blocked or unconfirmed.

### Project and automation recovery (2026-10-03)

- Duplicate Project retains its result and opens the exact returned copy. Missing sources and uncertain completion remain visible, with no extra confirmation before copying.
- Jobs retains Pause, Start Now and Pin outcomes when rows move. Check Saved State rereads local status without repeating the control or erasing earlier uncertainty.
- Series setup offers explicit retry after a failed Library or project read, and a return to project choice before preparation. Prepared reviews and native Stop behavior retain their existing owners.

### Save outcome continuity (2026-10-03)

- Save As retains a receipt after requesting a project download, including uncertain delivery and editor follow-up. Done returns to editing; a post-delivery failure no longer presents Download Copy as an ordinary retry.

### Recovery choices and reference guidance (2026-10-03)

- Choose which recovery checkpoints to restore while leaving other checkpoints available. Failed chosen rows remain checked for explicit retry; Discard All makes its whole-list scope clear.
- Library version restoration starts a fresh confirmation each time and offers View Versions after a refused or unconfirmed result, without repeating the mutation.
- Ask explains local reference inspection and image limits beside the chooser, with checking, readiness and recovery feedback separate from Save forms.
- Jobs offers read-only review of interactive recovery checkpoints, including recorded operation outcomes and uncertainty. Eligible recovery handoffs require the exact reviewed checkpoint; changed evidence asks for an explicit refresh.

### Reviewed reusable Looks (2026-10-03)

- Choose portable effects from a captured stack before saving a Look, inspect exclusions, refresh changed source explicitly, and reveal the saved result. Save and Delete report browser-storage failures; Retry Save retains its reserved identity.
- Look application feedback and contextual Undo follow native publication evidence. Unconfirmed application asks for an effect-stack review before another attempt.

### Job results, Ask requests and zoom entry (2026-10-03)

- Review named per-photo job results and unavailable evidence in a consistent snapshot. Refresh explicitly or download the same captured results as CSV.
- Reuse an earlier Ask request as editable words, clear unsent text, or jump to the latest request while preserving the current reading position during updates.
- Finish zoom entries with Enter or blur in both editor surfaces. Changing zoom elsewhere retires unfinished input so it cannot overwrite the newer view.

### Layer destinations and export review (2026-10-03)

- Move one or selected layers above, below or inside a chosen group from a searchable keyboard dialog. Browsing preserves selection; completed moves retain ordinary Undo.
- Prepare OpenRaster or Photoshop exports, review the captured file and complete format warnings, then explicitly request its download. Later document edits leave prepared bytes unchanged.

### Library working sets and command search (2026-10-03)

- Keep selected Library documents across filters and sorting, see hidden selected counts, and apply Cull, export, ratings, flags or reviewed removal to the chosen set. Partial results retain exact failed targets for explicit retry.
- Keep the inspected command stable as search results refresh. Resume a previous search explicitly, retain empty group scope, and receive a clear recovery action when the selected result disappears.

### Adjustment ownership and recovery (2026-10-03)

- Effect gestures keep exact ownership through preview, completion and cancellation. Unrelated edits become an explicit recovery decision instead of being lost or folded into the gesture's Undo.
- Inspector keeps Finish, Cancel and Keep Current State reachable across selection changes. Save and document changes explain how to resolve an unfinished adjustment before retrying.

### Open documents and recovery review (2026-10-03)

- Search full open-document names and filter unsaved tabs from the editor or Hub while retaining original tab positions and memory details.
- Revisit recovery checkpoints with documents open. Restore and Discard retain actual outcome counts and retryable rows, and Close explains when admitted work continues.

### Palette review and captured colors (2026-10-03)

- Review panel palette additions, final ordering and displaced colors before Apply. Delayed clipboard reads and changed palettes keep an explicit recovery path.
- Copy a captured picker color or review it for the palette without sampling again. Palette outcomes and the single session Undo are stated clearly.

### Library Open and Run History feedback (2026-10-03)

- Library Open keeps the document named while it loads, retains Retry and Dismiss after a refusal, and respects navigation made during the operation.
- Agent Run reports an unconfirmed receipt save even when Run History is collapsed; it preserves applied edits and does not repeat the append automatically.

### Crop completion (2026-10-03)

- Enter on Cancel and other focused buttons preserves their action while a Crop preview is active. Applying checks all four crop fields and keeps unfinished input editable.
- Explicit completion from the crop bar returns focus to the Canvas workspace; Crop to Selection keeps its independent native path.

### Filtered History navigation (2026-10-03)

- Copied summaries retain the timeline's state numbers, and the current state stays visible when filters hide its row.
- ArrowDown from History Search moves directly to its result; full row tooltips identify the state and edit before activation.

### Export workspace and recovery (2026-10-02)

- Responsive size rows keep their identity while invalid duplicates remain visible for repair. Scoped dimensions wait for the correct capture, and failed previews can be retried.
- Replacing a saved preset requires an explicit choice. Full preset storage refuses new names without evicting another preset, and deep TIFF exposes the retained 8-bit preset queue.
- Export details keep the chosen settings and file list visible, distinguish requested downloads from uncertain or untouched files, and separate the current run from next-export settings.

### Inspector effect workspace (2026-10-02)

- Search installed effects while keeping the selected editor available. Compact stack rows retain their original order, with move, duplicate and delete actions beside the selected effect.
- Reset Strength preserves parameters and LUT references; Full Reset explains its wider scope. A contextual Undo stays tied to the exact latest stack action, and unavailable operations remain inspectable and removable.
- Clear, Reveal and Undo retain keyboard focus when their availability changes.

### Layers keyboard continuity (2026-10-02)

- When a visibility or mask action removes the focused layer from filtered results, keyboard focus follows the nearest surviving row or Filters when the original action still owns focus. Layer selection stays unchanged.

### Ask session reference ownership (2026-10-02)

- Choosing a replacement clears the previous session reference while inspection runs. Obsolete reference results cannot replace the current selection or clear another operation's busy state; settled references remain available across a same-session reconnect.

### Library version restoration (2026-10-02)

- Restoring an unavailable saved version reports that the restore did not happen. While Project Detail remains available, the confirmation stays open with guidance to review the project.

### Jobs and Save recovery guidance (2026-10-02)

- Jobs explains that Resume continues remaining targets, including batches paused before their first target.
- Save reports document-preparation failures at the correct stage, preserving permission-specific guidance for actual permission failures.

### Curves endpoint guidance (2026-10-02)

- Curves explains why endpoint control points cannot be deleted and how to select an interior point. The unavailable Delete control exposes this guidance on keyboard focus as well as hover.

### Ask reference replacement feedback (2026-10-02)

- When a current local-reference replacement is refused, Ask clears the previous reference preview and comparison claim, matching its session resources and returning to Choose Local Reference.

### Recent-file reopening feedback (2026-10-02)

- Hub Recents explains when a remembered file cannot be reopened automatically and asks you to choose it again. The notice names the file and remains available in notification history.

### History baseline clarity (2026-10-02)

- History names its first row Earliest available state, with the same wording in snapshot targets and copied summaries. The label stays accurate when older edits are trimmed or history is cleared.

### Project snapshot admission (2026-10-02)

- Add Current reserves the Projects panel's document actions before assessing snapshot capacity and through flattened-snapshot confirmation. Repeated activation cannot start overlapping document work, and outdated snapshot feedback stays quiet.

### Export Stop acknowledgement (2026-10-02)

- Requesting Stop in a multi-file Export for Web queue shows disabled Stopping… and explains the wait for the current file to finish. Progress and partial-run recovery keep their existing download-request accounting.

### Automation panel reveal delivery (2026-10-02)

- Pro's Show Automation Panel restores a hidden dock and retains eligible delivery while its current dock loads. An older deferred legacy Focus action no longer cancels a newer Show request.

### Layer handoff source feedback (2026-10-02)

- Copied CSS, HTML and combined layer handoffs identify the supplied layer with a shortened name in the completion notice and notification history.

### LUT empty option clarity (2026-10-02)

- The empty LUT Asset option says No imported asset, matching its existing clearing behavior. Import 3D LUT retains its separate file-picker action.

### Unavailable layered export feedback (2026-10-02)

- OpenRaster, Flattened OpenRaster and Photoshop explain when the canvas is unavailable before an export can start and ask you to check the canvas before trying again.

### Current effect and version context (2026-10-02)

- Properties exposes the currently inspected effect to assistive technology. Each document's Versions dialog identifies its current title.

### Snapshot creation focus continuity (2026-10-02)

- History keeps the same keyboard-accessible New control when creating a snapshot reaches the storage cap, with unavailable activation still guarded.

### Manual checkpoint availability (2026-10-02)

- Save Checkpoint to Jobs stays unavailable when a prepared preview has no current or restored run context.

### Library export failure detail (2026-10-02)

- Library batch exports identify the first failed document with a shortened title and a known read-refusal reason. Other failures give neutral guidance to check that document and browser downloads before trying again.

### Mixed layer lock state (2026-10-02)

- Layers reports a mixed lock state for selections containing both locked and unlocked layers.

### Effect name hints (2026-10-02)

- Effect rows provide the full Select label in the existing hover and keyboard-focus tooltip.

### Empty project drop feedback (2026-10-02)

- Project Detail explains when a file or folder drop adds no files and suggests a practical retry, while keeping stopped or replaced preparation quiet.

### Pro panel reveal (2026-10-02)

- In Pro, a panel's Show command restores a globally hidden dock before opening that panel. Existing Hide and Focus commands retain their behavior.

### Picked color save feedback (2026-10-02)

- Saving a sampled color from Tool Options, Edit → Color Palette or Search Commands explains an unconfirmed result and asks you to check the Saved palette before trying again.

### Snapshot name storage confirmation (2026-10-02)

- History retains current snapshot names in its bounded editor-runtime fallback when their metadata exceeds the browser-storage read limit. Earlier stored metadata stays intact, and the notice explains that saving the names could not be confirmed.

### Closed Agent Run handoff (2026-10-02)

- Closing Agent Run while a recipe handoff is pending retires its later navigation and opened-success feedback. Already issued recipe and Library work keeps its existing completion path.

### Inspector search composition (2026-10-02)

- The Adjustments & Filters and Layer Styles searches leave composition keystrokes available to the input method before navigating or adding an item. Ordinary keyboard and button actions retain their behavior.

### Linked batch export filenames (2026-10-02)

- Library batch exports keep linked files’ original bytes and use their safe filename suffixes. Stored snapshots remain PNG, and the export control describes the mixed formats accurately.

### Pristine project titles (2026-10-02)

- Untouched project titles follow completed renames without saving stale text on blur. Typed drafts remain available until submitted or cancelled.

### Active color save feedback (2026-10-02)

- Saving the active color from Saved or Recent explains an unconfirmed result and asks you to check Saved before trying again.

### Unavailable LUT Solo preview (2026-10-02)

- Properties explains why a disabled loaded LUT with a missing or corrupt asset cannot start Solo preview, keeping Exit and ordinary disabled-effect audition available.

### Export preset composition (2026-10-02)

- Export preset names leave input-method composition keystrokes available, with ordinary Enter still saving the preset and explicit Export retaining its action.

### Recovery limit guidance (2026-10-02)

- Recovery limits identify the affected-tab count and give a Save remedy without attributing a shared limit to the active document or implying that an older checkpoint is absent.

### Filtered project return focus (2026-10-02)

- Returning from a project hidden by the current color filter can focus a visible local card or recovery action without changing the filter or taking focus from another control.

### Pinned readout rename cancellation (2026-10-02)

- Escape cancels a pinned Color readout rename without saving its temporary name; later Enter and ordinary blur keep the existing rename behavior.

### Report copy feedback (2026-10-02)

- Jobs keeps Report Copy progress and its result with the job while History filtering removes and restores its row.

### Save cleanup feedback (2026-10-02)

- Save Project As shows the existing detailed cleanup reason when a completed save cannot release its document or editor fence.

### Gradient stop action names (2026-10-02)

- Gradient Map removal controls identify their stop number to assistive technology while keeping the visible controls unchanged.

### Toolbar menu keyboard ownership (2026-10-02)

- Home and End inside More tools stay with menu navigation after the menu handles them, preserving the active tool until a tool is selected.

### AVIF preset readiness (2026-10-02)

- Saved AVIF presets retain their format while browser support is checked. Preview and export wait for the result, with checking feedback that keeps the controls steady and preserves filename collision warnings.

### Project title composition (2026-10-02)

- Project titles keep input-method Enter and Escape available while text is being composed, before applying keyboard save or cancel actions.

### History filter keyboard focus (2026-10-02)

- Clearing History filters with the keyboard returns focus to Search, or to the existing History action when Search is unavailable. Pointer scrolling behavior stays unchanged.

### Command result visibility (2026-10-02)

- Search Commands scrolls to the selected row when its command or Ask goal changes. Unchanged selections retain manual scrolling.

### Saved snapshot feedback (2026-10-02)

- Opening a saved document or version keeps an already reported failure message without adding a second generic error. Unreported failures still show their reason.

### Available effect stack controls (2026-10-02)

- Enable and Bypass count the available effects in a mixed stack, so an unavailable LUT does not leave the header offering an action it cannot complete.

### Brush tip deletion retry (2026-10-02)

- A custom brush tip that could not be deleted from local storage keeps its confirmation open for retry or Cancel. The next deletion starts with fresh feedback.

### Project import controls (2026-10-02)

- Opening a project during its card import keeps progress and Stop available once the detail view mounts, and prevents overlapping import or automation starts.

### Color picker focus (2026-10-02)

- Color shows focus around the native foreground and background picker frames.

### Held effect slider Undo (2026-10-02)

- Ordinary Undo settles a held keyboard effect adjustment before reversing it. If settlement throws, that Undo event stops and preserves the error.

### Layer rename keyboard focus (2026-10-02)

- Finishing a layer rename with Enter or Escape can return keyboard focus to its current visible row, preserving a newer focused control.

### Close Document explanation (2026-10-02)

- Close Document keeps the complete save guidance visible through its exit animation.

### Admitted export summary (2026-10-02)

- While exporting, the footer keeps the submitted filename and batch count when the export draft changes.

### Cull modifier shortcuts (2026-10-02)

- Cull ignores rating and navigation shortcuts held with Command, Control or Alt. Escape keeps its existing close handling.

### Matching job command feedback (2026-10-01)

- Repeating a matching project automation command identifies the saved job and points to Jobs for its current status and results.

### Refused Keep activity (2026-10-01)

- Activity shows “Could not complete” after a refused Keep, preserving current work, stopped work and unconfirmed outcomes.

### Demonstration Stop feedback (2026-10-01)

- Stopping Ask while it prepares a manual edit direction shows the existing stopped message when that edit and History remain current.

### Model Activity copy progress (2026-10-01)

- Copy Model Activity keeps its progress and completion message when a finished job moves to History.

### Agent review controls (2026-10-01)

- Ask uses the reviewed Send action while model sharing awaits approval, keeping ordinary Continue available after a pause or Stop.
- Keep Reviewing preserves result review when a repair Undo is still waiting to begin.

### Planning receipt presentation (2026-10-01)

- Equivalent saved planning receipts retain Copy progress when an older contributing job is cleaned up. Copy and Download feedback appears only while the matching export remains available.

### Context deletion focus (2026-10-01)

- Keyboard deletion of saved Context returns focus to Refresh Context after confirmed removal, provided no newer focus or interaction has taken over.

### Final preview completion ownership (2026-10-01)

- A late final-preview capture from an ended run preserves the status and receipt of a newer draft. Current-run previews keep their existing behavior.

### Continued Ask cancellation feedback (2026-10-01)

- Successful Continue retires the earlier written-intention cancellation warning. Other errors and newer warnings remain visible.

### Saved intention inspection feedback (2026-10-01)

- Inspecting saved Context starts fresh feedback for that inspection. A refused Use for This Edit still shows its warning when attempted again.

### Circle It cancellation (2026-10-01)

- Cancel, Back and Escape revoke an in-flight Circle It Apply while keeping completed History steps undoable. New tasks, cleared runs and replaced documents retire its old completion feedback.

### Cleared run preference feedback (2026-10-01)

- Late edit-preference save errors stay with their original run. Clearing that run or accepting a newer run retires its late warning.

### Saved job retention guidance (2026-10-01)

- Jobs explains that unpinned acknowledged work is eligible for normal local cleanup and advises keeping a job pinned before acknowledging its warning.

### Saved review filters (2026-10-01)

- Opening a different saved Series starts its review on All. Returning to the same saved review keeps its chosen filter.

### Provider key save feedback (2026-10-01)

- A newer Save or Forget retires obsolete save errors for that provider. Failed Forget requests retain their stored-key and revocation guidance.

### Edit preference feedback (2026-10-01)

- Edit-preference save failures use a factual message for both kept and undone edits.

### Fresh restoration controls (2026-10-01)

- Reviewing Put Back after a stopped Series restores the current Stop control. Stopping the new review still prevents its prepared review from appearing.

### Live Activity restoration outcomes (2026-10-01)

- Live Activity shows “Could not complete” when a reviewed Put Back is refused, while keeping each saved target's outcome visible.

### Cleared Run preparation (2026-10-01)

- Clearing a run while it prepares keeps its late reply from replacing newer status, receipts or photo preview. Current preparation failures retain their existing feedback.

### Returning to Ask (2026-10-01)

- Ending Ask and returning from Agent Run preserves unsent words and lets the next explicit request use the current photo.

### Area marking continuity (2026-10-01)

- Starting another area mark keeps its canvas view in place while the earlier cancelled mark finishes. The current mark still returns to review when it finishes or is cancelled.

### Saved Resume capacity (2026-10-01)

- A waiting ordinary Resume request is refused if the saved job has reached its attempt limit, preserving its current state and saved progress.

### Confirmed Context drafts (2026-10-01)

- A confirmed note or project preference save clears its submitted form across project switching, while newer text, scope choices and submissions remain available.
- A confirmed saved-direction rename clears its matching form across project switching, preserving newer rename edits and the direction's saved provenance.

### Jobs row focus choices (2026-10-01)

- Start Now and Pin or Unpin preserve the newer focus choice while earlier Review, Resume or Refresh work finishes. Current saved feedback remains available.

### Closed Series comparison feedback (2026-10-01)

- Closing a Series comparison keeps its late failure feedback out of the review panel. Current failures and Stop feedback remain available.

### Delayed alert acknowledgments (2026-10-01)

- Delayed Acknowledge Alert replies preserve newer Search and focus choices. Confirmation stays with the original open Jobs dialog, while a reopened dialog receives only its own feedback.

### Exhausted job guidance (2026-10-01)

- Safe ordinary batches at the attempt limit explain why they cannot run again, and omit the unusable Resume offer.

### Delayed Resume presentation (2026-10-01)

- Delayed Resume responses preserve newer Search edits and focus choices. Saved confirmation remains available in its original open Jobs dialog, while newer confirmation and recovery actions retire the older focus request.

### Saved Activity restore time (2026-10-01)

- Saved Activity uses the update time of the exact matching Put Back receipt for its displayed time and ordering. Target status and the reviewed destination retain their existing meaning.

### Recovery goal ownership (2026-10-01)

- Newer goals typed during saved-run recovery stay in the composer. Matching saved goals wait for a visible, editable composer, with restoration feedback after the words arrive.

### Resolved Context choices (2026-10-01)

- Marking a saved choice resolved shows its resolved state consistently in the card and Inspect. Unavailable references and withdrawn context retain their existing explanations.

### Queued job fairness (2026-10-01)

- Jobs at their attempt limit leave later eligible queued work available to run. The existing limits and saved job records remain intact.

### Saved Activity outcomes (2026-10-01)

- Saved Activity shows “Could not complete” for known failed preparation, saving or restoration. Unconfirmed completion and genuine pending decisions retain their distinct labels and exact review destinations.

### Context preview ownership (2026-10-01)

- Inspect explains when deleting a saved direction also deletes its owned preview. Records without an available reference omit preview-retention guidance.

### Project instruction saves (2026-10-01)

- Keep and Avoid shortcuts append to the latest saved brief, preserving earlier instructions through retries and reopening. Late save replies stay with their submitted preview and preserve newer drafts and list choices.

### Compare Options focus (2026-10-01)

- Compare Options waits for its Proposed control to be ready and respects a newer focus choice while previews finish. Dismissing the options keeps the existing return to Compare Options.

### Instruction save confirmation (2026-10-01)

- An unconfirmed project-instruction save asks for a refresh and brief review. Its feedback no longer claims that nothing changed when the save may have completed.

### Completed series and look reports (2026-10-01)

- Newly generated completed series and look reports avoid saying that saved outputs were discarded. Counts and download requests keep their existing meaning, and earlier stored reports remain available with their original text.

### Interrupted look project review (2026-10-01)

- Safely interrupted look runs offer Review Project when their project is available. The action opens the exact project for inspection; saved targets and existing run decisions retain their meaning.

### Provider recovery scope (2026-10-01)

- A provider run's late recovery capture or failure feedback stays tied to its original document and draft. Clearing the run, changing documents or editing a stopped goal retires that feedback; current local final-review recovery remains available.

### Series and look cancellation reports (2026-10-01)

- Cancelled creative series and look rollouts can record their existing checked target ledger. Their cancellation reports avoid claiming that confirmed Library versions were discarded; uncertain or unavailable records keep their existing evidence limits.

### Activity pending decisions (2026-10-01)

- Activity says Needs a decision when a retained Ask draft is waiting for a comparison or Guide revision choice. Open Review returns to the existing exact decision; partial Keep and stopped draft feedback retain their meaning.

### Context waiting feedback (2026-10-01)

- Open Context forms show Working… during shared context activity, including Forget. Their captions no longer imply that unsaved form text is being saved by another action.

### Brief editor close acknowledgement (2026-10-01)

- Close Brief Editor waits for its current valid draft's save acknowledgement. A failed save or newer typing keeps the editor open, and a failed Clear preserves edited words for the next save attempt. Unchanged loaded briefs retain their Close escape.

### Retained Ask correction words (2026-10-01)

- Ask keeps unsent words tied to the view where they began. When the exact current draft is displayed, Use on Current Draft can attach those words to it; sending remains a separate action. An empty composer stays free of stale-word guidance.

### Paused series project review (2026-10-01)

- Safely paused creative series and look rollouts offer Review Project when their project is available. The action opens that exact project; Resume and series-review decisions keep their existing eligibility.

### Checkpoint write admission (2026-10-01)

- Clearing or leaving an Agent Run retires a checkpoint still being prepared before it can request another storage write. Existing saved checkpoints remain available; a storage transaction already started keeps its existing settlement behavior.

### Sharing review refusal guidance (2026-10-01)

- A sharing review whose approval is refused explains that it can no longer be approved and offers Cancel. Provider availability, retained allowance and explicit sharing decisions keep their existing behavior.

### Proposal preview approval guidance (2026-10-01)

- Provider proposal previews name the Approve action in the proposal review. The preview remains uncommitted until that explicit decision; the caption keeps its image dimensions.

### Duplicate instruction guidance (2026-10-01)

- Reopening a project instruction already in the selected brief list explains why Save is disabled. The existing explanation is also associated with Save; instruction storage and review controls keep their existing behavior.

### Checkpointed target progress (2026-10-01)

- Jobs and Current Run show confirmed target progress for creative series and project look rollouts. Existing processed/skipped counts and running target feedback use the durable summary; records without one retain step progress.

### Current Park save (2026-10-01)

- Park Run & Close requires confirmation of the current checkpoint save before closing. A refused, failed or mismatched save keeps the workspace open; the prior checkpoint and undoable edits remain available.

### First sharing limits (2026-10-01)

- The first Ask model-sharing review shows the initial revision, active-work and expiry limits. Later reviews retain the existing agreement's remaining allowance and original expiry; sharing approval and provider controls are unchanged.

### Unclaimed job recovery copy (2026-10-01)

- Saved-job recovery asks for project review without claiming work was attempted. An interrupted series can be retained before a worker claims it; evidence-specific Resume and uncertainty guidance remains available.

### Pause during explicit review (2026-10-01)

- Pause stays disabled while a Plan or Proposal review awaits a decision, keeping the review guidance visible. A Pause already requested remains queued; review decisions, navigation and Stop remain available.

### Context consumption during inspection (2026-10-01)

- Context keeps “Used for This Draft” on records with exact consumption evidence while a local reference image is being inspected. Context actions remain disabled until inspection settles; stale or mismatched evidence still withholds the label.

### Pending Instant auditions (2026-10-01)

- Releasing an Instant comparison or choosing another view retires its pending History preview. A delayed preview cannot bring back the older image; already displayed History previews keep their existing behavior.

### Ask refusal events (2026-10-01)

- Repeated explicit Ask actions that receive the same local refusal create a fresh status update. The existing message, runtime-refusal priority and prompt focus remain; the shared announcement area stays mounted.

### Stopped draft activity (2026-10-01)

- Activity describes an unkept Ask draft as “Work stopped” after Stop settles. The draft stays available for explicit continuation; pending work, unconfirmed outcomes and confirmed kept edits retain their existing descriptions.

### Jobs active target status (2026-10-01)

- Saved batches show “Working on target” while their displayed status is Running. A failed batch can retain its target metadata for review without claiming work is continuing; progress, artifacts and elapsed information remain available.

### Repair settlement ownership (2026-10-01)

- Clear and newer preparation keep their feedback when an older Undo & Try Again request finishes waiting. Retired repair settlement leaves the current workspace intact; current repair outcomes and checked Undo retain their existing behavior.

### Activity review focus (2026-10-01)

- Open Review can retain keyboard focus when its unchanged Activity card moves between sections. The handoff respects another focused control, hidden navigation, window focus and unavailable review actions. Existing sections, review targets and Stop controls remain.

### Jobs resume evidence (2026-10-01)

- Saved project batches offer Resume only with confirmed safe checkpoint evidence. Retained legacy batches without that evidence stay readable and explain how to review the project for a new batch, without claiming work was attempted. Current batches with safe checkpoints retain Resume.

### Session context recovery (2026-10-01)

- Context keeps one explicit Start Fresh choice across project changes, missing briefs and unavailable inventory. Include and Start Fresh share admission through confirmation, so a pending inclusion cannot be cleared midway. Refused clearing keeps its guidance; confirmed clearing leaves saved records and kept edits intact.

### Reviewed preparation retirement (2026-10-01)

- Accepted Prepare and reviewed Make It retire the older Mark they supersede before its delayed Library work can reopen region review. Refused preparation preserves Mark. Delayed creative fallbacks retain their originating record, so they cannot cancel a later Mark; automatic captures keep their existing behavior.

### Jobs explicit acknowledgements (2026-10-01)

- Resume confirms “Resume saved.” while current job status stays with the live row. Repeated explicit acknowledgements refresh the existing feedback slot and its display window; an earlier timeout cannot clear newer feedback. The same polite announcement area and existing focus destinations remain.

### Jobs recovery focus ownership (2026-10-01)

- An older Refresh Jobs completion cannot override a newer exact review or Resume/Review handoff. Its queued focus update checks the current visit, feedback and focus before proceeding, preserving typing, another control and nested dialog focus. Current ordinary recovery keeps its existing destination.

### Pre-run region retirement (2026-10-01)

- Clear, a committed document switch and closing Agent Run retire delayed Mark preparation before it can reopen an obsolete region review. Repeated busy clicks retain the accepted preparation; its pending state ends when its own work settles. Current Mark and already-issued Library saves retain their existing behavior.

### Exact job refresh recovery (2026-10-01)

- Jobs keeps one Refresh Jobs action and a persistent explanation when the requested saved job cannot be verified, including while Retry is pending. Recovery clears with the request's resolution or an actual dialog close. Exact-request Retry uses its existing guarded focus handoff, so its completion cannot also queue a generic heading focus update.

### Execution region retirement (2026-10-01)

- Stop, document replacement and closing Agent Run retire a pending proposal-time region handoff before it can reopen review or restore paused state. Current reviewed and task pauses retain their existing outcomes, along with local review of earlier confirmed edits and already-issued Library saves.

### Jobs refresh admission (2026-10-01)

- A Jobs read superseded by another refresh or a local job change cannot verify a requested job as missing. Refresh preserves the store's existing admission result; unverified requests remain available for recovery, while visible exact jobs retain their current focus rules.

### Exact job request verification (2026-10-01)

- Jobs keeps opening and Retry verification with the exact request and refresh attempt that produced it. A new request cannot inherit an earlier request's missing or unverified outcome. Already-visible exact jobs and protected focus retain their existing navigation rules.

### Region preparation retirement (2026-10-01)

- Clear, Stop, document replacement and closing Agent Run retire an older shared run's pending region-view handoff. Its late preparation no longer reopens the old review, adds stale opening or failure feedback, or restores paused state. Current reviews and already-issued Library saves keep their existing behavior.

### Retired context recovery (2026-10-01)

- Context keeps an explicit Start Fresh choice after the current Ask owner withdraws its saved inclusion, including when the project inventory is unavailable. The checked reset leaves saved records and kept edits intact. Busy or refused resets retain the guidance; accepted clearing or current inclusion settles it.

### Browser grant admission cleanup (2026-10-01)

- Failed or interrupted browser-provider setup releases the permission it just created, including setup that settles after Clear. Valid execution and paused continuation retain their current binding; cleanup preserves unrelated provider bindings.

### Cancellation feedback visibility (2026-10-01)

- Jobs shows the current cancellation acknowledgement alongside pin, control or download feedback. Earlier row feedback and later CSV preparation results can no longer hide that acknowledgement or its settled outcome.

### Run admission recovery ownership (2026-10-01)

- Recovery explains when a shared run's preparation prevents opening a checkpoint. A newer accepted run retires older checkpoint reads, goal restoration and focus work through preparation and settlement, including task-mode shared-run entry. Later explicit recovery remains available after preparation settles.

### Start Fresh refusal clarity (2026-10-01)

- Context explains when Start Fresh must wait for an edit to be kept, when the last edit's outcome needs review, or when the assignment superseded its reply. An unconfirmed reset has a neutral retry message. Successful clearing and ordinary saved-context feedback retain their existing behavior.

### Recovery gesture ownership (2026-10-01)

- A newer recovery choice retires an older queued checkpoint and its pending read, goal restoration and focus work, even if the newer choice cannot be verified. Dismissed Jobs visits cannot navigate or close a later visit. Current checkpoint read failures explain how to retry; superseded failures stay quiet. Successful recovery remains available after Jobs closes and Agent Run loads.

### Retained series review availability (2026-10-01)

- Activity disables an earlier live series' Open Review while the current series is busy and shows the existing current-step explanation. The action becomes available after settlement; current and saved reviews, Stop, and Return keep their existing rules.

### Cancellation notice ownership (2026-10-01)

- Jobs keeps transient cancellation feedback tied to the latest confirmed request, including retries for the same job. Older results leave that notice alone while durable cancellation outcomes and health updates continue. Closing Jobs clears its transient confirmation and notice.

### Saved direction currentness (2026-10-01)

- A retained Save Direction form disables Save when its captured work is no longer current, with the existing changed-work explanation. Its name, preview, temperature choice, and Cancel remain available; busy and storage failures keep their existing feedback.

### Acknowledged Start Fresh (2026-10-01)

- Start Fresh asks Ask to acknowledge clearing included saved context, so a later request can continue without it. Refused clearing retains the inclusion; superseded completions cannot replace a newer state. Context refreshes leave the reset able to settle and apply ticket verdicts only to the inclusion they actually checked. Saved records and kept edits remain intact.

### Saved review destination (2026-10-01)

- If a selected saved series review becomes unavailable during an Activity refresh, it shows unavailable review feedback and an Activity return action. The selected view stays in saved review, with current series work controls kept at their own destination.

### Provider key status (2026-10-01)

- Provider keys shows checking and unavailable status instead of reporting an unresolved read as an empty store. It qualifies previously stored rows during refresh or read failure, while run eligibility keeps its existing key validation. Ask also shows checking after confirmed Save or Forget; a subsequent read failure no longer claims that nothing changed.

### Provider acknowledgement ownership (2026-10-01)

- A delayed successful Forget cannot clear a newer provider acknowledgement after changing the source or acknowledging it again. Deleting another provider's key keeps the current acknowledgement. Confirmed deletion still refreshes stored-key availability, and failed deletion keeps its existing failure feedback.

### Review controls and Activity context (2026-10-01)

- Series target selection and Inspect are disabled while live review is busy, matching the controller's existing refusal. Stop and review navigation keep their current availability. Activity's Open Review and Stop actions include the card's visible title in their accessible names.

### Series Stop availability (2026-10-01)

- A fresh review and Keep of retained series drafts has a working Stop control after preparation was stopped. Stop during that new review or its publication setup remains effective, and saved results stay intact.

### Ask decision and saved-direction clarity (2026-10-01)

- Activity says Needs a decision when an initial Ask assignment is waiting for permission or a context decision. Saved-direction actions include the direction name for assistive technology, and Delete includes its existing explanation of what happens to the preview.

### Instant setup ownership (2026-10-01)

- Changing the goal or source, or closing Agent Run, retires delayed Instant setup. Old setup cannot arm a run or replace a newer comparison checkpoint, and completed Library restore versions remain saved. An older preview finishing also leaves a newer setup's busy state intact.

### Run tracking and cancellation (2026-09-30)

- OpenAI reviewed runs name the dispatched OpenAI model in new live and saved receipts. Cancel stays available while Jobs reads target results for CSV download. Current Batch Treatment retains the existing explanation when cancellation arrives after the batch has settled.

### Provider keys and preview accessibility (2026-09-30)

- The Provider keys disclosure includes its visible storage status in its accessible name. Preview and Compare Options include their existing disposable-preview explanation as an accessible description where that explanation applies.

### Plan approval and catch-up context (2026-09-30)

- Approve Plan includes its existing permission explanation as an accessible description. Catch-up totals describe completed document changes, including proven repair Undo.

### Review instruction clarity (2026-09-30)

- Each before/after comparison describes its own edit, including older milestone cards. The strength control explains that releasing updates the pending plan and that Approve Plan is still required.

### Run ending provider clarity (2026-09-30)

- Completed, budget and no-safe-action messages name the browser provider recorded for the reviewed run, including OpenAI. The completion message keeps its reference to the last verified view of the document.

### Onion-skin slider clarity (2026-09-30)

- The Onion-skin slider's accessible name matches its visible After opacity label.

### Feedback field accessibility (2026-09-30)

- The feedback field includes its existing recipient, sharing, turn cost and approval explanation as an accessible description.

### Feedback recipient clarity (2026-09-30)

- Agent Run's feedback and consent explanations name the run's actual recipient, including OpenAI. The feedback status says it is ready to continue, keeping delivery and turn spending distinct from preparation.

### Wipe comparison accessibility (2026-09-30)

- The Wipe comparison slider declares horizontal orientation, matching the direction in which the image boundary moves.

### Retained provider source label (2026-09-30)

- The locked source chooser keeps the admitted hosted or companion label while Agent Run prepares a final review after provider failure. Once review settles, a fresh draft shows the currently available source.

### Automatic source clarity (2026-09-30)

- Agent Run's automatic-choice note names the source shown in its summary, keeping the explanation aligned with the retained source as availability changes.

### Unreadable policy accessibility (2026-09-30)

- The Agent Operation Policy button includes its existing unreadable policy warning in the accessible name, keeping the label for screen readers aligned with the visible review state.

### Opacity application feedback (2026-09-30)

- A rejected opacity application now explains that its result could not be confirmed, asks you to check the layer and History, and names the explicit comparison recovery path. Any completed edit and its Undo remain available.

### Repair decision accessibility (2026-09-30)

- Both repair choices now include the existing explanation of Undo, edit limits, and further review for screen readers.

### Opacity comparison recovery (2026-09-30)

- Agent Run explains when the selected opacity already matches the layer or a comparison is no longer available. Recovery names the existing Discard Candidate Sheet and Generate Candidates actions. An unconfirmed result asks you to check the layer and History before trying again.

### Project handoff target clarity (2026-09-30)

- The project picker stays on the chosen project while Agent Run saves a recipe and opens Automate Project. It unlocks after success or failure so a later choice starts a fresh handoff.

### Saved selection name readability (2026-09-30)

- Long saved-selection names wrap within Agent Run's slot readout while retaining the full current name, selection summary, and policy guidance.

### Continuation remainder readability (2026-09-30)

- Long words in remaining requests and their reasons wrap within the continuation card and the next run's continuation details, preserving their full admitted text.

### Checkpoint confirmation consequences (2026-09-30)

- Both checkpoint rewind confirmation actions expose the existing explanation of native Undo, removed and retained changes, revision return, and retained Redo as their accessible description.

### Small measurement gaps (2026-09-30)

- Repair offers and summaries of reverted attempts show exact signed gaps in percentage points, keeping tiny nonzero misses visible and consistent with the combined measurement total.

### Repair measurement clarity (2026-09-30)

- Repair offers explain the total gap across measurements in percentage points, retaining small positive gaps and exact raw measurement totals.

### Checkpoint cancellation context (2026-09-30)

- Checkpoint confirmation Cancel controls include their checkpoint in the accessible name, making simultaneous confirmations easier to distinguish while keeping the visible label compact.

### Rollback confirmation context (2026-09-30)

- Both whole-run Undo confirmation actions expose the existing explanation of affected changes, revision return, and retained Redo as their accessible description.

### Strength Escape focus (2026-09-30)

- Cancelling the focused strength slider with Escape returns to the original available review heading while respecting a newer focus choice or a changed review.

### Capability dismissal focus (2026-09-30)

- Closing the capability browser without selecting an item respects a newer focus choice and uses the shared dialog's normal origin and canvas recovery.

### Plan preview consent readability (2026-09-30)

- The plan's preview-consent explanation uses stronger supporting text so its local-use and provider-sharing detail stays legible on hover.

### Shortcuts focus return (2026-09-30)

- Closing Agent Run's shortcuts sheet preserves a newer focus choice and uses the shared dialog's normal return and fallback behavior.

### Catch-up run ownership (2026-09-30)

- Reading one Agent Run's catch-up no longer hides a new run's early updates. Read state follows the retained journal while receipt controls and other evidence disclosures keep their state.

### Keyboard help discovery (2026-09-30)

- Agent Run keeps its Keyboard Shortcuts button available while the help sheet is closed. The sheet still loads when opened.

### Decision detail readability (2026-09-30)

- Step explanation attribution uses stronger contrast on hover. Long parts of a goal left out of a plan wrap within the review column while retaining their complete text.

### Export terminal feedback (2026-09-30)

- Agent-requested exports retain an uncertainty message when the browser handoff cannot be confirmed. Rejecting after encoding no longer claims that nothing was prepared. Replacement requests return to fresh encoding review, and older encoding or download results leave the new review intact.

### Run source summary name (2026-09-30)

- The Run source chooser includes the visible source in its accessible name.

### Canvas preview action name (2026-09-30)

- Canvas preview controls begin their accessible name with the current visible action and keep the proposal, history, or group context.

### Working status announcements (2026-09-30)

- Agent Run announces fresh work as a polite status when an earlier step failed, matching its visible Working state.

### Procedure reuse feedback (2026-09-30)

- Reuse This Run keeps its status with your latest action when clipboard or local saving finishes later, while completed skills remain available to review.

### Recent goal handoff (2026-09-30)

- Choosing a recent goal closes Starters & Recent Goals and returns focus to the editable goal, matching starter selection.

### Plan pace accessibility (2026-09-30)

- The Review plan pace option begins its accessible name with the exact words visible on the button.

### Capability action context (2026-09-30)

- Capability examples and local handoffs include their card title in the accessible action name, with the visible buttons kept compact.

### Milestone action context (2026-09-30)

- Each milestone Keep and Undo action includes its edit's turn and title in its accessible name, while the visible buttons stay compact.

### Milestone confirmation focus (2026-09-30)

- Keyboard entry into milestone batch Undo review lands on Cancel. Cancelling returns to its Undo reveal button, while a newer focus choice stays in place.

### Export declaration guidance (2026-09-30)

- Output Assembly explains filename prefixes and placeholders beside the pattern field and gives accurate guidance when it cannot prepare a review.

### Encoding verdict focus (2026-09-30)

- A delayed uncertain or stale encoding result preserves focus on a newer control you selected while encoding was pending, and recovers dropped focus at its status message.

### Local copy source choice (2026-09-30)

- Output Assembly keeps the current document visible but unavailable as its own copy source. Preparation rechecks the open source and current target before capturing a preview.

### Provider key accessibility (2026-09-30)

- Save and Forget identify the provider's API key in their accessible names across Agent Run and creative planning.

### Run History accessibility (2026-09-30)

- Run History's accessible name includes its visible reminder that receipts are stored on this device only.

### Stored Goal handoff ownership (2026-09-30)

- Use as New Goal stays unavailable while its handoff finishes, including after closing and reopening Run History.

### Stored Goal handoff (2026-09-30)

- Use as New Goal shows which handoff is pending and prevents another submission while it finishes in the open History panel. Browsing or refreshing History keeps that pending lock until settlement.

### Stored Run review handoff (2026-09-30)

- Changing Compare choices or navigating History retires a loading comparison until you request it again. Choosing another viewer or deletion confirmation retires the older viewer request.

### Stored Run Compare selection (2026-09-30)

- Compare counts and checked choices follow confirmed deletion and refreshed History, keeping surviving choices available for a replacement pair.

### Stored Replay navigation (2026-09-30)

- Leaving or refreshing a stored run while Replay loads retires that request, so returning to the run keeps the detail open until you choose Replay again.

### Receipt remainder readability (2026-09-30)

- Long filenames and identifiers in unfinished goal text wrap within live and stored receipts so the full text stays readable.

### Stored receipt Copy status (2026-09-30)

- Browsing another stored run while Copy is pending identifies that another receipt is being copied and keeps Copy unavailable until it finishes.

### Agent Run receipt feedback (2026-09-29)

- A delayed receipt Copy result preserves feedback from a newer Download action and stays quiet after its receipt or run is replaced.

### Agent Run output review (2026-09-29)

- Output review columns follow the available Agent pane width, and full filenames and document names wrap within their cards.

### Agent Run candidate selection (2026-09-29)

- Opacity candidate selection stays on the exact choice being applied until the local operation finishes.

### Agent Run reversal focus (2026-09-29)

- Whole-run Undo and checkpoint Rewind keep keyboard focus local: opening confirmation focuses Cancel, and canceling returns to the control that opened it.
- A delayed Undo or Rewind result preserves focus on a newer control you selected while it was running.

### Agent Run result saving (2026-09-29)

- Keeping a result shows a quiet saving state while its optional local planning example is recorded, with repeated decisions held until saving finishes.

### Agent Run preparation focus (2026-09-29)

- A cancelled preview keeps keyboard focus on the control you selected while preparation was pending.

### Cancelled Agent Run preview recovery (2026-09-29)

- Changing the document or editing the goal during preview preparation now clears the preparation state and leaves a fresh preview available.

### Reliable Agent Run preview recapture (2026-09-29)

- Changing the run source during preview preparation keeps the current recapture guidance when the earlier capture finishes.

### Continued Agent Run focus (2026-09-29)

- Continue in a New Run now returns keyboard focus to the retained editable goal.

### Clearer Agent Run plan and continuation states (2026-09-29)

- A rejected continuation source change clears its prior segment context before the next run.
- Mixed read-and-edit plan reviews label their list as Plan Steps.

### Fresh Agent Run goals (2026-09-29)

- Editing a refused on-device goal or starting over clears the earlier planner guidance while retaining stored History records and undoable edits.

### Complete local mixed requests (2026-09-29)

- Agent Run now refuses plus-joined complete local edits before a reviewed plan can omit one requested command.

### Contained Agent Run History comparisons (2026-09-29)

- Long saved goals wrap within History Compare rows on narrow screens.

### Responsive Agent Run History (2026-09-29)

- Agent Run History keeps its privacy explanation readable alongside Compare and Refresh on narrow screens.

### Clear local-planner refusals (2026-09-29)

- Agent Run now explains when the on-device planner finds no safe next action instead of showing an internal status code.
- Other on-device planner refusals now have a compact status and retain their full explanation in stored run History.

### Agent Run focus restoration (2026-09-29)

- Closing the narrow Agent Run sheet restores its original opener only while focus has not moved to a newer control or dialog.

### Plan preview consent alignment (2026-09-29)

- Align the preview-consent checkbox with the first line of its explanation.

### Repeated local effects (2026-09-29)

- Agent Run now refuses an explicitly repeated parameterless effect command instead of applying only the first effect and reporting completion.

### Repeated local adjustments (2026-09-29)

- Agent Run now refuses a request that repeats a complete adjustment command instead of applying only its first value and reporting the run complete.
- Agent Run also refuses repeated values for one numeric setting within an unsegmented request, including equal values, before a plan can apply only the first value.

### Distinct adjustment reviews (2026-09-29)

- Deferred Agent Run reviews name the approved adjustment, so Brightness Contrast and Sharpen decisions remain distinguishable before you keep or undo them.

### Readable adjustment reviews (2026-09-29)

- Sharpen adjustment reviews label the standard-deviation setting as **Radius**, matching the editor control.

### Complete supported Agent goals (2026-09-29)

- The on-device planner carries distinct supported edits in a compound request into one reviewed plan, instead of finishing after the strongest keyword match. Each edit retains its exact arguments and approval checks.
- Unsupported clauses remain visible in a partial plan or cause a refusal. Ambiguous parameter continuations refuse before any edit is proposed.

### Agent Run continuation clarity (2026-09-29)

- Finished runs that can safely continue show Continue in a New Run as the single primary action. The retained goal stays editable, and the next segment still needs a new exact preview and consent.
- When a recovery preview reaches its visual-check limit, focus moves from the removed recovery action to Continue in a New Run.
- Continuation summaries use singular count labels such as “1 execution” and “1 review checkpoint”.
- Recovery-checkpoint status now distinguishes a save attempt from applied document edits.

### Failed Agent plan steps (2026-09-28)

- When an approved plan step is refused before it changes the document, Agent Run keeps that step reviewable. A later provider completion cannot use an earlier edit as proof that the plan finished.
- Feedback on a final planned proposal keeps that step pending. A newly available review shows Waiting for you, while the earlier failed attempt remains in the receipt timeline.

### Exact Agent layer review guidance (2026-09-28)

- On-device visibility reviews distinguish a missing numeric prediction from the exact layer-value check performed when the edit is applied. The confidence band and approval requirements stay unchanged.

### Relevant Agent strength controls (2026-09-28)

- Agent reviews offer a strength control only when the entire edit has a meaningful adjustable amount. Visibility, blend-mode and parameterless edits keep their exact preview without a misleading document-change notice.
- Compare Options appears only when at least two exact options are available. Provider proposals retain their exact Preview, and valid numeric comparisons remain available.

### Ordinary Agent layer visibility requests (2026-09-28)

- The on-device planner understands exact requests such as “Make the active layer hidden” and “Turn the active layer on,” using the existing preview, consent and approval flow.
- Compound requests preserve their supported steps or refuse when they cannot form a complete reviewed plan. Opposing hide/show directions refuse.
- Proposal details, comparison captions and retained values display **Visibility: Visible** or **Visibility: Hidden**.

### Agent Stop and Start Over (2026-09-28)

- Stop immediately revokes the current browser-provider consent grant from every Stop control, while preserving fresh preparation and consent for another run.
- Start Over returns keyboard focus to the preserved, editable request and scrolls it into view. A newer focused control or open dialog keeps focus.
- Positive on-device guidance and its preview wait for an open document, keeping missing-document guidance and its action in view.

### Agent review guidance and read outcomes (2026-09-28)

- Review navigation names the visible Decide section and Start Over action, with a clear distinction between approving the proposal and changing the request.
- Image-inspection errors stay read failures. Stop and changed-document readings keep their own outcomes instead of being reported as partial or uncertain edits.

### Agent queued Stop and review status (2026-09-28)

- Stop cancels layer creation that is waiting for the editing lock immediately, with no change to the document or undo history. An edit already committed still reports its result.
- Watch says when a plan or exact proposal is ready for review, then reports local checks after approval. These status updates add no extra run-history entries.

### Agent observations and decision clarity (2026-09-28)

- Tiny selections retain their bounds in agent observations without a misleading zero coverage estimate.
- Decide appears when a review, result, receipt or recovery action is available. When its last item disappears while it owns keyboard focus, focus returns to Watch.

### Agent Stop and intake clarity (2026-09-28)

- Stop prevents a browser-provider request from being attempted after cancellation during the local key lookup, without spending the unused turn allowance.
- Ordinary runs charge a turn when the planner or provider call starts, so Stop during checkpoint preparation leaves the unused turn available.
- Agent Run places a missing prerequisite and its next step beside Make It.
- Starters & Recent Goals stays collapsed on first use and opens when requested.

### History and focus repairs (2026-09-27)

- Stored Run History no longer crashes on missing, null, or numeric tool names, and unknown result codes receive neutral summaries.
- Returning from a background job preserves focus on the Jobs launcher or an active dialog instead of moving it to the project title.
- Ask focuses its composer when a delayed session finishes loading, while yielding if you have already moved focus or interacted elsewhere.
- Rapid keyboard selection in the narrow Inspector returns focus to the blend control and clears the temporary preview when the menu closes.

### UX15 qualification repairs (2026-09-26)

The seventeen UX15 passes below passed the complete landing gate on
2026-09-27. Their testing-deferral notes describe the original commit state.

- Project Hub search keeps Enter and Escape within an active input-method composition.
- Procedure review waits for its heading to mount before completing the keyboard focus handoff.
- History returns focus to a surviving snapshot control after a rename target disappears, while respecting a newer user interaction.
- Batch Treatment keeps focus in a goal the user has started typing instead of moving it to the heading after opening.
- Project notes Retry uses the configured field border, and Inspector adjustment explanations use readable contrast on raised panels.
- PSD packaging shares the existing compression encoder, reducing the offline installation size while retaining the original decoder and its integrity checks.

### UX15 continued — deliberate targets and review focus (2026-09-26)

This pass is committed with testing deferred at the owner's request.

- Channels visibility and selection controls have larger touch targets while keeping their separate actions.
- The Before/After divider responds only to its active primary pointer and ignores unrelated releases.
- Delete and Merge Down confirmations close when their reviewed document or layer targets change, and recheck the target before acting.
- Withdrawn rollback and checkpoint confirmations move keyboard focus to the refusal reason when they owned focus.
- Closing Cull during a rating or flag save waits for the result and retains recovery after failure. Close Now remains available while waiting and explains that the save continues.
- Successful procedure imports hand keyboard focus to the V2/V3 review heading when their removed intake control owned focus and no newer interaction superseded it.

### UX15 continued — current readings and distinct saved versions (2026-09-26)

This pass is committed with testing deferred at the owner's request.

- Scopes clears its previous chart and refreshes when document tabs change, including tabs with equal revision numbers.
- Jobs Pixel checks discards obsolete reads and keeps results tied to the current open job version.
- Procedure role choices show the layer path and candidate number, with a wrapped selected identity below the picker.
- Layer Style number fields retain incomplete typing until blur or Enter; Escape cancels the draft.
- Saved versions show their position, stored title when available, and local save time through seconds. Restore confirmation keeps the identity selected from the list.
- Clicking outside the image leaves Pixel provenance inspection armed for another click.

### UX15 continued — keyboard navigation and project-card imports (2026-09-26)

This pass is committed with testing deferred at the owner's request.

- Send Reviewed Request and Cancel have larger minimum targets in the final sharing review.
- Replay keeps keyboard focus on the filmstrip step selected by arrow, Home, End and Page navigation.
- Layers under pointer scrolls within available viewport height, and scrolling the menu does not reach canvas zoom.
- Save Layer Styles stays tied to its opening document and layer. Save is disabled if that layer loses its styles.
- Vector anchors use one Tab stop with Up, Down, Home and End navigation, making Nudge controls easier to reach on long paths.
- Dropping files on a project card shows Preparing and Stop immediately. Same-card imports cannot overlap, and obsolete requests cannot replace a newer import's progress or Stop control.

### UX15 continued — recoverable history and controlled imports (2026-09-26)

This pass is committed with testing deferred at the owner's request.

- Stored Run History offers its existing confirmed Clear All action when all stored records are unreadable.
- Clear history filters remains available after clearing commands, even when the baseline row still matches the filter.
- Enter applies and Escape cancels a crop from its geometry fields. Enter leaves unfinished numeric input available for correction.
- Delayed color Pick/Paste results yield to newer target selections, HEX edits, color changes and requests.
- Project imports show preparation and Stop before folder scanning finishes, prevent overlapping requests, and discard obsolete results. During file ingestion, Stop waits for the current file to finish.
- Fallback file selections stay with the project that opened the chooser; canceling it leaves import idle. Folder-limit notices describe the scan without claiming files have already been added.

### UX15 continued — reliable framing and pending actions (2026-09-26)

This pass is committed with testing deferred at the owner's request.

- Fit Layer in menus and Layers uses rotated or perspective bounds, matching Navigator.
- Image paste respects events already handled by another surface and existing editable or automation targets.
- Current Batch Treatment labels cached status and progress as last known values when Jobs cannot refresh.
- Navigator ignores secondary pointer starts and keeps dragging tied to the pointer that began the gesture.
- A pending skill save cannot replace newer selections or edits. Refreshing unchanged saved content preserves parameter drafts.
- Add Current becomes busy before checking snapshot capacity, preventing duplicate requests. Obsolete assessments are discarded, and flattened confirmation stays tied to its project and document.

### UX15 continued — truthful outcomes and deliberate input (2026-09-26)

This pass is committed with testing deferred at the owner's request.

- Closing Keyboard Shortcuts or About opened from Help uses the shared menu focus-restoration path.
- Right-clicks and secondary pointers no longer start color-spectrum drags.
- New Project keeps its dialog open during creation, with dismissal restored after a failure so the entered name can be retried or cancelled.
- Notification History leaves Escape to another focused surface or a dialog opened by a recovery action.
- Imported procedure roles with names such as constructor begin unselected instead of reading an inherited object property.
- Run History's Use as New Goal reports whether text was drafted, added to the brief inbox, refused, or could not be confirmed.
- Save Look explains when LUT-only stacks or groups cannot be saved, and reports actual saved and excluded effect counts for mixed stacks. Switching its document or layer closes the old dialog.

### UX15 continued — keyboard continuity and current previews (2026-09-26)

This pass is committed with testing deferred at the owner's request.

- Clearing Keyboard Shortcuts search returns focus to its search field.
- Navigator refreshes its thumbnail when document tabs change, even when their dimensions and revision numbers match.
- A failed Remove Document operation keeps the confirmation and exact target available for retry. Dismissing it clears that attempt's error.
- Add Text Layer gives Bold and Italic larger targets on touch devices.
- An older Agent Run History read cannot overwrite a newer Refresh result.
- Starters & Recent Goals reloads local History on reopening while preserving first-run opening and the current goal draft.
- Canceled or off-target canvas-pin presses do not activate the pin or suppress a later deliberate tap or keyboard action. First-tap preview behavior remains.
- Removing a saved palette color from its focused button moves focus to a surviving removal control or Undo when the palette is empty.

### UX15 continued — current choices and recoverable downloads (2026-09-26)

This pass is committed with testing deferred at the owner's request.

- Continue editing marks the current document in the Hub visually and for assistive technology.
- Project archives report a browser download request. Partial archives remain available in the dialog with Download Again or Retry Download until dismissed.
- Stored-run comparison checkboxes have distinct accessible names, including list position, outcome and a short goal preview.
- Photo Action Reset has a larger touch target, and its explanation wraps on narrow screens.
- Delayed custom brush-tip decoding cannot replace a newer choice or restore a deleted tip. Imported tips still save to the library without overriding a newer selection.
- Deleting an effect with keyboard focus moves focus to a surviving effect, or Add when the stack is empty.
- Browse Finished Outcomes reloads local History each time it opens and ignores obsolete reads.
- Performance HUD measurements stay with their document and renderer. Pending work and obsolete copy feedback are discarded when that context changes or the HUD closes.

### UX15 continued — reliable destinations and settled edits (2026-09-26)

This pass is committed with testing deferred at the owner's request.

- Continue editing keeps the Hub open when the requested document tab cannot be activated. Older clicks cannot close a reopened Hub.
- Position X/Y and text Size preserve incomplete typing, commit on blur or Enter, and cancel on Escape. Changing the document or layer discards that field's unfinished draft.
- Failed folder-drop scans show a retry message before import begins.
- The Editor Handoff fallback stacks its summary and wraps its actions on narrow screens.
- Follow This Edit shows a History refusal without suggesting another edit, while keeping distinct recovery messages visible.
- Load for Review ignores an older skill result after its selected version or parameters change.
- Dragging an annotation pin no longer opens its text editor through the click that follows the drag.

### UX15 continued — precise editing and direct navigation (2026-09-26)

This pass is committed with testing deferred at the owner's request.

- Perspective layers show their actual document-space bounds in the status readout.
- New Guide displays refusal messages inside its dialog and clears them when its inputs change.
- An older rename failure cannot replace a newer project title draft. Escape cancels the title edit without submitting it on blur.
- Vector angle, stroke width and dash fields retain incomplete typing until blur or Enter; Escape cancels. Fractional values remain visible, and width/dash commits honor the displayed 0–512 bounds.
- Custom gradient opacity keeps typed drafts until commit. The first Escape cancels an active draft before closing the gradient editor.
- Typing or pasting a newer procedure JSON draft invalidates an earlier pending import.
- Review inbox job buttons open the exact named job through the existing Jobs review path.
- On-canvas text supports pointer drag selection using the same caret mapping as clicks and keyboard navigation.

### UX15 continued — saved choices and recovery controls (2026-09-26)

This pass is committed with testing deferred at the owner's request.

- Saved Selection disables new-name saves at capacity while still allowing replacement. Editing the name clears obsolete submission feedback.
- Browser-download status says Download requested and asks users to check that the file arrived.
- Shift-clicking a layer mask toggles its enablement while preserving the selected layer and pixel or mask editing target.
- Color Range keeps its settings after sampling fails and shows the error inside the dialog for retry or Cancel.
- Delete From Cloud keeps the exact confirmation open through a failed request, with inline feedback and duplicate-submit prevention. Cancel clears that attempt's error before reopening.
- Editing a written Ask intention or changing its scope clears feedback from an earlier refusal. Activity distinguishes incomplete or unreadable saved records from a confirmed empty list.
- Closing the Editor Handoff fallback prevents a delayed clipboard result from reopening it or showing obsolete feedback.

### UX15 continued — editable values and accurate feedback (2026-09-26)

This pass is committed with testing deferred at the owner's request.

- Gradient Map stop position and opacity keep typed drafts until blur or Enter; Escape cancels them. Switching the owning document, layer or effect clears the previous editor's draft.
- Invalid HEX text stays available for correction after blur, and Enter keeps focus on the error. Escape in the zoom field cancels that field edit without canceling canvas placement.
- Document dimension inputs expose Width in pixels and Height in pixels to assistive technology. Preferences color pickers have larger coarse-pointer targets.
- Restore Version waits for its save promise and keeps the selected version in the confirmation when the write rejects, with inline error feedback for retry.
- Worked-example choices show the earlier local goal and completion time so finished runs can be identified. The attachment still excludes earlier goals and receipts.
- Delayed receipt-copy feedback appears only for the run and action that requested it; navigation and newer actions suppress obsolete results.

### UX15 continued — retained drafts and recovery feedback (2026-09-26)

This pass is committed with testing deferred at the owner's request.

- Project notes retain unsaved drafts across navigation while the tab stays open. Save failures show inline status and Retry Save; newer edits remain intact while earlier saves finish.
- When no session restores, the recovery dialog shows the outcome inside the modal. Agent Run History distinguishes unreadable stored records from an empty history.
- The local skill library offers Retry Loading Skills after a read failure, with keyboard focus returning to the relevant control.
- Renaming a History snapshot that is no longer retained gives an accurate unavailable message and returns focus to a surviving control.
- Arrow keys from font search reach the filtered results without selecting a font. Font focus lookup handles quoted custom family names.
- MenuBar paging honors reduced-motion preferences. The collapsed suggestion bar has a 44px reopen target for coarse pointers.

### UX15 continued — editing controls and recovery (2026-09-26)

This pass is committed with testing deferred at the owner's request.

- Command search and inline layer renaming respect IME composition. The shortcut guide also matches complete chords written with modifier names or platform symbols.
- Layers explains when filters hide selected layers that Duplicate and Delete still affect, with Clear Filters beside the notice.
- Open Recent gives filenames more room on narrow screens by moving the timestamp below the name. Add Text Layer offers the existing offline font catalog and retains the exact current font value.
- Crop geometry fields scroll independently while Apply and Cancel remain visible. The strip measures its size and keeps clear of the bottom view controls where space permits.
- Cull retains a failed rating or flag until Retry or Continue Without Saving. Navigation and close actions keep the recovery choice available.
- Ask restores keyboard focus through session Retry when the user has not interacted elsewhere. Successful requests, including saved intentions, clear obsolete refusal feedback.
- Provider key setup explains the existing length and character requirements. Checking or unreadable key listings show unknown status, retain known Forget actions, and clear an unreadable warning after a confirmed read.

### UX15 continued — focused navigation and workflow clarity (2026-09-26)

This pass is committed with testing deferred at the owner's request.

- Document-tab arrow and close keys act on the focused tab, including after another action changes the active document. Modified shortcuts and close-button keys retain their own behavior.
- Partial batch exports report requested downloads without claiming files reached disk. The export footer stacks and wraps on narrow screens.
- Remove Rejects appears in the Rejects view, where the affected documents are visible. Project filter, sort, and batch controls have larger touch targets.
- Turning Alpha inspection off restores the prior color-channel view. Multi-shape vector anchor labels identify their shape and subpath, with rows that grow for wrapped labels.
- The effect picker offers the existing adjustment-layer route directly when a layer cannot accept effects. The alternate New Layer action has a visible label and larger target.
- Steps preserves incomplete percentage input and explains invalid values before loading a skill for review. V3 role selectors use full-width controls with clearer focus and larger targets.
- Selection summaries and actions wrap on narrow canvases. In Pro mode, the HUD reserves room for the Jobs launcher while preserving the existing canvas insets.
- Jobs History can be searched by displayed job and project names. Direct navigation and review/resume handoffs keep their destination reachable; empty states distinguish unreadable records and stale data from a genuinely empty history.

### UX15 — everyday navigation and review improvements (2026-09-26)

This round is committed with testing deferred at the owner's request.

- Command search accepts complete keyboard chords with familiar modifier names or platform symbols and identifies shortcut matches accurately.
- Save Project As labels its download action **Download Copy**. Export shows inline reasons when Selection or Layer output is unavailable.
- Empty Recents offers **Open File**; project color menus show the assigned choice; Continue editing reveals full document titles on hover and keyboard focus.
- Agent Run shows complete recent goals before selection, gives plan review controls larger targets, distinguishes missing repair readings from measured zero, and summarizes stored journal events with the exact evidence available in a disclosure.
- Color swatches and foreground/background controls are larger on touch screens. The shortcut guide now includes document-tab navigation; Preferences theme choices and Canvas Size anchors expose their selected context to assistive technology.
- Annotation editors stay within the canvas, retain a readable text area on short canvases, and scroll without zooming the image. Notification actions are larger on touch screens.
- Gradient presets include visual previews, and a full custom brush-tip library explains how to free a slot for an import.
- Navigator frames the transformed active layer. History follows the current edit while preserving deliberate review scrolling and temporary typing or filtering pauses.

### UX14 — keep editing targets and unfinished goals in reach (2026-09-22)

- Selecting a tool with a shortcut reveals its button in the Pro toolbar without moving canvas focus; Tool Options scrolling respects reduced-motion preferences.
- Selecting a layer from the canvas reveals the full row in Layers, including when the previous row still has keyboard focus. Search and rename drafts retain control of the panel.
- Hub search can show results beyond the first 20, preserving list position and keyboard focus as more results load. Search filters and New project have 44 px touch targets.
- Unsubmitted Agent Run goals survive closing and reopening the workspace within the same browser tab. Drafts stay associated with their document, and the submit shortcut waits for IME composition to finish.

### UX13 — clearer Library, editing, and automation recovery (2026-09-19)

- The Project Hub’s **Letter Print** start tile now creates an 8.5 × 11 in, 300 DPI canvas, while New Document continues to respect its selected DPI.
- **Stored Size** now sorts the complete known local Library footprint, including retained versions without double-counting shared tiles; legacy unknown sizes remain honestly unmeasured.
- Hub search exposes every matching Projects, Documents, and Recents kind before its visible-row cap, and Continue editing marks the exact active tab as **Current**.
- Cull preserves native control activation, announces the named destination, and requires **Review final photo** before another keyboard change after the final photo settles.
- Command palette filters and counts cover the full result corpus; **Next**/**Previous**, boundary arrows, and modified Home/End reach commands beyond the 60-row page.
- Recent colors publish only after a color change settles, cancelled spectrum gestures add none, and **Undo Palette Change** can restore the palette state before a recent mutation or eviction.
- History snapshot names have a bounded runtime-only fallback when browser storage is unavailable; it survives panel remounts but never promises reload survival or pixel storage.
- Export for Web distinguishes browser-encoded previews from TIFF/PDF source-pixel fallbacks, marks changed presets **Modified**, and lets stopped or failed batches export only remaining files.
- An inline text draft remains available when its layer is locked, and the vector Inspector now offers an accessible anchor navigator and coarse-pointer-friendly style controls.
- Ask makes partial saved metadata explicit and can refresh it locally; Steps requires Procedure V3 for checked-local Make It settlement while V1/V2 remain reviewed local procedures.
- Ask keeps the first request focused on the composer, with optional pacing and advanced controls in disclosures. New or reset Pro workspaces prioritize Layers and Inspector while History and Color start collapsed; saved custom layouts remain intact.
- Project Intent and Creative Studio require an explicit discard decision for active local review work, while Jobs show settled/processed/skipped counts and page every retained artifact metadata row without storing output bytes.
- Cloud backup now has finite account-bound initialization retry, managed retained copies after backup is turned off, and document-specific oversized-archive diagnosis; standalone builds remain without Cloud backup.

### Everyday editor interaction — UX12 (2026-09-19)

- Hub search supports Enter and Space on Clear and restores the mobile search button after Escape closes the field.
- Quick Mask identifies the mask target or paused tool before ordinary tool options. Empty selections keep Deselect and Invert available; selection and crop controls no longer pass presses or scrolling into canvas tools.
- Inspector Add pickers keep their results in a local scroll area, announce the active keyboard choice, and explain when LUT import needs another layer type.
- Cull shows saving progress, advances after durable keyboard ratings or flags, and preserves focus and an exact retry when saving fails.
- Review opens the exact Jobs result once, with recovery for missing or temporarily unavailable jobs and focus protection while typing.
- Agent Run's header and Settings describe the same active provider. Direct API-key sources name their recipient; only the local planner claims on-device processing.
- Open and Import report success only after the requested document is published. Mixed drops preserve new-tab intent, failed Library opens keep the Hub in place, and automation stops before using an older document. Recent items and success messages follow publication; a later notification failure cannot undo a successful Place.

### Agent request follow-through — UX11 (2026-09-19)

- Missing-document and untracked-document Instant blockers link to the existing Start and Projects screens while preserving the request and Pace.
- Preparing an exact preview moves focus to its review heading. Typing and open dialogs keep focus, with a Review waiting action to return when ready.
- A preview before a run offers Discard Preview. Mechanical failures have one recovery action row, and empty reference disclosures are concise.
- Drawing again, cancelling, or replacing a Circle Region review prevents an earlier semantic acceptance from arriving late.

### Clearer agent requests and review — UX10 (2026-09-19)

- Ask exposes its Agent Run handoff in the conversation and introduces Mark Area and Compare Two Treatments after a request exists.
- Agent Run uses three equal, keyboard-accessible Pace choices, acknowledges admitted steps with Review Steps, and explains missing-document blockers accurately. Back to Request closes the pre-run Steps form without losing the admitted procedure or the prompt.
- A review arriving while you type or use a dialog leaves focus where it is and announces Review waiting. Go to review navigates to the current decision without accepting it.
- Completed, partial, stopped, failed and uncertain outcomes group their factual status with the available next actions. The run disclosure names the output and any provider sharing before Make It, without repeating its output promise.
- Circle Region keeps its phone review reachable while canvas status updates. A staged region cannot be applied to a replacement document, even when its dimensions match.

### Linux per push, browser suites nightly — CI11 (2026-09-17)

- CI: a push to `main` no longer runs the two Playwright suites on Linux — the browser proof of every landing is the Mac's `npm run gate`, and both suites now run in the nightly workflow and on demand (`workflow_dispatch`, one suite or all) with the same lanes and diagnostics artifacts; the per-push workflow keeps the static checks, the unit corpus (now eight shards) and the hosted-database job, for a verdict of about ten minutes under the same required check, `build-and-test`.

### The fast gate — FAST (2026-09-17)

- One `npm run gate` now runs the whole landing proof — static gates and build, the complete unit corpus on the qualified parallel runner, both browser suites, the two-at-a-time UI census and the bundle budget — stopping at the first red and printing each step's time and a `GATE_RESULT` line; the five-minute `agent-run.browser.spec.ts` was split into three files so Playwright spreads it across workers, and the stale runner qualification that had been refusing `test:parallel` since DEP1/DEP2 was repinned after requalifying on Node 24 and 26.

### CI in parallel — CI10 (2026-09-17)

- Split the 18.9-minute `tests/e2e/editor-canary.spec.ts` into three shard-sized `<topic>.editor-canary.spec.ts` files (session, paint-warp, vector-io; shared setup in `editor-canary-fixtures.ts`) and gave each its own CI lane, so the per-push browser matrix's floor fell from the 19-minute canary lane to the 12.6-minute desktop-5 pool shard.
- CI: a push to `main` now gets its verdict from parallel jobs (static checks, six unit shards, sharded browser and Agent Run suites, the database job) under one required check, `build-and-test`; coverage thresholds, the UI census, both emitted artifacts with their privacy inspections, feature stats and the bundle budget moved to a nightly workflow. `npm run test:ci` runs the unit gate without coverage for one shard.

### Linux browser canaries — CI7 (2026-09-17)

- Fixed the three remaining Linux canary failures from their Playwright traces: the UX7 toast measurement now measures the sample-open toast on a warm second open (the runner's cold open dismissed the toast before its lazy chunk mounted); the narrow Inspector drawer's blend-mode keyboard steps wait under a ceiling sized for the preview composite on software GL; and the hosted lease-expiry canary dates its short lease from quiet ground through the gate's own heartbeat instead of from the startup claim, gating the first capture on the gate still holding the workspace.
- Documented three trace-derived idioms in the E2E discipline playbook: measure transients on a warm repeat, read 'Timeout Nms exceeded while waiting on the predicate' as a held main thread, and date mocked leases from quiet ground.
- The UX7 toast-geometry canary now waits for the editor chrome as a DOM signal and spends animation frames only on the two that must agree, so the measurement finishes on a software-GL runner where sixty frames cost more than the test's ceiling (CI run 35194179133); its assertions are unchanged.
- The hosted lease-retry canary now proves the WebGL canvas has presented the picture (a non-flat centre crop) before each of its two captures, so a cleared drawing buffer that has merely stopped changing is no longer photographed and compared; the pixel tolerance is unchanged.
- Sized the browser canaries' software-GL ceilings from CI run 35181774551 (test.slow() and named phase ceilings on eight editor and UX7 canaries) and gave the CR8 clipping corpus a measured speed probe that skips each family by name, with its number, on a runner that cannot finish 130 trials, printing the guarded count.
- The home-library reload canary now waits for the dirty quick canvas's recovery checkpoint and discards it after the reload, and the hosted lease-retry canary captures the picture only after the access gate has released the workspace, so both journeys reach the same state on a two-core Linux runner as on the Mac.

### One Agent Surface — M6 (2026-09-17)

- One pace control with three positions — Don't stop, Review the plan then run, Review each edit — replaces the apply-edits choice (Ask before each edit / Instant with Run Instantly) and the Plan Mode checkbox. On the on-device planner with no model configured, Don't stop is Instant: Make It saves a Library restore point first and applies up to four supported local edits; moving the pace to Review each edit is the exit, and the pace stays reachable while a window is live.
- The prompt is the first thing on the Agent Run screen: Mark a region and Steps sit beside it, the pace under it, then Make It (or Prepare Exact Preview), one blocker line and the Output / Model disclosure directly under the seat with no section titled Autopilot, then Look. Explore Local Planner / Capabilities and Agent Operation Policy moved below the regions beside Run Settings & Privacy, and the blank band under the header is gone.
- The words follow the pace: the Output line says which of the four things will happen before the press, the exact-snapshot sentence appears under the reviewed seat only, the Run Settings & Privacy footer names the task rung's editable copy and 24-turn ceiling or Instant's four edits, the blocker reads '…before pressing Make It', and the intake no longer carries an 'Ask' heading.
- Look, Run source, Local Reference Descriptions and Starters read one visual weight below the seat.

### One Agent Surface — M4c (2026-09-16)

- A reviewed run that meets a region goal now pauses for the region in place — mark it, treat it, and return to the same run — instead of stopping at a "Continue in Local Region Review" handoff that left the run for a separate workspace. A provider's suggested rectangle rides into that pause as display-only advice.
- The Reviewed Procedure tab and the Procedure M profile choice are gone: a step list is opened from the prompt with Steps, and Review Saved Skill, the trust dial's procedure setup and the capability browser's skill library all open it there. Interactive S and Project L remain the profiles you can pick.
- Exactly one control is the primary action at every stage of a run: Make It hands the role to the run's own control once a preview is on screen, as Prepare Exact Preview always did.

### Carry-forwards and the pause receipts (2026-09-16)

- The Linux browser canaries no longer fail at the layered-sample open: `openLayeredSample` waits under a named 60 s ceiling sized for the runner's two-core SwiftShader WebGL2 with its assertions unchanged, the inline-text canary uses the portable select-all chord, and `docs/agents/e2e-discipline.md` records the runner's capabilities and the `ControlOrMeta` rule.
- Added browser proof that a cancelled region pause and a steps pause spend none of an Autopilot run's budget: the settlement row's turns, provider requests, mutation attempts and proven successes are unchanged by either pause, and the companion route receives zero turn requests while a step list is reviewed (`tests/e2e/autopilot-pauses.agent-run.browser.spec.ts`).
- The capacity harness (`supabase/tests/concurrent_capacity.mjs`) accepts an IPv6-only local stack: `[::1]`, the form a parsed URL presents, is in the local-host allowlist.
- `docs/GLOSSARY.md` § Mechanical vocabulary defines Fuse and Burndown.
- The section-map gate (`docs:check:section-maps`) checks that every reader a SECTION MAP terminator names exists; seven stale reader names were re-pointed and one carries a two-way backlog row.
- The bundle report's satellite sub-lines now cover the non-Agent on-demand roots, so `autopilot/regions/` bytes are attributed to `project-automation-lazy` and `segmentation-lazy` instead of reading 0.00.
- The Projects browser's Add files… and Add folder… buttons take their accessible name from their visible text, ellipsis included.
- The automation-report redactor also strips `x-api-key` and `x-goog-api-key` header values.
- A `.gimpshoproj` archive with a damaged manifest.json is refused with a clear message instead of the raw JSON error.
- `scripts/README.md` names the real caller of the four bundle-guard scripts; `AGENTS.md`'s hosted checklist notes `hosted:check` already runs inside `verify` and routes database tests through the pinned `hosted:test:db` alias; `docs/agents/bundle-audit.md` cites current AppShell lines.

### One Agent Surface — M4 and M5 (2026-09-16)

- One Agent Run surface: one prompt, one Make It, and everything the run says about itself beside it. The separate Autopilot posture, its door out of Ask and the header switch between them are gone.
- Choose a pace beside the prompt: leave it on "Don't stop" for one prompt and one press, or choose "Review each edit" to approve an exact preview of every change. The choice lasts for the session and never changes your saved review setting.
- Undo this entire run, Rewind to a checkpoint and Keep / Undo are now offered on every run, including a one-prompt run, and the run ledger opens for every run too.
- Open a step list or mark a region from the same prompt, without leaving Agent Run.
- The Agent Run disclosure now says which document a run will edit: a new editable copy for a one-prompt run, the open document when you have chosen to review each edit.
- A run that cannot ask a model now says the task is not supported, instead of reporting a limit it never reached.
- The steps rung's files (the reviewed-procedure shell, V3 runner, role bindings, skill library, provenance card, recovery notice and Save Run as Procedure) now live under the one Agent surface at src/ui/automation/agentRun/autopilot/steps/, beside the region satellite; chunk residency is unchanged.
- The bundle report names the two Agent satellites: each Agent root's line is followed by the gzip bytes attributed to autopilot/regions/ and autopilot/steps/ (measurement only, no budget changed).
- The marked-region rectangle bound (8) is declared once in src/lib/automation/spatial/localRegionCountBound.ts and carried by ADR 0088's per-rung ceilings table by import.
- The manuals, the capability matrix, the automation document and the glossary describe one Agent Run surface with four consent rungs (task, review each edit, marked region, step list) instead of four separate destinations.

### One Agent Surface — M3 (2026-09-16)

- A procedure can now be opened beside the Autopilot prompt: pasting or loading a step list runs the same local admission and review it always did, and the run pauses on its steps instead of asking a model.
- A run pauses for role binding and milestone approval in place, inside the run that needs them, rather than in a separate Reviewed Procedure tab; the tab was removed later the same day.
- Every run's settlement offers Save This Run as a Procedure, including the one-prompt run, which previously left nothing the person could keep.
- A paused run's steps cannot be finished by hand: the run records a created outcome only when the reviewed-procedure runner itself reports a complete, accepted local result, and the pause otherwise leaves the run where it was.

### One Agent Surface — M1 and M2 (2026-09-16)

- A spatial goal typed into an Autopilot run now pauses the run in place so you can mark the regions yourself and continue; the run no longer ends as unsupported, keeps its turns and grant across the pause, continues when the review settles, and is left where it was when the review is discarded.
- Mark Regions Locally opens the same region review whether it is reached from an Agent Run hand-off or from AI Treatment, and a hand-off's reviewed goal, suggested region and query survive to a review opened later from a button.
- Every Autopilot task grant now declares its consent rung (task, each-mutation, marked-region or checked-local) at its single minting site, and the model's exact-call proof is refused outright under the region and steps rungs, so a region or a step list can only be authorized by a person's gesture on an exact preview.

### FIX1 — CI, the tight fences, the source-text idiom and four standing defects (2026-09-16)

- An agent's add-mask-from-selection now produces a mask with real selection-derived pixels: the layer mask is allocated, uploaded and composited like one added from the Layers panel, instead of being recorded as metadata the canvas ignored; undo and redo restore the exact resources. The agent's layer-mask operations refuse with a clear code when no canvas backing store is available, rather than reporting success for a mask that could never render.
- A kept Agent Run result no longer loses its "do this to the rest" gate when the provider route check answers after the result was kept — the intermittent 120-second timeout in the series rollout was this race.
- CI's type-check step runs with its own 4 GB Node heap ceiling, so `tsc --noEmit` reports type errors instead of dying with an out-of-memory crash on the GitHub runner; the hosted pgTAP suite deletes its cleanup fixture through the Storage schema's own sanctioned bypass, so `project_sync.test.sql` runs to completion again.
- Tests that ban a word, an API or an import across a whole module now read the module's code with its comments blanked, so a comment that explains the ban no longer fails it; the ban still fires on identifiers, calls, imports and string literals.
- The source-pin inventory (`npm run docs:source-pins`) resolves the reader forms tests actually use, naming 48 readers of `CanvasView.tsx` where it named 33 and 15 of `editorStore.ts` where it named 1; `scripts/measure-closure-ports.ts` prices a candidate hook, region or slice against ADR 0068's new §4.6 budget of twelve ports.
- The eight project colour tags are declared once, in `src/model/projectColorTags.ts`, instead of six times; the vendored hosted provider-turn bundle carries its origin, its regeneration command and a sha256 pin.
- Every retained `react-hooks/exhaustive-deps` disable outside the four largest files now states its mechanism; four unused directives left, one effect reads through a ref, two dependency lists were completed.
- The non-Agent on-demand JavaScript fence is 356 kB (was 351) — a measured reprice with 4.77 kB of headroom and no provable reduction left in the aggregate; the superseded arguments live in `docs/plan/18-bundle-fence-history.md`.

### Easy-fix hunt — 63 small fixes from ten read-only finders (2026-09-16)

- Importing a Photoshop file no longer stores a text layer's font family unescaped: a family name that is not a plain CSS identifier is quoted and escaped, so a name containing `}`, `;`, `"` or a backslash cannot break the CSS or HTML the editor puts on the clipboard.
- An imported custom brush tip can be re-selected in a built artifact again, and oversized Library thumbnails are downsized again: both decoded a data URL through `fetch`, which the shipped `connect-src 'self'` policy refuses; they now decode it directly.
- Opening a `.gimpshop` project whose `manifest.json` is damaged reports "This .gimpshop file has a damaged manifest.json." instead of a raw JSON parse error.
- Creating, renaming or duplicating a project, or removing a document from one, reports a storage failure as an error toast instead of closing the dialog as if it had worked.
- Single-sentence tool and panel tooltips no longer end in a period, per the copy convention; the Text Layer dialog's setup summary echoes the layer's text in curly quotes with a real ellipsis.
- Screen readers and voice control: the Essentials panel dock landmark, the project create and rename fields, and the inline layer-rename field have accessible names; the update notice's Later button answers to its visible word; collapsed inspector and provenance disclosures no longer point `aria-controls` at content that is not in the document.
- The numeric field unit labels (X, Y, degrees, px, %) and the primary contextual action's rationale line meet the AA contrast floor; on a touch screen the Text Layer dialog's alignment group and the five panel toggle groups take the 44 px target floor.
- Seven never-referenced exports, three duplicated helpers, one pasted GLSL block, five copies of the PNG signature and one duplicated warning-summary budget were removed or declared once; `@types/node` and `playwright` are declared dependencies instead of transitive hoists; `netlify.toml` pins the Node major.

### UX9 — close what the census left open (2026-09-16)

- The status bar can no longer push the page wider than the window: the Pro hint field takes its 380 px floor only from 1280 px, and every readout's screen-reader sentence now stays inside its own field.
- Layer rows, the group chevron, the tool rail's fold buttons, the foreground/background swap and reset, the opacity thumb and the Color panel's hue strip are all at least 24 px tall to click; touch sizes are unchanged.
- Export's scope, matte, backdrop and bit-depth toggles — and the same toggles in Color Range, Load Selection, Pixel Sort and the agent policy editor — are 44 px on a touch pointer.
- The options bar's geometry pill keeps the geometry visible for long layer names (`Editable h…line text`) and its tooltip carries the whole sentence.
- Escape from Preferences — and from every dialog opened from a menu — returns focus to the menu that opened it, on the first cold open too.
- The Ask composer has its own accessible name in every viewport, and the Agent Look button explains itself in visible text instead of a `title`.
- The Pro selection HUD stays on one row and sits clear of the zoom bar on touch pointers; the contextual strip no longer touches the zoom bar's top edge on desktops.
- Command palette and hub search: a scattered match must be contiguous or start at a word boundary, so `hue` no longer lists Hide Rulers and `undo` no longer lists Layer Bounds to Selection.
- The UI census opens the Inspector drawer at phone width and reports its four panels; `--from-report` turns a CI report into a platform baseline; a labelled `<textarea>` is no longer counted as unnamed.
- CI: the dependency audit and the hosted pgTAP suite pass again (two high advisories lifted; `like()` → `alike()`), so the census step can run.
- Rule 16 now sees a plural after adjectives (`1 selected layers`); 29 strings fixed.

### SHAPE1 — owned seams and one copy sweep (2026-09-15)

- Moved the canvas's bottom-right view bar into its own component and the corner's four seat insets into one module with a test, so a change to either no longer goes through `CanvasView.tsx`.
- Lifted the contextual suggestion strip clear of the zoom bar on tablets: at 1024 × 768 with a touch pointer the two no longer overlap.
- Moved the contextual suggestion strip's mount, collapsed state and persistence next to the strip itself, so its behaviour is owned in one place instead of inside the menu bar.
- Dimensions now read `1600 × 1000 px` everywhere, Export included, and sample grids read `3×3` and `5×5`; the ASCII `x` survives only in the `-2x` export filename suffix.
- Before-and-after summaries and menu paths now use `→`; "Use File → New to continue." replaces the ASCII forms.
- Counts now agree with their nouns: the Layers panel status no longer reads "1 groups, 1 text layers", and the notification bell no longer reads "1 errors".
- The picker sample-size commands are titled "Color Picker: 3×3 Average" and "Color Picker: 5×5 Average"; typing `3x3` still finds them.
- Three UI-contract rules (14–16) now fence the dimension glyph, the arrow glyph and bare plurals after a count, each with a two-way backlog for the identifiers and search aliases that are never rendered.

### UX8 — the tour becomes a gate (2026-09-15)

- Added a five-viewport UI census (`npm run ui:census`) that tours the hub, editor, panels, menus, dialogs, palette, Ask and the Pro workspace in a headless browser and fails the build when a layout, contrast, naming, overlap or page-error count rises against a committed per-platform baseline; `npm run ui:census:update` rewrites the baseline, and CI runs the census after the Agent Run browser canary and uploads its report with the other browser diagnostics.
- Fixed the editor chrome collapsing while its code loaded: the tool options bar, tool rail, document tab strip, panel dock and status bar now hold their seats with a placeholder, so the canvas has its final area on the first paint instead of briefly shrinking to 52 × 38.
- Playwright's two dev-server browser suites now derive every port from `E2E_PORT_BASE` (default 4179, so unset behaviour is unchanged), letting a lane run one spec from its own worktree without colliding with the root's gate; a base whose derived ports would land on the docs, live, shipped or agentic servers is refused by name.
- `openLayeredSample` now waits for the editor chrome's lazy chunk before settling, the full-canvas settle loops hide every floating corner seat, and the geometry loop gained the ten-second deadline its sibling had.
- Documented the census (`docs/agents/ui-census.md`) and the one-file-from-a-lane Playwright recipe (`docs/agents/e2e-discipline.md` §1c); `npm run clean` removes the census artifacts.
- **Numeric fields show the value they exist to show.** Chromium's spin button silently took about 14 px from every field and a fixed 32 px label column took more, so the Move tool's Position X and Y rendered blank and the Color panel printed “242” as “2”. The spinner is hidden, a label sizes to its own text, and the Inspector's Box W, Box H and Width % stopped wrapping.
- **A numeric field that is unavailable draws the same box as the live field**, instead of collapsing to bare text.
- **Sliders got a 40 px hit band and a 24 px thumb on a touch device.** Density under a mouse is unchanged.
- **A search field fills its own frame.** Clicking anywhere in the box focuses the field, and the frame reaches 44 px on a coarse pointer — in the Layers panel, and in the Keyboard Shortcuts and Open Recent dialogs, which had each hand-rolled a row of their own.
- **An unavailable command explains itself in full.** A menu row's reason prints on its own line under the command's name rather than in a 200 px chip cut mid-word, and a command palette row that is unavailable no longer dims the sentence explaining why.
- **Refusals that used to differ now agree.** The Layer menu's five multi-selection commands give one short reason, “Select multiple layers first”, in place of four sentences cut off mid-word, and Collapse All Panels and Expand All Panels give the same reason for being unavailable in Essentials.
- **Layer's six multi-selection commands moved into a Selected Layers submenu**, so Groups, Labels and Masks fit on screen.
- **The GIMPshop Web wordmark names the Project Hub as the page you are on**, instead of offering to open the hub you are already in.
- **The workspace toggle's tooltip says what switching keeps** — your document, history, shortcuts and file format.
- **The command palette's Favorites and Recent strips appear on the Essentials home**, so a pinned command is there when you reopen the palette.
- **Preferences no longer opens with a card restating the settings shown beneath it.**
- **Preferences, Open Recent and Keyboard Shortcuts open on their first useful control** instead of the close button, so the first Enter no longer dismisses them.
- **The Keyboard Shortcuts sheet is wide enough to print its own sentences**, and a long action wraps instead of being cut off.
- **The shortcut sheet lists pinch-zoom and two-finger pan**, which the canvas has always honoured.
- **Closing a dialog opened from a menu returns focus to that menu's trigger** instead of dropping it on the canvas.
- **Dialog controls below the action buttons reach the touch floor.** Canvas Size's anchor cells, Preferences' accent swatches, theme toggles and workspace rows, and Export for Web's Add-size and quick-scale chips all grow on a coarse pointer, so a tablet no longer gets a 44 px Preferences beside a 24 px Export.
- **Export for Web keeps its live preview in view while the settings column scrolls**, on viewports at least 768 px wide and 640 px tall.
- **Export for Web's header sentence** renders at 11 px in the secondary text colour, clearing the contrast floor on the raised header it sits on.
- **A multi-file export announces the file it is encoding** through a live region and draws a progress bar, instead of writing the count on the button it had just disabled.
- **Export for Web spells image dimensions with the same “ x ” as the rest of the product.**
- **The Canvas Size summary says “No change”** when a resize would change neither dimension.
- **The Layers panel footer fits, and stays put.** Nine icon buttons became seven — the two boundary moves live only at Layer ▸ Move to Boundary, and the ninth button had been sliced by the dock edge at every desktop width — and the footer is pinned to the bottom of the stack group instead of scrolling out of reach in the Pro dock.
- **Every layer name got 24 px of width back.** The invisible rename pencil is out of the row's flow, and the pencil itself is now a 24 px touch target.
- **The Layers row stopped repeating the colour-label word its own stripe already shows.**
- **The Pro status bar's active-layer segment is shorter**: it no longer prints a layer's default opacity and blend, and a screen reader still hears both.
- **The Layers filter row's stack-status chips and its label-filters disclosure are 24 px tall.**
- **The colour-label stripe no longer paints over the active row's accent marker.**
- **Copy hex and Copy CSS token are drawn inside the Color panel**, not past the edge of the panel dock.
- **The Color panel stopped drawing its actions over its own readouts.** The Saved palette header no longer prints SAVED and its capacity badge on top of its buttons, and the Contrast readout no longer covers the two swatches that name the measured pair.
- **The Color panel's hue rail and its handle are taller on a touch device.**
- **The History panel's memory figure has a full-width row of its own**, so “43 KB” is shown in full instead of clipped to two characters.
- **The History panel calls a saved timeline marker a snapshot in every sentence.**
- **The current step's number in the History timeline** takes its row's colour and meets the AA contrast floor.
- **The History panel's refused Save These Steps as a Recipe… control** fills the same box as the enabled button instead of collapsing to a sliver.
- **The tool options bar names a text layer a text layer.** The Move and Free Transform readout reads the same type ladder as the Layers panel and the status bar, so text, shape, path and Smart Object layers are never called “raster”.
- **The Edit Text suggestion and the two vector colour tooltips send you to the Inspector by its own name**, instead of to “Properties”.
- **The Crop options bar no longer repeats in fragments the sentence the status bar already says whole.**
- **The Gradient options bar labels its Shape, Color and Space controls** and drops the chip that read their values back.
- **The Move tool's Off / Layer / Group buttons carry the visible label “Auto-select”.**
- **In Essentials the More tools button is pinned to the bottom of the tool rail**, so the route to the hidden tools stays on screen in a short window.
- **The rail's colour controls work by touch and show focus.** Swap and reset are 44 px on a coarse pointer, stacked so they stay inside the rail, and the foreground and background swatches draw a focus ring when tabbed to, and a hover state under a pointer.
- **The canvas corner is one measured stack.** The notification bell, the Jobs launcher and the suggestion strip sit on the published height of the canvas view bar, which no longer wraps: the launcher and the strip stopped overlapping at phone width, the bell stopped covering the strip at tablet width, and the strip takes its inset from the editor stage's own gutter, so it stays clear of the Ask column as well as the panel dock.
- **A short confirmation is no longer stretched into a 556 px slab across the picture.** Each canvas toast is as wide as its own sentence and sits clear of the image.
- **The canvas view bar and the notification bell reach the 44 px touch target** the rest of the product uses on a coarse pointer.
- **The Actual size button is named with the percentage it prints** — on the canvas view bar, in the Navigator and in the tool options bar — so speech input can operate it by the text on screen.
- **The canvas size readout stays out of the corner the floating controls occupy**, so the live width and height stay visible while you drag.
- **The notification history's timestamps** moved off 9 px muted text, which failed AA on the panel they render on.
- **The hub's first sentences are legible.** The Projects and Recents empty-state text, the project load-error explanation and the remote project-card meta line moved off a token that measured 4.27 against their card, below the AA floor.
- **The hub's Review section answers an empty inbox with the card its Projects and Recents siblings use**, saying what will appear there rather than what will not, and announces waiting work as it arrives instead of re-reading its own empty-state text on every visit.
- **The hub's navigation rail draws Review with an icon of its own**; Recents and Review were identical clocks.
- **The hub's Ask button explains itself and where it leads** in a tooltip a keyboard can reach, and states why it is unavailable during a live Agent Run to screen readers as well as on hover.
- **The hub's Projects pane shows a card skeleton while the library loads**, instead of a centred line that flashed and vanished.
- **Start reads as one set of actions.** The six Start actions share one capitalisation, Paste Image reads its label from the constant the empty-canvas surface uses, and the sample-tour cards show their full description at a readable size instead of two clamped 10 px lines.
- **Ask no longer offers Stop before there is an assignment to stop.**
- **Ask says “Open or create a document to preview an edit” once** instead of twice when no document is open.
- **Ask's refusals reach the screen.** Compare Two Treatments says why it is unavailable, like Mark Area beside it, and the sentence explaining an unavailable model route is announced with the Use a Model button.
- **Ask's Conversation opens with a short summary of what Ask can change** and one example request.
- **An Autopilot run that finishes uncertain with no output offers Edit Request**, instead of leaving the panel with nothing to do.
- **End Ask & Open Autopilot moved out of the Ask header into Advanced Details**, beside End Ask & Open Agent Run.
- **Search Commands failing to load no longer holds your document hostage.** The notice offers **Later** beside **Reload App**, and says what is still true: the menus run every command, your document stays open, and reloading would discard unsaved work. Its only exit used to be the reload.
- **Close Document explains why Save and Close is missing** and points at **Save Project As…**. It was offered only for a `.gimpshop` file opened through the File System Access API, so every document in Firefox and Safari got two buttons and no explanation.
- **Save Project As says, before the gesture, that a copy is a download** and that Save stops updating the file you opened. A project saved as a download now reports that it was sent to your browser's downloads and asks you to check that it arrived, instead of claiming a save the app cannot observe.
- **A crash checkpoint held live by another window is no longer offered, or discarded, by a second window.** A failed restore now leaves the surviving checkpoints on the prompt, which returns whenever no document is open.
- **Projects no longer call browser storage "durable".** The app never asked the browser to keep it; the Projects toolbar can now ask, and every sentence about that storage says the same thing under the same condition.
- **Undo steps evicted for memory pressure say so**, once per document, instead of disappearing in silence. The memory meter explains, once it is nearly full, what it will drop.
- **Flatten Image, Stamp Visible and Merge Down declare the buffer they retain**, so the Memory stat, the status-bar readout and the per-tab capacity check all count bytes that were previously invisible.
- **Dialogs return focus to the control that opened them**, falling back to the canvas workspace when that control has gone. Leaving the Project Hub or entering Zen mode now places focus on the canvas instead of dropping it.
- **Three skip links** — Skip to canvas, Skip to tools, Skip to panels — with the tool rail and panel dock as new landmark targets. One link for a 192-stop page left the dock 37 Tab presses away.
- **Undo and Redo announce what they just did**, on every route. Only a genuine undo or redo speaks. The document tab strip's live region is empty at rest, so a screen reader no longer hears a memory figure after every edit.
- **A toggle is announced as a toggle before it is pressed.** Icon buttons and saved colour swatches expose their pressed state in both directions, rather than existing only when on.
- **The Layers panel says what it just did.** Its first live region states the result of a visibility toggle, including the batch count; the active row carries the accent fill so the row you are editing is no longer the quietest in a selection; and indentation moved to the name cell, so the visibility toggle stops wandering and a deeply nested name keeps up to 50 px of width.
- **Delete Layer names what happens to the layers clipped to it.** Arrange is refused while a layer filter is active, matching the drag path, and a colour label now applies to every selected layer like lock and visibility.
- **Greyed controls tell you why.** Export for Web's Add size, Remove export size and Delete preset, the vector Fill, Stroke and Gradient toggles, the Layers clipping control, the History recipe action and twelve project controls all carried their reason in a tooltip a disabled button can never open. A contract rule now fails that shape.
- **Small text on raised surfaces is legible again.** Disclosure summaries, the Channels chord, font details, the Export for Web preview subtitle and the Cloud backup lines moved off the one token the product's own contrast table forbids there.
- **The Inspector leads with the layer it is acting on**, at the card's lead size and in the case you typed, instead of printing it in the app's category-label style.
- **Tool Options speak product language.** Liquify modes, Dodge/Burn ranges and text fonts read as words rather than a stored enum or a raw CSS font stack, and the Move and Transform pill calls a Smart Object a Smart Object.
- **A numeric parameter no longer exposes two tab stops with the same name.** The scrub readout beside a real slider is pointer-only, and the compact number prints its value once, in the field that accepts typing.
- **Agent Run says what it is doing.** The Look region names the edit it is applying instead of leaving the audition sentence standing; the Ask column says why it is locked while a run is going; Replay Stored Run and Compare Selected Runs say they are loading instead of rendering nothing; and the disabled Prepare action's refusal can finally reach the screen.
- **Creative Studio explains its greyed stages from every step**, stops walking past the Brief gate its own rail enforces, and says what leaving spends rather than reading as plain navigation.
- **Hub search says when its list was cut at twenty** instead of reporting the cap as the match count, and keeps the keyboard highlight in view. The Projects toolbar counts what the grid is showing and names cloud-only projects instead of denying them.
- **A rename or notes autosave the browser refuses now says so**, and the title field shows the name that was actually stored. A folder or multi-file import can be stopped, and says how many files it added.
- **The magnetic-lasso hint, its tooltip and the cheat sheet say that Escape abandons a half-drawn trace**, and the command palette's own five keys are published in the cheat sheet and searchable.
- **The selection readouts say the percentage is the bounding box's share of the canvas**, not the selection's.
- **Every canvas dialog action reaches the 44 px touch floor**, and the floor is now checked against the rendered tree rather than against an import count. Six dialogs moved to Title Case.
- **Pro panel header toggles fill the full header strip**, and the saved palette on touch gets four columns, 44 px swatches and a reachable Remove badge.
- **Image ▸ Flip and Rotate say the document is not ready** instead of doing nothing when the renderer is still coming up.
- A multi-file **Export for Web** names the file it is on — *Encoding 3 of 8…* — and can be stopped. **Cancel** becomes **Stop** while the batch runs; stopping takes effect between files, so the image already encoding finishes and is written, and the dialog stays open to report *Saved 3 of 8 files.* The header close button is disabled for the length of the batch, so a half-written batch cannot vanish before it says what it wrote.
- Twenty-one selection and mask commands now give the reason they are greyed out instead of the word *unavailable*. **Luminosity** no longer claims no document is open when the blocker is the active layer, **Close Document** and the whole Smart Object submenu were rewritten to the product's settled phrasing, and no reason ends in a stray period.
- **Mask to Selection** and **Luminosity** refuse an empty result instead of committing it in silence. An all-black mask, a layer with no light pixels, or a layer entirely outside the canvas leaves your selection and your History untouched and says which of the three it was.
- The Edit menu's **Paste** / **Place Image** row shows the platform's own modifier key. On Windows and Linux it named a Mac-only chord in the menu, in the command palette, and to screen readers.
- The 16-bit TIFF option states the precision it delivers: a 16-bit container filled to roughly 11–12 effective bits by the float16 pipeline — better than 8 bits, and not sixteen independent bits.
- Geometry commands name themselves. **Crop**, **Scale Image**, **Canvas Size**, both flips and both rotations each report their own name when they finish, fail, or cannot be undone, instead of all seven sharing *Geometry change applied.*
- The canvas says when it is working. The busy announcement region is always present rather than created together with its text, so a screen reader reads the name of the running job, and the workspace carries `aria-busy` for as long as it runs.
- The crop bar's **Apply crop** and **Cancel crop** reach 44 px on a touch device. Enter and Escape are the only other ways out of a crop, so on a tablet those two buttons are the whole exit; they were 28 px.
- **Set source** in Tool Options sets the Clone Stamp and Healing Brush source point with a tap, so both tools work on a device with no Alt key. Alt-click on the canvas is unchanged, and every sentence that asks for a source — the refusals, the recipes, the tool hints and both guide pills — now names both routes.
- A second pointer landing mid-stroke — a palm beside a pen, in either order — no longer starts a second gesture. The press is refused, and the running stroke keeps its pixels and its undo entry.
- The brush-tip picker says which tip is chosen: its accessible name carries the visible tip name, so a voice-control user can activate it by saying what they can read, and each tip in the list reports whether it is the selected one.
- `Shift+[` and `Shift+]` change brush hardness. Both keys have been published by the cheat sheet and by two manual pages the whole time and had never once fired.
- **Cmd/Ctrl+Z**, **Cmd/Ctrl+K** and **Cmd/Ctrl+S** survive clicking a layer row. Selecting a layer used to disarm every command chord until you clicked the canvas again; the Layers list still keeps the single-letter tool shortcuts to itself.
- The command palette hears the word *and*. Typing "black and white" used to return **Set Readable Background** first and never surface **Black & White** at all.
- Layers: a **Smart Object** is named as one instead of being called a raster layer — in the row tooltip, the copyable stack summary, the copyable active-layer status, the Properties header, the status bar and the Rename Layer dialog.
- Layers: **Add Layer** with a collapsed group selected, and a drop "inside" a closed folder, now open that group so the new layer has a row. The opening rides the same History entry as the insert.
- Layers: a layer inside a hidden or zero-opacity group no longer shows a plain open eye for pixels the compositor never draws. The row is marked **Group off**, its eye dims, and the tooltip names the group keeping it off screen.
- **Channels** names the tools its paint restriction actually governs. The target restricts Brush, Pencil, Eraser, Bucket Fill, Dodge / Burn and Sponge; Gradient, Clone, Healing Brush, Blur / Sharpen, Smudge and Liquify write every colour channel whatever is targeted. The panel now says both halves, read from the tool registry rather than a list someone has to remember to update.
- The Inspector **Histogram** states what it measured — *This layer after effects* — rather than repeating the word *Histogram* one line under a disclosure of the same name.
- Ask's header offers one escape, under the name of the gesture it performs. **Close Ask** was a second copy of **Show Editor Panels** wired to the same function: it closed nothing.
- **Autopilot** offers a return to the reviewed workspace in the seat its own entry used. Entering Autopilot replaced the reviewed surface whole and rendered no way back, including from the **Uncertain** outcome, which offers no action of its own.
- The sentence explaining why one automation mode is greyed out is on screen beside the tabs. It existed all along, as hidden text attached to a disabled control no screen reader would reach.
- A locked **Involvement** select names its own refusal, so the reason survives the short-viewport chrome — including on a phone, where it used to leave a greyed control with no explanation at all.
- A refused save says why. Three save refusals — a pending document operation, a save with no document open, and Save and Close after the document moved — returned in silence, and **Save Project As** called a file the browser had downloaded *not saved*.
- The inline text editor names a key every keyboard has: its footer reads *Esc cancels · ⌘/Ctrl+Enter commits*. Ctrl+Enter always worked and was never mentioned.
- **Save Selection…** shows what is already stored, states the slot a repeated name would replace before it replaces it, calls that action **Replace**, and names the auto-number an empty field will take. Load and Delete open on the **Source** picker rather than the close button.
- Dialog action buttons keep their 44 px target on any coarse-pointer device, not only below a viewport-width breakpoint, so a tablet in landscape no longer drops to 32 px. Twenty-seven further actions were brought to the floor, including the export batch's own **Stop**, and desktop density under a mouse is unchanged.
- Controls that a hover would reveal — the **Remove** badge on a saved colour among them — are visible and pressable on a touch device, and appear when you reach them by keyboard.
- **Preferences** groups its 23 controls into four named regions — Workspace experience, Appearance, Workspace, Colors — so **Reset Workspace** is associated with the checkboxes it acts beside.
- Hosted: a user whose checkout succeeded but whose workspace admission then failed is told the payment arrived, instead of seeing the error alone. The hosted boot screen's *Loading hosted workspace access.* announcement reaches the accessibility tree; it had been sealed inside an `aria-hidden` wrapper.
- **Creative Studio**: a disabled **Continue** names the brand draft when the brand draft is the blocker, instead of blaming four Brief fields you have already completed.
- **Export for Web** states the size it is about to export. Width and Height take a row of their own, so a four-digit document dimension is readable instead of clipping to `160(`, and the panel opens on **Export scope** — the choice every queued width and height is measured from — with the saved-preset picker moved to the end, where presets you have not made yet no longer take the first screen.
- The export size queue can be filled to its advertised eight. The four quick scales each retire once queued, so **Add size** now queues the next free size in the ladder and selects it, ready to edit.
- A PSD or OpenRaster export says what the warning actually said — the layer and the loss it took, with a count of the rest — instead of reporting only how many warnings there were.
- The **Inspector** opens on the layer you selected. The Digital layout card leads the panel only when the document really has a layout frame, and otherwise sits below the layer's own controls.
- Dragging a layer-style slider — Drop Shadow Distance, Angle, Size and every other layer-effect parameter — is one undoable gesture instead of one History entry per step, and Undo returns to the look you had before the drag.
- Inspector parameter fields keep what you type until you commit it. **Enter** or leaving the field commits, **Esc** puts the committed value back, and clearing a field no longer moves the parameter or spends a History entry. Fields with no visible label now use their whole cell, so a four-digit value stays readable at every dock width.
- Effect-row actions name the effect they act on: a stack no longer offers several identical *Delete node* buttons, and every row control — select, move, enable, duplicate, delete — says which effect it means.
- The effects card carries one standing block of copy instead of two. The Solo help line appears while Solo is on, when there is something to escape from, and a layer with no effects shows one empty state rather than two.
- **Dodge / Burn**, **Sponge**, **Blur / Sharpen** and **Smudge** draw the on-canvas size ring their tool family declares, instead of painting with no footprint shown.
- The **Healing Brush** describes the gesture it has. Its hint, guide pill, status chip and ring all state the single bounded spot one click repairs, and stop at the 192 px footprint that repair can reach, instead of promising a drag stroke with an alignment toggle, Flow and Spacing the tool never had.
- The `[` and `]` keys and the **Size** slider agree on one 1–512 px brush range. Sizes above 256 px used to be reachable only from the keyboard, and a single press of the readout's arrow keys then halved a 512 px brush to 256.
- In Quick Mask, the Hint and the tool tooltips say that Brush, Pencil and Eraser write the selection mask and name **Shift+Q** as the way out, and the nine paused tools state why they are paused for as long as the mode is on — not only on the first refusal.
- **Direct Selection** states its precondition and its live anchor selection in Tool Options, instead of reading “Ready” whatever is selected.
- The canvas zoom bar's **Actual size** control reads **100%** instead of wearing the glyph that means *Fit selection in view* two controls away.
- A focused, dragged or drafted guide draws at double width, and its keyboard hit strip shows the shared focus ring — previously the only keyboard target on the canvas had nothing to show for focus.
- Painting on a live text or shape layer, or on a Smart Object, explains itself every time the situation is new — a different layer, or a different document — instead of once for the life of the canvas.
- The **Text** tool no longer stacks a new text layer on top of a locked one: the press names the locked layer and says to unlock it, and a double-click on a locked text layer says the same instead of doing nothing. Clone's refusal now points at the canvas — “Alt-click the canvas to set the clone source.”
- Layer row tooltips and the copied layer stack summary name live text and shape layers by their own kind instead of calling them Raster.
- Deleting a project names the documents stored only there, and says that their pixels and saved versions go with it. The reassurance that your original files stay on your device is kept for the linked files it is actually true of.
- **Cull** opens on the first tile in the grid and walks the documents the grid is showing, in the grid's order. With a filter on its tooltip counts what it will walk, and jumping to a document from hub search now clears a filter that would have hidden the result.
- Folder import states its 200-file bound before the scan, in the tooltip, and after it, in a notice naming what it took — including a folder dropped onto a project card or a detail pane.
- The **Projects** pane says which storage failure it hit — browser storage switched off, another GIMPshop Web tab holding the database open, or something else — and stops offering a **Try Again** that cannot work.
- **Channels** keeps the channel you are painting into when you turn the composite channel back on, and explains itself when no document is open instead of showing five controls that cannot be used or explained.
- The **Navigator** minimap fits a narrowed dock, a click beside the thumbnail stops at the document edge instead of panning past it, and the view readout no longer re-announces itself on every pan and zoom frame.
- The update notice can be put away for the session with **Later**, and no longer sits on the status bar. **Creative Studio** can be cancelled while its code is still downloading, so a slow or failed download never strands you away from your document. The workspace toggle says what the other workspace adds before you switch.
- A browser without WebGL2 is told the two things that can fix it, and a lost or restoring GPU context reads as a wait — a spinner and a status region — rather than as a verdict with a red frame.
- A restore that fails or is dismissed says the checkpoints are kept and will be offered again the next time GIMPshop Web opens with no document; the summary toast names both counts.
- A sticky panel header no longer covers the control you just focused, in the Pro dock or the font browser's family list.
- Dense readouts speak their whole sentence to assistive technology instead of dropping it: the Layers stack status, the History memory meter, the Color panel's contrast and count badges, the recent-files overview, the Cloud backup badge, the Navigator and Scopes readouts, five Inspector regions, and three names in the project detail view — including the star-rating badge, whose rating is announced for the first time. The Project Hub is no longer described to screen readers by the editor's rulers-and-guides instructions, which belong to the canvas.
- The **History** panel quotes a snapshot name, and echoes a search query, the way the rest of the product does.
- Long menus now group what they hold. **Filter** lists one row per effect category — **Blur**, **Sharpen**, **Noise**, **Stylize** and **Distort**, with the single-operation **Pixelize** inline — instead of 36 loose operations; **Image** opens with the four Auto corrections, files its adjustments under **Tone** and **Color**, and its photo actions under **Repair & Detail** and **Artistic**; **Edit** moves its handoff and colour utilities into **Handoff & Status** and **Color Palette**. The Image menu now shows 19 items instead of 60, and Edit 18 instead of 42, so both fit a 1280 × 720 window without scrolling. Every command keeps its id, its shortcut and its own explanation of why it is unavailable.
- Menus size themselves to the space below their trigger and scroll instead of clipping, so the last command in a long menu is reachable at any window height. A greyed command's explanation is no longer truncated out of reach — hovering the chip reveals the whole sentence — and menu shortcut chords and explanations now clear AA contrast on the surface they sit on.
- The menu bar pages its own overflow: where the window is too narrow to show every menu name, **Show earlier menus** and **Show later menus** appear beside the row, each disabling itself at its end.
- Hiding the Essentials suggestion bar now sticks. The strip stays hidden until you show it again; a fresh profile still opens with it visible.
- The floating **Jobs** launcher takes a seat beside the canvas's own bottom-right controls, clear of the panels and the status bar. It no longer covers Layers rows, Inspector fields, the Ask column, the Stop control or the status bar at any width.
- The Ask strip over the canvas says what is actually missing. With a photo open it now reads “Ready to check this photo when you send your request.” instead of asking you to open a document you already have, and **Stop** appears only while there is work in flight rather than offering to stop nothing.
- The Ask strip beside the editor panels moves the zoom bar and the notification bell out from under itself at phone widths, and leaves them exactly where they are at the desktop widths it never reaches.
- The **Inspector** drawer trigger and **Show panels** no longer sit on top of the document tab strip: the new-tab button and the tab overflow arrows are pressable again at every width.
- Every tool in the toolbar has its own icon. **Gradient**, **Smudge**, **Blur / Sharpen** and **Dodge / Burn** no longer share a glyph with a neighbouring tool, and the circular-arrow mark again means only **Reset Colors**.
- The Pro tool column shows scroll controls when the tools extend beyond the available height, so every tool stays reachable in a short window. In Essentials, the **More tools** tooltip counts the tools behind it instead of naming five of the fourteen.
- Notifications no longer cover the selection HUD or the zoom readout at the top of the canvas. At most three are shown at once — an error is never pushed out of view by a later message — and a line beneath the stack counts the rest, all of which are kept in **Recent notifications**. Success notifications now use the success colour rather than the workspace accent, so they stay distinct on every accent preset.
- Dialogs open ready to type. **Canvas Size…**, **Image Size…**, **New Document**, **New Guide**, the selection adjustments, **Color Range**, the photo actions and **Export for Web** focus their first real field with its value selected instead of the close button; destructive confirmations still open on **Cancel**.
- Escape inside a dialog reverts the numeric field you were editing instead of closing the dialog and discarding everything else you had set up. A second Escape closes it.
- Size, DPI, guide position, radius, threshold and feather fields commit once when you leave them and clamp into their own range, so a cleared field no longer snaps to its minimum and no dialog can describe a size it would then refuse.
- Dialog actions are pressable on a phone: **Cancel** and the primary action are at least 44 px tall below 768 px, returning to the desktop density above it. **Export for Web** now draws the same surface and the same close button as every other dialog, and the **Constrain proportions** control in the size dialogs finally shows a focus ring.
- Colour entry reaches the first screen: the **Color** panel's HEX, RGB and HSV fields now sit above the palettes instead of far below them.
- Layer rows spend their one line on what distinguishes a layer. `100%` and `Normal` are dropped when they are the defaults, so the colour label, styles and mask state survive truncation; the full detail stays in the row tooltip, the status bar and the copied stack summary.
- Panel headers stay visible while you read their body, and the gesture they describe is the one they perform — Option-click shows only that panel, and the **Automation** header now honours it too.
- The dock cues its overflow: both dock scroll areas show a scrollbar whenever their content continues, rather than only under a pointer, and the first Pro group is named **Stack, history & color** for all three panels it holds. The Essentials Focus Dock stops repeating the active panel's name and badge above its own tab, returning that space to the panel.
- The **Layers** context menu sizes itself to the room below its anchor, and row details stay legible on active and selected rows.
- The status-bar hint finishes its sentence at 1280 px: the colour-pipeline and paint-target readouts now wait for a 1440 px window rather than crowding the one field that explains what the current tool does. The bar also spells its keys one way — the memory readout joins its siblings as `Mem:` — and the hint label is the same quiet anchor in Essentials and Pro instead of wearing a state colour as text.
- **Tool Options** gives its controls the row at phone widths: the tool-identity block stops reserving a fixed slot below 640 px, so the first real control is reachable at 375 px without scrolling.
- The canvas keeps its framing when the window, the dock, the Ask column or Zen mode changes the size of the image area — the view re-anchors instead of sliding the picture toward an edge. Zoom is never changed by a resize.
- Status readouts and the Tool Options identity block expose their full sentences to assistive technology, and pressing a tool shortcut announces the tool it switched to, so a keyboard or screen-reader user is told what B, E or V just did.
- The command palette announces what a search narrowed to. A polite status region reports the settled result count, names the group when a filter chip narrows the list, and reads the no-match title when the results empty — once per typing pause, not once per keystroke.
- The keyboard-shortcuts cheat sheet gained a **Canvas and Pointer** section: holding Space to pan, the arrow-key nudges, Enter to apply a crop or transform, Escape out of Zen mode, the three Alt-click gestures, and F1. Searching the sheet now also answers a key's spoken name — “escape” finds the rows printed as **Esc**, “option” finds the ones printed as **Alt**.
- Field and control borders render their token on every surface. The Tailwind key for the control border disagreed with the property's own name, so most of the product's fields, selects, segmented controls and composers drew a near-white browser-default hairline instead of the intended grey — near-invisible on the light theme, too bright on the dark one.
- The Circle It review strip shows where the keyboard is, and its heading and body copy take their own colours instead of inheriting whatever was in scope. Nine more controls adopt the shared focus rings, including the destructive variant on the hosted account's delete button and container focus on the two file pickers whose real focus lands on a hidden input.
- Provenance and proposal readouts drawn over the image have their backgrounds back: the pixel-provenance ΔE meter and its per-layer sections, and the three agent proposal strength readouts, were transparent over the photograph.

- **Autopilot** adds an explicit one-prompt route from Ask to a new unsaved editable output. **Make It** discloses the selected provider route, model, sharing, possible charges, and fixed limits, then carries supported typed edits and checks without Prepare, per-step approval, review continuation, or Keep. The original stays unchanged; Stop, partial, unsupported, budget, failure, and uncertain outcomes are reported plainly. **View Output** reveals retained work, and **Edit Request** keeps the prompt when retry is available. File, export, Cloud, account, credential, and general device authority remain outside the task.
- Library search includes recent files, colour filters recover when their tags disappear, and project cards announce processed-file progress.
- Unavailable command Favorites and Recents remain keyboard reachable with their explanations; Home preserves specific command prerequisites.
- Document tabs follow the committed active document after switching or closing, preserve focus moved elsewhere while waiting, and expose overflow navigation and busy feedback.
- Editor dock Focus Panel commands move keyboard focus into the selected panel and open its drawer on narrow screens, including when the panel is already selected. Commands that manage their destination's focus retain it after the command palette closes; Focus Automation keeps its separate Agent workspace route.
- Save Project As retains the typed name after a failed or refused save and prevents duplicate submissions while saving. Export size fields keep partial drafts until commit, with Escape to revert.
- Home gives Open File clear priority, adds a short introduction, and keeps Paste, the sample, and Quick canvas in a compact group with readable phone layouts. Open-document cards use one scrollable row, and Home header controls have larger touch targets.
- Tool Options identifies the active tool's controls for assistive technology and shows scroll controls when settings extend beyond the available width.
- Layers uses a compact status row and an accessible Filters disclosure to leave more space for the stack. Clearing filters restores keyboard focus, and filtered groups report their visible expansion state.
- Layer and project name dialogs focus their labelled input on opening, text metrics have distinct accessible names, and text alignment choices and Close Document actions fit at phone widths. Untouched numeric fields preserve newer external values instead of committing stale drafts on blur.
- Content-Aware Scale reuses exact seam energy and yields between bounded CPU slices, keeping the editor responsive and allowing cancellation before publication. Successful edits now confirm the exact History entry; Undo and Redo retain their exact pixels.
- Correct linear-light, alpha-weighted image resampling uses an exact bounded lookup fast path. Native project saves and PNG exports avoid filter work that cannot affect the encoded output.
- Distributed worker source maps omit embedded application source, matching the existing privacy policy for the main bundle in standalone and agentic builds.
- Content-Aware Scale and capped CPU filters interpolate pixels in linear light with alpha weighting, avoiding dark or colored transparency fringes while preserving exact transparent endpoints and untouched source pixels.
- Failed recovery-checkpoint discards stay visible with a retry action; the dialog waits for storage and prevents conflicting actions during deletion.
- Older Library snapshots restore missing annotation metadata before opening, so annotation tools, image geometry operations and subsequent saves remain usable.
- Clear Recent Files reports failures from both IndexedDB and localStorage, retaining the recent-file list for retry until both stores confirm deletion.
- Cull mode bounds retained full-resolution previews by their backing-buffer bytes, shares in-flight reads, and prevents late previews from replacing the currently selected photo.
- Annotation coalescing releases obsolete document snapshots with their history commands while preserving the original gesture's Undo target after intervening edits.
- Content-Aware Scale rechecks its document and active gesture after the busy yield, and retires an unpublished layer instead of reporting success when the history commit is refused.
- Quick Mask now stays with each open document tab, so switching tabs restores that document's selection or layer paint destination.
- Native Library projects restore their exact written pixels: PNG samples are decoded directly instead of through a premultiplied Canvas2D round trip, which corrupted colour beneath low and zero alpha.

- Effect fades and selection-constrained effects now use premultiplied interpolation to avoid hidden-colour fringes when alpha changes, while preserving the exact original and adjusted pixels at zero and full coverage. Selections follow the displayed geometry of scaled and rotated layers.
- Native projects with unknown effect operations or malformed nested parameters are rejected during admission with a reason, before the data can crash the renderer or inspector.
- Diagnostic exports now retain fixed codes and summaries, recognized error families, HTTP(S) scheme, bounded build identity, and browser family/major version. Raw messages, stacks, filenames, hosts, paths, query strings, and fragments are discarded before retention; local notification messages remain available. Opening notification history moves focus into its actions, and clearing history closes the panel and returns focus to the canvas workspace.
- Static releases now require successful CI for the exact selected commit and run the shipped standalone browser suite against the artifact that will be published, preserving the existing privacy, bundle, and offline checks.
- Document memory estimates now count RGBA8 layer masks at four bytes per texel, matching their GPU allocation. Selection storage remains counted separately from its retained CPU buffers.

- Gaussian blur preserves constant color and alpha exactly, including opaque float documents on Mac GPUs, so Creative Partner can finish checking and Keep those drafts without an erroneous proof refusal.
- Whole-document canvas resize, crop, scale, flips and quarter-turns preserve active selections, perspective placement and editable text/vector content. Raster sources and masks use checked staging and reversible resource snapshots; transformed text remains editable in place.
- Text editing preserves insertion styles and paragraph styles through replacements, splits, joins and Unicode grapheme changes. Inline and Properties editors capture native input intent, keep exact styled draft Undo/Redo, and retain a refused draft while its document and layer remain selected.

- Cloud backups with unreadable historical project details remain visible with a Delete-only action. Successful deletion removes the unavailable card, and failed cleanup stays retryable.
- Switching Cloud backup accounts refuses a pending operation owned by the previous account without exposing its details or looping on retry.
- Cloud backup consent is bound to the signed-in account and the current project. Older unbound backup settings require explicit re-enabling, and downloading a cloud project keeps the new local copy on this device until backup is enabled.
- Cloud backup retries preserve the exact operation after a lost response, stop on account or consent changes, and keep failed cloud deletion cleanup visible and retryable. Controls wait for the backup state to be known before promising that a snapshot stays on this device or allowing a conflicting project deletion.
- Agent Run whole-document flips and 90° rotations preserve raster sources and layer masks through Undo and Redo, and stop with recovery required if exact resources cannot be restored safely. Geometry requests must identify one exact whole-document operation.
- Agent Run preserves an in-progress result review for the exact committed geometry edit, avoiding a false recovery warning after dimension changes. Stop and document replacement still retire stale reviews.
- Resource-backed Undo and Redo verify the published document and history cursor against the restored resources. Failed replay restores the previous state where possible and preserves recovery evidence when the outcome is uncertain.
- Levels Input and Output sliders now keep pointer and keyboard gestures in Undo history, preserve the original value on track jumps, and leave unrelated drafts unchanged when a constrained adjustment does nothing.
- Ask can prepare a fresh Keep review after Stop followed by Continue or after cancelling Mark Area, while an in-flight Keep retains its settlement and recovery state.
- Mask painting now falls back to complete resource snapshots when GPU tile formats differ, preserving Undo on float-capable renderers.
- Ask keeps its modal focus boundary while loading and after a load failure; Back to Editor and Escape remain available without reloading unsaved work.
- Local recovery and one-store Library operations close their IndexedDB connections after synchronous transaction failures instead of leaving the connection or recovery queue stuck.
- Creative Studio pauses preview generation after an uncertain GPU cleanup and re-enables it only when a new renderer generation is available.
- Direct Selection keeps the original grab offset when dragging vector anchors or handles away from their centers, including zoomed and transformed layers.
- Displayed-preview inspection clears stale frame proofs, pending captures, and waiting requests when the renderer loses its context.
- Follow This Edit preserves Stop and recovery states through late completions and keeps History selection locked when the session needs recovery.
- Agent Clear Selection refuses masks that exceed the exact-byte verification budget before starting an edit. Undo memory accounting charges retained selection buffers once and conservatively includes resizable backing capacity.

- Property sliders and the **Adjustment/filter opacity** control now record keyboard changes in native History. Held-key adjustments form one undoable gesture, and pointer edits preserve the value from before the gesture.
- Ask can open **Review a Series** from Activity or from a kept result (“Do the rest like this”). The Series launcher starts with empty project and saved-example choices and prepares nothing until asked; saved series reviews reappear in Activity after a reload as inert recovery reviews.
- **Follow This Edit** now lets the next request continue from the adopted manual direction: the words you typed are preserved and rebound to the current photo instead of staying disabled.
- The Context body shows exactly one **Back to Conversation** control.
- Series review adds **Choose a Neutral Area** on the exact inspected source: draw or resize the rectangle with the pointer, handles or arrow keys, type exact coordinates, and confirm with “I know this area should be neutral.”; at least 256 reliable samples are required, and a target can keep its own color mood instead of matching the kept example. After a series Keep, **Review Remaining Photos** again offers targets that were never started or failed without publication.
- Creative Partner Context can **Forget** one project’s companion context: an explicit confirmation names what stays (photos, saved versions, the project and its standing brief), and the outcome reports how many saved records and companion previews were actually removed. Other projects are unaffected, and a reopened project states the forgotten state instead of showing an empty list.
- A saved context record can now be used live without changing durable state: **Use for This Edit** for a saved written intention, **Mark Resolved** for a saved unresolved choice, and **Use as Project Instruction…**, which previews the exact resulting project-brief lines before writing them through the canonical brief path.
- **Delete Saved Direction** is now honest about preview bytes: a direction that created its own preview deletes that preview in the same transaction, and a direction whose reference is saved or referenced independently keeps the image and says so. The broad Delete Reference cascade is unchanged.
- When the optional Ask workspace chunk cannot load (for example cold and offline), the editor and unsaved work stay usable behind an **Ask Could Not Load** notice with **Back to Editor**; nothing reloads automatically.
- A **partial draft** (some clauses supported, some not) can now be kept: **Keep Supported Changes** publishes exactly the supported subset as one reversible edit, and the result stays a Partial Draft with the unmet clause visible. Comparing two treatments and choosing a favourite no longer demotes a complete draft; the ordinary **Keep** is offered for the chosen favourite.
- When another tab deletes a saved direction or forgets a project whose context is included in Ask, the pending Keep is withdrawn with an announced reason and the unsent words are preserved.
- Series **Keep** now actually saves the selected drafts as Library versions (the final Keep staged its version at an identity the Library refused), and preparing a series no longer fails with “needs source” when the editor had discarded a duplicate Ask session.
- Ask’s composer, send control and Keep are reachable at every real viewport, including 1440 × 900, 900 × 900, 320 × 720 and 200 % zoom; the floating Jobs launcher no longer sits over the Ask column. Focus returns to the real Ask entry after the workspace closes.
- The command palette’s curated synonyms and the approved-mask authority now load on first use instead of at boot.
- Deleting a project while offline on a freshly installed standalone build now commits: the series-draft cleanup that needs an on-demand chunk is journaled as a retryable cleanup (offered by the Project cleanup notice) instead of refusing the delete.
- Hosted **Sign out** no longer crashes into the error page; the **Sign out of this browser?** choice, including **Erase local workspace and sign out**, opens again.
- In a build without Agent Run, the command palette no longer invites you to “describe a change in Ask”, and Creative Studio no longer offers “Draft This Direction as an Agent Run Goal”.
- On the model route, a correction with new wording now asks for a revised sharing review that names the new words and the remaining allowance; the request sends the correction’s own wording, and its review settles the correction’s clause. A proposal the remaining allowance cannot fund is refused with that reason before any review is shown; spent counts never reset or refund.
- A request whose every clause is unsupported now says so and offers the guided route instead of asking a clarifying question.
- After **Stop Remaining Series Work**, **Use Saved Example and Review Remaining** offers every target the Stop truthfully cancelled; only targets whose publication is genuinely uncertain stay blocked until reconciled. A draft interrupted mid-render reads as cancelled.
- Ask shows the real progressive state: the full-resolution displayed draft labelled **Draft Preview** while **Checking Draft…**, with Keep unavailable until the exact frame settles. After a Keep, the decision area shows **Kept. You can continue from this version.** with a change summary, withdrawn on Undo or a source change. A draft withdrawn by a context change states that reason once, and the Ask header compacts on short viewports so its controls stay pressable.
- Frozen protection is now qualified at 3 MP on both backends after proof accounting was measured per path; no memory ceiling changed.
- On the model route, **Stop** and cancelling a sharing review now keep the settled draft on screen: **Continue** lets you correct that very draft, and the correction is what is sent. When the three model draft attempts are spent, Ask says the allowance is spent instead of offering a sharing review it could not fund.
- Ask now accepts a pristine 12 MP or 24 MP photo (up to 6000 px on an edge) for whole-photo exposure, brightness/contrast, temperature and vibrance requests. The draft streams over bounded tiles behind the labelled **Draft Preview**, and Keep waits for the exact frame, which takes several seconds at these sizes. Regions, protected areas, clarity/sharpen/blur and already-edited photos keep the 3 MP limit and say so.
- After keeping a reviewed local correction, **Protect This Area** keeps that area’s kept appearance as an ongoing constraint: later whole-photo and local corrections are compiled and checked against it, a newer proposed appearance is shown before it can be adopted, and the protection is released only explicitly. Up to three reviewed areas can be kept on one photo, each as its own masked adjustment, with native Undo and Redo restoring byte-identical canvases.
- When Ask carries an unmet clause from an existing brief, the earlier clause stays listed under **Still to Address** and the new draft is keepable. **Withdraw** removes just that clause. Carried clauses do not count against a request’s eight-clause limit.
- On short desktop windows (640 px tall or less) Ask presents as a sheet over the canvas, so its header controls stay pressable instead of scrolling away.
- Releasing a protected area — with **Release Protection**, or through a native Undo that removes the appearance it names — is announced in the protection block, as is adopting a newer protected appearance. **View Photo** is offered only where Ask covers the canvas.
- The Jobs inbox now closes from its header control while a batch is running. Icon-only controls inside automation surfaces no longer lose a click during the batch runner’s tab transitions.
- On desktop windows between 641 and 800 px tall, Ask’s header, decision area and composer now compact so every header control stays pressable, while Ask keeps its column beside the photo.
- A request whose wording asks for more than eight changes is refused with its own sentence naming what to do, instead of the resource-limit message.
- A **Cancel** taken on a running batch is acknowledged at once and survives the job settling underneath it; a cancel the runner outran is recorded on the finished job with *This batch finished before the cancel applied. Nothing was cancelled.* Keyboard users can now answer that confirmation while a batch runs.

- **Ask** opens a persistent editing conversation from the Hub or editor. Choose **Guide Me**, **Work With Me**, or **Finish for Me**, review reversible local drafts, and continue after Keep without restarting. Reviewed regions, comparisons, and return to manual panels preserve the request; specialized Agent Run workflows remain available through a guarded advanced handoff.
- Project deletion now preserves a visible, retryable cleanup notice when the project was removed but its prepared series drafts could not be cleaned up. Retry targets the captured draft identities and cannot delete a newly recreated project's work.

- Agent Run now supports a continuous on-device photo-editing session: preview a summer-evening treatment, mark a region, refine its warmth while preserving the chosen background, and **Keep** the exact result as one undoable edit. Further corrections reuse the owned layers, and stale photos or unavailable graphics resources refuse the edit while preserving the draft.
- **Light Balance** adjusts the relationship between a reviewed region and its surroundings. Warmth refinements retain the displayed exposure settings before or after Keep. **Explore Directions** checks actual rendered alternatives, retains up to three choices, and separates audition, Compare, and **Use as New Reference** from Keep.
- Agentic builds add reviewed visual planning with the existing browser provider controls: inspect the exact image parts, explicitly send one request, and audition only supported typed proposals. A separate result review presents advisory observations; it does not apply an edit or retry automatically.
- Explicit project examples retain bounded local previews and offer **Use Saved Temperature**. Saving preferences is a separate choice; Undo withdraws their influence even after the workspace closes. Examples can be inspected, deleted, and reused after reload without sending them to a provider.
- Preview a kept look across a project contact sheet, review bounded exposure and temperature adjustments for each photo, exclude exceptions, and run exactly the accepted selection with saved versions. Stop preserves completed results; **Put Back** checks the current saved head before restoring. Remaining photos require fresh plans, review and acceptance in a new job.

- Library version restore now checks reviewed head/version identities and open editor state inside its write transaction.
- Failed document-resource Undo/Redo hooks preserve the history cursor when publication has not occurred.

- Imported 3D LUT adjustments now interpolate colors explicitly in the shader, correcting hardware-filter rounding differences exposed by Metal GPU rendering. Domain clamping and alpha remain unchanged.

- Automation CLI startup is faster: AI Treatment proceeds when the editor's canvas actions are ready, and edit/smoke commands load the image decoder only when an image is supplied. Existing URL, redirect, credential, and image-validation checks remain in place.

- On the on-device planner seat, a look you kept on one photo can now run across the rest of its project. Keep a result on a photo that belongs to a project you started from an Assignment, and Agent Run offers **Do This to the Rest**: it names how many other photos can take the same look, names every photo it will skip and why — already open in a tab, no saved snapshot, five saved versions already, not enough room — and asks once. **Do this to the other 5** is the whole permission: it covers exactly the photos you were shown, in the order you were shown them, it is gone if you reload, and it grants nothing to any later run. Each photo that runs gets a Library version of its current state *before* it changes, and a photo that cannot be given one is skipped rather than changed. It is on-device only and never leaves the tab — provider seats keep the existing “Apply This Result to More Images” offer exactly as it was, and so does any run without a project Assignment, an unfinished goal, or a look that cannot be replayed whole.

- The app installs about 100 kB less. The **AI Treatment**, **Full Project Request** and **Local Region Cleanup** workspaces, and the OpenAI-shaped mock harness in the Automation panel, are no longer downloaded when the app installs or on every update — they arrive the first time you open one, and your browser keeps them afterwards. The honest cost, because there is one: a **cold first open with no network** now says the workspace could not load, where before it would have opened offline. One online visit is enough, and after it nothing changes. Local Region's own engine and the Batch Treatment matcher already worked this way.
- On the on-device planner seat, **Circle It** can now match a region locally before you adjust it. Draw a ring around the area and GIMPshop Web paints that outline immediately; press **Find Local Match** and the on-device model — one look at the picture, no network — offers **Subject**, **Background**, **Skin Estimate**, and, when you asked for sky, **Sky Estimate (Experimental)**, each showing how much of your ring it covers. **Keep Ring Selection** is always there and needs no model at all, so a cold or slow first load never traps you: the ring stays usable throughout. Choosing a candidate only changes what the preview shows; **Use Selected Region** is the one press that turns it into an ordinary, editable selection, and pointer-up never accepts anything. If you name a region in the goal box instead — “brighten the subject”, “darken the background”, “warm the sky” — the composer offers the same review once your typing settles, and only for a document this device could actually read. **Face** is refused rather than guessed: the model has no face class, so it points you at Subject, Circle Region, or the selection you already made, and when you have a selection it says plainly that it is using yours. Nothing leaves the device, no gesture approves anything, and provider seats are unchanged — there, none of this appears.

- On the on-device planner seat, the same on-device checks now speak in two more places. **On the editor canvas**, once you have explicitly chosen the on-device planner as the Agent Run source and still have that choice, a small **Guard** line describes your own last hand edit: what the pixels did between the committed state before it and the committed state after — “Guard · Highlight clipping increased 2.4%.” — or, when the checks ran and found nothing, “Guard · Measured. No check reported a movement.” A check that could not be measured says so on its own line rather than reading as clean, and “this edit was not measured” now appears only when nothing could be measured at all. The line describes the edit you committed; it never describes the photograph, and this release renders no correction control beside it — the one button is **Hide `<condition>` notices for 7 days**, which expires on its own and can be cleared with **Show All Guard Notices**. **In Jobs**, a finished batch can carry the same eight readings per target, unsure ones first, at most eight rows with an exact overflow count. Neither surface keeps, reverts, retries, reorders, or flags anything: the job's outcome sentence and its verification badge are exactly what they were. Nothing leaves the device, and provider seats are unchanged — on a provider seat the Guard is not there at all.

- On the on-device planner seat, the photo now says what an agent frame did to the pixels before you approve it. While a proposal or plan is showing on the canvas, a **Frame suggestions** line beneath the frame chip carries at most two measured readings of that exact frame — “Printer — Highlight clipping increased 2.4%. Protect.” — taken on this device by comparing the committed photograph with the frame you are looking at. Moving the strength handle re-measures the frame you moved to, and a position that no longer clips has nothing to say. The readings are advisory and carry no control of their own: they never keep, revert, rewind or approve anything, and **Approve** is still the only press that applies a frame. Checks that could not be measured say so rather than reading as clean, and the first release speaks only about clipped highlights and shadows — every other check is measured and shown in detail, but stays out of the two-reading line until its accuracy has been separately established. Nothing leaves the device, and provider seats are unchanged.

- On the on-device planner seat, a refusal can now offer something. When the planner cannot place a qualitative goal — "Make it pop somehow." — the refusal stays exactly as it was, redirect and all, and a small **Try These Options** group appears beneath it with two to four shipped local Looks chosen by an exact word table in the app. Hovering one, or moving to it with the arrow keys, shows it on the whole canvas and changes nothing; **Enter** on the option you are looking at (or the **Approve** button beside it) applies it as one ordinary undoable edit, and on a phone the first tap previews while a second tap on the same option approves. One edit per refusal: the group closes afterwards and Undo works normally. If the document moves while you are looking, nothing is applied and the group says so. Provider seats are unchanged — the group is not there at all.

- On the on-device planner seat, **Circle It**: select a region with the Marquee, Lasso, Wand, or an accepted Select Subject/Background candidate, then ask Agent Run for an ordinary adjustment (“Add an exposure adjustment with exposure 0.4.”). Instead of refusing because a selection is active, the photo now shows the exact result — a duplicate of the layer, masked to the region you drew, carrying that adjustment — and one labelled **Apply to Selection** commits it as three ordinary History steps you can undo one at a time. Nothing is written until you press it, the preview is the real masked composite rather than an outline, your selection stays live afterwards, and provider seats are unchanged: the door is keyless-only.

- On the on-device planner seat, an empty Agent Run intake now offers **Look**: one press measures the photo you already have open — on this device, nine tiles and one whole-image reading — and puts at most three numbered marks on the photograph where it measured them. Each mark names a shipped correction and the number behind it ("Highlights are clipped 9.0% in the upper left. Preview Auto Levels for the whole active photo layer."). Hovering, focusing, or a first tap **previews** the correction on the real canvas and changes nothing; a second, separate press applies exactly what you were shown, as one ordinary undoable step, and then measures the result and says whether it matched. Look offers a correction only when the document is one unlocked, full-canvas photo layer — otherwise it says so instead of guessing — and it never claims to recover detail that is already clipped. Nothing is sent anywhere, and provider seats are unchanged: the button is not there at all.
- On the on-device planner seat, the photograph also points at what an agent edit changed. After an edit is applied and reviewed, the change comparison the result review already computes is reduced to at most three **change hotspots** — the connected regions that actually moved most — as numbered marks captioned with the largest movement honestly measured (“Change hotspot 1 of 2. Luminance +6.0%.”), never as a defect, and one smooth whole-image edit shows one mark rather than three invented ones. Activating a mark opens the ordinary Pixel Provenance reading at that point with the agent step that made the change named beside the real render stage it created; if anything has moved since, that line is simply absent. The marks retire with the frame they describe and no tap on one ever changes the document. Provider seats keep exactly the post-commit review they had.

- On the on-device planner seat, Agent Run can now run **Instantly**: choose "Run Instantly" before the goal and it saves one Library restore point, then applies up to four supported local edits without pausing for a preview between them, each one a normal History entry you can undo. Provider runs and the ordinary Ask posture are unchanged; a persisted "Ask" policy on any of those edit classes keeps Instant unavailable, and "Ask before each edit" is always one press away.
- While an Instant window is live, the photo's chip shows **Run history** — "N agent edits · undoable · hold to compare". Press and hold the chip (or hold **\\** anywhere in Agent Run) to see the photo as it was before this window; release to come back. "Rewind to This Point…" is a two-press confirmation that undoes the agent's own edits and leaves them in Redo. History rows made by the agent carry an "Agent edit" badge.
- On a phone, the run-history chip opens the same non-modal peek as a review, with **Keep** as the primary control and the Ask exit beside it.
- Keep now keeps its confirmation: the acknowledgement no longer disappears twenty milliseconds later under the auto-save's "Saving a local recovery checkpoint…" line, on the phone strip or the desktop result card.
- An Instant run saves exactly one Library version, not two, so it costs one of the five restore slots and never reports a protected run as unprotected.
- On the on-device planner seat, a previewable Agent Run proposal now carries a **strength handle** on the right edge of the photo. Drag it and the real canvas follows — every position is the exact edit re-derived and re-checked, with its concrete values shown beside the thumb and nothing written to the document, History, or a receipt until you let go. `0%` is this setting's own neutral value, not "put it back", and the copy says so. Keyboard and screen-reader users get the same control: arrows move it a percentage point (ten with Shift), Home and End reach the ends, Enter applies exactly what is displayed, and Escape restores the proposal and applies nothing. On a phone the strip above the status bar carries an **Apply 65.7%**-style button that names the value it would apply. If your device cannot render a live frame quickly enough, or the photo is very large, the handle steps aside and the fixed Compare Options remain. Runs that use a provider are unchanged, and applying a value different from the one proposed still needs an approved plan step behind it.

- On the on-device planner seat you no longer have to invent a number to ask for something ordinary. "Make it a little warmer.", "Make it sharper.", "Add a touch of vignette." and ten other direction-only phrasings across six actions now offer a plan whose one edit uses this app's own **shipped preset** values — the card shows the preset's name and every concrete number ("Warm slightly — shipped preset values · temperature 0.18 · tint 0.04") before you approve, and approving runs exactly those values as one undoable edit. The planner picks only the preset's name; the numbers are fixed constants this app ships. Six starters were rewritten to match. Everything else still refuses honestly: a number you did type is never replaced by a preset, a bare action word with no direction refuses, contradictory directions refuse, a goal naming a region ("warm only the background") refuses instead of treating the whole photo, and "Make it more vivid." still refuses because nothing here can measure colour saturation afterwards. Runs that use a provider are unchanged.

- On the on-device planner seat, an Agent Run proposal you can preview now appears on the photo itself the moment its review card opens, instead of behind a **Preview** button that rendered a small thumbnail. The canvas shows the exact edit that Approve would apply, labelled “Showing on canvas · Not applied”; nothing is written to the document, History, or a receipt until you approve, and choosing **Committed canvas** puts the real image back. On a phone the review sheet shrinks to a strip above the status bar so the photo stays visible and reachable while you decide. Runs that use a provider are unchanged.

- Scopes no longer plot fully transparent pixels as opaque black. Erasing a hole, opening a transparent PNG, or nudging a layer off-frame used to grow a false black floor at 0 IRE in the waveform and parade; alpha is now treated as coverage, so transparent areas contribute nothing and partial alpha contributes proportionally.

- **Auto Levels**, **Auto Color**, **Auto Contrast**, and **Auto White Balance** no longer do nothing silently when an adjustment layer is active. They now say why the histogram is unavailable instead of leaving a blank graph and an unexplained no-op.

- Painting with a mouse or a non-pressure touch device now uses the full configured brush size and flow. Devices without real pressure report a 0.5 sentinel that was being read as genuine half pressure, so every such stroke painted at half strength against a cursor ring drawn at full size. Stylus pressure is unchanged.

- The status bar now says when strokes are going to the Quick Mask selection rather than to pixels, and the on-canvas text editor hides the committed layer while you edit so you no longer read the old text through the new draft.

- Library size figures now include archived version tiles, and deleting a project frees its bytes immediately instead of at the next page load — so the storage number that blocks a save matches what deleting actually reclaims.

- Agent Run's trust dial no longer offers a grant that the saved operation policy would override, and it discloses every allowlistable class. A provider-key "forget" that fails to write now says so instead of reporting success.

- Keyboard: Curves accepts a keyboard route to create a control point, the Layers panel honors the Left/Right/Home/End contract its treegrid markup advertises, and the History timeline is one roving tab stop instead of 121 stops that each previewed the whole canvas on focus.

- Project details now include a device-only **Standing Project Brief** and bounded **Settled Decisions** ledger. A deliberate **Brief the Agent** gesture copies screened, visible context into the ordinary unsent Agent Run goal, or into its local brief inbox when the workspace is busy; it starts no run, grants no consent, and adds nothing to Cloud backup or portable project archives.

- Agent Run can now show a **ghost run** before you start one: a keyless, on-device preview that plans the goal you typed and stages every previewable step inside a disposable branch, so you see the storyboard of what would happen without spending a turn, sending anything to a provider, or changing your document. If any step of the plan cannot be previewed, the whole ghost refuses rather than showing a partial result, and the preview is discarded whenever the goal or the document changes.

- **Jobs** now honors an optional durable local not-before floor, rechecks it during the claim transaction, shows **Starts no earlier than…**, and offers **Start Now** to clear it. A floor is never a punctuality promise: local execution still needs an open browser tab and may be delayed by background throttling or device sleep. It grants no consent, so permission- or review-bound work still parks. Records carrying the new exact-decoder key are not rollback-readable by older builds, which reject the unknown key rather than running the job under weaker semantics.
- Project Hub selections still do not transfer into Agent Run. The Agent-side project-scope pill and recipe-project preselection are now implemented behind an unwired optional handoff, so they remain invisible until a later lane supplies a correlated scope; no batch target list is carried, narrowed, or queued by this change.

- Agent Run's plan-scoped preview consent now has a segment-scoped sibling for interactive runs: reviewing an exact preview mid-segment can grant consent for a bounded number of further visual observations without a fresh checkbox each time, tied to the exact document, run, authority profile, provider, and transport it was granted under, and it expires with the segment, on any of those changing, past its own age bound, or when its allowance runs out — whichever comes first. Unticking the primary consent checkbox now also revokes a live segment-scoped grant instead of leaving it active for the next preview.

- Agent Run now offers optional **Local Reference Descriptions** after its primary preview action. It can inspect prepared previews, bounded Library thumbnails, local PNG/JPEG/WebP files, and closed Run History outcomes without sending attachment pixels; only a description the operator explicitly adds to the editable goal can travel with that goal, under the existing preview and consent flow.
- The Project Hub now has a **Review** section that gathers local Jobs needing attention and parked Assignments into one oldest-first list, states what remains unresolved, and opens the existing Agent Run or Jobs surface without making the decision in the inbox.

- Agent Run’s provider-request, receipt, and local Jobs-checkpoint boundaries now preserve checked repair accounting: an exact proven revert is exempt, and up to eight failed attempts per run return their edit allowance. The live repair path uses its opaque one-use checkpoint proof, and an approved Plan step is restored only when its exact in-memory cursor identity still matches; ordinary, asserted, ambiguous, or unpaired reverts remain charged or are refused.

- Agent Run now reports when a build's provider-tool cap makes Plan Mode unavailable instead of silently withdrawing it. A rate-limited request now says that the run stopped, that no further request will be made automatically, and that trying again requires a new exact preview. BYO-key browser runs also require a fresh arming gesture after a run finishes or stops instead of carrying the earlier acknowledgement into a new run.

- Agent Run’s layer-mask refusal now explains that the local goal must name both the exact operation and the active-layer target, with an accepted example instead of an unexplained “explicitly requested” requirement.

- Agent Run now accepts “add a mask from the selection to the active layer” as the same bounded selection-mask request as “from the active selection”; the mask’s Add/Create command and active-layer target must now belong to that same direct clause, while articleless selection phrases, other mask operations, region-review routing, and live selection/layer checks remain refused or unchanged.

- A provider-free task-success benchmark now defines 12 deterministic image fixtures and 28 closed agent tasks without claiming a score or shipping benchmark code in the app.

- The on-canvas **Liquify** brush ring now updates immediately when its size changes, and pressing **Enter** to commit a **Pen** path now uses the current foreground and background colors instead of colors captured before a swatch change.

- Saving a **.gimpshop** or **.ora** project no longer alters the colour of semi-transparent pixels. Layer pixels were encoded through a 2D canvas, which stores colour multiplied by alpha, so a soft brush edge, a feathered mask, or anti-aliased text lost colour accuracy on the way to disk — up to sixteen values per channel at very low opacity, and total colour loss below that. Projects are now written with an exact encoder, so reopening one returns the pixels the editor had. Files saved before this keep whatever was written at the time; re-saving them repairs nothing that is already lost.

- Exporting a **PNG** at full size with transparency is likewise exact now, and the files are usually slightly smaller. Scaled PNG exports are unchanged.

- The undo history's memory budget now counts selection masks. A selection stores one value per pixel, so on a large document a single selection state can be tens of megabytes — and the budget that decides when to discard old undo steps was treating them as free. Long selection-heavy sessions could therefore hold far more memory than the limit suggests. The **Est. memory** readout in the performance HUD and the per-tab memory figure were under-reporting the same thing, and now report it correctly.

- The **Canvas Size**, **Image Size**, and **Content-Aware Scale** dialogs no longer reset a half-typed width or height when an adjustment or opacity slider is dragged behind them. The dialogs re-seed from the document when it is opened or resized, as intended, rather than on every frame of a drag.

- Pressing **A** now selects the **Direct Selection** tool. The shortcut has been listed in the keyboard-shortcut help dialog since the tool shipped, but no dispatch branch honored it, so the key did nothing.

- The keyboard-shortcut help dialog's **Tools** section is now listed in toolbar order, so **Bucket Fill** appears before **Gradient** exactly as the toolbar shows them.

- Each tool's name, shortcut, toolbar slot, and behavior are now declared once instead of being restated for every surface that needs them. That fixes a drift nothing was catching: the status bar and the menus disagreed about the **Bucket Fill** tool's name. The status bar keeps the shorter **Bucket** readout, now as a declared choice rather than an accident.

- **Batch Treatment** now downloads its local project matcher only after **Start Batch Treatment** is chosen, then retains it in the browser runtime cache for later offline use. A cold-offline first open fails inside AI Treatment with retry/back controls and cannot freeze a match set, contact a provider, or change a document or job.

- **Creative Studio** adds a full-stage local planning workspace for a brief, local-only references, three explicit visual directions, exact preview approval, and a separate **Create Editable Document** action. That human-only action creates one fresh dirty, unsaved editable tab with empty History while retaining the source tab; nothing is stored, synced, uploaded, or exposed to Agent Run.

- Local segmentation now distributes only the two LiteRT runtime pairs the app can actually select. Compat and default-browser behavior are unchanged, while the unused threaded and JSPI payloads are removed from the shipped artifact and its emitted-JavaScript budget; a device's selected first-use download is unchanged.

- Healing now performs one checked, bounded spot per click. Automatic and Alt-click sources both respect the selected Layer/Merged sample space, use only regional readback/upload, and reset source/alignment after the spot.

- Red-eye removal now keeps exact regional tile history; Frequency Separation was removed until its complete checked workflow is ready.

- **Select Subject, Select Background, and Select Sky** now create an ordinary, editable document selection only after a local on-device preview and explicit **Use Selection** click. The candidate preview composites transparent source pixels over a checkerboard before drawing its blue selection tint. **Remove Background…** follows that reviewed Subject selection with a separate mask confirmation, produces the existing reversible Add Mask from Selection History step, and safely cancels if the document, canvas, layer, selection, or backing store changes.

- Saving an opened GIMPshop project now keeps its on-disk destination across tab switches and rejects a stale Save and Close confirmation if its document or file permission changed. Save, tab changes, and close requests wait for every active canvas gesture or deferred edit to settle, preserving the exact pixels you reviewed.

- History can now save hand-created adjustment layers, layer effects and their final tuned values, and single-layer visibility, opacity, or blend-mode changes as a reusable device-only recipe. Repeated tuning of one node collapses to its final full value; unsupported, multi-layer, local 3D LUT, or mismatched steps block the whole capture, and replay still passes through the ordinary reviewed automation gates.

- **Agent Run’s Gemini effect calls are now declaration-compatible** — hosted Agent Run can add a default effect, change its opacity, toggle it, or remove it through Gemini’s compact lifecycle grammar. Detailed effect tuning remains available in the local editor and its existing closed parser; unsupported provider arguments are rejected instead of being silently rewritten.

- **Local tonal controls are more exact and editable** — Gradient Map now preserves a bounded 2–32 stop colour ramp, including each stop’s opacity, when saved and reopened; Curves points can be keyboard-adjusted or deleted without resetting the whole channel; and **Select Luminosity** uses continuous linear-light coverage.

- **Local 3D LUTs** — Import a bounded `.cube` lookup table through the browser picker and apply it as an editable, non-destructive color effect. LUT payloads remain document-local, content-addressed by their cube/domain/sample semantics, re-verified in archives, recovery, and Library snapshots, excluded from reusable Looks, and unavailable to Agent Run or provider transfers.

- Text layers can now use fixed layout boxes with wrapping, clipping, and deterministic auto-fit, while still returning to legacy point text when needed. Named layout frames persist with projects and follow canvas resize, crop, flip, and rotate history operations without affecting artwork.

- Primary and destructive actions now use contrast-safe semantic fills without muting a chosen Accent color. Field controls have a clearer boundary in both themes, Curves and Histogram marks remain legible in Light mode, and the canvas now keeps its solid theme surround outside the document while compositing transparency over the checkerboard in linear light.

- Agent Run can now apply exact opacity and visibility edits to a fully transparent canvas without first demanding an impossible pixel measurement or falsely reporting that the document changed. When an image-dependent measurement is genuinely unavailable, the on-device planner stops after one local check with actionable local copy instead of repeating the same review or mentioning a provider.
- Agent Run proposal review can now show a local-only, advisory reminder when a matching reviewed local change was previously kept. The reminder never approves, alters, or runs the current proposal.

- Agent Run’s narrow workspace is now a real modal sheet: even a cold first open shows a focusable, cancelable loading surface; opening moves focus to the current task; Tab and programmatic focus stay inside; nested dialogs and menus keep their own focus; background editor controls are inert; unhandled Escape or Close restores the exact launcher; and the live run, focused control, and draft remain intact across the 899/900 px breakpoint. The Close target and focused decision headings now retain a visible, touch-sized affordance.
- A fully finished, settled Agent Run can now be saved as a versioned, device-only Procedure Skill under an explicit local name. Saving stores only parser-admitted symbolic source—never the run ledger, goal, pixels, bindings, preview, consent, or authority—and a separate **Review Saved Skill** gesture reopens the verified version with empty role bindings and the full Reviewed Procedure preview/review gates.
- Standalone installs no longer misclassify a boot-time Jobs/checkpoint module as Agent-Run-only. The Project Hub can now reload offline after an ordinary first visit, while the real Agent Run workspace and replay code remain downloaded and cached only after first use.
- Agent Run’s local **Compare Options** decision now replaces abstract strength thumbnails with one focused preview, **Subtle / Proposed / Strong** choices, and the exact registry-backed values each option would stage. Each option set is rendered atomically against one exact document/history/generation witness, capped at 1 MB, and consumed once; choosing still applies nothing, while approving a different value drops any matching plan proof, standing preview consent, and expanded allowance before ordinary one-at-a-time checks run.
- Resizing across Agent Run’s docked-column and narrow-sheet layouts now preserves the same live run, including its goal, pending review, journal, and receipts, instead of silently starting over.
- Agent Run now keeps **Prepare Exact Preview** directly after the goal on its first screen, with the optional Plan Mode safety envelope available in a compact disclosure instead of pushing the next action below the sheet fold.
- The on-device Agent Run starter list now surfaces five shipped multi-step creative plans—Warm Vintage, Punchy Contrast, Black-and-White Tone, Warm Soft Portrait, and Background Mask + Vignette—while keeping the fifteen single-edit starters in a compact secondary disclosure. Choosing any starter still drafts only; it grants no preview, consent, plan approval, or edit authority.
- Agent Run plan review now includes a **What will change** storyboard before approval: shipped local predictions name the likely direction of measurable changes in plain language, while steps without an honest prediction promise a result check instead of guessing. Predictions remain advisory and never approve an edit.

- **Agent Run now states the authority and privacy it actually uses** — plan approval shows the
  exact plan-scoped edit, turn, and visual-check allowance before the gesture, and live meters plus
  consent follow that allowance afterward; only the exact next listed step can use it, so plan drift
  returns to the ordinary four-edit cap. Hosted Gemini now identifies the hosted route, server-held
  key, and provider transfer details everywhere, while an on-device run consistently says that its
  goals, previews, narration, and observations stay in the browser.
- **Perspective transforms are fully reversible again** — corner, edge, rotation, and move drags now
  commit as ordinary History steps with exact Undo. Live perspective previews no longer freeze on
  their first frame, and linked masks, group effects, Reset, and Undo keep the correct pixels instead
  of occasionally replacing the backdrop with the mask.
- **Closing Agent Run no longer silently loses a live run** — every nonterminal stage asks before
  discarding its run, journal, and receipts while preserving edits already committed to History.
  **Focus Automation Panel** now opens the dedicated Agent workspace and focuses its real goal field,
  while **Show Automation Panel** continues to reveal the Inspector panel.
- **Constrained look requests fail honestly** — a composite request such as “Make a warm vintage
  look, but do not touch the sky” is refused instead of quietly applying only the first part of the
  look. Plan Mode now states that reads still pause, and Gemini Transfer Details accurately describe
  the consented image parts, measured feedback, and two-request-per-turn cap.
- **The agent can now see its own work** — after an edit, the agent receives the measured result
  (what changed, by how much, and how far it landed from its own prediction), so a follow-up
  attempt adjusts by the measured shortfall instead of guessing. Reviews can carry labeled
  before/after images, a change heatmap, and an optional close-up crop — and the consent prompt
  names exactly what would be sent, every time.
- **Plain requests reach the right tools** — "fix the white balance" or "brighten just the sky"
  no longer dead-ends: the agent has its full editing toolset on every turn, and a malformed
  attempt gets one corrective round instead of ending the run.
- **"Warm this up a bit" now plans cleanly** — qualitative requests become plan steps backed by
  shipped preset values (23 presets), shown concretely on the plan card before you approve; a run
  that deviates from the displayed values loses its plan and returns to step-by-step review.
- **Richer measurements behind predictions** — luminance histograms, shadow/midtone/highlight
  zones, white-balance and saturation estimates, and perceptual color difference (ΔE) now power
  the agent's inspections and its honesty checks.
- **Pen paths are now fully editable** — the new **Direct Selection tool (A)** selects anchors on a
  Path layer: drag anchors and handles (Alt breaks a tangent pair), nudge with the arrow keys,
  convert corner ↔ smooth, and delete anchors from the Inspector. Every gesture is one History entry
  with exact undo, and Escape abandons a drag without leaving a trace.
- **Photo actions take parameters** — 21 of the destructive Photo filters (Denoise, Oil Paint,
  Surface Blur, …) now open a parameter dialog before running, and the History entry records the
  exact non-default values you chose — the dialog shows you that entry verbatim before you apply.
- **Run receipts list what was left out** — when a mixed request runs only its supported parts, the
  receipt (and its Markdown export) now carries a "Not Included" section naming each unserved
  clause and the plain reason, so the record matches what the plan card promised.
- **"Apply This Result to More Images" covers more runs** — runs whose edits are effects,
  adjustments, or layer-property changes can now mint a recipe for the batch lane (previously those
  runs refused with named blockers). Minted steps are replay-only: nothing a provider or an import
  can smuggle in.
- **(Hosted, when configured)** if the hosted control plane is set up and no dev companion is
  present, Agent Run offers **"Gemini (hosted service)"** as a run source, with full-detail consent
  copy — the service holds the provider key; this browser never does. Unconfigured builds are
  byte-identical to today's keyless behaviour.

- **Say what you want, almost anywhere** — the command palette now offers **"Plan this with the agent…"** for
  outcome-shaped requests it can serve; picking it drafts your words into the Agent workspace. Draft only — nothing
  runs without your review.
- **Mixed requests no longer die on one word** — "brighten this and crop to square" now plans the brightening and
  lists the cropping under "Not included in this plan — these stay yours", with a plain reason per item.
- **Six new one-sentence edits** the on-device planner understands: vignette, clarity, posterize, solarize, invert,
  sepia — and "warmth" now reads as colour temperature. (The "Sharpen with scale 1." starter was broken on arrival —
  `scale` reads as a spatial word — and is re-phrased.)
- **"Apply This Result to More Images"** — a finished agent run whose edits can be expressed as a recipe offers to
  carry them into the project batch lane, with every existing review step (project, targets, test photo, queue)
  unchanged. Runs whose edits cannot be expressed say exactly which edit blocks it.
- **(Hosted, not yet enabled)** the code for provider-backed agent runs through the hosted control plane is complete
  and inert: keys stay server-side, quotas are enforced before any dispatch, and turning it on is a deliberate
  operations decision documented in the deployment runbook.

- **The agent can compose a plan from your own sentence** — "Warm it up and sharpen." becomes one ordered,
  reviewable plan when every part of the sentence matches exactly one supported action; an ambiguous part refuses
  the whole goal, quoting the words it could not place, rather than guessing. Multi-step plans now begin with one
  bounded inspection step, and predictable steps carry an "Agent predicts" expectation the run measures itself
  against — which also makes **Undo & Try Again** reachable for multi-step runs.
- **Refusals now tell the roadmap why** — a declined goal's stored record carries the exact reason
  (unmatched, ambiguous, unsafe shape), visible in Run Insights.

- **Cmd/Ctrl+Enter now always does the next thing in Agent Run** — the chord performs the current
  primary action: before a preview exists it prepares the exact preview (local, free, consentless),
  once preview and consent are current it submits the run as before, and while a proposal waits it
  jumps to the review. It still does nothing while a dialog is open or when the primary action is
  genuinely disabled, and the cheat sheet documents both of its faces.
- **Agent Run refusals now redirect instead of dead-ending** — a keyless refusal notice gains a
  **Show What It Can Do** button that expands the Starters & Recent Goals disclosure and moves focus
  there. The refusal copy itself is unchanged.
- **Starters open by themselves on a true first run** — when the local run history is empty and the
  goal is blank, the Starters & Recent Goals disclosure starts expanded, once per session and never
  saved as a preference. Until a session's first preview, one quiet line under Prepare Exact Preview
  explains the model: "The agent works from an exact snapshot of your document that you see first.
  Nothing runs until you approve each step."
- **Predictions are attributed to the agent** — the proposal card's expectation line now reads
  "Agent predicts: …" instead of "Expects: …", the same voice carries through the Why-this-step
  disclosure and stored-run history, and a fail card in milestone review states in words that
  "Undo is the recommended answer for this card." (Its buttons deliberately keep their weights —
  the verdict is advisory.)
- **The agent's mode tab now says what it is** — the interactive tab is labelled **Interactive Run** in every build.
  It was previously labelled after a provider that is absent from the shipped keyless build, contradicting the
  "On-device" pill beside it. The tab names the mode; the run source keeps its own disclosure.
- **Multi-step "look" recipes now offer their plan without a checkbox** — stating a recipe goal like "Give this a
  warm vintage look." brings up the plan review card directly. Plan Mode becomes a preference that pre-expands the
  plan surface; approving on the card remains the only gesture that accepts a plan, and declining still never runs
  the recipe as loose steps (ADR 0013, amended).
- **Decision copy speaks percent, not basis points** — expectation lines and the repair card now read like
  "Agent predicts: median brightness +1% to +5%" and "2.4% short of the expected change", with every raw measurement
  kept under a collapsed "Measurement details" disclosure and in the receipts, which stay basis-point exact.
- **The mid-run primary button now takes you to the decision** — while a proposal waits for review it reads
  "Go to Proposal Review ↓" and hands focus to the proposal card, instead of pointing (disabled) at a card that
  moved below it.
- **Run Insights now reads every stored run** — runs carrying a checkpoint ledger or an outcome verdict were
  invisibly excluded from Insights; they are analyzed again, and a new **expectation counts** row reports how often
  declared expectations were met across stored runs (as counts, deliberately — never a percentage).
- **Plan steps that change the document say so** — mutating steps in the plan card carry a visible
  "· edits the image" marker; evidence images stack instead of shrinking when the workspace is narrow; and
  granting milestone deferral now states that a deferred edit missing its expectation is undone automatically.

- **Agent Run repairs its own failed edits** — when an Agent Run edit states an expected measurement and misses it,
  the result card now offers **Undo & Try Again** beside **Keep Reviewing**, showing exactly how far short of the
  target the measurement fell. Undoing an attempt returns the edit allowance it used, so another attempt costs a turn
  rather than one of the run's four edits, and the re-attempt still prepares a fresh preview for your consent. A run
  stops on its own once an attempt fails to get closer to the target, after three attempts at the same expectation, or
  after eight undone attempts, and it says which of those happened. Nothing is undone without your click unless you had
  already deferred review to a milestone. Every attempt, including the undone ones, stays in the run receipt and
  journal — a run that succeeded on its third try reads as three attempts, not as a first-try success.

- **Run receipts can no longer be forged into claiming less editing than they record** — a shared or re-imported
  Agent Run receipt could carry fabricated journal entries that raised the number of edits the receipt was allowed to
  contain, letting a receipt that declared no edits carry several and present the forged entries as proof. Receipt
  parsing now accepts that evidence only from a genuine completed undo of an agent edit.

- **Pixel Provenance Inspector** — Use **View > Inspect Pixel Provenance…**, then click an image pixel to see the
  GPU-rendered source, adjustment, style, mask, opacity, and backdrop-blend checkpoints that produced it. The
  read-only inspector ranks contribution by perceptual ΔE, collapses adjacent imperceptible stages until expanded,
  calls out the largest evaluated contributor, and labels values requiring a full-resolution spatial evaluation.

- **Canvas annotations** — Add a review note at an image point from View or the command palette, then edit, drag,
  keyboard-nudge, delete, or hide it without touching image pixels. Notes save in native `.gimpshop` projects and
  stay anchored through pan and zoom, while exports, flattened images, snapshots, history thumbnails, and Agent Run
  previews remain annotation-free.

- **Agent Run now ships** — the bounded local automation workspace is available in the built app for the first time: no API key, no companion process, no account, and no network request. It runs the on-device planner, which proposes an ordered plan you approve once and can undo like any other edit. Its code is fetched only when you open Agent Run, not at install, and works offline after the first open. Connecting Google Gemini remains a developer-only path and is absent from the shipped build entirely.

- **One-approval plan runs** — Plan Mode no longer requires the Review At Milestones dial or a session grant first: the plan review card itself, with its ordered operation-named steps, is the re-timing consent for exactly those steps. Approving a plan with preview sharing ticked now runs it to completion without further clicks — every step keeps its checkpoint, receipt, and Undo, the final Keep/Undo milestone review still follows, and departing from the approved order still drops the plan.
- **Local composite Plan Mode recipes** — without a provider key, the local planner can now propose a closed “warm vintage look” or “select the background, mask it, and add a vignette” plan. Each plan names its exact operation, uses only fixed parser-bounded values, follows the approved order with a fresh visual check after every edit, and falls back safely when the phrasing or plan approval is absent.
- **Plan-scoped bounded preview sharing** — when approving an Agent Run plan, you can explicitly opt in to keep sharing the same bounded exact previews while that plan runs. The option is unchecked by default, remains visible with a one-click Stop control, and ends automatically when the plan completes, drifts, expires, or hands off to a continuation. Preview size limits, fingerprints, receipts, and all other local review safeguards are unchanged.
- **Agent Run continuation context** — a new continuation segment now receives a bounded, code-only digest of successful prior-segment edits and its final observed revision. The first turn still begins from a fresh exact observation, with its own unchanged budget and fresh consent; no prior parameters, handles, narration, preview, or authority carry forward.
- **Mounted Agent Run browser coverage** — the dedicated keyless Agent Run browser suite (`npm run test:e2e:agent-run`) now covers Color Range → selection mask → adjustment, adjustment-layer authoring, widened portable looks, and closed refusals, so reviewed local Agent Run flows exercise the real editor and compositor without a provider credential.
- **Agent document geometry** — Agent Run can now make one explicitly requested whole-document horizontal or vertical flip, or 90° clockwise/counterclockwise rotation, through native reversible history and a fresh visual review. Lossy Image Size resampling remains a local human choice.
- **Agent selection from layer geometry** — Agent Run can derive a selection from the observed active layer’s bounds or text outline, then replace, add, subtract, or intersect it through the same reviewed local selection path. It cannot name a layer, author coordinates, or draw a path.
- **Agent Run layer anchor snaps** — Agent Run can now snap the active unlocked raster layer to any closed non-center canvas or existing-selection anchor, including bottom-right. The proposal accepts no coordinates or offsets, and every mutation keeps the ordinary exact review and Undo path.

- **Keyless Agent Run canary** — the deterministic local planner now supports Plan Mode and has a credential-free canary covering its closed plan, observation, proposal, review, and completed-terminal path. It proves local harness wiring only, not provider availability, image quality, cost, or deployment.
- **Bounded Agent Run core photo effects** — Agent Run can now propose Color Balance, Hue-Saturation, and Levels through fixed registry-derived vectors and maps; procedural seeds and variable-length Curves remain local-only.
- **Agent Run review at phone widths** — the milestone review's Keep Edit / Undo Edit pair, its before/after image pairs, and the conversation milestone pair now stack whenever the Agent Run panel itself is narrower than 480px instead of forcing a cramped two-up (previously they rendered ~154px-wide consent buttons even in the 380px desktop column), the wipe divider's 44px handle is no longer half-clipped when parked at either edge of the comparison, and both collapsed **Measurement details** disclosures are now full-height touch targets. Decisions still require a press on a labelled button — no swipe or gesture ever keeps, undoes, or approves anything.

### Added

- **Agent layer authoring** — Agent Run can add an empty raster layer with a bounded name or a supported non-destructive adjustment layer. Both actions use native history, byte admission, and fresh visual review; curve and levels adjustment layers remain unavailable to Agent Run.
- **All built-in Agent Run looks** — Agent Run can now apply any audited built-in look as one editable local effect stack. The provider selects only a closed preset ID; it cannot alter preset parameters or create a custom look, and every edit still requires local review.
- **Agent Run continuation** — terminal budget-exhausted and needs-user-input runs can pre-fill an editable goal for a completely new run, alongside a bounded local summary of closed journal codes. Continuing never extends a budget or carries forward a run id, journal, receipt, checkpoint ledger, exact preview, or consent: the new run starts with its full existing budget and requires fresh preview review and consent.
- **Agent Color Range selection** — Agent Run can create a Color Range selection from only the foreground, background, or most recently human-picked color. The browser computes against the local composite; no pixels, sample counts, coordinates, or provider-authored colors cross the automation boundary.
- **Agent-requested export review** — Agent Run may request one bounded local raster export for review. A person still approves encoding and separately requests the browser download; the agent never receives export authority or a destination, and a browser request does not prove disk persistence.
- **Agent layer-mask authoring** — Agent Run can add a reversible white, black, or selection-shaped mask to the active unlocked layer and explicitly enable or disable an existing mask. Applying and deleting masks remain manual-only ([ADR 0018](docs/adr/0018-agent-layer-mask-authoring.md)).

- **Quick Mask** (Select ▸ Toggle Quick Mask, `Shift+Q`) — paint the selection as an image,
  GIMP-style. The unselected area tints red at 50% (feather reads as a soft ramp) while Brush,
  Pencil, and Eraser edit the selection mask itself — white selects, black deselects, grays
  select partially, the eraser always removes. Entering and leaving converts nothing (float
  coverage is preserved exactly); every stroke is one undoable step. Other paint and fill tools
  pause while it is on, and Filter-menu operations keep targeting the layer.
- **16-bit TIFF export** — Export for Web offers a deep-color TIFF option on float-capable
  engines: native size, embedded sRGB profile, metadata parity with the 8-bit TIFF
  ([ADR 0017](docs/adr/0017-color-managed-output.md)).
- **Cassette evidence tier** — `npm run automation:agent-eval-ladder:cassettes` replays the
  recorded provider-cassette corpus offline and feeds it into the evidence ladder as an opt-in
  report block that self-describes as replayed-recorded evidence, never live-provider proof;
  it loud-skips while the corpus is empty, and CI runs it beside the existing replay step.

- **Agent Run Plan Mode** — the agent can describe an ordered plan of two to four steps *before* it
  changes anything, and you approve that description once ([ADR 0013](docs/adr/0013-agent-plan-mode.md)).
  A **Plan Mode** toggle beside the goal box arms it, default off. A plan carries only closed enums — a
  tool, and whether it acts on the whole document, the active layer, or nothing — never free text,
  handles, coordinates, or parameters. Approving one grants nothing: it mints no turns, edits, or
  observations, satisfies no consent, and skips no checkpoint, witness, or exact review. It changes only
  *when* you look, and only for steps the session allowlist already permits to be looked at later, while
  the trust dial sits at Review At Milestones. Anything else refuses the whole plan before a single edit
  turn is spent. If the agent departs from the approved order the plan is dropped and every change is
  reviewed again — the departing proposal is still reviewed normally, nothing is aborted, and nothing is
  undone. An un-armed run's requests are byte-identical to before Plan Mode existed.
- **Agent Run — rewind to a checkpoint** — a finished run's proven edits are individually reversible.
  Checkpoint `i` is "the document after the first `i` edits"; choosing one presses native Undo exactly
  `N - i` times, keeps the earlier edits, and leaves every undone edit redoable in History. "Undo this
  entire run" is checkpoint `0` and is literally the same code path — one pure planner, one execution
  port, one set of fences. Every existing refusal applies at every index: one edit of your own committed
  after the run withdraws the offer at *every* checkpoint, so a partial rewind can never eat a foreign
  command. The offer also survives the Automation panel being collapsed, and a stored offer that cannot
  be proven says why instead of disappearing.
- **Agent Operation Policy** — a local, persisted, tighten-only review preference
  ([ADR 0014](docs/adr/0014-tighten-only-agent-policy.md)). Each of the 21 operation classes can be set
  to Allow, Ask, or Block. **Allow** is the default and means *no policy opinion* — it never grants
  anything. **Ask** forces an exact review even where a session allowlist grant would have deferred it.
  **Block** refuses the class before a proposal card, preview, or Approve control exists, spending no
  budget and claiming no consent. Policies move between browsers as text with a corruption checksum and
  no goal text, file names, timestamps, ids, or run data; an imported policy lands only after a confirm
  naming exactly which classes would move toward *less* review. A policy that cannot be read forces
  review everywhere and stays degraded until a write actually succeeds.
- **Structured parameters for editor commands** — `run-editor-command` can now *complete* a dialog
  command instead of only opening one. A small closed set of commands declares a scalar-only
  `parameters` schema — a bounded number, a closed enum, a boolean, or a canonical `#rrggbb` color —
  which `preview-editor-command` reports so a caller discovers it rather than guessing.
  `editor.select.color-range` is the first participant and commits through the same selection math and
  history entry as its dialog. Parameters satisfy the *input* gate only: a destructive or external
  command still requires `confirmed`, an out-of-range value is refused rather than clamped, and a
  missing one is refused rather than defaulted. Commands declaring no schema are unchanged.
- **Agent runs can re-apply a saved selection** — `manage_selection` gained `load-saved-selection`,
  taking its vocabulary from seven whole-document operations to eight. It is addressed by **ordinal
  slot** (1–8), never by name or id, so no user-authored selection name travels provider-ward, and the
  tool reports nothing back about the stored entry. An option the goal never asked for is refused as an
  invented parameter, scoped to the load clause — "Load saved selection 2, then add a drop shadow" does
  not authorize `mode: "add"`. Select ▸ Load Selection… now labels each entry with the slot number that
  addresses it. Saving and deleting a selection stay human-only: both are durable writes with no
  document revision, History entry, or rollback path.
- **MCP endpoint on the local dev companion** — an external agent process on the same machine can
  discover the automation command surface and submit commands over a hand-rolled Model Context Protocol
  subset (JSON-RPC 2.0, revision 2025-03-26) at `POST /__gimpshop/mcp`
  ([ADR 0015](docs/adr/0015-mcp-companion-endpoint.md)). It requires `GIMPSHOP_MCP=1` alongside
  `GIMPSHOP_LOCAL_AI=1`, runs only under `vite` in serve mode, and is structurally absent from every
  build. **The companion executes nothing**: a `tools/call` bound-checks, parses, and parks the command
  in a bounded queue, returning `pending-human-review`. It then appears in the visible Agent Command
  inbox labeled **External · MCP**, and running it passes the same preview, confirmation, allowlist, and
  policy gates a hand-pasted command passes. There is no auto-run, not even for read-only commands.
  Admission is loopback socket, loopback `Host`, and no `Origin` header at all.
- **Recorded provider cassettes** — the five Gemini canaries accept `--record` and `--replay` at the
  transport's `fetcher` seam, so a replay re-runs the whole response normalizer without a credential or
  a network call. `npm run automation:cassette-replay` is a new CI step that gives the build its first
  provider-contract signal; with no corpus it warns and skips rather than failing. The recorder never
  accepts request headers, so the credential header has no path to disk, and only the endpoint path is
  stored. The corpus ships empty and is never fabricated.
- **Agent-command parity gate** — every one of the 407 pinned editor commands now carries a
  recorded exposure tier (`agent-run`, `reviewed-local`, or `manual-only`) with a one-line
  rationale, and `npm run agent:parity:check` fails CI when a command becomes reachable or
  unreachable without that decision being written down. Reachability is scoped to the 16-tool
  Agent Run surface, so the Automation panel's generic command bridge cannot inflate it.
- **Saved selections** — Select ▸ Save Selection… stores the current selection under a name;
  Load Selection… brings one back on its own or combined with the live selection (Replace / Add /
  Subtract / Intersect, optionally inverted); Delete Saved Selection… removes one. Stored
  selections are bounds-cropped, 8-bit, and run-length encoded when that is smaller, and they
  travel inside `.gimpshop` projects — archives saved before this release load unchanged.
- **Select ▸ Alpha to Selection** turns the active pixel layer's alpha into a selection, matching
  GIMP's Layer ▸ Transparency ▸ Alpha to Selection.
- **Capture metadata in the Library** — Library documents now read capture time, camera
  make/model, and orientation from an ingested photo's EXIF block, and the Projects browser can
  sort a project's documents by **Captured** (oldest first, so a shoot reads in the order it was
  taken). The capture date and camera appear on each document tile. Metadata is read on-device by
  a bounded parser and stays local — it is never uploaded to Cloud backup or written into a
  portable project archive.
- **Exports carry the document's DPI.** PDF page size is derived from it (a 2550×3300 px document
  at 300 dpi exports as an 8.5×11 in page instead of 35×46 in), TIFF writes
  XResolution/YResolution/ResolutionUnit, BMP writes real pels-per-meter, and PNG and JPEG gain a
  pHYs chunk and JFIF density. Opening an image adopts the density it declares (PNG pHYs, JFIF,
  EXIF, BMP) as the document's DPI instead of always starting at 72, and TIFF and PDF exports are
  tagged as sRGB (TIFF ICC tag 34675, PDF ICCBased color space) rather than leaving their samples
  device-dependent.
- **Crash-recovery protection is now visible** — when a checkpoint cannot be written (no local
  database, storage full, or a document past the checkpoint budget), the status bar shows a
  persistent indicator naming the consequence and the one action that helps. Autosave failures
  were previously silent.
- **Failed chunk downloads recover legibly** — a chunk that fails to load (typically a deploy
  landing while a tab is open) now shows a targeted "Part of GIMPshop Web could not load" notice
  with a Reload action instead of blanking the editor behind a generic error, and is recorded in
  the exportable diagnostics.
- **Shape tool** — a new tool on **Shift+P** that draws rectangles, ellipses, lines, and regular
  polygons (3–12 sides) as **live vector layers**. One drag creates the layer; **Shift** constrains
  to a square or circle and **Alt** draws from the centre, matching the Marquee. A new shape is
  fill-only by default — the fill takes the **foreground** swatch and, when you turn stroke on, the
  outline takes the **background** swatch, both captured at creation and editable afterwards. The
  geometry stays editable: the layer is a normal raster layer with a vector sidecar, so it composites,
  masks, clips, and warps through the perspective transform exactly like any other layer, and it is
  re-rendered from the geometry on every edit rather than baked. The Inspector gains a **Shape layer**
  section with fill and stroke toggles, colour swatches, and stroke width.
- **Pen tool** — a new tool on **P** that draws bezier paths. Click to drop a corner anchor, drag to
  pull symmetric handles for a smooth one, and click the first anchor again to close the subpath.
  **Enter** commits the path as a new **Path layer**, **Backspace** removes the last anchor, and
  **Escape** cancels — the same keys the Magnetic Lasso uses. The path preview shows anchors and
  handle arms as you work; with the Pen selected over an existing shape or path layer, that layer's
  outline and anchors are shown for orientation. An open path is always stroked so it is visible.
- **Vector layer commands** — **Layer ▸ Vector ▸ Vector Path to Selection** converts a shape or path
  layer's rendered coverage into a live selection (it works on locked layers, like Text to Selection),
  and **Rasterize Vector Layer** drops the geometry and keeps the pixels. Both are also on the Layers
  panel context menu and in the Inspector's vector section, and both are one undoable step —
  rasterizing is reversible, and Undo restores the editable geometry.
- **Magnetic Lasso (Intelligent Scissors)** — a new selection tool on **Shift+W** that snaps its boundary to
  image edges. Click to drop anchors and the segment between them follows the least-cost path through a
  GIMP-pinned edge-cost field (gradient weight 0.8, direction weight 0.2, inverted gradient magnitude);
  Backspace removes the last anchor, Enter or a click on the first anchor closes the boundary, and Escape
  cancels. Tool Options add **Edge contrast** and a merged/active-layer edge source, and share the existing
  combine-mode and feather controls. The live boundary is a preview only — the selection and History change
  once, when the boundary closes. Pathfinding is windowed around the working anchor; a very long anchor hop
  falls back to a dashed straight segment rather than solving the whole document.
- **Select ▸ Color Range…** — selects every pixel in the merged image within a threshold of a reference color,
  anywhere in the document rather than only where you clicked. Pick the reference swatch, a criterion
  (composite, R/G/B/alpha, or hue/saturation/value), threshold, feather, antialiasing, and the combine mode;
  the canvas shows a live provisional outline while the dialog is open and commits in a single undoable step.
- **Exposure Fusion and Focus Stacking** — select 2–8 visible raster layers and merge them from the Layer menu.
  Exposure Fusion (Mertens) combines an exposure bracket into one well-exposed frame without an HDR round trip;
  Focus Stacking picks the sharpest frame per region and blends them into one all-in-focus frame. Both read each
  input exactly as it renders, share a Laplacian-pyramid blend so the seams disappear, write one new raster layer
  above the topmost input, leave every source layer untouched, and undo in a single step that also restores the
  original layer selection. Inputs must already be aligned — neither command registers or de-ghosts a bracket.
- **Lens Correction op** — a corrective counterpart to the creative Lens Distortion filter, ported from
  GEGL’s `lens-distortion`: barrel/pincushion correction with independent quadratic and quartic terms, a
  movable optical centre, zoom to crop the corners a correction opens up, radial brightness correction for
  vignette fall-off, and per-channel red/blue controls that remove lateral colour fringing. Lives in the
  Distort category alongside the creative op, which is unchanged.
- **Perspective and skew transform** — the Transform tool gains per-corner and per-edge handles. Dragging a
  corner warps the selected raster or text layer in perspective; dragging an edge midpoint skews it; the
  existing rotate arcs and box scale are unchanged. The warp is **non-destructive** — pixels are never
  resampled into the layer source — and masks, layer styles, clipping runs, painting, selections, and
  hit-testing all follow it. Degenerate drags that would fold the layer are refused mid-gesture. A perspective
  is cleared by Layer ▸ Reset Layer Transform or the new **Perspective active** row in the Inspector's Layer
  Position section. Perspective round-trips through `.gimpshop` (additive field, no format version bump);
  PSD and OpenRaster export now warn `perspective-not-exported` — their flattened output still looks correct,
  but the warp is no longer editable there. Groups, adjustment layers, and the local agent geometry surface
  are deliberately excluded; see [ADR 0012](docs/adr/0012-layer-quad-transform.md).
- **Custom image brush tips** — Brush and Eraser can now stamp imported grayscale PNG tips or four
  deterministic starter tips, with independent per-tool selection, fixed-angle or follow-stroke rotation,
  pressure-scaled size, and a local 24-tip library. Imported images are safely capped and downscaled,
  while the procedural round brush and Pencil retain their existing behavior.
- **Tonal and effect brushes** — Dodge / Burn, Sponge, Blur / Sharpen, and Smudge join the paint toolbox with
  GIMP-pinned tonal and Convolve formulas, selection-aware brush coverage, smoothing, keyboard shortcuts,
  and single-step Undo. Dodge / Burn and Sponge preserve native GPU precision and non-compounding stroke
  semantics; Blur / Sharpen recomputes from pristine 8-bit sRGB stroke-start pixels; Smudge alone carries an
  iterative pickup buffer across dabs.
- **Agent Run workbench tools** — the local-development Agent Run surface adds ten operator tools, each a
  pure fail-closed projection with a thin UI shell and all behind the existing local-runs flag: whole-run
  **rollback** that proves every committed mutation can be reverted through native Undo and refuses on any
  document/identity drift; a **Run Replay** step-through scrubber built from the stored redacted receipt
  (unknown journal codes refuse; auto-advance stays off by default and is withheld under reduced motion);
  side-by-side **comparison** of two stored runs with deterministically aligned journals and an explicit
  not-comparable verdict; a live **budget burndown HUD** with one accessible meter per budgeted resource;
  a provider-free deterministic **local planner** as a second turn source that emits real turn envelopes
  with zero network calls; a **Run-to-Procedure recorder** that exports an accepted Interactive run as a
  literal reviewable procedure document; a **goal composer** with zero-network admissibility preflight,
  starter chips, and recent-goal recall; a frozen **Agent Run keymap** with an Alt+K cheat sheet and a
  polite narration live region; a derived **"Why this step?"** explanation card; and a local, collapsed-by-
  default **insights dashboard** aggregating the run-history ledger without any charting dependency. None
  of this adds mutation authority, provider claims, or receipt content.
- **Layers-panel multi-select** — layer rows now support Shift ranges, Cmd/Ctrl toggles, Shift+Arrow keyboard
  extension, accessible multi-select state, and native multi-layer drag. Delete, duplicate, visibility, lock,
  grouping, drag reorder, opacity, and compatible blend changes act on normalized layer sets as one History step;
  Undo and Redo restore both the stack and the exact selection. Mixed opacity is announced before one edit
  normalizes the selected set, batch row actions name their selected-layer scope, and a visible row remains
  keyboard-reachable when filtering or a collapsed group hides the active layer. Group descendants and clipping
  members are normalized before acting, while inherently single-layer commands continue to use the active layer
  and preserve unrelated selected layers when Merge Down or Ungroup replaces the active layer.
- **Scaled image clipboard copies** — File and Edit clipboard commands can now copy a flattened image or
  cut selected raster pixels at 75%, 50%, or 25% output size. Native size remains the default for the
  existing menu actions and keyboard shortcuts, and Cut Pixels scales only its clipboard PNG—not the edit.
- **Color Erase blend mode** — layers can now remove matching colors with GIMP-faithful linear-RGB
  subtractive compositing while retaining other hues. The mode honors layer opacity, masks, and
  clipping coverage, persists in native `.gimpshop` projects, and exports to OpenRaster or PSD as
  Normal with an explicit lossy warning because those interchange baselines have no faithful equivalent.
- **Radial-N symmetry painting** — Brush, Pencil, and Eraser can now repeat one stroke through 2–16
  rotations around the document center, with an optional mirrored mandala style. The options bar
  keeps the segment/style setup, the canvas shows a bounded radial guide, and the complete radial
  stroke remains one History command with spacing preserved in document space.
- **Live magic wand tolerance preview** — moving the pointer over the canvas now shows a provisional,
  lower-emphasis selection outline using the current tolerance, contiguous/global scope, connectivity,
  merged/layer source, antialiasing, and feather settings. The default-on Tool Options toggle can hide
  it, and the preview clears on pointer leave, tool change, or Escape without changing the document
  selection or History.
- **Copyright and authorship metadata** — Export for Web can now optionally embed Author, Copyright, and Description in PNG (UTF-8 iTXt), JPEG (XMP), TIFF (baseline ASCII tags plus Unicode XMP), and PDF (UTF-16BE document information). WebP, AVIF, and BMP clearly retain but do not carry entered metadata, and GIMPshop Web never infers location, camera data, or timestamps.
- **PDF export** — Export for Web can now create dependency-free, single-page PDF 1.7 files at a fixed 72 DPI. Transparent output uses a lossless RGB image plus a soft mask; white or black matte output embeds the browser's JPEG bytes exactly once at the selected quality.
- **BMP export** — Export for Web can now write dependency-free 24-bit BMP files with standards-compliant bottom-up BGR rows and four-byte padding. Because BMP alpha support is inconsistent across readers, transparent pixels are explicitly flattened onto the selected white or black output matte instead of being silently discarded.
- **Legible Agent Runs (ADR 0009/0010)** — the local-development Agent Run V2 surface now shows live bounded turn progress and a labeled model narration line and gains bounded steering, previewing, and review-policy tools, with every ADR 0004 budget number, consent boundary, digest domain, and receipt-redaction guarantee unchanged. Turns may stream over bounded NDJSON (closed 64-event stage grammar with one honest request pair per real provider round trip; any malformed stream fails closed into the existing sent-or-may-have-been-sent recovery; blocking JSON stays the default and fallback, and live-evaluation turns stay blocking). Each proposal may carry a sanitized 280-character display-only **Agent says** line and a machine-checkable expectation the workspace scores against local before/after numeric inspections into an advisory **Matched / Did not match — undo recommended / Not verifiable** badge that never keeps, reverts, or applies anything (diff-metric-only expectations read Not Verifiable on the immediate result card). Narration and expectations carry zero authority, are rejected inside executable arguments, and can never appear in run receipts. **Reject with feedback** sends one consented 500-character steering message as an ordinary turn within the unchanged eight-turn budget and grants no authority: goal proofs still bind to the reviewed goal text only, and new authority still requires a goal edit that breaks the segment. Pending non-destructive proposals (effects, adjustments, layer properties) can be previewed uncommitted in a disposable reverted local branch and compared at 50/100/150% strength; selecting a variant only swaps the reviewed proposal, and an unprovable variant value is still rejected fail-closed at Approve. Result reviews gain a visual before/after diff viewer with an optional bounded change heatmap. Per ADR 0010, the trust dial's **Review At Milestones** becomes reachable through explicit, session-only, document/run-scoped allowlist grants for exactly the two non-destructive classes: deferred mutations keep their per-mutation checkpoints and witnesses and batch into an exact Keep/Undo milestone review, destructive/selection/spatial/export/cross-document work stays review-every-change, and grants are one-click revocable, auto-expiring (document switch, run end, 30 minutes), never persisted, and never recorded in receipts as consent or authority. A live budget meter and provider-latency line report turn/edit/observation usage and milliseconds only — no cost or price estimates anywhere. A local **Run History** (separate client-only IndexedDB database, at most 50 entries) retains redacted receipts, terminal status, telemetry, and the operator's own local-only, deletable goal text; a history failure never affects a run, and **Use as New Goal** only drafts text. None of this is a static/hosted Agent Run promotion, new mutation authority, or a provider-quality, availability, cost, or deployment claim.
- **Four-route Gemini workflow contract canary** — `automation:gemini-workflow-canary` is an exact-flag, four-dispatch maximum live check for AI Treatment, Project Intent, Procedure Skill, and Region Suggestion companion contracts. It uses only fixed 1 × 1/text fixtures; one recorded run accepted all four with zero user-file reads, planning mutations, and mounted-editor mutations. It is bounded transport/contract evidence only, not user-image, visual-quality, quota/cost, availability, hosted/deployment, or mounted-editor proof.
- **Local review tools for next-generation automation** — Local Region Treatment can now generate same-origin LiteRT segmentation candidates for Subject, Background, Skin, and an explicitly experimental Sky Estimate without sending image data to a provider. A person must review and explicitly accept the current-source candidate; manual rectangles remain available. Only an opaque accepted Background handle can use the stored subject mask's complement through the new reviewed **Regional Blur V4** path, whose receipt records stored-subject/applied-complement provenance without mask bytes and remains cosmetic rather than secure redaction. The Automation surface also adds bounded local active-layer-opacity contact sheets; a human-owned Output Review that makes one one-use reviewed request for a declared batch of one to eight exports or a reversible embedded cross-document copy; versioned local Procedure V3 skills; Full Project local ranking of up to three saved skills with anonymous scalar-assignment advice and fresh V3 admission; privacy-safe interactive-run checkpoints automatically saved through compare-and-swap at safe boundaries (with an optional manual save) and restoring zero authority; opt-in typed outcome-memory exemplars for kept closed Agent Run results and settled accepted skill runs; an Agent Run Conversation; a non-authorizing Session Review Trust Dial; and a Capability Gallery that separates available, human-input, and not-yet work. These features are local review/discovery boundaries, not a static/hosted Agent Run promotion, provider-quality claim, destructive automation tier, or browser-download persistence guarantee.
- **Reviewed Procedure V3 native execution and Procedure M milestones** — the local-development Reviewed Procedure workspace can bind imported V3 roles to exact current layers, prepare an inactive local review, and run native undoable typed layer-property work. The Procedure M profile defaults to review after every mutation with a four-mutation cap and no schedule control. A separate human-approved milestone schedule appears only for a qualifying checked-local import; that acknowledgement permits preparation of an exact preview, while the reviewed preview mints the one-use activation that running consumes. The opted-in path permits at most 16 local mutations in a procedure and no more than four checked-local mutations in one span. Every mutation is checkpointed; milestone boundaries, trailing reads, postconditions, document/publication-epoch/generation/revision/binding/cursor/receipt/History drift, and uncertain settlement stop for exact local recovery or final human review. Static target-set iteration resumes at the exact next ordinal without replay. **Stop** waits for a possibly published native mutation to settle, and review-required checkpoints offer exact-command **Revert** through native History Undo with a verified transition. The lane remains in-tab and local-only: it uses no provider, legacy V2 runner/template, **Jobs**, files, project-scale execution, or spatial-treatment authority.
- **Agent evidence ladder** — the default `npm run automation:agent-eval-ladder` CLI now produces deterministic, provider-free R1–R5 local evidence only and has no browser credit. The separate provider-free `npx vite-node scripts/run-agent-ladder-mounted-evidence.ts` wrapper validates a transient unique-temp source/spec-digest-bound artifact for its exact local browser scenario and emits only `{ "status", "digest" }`, never an artifact path. The mounted wrapper proves only its recorded exact local browser scenario; neither lane establishes provider or broad behavior. Live-provider canaries are separate commands and excluded from the ladder; deployment is unavailable unless separately evidenced. The new one-dispatch proposal-only invariant canaries cover fixed layer-opacity and effect-disable command acceptance; they are transport evidence only and do not claim editor/browser mutation, image/file handling, quality, cost, availability, compatibility, or hosted behavior.
- **Adaptive Project Analysis and Procedure V3 audit foundation** — **Full Project Request** now changes its local planning preview for a selection with 13 or more previewable targets: the selected representative is pinned first, then a deterministic sample of at most 72 bounded local thumbnails is painted into one or two low-resolution contact sheets. The review states the included, selected, and omitted counts and the exact displayed sheets are the only overview image bytes sent after one-attempt consent. Gemini may either accept that overview or request one to six opaque position tokens. A valid detail request ends that attempt; GIMPshop Web renders only those exact bounded local thumbnail derivatives and requires fresh human consent for a new stateless reviewed-details request. It never reads an original, opens a file-permission prompt, auto-fetches details, sends a title, ID, path, EXIF, watched-folder contents, or a whole project. This remains planning only: it neither edits the editor nor transfers AI Treatment, canary, approval, or **Jobs** authority. This release also introduced literal `agent-procedure-v3` imports as an audit-only foundation: its closed parser/compiler admits bounded inspection, assertion, conditional, and static target-set iteration forms through the existing V2 primitive validator. At that foundation stage V3 bound no roles, prepared no preview, contacted no provider, created no **Jobs** record or receipt, changed no editor state, and exposed no Run control; the separate **Reviewed Procedure V3 native execution** entry documents the later interpreter boundary.

### Changed

- **Incremental compositing** — brush and image-tool strokes now recomposite only the affected
  256-px tiles' region instead of the whole document whenever the layer graph provably admits
  it; unsupported constructs (layer styles, group effects, spatial adjustment layers, warp ops)
  keep the previous full recomposite, so rendering stays byte-identical
  ([ADR 0016](docs/adr/0016-incremental-compositing.md)). The Performance HUD gains a
  "Composites" line counting full vs region recomposites.
- **Color-managed output policy** — every raster export is tagged sRGB (matching the pixels the
  engine actually holds); the retained source profile stays provenance-only (ADR 0017).
- **Retained-memory admission on geometry and creation gestures** — Scale Image, Content-Aware
  Scale, Canvas Size, New Document, Add Layer, Duplicate Layer, Add Layer Mask, and placing an
  image now check their after-state against the existing 1 GiB in-session safety limit and
  refuse with an error toast before allocating anything; shrinking changes always apply.
- **Faster cold boot** — the twelve MenuBar dialogs, the TIFF/BMP export writers, and the
  lazy-only Radix packages now load on demand instead of with the app shell: boot-critical
  JavaScript drops ~13 kB gzip, dialogs idle-prefetch so nothing feels lazy, and the bundle
  gate now guards the whole preloaded boot set against re-pinned lazy graphs.

- **Undo is byte-bounded for region edits.** Undo for clone, healing, blur, sharpen, smudge,
  bucket fill, Cut pixels, and the selection fills now retains only the 256 px tiles the edit
  touched instead of two full-layer GPU snapshots. A large document keeps a usable undo depth for
  these tools, and a single gesture no longer produces a command big enough to block a document
  tab switch. Blur, sharpen, smudge, and the selection fills also no longer rewrite the whole
  layer from 8-bit pixels: they composite only the region they touch, so precision outside the
  stroke or selection is preserved.
- **Heavy CPU filters are bounded.** Denoise (Non-Local Means), Painterly, Surface Blur, Total
  Variation Denoise, Edge-Preserving Smooth, and Superpixel Mosaic now run at a bounded working
  resolution on large layers and resample back, so they complete in seconds instead of freezing
  the tab for minutes. Layers at or under each filter's cap are unaffected; above it the effect
  is coarser relative to the output, and Non-Local Means output can differ by at most 1 per
  channel from previous releases (its accumulators are now single-precision).
- **The Color Picker samples a bounded region** of the composite instead of reading the whole
  document back. Sampling on documents wider than ~11,585 px used to fail with a misleading
  message; it now works up to the 16,384 px maximum, and is dramatically faster on large
  documents. Picked colors are unchanged.
- **Interaction hot paths do less work.** Painting, cloning, smudging, and liquifying on a layer
  with an active effect no longer reallocates that layer's full-size effect cache on every stroke
  frame. Panning, dragging layers, and free/perspective transforms are smoother: the menu bar and
  tool options bar no longer rebuild on every pan frame, drag previews are coalesced to one per
  display frame, and the Layers and History panels do far less work per update.
- **Installing the PWA no longer downloads the local-segmentation model and LiteRT runtime up
  front.** That ~54 MB payload (~28 MB over the wire) was re-fetched by every client on every
  deploy for a feature behind the Automation panel; it is now fetched on first use, as the User
  Guide and Automation docs already described, and cached from then on. One consequence, stated
  plainly: a client that installs the app, goes offline, and *then* runs local segmentation for
  the first time must be online once for it to work. Every other offline path is unchanged.
- **Erasing the local workspace is more complete.** It now also clears agent run history, spatial
  masks, generated references, and the recent-file thumbnails and remembered file access. Saved
  Library projects are deliberately kept; the sign-out and account-deletion copy now says so
  consistently. "Clear Recent Files" now clears the recent thumbnails and remembered file access
  along with the list.
- **RAW decoder shipment gate** — the architecture now permits lazy, Worker-hosted, prebuilt WASM only for
  formats browsers cannot decode, while grandfathering only the existing reviewed, prebuilt LiteRT
  segmentation runtime. Camera RAW remains unsupported. A pinned LibRaw candidate passed
  isolated DNG/CR2 preview and linear-render qualification, then stopped before product integration because
  its published binary lacks a distribution-cleared modified-source build. No decoder dependency or RAW
  WASM ships. The bundle gate now measures all emitted WASM, exact-allowlists the reviewed LiteRT paths
  and hashes, and fails on any other artifact; deployment workflows rerun it. The future `raw-wasm/` path
  is also excluded from install-time precache.
- **Agent Run teardown action renamed Start Over** — the proposal-review action formerly labeled **Revise** is now **Start Over**, keeping run teardown (which breaks the consent segment and requires a fresh reviewed segment) visibly distinct from the new mid-run **Reject with feedback** steering. The action's behavior and boundaries are unchanged; this is a label rename only.

### Fixed

- **Error text meets AA contrast.** The light theme has its own danger colour, and error messages
  render as primary text inside a danger-tinted card instead of low-contrast red on the panel.
  Accent colours on the light theme are floored at AA — the Amber focus ring measured 2.71:1
  against a claimed 3:1, and accent body text as low as 1.93:1. Custom accents from the colour
  picker are floored too.
- **The compositor's effect cache is now bounded.** Layer effects previously kept one full-size
  GPU buffer per effected layer, for every open document, with no limit; documents also
  under-reported their memory when deciding whether a tab could be opened.
- **Crash-recovery autosaves no longer re-read the whole GPU state** when nothing has changed
  since the last checkpoint.
- **BMP exports no longer claim a fixed 72 DPI** regardless of the document's actual resolution.
- **The marching-ants selection outline no longer animates** when the system asks for reduced
  motion.
- **Documentation feature counts are derived, not frozen.** Operation, blend-mode, look-preset,
  and layer-style counts in the README, landing page, and social card are now derived from the
  shipped registries and fail the build on drift. README's front-door test and coverage figures
  were stale and have been replaced with claims that can be verified without running the suite.
- **Documented tool shortcuts now dispatch** — Clone (`S`), Healing Brush (`J`), and Liquify (`Shift+L`) now
  select their tools from the real global keydown path instead of appearing only in shortcut help.

- **Agent Run capability discovery** — the first screen now announces the breadth of the canonical capability catalog and guided starters instead of hiding it behind a generic control. The browser opens on a compact **Guided Starters** view, keeps the full catalog behind filterable Agent Run / Local Review / Manual views, and uses one dialog scroll surface with a 44 px close target. Every supported Agent Run family has a **Use Example** action that only drafts and focuses an editable goal—even while Gemini is offline; it sends no provider request, prepares no preview, grants no authority, and makes no local edit. Jobs and approved-background starters now reach their real local destinations, locked active layers block the opacity comparison before generation, and export versus masks/merge show their exact human-gesture versus human-target authority. Reviewed-local and manual work remain separately labeled with their existing human-owned handoffs and boundaries.
- **Agent Run first-screen hierarchy** — opening Agent Run now gives Automation most of the Pro dock, keeps the goal and the one current next action together, shows a compact Gemini connection state, and collapses authority tiers, review policy, budgets, checkpoints, and full transfer details under **Run Settings & Privacy**. At narrow widths the modal drawer is named **Agent Run** when that shortcut opens it, cycles keyboard focus in both directions, yields focus to nested capability and confirmation dialogs as well as portaled Select, Dropdown, Popover, and layer context-menu surfaces, and resets stale drawer names on ordinary Inspector reopen. Capability search, starter actions, Procedure setup, and dialog close controls use unclipped 44 px interaction targets. A verified Conversation **Undo** now closes the prior provider run, preserves its bounded terminal receipt until the next preview, and requires a fresh run ID, exact preview, and consent so the reverted edit journal cannot be resent. The safety controls stay mounted and unchanged; this is a presentation and focus improvement, not broader provider, mutation, Procedure, Project, or export authority.
- **Agent Run entry and output handoff clarity** — the local-development top-bar shortcut now focuses the existing **Interactive Agent Run** landmark, keeping it distinct from the nested conversation. Capability starters close into the task-correct goal or local handoff, with focus/status feedback, 44 px output controls, and explicit revise, discard, and choose-different-source recovery paths. These presentation changes do not broaden Agent Run, export, copy, or browser-download authority.
- **Document tabs and brush undo reliability** — saving a tab now clears its dirty marker only for the exact saved document state, so undo/redo or a late save cannot incorrectly mark a newer tab state as saved. Brush strokes retain coalesced changed raster tiles for undo instead of retaining redundant whole-texture history.
- **Checked edit-resource lifecycle** — GPU readback, selection, framebuffer-pool, and raster restore paths now validate their active resources and clean up deterministically, improving the reliability of local edits and Undo/Redo when rendering resources change or become unavailable.
- **Mounted recovery and Local Region authority fences** — Agent Run and Reviewed Procedure recovery retain a settling local run across workspace unmounts rather than allowing a competing run to start. Stale Local Region proposals cannot carry treatment, selection, or execution authority into a changed target; recovery stays explicit and review-gated.
- **Invariant Gemini canary admission** — the one-dispatch checked-local proposal canaries now build a dense, valid two-layer provider graph before requesting the exact active `layer-2` opacity or effect command. The canaries remain proposal-transport checks only; they do not open an editor, execute a mutation, handle image bytes, or prove provider quality, cost, availability, deployment, or hosted behavior.
- **Adaptive ledger and advisory correlation hardening** — adaptive **Jobs** now accept a fenced successful settlement only when the approved envelope, resolved decision, after-state measurements, and verification postconditions agree. Local Region Review `select_rect` advisories are included in the response-digest correlation. Authority, goal-envelope, and mounted-evidence array decoders plus the post-digest companion proposal copier no longer consult inherited numeric `Array` setters. These are local integrity and fail-closed fixes; they add no execution authority or provider-behavior claim.
- **Gemini work-judge verdict parsing** — the opt-in, advisory work judge now accepts exactly one locally valid `submit_codex_work_verdict` call even when Gemini also returns incidental prose; that prose is discarded and can never reach CLI output. Zero, multiple, wrong, malformed, or contradictory calls still fail closed with a fixed public status. A single explicitly live, remote-content-consented, one-request repair check returned `evidence-supported` for the bounded parser repair. This supplementary result does not prove an editor feature, provider feature, test gate, deployment, availability, quality, cost, or compatibility.
- **Batch Treatment Scope Gemini transport selection** — the development-only Gemini Rule Helper now honors the server-side `GIMPSHOP_GEMINI_TRANSPORT` choice instead of always using GenerateContent. GenerateContent remains the default; an explicit Interactions selection uses the same sentence-only request, strict local criteria compiler, two-request ceiling, fail-closed response boundary, and responder cleanup.
- **Hardened live Gemini browser evidence** — the operator-only Agent Run evaluator now has passing exact active-layer opacity-to-42% and whole-raster horizontal-flip cases. Each is a one-turn, mounted-editor check with a native revision 1 → 2/history 0 → 1 witness, fresh unchecked review, closed receipt/DOM-status parity, strict evaluator-route and scenario admission, a two-dispatch Gemini cap, blocked unrelated browser network paths, and no retained Playwright artifacts. The flip now compares the exact reviewed 64 × 48 PNG before and after mutation; the former zoomed viewport/checkerboard mirror was invalid and was replaced rather than relaxed. This is narrow local operator evidence, not a broad model-quality, cost, availability, compatibility, deployment, or general-editing claim.
- **Interactive Agent Run handoff** — Current Agent Run V2 now clearly stays interactive rather than entering **Jobs**, offers a bounded privacy-safe receipt for local copy or browser download, and displays its complete bounded journal instead of a truncated activity shadow. The receipt excludes goals, previews, image bytes, names, paths, local/provider/action/document IDs, observation and result digests, raw provider prose/errors, credentials, and thought signatures; it retains only closed journal fields and numeric inspection metrics. Preview transfer consent remains transfer-only, while a separate local acknowledgement is required before the initial action explicitly permits one locally validated reversible edit and pauses for review. Clearing now explicitly clears transient run receipts while preserving already applied undoable edits.
- **Agent Run V2 review continuity and capability truth** — Narrow Inspector drawers now preserve the active Agent Run goal, preview/review checkpoint, counters, and receipts while a person closes the drawer to inspect the canvas, then restore the same run and focus when reopened. A feature-gated **Agent Run…** command opens and focuses the goal directly. The Capability Browser now derives Text Creation readiness from the required unlocked raster anchor, uses policy-executable effect/look examples, treats recipe validation as an internal guarantee rather than a provider-proposable edit, names post-apply review explicitly, and exposes 44 px entry targets. Public layer-style labels such as **Neon Glow** are executable through the same closed policy grammar as their stable IDs, while regional qualifiers on either side of an active-layer target route to human Local Region Review. Agent-originated spatial handoffs retain the **Local Region Review** title and accessible close label instead of reverting to general automation wording.
- **Agent Run visual-review budget and renderer recovery** — Agent Run now reserves five visual observations: the initial reviewed exact preview plus one fresh exact recapture after each of its four permitted mutations. If a closed recipe action committed but the renderer becomes unavailable before confirmation, the run pauses with that undoable edit unverified, sends no later provider turn, and never automatically Undoes it; renderer recovery and ordinary Undo remain the human recovery path.
- **Agent Run text and recovery boundaries** — natural explicit text requests now use one anchored closed command, optionally preceded by an exact inspection before Add, with deterministic local placement when position is omitted. Every explicitly requested supported option—font size, closed named color, left/center/right alignment, bold/regular, or italic/roman—must appear exactly in the proposal; local policy rejects an omission rather than silently falling back. A requested non-default/custom/corner/`x`/`y` placement requires user input rather than defaulting. ASCII and curly double-quote text is unavailable because quotes delimit the exact payload, so it stays with the manual editor or **Needs User Input**. Closed named colors resolve only to white `#ffffff`, black `#000000`, red `#ff0000`, green `#008000`, blue `#0000ff`, yellow `#ffff00`, cyan `#00ffff`, magenta `#ff00ff`, and gray/grey `#808080`; ambiguous, multiple, comparative, or unknown color wording requires user input. A repeated identical locally rejected proposal stops on its second rejection, while terminal and local-region capture errors announce an actionable recovery target and restore it to focus. Local-region capture stages the current edited goal, never a prior terminal-run goal. Selected-project Cloud backup is attempted asynchronously after snapshot capture rather than being presented as complete.
- **Agent Run layer-property proposals** — the Gemini-facing `set_layer_properties` schema now uses the provider-compatible flat closed-object subset instead of conditional schema branches. Local validation remains stricter: a current opaque layer handle and at least one typed visibility, opacity, or blend property are required; unknown or authority-bearing fields fail closed. Provider guidance now fixes percent opacity as integer basis points (for example, 60% = 6000) and uses canonical blend IDs such as `multiply`, while an explicit “Do not change pixels” constraint no longer suppresses a separately requested non-pixel layer-property edit.
- **Local Region Treatment hierarchy** — the complete human-owned path—choose a local treatment, mark regions, preview, approve, and request the reviewed PNG—now appears before an optional, default-collapsed **Help Me Locate Regions With Gemini…** disclosure. Opening it remains keyboard-accessible and keeps the existing separate consent, draft-only suggestions, and local treatment authority boundaries.
- **Agent Run exact previews** — noisy or high-entropy images now retry local exact-preview capture at progressively smaller dimensions before consent. Agent Run only displays and transfers the final PNG when it is within the 1 MiB provider limit; retries consume no visual-observation budget, and an image that cannot fit at the minimum safe size fails closed without a send or edit. Replacing a preview synchronously removes the old preview and its checked consent before any capture await; a monotonic generation fence prevents a late capture, goal edit, Clear, Stop, or unmount from restoring stale transfer authority. Every confirmed local mutation now immediately pauses on a fresh exact local checkpoint and needs a newly checked consent before a further Gemini turn.
- **Agent Run next-action clarity** — the first screen now requires an outcome before **Prepare Exact Preview**, prioritizes goal, connection, and the next local action over expandable transfer details, and places a concise exact-transfer reminder directly above consent. Stage-specific labels distinguish preview preparation, Gemini waiting, local application, and review continuation. **Clear Run** now explicitly keeps already applied edits and directs operators to Undo; receipt headings name the event rather than repeating a generic confirmation. Local-region processing remains local even when its explicit selected-project snapshot may use that project’s existing Cloud backup setting.
- **Agent Run final review and dock usability** — exact previews are now bound to the same in-memory document object as their ID and revision, including the durable snapshot used by spatial handoff. If a malformed or unavailable provider turn, observation failure, or other non-user-stop error occurs after a receipt-confirmed edit, Agent Run first prepares an exact local-only result preview when that same document is still current, then stops; an uncertain pixel action is never promoted to a trusted preview. The Agent Run card and its Radix scroll wrappers stay inside the 288 px Pro dock at a 720 CSS-pixel viewport, preview preparation is announced, manual preparation restores focus, failure receipts keep readable contrast, and the unavailable state shows the exact Keychain-backed launcher command.
- **Agent Run and spatial automation safety** — Agent Run now uses a consented segment of up to eight paced turns, with at most one same-turn format repair per turn; fresh preview, goal edit, Stop, or run end breaks consent. Its transfer review now names the bounded sanitized progress receipts resent between turns, while undo-history counts, local IDs, names, pixels, provider prose, and raw errors stay local. **Stop** prevents new local actions and discards late results without claiming it can retract content already sent to Google, and its guard is repeated inside queued execution. Whole-layer actions now fail closed unless the current document is exactly one active unlocked raster layer and a checked readback/transaction/rollback/commit-witness path succeeds. Every terminal outcome after a mutation needs later exact visual evidence; a later mutation proposal is routed to that exact preview and fresh-consent checkpoint rather than reaching local execution. A missing final witness is local-only. Recognized spatial goals bypass companion and consent, capture a fresh current Library snapshot, and open human Local Region Treatment with no transferred region, treatment, approval, or execution authority. For a selected Cloud-backed project, backup is attempted asynchronously after that capture rather than presented as complete; new review projects remain local. Provider and durable-job ingress reject context-dependent Content-Aware Fill, Extract Palette, and Match Color To Below rather than letting a generic route bypass human local-region review.
- **Document-open isolation and automation keyboard access** — ordinary image, project, OpenRaster, Photoshop, new-document, sample, recovery, and Library opens now hold the same cross-tab execution lock used by automation and a private document-transition capability from source capture through load or rollback. **Place as Layer…** also holds that lock, refuses an active raster or draft edit both before and after decoding, and rejects a decoded layer if the document identity or revision changed while it was loading; every refusal disposes the unpublished layer and leaves the draft and its undo baseline intact. A queued automation command therefore runs only after the open/place finishes, an already-running automation command finishes before source capture, and a queued open refuses to discard an inline or document draft created while it waited. Switching or closing document tabs now also waits for inline, move, transform, opacity, and effect drafts to be committed or canceled. Manual local review remains available when Web Locks never existed, but a rejected advertised lock is sticky and cannot become an unlocked retry. Canvas-level Space and guide handlers yield to the automation workspace, while Space key release always clears panning even if focus moved into **Jobs**; the global launcher and other automation controls retain native keyboard activation.
- **AI automation operator continuity** — **Review Next** and **Dismiss** now move focus to the newly displayed Region Suggestion proposal instead of silently changing its coordinates. A successful Jobs **Resume** announces the authoritative returned state and restores focus to that job in its new section. AI Treatment recovery links honor reduced-motion preferences. Local-region PNG and receipt downloads synchronously revalidate the exact project revision, target, and source binding, closing the render-before-effect window after project drift. Report-only crash recovery finishes a previously completed batch from its durable ledger without reopening sources or rerunning targets, and anomalous far-future Jobs leases caused by a backward wall-clock jump are conservatively re-anchored before ordinary stale-owner recovery.
- **Automation report transport and replay validation** — reports produced by `gimpshop:automation-command` now identify their source as `dom-event`, including deterministic mock-edit tool runs; window API reports remain `browser-api`. The source is immutable per invocation and never grants identity, consent, approval, or execution authority. Replay provenance is parsed into a detached exact-own-field snapshot before display, so inherited, accessor-backed, extra-field, or post-validation Proxy substitutions cannot create a false closed-grammar claim.
- **Automation recovery guard** — if an isolated local automation cannot prove that it restored the editor safely, GIMPshop Web enters terminal quarantine with a non-dismissible, zoom-safe **Automation Recovery Required** dialog and blocks editing. It never retries or recovers automatically. **Reload GIMPshop Web…** opens a second confirmation; **Stay Blocked** preserves the blocked session, while reload may discard unsaved browser-session work and does not recover the automation.
- **Full Project consent disclosure** — initial **Full Project Request** and **Revise With Gemini** now present the same unpaid-quota, Google-product-use, and sensitive-imagery disclosure immediately before their one-attempt consent, including its accessible description. Inspecting the disclosure or preparing previews stays local: it does not contact a provider, create **Jobs**, or change the Library. This is presentation-only; payload, consent authority, planning, and execution behavior are unchanged.
- **Jobs planner labels** — Jobs **Model Activity**, its local four-line handoff, and reported-planner audit now consistently call the explicit medium-thinking route **Detailed Plan**. This presentation-only correction keeps the persisted `reasoning` route ID, receipt metadata, configured budgets, and job authority unchanged.

### Added

- **Batch Treatment development workflow** — development AI Treatment now leads with **Start Batch Treatment**. It captures a one-time local view of the current Library project rather than watching a folder: local metadata rules may inspect projects with more than 1,000 members, but the exact frozen match set and queued run remain capped at 1,000 targets. The selected-photo review renders 25 targets at a time, supports local title search, announces result/page changes, and keeps the chosen Test Photo visible; editing only the treatment goal no longer rebuilds the full project witness or frozen scope. After freeze, AI Treatment also pages **Photos to Process** and **Test Photo** at 50 rows per view with indexed document lookup, so goal typing does not rebuild a thousand-row control surface. The scope and Test Photo are frozen together; **Edit Scope** returns to local matching and requires a new freeze rather than silently modifying a reviewed selection. Gemini receives only the separately reviewed goal and one separately reviewed Test Photo preview after explicit consent. The existing fixed-new-PNG-copy, disposable local canary, and explicit approval boundaries remain in force. The immutable submission receipt now stays a past-tense acknowledgement, while **Current Batch Treatment** embeds the live read-only durable status for queued, running, paused, interrupted, failed, cancelled, and succeeded records. **Jobs** remains the only place for pause, resume, cancel, recovery, and reports; a failed local Jobs load is no longer reported as a missing job, and one-off focus announcements expire so the durable status summary can resume. Mission-scoped Jobs hide planner fingerprints and legacy short plan markers from names and technical details, and both new and legacy terminal-report handoffs omit the private planner fingerprint.
- **Batch Treatment Scope local target review** — AI Treatment can now begin with a Batch Treatment Scope for the current Library project. Operators state a bounded goal, use local metadata rules to review the exact selected set, and choose one previewable test photo. Match Priority only decides who enters a maximum; later processing stays in project order. Matching sends nothing to a provider. Only the separately reviewed and consented test-photo preview may later reach Gemini; its local source is separately used for the disposable canary, and approved rollout remains a durable **Jobs** workflow that creates new PNG download requests rather than overwriting originals.
- **Batch Treatment Scope Gemini Rule Helper** — development builds now offer an optional Rule Helper beside the manual local match controls. It sends only one exact, separately reviewed criteria sentence for one interpretation attempt, with at most two bounded requests when a correction is needed; it does not attach project, photo, thumbnail, title, path, or other project metadata automatically. A returned rule is strictly compiled to the local metadata AST and shown in full before **Replace Local Match Rules** can change anything. Visual and unsupported requests stop for human review, and no outcome auto-selects targets, starts treatment, or grants approval. The screen now keeps a readable Current Local Rules summary and a Reset All Local Rules control.
- **Library thumbnail and Batch Treatment Scope hardening** — shared thumbnail rendering now accepts only bounded local PNG/JPEG/WebP data URLs, preventing imported or corrupted Library metadata from turning a thumbnail into an arbitrary browser fetch. `ProjectMissionScopeV1` records a frozen, locally revalidated criteria AST, correlation-only fingerprint, exact project-order document references, count, and previewable representative; it deliberately excludes natural-language goals and provider/preview material. It remains non-authoritative and does not execute work.
- **Opt-in live Gemini browser evaluation** — local-development operators can now run the Keychain-backed `automation:agent-gemini-browser-eval` wrapper only with explicit live and remote-content flags. It keeps provider/protocol, deterministic synthetic, external Gemini review, and mounted real-editor/browser evidence distinct. The current narrow browser record includes passing active-layer opacity-to-42% and whole-raster horizontal-flip cases; each is backed by the hardened local evaluator described above. Post-commit renderer recovery now requires a fresh unchecked consent segment only when the run was not stopped; Stop/abort recovery stays local-only and terminal.
- **Reviewed Procedure tab** — local-development **Agent Run** now includes a separate **Reviewed Procedure** tab for human-imported, normalized `agent-procedure-v1` JSON. A local audit admits no more than four mutations, requires an exact local preview and acknowledgement before execution, rebinds active-layer targets from a fresh observation, and requires an exact post-mutation preview plus explicit review before continuing. Committed edits are native Undo/Redo commands. Gemini and procedure execution exclude one another synchronously; procedure runs remain in-tab only, make no companion/Gemini request, and create no **Jobs**, storage, export, or reload-resume state. Unknown, authority-bearing, spatial, and unsafe/context-dependent photo actions are rejected. A committed renderer/preview failure retains its local checkpoint and requires a recovery preview before continuation.
- **Reviewed Procedure V2 symbolic roles** — the same local-development tab now imports literal `agent-procedure-v2` JSON through a separate local version-dispatch/audit path. Its initial closed tool set is status, bounded inspection, and role-targeted layer properties. Before V2 can run, a person explicitly binds every symbolic role to a distinct compatible unlocked opaque local candidate; it never auto-matches names. Its closed module-owned mutation operation keeps raw bindings and transient handles private, exposes identity-free results/receipts, and can mint a successor only after privately proving a committed native edit—failed, cancelled, malformed, or no-op attempts cannot advance it. Each native undoable mutation needs an exact `+1` revision, an in-tab symbolic checkpoint/receipt, a new exact preview, and explicit human review before another mutation. A document/object/epoch/history/layer change makes bindings stale and requires a new explicit bind. V2 is provider-free and in-tab only: it has no Gemini call, **Jobs**, storage, Python, shell, filesystem, direct-store, PSD/import-export, browser, spatial, or general scripting authority. Its independently verified provider-free mounted browser suite passed 4/4 in 31.0 seconds, including binding/tab retention, checkpoint/Undo staleness, 720 CSS-pixel/CDP 200% keyboard/overflow/privacy, and genuine 360 CSS-pixel pointer activation; it asserted zero companion/nonlocal requests, a clean console, and green typecheck. This is local mounted proof, not Gemini/live-provider evidence.
- **Agent Run V2 capability handoff** — local-development Agent Run now documents its fixed `gemini-3.6-flash` / `agentic-reasoning-v1` 15-name canonical local protocol surface on `agent-run-v1`, portable capability catalog, and separate agent-run, checked-local, reviewed-local, and manual-only boundaries. The expanded guide covers registry-derived scalar-safe effects, nonspatial selection algebra, compatible layer-stack and style actions, closed typography, and the checked whole-active-raster horizontal/vertical flip: exact source-and-mask snapshots, fixed memory caps, one history command, byte-exact current-renderer Undo/Redo, and mandatory fresh visual review. It explicitly routes localized logo/text removal to human Local Region Treatment rather than model-selected coordinates, masks, treatment, or execution.
- **Expanded closed Agent Run tools** — the local, Gemini 3.6 Flash Agent Run can now request bounded numeric image inspection; add-only non-destructive adjustments; active-layer transforms; a bounded canvas resize; audited Vivid, Matte Fade, or Sepia looks; an exact bounded text layer; and a single-use exact revert of its own last confirmed mutation. Every local mutation still proves one adjacent undo command under the shared Web Lock, then pauses at a fresh exact preview and requires new consent before a later Gemini turn. Inspection carries at most four latest-first pixel-derived numeric results (never pixels, paths, local IDs, or raw model output); the surface remains closed to Python/PSD/shell tools, files, exports, projects, queues, **Jobs**, and spatial execution.
- **Bounded local Agent Run** — Automation now puts a separately enabled local-development Agent Run first in the panel for the active document, only under Vite `serve`; production/static builds omit it even if local flags leak into a build. Each provider turn receives a bounded goal-relevant subset of the closed function catalog, while the local `agent-run-v1` protocol keeps the canonical `get_status`, `validate_recipe`, `apply_recipe`, properties, transforms, inspection, adjustment, resize/look/text, effect/selection/layer-stack, revert, and review/finish/capability-gap boundaries; `apply_photo_action` converts locally to `apply_recipe`. General browser automation stays separate. The loop uses fixed `gemini-3.6-flash` medium thinking through the Keychain-backed loopback companion, with 8 turns, 4 mutations, 5 visual observations, and at most 16 provider requests. Positional handles fail closed on local-ID collisions; names, text, paths, IDs, and pixels stay local. Optional region rectangles remain individually human-added drafts; the person chooses Content-Aware Fill, Opaque Cover, or Regional Blur and approves the exact local result. A dedicated Agent Playwright CI canary covers the mounted surface. Narrow live evidence includes the earlier inspect → Exposure proof and a separate authorized V3 text canary: one provider-backed turn for `Add a text layer “Fresh” in white at font size 48.` created canonical `#ffffff` at deterministic local `x=116`, `y=413` on a 1448 × 1086 document, revision 1 → 2/history 0 → 1, fresh unchecked review, exact Undo/Redo states, 1,641 changed composite pixels, and no browser errors. Its redacted evidence is `ai-treatment-runs/agentic-harness-live/canary-20260729T-live-text-v3-policy/` (report SHA-256 `04d111694288bc306feb4ef94e5092a9252d8a6ca06d4f64991e5d5a6b86f579`). These do not prove broad text quality, cost, availability, deployment, or spatial-removal behavior.
- **AI & Automation lanes and durable recovery** — the saved-project launcher is now **AI & Automation**, with a first-screen explanation of four separate lanes: AI Treatment, planning-only Full Project Request, local region treatment, and reusable recipe. That screen edits and queues nothing. Project Intent handoff now pairwise revalidates mixed one-time and planning-only counts against the canonical handoff and current plan before display; those counts remain descriptive and transfer no authority. Reused `automation:ai-edit` queue job IDs remove a prior `agent-command.json` before every attempt, so a failed rerun cannot leave a stale executable handoff. Live `automation:ai-treatment-run` planning shares the 60-second whole-attempt deadline used by live AI edit/smoke paths; mock mode is unchanged. Recognized post-dispatch Optional Region Suggestion HTTP failures retain fixed safe recovery while provider details stay private, consent remains consumed, and the outcome is conservatively sent or may have been sent. Durable **Resume** changes are written only inside a successfully acquired Web Lock, and unavailable Automation panel execution entries are native disabled controls with an accessible explanation; neither condition queues deferred work.
- **Reviewed transient mutation authority** — disposable AI Treatment canaries and approved durable targets now open under strict, lease-scoped document mutation authority. A malformed lifecycle without that exact authority fails before canary capture, recipe mutation, or export; tokenless, foreign, released, quarantined, stale-tab, and restored-source mutations fail before GPU or store work. Recipe-facing Canvas and editor actions recheck the lease immediately before resource work, while authority stays out of recipes, events, reports, receipts, Jobs, and IndexedDB. Existing deferred canvas work blocks transient admission. Local Region preview also holds the shared cross-tab execution lock, then transfers a private document-transition barrier directly into strict isolation; browser commands cannot overlap its source capture or asynchronous decode. The editor chrome remains inert during opening/restoration, while automation Pause/Cancel controls and the isolated run’s local Blob download activation remain usable. The legacy reverted-variant compatibility path remains permissive and separate.
- **AI Treatment completion, recovery, and replay boundaries** — the final local-region download acknowledgement is now **Confirmed Saved — Finish** and moves focus to a polite completion status; earlier targets retain **Confirmed Saved — Next Photo**. A queued treatment now makes **View Jobs** the primary next action and keeps **Plan Another Treatment** secondary. In **Jobs**, an otherwise eligible **Resume** is disabled when this tab cannot obtain Web Locks, with a fixed explanation that applies only to this tab. Optional Region Suggestions now give fixed, typed recovery for busy, rate-limited, unavailable, timeout, and unusable-response outcomes: no raw provider output, no automatic retry, and a fresh preview plus consent before another request. Consent labels are concise while their adjacent disclosures retain the full transfer, privacy, charge, and sensitive-imagery boundary. `run-ai-treatment-artifact` now reports **AI Treatment Plan Replay**: in addition to the standard Run Report sections, every visible, copied, or downloaded replay report carries only the source artifact’s non-cryptographic correlation fingerprint plus fingerprint/closed-grammar provenance and its no-authority boundary across window API, DOM command, and visible inbox. Project, target, provider, model, and goal fields from the source artifact are not carried into that report. It is deterministic replay only—not proof of canary review, approval, project revision, or target identity; only the external runner approval preflight supports approval claims. Generic live `automation:ai-edit`/`automation:ai-smoke` attempts and live queue items now have a 60-second deadline that aborts stalled transport/body reads; mock behavior is unchanged. One text-only live Gemini smoke authenticated `gemini-3.5-flash-lite` and returned two valid capability-discovery calls before its explicit two-round limit, with no image or edit command and no user image, project content, or region suggestion sent. This verifies authentication and route response only, not planning success, quality, editing, availability, cost, or deployment.
- **Committed Local Region Drafts and Review Handoff** — editing an X, Y, Width, or Height field immediately revokes any stale local result and disables **Preview Local Result** until every coordinate is committed with Enter or focus loss and is valid. A denied local-read request now explains whether to retry **Load Source Locally** or **Skip this photo**; an unavailable source explains that it must be relinked or re-added before retrying. After a browser download request, **Confirmed Saved — Next Photo** announces the next target and resets its treatment and regions. It may then offer the prior confirmed target’s **Last Approved Region Draft** as dashed, memory-only percentage-position ghosts: **Reuse as Drafts** makes fresh editable rectangles only. It never carries a treatment, mask, preview, approval, download, receipt, provider authority, or semantic localization to the new photo, which still needs a target-specific treatment choice, preview, and approval.
- **Region suggestion availability and review** — the development-only **Optional Region Suggestions** helper visibly checks availability before showing its request form. If unavailable, continue with local marking or choose **Check Again**; that user-triggered local status request sends no image, query, consent, treatment, region, execution, or **Jobs** action, does not retry by itself, and preserves the lane-owned query. A suggestion attempt has one 45-second whole-request deadline; **Cancel Request** stops local waiting but cannot retract content already sent. Successful responses use numbered, one-at-a-time **Proposal Review**: the current rectangle shows normalized X, Y, Width, Height, and Area (Width × Height); **Add as Draft**, **Dismiss**, and **Review Next** are memory-only review choices. Only **Add as Draft** creates one ordinary local region; deleting that draft reopens the same proposal. No bulk acceptance, provider retry, persistence, treatment, approval, or batch authority is added.
- **Region suggestion Request Receipt** — after a successful optional suggestion artifact, **Copy Request Receipt** and **Download Request Receipt** provide the fixed `gimpshop-region-suggestion-request-receipt.json` correlation handoff. It is unverified evidence only: the normal UI required consent and showed the exact preview/query, but the receipt does not attest consent, companion origin, provider execution, or its requested model. Preview/query/provider-ID digests and a timestamp can correlate and are not secrets; raw query or image bytes, coordinates, labels, project/source IDs, paths, credentials, provider output, reasoning, treatment, approval, and **Jobs** authority are omitted. A download request does not prove persistence.
- **AI Treatment source-access and regional guidance** — **Describe the Outcome** is the default; **Match a Before & After** remains optional. The compose screen now separates **Photos to Process**, **Test Photo**, and collapsed **Planning Quality**, with focus-only **Next Step** guidance and **Return to Project** when no selected photo has a saved preview. Exact-source local read access may prompt only when running the explicit disposable test/canary or an approved batch, and a prior grant may avoid another browser prompt. Google receives only the exact low-resolution previews separately displayed, reviewed, and consented to, plus the displayed goal, bounded instructions/schema, and selected route—never a full original. A strict recognized regional gap leads with **Mark Regions Locally**; generic gaps retain **Use a Compatible Treatment** and are not recast as coordinates.
- **Jobs download wording** — Jobs now calls exports browser download requests initiated/requested and asks you to confirm files saved; it does not claim browser downloads were persisted.
- **Reviewed Goal Carryover** — a strict recognized local goal of 1–512 already-normalized visible characters can now prefill the editable **What should be located?** draft for Optional Region Suggestions. It carries query text only: it does not prepare a preview, select Content-Aware Fill, Opaque Cover, or Regional Blur, mark a region, grant consent, call a provider, approve, execute, or create **Jobs**. The exact fresh low-resolution PNG and query still appear before a new explicit consent. On **Next Photo**, only the editable query may remain; preview, request binding, consent, and suggestion artifact reset. Generic, unsafe, invalid, or unrecognized goals start blank. This is local UI behavior and contract coverage, not a live-provider claim.
- **Regional Blur local treatment** — **Mark Regions Locally** now offers a third explicitly selected treatment: **Regional Blur — soften a marked area**. Nothing is selected by default, and neither the local advisory nor a model can select, run, approve, or queue it. After a person authors and reviews up to eight rectangles with a 50% union-coverage cap on the exact full-resolution source, the local lane applies a fixed sigma 8, normalized 53-tap separable Gaussian in linear premultiplied space with clamp edges. It accepts sources of at most 12,582,912 pixels, creates a transient local result, decodes the exact pre-treatment and final full-resolution composite PNGs and proves every RGBA8 sample outside the reviewed alpha8 mask is unchanged, then binds that same final PNG to one exact +1 editor-revision witness before approval and browser download. The proof requests Blob-only snapshots, omits two unused full-resolution Base64 copies, and decodes the pre/post artifacts sequentially to reduce peak browser memory. Regional Blur is cosmetic only: it is **not** secure redaction, and details may remain recognizable or recoverable; use **Opaque Cover** for sensitive information. Its pixel-free V3 structural receipt uses the fixed `regional-blur.spatial-treatment-receipt.json` filename and records render precision, sRGB PNG encoding, and the exact verification basis `pre-post-full-resolution-composite-png-decoded-rgba8-v1`. The original, Library snapshot, history, provider state, and **Jobs** remain unchanged. Stale project/source bindings immediately withdraw approval, downloads, confirmation, and cross-target draft reuse. Content-Aware Fill now confirms a byte-exact original readback before accepting rollback; Opaque Cover and Regional Blur already require the same exact rollback proof. This is local implementation and test coverage, not a live-provider or hosted proof.
- **Local Region Treatment** — **Mark Regions Locally** is now available before provider planning and from **Choose a Regional Treatment** when a request needs exact local coverage. It needs no Before/After examples. For every target, independently choose **Content-Aware Fill**, **Opaque Cover**, or **Regional Blur**—there is no default and no model may select it—then review the exact local source and mark up to eight regions with a 50% coverage cap. Content-Aware Fill reconstructs nearby texture; Opaque Cover writes exact black, full-opacity pixels only inside the reviewed full-resolution mask; Regional Blur is cosmetic only and has its own fixed, reviewed contract. Each preview runs in a disposable local document and produces one new flattened PNG for review. The original and Library project stay unchanged. Approval binds the exact source, mask, operation, result digest, and execution receipt before a browser download request. Content-Aware Fill uses the V1 receipt, Opaque Cover the V2 receipt, and Regional Blur the V3 receipt; Review Receipt JSON downloads omit pixels, mask bytes, paths, prompts, provider output, credentials, and hidden reasoning. If full-resolution preparation would downscale for device graphics limits, the lane fails safely without a substitute. Downloads are browser requests, not confirmed persistence.
- **Optional Region Suggestions** — a development-only, locally gated Gemini helper can appear alongside Local Region Treatment when the local companion is ready and `GIMPSHOP_REGION_SUGGESTIONS=1`. It needs fresh explicit consent for each attempt. The only user content sent to Google is the exact displayed PNG (each edge at most 512 px) and exact removal query—not a Before/After pair, the full-resolution source or result, local names or paths, project IDs, source hashes, or Library history. The browser never receives the API key; the local companion authenticates separately. A request is one attempt with no automatic retry; cancellation cannot retract content that may already have been sent. It can return at most four proposal rectangles. Each needs an individual **Add as Draft** action and remains an ordinary editable local region. Suggestions cannot choose a treatment or color, create a mask, preview or execute a treatment, approve a result, transfer to another target, create **Jobs**, or authorize batch work; the person still chooses the treatment, edits regions, previews locally, approves the exact result, and requests its download. Its Gemini Interactions function schema is now a flat bounded object so the documented provider subset can accept it; the stricter local artifact parser still rejects invalid outcome/suggestion combinations. This is contract and local-test coverage only, not live-provider quality, availability, cost, or deployment proof.
- **Jobs Model Activity handoff** — **Copy Model Activity** appears inside **Model Activity** only when safe activity is available. It copies four deterministic allowlisted lines: planner, bounded observed activity (or its unavailable state), frozen recipe, and replay/safety. Receipt-backed planner/route text comes only from a validated local planning receipt; imported, legacy, rejected, and no-receipt records use fixed unverified/unavailable text without echoing unverified provider/model labels or activity. The local descriptive payload omits goals, prompts, tool arguments, raw output, response IDs, project/target/job IDs, fingerprints, pixels, and credentials; copying leaves job authority, status, and controls unchanged, with fixed success or recovery feedback. This is not a live-provider or deployment claim.
- **AI Treatment cleanup request starters** — **Cleanup Request Starters** evolved the initial Request Building Blocks presentation into a transparent review of each exact editable Result, Constraints, and Order sentence before **Add This Result**, **Add These Constraints**, or **Add This Order**. Each action exposes its sentence to assistive technology and changes only the local draft: it never sends, prepares a preview, runs, edits, or queues work. A changed goal follows normal material-goal invalidation and revokes one-attempt consent while preserving already-prepared exact preview bytes; planning still requires explicit preview review and fresh consent. Exact fragments are deduplicated, and an over-limit draft is refused without truncation. This is local UI presentation and draft behavior only: provider, canary, **Jobs**, editor, and Library authority are unchanged, and it is not a live-provider or deployment claim.
- **AI Treatment revision decision** — local-companion plans at **Treatment Plan Ready** now include **Review Decision**: “Does this plan match the requested result, constraints, and step order?” Choose **Revise Request** to restore the preserved draft and exact previews locally. Beside the request, the restored-draft notice says, “Revise Request stayed local. It sent nothing, ran no canary, and changed neither the editor, Library, nor Jobs.” It revokes the current plan, canary, and approval authority, retains only the local comparison baseline for a later **Plan Changes** review, and requires fresh one-attempt consent before another send. Until a new attempt, its retained audit is collapsed as **Previous Attempt Activity** with “This plan was discarded. Nothing ran locally.” The separate local canary does not contact Gemini, approve the plan, or queue the rollout. Imported plans continue to use plan replacement/import controls.
- **Project Intent Candidate Plan Review** — a changed local Project Intent comparison can now open **Review Candidate Plan** before replacement. The modal is explicitly **Local Review**, **Unverified Proposal**, and **Current Plan Unchanged**; it identifies a **Local Companion Proposal** or **Imported Plan** without treating either as verified, then shows safe outcome, scope, allowlisted replayable-step labels, and a correlation-only fingerprint. Exact candidate JSON stays out of the DOM until **Show Exact Candidate JSON** warns that the local payload can contain IDs, model-authored text, arguments, gap prose, and paths. Only after that disclosure, **Copy Candidate JSON** action-time revalidates and writes the exact canonical candidate bytes locally; its fixed success means the browser clipboard-write promise resolved, not that an operating system persisted the clipboard. Fixed success/failure feedback is fenced against stale completion, and a stale or clipboard failure keeps the current baseline and local review unchanged. **Download Candidate JSON** continues to write the fixed `gimpshop-project-intent-candidate.json` file. Reveal, copy, close, and download do not replace the baseline, reset annotations/handoff/activity, consume consent, contact the companion or Google, create **Jobs**, run a canary, approve, or mutate the editor or Library. This is deterministic local/browser proof only, not a live-provider or deployment claim.
- **Project Intent Review in AI Treatment** — a valid Project Intent replayable batch can now open a fresh, local in-memory AI Treatment review with **Review in AI Treatment**. At the action, the handoff is revalidated against the current project; only the compatible replayable recipe, exact ordered targets, and exact representative transfer into a neutral **Local conversion** review. The destination retains category counts only for excluded one-time proposals, planning-only proposals, and capability gaps—never their arguments or prose. It starts with no inherited provider consent, planning activity, canary evidence, approval, **Jobs**, editor, or Library mutation authority; a fresh disposable canary and explicit approval remain required. Copy/download of `gimpshop-project-intent-treatment-handoff.json` remains a separate local artifact and can contain the complete source plan, so its visible counts are not a privacy projection. Reviewer annotations are excluded.
- **Project Intent reviewer annotations and review summaries** — each locally reviewed proposal now supports **Unreviewed**, **Agree**, **Disagree**, or **Defer** plus a local 256 UTF-8-byte note. **Review Next Unreviewed** moves focus through remaining advisory items in canonical plan order and wraps once, while keeping every annotation mounted. It never assigns a disposition, exports, contacts Gemini, or grants execution, canary, or **Jobs** authority; once complete it says, “All items are assessed. Annotations remain advisory.” Unsafe notes receive fixed non-echo recovery copy. Copy/Download Review Summary creates privacy-safe Markdown with user-authored notes, safe labels, a source of local companion proposal or imported plan, and a correlation-only plan fingerprint; it omits model prose, project/target identifiers, arguments, and capability-gap text, and annotations never change the plan or authorize work.
- **Local plan comparisons** — importing a second valid Project Intent Plan now stages a local comparison while retaining the current plan, annotations, and prepared handoff. Review safe aggregate target/lane/step changes, then **Dismiss Comparison** for an identical candidate, **Keep Current Plan** for a changed candidate, or use action-time-revalidated **Replace Current Plan**. Any current identical or changed comparison can also **Copy Comparison Summary** or **Download Comparison Summary** as the fixed privacy-safe local Markdown `gimpshop-project-plan-comparison.md`. It contains only source labels and safe aggregate, lane, and allowlisted step-change signals; it omits outcomes/prompts, IDs/fingerprints, recipe/model/gap/annotation prose, and images/paths. Every summary action revalidates the opaque exact comparison; stale state fails closed and keeps the current plan. The artifact is descriptive only: it neither replaces a plan nor grants approval, provider, canary, **Jobs**, or execution authority, and it makes no provider action. AI Treatment also shows a local, advisory **Plan Changes** card between the current and prior plan with safe counts and labels only. **Send to Gemini & Review Plan** makes one consented planning attempt and stops at **Treatment Plan Ready**; it does not run a canary or mutate the editor or **Jobs**. In plan-ready, **Plan Changes** appears before the separate local, provider-free **Run 1 Disposable Local Canary** action; approval still requires fresh canary evidence bound to the exact plan. In approval review, **Canary Before → Result** evidence leads, followed by advisory changes and the full treatment steps. It exposes only whether the origin changed and the prompt mode/planning effort, each shown as unknown when one or both plans were imported; the first plan has no card, and reimporting an identical plan still begins fresh review and requires a fresh disposable canary. This documents local behavior only and does not claim new live-provider or deployment proof.
- **Retained-baseline Project Intent revision** — development builds can now use **Revise With Gemini** to stage one fresh-consent revision of the current plan. The stored baseline is the current comparison object only: it remains an unverified, review-only **Local Companion Proposal** or **Imported Plan**, never verified plan truth, provider authentication, approval, or execution authority. The task-first revision screen focuses its visible textarea and explains that a fresh preview and consent are still required. Google receives only the disclosed revision request, gridded representative, selected-target count, capability index, and bounded schemas; the same-device loopback companion additionally receives project identity/version plus representative and ordered-target identity/version witnesses solely to validate and compile locally, and does not forward those witnesses to Google. A valid result enters the same local Plan Comparison; **Dismiss Comparison**/**Keep Current Plan** preserve the exact baseline, while action-time-revalidated replacement starts fresh Unreviewed review and clears the old local review artifacts. Cancellation, failure, late/stale results, and project drift keep or invalidate the baseline safely; the workflow grants no provider, job, execution, canary, or approval authority, and this entry does not claim a live provider revision was tested.
- **AI Treatment request preflight** — Fast and Detailed route cards now disclose their exact configured Gemini model, thinking level, provider-round ceiling, and maximum per-provider-round output-token cap. Immediately before sending, the accessible **Gemini Request Preflight** summarizes that selected route, exact provider image roles/count, the **Planning Preview + Canary** target, local rollout count, canary/approval/export boundary, and consent/transfer state, with a return to the exact previews. After approval, each selected target receives one local render/export attempt for one new flattened PNG; attempts can skip or fail, and originals remain unchanged. The preflight is a local review and does not make a provider request, choose a profile automatically, weaken consent, or promise cost or quality.
- **Full Project Request planning-only review** — **Automate Project** now offers **Full Project Request** for a broad typed goal across selected project documents. It locally enlarges a small Library thumbnail before painting its `A1`–`F6` grid so every cell is at least 48 px (for example, 160 × 100 becomes 461 × 288); the whole frame remains visible, but upscaling cannot restore missing source detail and fails closed when the 288 px short edge cannot fit the byte/max-edge budget. The frozen UI/route instruction shows all 19 safe capability summaries and classifications, complete-entry-bounded compact input hints, a neutral structure-only direct `batchRecipe` contract, and actual round-one gateway schemas. Google receives only the disclosed goal, generic-role grid, selected-target count, compact capability index, and bounded schemas; the same-device loopback companion additionally receives project identity/version plus representative and ordered-target identity/version witnesses solely to validate and compile locally, and does not forward those witnesses to Google. Its hint advertises all 25 photo actions, while the shared direct-submit/lazy-describe durable recipe schema admits only the 22 batch-safe actions: the three context-dependent actions must be capability gaps and are rejected during both compile and import. The recipe candidate has no parameter tokens and permits at most 64 schema-derived steps and 16 tags. The following live Gemini results are prior operator-observed local diagnostics; durable receipts are not shipped in this repository and they were not reverified in this current run. Two current-schema-at-the-time local `gemini-3.5-flash-lite`/minimal/AUTO GenerateContent canaries each used one 461 × 288 `A1`–`F6` PNG grid: a safe denoise request returned a one-round, locally valid denoise-plus-export batch with no gaps/one-offs; an explicit request for the three excluded actions returned exactly three gaps and no replayable photo action or one-off. Neither ran a bridge, editor mutation, canary, or **Jobs**. Fast is the default route: `gemini-3.5-flash-lite`/minimal/AUTO, at most two rounds, and 1,024 output tokens. When the companion reports it as available, the user may select Detailed: `gemini-3.6-flash`/medium/AUTO, at most three rounds, and 4,096 output tokens. The selected route is a hard budget with no fallback or automatic escalation. It may use a remaining round for one fixed submit-only repair after an initial prose/no-tool response, or one validation-only correction for a fully screened safe invalid proposal; it never replays provider prose or repairs unsafe, unknown, oversized, authority-bearing, or mixed-error input. The review separates a replayable batch proposal, one-time review actions, planning-only capabilities, and capability gaps; every requested outcome must be assigned to one of those lanes. The feature does not edit a document, run a canary, queue **Jobs**, call an automation bridge, or grant execution authority. Static builds import and review Project Intent Plan JSON only. Canceling cannot retract content already sent to Google and requires fresh consent before another request.
- **Project-native AI Treatment teaching roles** — **Original** and **Desired Result** can now use two distinct previewable project thumbnails as well as uploaded examples. Project teaching images are displayed separately from rollout work and are automatically excluded from rollout targets, **Planning Preview + Canary**, provider-selected project IDs, approval, and durable **Jobs**; uploaded examples do not remove a project target. The workspace reports the teaching-image and rollout-target totals (for example, two project teaching images leave two fewer rollout targets) and blocks planning when none remain.
- **Jobs attention acknowledgements** — unresolved paused, interrupted, failed, and uncertain-cancelled jobs now open directly at **Needs Attention** and can be marked reviewed without altering their recorded status, warnings, receipts, reports, or target-result downloads; reviewed records remain available in **History**.
- **Bounded project thumbnails** — complex image previews now retry at smaller local dimensions before failing closed, so a valid project thumbnail can remain available to AI Treatment without raising its 48 KiB metadata cap.
- **Gemini-first multi-image visual planning** — the Node-only automation CLI now defaults live planning to Gemini
  (`gemini-3.5-flash-lite`), accepts ordered before/desired-after, target, and reference images, and translates
  returned function calls into validated Agent Commands for intentional browser execution. Every generic planning round uses
  seven gateways plus `describe_tool` and a validated `invoke_tool` router instead of resending all 19 schemas; each
  omitted canonical contract is fetched only when needed. Live requests require explicit
  remote-content consent, and browser builds remain provider- and credential-free.
- **AI Treatment for projects** — **Project > Automate Project** now offers **Match a Before & After** and **Describe
  the Outcome** in local development, makes one disposable reviewed canary, and only then queues selected targets for durable rollout. Static builds provide **Run an Imported Treatment Plan**; imported plans are not linked to a prior example session. Plans
  now use strict portable JSON: standard v2 plans remain supported, while v3 now permits one phase-ordered compound
  treatment—an optional leading resize, safe whole-image actions, at most one audited **Vivid**, **Matte
  Fade**, or **Sepia** look after those actions, trailing fixed text, and the fixed `ai-treatment` flattened PNG export. The complete
  audited look snapshot is frozen through review, canary, approval, and durable replay; the provider can select only
  the allowed look ID, never author adjustment parameters, and a snapshotted job never falls back to the mutable live
  registry. Out-of-order phases, custom/multiple looks, and unsafe actions are rejected before a canary.
  **Fast Plan** uses the local `gemini-3.5-flash-lite` minimal-thinking, two-round, 1,024-token route and
  **Detailed Plan** uses the local `gemini-3.6-flash` medium-thinking, three-round, 4,096-token route; both are planning-only, consent-gated,
  and never expose a provider key or browser provider endpoint. Image-bearing AI Treatment planning now exposes exactly two
  structured proposal outcomes: `gimpshop.apply_recipe` and `gimpshop.report_capability_gap`; it has no generic editor tools or
  mutation authority. The recipe proposal is a flat DTO (`resizeSteps`, `photoActionIds`, `lookPresetIds`, and `textLayers`), while
  GIMPshop Web supplies recipe identity, phase order, the product-cleanup loop, and the fixed PNG export before strict validation.
  Generic automation retains its separate
  nine-definition lazy catalog (seven gateways plus read-only schema and router) that reaches all 19 canonical tools without a full first-round schema. Approved replay accepts 22 whole-layer
  photo actions plus witnessed text/canvas mutations, then exactly one new `ai-treatment` PNG export; every live path
  requires explicit remote-content consent. The user chooses an independent **Planning Preview + Canary** from the
  selected eligible targets; both named planner roles send only that low-resolution target plus optional examples.
  **Show What Gemini Sees** now renders the exact painted grid derivatives, dimensions, and MIME types before consent,
  displays the exact outbound goal (including the example-mode fallback), states what remains local, and freezes those
  reviewed in-memory bytes for the eventual request; changing a disclosed image role invalidates the preview and consent.
  Consent is consumed by one provider attempt, including successful planning. Canceled or failed dispatches retain a
  conservative sent-or-maybe-sent status and require fresh consent, while local-only changes to non-representative batch
  membership keep the same preview.
  PNG/JPEG/WebP teaching examples are now magic- and dimension-checked from a bounded encoded header before any browser
  pixel decode, rejecting malformed inputs, either edge over 16,384 px, or more than 64 million declared pixels while
  accepting large valid WebP frame payloads without buffering their compressed bytes into the probe.
  Planning usually ends after one provider round; Fast is capped at two total rounds and Detailed at three, then runs one local canary and creates one local export per target only after approval. Provider-bound
  image labels are generic and local filenames/titles do not leave the device. V3 fixed text always needs leading
  resize; a v2 no-resize text plan is limited to same-size snapshot-backed selections. Imported treatment dimensions are bounded and the treatment export cannot override the
  fixed unscaled PNG settings. The approach choice now describes that bounded scope before setup, uses an explicit
  **Continue** action, and caps the Planning Preview + Canary picker in its own labeled scroll region. Match a Before &
  After review shows **Original → Desired Result** alongside **Canary Before → Canary Result**. Frozen-look review
  names its adjustment operations and explains that approval queues flattened PNG attempts; **Approve & Queue N Targets** keeps
  that outcome explicit. Approved treatment jobs now retain only bounded,
  **Unverified Reported Planner** provenance for local correlation, and neutralize planner-provided recipe identity,
  narration, and tags while preserving reviewed executable steps. Their privacy-safe queue names use only closed
  mutation categories plus a plan marker; they do not retain goals/prompts, example or source imagery, provider
  responses, endpoints, or credentials.
  The default local Gemini transport remains `generateContent`; AI Treatment uses provider-compatible `AUTO` function calling because
  the exact required/`ANY` schema was rejected by that route, while local validation still accepts only an exact recipe or capability gap.
  Generic required mapping remains unchanged. An operator-only `GIMPSHOP_GEMINI_TRANSPORT=interactions`
  canary is stateless, has an explicit `generate-content` rollback, never auto-falls back, and has not been live-provider
  verified.
  Plan-ready and canary review now show the complete local treatment-step audit. A Fast capability gap can offer
  **Try Detailed Plan**, but it never silently escalates or dispatches: choosing it clears the old plan and consent,
  then requires a fresh Detailed Plan confirmation.
  Handle-backed canaries and durable jobs now bind SHA-256 exact-byte v2 source witnesses, so a same-size/same-time
  replacement cannot silently receive the approved treatment; the witness stores no path, handle, tile id, or pixels.
  Metadata-only legacy handle jobs fail closed, snapshots retain their existing behavior, and lease checkpoints fence
  slow work plus post-encode downloads. Approved planning is performed once for the selected Planning Preview + Canary;
  the resulting reviewed recipe replays locally for each target and never calls the provider per target.
- **Checkpointed Jobs and safe model activity** — Durable project batches now use a DB-v3 metadata-only `jobItems`
  target ledger. They run one target at a time, show target progress, FIFO queue position, and observed attempt-time
  throughput/estimated remaining time, and expose **Pause After Current Target** plus safe remaining-only resume.
  **Cancel** stops at a cooperative checkpoint and preserves already requested/completed downloads; an uncertain
  dispatched target requires project review and a new batch. **Model Activity** now durably shows reported route/model,
  the validated frozen recipe, and when a local-companion plan completes, only its sanitized thinking/budget/observed
  validated-round/**plan validated** receipt—never hidden reasoning, raw prompts/responses, credentials, image bytes,
  or local image names. Imported and legacy plans omit that receipt. The companion planning POST can emit bounded
  stage/round activity as NDJSON while
  retaining its JSON response compatibility. It enables no provider storage, caching, Files API, or stateful
  interactions. Narrow local-provider evidence now covers one image-bearing 160×100 WebP target on each GenerateContent profile:
  Detailed Plan (`gemini-3.6-flash`) and Fast Plan (`gemini-3.5-flash-lite`) each produced a locally validated treatment, a visually
  inspected disposable canary, and a durable one-target job with 1 processed, 1 exported, and 0 skipped. The Fast run also exercised
  Copy Report Summary and target-results CSV handoffs. This does not establish provider pricing/cost, broad performance, account/quota
  behavior, heterogeneous real-photo quality, deployment behavior, or live Interactions transport behavior.
- **Closed local planning and guarded AI Treatment runner** — planning goals now fail locally without echoing unsafe
  credential/token, opaque-payload, or invisible/bidirectional-formatting input. Gemini and OpenAI-style responses
  pass the same strict bounded envelope: malformed/prose/multiple-call outcomes fail closed, and a missing initial
  function call can receive only one fixed non-echo correction. Recovery distinguishes an exact local
  **provider not contacted** receipt from conservative **sent or may have been sent** state, preserves the preview,
  and never retries automatically. The checked-in synthetic planning-contract matrix covers those boundaries without
  a live provider call. **Jobs** keeps local operator state, safe model activity, ledger-derived cancellation receipts,
  and one copy/downloadable **Unverified Reported Planner** Planning Receipt with no actual-usage or execution-authority
  claim. **Full Project Request** retains planning review only, except for its local, unverified export-only AI Treatment
  v3-intersection review handoff; it adds neither a dispatcher nor per-action approval decisions. `automation:ai-treatment-run` now makes a reviewed provider-planned
  or mock canary first, writes fingerprinted `approval.json` only after screenshot/export evidence, then uses
  `--approved-artifact` plus the original ordered targets for zero-provider local replay of later targets.
  `--approve-all` is retired and fails before files, browser state, or credentials are read. The runner pre-decodes
  and caches targets before its first mutation and starts its editor on a child-owned ephemeral strict port, preventing
  late corrupt-target partial runs and stale-server attachment. Approved portable-look plans cross the narrow
  `run-ai-treatment-artifact` bridge, which revalidates the serialized artifact and captured audited look snapshot;
  the bridge is intentionally absent from model tool schemas. Local/mock and provider-independent checks do not prove
  live Gemini/OpenAI calls, deployment, billing, or hosted verification.
- **Project-first automation and durable Jobs** — Pro now provides **Automate Project** for source and recipe review
  before queueing a project batch, plus **Jobs** for local receipts, progress, source-permission/skipped outcomes,
  export metadata, and report summaries. Browser execution requires Web Locks and fails closed without them; jobs with
  possible side effects remain review-required rather than replaying automatically.
- **Editable Library snapshots with explicit fallback** — Library captures and saved versions retain editable raster
  sources and masks when possible. When only a rendered capture fits the budget, **Save Flattened Snapshot** requires
  confirmation and clearly states the loss of separately editable layers, masks, and effects.
- **Honest portable-project results and storage repair** — Project archive import/export now presents included and
  skipped documents with bounded archive limits, while durable snapshot tile metadata can reconcile interrupted
  provisioning/deletion work and refuses corrupt editable resources rather than silently flattening them.
- **Project-batch agent automation** — agents can now invoke `gimpshop.run_project_batch`
  through API-safe tool calls, DOM events, or the visible Agent Command inbox. The browser
  hydrates the selected local Library project, runs the supplied recipe across its documents,
  and publishes the same combined batch report used by the editor.
- **Isolated durable reference foundations** — generated-reference storage now canonicalizes approved decoded pixels
  into a fresh metadata-free PNG before hashing and storage, and fails closed without a trusted canonicalizer. Its
  ordered, duplicate-preserving request/provenance and receipt v2 checks preserve project lineage, distinguish
  before-provider/response/uncertain outcomes, fence late results, and require explicit linked-retry acknowledgement.
  It does not invoke Nano Banana or expose generated-image work in the UI. Versioned complete look snapshots are the
  runtime authority for snapshotted ordinary-automation jobs with no live-registry fallback. Human-approved,
  source-bound spatial-region contracts freeze their inputs before asynchronous work, but are not yet integrated.
- **Project Hub — PM-first landing** — the app now opens into a full-screen **Project
  Hub**, and the editor is a space you enter by opening a document and leave again with
  your open tabs preserved. A left rail (a segmented row on narrow screens) switches
  three sections: **Projects** (every project and document), **Recents** (thumbnail
  cards with one-click reopen and a folder-import row), and **Start** (New, Open,
  Import, quick canvas, paste, and the guided sample tours). Every boot lands on the
  hub; the landing section adapts — **Projects** when you already have projects, else
  **Start** so the fastest way to begin stays front and centre. A **Continue editing**
  strip shows a card per open tab for jumping straight back into the editor.
- **Return to the Project Hub, tabs preserved** — leave the editor for the hub in four
  ways, none of which closes or changes your open documents: the menu-bar **wordmark
  button** (_Open the Project Hub_), **Window ▸ Project Hub** or **Shift+Cmd+P**, the
  **Home button** on the document tab strip (_Back to the Project Hub_), or by closing
  the last open tab. Inside the hub, **Esc** backs out of a project detail view to the
  grid, or returns to the editor when a document is open.
- **Recents with one-click reopen** — recent cards show a thumbnail, name, kind, and
  relative time, and the recent list grew from 8 to 12 entries. On Chromium browsers
  a captured file handle reopens the exact file in one click (after a first-use
  permission confirm); Safari and Firefox reopen the picker pre-named for that entry
  (Pick again).
- **Multi-file open and folder import** — **Open File** now accepts multiple files at
  once, each opening in its own tab. New **File → Open Folder…**
  (`editor.file.open-folder`) imports every supported image in a folder — the native
  folder picker on Chromium, the multi-file picker as a fallback on Safari/Firefox.
  Drag-and-drop opens every dropped supported file. New **File → Close Document**
  (`editor.file.close-document`) closes the active document.
- **Projects (Pro)** — a dockable **Projects** panel for durable, named collections of
  documents. Add the current document as a durable local snapshot, reopen documents
  into tabs (snapshot- or file-handle-backed), rename/remove/delete, and **Export all
  documents** as one PNG per document. Also available as a **Project documents** batch
  source in the Automation panel and via the `gimpshop.run_project_batch` agent tool.
- **Projects section** — a full-content view of every project and every document,
  **free in both Essentials and Pro**, now the **Projects** section of the Project Hub.
  Reach it from the hub's navigation rail or the **Open in the Projects browser** button
  on a Pro Projects-panel row. Grid of project cards (cover thumbnail, color dot,
  document count, updated time) with a filter and **New Project**; a detail view per
  project with inline rename, an eight-swatch color tag, a **none** option, and delete.
- **Bulk ingest onto projects, no tabs** — drop a folder or files onto a project card, or use the project
  detail **Add files… / Add folder…** buttons and whole-pane drop target, to add every supported image to
  a project as a document **without opening an editor tab or touching the GPU compositor**. Ingest is
  CPU-only and sequential; on Chromium each file stores a cheap re-openable handle plus a small thumbnail
  (so hundreds of files scale), while Safari/Firefox drops and pickers fall back to durable per-layer
  snapshots. One aggregate **Added N · Skipped M** toast reports the batch. Folder picking is Chromium-only.
- **Lightroom-style culling and ratings** — each project document gains a star **rating** (1–5) and a
  **pick / reject** flag, shown as corner badges in the documents grid. A filter row (**All / Picks /
  Rejects / ★1–5**), a sort control (**Added / Rating / Title**), and batch actions (**Export picks**,
  **Remove rejects**) act on the filtered set. A full-viewport **Cull** overlay drives it keyboard-first:
  arrows/**Space** navigate, **1**–**5** rate then auto-advance, **0** clears the rating, **P**/**X** flag
  pick/reject then auto-advance, **U** clears the flag, **Esc** closes. Ratings and flags are editorial
  metadata that sync with Cloud backup.
- **Per-document version history** — **Save version** in the Pro **Projects** panel archives the active
  document's current head as a full on-device copy (up to five per document; the oldest is evicted). The
  documents grid shows **Versions (N)** with **Open a copy** (a non-destructive new tab) and **Restore**
  (the current head becomes a saved version). Version pixels are **stored on this device only** and are
  never uploaded, even for a Cloud-backed project.
- **Hub-wide search** — a search box in the Project Hub header searches every project name, note, and
  document title across your whole library, with grouped, highlighted results ranked name → document
  title → notes. Enter or click jumps to the project; a document hit briefly highlights its tile.
- **Portable single-file projects** — **Export project…** writes a portable **`.gimpshoproj`** archive
  containing the project's metadata (including ratings and flags), a full-fidelity `.gimpshop` archive per
  snapshot document, and the original bytes of file-backed documents. Opening or dropping a `.gimpshoproj`
  file imports it as a fresh **Local** project (names de-collided) and jumps the hub to it — never opening
  a tab. Placeholder ("on another device") documents and version history are excluded by design.
- **Hub organization** — the Projects grid gains a sort control (**Updated / Name / Created / Size**),
  color-tag filter chips (ANDed with the name filter), and a **Duplicate project** action on each card's
  menu that ref-shares documents (no pixel copy) and produces a Local-only copy.

### Changed

- **Safer Jobs and culling recovery.** Opening a project from **Jobs** now closes both Jobs and the underlying
  **Automate Project** workspace before routing and focusing that project. **Remove Rejects** stays visibly busy,
  prevents duplicate confirmation, and reports every removed or failed document with a retry path.
- **Automation now leads with the job, not integration plumbing.** The Pro panel opens to a compact labelled recipe
  picker, primary Run action, immediate result, and Batch controls. Recipe steps, variants, and developer/agent tools
  remain keyboard-accessible behind default-closed disclosures, while project runs hand off visibly to **Jobs**.
- **Project workflows are safer and easier on phones.** Hub search activation now focuses the destination project,
  the visible workspace switch and idempotent Project Hub command remain available while the Hub is open, and
  320–480 px layouts keep search, project cards, ratings, flags, and culling controls reachable without overflow.
- **Standalone builds no longer ship hosted-only code.** The Supabase admission client is now compiled only into
  hosted artifacts, and the Jobs dialog loads on demand, keeping the default offline entry within its startup budget.
- **Cull is now a full-screen lightbox.** Culling a project opens an opaque, edge-to-edge review surface that
  fully replaces the workspace (instead of a translucent overlay you could see the editor through), laid out as a
  slim control bar (Close, project title, an "N of M" position counter, rating/flag controls, and a compact key
  legend), a large letterboxed preview, and a horizontally scrolling filmstrip. The filmstrip is keyboard-navigable
  with visible focus rings, and closing the lightbox returns focus to the **Cull** button you opened it from. The
  keyboard model is unchanged.
- **The hub header search is the single project-search surface.** The Projects grid's separate "Filter projects…"
  box is removed; the header search (project names, notes, and document titles) covers the whole library. The header
  search now appears only once your library has content, and the hub header's New/Open/Import quick actions are
  hidden on **Start** (whose tiles already are those actions) so nothing is doubled up.
- **The Projects grid toolbar is scoped to the grid.** The sort control, color-tag chips, and **New Project** button
  render only when the grid is showing and you already have at least one project — never over a project's detail view
  or over the empty state (whose card carries the create action). Color-tag chips now list only the colors actually in
  use, and the header wraps gracefully on narrow windows without truncating **New Project**.
- **Project detail leads with your documents.** The detail view reorders to header → documents grid → a single
  compact metadata-and-analytics strip → a collapsible Notes area (collapsed on a project with no notes yet, expanded
  when it already has notes). Snapshot documents no longer show a source badge (only **File** and **On another device**
  are badged), and an unrated document tile reveals its star row on hover or focus so the grid stays uncluttered.
- **Start section polish.** The New / Open File / Import folder tiles now sit in one balanced row that no longer
  orphans **Import folder**, the sample action is honestly labelled **Open the sample document**, and an empty library
  gets a one-line footer card with a **Create a project** button that jumps to the Projects section.
- **Hub File menu trimmed.** While the Project Hub is open, the **File** menu shows only its four library-relevant
  items — New…, Open…, Open Recent…, and Open Folder… — and every menu item across the app now uses the Unicode
  ellipsis (…). Every command stays reachable through the command palette and keyboard shortcuts.
- **Consistent product voice.** Copy was normalized across menus, dialogs, tooltips, toasts, and empty states —
  Title Case dialog titles (for example **Close Document**), curly quotes for quoted names and echoed queries, and one
  shared empty-state voice.
- **Keyboard and accessibility.** While the hub is open the editor shortcuts are suspended except the always-safe
  global keys (Cmd+K, Cmd+N, Shift+Cmd+P, and ? / F1), and the shortcuts cheat-sheet gains **Project Hub** and **Cull
  Mode** sections. The active layer is now announced to assistive tech, color tags carry a text equivalent, and the
  command-palette pin control and cull thumbnails gained focus rings.
- **The Project Hub replaces the old Home dashboard and Projects overlay.** The former
  Home start choices moved into the hub's **Start** section, recents into **Recents**,
  and the standalone Projects overlay into the **Projects** section. The **Window ▸
  Projects…** command (`editor.window.projects-browser`) is renamed to **Window ▸
  Project Hub** (`editor.window.project-hub`) and gains the **Shift+Cmd+P** shortcut;
  the **Browse your projects** Home tile is retired.
- **Project notes & honest local analytics** — each project gains autosaved notes (capped
  at 10,000 characters) and an analytics strip: documents, total size on this device,
  total megapixels, layers, and a device-storage meter. Every figure is computed and
  stored locally from data the app already holds, and the analytics counters are never
  uploaded.
- **Cloud backup (hosted builds only)** — a signed-in hosted user can opt an individual
  project into **Cloud backup** and restore it on another device. It uploads the project's
  metadata (name, notes, color, per-document metadata + thumbnails) and one lossless
  `.gimpshop` archive per snapshot document (≤50 MiB each) to a private, owner-scoped
  Supabase Storage bucket; reconciliation is last-write-wins ("backup", not sync). States
  surface as **Local only**, **Backing up…**, **Backed up**, **Backup error — Retry**, and
  **Cloud copy replaced**. Deleting a backup is real deletion, deleting a hosted account
  removes all backed-up projects and files, and standalone builds render no Cloud backup UI
  at all. Documents backed by an on-disk file are never uploaded (they appear "on another
  device" remotely).
- Home & Library data — recents thumbnails, captured file handles, project metadata, and
  document snapshots — is stored in IndexedDB on your device. Nothing is uploaded except a
  project you personally opt into **Cloud backup** (hosted builds only), and even then only
  that project's metadata and snapshot documents are uploaded — never your recents,
  analytics counters, undo history, recovery data, or file handles.

### Fixed

- **AI Treatment consent accessibility** — the unpaid-quota, training-use, and sensitive-imagery disclosure now precedes consent and is always included in the checkbox’s accessible description; an unsafe-goal warning composes with it. This is presentation-only: payload, consent, provider, canary, **Jobs**, editor, and Library behavior are unchanged, and it makes no live-provider or deployment claim.
- **Jobs degraded health** — local browser/IndexedDB health now uses one shared precedence: fatal history, unconfirmed mutation, runner unavailable, runner retrying, then stale snapshot. The launcher presents exactly one matching badge and accessible state; **Jobs** shows grouped fixed-copy notices before privacy, never raw infrastructure errors, and a footer that does not contradict degraded health. Existing controls and job authority are unchanged. This is local UI reliability only, not a provider or deployment claim.
- **Jobs hydration supersession** — authoritative empty local snapshots remain authoritative; stale overlapping hydrate success or failure cannot leave **Jobs** loading or resurrect older records. Confirmed durable mutations reconcile a complete fresh local list while preserving their confirmed result. This is local IndexedDB/UI reliability only, not a provider or deployment claim.
- **AI Treatment planning close guard** — while a consented Gemini planning request is active, the project workspace now keeps Close, the header close control, Escape, and outside interaction unavailable until **Cancel Planning** or settlement. Cancelling retains the sent-or-may-have-been-sent boundary, fences late responses, and requires fresh consent for another provider attempt.
- **AI Treatment status recovery is draft-safe.** Checking or rechecking the local connection is provider-free and preserves the
  current goal, target, preview, and consent. Planning activity reports only safe stage/round/elapsed status and the configured
  “up to”/“max” ceilings, never hidden reasoning or raw provider output.
- **Canvas corner widgets no longer collide.** The notification bell now stacks just above the zoom/view bar
  (instead of overlapping it), and the bottom-left suggestion strip no longer reserves phantom panel-width space
  when the workspace is narrow.
- **Truncated command names are readable again.** Contextual action-bar tooltips are rebuilt as label + rationale,
  so hovering always reveals a command name that was cut off in the bar.
- **Fatal engine errors offer a way out.** The fatal rendering-error box gained a **Reload** button.
- **Honest failure states for library actions.** Fire-and-forget library mutations now surface a toast if they
  fail, the cloud-sync badge title carries the real last error, and an ingest run's skip toast names up to two
  skip reasons instead of a bare count.
- **Regional Blur now accepts standard 12 MP phone photos.** Its fixed source limit rises to 12,582,912 pixels, including 4032 × 3024, 4000 × 3000, and 4096 × 3072 sources. An over-limit Source now sees a fixed-contract notice before Preview, and a Preview request stops before transient preparation or mask staging; it can try the larger shared mask limit used by Content-Aware Fill and Opaque Cover, or a smaller copy.

- **BYO-key browser provider turns no longer hang indefinitely.** In the agentic artifact, each turn now has one
  45-second whole-turn deadline; pressing Stop settles immediately, and late provider or local validation work
  cannot start another request. Expiry uses the existing timeout state, makes no automatic retry, and leaves the
  run's consent rules unchanged.

- **Agent Run now names turn exhaustion on both final-review terminal paths.** When a bounded run uses its last turn while preparing a final local review—or cannot prepare that review—the receipt now says that the turn allowance ended. A successfully prepared final preview still owns the live status banner, so the next review action remains clear. No turn, edit, visual, or wire limit changed.

- A durable, local-only **Assignment** record now exists beneath the surface: a named brief with constraints, success checks, and a chain of per-run segment references, stored under a `gimpshop:`-prefixed key that Erase Local Data already covers. It carries no execution authority — every segment re-prepares and re-reviews from zero — and no interface surfaces it yet; the Project Hub strip and workspace wiring land in follow-up lanes.

- The BYO-key arming card now states what arming buys in the provider's own unit: the run's request ceiling (turns times the per-turn request cap), the recipient it goes to, and — in so many words — that these are request counts, never a cost or a price, because GIMPshop Web cannot see what a provider charges. A BYO-key run that fails at the transport now also reads as a setup question instead of an agent failure: it names the provider that actually refused the request and points at the stored key as the most common cause, rather than calling Gemini "temporarily unavailable" on an OpenAI run and advising a wait that could never help.
- A handoff into a busy Agent Run now **queues instead of refusing**. Creative Studio's Delivery stage reports the direction is waiting in the brief inbox at its position rather than "Finish or clear it there", and Run History's **Use as New Goal** queues the goal while a run is live instead of only announcing the lock. Queued briefs are local-only drafts in a bounded first-in-first-out inbox (`localStorage`, covered by Erase Local Data); when the run ends and the composer is free, the next brief lands in the goal field as an ordinary unsent draft. Nothing starts on its own — every existing preview, consent, and review step still stands, and a full or unreadable inbox still refuses with the original message. No surface lists the queue yet; that lands in a later round.
- The milestone review's deferred-edit list now offers batch triage on the same per-card gestures: **Keep All Passed (N)** keeps every passed edit in one press, and **Undo the Newest N…** undoes the provable newest-first run of non-passing edits behind a two-press destructive confirmation that names the count, stops at the first refusal, and returns no run budget. Cards that sit below a passed edit say so in words before the press — the positional fact behind the "undo the later deferred edits first" refusal now appears beside the button instead of after it — and the list states how many decisions the next run is waiting on. Proposal review adds a figure-free, advisory **Local guess** confidence line built only from evidence the review already shows; it approves nothing and blocks nothing. A post-run **Refine This Run…** card (built and proven in isolation; deliberately not mounted yet, so it ships no bytes and no surface until its workspace wiring lands) can seed a follow-up goal draft carrying the prior goal verbatim plus the kept edits' exact values — a draft only, with a fresh preview and consent still ahead of any edit.

- It is now safe to look away from a live Agent Run. Closing the workspace over a live run offers **Park Run & Close** — it saves the same local recovery checkpoint the safe-boundary auto-save writes, keeps your own goal text on this device, and refuses to close if the save cannot be written — while reloading or closing the tab now prompts for the run itself, not just for unsaved document changes. The checkpoint's Jobs row now says a run is waiting on you rather than describing an operations artifact, and continuing it drafts your parked goal text back into the goal box when it exactly matches the checkpoint. The run itself never comes back: no proposal, no permission to change anything, and a fresh exact preview and fresh consent are still required before any edit. Runs started from an Assignment now also close their segment with the witnessed outcome, and a brief queued in an earlier session now lands in the free composer as soon as the workspace opens.
- When the Agent Run goal preflight reads a goal as **Not Specific Enough Yet**, the composer now offers tappable clarifier questions — what it should apply to, which direction, which operation — whose choices **append their exact visible words** to the end of the goal. What was typed stays as typed, byte for byte: a choice that would cross the 2000-character limit is disabled instead of trimming anything, a choice already in the goal is disabled instead of stacking, and the badge simply re-reads the result. Everything happens on this device before any request, consent, or spend, and the re-read verdict remains the same advisory guess it always was. A verdict decided by a manual or human-step capability now also says in one line what that boundary means, and the workspace can offer the existing **Show What It Can Do** capability browser one click from such a verdict once it supplies the control.

- Agent Run now narrates its waits and its failures with what it actually measured. While a provider turn is in flight, the status panel shows how long this session's earlier turns usually took (a median of on-device timings, labelled as this session's) beside how long the current one has waited — never a countdown, a percentage, or a claim about provider-side progress — and a wait that runs long states that the 45-second limit stops this browser's waiting but cannot stop work already started at the provider. A mechanical failure (timeout, rate limit, unusable or stale answer, unreachable provider, refused request, failed local step) now ends in a story: the pinned status sentence, whether any edits were applied and that they stay undoable, what another attempt costs (one turn, a fresh exact preview, fresh consent), and the existing Prepare/Clear controls beside it. The receipt ledger gains a collapsed "While you were away" catch-up that counts unseen journal steps — applied, undone, failed, stopped safely, looked at — states that the bounded journal holds only its most recent 48 steps when that is so, and clears once read. BYO-key runs also stop reading "Gemini" mid-turn on the streaming stages and the invalid/stale-response, invalid-plan, and waiting-for-provider sentences: each now names the provider the bytes actually go to.

- Agent Run's provider is now taught the numeric-verification rule ahead of its wiring: a mutation sent with an expectation and measured as a decisive pass may later stand as its own post-mutation evidence (ADR 0067). Nothing else changes yet — the evidence fence still requires a visual review after every mutation until the workspace wiring lands, and the new verification-record and harness-default grading modules ship inert.
- A local **taste ledger** now exists beneath the surface: the Keep/Undo verdicts and Compare-Options strength picks the operator already gives can be tallied as closed-vocabulary integers per operation class — no goal text, no timestamps, no identities of any kind — under a `gimpshop:`-prefixed key that Erase Local Data already covers. Counters are bounded and halve on saturation so an old opinion decays; below five decisions in a class, and on any tie, the ledger reports nothing at all. It carries no authority, reorders nothing, pre-selects nothing, and nothing derived from it ever crosses the wire. No interface writes or reads it yet — the workspace wiring, the symmetric "Undone before on this device" note it exists to enable, and the inspect/reset panel land in a follow-up lane; until then the record stays inspectable and erasable through its library functions and the ordinary Erase Local Data sweep.
- Deterministic local **edit critics** now exist beneath the surface (built and proven in isolation; deliberately not mounted, so they ship no bytes and no surface until their review-card wiring lands): pure functions that read the numeric receipts the harness already holds and state, with a number, whether an approved edit introduced highlight or shadow clipping, drifted the white balance, collapsed zone contrast, clipped chroma into the gamut edge, suggested tone banding, or changed the image negligibly or heavily in mean ΔE00. Every critic states whether the pixels moved as the run claimed — never whether the photograph is pleasing — a missing receipt reads as "not measured", never as clean, and a critic verdict keeps or undoes nothing on its own. The agent task-success benchmark also records its **first committed measurement**: a scoreboard row for the deterministic lexicon planner (11 pass, 13 unverifiable for want of the not-yet-shipped image capture, 4 refused with their exact codes, 0 failed), committed under the existing measurement-only claims block and pinned byte-identical to a real execution of all 28 tasks.
- Agent Run’s goal composer can now point a goal at a stored selection without anyone typing an ordinal from memory: a collapsed **Point at a Stored Selection** picker lists the document’s stored selections with their current slot numbers and names, appends the exact accepted sentence (`Load saved selection N.`) to the end of the goal without changing anything already typed, and repeats the renumbering caveat — slot numbers are positions, so a delete renumbers the ones after it. The goal preflight card gains a live binding readout that asks the real run policy about every slot the goal names and re-reads the store as it changes: it states which entry the slot holds right now, that an empty slot will be refused, or that the goal as written will not be accepted even though the slot sentence alone would be. Saving still happens only through the human Select ▸ Save Selection dialog, and nothing about a stored selection — name, bounds, or count — travels to a provider.
- Agent Run's **Continue in a New Run** now carries your working posture across the seam instead of dropping it: the new segment keeps the run source the previous segment actually ran on and your Plan Mode setting, and both continuation cards list what the previous segment could not serve under **Not done in the last segment** — a list that stays on this device and never travels to a provider. A continued segment also refuses to start if the provider identity no longer matches the previous segment's (a changed selector, or a connection change underneath it), with an explanation beside the composer instead of a silent reroute; the next start is an ordinary fresh run on the source now selected. What is never carried is unchanged and now stated as an invariant: every segment still prepares its own fresh exact preview, asks for consent again, and starts a full fresh budget with an empty journal.
- Pressing Run on an Agent Run whose document is tracked in a Library project now first saves an ordinary Library version of the document as it was before the run, and the stored run's History row offers **Reopen pre-run version** — an offer that states its own limits: it opens the saved pre-run version as a new document tab, it does not change the document you are working in or preserve its identity, and edits made after the run started are not in it. When the version cannot be saved (untracked document, all five version slots in use, snapshot budget exceeded, capture failure, refused Library write), the run proceeds exactly as before with a persistent "This run is not snapshot-protected — …" notice naming the coded reason; the save never evicts a version you saved by hand and never silently downgrades an editable capture to flattened. (The trigger awaits its workspace wiring; until then nothing is captured and no notice appears.)
- The **Undo This Attempt & Try Again?** repair offer now includes a retry outlook beneath the measured shortfall: whether this attempt measured closer to its target than the one before it, the measured distance when one exists, which way the next attempt will be asked to move each missed measurement, and a plain statement that the run stops rather than trying again if the next attempt does not get closer. Per ADR 0062, proposals eligible for repair can also offer an opt-in **"Undo automatically if this misses the prediction above"** checkbox beside the agent's displayed prediction — a one-time, one-proposal pre-authorization of the undo only; the retry it schedules still comes back for its own ordinary review, and declining or ignoring it leaves today's Keep/Undo prompt exactly as it is. Ticking it and approving now actually schedules the automatic undo: a missed prediction reverts and refunds the attempt through the same proven path the milestone-deferred posture already used, with no offer card and no click, while any identity mismatch degrades to today's ordinary offer instead of executing silently. (Auto-previewing the retry's own new proposal is a follow-up lane; until then the retry still needs its own manual Prepare step.)
- The Agent Run plan review card's per-step editing and prediction scorecard now exist beneath the surface, built and proven in isolation ahead of their workspace wiring: a plan step can be marked for exact review even when its own timing would defer it, and the plan can be truncated to a shorter prefix instead of only approved or declined whole — both are tighten-only, so an edited plan can only ever authorize less than the one proposed, never more. The scorecard tallies, in words, how many of a local plan's own predictions held, missed, or could not be measured, and a measured miss against the plan's own stated direction withdraws a standing per-edit-class approval and explains why. Until the workspace wiring lands, the plan review card renders exactly as before and neither surface is reachable.
- The Procedure Skill Library gains a second, additive **Export with Provenance** button beside the unchanged **Export Source**: it downloads the same admitted source wrapped with a computed provenance manifest (tools called, ADR 0010 capability classes, parameter ranges, worst-case bounds, and the exact human-authored text it carries) and a source digest. The Reviewed Procedure V3 workspace now unwraps a recognized envelope file behind its existing byte fence — an edit made after the digest was minted is rejected — and shows a collapsed **What this procedure calls, and how it compares to your operation policy** disclosure before role binding, diffing the recomputed manifest's capability classes against the importer's own local operation policy. The comparison is advisory only and gates nothing; no signature, verified author, or trust claim is made anywhere in this feature.
- Agent Run now lets an operator narrow the click they re-tick on every post-commit preview into a counted standing grant (ADR 0061): a second, default-unchecked checkbox on the first post-commit review of a segment offers to keep auto-consenting up to four further exact previews, clamped to the segment's own remaining visual-observation budget, with a persistent chip showing the exact count left and one-click revocation. The grant covers only the preview transfer — it never approves an edit, never clicks **Review & Continue** for you, and every edit still gets its own Keep/Undo review. A document change, a goal edit, **Stop**, a trust-dial or authority-profile change, or reaching zero all clear the grant with no further gesture required.

## [0.0.0] — Initial shipped state

The first fully assembled build of the editor. Summarized from the milestone
history in `PLAN.md`; see that file for per-milestone acceptance detail.

### Added

- **WebGL2 engine & document model** — linear-light RGBA16F compositor (with an
  RGBA8 fallback), sRGB↔linear color management, GEGL-style non-destructive layer
  model (layers, groups, masks, per-layer effect stack), and a viewport with
  smooth pan/zoom.
- **Layers, masks & blend modes** — full Layers panel (add/delete/duplicate/reorder,
  opacity, visibility, lock, rename, groups, live thumbnails), layer masks, and the
  complete GIMP blend-mode set (54 modes across default-linear and legacy/perceptual
  families, including LCh), selectable per layer.
- **Adjustments & filters** — non-destructive GEGL-style node graph and adjustment
  layers covering the tone/color and spatial-filter op set (Brightness-Contrast,
  Levels, Curves, Exposure, Threshold, Invert, Desaturate, Posterize, Hue-Saturation,
  Color Balance, Gaussian Blur, Unsharp, Sharpen, Noise, Pixelize, and more —
  54 operations across 8 categories), with live-preview Properties panel widgets
  (interactive curves, level sliders over a histogram).
- **Paint & selection tools** — selection-mask model with replace/add/subtract/intersect;
  rectangle/ellipse marquee, freehand lasso, fuzzy-select/select-by-color; all/none/invert/
  feather/grow/shrink/border and marching-ants; brush/pencil/eraser (GIMP dab engine),
  bucket, gradient, color picker; move/nudge, crop, and transform, all undoable via the
  history stack.
- **File I/O** — open and export common raster formats plus the native `.gimpshop`
  project format (layers, masks, effect stacks, layer styles).
- **Optional hosted control plane** — build-time opt-in Supabase identity, ten-seat
  atomic admission, Stripe billing, and a fail-closed Cloudflare Pages release
  pipeline. The editor stays 100% client-side and offline by default; the control
  plane never receives editor pixels or project files.

### Notes

- Ships as an installable offline PWA. Deploys to Cloudflare Pages (see
  `docs/DEPLOYMENT.md`). The legacy GitHub Pages publisher is retired.

[Unreleased]: https://keepachangelog.com/en/1.1.0/
