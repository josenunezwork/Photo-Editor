# Changelog

All notable, user-visible changes to Creative Gates are recorded here.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).
This project is pre-1.0 and does **not** yet follow Semantic Versioning; the
`version` field in `package.json` stays `0.0.0` until a first tagged release.
Production releases are cut by `.github/workflows/deploy.yml`, which stamps a
`release-YYYYMMDD-<sha>` git tag on each verified deploy (see `AGENTS.md`).

Add an entry under `[Unreleased]` for any change a user would notice — a new op
or tool, a workflow or shortcut change, a file-format change, or a fixed bug that
altered behavior. Internal refactors, tests, and docs-only changes don't need one.

## [Unreleased]

### Honest browser refusal in Ask (2027-01-01)
- In the browser, Ask now runs every on-device road first and refuses only at the browser-lacking dead ends (clean cut-outs of opaque photos, finding things by name, taking something away that nobody marked, or jobs that need the engine) before anything is downloaded, sent, or changed. Opaque cut-outs keep **Use Simpler Cut-Out** as a second choice on browsers that support WebAssembly, alongside **Get the Mac App** on Mac browsers, **Copy Wish**, **Edit by Hand**, and a one-button standalone no-model part when applicable (nothing changes in the Mac app).

### Keep and Undo on Ask's sheet (2027-01-01)
- Partial Undo, single-photo Undo, and Undo All in Ask now update the sheet and the card after Keep photo by photo: only photos that Undo actually took back can be kept again, while photos you changed or removed stay as you left them instead of being kept a second time.

### Ask has a motto (2027-01-01)
- “Your wish is my command” stands in Ask's empty field and above the help of the `ask` command.

### Layered files in `ask -- python` (2027-01-01)
- `python` takes the layered files (.psd, .psb) that you give it, alone or in a folder. Your Claude sees the finished picture and a list of the layers before it writes, and two groups of one name can be told apart. Your file is never changed.
- `kit.take("Pricing")` lifts a live layer or group out of a layered file so you can edit its words with `.set(...)` and lay it into a `cg.doc` with `add(part, at=(x, y), width=...)`, keeping live text, shapes, masks, clipping, blend modes, opacity and effects, and naming anything that had to become pixels.

### Ask asks less often (2027-01-01)
- Ask no longer has a program written again only because its looks are used up.

### The new Ask, after using it for real (2027-01-01)
- The photo stands wholly above Ask's bar, however long its sentence is and however small the window.
- After **Keep** the photo stays where it stood, with no frame around a layer. **Edit by Hand**, a tool or **Ask** brings the panels back.
- When Ask wants you to look at a place, that place is marked on the photo. **Look Closer** goes there and **Whole Photo** goes back.
- **Stopped** has a button that closes it. Your words go back to the box.
- When the app closes in the middle of a wish, the start page offers your words the next time.
- The box and the bar say the same sentence about what is sent, and it also names the pictures of the result.
- An image added in the box says that it goes with your words when it does, and no longer that it stayed on this device.
- With **Send the small pictures, too** off, the line above Ask no longer names pictures. What it can cost still stands there.
- **Return** in the box never opens the bar for a second press just because Ask is still looking. The words stay, nothing is sent, and the box says when Return sends them.
- The blend modes called **Legacy** are now called **Classic**. Saved photos are not changed. In the Layers list, **Classic Normal** is no longer named under a layer.

### Small mends in the editor (2027-01-01)
- In Light appearance, the area around the photo is a light gray, not a dark one. A photo on pure white still shows its edge. The squares that mean transparent, crop's shade and Ask's light around the photo are made for it too. Dark is as before.
- When you drag a photo over the editor, the note that says what the drop will do stays until you let go or leave. Before, it went away as soon as the drag moved.
- Ask takes a thing in the photo for a typing error far less often. "Darken the couch" was read as "darken the touch", and "stroller", "boots", "folder" and "marker" were changed in the same way. Real typing errors are still put right, also where the slip makes another word, as in "turn up the contract".
- "Put it in an album" is no longer taken for a new scene, and "put it in my project" is no longer just refused. Ask asks what you meant.
- "Make it bolder" gives more contrast and color. Before, it made the photo colder.
- Where Ask in the Mac app uses your own `claude` command, each later step of a wish reads your photos and your words from what Claude keeps for five minutes, at a much lower rate. Before, all of it was kept for an hour, at a higher rate, and read anew with every step. Ask also goes on as soon as an answer is whole.
- Where Ask works with Python programs, new words on a mug or a bag take the size, the place and the slant of the ones they replace. Parts of the old letters that were missed are found and taken away. A frame with a mat is one step, and Ask hears when the mat cannot be seen.
- Where Ask works with Python programs, its look at a result says less where all is fine, and is a little quicker.
- Ask tells you when a goal of your wish was not met, even if it is small.
- On Ask's stage the picture of a step is sharp now.
- **Restore Old Photo** keeps the repairs you switched on when you go on to the Healing Brush. The button then says **Keep and Use the Healing Brush**. Before, they were lost. One **Undo** takes them back.
- A new **Vibrance** treats dark skin as gently as light skin. Before, it raised the color of dark skin more. Other colors are as before, and so is every Vibrance in saved photos and Looks.
- Ask still knows the looks it kept in a photo after an effect gets a newer rule, and changes them instead of laying a second one on top. A look it changes
  keeps the rule it was made with.

