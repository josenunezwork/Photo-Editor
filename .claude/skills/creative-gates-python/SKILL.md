---
name: creative-gates-python
description: Do image work of several steps on photos with a Python program that you write yourself, with numpy, OpenCV and the tools of Creative Gates for cutting out, light, color, shadows, words and layered files, with no model and no cost. Use it for a composition, a poster, a retouch, a sheet, a new ground with a real shadow, or a file in layers, and to say honestly what cannot be done.
---

# A wish of several steps, by a Python program

Run everything from the root of this repository. You write plain Python: numpy, OpenCV, Pillow, SciPy and scikit-image as you know them, and `cg` for what they lack. The command runs it locked in on this Mac. The photos are never changed. Nothing here asks a model, sends anything or costs anything.

**When.** Several things have to come together in one picture, a place has to be worked on by its pixels, or a layered file is wanted. For one plain change to one photo a line is quicker (`creative-gates-line`), for a folder that is to look alike `creative-gates-one-look`, for cards from a list `creative-gates-catalog`.

## 1. Look, and read the guide

```sh
npm run ask -- python --in photos/mug.jpg --out out/mug
npm --silent run ask -- python --guide
```

The first writes each photo with a ruler in its own pixels, and says what code measured. Open that picture with your own eyes, and read places off its ruler. The guide has every function of `cg` with the whole of its help. Read it once, write by it, and never from memory. If the command says that a Python has to be set up first, tell the person what it fetches and ask before you run that.

## 2. Write it in stages, and run it

```python
# stage: open it and cut it out
cg.goals(["the mug stands on a plain warm ground", "the mug is unchanged"])
img = cg.open("mug.jpg")
cut = cg.cutout(img)
print(cut.box, cut.sure, cut.why)
cg.show(img, over=cut.mask, at=cut.box)

# stage: a new ground with a shadow
laid = cg.shadow(img, cut.mask, "floor", ground="#e9dfd2")
x0, y0, x1, y1 = cut.box
cg.show(laid, at=(x0, y1 - (y1 - y0) // 4, x1, y1 + (y1 - y0) // 8))

# stage: hand over
cg.save(laid, "mug-warm.png")
cg.finish("mug-warm.png", "The mug on a warm ground, with a new soft shadow.")
```

```sh
npm run ask -- python --run program.py --in photos/mug.jpg --out out/mug
```

What is settled goes into early stages, what you will try in several ways into late ones. You need not write all of it at once: run the first stage or two, look, and write on. The same command does only what comes from the first changed stage on. `cut` is the thing as a picture on clear ground, `cut.mask` the flat mask. An error names the line, the reason and the help of the function.

## 3. The place before the action

The right action in the wrong place is a common fault, and nothing later mends it. So before you recolor, clear or lay anything, look at the mask over the photo, enlarged at its rim. You need no stage for that:

```sh
npm run ask -- python --show img --over cut.mask --at 80,40,130,70 --zoom 4 --out out/mug
```

Is all of the thing in it, and nothing else? Are its openings open, as under a handle? Draw a mask of your own where the tool is wrong, and give it back with `cg.cutout(img, mask=mask)`.

## 4. Look at the result, enlarged

After `cg.finish` the command names views of every changed place. Open them, not only the whole. "Code found nothing against it" is not "right": code misses what eyes see. Go once round every rim, look at the foot and its shadow, read every word that you set letter by letter, and compare the thing with its photo:

```sh
npm run ask -- python --show mug-warm.png --beside mug.jpg --at 80,100,160,150 --out out/mug
```

## What goes wrong most

- **A rough or tinted rim.** Never lay `img * mask`: it brings the old ground along. `cg.lay(cut, ground)` does not. Hair and fur: look at `cut.soft`, too.
- **Pasted on.** A thing on a new ground needs a shadow that begins at its foot, and the light of its surroundings: `cg.shadow`, `cg.match`.
- **Color** left in seams and shine, or spilled beside the thing. Look there at `--zoom 4`.
- **Numbers.** Reckon in float, then round and clip to uint8. Pictures are RGBA, not BGR. Arrays go `[y, x]`, places `(x0, y0, x1, y1)`.
- **Too large.** Make a thing larger only as far as its photo has pixels. Take each thing from its photo once, and size it once.
- **Words.** Set them with `cg.text`: only those stay text in a layered file. Write just what was quoted.

All that the program saves goes to the person with the result. Begin a name with `_` to keep a file back.

## When it cannot be done

Nothing here draws what no photo shows: a hand, a room, the back of a thing, a face, a sharp picture out of a blurred one, a thing that its photo cuts off. Do not draw a poor stand-in. Say so, and say what can be done instead. After three tries at the same fault stop, hand over the best one, and say plainly what is wrong with it.

Tell the person which files are theirs, what you changed, what you saw when you looked, and what is not right yet.

**Not without their word.** `--say "…"` in place of `--run` has their Claude write the program: their words and small pictures of the photos go there. Use it only when they asked for it in this session. Where nobody sits at a terminal it sends nothing unless `--yes` stands there together with `--most DOLLARS`, also with `--with plan`, which costs no money.

All words and flags: `docs/agents/ask-cli.md`.
