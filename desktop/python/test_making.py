"""Free room and light on a surface, on the kit's own cases (pixelSeeing.test.ts, pixelShading.test.ts) and on drawn things. On photos: scripts/askHarness/pyDeskPrinting.test.ts. Run: desktop/python/test.sh"""
import unittest

import cv2
import numpy as np

import cg
from cg.printing import _clockwise, _corners


def painted(width, height, color):
    """A picture out of a rule for its gray, or its red, green and blue."""
    ys, xs = np.mgrid[0:height, 0:width]
    value = np.asarray(color(xs, ys))
    value = np.broadcast_to(value[..., None], (height, width, 3)) if value.ndim == 2 else value
    return np.dstack([np.clip(np.rint(value), 0, 255), np.full((height, width), 255)]).astype(np.uint8)


class Rooms(unittest.TestCase):
    # An even ground, and on its right third, in the upper half, a pattern of single pixels.
    scene = painted(60, 20, lambda x, y: np.where((x >= 40) & (y < 10) & ((x + y) % 2 == 1), 0, 200))
    left = (0, 0, 20, 20)

    def first(self, size, **how):
        return cg.free_room(self.scene, size=size, **how)[0].box

    def test_the_upper_left_one_of_places_that_are_as_calm_comes_first(self):
        self.assertEqual(self.first((8, 8)), (1, 1, 9, 9))
        self.assertEqual(self.first((10, 4), margin=0), (0, 0, 10, 4))
        grain = np.random.default_rng(4).uniform(-1, 1, (100, 200)) * 3
        self.assertEqual(cg.free_room(painted(200, 100, lambda x, y: 200 + grain), size=(30, 30))[0].box, (3, 3, 33, 33))

    def test_a_picture_is_as_large_as_what_is_painted_in_it(self):
        thing = np.zeros((20, 60, 4), np.uint8)
        thing[3:11, 5:13] = 255
        self.assertEqual(self.first(thing), (1, 1, 9, 9))
        for size in (thing * 0, 'large', (8,), None):
            with self.assertRaisesRegex(cg.WrongCall, 'size must be'):
                self.first(size)

    def test_it_keeps_off_what_is_kept_by_a_box_a_mask_or_a_list(self):
        mask = np.zeros((20, 60), np.float32)
        mask[:, :20] = 1
        for keep in (self.left, mask, mask > 0, [mask, self.left]):
            self.assertEqual(self.first((8, 8), keep=keep), (21, 1, 29, 9))
        self.assertEqual(self.first((8, 8), keep=[self.left, (20, 0, 30, 8)], margin=2), (32, 2, 40, 10))
        self.assertEqual(self.first((8, 8), keep=self.left, corners=True), (51, 11, 59, 19))

    def test_places_lie_beside_each_other_and_the_restless_one_comes_last(self):
        rooms = cg.free_room(self.scene, size=(12, 8), many=20)
        self.assertGreater(len(rooms), 4)
        for n, one in enumerate(rooms):
            for other in rooms[n + 1:]:
                (a, b, c, d), (e, f, g, h) = one.box, other.box
                self.assertTrue(c < e or g < a or d < f or h < b)
        self.assertEqual((rooms[0].busy < 0.01, rooms[-1].busy > 0.5), (True, True))
        self.assertIn('top right', rooms[-1].why)

    def test_what_is_clear_is_empty_whatever_color_lies_hidden_there(self):
        def over(hides):
            img = painted(160, 160, lambda x, y: np.where(x < 80, 120 + (x * 7 + y * 13) % 30, np.where((x + y) % 2 == 1, hides, 0)))
            img[:, 80:, 3] = 0
            return cg.free_room(img, size=(40, 40))[0].box
        self.assertEqual(over(255), over(0))
        self.assertGreaterEqual(over(255)[0], 80)

    def test_it_says_how_large_a_place_there_would_be(self):
        with self.assertRaisesRegex(cg.NothingFound, r'No place of 50 by 18 pixels, with 1 around it, .* One of 38 by 14 would be\.'):
            cg.free_room(self.scene, keep=self.left, size=(50, 18))
        self.assertEqual(self.first((38, 14), keep=self.left), (21, 5, 59, 19))


