"""What one look at two results of the same wish is shown: both whole, what code counts of each, and the places where they differ most, enlarged.
It runs, as glance.py does, in a process of its own. Each function prints one line of JSON and shows views in the order that the line names them."""
import functools
import io
import json
import os

import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageFont

import cg
from cg import fine_edge, link
from found_again import Photo, found_in
from layered_outline import has_picture

LAYERED, FLAT = ('.psd', '.psb'), ('.png', '.jpg', '.jpeg', '.webp', '.tif', '.tiff')
MOST_GIVEN, MOST_WHOLE, MOST_LAYERED, MOST_LAYERS, MOST_THINGS, MOST_PLACES, LEAST_PLACES = 6, 4, 2, 12, 8, 6, 3
SMALL, ONE, ONE_OF_MORE, PANE, CELL = 640, 1500, 1000, 460, 370
# Of a difference between two pictures: under it nothing counts, over it more does not count more.
FLOOR, CAP, NEW = 3, 9, 16
ALIKE = np.array([[1, 0, 0], [0, 1, 0]], float)


def _show(page, most=None):
    page = Image.fromarray(page) if isinstance(page, np.ndarray) else page
    by = min(1, most / max(page.size)) if most else 1
    if by < 1:
        page = page.resize((round(page.width * by), round(page.height * by)), Image.Resampling.LANCZOS)
    out = io.BytesIO()
    page.save(out, 'JPEG', quality=90, subsampling=0)
    link.here().view(out.getbuffer(), {'width': page.width, 'height': page.height, 'at': [0, 0, page.width, page.height], 'scale': 1.0})


def _plain(name):
    """Somebody's own name for a layer or a file, on one line and short: a model reads it among facts, and it may hold anything."""
    return ' '.join(name.replace('"', "'").split())[:40]


@functools.lru_cache(None)
def _seen(name):
    """A picture on white, and what of it is there."""
    img = cg.open(name)
    ground = Image.new('RGBA', (img.shape[1], img.shape[0]), (255, 255, 255, 255))
    ground.alpha_composite(Image.fromarray(img))
    return np.asarray(ground.convert('RGB')), img


@functools.lru_cache(None)
def _photo(name):
    rgb, img = _seen(name)
    there = img[..., 3]
    if (there < 128).mean() > 0.02:
        return Photo(name, rgb, None, there.astype(np.float32) / 255)
    try:
        with fine_edge.without():
            cut = cg.cutout(img)
    except (cg.NothingFound, RuntimeError):
        return Photo(name, rgb)
    return Photo(name, rgb, cut.mask, cut.mask) if cut.sure else Photo(name, rgb)


def _pictures(files):
    """The flat pictures of a result; where it has none, what its layered files show. Any other file, such as a PDF, is only named."""
    return [one for one in files if one.lower().endswith(FLAT)] or [one for one in files if one.lower().endswith(LAYERED)]


@functools.lru_cache(None)
def _found(files, photos):
    return found_in([_photo(one) for one in photos if has_picture(one)], [_seen(one)[0] for one in _pictures(files)])


def given(names):
    names = [name for name in names if has_picture(name)]
    for name in names[:MOST_GIVEN]:
        _show(_seen(name)[0], SMALL)
    print(json.dumps({'views': [_plain(name) for name in names[:MOST_GIVEN]]}))


def _layers(name):
    """The size of a layered file, how many layers it has, and the first of them: name, whether it is text, and how it looks alone, small."""
    from psd_tools import PSDImage
    file = PSDImage.open(name if os.path.isfile(name) else os.path.join('..', 'given', name))
    layers, by, out = [one for one in file.descendants() if not one.is_group()], CELL / max(file.size), []
    for one in layers[:MOST_LAYERS]:
        # Made small at once: all of a printed page in full would fill the memory.
        drawn = one.composite(viewport=file.viewbox).convert('RGBA').resize((round(file.width * by), round(file.height * by)), Image.Resampling.LANCZOS) if one.width and one.height else None
        out.append((_plain(one.name), one.kind == 'type', drawn))
    return file.size, len(layers), out


