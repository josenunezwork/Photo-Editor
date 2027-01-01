"""Whether the joints and other fine lines of the ground go on in a large filled place, read at the photo's own size, and which of two fillings is given for that. The app is played as in test_clearing.py. Run: desktop/python/test.sh"""
import unittest
from unittest import mock

import cv2
import numpy as np

import test_clearing
from cg import check, clearing, selfcheck
from cg.check._cleared import Place
from test_clearing import Clears, near, standing

HIGH, WIDE = 760, 1000
YS, XS = np.mgrid[0:HIGH, 0:WIDE].astype(np.float32)
THING, SMALL = (((np.abs(XS - 500) < wide) & (np.abs(YS - 380) < high)).astype(np.float32) for wide, high in ((320, 240), (200, 240)))


def boards(thick=3, tint=(1.0, 0.86, 0.72), down=0, deep=80):
    """Boards with joints so many pixels thick, of that color, so much lower and so much darker than the wood."""
    wood = 150 + cv2.GaussianBlur(np.random.default_rng(3).normal(0, 9, (HIGH, WIDE)).astype(np.float32), (0, 0), 1.2)
    is_joint = (YS - down + thick // 2) % 95 < thick
    light = np.where(is_joint, wood - deep, wood)[..., None] * np.where(is_joint[..., None], tint, (1.0, 0.86, 0.72))
    return np.dstack([np.rint(light).clip(0, 255).astype(np.uint8), np.full((HIGH, WIDE), 255, np.uint8)])


GROUND = boards()
THICK = boards(11, (1.0, 0.62, 0.5), deep=35)


def filled(made, place=THING):
    return np.where(near(place, 4)[..., None], made, GROUND)


class Lines(Clears):
    def told(self, made, place=THING):
        return [one for one in check.fill(standing(GROUND, place), filled(made, place), place).faults if one.kind == 'lines']

    def test_joints_that_go_on_thicker_in_another_color_or_beside_their_place_are_told(self):
        for name, made in (('thicker and reddish', THICK), ('five pixels lower', boards(down=5)), ('gone', boards(deep=0))):
            with self.subTest(joints=name):
                told = self.told(made)
                self.assertEqual(len(told), 1)
                x0, y0, x1, y1 = told[0].box
                x, y = (x0 + x1) // 2, (y0 + y1) // 2
                self.assertTrue(near(THING, 8)[y, x] and not near(THING, 0)[y, x] and min(y % 95, -y % 95) <= 4, told[0].box)
                self.assertRegex(told[0].why, r'of another width, color or place in the filled place, so at \(\d+, \d+, \d+, \d+\): .* Lay a strip of each from beside it on through there\.$')
        self.assertEqual(check.fill(standing(GROUND, THING), GROUND, THING).faults, ())

    def test_a_small_place_and_lines_that_end_by_themselves_say_nothing(self):
        # A small place the other looks see as large as it is.
        self.assertEqual(self.told(THICK, SMALL), [])
        sticks, dice = np.zeros((HIGH, WIDE), np.uint8), np.random.default_rng(1)
        for x, y, way in zip(dice.uniform(0, WIDE, 900), dice.uniform(0, HIGH, 900), dice.uniform(0, np.pi, 900)):
            cv2.line(sticks, (int(x), int(y)), (int(x + 45 * np.cos(way)), int(y + 45 * np.sin(way))), 1, 3)
        straw = np.where(sticks[..., None] > 0, GROUND // 2 + np.uint8([0, 0, 0, 128]), boards(deep=0))
        self.assertEqual([one.kind for one in check.fill(standing(straw, THING), straw, THING).faults if one.kind == 'lines'], [])

    def test_the_filling_whose_joints_go_on_is_given_and_what_two_looks_see_counts_once(self):
        photo = standing(GROUND, THING)
        with mock.patch.multiple(test_clearing, HIGH=HIGH, WIDE=WIDE):
            shows = lambda photo, mask: (GROUND, {'why': 'it shows', 'much': 1, 'at': None})
            for made, is_drawn in ((THICK, False), (GROUND, True)):
                given, _, asked = self.drawn(photo, THING, GROUND, made, around=shows, exact=shows, light=shows)
                self.assertEqual((given.ok, clearing.DREW in given.why, len(asked)), (is_drawn, is_drawn, 1), given.why)
        ends = filled(boards(deep=0))
        faults = [*check.rest(photo, ends, THING).faults, *check.fill(photo, ends, THING).faults]
        seen = [max((one.strong for one in faults if one.kind in kinds), default=0) for kinds in (('edge', 'ends'), ('lines',))]
        self.assertTrue(min(seen) > 0, [one.why for one in faults])
        self.assertAlmostEqual(selfcheck.cleared(Place(photo, THING), ends)[1], sum(one.strong for one in faults if one.sure >= 0.5) - min(seen))


if __name__ == '__main__':
    unittest.main()
