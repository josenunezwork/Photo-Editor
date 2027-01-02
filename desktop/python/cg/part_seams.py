"""What the photo shows along the edge of a front part, kept beneath that part, so that a completed piece behind it can be whole."""
import cv2
import numpy as np

from .part_fill import composite, stacked

PAD = 24


def _clear_share(layers):
    """How much of what lies beneath these layers still shows through them."""
    left = np.float32(1)
    for img in layers:
        left = left * (1 - img[..., 3].astype(np.float32) / 255)
    return left


def _window(layer, spot):
    return None if layer is None else layer[spot]


def keep_photo_at_seams(photo, before, after):
    """Lays beneath the front parts of `after` what `before` showed wherever a changed piece would now be seen instead.
    Each pixel goes beneath the lowest part that covers the changed piece there, or beside the nearest one, so nothing that lies between two parts is hidden."""
    changed = [(was.img != now.img).any(axis=-1) for was, now in zip(before, after)]
    x, y, wide, high = cv2.boundingRect(np.logical_or.reduce(changed).astype(np.uint8))
    if not wide:
        return
    spot = np.s_[max(0, y - PAD):y + high + PAD, max(0, x - PAD):x + wide + PAD]
    imgs, seams = [one.img[spot] for one in after], [_window(one.seam, spot) for one in before]
    size = imgs[0].shape[:2]
    shown, top, above = np.ones(size, np.float32), np.full(size, -1), []
    for idx, img in enumerate(imgs):
        top[(top < 0) & changed[idx][spot] & (shown > 0)] = idx
        above += [img] + ([] if seams[idx] is None else [seams[idx]])
        shown = _clear_share(above)
    for idx in range(1, len(imgs)):
        here = top == idx
        if not here.any():
            continue
        owner = np.full(size, -1)
        far = np.full(size, np.inf, np.float32)
        for front in range(idx):
            on = imgs[front][..., 3] > 0
            if not on.any():
                continue
            away = cv2.distanceTransform((~on).astype(np.uint8), cv2.DIST_L2, 5)
            near = away <= far
            owner[near], far[near] = front, away[near]
        for front in np.unique(owner[here & (owner >= 0)]):
            _lay(photo[spot], before, after, int(front), here & (owner == front), spot)


def _lay(photo, before, after, front, here, spot):
    was = [layer[spot] for layer in stacked(before[front:])][1:]
    beneath = composite(was, here.shape)
    solid = here & (beneath[..., 3] == 255)
    seam = np.zeros_like(after[front].img) if after[front].seam is None else after[front].seam.copy()
    seam[spot][solid] = beneath[solid]
    # Where no part took a pixel, the photo itself says what has to show there.
    open_ = here & ~solid & (photo[..., 3] == 255)
    if open_.any():
        over = [layer[spot] for layer in stacked(before[:front])] + [after[front].img[spot]]
        on_black = composite(over + [np.full_like(photo, (0, 0, 0, 255))], here.shape)[..., :3].astype(np.float32)
        left = np.maximum(_clear_share(over), 1 / 255)[..., None]
        seen = np.clip(np.rint((photo[..., :3] - on_black) / left), 0, 255).astype(np.uint8)
        seam[spot][open_] = np.dstack([seen, np.full(here.shape, 255, np.uint8)])[open_]
    after[front].seam = seam
