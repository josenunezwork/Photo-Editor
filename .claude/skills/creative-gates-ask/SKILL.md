---
name: creative-gates-ask
description: Change product photos from the command line with Creative Gates. Use it for a new background, a size, a color, light, words or a logo on a product photo, for many photos as one set, and to run a kept recipe on a folder with no model.
---

# Creative Gates: Ask from the command line

`npm run ask` changes product photos on this Mac. You write a short program, a line, and the command runs it in a closed box. The originals never change, and results go into a new folder.

## Look first

```sh
npm run ask -- look --in photos/mug.jpg --out-dir views
```

It writes the photo as you have to see it (`views/mug.seen.jpg`), what was found in it with numbers (`views/mug.found.jpg`), and what code measured (`views/mug.look.json`). Read places off the first picture: a place in a line is a place in that picture. A thing with a number is `found[1]` in a line: take it so. `find` with words and a box works too: no model looks at that cut, so what its own measure doubts comes out as check.

## Write a line and run it

```sh
npm --silent run ask -- guide
npm run ask -- line "photo.light(0.3)" --in photos/mug.jpg --out out/mug
```

`guide` prints every step a line can take, with examples; `guide --types` prints only the steps. Write the line by that guide, never from memory. A line of front 4 is written by `guide --front 4`, over a `look --front 4` into a folder of its own, and run with `--front 4`: that front has photos as one set and recipes by name, and its places count a larger picture. `line` asks no model, sends nothing and costs nothing. Then read `out/mug/run.json`: a row a photo.

- **good**: made, and code found nothing against it.
- **check**: made, and something stands out. Say what its row says. Never call such a photo right.
- **left**: nothing was made, the photo is as it was, and `why` says what stopped the line.

The command ends with 0 when all are good, with 2 when some are to look at or left or something is said of all of them together, with 1 when it could not run. Nobody but code looks at what a line made, so open the picture yourself before you tell the owner it is right. A line that stopped is mended and run again into the same folder: it costs nothing.

## Go on from the line before

```sh
npm run ask -- line "keep('lit', photo.light(0.2))" --front 4 --in photos/mug.jpg --out out/steps
npm run ask -- line "kept('lit').light({warmer: 0.2})" --front 4 --in photos/mug.jpg --out out/steps
```

What `keep` lays down stays in the output folder for the next line on the same photos. So write only the new step, not all of it again. A line that was refused leaves what it had as `kept('refused')`.

## Many photos

```sh
npm run ask -- recipes --project shop/creative-gates
npm run ask -- run white-4x5 --in photos --out out/white --project shop/creative-gates
npm run ask -- failed --out out/white
```

A recipe is a line that the owner kept under a name. `run` puts every photo of a folder through it, each by itself, with no model. A photo that is like none of those the recipe was made on is left. `failed` names what is to look at or was left, and why. The same command typed again goes on: it makes only what is missing, and nothing twice. `--dry-run` names the photos that would be left before anything is made. `look` over a larger folder writes a table of all of it, `photos.csv`.

No recipe fits? Write the line as one function of the photo and its knobs, and it runs on each photo of the folder by itself. `own.box` is the place of its thing, which each photo brings:

```sh
npm run ask -- line "(photo, knobs) => photo.light(knobs.by)" --set by=0.2 --in photos --out out/lighter
```

Are they to look like one set? Then the line speaks of all of them: `photos.same({ground: '#f4f1ec', size: [1200, 1200], fills: 0.7, foot: 0.85})` with `--front 4`. Over more than 8 it goes on by itself, a few photos first. A sheet of finished pictures is a line over their folder:

```sh
npm run ask -- line "photos.sheet({columns: 2}).save('all.jpg')" --front 4 --in out/lighter --out out/sheet
```

A set is not right because code calls it good. Open each picture, and compare the thing with its photo: its color, and whether all of it is there, such as a white sole on a white ground.

What came out right from a function is proposed as `out/lighter/recipes/proposed.recipe.json`. Tell the owner: only their word keeps it.

## Let the owner look through a run

```sh
npm run ask -- review --out out/white
```

It opens one page on this Mac with each photo beside its result, those to look at first. The owner presses `Y` or `N`. A yes is recorded as **accepted** by a person, a no as left with their words. The command runs until they end it, so start it in the background and tell them the address it prints. Never answer in the page yourself: a yes says that a person looked.

## Cards from a list

```sh
npm run ask -- cards card.psd --list rows.csv --photos out/white --out out/cards --sizes 1:1
```

It makes a card for each row of a list: the layered file with that row's words, and the photo that a finished run made for it. Call each column like the layer it fills. The words stay text in the `.psd`, and a `.jpg` lies beside it. Only photos that are good or that a person accepted go in; a row without one is named with why. Never change a list or a record to get a card for a photo that is to look at.

## Promises

- Originals never change. `--out` is a new folder, and no name in it is written over.
- `look`, `line`, `guide`, `recipes`, `show`, `run`, `review`, `cards` and `failed` send nothing and cost nothing.

## Only when the owner asked in this session

- `--say "…"`: their words and small pictures of the photos go to their Claude, for one photo or a set of up to 300.
- `mend --out FOLDER`: what failed goes to their Claude, one photo at a time, 12 cents a photo at most. Then look at each yourself: `by` mend is no promise.
- `--keep-as NAME` beside `--say`: the line that worked is proposed as a recipe with knobs. Only `keep`, on their word, keeps it.
- `--with key`, `--yes` (with `--most DOLLARS`) and `keep`.

Never write a `.recipe.json` or a `run.json` by hand: the command makes them. All words and flags: `docs/agents/ask-cli.md`.
