"""Whether the check hears of loose parts that lie apart from a thing, and keeps silent where the ground has such spots itself. Run: desktop/python/test.sh"""
import re
import unittest

import cv2
import numpy as np

from cg import check
from test_missing_parts import ground, mug, photo

BEADS, RADIUS, GOLD, BROWN = ((60, 170), (78, 250), (60, 330)), 11, (200, 160, 60), (96, 84, 76)
PLACE = re.compile(r'\((\d+), (\d+), (\d+), (\d+)\)')


def spotted(on, places, color, radius):
    on = on.copy()
    for x, y in places:
        cv2.circle(on, (int(x), int(y)), radius, color, -1)
    return on


def scattered(many):
    return np.random.default_rng(6).integers((8, 8), (512, 452), (many, 2))


class LooseParts(unittest.TestCase):
    def test_beads_beside_a_thing_are_told_with_their_places_on_an_even_and_on_a_speckled_ground(self):
        for on, hole in ((ground(), 0), (ground(), 5), (spotted(ground(), scattered(90), BROWN, 4), 0)):
            self.assertTrue(check.apart(photo(on, mug()), mug()).ok)
            beads = spotted(on, BEADS, GOLD, RADIUS)
            said = check.apart(photo(spotted(beads, BEADS, (205, 212, 220), hole) if hole else beads, mug()), mug())
            self.assertEqual(said.numbers, {'apart': 3}, said.why)
            places = [[int(v) for v in one] for one in PLACE.findall(said.why)]
            for x, y in BEADS:
                # A speck of the ground may touch it.
                self.assertTrue(any(all(RADIUS <= far < 3 * RADIUS for far in (x - x0, y - y0, x1 - x, y1 - y)) for x0, y0, x1, y1 in places), said.why)
            # The place to look at has the thing and all of them.
            x0, y0, x1, y1 = said.faults[0].box
            self.assertTrue(x0 < 50 and y0 <= 120 and x1 > 390 and y1 >= 340, said.faults[0].box)

    def test_only_what_lies_in_the_box_that_was_given_counts(self):
        img = photo(spotted(ground(), BEADS, GOLD, RADIUS), mug())
        self.assertEqual([check.apart(img, mug(), box).numbers['apart'] for box in ((20, 100, 420, 200), (110, 100, 420, 360))], [1, 0])

    def test_spots_that_the_ground_has_many_of_a_shadow_a_cord_crossed_blades_and_a_mark_in_the_corner_are_no_parts(self):
        many = spotted(ground(), (*BEADS, *scattered(40)), GOLD, RADIUS)
        cord = cv2.line(ground(), (40, 180), (90, 400), (60, 60, 60), 3)
        blades = ground()
        for a, b in (((62, 230), (62, 270)), ((79, 230), (79, 270)), ((50, 242), (91, 242)), ((50, 259), (91, 259))):
            cv2.line(blades, a, b, (60, 110, 40), 3)
        mark = spotted(ground(), ((45, 40),), (30, 30, 30), 16)
        soft = ground() * (1 - 0.35 * cv2.GaussianBlur(spotted(np.zeros((460, 520, 3), np.float32), ((65, 250),), (1, 1, 1), 22), (0, 0), 12))
        for name, on in (('many', many), ('cord', cord), ('blades', blades), ('mark', mark), ('shadow', soft)):
            self.assertTrue(check.apart(photo(on, mug()), mug()).ok, name)

    def test_on_a_pattern_nothing_is_told(self):
        y, x = np.mgrid[0:460, 0:520]
        squares = ground() - 50 * ((x // 20 + y // 20) % 2)[..., None].astype(np.float32)
        self.assertIn('too restless', check.apart(photo(spotted(squares, BEADS, GOLD, RADIUS), mug()), mug()).why)

    def test_it_takes_a_mask_of_nothing_and_one_of_all(self):
        img = photo(ground(), mug())
        self.assertEqual([check.apart(img, np.full((460, 520), every, np.float32)).ok for every in (0, 1)], [True, True])


if __name__ == '__main__':
    unittest.main()
