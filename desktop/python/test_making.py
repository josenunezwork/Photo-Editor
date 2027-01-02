"""Free room and light on a surface, on the kit's own cases (pixelSeeing.test.ts, pixelShading.test.ts) and on drawn things. On photos: scripts/askHarness/pyDeskPrinting.test.ts. Run: desktop/python/test.sh"""
import unittest

import cv2
import numpy as np

import cg
from cg import in_place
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
        self.assertEqual(cg.free_room(painted(200, 100, lambda x, y: 200 + grain), size=(30, 30))[0].box, (5, 5, 35, 35))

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


class Places(unittest.TestCase):
    def test_the_mask_of_an_old_print_tells_its_size_middle_slant_and_bow(self):
        word = cv2.putText(np.zeros((400, 600), np.uint8), 'MORNING', (80, 210), cv2.FONT_HERSHEY_DUPLEX, 3, 1, 9)
        ys, xs = np.mgrid[0:400, 0:600].astype(np.float32)
        x, y, wide, high = cv2.boundingRect(word)
        middle = x + wide / 2, y + high / 2
        for slant, bow in ((0, 0), (0.2, 0), (-0.3, 0), (0, 0.06), (0.1, -0.05)):
            lower = slant * (xs - middle[0]) + bow * wide * (2 * (xs - middle[0]) / wide) ** 2
            old = in_place.old_print(cv2.remap(word, xs, ys - lower, cv2.INTER_NEAREST).astype(np.float32), (400, 600))
            with self.subTest(slant=slant, bow=bow):
                np.testing.assert_allclose((old.slant, old.bow), (slant, bow), atol=0.03)
                np.testing.assert_allclose((*old.middle, old.wide, old.high), (*middle, wide, high), atol=12)
        self.assertIsNone(in_place.old_print(np.zeros((400, 600)), (400, 600)))
        # A round mark alone has no lines that could lean.
        disc = in_place.old_print(cv2.circle(np.zeros((400, 600), np.uint8), (300, 200), 60, 1, -1).astype(np.float32), (400, 600))
        self.assertEqual((disc.slant, disc.bow, disc.upright), (0, 0, 0))
        # A filled block whose width divides the sample stride still keeps its full width and middle.
        full = in_place.old_print(np.ones((100, 100), np.float32), (100, 100))
        self.assertEqual((full.middle, full.wide, full.high), ((50.0, 50.0), 100.0, 100.0))

    def test_laid_as_refuses_an_empty_or_tiny_mark_and_bounds_strong_bow(self):
        old = in_place.Old((300, 200), 200.0, 15.0, 0.0, 0.0, 0.0)
        with self.assertRaisesRegex(cg.WrongCall, 'mark is empty'):
            in_place.laid_as(old, np.zeros((40, 40, 4), np.uint8))
        with self.assertRaisesRegex(cg.WrongCall, 'too small'):
            in_place.laid_as(old, np.full((200, 10, 4), (40, 40, 40, 255), np.uint8))
        bow = in_place.Old((300, 200), 50.0, 20.0, 0.0, 0.16, 0.0)
        mark, _, _ = in_place.laid_as(bow, np.full((40, 200, 4), (40, 40, 40, 255), np.uint8), width=1000)
        self.assertLessEqual(mark.shape[0], 40 + 90)
        with self.assertRaisesRegex(cg.WrongCall, 'outside of the picture'):
            in_place.laid_as(bow, np.full((40, 200, 4), (40, 40, 40, 255), np.uint8), width=29_000, at=(20_000, 200))


