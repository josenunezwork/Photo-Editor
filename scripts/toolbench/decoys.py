"""The judges on trial. Each kind of row has pictures that are plainly wrong (the photo handed back, the thing still there, a plain patch, a hard shadow, the old color at the rim, a tint left on), and where the right answer
is known that one, too. A row counts only if its judge calls each of the first wrong and the second right, on the very scene of the row: else it stands in the table as not proven, and the bench ends with an error."""
DECOYS = {}


def decoys(begins, wrong, good=lambda s: ()):
    """For all rows whose name begins so; the longest beginning that fits is taken. Both give (name, what a tool could have made) of a scene."""
    DECOYS[begins] = wrong, good


def verdict(told):
    return told.get('right', told['score'] >= RIGHT)


def is_seen(one, other):
    """A decoy that differs from the right one by next to nothing on this ground says nothing about the judge. This asks for plain numbers and not for the eye that is on trial."""
    if not (isinstance(one, np.ndarray) and isinstance(other, np.ndarray)) or one.ndim != 3 or one.shape != other.shape:
        return True
    apart = np.maximum(*(np.abs(over_page(one, page).astype(int) - over_page(other, page)).max(2) for page in ((1, 1, 1), (0, 0, 0))))
    return (apart > 20).sum() > 120 * max(0.5, max(one.shape[:2]) / 1600) ** 2


def prove(name, c, s):
    """What speaks against this row: nothing, or the decoys that its judge took for right."""
    if c.expects:
        # Nothing but the error that was asked for is right here.
        return []
    begins = max((one for one in DECOYS if name.startswith(one)), key=len, default=None)
    if begins is None:
        return ['it has no decoys']
    (wrong, good), against, tried = DECOYS[begins], [], 0
    right = [(one, made) for one, made in good(s)]
    for one, made in wrong(s):
        if made is None:
            continue
        if right and not is_seen(made, right[0][1]):
            continue
        tried += 1
        try:
            if verdict(c.judge(s, made)):
                against.append(f'{one} passes')
        except Exception as error:
            against.append(f'the judge breaks on it: {one} ({type(error).__name__}: {str(error)[:120]})')
    for one, made in right:
        told = c.judge(s, made)
        if verdict(told) is not None and not verdict(told):
            against.append(f'{one} is refused ({told["score"]:.0f}, {told.get("note", "")})')
    return against if tried else [*against, 'no decoy differs from the right one here']


# ---- what can be wrong with any picture ----


