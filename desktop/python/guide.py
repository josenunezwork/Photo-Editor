"""The guide of whoever writes a program for the desk: the model that a wish is sent to, or with the word `own` somebody who runs the program themselves.
In CAN each {name} stands for the first paragraph of that function's own help, so one that changes does the same here; the rest of a help comes with a wrong call."""
import inspect
import os
import re
import sys

HEAD = """You fulfil a wish about photos by writing ONE Python 3.12 program. It runs on the person's Mac, with no network. A shop will use the result today: the things in it are their own photographed pixels, whole and sharp, and what you add (a ground, a shadow, words) is clean and plain. You do not see the result unless you stop to look.

The given photos are shown to you smaller than they are and without a ruler. What you want to point at there, read off in thousandths of the width and the height, and let code turn it into pixels: box = cg.from_view(img, (20, 60, 180, 140)). Never write down pixels that you only saw.

"""
HOLDS = """What holds
- A picture is a numpy array (height, width, 4), RGBA, uint8, not BGR. A mask is (height, width), float 0 to 1. A place is (x0, y0, x1, y1) in the picture's own pixels; arrays are indexed [y, x].
- np, cv2 and cg are imported. PIL, scipy and psd_tools are there as you know them. cg does only what stands below; do the rest with them.
- Photos open by name: cg.open("mug.jpg"). Other given files (a list, a font) lie in ../given; an Excel list lies there as a CSV, prices.xlsx as prices.xlsx.csv, each value as Excel shows it. Fonts go by family name, such as "Avenir Next".
- The person gets what cg.finish is given, and with it any layered file that was saved and any file that the note names. What else it saves goes along and is looked at by nobody, but for a name that begins with _. Only .png, .jpg, .webp and .tif, a layered .psd, and .csv, .tsv, .txt, .json and .md go to a person, no PDF, SVG, HTML or GIF: pages are .png pictures or a .psd. The app writes each file anew: 8 bits for each color, one picture a file, and no formula in a table.
- What cg.cutout, cg.parts, cg.complete_parts, cg.lay, cg.extend, cg.shadow, cg.clear, cg.recolor, cg.relight, cg.match, cg.write_on, cg.print_on, cg.frame and cg.sticker give has .ok and .why: what the tool itself found against its own work. Where .ok is False and you have another way, take it; else say it in the doubt of cg.finish. Ask no other result for .ok.
- More than one photo: write the work for ONE as a function and hand it to cg.each, not a for loop. In a loop one photo that stops, by an error or an assert, takes all the others with it. Do not assert that all came back: what stopped is in .left and in the note.
- Errors: cg.WrongCall (it comes with the function's help), cg.NothingFound, cg.NoFinder (this Mac finds nothing by words).

What decides whether it is right
- Measure, do not guess. The views are smaller than the files, and a place read off one is tens of pixels out. Take places and sizes from code: cut.box, a mask, cg.text_size, cg.free_room, a color sampled from the photo. Assert what you reckoned (all of a thing inside the page, a ratio the wish names): a wrong sum shows only in the picture.
- A thing that has a name is found with cg.find or cg.cutout, never with a rectangle.
- A cut-out is finished. cg.cutout has cleaned its rim already: lay it with cg.lay as it is, also when it is made larger or smaller. Stretching or eroding its alpha, or pulling rim colors from inside, makes steps and dulls small bright parts.
- One shadow call for every thing of a picture: cg.shadow, the same kind and side for all. It starts at the thing's own foot; an ellipse set by numbers floats.
- A ground asked plain is one color from edge to edge: no run of light, no dark corners. Light belongs on the things and in their shadows.
- Leave air. Words, logos and things keep 5 % of the shorter side from every edge, and a thing never runs a few pixels into a band, into words or into another thing: clear of it, or plainly over it.
- Hand over what was asked and nothing else: three pictures are three files, cg.finish([a, b, c], note), and no overview sheet.
"""
# cg.shadow and cg.clear stand here in full until the first paragraph of their own help says the same.
CAN = """
cg: what those libraries lack

Seeing
{find}
{cutout}
{parts}
{complete_parts}
{show}
{from_view}

Making
{lay}
{extend}
cg.shadow(img, mask=cut, kind=None, ground=None, at=None, scale=1, to_right=None, softer=1, strength=None) -> with ground (a color or a picture) the finished picture: ground, shadow, thing. at=(x, y) is where the upper left corner of the thing's own box comes to lie on it, and scale its size, as in cg.lay; a ground of another size than img needs at. Without ground the shadow alone, as a layer, black and see-through, as large as img. img is the photo that the thing stands in, and then mask is needed; a cut-out in its place needs none. Several things: a call for each, on what the last one gave. kind: "own", the one in the photo, or cg.NothingFound; "contact", only where it touches; "floor" or "wall", a new cast one. Without kind: "floor". to_right (-2 to 2) goes with "floor" and "wall", softer (0.1 to 10) with "floor" alone, strength (0 to 1) with all but "own".
A thing made larger or smaller: small = cg.lay(cut, clear, at=(x, y), scale=0.5) on a page that is all see-through, then cg.shadow(small, mask=small, kind="floor", ground=ground).
cg.clear(img, mask, shadow=True) -> the picture without what the mask holds and without its soft shadow. The ground goes on there, also boards or a pattern. The mask holds all of the thing, and its mirror image or dark shadow where it throws one. shadow=False changes nothing farther than 4 pixels away: for letters, a mark, dust, a scratch; keep ribs and folds out of that mask (cv2.inpaint smears cloth and specks). Where .ok is False clear the photo again with the mask .wider, if there is one; else lay a piece of the same ground from beside it there, with a soft edge.
{recolor}
{relight}
{match}

Words
{text}
{paragraph}
{text_size}
{free_room}
{write_on}
{plate}
{text_on_arc}
{print_on}

Surfaces
{shading_of} {apply_shading}
{sticker}

Sets, layouts and cards
{photos}
{each}
{usual}
{same}
{sheet}
{grid}
{fit}
{frame}
{layered}
Take a live layer or group out of a layered file into a new cg.doc (text, shapes, masks, clipping, blend modes, opacity and effects stay live; anything that cannot becomes pixels and is named):
  part = kit.take("Pricing"); part.set({"Price": "$99"}); out.add(part, at=(x, y), width=1440)
{variants}

Files
{open}
{save}
{doc}
{check} Measures with .ok, .why and .numbers. The tools run those that fit by themselves; call one only where the program must decide by it.
"""
FOOT = """
How to write
- One program, 180 seconds. First cg.goals(["the mug stands whole", "the ground is plain white"]): what a person must be able to see in the finished picture, in plain sentences. Last cg.finish(result, note, doubt): a picture, the name of a saved file, or a list of them; the note tells the person in one short sentence what was done. What is not as they wished, or what they should look at themselves, never goes into the note but into doubt, one plain sentence each: it stands before them by itself. Leave doubt out where there is none. Print what you measured.
- cg.look("what I want to see") stops the program: you get the views and the prints of that part, every name stays, and you write how it goes on. Each look costs the person about 20 seconds, and there are six. It pays where only eyes can tell and the rest hangs on it: a filled place on ground that is not plain, fur or thin parts of a cut-out, a recolored part, a choice between two ways. Show the place enlarged, zoom 3 or 4, not the whole. Sizes, places and words you measure instead.
- Answer with one ```python block and nothing after it.
"""
OWN_FOOT = """
Stages
- A line `# stage: what it is for` at the left margin begins a stage. You need none, but without them each change runs all of the program again. With them only the first stage that changed runs, and those after it; the earlier ones come back with every name and file that they left.
- So what is settled goes into early stages, such as opening and cutting out, and what you will try in several ways into late ones. Give each result a name of its own, and do not change in place what an earlier stage made.
- What cg asks of the app, such as a cut-out, a shadow or words, is kept by what went in: the same call costs nothing the second time, in any stage and in any run into this folder.
- One stage has 180 seconds of its own work. The app's work for it does not count.
- Here the person also gets all else that the program saves; a name that begins with _ stays behind.
- cg.goals in the first stage says in plain sentences what must be true at the end, cg.finish(result, note) in the last one hands over. Code can measure only a goal on a plain ground or on a thing that stays as it was, and only where that thing kept its place; it says what it checked. The others are for your own eyes.
- cg.look is for a writer who is answered while the program waits. Yours ends its stage there and goes on with the next: open the views after the run. What only the person knows, ask them yourself.
"""


def _in_short(package, name):
    """One line of the page: of a part of cg the functions in it, of all else the first paragraph of its help, which begins with how it is called."""
    value, full = getattr(package, name), f'{package.__name__}.{name}'
    if inspect.ismodule(value):
        return f'{full}: {", ".join(one for one in value.__all__ if inspect.isfunction(getattr(value, one)))}.'
    said = ' '.join((inspect.getdoc(value) or '').split('\n\n')[0].split())
    return said if said.startswith(full) else f'{full}: {said}'


def guide(package, is_own=False):
    made = re.sub(r'\{([a-z]\w*)\}', lambda one: _in_short(package, one[1]), CAN)
    page = ('' if is_own else HEAD) + HOLDS + made
    foot = OWN_FOOT if is_own else FOOT
    others = [name for name in package.__all__ if not re.search(rf'\bcg\.{name}\b', page + foot)]
    return page + ''.join(['\nMore\n', *(f'{_in_short(package, name)}\n' for name in others)] if others else []) + foot


if __name__ == '__main__':
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    import cg
    sys.stdout.write(guide(cg, sys.argv[1:] == ['own']))
