"""The guide of whoever writes a program for the desk: the model that a wish is sent to, or with the word `own` somebody who runs the program
themselves. What cg can do is read from the package itself, each function with the whole of its own help, so one that comes, goes or changes does the same here."""
import inspect
import os
import re
import sys
import types

HEAD = """You fulfil a wish about photos by writing ONE Python 3.12 program. It runs on the person's Mac with no network. The result must look like a real photograph, or like good print made with real photographs.
"""
HOLDS = """
What holds
- A picture is a numpy array (height, width, 4), RGBA, uint8, not BGR. A mask is (height, width), float 0 to 1. A place is (x0, y0, x1, y1) in the picture's own pixels, as the rulers of the views show them; arrays are indexed [y, x].
- np, cv2 and cg are imported. PIL, skimage, scipy and psd_tools are there as you know them. What is not listed here, cg does not do: do it with them, such as a warp with cv2.remap.
- Photos open by name with cg.open, and so does the flat picture of a layered file saved here. Other given files lie in ../given; an Excel list lies there as a CSV, prices.xlsx as prices.xlsx.csv, each value as Excel shows it.
- at is a corner in the pixels of what it is laid on: in cg.lay that of the thing's own box, in doc.add that of the whole picture, clear parts too.
- cg.text takes a font by its family name, such as "Avenir Next", and says so where this Mac has none of that name. Font files: /System/Library/Fonts and its folder Supplemental.
- Files are saved by a plain name. What goes to the person is the result and all else that the program saves as .png, .jpg, .webp or .tif, as a layered .psd, or as .csv, .tsv, .txt, .json or .md; a name that begins with _ stays behind. No other kind goes, such as PDF, SVG, HTML or GIF: pages are .png pictures or a .psd. The app writes each file anew: 8 bits for each color, one picture a file, and no formula in a table.
- cg.NothingFound is raised where a tool finds nothing, cg.NoFinder where this Mac has nothing that finds by words, cg.WrongCall where a call is wrong.
- What the help of a function calls a cell is a stage of the program, or all of it where it has no stages.
"""
FOOT = """
How to write
- One program in one go: cg.goals([...]) says first what must be true at the end, cg.finish(result, note) hands over. It has 180 seconds.
- You may stop and look where the rest hangs on a place, a cut-out or a color: cg.show(...), at most six views, then cg.look("what I want to see"). You see it, every name stays, and you write how it goes on. Six times at most; most wishes need none.
- Answer with one ```python block and nothing after it."""
OWN_FOOT = """
Stages
- A line `# stage: what it is for` at the left margin begins a stage. You need none, but without them each change runs all of the program again. With them only the first stage that changed runs, and those after it; the earlier ones come back with every name and file that they left.
- So what is settled goes into early stages, such as opening and cutting out, and what you will try in several ways into late ones. Give each result a name of its own, and do not change in place what an earlier stage made.
- What cg asks of the app, such as a cut-out, a shadow or words, is kept by what went in: the same call costs nothing the second time, in any stage and in any run into this folder.
- One stage has 180 seconds of its own work. The app's work for it does not count.
- cg.goals([...]) in the first stage says in plain sentences what must be true at the end, cg.finish(result, note) in the last one hands over. Code can measure only a goal on a plain ground or on a thing that stays as it was, and only where that thing kept its place; it says what it checked. The others are for your own eyes.
- cg.look is for a writer who is answered while the program waits. Yours ends its stage there and goes on with the next: open the views after the run. What only the person knows, ask them yourself."""


def _help(call, function):
    lines = (inspect.getdoc(function) or '').splitlines()
    return '\n'.join([call, *(f'  {line}' for line in lines)]) + '\n'


def _call(name, function):
    values = inspect.signature(function).parameters.values()
    return f'{name}({", ".join(str(one.replace(annotation=one.empty)) for one in values if one.name != "self")})'


def _methods(package):
    """Functions of what a call gives back, such as doc.add of cg.doc: each says by its own name how it is called."""
    for name, module in sorted(sys.modules.items()):
        if name.startswith(f'{package.__name__}.'):
            for made in vars(module).values():
                if isinstance(made, type) and made.__module__ == name:
                    yield from ((one.__name__, one) for one in vars(made).values() if isinstance(one, types.FunctionType) and '.' in one.__name__)


def told(package):
    """Every name that the package gives out, whole: functions, what they give back can do, its parts with their own functions, and classes that have a help of their own."""
    methods, out = list(_methods(package)), []
    for name in package.__all__:
        value, full = getattr(package, name), f'{package.__name__}.{name}'
        if isinstance(value, types.ModuleType):
            out += [f'{full}: {" ".join((inspect.getdoc(value) or "").split())}\n', *told(value)]
        elif isinstance(value, type):
            if value.__dict__.get('__doc__'):
                # Nobody calls an error: it is told by its name, and Python knows no signature of one.
                out.append(_help(f'{full}, an error' if issubclass(value, BaseException) else re.sub(r'<factory>', '...', _call(full, value)), value))
        else:
            out.append(_help(_call(full, value), value))
            out += [_help(_call(call, one), one) for call, one in methods if call.split('.')[0] == name]
    return out


def guide(package, is_own=False):
    return f'{"" if is_own else HEAD}{HOLDS}\ncg: what those libraries lack\n\n' .lstrip('\n') + '\n'.join(told(package)) + (OWN_FOOT if is_own else FOOT) + '\n'


if __name__ == '__main__':
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    import cg
    sys.stdout.write(guide(cg, sys.argv[1:] == ['own']))