def _layer_page(size, layers):
    """Every layer alone, from the lowest up, on squares."""
    by = CELL / max(size)
    width, height, across = round(size[0] * by), round(size[1] * by), min(4, len(layers))
    page = Image.new('RGB', (across * (width + 10), -(-len(layers) // across) * (height + 30)), (255, 255, 255))
    draw, font, (ys, xs) = ImageDraw.Draw(page), ImageFont.load_default(15), np.mgrid[0:height, 0:width]
    squares = Image.fromarray(np.where((xs // 9 + ys // 9) % 2, 205, 245).astype(np.uint8)).convert('RGB')
    for n, (name, _, drawn) in enumerate(layers):
        left, top, cell = n % across * (width + 10), n // across * (height + 30), squares.copy()
        if drawn is not None:
            cell.paste(drawn, mask=drawn.getchannel('A'))
        draw.text((left + 3, top + 5), f'{n + 1} {name[:30]}', (0, 0, 0), font)
        page.paste(cell, (left, top + 28))
    return page


def _box(one):
    """The upright box of the thing in the picture. The outermost points in eight directions are enough for a turned one."""
    if one.photo.drawn is None:
        width, height = one.photo.size
        xs, ys = np.array([0, width - 1, 0, width - 1]), np.array([0, 0, height - 1, height - 1])
    else:
        ys, xs = np.nonzero(one.photo.drawn > 0.5)
    ends = np.unique([pick(line) for line in (xs, ys, xs + ys, xs - ys, 2 * xs + ys, xs + 2 * ys, 2 * xs - ys, xs - 2 * ys) for pick in (np.argmin, np.argmax)])
    at = one.lead(np.stack([xs[ends], ys[ends]], 1))
    return at[:, 0].min(), at[:, 1].min(), at[:, 0].max() + 1, at[:, 1].max() + 1


def _free_edges(rgb):
    """How near anything stands to each edge, in shares; None where the edge itself is no even ground."""
    height, width = rgb.shape[:2]
    deep = max(1, min(height, width) // 100)
    edge = np.concatenate([part.reshape(-1, 3) for part in (rgb[:deep], rgb[-deep:], rgb[:, :deep], rgb[:, -deep:])]).astype(np.int16)
    color = np.median(edge, axis=0)
    if (np.abs(edge - color).max(axis=1) < 26).mean() < 0.97:
        return None
    ys, xs = np.nonzero(cv2.morphologyEx((np.abs(rgb.astype(np.int16) - color).max(axis=2) > 45).astype(np.uint8), cv2.MORPH_OPEN, np.ones((3, 3), np.uint8)))
    return (xs.min() / width, 1 - (xs.max() + 1) / width, ys.min() / height, 1 - (ys.max() + 1) / height) if len(xs) else None


def _sides(shares):
    return ', '.join(f'{side} {share:.1%}' for side, share in zip(('left', 'right', 'top', 'bottom'), shares))


def _file_fact(n, name, layered):
    if name in layered:
        (width, height), many, layers = layered[name]
        return f'file {n}: a Photoshop file, {width} wide, {height} high, with {many} layer{"" if many == 1 else "s"}, from the lowest up: ' + ', '.join(f'"{one}" ({"text that can still be edited" if is_text else "pixels"})' for one, is_text, _ in layers)
    if not name.lower().endswith(FLAT):
        return f'file {n}: {os.path.splitext(name)[1][1:].upper()}'
    height, width = _seen(name)[0].shape[:2]
    return f'file {n}: a picture, {width} wide, {height} high' + (', square' if width == height else f', {width / height:.2f} to 1' if width > height else f', 1 to {height / width:.2f}')


def result(files, photos):
    """One result: what code counts of it, and all of it, layers one by one."""
    layered, pictures = {}, _pictures(files)
    for name in files:
        if name.lower().endswith(LAYERED):
            layered[name] = _layers(name)
    facts = [f'{len(files)} file{"" if len(files) == 1 else "s"} handed over; ' + '; '.join(_file_fact(n + 1, name, layered) for n, name in enumerate(files))]
    found = _found(tuple(files), tuple(photos))
    for k, name in enumerate(pictures):
        n, many = files.index(name) + 1, {}
        here = sorted((one for one in found if one.file == k), key=lambda one: (one.photo.name, one.at[0]))
        for one in here[:MOST_THINGS]:
            (width, height), (x0, y0, x1, y1) = one.size, _box(one)
            many[one.photo] = nth = many.get(one.photo, 0) + 1
            word = f'"{_plain(os.path.splitext(one.photo.name)[0])}"' + (f' no. {nth} from the left' if sum(other.photo is one.photo for other in here) > 1 else '')
            free = x0 / width, 1 - x1 / width, y0 / height, 1 - y1 / height
            facts.append(f'file {n}, {word}: {x1 - x0:.0f} px wide, {y1 - y0:.0f} high; free beside it: {_sides(free)}')
            if one.photo.drawn is not None and 0.003 < -min(free) < 0.5:
                facts.append(f'file {n}, {word}: it runs out of the picture at the {("left", "right", "top", "bottom")[int(np.argmin(free))]}, so a part of it is cut off')
        free = _free_edges(_seen(name)[0])
        if free:
            facts.append(f'file {n}: whatever stands on the ground comes as near to the edges as {_sides(free)}')
    views = []
    for name in pictures[:MOST_WHOLE]:
        _show(_seen(name)[0], ONE if len(pictures) == 1 else ONE_OF_MORE)
        views.append(f'file {files.index(name) + 1}, whole' if len(pictures) > 1 else 'whole')
    for name in [name for name in layered if layered[name][2]][:MOST_LAYERED]:
        _show(_layer_page(layered[name][0], layered[name][2]))
        views.append(f'file {files.index(name) + 1}, each layer alone, from the lowest up; the squares are see-through')
    print(json.dumps({'facts': facts, 'views': views}))


def _laid_back(img, to, box, by):
    """That box of the photo's frame, filled from the picture, with `by` pixels for each of the photo's; and where the picture reaches."""
    x0, y0, x1, y1 = box
    size = int(round((x1 - x0) * by)), int(round((y1 - y0) * by))
    lead = (np.vstack([to, [0, 0, 1]]) @ np.array([[1 / by, 0, x0], [0, 1 / by, y0], [0, 0, 1]], float))[:2]
    smaller = np.hypot(lead[0, 0], lead[1, 0])
    # Made smaller by much it is softened first, or fine cloth would flicker.
    source = cv2.GaussianBlur(img, (0, 0), 0.35 * smaller) if smaller > 1.6 else img
    out = cv2.warpAffine(source, lead, size, flags=cv2.INTER_LINEAR | cv2.WARP_INVERSE_MAP, borderMode=cv2.BORDER_CONSTANT, borderValue=(128, 128, 128))
    return out, cv2.warpAffine(np.full(img.shape[:2], 255, np.uint8), lead, size, flags=cv2.INTER_NEAREST | cv2.WARP_INVERSE_MAP, borderValue=0) > 0


def _as_seen(img, one, spot):
    """The same place as a person sees it in the picture: upright in the picture's own frame."""
    x0, y0, x1, y1 = spot
    (x, y), (width, height) = one.lead([(x0 + x1) / 2, (y0 + y1) / 2]), ((x1 - x0) * one.scale, (y1 - y0) * one.scale)
    return _laid_back(img, np.array([[one.scale, 0, x - width / 2], [0, one.scale, y - height / 2]], float), [0, 0, x1 - x0, y1 - y0], PANE / (x1 - x0))[0]


def _pairs(first, second):
    """The things of both results that belong together: by photo, then by the shape of their file and from left to right."""
    def order(one):
        return round(np.log(one.size[0] / one.size[1]), 1), one.file, round(one.at[1] / one.size[1], 1), one.at[0]
    out = []
    for photo in dict.fromkeys(one.photo for one in first):
        a, b = (sorted((one for one in side if one.photo is photo), key=order) for side in (first, second))
        few, many = (a, b) if len(a) <= len(b) else (b, a)
        if len(few) < len(many):
            left, chosen = list(many), []
            for one in few:
                chosen.append(min(left, key=lambda other: abs(np.log(other.scale / one.scale))))
                left.remove(chosen[-1])
            many = chosen
        out += [(one, other) if few is a else (other, one) for one, other in zip(few, many)]
    return out


def _is_worked_on(one, others):
    """Whether the photo itself was worked on, and no thing was taken out of it: all of it is there, it fills much of the picture, and no other thing stands in it."""
    width, height = one.photo.size
    around, room = one.lead([[0, 0], [width, 0], [width, height], [0, height]]), 0.06 * one.scale * np.array([width, height])
    if (around < -room).any() or (around > np.array(one.size) + room).any() or cv2.contourArea(around.astype(np.float32)) < 0.36 * one.size[0] * one.size[1]:
        return False
    return not any(other.file == one.file and other is not one and cv2.pointPolygonTest(around.astype(np.float32).reshape(-1, 1, 2), tuple(map(float, other.at)), False) >= 0 for other in others)


def _fine(rgb, by):
    lab = cv2.cvtColor(rgb, cv2.COLOR_RGB2LAB).astype(np.float32) * np.array([100 / 255, 1, 1], np.float32) - np.array([0, 128, 128], np.float32)
    return lab - cv2.GaussianBlur(lab, (0, 0), 5 * by)


def _roughness(rgb, long):
    gray = cv2.cvtColor(rgb, cv2.COLOR_RGB2GRAY).astype(np.float32)
    return np.sqrt(cv2.boxFilter((gray - cv2.GaussianBlur(gray, (0, 0), long / 60)) ** 2, -1, (long // 80 * 2 + 1,) * 2))


def _changed_places(photo, one, other, reach, by):
    """Where only places of a photo were changed: each as large as it is, as (weight, area, box). None where all of it was changed."""
    def off(a, b):
        return np.abs(a.astype(np.int16) - b).max(axis=2)
    height, width = photo.shape[:2]
    long, (first, second), apart = max(height, width), (off(one, photo), off(other, photo)), off(one, other)
    is_first, is_second = (first > NEW) & reach[0], (second > NEW) & reach[1]
    if (is_first | is_second).mean() >= 0.4:
        return None
    differs = np.clip(cv2.GaussianBlur(apart.astype(np.float32), (0, 0), 1.5 * by) - FLOOR, 0, CAP) + 1.5 * CAP * (reach[0] != reach[1])
    was = 0.85 * _roughness(photo, long)
    # Where both went the same way from the photo and it is smoother now, both took something away or mended it. Elsewhere each laid something on in its own way.
    is_both = is_first & is_second & (apart < 0.6 * np.minimum(first, second)) & (_roughness(one, long) < was) & (_roughness(other, long) < was)
    is_own, out = (is_first | is_second) & ~cv2.dilate(is_both.astype(np.uint8), np.ones((3, 3), np.uint8)).astype(bool), []
    for kind, area, near, counts in (('both', is_both, 60, 4), ('own', is_own, 100, 1)):
        area = cv2.morphologyEx(area.astype(np.uint8), cv2.MORPH_OPEN, np.ones((max(3, long // 400),) * 2, np.uint8))
        _, parts, facts, _ = cv2.connectedComponentsWithStats(cv2.dilate(area, np.ones((max(3, long // near),) * 2, np.uint8)))
        for k, (x, y, wide, high, many) in enumerate(facts[1:], 1):
            if many < (long / 70) ** 2:
                continue
            side = min(max(wide, high, long / 9) * 1.3, height, width)
            left, top = np.clip(x + wide / 2 - side / 2, 0, width - side), np.clip(y + high / 2 - side / 2, 0, height - side)
            out.append((float((differs * (parts == k)).sum()) / (0.24 * long) ** 2 * counts, (kind, k), (left, top, left + side, top + side)))
    return out


def _tiles(differs):
    """Squares over all of the thing, as (weight, area, box)."""
    height, width = differs.shape
    side = max(24, int(0.24 * max(height, width)))
    weights = cv2.boxFilter(differs.astype(np.float32), -1, (side, side), normalize=True, borderType=cv2.BORDER_CONSTANT)
    areas, half, step = cv2.connectedComponents(cv2.dilate((differs > 2).astype(np.uint8), np.ones((max(3, side // 8),) * 2, np.uint8)))[1], side // 2, max(6, side // 6)
    for y in range(min(half, height // 2), max(half + 1, height - half + 1), step):
        for x in range(min(half, width // 2), max(half + 1, width - half + 1), step):
            part = areas[max(0, y - half):y + half, max(0, x - half):x + half]
            part = part[part > 0]
            yield float(weights[y, x]), int(np.bincount(part).argmax()) if part.size else 0, (x - side / 2, y - side / 2, x + side / 2, y + side / 2)


def _overlaps(a, b):
    both = max(0, min(a[2], b[2]) - max(a[0], b[0])) * max(0, min(a[3], b[3]) - max(a[1], b[1]))
    small, large = sorted(((a[2] - a[0]) * (a[3] - a[1]), (b[2] - b[0]) * (b[3] - b[1])))
    # A much smaller place inside a larger one is worth a view of its own, for it is enlarged more.
    return both > 0.12 * small if large < 2.2 * small else both > 0.45 * (small + large - both)


def _places_of(one, other, first, second, looks):
    """All places of one thing that could be shown, as (weight, area, box in the photo's pixels)."""
    photo, (width, height) = one.photo, one.photo.size
    is_whole, box = _is_worked_on(one, first) and _is_worked_on(other, second), [0, 0, width, height]
    if not is_whole and photo.cut is not None:
        ys, xs = np.nonzero(photo.cut > 0.5)
        room = 0.1 * max(np.ptp(xs), np.ptp(ys))
        box = [int(xs.min() - room), int(ys.min() - room), int(xs.max() + room), int(ys.max() + room)]
    by = float(np.clip(min(one.scale, other.scale), 0.4, 2))
    (a, is_a), (b, is_b) = (_laid_back(img, side.to, box, by) for img, side in zip(looks, (one, other)))
    places = _changed_places(_laid_back(photo.rgb, ALIKE, box, by)[0], a, b, (is_a, is_b), by) if is_whole else None
    if places is None:
        differs = np.sqrt(((_fine(a, by) - _fine(b, by)) ** 2 * np.array([1, 1.5, 1.5], np.float32)).sum(axis=2))
        differs = np.clip(cv2.GaussianBlur(differs, (0, 0), 1.2 * by) - FLOOR, 0, CAP) * (is_a & is_b) + 1.5 * CAP * (is_a != is_b)
        if not is_whole and photo.cut is not None:
            # Other things and words stand beside a thing that was laid elsewhere: only the thing and what touches its outline is the same place.
            cover = _laid_back((np.dstack([photo.cut] * 3) * 254).astype(np.uint8), ALIKE, box, by)[0][..., 0]
            differs = differs * cv2.dilate(((cover > 60) & (cover != 128)).astype(np.uint8), cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (2 * int(0.03 * max(differs.shape)) + 1,) * 2))
        places = _tiles(differs)
    return [(weight, area, tuple(box[k % 2] + value / by for k, value in enumerate(place))) for weight, area, place in places]


@functools.lru_cache(None)
def _strips(first, second, photos):
    one_side, other_side = _found(first, photos), _found(second, photos)
    every = []
    for n, (one, other) in enumerate(_pairs(one_side, other_side)):
        looks = _seen(_pictures(first)[one.file])[0], _seen(_pictures(second)[other.file])[0]
        every += [(weight, (n, area), spot, one, other, looks) for weight, area, spot in _places_of(one, other, one_side, other_side, looks)]
    every.sort(key=lambda place: -place[0])
    kept = []
    # The worst place of each changed area of each thing first, then second ones.
    for turn in (1, 2, 3):
        for place in every:
            weight, area, spot = place[:3]
            if len(kept) >= MOST_PLACES or weight < (0.15 if len(kept) >= LEAST_PLACES else 0.01) or turn == 1 and len(kept) >= LEAST_PLACES and weight < 0.08 * kept[0][0]:
                break
            if sum(one[1] == area for one in kept) < turn and not any(one[1][0] == area[0] and _overlaps(one[2], spot) for one in kept):
                kept.append(place)
    return [(one.photo.name, _laid_back(one.photo.rgb, ALIKE, spot, PANE / (spot[2] - spot[0]))[0], _as_seen(looks[0], one, spot), _as_seen(looks[1], other, spot)) for _, _, spot, one, other, looks in kept]


def places(first, second, photos, is_turned=False):
    """Where two results differ most: the given photo, result 1 and result 2, the same place of the same thing. `is_turned`: the second result goes by 1."""
    strips = _strips(tuple(first), tuple(second), tuple(photos))
    for _, was, one, other in strips:
        panes = (was, other, one) if is_turned else (was, one, other)
        page = Image.new('RGB', (sum(pane.shape[1] for pane in panes) + 20, max(pane.shape[0] for pane in panes) + 26), (255, 255, 255))
        draw, font, left = ImageDraw.Draw(page), ImageFont.load_default(17), 0
        for pane, name in zip(panes, ('given photo', 'RESULT 1', 'RESULT 2')):
            draw.text((left + 4, 3), name, (0, 0, 0), font)
            page.paste(Image.fromarray(pane), (left, 26))
            left += pane.shape[1] + 10
        _show(page)
    print(json.dumps({'views': [_plain(name) for name, *_ in strips]}))
