"""Which lines of a program its finished picture is made of. Run: desktop/python/test.sh"""
import contextlib
import io
import types
import unittest
from unittest import mock

import cv2
import numpy as np

import cg
from cg import known_cuts, link, selfcheck
from cg.feeds import feeding
from test_edges import disc, flat, mixed

CUT = 'img = cg.open("mug.jpg")\ncut = cg.cutout(img)\n'


def fed(*cells):
    """The lines of the first cell that feed what the last one hands over."""
    codes = dict(enumerate(cells, 1))
    lines = feeding(codes, cells[-1].count('\n') + 1)
    return lines and sorted(line for cell, line in lines if cell == 1)


class WhatFeedsTheResult(unittest.TestCase):
    def test_what_was_made_anew_feeds_nothing(self):
        self.assertEqual(fed(f'{CUT}cg.look("is it clean")', 'cut = cg.cutout(img, mask=np.ones(3))\ncg.finish(cg.lay(cut, "#fff"))'), [1])
        self.assertEqual(fed(f'{CUT}print(cut.ok, cut.why, img.shape)\nx0, y0, x1, y1 = cut.box\ntitle = cg.text("Mug", 40)\nassert title.shape[1] < x0', 'own = cg.cutout(img, mask=np.ones(3))\ncg.finish(cg.lay(title, own.img))'), [1, 5])
        # An abandoned draft copied from img must not join img with result via copy().
        self.assertEqual(fed(f'{CUT}draft = img.copy()\ndraft[:] = cut.img\ncg.look("is it clean")', 'own = cg.cutout(img, mask=np.ones(3))\nresult = img.copy()\nresult[:] = own.img\ncg.finish(result)'), [1])

    def test_what_goes_on_by_any_way_feeds_it(self):
        for way in ('cg.finish(cut)', 'cut2 = cg.cutout(img, mask=cut.mask)\ncg.finish(cut2)', 'page = np.zeros_like(img)\npage[:9] = cut.img[:9]\ncg.finish(page)',
                    'page = img.copy()\npart = page[2:8]\npart[:] = cut.img[2:8]\ncg.finish(page)', 'all_of_it = []\nall_of_it.append(cut)\ncg.finish(all_of_it)',
                    'page = img.copy()\ncv2.fillPoly(page, [cut.line], 1)\ncg.finish(page)', 'page = img.copy()\nnp.copyto(page, cut.img)\ncg.finish(page)', 'page = img.copy()\nnp.add(page, cut.img, out=page)\ncg.finish(page)',
                    'def on(page):\n    return cg.lay(cut, page)\ncg.finish(on(img))', 'page = img.copy()\ndef on():\n    page[:] = cut.img\non()\ncg.finish(page)', 'on = lambda: cut.img\ncg.finish(on())', 'page = img.copy()\ndef on(one):\n    page[:] = one.img\non(cut)\ncg.finish(page)', 'page = img.copy()\ndef on(at):\n    page[at] = cut.img[at]\nlist(map(on, range(9)))\ncg.finish(page)',
                    'if img.any():\n    cut = cg.cutout(img, mask=np.ones(3))\ncg.finish(cut)', 'for one in (cut, img):\n    page = one\ncg.finish(page)', 'page = img.copy()\npage += cut.img\ncg.finish(page)',
                    'from PIL import Image, ImageDraw\npage = Image.new("RGB", (9, 9))\npen = ImageDraw.Draw(page)\npen.bitmap((0, 0), cut.small)\ncg.finish(page)', 'if (page := cut) is not None:\n    cg.finish(page)',
                    'page = img.copy()\nout = {}\nout["a"] = page\npage[:] = cut.img\ncg.finish(out["a"])',
                    'page = img.copy()\nout = [None]\nout[0] = page\npage[:] = cut.img\ncg.finish(out[0])',
                    'import types\npage = img.copy()\nbox = types.SimpleNamespace()\nbox.page = page\npage[:] = cut.img\ncg.finish(box.page)',
                    'page = img.copy()\nout = []\nout += [page]\npage[:] = cut.img\ncg.finish(out)',
                    'page = img.copy()\nout = [img] + [page]\npage[:] = cut.img\ncg.finish(out)',
                    'page = img.copy()\nout = [page] * 2\npage[:] = cut.img\ncg.finish(out)',
                    'page = img.copy()\nout = {} | {"a": page}\npage[:] = cut.img\ncg.finish(out["a"])',
                    'page = img.copy()\nnp.maximum(page, cut.img, page)\ncg.finish(page)',
                    'page = img.copy()\ncv2.add(page, cut.img, page)\ncg.finish(page)',
                    'page = img.copy()\ncv2.addWeighted(page, .5, cut.img, .5, 0, page)\ncg.finish(page)',
                    'page = img.copy()\ncv2.copyTo(cut.img, np.ones((10, 10), np.uint8), page)\ncg.finish(page)',
                    'page = img.copy()\ncv2.resize(cut.img, (10, 10), page)\ncg.finish(page)',
                    'page = img.copy()\ncut.img.clip(0, 255, page)\ncg.finish(page)',
                    'page = img.copy()\none = {"a": page}\ntwo = one.copy()\ntwo["a"][:] = cut.img\ncg.finish(one["a"])',
                    'one = [img.copy()]\ntwo = one.copy()\ntwo[0][:] = cut.img\ncg.finish(one)',
                    'page = img.copy()\nsame = np.ma.masked_array(page, False)\nsame[:] = cut.img\ncg.finish(page)',
                    'page = img[..., 0].copy()\nsame = np.asmatrix(page)\nsame[:] = cut.img[..., 0]\ncg.finish(page)',
                    'from functools import partial\npage = img.copy()\non = partial(np.copyto, page)\non(cut.img)\ncg.finish(page)',
                    'page = img.copy()\ndef format(a):\n    return a\nkept = format(page)\npage[:] = cut.img\ncg.finish(kept)'):
            with self.subTest(way):
                self.assertIn(2, fed(CUT, way))

    def test_where_it_cannot_be_followed_nobody_knows(self):
        for way in ('cg.save(cut, "a.png")\ncg.finish("a.png")', 'exec("cut = 1")\ncg.finish(img)', 'class A:\n    pass\ncg.finish(img)', 'match cut:\n    case page:\n        pass\ncg.finish(page)', 'from cg import cutout\ncg.finish(img)', 'page = cg.doc(9, 9)\ncg.finish(img)',
                    'def end():\n    cg.finish(img)\nend()'):
            with self.subTest(way):
                self.assertIsNone(fed(CUT, way))
        self.assertIsNone(fed(f'{CUT}if not cut.ok:\n    cg.look("is it clean")\ncut = img', 'cg.finish(cut)'))
        self.assertIsNone(feeding({1: None, 2: 'cg.finish(img)'}, 1))
        # What stands behind the end of a cell never ran.
        self.assertIn(2, fed(f'{CUT}cg.look("is it clean")\ncut = img', 'cg.finish(cut)'))


