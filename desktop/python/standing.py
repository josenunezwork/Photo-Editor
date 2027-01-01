"""What stands on the plain ground of a result: photographed things, words and marks, and bands across all of it; and where each thing stands in its photo."""
from dataclasses import dataclass

import cv2
import numpy as np
from scipy import ndimage

LONG = 1600
"""The longer side at which all this is looked for. Boxes and ways are in the result's own pixels."""
FAR, NEAR_GROUND = 22, 9
"""So far from the ground's color is something else; and so near to a darker shade of it is a shadow."""
DARKEST, STEP = 0.3, 7
"""A shadow is no darker than this share of its ground, and goes over into it softly: from pixel to pixel by no more than this."""
LEAST, LEAST_BAND = 0.00002, 0.01
FLAT, FLAT_SHARE = 5, 0.45
"""Words and marks have a few colors all over: so near to one of the three that are most often, so many of the pixels."""
ALIKE, SAME_SHAPE, RASTER = 0.9, 0.04, 160
"""A thing is known again in its photo by its outline: the share that both cover, and by how much its width to its height may differ."""
MOST_HELD, LEAST_POINTS, AGREE, MUCH_LEFT = 8, 14, 0.3, 0.2
"""Where things overlap, a photo's own thing is found by so many points that agree, and this share of all that are like its own; what then is left of the heap counts from this share on."""


@dataclass
class Part:
    """`kind`: "thing" photographed, "mark" words, a logo or a plate, "band" one color from one edge to the other. `mask` is cut to its box and may be smaller than that."""
    kind: str
    box: tuple
    mask: np.ndarray
    pixels: int
    photo: str | None = None
    """The photo that shows it whole, and how its pixels (x, y, 1) go over into those of the result."""
    way: np.ndarray | None = None

    @property
    def size(self):
        return self.box[2] - self.box[0], self.box[3] - self.box[1]

    def is_in(self, box):
        """Whether any of it lies there: two boxes may overlap at a corner where nothing is."""
        rows, columns = self.mask.shape
        across, down = columns / self.size[0], rows / self.size[1]
        return bool(self.mask[int((box[1] - self.box[1]) * down):int(np.ceil((box[3] - self.box[1]) * down)), int((box[0] - self.box[0]) * across):int(np.ceil((box[2] - self.box[0]) * across))].any())


def touches(box, size):
    """Of the edges left, top, right, bottom those that a box reaches. `size`: height and width."""
    return box[0] <= 1, box[1] <= 1, box[2] >= size[1] - 1, box[3] >= size[0] - 1


