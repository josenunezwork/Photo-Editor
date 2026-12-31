---
name: creative-gates-catalog
description: Make priced product cards in several sizes with Creative Gates, from finished photos and a list of names and prices, with no model and no cost. Use it for a catalog, price cards, feed and story pictures from a CSV, with a layered card file that is given or made from nothing.
---

# A catalog from a list

Run everything from the root of this repository. You need three things: photos that a run has finished, a list, and a card file. Nothing here asks a model, sends anything or costs anything.

## 1. The photos

`--photos` takes the output folder of a run (`line` or `run`), the one with `run.json` in it (`failed` reads it, so if that works it is the right folder). A plain folder of photos does not do: run a line over it first. Only photos that are **good** there, or that a person accepted, get a card. See which are not:

```sh
npm run ask -- failed --out out/set
```

## 2. The list

A CSV, with commas or semicolons. Its first line names the columns, and each column is called like the layer that it fills:

```csv
SKU,Photo,Title,Price
101,mug,Speckled mug,$24
```

- `Photo` is the name of the photo before the run, `mug` or `mug.jpg`.
- `SKU`, or a name, is another one in each row: the files are called by it.
- An empty cell hides its words. A card without a price still comes out as good, so look for empty cells yourself and tell the person.
- Never make up a name or a price, and never shorten a title without asking. If the list has other column names, write a copy with the right ones, and leave the person's file as it is.

## 3. The card file

The person's own `.psd` is best. Its layers must be called like the columns, and its words must be text layers. Make three cards with it first and open them. Does the photo stand as a lighter or darker box on the card? That is a fault, not a frame. Read the color of the card off one of them:

```sh
npm run ask -- line "console.log(px.toHex(px.borderColor(await photo)))" --front 4 --in out/three/101.jpg --out work/color
```

Then run the line of the photos again, over the photos as they first came, with `--set color=` that color, into a new folder, and give that folder to `cards`. The line and its knobs stand in `out/set/run.json`. A finished photo gets a second ground less cleanly, so take it only if the first ones are gone. Leave the person's `.psd` as it is.

If there is none, make one. This line runs over one finished photo. Change the colors, fonts and places to suit:

```sh
npm run ask -- line "$(cat work/card.js)" --in out/set/mug.jpg --out work/card
```

```js
const W = 1080, H = 1350, INK = '#2b2622', doc = newFile({width: W, height: H});
doc.add(fill(W, H, '#efe9df'), {name: 'Ground'});
const thing = resize(await photo, {width: 760, height: 760, fit: 'inside'});
doc.add(thing, {name: 'Photo', left: Math.round((W - thing.width) / 2), top: 940 - thing.height});
doc.add(words('Speckled mug', {size: 80, font: 'Georgia', color: INK}), {name: 'Title', left: 90, top: 1030});
doc.add(words('$24', {size: 60, font: 'Helvetica Neue', bold: true, color: INK}), {name: 'Price', left: 90, top: 1160});
await doc.saveCopy('card.psd');
answer({say: 'The card is made.', did: 'done'});
```

The photos bring their own ground into the card. So give `Ground` the very color that the run gave the photos, or a box shows around the thing. `out/set/run.json` has that color. If the person wants another ground, run the photos anew on it first: the card cannot change it. Make the title as long as a usual one of the list, and leave free ground to its right: a longer one runs on there and then gets a second line.

**Make one card file for each shape**, and run `cards` once with each, into a folder each. Square is `H = 1080`, the photo 880 at `top: 0`, title of size 64 at 870, price of size 48 at 964. Wide is `W = 1920, H = 1080`, the photo 960 at `left: 0, top: 60`, title of size 68 and price of size 56 at `left: 880`, `top` 440 and 580. Larger letters leave less room: a title of 90 letters just fits with these.

## 4. Make the cards

First three rows in one size, into a folder of their own, and open them. Then all:

```sh
npm run ask -- cards work/card/card.psd --list rows.csv --photos out/set --out out/cards
```

With `--sizes 1:1,story` the command lays out other sizes from one file by itself: `4:5`, `1:1`, `story`, `wide` or `1080x1080`, always beside the file's own. Use it for the person's own `.psd`. There the thing can be cut so close that its shadow ends in a straight line, and wide cards stay half empty: look at both. "No layer takes SKU" is no fault: that column only names the files.

For each card and size you get a `.psd` whose words can still be changed, and a `.jpg`.

## 5. Read what was left out

Each row that got no card is named with why.

- **"nobody has accepted it"**: the photo is to look at. The reason in the row is a measure of the code and often a false alarm, most of all "only a part was found". Open the photo and tell the person what you see, not what the row says. Only a person can let it in: start `npm run ask -- review --out out/set` in the background, give them the address, and type the `cards` command again when they are done. Never answer for them, and never change a record or a list to get round it.
- **"is not in this run"**: the name in the list fits no photo. Tell the person.
- **"too long for its place"**: at 60 to 80 % of the size a card is made and is to look at; below that none is made in that size. Give the title more room in the card file, or ask the person for a shorter one.

## 6. Look, and hand over

Open the `.jpg` of every card, in every size: up to 40, else 40 spread over the list. Is it the right thing for the name? Is the price the one in the list? Is a word cut off or very small beside the others? Does a box show around the thing, or does its shadow end in a straight line?

Tell the person, with the numbers from the sum that `cards` prints: how many rows, how many cards in which sizes, which rows have none and what each needs, which have no price, and that nobody but you has looked. They look through with `npm run ask -- review --out out/cards`.

All words and flags: `docs/agents/ask-cli.md`.
