"""Every usual form of a picture, a mask and a color is taken, and comes to the same. Run: desktop/python/test.sh"""
import contextlib
import io
import os
import tempfile
import types
import unittest
from unittest import mock

import numpy as np
from PIL import Image

import cg
from cg import link, pictures
from cg.asked import color_of
from test_edges import disc, flat, mixed

MASK = np.rint(disc() * 255).astype(np.uint8)
IMG = mixed(MASK / np.float32(255))
SOLID = MASK > 127
ALIKE = {
    'uint8': MASK, 'one more axis': MASK[..., None], 'float64': MASK / 255, 'int64': MASK.astype(np.int64), 'its alpha': np.dstack([IMG[..., :3], MASK]), 'float RGBA': np.dstack([IMG[..., :3], MASK]) / 255, 'PIL': Image.fromarray(MASK),
}
HARD = {'bool': SOLID, 'uint8 of 0 and 1': SOLID.astype(np.uint8), 'over and under': np.where(SOLID, 1.27, -0.08)}
RGB = IMG[..., :3]
PICTURES = {'RGB': RGB, 'float to 1': IMG / 255, 'RGB to 1': RGB / 255, 'float to 255': IMG.astype(np.float32) + 0.2, 'int64': IMG.astype(int), 'alpha to 1': np.dstack([RGB.astype(float), np.ones(MASK.shape)]), 'PIL': Image.fromarray(IMG), 'PIL RGB': Image.fromarray(RGB), 'what has one': types.SimpleNamespace(img=IMG)}


