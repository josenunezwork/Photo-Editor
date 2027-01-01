"""What each tool takes, on one scene in several sizes: the seconds of the first call, of one on another photo when all is loaded, and of the same call again. The app around it reads the memory."""
import cProfile
import gc
import pstats
import time as _time

from cg import link

SIZES = {'2': (1250, 1600), '12': (3000, 4000), '48': (6000, 8000)}


def large_scene(megapixels):
    h, w = SIZES[megapixels]
    small = scene('vessel', 'boards', h=min(h, 1500), w=min(w, 2000), shadow=0.4, by=0.8)
    size = (w, h)
    img = small.img if small.img.shape[:2] == (h, w) else cv2.resize(small.img, size, interpolation=cv2.INTER_CUBIC)
    cover = small.cover if small.cover.shape == (h, w) else np.clip(cv2.resize(small.cover, size, interpolation=cv2.INTER_LINEAR), 0, 1)
    img[..., 3] = 255
    return Scene(img=img, cover=cover, hole=(cv2.dilate(cover, np.ones((9, 9), np.uint8)) > 0.02).astype(np.float32), cut=np.dstack([img[..., :3], np.rint(cover * 255).astype(np.uint8)]), page=np.full_like(img, 240), h=h, w=w)


def own_page(s):
    page = cg.doc(s.w, s.h)
    page.add(s.img, 'Ground')
    page.add(s.cut, 'Thing')
    page.add(cg.text('Fresh today', s.h // 12), 'Title', at=(40, 40))
    return page.save('bench-time.psd')


def again_layered(s):
    card = cg.layered('bench-time.psd')
    card.set({'Title': 'Clay bowl'})
    return card.img


TIMED = {
    'open jpg': lambda s: cg.open('bench-time.jpg'), 'save png': lambda s: cg.save(s.img, 'bench-time-out.png'), 'save jpg': lambda s: cg.save(s.img, 'bench-time.jpg'),
    'cutout': lambda s: cg.cutout(s.img), 'cutout with a mask': lambda s: cg.cutout(s.img, mask=s.cover), 'find': lambda s: cg.find(s.img), 'lay': lambda s: cg.lay(s.cut, s.page), 'shadow on a ground': lambda s: cg.shadow(s.img, s.cover, ground='#f0f0f0'),
    'recolor': lambda s: cg.recolor(s.img, s.cover, '#2f5fb5'), 'clear': lambda s: cg.clear(s.img, s.hole), 'relight': lambda s: cg.relight(s.img, by=0.3), 'match': lambda s: cg.match(s.img, s.page), 'shading_of': lambda s: cg.shading_of(s.img, s.cover),
    'apply_shading': lambda s: cg.apply_shading('#2f5fb5', s.cover * 0.3 + 0.7, s.img, s.cover), 'sticker': lambda s: cg.sticker(s.cut), 'fit smaller': lambda s: cg.fit(s.img, (0, 0, 1000, 1000)), 'free_room': lambda s: cg.free_room(s.img, keep=s.cover, size=(s.w // 5, s.h // 12)),
    'write_on': lambda s: cg.write_on(s.img, 'Fresh today', keep=s.cover), 'print_on': lambda s: cg.print_on(s.img, logo(), (s.w * .42, s.h * .45, s.w * .58, s.h * .6), anyway=True), 'text': lambda s: cg.text('Fresh today', s.h // 12), 'doc and save': own_page, 'layered: open, set, draw': again_layered,
}
ONLY_ONCE = ('open jpg', 'save png', 'save jpg', 'text')


class Traffic:
    """Counts what goes up to the app and comes back, in bytes, and how often the same picture goes up in one call of a tool."""

    def __init__(self):
        self.up = self.down = self.calls = self.twice = 0
        self.seen = set()
        self.plain = link.desk.call

    def __enter__(self):
        def call(tool, args, pictures):
            self.calls += 1
            for one in pictures:
                key = (one.shape, one[::97, ::89].tobytes())
                self.twice += one.nbytes if key in self.seen else 0
                self.seen.add(key)
                self.up += one.nbytes
            message, blocks = self.plain(tool, args, pictures)
            self.down += sum(len(one) for one in blocks)
            return message, blocks
        link.desk.call = call
        return self

    def __exit__(self, *_):
        del link.desk.call


def timed(name, s):
    gc.collect()
    with Traffic() as traffic:
        began = _time.perf_counter()
        why = ''
        try:
            out = TIMED[name](s)
        except Exception as error:
            out, why = None, f'{type(error).__name__}: {str(error).splitlines()[0][:140]}'
        took = _time.perf_counter() - began
    del out
    write_down({'seconds': round(took, 3), 'why': why, 'up': traffic.up, 'down': traffic.down, 'calls': traffic.calls, 'twice': traffic.twice})


def profiled(name, s):
    """Where the time of Python itself goes, when the app has its answers already: the parts of cg and the slowest single functions."""
    watch = cProfile.Profile()
    watch.enable()
    try:
        TIMED[name](s)
    except Exception:
        pass
    watch.disable()
    rows = []
    for (file, line, function), (_, many, own, whole, _) in pstats.Stats(watch).stats.items():
        where = file.split('/python/')[-1] if '/python/' in file else file.split('/')[-1]
        rows.append([f'{where}:{line} {function}' if file != '~' else function, many, round(own, 2), round(whole, 2)])
    write_down({'own': sorted(rows, key=lambda r: -r[2])[:8], 'cg': sorted([r for r in rows if r[0].startswith('cg/') and r[3] >= 0.05], key=lambda r: -r[3])[:16]})
