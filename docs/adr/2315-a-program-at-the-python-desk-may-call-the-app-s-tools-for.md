# ADR 2315 — A program at the Python desk may call the app's tools for color, shadow, clearing, words and layered files

Decided by the lead, 31 December 2026; the form of the calls was decided by the lane that built them.
Off: as with the desk itself, no part of the app starts it.

**Why.** After a rough cut-out edge, what goes wrong most in hard wishes is color or light, a shadow that looks pasted, and a layered file without real text. Ask's kit has tested functions for these, and a
Python program could not reach them.

**What may now happen.**
- Whoever opens the desk may bring tools beside `find` and `cutout`, in a closed table (`DeskTools.more`, `desktop/scripts/pydesk/deskToolsPort.ts`). A cell reaches one only by its own name. Each tool reads the
  values and counts the pictures itself, and says how large each part of its answer is.
- With the app's own tools (`desktop/scripts/askHarness/pyDeskToolsMore.ts`) a cell may call `cg.recolor`, `match`, `relight`, `shadow`, `clear`, `text` and `doc`. Behind each stands the function of the kit that
  Ask's programs call; none is written anew in Python. All of it is code on this Mac: no model runs, and nothing is sent.
- `cg.text` sets words in the app's closed program box, which opens at the first word and closes with the desk (`pyDeskLetters.ts`). The words of a cell go into that box as a quoted value, never as code.
- `doc.save` gives the bytes of a `.psd`, and the cell writes them into its own folder. Words that nobody painted on since `cg.text` gave them are a text layer there.

- `relight` gives a photo that is light enough back as it is and says so: it is no error, which would end the work on a whole folder.

**What still may not happen.**
- A name that is not in the table, other values, another number of pictures, or an answer of another size is refused. The print of every picture is counted again by the app, as before.
- `clear` asks no model and pays for nothing. Where the kit has no clean way it says so (`.ok`, `.why`), and the program chooses what to do.
- What the kit says of its own errors reaches a cell only where it is meant for one: a font that is not here, a light that cannot be mended, or a layer that cannot be made. Of any other error the cell hears that the tool failed.

**What was decided about the calls.**
- `recolor` changes nothing outside its mask. The kit also turns the colored light that a thing throws on its table; that is `around=True`.
- `clear` takes the soft shadow away with its thing, as the kit does. With the shadow left, a dark smudge stayed in the place on five of six sample photos. `shadow=False` holds all that is farther than
  4 pixels from the mask, and says when a shadow stays.
- `shadow` without a ground gives a layer; with one it gives the finished picture. Without a kind it is the thing's own shadow, or a soft cast one where the photo shows no clean one, and none where the photo ends at the foot of
  the thing; `.why` says which. Only `kind="own"` raises `cg.NothingFound`.
- A mask goes up as a picture a quarter as wide, and the layers of a file as one picture, for a call has room for four.

**What was measured** (one Mac, one run, the first call and the same call again, in seconds):

| | 2 megapixels | 12 megapixels |
|---|---|---|
| `recolor` | 0.83, then 0.01 | 3.58, then 0.08 |
| `match`; with its thing | 0.17; 0.57, then 0.02 | 0.52; 1.57, then 0.10 |
| `relight` | 0.07, then 0.01 | 0.40, then 0.07 |
| `shadow`, its own; cast | 0.63; 0.38, then 0.01 | 0.95; 0.87, then 0.07 |
| `clear` | 1.67, then 0.01 | 5.25, then 0.07 |
| `text` | 0.20, then under 0.01 | 0.21, then under 0.01 |
| `doc` with three layers | 0.22, then 0.03 | 0.97, then 0.14 |

The 12 megapixels are a sample photo made larger. The first word of a desk takes about 2 s more, for the box to open.

**The tools look at their own work** (`desktop/python/cg/selfcheck.py`). Each runs the checks that fit it, on its own before and after. The result says `.ok` and, in `.why`, what is wrong and where. The program goes on in any case. Every
such step is written into the desk's record with its cell, line, check, place and numbers. When the program finishes, some pixels of the step are held against the finished picture. Work that is seen there is a finding by code, and the
stage is written again; work that was put right or left out is dropped; where nobody can tell, or the program may have meant it so, it is told as a doubt, three at most.

On the seven sample photos with their good cut-outs, and the time in seconds at 2 and 12 megapixels beside the tool's own:

| Tool | Checks | Spoke up | Rightly | Checks | Tool |
|---|---|---|---|---|---|
| `cutout` | `rim`; `whole` as a doubt | 0 of 7 | | 0.14, 0.24 | 6.5, 6.4 |
| `cutout(mask=)` | the same, as doubts | 0 of 7 | | 0.12, 0.24 | 0.09, 0.35 |
| `recolor` | `color`; a piece beside the mask as a doubt | 0 of 70 | | 0.07, 0.11 | 0.7, 4.1 |
| `clear` | `rest`, then `fill` | 2 of 7 | 2 | 0.42, 1.0 | 1.8, 5.7 |
| `clear(shadow=False)` | the same | 7 of 7 | 7 | 0.16, 0.59 | 0.9, 4.6 |
| `match` | `changed`, as a doubt | 2 of 12 | 2 | under 0.02 | 0.2, 0.5 |
| `match(thing=)` | `thing`, and `rim` of a mask that is no cut-out, as doubts | 1 of 12 | 1 | 0.10, 0.20 | 0.7, 1.6 |
| `relight` | `changed`, where `by` or `warmer` is asked, as a doubt | 0 of 14 | | under 0.02 | 0.07, 0.3 |
| `shadow` with a ground | `rim` of a mask that is no cut-out, as a doubt | 0 of 28 | | 0.13, 0.22 | 0.4, 0.8 |
| `lay` | the old ground on the rim (`pasted`), for a cut-out made by hand | 4 of 7 | 4 | 0.03, 0.20 | 0.03, 0.15 |

- With masks spoiled on purpose (too wide, too narrow, moved, blocky, an oval), `rim` spoke on 46 of 47.
- Left out: `untouched` after `recolor`, for nothing outside the mask can change, and with `around=True` it cried on 2 of 7 good results; `thing` and `ground` after `shadow` and `lay`, which never spoke on good masks, hardly on
  spoiled ones, and cost up to five times what `lay` does; `pasted` after `cutout`, which cried on a clean bowl and on fur.
- `color` found missed pieces that were not there on 4 of 13 dogs, because the sand has the dog's color. It counts for a tool only where it is 0.9 sure or more, a limit set on these photos.
- `cutout(mask=)` and `lay` of a cut-out made by hand get slower by more than a third, by a quarter of a second at most. If that is too much, `rim` of a given mask is what to leave out first.
- Not found by any check: the cut-out of the shoe lacks half of its sole. The finder itself says there that it is not sure.

**Known and left open.**
- The box for words is started as the command line starts it, with the development tools in `desktop/node_modules`. The Mac app has a box of its own, which has to be handed in when a door is made.
- `match` follows the plain ground of the other photo. Where a photo has none, light and tint only come nearer, and `.why` says so.
- Paragraphs, plates and words set on an arc came after it ([record](2309-a-program-at-the-python-desk-may-print-on-things-find-free.md)).
- The store has no limit: a layered file is kept there whole.
