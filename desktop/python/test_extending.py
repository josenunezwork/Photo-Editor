"""Plain grounds extended without a seam, honest doubts on uneven edges, and the baseline of words. Run: desktop/python/test.sh"""
import contextlib
import io
import types
import unittest
from unittest import mock

import cv2
import numpy as np
from PIL import Image

import cg
import stages
from cg import layers, layout, lettering, link, selfcheck, shadows


def studio(high=360, wide=440, grain=2.5):
    """A drawn studio photo: smooth lighting gradient with fine grain and a centered red object."""
    ys, xs = np.mgrid[:high, :wide].astype(np.float32)
    base = np.stack([
        215 + 16 * (xs / wide - 0.5) - 10 * (ys / high - 0.5),
        210 + 12 * (xs / wide - 0.5) - 8 * (ys / high - 0.5),
        202 + 8 * (xs / wide - 0.5) - 6 * (ys / high - 0.5),
    ], axis=-1)
    noise = np.random.default_rng(11).normal(0, grain, (high, wide, 3)).astype(np.float32)
    img = np.empty((high, wide, 4), np.uint8)
    img[..., :3] = np.clip(np.rint(base + noise), 0, 255)
    img[..., 3] = 255
    box = (wide // 3, high // 3, wide * 2 // 3, high * 2 // 3)
    img[box[1]:box[3], box[0]:box[2], :3] = (170, 52, 46)
    return img, box


def grain_strength(img):
    light = img[..., :3].astype(np.float32).mean(2)
    return float(np.abs(light - cv2.GaussianBlur(light, (0, 0), 2)).mean())


def quiet(work):
    buf = io.StringIO()
    with contextlib.redirect_stdout(buf):
        return work(), buf.getvalue()


class Extending(unittest.TestCase):
    def test_sides_extend_plain_ground_seamlessly_with_photo_bytes_untouched(self):
        img, _ = studio()
        high, wide = img.shape[:2]

        out = cg.extend(img, bottom=120)
        self.assertEqual(out.shape, (high + 120, wide, 4))
        self.assertTrue(out.ok)
        self.assertEqual(out.why, '')
        self.assertEqual(out.box, (0, 0, wide, high))
        np.testing.assert_array_equal(out[:high, :wide], img)
        # Smooth across the seam and preserves ground grain in the extension.
        seam_jump = np.abs(out[high - 1, :, :3].astype(float) - out[high, :, :3].astype(float)).mean()
        self.assertLess(seam_jump, 5.0)
        own_grain = grain_strength(img[-80:, :])
        ext_grain = grain_strength(out[high + 10:, :])
        self.assertGreater(ext_grain, 0.4 * own_grain)
        self.assertLess(ext_grain, 2.0 * own_grain)

        all_sides = cg.extend(img, left=70, top=50, right=80, bottom=90)
        self.assertEqual(all_sides.shape, (high + 140, wide + 150, 4))
        self.assertTrue(all_sides.ok)
        self.assertEqual(all_sides.box, (70, 50, 70 + wide, 50 + high))
        np.testing.assert_array_equal(all_sides[50:50 + high, 70:70 + wide], img)

    def test_size_with_thing_and_at_centers_thing_and_crops_before_enlarge(self):
        img, box = studio(360, 440)
        high, wide = img.shape[:2]
        mask = np.zeros((high, wide), np.float32)
        mask[box[1]:box[3], box[0]:box[2]] = 1.0
        cut = img.copy()
        cut[..., 3] = np.where(mask > 0, 255, 0).astype(np.uint8)

        # Whole photo fitted without thing.
        whole = cg.extend(img, size=(440, 600))
        self.assertEqual(whole.shape, (600, 440, 4))
        self.assertTrue(whole.ok)
        self.assertEqual(whole.box, (0, 120, 440, 480))
        np.testing.assert_array_equal(whole[120:480, :440], img)

        # Same size as input: untouched copy.
        same = cg.extend(img, size=(wide, high))
        np.testing.assert_array_equal(same, img)
        self.assertEqual(same.box, (0, 0, wide, high))
        self.assertTrue(same.ok)

        # Thing as box, mask, or cut-out, inside custom at=(x0, y0, x1, y1).
        spot = (40, 60, 200, 300)
        for given in (box, mask, cut):
            fitted = cg.extend(img, size=(280, 420), thing=given, at=spot)
            self.assertEqual(fitted.shape, (420, 280, 4))
            self.assertTrue(fitted.ok)
            bx0, by0, bx1, by1 = fitted.box
            self.assertGreaterEqual(bx0, spot[0] - 1)
            self.assertGreaterEqual(by0, spot[1] - 1)
            self.assertLessEqual(bx1, spot[2] + 1)
            self.assertLessEqual(by1, spot[3] + 1)
            self.assertAlmostEqual((bx0 + bx1) / 2, (spot[0] + spot[2]) / 2, delta=2)
            self.assertAlmostEqual((by0 + by1) / 2, (spot[1] + spot[3]) / 2, delta=2)

        # Large enlargement of a tiny thing crops off-page pixels before calling enlarged.
        tiny = (200, 160, 240, 200)
        asked_sizes = []

        def fake_asked(name, args, pics):
            self.assertEqual(name, 'enlarged')
            asked_sizes.append(tuple(args['size']))
            w, h = args['size']
            return {}, (np.ascontiguousarray(cv2.resize(pics[0], (w, h))).tobytes(),)

        with mock.patch.object(layout, 'asked', fake_asked):
            enlarged = cg.extend(img, size=(400, 400), thing=tiny)
        self.assertEqual(enlarged.shape, (400, 400, 4))
        self.assertTrue(enlarged.ok)
        self.assertEqual(len(asked_sizes), 1)
        # Without pre-crop, full photo scaled by 8x would be 3520x2880; pre-cropped stays near 400x400.
        self.assertLess(max(asked_sizes[0]), 600)
        # 10% air around tiny square thing -> (40, 40, 360, 360).
        self.assertEqual(enlarged.box, (40, 40, 360, 360))

    def test_uneven_ground_sets_ok_false_and_only_checks_extended_sides(self):
        img, _ = studio(360, 440)
        # Put bold vertical stripes along the top edge only; bottom edge remains plain.
        img[:40, :, :3] = np.where((np.arange(440) // 10 % 2 == 0)[None, :, None], 30, 235)

        plain_bottom = cg.extend(img, bottom=80)
        self.assertTrue(plain_bottom.ok)
        self.assertEqual(plain_bottom.why, '')

        before_heard = len(selfcheck.heard)
        desk = types.SimpleNamespace(steps=[], cell=2)
        with mock.patch.object(link, 'desk', desk):
            bad_top, said = quiet(lambda: cg.extend(img, top=80))
            ended = selfcheck.end([bad_top], cg.open)
            other_side = bad_top.copy()
            other_side[-40:, :, :3] = 0
            still_on = selfcheck.end([other_side], cg.open)
            covered = bad_top.copy()
            covered[:80, :, :3] = 255
            covered_end = selfcheck.end([covered], cg.open)
        self.assertFalse(bad_top.ok)
        self.assertIn('top', bad_top.why)
        self.assertIn('not plain near', bad_top.why)
        self.assertIn('cg.shadow(cut, ground=ground, at=(x, y))', bad_top.why)
        self.assertNotIn('at=place', bad_top.why)
        self.assertIn('not plain near', said)
        self.assertTrue(any(tool == 'extend' for tool, _ in selfcheck.heard[before_heard:]))
        # Confirmed finding with the extended strip box when kept, still on if edited elsewhere, not on if covered.
        self.assertEqual(ended[0]['went'], 'on')
        self.assertTrue(ended[0]['certain'])
        self.assertEqual(ended[0]['at'], [0, 0, 440, 80])
        self.assertEqual(still_on[0]['went'], 'on')
        self.assertNotEqual(covered_end[0]['went'], 'on')

        # The advised cg.shadow(..., at=(x, y)) call passes input validation cleanly.
        cut = np.zeros((100, 100, 4), np.uint8)
        cut[25:75, 25:75] = (180, 60, 50, 255)
        with mock.patch.object(shadows, 'asked', return_value=({'why': '', 'toRight': 0, 'told': None, 'above': 0, 'foot': [25, 75], 'left': 20, 'top': 70, 'width': 60, 'height': 10}, [bytes(600)])):
            shadowed, _ = quiet(lambda: cg.shadow(cut, ground='#ffffff', at=(20, 20)))
            self.assertEqual(shadowed.shape, (100, 100, 4))

        # Sharp step (like a table edge) at the right side.
        step_img, _ = studio(360, 440)
        step_img[180:, -40:, :3] = 60
        bad_right, _ = quiet(lambda: cg.extend(step_img, right=80))
        self.assertFalse(bad_right.ok)
        self.assertIn('right side', bad_right.why)

        # Narrow uneven top strip next to a wide plain left strip tracks only the uneven top strip.
        mixed, _ = studio(360, 440)
        mixed[:40, 120:320, :3] = np.where((np.arange(200) // 10 % 2 == 0)[None, :, None], 30, 235)
        mixed_desk = types.SimpleNamespace(steps=[], cell=3)
        with mock.patch.object(link, 'desk', mixed_desk):
            mixed_out, _ = quiet(lambda: cg.extend(mixed, top=10, left=400))
            fixed_top = mixed_out.copy()
            fixed_top[:10, :, :3] = 255
            kept_top_covered_left = mixed_out.copy()
            kept_top_covered_left[10:, :400, :3] = 255
            self.assertEqual(len(mixed_desk.steps), 1)
            self.assertEqual(selfcheck.end([fixed_top], cg.open)[0]['went'], 'unknown')
            self.assertEqual(selfcheck.end([kept_top_covered_left], cg.open)[0]['went'], 'on')

    def test_boundary_sizes_keep_box_inside_page_and_cap_enlarged_requests(self):
        # Tiny/edge sizes where independent rounding previously produced an empty shown slice.
        plain = np.full((300, 300, 4), (200, 200, 200, 255), np.uint8)
        tiny_out = cg.extend(plain, size=(1, 1), thing=(8, 274, 226, 294))
        self.assertEqual(tiny_out.shape, (1, 1, 4))
        self.assertEqual(tiny_out.box, (0, 0, 1, 1))

        strip_in = np.full((5, 17, 4), (200, 200, 200, 255), np.uint8)
        strip_out = cg.extend(strip_in, size=(250, 1), thing=(3, 3, 5, 5), at=(28, 0, 54, 1))
        self.assertEqual(strip_out.shape, (1, 250, 4))
        self.assertGreaterEqual(strip_out.box[0], 28)
        self.assertLessEqual(strip_out.box[2], 54)
        self.assertEqual((strip_out.box[1], strip_out.box[3]), (0, 1))

        # Ordinary size where independent rounding previously pushed out.box[2] to 102 > width 101.
        rect = np.full((200, 300, 4), (210, 205, 200, 255), np.uint8)
        fitted = cg.extend(rect, size=(101, 100), thing=(1, 0, 203, 200), at=(0, 0, 101, 100))
        self.assertEqual(fitted.shape, (100, 101, 4))
        self.assertEqual(fitted.box, (0, 0, 101, 100))

        # Near-limit enlargement keeps every enlarged tool call within the 12,000 px cap and >= 2x2 source.
        small = np.full((100, 100, 4), (200, 200, 200, 255), np.uint8)
        asked_sizes = []

        def capped_asked(tool, args, pics):
            self.assertEqual(tool, 'enlarged')
            w, h = args['size']
            self.assertGreaterEqual(pics[0].shape[1], 2)
            self.assertGreaterEqual(pics[0].shape[0], 2)
            self.assertLessEqual(max(w, h), 12_000)
            self.assertGreaterEqual(w, pics[0].shape[1])
            self.assertGreaterEqual(h, pics[0].shape[0])
            asked_sizes.append((w, h))
            return {}, (np.ascontiguousarray(cv2.resize(pics[0], (w, h))).tobytes(),)

        with mock.patch.object(layout, 'asked', capped_asked):
            wide_out = cg.extend(small, size=(11_900, 480), thing=(40, 49, 60, 50), at=(1190, 0, 10_710, 480))
            tight_out = cg.extend(small, size=(11_900, 480), thing=(40, 49, 60, 50), at=(1190, 0, 10_790, 480))
            huge_out = cg.extend(small, size=(20_000, 500), thing=(45, 49, 55, 50), at=(0, 0, 20_000, 500))
            one_row = cg.extend(np.full((1, 100, 4), (200, 200, 200, 255), np.uint8), size=(200, 200))
            one_col = cg.extend(np.full((100, 1, 4), (200, 200, 200, 255), np.uint8), size=(200, 200))
        self.assertEqual(wide_out.shape, (480, 11_900, 4))
        self.assertEqual(tight_out.shape, (480, 11_900, 4))
        self.assertEqual(huge_out.shape, (500, 20_000, 4))
        self.assertEqual(one_row.shape, (200, 200, 4))
        self.assertEqual(one_col.shape, (200, 200, 4))
        self.assertEqual(len(asked_sizes), 3)
        self.assertTrue(all(max(w, h) <= 12_000 for w, h in asked_sizes))
        self.assertGreaterEqual(wide_out.box[0], 1190)
        self.assertLessEqual(wide_out.box[2], 10_710)

    def test_wrong_calls_and_clear_pixels_raise_wrong_call_with_help(self):
        img, _ = studio(120, 140)
        clear = img.copy()
        clear[0, 0, 3] = 200
        with self.assertRaisesRegex(cg.WrongCall, 'clear parts'):
            cg.extend(clear, bottom=20)
        with self.assertRaisesRegex(cg.WrongCall, 'either size'):
            cg.extend(img)
        with self.assertRaisesRegex(cg.WrongCall, 'either size'):
            cg.extend(img, size=(200, 200), bottom=20)
        with self.assertRaisesRegex(cg.WrongCall, 'thing and at go with size'):
            cg.extend(img, bottom=20, thing=(10, 10, 50, 50))
        with self.assertRaisesRegex(cg.WrongCall, 'reaches over the page'):
            cg.extend(img, size=(200, 200), at=(0, 0, 250, 200))
        with self.assertRaisesRegex(cg.WrongCall, 'must be a place'):
            cg.extend(img, size=(200, 200), at=(50, 60))
        with self.assertRaisesRegex(cg.WrongCall, 'must be a place'):
            cg.extend(img, size=(200, 200), at=img)
        with self.assertRaisesRegex(cg.WrongCall, 'must be a place'):
            cg.extend(img, size=(200, 200), at=Image.fromarray(img))
        with self.assertRaisesRegex(cg.WrongCall, 'must be a place'):
            cg.extend(img, size=(200, 200), at=(True, False, 50, 60))
        with self.assertRaisesRegex(cg.WrongCall, 'must be a place'):
            cg.extend(img, size=(200, 200), at=(float('nan'), 0, 50, 60))
        with self.assertRaises(cg.WrongCall):
            cg.extend(img, size=(200, 200), thing=(True, False, 50, 60))
        with self.assertRaisesRegex(cg.WrongCall, 'thing is empty'):
            cg.extend(img, size=(200, 200), thing=np.zeros((120, 140), np.float32))
        with self.assertRaisesRegex(cg.WrongCall, 'over 30000 pixels'):
            cg.extend(img, bottom=30_000)


class WordsBaseline(unittest.TestCase):
    @staticmethod
    def _glyph(word, size):
        """Synthetic ink bitmap matching worker.ts: baseline sits at y = size * 1.25 before cropping."""
        base_y = round(size * 1.25)
        asc = round(size * (0.72 if any(c.isupper() for c in word) else 0.52))
        desc = round(size * (0.24 if any(c in 'gypqj' for c in word) else 0.0))
        top = base_y - asc
        high = asc + desc
        wide = max(4, round(size * 0.6 * len(word)))
        img = np.zeros((high, wide, 4), np.uint8)
        img[:asc, :, 3] = 255
        if desc:
            img[asc:, :wide // 2, 3] = 255
        return img, top

    def test_baseline_aligns_caps_descenders_sizes_and_plates_and_preserves_ndarray_base_for_stages(self):
        def fake_text(tool, args, _pics):
            self.assertEqual(tool, 'text')
            img, top = self._glyph(args['text'], args['size'])
            return {**args, 'width': img.shape[1], 'height': img.shape[0], 'left': round(args['size']), 'top': top}, (img.tobytes(),)

        def fake_plate(tool, args, _pics):
            self.assertEqual(tool, 'plate')
            img, top = self._glyph(args['text'], args['size'])
            return {'why': None, 'size': args['size'], 'lines': [{'text': args['text'], 'left': round(args['size']), 'top': top, 'width': img.shape[1], 'height': img.shape[0]}]}, (img.tobytes(),)

        with mock.patch.object(layers, 'asked', fake_text), mock.patch.object(lettering, 'asked', fake_plate):
            caps = cg.text('HHH', 60)
            desc = cg.text('gyp', 60)
            small = cg.text('abc', 24)
            plated = cg.plate('gyp', 60, '#223344')

        # Baseline y=200: placing each at y = 200 - w.baseline puts the foot of x-height/caps at 200.
        self.assertEqual(caps.baseline, round(60 * 0.72))
        self.assertEqual(desc.baseline, round(60 * 0.52))
        self.assertLess(desc.baseline, desc.shape[0])
        self.assertEqual(small.baseline, round(24 * 0.52))
        # Plate's .baseline includes its top padding offset so letters inside align on the same baseline.
        inner_y = next(y for _, own, (_, y) in plated.parts if isinstance(own, layers.Words))
        self.assertEqual(plated.baseline, inner_y + desc.baseline)

        # Copying or slicing drops .baseline to None without shadowing np.ndarray.base.
        self.assertIsNone(caps.copy().baseline)
        self.assertIsNone(caps[1:].baseline)
        arc = np.zeros((40, 40, 4), np.uint8).view(layers.Words)
        self.assertIsNone(arc.baseline)
        self.assertIs(caps[..., 3].base, caps)
        self.assertIs(caps[1:].base, caps)

        # Staged-program checkpointing keeps strided and contiguous views of Words and plates aliased.
        room = types.SimpleNamespace(title=caps, alpha=caps[..., 3], sub=caps[1:], plated=plated, rgb=plated[..., :3])
        marks = stages.Marks(room)
        marks.take(1)
        self.assertIsNotNone(marks.at[1])
        room.title[:] = 0
        self.assertTrue(marks.go_back(1))
        self.assertTrue(np.shares_memory(room.title, room.alpha))
        self.assertTrue(np.shares_memory(room.title, room.sub))
        self.assertTrue(np.shares_memory(room.plated, room.rgb))
        self.assertEqual(room.title.baseline, round(60 * 0.72))
        self.assertEqual(room.plated.baseline, inner_y + desc.baseline)


if __name__ == '__main__':
    unittest.main()
