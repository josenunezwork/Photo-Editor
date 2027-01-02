"""cg.parts on drawn pictures with stand-in finder, clearer and doc saver. Run: desktop/python/test.sh test_parts.py"""
import contextlib
import importlib
import io
import os
import tempfile
import unittest
from unittest import mock

import cv2
import numpy as np

import cg
from cg import link

parts_mod = importlib.import_module('cg.parts')

H, W = 180, 240
RED = np.array([210, 45, 35], np.float32)
BLUE = np.array([45, 85, 200], np.float32)
GREEN = np.array([55, 165, 75], np.float32)
YELLOW = np.array([235, 210, 40], np.float32)


def _soft_disc(cx, cy, radius, blur=1.2):
    m = np.zeros((H, W), np.float32)
    cv2.circle(m, (cx, cy), radius, 1.0, -1)
    return cv2.GaussianBlur(m, (0, 0), blur) if blur else m


def _soft_rect(x0, y0, x1, y1, blur=1.2):
    m = np.zeros((H, W), np.float32)
    m[y0:y1, x0:x1] = 1.0
    return cv2.GaussianBlur(m, (0, 0), blur) if blur else m


def _compose_scene(layers):
    """Compose (rgb_array_or_color, alpha_mask) layers from BACK to FRONT into an RGBA uint8 photo."""
    out = np.zeros((H, W, 3), np.float32)
    for color, alpha in layers:
        rgb = np.broadcast_to(np.asarray(color, np.float32), (H, W, 3))
        a = alpha[..., None]
        out = rgb * a + out * (1.0 - a)
    return np.dstack([np.clip(np.rint(out), 0, 255).astype(np.uint8), np.full((H, W), 255, np.uint8)])


def _box_of(mask):
    x, y, wide, high = cv2.boundingRect((mask >= 0.5).astype(np.uint8))
    return [x, y, x + wide, y + high]


class FakeDesk:
    """Stand-in app for find, cutout, edge, clear, text and doc."""

    def __init__(self, known, clear_ground=None, no_finder=False):
        self.known = known
        self.clear_ground = clear_ground
        self.no_finder = no_finder
        self.clear_calls = 0
        self.steps, self.cell, self.views, self.said = [], 1, 0, {}

    def call(self, tool, args, given):
        if tool == 'edge':
            return {'ok': True, 'value': {'by': 'mask', 'why': '', 'isPassing': False}}, []
        if tool == 'find':
            words = args['words']
            if self.no_finder:
                return {'ok': True, 'value': {'noFinder': 'This Mac has no finder by words.'}}, []
            raw_items = self.known.get(words, [])
            items = raw_items(given[0]) if callable(raw_items) else raw_items
            things, masks = [], []
            for entry in items:
                mask, sure, why = entry if isinstance(entry, tuple) else (entry, True, '')
                things.append({'box': _box_of(mask), 'color': 'red', 'sure': sure, 'why': why, 'partOf': None})
                masks.append(np.rint(np.clip(mask, 0, 1) * 255).astype(np.uint8).tobytes())
            return {'ok': True, 'value': {'things': things}}, masks
        if tool == 'cutout':
            box = tuple(args['box']) if args.get('box') is not None else None
            entry = self.known.get(box)
            if entry is None:
                return {'ok': True, 'value': {'box': None, 'sure': False, 'why': 'Nothing stands out there.'}}, []
            mask = entry[0] if isinstance(entry, tuple) else entry
            return {'ok': True, 'value': {'box': _box_of(mask), 'sure': True, 'why': ''}}, [np.rint(np.clip(mask, 0, 1) * 255).astype(np.uint8).tobytes()]
        if tool == 'clear':
            self.clear_calls += 1
            photo, cover = given
            ch, cw = photo.shape[:2]
            mask = np.ascontiguousarray(cover).reshape(ch, -1)[:, :cw] / 255.0
            ground = self.clear_ground if self.clear_ground is not None else np.full_like(photo, (*GREEN.astype(np.uint8), 255))
            if args['way'] == 'around':
                return {'ok': True, 'value': {'isFilled': False, 'isEven': False, 'against': None, 'larger': 'none'}}, []
            out = np.where((mask > 0.15)[..., None], ground[:ch, :cw], photo)
            return {'ok': True, 'value': {'isFilled': True, 'isEven': False, 'against': None, 'larger': 'none'}}, [np.ascontiguousarray(out).tobytes()]
        if tool == 'doc':
            return {'ok': True, 'value': {'notes': []}}, [b'8BPSFAKE']
        if tool == 'enlarged':
            w, h = args['size']
            return {'ok': True, 'value': {}}, [np.ascontiguousarray(cv2.resize(given[0], (w, h))).tobytes()]
        if tool == 'fit':
            block = np.full((24, 80, 4), (20, 20, 20, 255), np.uint8).tobytes()
            return {'ok': True, 'value': {'set': [{'width': 80, 'height': 24, 'text': t, 'size': 20, 'top': 0} for t in args['texts']]}}, [block for _ in args['texts']]
        raise AssertionError(f'Unexpected tool {tool}')


def _quiet(work):
    buf = io.StringIO()
    with contextlib.redirect_stdout(buf):
        return work(), buf.getvalue()


