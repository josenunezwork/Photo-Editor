"""Pictures whose truth is known, for the bench of the tools behind cg: a thing of known cover, color and light on a ground that is known without it.
They are drawn with numpy or put together from the app's sample photos, always the same from the same name. Everything is in floats from 0 to 1 until `rgba`."""
import json
import zlib

import cv2
import numpy as np

from cg.pictures import names_here


def write_down(value):
    with open('bench-said.json', 'w') as file:
        json.dump(value, file)


def lin(c):
    c = np.asarray(c, np.float32)
    return np.where(c <= 0.04045, c / 12.92, ((np.maximum(c, 0) + 0.055) / 1.055) ** 2.4).astype(np.float32)


def shown(c):
    c = np.clip(np.asarray(c, np.float32), 0, 1)
    return np.where(c <= 0.0031308, c * 12.92, 1.055 * c ** (1 / 2.4) - 0.055).astype(np.float32)


def rgba(rgb, alpha=None):
    a = np.ones(rgb.shape[:2], np.float32) if alpha is None else alpha
    return np.ascontiguousarray(np.rint(np.clip(np.dstack([rgb, a]), 0, 1) * 255).astype(np.uint8))


def hexed(color):
    return np.array([int(color[n:n + 2], 16) for n in (1, 3, 5)], np.float32) / 255


def seeded(*name):
    return np.random.Generator(np.random.PCG64(zlib.crc32(repr(name).encode())))


