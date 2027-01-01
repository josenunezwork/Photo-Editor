"""What the tools made out of what where things stayed in their places, and what was cut out of which pixels. Both are found again by the pixels, also of a smaller copy,
for what a program does with a picture, as np.asarray, takes all else from it."""
import hashlib
from collections import deque
from dataclasses import dataclass

import cv2
import numpy as np

MOST, MOST_BYTES = 64, 400_000_000
"""So many changes are remembered, the newest, and as many cut-outs; and so much may the pictures take that either holds. The very last is always kept."""
SMALL, AS_SMALL = 16, 4
"""A copy in another size is the same in so many fields across and down, but for so many steps of 255."""


@dataclass
class _Note:
    key: tuple
    small: np.ndarray
    of: object
    gone: object = None
    from_file: bool = False

    @property
    def held(self):
        return self.of if isinstance(self.of, np.ndarray) else self.of[0]


_changes, _cuts, _files = deque(maxlen=MOST), deque(maxlen=MOST), deque(maxlen=256)


def remember(out, of, gone=None):
    """`gone`: a mask of what was taken out of it."""
    if not np.array_equal(out, of):
        _add(_changes, _Note(_key(out), _small(out), of, gone))


def remember_file(picture):
    """A photo as it came out of its file, before anybody changed it."""
    _files.append((_key(picture), _small(picture)))


def is_from_file(picture):
    return _is_among_files(picture)[0]


def remember_cut(cut, its, photo):
    """`its`: the pixels of its photo and how much of them it holds, in its own place, nobody else's to paint on."""
    _add(_cuts, _Note(_key(cut), _small(cut), its, from_file=any(any(_is_among_files(one)) for one in (photo, *(was for was, _ in before(photo))))))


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
    """Also where the photo was made smaller, mirrored or turned before, or changed by the tools."""
    note = _found(_cuts, cut)
    return bool(note and note.from_file)


def cuts():
    return [note.of for note in reversed(_cuts)]


def _is_among_files(picture):
    """Whether it is one, and whether it is one in another size, mirrored or turned."""
    key, small = _key(picture), _small(picture) if _files else None
    if any(key == one for one, _ in _files):
        return True, False
    ways = [(turns, way) for turns in range(4) for way in (1, -1)]
    return False, any(np.abs(np.rot90(its, turns)[:, ::way] - small).max() <= AS_SMALL for one, its in _files for turns, way in ways if turns or way < 0 or one[0] != key[0])


def _add(notes, note):
    notes.append(note)
    while len(notes) > 1 and sum({id(one.held): one.held.nbytes for one in notes}.values()) > MOST_BYTES:
        notes.popleft()


def _found(notes, picture):
    if not notes:
        return None
    key = _key(picture)
    exact = next((one for one in reversed(notes) if one.key == key), None)
    if exact:
        return exact
    small = _small(picture)
    return next((one for one in reversed(notes) if one.key[0] != key[0] and np.abs(one.small - small).max() <= AS_SMALL), None)


def _key(picture):
    return picture.shape, hashlib.blake2b(np.ascontiguousarray(picture), digest_size=16).digest()


def _small(picture):
    return cv2.resize(np.ascontiguousarray(picture), (SMALL, SMALL), interpolation=cv2.INTER_AREA).astype(np.int16)