### Account (2027-01-01)
- Account deletion is more thorough.

### Saved Looks
- A Look that takes logos away finds more logos that reach over a product's edge: a label, a name or a flat shape in one color that the cut-out would have kept, and a name that lies on its own soft shadow. It holds those photos for you to look at.
- When a photo is held because something in it may be a logo, the app and the commands now say where the first such thing lies, and what else it may be: a scrap, a shadow, or a part of the product that the outline left out.

### Text in Photoshop files
- `npm run ask -- cards` fills wide cards. Where the card file was made from nothing by a line, sizes as `wide`, `4:3` or `1200x628` show the product large at one side, with its name and price beside it in the middle of the height. A long name takes up to three lines there before its letters get smaller. Before, the product could stand small above its words, with half of the card empty. Your own layered file keeps its layout.
- `photos.facts` and `npm run ask -- look` measure a cut-out on clear ground as it is seen on white. Before, they called its ground black and the photo dark.
- The new shadow of a very flat, wide thing, as a plate or a tray, lies under it. Before, a dark patch showed above it.
- Words in a PSD keep their place when you retype them. Before, the title of a card made by `npm run ask -- cards` dropped onto the price, and words in other files could jump to the upper left corner. Text that you open with **Edit on Canvas** and close unchanged stays exactly as it was, and leaves no step in History. Lines with automatic leading keep their distance.
- Text stays text when you save a PSD, in every font whose Photoshop name is known, not only Arial, Helvetica, Times New Roman and Courier New. Several lines, letter spacing, and words in several fonts, sizes and colors stay text too. The file keeps a picture of the text beside it, so it looks the same until somebody edits it. Text that still becomes a picture, such as text on a curve, turned text, or text behind a mask with a soft edge, is named with its reason before you save.
- Struck-out prices, underlined words, capitals and text boxes stay text too, both when you save a PSD and when you open one. A box from another program opens as text only if its lines break at the same words here; otherwise it opens as a picture, as before.
- `npm run ask -- cards` and the other commands that change words in a PSD now break the lines of a text box at its width. Before, they took its height for its width, and often refused the file.
- On a card that `npm run ask -- cards` makes, the shadow of a thing fades out softly. Before, a photo from a line with a new ground, as `.ground('#efe9df', {size: [1200, 1500]})`, could show on its card where it ended: its shadow was cut off in a straight line at the side. To mend photos that you made before, run the line once more with a new folder after `--out`.

### Text that stays where it is
- Underline, strikethrough, bold, italic, capitals and justified lines no longer move a text: its first line keeps its place, in a text box too. Before, underlining a whole text moved it down by about an eighth of its size. Underlined text that gets another size keeps its top in place, as plain text does. Saved projects look as they did.
- Another font in the same size no longer moves a text up or down: its first line stays on its baseline, so that a title and the price beside it still share a line. Before, its top stayed, and some fonts moved a title of 60 pixels by 6 to 12.

