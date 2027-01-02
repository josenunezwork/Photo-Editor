"""The edge of a cut-out, on drawn things whose own colors are known. Real photos: scripts/pythonDesk.heavy.test.ts. Run: desktop/python/test.sh"""
import contextlib
import io
import tracemalloc
import unittest
from unittest import mock

import cv2
import numpy as np

import cg
from cg import edges, fine_edge, shadows

RED, GREEN = (200, 40, 30), (40, 160, 60)


def flat(color, size=(160, 200)):
    return np.full((*size, 4), (*color, 255), np.uint8)


def mixed(mask, thing=RED, ground=GREEN):
    """The photo of a thing on its ground: the rim holds both."""
    a = mask[..., None]
    return np.dstack([np.rint(np.array(thing) * a + np.array(ground) * (1 - a)).astype(np.uint8), np.full(mask.shape, 255, np.uint8)])


def disc():
    big = np.zeros((640, 800), np.uint8)
    cv2.circle(big, (400, 320), 200, 255, -1)
    return cv2.GaussianBlur(cv2.resize(big, (200, 160), interpolation=cv2.INTER_AREA), (0, 0), 0.8).astype(np.float32) / 255


def furry():
    """A ball with hairs, each drawn finer than a pixel."""
    big, dice = np.zeros((1280, 1600), np.uint8), np.random.default_rng(4)
    cv2.circle(big, (800, 640), 300, 255, -1)
    for turn in dice.uniform(0, 2 * np.pi, 1500):
        way = np.array([np.cos(turn), np.sin(turn)])
        cv2.line(big, *(tuple(int(v) for v in (800, 640) + way * far) for far in (290, dice.uniform(380, 480))), 255, 3)
    return cv2.resize(big, (200, 160), interpolation=cv2.INTER_AREA).astype(np.float32) / 255


def tufted(way, tuft=0.9, width=2, many=35):
    """A smooth ball, and the same one with short tufts on one side: to the right of it at 0 degrees, and at its foot at 90."""
    ball, home = np.zeros((700, 900), np.uint8), np.array([450, 350])
    cv2.circle(ball, (450, 350), 200, 255, -1)
    hairs, dice = ball.copy(), np.random.default_rng(4)
    for turn in np.radians(way) + dice.uniform(-0.35, 0.35, many):
        on = np.array([np.cos(turn), np.sin(turn)])
        cv2.line(hairs, *(tuple(int(v) for v in home + on * far) for far in (195, 200 + dice.uniform(8, 14))), 255, width)
    clean, drawn = (cv2.GaussianBlur(one, (0, 0), 0.8).astype(np.float32) / 255 for one in (ball, hairs))
    return clean, np.maximum(clean, drawn * tuft)


def quietly(work):
    said = io.StringIO()
    with contextlib.redirect_stdout(said):
        return work(), said.getvalue()