def _bands(img, color):
    """Rows, or else columns, whose both ends have one and the same color that is not the ground's, as (which, from, to, color), across all of the picture."""
    out = []
    for axis in (0, 1):
        seen = img if axis == 0 else img.swapaxes(0, 1)
        deep = max(1, seen.shape[1] // 100)
        one, other = (np.median(part, axis=1) for part in (seen[:, :deep], seen[:, -deep:]))
        marks, many = ndimage.label((np.abs(one - color).max(1) > FAR) & (np.abs(one - other).max(1) <= FLAT * 2))
        for (run,) in ndimage.find_objects(marks) if many else ():
            own = np.median(one[run], axis=0)
            if run.stop - run.start < max(4, seen.shape[0] * LEAST_BAND) or np.abs(one[run] - own).max(1).mean() > FLAT:
                continue
            if (np.abs(seen[run].astype(np.int16) - own.astype(np.int16)).max(2) <= FAR).mean() > 0.3:
                out.append((axis, run.start, run.stop, own))
    return out


def off_ground(img, ground):
    """What is neither the ground nor a soft shadow on it; what is a shade of it, soft or hard; and how far each pixel is from it. `ground`: a color, or a picture of it."""
    ground = np.broadcast_to(np.rint(ground).astype(np.uint8), img.shape)
    by = cv2.absdiff(img, np.ascontiguousarray(ground)).max(2)
    gray, under = (cv2.cvtColor(np.ascontiguousarray(one[..., :3]), cv2.COLOR_RGB2GRAY) for one in (img, ground))
    share = gray.astype(np.float32) / np.maximum(under, 1)
    is_shade = (np.abs(img[..., :3] - ground[..., :3] * share[..., None]).max(2) < NEAR_GROUND) & (share > DARKEST) & (share <= 1) & (img[..., 3] == ground[..., 3])
    step = cv2.morphologyEx(gray, cv2.MORPH_GRADIENT, np.ones((3, 3), np.uint8))
    return (by > FAR) & ~(is_shade & (step <= STEP)), is_shade, by


def _is_flat(img, mask):
    colors = img[mask][:, :3]
    left = colors[::max(1, len(colors) // 20_000)].astype(np.int16)
    all_of_it, found = max(1, len(left)), 0
    for _ in range(3):
        if len(left):
            bins, many = np.unique(left // 4, axis=0, return_counts=True)
            is_near = np.abs(left - (bins[many.argmax()] * 4 + 2)).max(1) <= FLAT
            found, left = found + is_near.sum(), left[~is_near]
    return found >= FLAT_SHARE * all_of_it


def _small(img):
    height, width = img.shape[:2]
    by = min(1, LONG / max(height, width))
    return img if by == 1 else cv2.resize(img, (max(1, round(width * by)), max(1, round(height * by))), interpolation=cv2.INTER_AREA)


def _marks_in(flat):
    """Letters that stand beside each other are one mark."""
    room = max(3, min(flat.shape) // 50) | 1
    _, near = cv2.connectedComponents(cv2.dilate(flat, np.ones((room, room * 2 + 1), np.uint8)))
    near[flat == 0] = 0
    return [(spot, near[spot] == n) for n, spot in enumerate(ndimage.find_objects(near), 1) if spot is not None]


def _sorted_out(img, is_off):
    """(kind, place as two slices, mask in it) of all that hangs together in `is_off`."""
    filled = ndimage.binary_fill_holes(cv2.morphologyEx(is_off.astype(np.uint8), cv2.MORPH_CLOSE, np.ones((3, 3), np.uint8)))
    _, marks, stats, _ = cv2.connectedComponentsWithStats(filled.astype(np.uint8), connectivity=8)
    out, flat = [], np.zeros(is_off.shape, np.uint8)
    for n in np.argsort(-stats[1:, 4])[:400] + 1:
        x, y, wide, high, pixels = (int(v) for v in stats[n])
        if pixels < max(6, is_off.size * LEAST):
            break
        spot = np.s_[y:y + high, x:x + wide]
        mask = marks[spot] == n
        if _is_flat(img[spot], mask & is_off[spot]):
            flat[spot][mask] = 1
        else:
            out.append(('thing', spot, mask))
    return out + [('mark', *one) for one in _marks_in(flat)]


def _in_full(found, small, size):
    by = size[1] / small[1], size[0] / small[0]
    return [Part(kind, (round(x.start * by[0]), round(y.start * by[1]), round(x.stop * by[0]), round(y.stop * by[1])), mask, int(mask.sum() * by[0] * by[1])) for kind, (y, x), mask in found]


def marks_in(img, is_new):
    """Words and marks alone, of what `is_new` says was laid on a photo."""
    small = _small(img)
    is_on = cv2.resize(is_new.astype(np.uint8), small.shape[1::-1], interpolation=cv2.INTER_NEAREST) > 0
    return [one for one in _in_full(_sorted_out(small, is_on), small.shape, img.shape) if one.kind == 'mark']


def parts_of(img, color, photos, masks):
    """All that stands on the plain ground `color`, RGBA, the largest first. `masks`: by the name of a photo the mask of its one thing."""
    small, size = _small(img), img.shape[:2]
    bands = _bands(small, color)
    ground = np.empty_like(small)
    ground[:] = np.rint(color)
    for axis, start, stop, own in bands:
        ground[np.s_[start:stop] if axis == 0 else np.s_[:, start:stop]] = np.rint(own)
    is_off, _, _ = off_ground(small, ground)
    parts = _in_full(_sorted_out(small, is_off), small.shape, size)
    _find_by_outline(parts, size, masks)
    parts = _find_by_points(parts, small, size, is_off, photos, masks)
    for axis, start, stop, _ in bands:
        by = size[axis] / small.shape[axis]
        start, stop = round(start * by), round(stop * by)
        box = (0, start, size[1], stop) if axis == 0 else (start, 0, stop, size[0])
        parts.append(Part('band', box, np.ones((1, 1), bool), (box[2] - box[0]) * (box[3] - box[1])))
    return sorted(parts, key=lambda one: -one.pixels)


def _fit(part, size, whole, box):
    """How well a thing and the whole one of a photo cover each other, and the way from the photo to the result. Where the result's edge cuts it off, what is left is held to its place."""
    left, top, right, bottom = touches(part.box, size)
    (wide, high), (own_wide, own_high) = part.size, (box[2] - box[0], box[3] - box[1])
    if (left or right) and (top or bottom) or left and right or top and bottom:
        return 0, None
    by = high / own_high if left or right else wide / own_wide
    if not (left or right or top or bottom) and abs(high / own_high / by - 1) > SAME_SHAPE:
        return 0, None
    x = part.box[2] - own_wide * by if left else part.box[0]
    y = part.box[3] - own_high * by if top else part.box[1]
    if left and x > SAME_SHAPE * wide or right and x + own_wide * by < part.box[2] - SAME_SHAPE * wide or top and y > SAME_SHAPE * high or bottom and y + own_high * by < part.box[3] - SAME_SHAPE * high:
        return 0, None
    way, small = np.float64([[by, 0, x - box[0] * by], [0, by, y - box[1] * by]]), RASTER / max(wide, high)
    raster = max(1, round(wide * small)), max(1, round(high * small))
    seen = cv2.warpAffine(whole, (way - np.float64([[0, 0, part.box[0]], [0, 0, part.box[1]]])) * small, raster, flags=cv2.INTER_LINEAR) > 0.5
    own = cv2.resize(part.mask.astype(np.float32), raster, interpolation=cv2.INTER_AREA) > 0.5
    return float((own & seen).sum() / max(1, (own | seen).sum())), way


def _turned(wide):
    return np.float64([[-1, 0, wide - 1], [0, 1, 0], [0, 0, 1]])


def _find_by_outline(parts, size, masks):
    """Also of a thing that was sized, turned left to right, or cut off at one edge."""
    for part in [one for one in parts if one.kind == 'thing'][:MOST_HELD]:
        best = ALIKE
        for name, mask in masks.items():
            for is_turned in (False, True):
                whole = np.ascontiguousarray(mask[:, ::-1] if is_turned else mask)
                x, y, wide, high = cv2.boundingRect((whole > 0.5).astype(np.uint8))
                alike, way = _fit(part, size, whole, (x, y, x + wide, y + high)) if wide else (0, None)
                if alike > best + (0.01 if is_turned else 0):
                    best, part.photo, part.way = alike, name, way @ _turned(mask.shape[1]) if is_turned else way


def _points(img, mask=None):
    gray = cv2.cvtColor(img[..., :3], cv2.COLOR_RGB2GRAY)
    return cv2.SIFT_create(4000, contrastThreshold=0.01).detectAndCompute(gray, None if mask is None else (mask > 0.5).astype(np.uint8))


def _find_by_points(parts, small, size, is_off, photos, masks):
    """Things that overlap, or hang together with a shadow, are one heap: each photo that no outline fitted is looked for in there by its points, and a heap in which some were found is taken apart."""
    heaps = [one for one in parts if one.kind == 'thing' and one.photo is None and one.pixels > 0.005 * size[0] * size[1]]
    names = [name for name in masks if name not in {one.photo for one in parts}]
    if not heaps or not names:
        return parts
    by = size[1] / small.shape[1]
    here, has = _points(small, cv2.dilate(is_off.astype(np.uint8), np.ones((9, 9), np.uint8)))
    if has is None:
        return parts
    left, found = is_off.copy(), []
    for name in names:
        photo = _small(photos[name])
        own = photo.shape[1] / photos[name].shape[1]
        mask = cv2.resize(masks[name], photo.shape[1::-1], interpolation=cv2.INTER_AREA)
        best = None
        for is_turned in (False, True):
            there, says = _points(np.ascontiguousarray(photo[:, ::-1]) if is_turned else photo, mask[:, ::-1] if is_turned else mask)
            pairs = [one for one, other in (two for two in cv2.BFMatcher().knnMatch(says, has, 2) if len(two) == 2) if one.distance < 0.75 * other.distance] if says is not None else []
            if len(pairs) < LEAST_POINTS:
                continue
            way, agree = cv2.estimateAffinePartial2D(np.float32([there[one.queryIdx].pt for one in pairs]), np.float32([here[one.trainIdx].pt for one in pairs]), ransacReprojThreshold=4)
            if way is not None and agree.sum() >= max(LEAST_POINTS, AGREE * len(pairs)) and (best is None or agree.sum() > best[0]):
                best = int(agree.sum()), way @ _turned(photo.shape[1]) if is_turned else way
        if best is None:
            continue
        is_there = cv2.warpAffine(mask, best[1], small.shape[1::-1]) > 0.5
        if not is_there.any():
            continue
        way = best[1] @ np.diag([own, own, 1]) * by
        x, y, wide, high = cv2.boundingRect(is_there.astype(np.uint8))
        box = tuple(round(v * by) for v in (x, y, x + wide, y + high))
        found.append(Part('thing', box, is_there[y:y + high, x:x + wide], int(is_there.sum() * by * by), name, way))
        left &= cv2.dilate(is_there.astype(np.uint8), np.ones((7, 7), np.uint8)) == 0
    if not found:
        return parts

    def is_left(heap):
        x0, y0, x1, y1 = (round(v / by) for v in heap.box)
        return (left[y0:y1, x0:x1][:heap.mask.shape[0], :heap.mask.shape[1]] & heap.mask[:y1 - y0, :x1 - x0]).sum() > MUCH_LEFT * heap.mask.sum()
    return [one for one in parts if one not in heaps or is_left(one)] + found
