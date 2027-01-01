"""What cg.clear believes of a filling, what it says of it and what it leaves alone. The app is played by a stand-in that fills just what it is told to; its own fillings: pyDeskFill.test.ts. Run: desktop/python/test.sh"""
import contextlib
import io
import re
import tracemalloc
import unittest
from unittest import mock

import cv2
import numpy as np

import cg
from cg import check, clearing, groundfill, left_over, link, shades
from cg.check import _pixels

HIGH, WIDE = 300, 420
YS, XS = np.mgrid[0:HIGH, 0:WIDE].astype(np.float32)
THING = ((np.abs(XS - 200) < 42) & (np.abs(YS - 140) < 50)).astype(np.float32)
SHADOW = np.exp(-(((XS - 222) / 52) ** 2 + ((YS - 194) / 15) ** 2) ** 2)
DISC = (np.hypot((XS - 200) / 1.3, YS - 150) < 52).astype(np.float32)


def grain(by, size=0.0):
    rough = np.random.default_rng(3).normal(0, 1, (HIGH, WIDE)).astype(np.float32)
    rough = cv2.GaussianBlur(rough, (0, 0), size) if size else rough
    return by * rough / rough.std()


def colored(light, tint=(1.0, 0.86, 0.72)):
    return np.dstack([*(np.clip(np.rint(light * one), 0, 255).astype(np.uint8) for one in tint), np.full((HIGH, WIDE), 255, np.uint8)])


