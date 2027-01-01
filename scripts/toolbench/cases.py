"""Each tool of cg on cases whose right answer is known. A case builds its photo, calls the tool, and is judged against the truth: a number from 0 to 100 and whether that is right.
`ok` is what the tool says of itself, held against that: "false fine" and "false alarm" are faults of their own."""
import io
import os

from PIL import Image, ImageCms

NO_OK = 'none'
CASES = {}
SHORT = set()


class Case:
    def __init__(self, tool, name, build, call, judge, expects=None):
        self.tool, self.name, self.build, self.call, self.judge, self.expects = tool, name, build, call, judge, expects


def case(tool, name, build, call, judge, short=False, expects=None):
    """`expects`: the errors that are the right answer, by the names of their classes."""
    CASES[f'{tool} | {name}'] = Case(tool, name, build, call, judge, expects)
    if short:
        SHORT.add(f'{tool} | {name}')


def by_eye(truth, where=None):
    def judge(s, out):
        s.truth = truth(s)
        number, place = eye(s.truth, np.asarray(out), None if where is None else where(s))
        return {'score': number, 'note': '' if place is None else f'worst at {place}'}
    return judge


def checks(*named):
    """Several plain questions; the number is the share of them that hold."""
    def judge(s, out):
        said = [(name, bool(ask(s, out))) for name, ask in named]
        return {'score': 100 * sum(one for _, one in said) / len(said), 'right': all(one for _, one in said), 'note': ', '.join(f'not {name}' for name, one in said if not one)}
    return judge


def grown(mask, by):
    return cv2.dilate((mask > 0.02).astype(np.uint8), np.ones((2 * by + 1,) * 2, np.uint8)).astype(np.float32)


def over_page(cut, page):
    return rgba(cut[..., :3].astype(np.float32) / 255 * (cut[..., 3:] / np.float32(255)) + np.float32(page) * (1 - cut[..., 3:] / np.float32(255)))


# ---- cutout and find ----
def judge_cut(s, out):
    """Laid on a light and a dark page, as the person will see it; and how much of the thing is there at all."""
    s.truth = s.cut
    # The rim of a thing out of a photo is known to a few pixels only, that of a drawn one wholly.
    number, place = eye(s.truth, np.asarray(out), reach=3 if s.albedo is None else 1)
    a, b = np.asarray(out)[..., 3] > 127, s.cover > 0.5
    share = (a & b).sum() / max(1, (a | b).sum())
    return {'score': number, 'note': f'same area {share:.3f}' + ('' if place is None else f', worst at {place}')}


# Real hair is not among them: what its true edge is nobody knows.
CUTS = [
    ('ball on plain', dict(kind='ball', shadow=0.5), True), ('ball on boards', dict(kind='ball', on='boards', shadow=0.5), False),
    ('vessel on lake', dict(kind='vessel', on='lake'), False), ('ring with three holes on plain', dict(kind='ring'), True), ('ring with three holes on boards', dict(kind='ring', on='boards'), False),
    ('wire on plain', dict(kind='wire', color='#303030'), True), ('wire on boards', dict(kind='wire', color='#f0f0f0', on='boards'), False),
    ('fur on plain', dict(kind='fur', color='#8a5a34'), True), ('fur on cloth', dict(kind='fur', color='#c9b49a', on='cloth'), False), ('glass on gradient', dict(kind='glass', on='gradient'), False),
    ('white on white', dict(kind='vessel', color='#f4f4f2', on='white', shadow=0.25), True), ('black on black', dict(kind='vessel', color='#1c1c1f', on='black'), False),
    ('box cut by the border', dict(kind='box', move=(0.36, 0.1), shadow=0.4), False), ('ball cut by the lower border', dict(kind='ball', move=(0, 0.3)), False),
    ('very small, 64 pixels', dict(kind='vessel', h=64, w=64), False), ('12 megapixels, ball on cloth', dict(kind='ball', on='cloth', h=3000, w=4000), False),
    ('thing of 20 pixels in a large photo', dict(kind='ball', by=0.05), False),
    ('the mug on boards', dict(kind='mug', on='boards', shadow=0.5), False), ('the mug on white', dict(kind='mug', on='white', shadow=0.3), False), ('the shoe on plain', dict(kind='shoe', shadow=0.5), False),
    ('the shoe on lake', dict(kind='shoe', on='lake'), False), ('the backpack on black', dict(kind='backpack', on='black'), False), ('the lamp on tiles', dict(kind='lamp', on='tiles'), False),
    ('the lamp on white', dict(kind='lamp', on='white', shadow=0.3), False),
    ('the bowl on gray', dict(kind='bowl', on='gray', shadow=0.4), False), ('the vase on cloth', dict(kind='vase', on='cloth', shadow=0.4), False),
]
for name, how, short in CUTS:
    case('cutout', name, lambda how=how: scene(**how), lambda s: cg.cutout(s.img), judge_cut, short)
