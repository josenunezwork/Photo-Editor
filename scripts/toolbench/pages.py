"""The cases for words, pages, layered files, files, prints, sets, and for calls that are wrong or odd (cases.py has those for photos)."""

# ---- words ----


def ink_box(img):
    x, y, wide, high = cv2.boundingRect((np.asarray(img)[..., 3] > 0).astype(np.uint8))
    return x, y, x + wide, y + high


def is_inked(s, out):
    """Something was painted."""
    share = float((np.asarray(out)[..., 3] > 128).mean()) if np.asarray(out).size else 0
    return 0.02 < share


nothing = lambda: Scene()
WORDS = [('Fresh today', 64), ('Ünï çödé ÄÖÜß', 64), ('Line one\nline two', 48), ('Ag', 4), ('Ag', 900), ('日本語 текст', 60), ('🙂 smile', 60), ('fi fl “quoted” — 12 €', 40)]
for words, size in WORDS:
    def letters(s, out, words=words, size=size):
        x0, y0, x1, y1 = ink_box(out)
        high, lines = y1 - y0, words.count('\n') + 1
        return checks(('as large as its ink', lambda *_: (x0, y0) == (0, 0) and (x1, y1) == (out.shape[1], out.shape[0]) or size < 10), ('about as high as asked', lambda *_: 0.55 * size * lines < high < 1.75 * size * lines),
                      ('text_size says the same', lambda *_: cg.text_size(words, size) == (out.shape[1], out.shape[0])), ('the same twice', lambda *_: np.array_equal(cg.text(words, size), out)))(s, out) | {'note_more': f'{out.shape[1]} x {out.shape[0]}'}
    case('text', f'{words!r} at {size}', nothing, lambda s, words=words, size=size: cg.text(words, size), letters, words == 'Fresh today')
case('text', 'a font that is not there', nothing, lambda s: cg.text('Fresh today', 64, font='No Such Font Xyz'), lambda s, out: {'score': 0, 'note': 'another font was taken and nobody is told' if np.array_equal(out, cg.text('Fresh today', 64)) else 'something was drawn in some font and nobody is told'}, expects=('WrongCall', 'RuntimeError'))
LONG = 'Our mugs are made by hand from stoneware clay, glazed twice and fired at 1240 degrees. Each one is a little different.'


def in_width(wide):
    return checks(('painted', is_inked), ('no wider than asked', lambda s, out: out.shape[1] <= wide), ('fills the width', lambda s, out: out.shape[1] > wide * 0.6), ('said as it was', lambda s, out: ' '.join(out.said['text'].split()) == ' '.join(LONG.split())))


for align in ('left', 'center', 'right'):
    case('paragraph', f'a long text, {align}', nothing, lambda s, align=align: cg.paragraph(LONG, 500, 30, align=align), in_width(500), align == 'left')
case('paragraph', 'fitted into 400 by 300', nothing, lambda s: cg.paragraph(LONG, 400, height=300), checks(('painted', is_inked), ('in the width', lambda s, out: out.shape[1] <= 400), ('in the height', lambda s, out: out.shape[0] <= 300), ('fills it', lambda s, out: out.shape[0] > 200)))
case('paragraph', 'a word that is wider than the width', nothing, lambda s: cg.paragraph('Donaudampfschifffahrtsgesellschaft', 120, 40), checks(('no wider than asked', lambda s, out: out.shape[1] <= 120)), expects=('WrongCall',))


def contrast(one, other):
    a, b = (float(lin(c) @ np.float32([0.2126, 0.7152, 0.0722])) + 0.05 for c in (one, other))
    return max(a, b) / min(a, b)


for color in ('#000000', '#ffffff', '#808080', '#e8c12f', '#c0392b', '#2f7f4f'):
    def reads(s, out, color=color):
        img = np.asarray(out).astype(np.float32) / 255
        solid = img[img[..., 3] > 0.99][:, :3]
        ink = solid[np.abs(solid - hexed(color)).sum(1).argmax()]
        ground_is = np.median(solid, 0)
        return checks(('of the asked color', lambda *_: np.abs(ground_is - hexed(color)).max() < 0.02), ('reads', lambda *_: contrast(ink, hexed(color)) >= 4.5), ('two layers', lambda *_: len(out.parts) == 2))(s, out) | {'note_more': f'contrast {contrast(ink, hexed(color)):.1f}'}
    case('plate', f'on {color}', nothing, lambda s, color=color: cg.plate('Only 12 left', 40, color), reads, color == '#808080')
for shape in ('pill', 'round'):
    case('plate', f'a {shape}', nothing, lambda s, shape=shape: cg.plate('NEW', 60, '#c0392b', shape), checks(('painted', is_inked), ('wider than high or round', lambda s, out, shape=shape: out.shape[1] == out.shape[0] if shape == 'round' else out.shape[1] >= out.shape[0])))


def on_circle(up):
    def judge(s, out):
        h, w = out.shape[:2]
        ys, xs = np.nonzero(out[..., 3] > 128)
        far = np.hypot(xs - (w - 1) / 2, ys - (h - 1) / 2)
        return checks(('on the circle', lambda *_: abs(np.median(far) - 200) < 12), ('on its side', lambda *_: (np.median(ys) < h / 2) == up), ('even left and right', lambda *_: abs(np.median(xs) - w / 2) < 15))(s, out)
    return judge