WALL = colored(170 + 0.1 * XS - 0.08 * YS + grain(5, 1.2))
BOARDS = colored(np.where(YS % 40 < 2, 90, 150 + 12 * np.sin(YS // 40 * 2.1)) + grain(7, 1.4))
SAND = colored(150 + grain(9, 1.2) + grain(5, 9))
GLAZE = colored(190 + 0.05 * XS + grain(5, 0.8) - 45 * (grain(1, 1.4) > 2.3))
LETTERS = cv2.putText(np.zeros((HIGH, WIDE), np.uint8), 'GOOD', (70, 170), cv2.FONT_HERSHEY_DUPLEX, 3.6, 1, 13).astype(np.float32)
SKY = colored(120 + 110 * np.exp(-((XS - 290) ** 2 + (YS - 210) ** 2) / 2 / 110 ** 2), (1.0, 0.95, 0.85))
SHORE = colored(np.where(YS > 138, 105 + grain(5, 2.5), 215 - 0.15 * YS + grain(2, 1.2)))
ROCKS = np.where(YS[..., None] > 176 - 0.25 * XS[..., None], colored(110 + grain(30, 1.6) + grain(12, 5), (1, 0.97, 0.94)), colored(205 - 0.1 * YS + grain(1.5, 1.3), (0.9, 0.95, 1)))
TILES = colored(np.where((XS % 64 < 3) | (YS % 64 < 3), 62, 118 + 14 * np.sin(XS // 64 * 2.1 + YS // 64 * 3.7)) + grain(2, 1.3))
WATER, STONES = colored(190 + grain(1.5, 1.2) + grain(9, 16)), colored(150 + grain(4, 1.2) + grain(18, 5))


def trees(seed):
    """Dark trees of every height before an evening sky."""
    tops = cv2.GaussianBlur(np.random.default_rng(seed).normal(0, 1, (1, WIDE)).astype(np.float32), (0, 0), 5)
    return colored(np.where(YS > 150 + 25 * tops / tops.std(), 70 + grain(16, 2.5), 215 - 0.15 * YS + grain(2, 1.2)))


def lighter(ground, by):
    return np.dstack([np.clip(ground[..., :3].astype(int) + by, 0, 255).astype(np.uint8), ground[..., 3]])


def dimmed(ground, shade=SHADOW, much=0.6):
    return np.dstack([np.rint(ground[..., :3] * np.exp(-much * shade)[..., None]).astype(np.uint8), ground[..., 3]])


def standing(ground, place, color=(40, 70, 160)):
    return np.where(place[..., None] > 0.5, np.array([*color, 255], np.uint8), ground)


def in_rows(photo, place):
    """Filled from both sides, each row from its own row."""
    out, goes = photo.copy(), near(place, 2)
    for y in np.flatnonzero(goes.any(axis=1)):
        for c in range(3):
            out[y, goes[y], c] = np.interp(np.flatnonzero(goes[y]), np.flatnonzero(~goes[y]), photo[y, ~goes[y], c])
    return out


def near(place, by):
    return cv2.dilate((place > 0.15).astype(np.uint8), np.ones((2 * by + 1, 2 * by + 1), np.uint8)) > 0


class App:
    """Fills what is marked and 4 pixels around it with `ground`, and leaves the rest of the picture that it gets as it is. `ways`: what it does otherwise, as picture, mask -> (picture, what speaks against it);
    `judge`: what it has against a picture that somebody else filled. There is no fill model on this Mac."""

    def __init__(self, ground, **ways):
        self.steps, self.cell, self.views, self.said = [], 1, 0, {}
        self.ground, self.ways, self.asked = ground, ways, []

    def call(self, tool, args, given):
        if tool != 'clear':
            return {'ok': True, 'value': {'why': 'It is not here.'} if tool == 'draw' else {'against': self.ways.get('judge')}}, []
        way, (photo, cover) = args['way'], given
        self.asked.append(way)
        mask = np.ascontiguousarray(cover).reshape(HIGH, -1)[:, :WIDE] / 255
        made = self.ways[way](photo, mask) if way in self.ways else (np.where(near(mask, 4)[..., None], self.ground, photo), None) if way == 'exact' else None
        if made is None:
            return {'ok': True, 'value': {'isFilled': False, 'against': None, 'larger': 'here'}}, []
        picture, against = made
        return {'ok': True, 'value': {'isFilled': True, 'against': against, 'larger': 'here'}}, [np.ascontiguousarray(picture).tobytes()]


def only_light(photo, mask):
    return np.where(near(mask, 4)[..., None], colored(np.full((HIGH, WIDE), 150.0)), photo), {'why': 'the pattern of the ground is missing in it', 'much': 2.5, 'at': None}


class Clearing(unittest.TestCase):
    def cleared(self, photo, mask, ground, shadow=True, **ways):
        app = App(ground, **{'light': only_light, **ways})
        with mock.patch.object(link, 'desk', app), contextlib.redirect_stdout(io.StringIO()):
            return cg.clear(photo, mask, shadow=shadow), app.asked

    def unlike(self, made, truth, where):
        return np.abs(made[..., :3].astype(int) - truth[..., :3])[where].mean()

    def test_a_dark_shadow_stays_and_is_told_with_its_place(self):
        for name, ground in (('wall', WALL), ('boards', BOARDS), ('sand', SAND)):
            with self.subTest(ground=name):
                photo = standing(dimmed(ground), THING)
                for shadow in (True, False):
                    made, _ = self.cleared(photo, THING, ground, shadow=shadow)
                    self.assertFalse(made.ok)
                    told = re.search(r'shadow still stands at \((\d+), (\d+), (\d+), (\d+)\): mark it, too, and nothing else', made.why)
                    self.assertTrue(told, made.why)
                    left, top, right, bottom = map(int, told.groups())
                    self.assertGreater((SHADOW > 0.5)[top:bottom, left:right].sum(), 0.8 * ((SHADOW > 0.5) & ~near(THING, 4)).sum())
                    self.assertFalse(made.changed[~near(THING, 4)].any())
                # A program that fills by itself hears it, too, and with the shadow marked all is well.
                self.assertIn('shadow', [one.kind for one in check.rest(photo, made, THING).faults])
                self.assertTrue(check.rest(photo, ground, THING).ok)
                both, _ = self.cleared(photo, np.maximum(THING, SHADOW > 0.03).astype(np.float32), ground, shadow=False)
                self.assertTrue(both.ok, both.why)

    def test_a_piece_of_the_shadow_that_was_left_is_told_also_away_from_the_foot(self):
        photo = standing(dimmed(WALL), THING)
        rest = np.where((XS > 250)[..., None], dimmed(WALL), WALL)
        told = [one for one in check.rest(photo, rest, THING).faults if one.kind in ('shadow', 'part')]
        self.assertEqual([one.kind for one in told], ['part'])
        self.assertGreater(told[0].box[0], 240)
        # It may be a piece of the thing as well, and then the word shadow sends somebody the wrong way.
        self.assertRegex(told[0].why, r'^A part was left out of the mask at \(\d+, \d+, \d+, \d+\): mark it, too')

    def test_what_stands_beside_the_thing_stays_to_the_pixel(self):
        # A black phone, a red box, a green tin, a piece of a blue bag with a hole in it, a dark and a gray ball, a second block, and one that touches the thing.
        box = lambda x, y, wide, high: (np.abs(XS - x) < wide / 2) & (np.abs(YS - y) < high / 2)
        ball = lambda x, y, r: np.hypot(XS - x, YS - y) < r
        beside = {'phone': (box(282, 190, 40, 22), (30, 28, 28)), 'red box': (box(276, 180, 30, 34), (120, 25, 30)), 'green tin': (box(272, 176, 26, 44), (30, 90, 55)), 'bag': (box(280, 176, 44, 32) & ~box(284, 180, 8, 8), (45, 60, 110)),
                  'dark ball': (ball(276, 178, 18), (40, 42, 46)), 'gray ball': (ball(118, 176, 17), (100, 98, 94)), 'second block': (box(300, 150, 50, 90), (40, 70, 160)), 'phone that touches': (box(262, 180, 36, 20), (30, 28, 28))}
        soft = np.exp(-np.hypot((XS - 200) / 110, (YS - 150) / 85) ** 2)
        calm = colored(170 + 0.1 * XS - 0.08 * YS + grain(1, 1.2))
        for name, (place, color) in beside.items():
            for under, ground, shade, much in (('wall', WALL, SHADOW, 0.6), ('boards', BOARDS, SHADOW, 0.6), ('sand', SAND, SHADOW, 0.6), ('calm wall', calm, soft, 0.35)):
                with self.subTest(beside=name, ground=under):
                    photo = standing(standing(dimmed(ground, shade, much), THING), place.astype(np.float32), color)
                    # The worst that the chain could do: it takes all of it for shadow.
                    made, _ = self.cleared(photo, THING, ground, around=lambda photo, mask, clean=ground: (clean, None))
                    its = place & ~near(THING, 4)
                    np.testing.assert_array_equal(np.asarray(made)[its], photo[its])

    def test_where_there_is_no_shadow_nothing_beside_the_mask_changes(self):
        for name, ground in (('sand', SAND), ('boards', BOARDS), ('sky', SKY)):
            with self.subTest(ground=name):
                # The chain took the ground around for a shadow and lit it.
                ring = near(DISC, 60) & ~near(DISC, 4)
                made, asked = self.cleared(standing(ground, DISC), DISC, ground, around=lambda photo, mask, on=ring, clean=ground: (np.where(on[..., None], dimmed(clean, much=-0.12), np.where(near(mask, 4)[..., None], clean, photo)).astype(np.uint8), None))
                self.assertIn('around', asked)
                self.assertTrue(made.ok, made.why)
                self.assertFalse(made.changed[~near(DISC, 4)].any())

    def test_light_that_the_chain_gives_back_is_kept_where_it_was_missing(self):
        # A soft shadow all round has no place of its own.
        soft = np.exp(-np.hypot((XS - 200) / 95, (YS - 150) / 75) ** 2)
        plain = colored(170 + 0.1 * XS - 0.08 * YS + grain(1, 1.2))
        photo = standing(dimmed(plain, soft, 0.35), DISC)
        made, asked = self.cleared(photo, DISC, plain, around=lambda photo, mask: (plain, None))
        beside = (soft > 0.3) & ~near(DISC, 4)
        self.assertEqual((made.ok, asked), (True, ['even', 'around']), made.why)
        self.assertLess(self.unlike(made, plain, beside), 0.3 * self.unlike(photo, plain, beside))
        # Where its filling shows, the place is filled again out of that lit ground, and never out of the shadow.
        patch = np.where(near(DISC, 4)[..., None], dimmed(plain, np.ones((HIGH, WIDE)), 0.2), plain)
        again, asked = self.cleared(photo, DISC, plain, around=lambda photo, mask: (patch, None))
        self.assertEqual((again.ok, asked), (True, ['even', 'around', 'exact']), again.why)
        # A change by a single step is no light.
        np.testing.assert_allclose(np.asarray(again).astype(int), plain, atol=1)

    def test_on_even_ground_a_shadow_goes_and_a_flat_mark_leaves_the_ground_round_it_alone(self):
        plain = colored(200 + grain(1, 1.2))
        soft = np.exp(-np.hypot((XS - 200) / 95, (YS - 150) / 75) ** 2)
        for name, much, goes in (('shadow', 0.15, True), ('mark', 0.009, False)):
            with self.subTest(thing=name):
                photo = standing(dimmed(plain, soft, much), DISC)
                made, asked = self.cleared(photo, DISC, plain, even=lambda photo, mask: (plain, None))
                self.assertEqual((made.ok, asked, made.why), (True, ['even'], ''))
                self.assertTrue((photo != plain)[~near(DISC, 4)].any())
                self.assertEqual(bool(made.changed[~near(DISC, 4)].any()), goes)
                if goes:
                    np.testing.assert_array_equal(made, plain)

    def test_no_other_way_is_begun_once_that_took_long(self):
        with mock.patch.object(clearing, 'ENOUGH', 0):
            made, asked = self.cleared(standing(BOARDS, DISC), DISC, BOARDS, shadow=False)
        self.assertEqual((made.ok, asked), (False, ['light']))

    def test_a_patch_of_another_light_or_color_shows_and_true_ground_does_not(self):
        flat = colored(np.full((HIGH, WIDE), 165.0), (1.0, 0.95, 0.85))
        for name, ground, patch in (('sky', SKY, flat), ('boards', BOARDS, dimmed(BOARDS, np.ones((HIGH, WIDE)), 0.12)), ('sand', SAND, colored(SAND[..., 0] * 1.0, (1.0, 0.9, 0.9))), ('wall', WALL, dimmed(WALL, XS / 200 - 1, 0.4))):
            photo = standing(ground, DISC)
            with self.subTest(ground=name):
                self.assertTrue(check.fill(photo, ground, DISC).ok)
                said = check.fill(photo, np.where(near(DISC, 4)[..., None], patch, ground), DISC)
                self.assertIn('step', [one.kind for one in said.faults])
                self.assertRegex(said.why, r'edge of the filled place shows at \(\d+.*(darker|lighter|another color) than')
                made, _ = self.cleared(photo, DISC, ground, exact=lambda photo, mask, by=patch: (np.where(near(mask, 4)[..., None], by, photo), None))
                self.assertFalse(made.ok)
                good, _ = self.cleared(photo, DISC, ground)
                self.assertTrue(good.ok, good.why)

    def test_an_edge_or_an_even_field_that_the_ground_has_nowhere_shows(self):
        for name, ground, made, kind, (top, bottom) in (('a wall among trees', trees(5), SHORE, 'straight', (134, 142)), ('a faint box in water', WATER, lighter(WATER, 6), 'step', (80, 200)), ('mortar among stones', STONES, colored(150 + grain(4, 1.2)), 'even', (80, 200)), ('a bubble in the sky beside rocks', ROCKS, lighter(ROCKS, -5), 'step', (80, 140))):
            with self.subTest(filled=name):
                told = [one for one in check.fill(standing(ground, THING), np.where(near(THING, 4)[..., None], made, ground), THING).faults if one.kind == kind]
                self.assertEqual(len(told), 1)
                x0, y0, x1, y1 = told[0].box
                self.assertTrue(150 <= x0 < x1 <= 250 and top <= y0 < y1 <= bottom, told[0].box)
                self.assertRegex(told[0].why, r'at \(\d+, \d+, \d+, \d+\): (nothing on )?the ground around it .* Lay a piece of the same ground from beside it there, with a soft edge\.$')

    def test_an_edge_that_the_ground_has_itself_is_none_of_the_filling(self):
        # A far shore goes straight through the place, one joint runs along the rim of two places and close above the letters, and the joints of tiles along pieces of it.
        pole, joints = (np.abs(XS - 200) < 7).astype(np.float32), colored(np.where(np.abs(YS - 86) < 1.5, 60, 150) + grain(4, 1.3))
        for name, ground in (('shore', SHORE), ('joints', joints), ('water', WATER), ('stones', STONES), ('wall', WALL), ('boards', BOARDS), ('sand', SAND), ('glaze', GLAZE), ('sky', SKY), ('white', colored(np.full((HIGH, WIDE), 255.0), (1, 1, 1))), ('rocks', ROCKS), ('tiles', TILES)):
            for what, place in (('disc', DISC), ('letters', LETTERS), ('pole', pole), ('box', np.roll(THING, 9, axis=0))):
                if (name, what) in (('rocks', 'letters'), ('tiles', 'disc')):
                    continue
                with self.subTest(ground=name, place=what):
                    said = check.fill(standing(ground, place), ground, place)
                    self.assertEqual([one.why for one in said.faults if one.kind in ('straight', 'step', 'even')], [])
        # Other trees in the place of these are as good, where they go over into them softly.
        soft = np.clip(cv2.distanceTransform(near(THING, 4).astype(np.uint8), cv2.DIST_L2, 5) / 12, 0, 1)[..., None]
        said = check.fill(standing(trees(5), THING), np.rint(trees(6) * soft + trees(5) * (1 - soft)).astype(np.uint8), THING)
        self.assertEqual([one.why for one in said.faults if one.kind in ('straight', 'step', 'even')], [])

    def test_a_way_whose_place_shows_as_a_faint_box_is_passed_over_for_one_that_does_not(self):
        around = lambda photo, mask: (np.where(near(mask, 4)[..., None], lighter(WATER, 6), photo), None)
        made, asked = self.cleared(standing(WATER, THING), THING, WATER, around=around)
        self.assertEqual((made.ok, asked), (True, ['even', 'around', 'light', 'exact']), made.why)
        np.testing.assert_array_equal(made, WATER)
        # Where no way is better it is given, and told with its place.
        made, _ = self.cleared(standing(WATER, THING), THING, WATER, around=around, exact=lambda photo, mask: (np.where(near(mask, 4)[..., None], lighter(WATER, 9), photo), None))
        self.assertEqual((made.ok, int(made[140, 200, 0])), (False, int(WATER[140, 200, 0]) + 6))
        self.assertRegex(made.why, r'The edge of the filled place shows at \(\d+')

    def test_a_guess_is_a_word_about_a_fine_place_and_no_fault(self):
        guess = {'why': 'what lay behind is only guessed', 'much': 0.5, 'at': None}
        made, asked = self.cleared(standing(GLAZE, LETTERS), LETTERS, GLAZE, shadow=False, exact=lambda photo, mask: (GLAZE, guess))
        self.assertEqual((made.ok, asked), (True, ['light', 'exact']))
        self.assertRegex(made.why, r'goes on out of what lies around the place\. What lay behind is only guessed\.$')
        np.testing.assert_array_equal(made, GLAZE)

    def test_a_smear_shows_and_of_two_fillings_the_one_with_the_grain_of_the_ground_is_given(self):
        lacks = only_light(WALL, DISC)[1]
        for name, ground, place in (('glaze', GLAZE, LETTERS), ('sand', SAND, LETTERS), ('boards', BOARDS, DISC)):
            photo = standing(ground, place)
            for smear in (in_rows(photo, place), np.where(near(place, 2)[..., None], cv2.GaussianBlur(ground, (0, 0), 6), ground)):
                with self.subTest(ground=name):
                    made, _ = self.cleared(photo, place, ground, shadow=False, light=lambda photo, mask, by=smear: (by, lacks), exact=lambda photo, mask, by=ground: (by, None))
                    self.assertTrue(made.ok, made.why)
                    np.testing.assert_array_equal(made, ground)
                    # The other way round the one with the right grain stands, too, though the app says what it lacks.
                    made, _ = self.cleared(photo, place, ground, shadow=False, light=lambda photo, mask, by=ground: (by, lacks), exact=lambda photo, mask, by=smear: (by, None))
                    np.testing.assert_array_equal(made, ground)
                    # A program that fills by itself hears it, and what to do.
                    self.assertRegex(check.fill(photo, smear, place).why, r'The filling is smeared at \(\d+.* Lay a piece of the same ground from beside it there, with a soft edge\.')
        # Plain ground has no grain to miss, and a row on it is as good as anything.
        plain = colored(170 + 0.1 * XS - 0.08 * YS)
        self.assertTrue(check.fill(standing(plain, DISC), in_rows(standing(plain, DISC), DISC), DISC).ok)

    def test_a_line_of_the_thing_that_was_left_shows(self):
        photo, line = standing(SAND, DISC), (np.abs(np.hypot((XS - 200) / 1.3, YS - 150) - 48) < 0.6) & (YS < 130)
        said = check.rest(photo, np.where(line[..., None], photo, SAND), DISC)
        self.assertIn('left over', [one.kind for one in said.faults])
        self.assertRegex(said.why, r'A piece of it still stands at \(\d+')
        self.assertTrue(check.rest(photo, SAND, DISC).ok)
        # White ground that a wide mask took in and that is white again is no piece of it.
        white = np.full((HIGH, WIDE, 4), 255, np.uint8)
        self.assertTrue(check.rest(standing(white, DISC), white, near(DISC, 20).astype(np.float32)).ok)

    def test_lines_that_end_at_the_rim_show_also_where_the_photo_ends(self):
        # The place lies at the left edge of the photo: its lines come in from the right alone.
        place = ((XS < 120) & (YS > 60) & (YS < 240)).astype(np.float32)
        joints, blank = (colored(tone + grain(3, 1.4)) for tone in (np.where(YS % 40 < 3, 50, 160), np.full((HIGH, WIDE), 160)))
        photo = standing(joints, place)
        said = check.fill(photo, np.where(near(place, 4)[..., None], blank, joints), place)
        self.assertIn('ends', [one.kind for one in said.faults])
        self.assertNotIn('ends', [one.kind for one in check.fill(photo, joints, place).faults])

    def test_a_piece_that_lies_there_again_and_again_shows(self):
        own = 150 + grain(20, 3)
        ground, again = colored(own), colored(np.tile(own[100:144, 20:70], (8, 9))[:HIGH, :WIDE])
        photo = standing(ground, DISC)
        self.assertNotIn('again', [one.kind for one in check.fill(photo, ground, DISC).faults])
        self.assertIn('again', [one.kind for one in check.fill(photo, np.where(near(DISC, 4)[..., None], again, ground), DISC).faults])
        made, _ = self.cleared(photo, DISC, ground, exact=lambda photo, mask: (np.where(near(mask, 4)[..., None], again, photo), None))
        self.assertFalse(made.ok)
        # One that catches the eye, as foam on a shore, shows where it lies twice.
        foam, tile = SAND.copy(), 3 * grain(20, 2.5)[100:140, 60:100]
        for x in 155, 200:
            foam[130:170, x:x + 40, :3] = np.clip(SAND[130:170, x:x + 40, :3] + tile[..., None], 0, 255)
        self.assertIn('again', [one.kind for one in check.fill(standing(SAND, DISC), foam, DISC).faults])

    def test_a_thin_line_along_the_rim_shows_and_a_joint_of_the_ground_does_not(self):
        far, turn = np.hypot((XS - 200) / 1.3, YS - 150) - 54, np.arctan2(YS - 150, XS - 200)
        for name, ground in (('wall', WALL), ('sand', SAND)):
            with self.subTest(ground=name):
                photo = standing(ground, DISC)
                left = np.where(((np.abs(far) < 1.2) & (np.abs(turn - 1.4) < 1.3))[..., None], dimmed(ground, np.ones((HIGH, WIDE)), 0.5), ground)
                self.assertIn('line', [one.kind for one in check.fill(photo, left, DISC).faults])
        # Of these boards one joint runs along the upper rim for a while.
        joints = colored(np.where(np.abs(YS - 96) < 1.5, 60, 150) + grain(4, 1.3))
        self.assertNotIn('line', [one.kind for one in check.fill(standing(joints, DISC), joints, DISC).faults])

    def test_a_large_photo_is_looked_at_in_strips_with_the_same_answer_and_little_memory(self):
        def looked(by, rows=_pixels.ROWS):
            photo, mask = (cv2.resize(one, None, fx=by, fy=by, interpolation=cv2.INTER_LINEAR) for one in (BOARDS, THING))
            smear = np.where(mask[..., None] > 0.15, cv2.blur(photo, (41, 41)), photo)
            with mock.patch.object(_pixels, 'ROWS', rows):
                tracemalloc.start()
                rest = check.rest(photo, smear, mask)
                most = tracemalloc.get_traced_memory()[1] / mask.size
                tracemalloc.stop()
                return most, (rest, check.fill(photo, smear, mask))
        # Bytes for each pixel. All at once it was 19 here and 34 where the place is larger: 1.6 GB at 48 megapixels, and the desk ends a program that holds 6.
        self.assertLess(looked(8)[0], 10)
        _, whole = looked(3, 1 << 30)
        self.assertEqual(looked(3, 100)[1], whole)
        self.assertEqual([one.ok for one in whole], [False, False])

    def test_a_shadow_beside_a_thing_on_a_large_photo_is_looked_for_with_little_memory(self):
        soft = np.exp(-np.hypot((XS - 200) / 95, (YS - 150) / 75) ** 2)
        plain = colored(170 + 0.1 * XS - 0.08 * YS + grain(1, 1.2))
        photo, lit, mask = (cv2.resize(one, None, fx=8, fy=8, interpolation=cv2.INTER_LINEAR) for one in (standing(dimmed(plain, soft, 0.35), DISC), plain, DISC))
        place = clearing._Place(photo, mask)

        def looked(rows=_pixels.ROWS):
            out, most = [], []
            with mock.patch.object(_pixels, 'ROWS', rows):
                for look in (lambda: shades.was_missing(photo, lit, mask), lambda: shades.things_beside(photo, mask), lambda: place._only_beside(lit), lambda: place._is_lit_beside(lit)):
                    tracemalloc.start()
                    out.append(look())
                    most.append(tracemalloc.get_traced_memory()[1] / mask.size)
                    tracemalloc.stop()
            return out, most
        # Bytes for each pixel. All at once it was up to 30: more than all that the filling itself takes.
        out, most = looked()
        self.assertLess(max(most), 18, most)
        for one, other in zip(out, looked(1 << 30)[0]):
            np.testing.assert_array_equal(one, other)
        self.assertEqual((out[0], out[3]), (True, True))

    def test_it_says_which_filling_it_is_and_takes_none_in_silence(self):
        broken = {'why': 'a line of the ground breaks off in it', 'much': 1, 'at': [150, 118, 250, 122]}
        both, _ = self.cleared(standing(BOARDS, DISC), DISC, BOARDS, shadow=False, exact=lambda photo, mask: (np.where(near(mask, 4)[..., None], BOARDS, photo), broken))
        self.assertFalse(both.ok)
        self.assertRegex(both.why, r'goes on out of what lies around.*a line of the ground breaks off in it at \(150, 118, 250, 122\).*Where \.ok is False the place shows')
        # On a wall that has no pattern the light is enough, and that is said, too.
        plain, asked = self.cleared(standing(SKY, DISC), DISC, SKY, shadow=False, light=lambda photo, mask: (np.where(near(mask, 4)[..., None], SKY, photo), None))
        self.assertEqual((plain.ok, asked, plain.why), (True, ['light'], 'Only the light of the ground was laid there.'))

    def drawn(self, photo, mask, ground, made, left=None, **ways):
        """As `cleared`, on a Mac with the fill model, which has the place go on as `made`; and the photos that it was given."""
        given = []

        def draws(img, place):
            given.append(img)
            return groundfill.Filled(np.where(near(place, 4)[..., None], made, img), left)
        with mock.patch.object(groundfill, 'filled', draws):
            return *self.cleared(photo, mask, ground, **ways), given

    def test_the_fill_model_is_asked_after_the_first_way_that_shows_and_the_better_of_the_two_stands(self):
        whole = np.ones((HIGH, WIDE))
        photo, patch, worse = standing(BOARDS, DISC), dimmed(BOARDS, whole, 0.12), colored(np.full((HIGH, WIDE), 70.0))
        first = {'around': lambda photo, mask: (np.where(near(mask, 4)[..., None], patch, photo), None)}
        good, asked, given = self.drawn(photo, DISC, BOARDS, BOARDS, **first)
        self.assertEqual((good.ok, asked, len(given), good.why), (True, ['even', 'around'], 1, clearing.DREW))
        np.testing.assert_array_equal(good, BOARDS)
        # Where both show the better one stands, and says so.
        for made, is_drawn in ((worse, False), (dimmed(BOARDS, whole, 0.07), True)):
            both, asked, _ = self.drawn(photo, DISC, BOARDS, made, **first)
            self.assertEqual((both.ok, asked, clearing.DREW in both.why), (False, ['even', 'around'], is_drawn), both.why)
            self.assertRegex(both.why, r'edge of the filled place shows at \(\d+')
        # Less than half a fault between the two says nothing, and the model's stands.
        for much, is_drawn in ((1.4, True), (1.6, False)):
            both, _, _ = self.drawn(photo, DISC, BOARDS, BOARDS, judge={'why': 'it shows', 'much': much, 'at': None}, around=lambda photo, mask: (BOARDS, {'why': 'it shows', 'much': 1, 'at': None}))
            self.assertEqual((both.ok, clearing.DREW in both.why), (False, is_drawn), both.why)
        # The app's own judge is heard, too: a fault, and a word that is none.
        for why, much, said in (('the pattern of the ground is missing in it', 1, f' {clearing.SHOWS}'), ('what lay behind is only guessed', 0.5, '')):
            judged, _, _ = self.drawn(photo, DISC, BOARDS, BOARDS, judge={'why': why, 'much': much, 'at': None}, around=lambda photo, mask: (np.where(near(mask, 4)[..., None], worse, photo), None))
            self.assertEqual((judged.ok, judged.why), (not said, f'{clearing.DREW} {why[0].upper()}{why[1:]}.{said}'))
        # Without that model the other ways follow, and where the first is fine it is not asked.
        rest, asked = self.cleared(photo, DISC, BOARDS, **first)
        self.assertEqual((rest.ok, asked), (True, ['even', 'around', 'light', 'exact']))
        fine, asked, given = self.drawn(photo, DISC, BOARDS, worse, around=lambda photo, mask: (BOARDS, None))
        self.assertEqual((fine.ok, asked, given), (True, ['even', 'around'], []))

    def test_on_plain_ground_no_model_is_asked_and_under_a_line_on_any_other_it_is(self):
        # There a model draws the shadow beside the thing on into its place.
        plain = colored(200 + grain(1, 1.2))
        shows = lambda photo, mask: (np.where(near(mask, 4)[..., None], dimmed(plain, np.ones((HIGH, WIDE)), 0.12), photo), None)
        for way in ('even', 'around', 'light'):
            made, asked, given = self.drawn(standing(plain, DISC), DISC, plain, plain, shadow=way != 'light', exact=shows, **{'light': shows, way: shows})
            self.assertEqual((made.ok, way in asked, given), (False, True, []))
        # Where a pole stood the kit lays the light of any ground, and here joints end at it.
        pole = (np.abs(XS - 200) < 7).astype(np.float32)
        joints, blank = (colored(tone + grain(3, 1.4)) for tone in (np.where(YS % 40 < 3, 50, 160), np.full((HIGH, WIDE), 160)))
        for shadow in (True, False):
            light = {way: lambda photo, mask: (np.where(near(mask, 4)[..., None], blank, photo), None) for way in ('even', 'light')}
            made, asked, given = self.drawn(standing(joints, pole), pole, joints, joints, shadow=shadow, **light)
            self.assertEqual((made.ok, asked, len(given)), (True, ['even' if shadow else 'light'], 1), made.why)

    def test_a_joint_of_a_clean_wall_that_breaks_off_is_told_and_the_model_carries_it_on(self):
        clean = 190 + 0.05 * XS + grain(1, 1.2)
        blank = colored(clean)
        for name, joint in (('joints', (np.abs(XS - 200) < 2) | (np.abs(YS - 150) < 2)), ('corner', XS > 200), ('joint', np.abs(XS - 200) < 2)):
            with self.subTest(wall=name):
                wall = colored(np.where(joint, 0.7 * clean, clean))
                photo, wiped = standing(wall, DISC), [np.where(near(DISC, by)[..., None], blank, wall) for by in (0, 4)]
                self.assertEqual([any(one.kind == 'edge' for one in check.fill(photo, out, DISC).faults) for out in (*wiped, wall)], [True, True, False])
        # The kit's own way wipes the joint away beside the place, too. That is no light of a shadow.
        even = lambda photo, mask: (np.where(near(mask, 13)[..., None], blank, photo), None)
        made, _ = self.cleared(photo, DISC, blank, even=even)
        self.assertRegex(made.why, r'^A long edge of the ground breaks off in the filled place at \(\d+')
        self.assertEqual((made.ok, made.changed[~near(DISC, 4)].any()), (False, False))
        made, asked, _ = self.drawn(photo, DISC, blank, wall, even=even)
        self.assertEqual((made.ok, asked, made.why), (True, ['even'], clearing.DREW))
        np.testing.assert_array_equal(made, wall)

    def test_the_model_gets_the_ground_in_the_light_that_it_got_back(self):
        soft = np.exp(-np.hypot((XS - 200) / 95, (YS - 150) / 75) ** 2)
        plain = colored(170 + 0.1 * XS - 0.08 * YS + grain(1, 1.2))
        photo, patch = standing(dimmed(plain, soft, 0.35), DISC), np.where(near(DISC, 4)[..., None], dimmed(plain, np.ones((HIGH, WIDE)), 0.2), plain)
        # On this ground a soft shadow is seen best, and no model would be asked.
        with mock.patch.object(clearing, 'is_plain', lambda img, mask: False):
            made, asked, (given,) = self.drawn(photo, DISC, plain, plain, around=lambda photo, mask: (patch, None))
        self.assertEqual((made.ok, asked, made.why), (True, ['even', 'around'], f'{clearing.DREW} {clearing.WITH_SHADOW}'))
        np.testing.assert_allclose(given[~near(DISC, 4)].astype(int), plain[~near(DISC, 4)], atol=1)
        np.testing.assert_array_equal(given[near(DISC, 4)], photo[near(DISC, 4)])

    def test_what_a_careless_mask_left_standing_is_told_however_good_the_filling_is(self):
        photo, mask = standing(BOARDS, THING), THING * (YS < 165)
        foot = (THING > 0.5) & ~near(mask, 4)
        bare = np.where(foot[..., None], photo, BOARDS)
        said = [one for one in check.rest(photo, bare, mask).faults if one.kind == 'left out']
        self.assertEqual(len(said), 1)
        ys, xs = np.nonzero(foot)
        np.testing.assert_allclose(said[0].box, (xs.min(), ys.min(), xs.max() + 1, ys.max() + 1), atol=3)
        # It is told only while it stands there: not where it went since, and not where it was to stay.
        for after, stays in ((BOARDS, None), (bare, foot.astype(np.float32))):
            self.assertNotIn('left out', [one.kind for one in check.rest(photo, after, mask, stays).faults])
        made, _, _ = self.drawn(photo, mask, BOARDS, BOARDS)
        self.assertFalse(made.ok)
        self.assertIn(said[0].why, made.why)
        # No color gives it away here, but the model was asked twice: it stands there whichever of the two fillings is taken.
        with mock.patch.object(left_over, 'find', lambda img, place: None):
            self.assertNotIn('left out', [one.kind for one in check.rest(photo, bare, mask).faults])
            for first in (BOARDS, dimmed(BOARDS, np.ones((HIGH, WIDE)), 0.3)):
                twice, _, given = self.drawn(photo, mask, BOARDS, BOARDS, (158, 170, 242, 190), around=lambda photo, mask: (np.where(near(mask, 4)[..., None], first, photo), {'why': 'what lay behind is only guessed', 'much': 0.5, 'at': None}))
                self.assertEqual((len(given), twice.ok), (1, False))
                self.assertIn(f'{left_over.STANDS} at (158, 170, 242, 190)', twice.why)


if __name__ == '__main__':
    unittest.main()
