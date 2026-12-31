# Ask from the command line (`npm run ask`)

One command for product photos, for a person at a terminal and for a coding agent. The first word after `ask` says what to do; a wish in words has no such word and begins with `--in`. The originals never change, and results go into a folder of their own.

An agent that writes its own lines runs `npm --silent run ask -- guide` first. It prints how to look at a photo and run a line, and then the guide for lines: the same text that the app's own writer is given, so the two cannot differ. This page lists the words, their flags, the record of a run, and the rules about money. `npm run ask -- --help` prints how each word is written.

## The words

| Command | What it does | Model and money |
| --- | --- | --- |
| `npm run ask -- look --in PHOTO --out-dir FOLDER` | Writes each photo as its writer has to see it (`NAME.seen.jpg`: places in a line are pixels of that picture) and what code measured (`NAME.look.json`: its ground, light and sharpness, and `own.box` around its thing). For a photo given alone also `NAME.found.jpg`, with a number on each thing that this Mac finds: a line calls them `found[1]`, `found[2]`. Up to 8 photos. | none |
| `npm run ask -- line "LINE" --in PHOTO --out NEW_FOLDER [--set KNOB=VALUE]` | Runs a line that you wrote, as it is, on up to 8 photos at once: in the closed box of the app, with the photo tools of this Mac. `find` with words and a box cuts by its own measure, and what the measure doubts is to look at. `imagine` refuses, for it needs a model. Code holds what came out against the photos. A line that is one function of the photo and its knobs runs on each photo of a folder by itself, any number of them, and is proposed as a recipe (see below). | none |
| `npm --silent run ask -- guide [--types]` | Prints the guide for whoever writes a line. With `--types` only the steps, each with how it is written and its options. | none |
| `npm run ask -- recipes --project FOLDER` | Lists the recipes kept in `FOLDER/recipes`: name, knobs, how many photos each was made on and how often it came out right. Without `--project` it takes the folder `creative-gates` beside the photos (`--in`) or where you stand. | none |
| `npm run ask -- show NAME --project FOLDER` | Prints the text of one recipe and its knobs. | none |
| `npm run ask -- run NAME --in FOLDER --out NEW_FOLDER [--project FOLDER] [--set KNOB=VALUE] [--dry-run]` | Runs a kept recipe on every photo of a folder, each by itself. A photo that is like none of those it was made on is left, and its row says so. The others are good, to look at, or left. `--dry-run` says what would happen and writes nothing. | none, ever |
| `npm run ask -- failed --out FOLDER` | Reads the record of a run and names each photo that is to look at or was left, with why. | none |
| `npm run ask -- mend --out FOLDER [--only NAMES] [--most DOLLARS] [--yes]` | Sends what failed to your Claude, one photo at a time, with what it was made by and why it failed. | says the price first |
| `npm run ask -- --in PHOTO --out NEW_FOLDER --say "WISH" [--with plan\|key] [--most DOLLARS] [--yes] [--keep-as NAME] [--project FOLDER]` | A wish in words: your Claude writes the line, the box runs it, and Claude looks at what came out. More than 8 photos, up to 300, go as a set (see below). | says the price first |
| `npm run ask -- keep FILE --as NAME --project FOLDER` | Your word that a recipe a run proposed is kept: it is laid into `FOLDER/recipes` under that name. | none |
| `npm run ask:way [-- plan\|key]` | Says or sets how Ask reaches Claude, for the app and the command line: your Claude plan, or your API key. | none |

`--in` takes one photo or a folder of them (JPEG, PNG, WebP, TIFF). Every word takes `--json`: then each row goes out as one line of JSON, the sum last, and what a person reads goes beside them on the other stream. The command says so in one sentence when a word is not part of this build yet.

## What comes out

`--out` is a new or empty folder, or the folder of the same run; never the folder of the photos, nor one inside the folder that `--in` names. A folder that holds other files is refused, and nothing in it is touched. No name is ever written over: a second picture of the same name gets a number.

