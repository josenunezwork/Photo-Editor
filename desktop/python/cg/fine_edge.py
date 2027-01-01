"""The last step of each cut-out: where the networks for it are on this Mac and have room, they draw its edge hair by hair. The mask says what the thing is, and what they may change of it
is ruled in finer_edge.py. Where they cannot, the edge is that of the mask, and a cut-out is a cut-out all the same."""
import contextlib
import hashlib
from collections import deque
from dataclasses import dataclass

import numpy as np

from .asked import packed
from .rounds import asked_in_rounds


@dataclass(frozen=True)
class Edge:
    mask: np.ndarray
    is_drawn: bool = False
    """By the networks."""
    why: str = ''
    """Why it is that of the mask."""
    is_passing: bool = False
    """The networks may find room in a minute."""
    is_unseen: bool = False
    """Nobody will look at it, so nothing that is said of it counts."""


_drawn = deque(maxlen=64)
"""The prints of the newest masks that came from here: a program gives one back for the same photo in another light, and its edge is not drawn twice."""
_left_out = []


def _print(mask):
    return mask.shape, hashlib.blake2b(np.rint(mask * 255).astype(np.uint8)).digest()


@contextlib.contextmanager
def without():
    """For a look at what stands where, in which nobody sees an edge: it would cost some seconds a photo."""
    _left_out.append(True)
    try:
        yield
    finally:
        _left_out.pop()


def finer(img, mask, is_own=False, waits=False):
    """`mask`: as large as `img`, and not empty. `is_own`: a program drew it, and where its line runs along no edge it was meant so. `waits`: in a set all edges are to be of one hand, so each photo
    waits some time for room."""
    if _left_out:
        return Edge(mask, is_unseen=True)
    if _print(mask) in _drawn:
        return Edge(mask, True)
    try:
        value, blocks = asked_in_rounds('edge', {'own': is_own, 'waits': waits}, [np.ascontiguousarray(img), packed(mask, mask.shape)])
    except RuntimeError:
        # Why stands in the record of the desk.
        return Edge(mask)
    if not blocks:
        return Edge(mask, False, value['why'], value['isPassing'])
    made = np.frombuffer(blocks[0], np.uint8).reshape(mask.shape) / np.float32(255)
    _drawn.append(_print(made))
    return Edge(made, True)