class Corners(unittest.TestCase):
    flat = [[10, 20], [90, 24], [86, 80], [12, 76]]
    six = [[10, 20], [50, 32], [90, 20], [84, 80], [50, 92], [16, 80]]

    def test_the_other_direction_is_turned_and_a_print_that_lies_turned_stays_so(self):
        for right, others in ((self.flat, [(0, 3, 2, 1), (1, 0, 3, 2), (2, 1, 0, 3)]), (self.six, [(2, 1, 0, 5, 4, 3), (0, 5, 4, 3, 2, 1), (3, 2, 1, 0, 5, 4)])):
            for order in others:
                self.assertEqual(_clockwise([right[n] for n in order]), (right, True))
            half = len(right) // 2
            turned = right[half:] + right[:half]
            self.assertEqual(_clockwise(turned), (turned, False))

    def test_a_place_may_be_given_from_any_of_its_corners(self):
        for place in ((10, 20, 90, 80), (90, 80, 10, 20), (90, 20, 10, 80)):
            self.assertEqual(_corners(place), [[10, 20], [90, 20], [90, 80], [10, 80]])


class Light(unittest.TestCase):
    def test_each_color_gets_as_many_times_lighter_or_darker_as_the_shading_says(self):
        color = np.full((1, 3, 4), (100, 50, 200, 200), np.uint8)
        lit = cg.apply_shading(color, np.array([[0.5, 1, 1.5]]))
        self.assertEqual(lit.ravel().tolist(), [50, 25, 100, 200, 100, 50, 200, 200, 150, 75, 255, 200])

    def test_a_light_cloth_keeps_its_folds_where_the_light_is_more_than_usual(self):
        ys, xs = np.mgrid[0:120, 0:160]
        fold = 0.72 + 0.28 * np.sin(xs / 23) * np.cos(ys / 31)
        dressed = cg.apply_shading((236, 230, 218), np.rint(fold / 0.72 * 128) / 128)

        def at(light):
            return dressed[np.abs(fold - light) < 0.01, 0].mean()
        self.assertTrue(at(0.98) < 255 and at(0.98) - at(0.85) > 5 and at(0.85) - at(0.72) > 10 and at(0.72) > 195)

    def test_a_light_cloth_has_no_line_where_the_light_is_just_the_usual_one(self):
        light = np.tile(np.arange(90, 180) / 128, (40, 1)).astype(np.float32)
        photo, mask = painted(90, 40, lambda x, y: x * 0 + 120), np.ones((40, 90))
        made = cg.apply_shading((236, 230, 218), light, photo, mask)[20, :, 0].astype(int)
        self.assertGreaterEqual(np.diff(made).min(), 0)
        self.assertLess(np.diff(made).max(), 5)

    def test_laid_back_it_has_no_rim_of_the_old_color(self):
        big = np.zeros((640, 800), np.uint8)
        cv2.circle(big, (400, 320), 200, 255, -1)
        mask = cv2.GaussianBlur(cv2.resize(big, (200, 160), interpolation=cv2.INTER_AREA), (0, 0), 0.8).astype(np.float32) / 255

        def mixed(thing, ground=(205, 206, 208)):
            return painted(200, 160, lambda x, y: np.array(thing) * mask[..., None] + np.array(ground) * (1 - mask[..., None]))
        photo, cream = mixed((40, 50, 80)), (233, 223, 200)
        made, even = cg.apply_shading(cream, np.ones((160, 200)), photo, mask), np.ones((160, 200, 1))
        self.assertLessEqual(np.abs(made.astype(int) - mixed(cream)).max(), 2)
        by_hand = photo[..., :3] * (1 - mask[..., None]) + np.array(cream) * even * mask[..., None]
        self.assertGreater(np.abs(by_hand - mixed(cream)[..., :3]).max(), 30)
        np.testing.assert_array_equal(made[mask == 0], photo[mask == 0])


if __name__ == '__main__':
    unittest.main()
