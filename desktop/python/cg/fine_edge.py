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
    is_same: bool = False
    """The network that looks at the whole thing sees the same one, so where it ends is no question any more."""
    still: tuple = ()
    """What was said of the line of the mask's rim and holds for this one, too."""


_drawn = deque(maxlen=64)
"""The prints of the newest masks that came from here, with `is_same` and `still` of each: a program gives one back for the same photo in another light, and its edge is not drawn twice."""
_settled = deque(maxlen=64)
"""And of those whose openings were settled: one that found no room here comes back without that word."""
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


def finer(img, mask, is_own=False, is_settled=False, waits=False, said=''):
    """`mask`: as large as `img`, and not empty. `is_own`: a program drew it, and where its line runs along no edge it was meant so. `is_settled`: two cut-out models, or one
    and the light in its openings, had their say on where the thing is open. `waits`: in a set all edges are to be of one hand, so each photo waits some time for room.
    `said`: what speaks against the mask."""
    if _left_out:
        return Edge(mask, is_unseen=True)
    its = _print(mask)
    if is_settled:
        _settled.append(its)
    for one, *how in _drawn:
        if one == its:
            return Edge(mask, True, is_same=how[0], still=how[1])
    try:
        value, blocks = asked_in_rounds('edge', {'own': is_own, 'said': said, 'settled': its in _settled, 'waits': waits}, [np.ascontiguousarray(img), packed(mask, mask.shape)])
    except RuntimeError:
        # Why stands in the record of the desk.
        return Edge(mask)
    if not blocks:
        return Edge(mask, False, value['why'], value['isPassing'])
    made = np.frombuffer(blocks[0], np.uint8).reshape(mask.shape) / np.float32(255)
    still = tuple(value['still'])
    _drawn.append((_print(made), value['isSame'], still))
    return Edge(made, True, is_same=value['isSame'], still=still)
