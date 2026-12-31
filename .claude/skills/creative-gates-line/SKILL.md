---
name: creative-gates-line
description: Make one change to one product photo with Creative Gates by writing a line yourself, with no model and no cost. Use it when asked for a new color, ground, size, words, a badge or a removal on a single photo, and to say honestly what cannot be done.
---

# One change to one photo

Run everything from the root of this repository. The photo is never changed. Nothing here asks a model, sends anything or costs anything.

1. **Look.** `npm run ask -- look --in photos/mug.jpg --out-dir work/look`. Open `work/look/mug.found.jpg`: it has a number on each thing. Places in a line are pixels of `mug.seen.jpg`, not of the photo.
2. **Read the guide, once.** `npm --silent run ask -- guide`. Write by it and never from memory.
3. **Write one line.** It says where, then what: `found[1].color('#2f6b46')`. Most wishes are one line. Do what was asked and nothing else.
4. **Run it.** `npm run ask -- line "THE LINE" --in photos/mug.jpg --out out/mug`.
5. **Look at the result with your own eyes**, beside the photo, whole and close up. A close-up on a Mac: `sips -c HEIGHT WIDTH --cropOffset TOP LEFT out/mug/mug-new.jpg --out work/close.jpg`. Look at the rims, the foot, and white or clear parts: they may keep the tint of the old ground, and a rule of your own on just those pixels, `.change(…)`, takes it out. Ask first which color stands there, x and y as shares: `npm run ask -- line "console.log(px.hex(px.colorAt(await photo, 0.36, 0.73)))" --front 4 --in photos/mug.jpg --out work/color`. Then read what code measured: `good` means that code found nothing, not that it is right. With `check`, look at the place that its row names.
6. **Mend it or say so.** Run a changed line into the same folder: nothing is written over, so the next result is `mug-new (2).jpg`, and `run.json` names the one that counts. Tell the person that name. Was an earlier try better? Type its line again, so that the record names it. After three tries with the same fault, stop. Give the best one and say plainly what is wrong with it, or say that it cannot be done.

## Ten mistakes, and what to do instead

1. Take the thing by its number, `found[1]`, not by a box that you guessed.
2. Leave `keep` out when you recolor: print, leather and a white sole stay by themselves. A bare color in `keep` leaves specks; give a part, `found[1].part('#ffffff')`.
3. Take a thing away with an outline of your own, 8 to 40 points loose around it **and its shadow**. The number alone leaves a dark patch where it stood, and code calls that good.
4. After a new ground, look at the shadow. A thing that hangs in the air must not have one at its foot, as if it stood: then say `{shadow: false}`. Its own shadow, far below it, is right.
5. To place a thing in a new picture, `at` is its foot, as shares: `at: [0.5, 0.9]`. Pixels are refused.
6. Words go beside the thing. Write exactly the words that were quoted, and leave the rest of the wish out of the picture.
7. An old price beside the new one is `{as: 'price', was: '$30'}`. Do not draw the line through it by hand.
8. Make a thing larger only as far as it stays clear of every edge: a handle that leaves the picture is not told.
9. When a name is refused, take the nearest that the refusal offers and read its place in the guide. Do not try names.
10. There are two sets of words. This page and the plain `guide` use the usual one: `color`, `ground`, `away`, `write`, `turn`. `recolor`, `background`, `erase`, `text` and `rotate` belong to `--front 4` and are refused here.

## What a line cannot do

It has no model that draws. A table, a room, a hand, the back of a thing, a person: `imagine` refuses. Then change nothing, say so, and say what can be done for nothing instead. A wish in words, `--say`, asks the person's Claude and can cost money: only when the person asks for it in this session.

Tell the person what you changed, what you saw when you looked, and what is not right yet. All words and flags: `docs/agents/ask-cli.md`.
