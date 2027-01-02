---
name: creative-gates-python
description: Do image work of several steps on photos with a Python program that you write yourself, with numpy, OpenCV and the tools of Creative Gates for cutting out, light, color, shadows, words and layered files, with no model and no cost. Use it for a composition, a poster, a retouch, a sheet, a new ground with a real shadow, or a file in layers, and to say honestly what cannot be done.
---

# A wish of several steps, by a Python program

Run everything from the root of this repository. You write plain Python: numpy, OpenCV, Pillow, SciPy and psd-tools as you know them, and `cg` for what they lack. The command runs it locked in on this Mac. The photos are never changed. Nothing here asks a model, sends anything or costs anything.

**When.** Several things have to come together in one picture, a place has to be worked on by its pixels, or a layered file is wanted. For one plain change to one photo a line is quicker (`creative-gates-line`), for a folder that is to look alike `creative-gates-one-look`, for cards from a list `creative-gates-catalog`.

## 1. Look, and read the guide

```sh
npm --silent run ask -- python --in photos/mug.jpg --out out/mug
npm --silent run ask -- python --guide
```

The first writes the photo with a ruler in its own pixels, and says what code measured. Open that picture with your own eyes and read places off its ruler: those on this page are of another photo. Of a layered file (.psd, .psb) it lists the layers, too, by the names that `cg.layered` takes. From then on `out/mug` knows its photo. The guide has every function of `cg` with how it is called and what it gives; the rest of its help comes with a wrong call. Read it once, write by it, and never from memory. If the command says that a Python has to be set up first, tell the person what it fetches and ask before you run that.

## 2. Write it in stages, and run it

```python
# stage: open it and cut it out
cg.goals(["the mug stands whole on a plain warm ground", "the words read: Fresh today"])
img = cg.open("mug.jpg")
cut = cg.cutout(img)
print(cut.box, cut.sure, cut.why)
cg.show(img, over=cut, at=cut.box)

# stage: the mug on the page, and its shadow
W, H = 1080, 1350
ground = np.full((H, W, 4), (233, 223, 210, 255), np.uint8)
x0, y0, x1, y1 = cut.box
mug = cg.lay(cut, np.zeros_like(ground), at=((W - (x1 - x0)) // 2, 1230 - (y1 - y0)))
shadow = cg.shadow(mug, mug, "floor")

# stage: the words, the layers, and the flat picture of them
title = cg.text("Fresh today", 150, "#2f4a3a", font="Georgia", bold=True)
page = cg.doc(W, H)
page.add(ground, "Ground")
page.add(shadow, "Shadow")
page.add(mug, "Mug")
page.add(title, "Title", at=((W - title.shape[1]) // 2, 110))
flat = cg.open(page.save("card.psd"))
cg.show(flat)

# stage: hand over
cg.save(flat, "card.png")
cg.finish(["card.png", "card.psd"], "The mug on a warm ground with a soft shadow. The words in card.psd stay text.")
```

```sh
npm --silent run ask -- python --run program.py --out out/mug
```

`cut` is a picture, the thing on clear ground and as large as its photo; `cut.mask` is its flat mask. Laid on a clear page it is a layer as large as the page. Not every wish needs a cut-out.

What is settled goes into early stages, what you will try in several ways into late ones. You need not write all of it at once: run the first stage or two, look, and write on. The same command does only what comes from the first changed stage on. An error names the line, the reason and the help of the function. A png keeps every pixel; save a jpg where the person wants a small file.

## 3. The place before the action

The right action in the wrong place is a common fault, and nothing later mends it. So before you recolor, clear or lay anything, look at the mask over the photo, enlarged at its rim. You need no stage for that:

```sh
npm --silent run ask -- python --show img --over cut --at 80,40,130,70 --at 110,120,160,145 --zoom 4 --out out/mug
```

Is all of the thing in it, and nothing else? Are its openings open, as under a handle or between straps? A small gap that still holds the old ground is easily missed. Where the tool is wrong, change its mask or draw one, and give that back with `cg.cutout(img, mask=mask)`.

## 4. Look at the result, enlarged

After `cg.finish` the command names views of the places that count. Open them, and then closer ones of your own, for a rim is judged at `--zoom 4`. "Code found nothing against it" does not mean "right": it checks little and misses what eyes see. Hold each of your goals against the picture yourself. Go once round every rim, look at the foot and its shadow, and read every word that you set letter by letter:

```sh
npm --silent run ask -- python --show card.png --at 440,1100,640,1260 --at 80,100,400,280 --zoom 4 --out out/mug
```

`--beside mug.jpg` shows the same place of the photo beside it, for a thing that stayed where it was. What code can prove only with your own mask, let your last stage prove: that nothing else changed is `cg.check.untouched(img, result, mask)`.

## What goes wrong most

- **A rough or tinted rim.** Never lay `img * mask`: it brings the old ground along. `cg.lay(cut, ground)` does not. Hair and fur: look at `cut.soft`, too.
- **Pasted on.** A thing on a new ground needs a shadow that begins at its foot, and the light of its surroundings: `cg.shadow`, `cg.match`.
- **Color** left in seams and shine, or spilled beside the thing. Look there at `--zoom 4`. What is to keep its color, such as leather or metal, take out of the mask by its own color: a threshold in Lab within a box round it.
- **Numbers.** Reckon in float, then round and clip to uint8. Pictures are RGBA, not BGR. Arrays go `[y, x]`, places `(x0, y0, x1, y1)`.
- **Too large.** Make a thing larger only as far as its photo has pixels. Take it from its photo once, and size it once.
- **Words.** Set them with `cg.text`: only those stay text in a layered file. On a flat picture lay them with `cg.lay(title, picture, at=(x, y))`. Letters differ from font to font, so place them by `title.shape`. Write just what was quoted.
- **What the guide does not list** `cg` does not do. That is yours with numpy and OpenCV, such as a warp with `cv2.remap`. Take the shape from the photo: its rims show how a round thing curves.

All that the program saves goes to the person with the result. Begin a name with `_` to keep a file back.

## When it cannot be done

Nothing here draws what no photo shows: a hand, a room, the back of a thing, a face, a sharp picture out of a blurred one, a thing that its photo cuts off. Do not draw a poor stand-in. Say so, and say what can be done instead. After three tries at the same fault stop, hand over the best one, and say plainly what is wrong with it.

Tell the person which files are theirs, what you changed, what you saw when you looked, and what is not right yet.

**Not without their word.** `--say "…"` in place of `--run` has their Claude write the program: their words, the names of the files, small pictures of the photos and what the program reads and reports go there. Use it only when they asked for it in this session. Where nobody sits at a terminal it sends nothing unless `--yes` stands there together with `--most DOLLARS`, also with `--with plan`, which costs money only past the plan's limit, where usage credits are switched on. Where their `claude` command is not signed in with a Claude plan, no amount can be kept, and it sends nothing.

All words and flags: `docs/agents/ask-cli.md`.
