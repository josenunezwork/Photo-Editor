"""Going back to an earlier stage, what a stage leaves, and what is measured of a result. Run: desktop/python/test.sh"""
import contextlib
import io
import json
import os
import tempfile
import types
import unittest
from unittest import mock

import numpy as np
from PIL import Image, ImageDraw
from psd_tools import PSDImage

import cg
import glance
import standing
from stages import Marks, what_is_left


class Back(unittest.TestCase):
    def setUp(self):
        self.room = types.ModuleType('cells')
        self.names = self.room.__dict__
        self.marks = Marks(self.room)

    def run_all(self, code):
        exec(code, self.names)

    def test_what_a_stage_changed_in_place_is_as_it_was(self):
        self.run_all('import numpy as np\nimg = np.zeros((9, 8, 4), np.uint8); cut = {"at": [img[2:5, ::-1]]}; many = [1]\nwith open("/dev/null") as file: pass')
        self.marks.take(2)
        for _ in range(2):
            self.run_all('img[:] = 7; many.append(2); other = 1')
            self.marks.take(3)
            self.assertTrue(self.marks.go_back(2))
            self.assertEqual([self.names['img'].max(), self.names['many'], 'other' in self.names], [0, [1], False])
            self.marks.take(2)
        self.names['img'][3] = 5
        self.assertEqual(self.names['cut']['at'][0][1].min(), 5)

    def test_a_cut_out_keeps_what_it_knows_and_a_pen_its_picture(self):
        mask = np.full((4, 4, 4), 255, np.uint8).view(cg.seeing.Cut)
        mask.why = 'seen'
        page = Image.new('RGB', (30, 30))
        self.names.update(mask=mask, page=page, pen=ImageDraw.Draw(page))
        self.marks.take(1)
        self.assertTrue(self.marks.go_back(1))
        self.names['pen'].rectangle((0, 0, 30, 30), fill='red')
        self.assertEqual([self.names['mask'].why, self.names['page'].getpixel((5, 5)), page.getpixel((5, 5))], ['seen', (255, 0, 0), (0, 0, 0)])

    def test_it_says_so_where_something_cannot_be_copied(self):
        self.names['steps'] = (one for one in range(3))
        self.marks.take(1)
        self.assertFalse(self.marks.go_back(1))

    def test_the_last_picture_of_a_stage_is_seen(self):
        names = {'a': np.zeros((50, 60, 4), np.uint8), 'b': np.ones((50, 60)), 'n': 3}
        for code, name, is_mask in (('b = 1\na = 2\nn = 3', 'a', False), ('a = 1\nb[2:3] = 4', 'b', True), ('a = 1\nb = 2\ncg.show(a, over=b)\nprint(a.shape)', 'b', True)):
            left, jpeg = what_is_left(code, names)
            self.assertEqual([left['name'], left['isMask'], left['width'], jpeg[:2]], [name, is_mask, 60, b'\xff\xd8'])


class InAFolder(unittest.TestCase):
    def setUp(self):
        self.was, self.at = os.getcwd(), tempfile.TemporaryDirectory()
        os.chdir(self.at.name)
        self.photo = np.full((120, 160, 4), 255, np.uint8)
        cg.save(self.photo, 'photo.png')

    def tearDown(self):
        os.chdir(self.was)
        self.at.cleanup()

    def said(self, function, *given):
        shown, out = [], io.StringIO()
        with mock.patch.object(cg, 'show', lambda img, **how: shown.append(how)), contextlib.redirect_stdout(out):
            function(*given)
        return json.loads(out.getvalue()), shown