### Wishes in Python from the command line (`npm run ask -- python`)
- On the ladder (`--ladder`), Gemini Helium (thinking low, over your Google API key) takes Sonnet’s place between Haiku and Opus. Without a Google key the ladder leaves out the step between and goes from Haiku straight to Opus.
- With `--helium agy` beside `--ladder`, Helium (`gemini-helium-low`, thinking low) runs for that one run over your Gemini plan through the `agy` command inside a macOS `sandbox-exec` lock instead of a Google API key; never the default, never saved, and stopped for the whole wish on any non-plain-text sign.
- A photo can be taken apart into its named layers in one step (`cg.parts`): each thing is found by the app's own finder, each layer keeps a soft edge cleaned of its neighbors, small hidden spots are filled behind front parts while large ones stay clear and say so, and with all layers on the layers match the photo.
- A result of 50 megapixels that is new all over is checked and looked at like any other. Before, such a run could stop because checking it took too much memory. Programs for large photos need less memory, too.
- What you should look at yourself is told on a line of its own, and no longer only in a later sentence of the note.
- On a Mac, the app's part takes about 3.7 GB of memory at its peak, where it took about 5, when a program makes a layered file of 43 megapixels
  and changes its words. What the Python program itself takes comes on top of that.
- Several like things in one large photo are found in about a quarter less time.
- When a program takes a thing out of a photo, what stands beside it stays exactly as it was. Where the filling shows, or a shadow or a part of the thing is left, it says so and where.
- More of the fillings that show are now told, with the place: a hard edge around it, a straight line through it, an even patch where the ground has a pattern, one piece of the ground that lies there several times, marks across wood or cloth, or a narrow piece of the thing beside the mask. Of several fillings that show, you mostly get the one that shows least. Some can still be missed, so look at the place.
- Two more such faults are told: a soft cloud left in a calm sky, and, in a large filled place, joints and fine lines that go on in another width, color or place. A clear sky over trees is no longer called a smear.
- Without the larger fill, taking a thing off boards takes about a fifth less time.
- On boards, brick, cloth and other ground with a pattern, the place of a removed thing can now be filled with that pattern, and no longer only softly. This needs the larger fill on your Mac: `npm run desk:models` brings it, after a yes. Programs that run inside the Mac app fill without it, as before, and no longer name that command.
- **Ctrl-C** no longer throws a finished picture away: you get it, with the word that the check was not finished. The same holds when the time runs out. Press **Ctrl-C** once more to end at once.
- A white or pale gray thing that gets a dark color keeps its gleam as a soft one, and no longer as a white spot with a hard rim. Where its light side was burnt out to white in the photo, the program says so. A broad faint shine can still be lost, and then nothing is said.
- White words, a logo or a label on a pale gray, sand or linen thing mostly stay white when a program gives it a dark color; they used to sink into it. Red, gold or green words on a white label keep their color. On coarse cloth a faint word can still be lost, or one letter of it stay dim, without a word; a large one that could not be kept whole is named. On a speckled thing the print comes back or is lost, and both are named, because pieces of the old color can hang on the letters. A print that can hardly be read in the new color, like black words on navy, is named with its place. So is a label that a strong gleam runs into. A label hardly lighter than its box can still be lost without a word.
- The edge of a thing with a new color has no flecks of the old color and no thin rim of the new one. That also holds where the mask is a little too narrow. In fur single hairs can keep the old color.
- A new color takes as long as the thing is large, and no longer as the photo is: a few seconds in a photo of 48 megapixels, where it took eleven.
- A new shadow fades out softly before the edge of its picture, so it no longer ends in a straight line on a larger page.
- A finished picture in which a shadow still ends in a straight line is named, with the place. It can be missed beside a row of things that have one flat color each.
- Words or other work that you put on a cut-out stay when it gets a shadow. Where it cannot be told which of two pictures of a thing is the right one, the program says so, and you should look.
- A flaw that shows only on a close search no longer leaves a finished picture **In doubt**. It says **Done** and names the flaw in its note. A wrong word or number, or a missing thing or file, still leaves it in doubt.
- When one photo of a folder cannot be finished, the others are still handed over, and that one is named with the reason. Every photo that you should look at is named, too.
- When a program stops after it finished the photos of a folder, those photos are no longer lost: they lie in a folder `not-checked` beside your last result, and it is said that nobody has checked them. A list that several photos or a later step wrote stays behind and is named, for it may be half done. Where a list was written anew and the rows of earlier photos are gone, the note says so.
- When a folder of photos gets one look, all new shadows fall to one side, that of most photos. A product that is lit from the other side is named.
- A small foreign patch on a product that was to stay as it is, is pointed out with its place. It may be there on purpose, so look at it yourself. A wide smear is not reported.
- A photo with a strong tint can be matched to the same photo without it.