class PartsTest(unittest.TestCase):
    def test_overlapping_soft_parts_reconstruct_photo_with_clean_rims_and_no_seams(self):
        bg = np.full((H, W, 3), GREEN, np.float32)
        bg[:, ::10] = np.clip(GREEN - 15, 0, 255)
        square = _soft_rect(70, 45, 175, 140, blur=1.2)
        disc = _soft_disc(105, 92, 34, blur=1.2)
        img = _compose_scene([(bg, np.ones((H, W), np.float32)), (BLUE, square), (RED, disc)])
        desk = FakeDesk({'red disc': [disc], 'blue square': [square]}, clear_ground=np.dstack([bg.astype(np.uint8), np.full((H, W), 255, np.uint8)]))
        with mock.patch.object(link, 'desk', desk):
            res, _ = _quiet(lambda: cg.parts(img, ['red disc', 'blue square', 'the rest'], fill='none'))
        self.assertEqual([one.name for one in res], ['red disc', 'blue square', 'the rest'])
        self.assertTrue(res.ok, res.why)
        # Reconstruct back to front and verify bit-exact hard pixels and <=2 soft edges with zero seams.
        comp = parts_mod._composite(res, (H, W))
        self.assertEqual(int(comp[..., 3].min()), 255)
        any_soft = np.zeros((H, W), bool)
        for one in res:
            a = one.img[..., 3]
            any_soft |= (a > 0) & (a < 255)
        diff = np.abs(comp[..., :3].astype(np.int16) - img[..., :3].astype(np.int16)).max(axis=-1)
        self.assertEqual(int(diff[~any_soft].max()), 0)
        self.assertLessEqual(int(diff[any_soft].max()), 2)
        # Front coverage is taken from behind when unfilled.
        front_core = res[0].img[..., 3] == 255
        self.assertEqual(int(res[1].img[front_core, 3].max()), 0)
        self.assertEqual(int(res[2].img[front_core, 3].max()), 0)
        # Soft rim of red disc is cleaned of green/blue background color.
        rim = (res[0].img[..., 3] > 30) & (res[0].img[..., 3] < 225)
        self.assertGreater(float(res[0].img[rim, 0].mean()), 160)
        self.assertLess(float(res[0].img[rim, 1].mean()), 80)

    def test_reconstruction_guard_flags_hard_or_soft_drift_and_uncovered_pixels(self):
        disc = _soft_disc(120, 90, 30, blur=1.2)
        img = _compose_scene([(GREEN, np.ones((H, W), np.float32)), (RED, disc)])
        desk = FakeDesk({'red disc': [disc]})
        with mock.patch.object(link, 'desk', desk):
            res, _ = _quiet(lambda: cg.parts(img, ['red disc', 'the rest'], fill='none'))
        self.assertTrue(res.ok)
        # Tamper a hard pixel by 1 -> guard must fail.
        res[0].img[90, 120, 0] ^= 1
        ok, reasons = parts_mod._measure_reconstruction(img, res)
        self.assertFalse(ok)
        self.assertTrue(any('hard pixels' in r for r in reasons))
        res[0].img[90, 120, 0] ^= 1
        # Tamper a soft edge pixel by 10 -> guard must fail.
        ys, xs = np.nonzero((res[0].img[..., 3] > 100) & (res[0].img[..., 3] < 160))
        res[0].img[ys[0], xs[0], 0] = (int(res[0].img[ys[0], xs[0], 0]) + 40) % 256
        ok, reasons = parts_mod._measure_reconstruction(img, res)
        self.assertFalse(ok)
        self.assertTrue(any('soft edges' in r for r in reasons))
        # Without "the rest", uncovered area is flagged.
        with mock.patch.object(link, 'desk', desk):
            partial, _ = _quiet(lambda: cg.parts(img, ['red disc']))
        self.assertFalse(partial.ok)
        self.assertIn('not covered', partial.why)

    def test_missing_things_box_pairs_each_and_no_finder(self):
        s1, s2 = _soft_disc(60, 90, 16, blur=0.8), _soft_disc(170, 90, 16, blur=0.8)
        img = _compose_scene([(GREEN, np.ones((H, W), np.float32)), (RED, s1), (BLUE, s2)])
        box1 = tuple(_box_of(s1))
        desk = FakeDesk({'stones': [s1, s2], box1: s1})
        with mock.patch.object(link, 'desk', desk):
            together, _ = _quiet(lambda: cg.parts(img, ['stones', 'ghost', 'the rest'], each=False, fill='none'))
            split, _ = _quiet(lambda: cg.parts(img, ['stones', 'the rest'], each=True, fill='none'))
            by_box, _ = _quiet(lambda: cg.parts(img, [('left stone', box1), 'the rest'], fill='none'))
        self.assertEqual([one.name for one in together], ['stones', 'the rest'])
        self.assertEqual([one.name for one in together.left], ['ghost'])
        self.assertFalse(together.ok)
        self.assertIn('ghost', together.why)
        self.assertEqual([one.name for one in split], ['stones 1', 'stones 2', 'the rest'])
        self.assertTrue(split.ok)
        self.assertEqual([one.name for one in by_box], ['left stone', 'the rest'])
        self.assertTrue(by_box.ok)
        with mock.patch.object(link, 'desk', FakeDesk({}, no_finder=True)):
            with self.assertRaises(cg.NoFinder):
                cg.parts(img, ['stones'])

    def test_small_hole_fills_large_hole_stays_clear_and_anyway_fills_it(self):
        # Textured ground (not one flat color) so a large hidden hole cannot be honestly invented.
        yy, xx = np.mgrid[:H, :W].astype(np.float32)
        tex = np.dstack([
            np.clip(80 + 0.4 * xx + 35 * np.sin(yy / 7.0), 0, 255),
            np.clip(140 + 0.2 * yy + 35 * np.cos(xx / 9.0), 0, 255),
            np.clip(90 + 30 * np.sin((xx + yy) / 11.0), 0, 255),
        ]).astype(np.float32)
        bg_rgba = np.dstack([tex.astype(np.uint8), np.full((H, W), 255, np.uint8)])
        small = _soft_disc(120, 90, 12, blur=0.0)
        large = _soft_disc(120, 90, 58, blur=0.0)
        img_small = _compose_scene([(tex, np.ones((H, W), np.float32)), (RED, small)])
        img_large = _compose_scene([(tex, np.ones((H, W), np.float32)), (RED, large)])

        desk_s = FakeDesk({'dot': [small]}, clear_ground=bg_rgba)
        with mock.patch.object(link, 'desk', desk_s):
            res_s, _ = _quiet(lambda: cg.parts(img_small, ['dot', 'the rest']))
        self.assertTrue(res_s.ok, res_s.why)
        self.assertGreater(desk_s.clear_calls, 0)
        self.assertTrue((res_s[1].guessed[small >= 0.5] > 0.5).all())
        self.assertEqual(int(res_s[1].img[90, 120, 3]), 255)

        desk_l = FakeDesk({'big': [large]}, clear_ground=bg_rgba)
        with mock.patch.object(link, 'desk', desk_l):
            res_l, _ = _quiet(lambda: cg.parts(img_large, ['big', 'the rest']))
        self.assertEqual(desk_l.clear_calls, 0)
        self.assertEqual(float(res_l[1].guessed.max()), 0.0)
        self.assertEqual(int(res_l[1].img[90, 120, 3]), 0)
        self.assertIn('hidden, not filled', res_l[1].why)
        self.assertFalse(res_l[1].ok)

        desk_a = FakeDesk({'big': [large]}, clear_ground=bg_rgba)
        with mock.patch.object(link, 'desk', desk_a):
            res_a, _ = _quiet(lambda: cg.parts(img_large, ['big', 'the rest'], fill='anyway'))
        self.assertGreater(desk_a.clear_calls, 0)
        self.assertTrue((res_a[1].guessed[large >= 0.5] > 0.5).all())
        self.assertEqual(int(res_a[1].img[90, 120, 3]), 255)

    def test_flat_badge_with_word_fills_whole_including_soft_letter_rims(self):
        # Drawn poster: flat navy badge on warm ground, with anti-aliased white word "SALE" on the badge.
        navy = np.array([30, 52, 128], np.float32)
        cream = np.array([236, 229, 216], np.float32)
        white = np.array([248, 248, 244], np.float32)
        badge = _soft_rect(40, 50, 200, 130, blur=0.8)
        words_u8 = np.zeros((H, W), np.uint8)
        cv2.putText(words_u8, 'SALE', (54, 106), cv2.FONT_HERSHEY_DUPLEX, 1.55, 255, 4, cv2.LINE_AA)
        words = words_u8.astype(np.float32) / 255.0
        img = _compose_scene([(cream, np.ones((H, W), np.float32)), (navy, badge), (white, words)])
        # Finder returns the visible badge with the word area missing (as a real finder does on a poster).
        badge_found = np.where(words >= 0.5, 0.0, badge)
        desk = FakeDesk({'words': [words], 'badge': [badge_found]})
        with mock.patch.object(link, 'desk', desk):
            res, _ = _quiet(lambda: cg.parts(img, ['words', 'badge', 'the rest']))
        badge_layer = res[1]
        self.assertTrue(badge_layer.ok, badge_layer.why)
        # Large 32% badge hole in "the rest" still obeys large-hole limits instead of silently filling.
        self.assertFalse(res[2].ok)
        self.assertIn('hidden, not filled', res[2].why)
        # Inside the badge (away from its outer soft edge), NO holes and NO letter outlines remain.
        inner = np.zeros((H, W), bool)
        inner[56:124, 46:194] = True
        self.assertEqual(int(badge_layer.img[inner, 3].min()), 255)
        max_outline = int(np.abs(badge_layer.img[inner, :3].astype(np.int16) - navy.astype(np.int16)).max())
        self.assertLessEqual(max_outline, 2)
        # Both hard letter cores and anti-aliased letter rims are marked as guessed on the badge.
        soft_rim = (words > 0.05) & (words < 0.95) & inner
        self.assertTrue(soft_rim.any())
        self.assertTrue((badge_layer.guessed[words >= 0.5] > 0.5).all())
        self.assertTrue((badge_layer.guessed[soft_rim] > 0.5).all())
        # With all parts on, the poster reconstructs cleanly.
        comp = parts_mod._composite(res, (H, W))
        self.assertLessEqual(int(np.abs(comp[..., :3].astype(np.int16) - img[..., :3].astype(np.int16)).max()), 2)

    def test_flat_badge_jpeg_tight_mask_small_dot_and_multi_owner(self):
        navy = np.array([30, 52, 128], np.float32)
        cream = np.array([236, 229, 216], np.float32)
        white = np.array([248, 248, 244], np.float32)
        badge = _soft_rect(40, 50, 200, 130, blur=0.8)
        inner = np.zeros((H, W), bool)
        inner[56:124, 46:194] = True

        # 1. JPEG Q=90 poster: flat badge stays clean (no letter outline); any small rim drift is allowed and reported.
        words_u8 = np.zeros((H, W), np.uint8)
        cv2.putText(words_u8, 'SALE', (54, 106), cv2.FONT_HERSHEY_DUPLEX, 1.55, 255, 4, cv2.LINE_AA)
        words = words_u8.astype(np.float32) / 255.0
        raw_img = _compose_scene([(cream, np.ones((H, W), np.float32)), (navy, badge), (white, words)])
        _, enc = cv2.imencode('.jpg', cv2.cvtColor(raw_img[..., :3], cv2.COLOR_RGB2BGR), [cv2.IMWRITE_JPEG_QUALITY, 90])
        jpg_img = np.dstack([cv2.cvtColor(cv2.imdecode(enc, cv2.IMREAD_COLOR), cv2.COLOR_BGR2RGB), np.full((H, W), 255, np.uint8)])
        with mock.patch.object(link, 'desk', FakeDesk({'words': [words], 'badge': [np.where(words >= 0.5, 0.0, badge)]})):
            res_jpg, _ = _quiet(lambda: cg.parts(jpg_img, ['words', 'badge', 'the rest']))
        self.assertTrue(res_jpg[1].ok, res_jpg[1].why)
        self.assertEqual(int((res_jpg[1].img[inner, 3] < 255).sum()), 0)
        jpg_diff = np.abs(res_jpg[1].img[inner, :3].astype(np.int16) - navy.astype(np.int16)).max(axis=-1)
        self.assertEqual(int((jpg_diff > 15).sum()), 0)
        self.assertIn('differs from the photo', res_jpg.why)
        self.assertNotIn('soft edges differ', res_jpg.why)

        # 2. Tight binary word mask (missing <0.5 AA halo): badge stays clean and front words absorb the fringe.
        words_hard = (words >= 0.5).astype(np.float32)
        with mock.patch.object(link, 'desk', FakeDesk({'words': [words_hard], 'badge': [np.where(words_hard >= 0.5, 0.0, badge)]})):
            res_tight, _ = _quiet(lambda: cg.parts(raw_img, ['words', 'badge', 'the rest']))
        self.assertTrue(res_tight[1].ok, res_tight[1].why)
        tight_diff = np.abs(res_tight[1].img[inner, :3].astype(np.int16) - navy.astype(np.int16)).max(axis=-1)
        self.assertEqual(int((tight_diff > 15).sum()), 0)

        # 3. Small punctuation dot (<16 px) in "hi.": zero transparent holes left inside the badge.
        dot_u8 = np.zeros((H, W), np.uint8)
        cv2.putText(dot_u8, 'hi.', (75, 102), cv2.FONT_HERSHEY_SIMPLEX, 0.7, 255, 1, cv2.LINE_AA)
        dot_words = dot_u8.astype(np.float32) / 255.0
        img_dot = _compose_scene([(cream, np.ones((H, W), np.float32)), (navy, badge), (white, dot_words)])
        with mock.patch.object(link, 'desk', FakeDesk({'words': [dot_words], 'badge': [np.where(dot_words >= 0.5, 0.0, badge)]})):
            res_dot, _ = _quiet(lambda: cg.parts(img_dot, ['words', 'badge', 'the rest']))
        self.assertEqual(int((res_dot[1].img[inner, 3] < 255).sum()), 0)
        self.assertEqual(int(np.abs(res_dot[1].img[inner, :3].astype(np.int16) - navy.astype(np.int16)).max()), 0)

        # 4. Overlapping front layers ("GO" over red disc over navy badge): both flat parts fill cleanly and reconstruct.
        disc = _soft_disc(100, 90, 18, blur=1.2)
        go_u8 = np.zeros((H, W), np.uint8)
        cv2.putText(go_u8, 'GO', (80, 102), cv2.FONT_HERSHEY_DUPLEX, 1.4, 255, 4, cv2.LINE_AA)
        go = go_u8.astype(np.float32) / 255.0
        img_multi = _compose_scene([(cream, np.ones((H, W), np.float32)), (navy, badge), (RED, disc), (white, go)])
        desk_m = FakeDesk({'words': [go], 'dot': [disc], 'badge': [np.where((go >= 0.5) | (disc >= 0.5), 0.0, badge)]})
        with mock.patch.object(link, 'desk', desk_m):
            res_m, _ = _quiet(lambda: cg.parts(img_multi, ['words', 'dot', 'badge', 'the rest']))
        self.assertTrue(res_m[1].ok, res_m[1].why)
        self.assertTrue(res_m[2].ok, res_m[2].why)
        self.assertNotIn('soft edges differ', res_m.why)

    def test_shaded_wall_is_not_flat_and_large_hole_on_flat_wall_stays_clear(self):
        yy, xx = np.mgrid[:H, :W].astype(np.float32)
        wall = np.dstack([np.clip(200 + 0.07 * xx, 0, 255), np.clip(198 + 0.07 * xx, 0, 255), np.clip(190 + 0.07 * xx, 0, 255)])
        big = _soft_rect(30, 15, 210, 165, blur=0.0)
        img_shaded = _compose_scene([(wall, np.ones((H, W), np.float32)), (RED, big)])
        img_solid = _compose_scene([(GREEN, np.ones((H, W), np.float32)), (RED, big)])
        for img_case in (img_shaded, img_solid):
            desk = FakeDesk({'big': [big]})
            with mock.patch.object(link, 'desk', desk):
                res, _ = _quiet(lambda: cg.parts(img_case, ['big', 'the rest']))
            self.assertFalse(res.ok)
            self.assertFalse(res[1].ok)
            self.assertIn('hidden, not filled', res[1].why)
            self.assertEqual(int(res[1].img[90, 120, 3]), 0)
            self.assertEqual(float(res[1].guessed.max()), 0.0)

    def test_semi_transparent_input_preserves_alpha_and_guards_corruption(self):
        img_t = _compose_scene([(GREEN, np.ones((H, W), np.float32)), (RED, _soft_disc(80, 90, 30, blur=0.0))])
        img_t[:, :80, 3] = 128
        img_t[:, :30, 3] = 0
        disc_t = _soft_disc(80, 90, 30, blur=0.0)
        with mock.patch.object(link, 'desk', FakeDesk({'disc': [disc_t]})):
            res, _ = _quiet(lambda: cg.parts(img_t, ['disc', 'the rest'], fill='none'))
        self.assertTrue(res.ok, res.why)
        comp = parts_mod._composite(res, (H, W))
        semi = img_t[..., 3] == 128
        self.assertEqual(int(comp[semi, 3].min()), 128)
        self.assertEqual(int(comp[semi, 3].max()), 128)
        self.assertEqual(int(comp[img_t[..., 3] == 0, 3].max()), 0)
        self.assertEqual(set(res[0].img[semi & (disc_t > 0.5), 3].tolist()), {128})
        # Tampering semi-transparent alpha must trip the reconstruction guard.
        res[0].img[90, 60, 3] = 255
        ok, reasons = parts_mod._measure_reconstruction(img_t, res)
        self.assertFalse(ok)
        self.assertTrue(any('opacity' in r for r in reasons))

    def test_thin_seams_go_to_fitting_neighbour_and_covered_part_goes_to_left(self):
        # Two adjacent colored rectangles separated by a 2px gap in their masks on a green background.
        left_true = np.zeros((H, W), np.float32)
        right_true = np.zeros((H, W), np.float32)
        left_true[40:140, 40:120] = 1.0
        right_true[40:140, 120:200] = 1.0
        img = _compose_scene([(GREEN, np.ones((H, W), np.float32)), (RED, left_true), (BLUE, right_true)])
        # Masks leave a 2px seam at x=119..120 (x=119 is RED, x=120 is BLUE).
        left_mask = np.zeros((H, W), np.float32)
        right_mask = np.zeros((H, W), np.float32)
        left_mask[40:140, 40:119] = 1.0
        right_mask[40:140, 121:200] = 1.0
        with mock.patch.object(link, 'desk', FakeDesk({'left': [left_mask], 'right': [right_mask]})):
            res, _ = _quiet(lambda: cg.parts(img, ['left', 'right', 'the rest'], fill='none'))
        self.assertTrue(res.ok, res.why)
        # Seam column x=119 goes to red 'left', x=120 goes to blue 'right', and 'the rest' gets zero pixels in the seam.
        self.assertEqual(int(res[0].img[50:130, 119, 3].min()), 255)
        self.assertEqual(int(res[1].img[50:130, 120, 3].min()), 255)
        self.assertEqual(int(res[2].img[50:130, 119:121, 3].max()), 0)

        # Duplicate soft-edged part must be dropped into .left rather than exported as a 1px wireframe.
        disc = _soft_disc(120, 90, 34, blur=1.2)
        img_d = _compose_scene([(GREEN, np.ones((H, W), np.float32)), (RED, disc)])
        with mock.patch.object(link, 'desk', FakeDesk({'first': [disc], 'second': [disc]})):
            dup, _ = _quiet(lambda: cg.parts(img_d, ['first', 'second', 'the rest'], fill='none'))
        self.assertEqual([one.name for one in dup], ['first', 'the rest'])
        self.assertEqual([layer['name'] for layer, _, _ in dup.doc._layers], ['the rest', 'first'])
        self.assertEqual([one.name for one in dup.left], ['second'])
        self.assertIn('already covered', dup.left[0].why)
        self.assertFalse(dup.ok)

    def test_swallowed_part_separates_in_own_box_or_reports_both_names(self):
        # Stacked backpack (y=25..88) above suitcase (y=88..155), with a 2px swallowed fringe below suitcase.
        pack = _soft_rect(70, 25, 170, 88, blur=0.0)
        case = _soft_rect(70, 88, 170, 155, blur=0.0)
        merged = np.maximum(pack, _soft_rect(68, 88, 172, 157, blur=0.0))
        img = _compose_scene([(GREEN, np.ones((H, W), np.float32)), (BLUE, case), (RED, pack)])

        # 1. Own-box re-search succeeds: full image returns swallowed merged mask; cropped box returns only the pack.
        def find_pack_split(given_img):
            if given_img.shape[:2] == (H, W):
                return [merged]
            ch, cw = given_img.shape[:2]
            m = np.zeros((ch, cw), np.float32)
            # Inside the backpack's own crop, find the red pixels.
            m[given_img[..., 0] > 150] = 1.0
            return [m]

        def find_case_split(given_img):
            if given_img.shape[:2] == (H, W):
                return [case]
            ch, cw = given_img.shape[:2]
            m = np.zeros((ch, cw), np.float32)
            m[given_img[..., 2] > 150] = 1.0
            return [m]

        with mock.patch.object(link, 'desk', FakeDesk({'backpack': find_pack_split, 'suitcase': find_case_split})):
            res_ok, _ = _quiet(lambda: cg.parts(img, ['backpack', 'suitcase', 'the rest'], fill='none'))
        self.assertEqual([one.name for one in res_ok], ['backpack', 'suitcase', 'the rest'])
        self.assertEqual(res_ok.left, [])
        self.assertGreater(int((res_ok[0].img[..., 3] == 255).sum()), 5000)
        self.assertGreater(int((res_ok[1].img[..., 3] == 255).sum()), 5000)
        self.assertTrue(res_ok.ok, res_ok.why)

        # 2. Own-box re-search fails: reports which two could not be told apart and drops covered suitcase to .left.
        def find_pack_stuck(given_img):
            return [merged] if given_img.shape[:2] == (H, W) else []

        with mock.patch.object(link, 'desk', FakeDesk({'backpack': find_pack_stuck, 'suitcase': [case]})):
            res_fail, _ = _quiet(lambda: cg.parts(img, ['backpack', 'suitcase', 'the rest'], fill='none'))
        self.assertFalse(res_fail.ok)
        self.assertEqual([one.name for one in res_fail], ['backpack', 'the rest'])
        self.assertEqual([one.name for one in res_fail.left], ['suitcase'])
        self.assertIn('could not tell "backpack" and "suitcase" apart', res_fail.why)
        self.assertIn('could not tell "backpack" and "suitcase" apart', res_fail.left[0].why)

    def test_each_splits_singular_ambiguous_matches(self):
        s1, s2, s3 = _soft_disc(50, 90, 15, 0.8), _soft_disc(120, 90, 15, 0.8), _soft_disc(190, 90, 15, 0.8)
        img = _compose_scene([(GREEN, np.ones((H, W), np.float32)), (RED, s1), (BLUE, s2), (RED, s3)])
        amb = FakeDesk({'stone': [(s1, False, '3 things can be “stone”.'), (s2, False, '3 things can be “stone”.'), (s3, False, '3 things can be “stone”.')]})
        with mock.patch.object(link, 'desk', amb):
            res, _ = _quiet(lambda: cg.parts(img, ['stone', 'the rest'], each=True, fill='none'))
        self.assertEqual([one.name for one in res], ['stone 1', 'stone 2', 'stone 3', 'the rest'])
        self.assertTrue(res.ok, res.why)

    def test_wide_gap_concave_hole_still_flags_hidden_not_filled(self):
        # Floor at the bottom with a semicircular bay around a bottle, leaving a 10px gap (> GAP_BRIDGE=6).
        yy, xx = np.mgrid[:H, :W]
        bottle = _soft_rect(100, 30, 140, 150, blur=0.0)
        floor_true = np.zeros((H, W), np.float32)
        floor_true[120:180, :] = 1.0
        # Finder's floor mask stops 10px away from the bottle (creating a gap > 6px).
        gap_cut = (yy >= 115) & (yy <= 160) & (xx >= 90) & (xx <= 150)
        floor_found = np.where(gap_cut, 0.0, floor_true)
        img = _compose_scene([(GREEN, np.ones((H, W), np.float32)), (BLUE, floor_true), (RED, bottle)])
        with mock.patch.object(link, 'desk', FakeDesk({'bottle': [bottle], 'floor': [floor_found]})):
            res, _ = _quiet(lambda: cg.parts(img, ['bottle', 'floor']))
            res_anyway, _ = _quiet(lambda: cg.parts(img, ['bottle', 'floor'], fill='anyway'))
        self.assertFalse(res[1].ok)
        self.assertIn('hidden, not filled', res[1].why)
        self.assertFalse(res_anyway[1].ok)
        self.assertIn('hidden, not filled', res_anyway[1].why)

    def test_convex_hull_overhang_above_filled_overlap_does_not_flag_hidden_not_filled(self):
        yy, xx = np.mgrid[:H, :W]
        floor_true = np.zeros((H, W), np.float32)
        floor_true[120:180, :] = 1.0
        big_box = _soft_rect(60, 30, 180, 175, blur=0.0)
        bottle = _soft_rect(80, 30, 160, 165, blur=0.0)
        narrow = _soft_rect(108, 30, 132, 165, blur=0.0)

        # 1. Flat floor with 1px mask jitter + box, fill='anyway' -> 100% overlap filled, ok=True.
        floor_jit = floor_true.copy()
        floor_jit[119, 10:15] = 1.0
        floor_jit[119, 225:230] = 1.0
        img_jit = _compose_scene([(GREEN, np.ones((H, W), np.float32)), (BLUE, floor_jit), (RED, big_box)])
        with mock.patch.object(link, 'desk', FakeDesk({'box': [big_box], 'floor': [floor_jit]})):
            res_jit, _ = _quiet(lambda: cg.parts(img_jit, ['box', 'floor', 'the rest'], fill='anyway'))
        self.assertTrue(res_jit[1].ok, res_jit[1].why)
        self.assertEqual(res_jit[1].why, '')
        self.assertTrue((res_jit[1].guessed[(floor_jit > 0.5) & (big_box > 0.5)] > 0).all())

        # 2. Flat floor with 2px curved top edge + bottle, fill='anyway' -> 100% overlap filled, ok=True.
        floor_curve = (yy >= (120 + 2 * np.sin(np.pi * xx / W))).astype(np.float32)
        img_curve = _compose_scene([(GREEN, np.ones((H, W), np.float32)), (BLUE, floor_curve), (RED, bottle)])
        with mock.patch.object(link, 'desk', FakeDesk({'bottle': [bottle], 'floor': [floor_curve]})):
            res_curve, _ = _quiet(lambda: cg.parts(img_curve, ['bottle', 'floor', 'the rest'], fill='anyway'))
        self.assertTrue(res_curve[1].ok, res_curve[1].why)
        self.assertEqual(res_curve[1].why, '')

        # 3. Exact flat floor + box without "the rest", fill='anyway' -> floor ok=True.
        img_nr = _compose_scene([(GREEN, np.ones((H, W), np.float32)), (BLUE, floor_true), (RED, big_box)])
        with mock.patch.object(link, 'desk', FakeDesk({'box': [big_box], 'floor': [floor_true]})):
            res_nr, _ = _quiet(lambda: cg.parts(img_nr, ['box', 'floor'], fill='anyway'))
        self.assertTrue(res_nr[1].ok, res_nr[1].why)
        self.assertEqual(res_nr[1].why, '')

        # 4. Narrow bottle over 2px curved flat and textured floors under fill='small' -> filled cleanly, ok=True.
        img_small_flat = _compose_scene([(GREEN, np.ones((H, W), np.float32)), (BLUE, floor_curve), (RED, narrow)])
        with mock.patch.object(link, 'desk', FakeDesk({'bottle': [narrow], 'floor': [floor_curve]})):
            res_sf, _ = _quiet(lambda: cg.parts(img_small_flat, ['bottle', 'floor', 'the rest'], fill='small'))
        self.assertTrue(res_sf[1].ok, res_sf[1].why)
        self.assertEqual(res_sf[1].why, '')
        self.assertTrue((res_sf[1].guessed[(floor_curve > 0.5) & (narrow > 0.5)] > 0).all())

        tex = np.dstack([
            np.clip(80 + 0.4 * xx + 35 * np.sin(yy / 7.0), 0, 255),
            np.clip(140 + 0.2 * yy + 35 * np.cos(xx / 9.0), 0, 255),
            np.clip(90 + 30 * np.sin((xx + yy) / 11.0), 0, 255),
        ]).astype(np.float32)
        bg_rgba = np.dstack([tex.astype(np.uint8), np.full((H, W), 255, np.uint8)])
        img_small_tex = _compose_scene([(GREEN, np.ones((H, W), np.float32)), (tex, floor_curve), (RED, narrow)])
        with mock.patch.object(link, 'desk', FakeDesk({'bottle': [narrow], 'floor': [floor_curve]}, clear_ground=bg_rgba)):
            res_st, _ = _quiet(lambda: cg.parts(img_small_tex, ['bottle', 'floor', 'the rest'], fill='small'))
        self.assertNotIn('hidden, not filled', res_st[1].why)
        self.assertTrue((res_st[1].guessed[(floor_curve > 0.5) & (narrow > 0.5)] > 0).all())

        # 5. Partial overlap plus a genuine deep concave cutout still flags 'hidden, not filled' under fill='anyway'.
        floor_partial = floor_true.copy()
        floor_partial[120:165, 115:170] = 0.0
        img_part = _compose_scene([(GREEN, np.ones((H, W), np.float32)), (BLUE, floor_true), (RED, bottle)])
        with mock.patch.object(link, 'desk', FakeDesk({'bottle': [bottle], 'floor': [floor_partial]})):
            res_part, _ = _quiet(lambda: cg.parts(img_part, ['bottle', 'floor', 'the rest'], fill='anyway'))
        self.assertFalse(res_part[1].ok)
        self.assertIn('hidden, not filled', res_part[1].why)

    def test_genuine_background_holes_and_gaps_stay_in_the_rest(self):
        # 1. Enclosed 9px green background hole inside a solid red mug handle stays in "the rest".
        mug = np.zeros((H, W), np.float32)
        mug[50:130, 80:150] = 1.0
        mug[65:115, 150:170] = 1.0
        mug[73:107, 150:159] = 0.0
        img_mug = _compose_scene([(GREEN, np.ones((H, W), np.float32)), (RED, mug)])
        with mock.patch.object(link, 'desk', FakeDesk({'mug': [mug]})):
            res_mug, _ = _quiet(lambda: cg.parts(img_mug, ['mug', 'the rest'], fill='none'))
        hole = np.zeros((H, W), bool)
        hole[73:107, 150:159] = True
        self.assertTrue(res_mug.ok, res_mug.why)
        self.assertEqual(int((res_mug[0].img[hole, 3] > 0).sum()), 0)
        self.assertEqual(int((res_mug[1].img[hole, 3] > 0).sum()), int(hole.sum()))

        # 2. Genuine green background gaps of 3px (Step 1) and 6px (no Step 3) between named parts stay in "the rest".
        for gap_w in (3, 6):
            x1 = 120 - gap_w // 2
            x2 = x1 + gap_w
            p1 = _soft_rect(20, 30, x1, 150, blur=0.0)
            p2 = _soft_rect(x2, 30, 220, 150, blur=0.0)
            img_gap = _compose_scene([(GREEN, np.ones((H, W), np.float32)), (RED, p1), (BLUE, p2)])
            with mock.patch.object(link, 'desk', FakeDesk({'left': [p1], 'right': [p2]})):
                res_gap, _ = _quiet(lambda: cg.parts(img_gap, ['left', 'right', 'the rest'], fill='none'))
            gap_mask = np.zeros((H, W), bool)
            gap_mask[40:140, x1:x2] = True
            self.assertTrue(res_gap.ok, res_gap.why)
            self.assertEqual(int((res_gap[0].img[gap_mask, 3] > 0).sum()), 0)
            self.assertEqual(int((res_gap[1].img[gap_mask, 3] > 0).sum()), 0)
            self.assertEqual(int((res_gap[2].img[gap_mask, 3] > 0).sum()), int(gap_mask.sum()))

        # 3. Adjacent soft-edged masks with a slight shortfall that leave thin rim outlines in "the rest" report it in .why.
        img_touch = _compose_scene([(GREEN, np.ones((H, W), np.float32)), (RED, _soft_rect(40, 40, 120, 140, blur=0.0)), (BLUE, _soft_rect(120, 40, 200, 140, blur=0.0))])
        s_left = _soft_rect(40, 40, 118, 140, blur=1.2)
        s_right = _soft_rect(122, 40, 200, 140, blur=1.2)
        with mock.patch.object(link, 'desk', FakeDesk({'left': [s_left], 'right': [s_right]})):
            res_touch, _ = _quiet(lambda: cg.parts(img_touch, ['left', 'right', 'the rest'], fill='none'))
        self.assertFalse(res_touch[2].ok)
        self.assertIn('thin rim outlines', res_touch[2].why)

    def test_wide_soft_edge_on_single_or_separate_front_parts_does_not_flag_thin_rim_outlines(self):
        for blur in (1.5, 2.5, 3.5):
            disc = _soft_disc(120, 90, 34, blur=blur)
            img = _compose_scene([(GREEN, np.ones((H, W), np.float32)), (RED, disc)])
            with mock.patch.object(link, 'desk', FakeDesk({'shadow': [disc]})):
                res, _ = _quiet(lambda: cg.parts(img, ['shadow', 'the rest'], fill='none'))
            self.assertTrue(res.ok, f'blur={blur}: {res.why}')
            self.assertTrue(res[1].ok, f'blur={blur}: {res[1].why}')
            self.assertNotIn('thin rim outlines', res[1].why)

        left = _soft_disc(55, 90, 24, blur=3.0)
        right = _soft_disc(185, 90, 24, blur=3.0)
        img_two = _compose_scene([(GREEN, np.ones((H, W), np.float32)), (RED, left), (BLUE, right)])
        with mock.patch.object(link, 'desk', FakeDesk({'left': [left], 'right': [right]})):
            res_two, _ = _quiet(lambda: cg.parts(img_two, ['left', 'right', 'the rest'], fill='none'))
        self.assertTrue(res_two.ok, res_two.why)
        self.assertTrue(res_two[2].ok, res_two[2].why)

    def test_enclosed_background_slit_far_from_outer_rest_stays_in_the_rest(self):
        p1 = _soft_rect(10, 10, 119, 170, blur=0.0)
        p2 = _soft_rect(121, 10, 230, 170, blur=0.0)
        p1[10:70, 119:121] = 1.0
        p1[110:170, 119:121] = 1.0
        img = _compose_scene([(GREEN, np.ones((H, W), np.float32)), (RED, p1), (BLUE, p2)])
        with mock.patch.object(link, 'desk', FakeDesk({'left': [p1], 'right': [p2]})):
            res, _ = _quiet(lambda: cg.parts(img, ['left', 'right', 'the rest'], fill='none'))
        slit = np.zeros((H, W), bool)
        slit[70:110, 119:121] = True
        self.assertTrue(res.ok, res.why)
        self.assertEqual(int((res[0].img[slit, 3] > 0).sum()), 0)
        self.assertEqual(int((res[1].img[slit, 3] > 0).sum()), 0)
        self.assertEqual(int((res[2].img[slit, 3] > 0).sum()), int(slit.sum()))

    def test_back_part_behind_front_part_is_not_treated_as_swallowing(self):
        brown = np.array([130, 90, 60], np.float32)
        cream = np.array([236, 229, 216], np.float32)
        sofa = _soft_rect(30, 60, 210, 140, blur=0.0)
        cushion = _soft_rect(33, 63, 85, 137, blur=0.0)
        img = _compose_scene([(cream, np.ones((H, W), np.float32)), (brown, sofa), (RED, cushion)])

        def find_sofa_crop(given):
            if given.shape[:2] == (H, W):
                return [sofa]
            m = (np.abs(given[..., :3].astype(np.int16) - brown.astype(np.int16)).max(axis=-1) < 20).astype(np.float32)
            return [m] if m.sum() > 20 else []

        def find_cushion_crop(given):
            if given.shape[:2] == (H, W):
                return [cushion]
            m = (np.abs(given[..., :3].astype(np.int16) - RED.astype(np.int16)).max(axis=-1) < 20).astype(np.float32)
            return [m] if m.sum() > 20 else []

        left_border = np.zeros((H, W), bool)
        left_border[60:140, 30:33] = True
        with mock.patch.object(link, 'desk', FakeDesk({'cushion': find_cushion_crop, 'sofa': find_sofa_crop})):
            res_crop, _ = _quiet(lambda: cg.parts(img, ['cushion', 'sofa', 'the rest'], fill='none'))
        self.assertTrue(res_crop.ok, res_crop.why)
        self.assertEqual(int((res_crop[1].img[left_border, 3] > 0).sum()), int(left_border.sum()))
        self.assertEqual(int((res_crop[2].img[left_border, 3] > 0).sum()), 0)

        # Even if crop re-find would return nothing, normal front-over-back occlusion must not raise an inseparable error.
        desk_empty = FakeDesk({'cushion': [cushion], 'sofa': lambda g: [sofa] if g.shape[:2] == (H, W) else []})
        with mock.patch.object(link, 'desk', desk_empty):
            res_empty, _ = _quiet(lambda: cg.parts(img, ['cushion', 'sofa', 'the rest'], fill='none'))
        self.assertTrue(res_empty.ok, res_empty.why)
        self.assertNotIn('could not tell', res_empty.why)

    def test_flat_concave_part_does_not_fill_empty_hull_bay(self):
        navy = np.array([30, 52, 128], np.float32)
        cream = np.array([236, 229, 216], np.float32)
        banner = np.zeros((H, W), np.float32)
        banner[40:150, 40:85] = 1.0
        banner[105:150, 40:190] = 1.0
        sticker = _soft_disc(97, 91, 9, blur=0.8)
        self.assertTrue((banner[sticker >= 0.5] == 0).all())
        img = _compose_scene([(cream, np.ones((H, W), np.float32)), (navy, banner), (RED, sticker)])
        for fill_mode in ('small', 'anyway'):
            with mock.patch.object(link, 'desk', FakeDesk({'sticker': [sticker], 'banner': [banner]})):
                res, _ = _quiet(lambda: cg.parts(img, ['sticker', 'banner', 'the rest'], fill=fill_mode))
            self.assertEqual(int((res[1].img[sticker >= 0.5, 3] > 0).sum()), 0, fill_mode)
            self.assertNotIn('rim difference', res.why)

    def test_depth_order_warns_when_reversed_and_is_silent_when_right(self):
        # Partial overlap: RED disc is actually in front of BLUE square.
        square = _soft_rect(50, 40, 150, 140, blur=0.0)
        disc = _soft_disc(140, 90, 38, blur=0.0)
        img_ov = _compose_scene([(GREEN, np.ones((H, W), np.float32)), (BLUE, square), (RED, disc)])
        desk_ov = FakeDesk({'disc': [disc], 'square': [square]})
        with mock.patch.object(link, 'desk', desk_ov):
            right, _ = _quiet(lambda: cg.parts(img_ov, ['disc', 'square', 'the rest'], fill='none'))
            wrong, _ = _quiet(lambda: cg.parts(img_ov, ['square', 'disc', 'the rest'], fill='none'))
        self.assertNotIn('looks in front', right.why)
        self.assertIn('looks in front', wrong[1].why)
        self.assertFalse(wrong.ok)
        # Enclosed: YELLOW mark sits ON the BLUE square, caller puts square before mark -> mark dropped to .left with warning.
        mark = _soft_disc(100, 90, 12, blur=0.0)
        img_in = _compose_scene([(GREEN, np.ones((H, W), np.float32)), (BLUE, square), (YELLOW, mark)])
        desk_in = FakeDesk({'square': [square], 'mark': [mark]})
        with mock.patch.object(link, 'desk', desk_in):
            right_in, _ = _quiet(lambda: cg.parts(img_in, ['mark', 'square', 'the rest'], fill='none'))
            wrong_in, _ = _quiet(lambda: cg.parts(img_in, ['square', 'mark', 'the rest'], fill='none'))
        self.assertNotIn('looks in front', right_in.why)
        self.assertEqual([one.name for one in wrong_in.left], ['mark'])
        self.assertIn('looks in front', wrong_in.left[0].why)
        self.assertIn('looks in front', wrong_in.why)
        self.assertFalse(wrong_in.ok)
        # Duplicate: two names resolve to the same region -> dropped into .left with "already covered".
        desk_dup = FakeDesk({'first': [disc], 'second': [disc]})
        with mock.patch.object(link, 'desk', desk_dup):
            dup, _ = _quiet(lambda: cg.parts(img_ov, ['first', 'second', 'the rest'], fill='none'))
        self.assertEqual([one.name for one in dup.left], ['second'])
        self.assertIn('already covered', dup.left[0].why)
        self.assertFalse(dup.ok)

    def test_doc_sheet_save_and_wrong_calls(self):
        disc = _soft_disc(120, 90, 22, blur=0.8)
        img = _compose_scene([(GREEN, np.ones((H, W), np.float32)), (RED, disc)])
        desk = FakeDesk({'red disc': [disc], 'parts sheet': [disc]})
        with tempfile.TemporaryDirectory() as tmp:
            was = os.getcwd()
            os.chdir(tmp)
            try:
                with mock.patch.object(link, 'desk', desk):
                    res, _ = _quiet(lambda: cg.parts(img, ['red disc', 'the rest'], fill='none'))
                    self.assertEqual([layer['name'] for layer, _, _ in res.doc._layers], ['the rest', 'red disc'])
                    self.assertEqual(res.sheet.ndim, 3)
                    self.assertEqual(res.sheet.shape[2], 4)
                    # Fallback sheet (no app text renderer) must keep opaque alpha across labels.
                    fb = parts_mod._fallback_sheet([parts_mod._SheetItem(one.name, one.img) for one in res])
                    self.assertEqual(int(fb[..., 3].min()), 255)
                    files = res.save('scene')
                    # Part named "parts sheet" must never collide with or be overwritten by "parts_sheet.png".
                    res_col, _ = _quiet(lambda: cg.parts(img, ['parts sheet', 'the rest'], fill='none'))
                    col_files = res_col.save('parts')
                self.assertEqual(files, ['red_disc.png', 'the_rest.png', 'scene.psd', 'scene_sheet.png'])
                for fname in files:
                    self.assertTrue(os.path.isfile(fname), fname)
                self.assertEqual(len(set(col_files)), len(col_files))
                part_disk = cv2.imread(os.path.join(tmp, col_files[0]), cv2.IMREAD_UNCHANGED)
                sheet_disk = cv2.imread(os.path.join(tmp, col_files[-1]), cv2.IMREAD_UNCHANGED)
                self.assertEqual(part_disk.shape, (H, W, 4))
                self.assertEqual(sheet_disk.shape, res_col.sheet.shape)
                # All-transparent image raises WrongCall before writing partial files.
                blank = np.zeros((40, 40, 4), np.uint8)
                with mock.patch.object(link, 'desk', desk):
                    res_blank, _ = _quiet(lambda: cg.parts(blank, ['the rest'], fill='none'))
                with self.assertRaises(cg.WrongCall):
                    res_blank.save('blank')
                self.assertFalse(os.path.exists(os.path.join(tmp, 'the_rest.png')) and os.path.exists(os.path.join(tmp, 'blank.psd')))
            finally:
                os.chdir(was)
        for bad in (
            lambda: cg.parts(img, []),
            lambda: cg.parts(img, 'red disc'),
            lambda: cg.parts(img, ['the rest', 'red disc']),
            lambda: cg.parts(img, [('the rest', (0, 0, 10, 10))]),
            lambda: cg.parts(img, ['red disc'], fill='tile'),
            lambda: cg.parts(img, ['red disc'], each='yes'),
        ):
            with self.assertRaises(cg.WrongCall):
                bad()


if __name__ == '__main__':
    unittest.main()
