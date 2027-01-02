# Ask from the command line (`npm run ask`)

One command for product photos, for a person at a terminal and for a coding agent. The first word after `ask` says what to do; a wish in words has no such word and begins with `--in`. The originals never change, and results go into a folder of their own.

An agent that writes its own lines runs `npm --silent run ask -- guide` first. It prints how to look at a photo and run a line, and then the guide for lines: the same text that the app's own writer is given, so the two cannot differ. One that would rather write Python runs `npm --silent run ask -- python --guide` and has numpy, OpenCV and the app's tools (see below). This page lists the words, their flags, the record of a run, and the rules about money. `npm run ask -- --help` prints how each word is written.

Four pages tell how a whole job is done with these words, each to be read by itself: [a folder of unlike photos to one look](../../.claude/skills/creative-gates-one-look/SKILL.md), [cards from a list of names and prices](../../.claude/skills/creative-gates-catalog/SKILL.md), [one change to one photo](../../.claude/skills/creative-gates-line/SKILL.md), [a wish of several steps by a Python program](../../.claude/skills/creative-gates-python/SKILL.md).

## The words

| Command | What it does | Model and money |
| --- | --- | --- |
| `npm run ask -- look --in PHOTO --out-dir FOLDER [--front 3\|4]` | Writes each photo as its writer has to see it (`NAME.seen.jpg`: places in a line are pixels of that picture; its longer side is 640, with `--front 4` it is 1000) and what code measured (`NAME.look.json`: its ground, light and sharpness, and `own.box` around its thing). For a photo given alone also `NAME.found.jpg`, with a number on each thing that this Mac finds: a line calls them `found[1]`, `found[2]`. Look with the front that you write the line in. Of a folder of more than 8 photos it writes `photos.csv`, a row of numbers for each photo (size, share it fills, foot, ground, kind, light), and shows the first 8. | none |
| `npm run ask -- line "LINE" --in PHOTO --out NEW_FOLDER [--front 3\|4] [--set KNOB=VALUE]` | Runs a line that you wrote, as it is, on up to 8 photos at once: in the closed box of the app, with the photo tools of this Mac. `find` with words and a box cuts by its own measure, and what the measure doubts is to look at. `imagine` refuses, for it needs a model. Code holds what came out against the photos. A line that is one function of the photo and its knobs runs on each photo of a folder by itself, any number of them, and is proposed as a recipe (see below). With `--front 4` it is written in the words of front 4, and what it keeps stays for the next line (see below). | none |
| `npm --silent run ask -- guide [--types] [--front 3\|4]` | Prints the guide for whoever writes a line. With `--types` only the steps, each with how it is written and its options. With `--front 4` the whole guide of that front. | none |
| `npm run ask -- recipes --project FOLDER` | Lists the recipes kept in `FOLDER/recipes`: name, knobs, how many photos each was made on and how often it came out right. Without `--project` it takes the folder `creative-gates` beside the photos (`--in`) or where you stand. | none |
| `npm run ask -- show NAME --project FOLDER` | Prints the text of one recipe and its knobs. | none |
| `npm run ask -- run NAME --in FOLDER --out NEW_FOLDER [--project FOLDER] [--set KNOB=VALUE] [--front 3\|4] [--dry-run]` | Runs a kept recipe on every photo of a folder, each by itself. A photo that is like none of those it was made on is left, and its row says so. The others are good, to look at, or left. It runs in the front that it was written in, and `--front` with another one is refused. `--dry-run` measures the photos, names those that would be left, and writes nothing. | none, ever |
| `npm run ask -- review --out FOLDER` | Opens one page in your browser to look through a run: photo and result side by side, a key for yes and one for no (see below). What you accept and refuse goes into the record. | none |
| `npm run ask -- cards CARD.psd --list ROWS.csv --photos FOLDER --out NEW_FOLDER [--sizes 4:5,story,wide]` | A card for each row of a list: your layered file with the words of that row and the photo that a finished run made for it, in every size (see below). Only photos that are good, or that a person accepted, go into one. | none |
| `npm run ask -- failed --out FOLDER` | Reads the record of a run and names each photo that is to look at or was left, with why. | none |
| `npm run ask -- mend --out FOLDER [--only NAMES] [--most DOLLARS] [--yes]` | Sends what failed to your Claude, one photo at a time, with what it was made by and why it failed; in `review` your own words are the why. Its line runs in the box, is measured by code and looked at, and the row says `by` mend. At most 12 cents a photo. | says the price first |
| `npm run ask -- --in PHOTO --out NEW_FOLDER --say "WISH" [--with plan\|key] [--most DOLLARS] [--yes] [--keep-as NAME] [--project FOLDER] [--front 3\|4]` | A wish in words: your Claude writes the line, the box runs it, and Claude looks at what came out. More than 8 photos, up to 300, go as a set (see below). With `--front 4` Claude writes by the guide of front 4 and sees each photo larger; the price said and the most it may cost are the same. | says the price first |
| `npm run ask -- python --in PHOTO --out FOLDER --say "WISH" [--with plan\|key] [--most DOLLARS] [--yes]` | A wish of several steps, on a Mac: your Claude writes one Python program, it runs locked in on this Mac, and Claude may stop it to look at something and go on. What crashes, or what code finds wrong, is written again; then the result is looked at, and what is doubted is told; on your plan, where Opus writes, which uses more of it, it is written again for a doubt, too; where Opus gives no answer, Sonnet goes on, and the run says so. Up to 8 photos and layered files, and logos in SVG beside them; of a layered file Claude gets a small picture, and the names, words and places of its first layers; a price list or another file of words in the folder is read, too, and goes to Claude. It ends as done, in doubt (it says what is not true) or with nothing made. Stopped with Ctrl-C, or after 20 minutes, it still hands over a result that is there, says that nobody finished checking it, and ends with 1; a second Ctrl-C ends it at once. All that the program saved is handed over, and its text lies beside the record for going on by hand. Typed again, also with the answer to what it asked, it goes into the same folder. With `--twice`, on your plan only, two programs do the wish, a look at both results keeps the better one, and the other lies in `other try` beside it. That uses the plan about twice. Both run at once where this Mac has the memory free, and then it takes about a minute longer than one; else one after the other, which takes about twice as long. Each has 20 minutes, with the look at both it is 45 at most, and one that is done is handed over although the other is not. For trials: `--relay ADDRESS`, a relay on this computer in the place of Claude, and `--redo code` or `--redo look`: written again only for what code finds, or for a doubt, too. | says the price first |
| `npm run ask -- python --in PHOTO --out FOLDER --say "WISH" --ladder [--start haiku\|helium\|opus] [--looker haiku\|helium] [--helium agy] [--most DOLLARS] [--yes]` | For trials, off unless named: the same wish on a ladder of models. Haiku says whether the wish is easy; it begins an easy one itself, and Opus a hard one; where Haiku cannot say, Helium begins, or Opus where Helium is left out. `--start` names the first model instead, and alone means the ladder, too. From Haiku goes up to Helium what still stops after two questions for a mend, fails a check or is doubted; from Helium to Opus only what is more than a light doubt. The best result of all steps is handed over, with what speaks against it. `--looker` names who looks at the results; without it Helium when a Google API key is present or `--helium agy` is given, else Haiku. Haiku is asked with your Anthropic API key (or at `--relay ADDRESS`), Helium over Google's API with your Google API key (`GEMINI_API_KEY` or `GOOGLE_API_KEY`, thinking low, no tools) or — only for that one run when named — with `--helium agy` (`gemini-helium-low`, thinking low, over your Gemini plan), and Opus over your Claude plan; without a Google key and without `--helium agy`, Helium is left out and the ladder goes from Haiku to Opus. Where the `claude` command is billed by use, or does not say, nobody is asked; none takes the place of another, and `--with` is refused. What `--most` says holds for Haiku and Helium together. `ladder.json` beside the record tells of each step. | says the price first |
| `npm run ask -- python --in PHOTO --out FOLDER --say "WISH" --complete [--most DOLLARS] [--yes]` | The same wish, and where it takes a photo apart into layers (`cg.parts`), what is hidden behind another part may be completed by Google's image model, with your Google API key (`GEMINI_API_KEY` or `GOOGLE_API_KEY`). What goes there: crops of the hidden pieces at full size, or the whole photo for the ground; never a piece that shows a person. At a terminal you are asked before each sending, also with `--yes`; with nobody there it takes `--complete`, `--yes` and `--most` together. Up to $0.58 is held for a picture, and it counts toward the one ceiling of the wish. Without `--complete` that ceiling is $0.60, which seldom leaves room for a picture: the run then says so and leaves the hidden places clear. With it the ceiling is higher, and the run says it first; `--most` sets a lower one. With `--helium agy` nothing is completed. | says the price first |
| `npm run ask -- python --in PHOTO --out FOLDER` | The first look for a Python program of your own: each photo with a ruler in its own pixels, its size, where its thing stands and what color its edge has. | none |
| `npm run ask -- python --run PROGRAM.py --in PHOTO --out FOLDER` | Runs a Python program that you wrote, locked in on this Mac, on up to 300 photos and the files beside them. It tells of each stage what it printed, showed and left, of an error the line and the reason, and of the result what code measured. Typed again it does only what comes from the first changed stage on (see below). | none |
| `npm run ask -- python --show NAME --out FOLDER [--at X0,Y0,X1,Y1] [--zoom N] [--over MASK] [--beside OTHER]` | Shows a photo, a result, or what the last run left in memory, enlarged at a place, with a ruler in the picture's own pixels. `--at` said again gives a view of each place. | none |
| `npm --silent run ask -- python --guide` | Prints the guide for whoever writes such a program: every function of `cg` with how it is called and what it gives; the rest of its help comes with a wrong call. It is the text that Claude is given for `--say`. | none |
| `npm run ask -- keep FILE --as NAME --project FOLDER` | Your word that a recipe a run proposed is kept: it is laid into `FOLDER/recipes` under that name. | none |
| `npm run ask:way [-- plan\|key]` | Says or sets how Ask reaches Claude, for the app and the command line: your Claude plan, or your API key. | none |