### Files that cannot be opened, in `npm run ask`
- `line`, `look`, `run` and `cards` no longer stop at a file that is damaged or that your Mac does not let them open. The others are made, that one is named with the reason, and the command ends with 2, for not all is done. `python` ends with 2 then, too, and with `--say` a damaged photo no longer costs you the result.
- A line goes on past such a file only where it does the same to each photo by itself, as in `photos.each((one) => one.light(0.3))` or `for (const one of photos) one.light(0.3).save()`. Any other line over several photos makes nothing and says so, for it could change another photo than you mean.
- `mend` names a photo that cannot be opened before it asks you, and sends the others.
- A line that only prints what was measured, `for (const one of await photos.facts) console.log(one.name, one.width)`, goes on past such a file too, names it and ends with 2. Of a damaged file all of them now say “It is damaged or not whole”, where some gave a code.
- A line that says `found[1]` of a photo in which nothing was found, a cut-out on clear ground for instance, now hears how to name the thing by its place.
- `review` names a picture that it could not show, with the reason, and no longer counts it as good.
- A folder or a link that is named like a photo is named as left out.

### One photo of a set that needs a look, in `npm run ask`
- When `line` finds something in one photo of a folder, such as a product that its photo cuts off, only that photo is one to look at, and the others stay good. Before, all of them were to look at, each with the line about the one. `failed`, `review`, `cards` and `--json` go by it, too.
- Where nobody can tell which photo is meant, each of them stays one to look at, as before, and that is now said once.
- A photo that is too small for what a line asks is named where a program makes several.
- A wish over a few photos keeps what the tools doubt: a photo that was made larger than it is sharp is one to look at. Before, all of them were called good. It can still be missed where one photo lies in the picture of another and only one of them is made again, so look at such a picture yourself.

### Ctrl-C in `npm run ask`
- However `npm run ask` ends, nothing that it started goes on by itself or costs anything more: also when its window is closed or the command is ended hard from outside.
- One **Ctrl-C** while a wish is made or looked at keeps the picture that is there, and says that its check was not finished and what it cost. Run the same command again to go on: an answer that came before the stop is not asked or paid for again. Only `python` begins anew. Press **Ctrl-C** once more to end at once.

### Cut-outs in Python and in Ask
- A program at the Python desk gets its cut-outs from the app's stronger model where it is on your Mac, and the smaller one looks a second time, for each of them loses parts that the other one keeps. Without the stronger one all works as before, and a program says once how you get it: `npm run desk:models` brings it (162 MB) and asks first. Programs that run inside the Mac app cut with the smaller one, as before.
- In Python programs hair and fur get a finer edge where the two networks for edges are on your Mac: `npm run desk:edges` brings them, after a yes.
- A right cut-out is seldom called doubtful any more. What does speak against one is said in words: a part that may be missing, a piece that hangs free in an opening, wire in nearly the color of its ground.
- A cut-out in Python keeps a small part that lies apart from its thing, as a price tag on its thread, and names the place. A loose bead that no model saw is named too, where nothing else on the ground looks like it, and so is the stretch where a part such as a foot may be missing.
- The pale middle of a plate, a tray, a dial or a mirror with a dark rim is no longer taken for the ground behind a ring, in Python and in Ask. Rings, frames and handles stay open; one whose sides lean outward, seen from above, can be filled, and then the place is named. Where the photo does not show which of the two it is, the place is named.
- On a busy Mac the same photo gives the same cut-out. Where a model did not answer in time it is said, and that cut-out is made anew the next time.
- A cut-out from a photo of 48 megapixels takes about 4.5 GB of memory at its peak, where it took about 10.
- In Ask, too, a part of a product in nearly the color of its ground stays, as the brown foot of a mug on boards, and the ground between the wires of a basket or a chair goes.

### Light in a dark photo, in Ask and in Python
- Most dark photos of a product on pale ground now get the light they lack. Before, they often stayed dark and were called fine. A photo that is light enough stays exactly as it is, and so does a lit thing before black or a night with lamps.
- Where the photo cannot show how much light is missing, it gets the smaller step. What is still dark says so. Name a place that is white in truth, or say how light it should be, and it goes by that.
- A place that you name as white comes out white. Before, a little of the lamp's color stayed in it. A photo in warm light is also seen as too dark more often, and gets the light that it lacks.

### A plain new background from Ask
- When you ask for nothing but a plain new background, Ask may set your product larger and in the middle, where there is room, and it says so and how to get the old place back. Say anything of size or place, and it stays as it was. People and animals always stay as they are.