def smooth(rng, h, w, sigma):
    """A soft random field, about -1 to 1."""
    k = max(1, int(sigma / 3))
    small = rng.standard_normal((h // k + 2, w // k + 2)).astype(np.float32)
    soft = cv2.GaussianBlur(small, (0, 0), sigma / k)
    return cv2.resize(soft / max(1e-6, soft.std() * 2.2), (w, h), interpolation=cv2.INTER_CUBIC)


# The sample photos, as the desk opened them: name -> RGBA.
PHOTOS = {}


def photo(name):
    if name not in PHOTOS:
        PHOTOS[name] = cg.open(name)
    return PHOTOS[name]


def ground(kind, h, w, turn=0):
    """A ground without anything on it. `turn`: another piece of the same ground, as good as this one."""
    rng, ys = seeded(kind, h, w, turn), np.linspace(0, 1, h, dtype=np.float32)[:, None]
    xs, by = np.linspace(0, 1, w, dtype=np.float32)[None], max(h, w) / 1200
    grain = rng.standard_normal((h, w, 1)).astype(np.float32) * 0.008
    if kind in ('plain', 'white', 'black', 'gray', 'green'):
        base = {'plain': (0.80, 0.78, 0.75), 'white': (0.965, 0.965, 0.96), 'black': (0.045, 0.045, 0.05), 'gray': (0.5, 0.5, 0.5), 'green': (0.25, 0.5, 0.3)}[kind]
        even = np.ones((h, w, 1), np.float32) * np.array(base, np.float32)
        return np.clip(even * (1 if kind in ('white', 'black') else 1.05 - 0.10 * ys[..., None]) + grain * (0.4 if kind in ('white', 'black') else 1), 0, 1)
    if kind == 'gradient':
        return np.clip(np.dstack([(0.35 + 0.45 * xs + 0.1 * ys)] * 3) * np.array([1, 0.95, 0.88], np.float32) + grain, 0, 1)
    if kind == 'boards':
        wide = 110 * by
        row = np.floor(ys * h / wide)
        tone = (0.92 + 0.16 * (np.sin(row * 12.9898) * 43758.5453 % 1)) * np.ones((h, w), np.float32)
        fiber = cv2.GaussianBlur(rng.standard_normal((h, w)).astype(np.float32), (0, 0), sigmaX=40 * by, sigmaY=1.1 * by)
        seam = np.exp(-((ys * h % wide) / (1.6 * by)) ** 2)
        return np.clip((tone + fiber / fiber.std() * 0.045 - 0.45 * seam)[..., None] * np.array([0.66, 0.48, 0.32], np.float32) + grain, 0, 1)
    if kind == 'tiles':
        side = 90 * by
        odd = ((np.floor(ys * h / side) + np.floor(xs * w / side)) % 2).astype(np.float32)
        return np.clip((0.30 + 0.5 * odd)[..., None] * np.array([0.9, 0.95, 1.0], np.float32) + grain, 0, 1)
    if kind == 'cloth':
        weave = np.sin(ys * h * 2 * np.pi / (7 * by)) * np.sin(xs * w * 2 * np.pi / (7 * by))
        return np.clip((0.55 + 0.06 * weave + 0.05 * smooth(rng, h, w, 60 * by))[..., None] * np.array([0.75, 0.82, 1.0], np.float32) + grain, 0, 1)
    if kind == 'lake':
        img = np.roll(photo('sample-lake.jpg')[..., :3], 70 * turn, 1)
        return cv2.resize(img, (w, h), interpolation=cv2.INTER_AREA if w < img.shape[1] else cv2.INTER_CUBIC).astype(np.float32) / 255
    raise ValueError(kind)


OVER = 4


def _cover(h, w, draw):
    """Drawn four times as large, band by band, so that the cover of a rim is right to a sixteenth and a large picture needs no large memory."""
    if max(h, w) > 2200:
        made = cv2.resize(_cover(*(round(s * 1600 / max(h, w)) for s in (h, w)), draw), (w, h), interpolation=cv2.INTER_CUBIC)
        # Enlarged a rim would be wide and soft; drawn together it is a clean one again.
        return np.clip((made - 0.5) * max(h, w) / 1600 + 0.5, 0, 1)
    big = np.zeros((h * OVER, w * OVER), np.uint8)
    draw(big, OVER * min(h, w) / 900, (w * OVER / 2, h * OVER / 2))
    return cv2.resize(big, (w, h), interpolation=cv2.INTER_AREA).astype(np.float32) / 255


def _round(points):
    return np.int32(np.rint(points))


def _ball(big, s, at):
    cv2.circle(big, _round(at).tolist(), int(230 * s), 255, -1)


def _vessel(big, s, at):
    x, y = at
    half = [(0, -260), (95, -260), (92, -225), (60, -170), (66, -120), (140, -20), (160, 70), (140, 170), (95, 240), (0, 250)]
    cv2.fillPoly(big, [_round([(x + a * s, y + b * s) for a, b in half] + [(x - a * s, y + b * s) for a, b in reversed(half)])], 255)


def _ring(big, s, at):
    cv2.circle(big, _round(at).tolist(), int(235 * s), 255, -1)
    for n in range(3):
        a = n * 2 * np.pi / 3 + 0.5
        cv2.circle(big, _round((at[0] + 115 * s * np.cos(a), at[1] + 115 * s * np.sin(a))).tolist(), int((40 + 18 * n) * s), 0, -1)


def _wire(big, s, at):
    x, y = at
    thick = max(1, int(3 * s))
    for n in range(7):
        cv2.ellipse(big, _round((x, y - 60 * s)).tolist(), _round((20 * s + 32 * s * n, 190 * s)).tolist(), 0, 0, 360, 255, thick, cv2.LINE_AA)
    cv2.line(big, _round((x, y + 130 * s)).tolist(), _round((x, y + 300 * s)).tolist(), 255, thick * 2)
    cv2.ellipse(big, _round((x, y + 300 * s)).tolist(), _round((120 * s, 22 * s)).tolist(), 0, 0, 360, 255, thick * 2)


def _fur(big, s, at):
    rng = seeded('fur')
    cv2.ellipse(big, _round(at).tolist(), _round((200 * s, 170 * s)).tolist(), 0, 0, 360, 255, -1)
    for a, long, bend in zip(rng.uniform(0, 2 * np.pi, 2600), rng.uniform(25, 75, 2600), rng.uniform(-0.5, 0.5, 2600)):
        t = np.linspace(0, 1, 7)
        r, turn = 1 + t * long / 185, a + bend * t * 0.25
        cv2.polylines(big, [_round(np.column_stack([at[0] + 196 * s * r * np.cos(turn), at[1] + 166 * s * r * np.sin(turn)]))], False, 255, max(1, int(0.9 * s)), cv2.LINE_AA)


def _box(big, s, at):
    x, y = at
    cv2.fillPoly(big, [_round([(x - 240 * s, y - 150 * s), (x + 200 * s, y - 190 * s), (x + 250 * s, y + 160 * s), (x - 210 * s, y + 200 * s)])], 255)


DRAWN = {'ball': _ball, 'vessel': _vessel, 'ring': _ring, 'wire': _wire, 'fur': _fur, 'box': _box, 'glass': _vessel}


def shade_of(alpha, kind, light='left'):
    """How much light falls on each pixel: round things are dark on the far side, and folds run over the cloth of a box."""
    h, w = alpha.shape
    x, y, wide, high = cv2.boundingRect((alpha > 0.5).astype(np.uint8))
    if not wide:
        return np.ones((h, w), np.float32)
    u = (np.arange(w, dtype=np.float32) - x - wide / 2)[None] / (wide / 2)
    v = (np.arange(h, dtype=np.float32) - y - high / 2)[:, None] / (high / 2)
    side = -1 if light == 'left' else 1
    if kind == 'box':
        made = 0.72 + 0.16 * np.sin((u * 1.7 + v * 0.6) * 6) + 0.10 * side * u
    else:
        made = 0.62 + 0.34 * np.clip(side * u * 0.75 - v * 0.55, -1, 1) - 0.12 * np.clip(u * u + v * v - 0.5, 0, 1)
    return np.broadcast_to(np.clip(made, 0.12, 1.0), (h, w)).astype(np.float32)


class Scene:
    """img: the photo. cover: the thing's true alpha. thing: its true colors. ground: what is behind it, without its shadow. dark: how dark its shadow is, 0 to 1."""

    def __init__(self, **own):
        self.__dict__.update(own)

    def __getattr__(self, name):
        if name == 'cut':
            return rgba(self.thing, self.cover)
        raise AttributeError(name)


def cast(alpha, light, strong, soft=1.0):
    """A soft shadow on the floor at the foot of the thing, falling away from the light, and a dark one right under it."""
    h, w = alpha.shape
    x, y, wide, high = cv2.boundingRect((alpha > 0.5).astype(np.uint8))
    way = 1 if light == 'left' else -1
    yy, xx = np.ogrid[:h, :w]
    foot, mid = y + high, x + wide / 2
    far = ((xx - mid - way * wide * 0.28) / (wide * 0.50)) ** 2 + ((yy - foot + high * 0.01) / (high * 0.085)) ** 2
    near = ((xx - mid) / (wide * 0.30)) ** 2 + ((yy - foot + high * 0.01) / (high * 0.03)) ** 2
    made = np.maximum(strong * 0.7 * np.exp(-(far / soft)), strong * np.exp(-near))
    return np.where(made < 0.004, 0, made).astype(np.float32)


def scene(kind, on='plain', h=900, w=1200, color='#b5452f', light='left', shadow=0.0, move=(0, 0), by=1.0, print_on=False):
    """One thing on one ground. `kind` is drawn, or the thing of a sample photo by its short name."""
    back = ground(on, h, w)
    if kind in DRAWN:
        def draw(big, s, at):
            DRAWN[kind](big, s * by, (at[0] + move[0] * big.shape[1], at[1] + move[1] * big.shape[0]))
        cover = _cover(h, w, draw)
        shade = shade_of(cover, kind, light)
        albedo = np.broadcast_to(lin(hexed(color)), (h, w, 3)).copy()
        mark = np.zeros((h, w), np.float32)
        if print_on:
            x, y, wide, high = cv2.boundingRect((cover > 0.5).astype(np.uint8))
            s = high / 400
            letters = np.zeros((h, w), np.uint8)
            cv2.putText(letters, 'FRESH', (int(x + wide * 0.22), int(y + high * 0.58)), cv2.FONT_HERSHEY_DUPLEX, 2.6 * s, 255, max(1, int(7 * s)), cv2.LINE_AA)
            mark = letters.astype(np.float32) / 255
            albedo = albedo * (1 - mark[..., None]) + 0.9 * mark[..., None]
        fine = 1 + 0.03 * smooth(seeded('fine', kind), h, w, 1.5 * max(h, w) / 1200)
        glint = np.zeros((h, w), np.float32)
        if kind in ('ball', 'vessel', 'glass'):
            x, y, wide, high = cv2.boundingRect((cover > 0.5).astype(np.uint8))
            yy, xx = np.ogrid[:h, :w]
            gx = x + wide * (0.33 if light == 'left' else 0.67)
            glint = 0.55 * np.exp(-((xx - gx) / (wide * 0.05)) ** 2 - ((yy - y - high * 0.42) / (high * 0.12)) ** 2)
        thing = shown(albedo * (shade * fine)[..., None] + glint[..., None])
        if kind == 'glass':
            rim = cover - cv2.erode(cover, np.ones((2 * max(1, int(5 * h / 900)) + 1,) * 2))
            cover = cover * np.clip(0.18 + 0.6 * rim + glint, 0, 1)
            thing = np.clip(np.broadcast_to(np.array([0.86, 0.93, 0.92], np.float32), (h, w, 3)) + glint[..., None], 0, 1).astype(np.float32)
    else:
        cover, thing = photo_thing(kind, h, w, move, by)
        albedo = shade = mark = glint = None
    dark = cast(np.minimum(1, cover * (4 if kind == 'glass' else 1)), light, shadow) if shadow else np.zeros((h, w), np.float32)
    lit = back * (1 - dark[..., None])
    made = thing * cover[..., None] + lit * (1 - cover[..., None])
    return Scene(img=rgba(made), cover=cover, thing=thing, ground=back, dark=dark, albedo=albedo, shade=shade, mark=mark, glint=glint, light=light, on=on, name=f'{kind} on {on}', fine=None if albedo is None else fine)


def keyed(kind):
    """The thing of a product photo, told from its even ground by color alone. No tool under test has a say in it: what the tool leaves out would be missing in the truth, too."""
    img = photo(f'sample-product-{kind}.jpg')[..., :3]
    h, w = img.shape[:2]
    lab = cv2.cvtColor(img.astype(np.float32) / 255, cv2.COLOR_RGB2Lab)
    ys, xs = np.mgrid[:h, :w].astype(np.float32)
    u, v = xs / w * 2 - 1, ys / h * 2 - 1
    terms = np.stack([np.ones_like(u), u, v, u * v, u * u, v * v, u ** 3, v ** 3], -1)
    even = (np.abs(u) > 0.9) | (np.abs(v) > 0.9)
    for _ in range(4):
        some = np.flatnonzero(even)[::37]
        fit, *_ = np.linalg.lstsq(terms.reshape(-1, 8)[some], lab.reshape(-1, 3)[some], rcond=None)
        off = lab - terms @ fit
        tint = np.hypot(off[..., 1], off[..., 2])
        even = (tint < 3) & (np.abs(off[..., 0]) < 4)
    # A shadow is the ground with less light: its tint hardly moves.
    on = ((tint > THING_TINT.get(kind, 7)) | (off[..., 0] < -38) | (off[..., 0] > 12)).astype(np.uint8)
    on = cv2.morphologyEx(cv2.morphologyEx(on, cv2.MORPH_OPEN, np.ones((3, 3), np.uint8)), cv2.MORPH_CLOSE, np.ones((5, 5), np.uint8))
    _, parts, stats, _ = cv2.connectedComponentsWithStats(on)
    main = (parts == 1 + stats[1:, 4].argmax()).astype(np.uint8)
    # A small hole is a place of the thing that has the ground's color; a large one is the opening of a handle.
    many, holes, sizes, _ = cv2.connectedComponentsWithStats(1 - main, connectivity=4)
    for n in range(1, many):
        if sizes[n, 4] < 0.002 * h * w:
            main[holes == n] = 1
    return np.dstack([img, main * 255])


THING_TINT = {}


def cut_of(kind):
    return np.array(cg.cutout(photo(f'sample-photo-{kind}.jpg')))


def photo_thing(kind, h, w, move, by):
    """The thing of a sample photo, two pixels narrower than it was found, so that its own rim is clean: laid on a new ground that cover is the truth."""
    key = f'cut {kind}'
    if key not in PHOTOS:
        # The dog's ground is not even, so a tool cuts it out; one that the bench was given is the same for each version of the tools.
        given = f'bench-thing-{kind}.png'
        cut = keyed(kind) if kind != 'dog' else photo(given) if given in names_here() else cut_of(kind)
        on = (cut[..., 3] > 127).astype(np.uint8)
        _, parts, stats, _ = cv2.connectedComponentsWithStats(on)
        main = (parts == 1 + stats[1:, 4].argmax()).astype(np.uint8)
        inner = cv2.erode(main, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (5, 5))).astype(np.float32)
        cover = cv2.GaussianBlur(inner, (0, 0), 0.7)
        if kind == 'dog':
            cover = np.minimum(cut[..., 3] / np.float32(255), cv2.dilate(main, np.ones((9, 9), np.uint8)))
        x, y, wide, high = cv2.boundingRect((cover > 0.02).astype(np.uint8))
        spot = np.s_[y:y + high, x:x + wide]
        PHOTOS[key] = np.dstack([cut[spot][..., :3].astype(np.float32) / 255, cover[spot]])
    own = PHOTOS[key]
    s = by * 0.66 * min(h / own.shape[0], w / own.shape[1])
    flat = own.copy()
    flat[..., :3] *= flat[..., 3:]
    size = max(1, round(own.shape[1] * s)), max(1, round(own.shape[0] * s))
    part = np.clip(cv2.resize(flat, size, interpolation=cv2.INTER_AREA if s < 1 else cv2.INTER_CUBIC), 0, 1)
    left, top = round(w / 2 - size[0] / 2 + move[0] * w), round(h / 2 - size[1] / 2 + move[1] * h)
    page = np.zeros((h, w, 4), np.float32)
    ys, xs = slice(max(0, top), min(h, top + size[1])), slice(max(0, left), min(w, left + size[0]))
    page[ys, xs] = part[ys.start - top:ys.stop - top, xs.start - left:xs.stop - left]
    return page[..., 3], page[..., :3] / np.maximum(page[..., 3:], 1e-4)
