"""Whose pixels a thing is laid with that is given twice: as a cut-out, and in a picture that may be its photo, its photo changed since, or a page on which it does not stand at all."""
import cv2
import numpy as np

from . import changes, shrunk

ALIKE = 4
"""Two pictures show the same where no pixel differs by more steps of 255: so much does making both smaller."""
SAME_THING, OTHER_THING, PLAIN = 0.7, 0.3, 3
"""So alike are the folds of a thing in its photo and where that was changed by hand, each without its even slope of light; and pages are less than the second. Set on six photos: pages are at 0.15 at most, things in a new color mostly at 0.8 and more.
What varies by less than `PLAIN`, of 255, has no folds to compare."""
STEP, MORE = 3, 1.6
"""Of 255: by so much the colors on both sides of its outline differ where a thing is to be seen, and by so many times more than along the same line farther out, where a pattern goes on."""
LONG = 400
"""Folds and outline are looked at so large."""


def whose(img, cut, photo, is_page):
    """'img' or 'cut'; whether that is sure; and whether `img` tells of the light on the thing. `photo`: the array that it was cut out of, which may have been painted on since; `is_page`: img is the ground, too."""
    its = changes.cut_from(cut)
    if np.array_equal(img, cut) or _stands(img, cut, its):
        return 'cut', True, True
    held = cut[..., 3] >= 128
    gone = np.zeros(held.shape, bool)
    for was, away in changes.before(img):
        if away is not None:
            gone |= away
        if _stands(was, cut, its):
            share = gone[held].mean() if held.any() else 0
            if share > 0.98:
                return 'cut', True, False
            if share < 0.5:
                return 'img', True, True
            break
    if any(_stands(img, was, changes.cut_from(was)) for was, _ in changes.before(cut)):
        return 'cut', True, True
    alike, is_there = _seen(img, cut, its)
    if alike < OTHER_THING and not is_there:
        return 'cut', True, False
    if its:
        if changes.is_from_before_cut(img, cut) or changes.is_from_file(img) and not changes.is_cut_from_file(cut):
            # Cut out after the change, and given with the photo from before it.
            return 'cut', True, True
        is_its_photo = photo is not None and photo.shape == img.shape and photo.ctypes.data == img.ctypes.data
        if is_its_photo or alike > SAME_THING and is_there and changes.is_cut_from_file(cut):
            # The cut-out is as it was cut, and from the photo as it was given: so it is this picture that was changed since.
            return 'img', True, True
    elif any(size == img.shape[:2] and _is_same(img[spot], part, mask > 0) and np.array_equal(cut[spot][..., 3] > 0, mask > 0) for (part, mask, spot, size), _ in changes.cuts()):
        # The photo is as it was, so it is the cut-out that was changed since.
        return 'cut', True, True
    else:
        which = _changed_when_smaller(img, cut, alike > SAME_THING and is_there)
        if which:
            return which, True, True
    which = 'cut' if is_page or not its else 'img'
    return which, False, not is_page


def _changed_when_smaller(img, cut, is_its_thing):
    """Which of the two was changed where both were made smaller: the other one is still what is kept here. None where that is true of both or of neither.
    All that is kept is asked, for a photo may have been cut out before a change and after it."""
    is_photo = is_cut = was_untouched = False
    for its, is_untouched in changes.cuts():
        if img.shape != cut.shape or not shrunk.is_made_smaller(img, its[3]):
            continue
        has_outline, has_colors = shrunk.cut_is(cut, its)
        if has_outline:
            is_photo = is_photo or shrunk.photo_is(img, its)
            is_cut, was_untouched = is_cut or has_colors, was_untouched or has_colors and is_untouched
    if is_photo and not is_cut:
        return 'cut'
    # A cut-out of a changed photo is as it was cut, too, beside the photo from before that change.
    return 'img' if is_cut and not is_photo and was_untouched and is_its_thing else None


def _is_same(one, other, where):
    return bool(where.any()) and int(cv2.absdiff(np.ascontiguousarray(one[..., :3]), np.ascontiguousarray(other[..., :3])).max(-1)[where].max()) <= ALIKE


def _stands(picture, cut, its):
    """Whether the very thing of this cut-out is to be seen in that picture, at its place."""
    if its and its[3] == picture.shape[:2]:
        part, mask, spot, _ = its
        return _is_same(picture[spot], part, mask > 0)
    if picture.shape != cut.shape:
        return False
    # What is half clear has other colors in its photo, for the ground shines through.
    spot = _box(cut[..., 3] > 0)
    solid = cut[spot][..., 3] == 255
    return bool(2 * solid.sum() >= (cut[spot][..., 3] > 0).sum()) and _is_same(picture[spot], cut[spot], solid)


def _box(on, more=0):
    x, y, wide, high = cv2.boundingRect(on.astype(np.uint8))
    return np.s_[max(0, y - more):y + high + more, max(0, x - more):x + wide + more]


def _seen(img, cut, its):
    """How alike the folds of the thing are in both, and whether its outline is to be seen."""
    spot = _box(cut[..., 3] > 0)
    spot = _box(cut[..., 3] > 0, max(spot[0].stop - spot[0].start, spot[1].stop - spot[1].start) // 6 + 2)
    shown, own, cover = img[spot], cut[spot], cut[spot][..., 3]
    much = LONG / max(cover.shape)
    if much < 1:
        size = max(1, round(cover.shape[1] * much)), max(1, round(cover.shape[0] * much))
        shown, own, cover = (cv2.resize(np.ascontiguousarray(one), size, interpolation=cv2.INTER_AREA) for one in (shown, own, cover))
    inside = cover > 250 if (cover > 250).any() else cover > 127
    if not inside.any():
        return 0, True
    one, other = (_level(of, inside) for of in (own, shown))
    spread = float(one.std() * other.std())
    alike = float((one * other).mean()) / spread if min(one.std(), other.std()) >= PLAIN / 2 and one.std() >= PLAIN else 0
    on = (cover > 127).astype(np.uint8)
    step = _step(shown, on)
    if step <= STEP:
        return alike, False
    farther = [_step(shown, cv2.dilate(on, np.ones((2 * far + 1, 2 * far + 1), np.uint8))) for far in (14, 24)]
    return alike, step > MORE * max(farther)


def _level(picture, inside):
    """Light and dark in that place without their even slope, as a wall or a page has it."""
    y, x = np.nonzero(inside)
    flat = np.column_stack([np.ones(len(x)), x, y]).astype(np.float32)
    light = picture[..., :3].astype(np.float32).mean(-1)[inside]
    return light - flat @ np.linalg.lstsq(flat, light, rcond=None)[0]


def _step(picture, on):
    """By how much the colors on both sides of this outline differ. A few pixels off it, for there it is soft."""
    sides = [cv2.erode(side, np.ones((5, 5), np.uint8), borderValue=1).astype(np.float32) for side in (on, 1 - on)]
    shares = [cv2.blur(side, (13, 13)) for side in sides]
    rim = (cv2.dilate(on, np.ones((3, 3), np.uint8)) > on) & (np.minimum(*shares) > 0.05)
    if not rim.any():
        return 0
    colors = picture[..., :3].astype(np.float32)
    one, other = (cv2.blur(colors * side[..., None], (13, 13))[rim] / share[rim][:, None] for side, share in zip(sides, shares))
    return float(np.median(np.abs(one - other).max(-1)))