case('cutout', 'the mug on its side', lambda: turned(scene('mug', 'plain', shadow=0.4)), lambda s: cg.cutout(s.img), judge_cut)
case('cutout', 'the shoe upside down', lambda: turned(turned(scene('shoe', 'boards'))), lambda s: cg.cutout(s.img), judge_cut)
case('cutout', 'the mug in gray', lambda: grayed(scene('mug', 'plain', shadow=0.4)), lambda s: cg.cutout(s.img), judge_cut)
case('cutout', 'the shoe, whose photo is dark', lambda: darker(scene('shoe', 'plain', shadow=0.4), 0.12), lambda s: cg.cutout(s.img), judge_cut)
case('cutout', 'nothing but ground', lambda: Scene(img=rgba(ground('plain', 900, 1200))), lambda s: cg.cutout(s.img), lambda s, out: {'score': 0, 'note': f'cut something out of bare ground: {out.box}'}, expects=('NothingFound',))
case('cutout', 'nothing but boards', lambda: Scene(img=rgba(ground('boards', 900, 1200))), lambda s: cg.cutout(s.img), lambda s, out: {'score': 0, 'note': f'cut something out of bare boards: {out.box}'}, expects=('NothingFound',))
for name, how in (('ball on boards', dict(kind='ball', on='boards')), ('fur on plain', dict(kind='fur', color='#8a5a34')), ('wire on plain', dict(kind='wire', color='#303030')), ('glass on gradient', dict(kind='glass', on='gradient')), ('the dog on boards', dict(kind='dog', on='boards'))):
    # The colors at the rim alone: who gives the true mask must get the true thing.
    case('cutout with the true mask', name, lambda how=how: scene(**how), lambda s: cg.cutout(s.img, mask=s.cover), judge_cut, name == 'ball on boards')
for name, how in (('fur on plain', dict(kind='fur', color='#8a5a34')), ('fur on cloth', dict(kind='fur', color='#c9b49a', on='cloth'))):
    case('cutout.soft', name, lambda how=how: scene(**how), lambda s: cg.cutout(s.img).soft, lambda s, out: {'score': 0, 'note': '.soft is None'} if out is None else judge_cut(s, out))
for many, name in ((6, 'six pixels too narrow'), (-6, 'six pixels too wide')):
    def own_mask(s, many=many):
        k = np.ones((2 * abs(many) + 1,) * 2, np.uint8)
        return cg.cutout(s.img, mask=cv2.erode(s.cover, k) if many > 0 else cv2.dilate(s.cover, k))
    case('cutout with a wrong mask', name, lambda: scene('ball', 'boards'), own_mask, judge_cut)


def turned(s):
    for name in ('img', 'cover', 'thing', 'ground', 'dark'):
        setattr(s, name, np.ascontiguousarray(np.rot90(getattr(s, name))))
    return s


def grayed(s):
    for name in ('thing', 'ground'):
        setattr(s, name, np.repeat(getattr(s, name) @ np.float32([[0.299], [0.587], [0.114]]), 3, 2))
    s.img = rgba(s.thing * s.cover[..., None] + s.ground * (1 - s.dark[..., None]) * (1 - s.cover[..., None]))
    return s


def darker(s, by):
    s.thing, s.ground = shown(lin(s.thing) * by), shown(lin(s.ground) * by)
    s.img = rgba(s.thing * s.cover[..., None] + s.ground * (1 - s.dark[..., None]) * (1 - s.cover[..., None]))
    return s


def three_things(on='plain'):
    """Three things apart from each other."""
    some = [scene(kind, on, move=(x, 0.1), by=0.42, color=color) for kind, x, color in (('ball', -0.3, '#b5452f'), ('vessel', 0.0, '#2f6b4f'), ('ball', 0.3, '#2f4f9b'))]
    made = some[0].ground.copy()
    for one in some:
        made = one.thing * one.cover[..., None] + made * (1 - one.cover[..., None])
    return Scene(img=rgba(made), covers=[one.cover for one in some], ground=some[0].ground)


def judge_find(s, out):
    def same(a, b):
        return (a & b).sum() / max(1, (a | b).sum())
    best = [max((same(one.mask > 0.5, true > 0.5) for one in out), default=0) for true in s.covers]
    return {'score': 100 * float(np.mean(best)), 'right': min(best) > 0.95 and len(out) == len(s.covers), 'note': f'{len(out)} found for {len(s.covers)}, same area {", ".join(f"{one:.2f}" for one in best)}'}