class Glance(InAFolder):
    def test_a_changed_place_is_shown_beside_the_photo(self):
        made = self.photo.copy()
        made[60:80, 100:120, :3] = 0
        cg.save(made, 'made.png')
        _, (_, place) = self.said(glance.result, 'made.png', ['photo.png'])
        x0, y0, x1, y1 = place['at']
        self.assertTrue(85 < x0 <= 100 and 45 < y0 <= 60 and 120 <= x1 < 135 and 80 <= y1 < 95 and 'beside' in place)

    def test_a_check_of_the_table_speaks_with_its_place_and_a_broken_one_is_named(self):
        fault = types.SimpleNamespace(why='The rim is torn.', box=(1, 2, 3, 4), sure=0.9)
        checks = {'rim': lambda seen: types.SimpleNamespace(ok=False, why='', faults=[fault]), 'none': lambda seen: None, 'color': lambda seen: 1 / 0}
        with mock.patch.object(glance, 'CHECKS', checks):
            said, _ = self.said(glance.result, 'photo.png', [])
        self.assertEqual(said['findings'], [{'id': 'rim', 'why': 'The rim is torn.', 'at': [1, 2, 3, 4]}])
        self.assertIn('color: ZeroDivisionError', said['broken'][0])

    def test_a_check_speaks_only_where_a_goal_says_that_it_applies(self):
        photo, made = np.full((200, 200, 4), 255, np.uint8), np.full((200, 200, 4), 255, np.uint8)
        photo[..., :3], made[:, :100, :3] = (120, 90, 60), (240, 240, 240)
        made[:, 100:, :3] = (150, 170, 240)
        for one in (photo, made):
            one[60:140, 60:140, :3] = np.random.default_rng(2).integers(20, 90, (80, 80, 3))
        cg.save(photo, 'thing.png')
        cg.save(made, 'half.png')
        mask = np.zeros((200, 200, 4), np.uint8).view(cg.seeing.Cut)
        mask[60:140, 60:140] = 255
        mask.sure = True
        with mock.patch.object(cg, 'cutout', lambda img: mask):
            by = [[one['id'] for one in self.said(glance.result, 'half.png', ['thing.png'], goals)[0]['findings']] for goals in (['the background is plain gray'], ['the background is a sky'], ['the background is plain gray', 'the price is on it'])]
            same, _ = self.said(glance.result, 'thing.png', ['thing.png'], [])
        self.assertEqual(by, [['ground'], [], []])
        self.assertEqual([one['id'] for one in same['findings']], ['changed'])

    def test_a_thing_is_not_held_to_its_old_color_where_it_is_to_change(self):
        photo, made = np.full((200, 200, 4), 255, np.uint8), np.full((200, 200, 4), 255, np.uint8)
        photo[..., :3] = (120, 90, 60)
        for one, color in ((photo, (180, 30, 30)), (made, (25, 40, 110))):
            one[60:140, 60:140, :3] = color
        made[:20] = photo[:20]
        cg.save(photo, 'thing.png')
        cg.save(made, 'navy.png')
        mask = np.zeros((200, 200), np.float32)
        mask[60:140, 60:140] = 1
        kept, plain = 'the mug keeps its shape', 'the background is plain white'
        cases = [([kept, plain], '', False), (['the mug is navy, its handle as it was', plain], '', False), ([kept, plain], 'Make the mug navy', False), ([kept, plain], 'Put the mug on a plain white background', False), ([kept, plain], '', True)]
        with mock.patch.object(glance.Seen, 'thing', mask):
            held = ['thing' in [one['id'] for one in self.said(glance.result, 'navy.png', ['thing.png'], goals, 1, wish, is_turned)[0]['findings']] for goals, wish, is_turned in cases]
        self.assertEqual(held, [True, False, False, True, False])

    def test_words_as_pixels_are_found_and_a_file_without_words_is_left_alone(self):
        def file(name, layers):
            made = PSDImage.new('RGB', (160, 120))
            for one in layers:
                made.create_pixel_layer(Image.new('RGBA', (40, 20), 'red'), name=one)
            made.save(name)
        file('named.psd', ['Ground', 'Price text'])
        file('plain.psd', ['Ground', 'Mug'])
        cg.save(np.full((50, 50, 4), 255, np.uint8), 'other.png')
        words, none = 'a poster with the words Fresh today', 'cut the mug out, in layers'
        cases = [('named.psd', none, True, []), ('plain.psd', words, True, ['photo.png']), ('plain.psd', words, True, ['other.png']), ('plain.psd', none, True, []), ('plain.psd', words, False, []), ('gone.psd', words, True, [])]
        self.assertEqual([self.said(glance.file_words, name, [said], drew, others)[0] is not None for name, said, drew, others in cases], [True, True, False, False, False, False])
        text = types.SimpleNamespace(kind='type', name='Title', is_group=lambda: False)
        with mock.patch.object(PSDImage, 'open', lambda path: types.SimpleNamespace(width=160, height=120, descendants=lambda: [text])):
            self.assertIsNone(self.said(glance.file_words, 'named.psd', [words], True, [])[0])

    def test_a_place_belongs_to_the_stages_that_changed_it(self):
        made = self.photo.copy()
        made[60:80, 100:120, :3] = 0
        cg.save(made, 'made.png')
        by, _ = self.said(glance.stages_at, [160, 120], [[1, 'photo.png', 160, 120], [2, 'photo.png', 80, 60], [3, 'made.png', 160, 120]], [[100, 60, 120, 80], [0, 0, 20, 20]])
        self.assertEqual(by, [[1, 3], [1]])

    def test_a_place_that_the_first_stage_left_as_in_the_photo_is_not_its_work(self):
        made = self.photo.copy()
        made[60:80, 100:120, :3] = 0
        cg.save(made, 'made.png')
        by, _ = self.said(glance.stages_at, [160, 120], [[0, 'photo.png', 80, 60], [1, 'photo.png', 160, 120], [2, 'made.png', 160, 120]], [[100, 60, 120, 80], [0, 0, 20, 20]], ['photo.png'])
        self.assertEqual(by, [[2], []])


