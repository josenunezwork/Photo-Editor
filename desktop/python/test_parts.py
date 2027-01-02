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
            items = self.known.get(words, [])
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
        self.assertTrue(res.ok, res.why)
        badge_layer = res[1]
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
        # Enclosed: YELLOW mark sits ON the BLUE square, caller puts square before mark.
        mark = _soft_disc(100, 90, 12, blur=0.0)
        img_in = _compose_scene([(GREEN, np.ones((H, W), np.float32)), (BLUE, square), (YELLOW, mark)])
        desk_in = FakeDesk({'square': [square], 'mark': [mark]})
        with mock.patch.object(link, 'desk', desk_in):
            right_in, _ = _quiet(lambda: cg.parts(img_in, ['mark', 'square', 'the rest'], fill='none'))
            wrong_in, _ = _quiet(lambda: cg.parts(img_in, ['square', 'mark', 'the rest'], fill='none'))
        self.assertNotIn('looks in front', right_in.why)
        self.assertIn('looks in front', wrong_in[1].why)
        # Duplicate: two names resolve to the same region -> flagged clearly instead of "hidden, not filled".
        desk_dup = FakeDesk({'first': [disc], 'second': [disc]})
        with mock.patch.object(link, 'desk', desk_dup):
            dup, _ = _quiet(lambda: cg.parts(img_ov, ['first', 'second', 'the rest'], fill='none'))
        self.assertIn('already covered', dup[1].why)
        self.assertFalse(dup[1].ok)

    def test_doc_sheet_save_and_wrong_calls(self):
        disc = _soft_disc(120, 90, 22, blur=0.8)
        img = _compose_scene([(GREEN, np.ones((H, W), np.float32)), (RED, disc)])
        desk = FakeDesk({'red disc': [disc]})
        with tempfile.TemporaryDirectory() as tmp:
            was = os.getcwd()
            os.chdir(tmp)
            try:
                with mock.patch.object(link, 'desk', desk):
                    res, _ = _quiet(lambda: cg.parts(img, ['red disc', 'the rest'], fill='none'))
                    self.assertEqual([layer['name'] for layer, _ in res.doc._layers], ['the rest', 'red disc'])
                    self.assertEqual(res.sheet.ndim, 3)
                    self.assertEqual(res.sheet.shape[2], 4)
                    # Fallback sheet (no app text renderer) must keep opaque alpha across labels.
                    fb = parts_mod._fallback_sheet([parts_mod._SheetItem(one.name, one.img) for one in res])
                    self.assertEqual(int(fb[..., 3].min()), 255)
                    files = res.save('scene')
                self.assertEqual(files, ['red_disc.png', 'the_rest.png', 'scene.psd', 'scene_sheet.png'])
                for fname in files:
                    self.assertTrue(os.path.isfile(fname), fname)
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
