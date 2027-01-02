"""Going back to an earlier stage, what a stage leaves, and what is measured of a result. Run: desktop/python/test.sh"""
import contextlib
import io
import json
import os
import tempfile
import tracemalloc
import types
import unittest
from unittest import mock

import cv2
import numpy as np
from PIL import Image, ImageDraw
from psd_tools import PSDImage

import cg
import glance
import standing
from cg.rooms import margin_of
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
            left, (jpeg,) = what_is_left(code, names)
            self.assertEqual([left['name'], left['isMask'], left['width'], jpeg[:2]], [name, is_mask, 60, b'\xff\xd8'])

    def test_a_picture_as_large_as_the_photo_comes_once_more_for_the_screen_and_nothing_else_changes_by_it(self):
        photo = np.random.default_rng(4).integers(0, 255, (900, 2000, 4), np.uint8)
        photo[..., 3] = 255
        # Right beside its edge, and not seen, lies black.
        cut = np.full((900, 2000, 4), (200, 30, 30, 255), np.uint8)
        cut[:, 1001:] = 0
        names = {'photo': photo, 'cut': cut, 'light': cut / 255, 'piece': photo[:, 1:], 'mask': photo[..., 0]}

        def left(name, whole=(2000, 900)):
            return what_is_left(f'{name} = 1', names, whole)[1]
        self.assertEqual({name: len(left(name)) for name in names}, {'photo': 2, 'cut': 2, 'light': 2, 'piece': 1, 'mask': 1})
        for name in names:
            self.assertEqual(left(name)[:1], left(name, None))
        self.assertEqual(Image.open(io.BytesIO(left('photo')[1])).size, (1600, 720))
        for name in ('cut', 'light'):
            from_red_to_white = np.asarray(Image.open(io.BytesIO(left(name)[1])))[300, :, 0]
            self.assertGreater(from_red_to_white.min(), 190)
        with mock.patch('stages.cv2.resize', side_effect=MemoryError):
            self.assertEqual(left('photo'), left('photo', None))
        names['photo'] = photo[:200, :480]
        self.assertEqual(len(left('photo', (480, 200))), 1)

    def test_the_picture_for_the_screen_takes_less_memory_than_the_one_it_is_made_of(self):
        cut = np.zeros((4000, 6000, 4), np.uint8)
        tracemalloc.start()
        self.assertEqual(len(what_is_left('cut = 1', {'cut': cut}, (6000, 4000))[1]), 2)
        taken = tracemalloc.get_traced_memory()[1]
        tracemalloc.stop()
        self.assertLess(taken, cut.nbytes)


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

    def test_a_second_thing_in_front_is_a_place_to_look_at_and_no_fault(self):
        photo = np.full((200, 200, 4), 255, np.uint8)
        photo[..., :3] = (120, 90, 60)
        photo[40:160, 40:160, :3] = np.random.default_rng(2).integers(60, 90, (120, 120, 1))
        made, mask = photo.copy(), np.zeros((200, 200), np.float32)
        mask[40:160, 40:160] = 1
        made[mask < 0.5, :3] = (200, 225, 205)
        made[110:150, 60:100, :3] = np.random.default_rng(3).integers(200, 230, (40, 40, 1))
        cg.save(photo, 'thing.png')
        cg.save(made, 'front.png')
        with mock.patch.object(glance.Seen, 'thing', mask):
            said, _ = self.said(glance.result, 'front.png', ['thing.png'], ['the backpack is unchanged', 'a mug stands in front of it'])
        self.assertEqual([one for one in said['findings'] if one['id'] == 'thing'], [])
        self.assertEqual(sum('lies over the thing' in one for one in said['signs']), 1)

    def test_a_lost_part_says_how_much_of_the_thing_it_is_though_its_place_is_as_large_as_that_of_a_small_hole(self):
        photo = np.full((200, 200, 4), 255, np.uint8)
        photo[..., :3] = (120, 90, 60)
        photo[50:150, 50:150, :3] = 250
        cg.save(photo, 'thing.png')
        mask = np.zeros((200, 200), np.float32)
        mask[50:150, 50:150] = 1
        found = []
        for name, high, wide in (('hole.png', slice(90, 105), slice(90, 105)), ('half.png', slice(50, 100), slice(50, 150))):
            made = photo.copy()
            made[mask < 0.5, :3] = (40, 90, 60)
            made[high, wide, :3] = (40, 90, 60)
            cg.save(made, name)
            with mock.patch.object(glance.Seen, 'thing', mask):
                found += [one for one in self.said(glance.result, name, ['thing.png'], ['the mug is unchanged'])[0]['findings'] if one['id'] == 'thing']
        hole, half = found
        size = [(x1 - x0) * (y1 - y0) for x0, y0, x1, y1 in (hole['at'], half['at'])]
        self.assertLess(abs(size[0] / size[1] - 1), 0.1)
        self.assertTrue(0.01 < hole['share'] < 0.03 and 0.4 < half['share'] <= 0.5, (hole, half))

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
        is_in = (rows + y < size[0]) & (columns + x < size[1]) & (columns + x >= 0)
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

    def test_that_the_edge_cuts_a_thing_off_is_a_fact_for_the_look_a_sign_where_nobody_looks_and_never_a_finding(self):
        """A wish may ask for it."""
        def told(said):
            facts = [one for one in said['facts'] if 'cuts off' in one]
            self.assertEqual([said['findings'], [f'a place to look at for the question whole, which may be right: {one}' for one in said['signs']]], [[], facts])
            return facts
        (fact,), none = told(self.page('cut.png', 480, 200)), told(self.page('cut.png', 440, 200))
        self.assertRegex(fact, r'for the question whole, which may be right: The right edge .* \(581, 241, 800, 460\), though thing\.png shows all of it\.')
        self.assertEqual(none, [])
        # A photo that cuts it off itself shows no more of it.
        self.mask[130:160, :120] = True
        self.assertEqual(told(self.page('cut.png', 480, 200)), [])

    def near_edge(self, size, air, left=300):
        """What is said of a mark so far from the foot of a page, or with `left` from its left edge."""
        made = np.zeros((*size, 4), np.uint8)
        made[:] = self.PAGE
        made[size[0] - air - 40:size[0] - air, left:left + 90] = (20, 30, 60, 255)
        cg.save(made, 'mark.png')
        return len([one for one in self.said(glance.result, 'mark.png', [])[0]['facts'] if 'stand only' in one])

    def test_air_is_counted_against_the_height_at_the_foot_and_against_the_shorter_side_at_the_left(self):
        tall, wide = (1500, 1060), (600, 2000)
        self.assertEqual([self.near_edge(tall, 40), self.near_edge(tall, 50), self.near_edge(wide, 200, 40), self.near_edge(wide, 200, 15)], [1, 0, 0, 1])

    def test_as_much_air_as_free_room_leaves_is_enough(self):
        for size in ((1920, 1080), (1600, 900), (1000, 1000), (3508, 1200)):
            air = margin_of(size)
            self.assertEqual([self.near_edge(size, air), self.near_edge(size, air // 2)], [0, 1], size)

    def test_two_boxes_that_overlap_where_nothing_is_do_not_run_into_each_other(self):
        """The arm of the thing leaves the lower right corner of its box empty, and its body reaches the foot of it."""
        def draw(made):
            made[452:512, 430:550] = (20, 30, 60, 255)
        self.assertEqual([one for one in self.page('corner.png', 120, 200, draw=draw)['facts'] if 'run into' in one], [])
        (left, right) = (standing.Part('thing', (221, 241, 450, 460), self.mask[41:260, 101:330], 1), standing.Part('mark', (425, 455, 485, 475), np.ones((20, 60), bool), 1))
        self.assertEqual([left.is_in((425, 455, 450, 460)), right.is_in((425, 455, 450, 460)), left.is_in((300, 455, 330, 460))], [False, True, True])

    def test_a_thing_is_known_by_its_outline_alone_also_sized_and_turned(self):
        made = np.zeros((640, 800, 4), np.uint8)
        made[:] = self.PAGE
        small = cv2.resize(self.mask[:, ::-1].astype(np.uint8), None, fx=0.7, fy=0.7, interpolation=cv2.INTER_NEAREST) > 0
        rows, columns = np.nonzero(small)
        # None of the photo's own grain, so no point can tell.
        made[rows + 300, columns + 200, :3] = np.random.default_rng(5).integers(0, 140, (len(rows), 3))
        color, _ = glance._ground(made)
        with mock.patch.object(standing, '_find_by_points', lambda parts, *_: parts):
            one = standing.parts_of(made, color, {'thing.png': self.thing}, {'thing.png': self.mask.astype(np.float32)})[0]
        self.assertEqual(one.photo, 'thing.png')
        # The left end of the arm, which is its right end in the photo.
        self.assertTrue(np.abs(one.way @ (329, 110, 1) - (200 + 70 * 0.7, 300 + 110 * 0.7)).max() < 2, one.way)

    def test_what_was_wanted_so_is_told_to_the_look_and_never_held_against_it(self):
        """Three wishes for each sign: what code sees there is right, and only whoever knows the wish can say so."""
        def patch(x0, y0, x1, y1, color):
            return lambda made: made.__setitem__(np.s_[y0:y1, x0:x1], (*color, 255))
        dark, wood = (20, 30, 60), (120, 80, 50)
        wanted = {
            'it steps in from the left edge, cut off by it': (-180, 200, None), 'it leaves the page at the right': (520, 200, None), 'large, and cut off at the foot': (120, 480, None),
            'a small mark right in the corner': (120, 100, patch(788, 628, 796, 636, dark)), 'a line of words close to the foot': (120, 100, patch(200, 610, 500, 630, dark)), 'a mark close to the top': (120, 200, patch(300, 6, 380, 30, dark)),
            'it stands on a shelf': (120, 200, patch(0, 457, 800, 500, wood)), 'its foot sinks into a strip of sand': (120, 200, patch(0, 455, 800, 640, wood)), 'its arm just reaches over the mark': (120, 200, patch(440, 292, 560, 330, dark)),
        }
        facts = {}
        for wish, (x, y, draw) in wanted.items():
            said = self.page('wanted.png', x, y, draw=draw)
            self.assertEqual([said['findings'], [one for one in said['signs'] if 'cuts off' not in one], said['broken']], [[], [], []], wish)
            facts[wish] = [one for one in said['facts'] if 'to look at' in one]
            self.assertTrue(all('which may be right' in one for one in facts[wish]), wish)
        # Each sign is among them, or this would show nothing.
        for word in ('cuts off', 'stand only', 'run into each other'):
            self.assertTrue(any(word in one for some in facts.values() for one in some), word)
        blank = np.zeros((300, 400, 4), np.uint8)
        blank[:] = self.PAGE
        cg.save(blank, 'blank.png')
        self.assertEqual(self.said(glance.result, 'blank.png', [])[0]['findings'], [])

    def test_words_near_an_edge_and_a_thing_just_in_a_band_are_places_to_look_at(self):
        def words(made, bottom):
            for x in range(100, 300, 20):
                made[bottom - 30:bottom, x:x + 10] = (20, 30, 60, 255)
        def places(said):
            self.assertEqual([said['findings'], said['signs']], [[], []])
            return [one for one in said['facts'] if 'to look at' in one]
        near, free = (self.page('words.png', 120, 50, draw=lambda made: words(made, 640 - air)) for air in (12, 40))
        self.assertEqual([len(places(near)), places(free)], [1, []])
        self.assertRegex(near['facts'][-1], r'for the question whole, .* stand only 1[12] pixels from the bottom edge')

        def band(made):
            made[520:] = (30, 34, 50, 255)
        by = {y: self.page('band.png', 120, y, draw=band) for y in (200, 265, 330)}
        self.assertEqual([len(places(one)) for one in by.values()], [0, 1, 0])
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
