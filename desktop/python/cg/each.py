"""The same work for every photo of a folder, each by itself: one that stops is left out with the reason, and costs the others nothing."""
import os
import re
import signal
import threading
import time
import traceback
from collections import Counter, deque
from contextlib import contextmanager

import numpy as np
from PIL import Image

from . import link, selfcheck
from .pictures import picture
from .seeing import NothingFound
from .sets import Named, Photo, Several, carry_edge_notes, edge_notes, hidden, keep_account, laid_down, listed, mark_of, marks_now, once_each, remember_notes, set_hand, set_of, tell_edge_notes
from .told import WrongCall, told

ALIKE, ALIKE_BY_CHECK = 3, 8
"""So many photos that all stop in the same line, with none finished: that may be the program and not the photos. Folders are sorted by name, so photos of one kind stand together: the last one and one from the middle are tried before it ends.
A check of the program, or a thing that is not found, tells of the photo first, so there it takes more of them."""
OF_PROGRAM, OF_PHOTO = (NameError, ImportError, SyntaxError), (AssertionError, NothingFound)
"""Errors for which no photo is at fault, and those that tell of the photo."""
NO_TIME = 'there was no time left for it'
KEPT_BACK, SHARE = 0.15, 0.5
"""This much of the time of a cell stays for handing over what is finished. And so much of what is left one photo may take while others wait."""


OF_ONE_PHOTO = ('.png', '.jpg', '.jpeg', '.webp', '.avif', '.heic', '.tif', '.tiff', '.gif', '.bmp', '.svg', '.psd', '.psb')
"""A picture or a layered file is of one photo. A list, a text or settings may be written by all of them."""
TEXTS, MOST_TEXT = ('.csv', '.tsv', '.txt', '.json', '.md'), 4_000_000
"""Texts that go to the person. And so many bytes of one are read after each photo."""
SCRATCH = re.compile(r'^[._~]|(?:^|[^a-z])(?:tmp|temp|scratch|debug)(?:[^a-z]|$)|^views?[^a-z]*\.[a-z]+$', re.I)
"""Its name says that it is not for the person, as savedFiles.ts has it."""


