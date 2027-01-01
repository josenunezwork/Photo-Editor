"""What the tools made out of what where things stayed in their places, and what was cut out of which pixels. Both are found again by the very pixels,
for what a program does with a picture, as np.asarray, takes all else from it."""
import hashlib
from collections import deque
from dataclasses import dataclass

import numpy as np

MOST, MOST_BYTES = 64, 400_000_000
"""So many changes are remembered, the newest, and as many cut-outs; and so much may the pictures take that either holds. The very last is always kept."""


@dataclass
class _Note:
    key: tuple
    of: object
    gone: object = None
    from_file: bool = False
    is_untouched: bool = False
    earlier: frozenset = frozenset()

    @property
    def held(self):
        return self.of if isinstance(self.of, np.ndarray) else self.of[0]


_changes, _cuts, _files = deque(maxlen=MOST), deque(maxlen=MOST), deque(maxlen=256)


def remember(out, of, gone=None):
    """`gone`: a mask of what was taken out of it."""
    if not np.array_equal(out, of):
        _add(_changes, _Note(_key(out), of, gone))


def remember_file(picture):
    """A photo as it came out of its file, before anybody changed it."""
    _files.append(_key(picture))


def is_from_file(picture):
    return _key(picture) in _files


def remember_cut(cut, its, photo):
    """`its`: the pixels of its photo and how much of them it holds, in its own place, nobody else's to paint on."""
    earlier = [was for was, _ in before(photo)]
    _add(_cuts, _Note(_key(cut), its, from_file=any(_is_file_turned(one) for one in (photo, *earlier)), is_untouched=is_from_file(photo), earlier=frozenset(_key(was) for was in earlier)))


def forget_last_cut():
    _cuts.pop()


def before(picture):
    """What this picture was before its last change, and before that, each with what the change took away."""
    note, seen = _found(_changes, picture), set()
    while note and note.key not in seen:
        seen.add(note.key)
        yield note.of, note.gone
        key = _key(note.of)
        note = next((one for one in reversed(_changes) if one.key == key), None)


def cut_from(cut):
    """The pixels of the photo that this cut-out was cut from, how much of them it holds, their place and the size of the photo; None where it was changed since."""
    note = _found(_cuts, cut)
    return note and note.of


def is_cut_from_file(cut):
    """Also where the photo was mirrored or turned before, or changed by the tools."""
    note = _found(_cuts, cut)
    return bool(note and note.from_file)


def is_from_before_cut(picture, cut):
    """Whether the photo looked so before the tools changed it and this was cut out of it."""
    note = _found(_cuts, cut)
    return bool(note and _key(picture) in note.earlier)


def cuts():
    """All that `cut_from` may give, and whether that photo was as it came out of its file, with nothing done to it before the cut."""
    return [(note.of, note.is_untouched) for note in reversed(_cuts)]


def _is_file_turned(picture):
    """Also mirrored or turned."""
    return bool(_files) and any(_key(np.rot90(picture, turns)[:, ::way]) in _files for way in (1, -1) for turns in range(4))


def _add(notes, note):
    notes.append(note)
    while len(notes) > 1 and sum({id(one.held): one.held.nbytes for one in notes}.values()) > MOST_BYTES:
        notes.popleft()


def _found(notes, picture):
    key = _key(picture) if notes else None
    return next((one for one in reversed(notes) if one.key == key), None)


def _key(picture):
    return picture.shape, hashlib.blake2b(np.ascontiguousarray(picture), digest_size=16).digest()
