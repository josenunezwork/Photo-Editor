"""The cases that the checks are held to: made from the app's sample photos and from drawn pictures, good ones and spoiled ones.

    python desktop/python/tests/check/cases.py <empty folder>
    npx vite-node scripts/pythonChecks/writeAnswers.ts <the same folder>

writes them out and has the app's own code answer them into answers.json beside this file. No picture is ever kept."""
import hashlib
import json
import sys
from pathlib import Path

import cv2
import numpy as np
from PIL import Image

HERE = Path(__file__).resolve().parent
SAMPLES = HERE.parents[3] / "src/ui/hub/samples"
BRAND, BLUE, GRAY = "#1e6b3a", (70, 110, 190), (205, 200, 192)


def sample(name, less=2):
    """A sample photo, each pixel the mean of `less` by `less`: whole numbers, so that every machine makes the same one."""
    path = next(SAMPLES.glob(f"sample-*-{name}.jpg"))
    img = np.asarray(Image.open(path).convert("RGB")).astype(np.uint32)
    h, w = img.shape[0] // less * less, img.shape[1] // less * less
    small = img[:h, :w].reshape(h // less, less, w // less, less, 3).sum(axis=(1, 3)) // (less * less)
    return rgba(small)


def rgba(rgb, alpha=255):
    out = np.empty(rgb.shape[:2] + (4,), np.uint8)
    out[..., :3] = np.clip(rgb, 0, 255)
    out[..., 3] = alpha
    return out


def bare(img):
    """The ground of a studio photo without its thing: each row runs from its left to its right side."""
    x = np.arange(img.shape[1])[None, :, None]
    side = img[..., :3].astype(np.int64)
    left, right = side[:, :8].sum(axis=1), side[:, -8:].sum(axis=1)
    blur = np.ones(31)

    def soft(of):
        return np.stack([np.convolve(np.pad(of[:, c], 15, "edge"), blur, "valid") for c in range(3)], axis=1).astype(np.int64)
    left, right, wide = soft(left)[:, None], soft(right)[:, None], img.shape[1] - 1
    even = (left * (wide - x) + right * x) // (wide * 8 * 31)
    # The photo's own grain, taken from a strip of bare ground at its top, which is laid out again and again.
    strip = img[4:40, :, :3].astype(np.int64)
    grain = strip - strip.sum(axis=1, keepdims=True) // img.shape[1]
    grain = np.clip(grain - cv2.blur(grain.astype(np.float64), (15, 15)).round().astype(np.int64), -6, 6)
    return rgba(even + np.concatenate([grain] * (img.shape[0] // 36 + 1))[:img.shape[0]])


def mask_of(img, apart=26):
    """What stands before the even ground of a studio photo, the largest piece of it, with its closed-in gleams."""
    off = np.abs(img[..., :3].astype(np.int32) - bare(img)[..., :3].astype(np.int32)).max(axis=2)
    on = cv2.morphologyEx((off > apart).astype(np.uint8), cv2.MORPH_OPEN, np.ones((3, 3), np.uint8))
    _, labels, stats, _ = cv2.connectedComponentsWithStats(on, connectivity=4)
    on = (labels == 1 + np.argmax(stats[1:, cv2.CC_STAT_AREA])).astype(np.uint8)
    _, holes, stats, _ = cv2.connectedComponentsWithStats(1 - on, connectivity=4)
    small = np.flatnonzero(stats[:, cv2.CC_STAT_AREA] < on.sum() // 100)
    on[np.isin(holes, small) & (on == 0)] = 1
    # A rim of two pixels goes from full to nothing.
    ring = cv2.dilate(on, np.ones((3, 3), np.uint8)) - on
    return on * 255 + ring * 96


def grown(mask, by):
    size = 2 * abs(by) + 1
    return (cv2.dilate if by > 0 else cv2.erode)(mask, np.ones((size, size), np.uint8))


def laid(over, under, mask):
    """`over` where the mask is, `under` elsewhere."""
    m = mask.astype(np.int32)[..., None]
    return rgba((over[..., :3].astype(np.int32) * m + under[..., :3].astype(np.int32) * (255 - m) + 127) // 255)


def _int_median(values):
    counts = np.bincount(values.ravel(), minlength=766)
    return int(np.searchsorted(counts.cumsum(), (values.size >> 1) + 1))


def tinted(img, color):
    """The color in the light and shade of the picture."""
    rgb = np.array([int(color[n:n + 2], 16) for n in (1, 3, 5)], np.int32) if isinstance(color, str) else np.array(color, np.int32)
    light = img[..., :3].sum(axis=2, dtype=np.int32, keepdims=True)
    usual = _int_median(light)
    return rgba(rgb * light // max(1, usual))


def tone_of(img, mask, color):
    """The same, its middle light being that of the thing in the mask."""
    rgb = np.array([int(color[n:n + 2], 16) for n in (1, 3, 5)], np.int32)
    light = img[..., :3].sum(axis=2, dtype=np.int32)
    usual = _int_median(light[mask > 200])
    return rgba(rgb * light[..., None] // max(1, usual))


def whitened(img, mask):
    """White with all of its folds, and nowhere burnt out."""
    light = img[..., :3].sum(axis=2, dtype=np.int32, keepdims=True)
    return rgba(np.array((150, 150, 148), np.int32) + 100 * light // max(1, int(light[mask > 200].max())))


def box_mask(img, x0, y0, x1, y1):
    out = np.zeros(img.shape[:2], np.uint8)
    out[y0:y1, x0:x1] = 255
    return out


def moved(img, dx, dy):
    return np.roll(img, (dy, dx), axis=(0, 1))


def plain(img, color):
    return rgba(np.broadcast_to(np.array(color), img.shape[:2] + (3,)))


def blurred(img, by):
    """The mean of the pixels around, in whole numbers."""
    size = 2 * by + 1
    edged = np.pad(img[..., :3].astype(np.int32), ((by + 1, by), (by + 1, by), (0, 0)), "edge").cumsum(axis=0, dtype=np.int32).cumsum(axis=1, dtype=np.int32)
    return rgba((edged[size:, size:] - edged[:-size, size:] - edged[size:, :-size] + edged[:-size, :-size]) // (size * size))


def ends(mask):
    x, y, w, h = cv2.boundingRect((mask > 0).astype(np.uint8))
    return x, y, x + w, y + h


class Drawn:
    """A blue box on a gray ground, with light from the left, a soft fold and a little grain: none of them is a fault."""
    W, H = 320, 240
    y, x = np.mgrid[0:240, 0:320]
    light = 1080 - 250 * x // 320 - np.maximum(0, 120 - 8 * np.abs(x - 170)) + 12 * ((x * 7 + y * 13) % 5 - 2)

    def __init__(self):
        self.ground = self.paint(np.broadcast_to(np.array(GRAY), (self.H, self.W, 3)))
        self.thing = (self.x >= 60) & (self.x < 260) & (self.y >= 50) & (self.y < 190)
        self.photo = self.scene(BLUE)

    def paint(self, colors, light=None):
        return rgba(np.asarray(colors, np.int64) * (self.light if light is None else light)[..., None] // 1000)

    def scene(self, color, where=None, over=None):
        """The thing in blue, and in `color` where `where` holds."""
        out = np.empty((self.H, self.W, 3), np.int64)
        out[:] = GRAY
        out[self.thing] = BLUE
        out[self.thing if where is None else where] = color
        for is_on, other in over or ():
            out[is_on] = other
        return self.paint(out)

    def room(self, over=()):
        """A wall and a table under it, with a little grain; the edge between them lies at 110."""
        out = np.where((self.y < 110)[..., None], np.array((205, 200, 190)), np.array((120, 80, 50)))
        for is_on, color in over:
            out = np.where(is_on[..., None], np.array(color), out)
        return rgba(out + ((self.x * 7 + self.y * 13) % 5)[..., None])


def on(where):
    return where.astype(np.uint8) * 255


GROUPS = ("backpack", "bowl", "lamp", "mug", "shoe", "vase", "other")


def group_of(name):
    for one in GROUPS[:-1]:
        if name == one or name.startswith(one + " "):
            return one
    return "other"


def all_cases(groups=None):
    """(check, name, whether it is a good one, pictures and masks, plain arguments). Masks are 0 to 255."""
    want = set(GROUPS) if groups is None else set(groups)
    out = []

    def add(check, name, good, given, **args):
        out.append((check, name, good, given, args))
    names = ("backpack", "bowl", "lamp", "mug", "shoe", "vase")
    for name in names:
        if name not in want:
            continue
        photo = sample(name)
        mask, empty = mask_of(photo), bare(photo)
        h, w = mask.shape
        x0, y0, x1, y1 = ends(mask)
        cx, cy, tw, th = (x0 + x1) // 2, (y0 + y1) // 2, x1 - x0, y1 - y0
        solid = mask.copy()
        solid[solid < 255] = 0
        # changed, not_empty
        lit = rgba(photo[..., :3].astype(np.int64) * 53 // 50)
        grain = rgba(photo[..., :3].astype(np.int64) + (np.arange(w) * 7 + np.arange(h)[:, None] * 13)[..., None] % 5 - 2)
        spot = photo.copy()
        spot[cy:cy + 24, cx:cx + 24, :3] = 255 - spot[cy:cy + 24, cx:cx + 24, :3]
        add("changed", f"{name} as it was", False, {"before": photo, "after": photo})
        add("changed", f"{name} saved again", False, {"before": photo, "after": grain})
        add("changed", f"{name} lighter", True, {"before": photo, "after": lit})
        add("changed", f"{name} with a spot", True, {"before": photo, "after": spot})
        # On the bare ground at the top, faint enough that no area as a whole moves: a pin of 7 by 7, and a scratch of as many pixels, one pixel thin.
        pin, scratch = photo.copy(), photo.copy()
        pin[8:15, 8:15, :3] -= 30
        scratch[8, 9:58, :3] -= 30
        add("changed", f"{name} with its pin gone", True, {"before": pin, "after": photo})
        add("changed", f"{name} with its thin scratch gone", None, {"before": scratch, "after": photo})
        white = plain(photo, (255, 255, 255))
        crumb = white.copy()
        crumb[4:16, 4:16, :3] = 20
        add("not_empty", f"{name} gone", False, {"before": photo, "after": white})
        add("not_empty", f"{name} gone but a crumb", False, {"before": photo, "after": crumb})
        add("not_empty", f"{name} on white", True, {"before": photo, "after": laid(photo, white, mask)})
        add("not_empty", f"{name} all clear", False, {"before": photo, "after": np.zeros_like(photo)})
        # unasked
        on_white = laid(photo, white, mask)
        shift = w // 10
        off = laid(moved(photo, shift, 0), white, moved(mask, shift, 0))
        add("unasked", f"{name} on white in its place", True, {"before": photo, "after": on_white, "thing": mask}, laid=[[x0, y0, x1, y1]])
        add("unasked", f"{name} moved", False, {"before": photo, "after": off, "thing": mask}, laid=[[x0 + shift, y0, x1 + shift, y1]])
        fw, fh = tw * 4 // 5, th * 4 // 5
        less = white.copy()
        less[y1 - fh:y1, x0:x0 + fw] = cv2.resize(on_white[y0:y1, x0:x1], (fw, fh), interpolation=cv2.INTER_NEAREST)
        add("unasked", f"{name} smaller", False, {"before": photo, "after": less, "thing": mask}, laid=[[x0, y1 - fh, x0 + fw, y1]])
        add("unasked", f"{name} smaller as wished", True, {"before": photo, "after": less, "thing": mask}, laid=[[x0, y1 - fh, x0 + fw, y1]], wish="Make it smaller, please.")
        add("unasked", f"{name} blurred", None, {"before": photo, "after": laid(blurred(photo, 2), photo, mask), "thing": mask})
        square = on_white[:min(h, w), :min(h, w)].copy()
        add("unasked", f"{name} cut to a square", False, {"before": photo, "after": square, "thing": mask})
        # after a recolor
        asked = "#803010" if name == "shoe" else BRAND
        new = tone_of(photo, mask, asked)
        dyed = laid(new, photo, mask)
        add("color", f"{name} dyed", None, {"before": photo, "after": dyed, "mask": mask}, asked=asked)
        lack = solid.copy()
        lack[:, x0 + tw * 2 // 3:] = 0
        add("color", f"{name} dyed in part", None, {"before": photo, "after": laid(new, photo, lack), "mask": lack}, asked=asked)
        lower = mask.copy()
        lower[:cy] = 0
        add("color", f"{name} with its upper half left", False, {"before": photo, "after": laid(new, photo, lower), "mask": mask}, asked=asked)
        # A pale thing on a ground of its own color.
        pale = laid(tone_of(photo, mask, "#e0d8c6"), rgba(empty[..., :3].astype(np.int64).sum(axis=2, keepdims=True) * np.array((224, 216, 200)) // int(empty[:40, :40, :3].astype(np.int64).sum(axis=2).mean())), mask)
        after = tone_of(pale, mask, asked)
        add("color", f"{name} pale on a like ground, dyed", None, {"before": pale, "after": laid(after, pale, mask), "mask": mask}, asked=asked)
        add("color", f"{name} pale on a like ground, its upper half left", False, {"before": pale, "after": laid(after, pale, lower), "mask": mask}, asked=asked)
        hole = solid.copy()
        hole[cy - th // 8:cy + th // 8, cx - tw // 8:cx + tw // 8] = 0
        add("color", f"{name} with a piece left", None, {"before": photo, "after": laid(new, photo, hole), "mask": solid}, asked=asked)
        more = np.maximum(mask, box_mask(photo, max(0, x0 - tw // 5), cy - th // 6, cx, cy + th // 6))
        add("color", f"{name} with ground taken in", None, {"before": photo, "after": laid(tinted(photo, asked), photo, more), "mask": more}, asked=asked)
        add("color", f"{name} dyed beyond its mask", None, {"before": photo, "after": laid(tinted(photo, asked), photo, more), "mask": mask}, asked=asked)
        add("color", f"{name} in another color", None, {"before": photo, "after": laid(tone_of(photo, mask, "#c02080"), photo, mask), "mask": mask}, asked=asked)
        keep = box_mask(photo, cx - tw // 8, cy - th // 8, cx + tw // 8, cy + th // 8)
        add("color", f"{name} with a piece named to stay", None, {"before": photo, "after": laid(new, photo, hole), "mask": solid, "kept": keep}, asked=asked, kept_is_rough=True)
        add("color", f"{name} with a piece that stays", None, {"before": photo, "after": laid(new, photo, hole), "mask": solid, "kept": keep}, asked=asked)
        # after taking away
        wide = grown(mask, 5)
        dark = rgba(empty[..., :3].astype(np.int64) * 88 // 100)
        less_mask = wide.copy()
        less_mask[:, x1 - tw // 5:] = 0
        smear = plain(photo, tuple(int(v) for v in photo[4:40, 4:40, :3].reshape(-1, 3).mean(axis=0)))
        for check, ways in (("rest", ("cleared", "with a piece left", "with a dark patch", "with a flat smear", "with a part of it still there")), ("fill", ("cleared", "with a dark patch", "with another photo in it", "with a flat smear"))):
            for way in ways:
                at = less_mask if way == "with a piece left" else wide
                over = {"with a dark patch": dark, "with a flat smear": smear, "with another photo in it": moved(photo, w // 3, h // 5)}.get(way, empty)
                now = laid(over, photo, at)
                if way == "with a part of it still there":
                    now[cy:cy + th // 6, cx:cx + tw // 6] = photo[cy:cy + th // 6, cx:cx + tw // 6]
                add(check, f"{name} {way}", None, {"before": photo, "after": now, "mask": at})
        add("rest", f"{name} not taken away", False, {"before": photo, "after": photo, "mask": wide})
        under = wide.copy()
        under[:cy] = 0
        add("rest", f"{name} with its upper half still there", False, {"before": photo, "after": laid(empty, photo, under), "mask": wide})
        # Marks taken off the thing itself, with a mask that holds much of it as well: what is left there is its surface, and no rest.
        marks = np.zeros((h, w), np.uint8)
        for n in range(4):
            marks[cy - th // 20:cy + th // 20, cx - tw // 6 + n * (tw // 12):cx - tw // 6 + n * (tw // 12) + tw // 30] = 255
        marked = laid(plain(photo, (30, 90, 200)), photo, marks)
        for by in (5, 30):
            add("rest", f"{name} with its marks gone, a mask {by} wider", None, {"before": marked, "after": photo, "mask": grown(marks, by)})
            add("rest", f"{name} with its marks still there, a mask {by} wider", False, {"before": marked, "after": marked, "mask": grown(marks, by)})
        # a cut-out's rim
        teeth = mask.copy()
        rows = (np.arange(h) // 9 % 2 == 0)[:, None] & (np.arange(w) < cx)[None, :]
        teeth[rows & (grown(mask, 9) > 0) & (mask == 0)] = 255
        add("rim", f"{name} by its colors", None, {"before": photo, "mask": mask})
        add("rim", f"{name} as a round", None, {"before": photo, "mask": cv2.ellipse(np.zeros((h, w), np.uint8), (w // 2, h // 2), (w * 2 // 5, h * 2 // 5), 0, 0, 360, 255, -1)})
        add("rim", f"{name} with teeth", None, {"before": photo, "mask": teeth})
        add("rim", f"{name} too wide", None, {"before": photo, "mask": grown(mask, 11)})
        add("rim", f"{name} with a hole", None, {"before": photo, "mask": hole})
        # signs of pasting
        cut_out = photo.copy()
        cut_out[..., 3] = grown(mask, 3)
        clean = photo.copy()
        clean[..., 3] = grown(mask, -3)
        strip = on_white.copy()
        strip[:, :4, :3] = (60, 60, 60)
        shade = photo.copy()
        shade[y1 - 10:min(h, y1 + 40), x0:x1, :3] = shade[y1 - 10:min(h, y1 + 40), x0:x1, :3].astype(np.int64) * 7 // 10
        add("pasted", f"{name} dyed", None, {"before": photo, "after": dyed})
        add("pasted", f"{name} with a hard shadow", None, {"before": photo, "after": shade})
        add("pasted", f"{name} with a rest of its color", None, {"before": photo, "after": laid(new, photo, hole)})
        add("pasted", f"{name} cut out with a halo", None, {"before": photo, "after": cut_out})
        add("pasted", f"{name} cut out clean", None, {"before": photo, "after": clean})
        add("pasted", f"{name} with a strip", False, {"before": photo, "after": strip})
        add("pasted", f"{name} as it was", True, {"before": photo, "after": photo})
        # held against its photo
        halo = laid(photo, white, grown(mask, 7))
        bite = on_white.copy()
        bite[cy - th // 10:cy + th // 10, cx - tw // 10:cx + tw // 10] = 255
        half = white.copy()
        half[..., :3] = 255 - (np.arange(w) * 90 // w)[None, :, None]
        patch = on_white.copy()
        patch[h - 60:h - 20, 60:120] = photo[h - 60:h - 20, 60:120]
        small = cv2.resize(on_white, (w * 3 // 4, h * 3 // 4), interpolation=cv2.INTER_NEAREST)
        for check in ("ground", "thing"):
            for way, now in (("on white", on_white), ("on white with a halo", halo), ("on an uneven ground", laid(photo, half, mask)), ("with a bite", bite), ("with a patch of the old ground", patch), ("lighter", laid(lit, white, mask)),
                             ("in another color", laid(new, white, mask)), ("blurred", laid(blurred(photo, 3), white, mask)), ("smaller than its photo", small), ("cut to a square", square)):
                add(check, f"{name} {way}", None, {"before": photo, "after": now, "mask": mask})
        for way, good, now in (("in a new color", True, dyed), ("in black", True, laid(tone_of(photo, mask, "#111111"), photo, mask)), ("in white", True, laid(whitened(photo, mask), photo, mask)),
                               # The glaze of the vase is so smooth that a slight blur cannot be told there.
                               ("in a new color and blurred", None if name == "vase" else False, laid(blurred(new, 3), photo, mask)), ("in black with a bite", False, laid(tone_of(photo, mask, "#111111"), white, np.where(bite[..., :3].min(axis=2) == 255, 0, mask)))):
            add("thing", f"{name} {way}, as asked", good, {"before": photo, "after": now, "mask": mask}, keeps_color=False)
        # Blank, untouched and ruined: a check that holds these for good says nothing.
        painted, hidden, noise = dyed.copy(), photo.copy(), photo.copy()
        painted[:, :cx, :3] = 0
        hidden[..., 3] = 0
        noise[..., :3] = (np.arange(h)[:, None, None] * 7919 + np.arange(w)[None, :, None] * 104_729 + np.arange(3) * 31) ** 2 // 97 % 256
        for way, now in (("painted black on its left", painted), ("with nothing but noise", noise), ("all clear over its own colors", hidden)):
            add("thing", f"{name} {way}", False, {"before": photo, "after": now, "mask": mask}, keeps_color=False)
        add("thing", f"{name} untouched, with a mask of everything", True, {"before": photo, "after": photo, "mask": np.full((h, w), 255, np.uint8)}, keeps_color=False)
        add("unasked", f"{name} all clear over its own colors", None, {"before": photo, "after": hidden, "thing": mask})
        add("untouched", f"{name} all clear over its own colors", False, {"before": photo, "after": hidden, "mask": mask})
        for way, now in (("with all of the picture black", plain(photo, (0, 0, 0))), ("with nothing but noise", noise), ("all clear over its own colors", hidden)):
            add("rest", f"{name} {way}", False, {"before": photo, "after": now, "mask": wide})
        add("rest", f"{name} untouched, with a mask of everything", False, {"before": photo, "after": photo, "mask": np.full((h, w), 255, np.uint8)})
        add("rest", f"{name} cleared, and all of it lighter", None, {"before": photo, "after": rgba(laid(empty, photo, wide)[..., :3].astype(np.int64) * 53 // 50), "mask": wide})
        light_gray, low = plain(photo, (216, 216, 214)), mask.copy()
        low[:y0 + th // 4] = 0
        pale = whitened(photo, mask)
        frame, gap = np.s_[max(0, y0 - 20):y1 - th // 5, max(0, x0 - tw // 3):cx + tw // 4], plain(photo, (230, 228, 224))
        whole, bitten = laid(new, gap, mask), laid(new, gap, np.where(bite[..., :3].min(axis=2) == 255, 0, mask))
        corner = mask.copy()
        corner[y1 - th // 4:y1, x0:x0 + tw // 4] = 0
        add("thing", f"{name} in a new color with a narrow bite at its rim", False, {"before": photo, "after": laid(new, gap, corner), "mask": mask}, keeps_color=False)
        add("thing", f"{name} cut off by the frame", True, {"before": photo[frame].copy(), "after": whole[frame].copy(), "mask": mask[frame].copy()}, keeps_color=False)
        add("thing", f"{name} cut off by the frame, with a bite", False, {"before": photo[frame].copy(), "after": bitten[frame].copy(), "mask": mask[frame].copy()}, keeps_color=False)
        add("thing", f"{name} in white on light gray", True, {"before": photo, "after": laid(pale, light_gray, mask), "mask": mask}, keeps_color=False)
        add("thing", f"{name} in white on light gray, its top quarter gone", False, {"before": photo, "after": laid(pale, light_gray, low), "mask": mask}, keeps_color=False)
        for way, now in (("dyed", dyed), ("dyed, and a spot beside it", None), ("on white", on_white)):
            if now is None:
                now = dyed.copy()
                now[20:60, 20:60, 0] //= 2
            add("untouched", f"{name} {way}", None, {"before": photo, "after": now, "mask": mask})
        add("whole", f"{name}", None, {"before": photo, "mask": mask})
        add("whole", f"{name} cut off", False, {"before": photo[:cy].copy(), "mask": mask[:cy].copy()})
        lean = np.zeros_like(mask)
        lean[y0:cy, x0:x1], lean[cy:y1, x0:x0 + tw // 8] = 255, 255
        add("whole", f"{name} on one leg", False, {"before": photo, "mask": lean})
        # a print on it
        face = [[x0 + tw // 4, y0 + th // 4], [x1 - tw // 4, y0 + th // 4 + 6], [x1 - tw // 4 - 8, y1 - th // 4], [x0 + tw // 4, y1 - th // 4 - 5]]
        pw, ph = tw // 12, th // 24
        for way, dx, dy, ink in (("in its place", 0, 0, None), ("too far left", -tw // 6, 0, None), ("too low", 0, th // 6, None), ("that nobody sees", 0, 0, 3)):
            now, at = photo.copy(), np.s_[cy + dy - ph:cy + dy + ph, cx + dx - pw:cx + dx + pw, :3]
            now[at] = now[at] + ink if ink and now[at].max() < 250 else (now[at] - 3 if ink else 255 - now[at])
            add("print_place", f"{name} with a print {way}", None, {"before": photo, "after": now}, corners=face, at=[0.5, 0.5])
        for way, now in (("and all of the picture black", plain(photo, (0, 0, 0))), ("and nothing but noise", noise)):
            add("print_place", f"{name} with a print {way}", False, {"before": photo, "after": now}, corners=face, at=[0.5, 0.5])
        six = [face[0], [cx, y0 + th // 4 + 12], face[1], face[2], [cx, y1 - th // 4 + 10], face[3]]
        add("print_place", f"{name} with a print anywhere", None, {"before": photo, "after": spot}, corners=six, at=None)
        add("print_place", f"{name} with a print on a round face", None, {"before": photo, "after": spot}, corners=six, at=[0.2, 0.7])

    if "other" not in want:
        return out
    d = Drawn()
    dog = sample("dog", 3)
    # The beach: no even ground, so its places are drawn.
    h, w = dog.shape[:2]
    body = cv2.ellipse(np.zeros((h, w), np.uint8), (w * 66 // 100, h // 2), (w // 9, h // 4), 0, 0, 360, 255, -1)
    x0, y0, x1, y1 = ends(body)
    sand = box_mask(dog, 480, 380, 620, 470)
    sx = np.arange(w)[None, :] + np.arange(h)[:, None]
    for way, now in (("filled from beside it", laid(moved(dog, -160, 0), dog, sand)), ("smeared", laid(blurred(dog, 40), dog, sand)), ("filled darker", laid(rgba(moved(dog, -160, 0)[..., :3].astype(np.int64) * 8 // 10), dog, sand)),
                     ("filled with sky", laid(moved(dog, 0, 340), dog, sand)), ("filled with stripes", laid(rgba(dog[..., :3].astype(np.int64) + (sx // 12 % 2 * 90 - 45)[..., None]), dog, sand))):
        for check in ("rest", "fill"):
            add(check, f"beach {way}", None, {"before": dog, "after": now, "mask": sand})
    shore = box_mask(dog, 180, 90, 330, 190)
    for way, now in (("filled from beside it", laid(moved(dog, 90, 0), dog, shore)), ("smeared", laid(blurred(dog, 45), dog, shore))):
        for check in ("rest", "fill"):
            add(check, f"horizon {way}", None, {"before": dog, "after": now, "mask": shore})
    add("fill", "beach with the dog touched", False, {"before": dog, "after": laid(tinted(dog, "#305080"), laid(moved(dog, -160, 0), dog, sand), body), "mask": sand, "stays": body})
    for way, now in (("dog dyed", laid(tone_of(dog, body, BRAND), dog, body)), ("all of it dyed", tone_of(dog, body, BRAND))):
        add("color", way, None, {"before": dog, "after": now, "mask": body}, asked=BRAND)
        add("untouched", way, None, {"before": dog, "after": now, "mask": body})
        add("pasted", way, None, {"before": dog, "after": now})
        add("unasked", way, None, {"before": dog, "after": now, "thing": body}, wish="The dog in green.")
    add("unasked", "all of the beach dyed, and known", None, {"before": dog, "after": tone_of(dog, body, BRAND), "thing": body}, wish="The dog in green.", known=[[0, 0, w, h]])
    add("unasked", "all of the beach dyed by an image model", True, {"before": dog, "after": tone_of(dog, body, BRAND), "thing": body}, wish="The dog in green.", drawn=True)
    add("rim", "dog in an oval", None, {"before": dog, "mask": body})
    add("whole", "dog in an oval", None, {"before": dog, "mask": body})

    # Drawn pictures, as the app's own tests have them.
    x, y = d.x, d.y
    coral = (226, 116, 96)

    def dye(name, good, where, mask, kept=None, asked="#e27460", photo=d.photo, after=None, **args):
        given = {"before": photo, "after": d.scene(coral, where) if after is None else after, "mask": on(mask)}
        if kept is not None:
            given["kept"] = on(kept)
        add("color", name, good, given, asked=asked, **args)
    thing = d.thing
    dye("box dyed", True, thing, thing)
    dye("box with its left half left", False, thing & (x >= 160), thing)
    dye("box that was not dyed", False, thing & (x < 0), thing)
    hole, end = (x >= 120) & (x < 160) & (y >= 90) & (y < 130), x >= 215
    dye("box with its middle missed", False, thing & ~hole, thing & ~hole)
    dye("box with its end missed", False, thing & ~end, thing & ~end)
    keeps = (x >= 130) & (x < 200) & (y >= 90) & (y < 140)
    dye("box with a part kept roughly", False, thing & ~keeps, thing, kept=keeps, kept_is_rough=True)
    dye("box with a part kept", None, thing & ~keeps, thing, kept=keeps)
    taken = (x >= 260) & (x < 290) & (y >= 80) & (y < 150)
    dye("box with ground taken in", False, thing | taken, thing | taken)
    dye("box dyed beyond its mask", False, thing | taken, thing)
    dye("box in another color", False, thing, thing, asked=BRAND)
    strap, brown = thing & (y >= 110) & (y < 128), (120, 74, 40)
    dye("box with a brown strap that stays", True, None, thing, photo=d.scene(BLUE, over=[(strap, brown)]), after=d.scene(coral, over=[(strap, brown)]))
    teal = thing & ((x % 24 < 9) | (y % 24 < 9))
    dye("stone of two colors in spots", False, None, thing & ~teal, photo=d.scene(BLUE, over=[(teal, (60, 160, 170))]), after=d.scene(coral, over=[(teal, (60, 160, 170))]))
    for band in (4, 5, 7):
        teal = thing & ((x % 24 < band) | (y % 24 < band))
        dye(f"stone with a net of {band} pixels in spots", None, None, thing & ~teal, photo=d.scene(BLUE, over=[(teal, (60, 160, 170))]), after=d.scene(coral, over=[(teal, (60, 160, 170))]))
    clear, clear_dyed = d.photo.copy(), d.scene(coral)
    clear[..., 3] = clear_dyed[..., 3] = on(thing)
    dye("see-through layer dyed", None, None, thing, photo=clear, after=clear_dyed)
    white, solid = plain(d.photo, (250, 250, 250)), on(thing)
    fine = rgba(d.photo[..., :3].astype(np.int64) + ((x * 5 + y * 3) % 7 * 5 * thing)[..., None])
    for name, good, after in (("on white", True, laid(fine, white, solid)), ("on white with a halo", False, laid(fine, white, grown(solid, 9))), ("on an uneven ground", False, laid(fine, rgba((x // 2 + 90)[..., None].repeat(3, axis=2)), solid))):
        add("ground", f"box {name}", good, {"before": fine, "after": after, "mask": solid})
    for name, good, after in (("on white", True, laid(fine, white, solid)), ("with a bite", False, laid(fine, white, on(thing & ~((x >= 60) & (x < 110) & (y >= 80) & (y < 130))))), ("blurred", False, laid(blurred(fine, 2), white, solid)), ("dyed", False, laid(d.scene(coral), white, solid))):
        add("thing", f"box {name}", good, {"before": fine, "after": after, "mask": solid})
    spotted = d.scene(coral)
    spotted[10:40, 10:40, 0] //= 2
    add("untouched", "box dyed", True, {"before": d.photo, "after": d.scene(coral), "mask": solid})
    add("untouched", "box dyed, and a spot beside it", False, {"before": d.photo, "after": spotted, "mask": solid})
    add("pasted", "box dyed", True, {"before": d.photo, "after": d.scene(coral)})
    add("pasted", "box dyed over a hard edge in the ground", False, {"before": d.photo, "after": d.scene(coral, thing | ((x >= 20) & (x < 60) & (y >= 80) & (y < 150)))})
    left = thing & (x >= 240)

    def away(name, good, after, mask, **more):
        add("rest", name, good, {"before": d.photo, "after": after, "mask": on(mask), **more})
    away("box gone", True, d.ground, thing)
    away("box with a piece left", False, d.scene(GRAY, thing & ~left), thing & ~left)
    away("box with a piece left that was named to stay", None, d.scene(GRAY, thing & ~left), thing & ~left, kept=on(left))
    away("box gone, its place darker", False, d.paint(np.broadcast_to(np.array(GRAY), (240, 320, 3)), np.where(thing, d.light * 88 // 100, d.light)), thing)
    away("box not taken away", False, d.photo, thing)
    away("box still there and paler", False, rgba((d.photo[..., :3].astype(np.int64) * 3 + d.ground[..., :3]) // 4), thing)
    # Under what is clear a file may keep any color, and the app clears a place down to black.
    for hidden in (255, 0):
        layer = rgba(np.where(thing[..., None], d.photo[..., :3], hidden), on(thing))
        for name, good, after in (("taken off clear ground", True, rgba(np.where(thing[..., None], 0, hidden) + np.zeros((1, 1, 3), np.int64), 0)), ("left on clear ground", False, layer)):
            add("rest", f"box {name} over a hidden {hidden}", good, {"before": layer, "after": after, "mask": on(thing)})
            if good:
                add("fill", f"box {name} over a hidden {hidden}", good, {"before": layer, "after": after, "mask": on(thing)})
    corners = [[60, 50], [260, 50], [260, 190], [60, 190]]
    for name, good, px, py, ink, at in (("in its place", True, 160, 120, (20, 60, 40), [0.5, 0.5]), ("off its place", False, 110, 160, (20, 60, 40), [0.5, 0.5]), ("anywhere", True, 110, 160, (20, 60, 40), None), ("not there", False, 160, 120, (75, 115, 195), [0.5, 0.5])):
        add("print_place", f"box with a print {name}", good, {"before": d.photo, "after": d.scene(ink, (abs(x - px) < 40) & (abs(y - py) < 16))}, corners=corners, at=at)
    hole = (x >= 100) & (x < 200) & (y >= 70) & (y < 150)
    wall, room = (205, 200, 190), d.room()
    pole = (x >= 210) & (x < 222)
    for name, good, after, stays in (("room filled well", True, room, None), ("room with its edge broken", False, d.room([(hole & (x >= 125) & (x < 175) & (y < 130), wall)]), None), ("room smeared", False, d.room([(hole, (160, 140, 120))]), None),
                                     ("room with a pole touched", False, d.room([(pole & (y > 60) & (y < 120), (20, 20, 20))]), pole)):
        add("fill", name, good, {"before": room, "after": after, "mask": on(hole), **({} if stays is None else {"stays": on(stays)})})
        add("rest", name, None, {"before": room, "after": after, "mask": on(hole)})
    # A thing with a dark band and a fine texture.
    u, v = np.clip((x - 40) * 50 // 80, 0, 49), np.clip((y - 50) * 60 // 96, 0, 59)
    light = np.where(v > 36, 70, 170) + (u * 7 + v * 13) % 23
    in_mug = (x >= 40) & (x < 120) & (y >= 50) & (y < 146)
    table = np.stack([120 + (x * 3 + y * 5) % 9, np.full_like(x, 110), np.full_like(x, 100)], axis=-1)
    clay = np.stack([light, light * 6 // 10, light * 4 // 10], axis=-1)
    mug = rgba(np.where(in_mug[..., None], clay, table))
    flat = rgba(np.where(in_mug[..., None], np.where((v > 36)[..., None], (81, 48, 32), (181, 108, 72)), table))
    add("unasked", "clay mug without its texture", False, {"before": mug, "after": flat, "thing": on(in_mug)}, wish="Put the mug on plain white.")
    spot = (x > 240) & (y < 64)
    dyed = rgba(np.where((in_mug | spot)[..., None], mug[..., 2::-1], mug[..., :3]))
    for name, good, known in (("and a spot elsewhere", False, []), ("and a thing that was known", True, [[236, 0, 320, 67]]), ("and a spot on something larger", False, [[0, 0, 320, 240]])):
        add("unasked", f"clay mug in blue {name}", good, {"before": mug, "after": dyed, "thing": on(in_mug)}, wish="The mug in blue.", known=known)
    add("whole", "table on two legs", True, {"before": d.photo, "mask": on(((y > 60) & (y < 90) & (x > 50) & (x < 270)) | ((y >= 90) & (y < 200) & (((x > 60) & (x < 75)) | ((x > 240) & (x < 255)))))})
    add("whole", "table on one leg", False, {"before": d.photo, "mask": on(((y > 60) & (y < 90) & (x > 50) & (x < 270)) | ((y >= 90) & (y < 200) & (x > 60) & (x < 75)))})
    add("rim", "box by its outline", True, {"before": d.photo, "mask": on(thing)})
    add("rim", "box by an oval", False, {"before": d.photo, "mask": cv2.ellipse(np.zeros((240, 320), np.uint8), (160, 120), (70, 45), 0, 0, 360, 255, -1)})
    return out


def print_of(given):
    """A short print of the bytes, which tells whether these are the pictures that were answered."""
    of = hashlib.sha256()
    for name in sorted(given):
        of.update(name.encode() + str(given[name].shape).encode() + given[name].tobytes())
    return of.hexdigest()[:16]


def write(folder):
    folder.mkdir(parents=True, exist_ok=True)
    listed = []
    for n, (check, name, good, given, args) in enumerate(all_cases()):
        files = {}
        for key, img in given.items():
            file = f"{n}-{key}.raw"
            (folder / file).write_bytes(img.tobytes())
            files[key] = {"file": file, "width": img.shape[1], "height": img.shape[0]}
        listed.append({"check": check, "name": name, "good": good, "print": print_of(given), "files": files, "args": args})
    (folder / "cases.json").write_text(json.dumps(listed))
    return len(listed)


if __name__ == "__main__":
    print(write(Path(sys.argv[1])), "cases written")