for on in ('plain', 'boards', 'lake'):
    case('find', f'three things on {on}', lambda on=on: three_things(on), lambda s: cg.find(s.img), judge_find, on == 'plain')
case('find', 'nothing but ground', lambda: Scene(img=rgba(ground('plain', 900, 1200))), lambda s: cg.find(s.img), lambda s, out: {'score': 100 if not out else 0, 'right': not out, 'note': f'{len(out)} found'})

# ---- lay ----
PAGE = '#2f5f6f'


def lay_truth(s, page, shift=(0, 0), by=1):
    flat = np.dstack([s.thing * s.cover[..., None], s.cover])
    if by != 1:
        flat = cv2.resize(flat, None, fx=by, fy=by, interpolation=cv2.INTER_AREA if by < 1 else cv2.INTER_CUBIC)
    made, (h, w) = page.copy(), page.shape[:2]
    x, y = shift
    ys, xs = slice(max(0, y), min(h, y + flat.shape[0])), slice(max(0, x), min(w, x + flat.shape[1]))
    part = flat[ys.start - y:ys.stop - y, xs.start - x:xs.stop - x]
    made[ys, xs] = part[..., :3] + made[ys, xs] * (1 - part[..., 3:])
    return rgba(made)


def box_of(cover):
    x, y, wide, high = cv2.boundingRect((cover >= 0.5).astype(np.uint8))
    return x, y, x + wide, y + high


for name, how in (('fur on tiles', dict(kind='fur', color='#8a5a34')), ('glass on tiles', dict(kind='glass')), ('the dog on tiles', dict(kind='dog')), ('wire on tiles', dict(kind='wire'))):
    case('lay', name, lambda how=how: scene(**how), lambda s: cg.lay(s.cut, rgba(ground('tiles', *s.cover.shape))), by_eye(lambda s: lay_truth(s, ground('tiles', *s.cover.shape))), name.startswith('fur'))
for by in (0.5, 0.13, 1.7):
    def laid(s, by=by):
        return cg.lay(s.cut, rgba(ground('tiles', *s.cover.shape)), at=(300, 200), scale=by)

    def truth(s, by=by):
        x, y, *_ = box_of(s.cover)
        return lay_truth(s, ground('tiles', *s.cover.shape), (round(300 - x * by), round(200 - y * by)), by)
    case('lay', f'the shoe {by} times as large', lambda: scene('shoe'), laid, by_eye(truth))
case('lay', 'over the upper left border', lambda: scene('mug'), lambda s: cg.lay(s.cut, rgba(ground('tiles', *s.cover.shape)), at=(-150, -100)), by_eye(lambda s: lay_truth(s, ground('tiles', *s.cover.shape), (-150 - box_of(s.cover)[0], -100 - box_of(s.cover)[1]))))
case('lay', 'a cut-out with the old ground at its rim', lambda: scene('ball', 'green', color='#e8e2d6'), lambda s: cg.lay(rgba(s.img[..., :3] / np.float32(255), grown(s.cover, 3)), rgba(ground('white', *s.cover.shape))), by_eye(lambda s: lay_truth(s, ground('white', *s.cover.shape))))

# ---- recolor ----


def in_light(s, to, by):
    """The painted thing in so much more light."""
    albedo = lin(hexed(to)) * np.ones_like(s.albedo)
    if s.mark is not None:
        albedo = albedo * (1 - s.mark[..., None]) + 0.9 * s.mark[..., None]
    thing = shown(albedo * (s.shade * s.fine)[..., None] * by + s.glint[..., None])
    return rgba(thing * s.cover[..., None] + s.ground * (1 - s.dark[..., None]) * (1 - s.cover[..., None]))