- The pictures, named after their photos.
- `run.json`: what was asked (the wish, the line, or the recipe with its knobs, and the version of the lines) and a row a photo: `name`, `print` (of the photo's bytes), `state`, `why`, `by` (wish, line, recipe or mend), `cents`, `files`. Then the sum, with how many photos of the folder are still missing.
- `recipes/`: lines that this run proposes as recipes. None is kept before `keep`.
- `.ask/`: what the same command goes on from. The rows as they were made, the masks of the photos, the answers of Claude, and the lock of the run that writes there now. It and `run.json` hold your words: leave both out when you hand the pictures on.

A photo is in one of three states. **good**: made, and code found nothing against it. **check**: made, and something stands out; `why` says what. **left**: nothing was made and the photo is as it was; `why` says what stopped it. The summary says who looked: after `line` and `run` nobody but code did, and code misses faults that eyes see. So look at a picture before you call it right, and never call one right whose row says check.

The command ends with 0 when all are good, with 2 when some are to look at or left, and with 1 when it could not run.

**The same command goes on.** Typed again, it makes only what is missing: a photo that has its row, and whose pictures still lie there unchanged, is not made twice, and nothing is asked twice. A changed line, wish, recipe or knob makes its photos anew. A fresh start is a new folder.

## Recipes and sets

A recipe is one function, `(photo, knobs) => …`. What each photo brings itself is in scope as `own`: `own.box` around its thing, `own.width`, `own.height`, `own.ground`, `own.light`. So `photo.find('the thing', own.box)` cuts out the thing of every photo. Give the knobs their usual values with `--set`, three at most. Where the line came out right it lies in `OUT/recipes/proposed.recipe.json`; `keep` makes it a recipe of the project, under a name that was free.

A recipe runs on a photo that is like at least one of those it was made on: the same kind of ground, light and size. So make it on a few photos that show what the folder holds. A run changes nothing of a recipe but its counts. A photo of 2 megapixels takes 5 to 8 seconds, by what else the Mac does: 500 of them about an hour.

A wish over more than 8 photos goes as a set. Code measures every photo, one look sorts them into groups, each group gets one line, and that line runs on each of its photos. Claude looks at every result. What is not right is named with why; it goes to a model by itself only with `--mend`. A line that came out right on three photos or more is proposed as a recipe, so that the next photos like these need no model.

## Money and sending

`look`, `line`, `guide`, `recipes`, `show`, `run`, `failed` and `keep` ask no model, send nothing and cost nothing.

A wish and `mend` send your words and small pictures of the photos to your Claude. They say first what goes and what it costs at most, and ask once: `Go on? (y/n)`. Nothing is sent before the yes.

- `--with plan` or `--with key` chooses the way for one run; without it the way saved by `npm run ask:way` counts. By plan it costs no money. A key is read from `ANTHROPIC_API_KEY` alone, never from the command.
- `--most DOLLARS` lowers the most it may cost. It never costs more than was said.
- A set costs about 20 cents and 3 cents a photo, and never more than $1.40 and 3 cents a photo, as in the app.
- `--yes` answers the question ahead. Where nobody sits at a terminal, a run that sends goes on only with `--yes` together with `--most DOLLARS`.

**For an agent:** use `--say`, `mend`, `--with key`, `--yes`, `--keep-as` and `keep` only when the owner asked for it in this session. Never write a `.recipe.json` or a `run.json` by hand: the command makes them.

## Examples

Each of these runs in `desktop/scripts/ask/askGuide.test.ts`, in this order, in one folder.

```sh
npm run ask -- look --in photos/mug.jpg --out-dir views
npm run ask -- line "photo.light(0.3)" --in photos/mug.jpg --out out/mug
npm run ask -- failed --out out/mug
npm run ask -- line "(photo, knobs) => photo.light(knobs.by)" --set by=0.2 --in photos --out out/lighter
npm run ask -- keep out/lighter/recipes/proposed.recipe.json --as lighter --project shop/creative-gates
npm --silent run ask -- guide --types
npm run ask -- recipes --project shop/creative-gates
npm run ask -- show white-4x5 --project shop/creative-gates
npm run ask -- run white-4x5 --in photos --out out/white --project shop/creative-gates --set color=#f5f1ea --dry-run
npm run ask -- run white-4x5 --in photos --out out/white --project shop/creative-gates --set color=#f5f1ea
npm run ask -- failed --out out/white --json
npm run ask -- --in photos/mug.jpg --out out/brighter --say "a touch brighter" --yes --most 0.50
```