### Saved looks from the command line
- `method run` no longer holds a photo only because the product in it is small. It enlarges the product up to 1.5 times and finishes the photo. Where that is not enough, the product stands smaller in the frame, and the run says how much of the frame it fills. These photos are listed apart and go into no package until you accept them. A product that would still fill less than about a tenth of the frame is held. `--small-photos ask` holds them all as before. Nothing changes with `--baseline`, `--allow-smaller` or `--catalogue-release`, nor in a folder that you have already begun.

### Quick Selection (2026-12-31)

- One click takes a white shoe on a white ground whole. Before, it took a small patch of it.
- When an object sits on or inside another, a second click at the same place selects the larger one. **Undo** goes back to the first.

### What Ask sends
- Ask no longer reads from your files when or where a photo was taken, nor the camera data, remarks and file paths kept inside a Photoshop file, and your own notes for Claude and Codex (CLAUDE.md, AGENTS.md) no longer go along with its questions. So it can no longer sort photos by the day they were taken, and Antigravity, when it draws for you, still follows your own rules for it.

### Merging and grouping layers
- Merging layers keeps what they have past the edge of the photo, with their shadows, glows and blurs, so you can still move it back in. Where the photo itself ends at its edge, the part that hangs over is cut off as before, and now it says so.
- Grouping layers that are clipped to the same layer keeps them clipped to it. Where grouping does change the picture, as with a clipped and an unclipped layer together, it now says so.

### The window keeps answering (2026-12-31)

- Filters, cuts and many other commands on a large photo hold the window still far shorter than before, most of them under a quarter of a second. The pictures are the same, and the work takes about as long.
- A brush stroke let go just before turning, mirroring or resizing no longer leaves the photo locked until a reload.

### A year of projects
- Saving, importing and starting no longer slow down as projects pile up, and what you said to Ask and which photos are Delivered are no longer dropped when there are many. An earlier version of the editor cannot open the Library afterwards.

### The night to 31 December (2026-12-31)

#### The command line (`npm run ask`)
- The first word now says what to do. `look`, `line`, `guide`, `recipes`, `show`, `run`, `failed`, `keep`, `cards` and `review` ask no model, send nothing and cost nothing.
- A wish now says what is sent and what it costs at most, and asks before anything goes out. Where nobody sits at a terminal it needs `--yes` with `--most DOLLARS`. Before, it was sent without a question.
- `line` runs a line that you or your coding agent wrote, on one photo or a folder. The next line can go on from what it kept.
- `run` puts a kept recipe over a whole folder with no model, in about 4 to 8 seconds a photo. Every photo comes out as good, to look at, or left, with the reason. "Good" means that code found nothing: nobody has looked.
- `review` opens a page on your Mac to look through a run: photo and result side by side, doubts marked, a key for yes and one for no.
- `python` does a wish of several steps on a Mac. With `--say` your Claude writes one Python program for it, after a question that says what is sent and what it costs; the program runs locked in on your Mac, and its result is looked at before you get it, with what is in doubt. With `--run` it runs a program that you or your coding agent wrote, asks no model and sends nothing. It takes iPhone photos, SVG logos and Excel lists, too, and hands over pictures, layered files, tables and texts. A program can also bring a whole folder to one look, make a card or a layered file for each row of a list, and name the photos that do not fit in; a damaged photo or an unclear row is named and left out, and the rest are made. Shadows start at the foot of a thing and fall to one side. It needs a Python of its own, which `desktop/python/setup.sh` fetches once (about 80 MB).
- `cards` fills a layered file from a list, a card for each row in every size you ask for. The words stay text that you can change.
- A wish takes up to 300 photos, not 8.
- The same command typed again makes only what is missing, and `failed` names what did not come out, and why.
- Results go into a new folder. One that holds other files is refused, and nothing in it is touched.
- With `--front 4` a line may use another common word for a step, such as `write` for `text` or `delete` for `erase`.
- With `--front 4` a set takes a step directly, `photos.grayscale()`, for up to 8 photos, and `photo` is the one photo beside a logo.
- With `--front 4` words keep off what was found in the photo when you name no place to keep free.
- `--front 4` is still a choice and not the default. In a second comparison on 84 new wishes 50 results were usable with it and 54 without, which is no difference.
- Not there yet: `mend`, `--mend` and `--keep-as`. The command says so and sends nothing.

