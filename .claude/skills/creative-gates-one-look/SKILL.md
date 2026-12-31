---
name: creative-gates-one-look
description: Bring a folder of unlike product photos to one look with Creative Gates, from the command line, with no model and no cost. Same ground, same size, each thing as large and on the same foot line. Use it for scraped or mixed shop photos that must become a set.
---

# A folder of unlike photos becomes one set

Run everything from the root of this repository. The photos are never changed. Nothing here asks a model, sends anything or costs anything.

## 1. Look at every photo first

Open each photo of the folder yourself, all of them up to about 30, else 30 spread over the folder. Then let code measure them, up to 8 at once:

```sh
npm run ask -- look --in photos --out-dir work/look
```

Write down what is usual (ground, light, how the thing stands) and name each photo that is unlike the rest:

- **The photo cuts the thing off** at an edge. It cannot join the set. Leave it out and say so.
- **Too small**: the thing has fewer pixels than it needs in the new picture. It comes out as left.
- **A tint or much darker light.** A new ground does not mend that: see step 5.
- **The same thing twice.** Keep both, but tell the person.
- **No product**, a person or an animal, a thing in the air, glass, fur, white on white. These go wrong most: look at them closest.

## 2. Write one line for all of them

```js
(photo, knobs) => photo.find('the thing', own.box).ground(knobs.color, {size: [1200, 1500], fills: knobs.share, at: [0.5, 0.88]})
```

`own.box` is the place of each photo's own thing. Leave it as it is: a place that you type fits one photo only. `size` is in pixels, so that all come out alike; a shape such as `'4:5'` gives each photo another size. `at` is where the foot stands, as shares of the picture. `fills` is how much of the picture the thing takes. The person's own color and size go in; if they named none, take a quiet light ground and say which.

## 3. Try it on three unlike photos

Copy the three most unlike of the usable ones into a folder of their own, and run the line there:

```sh
npm run ask -- line "THE LINE" --set color=#efe9df --set share=0.6 --in work/three --out work/three-out
```

Open all three results. Is the whole thing there, handle, strap and foot? Is the rim clean? Does it stand on its shadow? Is it large enough? Change a knob or the line until all three are right, each time into a new folder.

## 4. Run it over the folder

The same line with `--in photos --out out/set`. It takes about 6 seconds a photo. Typed again, it makes only what is missing. Then:

```sh
npm run ask -- failed --out out/set
```

- **left**: nothing was made. "The photo has no more pixels" is true: a smaller share for all, or that photo stays out. Never make one photo smaller than the others without saying so.
- **check**: made, and code doubts it. Open it beside its photo.
- **good**: code found nothing. Nobody has looked. About every second doubt is a false alarm, and some good ones are not good, so open **every** result beside its photo.

## 5. Those that are still unlike

A photo with a tint or dark light gets a line of its own first, into a folder of its own, for example `photo.light(0.4)` or `photo.light({white: [x1, y1, x2, y2]})` with a place that is white in truth. Then the line of the set runs on that result. Do not guess at a color you cannot know: say that the photo is unlike and leave it to the person.

## 6. Hand over

```sh
npm run ask -- review --out out/set
```

It runs until it is ended, so start it in the background and give the person the address it prints. They say yes or no to each photo. Never answer in it yourself, and never say that a person has looked when none has.

Tell the person: how many photos, how many you looked at and would use, which ones are doubtful and why, which are left out and why, the folder, and the line with its knobs.

**Keep it as a recipe** only when the person says so. `keep out/set/recipes/proposed.recipe.json --as NAME --project FOLDER` and then, for the next photos, `run NAME --in NEW --out OUT --project FOLDER`. A photo unlike those the recipe was made on is left.

## What costs money

Only `--say`, `mend`, `--with key` and `--yes` ask a model. Use them when the person asked for paid help in this session, and tell them the price the command names before you go on. They may help with a photo whose cut-out fails. Without that word, such a photo stays left.

All words and flags: `docs/agents/ask-cli.md`.
