"""What a filled place shows and its ground has nowhere, an edge or an even field, and what is the ground's own. The app is played as in test_clearing.py. Run: desktop/python/test.sh"""
import contextlib
import io
import unittest
from unittest import mock

import cv2
import numpy as np

import cg
from cg import check, clearing, edges, left_over, link, selfcheck, shades
from cg.check import _unlike
from cg.check._cleared import Place
from test_clearing import App, BOARDS, DISC, GLAZE, HIGH, LETTERS, SAND, SKY, THING, WALL, WIDE, XS, YS, colored, grain, in_rows, near, only_light, standing

SHORE = colored(np.where(YS > 138, 105 + grain(5, 2.5), 215 - 0.15 * YS + grain(2, 1.2)))
ROCKS = np.where(YS[..., None] > 176 - 0.25 * XS[..., None], colored(110 + grain(30, 1.6) + grain(12, 5), (1, 0.97, 0.94)), colored(205 - 0.1 * YS + grain(1.5, 1.3), (0.9, 0.95, 1)))
TILES = colored(np.where((XS % 64 < 3) | (YS % 64 < 3), 62, 118 + 14 * np.sin(XS // 64 * 2.1 + YS // 64 * 3.7)) + grain(2, 1.3))
WATER, STONES = colored(190 + grain(1.5, 1.2) + grain(9, 16)), colored(150 + grain(4, 1.2) + grain(18, 5))
CLOUDS = colored(200 - 0.1 * YS + grain(9, 40) + grain(1.5, 1.2))
WOOD = colored(150 + 9 * cv2.GaussianBlur(grain(20), (0, 0), 30, None, 1.2) + grain(1.5, 0.8))


def weave(wide, turned):
    """Threads that cross each other, so many pixels wide and turned by so much."""
    along, across = XS * np.cos(turned) + YS * np.sin(turned), YS * np.cos(turned) - XS * np.sin(turned)
    return colored(120 + 22 * np.sin(along * np.pi / wide) * np.sin(across * np.pi / wide) + grain(2, 0.8))


def trees(seed, rough=2):
    """Dark trees of every height before an evening sky with so much grain."""
    tops = cv2.GaussianBlur(np.random.default_rng(seed).normal(0, 1, (1, WIDE)).astype(np.float32), (0, 0), 5)
    return colored(np.where(YS > 150 + 25 * tops / tops.std(), 70 + grain(16, 2.5), 215 - 0.15 * YS + grain(rough, 1.2)))


def lighter(ground, by):
    return np.dstack([np.clip(ground[..., :3].astype(int) + by, 0, 255).astype(np.uint8), ground[..., 3]])


def clouded(ground, by):
    """That ground with a soft cloud where the thing stood, as much darker in its middle."""
    return lighter(ground, -by * np.clip(cv2.distanceTransform(near(THING, 4).astype(np.uint8), cv2.DIST_L2, 5) / 24, 0, 1)[..., None])


def cleared(photo, ground, **ways):
    app = App(ground, **{'light': only_light, **ways})
    with mock.patch.object(link, 'desk', app), contextlib.redirect_stdout(io.StringIO()):
        return cg.clear(photo, THING), app.asked


class Ground(unittest.TestCase):
    def test_an_edge_or_an_even_field_that_the_ground_has_nowhere_shows(self):
        for name, ground, made, kind, (top, bottom) in (('a wall among trees', trees(5), SHORE, 'straight', (134, 142)), ('a faint box in water', WATER, lighter(WATER, 6), 'step', (80, 200)), ('mortar among stones', STONES, colored(150 + grain(4, 1.2)), 'even', (80, 200)), ('a bubble in the sky beside rocks', ROCKS, lighter(ROCKS, -5), 'step', (80, 140))):
            with self.subTest(filled=name):
                told = [one for one in check.fill(standing(ground, THING), np.where(near(THING, 4)[..., None], made, ground), THING).faults if one.kind == kind]
                self.assertEqual(len(told), 1)
                x0, y0, x1, y1 = told[0].box
                self.assertTrue(150 <= x0 < x1 <= 250 and top <= y0 < y1 <= bottom, told[0].box)
                self.assertRegex(told[0].why, r'at \(\d+, \d+, \d+, \d+\): (nothing on )?the ground around it .* Lay a piece of the same ground from beside it there, with a soft edge\.$')

        # A plain edge counts for more than one that is hardly seen, so of two places that both show the better one is given.
        faint, seen, plain = (next(one.strong for one in check.fill(standing(WATER, THING), np.where(near(THING, 4)[..., None], lighter(WATER, by), WATER), THING).faults if one.kind == 'step') for by in (3, 4, 9))
        self.assertTrue(faint < 0.6 < seen < 1 < plain, (faint, seen, plain))

    def test_marks_that_run_as_nowhere_on_the_ground_are_told_though_the_place_has_as_much_pattern(self):
        ticks = cv2.GaussianBlur(((XS % 17 < 3) & (YS % 31 < 12)).astype(np.float32), (0, 0), 1)
        across = lighter(WOOD, 0).astype(np.float32)
        across[..., :3] += 16 * ticks[..., None]
        for name, ground, made in (('across the grain of wood', WOOD, np.rint(across).clip(0, 255).astype(np.uint8)), ('a weave drawn another way', weave(3, 0), weave(4.5, 0.6))):
            with self.subTest(filled=name):
                # It goes over into the ground without an edge.
                soft = cv2.GaussianBlur((near(THING, 2)).astype(np.float32), (0, 0), 3)[..., None]
                filled = np.rint(ground * (1 - soft) + made * soft).astype(np.uint8)
                told = check.fill(standing(ground, THING), filled, THING)
                self.assertEqual([one.kind for one in told.faults], ['marks'], told.why)
                x0, y0, x1, y1 = told.faults[0].box
                self.assertTrue(140 <= x0 < x1 <= 260 and 70 <= y0 < y1 <= 210, told.faults[0].box)
                self.assertEqual(check.fill(standing(ground, THING), ground, THING).faults, ())

    def test_a_soft_cloud_in_a_calm_sky_is_told_and_a_filling_without_one_is_given(self):
        for name, ground, by, kinds in (('over rocks', ROCKS, 16, ['cloud']), ('a light one', ROCKS, -12, ['cloud']), ('over trees', trees(5), 16, ['patch', 'cloud'])):
            with self.subTest(sky=name):
                told = check.fill(standing(ground, THING), clouded(ground, by), THING).faults
                self.assertEqual([one.kind for one in told], kinds)
                x0, y0, x1, y1 = told[-1].box
                self.assertTrue(150 <= x0 < 170 < 230 < x1 <= 250 and 80 <= y0 < y1 <= 130, told[-1].box)
                self.assertRegex(told[-1].why, r'^A soft cloud lies in the filled place at \(\d+, \d+, \d+, \d+\): the calm ground around it goes on without one\. Lay a piece of the same ground')
        made, asked = cleared(standing(ROCKS, THING), ROCKS, around=lambda photo, mask: (clouded(ROCKS, 16), None))
        self.assertEqual((made.ok, asked[0], len(asked) > 1), (True, 'around', True), made.why)
        np.testing.assert_array_equal(made, ROCKS)

    def test_a_clear_sky_over_trees_is_no_smear(self):
        ground, place = trees(5, 1), np.roll(DISC, -70, axis=0)
        photo = standing(ground, place)
        clear = in_rows(photo, place)
        said = check.rest(photo, clear, place)
        self.assertEqual((said.ok, said.why), (True, 'What was to go is gone, and the ground goes on in its place.'))
        deep = np.clip(cv2.distanceTransform(near(place, 4).astype(np.uint8), cv2.DIST_L2, 5) / 24, 0, 1)[..., None]
        for name, where, smeared in (('darker in its middle', place, lighter(clear, -14 * deep)), ('among the trees', DISC, np.where(near(DISC, 4)[..., None], cv2.GaussianBlur(ground, (0, 0), 14), ground))):
            with self.subTest(smear=name):
                self.assertRegex(check.rest(standing(ground, where), smeared, where).why, 'only a smooth smear lies')

    def test_a_smear_that_two_looks_see_counts_once(self):
        ground = trees(5)
        photo, smear = standing(ground, THING), np.where(near(THING, 4)[..., None], clouded(cv2.GaussianBlur(ground, (0, 0), 14), 16), ground)
        faults = [*check.rest(photo, smear, THING).faults, *check.fill(photo, smear, THING).faults]
        seen = [one.strong for one in faults if one.why.startswith('It is not cleared') or one.kind == 'cloud']
        self.assertEqual(len(seen), 2, [one.why for one in faults])
        self.assertAlmostEqual(selfcheck.cleared(Place(photo, THING), smear)[1], sum(one.strong for one in faults if one.sure >= 0.5) - min(seen))

    def test_an_edge_that_the_ground_has_itself_is_none_of_the_filling(self):
        # A far shore goes straight through the place, one joint runs along the rim of two places and close above the letters, and the joints of tiles along pieces of it.
        pole, joints = (np.abs(XS - 200) < 7).astype(np.float32), colored(np.where(np.abs(YS - 86) < 1.5, 60, 150) + grain(4, 1.3))
        for name, ground in (('shore', SHORE), ('joints', joints), ('water', WATER), ('stones', STONES), ('wall', WALL), ('boards', BOARDS), ('sand', SAND), ('glaze', GLAZE), ('sky', SKY), ('white', colored(np.full((HIGH, WIDE), 255.0), (1, 1, 1))), ('rocks', ROCKS), ('tiles', TILES), ('clouds', CLOUDS)):
            for what, place in (('disc', DISC), ('letters', LETTERS), ('pole', pole), ('box', np.roll(THING, 9, axis=0))):
                # Not known yet: the disc's rim goes around a corner of two joints there, and among the rocks an older look takes a shade of the ground for a step.
                if (name, what) in (('tiles', 'disc'), ('rocks', 'letters')):
                    continue
                with self.subTest(ground=name, place=what):
                    said = check.fill(standing(ground, place), ground, place)
                    self.assertEqual([one.why for one in said.faults if one.kind in ('straight', 'step', 'even', 'cloud')], [])
        # Other trees in the place of these are as good, where they go over into them softly.
        soft = np.clip(cv2.distanceTransform(near(THING, 4).astype(np.uint8), cv2.DIST_L2, 5) / 12, 0, 1)[..., None]
        said = check.fill(standing(trees(5), THING), np.rint(trees(6) * soft + trees(5) * (1 - soft)).astype(np.uint8), THING)
        self.assertEqual([one.why for one in said.faults if one.kind in ('straight', 'step', 'even', 'cloud')], [])

    def test_a_step_that_goes_over_many_pixels_shows_too(self):
        """Sixteen of them, on cloth: from pixel to pixel the weave steps more than that."""
        cloth = colored(150 + 9 * (XS % 4 // 2 * 2 - 1) * (YS % 4 // 2 * 2 - 1) + grain(9, 16))
        soft = np.clip(cv2.distanceTransform(near(THING, 4).astype(np.uint8), cv2.DIST_L2, 5) / 16, 0, 1)[..., None]
        for name, made, shows in (('lighter', np.rint(cloth + soft * (lighter(cloth, 28).astype(float) - cloth)).astype(np.uint8), True), ('the cloth', cloth, False)):
            with self.subTest(filled=name):
                whys = [one.why for one in check.fill(standing(cloth, THING), made, THING).faults]
                self.assertEqual(any('nothing on the ground around it is as sharp' in why for why in whys), shows, whys)

    def test_soft_waves_are_alike_by_chance_and_nothing_lies_there_twice(self):
        for seed, across, down in ((1, 30, 6), (2, 30, 6), (2, 8, 8), (5, 18, 4), (7, 12, 5), (7, 18, 4)):
            waves = cv2.GaussianBlur(np.random.default_rng(seed).normal(0, 1, (HIGH, WIDE)), (0, 0), sigmaX=across, sigmaY=down)
            ground = colored(150 + 8 * waves / waves.std() + grain(1, 1.0))
            with self.subTest(waves=seed, as_long=across):
                self.assertNotIn('again', [one.kind for one in check.fill(standing(ground, DISC), ground, DISC).faults])

    def test_a_soft_wave_that_lies_there_twice_is_told(self):
        for seed, across, down, (y, x), (high, wide), step in ((1, 30, 6, (105, 140), (70, 70), (20, 50)), (1, 14, 5, (115, 134), (70, 70), (0, 64)), (3, 30, 6, (100, 155), (60, 90), (40, 0))):
            waves = cv2.GaussianBlur(np.random.default_rng(seed).normal(0, 1, (HIGH, WIDE)), (0, 0), sigmaX=across, sigmaY=down)
            ground, piece = colored(150 + 8 * waves / waves.std() + grain(1, 1.0)), np.zeros((HIGH, WIDE), np.float32)
            piece[y + step[0]:y + step[0] + high, x + step[1]:x + step[1] + wide] = 1
            soft = cv2.GaussianBlur(piece, (0, 0), 4)[..., None] * (DISC[..., None] > 0.5)
            twice = np.rint(ground * (1 - soft) + np.roll(ground, step, (0, 1)) * soft).astype(np.uint8)
            with self.subTest(waves=seed, as_long=across, step=step):
                self.assertNotIn('again', [one.kind for one in check.fill(standing(ground, DISC), ground, DISC).faults])
                self.assertIn('again', [one.kind for one in check.fill(standing(ground, DISC), twice, DISC).faults])

    def test_a_few_rows_break_no_look_and_of_many_rims_only_some_are_looked_at_closely(self):
        for high, wide in ((1, 300), (300, 3), (18, 24)):
            place = np.zeros((high, wide), np.float32)
            place[high // 3:high // 3 * 2 + 1, wide // 3:wide // 3 * 2] = 1
            self.assertTrue(check.fill(SAND[:high, :wide], SAND[:high, :wide], place).ok)
        dots = (((XS % 30 - 15) ** 2 + (YS % 30 - 15) ** 2 < 30) & (XS < 240)).astype(np.float32)
        with mock.patch.object(_unlike, '_sharper', side_effect=_unlike._sharper) as looked:
            sharp, _ = _unlike.edges(np.where(near(dots, 4)[..., None], lighter(SAND, 40), SAND), near(dots, 4).astype(np.uint8))
        self.assertEqual((looked.call_count, sharp[0]), (_unlike.MOST, _unlike.PLAINEST))

    def test_the_photo_is_searched_once_however_many_fillings_are_looked_at(self):
        edges._kept.clear()
        photo = standing(SAND, THING)
        with mock.patch.object(shades, '_on_lines', wraps=shades._on_lines) as shadow, mock.patch.object(left_over, '_foreign', wraps=left_over._foreign) as piece:
            for by in (4, 8, 12):
                check.rest(photo, np.where(near(THING, 4)[..., None], lighter(SAND, by), photo), THING)
        # A shadow is looked for along four directions: in the photo, and in each filling.
        self.assertEqual((shadow.call_count, piece.call_count), (4 * (1 + 3), 1))

    def test_a_way_whose_place_shows_as_a_faint_box_is_passed_over_for_one_that_does_not(self):
        around = lambda photo, mask: (np.where(near(mask, 4)[..., None], lighter(WATER, 6), photo), None)
        made, asked = cleared(standing(WATER, THING), WATER, around=around)
        self.assertEqual((made.ok, asked), (True, ['around', 'light', 'exact']), made.why)
        np.testing.assert_array_equal(made, WATER)
        # Where no way is better it is given, and told with its place.
        made, _ = cleared(standing(WATER, THING), WATER, around=around, exact=lambda photo, mask: (np.where(near(mask, 4)[..., None], lighter(WATER, 9), photo), None))
        self.assertEqual((made.ok, int(made[140, 200, 0])), (False, int(WATER[140, 200, 0]) + 6))
        self.assertRegex(made.why, r'The edge of the filled place shows at \(\d+')

    def test_the_light_of_a_ground_with_a_pattern_is_laid_alone_only_where_all_else_shows_more(self):
        shows = lambda ground, much: lambda photo, mask: (ground, {'why': 'it shows', 'much': much, 'at': None})
        for much, ways in ((2.4, ['around', 'exact']), (3.6, ['around', 'exact', 'light'])):
            made, asked = cleared(standing(WOOD, THING), WOOD, around=shows(WOOD, much), exact=shows(WOOD, much))
            self.assertEqual((made.ok, asked), (False, ways), made.why)
        # On calm ground it comes before the other, and where it does not show nothing else is tried.
        made, asked = cleared(standing(WATER, THING), WATER, around=shows(WATER, 1), light=lambda photo, mask: (WATER, None))
        self.assertEqual((made.ok, asked), (True, ['around', 'light']), made.why)

    def test_how_surely_a_filling_shows_is_not_how_much_of_it_is_wrong(self):
        # A wide field of another color that comes up softly shows a little less than a faint box does, and is farther from the ground.
        inside = cv2.distanceTransform(near(THING, 4).astype(np.uint8), cv2.DIST_L2, 5)[..., None]
        warm, warmer = (np.clip(WATER + np.clip(inside / over, 0, 1) * np.array([by, 0, -by, 0]), 0, 255).astype(np.uint8) for by, over in ((8, 9), (10, 8)))
        filled = lambda by: lambda photo, mask: (np.where(near(mask, 4)[..., None], lighter(WATER, by), photo), None)
        seen = [check.fill(standing(WATER, THING), out, THING).faults for out in (filled(4)(WATER, THING)[0], warmer, warm)]
        self.assertEqual([[one.kind for one in faults] for faults in seen], [['step']] * 3)
        box, field, faint = (faults[0].strong for faults in seen)
        self.assertTrue(0 < box - field < clearing.HALF and 0 < faint < clearing.HALF, seen)
        for first, later, stands in ((filled(4), warmer, 4), (filled(5), filled(4)(WATER, THING)[0], 4), (lambda photo, mask: (warm, None), WATER, 0)):
            made, _ = cleared(standing(WATER, THING), WATER, around=first, exact=lambda photo, mask, out=later: (out, None))
            self.assertEqual(made.ok, not stands, made.why)
            np.testing.assert_array_equal(made, filled(stands)(WATER, THING)[0])