`--in` takes one photo or a folder of them (JPEG, PNG, WebP, TIFF; `python` takes iPhone photos in HEIC, layered files (.psd, .psb), SVG drawings and Excel lists, too, and says of each what it read and what not: a list is its first sheet as Excel shows it, without what is hidden in it). Every word takes `--json`: then each row goes out as one line of JSON, the sum last, and what a person reads goes beside them on the other stream. The command says so in one sentence when a word is not part of this build yet.

## What comes out

`--out` is a new or empty folder, or the folder of the same run; never the folder of the photos, nor one inside the folder that `--in` names. A folder that holds other files is refused, and nothing in it is touched. No name is ever written over: a second picture of the same name gets a number.

- The pictures, named after their photos.
- `run.json`: what was asked (the wish, the line, or the recipe with its knobs, and the front of the lines) and a row a photo: `name`, `print` (of the photo's bytes), `state`, `why`, `by` (wish, line, recipe, mend or cards), `cents`, `files`. Then the sum, with how many photos of the folder are still missing.
- `recipes/`: lines that this run proposes as recipes. None is kept before `keep`.
- `.ask/`: what the same command goes on from. The rows as they were made, the masks of the photos, what lines kept, the answers of Claude, and the lock of the run that writes there now. It and `run.json` hold your words: leave both out when you hand the pictures on.

A photo is in one of four states. **good**: made, and code found nothing against it. **check**: made, and something stands out; `why` says what. **left**: nothing was made and the photo is as it was; `why` says what stopped it. **accepted**: a person looked at it in `review` and said yes; that is never called good. A photo that a person said no to is **left** with their words, and its picture still lies there: `files` names it, and it is not to be used. Under `was` stands what code had said before. A line that only keeps something, or only answers in words, leaves its photos, too: that is no failure, `why` says so, and the command ends with 0. The words stand in the terminal, and with `--json` in a row of their own. A picture that is made of several photos is that of each photo in it: every one of their rows names the file, and is as doubtful as the worst thing in it. What is found in one photo counts for that photo alone, and the others of its folder stay good. Where a sentence does not say which photo it is about, each of them is to look at; that sentence is told once, and stands in `why` of each row and by itself as `unnamed`. A photo that a line only used for another one says so. The summary says who looked: after `line` and `run` nobody but code did, and code misses faults that eyes see. So look at a picture before you call it right, and never call one right whose row says check.

The command ends with 0 when all are good or accepted, with 2 when some are to look at or left, and with 1 when it could not run or was stopped.

**The same command goes on.** Typed again, it makes only what is missing: a photo that has its row, and whose pictures still lie there unchanged, is not made twice, and no question that has its answer is asked twice. A changed line, wish, recipe or knob makes its photos anew. A fresh start is a new folder.

**Ctrl-C stops it.** Press it once and wait for the last words. A picture that was finished by then is laid into the folder and named as one that nobody finished checking; the command says what it cost, and the same command goes on from there. Only `python` begins anew, and names the program that it had, so that you can go on with that by hand. A question that was broken off is asked again and may so be paid twice. A second press ends all at once, with 130, and then only what was saved before is there. `kill` and a closed window count as one press. However the command ends, also by `kill -9`, no Claude and no program goes on working for it. `review` works until it is stopped: there one press is its good end.

## The two fronts of the lines

A front is the set of words that a line is written in. Front 3 is the usual one, and `guide` tells it. `--front 4` has other words for some steps (`text`, `erase`, `recolor`, `background`, `rotate`, `feather`, `replaceText`, `match`, `place`, `cutout`) and more names: `photos` as one set, `recipe` and `recipes`. `guide --front 4` tells them. The front of a run stands in its `run.json`. Places and lengths count the pixels of the picture that `look` writes with the same `--front`: a place read off the one is wrong in the other. So a look for the other front goes into another folder; into the same one it is refused.

**A line goes on from the one before.** `keep('cup', found[1].recolor('#2f6b46'))` lays what the line came to into the output folder, and `kept('cup').light(-0.2)` in the next line goes on from there: the thing, its outline and its place are still known. It holds for the same photos and the same `--out`, up to 8 photos at once, under both fronts. A line that was refused leaves what it had before that step as `kept('refused')`. A line that takes something from there is made anew once that has changed.

**Many photos as one set**, front 4. `photos` is all of them. `photos.same({ground: '#f4f1ec', size: [1200, 1200], fills: 0.7, foot: 0.85})` gives them one ground, one size and one line to stand on.

- It makes alike what you name; `true` takes what is usual among them. What you leave out stays as each photo has it, so say `fills` and `foot` where all are to match.
- A product that its photo cuts off stays at that edge in `photos.same(…)`. That photo is to look at, and the others stay good.
- Light and color stay unless you name `light`, which can shift the color of a thing.
- `photos.each('lighter')` puts each through a recipe that an earlier line noted with `recipe('lighter', (photo, knobs) => …, {…})`.
- `photos.sheet({columns: 4})` shows the photos as they are, and behind `same` as `same` left them. Up to 8 photos: for a sheet of more run it as a second line over the folder of the finished ones.
- `.save({name: (row, n) => 'shop-' + (n + 1) + '.jpg', weight: 200})` holds for each photo, over any number of them: here none is heavier than 200 kB.
- Up to 8 photos are done at once. Of more, a few are made first; at a terminal the command then asks whether to go on.

**A photo that cannot be opened** is left and named with the reason, and the others are made; the command ends with 2. This holds for `run`, for `cards`, and for a line that does the same to each photo by itself, such as `photos.same({…})` or `photos.each((one) => one.light(0.3))`. A line that takes photos by their place, such as `photos[2]`, makes nothing then and ends with 1, for with one missing it could change another photo than you mean. Take the file out of the folder, or write the line for each photo.

**The deep library.** `px` has functions over the pixels of a picture, for what no step does, under both fronts: `photo.own((picture) => px.vignette(picture, 0.3))`. `guide --front 4` lists them. A name that is not there is answered with the nearest.

## Mend what failed, and keep what worked

`mend` goes through the photos of a run that are to look at or were left: of a recipe, a line or a wish, not of cards. It is told the size of the others, so a mended photo fits among them. What it cannot mend keeps the picture it had, and is not sent again by itself: name it after `--only` to try once more. `--mend` in a wish does the same within the price of the wish.

`--keep-as NAME` turns the line that a wish came to into one function with knobs, and proposes it as `OUT/recipes/NAME.recipe.json`. The knobs are the ground (`color`), the `size` and the `share` it fills, where the line names each with one value. A place that was read off one photo becomes `own.box`. Groups of a set that need the same line get one recipe; others are called `NAME-2` and so on. At a terminal you are asked, once the results are there, whether to keep it. Where nobody sits at one it stays a proposal, and `keep` is your word: `--yes` is none for this. A name that is taken stops before anything is sent.

## A Python program of your own

`python` runs on a Mac, and needs a Python of its own there. Where that is missing the command says in one sentence what to run and how much it fetches: `desktop/python/setup.sh`, once, about 80 MB, 210 MB once unpacked. It is the same Python that the Mac app carries.

- **What a program has.** `np`, `cv2` and `cg` are imported; Pillow, SciPy and psd-tools are there. `cg` reaches the app's own tools: cutting out, light, color, shadows, clearing, words, layered files, checks. The program is locked in: no network, no other program, nothing to read but what it was given, and nothing to write outside its own folder.
- **Many photos.** Write the work for one photo as a function and give it to `cg.each(cg.photos(), work)`. A photo at which it stops is left out and named with the reason, and the others go on; so is a file that cannot be read. The command then ends with 2. In a loop of your own one such photo ends the whole program. `cg.same` leaves out a product that its photo cuts off, and names it.
- **Stages.** A line `# stage: what it is for` at the left margin begins one. None is needed, but a program without them runs again as a whole after each change. With them only the first changed stage runs, and those after it. The names and files of the earlier ones are brought back by running them again out of sight, and what they had asked the app for is not worked out twice. A photo that changed makes all of it anew.
- **What is told.** Of each stage what it printed, the views of `cg.show` as files, and a small picture of what it left. An error names the stage, the line of your file and the reason, with the help of the `cg` function that was called wrongly. After `cg.finish(result, note)` code holds the result against the photos, against the few goals that it can measure, and against what the tools say of their own work, and it names views of the places that count. No model looks.
- **What comes out.** In `OUT` lies what the last run that ended with `cg.finish` handed over: the result, and every other file that the program saved, but none whose name begins with `_` or says `tmp`, `temp`, `scratch`, `debug` or `view`. The next such run takes its place. Any other file there stays, also one of these that you changed since, and the new one gets a number. Every earlier result stays in `OUT/.ask/python/tries`, the program, the views and the cut-outs beside it; a new `--say` begins a record of its own and keeps the one before as `OUT/.ask/python-1`. One run at a time works in a folder. There is no `run.json`, so `failed`, `review` and `mend` do not take this folder.
- **Without a stage for it** `--show` looks at anything. Its name is that of a file, or what Python would say: `img`, `cut.mask`, `laid[:, :, 3] / 255`. What is no picture is printed: `cut.box`.
- `--in` may be left out after the first look or run: the folder knows its photos then. The command ends with 0 when code found nothing against the result or the program has no `cg.finish` yet, with 2 when it found something or the program stopped, with 1 when it could not run.

The page [a wish of several steps](../../.claude/skills/creative-gates-python/SKILL.md) tells how to go about it. To go on by hand from a wish that Claude did, run its program, `OUT/.ask/python/program.py`, into the same `OUT`.

The outlines that this Mac cut out for `--say` are kept for the next wish on the same photo, so that it begins sooner: outlines alone, no photo and no words, in `~/.cache/gimpshop/models/cuts`, at most 50 MB. They never leave this Mac, and the folder can be removed at any time.

## Look through a run

`npm run ask -- review --out FOLDER` opens a page with one photo at a time. On the left is the photo and on the right what was made of it, both showing the same part of the thing at the same size. The photos that are to look at come first, then the good ones, then those that have an answer already. A yellow box with a number marks where a doubt lies, and its sentence stands below under the same number. Where a doubt has no one place the page says so. A dashed box is only about there: the result has another size than the photo. At the top right stands how many are left to answer.

| Key | What it does |
| --- | --- |
| `Y`, `N` | Yes or no, and on to the next photo without an answer. |
| `W` | No, with your words: Enter keeps them, Esc goes back. |
| `←`, `→` | The photo before, the next one. An answer can be changed. |
| `1` to `9` | Close up at that doubt; again, to its next place. |
| `R` | Close up round the rim, a step each time. |
| `Z`, or a click | Close up there, and back. |
| `F`, `B`, `M`, `S` | The whole picture; another ground behind a clear result; the marks on and off; the next size of a card. |

**What it opens, and who can see it.** The command itself serves the page while it runs, to this Mac alone: at 127.0.0.1, at a free port, under an address with a random word that every request must carry. Nothing leaves the Mac, and the page loads nothing from the net. It gives out the photos and the pictures that the record of this run names, and no other file. It writes only your answers, into the record of that folder; no picture is changed. It ends with `End` in the page or Control-C in the terminal, and then the address is worth nothing. Do not hand the address on while it runs.

The same `run` typed again keeps your answers. A changed recipe or knob makes its photos anew, and those have no answer.

## Cards from a list

`cards` takes three things: a layered file (`.psd` or `.psb`), a list (CSV, its first line names the columns), and the folder that a run wrote to. It makes a card for each row in the closed box of the app, by code alone.

- **Which column goes where.** Call each column like the layer it fills: `Title`, `Price`, `Photo`, `Badge`. The words that stand in the file, and usual pairs like name and title, are found too. What no layer takes is said. One column names the photos, as they were called before the run: `mug.jpg`, or `mug`. An empty cell hides its words, with the plate under them.
- **The sizes.** The file's own size is always made. `--sizes` adds others, each laid out anew: `4:5`, `1:1`, `square`, `story`, `wide`, `1080x1080`. Of a card file that a line made from nothing (`newFile`), and in which nobody moved anything since, a size at least 1.2 times as wide as high gets the thing large at one side and its words beside it; your own file keeps its places. A size in which the file cannot be laid out is refused before anything is made.
- **What comes out.** Of each card and size two files: `NAME-1080x1080.psd`, whose words are still text that you can change, and the same as `.jpg`. `NAME` is the cell of the first column that is called like a number or a name and has another one in each row. With one size it is `NAME.psd`.
- **What is left out.** A row whose photo is to look at, refused, left, or not in that run has no card, and its row says why. Look through the run with `review`, then type the same command again: the cards of the accepted photos are made.
- **A layer that is only a picture of words** cannot take a column. The command says so and makes nothing, for every card would show the old words. Make it a text layer in Photoshop first.
- **The photo on the card.** In another shape it keeps its shadow. One without a ground, made by a run on `'transparent'`, is laid in whole, so one run of cut-outs does for every design. Where the photo of your file goes over into the ground of the card and the new one shows as a box, the card is **check**, with both colors.
- **Long words.** They get a second line, then smaller letters. Under 80 % of the size that the file has for them the card is **check**. Under 60 % no card is made in that size, and the row names the layer and its words.

The record, `failed`, going on and the way it ends are those of `run`, with a row a card. Its `name` is that of the card, and `of` is the picture in it. A changed row makes its own card anew, under a name that is free; the row in `run.json` says which files count. `mend` does not take cards.

## Recipes and sets

A recipe is one function, `(photo, knobs) => …`. What each photo brings itself is in scope as `own`: `own.box` around its thing, `own.width`, `own.height`, `own.ground`, `own.light`. So `photo.find('the thing', own.box)` cuts out the thing of every photo. Give the knobs their usual values with `--set`, three at most. Where the line came out right it lies in `OUT/recipes/proposed.recipe.json`; `keep` makes it a recipe of the project, under a name that was free.

A recipe runs on a photo that is like at least one of those it was made on: the same kind of ground, light and size. So make it on a few photos that show what the folder holds. A run changes nothing of a recipe but its counts. A photo of 2 megapixels takes 5 to 8 seconds, by what else the Mac does: 500 of them about an hour.

A wish over more than 8 photos goes as a set. Code measures every photo, one look sorts them into groups, each group gets one line, and that line runs on each of its photos. Claude looks at every result. What is not right is named with why; it goes to a model by itself only with `--mend`. A line that came out right on three photos or more is proposed as a recipe, so that the next photos like these need no model.

## Money and sending

`look`, `line`, `guide`, `recipes`, `show`, `run`, `review`, `cards`, `failed`, `keep`, and `python` without `--say` ask no model, send nothing and cost nothing.

A wish and `mend` send your words, the names of the files (never the folder they lie in), small pictures of the photos and places in them at full size to your Claude. When and where a photo was taken is never read from it. On a Claude plan the `claude` command adds the e-mail address and number of your account, a number for this Mac and its system; none of your notes files, settings or folders go along. They say first what goes and what it costs at most, and ask once: `Go on? (y/n)`. Nothing is sent before the yes.

With `python --say` a program reads the files, and what it prints goes to your Claude, too. So it gets copies of the photos without their notes: no place, date, name, camera or preview of a JPEG, PNG or WebP. Where that cannot be done, as with a TIFF, the question names the file. The names of the files go. Your own words go as you typed them, and so do your files of words; the question says where they name a folder of your Mac. Paths of your folders are cut out of what the program reports where they are recognized.

- `--with plan` or `--with key` chooses the way for one run; without it the way saved by `npm run ask:way` counts. On a Claude plan it costs money only past the plan's limit, where usage credits are switched on, and a wish that is hard or unclear by its words, such as a new color for one part, something taken away, a repair or a poster, is written by Claude Opus, which uses more of the plan. Where the `claude` command is signed in with an account that is billed by use, or does not say, the question says that it costs money, or may, and Claude Sonnet writes all. A key is read from `ANTHROPIC_API_KEY` (and on `--ladder`, a Google key from `GEMINI_API_KEY` or `GOOGLE_API_KEY`), never from the command.
- `--helium agy` beside `--ladder` asks Helium (`gemini-helium-low`, thinking low) over your Gemini plan with `agy` inside a default-deny macOS `sandbox-exec` lock for that one run only, never saved or chosen by itself: no disk writes, listening on this Mac alone, no starting other programs, and no reading of your home folder, past conversations, settings, Keychains, other users, volumes, or temp folders (leaving only its own empty folder, its program file, and read-only sign-in files), yet it has outbound network access and its built-in tools cannot be switched off for certain, so use it only for pictures and files that you trust; any non-plain-text sign stops the ladder and throws away everything `agy` made, said, or steered in that run.
- `--most DOLLARS` lowers the most it may cost. It never costs more than was said. Where the `claude` command is billed by use, or does not say, the amount could not be kept: then nothing is sent, and the run asks for `--with key`.
- A set costs about 20 cents and 3 cents a photo, and never more than $1.40 and 3 cents a photo, as in the app.
- `--yes` answers the question ahead. Where nobody sits at a terminal, a run that sends goes on only with `--yes` together with `--most DOLLARS`, also with `--with plan`.

**For an agent:** `review` asks for a person's eye. Start it for them and tell them the address; never answer in it yourself, for a yes says that a person looked. Use `--say`, `mend`, `--with key`, `--yes`, `--keep-as` and `keep` only when the owner asked for it in this session. Never write a `.recipe.json` or a `run.json` by hand: the command makes them.

## Examples

Each of these runs in `desktop/scripts/ask/askGuide.test.ts`, in this order, in one folder. `program.py` is the program of the page for Python.

```sh
npm run ask -- look --in photos/mug.jpg --out-dir views
npm run ask -- line "photo.light(0.3)" --in photos/mug.jpg --out out/mug
npm run ask -- failed --out out/mug
npm run ask -- look --front 4 --in photos/mug.jpg --out-dir views-4
npm run ask -- line "keep('lit', photo.light(0.2))" --front 4 --in photos/mug.jpg --out out/steps
npm run ask -- line "kept('lit').light({warmer: 0.2})" --front 4 --in photos/mug.jpg --out out/steps
npm run ask -- line "photos.each((photo) => photo.own((picture) => px.warmth(picture, 0.2)))" --front 4 --in photos --out out/warm
npm run ask -- line "photos.sheet({columns: 2}).save('all.jpg')" --front 4 --in out/warm --out out/sheet
npm run ask -- line "(photo, knobs) => photo.light(knobs.by)" --set by=0.2 --in photos --out out/lighter
npm run ask -- keep out/lighter/recipes/proposed.recipe.json --as lighter --project shop/creative-gates
npm --silent run ask -- guide --types
npm --silent run ask -- guide --front 4
npm run ask -- recipes --project shop/creative-gates
npm run ask -- show white-4x5 --project shop/creative-gates
npm run ask -- run white-4x5 --in photos --out out/white --project shop/creative-gates --set color=#f5f1ea --dry-run
npm run ask -- run white-4x5 --in photos --out out/white --project shop/creative-gates --set color=#f5f1ea
npm run ask -- failed --out out/white --json
npm run ask -- review --out out/white
npm run ask -- cards card.psd --list rows.csv --photos out/white --out out/cards --sizes 1:1
npm run ask -- python --in photos/mug.jpg --out out/program
npm run ask -- python --run program.py --out out/program
npm run ask -- python --show cut.mask --at 80,40,130,70 --zoom 4 --out out/program
npm --silent run ask -- python --guide
npm run ask -- --in photos/mug.jpg --out out/brighter --say "a touch brighter" --yes --most 0.50
npm run ask -- --in photos/mug.jpg --out out/brighter-4 --say "a touch brighter" --front 4 --yes --most 0.50
```
