"""What cg.clear does with the shadow of the thing that goes, and with light that only looks like one. Run: desktop/python/test.sh"""
import re
import tracemalloc
import unittest
from unittest import mock

import cv2
import numpy as np

from cg import check, clearing, shades
from cg.check import _pixels
from test_clearing import Clears, BOARDS, DISC, HIGH, SAND, SHADOW, SKY, THING, WALL, WIDE, XS, YS, colored, dimmed, grain, near, standing


class Shadow(Clears):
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


if __name__ == '__main__':
    unittest.main()
