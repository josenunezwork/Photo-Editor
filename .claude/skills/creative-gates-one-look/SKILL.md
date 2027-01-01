---
name: creative-gates-one-look
description: Bring a folder of unlike product photos to one look with Creative Gates, from the command line, with no model and no cost. Same ground, same size, each thing as large and on the same foot line. Use it for scraped or mixed shop photos that must become a set.
---

# A folder of unlike photos becomes one set

Run everything from the root of this repository. The photos are never changed. Nothing here asks a model, sends anything or costs anything.

## 1. Look at every photo first

Open each photo of the folder yourself, all of them up to about 30, else 30 spread over the folder. Then one line prints what code measured, a row a photo, over any number of them. It makes no picture:

```sh
npm run ask -- line "for (const one of await photos.facts) console.log(one.name, one.width + 'x' + one.height, 'fills', one.fills.toFixed(2), 'ground', one.ground, 'light', one.brightness.toFixed(2), one.kind)" --front 4 --in photos --out work/facts
```

Write down what is usual, and name each photo that is unlike the rest:

- **The photo cuts the thing off** at an edge. It cannot join the set. Leave it out.
- **Too small.** `fills` is the thing's share of the side that it fills most: 0.61 of a photo 560 high is 340 pixels of thing. It can grow to about 1.6 times that and no further.
- **A tint, or much darker light.** Compare it with a second photo of the same thing. A new ground does not mend it: see step 5.
- **The same thing twice.** Say which files, and let the person choose: both go into the set.
- **No product**, a person or an animal: leave it out unless it was asked for.
- **Hard ones**: a thing in the air, glass, fur, white on white. Look at these closest.

Copy the photos that can join into a folder of their own, `work/usable`.

## 2. Write one line for all of them

```js
(photo, knobs) => photo.find('the thing', own.box).ground(knobs.color, {size: [1200, 1500], fills: knobs.share, at: [0.5, 0.86]})
```

Leave `'the thing'` and `own.box` as they are: they fit every photo. `size` is in pixels, so that all come out alike; a shape such as `'4:5'` gives each photo another size. `at` is where the foot stands, as shares of the picture. The tallest thing should have about as much free above it as below, as with 0.86 and a share of 0.7. `fills` is how much of the picture the thing takes, along the side that it fills most. If the person named no color or size, take a quiet light ground and say which.

## 3. Try it on three unlike photos

Copy the three most unlike of `work/usable` into a folder of their own, and run the line there:

```sh
npm run ask -- line "THE LINE" --set color=#efe9df --set share=0.7 --in work/three --out work/three-out
```

Open all three results. Is the whole thing there, handle, strap and foot? Is the rim clean? Does it stand on its shadow? Is it large enough? Change a knob or the line until all three are right, each time into a new folder.

## 4. Run it over the folder

The same line with `--in work/usable --out out/set`. It takes about 6 seconds a photo. Typed again, it makes only what is missing. Then:

```sh
npm run ask -- failed --out out/set
```

- **left**: nothing was made. "The photo has no more pixels" is true: a smaller share for all, or that photo stays out. Never make one photo smaller than the others without saying so.
- **check**: made, and code doubts it. A doubt is a measure, not something seen: open the result beside its photo and say what you see yourself. "Only a part was found: 13 % of the box stays empty" is mostly a false alarm, for the box was wider than the thing. If the thing is whole, say that it is whole.
- **good**: code found nothing. Nobody has looked, and some good ones are not good. So open **every** result beside its photo.

Leave the results where the run wrote them. `review`, `failed` and `cards` know only that folder, not one that you put together by hand.

## 5. Those that are still unlike

Much darker or lighter light than the rest: give that photo a line of its own, `photo.light(0.4)`, into a folder of its own. The result is called `NAME-new.jpg`. Copy it into `work/usable` under its old name and run the line of the set again, into a new folder, so that no old picture lies beside the new one.

A tint may be the light or the true color of the thing. Where a place in the photo is white in truth, `photo.light({white: [x1, y1, x2, y2]})` takes the tint out, with pixels of the picture that `look` writes. Where you cannot know, change nothing and ask the person: "this vase is peach and the other one is white, are there two colors?"

## 6. Hand over

```sh
npm run ask -- review --out out/set
```

A file that you would not use does not stay in `out/set` without a word: name it. The page runs until it is ended, so start it in the background and give the person the address it prints. If you cannot leave it running, give them this command instead. They say yes or no to each photo. Never answer in it yourself, and never say that a person has looked when none has.

Tell the person: how many photos, how many you looked at and would use, which are doubtful and why, which are left out and why, what is there twice, what is unlike in color or light, the folder, and the line with its knobs.

**Keep it as a recipe** only when the person says so. `keep out/set/recipes/proposed.recipe.json --as NAME --project FOLDER` and then, for the next photos, `run NAME --in NEW --out OUT --project FOLDER`. A photo unlike those the recipe was made on is left. Try the recipe once on the folder that it was made on, into a new folder: what it leaves there it will leave next time, too. Tell the person which.

## What costs money

Only `--say`, `mend`, `--with key` and `--yes` ask a model. Use them when the person asked for paid help in this session, and tell them the price the command names before you go on. They may help with a photo that comes out as left. Without that word it stays left.

`--front 4` has one word for a whole set, `photos.same(…)`. It leaves a thing that its photo cuts off at that edge and says that it is to look at, so this page uses the usual front, where you leave such a photo out yourself.

All words and flags: `docs/agents/ask-cli.md`.
