"""The color that a thing has by itself: that of its largest part in all its light and shade, so that a print or a strap on it does not count."""
import math

import numpy as np

SAMPLES = 24_000
LIGHTS, COLORS, BRIDGED = 0.04, 0.02, 0.2
TINTED, SAME_TINT, SAME_GRAY, SAME_LIGHT, BLUER = 0.08, 0.35, 0.05, 0.25, 0.12


def _is_same(one, other):
    (l, a, b), (m, c, d) = (one["sum"] / one["count"]).tolist(), (other["sum"] / other["count"]).tolist()
    p, q = max(l, LIGHTS), max(m, LIGHTS)
    tint, tint2, off = math.hypot(a, b) / p, math.hypot(c, d) / q, math.hypot(a / p - c / q, b / p - d / q)
    if tint < TINTED and tint2 < TINTED:
        if abs(l - m) >= SAME_LIGHT:
            return False
        if off < SAME_GRAY:
            return True
        if abs(l - m) <= LIGHTS * 2:
            return False
        blue = (d / m if m else 0) - (b / l if l else 0) if l < m else (b / l if l else 0) - (d / m if m else 0)
        return 0 < blue < BLUER and abs(a / p - c / q) < SAME_GRAY / 2
    return tint >= TINTED and tint2 >= TINTED and off < max(tint, tint2) * SAME_TINT


def main_tone(labs):
    """The mean of the largest heap of like colors among these."""
    labs = labs[::max(1, len(labs) // SAMPLES)]
    at = np.floor(labs / (LIGHTS, COLORS, COLORS)).astype(np.int64) + (0, 50, 50)
    keys = at[:, 0] * 10_000 + at[:, 1] * 100 + at[:, 2]
    _, first, which, counts = np.unique(keys, return_index=True, return_inverse=True, return_counts=True)
    sums = np.stack([np.bincount(which, weights=labs[:, c]) for c in range(3)], axis=1)
    heaps, goes_to, heap_of = [], [], {}

    def root(n):
        while goes_to[n] != n:
            n = goes_to[n]
        return n

    def join(n, into):
        goes_to[n] = into
        heaps[into]["count"] += heaps[n]["count"]
        heaps[into]["sum"] = heaps[into]["sum"] + heaps[n]["sum"]
    # From the fullest cell down, each joins the heap beside it; two heaps are one if the way between them is well filled.
    for n in np.lexsort((first, -counts)).tolist():
        l, a, b = at[first[n]].tolist()
        count = int(counts[n])
        beside = []
        for i in (-1, 0, 1):
            for j in (-1, 0, 1):
                for k in (-1, 0, 1):
                    heap = heap_of.get((l + i) * 10_000 + (a + j) * 100 + b + k)
                    if heap is not None and root(heap) not in beside:
                        beside.append(root(heap))
        key = l * 10_000 + a * 100 + b
        if not beside:
            heap_of[key] = len(heaps)
            goes_to.append(len(heaps))
            heaps.append({"count": count, "sum": sums[n], "peak": count})
            continue
        beside.sort(key=lambda one: -heaps[one]["peak"])
        into = beside[0]
        heap_of[key] = into
        heaps[into]["count"] += count
        heaps[into]["sum"] = heaps[into]["sum"] + sums[n]
        for other in beside[1:]:
            if count >= heaps[other]["peak"] * BRIDGED:
                join(other, into)
    # Sides of a box have no shade between them, and are one color all the same.
    roots = sorted((n for n in range(len(heaps)) if goes_to[n] == n), key=lambda n: -heaps[n]["count"])
    for n, one in enumerate(roots):
        into = next((other for other in roots[:n] if goes_to[other] == other and _is_same(heaps[other], heaps[one])), None)
        if into is not None:
            join(one, into)
    most = max((n for n in roots if goes_to[n] == n), key=lambda n: heaps[n]["count"])
    return heaps[most]["sum"] / heaps[most]["count"]