def judge_color(to):
    """The whole thing is looked at, its rim and its thinnest parts with it: whether its color is the named one, its light and its gleams as they were, and nothing of the old color left."""
    def judge(s, out):
        out, lab = np.asarray(out), lambda p: cv2.cvtColor(p[..., :3].astype(np.float32) / 255, cv2.COLOR_RGB2Lab)
        inside = s.cover > 0.5
        deep = cv2.erode(s.cover, np.ones((9, 9), np.uint8)) > 0.99
        body = deep if deep.sum() > 0.3 * inside.sum() else s.cover > 0.9 if (s.cover > 0.9).sum() > 0.2 * inside.sum() else inside
        made = lab(out)
        # A named color may be that of the cloth in full light, or the one the thing shows as a whole: each light between the two is right, and the nearest one is taken.
        most = max(1.0, 1 / float(np.median(s.shade[body])))
        s.truth = min((in_light(s, to, by) for by in np.geomspace(1, most, 9)), key=lambda one: abs(np.median(lab(one)[body][:, 0]) - np.median(made[body][:, 0])))
        want, was = lab(s.truth), lab(s.img)
        off = np.median(made[body], 0) - np.median(want[body], 0)
        flat = made - want - off * inside[..., None]
        number, said = float(np.clip(100 - 2.5 * np.linalg.norm(off), 0, 100)), []
        rough = float(np.sqrt((cv2.GaussianBlur(flat, (0, 0), 3)[body] ** 2).sum(1)).mean())
        number -= 2 * max(0, rough - 2)
        # How far each pixel is still on the way from the new color to the old one.
        way, much = was - want, np.maximum(1, ((was - want) ** 2).sum(2))
        tells = inside & (much > 15 ** 2)
        if tells.sum() > 0.2 * inside.sum():
            still = np.where(tells, (((made - want) * way).sum(2) / much), 0).astype(np.float32)
            still = cv2.GaussianBlur(still, (0, 0), 1) / np.maximum(0.2, cv2.GaussianBlur(tells.astype(np.float32), (0, 0), 1))
            rim = tells & (cv2.distanceTransform(inside.astype(np.uint8), cv2.DIST_L2, 3) <= 6)
            left = max(float((still[rim] > OLD).mean()) if rim.any() else 0, float((still[tells] > OLD).mean()) * 2)
            if left > OLD_SHARE:
                number = min(number, RIGHT - 5 - 50 * left)
                said.append(f'{left:.0%} of the rim has the old color')
        # Its light: how far the made one goes along with it, 1 wholly and 0 where a flat color was laid on.
        calm = body & (s.glint < 0.02)
        one, two = (cv2.GaussianBlur(part[..., 0] * body, (0, 0), 3)[calm] / np.maximum(0.2, cv2.GaussianBlur(body.astype(np.float32), (0, 0), 3)[calm]) for part in (want, made))
        if one.std() > 1.5:
            goes = float(((one - one.mean()) * (two - two.mean())).mean() / one.var())
            if goes < 0.4:
                number = min(number, RIGHT - 5)
                said.append(f'its light is lost, {goes:.1f} of 1 is there')
        # A piece of it in another tone.
        wide_off = cv2.GaussianBlur(flat, (0, 0), 4)
        # A color that stayed is seen sooner than a little less light.
        odd = ((np.sqrt((wide_off ** 2).sum(2)) > 14) | (np.hypot(wide_off[..., 1], wide_off[..., 2]) > 9)) & body & ~(cv2.dilate((s.glint > 0.02).astype(np.uint8), np.ones((9, 9), np.uint8)) > 0)
        piece = cv2.connectedComponentsWithStats(odd.astype(np.uint8))[2][1:, 4].max(initial=0) / inside.sum()
        if piece > 0.01:
            number = min(number, RIGHT - 5)
            said.append(f'a piece of {piece:.0%} has another tone')
        # A gleam ends softly; one that was pushed to white ends at a line.
        gleam = cv2.dilate((s.glint > 0.03).astype(np.uint8), np.ones((5, 5), np.uint8)) > 0
        gleam &= deep
        if gleam.any():
            steep = [float(np.percentile(np.hypot(cv2.Sobel(one[..., 0], cv2.CV_32F, 1, 0), cv2.Sobel(one[..., 0], cv2.CV_32F, 0, 1))[gleam], 99.5)) / 8 for one in (made, want)]
            if steep[0] > 2.5 * steep[1] + 2:
                number = min(number, RIGHT - 5)
                said.append(f'the gleam ends at a hard line, {steep[0]:.0f} a pixel for {steep[1]:.0f}')
            # And it is there: as much lighter than what lies round it as it should be, or near to that.
            high = [float(np.percentile(one[..., 0][gleam], 95) - np.median(one[..., 0][body & ~gleam])) for one in (made, want)]
            if high[1] > 10 and high[0] < 0.4 * high[1]:
                number = min(number, RIGHT - 5)
                said.append(f'the gleam is gone, {high[0]:.0f} lighter for {high[1]:.0f}')
        beside = int(np.abs(out.astype(int) - s.img)[s.cover == 0].max())
        return {'score': max(0, number), 'note': '; '.join([f'off by L {off[0]:.0f} a {off[1]:.0f} b {off[2]:.0f}, uneven by {rough:.1f}, beside it {beside}', *said]), 'right': number >= RIGHT and beside <= 1}
    return judge


def painted(s, color):
    """The same thing, were it of another color: its light, its fine grain, its gleams and its print stay."""
    return in_light(s, color, 1)


OLD, OLD_SHARE = 0.3, 0.06

