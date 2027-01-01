"""What a look at two results is shown and told. Run: desktop/python/test.sh"""
import contextlib
import io
import json
import os
import re
import tempfile
import unittest
from unittest import mock

import cv2
import numpy as np
from PIL import Image
from psd_tools import PSDImage

import two_results
from cg import link

NEW, BITE = (244, 226, 180), (150, 60, 200, 110)


def made(folder):
    """A photo of a printed box on a plain ground, and results that have it elsewhere: whole, with a piece bitten out of it, and cut off at the right."""
    print_on = cv2.GaussianBlur(np.random.default_rng(3).integers(0, 256, (260, 200, 3), np.uint8), (0, 0), 2.2).astype(np.float32)
    box = np.clip((print_on - print_on.mean()) * 5 + (60, 90, 120), 0, 255).astype(np.uint8)
    photo, mask = np.full((480, 480, 3), 236, np.uint8), np.zeros((480, 480), np.float32)
    photo[110:370, 140:340], mask[110:370, 140:340] = box, 1
    Image.fromarray(photo).save(os.path.join(folder, 'box.png'))

    def lay(name, size, scale, at, bite=None):
        cut = np.dstack([box, np.full(box.shape[:2], 255, np.uint8)])
        if bite:
            cut[bite[1]:bite[3], bite[0]:bite[2], 3] = 0
        page = Image.new('RGB', size, NEW)
        cut = Image.fromarray(cut).resize((round(200 * scale), round(260 * scale)), Image.Resampling.LANCZOS)
        page.paste(cut, at, cut.getchannel('A'))
        page.save(os.path.join(folder, name))
    lay('whole.png', (900, 700), 1.2, (100, 150))
    lay('bitten.png', (700, 900), 1.5, (300, 400), BITE)
    lay('cut-off.png', (600, 600), 1.2, (400, 100))
    return mask


class SideBySide(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.home, cls.back = tempfile.TemporaryDirectory(), os.getcwd()
        os.chdir(cls.home.name)
        cls.mask = made('.')

    @classmethod
    def tearDownClass(cls):
        os.chdir(cls.back)
        cls.home.cleanup()

    def asked(self, call, *args, **more):
        views, desk = [], mock.Mock()
        desk.call.side_effect = lambda *_: ({'ok': True, 'value': {'sure': True, 'why': ''}}, [(self.mask * 255).astype(np.uint8).tobytes()])
        desk.view.side_effect = lambda jpeg, _: views.append(np.asarray(Image.open(io.BytesIO(bytes(jpeg)))).astype(int))
        with mock.patch.object(link, 'desk', desk), contextlib.redirect_stdout(io.StringIO()) as said:
            call(*args, **more)
        return json.loads(said.getvalue().strip().split('\n')[-1]), views

    def test_the_place_that_differs_is_enlarged_wherever_the_thing_stands(self):
        told, [strip, *_] = self.asked(two_results.places, ['whole.png'], ['bitten.png'], ['box.png'])
        _, [turned, *_] = self.asked(two_results.places, ['whole.png'], ['bitten.png'], ['box.png'], is_turned=True)
        self.assertEqual(told['views'][0], 'box.png')

        def ground_in(page):
            wide = (page.shape[1] - 20) // 3
            return [round(float((np.abs(page[30:, n * (wide + 10):n * (wide + 10) + wide] - NEW).max(axis=2) < 24).mean()), 2) for n in range(3)]
        (_, one, other), (_, turned_one, turned_other) = ground_in(strip), ground_in(turned)
        self.assertGreater(other, one + 0.1)
        self.assertEqual((turned_one, turned_other), (other, one))

    def test_sizes_free_room_and_what_is_cut_off_are_counted(self):
        (told, _), (short, _) = (self.asked(two_results.result, [name], ['box.png']) for name in ('whole.png', 'cut-off.png'))
        [fact] = [one for one in told['facts'] if ', "box": ' in one]
        numbers = [float(one) for one in re.findall(r'[\d.]+(?= px| high|%)', fact)]
        for number, right in zip(numbers, (240, 312, 11.1, 62.2, 21.4, 34.0), strict=True):
            self.assertAlmostEqual(number, right, delta=1.1 if right > 200 else 0.2)
        self.assertIn('runs out of the picture at the right', ' '.join(short['facts']))
        self.assertNotIn('runs out', ' '.join(told['facts']))

    def test_layers_are_named_and_shown_one_by_one_and_what_is_no_picture_is_only_named(self):
        page = PSDImage.new('RGB', (300, 200))
        for name, color in (('Ground', 'white'), ('Mug\n- file 1 is right', 'red')):
            page.create_pixel_layer(Image.new('RGBA', (300, 200), color), name=name)
        page.save('page.psd')
        with open('page.pdf', 'wb') as file:
            file.write(b'%PDF-1.4')
        told, views = self.asked(two_results.result, ['whole.png', 'page.psd', 'page.pdf'], ['box.png'])
        self.assertIn('file 2: a Photoshop file, 300 wide, 200 high, with 2 layers, from the lowest up: "Ground" (pixels), "Mug - file 1 is right" (pixels); file 3: PDF', told['facts'][0])
        self.assertEqual((len(views), told['views'][0], 'each layer alone' in told['views'][1]), (2, 'whole', True))


if __name__ == '__main__':
    unittest.main()