class Forms(unittest.TestCase):
    def setUp(self):
        self.was, self.at, self.views = os.getcwd(), tempfile.TemporaryDirectory(), []
        os.chdir(self.at.name)
        self.addCleanup(self.at.cleanup)
        self.addCleanup(os.chdir, self.was)
        self.desk = types.SimpleNamespace(steps=[], cell=1, views=0, said={}, view=lambda jpeg, _: self.views.append(bytes(jpeg)), call=self.call)
        self.said = io.StringIO()
        for one in (mock.patch.object(link, 'desk', self.desk), contextlib.redirect_stdout(self.said)):
            one.__enter__()
            self.addCleanup(one.__exit__, None, None, None)

    def call(self, tool, args, given):
        """A tool that gives the picture back; what went up is kept. This Mac has no networks for a finer edge."""
        if tool == 'edge':
            return {'ok': True, 'value': {'by': 'mask', 'why': '', 'isPassing': False}}, []
        self.sent = given
        return {'ok': True, 'value': {'ok': True, 'why': '', 'isFilled': True, 'isEven': True, 'against': None, 'larger': 'here'}}, [given[0].tobytes()]

    def shown(self, *given, **named):
        self.desk.views = 0
        cg.show(*given, **named)
        return self.views.pop()

    def test_a_mask(self):
        for right, forms in ((MASK / np.float32(255), ALIKE), (SOLID.astype(np.float32), HARD)):
            whole = {'cutout': cg.cutout(IMG, mask=right), 'show': self.shown(IMG, over=right)}
            for tool in ('recolor', 'clear'):
                getattr(cg, tool)(IMG, right, *(['red'] if tool == 'recolor' else []))
                whole[tool] = self.sent[1]
            for name, form in forms.items():
                with self.subTest(form=name):
                    np.testing.assert_array_equal(cg.cutout(IMG, mask=form), whole['cutout'])
                    self.assertEqual(self.shown(IMG, over=form), whole['show'])
                    cg.recolor(IMG, form, 'red')
                    np.testing.assert_array_equal(self.sent[1], whole['recolor'])
                    cg.clear(IMG, form)
                    np.testing.assert_array_equal(self.sent[1], whole['clear'])

    def test_a_picture(self):
        cut = cg.cutout(IMG, mask=MASK)
        right = {'show': self.shown(IMG), 'lay': cg.lay(cut, IMG, at=(5, 5))}
        for name, form in PICTURES.items():
            with self.subTest(form=name):
                np.testing.assert_array_equal(cg.open(cg.save(form, 'a.png')), IMG)
                self.assertEqual(self.shown(form), right['show'])
                np.testing.assert_array_equal(cg.cutout(form, mask=MASK), cut)
                np.testing.assert_array_equal(cg.recolor(form, MASK, 'red'), IMG)
                np.testing.assert_array_equal(cg.clear(form, MASK), IMG)
                np.testing.assert_array_equal(cg.lay(cut, form, at=(5, 5)), right['lay'])
                page = cg.doc(200, 160)
                page.add(form, 'One')
                np.testing.assert_array_equal(page._layers[0][1], IMG)
                with self.assertRaises(link.Ended):
                    cg.finish(form)
                np.testing.assert_array_equal(cg.open('result.png'), IMG)

    def test_gray(self):
        gray = np.dstack([MASK, MASK, MASK, np.full_like(MASK, 255)])
        for form in (MASK, MASK[..., None], MASK / 255, Image.fromarray(MASK)):
            np.testing.assert_array_equal(pictures.picture(form), gray)
        np.testing.assert_array_equal(cg.open(cg.save(SOLID, 'mask.png'))[..., 0], SOLID * 255)
        with Image.open('mask.png') as saved:
            self.assertEqual(saved.mode, 'L')
        deep = np.full((9, 9, 3), 32896, np.uint16)
        self.assertEqual(pictures.picture(deep)[0, 0].tolist(), [128, 128, 128, 255])

    def test_a_whole_picture_is_laid_and_told(self):
        small = flat((10, 20, 30), (40, 50))
        laid = cg.lay(small[..., :3], IMG, at=(7, 9))
        np.testing.assert_array_equal(laid[9:49, 7:57], small)
        self.assertEqual(self.said.getvalue().count('\n'), 1)
        self.assertIn('laid as a whole picture', self.said.getvalue())
        cg.recolor(IMG, IMG, 'red')
        self.assertIn('covers everything', self.said.getvalue())

    def test_a_color(self):
        self.assertEqual({color_of(one) for one in ('#1f3a8a', '#1f3a8aff', (31, 58, 138), (31, 58, 138, 255), np.array([31, 58, 138, 0]))}, {'#1f3a8a'})
        for one in ((1, 2), (1, 2, 3, 4, 5), (1, 2, 300), 7):
            with self.assertRaisesRegex(cg.WrongCall, 'color must be'):
                color_of(one)

    def test_what_cannot_be_read_is_refused_by_what_came_and_what_is_needed(self):
        cut, holed = cg.cutout(IMG, mask=MASK), MASK / 255
        holed[3, 3] = np.nan
        for mask, came in ((MASK[:9], r'as large as the picture.*\(9, 200\)'), (holed, 'nan'), (MASK[:0], 'empty'), (MASK.astype(str), 'type <U'), ('mask', 'a str'), (MASK / 4.0, 'to 63.75'), (RGB, r'\(160, 200, 3\)')):
            for work in (lambda: cg.cutout(IMG, mask=mask), lambda: cg.recolor(IMG, mask, 'red'), lambda: cg.clear(IMG, mask), lambda: cg.show(IMG, over=mask)):
                with self.subTest(came=came), self.assertRaisesRegex(cg.WrongCall, rf'(?s)must be .*{came}'):
                    work()
        broken = IMG / 255
        broken[0, 0, 0] = np.nan
        for img, came in ((broken, 'nan'), (IMG[:0], 'empty'), (IMG.astype(str), 'type <U'), ([1], 'a list'), (IMG[..., :2], r'\(160, 200, 2\)'), (IMG * 9e3, r'to 1\.\d+e\+06')):
            for work in (lambda: cg.show(img), lambda: cg.save(img, 'a.png'), lambda: cg.cutout(img, mask=MASK), lambda: cg.recolor(img, MASK, 'red'), lambda: cg.clear(img, MASK), lambda: cg.lay(cut, img), lambda: cg.doc(9, 9).add(img, 'One')):
                with self.subTest(came=came), self.assertRaisesRegex(cg.WrongCall, rf'(?s)must be .*{came}'):
                    work()


if __name__ == '__main__':
    unittest.main()