#### New Ask (on in the Mac app unless you turn it off), and wishes from the command line
- The new Ask is now on in the Mac app for everybody who never chose. If you turned it off, it stays off. It runs on your Claude plan or a Claude API key. Before its first use a card says what is new, and nothing is sent before you press. It still makes mistakes: look before you Keep. With no AI account connected, or only a model on your Mac, Ask stays as it was. Turn it off in **Preferences**, under Ask.
- With one photo open, the new Ask in the Mac app leaves your photo large in its place, and the panels step aside until you press **Edit by Hand**. The result then stands where your photo stood. Hold or click **Before**, or press **B**, to see the old one. What may be wrong is shown close up, with **Looks Fine**, **Fix It** and **Say More**. Your photo does not change before you press Keep, and one **Undo** takes that back.
- With many photos, the new Ask in the Mac app shows them all on one sheet, and each keeps its place while Ask works. A photo that may have a fault comes forward: say that it looks fine, have that one photo made again, or leave it out. Keep saves what is sure and what you accepted. Photos you have not decided about are not saved; they stay there and wait for you.
- Only what your Mac cannot do by itself goes to the new Ask. The rest is done there first, as before, and sends nothing. Where it could do only a part, Ask says so and takes the whole wish.
- With an API key one wish has one amount, whatever you say after it. Each button that spends says how much is left, and a further amount begins only when you say yes to its price.
- With an API key, a wish is held to its amount with very dense text too, such as long codes or a rare script. Where it could be close, Claude counts the question before it is sent, which is free. That count is an estimate, so a little more is set aside. For that count your words and pictures go to Claude, after your yes; the wish can then still be refused, if it would cost more than is left.
- **Use Earlier Ask** is there before you send and after a result, not only when Ask gives up.
- Where both Claude and Codex are on your Mac and you chose nothing under **Power**, Claude does the work. An account that is signed out is passed over.
- A thing on a new background keeps the shadow it has in the photo where that can be told. Else it gets a new one, and the answer says which.
- Hair and fur keep their strands on a new background, a bare arm keeps its own color, and the old background is gone from under a bag's handle. Very little loose hair still ends in a hard line.
- Taking a thing away leaves the shadow of the thing beside it alone, and a mug or a bag goes with its handle. Where the ground could only be guessed, it says so and does not call it done.
- A layered file saved by Photoshop comes back unchanged where nothing was asked, and words that Ask lays into one stay text.
- Before a result reaches you, it is held against your wish: its shape, the number of pictures, and words that did not belong on the picture.
- With a Claude plan, Claude Opus now leads hard wishes from the start, such as a new color for one part, something taken away, a repair, a poster or photos that must match. That uses more of your plan. When your plan has no Opus left, Claude Sonnet goes on and Ask tells you. With an API key nothing changes. When Claude Code is signed in with a Console account, which is billed by use, Ask now says that it costs money and keeps to Claude Sonnet.
- The large model now looks over every finished picture of a simple wish. By key such a wish is said to cost about 5 cents, not 4.
- What was seen and not mended is told beside the result.
- When the time for a hard wish runs out, you get what was saved, with a word that it is not finished.
- Fewer good results are held back: a wish in another language, an off white background and a logo beside the photos are no longer taken for mistakes.
- A thing is enlarged up to three times where you ask for it, and the answer says how much. A dark logo on a dark thing is printed in a light form or with a thin edge.
- Many versions from one layered file come as pictures. Ask for the layered files too if you want them.

#### Saving, projects and Ask in the app
- Export, Save, Save Version, Ask and a click on another tab wait until a heal that you just let go is finished. Before, the file could hold a smear instead of the healed place. When it takes a moment, the app says so.
- **Give This Edit to…** also names what gets partly covered, the photos it could not look at, and linked files whose old price may stay. **Show all** opens the whole list.
- A step recorded from a filter says its size in pixels, such as "Gaussian blur 24 px", because that size stays the same on every photo.
- Wishes joined by "&" are all done when the sentence ends with ", leaving the background alone". Before, nothing was drafted.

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
- Appearance follows the system for new installations, with remembered System, Light and Dark choices in View → Appearance. Light chrome uses neutral greys.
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
- Adjustment drags preview at display resolution and settle at full resolution on release; opening their recovery controls no longer moves the sliders. Double-click a parameter label to reset it, scrub its numeric field, or type a value; Levels endpoints now have numeric entry. Hold `\\` to compare all effects, or `Shift+\\` to compare the selected adjustment.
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

### Before 15 November 2026

Older entries, back to the first version, are in git: `git show b97b12a577:CHANGELOG.md`.

[Unreleased]: https://keepachangelog.com/en/1.1.0/
