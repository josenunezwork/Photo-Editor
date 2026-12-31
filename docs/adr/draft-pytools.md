# ADR draft — A program at the Python desk may call the app's tools for color, shadow, clearing, words and layered files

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

**What still may not happen.**
- A name that is not in the table, other values, another number of pictures, or an answer of another size is refused. The print of every picture is counted again by the app, as before.
- `clear` asks no model and pays for nothing. Where the kit has no clean way it says so (`.ok`, `.why`), and the program chooses what to do.
- What the kit says of its own errors reaches a cell only where it is meant for one: a font that is not here, a light that cannot be mended, or a layer that cannot be made. Of any other error the cell hears that the tool failed.

**What was decided about the calls.**
- `recolor` changes nothing outside its mask. The kit also turns the colored light that a thing throws on its table; that is `around=True`.
- `clear` takes the soft shadow away with its thing, as the kit does. With the shadow left, a dark smudge stayed in the place on five of six sample photos. `shadow=False` holds all that is farther than
  4 pixels from the mask, and says when a shadow stays.
- `shadow` without a ground gives a layer; with one it gives the finished picture. Where the photo shows no clean shadow of its own it raises `cg.NothingFound` and does not cast another in its place.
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

**Known and left open.**
- The box for words is started as the command line starts it, with the development tools in `desktop/node_modules`. The Mac app has a box of its own, which has to be handed in when a door is made.
- `match` follows the plain ground of the other photo. Where a photo has none, light and tint only come nearer, and `.why` says so.
- Paragraphs, plates and words set on an arc are not reached from Python yet.
- The store has no limit: a layered file is kept there whole.