for name, how, to, short in (
        ('red ball to blue', dict(kind='ball', color='#b5452f'), '#2f5fb5', True), ('white vessel to navy', dict(kind='vessel', color='#f2f0ea'), '#1b2a4f', False), ('black box to yellow', dict(kind='box', color='#1d1d20'), '#e8c12f', False),
        ('gray box to red', dict(kind='box', color='#808080'), '#c0392b', False), ('navy box to white', dict(kind='box', color='#1b2a4f'), '#f4f4f2', False), ('red box with white print to green', dict(kind='box', color='#b5452f', print_on=True), '#2f7f4f', True),
        ('brown fur to gray', dict(kind='fur', color='#8a5a34'), '#8a8a8a', False), ('red ball on green to blue', dict(kind='ball', on='green', color='#b5452f'), '#2f5fb5', False), ('yellow vessel to black', dict(kind='vessel', color='#e8c12f'), '#1a1a1c', False),
        ('red box to its own red', dict(kind='box', color='#b5452f'), '#b5452f', False), ('red wire to blue', dict(kind='wire', color='#b5452f'), '#2f5fb5', False), ('pastel ball to pink', dict(kind='ball', color='#cfe0d4'), '#f2b8c6', False),
        ('black ball to white', dict(kind='ball', color='#17171a', on='black'), '#f4f4f2', False)):
    case('recolor', name, lambda how=how: scene(**how), lambda s, to=to: cg.recolor(s.img, s.cover, to), judge_color(to), short)


