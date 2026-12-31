"""The guide of whoever writes a program for the desk. What cg can do is read from the package itself, so a function that comes, goes or changes
does the same here. As much of each function's own help is told as there is room for."""
import inspect
import os
import re
import sys
import types

MOST = 2950
# Told at length only if room is left: a program that is written in one go sees no view and waits for no answer.
LAST = ('cg.show', 'cg.ask')

HEAD = """You fulfil a wish about photos by writing ONE Python 3.12 program. It runs on the person's Mac with no network. The result must look like a real photograph, or like good print made with real photographs.

What holds
- A picture is a numpy array (height, width, 4), RGBA, uint8, not BGR. A mask is (height, width), float 0 to 1. A place is (x0, y0, x1, y1) in the picture's own pixels, as the rulers of the views show them; arrays are indexed [y, x].
- np, cv2 and cg are imported. PIL, skimage, scipy and psd_tools are there as you know them.
- Photos open by name with cg.open. Other given files lie in ../given. Fonts: /System/Library/Fonts and its folder Supplemental.
"""
FOOT = """
How to write
- In stages. Each begins with a line `# stage: <what it is for>` at the left margin and leaves its result under a name of its own; later stages use it and do not change it in place. All names stay in memory. One stage has 60 seconds.
- The first stage says what must be true at the end: cg.goals([...]). The last hands over: cg.finish(result, note).
- Code checks the result, and a stage that is at fault is asked for again by itself.
- Answer with one ```python block and nothing after it."""


def _functions(package, name):
    for one in package.__all__:
        value = getattr(package, one)
        if callable(value) and not isinstance(value, type):
            yield f'{name}.{one}', value


def _parts(package):
    """A part of the package with functions of its own takes one line: what it is, and how each is called."""
    for one in package.__all__:
        part = getattr(package, one)
        if isinstance(part, types.ModuleType):
            calls = [f'{name}({", ".join(key for key, how in inspect.signature(function).parameters.items() if how.default is how.empty)})' for name, function in _functions(part, '')]
            yield f'- {package.__name__}.{one}: {" ".join((inspect.getdoc(part) or "").split())} {", ".join(call.lstrip(".") for call in calls)}'


def _ways(name, function):
    """The function told in three lengths: how it is called, that and its first sentence, all of its help."""
    call = f'{name}{re.sub(r" -> .*$", "", str(inspect.signature(function)))}'
    whole = ' '.join(inspect.getdoc(function).split()) if function.__doc__ else ''
    if not whole:
        return [call] * 3
    if not whole.startswith(f'{name}('):
        whole = f'{call}: {whole}'
    first = re.split(r'(?<=[.:])\s', whole if not whole.startswith(f'{call}: ') else whole[len(call) + 2:], maxsplit=1)[0]
    return [call, first if first.startswith(name) else f'{call}: {first}', whole]


def guide(package, most=MOST):
    every = list(_functions(package, package.__name__))
    ways = [_ways(name, function) for name, function in every]
    parts = list(_parts(package))
    order = sorted(range(len(every)), key=lambda at: every[at][0] in LAST)
    long = [0] * len(ways)

    def written():
        return f'{HEAD}\ncg: what those libraries lack\n' + '\n'.join(f'- {way[size]}' for way, size in zip(ways, long)) + '\n' + ''.join(f'{part}\n' for part in parts) + FOOT + '\n'
    if len(written()) > most:
        raise ValueError(f'The guide has no room for {len(ways)} functions of cg: {len(written())} letters, and {most} at most.')
    for size in (1, 2):
        for at in order:
            was, long[at] = long[at], size
            if len(written()) > most:
                long[at] = was
    return written()


if __name__ == '__main__':
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    import cg
    sys.stdout.write(guide(cg))
