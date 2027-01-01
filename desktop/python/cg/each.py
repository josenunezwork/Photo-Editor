"""The same work for every photo of a folder, each by itself: one that stops is left out with the reason, and costs the others nothing."""
import os
import signal
import threading
import time
import traceback
from contextlib import contextmanager

import numpy as np
from PIL import Image

from . import link
from .pictures import picture
from .seeing import NothingFound
from .sets import Named, Photo, Several, keep_account, laid_down, set_of
from .told import WrongCall, told

ALIKE, ALIKE_BY_CHECK = 3, 8
"""So many photos that all stop in the same line, with none finished: that is the program and not the photos. A check of the program, or a thing that is not found, tells of the photo first, so there it takes more of them."""
OF_PROGRAM, OF_PHOTO = (NameError, ImportError, SyntaxError), (AssertionError, NothingFound)
"""Errors for which no photo is at fault, and those that tell of the photo."""
KEPT_BACK, SHARE = 0.15, 0.5
"""This much of the time of a cell stays for handing over what is finished. And so much of what is left one photo may take while others wait."""


class OutOfTime(BaseException):
    """No `except Exception` of the program catches it."""


def _place_in(error):
    """The last line of the program that it went through: its cell, its number and its text."""
    steps = [step for step in traceback.extract_tb(error.__traceback__) if step.filename.startswith('<cell ')]
    return (steps[-1].filename, steps[-1].lineno, steps[-1].line) if steps else (None, None, '')


def in_words(error):
    """Why the work on one photo stopped, for a person who reads no Python."""
    said = ' '.join(str(error).split('\n')[0].split()).rstrip('.')
    if isinstance(error, OutOfTime):
        return 'the work on it took too long and was stopped'
    if isinstance(error, MemoryError):
        return 'there was not enough memory for it'
    if isinstance(error, (NothingFound, WrongCall)):
        return said or 'nothing was found in it'
    line = _place_in(error)[2] or ''
    if isinstance(error, AssertionError):
        return f'what was made of it did not pass a check of the program ({said or line or "assert"})'
    # What the program says itself is meant for people; the words of a library are not.
    return f'the program stopped at it{f" ({said})" if said and line.startswith("raise ") else ""}'


class Turns:
    """What became of each photo so far. A photo that stops is named and left; a fault of the program itself ends at once, as if there were only one photo."""

    def __init__(self):
        self.left, self._stops, self._is_any_finished = [], [], False

    def finish(self):
        self._is_any_finished = True

    def stop(self, name, error):
        self.left.append(Named(name, in_words(error)))
        self._stops.append(error)
        if self._is_any_finished:
            return
        places = {(type(one), *_place_in(one)[:2]) for one in self._stops}
        if isinstance(error, OF_PROGRAM) or len(places) == 1 and len(self._stops) >= (ALIKE_BY_CHECK if isinstance(error, OF_PHOTO) else ALIKE):
            self._raise()

    def end(self):
        """Where nothing at all was finished there is nothing to go on with."""
        if self._stops and not self._is_any_finished:
            self._raise()

    def _raise(self):
        error, names = self._stops[-1], [one.name for one in self.left]
        error.add_note(f'So it was at {", ".join(names[:ALIKE])}{f" and {len(names) - ALIKE} more" if len(names) > ALIKE else ""}, and no photo was finished, so nothing is handed over.')
        if isinstance(error, OutOfTime):
            raise RuntimeError('the work on one photo takes longer than there is time for. Do less in it.') from error
        raise error


def _seconds_left():
    """Of the cell's own time, without what is kept back; None where nobody counts it."""
    desk = link.desk
    return None if desk is None or getattr(desk, 'seconds', None) is None else desk.seconds * (1 - KEPT_BACK) - desk.worked()


@contextmanager
def _ended_after(seconds):
    """Stops what runs in it when the cell has worked so long, but never in the middle of a message to the app. A single long call of a library is stopped only when it comes back."""
    if seconds is None or threading.current_thread() is not threading.main_thread():
        yield
        return
    desk = link.desk
    until = desk.worked() + seconds

    def ring(*_):
        left = until - desk.worked()
        if desk.is_speaking() or left > 0:
            signal.setitimer(signal.ITIMER_REAL, max(0.05, left))
        else:
            # Once more, for a bare `except:` in the program would catch this one.
            signal.setitimer(signal.ITIMER_REAL, 1)
            raise OutOfTime
    before = signal.signal(signal.SIGALRM, ring)
    signal.setitimer(signal.ITIMER_REAL, max(0.05, seconds))
    try:
        yield
    finally:
        signal.setitimer(signal.ITIMER_REAL, 0)
        signal.signal(signal.SIGALRM, before)


