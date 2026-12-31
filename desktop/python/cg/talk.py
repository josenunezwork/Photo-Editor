"""What a cell says to whoever leads and to the person."""
import os

import numpy as np

from . import link
from .pictures import names_here, save
from .told import WrongCall, told


def _text(value, name, most=2000):
    if not isinstance(value, str) or not value.strip() or len(value) > most:
        raise WrongCall(f'{name} must be a text of at most {most} letters.')
    return value.strip()


@told
def goals(sentences):
    """cg.goals(["the cup is blue", "nothing else changed"]) says in plain sentences what must be true at the end.
    Say it in the first cell. Said again, the new list takes the place of the old one."""
    if not isinstance(sentences, (list, tuple)) or not 0 < len(sentences) <= 20:
        raise WrongCall('a list of 1 to 20 sentences.')
    link.here().said['goals'] = [_text(one, 'each goal', 300) for one in sentences]


@told
def ask(question):
    """cg.ask("Which of the two cups?") ends this cell and asks the person. The answer comes before the next cell."""
    link.here().said['asked'] = _text(question, 'the question')
    raise link.Ended


@told
def finish(result, note=''):
    """cg.finish(img, "What was done, in a sentence") ends the work. result is a picture, the name of a saved file, or a list of these.
    The note is for the person: what was done, and what is not as they wished."""
    desk = link.here()
    some = list(result) if isinstance(result, (list, tuple)) else [result]
    if not some:
        raise WrongCall('there is no result in the list.')
    note = _text(note, 'the note') if note else ''
    files = []
    for number, one in enumerate(some, 1):
        if isinstance(one, np.ndarray):
            files.append(save(one, f'result-{number}.png' if len(some) > 1 else 'result.png'))
        elif isinstance(one, str) and os.path.basename(one) == one and os.path.isfile(one):
            files.append(one)
        else:
            raise WrongCall(f'{one!r} is no picture and no file saved here. Files: {", ".join(names_here()) or "none"}.')
    desk.said['finished'] = {'files': files, 'note': note}
    raise link.Ended
