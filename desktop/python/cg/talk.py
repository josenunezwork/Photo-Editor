"""What a cell says to whoever leads and to the person."""
import os
import re
from collections import deque
from concurrent.futures import ThreadPoolExecutor

import numpy as np
from PIL import Image

from . import link, selfcheck
from .pictures import ENDINGS, PHOTOS, names_here, open, picture, save
from .sets import left_out, listed, standing
from .told import WrongCall, told

MOST_COMPARED, AT_ONCE, MOST_WHY = 60, 8, 180
"""So many results are held in memory against the steps of the program, and so many are saved side by side: a large set has no room in memory. And the letters of a reason."""


def _text(value, name, most=2000):
    if not isinstance(value, str) or not value.strip() or len(value) > most:
        raise WrongCall(f'{name} must be a text of at most {most} letters.')
    return value.strip()


@told
def goals(sentences):
    """cg.goals(["the cup is blue", "nothing else changed"]) says first what a person must be able to see in the finished picture, in plain sentences.
    Said again, the new list takes the place of the old one."""
    if not isinstance(sentences, (list, tuple)) or not 0 < len(sentences) <= 20:
        raise WrongCall('a list of 1 to 20 sentences.')
    link.here().said['goals'] = [_text(one, 'each goal', 300) for one in sentences]


@told
def ask(question):
    """cg.ask("Which of the two cups?") ends this cell and asks the person. The answer comes before the next cell."""
    link.here().said['asked'] = _text(question, 'the question')
    raise link.Ended


@told
def look(what):
    """cg.look("whether the handle is whole") stops here, so that you see what this part put up with cg.show and printed, and then write how it goes on.
    All names stay in memory."""
    link.here().said['look'] = _text(what, 'what you want to see', 500)
    raise link.Ended


def _name_for(one, img, other):
    """A photo of a set keeps its own name. A jpg has no clear parts, so one with such parts becomes a png; so does a picture whose name has no ending of one."""
    name = getattr(one, 'name', None)
    if not isinstance(name, str) or not name.strip():
        return other
    stem, ending = os.path.splitext(re.sub(r'[/\\\0]', '-', name.strip()).lstrip('.') or other)
    if ending.lower() in PHOTOS and ending.lower() not in ENDINGS:
        ending = '.jpg'
    if ending.lower() not in ENDINGS:
        stem, ending = f'{stem}{ending}', '.png'
    return f'{stem[:140]}{".png" if ENDINGS[ending.lower()] == "JPEG" and img[..., 3].min() < 255 else ending}'


def _not_taken(name, taken, twins):
    """The name, or with a number behind it where another result has it. For the Mac two names that differ only in capitals are one file."""
    (stem, ending), own, n = os.path.splitext(name), name, 1
    while own.casefold() in taken:
        n += 1
        own = f'{stem}-{n}{ending}'
    taken.add(own.casefold())
    if own != name:
        twins.setdefault(name, []).append(own)
    return own


def _short(why):
    """Without the middle where it is long: it begins with what is wrong and ends with why."""
    why = why.rstrip('.')
    return why if len(why) <= MOST_WHY else f'{why[:MOST_WHY // 2].rstrip()} … {why[-MOST_WHY // 2:].lstrip()}'


def _left_said(handed, note=''):
    """What the sets of this program did without, and why, if the note does not say so by itself."""
    left = [f'{name}: {_short(why)}' for name, why in left_out(handed).items() if not (name in note and why in note)]
    return f'Left out: {listed(left)}.' if left else ''


@told
def finish(result, note=''):
    """cg.finish(result, note) ends the work. result is a picture, the name of a saved file, or a list of them, or what cg.same, cg.variants or cg.layered gave, as it is: hand over what was asked and nothing else, and no overview sheet.
    Any layered file that was saved, and any file that the note names, goes along. The note tells the person what was done and what is not as they wished.

    Photos of a set go out under their own names, and the note says by itself what was left out and why."""
    desk = link.here()
    some = list(result) if isinstance(result, (list, tuple)) else [result]
    if not some:
        raise WrongCall(f'there is no result in the list. {_left_said(())}'.strip())
    note = _text(note, 'the note') if note else ''
    own_files = [own() if callable(own) else own for own in (getattr(one, 'files', None) for one in some)]
    taken = {file.casefold() for one, own in zip(some, own_files) for file in (own or [one]) if isinstance(file, str)}
    files, results, twins, saving = [], [], {}, deque()
    with ThreadPoolExecutor(AT_ONCE) as side_by_side:
        for number, (one, own) in enumerate(zip(some, own_files), 1):
            if own is not None or isinstance(one, str) and os.path.basename(one) == one and os.path.isfile(one):
                files += own or [one]
                results += own or [one]
                continue
            seen = getattr(one, 'img', one)
            if not isinstance(seen, (np.ndarray, Image.Image)):
                raise WrongCall(f'{one!r} is no picture and no file saved here. Files: {", ".join(names_here()) or "none"}.')
            img = picture(seen, 'the result')
            name = _not_taken(_name_for(one, img, f'result-{number}.png' if len(some) > 1 else 'result.png'), taken, twins)
            files.append(name)
            results.append(img if seen is one else name)
            saving.append(side_by_side.submit(save, img, name))
            if len(saving) > AT_ONCE:
                saving.popleft().result()
        for one in saving:
            one.result()
    # The person is not told of a file that they do not get.
    files += [one for one in sorted(os.listdir('.')) if one not in files and os.path.isfile(one) and not one.startswith('.') and (one in note or one.lower().endswith(('.psd', '.psb')))]
    twice = [f'{len(own) + 1} results are called {name}, so {"the second is" if len(own) == 1 else "the others are"} {", ".join(own)}.' for name, own in twins.items()]
    # What a wrong price on every card looks like, or a file without a picture, nobody sees by himself.
    told = dict.fromkeys(one for step in standing() for one in step.says if one not in note)
    note = ' '.join(filter(None, [note, *twice, *told, _left_said({*files, *(getattr(one, 'name', None) for one in some)}, note)]))
    is_held = any(isinstance(step, selfcheck.Step) for _, step in desk.steps)
    desk.said['finished'], desk.said['steps_end'] = {'files': files, 'note': note}, selfcheck.end(results[:MOST_COMPARED] if is_held else [], open)
    raise link.Ended
