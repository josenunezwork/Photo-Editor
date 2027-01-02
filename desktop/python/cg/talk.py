"""What a cell says to whoever leads and to the person."""
import os
import re
from collections import deque
from concurrent.futures import ThreadPoolExecutor

import numpy as np
from PIL import Image

from . import link, selfcheck
from .layered import Layered
from .pictures import ENDINGS, PHOTOS, names_here, open, picture, save
from .sets import Photo, edge_notes, files_of, given_so_far, hidden, left_now, listed, mark_of, marks_now, once_each, standing
from .told import WrongCall, told

MOST_COMPARED, AT_ONCE, ROOM, LETTERS = 60, 8, 2400, (180, 90, 45, 0)
"""So many results are held in memory against the steps of the program, and so many are saved side by side: a large set has no room in memory. And the letters that one list of the note has room for, and those that a reason has, the most first."""

UNCHECKED = 'The program stopped before its end. This is what it had finished until then, and nobody has checked it: what was still to be done to it is missing.'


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


def _short(why, most):
    """Without the middle where it is long: it begins with what is wrong and ends with why."""
    why = why.rstrip('.')
    return why if len(why) <= most else f'{why[:most // 2].rstrip()} … {why[-most // 2:].lstrip()}'


def _all_named(head, whys, form):
    """A sentence that names every one of them: where there is no room for the reasons they get shorter, and then only the names are left."""
    for most in LETTERS:
        said = '; '.join(form.format(name, _short(why, most)) for name, why in whys.items()) if most else ', '.join(whys)
        if len(said) <= ROOM or not most:
            return f'{head}: {said}.'


def _left_said(handed, note=''):
    """What the sets of this program did without, and why, if the note does not say so by itself."""
    left = {name: one.why for name, one in left_now().items() if name not in handed and not (name in note and one.why in note)}
    return _all_named('Left out', left, '{}: {}') if left else ''


def _before_said(some, back):
    """Of what goes out as it was before a step that stopped at it: that was no part of the wish."""
    left = left_now()
    old = {one.label: left[one.label].why for one in some if isinstance(one, Photo) and one.label in left and left[one.label].path == one._path}
    old |= {name: left[name].why if name in left else 'it was not finished' for name in back}
    return _all_named('The last step stopped at these, and they are the ones before it' if len(old) > 1 else 'The last step stopped at this one, and it is the one before it', old, '{} ({})') if old else ''


def _look_said(some, handed, note):
    """What is to be looked at in all that goes out. Of a picture that nobody can lay to a photo, such as a sheet, every mark is told."""
    # Of a variant the account has what is not in the note already.
    own = {getattr(one, 'label', None) or one.name: one.doubt for one in some if isinstance(one, (Photo, Layered)) and one.doubt}
    marks = {**own, **{name: once_each(own.get(name), why) for name, why in marks_now().items() if name in handed or None in handed and name not in left_now()}}
    marks = {name: why for name, why in marks.items() if not (name in note and why in note)}
    return _all_named('Look at', marks, '{} ({})') if marks else ''


def _named_in(one):
    """The photos that lie in a result, or None where nobody knows."""
    if isinstance(one, str):
        return [one, files_of().get(one)]
    if getattr(one, '_of', None) is not None:
        return one._of
    name = getattr(one, 'name', None)
    return [getattr(one, 'label', None) or name, files_of().get(name)] if isinstance(name, str) else [None]


def _brought_back(some):
    """Of files that were kept back for a later step stopped at their photo: those that step had not touched, for the program still hands them over, and without those that were half done."""
    out, back = [], []
    for one in some:
        label, aside = hidden.get(one, (None, None)) if isinstance(one, str) and not os.path.exists(one) else (None, None)
        if aside and os.path.isfile(aside):
            os.replace(aside, one)
            back.append(label)
        if label is None or aside:
            out.append(one)
    return out, back


@told
def finish(result, note='', doubt=()):
    """cg.finish(result, note, doubt) ends the work. result is a picture, the name of a saved file, or a list of them, or what cg.same, cg.variants or cg.layered gave, as it is: hand over what was asked and nothing else, and no overview sheet.
    Any layered file that was saved, and any file that the note names, goes along. The note tells the person in one short sentence what was done. doubt: what is not as they wished or what they should look at, a sentence or a list of them; leave it out where there is none.

    Photos of a set go out under their own names, and the note says by itself what was left out and why."""
    desk = link.here()
    some = list(result) if isinstance(result, (list, tuple)) else [result]
    if not some:
        raise WrongCall(f'there is no result in the list. {_left_said(())}'.strip())
    note, some, back = _text(note, 'the note') if note else '', *_brought_back(some)
    files_given = [one for one in some if isinstance(one, str)]
    often = {one: files_given.count(one) for one in files_given if files_given.count(one) > 1}
    some = [one for n, one in enumerate(some) if not (isinstance(one, str) and any(one is other or isinstance(other, str) and one == other for other in some[:n]))] if often else some
    if not some:
        raise WrongCall(f'nothing of the list was finished. {_left_said(())}'.strip())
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
    twice = [*(f'{name} stands {many} times in the result and is one file.' for name, many in often.items()), *(f'{len(own) + 1} results are called {name}, so {"the second is" if len(own) == 1 else "the others are"} {", ".join(own)}.' for name, own in twins.items())]
    # What a wrong price on every card looks like, or a file without a picture, nobody sees by himself.
    told = dict.fromkeys(one for one in (*(one for step in standing() for one in step.says), *edge_notes(some)) if one not in note)
    handed = {name for one in some for name in _named_in(one)} | set(back)
    note = ' '.join(filter(None, [note, *twice, *told, _look_said(some, handed, note), _before_said(some, back), _left_said({*files, *handed}, note)]))
    is_held = any(isinstance(step, selfcheck.Step) for _, step in desk.steps)
    # Whatever was given there: the work is done, and is not to stop over a remark.
    doubts = [' '.join(str(one).split()) for one in ([doubt] if isinstance(doubt, str) else doubt if isinstance(doubt, (list, tuple)) else ())]
    desk.said['finished'], desk.said['steps_end'] = {'files': files, 'note': note, 'doubts': [one for one in doubts if one]}, selfcheck.end(results[:MOST_COMPARED] if is_held else [], open)
    raise link.Ended


def so_far():
    """For a program that stopped before cg.finish: {files, note} of what its sets had finished until then, or None. A file that several photos or a later step wrote may be half done: it stays, and the note names it."""
    desk, (gave, files) = link.here(), given_so_far()

    def is_whole(path):
        at = path if os.path.isfile(path) else hidden.get(path, (None, None))[1]
        return bool(at) and os.path.isfile(at) and files.get(path) == mark_of(at)
    some = [one for one in gave if not isinstance(one, str) or is_whole(one)]
    if not some:
        return None
    # A picture of theirs is saved anew here, whatever lay there.
    names = {one if isinstance(one, str) else one.name for one in some}
    stays = sorted(one for one in files if one not in names and os.path.isfile(one) and not is_whole(one))
    try:
        finish(some, ' '.join(filter(None, [UNCHECKED, stays and f'Not among them, for several photos or a later step wrote it: {listed(stays)}.'])))
    except link.Ended:
        said = desk.said.pop('finished')
    desk.said.pop('steps_end', None)
    beside = sorted(one for one in files if is_whole(one) and os.path.isfile(one))
    # cg.finish takes along what its note names, and every layered file: one of a later step may be half done.
    own = [one for one in said['files'] if one in names or one in beside or not (one in stays or one.lower().endswith(('.psd', '.psb')))]
    return {**said, 'files': own + [one for one in beside if one not in own]}