_saved = {}
"""What the work on each photo saved so far, by the name of the photo: of one that stops at a later step all of it stays here."""


def _files():
    """All that the program saved and the person may get, also in folders of its own."""
    found = {}
    for folder, inside, names in os.walk('.'):
        inside[:] = [one for one in inside if not one.startswith('.')]
        for name in names:
            path = os.path.normpath(os.path.join(folder, name))
            if not name.startswith('.'):
                stat = os.stat(path)
                found[path] = stat.st_mtime_ns, stat.st_size, stat.st_ino
    return found


def _saved_since(before):
    return {path for path, mark in _files().items() if before.get(path) != mark}


def _hold_back(paths):
    """What a stopped photo had saved is not finished, and a name that begins with a point goes to nobody."""
    for path in paths:
        if os.path.isfile(path):
            os.replace(path, os.path.join(os.path.dirname(path), f'.unfinished-{os.path.basename(path)}'))


def _results(one, made):
    """What the work gave, as it is handed over: pictures under the name of their photo, and files by their own."""
    some = list(made) if isinstance(made, (list, tuple)) else [made]
    out, stem, ending = [], *os.path.splitext(one.name)
    for n, result in enumerate(some, 1):
        name = one.name if len(some) == 1 else f'{stem}-{n}{ending}'
        seen = getattr(result, 'img', result)
        if isinstance(result, str) and os.path.basename(result) == result and os.path.isfile(result):
            out.append(result)
        elif isinstance(result, Photo) and result.name == name:
            out.append(result)
        elif isinstance(seen, (np.ndarray, Image.Image)):
            out.append(Photo(name, laid_down(picture(seen, 'what the work gives'))))
        else:
            raise WrongCall(f'the work must give the finished picture of its photo, or the name of a file that it saved, or a list of them, not {result!r}. End it with: return picture.')
    if not out:
        raise WrongCall('the work gave an empty list for this photo.')
    return out


@told
def each(photos, work):
    """cg.each(photos, work) -> what work(one) gives for each photo, a list like that of cg.photos, for cg.finish or for the next cg.each. One at which it stops (an error, an assert, its time) is left out and named with the reason, and the others go on.

    photos: as for cg.photos or cg.same; a list of names will do. work: a function of one photo (a lambda, or the name of a def), with its .name and its .img, that gives the finished picture, or the
    name of a file that it saved, or a list of them. .left has those that stopped, with .name and .why, and the note of cg.finish names them by itself.
    What a stopped photo had saved already goes to nobody. Where the same line stops at the first three, it is a fault of the program and ends at once."""
    if not callable(work):
        raise WrongCall(f'work must be a function of one photo, as def work(one): return one.cut, not {work!r}.')
    some, turns, made, desk = set_of(photos), Turns(), Several(), link.desk
    for n, one in enumerate(some):
        left = _seconds_left()
        if left is not None and left <= 0:
            turns.left += [Named(late.name, 'there was no time left for it') for late in some[n:]]
            break
        files, steps, was = _files(), len(desk.steps) if desk else 0, dict(vars(one))
        try:
            with _ended_after(left if left is None or n == len(some) - 1 else left * SHARE):
                results = _results(one, work(one))
        except link.Ended:
            if desk.said.pop('finished', None) is not None:
                raise WrongCall('cg.finish stands behind cg.each and not in its work, or only the first photo would be handed over.') from None
            raise
        except (Exception, OutOfTime, SystemExit) as error:
            vars(one).update(was)
            held = sorted(_saved_since(files) | _saved.pop(one.name, set()))
            _hold_back(held)
            if desk:
                del desk.steps[steps:]
            turns.stop(one.name, error)
            line = _place_in(error)[1]
            print(f'cg.each: {one.name} is left out{f", line {line}" if line else ""}: {type(error).__name__}: {" ".join(str(error).split())[:300] or turns.left[-1].why}{f". Not handed over, for it wrote them last: {', '.join(held)}." if held else ""}')
        else:
            turns.finish()
            made += results
            _saved[one.name] = _saved.get(one.name, set()) | _saved_since(files)
    turns.end()
    for one in made:
        if isinstance(one, Photo) and len(one._among) == 1:
            one._among = [other for other in made if isinstance(other, Photo)]
    if turns.left and turns.left[-1].why == 'there was no time left for it':
        print(f'cg.each: no time was left for {", ".join(one.name for one in turns.left if one.why == turns.left[-1].why)}. Make two stages of the folder, or do less for each photo.')
    made.left = [*getattr(photos, 'left', ()), *some.left, *turns.left]
    keep_account('each', made, [])
    return made
