"""What the tools made out of what, where the things stayed in their places. It is found again by the very pixels, for what a program does with a picture, as np.asarray, takes all else from it."""
import hashlib
from collections import deque

import numpy as np

MOST, MOST_BYTES = 24, 400_000_000
"""So many changes are remembered, the newest, and so much may the pictures from before take that they hold, each counted once. The very last is always kept."""
_known = deque(maxlen=MOST)


def remember(out, of, gone=None):
    """`gone`: a mask of what was taken out of it."""
    _known.append((_key(out), of, gone))
    while len(_known) > 1 and sum({id(was): was.nbytes for _, was, _ in _known}.values()) > MOST_BYTES:
        _known.popleft()


def before(picture):
    """What this picture was before its last change, and before that, each with what the change took away."""
    for _ in range(len(_known)):
        key = _key(picture)
        found = next(((of, gone) for out, of, gone in reversed(_known) if out == key), None)
        if found is None:
            return
        yield found
        picture = found[0]


def _key(picture):
    return picture.shape, hashlib.blake2b(np.ascontiguousarray(picture), digest_size=16).digest()