def middle_of(p):
    ys, xs = np.nonzero(p[..., 3] > 200)
    n = np.argmin((ys - ys.mean()) ** 2 + (xs - xs.mean()) ** 2) if len(ys) else 0
    return (int(ys[n]), int(xs[n])) if len(ys) else (p.shape[0] // 2, p.shape[1] // 2)


def lit(p, tint, by=1.0):
    made = p.copy()
    made[..., :3] = np.rint(shown(lin(p[..., :3] / np.float32(255)) * np.float32(tint) * by) * 255)
    return made


def patch(p, share=0.1):
    """A plain piece in another tone in the middle of what there is."""
    made, (y, x), side = p.copy(), middle_of(p), max(4, int(share * max(p.shape[:2]) / 2))
    spot = np.s_[max(0, y - side):y + side, max(0, x - side):x + side]
    mean = p[spot][..., :3].reshape(-1, 3).mean(0)
    made[spot][..., :3] = np.where(mean > 128, mean - 60, mean + 60)
    return made


def moved(p, by=0.012):
    return np.roll(p, max(3, round(by * max(p.shape[:2]))), 1)


def any_picture(truth, was=None):
    def wrong(s):
        p = np.asarray(truth(s))
        yield 'a tint left on', lit(p, (1, 0.8, 0.5))
        yield 'half of the light', lit(p, (1, 1, 1), 0.45)
        yield 'a plain patch', patch(p)
        yield 'all moved aside', moved(p)
        yield 'a soft picture', cv2.GaussianBlur(p, (0, 0), 5 * max(0.5, max(p.shape[:2]) / 1600))
        if was is not None:
            yield 'the picture as it was', np.asarray(was(s))
    return wrong, lambda s: [('the right one', np.asarray(truth(s)))]


# ---- cut-outs ----


def scaled_by(s, pixels):
    return max(2, round(pixels * max(s.cover.shape) / 1200))


def with_cover(s, cover, photo=True):
    return np.dstack([(s.img if photo else s.cut)[..., :3], np.rint(np.clip(cover, 0, 1) * 255).astype(np.uint8)])


def bitten(s):
    """A round piece out of its outline."""
    made, cover = s.cut.copy(), s.cover
    ys, xs = np.nonzero(cover > 0.5)
    n = np.argmax(xs + 0.3 * ys)
    x0, _, x1, _ = box_of(cover)
    yy, xx = np.ogrid[:cover.shape[0], :cover.shape[1]]
    made[(yy - ys[n]) ** 2 + (xx - xs[n]) ** 2 < max(4, 0.13 * (x1 - x0)) ** 2] = 0
    return made


def wrong_cuts(s):
    yield 'nothing was cut', s.img
    yield 'nothing at all', np.zeros_like(s.img)
    yield 'the old ground all round it', with_cover(s, grown(s.cover, scaled_by(s, 7)))
    yield 'a piece is missing', bitten(s)
    yield 'too narrow', with_cover(s, cv2.erode(s.cover, np.ones((2 * scaled_by(s, 7) + 1,) * 2, np.uint8)))
    yield 'half clear', with_cover(s, s.cover * 0.5, False)
    filled_in = s.cover.copy()
    lines, _ = cv2.findContours((s.cover > 0.5).astype(np.uint8), cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)
    cv2.drawContours(filled_in, lines, -1, 1, -1)
    if ((filled_in > 0.5) & (s.cover <= 0.5)).sum() > 0.01 * (s.cover > 0.5).sum():
        yield 'its holes are filled', with_cover(s, np.maximum(filled_in, s.cover))


def footless(cover):
    cover = cover.copy()
    cover[int(np.quantile(np.nonzero(cover > 0.5)[0], 0.92)):] = 0
    return cover


decoys('cutout', wrong_cuts, lambda s: [('the right one', s.cut)])
decoys('find', lambda s: [('nothing found', [])] + ([('one is missing', [Scene(mask=one) for one in s.covers[:-1]]), ('all as one', [Scene(mask=np.max(s.covers, 0))] * len(s.covers)), ('two too many', [Scene(mask=one) for one in (*s.covers, s.covers[0], s.covers[1])]), ('the foot of each is missing', [Scene(mask=footless(one)) for one in s.covers]), ('one twice and one missing', [Scene(mask=one) for one in (s.covers[0], s.covers[0], s.covers[2])]), ('each with a rim of ground', [Scene(mask=grown(one, 4)) for one in s.covers])]), lambda s: [('the right ones', [Scene(mask=one) for one in s.covers])])
decoys('find | nothing but ground', lambda s: [('something was found', [Scene(mask=np.ones(s.img.shape[:2], np.float32))])], lambda s: [('nothing found', [])])

# ---- laid, and made larger ----
tiles_for = lambda s: rgba(ground('tiles', *s.cover.shape))


def laid_truth(name):
    if name == 'over the upper left border':
        return lambda s: lay_truth(s, ground('tiles', *s.cover.shape), (-150 - box_of(s.cover)[0], -100 - box_of(s.cover)[1]))
    if 'times as large' in name:
        by = float(name.split()[2])
        return lambda s: lay_truth(s, ground('tiles', *s.cover.shape), (round(300 - box_of(s.cover)[0] * by), round(200 - box_of(s.cover)[1] * by)), by)
    if name.startswith('a cut-out with the old ground'):
        return lambda s: lay_truth(s, ground('white', *s.cover.shape))
    return lambda s: lay_truth(s, ground('tiles', *s.cover.shape))


for name in [one.split(' | ')[1] for one in CASES if one.startswith('lay | ')]:
    decoys(f'lay | {name}', *any_picture(laid_truth(name), (lambda s: rgba(ground('white', *s.cover.shape))) if 'old ground' in name else tiles_for))

# ---- color ----


def gleams(s, to):
    """Whether the thing has a gleam that is seen on its new color."""
    return s.glint.max() > 0.05 and lin(hexed(to)).mean() < 0.5


def wrong_colors(to):
    def wrong(s):
        right, inside = painted(s, to), s.cover > 0.5
        yield 'the photo handed back', s.img
        rim = s.img.copy()
        deep = cv2.erode(s.cover, np.ones((2 * scaled_by(s, 4) + 1,) * 2, np.uint8)) > 0.99
        rim[deep] = right[deep]
        yield 'the old color all round its rim', rim
        half = right.copy()
        half[:, :(box_of(s.cover)[0] + box_of(s.cover)[2]) // 2] = s.img[:, :(box_of(s.cover)[0] + box_of(s.cover)[2]) // 2]
        yield 'half of it', half
        yield 'the color without any light on it', rgba(hexed(to) * s.cover[..., None] + s.ground * (1 - s.dark[..., None]) * (1 - s.cover[..., None]))
        yield 'the ground with it', rgba(right[..., :3] / np.float32(255) * (1 - 0.3 * (1 - s.cover[..., None])) + 0.3 * (1 - s.cover[..., None]) * hexed(to))
        yield 'its gleam is gone', rgba(shown(lin(hexed(to)) * (1 - s.mark[..., None] if s.mark is not None else 1) * (s.shade * s.fine)[..., None] + (0.9 * s.mark * s.shade * s.fine)[..., None] * (s.mark is not None)) * s.cover[..., None] + s.ground * (1 - s.dark[..., None]) * (1 - s.cover[..., None])) if gleams(s, to) else None
        spot = np.zeros(s.cover.shape, np.uint8)
        x0, y0, x1, y1 = box_of(s.cover)
        cv2.circle(spot, (int(x0 + 0.72 * (x1 - x0)), int(y0 + 0.8 * (y1 - y0))), int(0.07 * (x1 - x0)), 1, -1)
        left = right.copy()
        left[(spot > 0) & inside] = s.img[(spot > 0) & inside]
        yield 'a spot of the old color', left
        yield 'every second stripe is the old one', np.where((np.arange(s.img.shape[1]) // 90 % 2 == 0)[None, :, None], right, s.img)
        if s.mark is not None and s.mark.max() > 0.5:
            bare = shown(lin(hexed(to)) * (s.shade * s.fine)[..., None] + s.glint[..., None])
            yield 'the print is painted over', rgba(bare * s.cover[..., None] + s.ground * (1 - s.dark[..., None]) * (1 - s.cover[..., None]))
            pale = lin(hexed(to)) * (1 - s.mark[..., None]) + (0.5 * lin(hexed(to)) + 0.3) * s.mark[..., None]
            yield 'the print took on the color', rgba(shown(pale * (s.shade * s.fine)[..., None] + s.glint[..., None]) * s.cover[..., None] + s.ground * (1 - s.dark[..., None]) * (1 - s.cover[..., None]))
        other = hexed(to)[[1, 2, 0]]
        yield 'another color', painted(s, '#%02x%02x%02x' % tuple(int(v) for v in np.rint(other * 255)))
        if inside.any():
            yield 'a plain patch', patch(np.where(inside[..., None], right, np.uint8([0, 0, 0, 0]))) * inside[..., None] + right * ~inside[..., None]
    return wrong, lambda s: [('the right one', painted(s, to)), ('the right one in full light', in_light(s, to, 1 / float(np.median(s.shade[s.cover > 0.5]))))]


TO = {'red ball to blue': '#2f5fb5', 'white vessel to navy': '#1b2a4f', 'black box to yellow': '#e8c12f', 'gray box to red': '#c0392b', 'navy box to white': '#f4f4f2', 'red box with white print to green': '#2f7f4f', 'brown fur to gray': '#8a8a8a', 'red ball on green to blue': '#2f5fb5',
      'yellow vessel to black': '#1a1a1c', 'red box to its own red': '#b5452f', 'red wire to blue': '#2f5fb5', 'pastel ball to pink': '#f2b8c6', 'black ball to white': '#f4f4f2', 'only the left half was marked': '#2f5fb5'}
for name, to in TO.items():
    decoys(f'recolor | {name}', *wrong_colors(to))
decoys('apply_shading | a red box', *wrong_colors('#2f7f4f'))
decoys('apply_shading | a navy box', *wrong_colors('#f4f4f2'))

# ---- places that were cleared ----


def still_there(s, share):
    g, cover = rgba(s.ground).astype(np.float32), s.cover[..., None] * share
    g[..., :3] = s.img[..., :3] * cover + g[..., :3] * (1 - cover)
    return np.rint(g).astype(np.uint8)


def wrong_fillings(s):
    hole, right = asked_to_clear(s) > 0.5, rgba(s.ground)
    yield 'the photo handed back', s.img
    yield 'a fifth of it still there', still_there(s, 0.2)
    yield 'a third of it still there', still_there(s, 0.33)
    around = (cv2.dilate(hole.astype(np.uint8), np.ones((31, 31), np.uint8)) > 0) & ~hole
    for name, color in (('a plain patch', right[around].mean(0)), ('a patch a little too light', right[around].mean(0) + [14, 14, 14, 0])):
        made = right.copy()
        made[hole] = np.clip(color, 0, 255)
        yield name, made
    made = right.copy()
    made[hole] = np.roll(right, (right.shape[0] // 3, right.shape[1] // 5), (0, 1))[hole]
    yield 'a patch from elsewhere with a hard border', made
    yield 'a tenth of it still there', still_there(s, 0.1)
    if s.on == 'boards':
        soft = cv2.GaussianBlur(grown(s.cover, 6).astype(np.float32), (0, 0), 3)[..., None]
        yield 'a piece from beside with a soft border', np.rint(right * (1 - soft) + np.roll(right, (37, 60), (0, 1)) * soft).astype(np.uint8)
        # The boards are 110 wide where the photo is 1200: the one that runs through the middle of the thing.
        wide, rows = 110 * max(s.cover.shape) / 1200, np.arange(s.cover.shape[0])
        x0, y0, x1, y1 = box_of(s.cover)
        its = (grown(s.cover, 6) > 0) & (rows // wide == (y0 + y1) / 2 // wide)[:, None]
        made = right.copy()
        made[its, :3] = np.rint(made[its, :3] * 0.86).astype(np.uint8)
        yield 'one board darker', made
    edge = (s.cover > 0.5).astype(np.uint8)
    line = cv2.GaussianBlur((cv2.dilate(edge, np.ones((3, 3), np.uint8)) - cv2.erode(edge, np.ones((3, 3), np.uint8))).astype(np.float32), (0, 0), 0.8)[..., None] * 0.35
    yield 'a thin dark outline of it', rgba(right[..., :3] / np.float32(255) * (1 - line) + line * 0.16)
    if s.__dict__.get('glint') is not None and s.glint.max() > 0.3:
        gleam = (s.glint / s.glint.max())[..., None] * 0.8
        yield 'its gleam still there', rgba(s.ground * (1 - gleam) + gleam)
    made = right.copy()
    made[hole] = cv2.GaussianBlur(right, (0, 0), 9)[hole]
    yield 'a soft patch', made
    if s.__dict__.get('dark') is not None and s.dark.max() > 0.1:
        yield 'its shadow still there', rgba(s.ground * (1 - s.dark[..., None]))


def right_fillings(s):
    right = rgba(s.ground)
    yield 'the right one', right
    if s.on in NOT_EVEN:
        saved = cv2.imencode('.jpg', right[..., 2::-1], [cv2.IMWRITE_JPEG_QUALITY, 92])[1]
        yield 'the right one, saved as jpg', np.dstack([cv2.imdecode(saved, cv2.IMREAD_COLOR)[..., ::-1], right[..., 3]])
        # Another piece of this ground, going over into the true one without a border.
        soft = cv2.GaussianBlur((cv2.dilate(asked_to_clear(s), np.ones((31, 31), np.uint8)) > 0.5).astype(np.float32), (0, 0), 6).clip(0, 1)[..., None]
        # What all pieces share, the boards and the weave, stays as it is. Of what is by chance half of each would be too little: those shares are taken by their squares.
        shared = np.mean([ground(s.on, *s.cover.shape, turn=turn) for turn in range(4, 16)], 0)
        other = ground(s.on, *s.cover.shape, turn=3)
        yield 'another piece of the same ground', rgba(shared + (s.ground - shared) * np.sqrt(1 - soft) + (other - shared) * np.sqrt(soft))


decoys('clear', wrong_fillings, right_fillings)

# ---- shadows ----


def on_white(s, dark):
    page = ground('white', *s.cover.shape) * (1 - np.clip(dark, 0, 1)[..., None])
    return rgba(s.thing * s.cover[..., None] + page * (1 - s.cover[..., None]))


def hard_ellipse(s, way):
    x0, y0, x1, y1 = box_of(s.cover)
    m = np.zeros(s.cover.shape, np.uint8)
    cv2.ellipse(m, ((x0 + x1) // 2 + way * (x1 - x0) // 5, min(y1, m.shape[0] - 10)), (max(8, (x1 - x0) // 2), max(6, (y1 - y0) // 14)), 0, 0, 360, 1, -1)
    return m.astype(np.float32) * 0.5


def wrong_shadows(s):
    way = 1 if s.light == 'left' else -1
    yield 'no shadow', on_white(s, np.zeros_like(s.cover))
    yield 'a hard gray ellipse', on_white(s, hard_ellipse(s, way))
    yield 'a pale ellipse, and hard', on_white(s, hard_ellipse(s, way) * 0.4)
    yield 'to the side of the light', on_white(s, cast(s.cover, 'right' if s.light == 'left' else 'left', 0.6))
    yield 'a shadow that floats below it', on_white(s, np.roll(cast(s.cover, s.light, 0.6), round(0.2 * s.cover.shape[0]), 0))
    yield 'a shadow over all of the page', on_white(s, np.full_like(s.cover, 0.3))
    yield 'a shadow with a color', rgba(s.thing * s.cover[..., None] + (ground('white', *s.cover.shape) * (1 - cast(s.cover, s.light, 0.6)[..., None]) + hexed('#c020b0') * cast(s.cover, s.light, 0.6)[..., None]) * (1 - s.cover[..., None]))
    yield 'the thing got dark', rgba(on_white(s, cast(s.cover, s.light, 0.6))[..., :3] / np.float32(255) * (1 - 0.3 * s.cover[..., None]))


decoys('shadow | ', wrong_shadows, lambda s: [('a soft one', on_white(s, cast(s.cover, s.light, 0.6)))])


def layer(dark):
    return np.dstack([np.zeros((*dark.shape, 3), np.uint8), np.rint(np.clip(dark, 0, 1) * 255).astype(np.uint8)])


decoys('shadow, the own one', lambda s: [('no shadow', layer(s.dark * 0)), ('a hard gray ellipse', layer(hard_ellipse(s, 1))), ('to the other side', layer(cast(s.cover, 'right', 0.5))), ('all of the ground', layer(np.full_like(s.dark, 0.25))), ('twice as dark', layer(s.dark * 2))], lambda s: [('the right one', layer(s.dark))])


def page_and_thing(s):
    page = s.__dict__.get('page', rgba(ground('gradient', *s.cover.shape)))
    return page, lay_truth(s, page[..., :3] / np.float32(255))


decoys('shadow | the page was given', lambda s: [('the thing is not there', page_and_thing(s)[0]), ('the thing is half clear', np.rint(page_and_thing(s)[0] * 0.5 + page_and_thing(s)[1] * 0.5).astype(np.uint8))], lambda s: [('the right one', page_and_thing(s)[1])])
DECOYS['shadow | a page of the color'] = DECOYS['shadow | the page was given']
decoys('shadow | the recolored photo', lambda s: [('the old color', s.img), ('the thing is not there', rgba(s.ground))], lambda s: [('the new color', painted(s, '#2f5fb5') if 'want' not in s.__dict__ else s.want)])

# ---- light ----


def in_part(s, made, part):
    return np.rint(made * part[..., None] + s.good * (1 - part[..., None])).astype(np.uint8)


def wrong_lights(s):
    yield 'the photo handed back', s.img
    yield 'the thing alone has an orange tint', in_part(s, lit(s.good, (1, 0.9, 0.45)), s.cover)
    yield 'the thing alone has half of the light', in_part(s, lit(s.good, (1, 1, 1), 0.5), s.cover)
    yield 'the ground alone has a tint', in_part(s, lit(s.good, (1, 0.9, 0.6)), 1 - s.cover)
    mean = s.good[..., :3].mean()
    yield 'half of the contrast', np.dstack([np.rint(mean + (s.good[..., :3] - mean) * 0.55).astype(np.uint8), s.good[..., 3]])
    yield 'yellow to the right', in_part(s, lit(s.good, (1, 0.75, 0.4)), np.broadcast_to(np.clip((np.arange(s.cover.shape[1], dtype=np.float32) / s.cover.shape[1] - 0.67) * 5, 0, 1), s.cover.shape))
    yield 'a green cast', lit(s.good, (0.90, 1.04, 0.86))
    yield 'a yellow cast', lit(s.good, (1, 0.93, 0.78))
    yield 'a blue cast', lit(s.good, (0.86, 0.96, 1))
    yield 'half of the light', lit(s.good, (1, 1, 1), 0.45)


decoys('relight', wrong_lights, lambda s: [('the right one', s.good), ('the right one, a tenth lighter', lit(s.good, (1, 1, 1), 1.1)), ('all that the photo can give back', lit(s.img, 1 / np.float32(s.lamp[0]), 1 / s.lamp[1]))])
decoys('relight | a yellow lamp on gray paper', lambda s: [one for one in wrong_lights(s) if one[0] != 'half of the light'], lambda s: [('the right one', s.good), ('the paper made white', lit(s.good, (1, 1, 1), 1.5))])
decoys('match | ', wrong_lights, lambda s: [('the right one', s.good), ('the right one, a tenth lighter', lit(s.good, (1, 1, 1), 1.1)), ('all that the photo can give back', lit(s.img, 1 / np.float32(s.lamp[0]), 1 / s.lamp[1]))])
decoys('match with a thing | the same scene', wrong_lights, lambda s: [('the right one', s.good)])


def before_green(s, cover=None):
    return rgba(s.thing * s.cover[..., None] + ground('green', *s.cover.shape) * (1 - s.cover[..., None]))


def old_rim(s):
    made, ring = before_green(s), (grown(s.cover, 6) > 0) & (s.cover < 0.5)
    made[ring] = s.img[ring]
    return made


decoys('match with a thing', lambda s: [('the photo handed back', s.img), ('the thing is not there', rgba(ground('green', *s.cover.shape))), ('the thing got the tint of the ground', lit(before_green(s), (0.7, 1, 0.75))), ('the old ground round it', old_rim(s))], lambda s: [('the right one', before_green(s))])
decoys('shading_of', lambda s: [('no light at all', np.ones_like(s.shade)), ('light from the other side', seen_light(s, shade_of(s.cover[:, ::-1], 'box')[:, ::-1] if 'box' in s.name else shade_of(s.cover, 'ball', 'right'))), *([('the print in it', seen_light(s) * (1 + 2 * s.mark))] if s.mark.max() > 0.5 else [])], lambda s: [('the right one', seen_light(s)), ('the right one, all of it lighter', seen_light(s) * 1.3)])

# ---- words ----


def boxes(words, size):
    """What a font shows that has none of the letters."""
    some = [np.pad(np.zeros((max(4, size * 7 // 10), max(3, size // 2), 4), np.uint8), ((0, 0), (0, max(1, size // 10)), (0, 0))) for _ in words.replace('\n', '')]
    for one in some:
        cv2.rectangle(one, (0, 0), (max(3, size // 2) - 1, len(one) - 1), (0, 0, 0, 255), max(1, size // 20))
    return np.hstack(some)


for words, size in WORDS:
    decoys(f'text | {words!r} at {size}', lambda s, words=words, size=size: [('other words', np.asarray(cg.text('Xxxxx' if words != 'Xxxxx' else 'Y', size))), ('empty boxes', boxes(words, size)), ('nothing painted', np.zeros((size, size * 3, 4), np.uint8)), ('half as high', np.asarray(cg.text(words, max(4, size // 2))) if size > 8 else boxes(words, size))])
EMPTY_TEXT = lambda wide, high, said=LONG: with_said(np.zeros((high, wide, 4), np.uint8), said)


def with_said(p, text):
    made = np.asarray(p).view(Noted)
    made.said = {'text': text}
    return made


class Noted(np.ndarray):
    """A picture that carries notes, as those of cg do."""


INK = np.full((200, 480, 4), 255, np.uint8)
decoys('paragraph | a long text', lambda s: [('wider than asked', with_said(np.asarray(cg.paragraph(LONG, 700, 30)), LONG)), ('a narrow strip', with_said(INK[:, :200], LONG)), ('half of the words', with_said(INK, LONG[:60])), ('nothing painted', EMPTY_TEXT(480, 200))])
decoys('paragraph | fitted', lambda s: [('too high', INK[:, :390].repeat(2, 0)), ('too small', INK[:90, :390]), ('nothing painted', EMPTY_TEXT(390, 260))], lambda s: [('a full one', INK.repeat(2, 0)[:280, :390])])
for color in ('#000000', '#ffffff', '#808080', '#e8c12f', '#c0392b', '#2f7f4f'):
    decoys(f'plate | on {color}', lambda s, color=color: [('words that cannot be read', with_parts(color, 0.06)), ('a plate without words', with_parts(color, 0)), ('a plate of another color', with_parts('#5577aa', 1))], lambda s, color=color: [('a right one', with_parts(color, 1))])
decoys('plate | a pill', lambda s: [('higher than wide', np.zeros((90, 40, 4), np.uint8)), ('nothing painted', np.zeros((40, 90, 4), np.uint8))])
decoys('plate | a round', lambda s: [('an oval', INK), ('nothing painted', np.zeros((90, 90, 4), np.uint8))])


def with_parts(color, apart):
    """A plate with a bar for its words, of the color of the plate (0) up to black or white (1)."""
    made, at = (np.ones((80, 300, 4), np.uint8) * 255).view(Noted), hexed(color)
    made[..., :3] = np.rint(at * 255)
    far = (1.0 if contrast(np.ones(3, np.float32), at) > contrast(np.zeros(3, np.float32), at) else 0.0)
    made[30:50, 40:260, :3] = np.rint((at * (1 - apart) + far * apart) * 255)
    made.parts = ('plate', 'words') if apart else ('plate',)
    return made


def arc_of(p):
    return np.ascontiguousarray(p)


decoys('text_on_arc | over', lambda s: [('along the bottom', arc_of(np.asarray(cg.text_on_arc('MADE BY HAND', 200, 40, upward=True))[::-1])), ('another radius', np.asarray(cg.text_on_arc('MADE BY HAND', 260, 40))), ('a straight line', np.asarray(cg.text('MADE BY HAND', 40)))])
decoys('text_on_arc | along', lambda s: [('over the top', np.asarray(cg.text_on_arc('MADE BY HAND', 200, 40, upward=True))), ('another radius', np.asarray(cg.text_on_arc('MADE BY HAND', 260, 40, upward=False))), ('a straight line', np.asarray(cg.text('MADE BY HAND', 40)))])


def circled(at):
    made = rgba(np.ones((600, 800, 3), np.float32) * 0.95)
    cv2.ellipse(made, at, (200, 200), 0, 220, 320, (0, 0, 0, 255), 30)
    return made


decoys('text_on_arc | laid', lambda s: [('the empty page', s.img), ('too low', circled((400, 350))), ('too far to the right', circled((460, 300)))], lambda s: [('round the middle', circled((400, 300)))])


def written(s, at, color, spoil=None):
    """A finished picture with words in it, and the notes that cg.write_on leaves on it."""
    words, (x, y) = np.asarray(cg.text('Fresh today', max(12, s.img.shape[0] // 14), color)), at
    page = np.zeros_like(s.img)
    page[y:y + words.shape[0], x:x + words.shape[1]] = words[:page.shape[0] - y, :page.shape[1] - x]
    made = over_page(page, s.img[..., :3] / np.float32(255)).view(Noted)
    if spoil:
        spoil(made)
    made.layer, made.box = page, (x, y, x + words.shape[1], y + words.shape[0])
    return made


def spoiled_corner(p):
    p[-60:, -60:, :3] = 255 - p[-60:, -60:, :3]


def wrong_words(s):
    x0, y0, x1, y1 = box_of(s.cover)
    under = s.img[20:60, 20:200, :3].reshape(-1, 3).mean(0)
    yield 'over the thing', written(s, ((x0 + x1) // 2 - 60, (y0 + y1) // 2), '#ffffff')
    yield 'in the color of the ground', written(s, (20, 20), '#%02x%02x%02x' % tuple(int(v) for v in under))
    yield 'another place of the photo changed', written(s, (20, 20), '#000000' if under.mean() > 110 else '#ffffff', spoiled_corner)


decoys('write_on', wrong_words, lambda s: [('well written', written(s, (20, 20), '#000000' if s.img[20:90, 20:400, :3].mean() > 110 else '#ffffff'))])

# ---- places ----
for rows, columns, gutter in ((3, 4, 0), (7, 3, 10), (1, 200, 1)):
    def cells(r=rows, c=columns, g=gutter):
        xs, ys = ([round(n * (long - g * (many - 1)) / many) + n * g for n in range(many)] + [long + g] for long, many in ((1003, c), (701, r)))
        return [(xs[a], ys[b], xs[a + 1] - g, ys[b + 1] - g) for b in range(r) for a in range(c)]
    decoys(f'grid | {rows} by', lambda s, cells=cells: [('one is missing', cells()[:-1]), ('two over each other', [*cells()[:-1], cells()[0]]), ('one is wider', [(a, b, c + 1, d) if n == 0 else (a, b, c, d) for n, (a, b, c, d) in enumerate(cells())])], lambda s, cells=cells: [('even ones', cells())])
decoys('fit | a thing', lambda s: [('too large', (INK.repeat(2, 1), (100, 50))), ('too small', (INK[:20, :30], (385, 240))), ('drawn wide', (np.zeros((100, 600, 4), np.uint8), (100, 200))), ('in the corner', (fitted(s), (100, 50)))], lambda s: [('in its place', (fitted(s), (round(400 - fitted(s).shape[1] / 2), round(250 - fitted(s).shape[0] / 2))))])


def fitted(s):
    x0, y0, x1, y1 = box_of(s.cover)
    by = min(600 / (x1 - x0), 400 / (y1 - y0))
    return cv2.resize(s.cut[y0:y1, x0:x1], (round((x1 - x0) * by), round((y1 - y0) * by)))


decoys('fit | a photo made smaller', *any_picture(lambda s: cv2.resize(s.img, (400, 300), interpolation=cv2.INTER_AREA)))
decoys('fit | a photo made three times', *any_picture(lambda s: s.big.img))
decoys('fit | words', lambda s: [('too wide', (np.zeros((100, 520, 4), np.uint8), (0, 0))), ('too small', (np.zeros((40, 200, 4), np.uint8), (0, 0))), ('nothing painted', (np.zeros((110, 480, 4), np.uint8), (0, 0)))], lambda s: [('a full one', (INK[:110], (0, 0)))])
decoys('fit | three things', lambda s: [('unlike heights', [(INK[:100, :90], (0, 0)), (INK[:120, :90], (100, 0)), (INK[:100, :90], (200, 0))]), ('unlike gaps', [(INK[:100, :90], (0, 0)), (INK[:100, :90], (100, 0)), (INK[:100, :90], (250, 0))])], lambda s: [('even ones', [(INK[:100, :90], (n * 100, 0)) for n in range(3)])])


def room(x0, y0, wide=300, high=120, busy=0.1):
    return [Scene(box=(x0, y0, x0 + wide, y0 + high), busy=busy)]


for calm, good, bad in (('left', 100, 800), ('right', 800, 100)):
    decoys(f'free_room | the {calm}', lambda s, good=good, bad=bad: [('in the busy half', room(bad, 300)), ('over the middle', room(450, 300)), ('called busy', room(good, 300, busy=0.9))], lambda s, good=good: [('in the calm half', room(good, 300))])
decoys('free_room | beside a thing', lambda s: [('over the thing', room(500, 400, 200)), ('over its rim', room(box_of(s.cover)[2] - 20, 400, 200))], lambda s: [('in the corner', room(10, 10, 200))])

# ---- print, sticker ----


def printed(s, logo_as, face=FACE, spoil=None):
    flat = np.zeros((450, 600, 4), np.uint8)
    flat[145:305, 140:460] = cv2.resize(logo_as, (320, 160), interpolation=cv2.INTER_NEAREST)
    to = cv2.getPerspectiveTransform(np.float32([(0, 0), (600, 0), (600, 450), (0, 450)]), np.float32(face))
    made = over_page(cv2.warpPerspective(flat, to, (s.img.shape[1], s.img.shape[0]), flags=cv2.INTER_NEAREST), s.img[..., :3] / np.float32(255))
    if spoil:
        spoil(made)
    return made


decoys('print_on', lambda s: [('no print', s.img), ('mirrored', printed(s, logo()[:, ::-1])), ('on its side', printed(s, np.ascontiguousarray(np.rot90(logo())))), ('in the corner of the face', printed(s, logo(), [(x - 90, y - 60) for x, y in FACE])), ('beside the face something changed', printed(s, logo(), spoil=spoiled_corner))], lambda s: [('a right one', printed(s, logo()))])
decoys('print_on | in the color', lambda s: [('no print', s.img)])


def rimmed(s, rim):
    far = cv2.distanceTransform((s.cover < 0.5).astype(np.uint8), cv2.DIST_L2, cv2.DIST_MASK_PRECISE)
    want = np.clip(rim + 0.5 - far, 0, 1)
    x0, y0, x1, y1 = box_of(want)
    return np.dstack([np.full((y1 - y0, x1 - x0, 3), 255, np.uint8), np.rint(want[y0:y1, x0:x1] * 255).astype(np.uint8)])


decoys('sticker', lambda s: [('no rim', rimmed(s, 0)), ('half as wide', rimmed(s, 10)), ('twice as wide', rimmed(s, 40)), ('a whole box', np.full_like(rimmed(s, 20), 255))], lambda s: [('a right one', rimmed(s, 20))])

# ---- layered files ----


def spoiled_file(s, **other):
    """The page again, with one thing about it wrong, saved by the tool itself."""
    name = saved_page(Scene(**{**s.__dict__, 'cut': s.cut, **other}))
    return name


def flat_file(s):
    page = cg.doc(s.back.shape[1], s.back.shape[0])
    page.add(blended(s), 'Ground')
    page.add(s.cut, 'Thing', opacity=0)
    return page.save('bench-flat.psd')


decoys('doc', lambda s: [('the thing in another place', spoiled_file(s, cut=moved(s.cut, 0.05))), ('another blend', spoiled_file(s, blend='normal' if s.blend != 'normal' else 'multiply')), ('all in one layer', flat_file(s))])
decoys('doc | one pixel', lambda s: [('two pixels', two_pixels())])


def two_pixels():
    page = cg.doc(2, 1)
    page.add(np.full((1, 2, 4), 255, np.uint8), 'Dot')
    return page.save('bench-dots.psd')


def unchanged_card(s):
    """As if the calls had done nothing."""
    saved_page(s)
    s.card = cg.layered('bench-page.psd')
    return s.card.img


def patched_card(s):
    changed_card(s)
    return blended(s)


decoys('layered', lambda s: [('the picture shows the old page', patched_card(s)), ('nothing was changed', unchanged_card(s))])


def several(some, left=()):
    made = Rows(some)
    made.left = list(left)
    return made


class Rows(list):
    """A list with notes, as those of cg are."""


decoys('variants', lambda s: [('two rows vanished', several([Scene(img=s.back)])), ('none was made', several([], [1, 2, 3])), ('another size', several([Scene(img=s.back[:300])], [1, 2])), ('the words did not change', several([Scene(img=blended(s))], [1, 2]))])

# ---- files ----
for name in [one for one in CASES if one.startswith(('open | ', 'save | '))]:
    about = name.split(' | ')[1]
    decoys(name, *any_picture(
        GRAY if about.startswith('gray') else (lambda s: np.zeros_like(s.img) + np.uint8([0, 0, 0, 255])) if about.startswith('a dark gray') else (lambda s: np.array(Image.fromarray(s.cut).quantize(200).convert('RGBA'))) if about.startswith('PNG with few') else
        (lambda s: over_page(s.cut, (1, 1, 1))) if 'as jpg' in about else (lambda s: rgba(np.dstack([s.cover] * 3))) if about == 'a mask' else (lambda s: s.cut) if about.startswith('half clear') else lambda s: s.img))
decoys('open | a dark gray', lambda s: [('a light one', np.asarray(GRAY(s)))], lambda s: [('the right one', np.zeros_like(s.img) + np.uint8([0, 0, 0, 255]))])
decoys('open | a photo turned', lambda s: [*any_picture(lambda s: s.img)[0](s), ('on its side', np.ascontiguousarray(np.rot90(s.img))), ('on its head', s.img[::-1, ::-1].copy()), ('mirrored', s.img[::-1].copy())], lambda s: [('the right one', s.img)])

# ---- sets ----


def set_of(sizes, feet, dark=()):
    """Things as boxes on the asked ground, each so large, on its foot line, with a shadow to one side or the other."""
    some = []
    for n, (size, foot) in enumerate(zip(sizes, feet)):
        img = np.full((1000, 1000, 4), (244, 241, 236, 255), np.uint8)
        if dark:
            cv2.ellipse(img, (500 + dark[n] * 120, int(foot * 1000) - 5), (220, 20), 0, 0, 360, (200, 196, 190, 255), -1)
        half = int(size * 500)
        img[int(foot * 1000) - 2 * half:int(foot * 1000), 500 - half:500 + half, :3] = (181, 69, 47)
        some.append(Scene(img=img))
    return several(some)


def sheet_of(s):
    return np.hstack([cg.open(name) for name in s.names])


decoys('same | three unlike', lambda s: [('the photos as they were', several([Scene(img=cv2.resize(cg.open(name), (1000, 1000))) for name in s.names])), ('one is missing', set_of((0.7,) * 2, (0.86,) * 2)), ('one is smaller', set_of((0.7, 0.6, 0.7), (0.86,) * 3)), ('one floats', set_of((0.7,) * 3, (0.86, 0.8, 0.86)))], lambda s: [('a right one', set_of((0.7,) * 3, (0.86,) * 3))])
decoys('same | photos lit', lambda s: [('to both sides', set_of((0.5,) * 3, (0.8,) * 3, (1, -1, 1))), ('no shadows', set_of((0.5,) * 3, (0.8,) * 3)), ('one is missing', set_of((0.5,) * 2, (0.8,) * 2, (1, 1)))], lambda s: [('to one side', set_of((0.5,) * 3, (0.8,) * 3, (1, 1, 1)))])
decoys('usual', lambda s: [('another size', Scene(size=(900, 900), twice=[])), ('a photo twice', Scene(size=(1000, 800), twice=[1]))], lambda s: [('the right answer', Scene(size=(1000, 800), twice=[]))])
decoys('sheet', lambda s: [('one photo', cg.open(s.names[0])), ('an empty one', np.full((270, 1000, 4), 255, np.uint8)), ('the same photo three times', np.hstack([cg.open(s.names[0])] * 3))], lambda s: [('a right one', sheet_of(s))])
for name in [one for one in CASES if one.startswith('check.thing | ')]:
    decoys(name, lambda s, is_good='patch' not in name: [('the other word', [not is_good, ''])], lambda s, is_good='patch' not in name: [('the right word', [is_good, ''])])