class Standing(InAFolder):
    """A thing with a grain of its own, out of a photo, on a plain page."""
    PAGE = (240, 232, 215, 255)

    def setUp(self):
        super().setUp()
        ys, xs = np.mgrid[0:300, 0:400]
        self.mask = (((xs - 190) / 90) ** 2 + ((ys - 150) / 110) ** 2 < 1) | ((xs > 200) & (xs < 330) & (ys > 90) & (ys < 130))
        grain = np.random.default_rng(3).integers(0, 140, (300, 400, 3), np.uint8)
        self.thing = np.full((300, 400, 4), 255, np.uint8)
        self.thing[..., :3] = np.where(self.mask[..., None], grain, 205)
        cg.save(self.thing, 'thing.png')

        def cutout(img):
            cut = np.dstack([self.thing[..., :3], self.mask.astype(np.uint8) * 255]).view(cg.seeing.Cut)
            cut.sure = True
            return cut
        for one in (mock.patch.object(cg, 'cutout', cutout), mock.patch.object(glance, '_last', None)):
            one.start()
            self.addCleanup(one.stop)

    def page(self, name, x, y, size=(640, 800), draw=None):
        """The thing with the corner of its photo at (x, y) of a page."""
        made = np.zeros((*size, 4), np.uint8)
        made[:] = self.PAGE
        if draw:
            draw(made)
        rows, columns = np.nonzero(self.mask)
        is_in = (rows + y < size[0]) & (columns + x < size[1])
        rows, columns = rows[is_in], columns[is_in]
        made[rows + y, columns + x] = self.thing[rows, columns]
        cg.save(made, name)
        return self.said(glance.result, name, ['thing.png'])[0]

    def test_a_thing_is_measured_and_its_foot_and_rim_are_shown_beside_its_photo(self):
        said = self.page('whole.png', 120, 200)
        self.assertIn('thing 1 in (221, 241, 450, 460), 229 wide, 219 high', said['facts'])
        self.assertEqual([said['findings'], said['signs'], said['broken']], [[], [], []])
        close, (foot, rim) = self.said(glance.feet_and_rims)
        self.assertEqual(len(close['views']), 2)
        (x0, y0, x1, y1), (left, top, right, bottom) = foot['at'], rim['at']
        self.assertTrue(221 <= x0 < 310 < x1 <= 450 and 425 < y0 < 440 and 470 < y1 < 500, foot['at'])
        self.assertEqual([right - left, bottom - top, round(foot['zoom'] * (x1 - x0)), rim['zoom']], [160, 160, 700, 700 / 160])
        # The photo is laid to where the thing stands now.
        np.testing.assert_array_equal(foot['beside'][300:400, 300:350], self.thing[100:200, 180:230])

    def test_a_thing_that_the_edge_cuts_off_though_its_photo_shows_it_whole_is_found_by_code(self):
        found = {x: self.page('cut.png', x, 200)['findings'] for x in (480, 440)}
        self.assertEqual([[one['id'] for one in found[x]] for x in found], [['cut_off'], []])
        self.assertEqual(found[480][0]['at'][2], 800)
        self.assertIn('right edge', found[480][0]['why'])
        # A photo that cuts it off itself shows no more of it, and a picture that fills all of the page may run over its edge.
        self.mask[130:160, :120] = True
        self.assertEqual(self.page('cut.png', 480, 200)['findings'], [])

    def test_words_near_an_edge_and_a_thing_just_in_a_band_are_places_to_look_at(self):
        def words(made, bottom):
            for x in range(100, 300, 20):
                made[bottom - 30:bottom, x:x + 10] = (20, 30, 60, 255)
        near, free = (self.page('words.png', 120, 50, draw=lambda made: words(made, 640 - air)) for air in (12, 40))
        self.assertEqual([len(near['signs']), near['findings'], free['signs']], [1, [], []])
        self.assertRegex(near['facts'][-1], r'for the question whole, .* stand only 1[12] pixels from the bottom edge')

        def band(made):
            made[520:] = (30, 34, 50, 255)
        by = {y: self.page('band.png', 120, y, draw=band) for y in (200, 265, 330)}
        self.assertEqual([len(one['signs']) for one in by.values()], [0, 1, 0])
        self.assertRegex(by[265]['facts'][-1], r'for the question stands, .* band .* thing .* run into each other by only \d pixels')

    def test_things_that_overlap_are_told_apart_by_their_photos(self):
        made = np.zeros((640, 800, 4), np.uint8)
        made[:] = self.PAGE
        other = np.random.default_rng(8).integers(90, 250, (200, 200, 3), np.uint8)
        made[250:450, 300:500, :3] = other
        rows, columns = np.nonzero(self.mask)
        made[rows + 200, columns + 120] = self.thing[rows, columns]
        color, _ = glance._ground(made)
        (one,) = [one for one in standing.parts_of(made, color, {'thing.png': self.thing}, {'thing.png': self.mask.astype(np.float32)}) if one.photo]
        self.assertTrue(np.abs(np.subtract(one.box, (221, 241, 450, 460))).max() <= 2, one.box)
