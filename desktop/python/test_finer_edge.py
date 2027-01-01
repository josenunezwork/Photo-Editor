"""The rules around the two networks of the fine edge, with networks that are made up: what they may change, and what they may not. Run: desktop/python/test.sh"""
import unittest
from unittest import mock

import cv2
import numpy as np

import finer_edge

HIGH, WIDE = 600, 800
RED, GREEN, WHITE = (200, 40, 30), (40, 160, 60), (245, 245, 243)


def drawn(*shapes):
    """Each a call of cv2 on a picture four times as large, 0 to 1."""
    big = np.zeros((HIGH * 4, WIDE * 4), np.uint8)
    for shape in shapes:
        shape(big)
    return cv2.resize(big, (WIDE, HIGH), interpolation=cv2.INTER_AREA).astype(np.float32) / 255


def ball(x, y, radius, value=255):
    return lambda big: cv2.circle(big, (x * 4, y * 4), radius * 4, value, -1)


def bar(x0, y0, x1, y1, wide, value=255):
    return lambda big: cv2.line(big, (x0 * 4, y0 * 4), (x1 * 4, y1 * 4), value, wide * 4)


def photo_of(cover, thing=RED, ground=GREEN):
    """The thing on its ground, with a little grain."""
    dice, a = np.random.default_rng(3), cover[..., None]
    return np.clip(np.array(thing) * a + np.array(ground) * (1 - a) + dice.normal(0, 3, (*cover.shape, 3)), 0, 255).round().astype(np.uint8)


def whole(cover):
    return np.rint(cover * 255).astype(np.uint8)


class Seeing:
    """Networks that see what they are told. The crop is found again in the whole by the size that `finer` makes of the mask."""

    def __init__(self, mask, outline, strands=None):
        x, y, wide, high = cv2.boundingRect((mask >= 128).astype(np.uint8))
        room = max(32, round(finer_edge.ROOM * max(wide, high)))
        self.spot = np.s_[max(0, y - room):y + high + room, max(0, x - room):x + wide + room]
        self.seen, self.fine = outline[self.spot], (outline if strands is None else strands)[self.spot]

    def outline(self, picture):
        assert picture.shape == (3, 1024, 1024)
        return cv2.resize(self.seen, (1024, 1024), interpolation=cv2.INTER_LINEAR)

    def strands(self, picture):
        # The crop is smaller than a square of the network, so there is one square, filled up with its mirror.
        high, wide = self.fine.shape
        return cv2.copyMakeBorder(self.fine, 0, 1024 - high, 0, 1024 - wide, cv2.BORDER_REFLECT_101)


def asked(photo, mask, outline, strands=None):
    seeing = Seeing(mask, outline, strands)
    return finer_edge.finer(photo, mask, seeing.outline, seeing.strands)