def half_marked(s):
    mask = s.cover.copy()
    mask[:, mask.shape[1] // 2:] = 0
    return cg.recolor(s.img, mask, '#2f5fb5')


case('recolor', 'only the left half was marked: that is told', lambda: scene('ball'), half_marked, judge_color('#2f5fb5'))

# ---- clear ----


NOT_EVEN = ('boards', 'cloth')
"""Grounds of which another piece is as right as the true one. Of a scene there is no other piece: there the true ground alone is surely right, and whether another filling would pass only an eye can say."""


def asked_to_clear(s):
    return s.asked if 'asked' in s.__dict__ else grown(s.cover, 3)


def judge_cleared(s, out):
    s.truth, out = rgba(s.ground), np.asarray(out)
    if 'known' not in s.__dict__:
        s.known, s.others = {}, [rgba(ground(s.on, *s.cover.shape, turn=turn)) for turn in (1, 2, 4, 5)] if s.on in NOT_EVEN else []
    number, place, grain, said = filled(s.img, s.truth, s.others, out, grown(s.cover, 6) > 0, s.cover, asked_to_clear(s) > 0.5, s.known)
    told = {'score': number, 'note': '; '.join([f'grain {grain:.2f} of what it should be' + ('' if place is None else f', worst at {place}'), *said])}
    if s.on == 'lake' and number < RIGHT and not said:
        told |= {'right': None, 'note': told['note'] + '; not the true ground: an eye has to say whether it passes'}
    return told


def clear_case(name, how, short=False, mask=lambda s: grown(s.cover, 3), **more):
    def call(s):
        s.asked = mask(s)
        return cg.clear(s.img, s.asked, **more)
    case('clear', name, lambda: scene(**how), call, judge_cleared, short)


for on in ('plain', 'gradient', 'boards', 'tiles', 'cloth', 'lake', 'white', 'black'):
    clear_case(f'ball on {on}', dict(kind='ball', on=on, by=0.5), on in ('plain', 'boards'))
clear_case('ball with a soft shadow on plain', dict(kind='ball', by=0.5, shadow=0.35), True)
clear_case('ball with a soft shadow on boards', dict(kind='ball', by=0.5, shadow=0.35, on='boards'))
clear_case('a dark shadow that the mask holds, on plain', dict(kind='ball', by=0.5, shadow=0.8), mask=lambda s: np.maximum(grown(s.cover, 3), grown(s.dark, 3)))
clear_case('a dark shadow that the mask holds, on tiles', dict(kind='ball', by=0.5, shadow=0.8, on='tiles'), mask=lambda s: np.maximum(grown(s.cover, 3), grown(s.dark, 3)))
clear_case('wire on boards', dict(kind='wire', on='boards', by=0.6))
clear_case('a thing at the border, on plain', dict(kind='ball', by=0.6, move=(0.42, 0.3)))
clear_case('a thing at the border, on lake', dict(kind='ball', by=0.6, move=(0.42, 0.3), on='lake'))
clear_case('a thing that fills half of the photo, on gradient', dict(kind='ball', by=1.25, on='gradient'))
clear_case('the mask six pixels too narrow, on plain', dict(kind='ball', by=0.5), mask=lambda s: cv2.erode(s.cover, np.ones((13, 13), np.uint8)))
clear_case('a speck on cloth', dict(kind='ball', by=0.03, on='cloth'))


def lettered(on):
    back = ground(on, 900, 1200)
    ink = np.zeros((900, 1200), np.uint8)
    cv2.putText(ink, 'SUMMER SALE', (190, 480), cv2.FONT_HERSHEY_DUPLEX, 3.6, 255, 11, cv2.LINE_AA)
    ink = ink.astype(np.float32) / 255
    return Scene(img=rgba(back * (1 - ink[..., None]) + 0.97 * ink[..., None]), ground=back, cover=ink, on=on)


def clear_letters(s):
    s.asked = grown(s.cover, 2)
    return cg.clear(s.img, s.asked, shadow=False)


for on in ('boards', 'cloth', 'lake', 'gradient'):
    case('clear', f'white letters on {on}', lambda on=on: lettered(on), clear_letters, judge_cleared)

# ---- shadow ----


STEEP = 600
"""So many pixels, of a picture 1200 wide, on which a shadow grows by an eighth of its strength are a line along it that an eye sees."""


def judge_shadow(s, out):
    """No picture is the only right one, and whether a shadow is good an eye has to say. What is surely wrong is said here: one to the side of the light, none at the foot, one with a hard line or a color, and a thing that was changed."""
    out = np.asarray(out)
    page = ground('white', *s.cover.shape)
    dark = 1 - out[..., :3].astype(np.float32).mean(2) / 255 / np.maximum(0.01, page.mean(2))
    dark[s.cover > 0.01] = 0
    x0, y0, x1, y1 = box_of(s.cover)
    # As far to both sides as the nearer border leaves room.
    middle = (x0 + x1) // 2
    room = min(middle, dark.shape[1] - middle)
    left, right = (float(np.clip(dark[:, one], 0, 1).sum()) for one in (np.s_[middle - room:middle], np.s_[middle:middle + room]))
    falls = right > left * 1.15 if s.light == 'left' else left > right * 1.15
    soft = cv2.GaussianBlur(dark, (0, 0), 1.5)
    # Beside a thing that stands near the border its shadow may run out of the picture, far from one it may not.
    wide = 0.7 * (x1 - x0)
    rim = max(float(np.abs(soft[line]).max()) for line, room in ((np.s_[0], y0), (np.s_[:, 0], x0), (np.s_[:, -1], dark.shape[1] - x1)) if room > wide or line == np.s_[0])
    foot = float(soft[min(len(soft) - 1, y1 - 2):y1 + 12, x0:x1].max(initial=0))
    solid = s.cover > 0.995
    thing = int(np.abs(out[solid].astype(int) - s.img[solid]).max(initial=0))
    # Under the foot a shadow is sharp, away from it its border is not to be seen as a line.
    away = cv2.distanceTransform((s.cover <= 0.01).astype(np.uint8), cv2.DIST_L2, 3) > 10 * dark.shape[1] / 1200
    slope = np.hypot(cv2.Sobel(soft, cv2.CV_32F, 1, 0), cv2.Sobel(soft, cv2.CV_32F, 0, 1))[away] / 8
    steep = int((slope > max(0.015, 0.12 * float(soft[away].max(initial=0)))).sum() * (1200 / dark.shape[1]) ** 2)
    # The page is white and the light without color, so its shadow is gray.
    tint = (out[..., :3].max(2).astype(int) - out[..., :3].min(2))[(s.cover == 0) & (dark > 0.05)]
    colored = float((tint > 12).mean()) if tint.size else 0
    told = checks(('falls away from the light', lambda *_: falls), ('dark at the foot', lambda *_: foot > 0.15), ('gone before the border', lambda *_: rim < 0.03), ('ends softly', lambda *_: steep < STEEP), ('gray', lambda *_: colored < 0.02), ('the thing is as it was', lambda *_: thing <= 2))(s, out)
    return told | {'right': None if told['right'] else False,
        'note_more': f'left {left:.0f} right {right:.0f} foot {foot:.2f} rim {rim:.2f} steep {steep} thing {thing}'}


for name, how, short in (('ball, light from the left', dict(kind='ball', shadow=0.5), True), ('ball, light from the right', dict(kind='ball', shadow=0.5, light='right'), False), ('vessel, light from the right', dict(kind='vessel', shadow=0.5, light='right', by=0.8), False),
                         ('box, light from the left', dict(kind='box', shadow=0.5, by=0.8), False), ('wire, light from the left', dict(kind='wire', shadow=0.3, by=0.8), False), ('ball, near the border', dict(kind='ball', shadow=0.5, by=0.6, move=(0.35, 0.1)), False),
                         ('black vessel, light from the left', dict(kind='vessel', color='#1c1c1f', shadow=0.5, by=0.8), False)):
    case('shadow', name, lambda how=how: scene(**how), lambda s: cg.shadow(s.img, cg.cutout(s.img, mask=s.cover), ground=rgba(ground('white', *s.cover.shape))), judge_shadow, short)


def judge_own(s, out):
    out = np.asarray(out)
    want, got = (rgba(ground('white', *s.cover.shape) * (1 - one[..., None])) for one in (s.dark * (1 - np.minimum(1, s.cover)), out[..., 3] / np.float32(255) * (1 - np.minimum(1, s.cover))))
    number, place = eye(want, got)
    return {'score': number, 'note': '' if place is None else f'worst at {place}'}


for on in ('plain', 'white', 'gradient', 'boards', 'cloth'):
    case('shadow, the own one', f'ball on {on}', lambda on=on: scene('ball', on, shadow=0.5, by=0.8), lambda s: cg.shadow(s.img, s.cover, kind='own'), judge_own)
case('shadow, the own one', 'none in the photo', lambda: scene('ball', 'plain', by=0.8), lambda s: cg.shadow(s.img, s.cover, kind='own'), judge_own, expects=('NothingFound',))

# ---- light ----


def lamp(s, tint, by):
    """The photo as another lamp, or a shorter exposure, would have it."""
    s.good, s.lamp = s.img, (tint, by)
    s.img = rgba(shown(lin(s.img[..., :3] / np.float32(255)) * np.float32(tint) * by))
    return s


def parts_of(s):
    """The thing and its ground. A tool may do right by the one and not by the other, and the larger one must not hide it."""
    return {'the thing': (s.cover > 0.9).astype(np.float32), 'the ground': (s.cover < 0.01).astype(np.float32)}


def by_tone(s, out, light=True):
    """Held against the photo in good light, and against all that can be had back from the taken one, whose lights may be burnt: the nearer of the two counts."""
    (tint, by), out, told = s.lamp, np.asarray(out), []
    for like in (s.good, rgba(shown(lin(s.img[..., :3] / np.float32(255)) / np.float32(tint) / by))):
        number, note = tone(like, out, light), []
        for name, part in parts_of(s).items():
            its = tone(like, out, light, part)
            # In a dark picture half of the light is but a few steps, and yet half.
            more = float(np.log2((lin(out[..., :3] / np.float32(255)).mean(2) * part).sum() / (lin(like[..., :3] / np.float32(255)).mean(2) * part).sum()))
            if light and abs(more) > 0.6:
                its = min(its, RIGHT - 5)
            number = min(number, its)
            note.append(f'{name} {its:.0f}' + (f' at {2 ** more:.1f} times its light' if light and abs(more) > 0.3 else ''))
        told.append((number, ', '.join([*note, f'before {tone(like, s.img, light):.0f}']), like))
    number, note, s.truth = max(told, key=lambda one: one[0])
    return {'score': number, 'note': note}


def by_tint(s, out):
    """Where the person names a place as white that is gray, more light is what was asked for: the lamp alone counts."""
    # A color that gets more light gets stronger, too: both are held against each other at the same light.
    bright = lin(np.asarray(out)[..., :3] / np.float32(255))
    return by_tone(s, rgba(shown(bright * float(lin(s.good[..., :3] / np.float32(255)).mean() / bright.mean()))), light=False)


for name, how, tint, by, call, short in (
        ('a dark photo of the mug', dict(kind='mug', shadow=0.4), (1, 1, 1), 0.25, lambda s: cg.relight(s.img), True), ('a dark photo of the black bag on black, rightly dark', dict(kind='backpack', on='black'), (1, 1, 1), 1, lambda s: cg.relight(s.img), False),
        ('a good photo stays', dict(kind='shoe', shadow=0.4), (1, 1, 1), 1, lambda s: cg.relight(s.img), False), ('a yellow lamp, white named', dict(kind='mug', on='white', shadow=0.3), (1, 0.82, 0.5), 1, lambda s: cg.relight(s.img, white=(10, 10, 200, 200)), True),
        ('a blue lamp, white named', dict(kind='shoe', on='white', shadow=0.3), (0.6, 0.8, 1), 1, lambda s: cg.relight(s.img, white=(10, 10, 200, 200)), False), ('a yellow lamp on gray paper, white named by a mask', dict(kind='bowl', on='gray'), (1, 0.8, 0.5), 1, lambda s: cg.relight(s.img, white=(s.cover == 0)), False),
        ('a very dark photo', dict(kind='shoe'), (1, 1, 1), 0.04, lambda s: cg.relight(s.img), False)):
    case('relight', name, lambda how=how, tint=tint, by=by: lamp(scene(**how), tint, by), call, by_tint if 'gray paper' in name else by_tone, short)
for name, tint, by in (('dark', (1, 1, 1), 0.4), ('warm and dark', (1, 0.85, 0.6), 0.6), ('cold', (0.7, 0.88, 1), 1), ('too light', (1, 1, 1), 1.7)):
    case('match', f'the same scene taken {name}', lambda tint=tint, by=by: lamp(scene('shoe', 'boards', shadow=0.4), tint, by), lambda s: cg.match(s.img, s.good[:-4]), by_tone, name == 'dark')

# On an even ground the lamp can be read off it, on boards it cannot.
for name, tint, by in (('dark', (1, 1, 1), 0.4), ('warm and dark', (1, 0.85, 0.6), 0.6), ('cold', (0.7, 0.88, 1), 1), ('under a strong yellow lamp', (1, 0.7, 0.3), 1), ('too light', (1, 1, 1), 1.6)):
    case('match', f'the same scene on plain, taken {name}', lambda tint=tint, by=by: lamp(scene('shoe', 'plain', shadow=0.4), tint, by), lambda s: cg.match(s.img, s.good), by_tone)
case('match with a thing', 'the same scene on plain, taken warm and dark', lambda: lamp(scene('shoe', 'plain', shadow=0.4), (1, 0.85, 0.6), 0.6), lambda s: cg.match(s.img, s.good, thing=s.cover), by_tone)


def other_ground(s, out):
    """The thing keeps its colors, and behind it is the plain ground of the other photo."""
    out, like = np.asarray(out), rgba(ground('green', 900, 1200))
    solid, far = cv2.erode(s.cover, np.ones((5, 5), np.uint8)) > 0.99, cv2.dilate(np.maximum(s.cover, s.dark), np.ones((161, 161), np.uint8)) == 0
    kept = float(np.abs(out[solid].astype(int) - s.img[solid]).mean())
    off = float(np.abs(out[far].astype(float).mean(0) - like[far].astype(float).mean(0)).max())
    # Right round its upper half, where no shadow falls, there is the new ground and no trace of the old one.
    ring = (cv2.dilate((s.cover > 0).astype(np.uint8), np.ones((7, 7), np.uint8)) > 0) & (s.cover == 0) & (s.dark < 0.004)
    ring[(box_of(s.cover)[1] + box_of(s.cover)[3]) // 2:] = False
    trace = float((np.abs(out[ring][:, :3].astype(int) - like[ring][:, :3]).max(1) > 24).mean()) if ring.any() else 0
    return {'score': max(0, 100 - 4 * kept - 2 * max(0, off - 3) - 300 * max(0, trace - 0.02)), 'note': f'the thing is off by {kept:.1f}, the ground by {off:.1f} of 255, old ground on {trace:.0%} of the line round it'}


case('match with a thing', 'the vase before green', lambda: scene('vase', 'plain', shadow=0.4), lambda s: cg.match(s.img, rgba(ground('green', 900, 1200)), thing=s.cover), other_ground)
case('match with a thing', 'the dog before green', lambda: scene('dog', 'plain'), lambda s: cg.match(s.img, rgba(ground('green', 900, 1200)), thing=s.cover), other_ground)


def seen_light(s, shade=None):
    """The light as `shading_of` tells it: how many times higher or lower the values of the picture are, for that is what is laid on a new cloth. Half the light is not half the value."""
    own = np.median(s.albedo[s.cover > 0.99], 0) @ np.float32([0.2126, 0.7152, 0.0722])
    return shown(own * (s.shade if shade is None else shade)) / shown(own)


def judge_shading(s, out):
    solid = cv2.erode(s.cover, np.ones((9, 9), np.uint8)) > 0.99
    want, got = seen_light(s)[solid], np.asarray(out)[solid]
    same = float(np.corrcoef(want, got)[0, 1])
    ratio = got / want
    off = float(np.abs(ratio / np.median(ratio) - 1).mean())
    return {'score': max(0, 100 - 600 * off), 'note': f'goes along {same:.3f}, off by {off:.1%}'}


for name, how in (('folds of a red box', dict(kind='box')), ('a white ball', dict(kind='ball', color='#f0f0ee')), ('a black box', dict(kind='box', color='#1d1d20')), ('a box with a print', dict(kind='box', print_on=True))):
    case('shading_of', name, lambda how=how: scene(**how), lambda s: cg.shading_of(s.img, s.cover), judge_shading)
case('apply_shading', 'a red box gets a green cloth', lambda: scene('box'), lambda s: cg.apply_shading('#2f7f4f', cg.shading_of(s.img, s.cover), s.img, s.cover), judge_color('#2f7f4f'))
case('apply_shading', 'a navy box gets a white cloth', lambda: scene('box', color='#1b2a4f'), lambda s: cg.apply_shading('#f4f4f2', cg.shading_of(s.img, s.cover), s.img, s.cover), judge_color('#f4f4f2'))
