"""What every check gives back."""
import re
from dataclasses import dataclass, field

PLAIN = 0.5


@dataclass(frozen=True)
class Fault:
    """One thing that is wrong. `box`: (x0, y0, x1, y1) in the picture's own pixels, None where it is all of it."""
    kind: str
    why: str
    box: tuple | None = None
    strong: float = 1.0
    sure: float = 1.0


@dataclass(frozen=True)
class Result:
    """`ok`, one sentence `why`, the numbers, and every fault; those with `sure` under 0.5 are guesses and do not count."""
    ok: bool
    why: str
    numbers: dict = field(default_factory=dict)
    faults: tuple = ()

    def __bool__(self):
        return self.ok


def result(faults, good, numbers=None):
    plain = [one for one in faults if one.sure >= PLAIN]
    why = " ".join(one.why for one in plain) if plain else good
    return Result(not plain, why, dict(numbers or {}), tuple(faults))


def at(box):
    return "" if box is None else f" at ({', '.join(str(int(v)) for v in box)})"


_AT = re.compile(r" at \((-?\d+), (-?\d+), (-?\d+), (-?\d+)\)")
"""What `at` writes, and nothing else writes a place."""


def moved(why, left, top):
    """That sentence about a part of a picture, so many pixels from its left and its top, with every place as it is in the whole."""
    return _AT.sub(lambda found: at(int(side) + by for side, by in zip(found.groups(), (left, top) * 2)), why)


def side_of(box, whole):
    """In words, seen from the middle of the whole: 'at the top left'."""
    u = ((box[0] + box[2]) / 2 - whole[0]) / max(1, whole[2] - whole[0])
    v = ((box[1] + box[3]) / 2 - whole[1]) / max(1, whole[3] - whole[1])
    words = [w for w in ("top" if v < 0.33 else "bottom" if v > 0.67 else "", "left" if u < 0.33 else "right" if u > 0.67 else "") if w]
    return f"at the {' '.join(words) or 'middle'}"


def percent(share):
    return f"{max(1, int(share * 100 + 0.5))} %"