class Edges(unittest.TestCase):
    def setUp(self):
        edges._kept.clear()

    def test_an_answer_of_several_pictures_counts_with_all_of_them(self):
        pair = edges.kept(lambda one: (one.copy(), 3, one.copy()))
        with mock.patch.object(edges, 'MOST_KEPT', 600):
            for tone in range(9):
                pair(np.full(100, tone, np.uint8))
        self.assertEqual(len(edges._kept), 3)

    def test_on_any_ground_the_rim_has_the_things_own_color(self):
        mask = disc()
        cut = cg.cutout(mixed(mask), mask=mask)
        for color in ((0, 0, 0), (255, 255, 255), (255, 0, 204)):
            laid, right = cg.lay(cut, flat(color)), mixed(mask, RED, color)
            self.assertLessEqual(np.abs(laid.astype(int) - right).max(), 6)
            by_hand = np.rint(mixed(mask)[..., :3] * mask[..., None] + np.array(color) * (1 - mask[..., None]))
            self.assertGreater(np.abs(by_hand - right[..., :3]).max(), 25)

    def test_what_is_all_thing_and_what_is_all_ground_stay_to_the_pixel(self):
        mask, dice = disc(), np.random.default_rng(2)
        img, ground = (np.dstack([dice.integers(0, 256, (160, 200, 3), np.uint8), np.full((160, 200), 255, np.uint8)]) for _ in range(2))
        cut = cg.cutout(img, mask=mask)
        laid = cg.lay(cut, ground)
        np.testing.assert_array_equal(laid[mask == 1], img[mask == 1])
        np.testing.assert_array_equal(laid[mask == 0], ground[mask == 0])
        np.testing.assert_array_equal(cut[..., 3], np.rint(mask * 255))

    def test_a_hard_edge_has_no_soft_version_and_fur_has_one(self):
        mask = disc()
        # There is no desk here that could be asked for a finer edge.
        with fine_edge.without():
            hard, said = quietly(lambda: cg.cutout(mixed(mask), mask=mask))
        self.assertEqual((hard.is_soft, hard.soft, said), (False, None, ''))
        hairs = furry()
        given = cv2.GaussianBlur(hairs, (0, 0), 1.5)
        cut, said = quietly(lambda: cg.cutout(mixed(hairs), mask=given))
        self.assertTrue(cut.is_soft)
        self.assertIn('.soft', said)
        np.testing.assert_allclose(cut.mask, given, atol=0.002)
        # The finer rim comes nearer to the hairs as they were drawn.
        self.assertLess(np.abs(cut.soft.mask - hairs).mean(), 0.5 * np.abs(given - hairs).mean())
        # The cut that cg.shadow makes for itself is in nobody's hands.
        self.assertNotIn('.soft', quietly(lambda: shadows._cut_of(mixed(hairs), given, given.shape, True))[1])

    def test_single_hairs_drawn_crisp_are_fur_too_and_a_clean_line_is_none_at_any_size(self):
        # One cut-out model draws a haze over fur and another one its hairs, with hardly a pixel between all and nothing.
        mask, dice = np.zeros((900, 1100), np.uint8), np.random.default_rng(4)
        cv2.circle(mask, (550, 450), 240, 255, -1)
        ball = mask.copy()
        for turn in dice.uniform(0, 2 * np.pi, 420):
            way = np.array([np.cos(turn), np.sin(turn)])
            cv2.line(mask, *(tuple(int(v) for v in (550, 450) + way * far) for far in (235, dice.uniform(260, 300))), 255, 2)
        self.assertGreater(edges.soft_share(mask.astype(np.float32) / 255), edges.SOFT_SHARE)
        for by in (0.2, 1, 3):
            clean = cv2.GaussianBlur(cv2.resize(ball, None, fx=by, fy=by, interpolation=cv2.INTER_AREA if by < 1 else cv2.INTER_LINEAR), (0, 0), 0.8).astype(np.float32) / 255
            self.assertLess(edges.soft_share(clean), edges.SOFT_SHARE / 4)

    def test_a_photo_worked_out_in_parts_is_the_same_as_in_one_and_takes_little_memory(self):
        hairs, dice = furry(), np.random.default_rng(2)
        img = mixed(hairs)
        img[..., :3] ^= dice.integers(0, 16, img[..., :3].shape, np.uint8)
        with mock.patch.object(edges, 'STRIP', 7), mock.patch.object(edges, 'WINDOWS', 900):
            parts = edges.own_colors(img, hairs), edges.fine_mask(img, hairs)
        edges._kept.clear()
        with mock.patch.object(edges, 'STRIP', 10_000), mock.patch.object(edges, 'WINDOWS', 10 ** 7):
            whole = edges.own_colors(img, hairs), edges.fine_mask(img, hairs)
        np.testing.assert_array_equal(parts[0], whole[0])
        np.testing.assert_allclose(parts[1], whole[1], atol=1e-5)
        large, mask = (cv2.resize(one, (1600, 1280)) for one in (img, disc()))
        tracemalloc.start()
        try:
            edges.own_colors(large, mask)
            most = tracemalloc.get_traced_memory()[1]
        finally:
            tracemalloc.stop()
        self.assertLess(most, 10 * large.nbytes)

    def test_a_finer_rim_that_is_not_found_is_told(self):
        hairs = furry()
        cut, _ = quietly(lambda: cg.cutout(mixed(hairs), mask=hairs))
        with mock.patch.object(edges, 'MOST_IN_DOUBT', 10):
            soft, said = quietly(lambda: cut.soft)
        self.assertIsNone(soft)
        self.assertIn('no finer rim', said)

    def test_a_picture_that_came_cut_out_keeps_its_colors(self):
        mask = disc()
        img = np.dstack([flat(RED)[..., :3], np.rint(mask * 255).astype(np.uint8)])
        img[mask == 0] = 0
        np.testing.assert_array_equal(cg.cutout(img, mask=mask), img)

    def test_laid_elsewhere_and_smaller_it_has_no_fringe(self):
        mask = disc()
        cut = cg.cutout(mixed(mask), mask=mask)
        for scale in (0.4, 1.7):
            laid = cg.lay(cut, flat((255, 255, 255), (300, 300)), at=(100, 90), scale=scale).astype(int)
            # From white to red and nothing beside that way.
            share = (255 - laid[..., 2]) / (255 - RED[2])
            np.testing.assert_allclose(laid[..., :3], 255 + (np.array(RED) - 255) * share[..., None], atol=5)
            ys, xs = np.nonzero(share > 0.5)
            wide = (cut.box[2] - cut.box[0]) * scale
            np.testing.assert_allclose((xs.min(), ys.min(), xs.max() + 1 - xs.min()), (100, 90, wide), atol=1.5)

    def test_a_place_beside_the_ground_is_told_by_the_numbers_that_were_given(self):
        for how in ({'circle': (900, 40)}, {'at': (900, 40)}):
            (name, _), = how.items()
            with self.assertRaisesRegex(cg.WrongCall, rf'{name}=\(900, 40\)') as told:
                cg.lay(cg.cutout(mixed(disc()), mask=disc()), flat(GREEN), **how)
            self.assertNotIn(' at=(' if name == 'circle' else 'circle=(', str(told.exception).split('\n')[0])

    def test_it_may_reach_over_the_ground_and_the_ground_may_be_clear(self):
        mask = disc()
        cut = cg.cutout(mixed(mask), mask=mask)
        clear = np.zeros((160, 200, 4), np.uint8)
        laid = cg.lay(cut, clear)
        np.testing.assert_array_equal(laid[..., 3], cut[..., 3])
        np.testing.assert_array_equal(laid[mask > 0.1], cut[mask > 0.1])
        part = cg.lay(cut, clear, at=(-30, 130))
        self.assertEqual(part.shape, clear.shape)
        self.assertTrue(part[159, 20, 3] and not part[:120].any())

    def test_the_same_pixels_are_worked_out_once_and_a_change_to_the_answer_does_no_harm(self):
        mask = disc()
        img = mixed(mask)
        with mock.patch.object(edges, '_thing_alone', wraps=edges._thing_alone) as work:
            first = cg.cutout(img, mask=mask)
            was = first.copy()
            first[:] = 0
            np.testing.assert_array_equal(cg.cutout(img.copy(), mask=mask.copy()), was)
            self.assertEqual(work.call_count, 1)
            img[80, 100, 0] ^= 1
            cg.cutout(img, mask=mask)
            self.assertEqual(work.call_count, 2)

    def test_a_wrong_call_is_told_with_help(self):
        mask = disc()
        img = mixed(mask)
        cut = cg.cutout(img, mask=mask)
        for given, named in (((mask, img), {}), ((cut.mask, img), {}), ((cut, img[:50]), {}), ((cut, img), {'at': (900, 0)}), ((cut, img), {'at': 5}), ((cut, img), {'scale': 0.5}), ((cut, img), {'at': (0, 0), 'scale': 0})):
            with self.assertRaisesRegex(cg.WrongCall, r'cg\.lay\(cut, ground, at=None, scale=1'):
                cg.lay(*given, **named)
        for named in ({'mask': mask[:9]}, {'mask': mask, 'words': 'the ball'}):
            with self.assertRaisesRegex(cg.WrongCall, r'the thing on clear ground, as large as img'):
                cg.cutout(img, **named)
        with self.assertRaises(cg.NothingFound):
            cg.cutout(img, mask=mask * 0)


if __name__ == '__main__':
    unittest.main()