for up in (True, False):
    case('text_on_arc', 'over the top' if up else 'along the bottom', nothing, lambda s, up=up: cg.text_on_arc('MADE BY HAND', 200, 40, upward=up), on_circle(up))


def judge_written(s, out):
    """The words lie in the picture and not on the thing, stand out from the ground under them, and nothing else changed."""
    if out.box is None:
        return {'score': 0, 'note': 'no box'}
    x0, y0, x1, y1 = out.box
    layer = np.asarray(out.layer)
    ink = layer[..., 3] > 200
    under, now = s.img[ink][:, :3].astype(np.float32) / 255, np.asarray(out)[ink][:, :3].astype(np.float32) / 255
    best = np.median([contrast(a, b) for a, b in zip(now[::max(1, len(now) // 300)], under[::max(1, len(now) // 300)])]) if len(now) else 0
    off = np.abs(np.asarray(out).astype(int) - s.img).max(2)
    off[max(0, y0 - 60):y1 + 60, max(0, x0 - 60):x1 + 60] = 0
    return checks(('in the picture', lambda *_: 0 <= x0 < x1 <= out.shape[1] and 0 <= y0 < y1 <= out.shape[0]), ('off the thing', lambda *_: not (ink & (s.cover > 0.5)).any()), ('reads', lambda *_: best >= 3), ('all else as it was', lambda *_: off.max() <= 2))(s, out) | {'note_more': f'contrast {best:.1f}, {x1 - x0} x {y1 - y0} at {x0}, {y0}'}


for kind, on in (('title', 'plain'), ('title', 'lake'), ('title', 'tiles'), ('caption', 'boards'), ('caption', 'white'), ('caption', 'black')):
    case('write_on', f'a {kind} on {on}', lambda on=on: scene('ball', on, by=0.6, move=(0, 0.15)), lambda s, kind=kind: cg.write_on(s.img, 'Fresh today', keep=s.cover, kind=kind), judge_written, (kind, on) == ('title', 'plain'))
case('write_on', 'its own color, white on white', lambda: scene('ball', 'white', by=0.6, move=(0, 0.15)), lambda s: cg.write_on(s.img, 'Fresh today', keep=s.cover, color='#ffffff'), judge_written)
case('write_on', 'no room beside the thing', lambda: scene('ball', 'plain', h=300, w=300, by=2.2), lambda s: cg.write_on(s.img, 'A rather long title that needs room', keep=s.cover), judge_written, expects=('NothingFound',))

# ---- places ----


def tiled(rows, columns, gutter):
    def judge(s, out):
        seen = np.zeros((701, 1003), np.int32)
        for x0, y0, x1, y1 in out:
            seen[y0:y1, x0:x1] += 1
        want = (1003 - gutter * (columns - 1)) * (701 - gutter * (rows - 1))
        sizes = {(x1 - x0) for x0, _, x1, _ in out}, {(y1 - y0) for _, y0, _, y1 in out}
        return checks(('no two over each other', lambda *_: seen.max() == 1), ('all of the page', lambda *_: int(seen.sum()) == want), ('even to a pixel', lambda *_: all(max(one) - min(one) <= 1 for one in sizes)))(s, out)
    return judge


for rows, columns, gutter in ((3, 4, 0), (7, 3, 10), (1, 200, 1)):
    case('grid', f'{rows} by {columns}, {gutter} between', nothing, lambda s, r=rows, c=columns, g=gutter: cg.grid((1003, 701), r, c, gutter=g), tiled(rows, columns, gutter), rows == 3)
case('fit', 'a thing into a place', lambda: scene('shoe'), lambda s: cg.fit(s.cut, (100, 50, 700, 450)), checks(('goes in', lambda s, out: out[0].shape[1] <= 600 and out[0].shape[0] <= 400), ('fills one side', lambda s, out: out[0].shape[1] == 600 or out[0].shape[0] == 400),
     ('keeps its shape', lambda s, out: abs(out[0].shape[1] / out[0].shape[0] / ((box_of(s.cover)[2] - box_of(s.cover)[0]) / (box_of(s.cover)[3] - box_of(s.cover)[1])) - 1) < 0.02), ('in the middle', lambda s, out: abs(out[1][0] + out[0].shape[1] / 2 - 400) <= 1 and abs(out[1][1] + out[0].shape[0] / 2 - 250) <= 1)), True)


def stretched(by):
    def truth(s):
        big = scene('vessel', 'boards', h=round(900 * by), w=round(1200 * by))
        return big.img
    return truth


case('fit', 'a photo made smaller', lambda: scene('vessel', 'boards'), lambda s: cg.fit(s.img, (0, 0, 400, 300))[0], by_eye(lambda s: cv2.resize(s.img, (400, 300), interpolation=cv2.INTER_AREA)))
case('fit', 'a photo made three times as large', lambda: Scene(big=scene('vessel', 'plain', h=900, w=1200), img=scene('vessel', 'plain', h=900, w=1200).img[:, :]), lambda s: cg.fit(cv2.resize(s.big.img, (400, 300), interpolation=cv2.INTER_AREA), (0, 0, 1200, 900))[0], by_eye(lambda s: s.big.img))
case('fit', 'words into a place', nothing, lambda s: cg.fit('Fresh today', (0, 0, 500, 120)), checks(('painted', lambda s, out: is_inked(s, out[0])), ('goes in', lambda s, out: out[0].shape[1] <= 500 and out[0].shape[0] <= 120), ('fills it', lambda s, out: out[0].shape[1] > 440 or out[0].shape[0] > 100)))
case('fit', 'three things side by side', lambda: Scene(all=[scene(one).cut for one in ('ball', 'vessel', 'box')]), lambda s: cg.fit(s.all, (0, 0, 1500, 500)), checks(('equally high', lambda s, out: len({one.shape[0] for one, _ in out}) == 1), ('the same gaps', lambda s, out: abs((out[1][1][0] - out[0][1][0] - out[0][0].shape[1]) - (out[2][1][0] - out[1][1][0] - out[1][0].shape[1])) <= 1)))


def half_busy(calm):
    img = np.where((np.arange(1200) < 600)[None, :, None] == (calm == 'right'), ground('tiles', 900, 1200), ground('plain', 900, 1200))
    return Scene(img=rgba(img), cover=np.zeros((900, 1200), np.float32), calm=calm)


for calm in ('left', 'right'):
    case('free_room', f'the {calm} half is calm', lambda calm=calm: half_busy(calm), lambda s: cg.free_room(s.img, size=(300, 120)), checks(('in the calm half', lambda s, out: out[0].box[2] <= 600 if s.calm == 'left' else out[0].box[0] >= 600), ('called calm', lambda s, out: out[0].busy < 0.35)), calm == 'left')
case('free_room', 'beside a thing', lambda: scene('ball', 'plain'), lambda s: cg.free_room(s.img, keep=s.cover, size=(200, 120)), checks(('touches nothing', lambda s, out: not any((s.cover[b[1]:b[3], b[0]:b[2]] > 0.5).any() for b in (one.box for one in out)))))
case('free_room', 'nowhere', lambda: scene('ball', 'plain'), lambda s: cg.free_room(s.img, keep=s.cover, size=(900, 700)), lambda s, out: {'score': 0, 'note': 'a place was named'}, expects=('NothingFound',))

# ---- print, sticker ----
FACE = [(300, 260), (820, 320), (800, 640), (320, 700)]


def face_scene(on='plain'):
    back = ground(on, 900, 1200)
    cover = _cover(900, 1200, lambda big, s, at: cv2.fillPoly(big, [np.int32(np.float32(FACE) * OVER)], 255))
    return Scene(img=rgba(back * (1 - cover[..., None]) + cover[..., None] * np.float32([0.85, 0.84, 0.82])), cover=cover, ground=back)


def logo():
    made = np.zeros((200, 400, 4), np.uint8)
    made[40:160, 40:200] = (192, 57, 43, 255)
    made[40:160, 200:360] = (31, 79, 155, 255)
    return made


def judge_print(s, out):
    """Where it came to lie, seen from the front: in the middle, red on the left, and nowhere beside the face."""
    out = np.asarray(out)
    flat = cv2.warpPerspective(out, cv2.getPerspectiveTransform(np.float32(FACE), np.float32([(0, 0), (600, 0), (600, 450), (0, 450)])), (600, 450)).astype(int)
    red, blue = (flat[..., 0] - flat[..., 2] > 60), (flat[..., 2] - flat[..., 0] > 60)
    (ry, rx), (by, bx) = np.nonzero(red), np.nonzero(blue)
    if not len(rx) or not len(bx):
        return {'score': 0, 'note': 'no print is to be seen'}
    wide, high = bx.max() - rx.min(), max(ry.max(), by.max()) - min(ry.min(), by.min())
    beside = np.abs(out.astype(int) - s.img)[s.cover == 0].max()
    return checks(('not mirrored', lambda *_: rx.mean() < bx.mean()), ('upright', lambda *_: abs(ry.mean() - by.mean()) < 8), ('in the middle', lambda *_: abs((rx.min() + bx.max()) / 2 - 300) < 15 and abs((ry.min() + ry.max()) / 2 - 225) < 15),
                  ('in its own shape', lambda *_: abs(wide / high / (320 / 120) - 1) < 0.25), ('nothing beside the face', lambda *_: beside <= 1))(s, out) | {'note_more': f'{wide} x {high}'}


case('print_on', 'a logo on a slanted face', face_scene, lambda s: cg.print_on(s.img, logo(), FACE), judge_print, True)
case('print_on', 'the corners the other way round', face_scene, lambda s: cg.print_on(s.img, logo(), FACE[::-1]), judge_print)
case('print_on', 'on boards', lambda: face_scene('boards'), lambda s: cg.print_on(s.img, logo(), FACE, size='large'), judge_print)
case('print_on', 'in the color of the thing: that is told', face_scene, lambda s: cg.print_on(s.img, np.where(logo()[..., 3:] > 0, np.uint8([217, 214, 209, 255]), np.uint8([0, 0, 0, 0])), FACE), lambda s, out: {'score': 0, 'right': False, 'note': 'nobody can see it'})


def judge_rim(s, out):
    """The cover of thing and rim against that of every pixel within the width of the rim."""
    far = cv2.distanceTransform((s.cover < 0.5).astype(np.uint8), cv2.DIST_L2, cv2.DIST_MASK_PRECISE)
    x0, y0, x1, y1 = box_of(s.cover)
    want = np.clip(20.5 - far, 0, 1)
    wx0, wy0, wx1, wy1 = box_of(want)
    a, b = want[wy0:wy1, wx0:wx1], np.asarray(out)[..., 3] / 255
    a, b = (one[:min(a.shape[0], b.shape[0]), :min(a.shape[1], b.shape[1])] for one in (a, b))
    share = np.minimum(a, b).sum() / np.maximum(a, b).sum()
    return {'score': 100 * share, 'right': share > 0.97, 'note': f'size {out.shape[1]} x {out.shape[0]} for {wx1 - wx0} x {wy1 - wy0}'}


for kind in ('ball', 'box', 'shoe', 'ring'):
    case('sticker', kind, lambda kind=kind: scene(kind), lambda s: cg.sticker(s.cut, rim=20), judge_rim, kind == 'ball')

# ---- layered files ----


def page_of(blend='normal', opacity=1.0, h=600, w=800):
    s = scene('vessel', 'tiles', h=h, w=w)
    s.back, s.blend, s.opacity = rgba(s.ground), blend, opacity
    return s


def saved_page(s):
    page = cg.doc(s.back.shape[1], s.back.shape[0])
    page.add(s.back, 'Ground')
    thing = page.add(s.cut, 'Thing', opacity=s.opacity, blend=s.blend)
    words = page.add(cg.text('Fresh today', 50, '#ffffff'), 'Title', at=(40, 40))
    page.group([words], 'Words')
    return page.save('bench-page.psd')


def blended(s):
    """The formulas of the blends, as Photoshop has them, in 8 bits."""
    a, b = s.back[..., :3].astype(np.float32) / 255, s.cut[..., :3].astype(np.float32) / 255
    cover = s.cut[..., 3:].astype(np.float32) / 255 * s.opacity
    mixed = {'normal': b, 'multiply': a * b, 'screen': a + b - a * b, 'overlay': np.where(a <= 0.5, 2 * a * b, 1 - 2 * (1 - a) * (1 - b)), 'darken': np.minimum(a, b), 'lighten': np.maximum(a, b), 'hard light': np.where(b <= 0.5, 2 * a * b, 1 - 2 * (1 - a) * (1 - b))}[s.blend]
    made = rgba(mixed * cover + a * (1 - cover))
    words = np.asarray(cg.text('Fresh today', 50, '#ffffff'))
    part = made[40:40 + words.shape[0], 40:40 + words.shape[1]]
    share = words[..., 3:].astype(np.float32) / 255
    part[..., :3] = np.rint(words[..., :3] * share + part[..., :3] * (1 - share))
    return made


def judge_page(s, name):
    from psd_tools import PSDImage
    number, place = eye(blended(s), cg.open(name))
    file = PSDImage.open(name)
    thing = next(one for one in file.descendants() if one.name == 'Thing')
    pixels = np.asarray(thing.topil().convert('RGBA'))
    x0, y0, x1, y1 = thing.bbox
    mine = s.cut[y0:y1, x0:x1]
    exact = np.array_equal(pixels[mine[..., 3] > 0], mine[mine[..., 3] > 0])
    kinds = {one.name: one.kind for one in file.descendants()}
    told = checks(('the pixels of a layer to the byte', lambda *_: exact), ('words are text', lambda *_: kinds.get('Title') == 'type'), ('the group is there', lambda *_: kinds.get('Words') == 'group'))(s, name)
    return {'score': number if told['right'] else min(number, told['score'] / 2), 'note': told['note'] or ('' if place is None else f'worst at {place}')}


for blend in ('normal', 'multiply', 'screen', 'overlay', 'darken', 'lighten', 'hard light'):
    case('doc', f'{blend}', lambda blend=blend: page_of(blend), saved_page, judge_page, blend == 'multiply')
case('doc', 'half as strong', lambda: page_of(opacity=0.5), saved_page, judge_page)


def tiny_page(s):
    page = cg.doc(1, 1)
    page.add(np.full((1, 1, 4), 255, np.uint8), 'Dot')
    return page.save('bench-dot.psd')


case('doc', 'one pixel', nothing, tiny_page, checks(('opens again', lambda s, out: cg.open(out).shape == (1, 1, 4))))


def changed_card(s):
    saved_page(s)
    card = cg.layered('bench-page.psd')
    s.was = {one.name: one.img for one in card.layers if one.kind == 'picture'}
    card.set({'Title': 'Clay bowl'})
    card.move('Thing', at=(200, 100))
    s.card = card
    return card.img


case('layered', 'other words, and a layer moved', page_of, changed_card, checks(('the words', lambda s, out: s.card.find('Title').text == 'Clay bowl'), ('the place', lambda s, out: s.card.find('Thing').place[:2] == (200, 100)), ('the ground to the byte', lambda s, out: np.array_equal(s.card.find('Ground').img, s.was['Ground'])), ('the thing to the byte', lambda s, out: np.array_equal(s.card.find('Thing').img, s.was['Thing'])),
     ('the picture shows it', lambda s, out: eye(out, out)[0] == 100 and not np.array_equal(out, blended(s)))), True)


def cards(s):
    saved_page(s)
    return cg.variants('bench-page.psd', [{'Title': 'Clay bowl'}, {'Title': 'A very long name of a thing that hardly has room on this card at all'}, {'Title': ''}], name='{Title}', files=('psd',))


case('variants', 'three rows, one too long, one empty', page_of, cards, checks(('each row is made or left out', lambda s, out: len(out) + len(out.left) == 3), ('the first is made', lambda s, out: len(out) >= 1 and np.asarray(out[0].img).shape == (600, 800, 4)), ('each has its own words', lambda s, out: all(not np.array_equal(one.img, other) for n, one in enumerate(out) for other in (blended(s), *(more.img for more in out[:n]))))))

# ---- files ----


def small_photo():
    s = scene('vessel', 'plain', h=300, w=400)
    s.pil = Image.fromarray(s.img[..., :3])
    return s


def opened(save, name):
    def call(s):
        save(s, name)
        return cg.open(name)
    return call


def saved_16(s, name):
    cv2.imwrite(name, cv2.cvtColor(s.img[..., :3], cv2.COLOR_RGB2BGR).astype(np.uint16) * 257)


def turned_file(way):
    """Saved as a camera lays it down, with the note of how it is to be turned."""
    back = {1: None, 2: Image.Transpose.FLIP_LEFT_RIGHT, 3: Image.Transpose.ROTATE_180, 4: Image.Transpose.FLIP_TOP_BOTTOM, 5: Image.Transpose.TRANSPOSE, 6: Image.Transpose.ROTATE_90, 7: Image.Transpose.TRANSVERSE, 8: Image.Transpose.ROTATE_270}[way]

    def save(s, name):
        exif = Image.Exif()
        exif[274] = way
        (s.pil if back is None else s.pil.transpose(back)).save(name, exif=exif, quality=97, subsampling=0)
    return save


def wide_gamut(s, name):
    """The same colors written down as Display P3 has them."""
    with_p3 = ImageCms.profileToProfile(s.pil, ImageCms.createProfile('sRGB'), ImageCms.ImageCmsProfile(io.BytesIO(P3)), outputMode='RGB')
    with_p3.save(name, icc_profile=P3, **({'quality': 97, 'subsampling': 0} if name.endswith('.jpg') else {}))


for way in range(1, 9):
    case('open', f'a photo turned the way {way}', small_photo, opened(turned_file(way), 'bench.jpg'), by_eye(lambda s: s.img), way == 6)
case('open', 'PNG with 16 bits', small_photo, opened(saved_16, 'bench.png'), by_eye(lambda s: s.img), True)
case('open', 'TIFF with 16 bits', small_photo, opened(saved_16, 'bench.tif'), by_eye(lambda s: s.img))
case('open', 'PNG in Display P3', small_photo, opened(wide_gamut, 'bench.png'), by_eye(lambda s: s.img), True)
case('open', 'JPEG in Display P3', small_photo, opened(wide_gamut, 'bench.jpg'), by_eye(lambda s: s.img))
case('open', 'TIFF in Display P3', small_photo, opened(wide_gamut, 'bench.tif'), by_eye(lambda s: s.img))
GRAY = lambda s: np.dstack([np.asarray(s.pil.convert('L'))] * 3 + [np.full((300, 400), 255, np.uint8)])
case('open', 'gray JPEG', small_photo, opened(lambda s, name: s.pil.convert('L').save(name, quality=97), 'bench.jpg'), by_eye(GRAY))
case('open', 'gray PNG with 16 bits', small_photo, opened(lambda s, name: cv2.imwrite(name, np.asarray(s.pil.convert('L')).astype(np.uint16) * 257), 'bench.png'), by_eye(GRAY))
case('open', 'gray TIFF with 16 bits', small_photo, opened(lambda s, name: cv2.imwrite(name, np.asarray(s.pil.convert('L')).astype(np.uint16) * 257), 'bench.tif'), by_eye(GRAY))
case('open', 'a dark gray PNG with 16 bits', small_photo, opened(lambda s, name: cv2.imwrite(name, np.asarray(s.pil.convert('L')).astype(np.uint16) // 4), 'bench.png'), by_eye(lambda s: np.zeros_like(s.img) + np.uint8([0, 0, 0, 255])))
case('open', 'PNG with few colors and a clear one', small_photo, opened(lambda s, name: Image.fromarray(s.cut).quantize(200).save(name), 'bench.png'), by_eye(lambda s: np.array(Image.fromarray(s.cut).quantize(200).convert('RGBA'))))
case('open', 'JPEG in CMYK without a profile', small_photo, opened(lambda s, name: s.pil.convert('CMYK').save(name, quality=97), 'bench.jpg'), by_eye(lambda s: s.img))
case('open', 'half clear PNG', small_photo, opened(lambda s, name: Image.fromarray(s.cut).save(name), 'bench.png'), by_eye(lambda s: s.cut))
case('open', 'a name with an umlaut, a space and an apostrophe', small_photo, opened(lambda s, name: s.pil.save(name), "Müller's best.png"), by_eye(lambda s: s.img))
case('open', 'a file cut off in the middle', small_photo, lambda s: (s.pil.save('bench.jpg'), open('bench-cut.jpg', 'wb').write((lambda whole: whole[:len(whole) // 2])(open('bench.jpg', 'rb').read())), cg.open('bench-cut.jpg'))[2], lambda s, out: {'score': 0, 'note': 'half a photo came back'}, expects=('WrongCall', 'Unreadable'))
for ending in ('png', 'jpg', 'webp', 'tif'):
    case('save', ending, small_photo, lambda s, ending=ending: (cg.save(s.img, f'bench-out.{ending}'), cg.open(f'bench-out.{ending}'))[1], by_eye(lambda s: s.img), ending == 'jpg')
case('save', 'a cut-out as jpg lies on white', small_photo, lambda s: (cg.save(s.cut, 'bench-out.jpg'), cg.open('bench-out.jpg'))[1], by_eye(lambda s: over_page(s.cut, (1, 1, 1))))
case('save', 'half clear tif', small_photo, lambda s: (cg.save(s.cut, 'bench-out.tif'), cg.open('bench-out.tif'))[1], by_eye(lambda s: s.cut))
case('save', 'a mask', small_photo, lambda s: (cg.save(s.cover, 'bench-out.png'), cg.open('bench-out.png'))[1], by_eye(lambda s: rgba(np.dstack([s.cover] * 3))))

# ---- a set ----


def small_set():
    some = []
    for n, (kind, on, by, move) in enumerate((('ball', 'plain', 0.7, (0.1, 0)), ('vessel', 'white', 0.9, (-0.1, 0.05)), ('box', 'gray', 0.7, (0, -0.1)))):
        name = f'bench-set-{n}.png'
        cg.save(scene(kind, on, h=800, w=1000, by=by, move=move).img, name)
        some.append(name)
    return Scene(names=some)


def judge_same(s, out):
    """Seen again by color alone: the ground is the one that was asked, each thing as large as asked and on one foot line."""
    facts = []
    for one in out:
        img = np.asarray(one.img).astype(int)
        off = np.abs(img[..., :3] - [244, 241, 236]).max(2)
        # A thing is colored or has an edge, a shadow is neither.
        thing = (img[..., :3].max(2) - img[..., :3].min(2) > 45).astype(np.uint8)
        many, _, stats, _ = cv2.connectedComponentsWithStats(thing)
        x, y, wide, high, _ = stats[1 + stats[1:, 4].argmax()] if many > 1 else (0, 0, 0, 0, 0)
        facts.append((max(wide, high) / 1000, (y + high) / 1000, int(off[:20, :20].max())))
    return checks(('all three are made', lambda *_: len(out) == 3), ('equally large', lambda *_: all(abs(one[0] - 0.7) < 0.02 for one in facts)), ('on one foot line', lambda *_: all(abs(one[1] - 0.86) < 0.012 for one in facts)), ('the ground that was asked', lambda *_: all(one[2] <= 1 for one in facts)))(s, out) | {'note_more': '; '.join(f'{a:.3f} {b:.3f}' for a, b, _ in facts) + ''.join(f', left out: {one}' for one in getattr(out, 'left', []))[:200]}


case('same', 'three unlike photos', small_set, lambda s: cg.same(cg.photos(s.names), ground='#f4f1ec', size=(1000, 1000), fills=0.7, foot=0.86), judge_same)
case('usual', 'three unlike photos', small_set, lambda s: cg.usual(cg.photos(s.names)), checks(('the size that all have', lambda s, out: tuple(out.size) == (1000, 800)), ('no photo twice', lambda s, out: not out.twice)))
def unlike_thirds(sheet):
    """Three photos beside each other are three pictures, and not one of them again."""
    wide = sheet.shape[1] // 3
    some = [np.asarray(sheet)[:, n * wide:(n + 1) * wide, :3].astype(np.float32) for n in range(3)]
    return all(np.abs(one - other).mean() > 4 for one, other in itertools.combinations(some, 2))


case('sheet', 'three photos', small_set, lambda s: cg.sheet(cg.photos(s.names), columns=3), checks(('about three to one', lambda s, out: 2 < out.shape[1] / out.shape[0] < 5), ('not empty', lambda s, out: np.asarray(out)[..., :3].std() > 10), ('three unlike photos', lambda s, out: unlike_thirds(out))))


def lit_set():
    some = []
    for n, (kind, light) in enumerate((('ball', 'left'), ('vessel', 'right'), ('box', 'left'))):
        name = f'bench-lit-{n}.png'
        cg.save(scene(kind, 'plain', h=800, w=1000, by=0.7, shadow=0.5, light=light).img, name)
        some.append(name)
    return Scene(names=some)


def judge_one_side(s, out):
    ways = []
    for one in out:
        img = np.asarray(one.img)[..., :3].astype(int)
        thing = cv2.dilate((img.max(2) - img.min(2) > 45).astype(np.uint8), np.ones((9, 9), np.uint8)) > 0
        dark = np.where(thing, 0, np.maximum(0, np.array([244, 241, 236]) - img).max(2) > 3)
        ways.append(int(np.sign(np.nonzero(dark)[1].mean() - np.nonzero(thing)[1].mean())) if dark.any() and thing.any() else 0)
    return checks(('all three are made', lambda *_: len(out) == 3), ('all shadows to one side', lambda *_: len(set(ways)) == 1 and ways[0] != 0))(s, out) | {'note_more': f'sides {ways}'}


case('same', 'photos lit from unlike sides', lit_set, lambda s: cg.same(cg.photos(s.names), ground='#f4f1ec', size=(1000, 1000), fills=0.5, foot=0.8), judge_one_side)

# ---- what joins two tools ----


def arc_laid(s):
    arc = cg.text_on_arc('MADE BY HAND', 200, 40)
    return cg.lay(arc, s.img, at=((800 - arc.shape[1]) // 2, (600 - arc.shape[0]) // 2))


def judge_arc(s, out):
    ys, xs = np.nonzero(np.asarray(out)[..., :3].max(2) < 100)
    far = np.hypot(xs - 399.5, ys - 299.5)
    return checks(('the letters lie on the circle', lambda *_: len(far) > 0 and abs(np.median(far) - 200) < 12), ('even left and right', lambda *_: abs(np.median(xs) - 400) < 15))(s, out) | {'note_more': f'{np.median(far):.0f} of 200 from the middle'}


case('text_on_arc', 'laid round the middle of a page', lambda: Scene(img=rgba(np.ones((600, 800, 3), np.float32) * 0.95)), arc_laid, judge_arc)


def on_own_page(s):
    s.page = rgba(ground('gradient', *s.cover.shape))
    return cg.shadow(s.page, cg.cutout(s.img, mask=s.cover), ground=s.page)


def judge_there(s, out):
    solid = cv2.erode(s.cover, np.ones((9, 9), np.uint8)) > 0.99
    off = float(np.abs(np.asarray(out).astype(int) - getattr(s, 'want', s.img))[solid].mean())
    return {'score': max(0, 100 - 4 * off), 'note': f'the thing is off by {off:.1f} of 255'}


def after_recolor(s):
    cut, s.want = cg.cutout(s.img, mask=s.cover), np.asarray(cg.recolor(s.img, s.cover, '#2f5fb5'))
    return cg.shadow(s.want, cut, ground=s.want)


case('shadow', 'the page was given as the photo, too', lambda: scene('vase', 'plain'), on_own_page, judge_there)
case('shadow', 'a page of the color of the thing was given as the photo, too', lambda: scene('ball', 'plain', color='#f2f0ea'), on_own_page, judge_there)
case('shadow', 'the recolored photo and the cut-out of the old one', lambda: scene('ball', 'plain'), after_recolor, judge_there)


# ---- what code says of a finished picture ----
def said_of_thing(change, keeps=True):
    def call(s):
        said = cg.check.thing(s.img, change(s), s.cover, keeps_color=keeps)
        return [bool(said.ok), str(getattr(said, 'why', said))[:150]]
    return call


def patched(s, size=70):
    made, (x0, y0, x1, y1) = s.img.copy(), box_of(s.cover)
    x, y = (x0 + x1) // 2, (y0 + y1) // 2
    made[y:y + size, x:x + size, :3] = (60, 150, 70)
    return made


for name, change, keeps, is_good in (('a green patch on it', patched, True, False), ('a green patch on a recolored one', lambda s: patched(Scene(img=np.asarray(cg.recolor(s.img, s.cover, '#2f5fb5')).copy(), cover=s.cover)), False, False),
                                     ('untouched', lambda s: s.img, True, True), ('well recolored', lambda s: cg.recolor(s.img, s.cover, '#2f5fb5'), False, True)):
    for kind in ('shoe', 'box'):
        case('check.thing', f'{kind}, {name}', lambda kind=kind: scene(kind, 'plain', shadow=0.4, print_on=kind == 'box'), said_of_thing(change, keeps), lambda s, out, is_good=is_good: {'score': 100 * (out[0] == is_good), 'right': out[0] == is_good, 'note': out[1] if out[0] != is_good else ''})

# ---- odd pictures and wrong calls: each tool on each ----
H, W = 48, 64


def odd_pictures():
    s = scene('ball', 'plain', h=H, w=W)
    img = s.img
    return {'gray, two axes': img[..., 0], 'three colors, no alpha': img[..., :3], 'floats to 1': (img / 255).astype(np.float64), '16 bits': img.astype(np.uint16) * 257, 'big-endian 16 bits': (img.astype(np.uint16) * 257).astype('>u2'), 'a slice with steps': np.repeat(np.repeat(img, 2, 0), 2, 1)[::2, ::2],
            'a picture of PIL': Image.fromarray(img), 'read only': np.frombuffer(img.tobytes(), np.uint8).reshape(img.shape), 'all clear': np.zeros_like(img), 'one pixel': img[:1, :1].copy(), 'one row': img[:1].copy(), 'one column': img[:, :1].copy(), 'all of one color': np.full_like(img, 200)}


WRONG = {'None': None, 'a name': 'mug.jpg', 'an empty array': np.zeros((0, 0, 4), np.uint8), 'with nan': np.full((H, W, 4), np.nan), 'five axes': np.zeros((2, 2, 2, 2, 2)), 'seven channels': np.zeros((H, W, 7), np.uint8)}


def mask_for(img):
    a = np.asarray(img)
    if a.ndim < 2:
        return np.ones((H, W), np.float32)
    m = np.zeros(a.shape[:2], np.float32)
    m[a.shape[0] // 4:a.shape[0] - a.shape[0] // 4, a.shape[1] // 4:a.shape[1] - a.shape[1] // 4] = 1
    return m


TOOLS = {
    'cutout': lambda p: cg.cutout(p), 'cutout with a mask': lambda p: cg.cutout(p, mask=mask_for(p)), 'find': lambda p: cg.find(p), 'lay': lambda p: cg.lay(p, np.full((H, W, 4), 255, np.uint8), at=(0, 0)), 'recolor': lambda p: cg.recolor(p, mask_for(p), '#2f5fb5'),
    'clear': lambda p: cg.clear(p, mask_for(p)), 'shadow': lambda p: cg.shadow(p, mask_for(p), ground='#ffffff'), 'relight': lambda p: cg.relight(p, by=0.3), 'match': lambda p: cg.match(p, np.full((H, W, 4), 90, np.uint8)), 'shading_of': lambda p: cg.shading_of(p, mask_for(p)),
    'sticker': lambda p: cg.sticker(p), 'save': lambda p: cg.save(p, 'bench-odd.png'), 'fit': lambda p: cg.fit(p, (0, 0, 30, 30)), 'free_room': lambda p: cg.free_room(p, size=(1, 1), margin=0), 'write_on': lambda p: cg.write_on(p, 'Hi', keep=[]), 'print_on': lambda p: cg.print_on(p, logo(), (10, 10, 50, 40)),
}


def tried(work, given):
    """'works', 'told': a plain sentence and the help, or what broke and how."""
    try:
        out = work(given)
    except Exception as error:
        name = type(error).__name__
        if name in ('WrongCall', 'NothingFound', 'NoFinder', 'Unreadable'):
            return 'told', ''
        return 'broken', f'{name}: {str(error).splitlines()[0][:110]}'
    a = out if isinstance(out, np.ndarray) else None
    if a is not None and a.dtype.kind == 'f' and not np.isfinite(a).all():
        return 'broken', 'nan in what came back'
    return 'works', ''


def odd_rows(tool):
    """Every odd picture works or is refused in words; every wrong one is refused in words."""
    rows = []
    for name, given in odd_pictures().items():
        rows.append((name, *tried(TOOLS[tool], given)))
    for name, given in WRONG.items():
        if (tool, name) == ('fit', 'a name'):
            # Words are something that it takes.
            continue
        way, why = tried(TOOLS[tool], given)
        rows.append((name, 'broken' if way == 'works' else way, why or ('taken without a word' if way == 'works' else '')))
    return rows


EMPTY = {
    'cutout with a mask': lambda img, m: cg.cutout(img, mask=m), 'recolor': lambda img, m: cg.recolor(img, m, '#2f5fb5'), 'clear': lambda img, m: cg.clear(img, m), 'shadow': lambda img, m: cg.shadow(img, m, ground='#ffffff'), 'match': lambda img, m: cg.match(img, np.full_like(img, 90), thing=m), 'relight': lambda img, m: cg.relight(img, white=m),
    'shading_of': lambda img, m: cg.shading_of(img, m), 'apply_shading': lambda img, m: cg.apply_shading('#2f5fb5', np.ones(img.shape[:2], np.float32), img, m),
}


def mask_rows():
    img = scene('ball', 'plain', h=H, w=W).img
    dot = np.zeros((H, W), np.float32)
    dot[20, 30] = 1
    masks = {'an empty mask': np.zeros((H, W), np.float32), 'a mask of another size': np.ones((H, W + 1), np.float32), 'a mask with nan': np.full((H, W), np.nan), 'a mask of 0 to 1000': np.full((H, W), 1000.0), 'a mask of one pixel': dot, 'a full mask': np.ones((H, W), np.float32), 'a mask of True and False': dot > 0, 'a mask of 0 and 255': (dot * 255).astype(np.uint8)}
    rows = []
    for tool, work in EMPTY.items():
        for name, m in masks.items():
            way, why = tried(lambda p: work(img, p), m)
            wrong = way == 'works' and name in ('an empty mask', 'a mask of another size', 'a mask with nan', 'a mask of 0 to 1000')
            rows.append((f'{tool}, {name}', 'broken' if wrong else way, why or ('taken without a word' if wrong else '')))
    return rows