class Frames(unittest.TestCase):
    def test_a_frame_and_a_mat_lie_around_the_whole_picture(self):
        img = painted(80, 60, lambda x, y: 40 + x)
        made = cg.frame(img, 5, color='#102030', mat=10)
        self.assertEqual((made.shape, made.ok), ((90, 110, 4), True), made.why)
        np.testing.assert_array_equal(made[15:-15, 15:-15], img)
        self.assertEqual([made[2, 50].tolist(), made[10, 50].tolist()], [[16, 32, 48, 255], [255, 255, 255, 255]])
        within = cg.frame(img, 5, mat=5, inside=True)
        self.assertEqual((within.shape, within[30, 2, 0], within[30, 7, 0]), (img.shape, 0, 255))
        # Without a mat, inside=True on a wide picture shows only the frame color, not a white mat strip.
        bare = cg.frame(painted(120, 60, lambda x, y: 40 + x), 5, color='#102030', mat=0, inside=True)
        self.assertEqual((bare.shape, bare.ok, bare[30, 7].tolist()), ((60, 120, 4), True, [16, 32, 48, 255]))

    def test_a_mat_that_nobody_sees_is_told(self):
        white, gray = np.full((60, 80, 4), 255, np.uint8), painted(80, 60, lambda x, y: 90 + 0 * x)
        self.assertRegex(cg.frame(white, 5, mat=10).why, 'color of the mat')
        self.assertRegex(cg.frame(gray, 0, mat=10).why, 'white page')
        self.assertEqual([cg.frame(white, 5, mat=10).ok, cg.frame(gray, 0, mat=10).ok, cg.frame(gray, 0, mat=10, mat_color='#204060').ok, cg.frame(white, 5).ok], [False, False, True, True])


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

    def test_apply_shading_strips_match_whole_frame_to_the_byte(self):
        from cg import laying, shading as sh

        rng = np.random.default_rng(23)
        h, w = laying.STRIP + 41, 95
        photo = rng.integers(20, 235, (h, w, 4), np.uint8)
        photo[..., 3] = 255
        cloth = rng.integers(30, 245, (h, w, 4), np.uint8)
        cloth[:5, :5, 3] = 0
        light = (0.4 + 1.5 * rng.random((h, w))).astype(np.float32)
        light[30:50, :] = 1.0
        yy, xx = np.ogrid[:h, :w]
        mask = np.clip((1.05 - np.hypot((yy - h / 2) / (h * 0.35), (xx - w / 2) / (w * 0.35))) * 15, 0, 1).astype(np.float32)

        def ref_apply(new_val, with_img):
            out = new_val.copy() if isinstance(new_val, np.ndarray) else np.full((h, w, 4), [*new_val, 255], np.uint8)
            is_lit = (light != 1) | (mask > 0 if with_img else False)
            lit = np.minimum(np.floor(out[..., :3] * light[..., None] + 0.5), sh.MOST - 1)
            lightest = lit.max(2)[is_lit & (out[..., 3] > 0)].astype(np.intp)
            top = int(np.searchsorted(np.cumsum(np.bincount(lightest, minlength=sh.MOST)), lightest.size * sh.LIT, side='right')) if lightest.size else 0
            if top >= 256:
                top = min(top, sh.MOST - 1)
                start = 255 * 255 / top
                room, long = 255 - start, top - start
                vals = np.arange(sh.MOST, dtype=np.float64)
                over = np.maximum(0, vals - start)
                drawn = np.minimum(255, np.floor(np.where(vals <= start, vals, start + over / (1 + over * (long - room) / (long * room))) + 0.5)).astype(np.uint8)
                np.copyto(out[..., :3], drawn[lit.astype(np.intp)], where=is_lit[..., None])
            else:
                np.copyto(out[..., :3], np.minimum(lit, 255).astype(np.uint8), where=is_lit[..., None])
            if not with_img:
                return out
            spot = cg.edges.around(mask)
            part, cov, res = photo[spot], mask[spot], photo.copy()
            rim = (cov > 0) & (cov < 1)
            near = cv2.dilate((cov > 0).astype(np.uint8), np.ones((2 * sh.BESIDE + 1,) * 2, np.uint8))
            ground, free = part.copy(), near == 0
            if free.any():
                _, nearest = cv2.distanceTransformWithLabels(near, cv2.DIST_L2, 5, labelType=cv2.DIST_LABEL_PIXEL)
                places = np.zeros(nearest.max() + 1, np.intp)
                places[nearest[free]] = np.flatnonzero(free)
                ground[rim] = part.reshape(-1, 4)[places[nearest[rim]]]
            ov = out[spot].astype(np.float32) / 255
            ov[..., 3] *= cov
            ov[..., :3] *= ov[..., 3:]
            res[spot] = np.where((cov > 0)[..., None], laying._mixed_strip(ov, ground.astype(np.float32) / 255), part)
            return res

        for new_val in (cloth, (240, 232, 220), (80, 90, 100)):
            np.testing.assert_array_equal(cg.apply_shading(new_val, light), ref_apply(new_val, False))
            np.testing.assert_array_equal(np.asarray(cg.apply_shading(new_val, light, photo, mask)), ref_apply(new_val, True))


if __name__ == '__main__':
    unittest.main()