def _is_scratch(path):
    return any(SCRATCH.search(part) for part in path.split(os.sep))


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
    """Whose turn it is, and what became of each photo so far. A photo that stops is named and left; a fault of the program itself ends at once, as if there were only one photo."""

    def __init__(self, many):
        self.left, self._stops, self._is_any_finished = [], [], False
        self.todo, self._to_try = deque(range(many)), None

    def __iter__(self):
        while self.todo:
            yield self.todo.popleft()

    def finish(self):
        self._is_any_finished = True

    def stop(self, name, error, path=''):
        self.left.append(Named(name, in_words(error), path))
        self._stops.append(error)
        if self._is_any_finished:
            return
        if isinstance(error, OF_PROGRAM):
            self._raise()
        places = {(type(one), *_place_in(one)[:2]) for one in self._stops}
        if len(places) > 1 or len(self._stops) < (ALIKE_BY_CHECK if isinstance(error, OF_PHOTO) else ALIKE):
            return
        if self._to_try is None:
            others = list(dict.fromkeys([self.todo[-1], self.todo[len(self.todo) // 2]])) if self.todo else []
            self.todo, self._to_try = deque([*others, *(n for n in self.todo if n not in others)]), len(others)
        else:
            self._to_try -= 1
        if self._to_try <= 0:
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
"""What the work on each photo saved so far, by the label of the photo: of one that stops at a later step all of it stays here."""


def _files():
    """All that the program saved and the person may get, also in folders of its own."""
    found = {}
    for folder, inside, names in os.walk('.'):
        inside[:] = [one for one in inside if not one.startswith('.')]
        for name in names:
            path = os.path.normpath(os.path.join(folder, name))
            if not name.startswith('.'):
                found[path] = mark_of(path)
    return found


def _saved_since(before):
    return {path for path, mark in _files().items() if before.get(path) != mark}


def _is_of_one(path):
    return path.lower().endswith(OF_ONE_PHOTO)


def _hold_back(paths, label, of_before=()):
    """What a stopped photo had saved is not finished, and a name that begins with a point goes to nobody. What a step `of_before` had finished comes back where the program still hands it over."""
    held, of_others = [], set().union(*(saved for other, saved in _saved.items() if other != label))
    for path in paths:
        if os.path.isfile(path) and (_is_of_one(path) or path not in of_others):
            held.append(path)
            os.replace(path, aside := os.path.join(os.path.dirname(path), f'.unfinished-{os.path.basename(path)}'))
            hidden[path] = label, aside if path in of_before else None
    return held


def _written_over(since, gave):
    """{the photo whose result was written over: the file}. For the Mac two names that differ only in capitals are one file."""
    return {gave[path.casefold()]: path for path in sorted(since) if _is_of_one(path) and path.casefold() in gave}


class Texts:
    """What the photos wrote into texts that they share, by the name of the photo. Where the file was written anew after that it is gone, and no error says so."""

    def __init__(self):
        self._rows, self.notes = {}, []

    @staticmethod
    def _has(path, name):
        with open(path, encoding='utf-8', errors='replace') as file:
            return re.search(rf'(?<!\w){re.escape(os.path.splitext(name)[0])}(?!\w)', file.read()) is not None

    def seen(self, since, name):
        for path in since:
            if path.lower().endswith(TEXTS) and not _is_scratch(path) and os.path.getsize(path) <= MOST_TEXT and self._has(path, name):
                self._rows.setdefault(path, []).append(name)

    def __iter__(self):
        """Asked at the end: the program may have put it right since."""
        for path, names in self._rows.items():
            gone = [name for name in names if not self._has(path, name)] if os.path.isfile(path) else []
            if gone:
                yield f'{path} no longer has what was written there for {listed(gone)}: the file was written anew after that.'
        yield from self.notes


def _results(one, made, since):
    """What the work gave, as it is handed over: pictures under the name of their photo, and files by their own, if this photo wrote them in this step."""
    some = list(made) if isinstance(made, (list, tuple)) else [made]
    out, stem, ending = [], *os.path.splitext(one.name)
    for n, result in enumerate(some, 1):
        name = one.name if len(some) == 1 else f'{stem}-{n}{ending}'
        seen = getattr(result, 'img', result)
        if isinstance(result, str) and os.path.basename(result) == result and os.path.isfile(result):
            if result.casefold() not in {path.casefold() for path in since}:
                raise WrongCall(f'the work gave {result!r}, and that file was there before: nothing was saved for this photo in this step')
            out.append(result)
        elif isinstance(result, Photo) and result.name == name:
            if result is not one:
                carry_edge_notes(result, [one])
            out.append(result)
        elif isinstance(seen, (np.ndarray, Image.Image)):
            out.append(carry_edge_notes(Photo(name, laid_down(picture(seen, 'what the work gives')), nth=one._nth), [one, result]))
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
    Each photo saves under a name of its own, as f"card-{one.name}". What a stopped photo had saved already goes to nobody. Where the same line stops at the first three, at the last and at one from the middle,
    it is a fault of the program and ends. What is to be looked at in a photo stays said in .doubt."""
    if not callable(work):
        raise WrongCall(f'work must be a function of one photo, as def work(one): return one.cut, not {work!r}.')
    some, desk = set_of(photos), link.desk
    set_hand(some)
    turns, texts, done, gave, clashes, wrote, writers = Turns(len(some)), Texts(), {}, {}, {}, {}, Counter()
    for n in turns:
        one, left = some[n], _seconds_left()
        if left is not None and left <= 0:
            turns.left += [Named(some[late].label, NO_TIME, some[late]._path) for late in sorted([n, *turns.todo])]
            break
        files, steps, was = _files(), len(desk.steps) if desk else 0, dict(vars(one))
        selfcheck.heard.clear()
        try:
            with _ended_after(left if left is None or not turns.todo else left * SHARE):
                given = work(one)
            since = _saved_since(files)
            results = _results(one, given, since | {path for path in gave if not _is_of_one(path)})
        except link.Ended:
            if desk.said.pop('finished', None) is not None:
                raise WrongCall('cg.finish stands behind cg.each and not in its work, or only the first photo would be handed over.') from None
            raise
        except (Exception, OutOfTime, SystemExit) as error:
            vars(one).update(was)
            since, before = _saved_since(files), _saved.pop(one.label, set())
            over = _written_over(since, gave)
            held = sorted(_hold_back(sorted(since), one.label) + _hold_back(sorted(before - since), one.label, before))
            if desk:
                del desk.steps[steps:]
            turns.stop(one.label, error, one._path)
            line = _place_in(error)[1]
            print(f'cg.each: {one.label} is left out{f", line {line}" if line else ""}: {type(error).__name__}: {" ".join(str(error).split())[:300] or turns.left[-1].why}{f". Not handed over, for it wrote them last: {', '.join(held)}." if held else ""}')
        else:
            turns.finish()
            over = _written_over(since, gave)
            done[n] = results, once_each(one.doubt, marks_now().get(one.label), *(why for tool, why in selfcheck.heard if tool == 'cutout'))
            gave.update({result.casefold(): n for result in results if isinstance(result, str)})
            _saved[one.label] = _saved.get(one.label, set()) | since
            wrote[n] = since
            texts.seen(since, one.name)
        writers.update(since)
        for lost, path in over.items():
            if done.pop(lost, None):
                turns.left.append(Named(some[lost].label, f'{one.label} was saved under the same name, {path}, and took its place', some[lost]._path))
                _hold_back(sorted(_saved.pop(some[lost].label, set()) - since), some[lost].label)
                clashes.setdefault(path, [some[lost].label]).append(one.label)
    turns.end()
    made, looks, of, names = Several(), {}, {}, []
    for n in sorted(done):
        results, doubt = done[n]
        names.append(some[n].label)
        for result in results:
            if isinstance(result, Photo):
                result.doubt = once_each(result.doubt, doubt)
                of[result.label] = some[n].label
            elif result in of and not _is_of_one(result):
                continue
            else:
                of[result] = some[n].label
            made.append(result)
        if doubt:
            looks[some[n].label] = doubt
    for one in made:
        if isinstance(one, Photo) and len(one._among) == 1:
            one._among = [other for other in made if isinstance(other, Photo)]
    late = [one.name for one in turns.left if one.why == NO_TIME]
    if late:
        print(f'cg.each: no time was left for {", ".join(late)}. Make two stages of the folder, or do less for each photo.')
    place = {one.label: n for n, one in enumerate(some)}
    made.left = [*getattr(photos, 'left', ()), *some.left, *sorted(turns.left, key=lambda one: place[one.name])]
    faults = [f'{path} was saved for {", ".join(dict.fromkeys(names))}, one after the other, so only the last is there. Put the name of the photo into the name of its file, as f"card-{{one.name}}"' for path, names in clashes.items()]
    for one in faults:
        print(f'cg.each: {one}.')
    account = Several(names)
    account.left = made.left
    for said in texts:
        print(f'cg.each: {said} For all of them open it with "a", or write it once behind cg.each.')
    there, given = _files(), {one for one in made if isinstance(one, str)}
    own = {path for n in done for path in wrote[n] if path in there and (path in given or not _is_scratch(path))}
    notes, told = tell_edge_notes('cg.each', [*(some[n] for n in sorted(done)), *(one for one in made if isinstance(one, Photo))])
    for n in sorted(done):
        results, _ = done[n]
        own_notes = edge_notes([some[n], *(one for one in results if isinstance(one, Photo))])
        for result in results:
            if isinstance(result, Photo):
                result._edge_told.update(told)
                remember_notes(result._path, result._edge_notes, result._edge_told)
            elif isinstance(result, str) and own_notes:
                remember_notes(result, own_notes, told)
    texts.notes = notes
    keep_account('each', account, [f'look at {name}: {why}' for name, why in looks.items()], texts, faults=faults, marks=looks, of=of, gave=made,
                 files={path: there[path] if _is_of_one(path) or writers[path] == 1 else None for path in own})
    return made
