"""What a cell says to whoever leads and to the person."""
import os

import numpy as np
from PIL import Image

from . import link, selfcheck
from .pictures import names_here, open, picture, save
from .told import WrongCall, told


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


@told
def finish(result, note=''):
    """cg.finish(result, note) ends the work. result is a picture, the name of a saved file, or a list of them: hand over what was asked and nothing else, and no overview sheet.
    Every file the program saves goes to the person; a name that begins with _ stays behind. The note tells the person what was done and what is not as they wished."""
    desk = link.here()
    some = list(result) if isinstance(result, (list, tuple)) else [result]
    if not some:
        raise WrongCall('there is no result in the list.')
    some = [picture(one, 'the result') if isinstance(one, (np.ndarray, Image.Image)) else one for one in some]
    note = _text(note, 'the note') if note else ''
    files = []
    for number, one in enumerate(some, 1):
        if isinstance(one, np.ndarray):
            files.append(save(one, f'result-{number}.png' if len(some) > 1 else 'result.png'))
        elif isinstance(one, str) and os.path.basename(one) == one and os.path.isfile(one):
            files.append(one)
        else:
            raise WrongCall(f'{one!r} is no picture and no file saved here. Files: {", ".join(names_here()) or "none"}.')
    # The person is not told of a file that they do not get.
    files += [one for one in sorted(os.listdir('.')) if one not in files and os.path.isfile(one) and not one.startswith('.') and (one in note or one.lower().endswith(('.psd', '.psb')))]
    desk.said['finished'], desk.said['steps_end'] = {'files': files, 'note': note}, selfcheck.end(some, open)
    raise link.Ended