class ADoubtOfWhatWasLeftBehind(unittest.TestCase):
    def test_it_goes_with_its_work_and_stays_with_it(self):
        desk = types.SimpleNamespace(steps=[], cell=1, views=0, said={}, codes={}, call=lambda *_: ({'ok': True, 'value': {'by': 'mask', 'why': '', 'isPassing': False}}, []))
        mask = disc()
        photo, wide = mixed(mask), cv2.dilate(mask, np.ones((13, 13)))
        names = {'cg': cg, 'np': np, 'photo': photo, 'good': mask, 'wide': wide}
        first = 'cut = cg.cutout(photo, mask=wide)\nblack = np.zeros_like(photo)\nblack[..., 3] = 255\nresult = cg.lay(cut, black)\n'
        for again, ways in (('', {'on'}), ('cut = cg.cutout(photo, mask=good)\nresult = cg.lay(cut, black)\n', {'gone'})):
            desk.steps.clear()
            desk.codes = {1: first, 2: f'{again}cg.finish(result)'}
            with mock.patch.object(link, 'desk', desk), mock.patch.object(known_cuts, '_known', []), mock.patch.object(known_cuts, '_masks', []), contextlib.redirect_stdout(io.StringIO()):
                room = dict(names)
                for desk.cell, code in desk.codes.items():
                    with mock.patch('cg.talk.save'), contextlib.suppress(link.Ended):
                        exec(compile(code, f'<cell {desk.cell}>', 'exec'), room)
            self.assertEqual({one['went'] for one in desk.said['steps_end']}, ways)


if __name__ == '__main__':
    unittest.main()