class FinerEdge(unittest.TestCase):
    def test_outside_of_the_band_every_pixel_stays_whatever_the_networks_say(self):
        thing, dice = drawn(ball(400, 300, 150)), np.random.default_rng(5)
        mask, photo = whole(thing), photo_of(thing)
        mask[20:40, 20:40] = 30
        inside = mask >= 128
        far_out = cv2.distanceTransform((~inside).astype(np.uint8), cv2.DIST_L2, 5) > 0.08 * WIDE + 3
        deep = cv2.distanceTransform(inside.astype(np.uint8), cv2.DIST_L2, 5) > 0.018 * WIDE + 3
        clouds = 0.5 + 0.5 * cv2.resize(dice.random((6, 8)).astype(np.float32), (WIDE, HIGH), interpolation=cv2.INTER_CUBIC)
        for name, outline in {'all': np.ones_like(thing), 'clouds': clouds, 'elsewhere': np.roll(thing, 60, 1), 'blurred': cv2.GaussianBlur(thing, (0, 0), 30), 'half': np.where(np.arange(WIDE) < 410, thing, 0)}.items():
            with self.subTest(outline=name):
                made, band = asked(photo, mask, np.clip(outline, 0, 1).astype(np.float32), dice.random(mask.shape).astype(np.float32))
                np.testing.assert_array_equal(made[~band], mask[~band])
                np.testing.assert_array_equal(made[far_out | deep], mask[far_out | deep])
                self.assertLess(band.mean(), 0.35)
        # A hair that the second network sees so faintly that it does not count as found.
        hair = drawn(bar(400, 300, 580, 300, 3))
        made, band = asked(photo, mask, np.maximum(thing, 0.6 * hair), np.maximum(thing, 0.1 * hair))
        self.assertFalse(band[300, 565])
        np.testing.assert_array_equal(made[~band], mask[~band])

    def test_hairs_that_the_mask_lacks_are_found_and_the_edge_comes_nearer_to_the_truth(self):
        dice = np.random.default_rng(7)
        hairs = [bar(int(400 + 148 * np.cos(turn)), int(300 + 148 * np.sin(turn)), int(400 + far * np.cos(turn + 0.1)), int(300 + far * np.sin(turn + 0.1)), 1) for turn, far in zip(dice.uniform(0, 6.28, 240), dice.uniform(155, 172, 240))]
        true, mask = drawn(ball(400, 300, 150), *hairs), whole(cv2.GaussianBlur(drawn(ball(400, 300, 153)), (0, 0), 3))
        made, _ = asked(photo_of(true), mask, cv2.GaussianBlur(true, (0, 0), 1.5), true)
        off = [float(np.abs(one.astype(np.float32) / 255 - true).sum()) for one in (mask, made)]
        self.assertLess(off[1], 0.35 * off[0])

    def test_a_part_that_the_networks_miss_stays(self):
        # An arm, and a thread of a fringe: on a ground unlike them, white on white and dark on dark.
        body = ball(330, 300, 130)
        for wide in (18, 7):
            true = drawn(body, bar(440, 300, 640, 300, wide))
            for thing, ground in ((RED, GREEN), (WHITE, WHITE), ((60, 52, 48), (52, 46, 44))):
                with self.subTest(wide=wide, thing=thing):
                    made, _ = asked(photo_of(true, thing, ground), whole(true), drawn(body))
                    self.assertGreater(made[300, 480:630].min(), 250)

    def test_a_small_part_that_the_networks_see_in_bits_stays_and_a_rim_of_ground_goes(self):
        # A dark paw in flying sand: less than half of it would be left, with holes and grains in it.
        body, paw, dice = ball(400, 260, 130), bar(400, 380, 400, 412, 26), np.random.default_rng(9)
        true, photo = drawn(body, paw), photo_of(drawn(body, paw))
        photo[(true - drawn(body)) > 0.5] = (70, 50, 40)
        seen = np.maximum(drawn(body), 0.42 * true)
        grains = np.clip(seen + np.where((seen > 0.1) & (seen < 0.9), dice.normal(0, 0.35, seen.shape), 0), 0, 1).astype(np.float32)
        made, _ = asked(photo, whole(true), seen, grains)
        self.assertGreater(made[395:412, 392:408].min(), 250)
        # The mask of the same thing with seven pixels of its ground all around it.
        made, _ = asked(photo_of(drawn(body)), whole(drawn(ball(400, 260, 137))), drawn(body))
        self.assertLess(np.abs(made / 255 - drawn(body)).sum(), 400)

    def test_a_bit_that_the_networks_break_off_goes_and_a_thing_beside_the_thing_stays(self):
        # A hair with a thick tip, and a button that lies apart.
        body, hair, tip, button = ball(330, 300, 130), bar(440, 300, 560, 300, 2), ball(566, 300, 6), ball(330, 480, 9)
        made, _ = asked(photo_of(drawn(body, hair, tip, button)), whole(drawn(body, hair, tip, button)), drawn(body, button))
        self.assertLess(made[290:311, 555:580].max(), 30)
        self.assertGreater(made[478:483, 328:333].min(), 250)

    def test_a_body_that_the_networks_see_half_clear_on_a_ground_like_itself_stays_full(self):
        # White down on white paper: nothing in the picture speaks for either.
        true = drawn(ball(330, 300, 120), ball(520, 340, 50))
        made, _ = asked(photo_of(true, WHITE, WHITE), whole(true), drawn(ball(330, 300, 120), ball(520, 340, 50, 90)))
        self.assertGreater(made[320:360, 500:540].min(), 250)

    def test_gaps_between_hairs_are_opened_where_the_networks_see_each_hair(self):
        # The mask has the whole fringe as one piece.
        body, hairs = bar(200, 150, 600, 150, 120), [bar(x, 200, x, 420, 3) for x in range(150, 650, 8)]
        true, mask = drawn(body, *hairs), whole(drawn(body, lambda big: cv2.rectangle(big, (600, 800), (2580, 1680), 255, -1)))
        made, _ = asked(photo_of(true), mask, cv2.GaussianBlur(true, (0, 0), 1), true)
        self.assertLess(np.abs(made / 255 - true).sum(), 0.15 * np.abs(mask / 255 - true).sum())

    def test_an_opening_that_shows_the_ground_is_opened_and_one_that_does_not_stays(self):
        true, filled = drawn(ball(400, 300, 180), ball(400, 300, 50, 0)), drawn(ball(400, 300, 180))
        made, band = asked(photo_of(true), whole(filled), true)
        self.assertLess(made[270:330, 370:430].max(), 5)
        self.assertTrue(band[300, 400])
        # The networks see the same opening, and the photo has the thing's own color there.
        made, _ = asked(photo_of(filled), whole(filled), true)
        np.testing.assert_array_equal(made[270:330, 370:430], 255)

    def test_a_small_part_that_the_mask_lost_is_found_and_another_thing_beside_it_is_not_taken_along(self):
        body = drawn(ball(300, 300, 110))
        for name, more, color, is_own in (('a foot', ball(300, 420, 16), RED, True), ('something blue', ball(300, 420, 16), (30, 60, 190), False), ('something large', ball(300, 470, 70), RED, False)):
            with self.subTest(name):
                both = drawn(ball(300, 300, 110), more)
                photo = photo_of(both)
                photo[both - body > 0.5] = color
                made, _ = asked(photo, whole(body), both)
                there = made[422:432, 295:306]
                self.assertTrue(there.min() > 250 if is_own else there.max() < 5, (there.min(), there.max()))

    def test_networks_that_see_something_else_change_nothing(self):
        thing, other = drawn(ball(300, 300, 80)), drawn(ball(480, 300, 110))
        for outline in (other, np.zeros(thing.shape, np.float32)):
            self.assertIsNone(asked(photo_of(np.maximum(thing, other)), whole(thing), outline))

    def test_a_photo_that_is_too_large_is_worked_on_in_a_copy(self):
        true, mask = drawn(ball(400, 300, 150)), whole(drawn(ball(400, 300, 155)))
        plain = asked(photo_of(true), mask, true)[0]
        with mock.patch.object(finer_edge, 'MOST_PIXELS', 60_000):
            made, band = finer_edge.finer(photo_of(true), mask, Seeing(mask, true).outline, lambda picture: picture[3])
        np.testing.assert_array_equal(made[~band], mask[~band])
        off = [np.abs(one / 255 - true).sum() for one in (mask, made, plain)]
        self.assertLess(off[1], 0.5 * off[0])
        self.assertLess(off[2], 0.1 * off[0])

    def test_a_large_photo_goes_in_squares_that_run_into_one_another(self):
        cover = np.zeros((1500, 2300), np.float32)
        cv2.ellipse(cover, (1150, 750), (1000, 600), 0, 0, 360, 1, -1)
        cover = cv2.GaussianBlur(cover, (0, 0), 3)
        band, squares = finer_edge.unsure(cover, 2300), []

        def strands(picture):
            self.assertEqual(picture.shape, (4, 1024, 1024))
            squares.append(1)
            return np.where(picture[3] == 0.5, picture[0] / 2 + 0.5, 0)
        photo = np.repeat((cover * 255).round().astype(np.uint8)[..., None], 3, 2)
        fine = finer_edge.strands_in(strands, photo, cover, band)
        self.assertEqual(len(squares), 6)
        self.assertLess(np.abs(fine - cover)[band].max(), 0.01)
        np.testing.assert_array_equal(fine[~band], cover[~band])
        # Squares that do not agree leave no seam.
        answers = iter((0.4, 0.6) * 3)
        fine = finer_edge.strands_in(lambda _: np.full((1024, 1024), next(answers), np.float32), photo, cover, np.ones(cover.shape, bool))
        self.assertLess(max(np.abs(np.diff(fine, axis=axis)).max() for axis in (0, 1)), 0.01)


if __name__ == '__main__':
    unittest.main()
