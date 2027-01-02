"""cg.complete_parts on drawn pictures with stand-in desk tools. Run: desktop/python/test.sh test_complete_parts.py"""
import contextlib
import importlib
import io
import unittest
from unittest import mock

import cv2
import numpy as np

import cg
from cg import link

cp = importlib.import_module('cg.complete_parts')
pf = importlib.import_module('cg.part_fill')

H, W = 180, 220


def _textured_bg():
    yy, xx = np.mgrid[:H, :W].astype(np.float32)
    rng = np.random.default_rng(3)
    noise = rng.normal(0, 6.0, (H, W, 3)).astype(np.float32)
    base = np.dstack([
        95 + 0.15 * xx + 22 * np.sin(yy / 11.0),
        135 + 0.10 * yy + 18 * np.cos(xx / 13.0),
        105 + 20 * np.sin((xx + yy) / 15.0),
    ])
    return np.clip(np.rint(base + noise), 0, 255).astype(np.uint8)


def _textured_box_rgb(base_rgb, seed=11):
    rng = np.random.default_rng(seed)
    yy, xx = np.mgrid[:H, :W].astype(np.float32)
    grain = rng.normal(0, 5.5, (H, W, 3)).astype(np.float32)
    weave = (4.0 * np.sin(xx * 1.1) + 4.0 * np.cos(yy * 1.1))[..., None]
    return np.clip(np.rint(np.asarray(base_rgb, np.float32)[None, None, :] + weave + grain), 0, 255).astype(np.uint8)


def _compose(layers):
    out = np.zeros((H, W, 3), np.float32)
    for rgb, alpha in layers:
        a = alpha[..., None]
        out = rgb.astype(np.float32) * a + out * (1.0 - a)
    return np.dstack([np.clip(np.rint(out), 0, 255).astype(np.uint8), np.full((H, W), 255, np.uint8)])


def _box_of(mask):
    x, y, wide, high = cv2.boundingRect((mask >= 0.5).astype(np.uint8))
    return [x, y, x + wide, y + high]


class FakeCompleteDesk:
    """Stand-in desk for cg.parts and cg.complete_parts."""

    def __init__(self, known, complete_handler=None):
        self.known = known
        self.complete_handler = complete_handler
        self.complete_calls = []
        self.steps, self.cell, self.views, self.said = [], 1, 0, {}

    def call(self, tool, args, given):
        if tool == 'edge':
            return {'ok': True, 'value': {'by': 'mask', 'why': '', 'isPassing': False}}, []
        if tool == 'find':
            items = self.known.get(args['words'], [])
            things, masks = [], []
            for m in items:
                things.append({'box': _box_of(m), 'color': 'blue', 'sure': True, 'why': '', 'partOf': None})
                masks.append(np.rint(np.clip(m, 0, 1) * 255).astype(np.uint8).tobytes())
            return {'ok': True, 'value': {'things': things}}, masks
        if tool == 'complete_parts':
            self.complete_calls.append((args, [g.copy() for g in given]))
            if self.complete_handler is None:
                return {'ok': True, 'value': {'available': False, 'agreed': False, 'why': 'No road for made pictures is set up here.', 'pictures': []}}, []
            return self.complete_handler(args, given)
        if tool == 'doc':
            return {'ok': True, 'value': {'notes': []}}, [b'8BPSFAKE']
        raise AssertionError(f'Unexpected tool {tool}')


def _quiet(work):
    buf = io.StringIO()
    with contextlib.redirect_stdout(buf):
        return work(), buf.getvalue()


def _shown(img, photo):
    """Solid pixels of a part that are the photo's own, not worked out beneath the soft edge of a front part."""
    return (img[..., 3] == 255) & (img[..., :3] == photo[..., :3]).all(axis=-1)


def _stack(pictures, size):
    return pf.composite(pictures, size)


def _of_doc(page):
    """The pictures of a cg.doc from front to back, each in its place."""
    out = []
    for spec, img, _ in page._layers:
        x, y = spec['at']
        whole = np.zeros((page.height, page.width, 4), np.uint8)
        whole[y:y + img.shape[0], x:x + img.shape[1]] = img
        out.insert(0, whole)
    return out


def _sheet_reply(paint):
    """A stand-in for the image model: `paint` draws on the sheet, given where the marker lies."""
    def handler(_args, given):
        sheet = given[0][..., :3].copy()
        mark = np.abs(sheet.astype(np.int16) - cp.MARK_RGB_MINT.astype(np.int16)).max(axis=-1) < 28
        # Its half-mixed rim, too, as a model does.
        paint(sheet, cv2.dilate(mark.astype(np.uint8), np.ones((5, 5), np.uint8)) > 0)
        reply = np.dstack([sheet, np.full(sheet.shape[:2], 255, np.uint8)])
        return {'ok': True, 'value': {'available': True, 'agreed': True, 'pictures': [{'width': reply.shape[1], 'height': reply.shape[0]}]}}, [np.ascontiguousarray(reply).tobytes()]
    return handler


def _replace_marker_with(sheet_rgba, fill_color, blur_sigma=0.0):
    """Stand-in reply: replace mint-green marker pixels on the sheet with `fill_color` (optionally blurred)."""
    # Work at 1K (1024x1024) like the signed-in trial reply so the unit test stays fast and exercises scaling too.
    small = cv2.resize(sheet_rgba[..., :3], (1024, 1024), interpolation=cv2.INTER_AREA) if sheet_rgba.shape[0] > 1024 else sheet_rgba[..., :3].copy()
    is_mark = np.abs(small.astype(np.int16) - cp.MARK_RGB_MINT.astype(np.int16)).max(axis=-1) < 28
    filled = small.copy()
    filled[is_mark] = fill_color
    if blur_sigma > 0:
        soft = cv2.GaussianBlur(filled, (0, 0), blur_sigma)
        filled[is_mark] = soft[is_mark]
    return np.dstack([filled, np.full(filled.shape[:2], 255, np.uint8)])


class CompletePartsTest(unittest.TestCase):
    def _scene_with_occluded_box(self):
        bg = _textured_bg()
        blue_tex = _textured_box_rgb((45, 80, 175), seed=5)
        red_tex = _textured_box_rgb((210, 45, 40), seed=9)
        back_box = np.zeros((H, W), np.float32)
        back_box[40:145, 50:175] = 1.0
        front_bar = np.zeros((H, W), np.float32)
        front_bar[25:160, 35:115] = 1.0
        img = _compose([(bg, np.ones((H, W), np.float32)), (blue_tex, back_box), (red_tex, front_bar)])
        return img, bg, blue_tex, back_box, front_bar

    def _check_stack(self, photo, before, done):
        """All layers on, the completed parts look as they did before, in .doc and in single pictures, and only completed parts changed."""
        size = photo.shape[:2]
        self.assertTrue(done._recon_ok, done.why)
        now = _stack(done, size)
        self.assertTrue(np.array_equal(now, _stack(before, size)))
        self.assertLessEqual(int(np.abs(now.astype(np.int16) - photo).max()), pf.SOFT_TOLERANCE)
        self.assertTrue(np.array_equal(_stack(_of_doc(done.doc), size), now))
        for was, one in zip(before, done):
            if not one.ai_filled:
                self.assertTrue(np.array_equal(was.img, one.img))

    def test_parts_stays_on_device_and_complete_returns_unchanged_when_nothing_set_up(self):
        img, _, _, back_box, front_bar = self._scene_with_occluded_box()
        desk = FakeCompleteDesk({'red bar': [front_bar], 'blue box': [back_box]})
        with mock.patch.object(link, 'desk', desk):
            res, _ = _quiet(lambda: cg.parts(img, ['red bar', 'blue box', 'the rest']))
            self.assertEqual(len(desk.complete_calls), 0)
            self.assertIn('hidden, not filled', res[1].why)

            after, _ = _quiet(lambda: cg.complete_parts(res))
        self.assertEqual(len(desk.complete_calls), 1)
        self.assertEqual(desk.complete_calls[0][0]['pieces'], ['blue box'])
        self.assertFalse(desk.complete_calls[0][0]['hasGround'])
        self.assertTrue(np.array_equal(after[1].img, res[1].img))
        self.assertFalse(after[1].ai_filled)
        self.assertIn('hidden, not filled', after[1].why)

    def test_completed_piece_keeps_real_solid_pixels_bit_exact_and_marks_layer_ai(self):
        img, bg, _, back_box, front_bar = self._scene_with_occluded_box()

        def handler(args, given):
            sheet_reply = _replace_marker_with(given[0], np.array([45, 80, 175], np.uint8), blur_sigma=3.0)
            blocks = [np.ascontiguousarray(sheet_reply).tobytes()]
            specs = [{'width': sheet_reply.shape[1], 'height': sheet_reply.shape[0]}]
            if args['hasGround'] and len(given) > 1:
                g_rgba = np.dstack([bg, np.full((H, W), 255, np.uint8)])
                blocks.append(np.ascontiguousarray(g_rgba).tobytes())
                specs.append({'width': W, 'height': H})
            return {'ok': True, 'value': {'available': True, 'agreed': True, 'by': 'gemini', 'usd': 0.07, 'pictures': specs}}, blocks

        desk = FakeCompleteDesk({'red bar': [front_bar], 'blue box': [back_box]}, complete_handler=handler)
        with mock.patch.object(link, 'desk', desk):
            res, _ = _quiet(lambda: cg.parts(img, ['red bar', 'blue box', 'the rest']))
            orig_solid = res[1].img[..., 3] == 255
            orig_pixels = res[1].img[orig_solid].copy()
            done, _ = _quiet(lambda: cg.complete_parts(res, ground=True))

        # Both sheet (2048x2048) and ground photo were sent as 2 pictures.
        self.assertEqual(len(desk.complete_calls), 1)
        args, given = desk.complete_calls[0]
        self.assertTrue(args['hasGround'])
        self.assertEqual(len(given), 2)
        self.assertEqual(given[0].shape[:2], (2048, 2048))

        # Real solid pixels on BOTH completed piece and completed ground stay bit-exact!
        self.assertTrue(np.array_equal(done[1].img[orig_solid], orig_pixels))
        rest_solid = _shown(res[2].img, img)
        self.assertTrue(np.array_equal(done[2].img[rest_solid], res[2].img[rest_solid]))

        # Hidden area of blue box was filled behind, and layer name + doc + note say AI.
        hidden_area = (back_box >= 0.5) & (front_bar >= 0.5)
        self.assertGreater(int((done[1].img[hidden_area, 3] == 255).sum()), 1200)
        self.assertTrue(done[1].ai_filled)
        self.assertIn('part made by AI', done[1].name)
        self.assertIn('AI', done[1].note)
        self.assertTrue(any('part made by AI' in layer['name'] for layer, _, _ in done.doc._layers))
        self.assertTrue(done[2].ai_filled)
        self.assertIn('part made by AI', done[2].name)

    def test_moved_or_recolored_piece_is_refused_and_left_untouched(self):
        img, _, _, back_box, front_bar = self._scene_with_occluded_box()

        def shifted_handler(args, given):
            # Shift the returned sheet by 180 sheet px (~30 photo px > 16 px limit).
            reply = _replace_marker_with(given[0], np.array([45, 80, 175], np.uint8))
            shifted = np.roll(reply, 180, axis=1)
            return {'ok': True, 'value': {'available': True, 'agreed': True, 'pictures': [{'width': shifted.shape[1], 'height': shifted.shape[0]}]}}, [np.ascontiguousarray(shifted).tobytes()]

        desk = FakeCompleteDesk({'red bar': [front_bar], 'blue box': [back_box]}, complete_handler=shifted_handler)
        with mock.patch.object(link, 'desk', desk):
            res, _ = _quiet(lambda: cg.parts(img, ['red bar', 'blue box', 'the rest']))
            done, _ = _quiet(lambda: cg.complete_parts(res))
        self.assertFalse(done[1].ai_filled)
        self.assertTrue(np.array_equal(done[1].img, res[1].img))
        self.assertIn('completion refused', done[1].why)

        def recolored_handler(args, given):
            reply = _replace_marker_with(given[0], np.array([45, 80, 175], np.uint8))
            # Shift color by +40 RGB on the visible object (> 15 L1 limit).
            recolored = reply.copy()
            recolored[..., :3] = np.clip(recolored[..., :3].astype(np.int16) + 40, 0, 255).astype(np.uint8)
            return {'ok': True, 'value': {'available': True, 'agreed': True, 'pictures': [{'width': recolored.shape[1], 'height': recolored.shape[0]}]}}, [np.ascontiguousarray(recolored).tobytes()]

        desk2 = FakeCompleteDesk({'red bar': [front_bar], 'blue box': [back_box]}, complete_handler=recolored_handler)
        with mock.patch.object(link, 'desk', desk2):
            res2, _ = _quiet(lambda: cg.parts(img, ['red bar', 'blue box', 'the rest']))
            done2, _ = _quiet(lambda: cg.complete_parts(res2))
        self.assertFalse(done2[1].ai_filled)
        self.assertTrue(np.array_equal(done2[1].img, res2[1].img))
        self.assertIn('completion refused', done2[1].why)

    def test_person_piece_by_name_or_finder_is_never_sent_or_completed(self):
        img, _, _, back_box, front_bar = self._scene_with_occluded_box()

        # 1. Person by layer name ("woman's hand"): never calls complete_parts tool at all.
        desk_name = FakeCompleteDesk({'red bar': [front_bar], "woman's hand": [back_box]})
        with mock.patch.object(link, 'desk', desk_name):
            res_n, _ = _quiet(lambda: cg.parts(img, ['red bar', "woman's hand", 'the rest']))
            done_n, _ = _quiet(lambda: cg.complete_parts(res_n))
        self.assertEqual(len(desk_name.complete_calls), 0)
        self.assertFalse(done_n[1].ai_filled)
        self.assertIn('shows a part of a person', done_n[1].why)

        # 2. Person detected on-device by cg.find(img, 'person') even with neutral layer name ("left shape").
        desk_vis = FakeCompleteDesk({'red bar': [front_bar], 'left shape': [back_box], 'person': [back_box]})
        with mock.patch.object(link, 'desk', desk_vis):
            res_v, _ = _quiet(lambda: cg.parts(img, ['red bar', 'left shape', 'the rest']))
            done_v, _ = _quiet(lambda: cg.complete_parts(res_v))
        self.assertEqual(len(desk_vis.complete_calls), 0)
        self.assertFalse(done_v[1].ai_filled)
        self.assertIn('shows a part of a person', done_v[1].why)

        # Confirm common non-person object names are NOT falsely flagged.
        for ok_name in ('the black backpack', 'leather handbag', 'wooden armchair', 'red flat shoe', 'silver necklace', 'footwear'):
            self.assertFalse(cp.is_person_name(ok_name), ok_name)
        for bad_name in (
            'person', 'woman', 'man', 'hand', "model's face", 'left arm', 'bare foot',
            'person_1', 'left_hand', 'woman_face', 'model_2', 'man_arm', 'human_body', 'person1', 'hand_left',
        ):
            self.assertTrue(cp.is_person_name(bad_name), bad_name)

        # Underscore-separated person layer name is never sent to complete_parts either.
        desk_under = FakeCompleteDesk({'red bar': [front_bar], 'person_1': [back_box]})
        with mock.patch.object(link, 'desk', desk_under):
            res_u, _ = _quiet(lambda: cg.parts(img, ['red bar', 'person_1', 'the rest']))
            done_u, _ = _quiet(lambda: cg.complete_parts(res_u))
        self.assertEqual(len(desk_under.complete_calls), 0)
        self.assertFalse(done_u[1].ai_filled)
        self.assertIn('shows a part of a person', done_u[1].why)

    def test_soft_border_rim_cleaned_solid_pixels_exact_and_grain_matched_on_made_side(self):
        # Build a crop with: textured dark fabric on the right (solid alpha=255),
        # 2px red-contaminated soft rim (alpha=128) along the seam, and smooth flat fill on the left.
        ch, cw = 160, 200
        rng = np.random.default_rng(42)
        real_tex = np.clip(np.rint(36 + rng.normal(0, 7.5, (ch, cw, 3))), 0, 255).astype(np.uint8)
        orig_rgba = np.zeros((ch, cw, 4), np.uint8)
        orig_rgba[20:140, 100:180, :3] = real_tex[20:140, 100:180]
        orig_rgba[20:140, 100:180, 3] = 255
        # Soft red-contaminated border rim (alpha=128, bright red RGB [200, 25, 25]) at x=98..99.
        orig_rgba[20:140, 98:100, :3] = [200, 25, 25]
        orig_rgba[20:140, 98:100, 3] = 128

        occ_crop = np.zeros((ch, cw), bool)
        occ_crop[20:140, 20:100] = True
        mark_crop = occ_crop.copy()

        # Build a smooth (zero-grain) generated tile matching the dark color on the left and real pixels on the right.
        gen_rgb = np.full((ch, cw, 3), cp.BG_RGB, np.uint8)
        gen_rgb[20:140, 20:100] = 36
        gen_rgb[20:140, 100:180] = real_tex[20:140, 100:180]

        # Place on a 1:1 synthetic sheet for complete_piece_from_sheet.
        sheet = np.full((400, 400, 3), cp.BG_RGB, np.uint8)
        sheet[100:100 + ch, 100:100 + cw] = gen_rgb
        placement = {
            'part_idx': 0,
            'name': 'dark bag',
            'crop_box': (0, 0, cw, ch),
            'cell_box': (80, 80, 320, 320),
            'placed_box': (100, 100, 100 + cw, 100 + ch),
            'sheet_scale': 1.0,
            'crop_rgba': orig_rgba,
            'crop_occ': occ_crop,
            'clean_mark': mark_crop,
        }
        res = cp.complete_piece_from_sheet(placement, sheet, sheet_size=(400, 400))
        self.assertTrue(res['accepted'], res['reasons'])
        out = res['out_rgba']

        # 1. All solid real pixels (alpha==255) remain bit-exact!
        solid = orig_rgba[..., 3] == 255
        self.assertTrue(np.array_equal(out[solid], orig_rgba[solid]))

        # 2. Soft red rim at x=98..99 was cleaned (no longer bright red!).
        red_rim_after = out[30:130, 98:100, 0].mean()
        self.assertLess(float(red_rim_after), 70.0)

        # 3. Made side (x=30..85) gained matched fine grain/sharpness (no longer flat 0-variance!).
        made_patch = out[35:125, 30:85, :3].astype(np.float32)
        made_hp = made_patch - cv2.GaussianBlur(made_patch, (0, 0), 1.0)
        self.assertGreater(float(np.std(made_hp)), 2.5)

    def test_neighbour_corner_in_real_mask_is_told_not_hidden(self):
        ch, cw = 160, 200
        orig_rgba = np.zeros((ch, cw, 4), np.uint8)
        orig_rgba[30:130, 90:170, :3] = [40, 45, 55]
        orig_rgba[30:130, 90:170, 3] = 255
        # Small protruding ear of a neighbour (15x15 = 225 px) sticking out of top-left of real mask.
        orig_rgba[15:30, 90:105, :3] = [40, 45, 55]
        orig_rgba[15:30, 90:105, 3] = 255

        occ_crop = np.zeros((ch, cw), bool)
        occ_crop[30:130, 30:90] = True

        # Generated image completes the main rectangle [30:130, 30:170] cleanly, turning the stray ear into plain bg.
        gen_rgb = np.full((ch, cw, 3), cp.BG_RGB, np.uint8)
        gen_rgb[30:130, 30:170] = [40, 45, 55]

        sheet = np.full((400, 400, 3), cp.BG_RGB, np.uint8)
        sheet[100:100 + ch, 100:100 + cw] = gen_rgb
        placement = {
            'part_idx': 0,
            'name': 'suitcase',
            'crop_box': (0, 0, cw, ch),
            'cell_box': (80, 80, 320, 320),
            'placed_box': (100, 100, 100 + cw, 100 + ch),
            'sheet_scale': 1.0,
            'crop_rgba': orig_rgba,
            'crop_occ': occ_crop,
            'clean_mark': occ_crop.copy(),
        }
        res = cp.complete_piece_from_sheet(placement, sheet, sheet_size=(400, 400))
        self.assertTrue(res['accepted'], res['reasons'])
        # Stray corner is reported, AND its real pixels are still kept bit-exact (not hidden/erased).
        self.assertGreaterEqual(res['corner_px'], 80)
        self.assertTrue(np.array_equal(res['out_rgba'][15:30, 90:105], orig_rgba[15:30, 90:105]))

    def test_at_most_four_pieces_go_on_one_2k_sheet_and_fifth_is_told(self):
        img = np.full((H, W, 4), (200, 200, 200, 255), np.uint8)
        occ = np.zeros((H, W), bool)
        occ[20:160, 20:80] = True
        built = []
        for idx in range(5):
            rgba = np.zeros((H, W, 4), np.uint8)
            y0, y1 = 20 + idx * 25, 42 + idx * 25
            rgba[y0:y1, 80:160, :3] = (40 + idx * 30, 60, 160)
            rgba[y0:y1, 80:160, 3] = 255
            built.append(cp.Part(f'box {idx + 1}', rgba, rgba[..., 3].astype(np.float32) / 255.0, None, False, 'hidden, not filled (up to 40 px from seen pixels).', np.zeros((H, W), np.float32), _is_rest=False, _occluded=occ))
        parts_obj = cp.Parts(built, (H, W), False, 'hidden, not filled', [], photo=img)
        desk = FakeCompleteDesk({})
        with mock.patch.object(link, 'desk', desk):
            out, _ = _quiet(lambda: cg.complete_parts(parts_obj))
        self.assertEqual(len(desk.complete_calls), 1)
        self.assertEqual(len(desk.complete_calls[0][0]['pieces']), 4)
        self.assertEqual(desk.complete_calls[0][0]['pieces'], ['box 1', 'box 2', 'box 3', 'box 4'])
        self.assertIn('at most 4 pieces', out[4].why)

    def test_person_in_the_rest_is_excluded_when_ground_true_and_mismatched_img_raises(self):
        img, _, _, back_box, front_bar = self._scene_with_occluded_box()
        # A person stands behind the foreground red bar in "the rest" (not named as a foreground piece).
        person_mask = np.zeros((H, W), np.float32)
        person_mask[40:155, 85:195] = 1.0
        desk = FakeCompleteDesk({'red bar': [front_bar], 'person': [person_mask]})
        with mock.patch.object(link, 'desk', desk):
            res, _ = _quiet(lambda: cg.parts(img, ['red bar', 'the rest']))
            done, _ = _quiet(lambda: cg.complete_parts(res, ground=True))
        self.assertEqual(len(desk.complete_calls), 0)
        self.assertFalse(done[-1].ai_filled)
        self.assertIn('shows a part of a person', done[-1].why)

        # Passing an explicit img with mismatched size must raise WrongCall (never silently skip person detection).
        small = img[::2, ::2].copy()
        desk2 = FakeCompleteDesk({'red bar': [front_bar], 'blue box': [back_box], 'person': [np.ones((H // 2, W // 2), np.float32)]})
        with mock.patch.object(link, 'desk', desk2):
            res2, _ = _quiet(lambda: cg.parts(img, ['red bar', 'blue box', 'the rest']))
            with self.assertRaises(cg.told.WrongCall):
                cg.complete_parts(res2, img=small)
        self.assertEqual(len(desk2.complete_calls), 0)

    def test_ground_completion_preserves_transparent_photo_borders(self):
        bg = _textured_bg()
        img = np.dstack([bg, np.full((H, W), 255, np.uint8)])
        # Add a 28 px transparent border around the source photo.
        img[:28, :, :] = 0
        img[-28:, :, :] = 0
        img[:, :28, :] = 0
        img[:, -28:, :] = 0
        front_bar = np.zeros((H, W), np.float32)
        front_bar[45:135, 65:155] = 1.0
        img[front_bar > 0.5, :3] = [210, 45, 40]
        img[front_bar > 0.5, 3] = 255

        border_mask = img[..., 3] == 0
        self.assertGreater(int(border_mask.sum()), 10_000)

        def handler(_args, _given):
            rgba = np.dstack([bg, np.full((H, W), 255, np.uint8)])
            return {'ok': True, 'value': {'available': True, 'agreed': True, 'pictures': [{'width': W, 'height': H}]}}, [np.ascontiguousarray(rgba).tobytes()]

        desk = FakeCompleteDesk({'red bar': [front_bar]}, complete_handler=handler)
        with mock.patch.object(link, 'desk', desk):
            res, _ = _quiet(lambda: cg.parts(img, ['red bar', 'the rest']))
            done, _ = _quiet(lambda: cg.complete_parts(res, ground=True))

        self.assertEqual(len(desk.complete_calls), 1)
        self.assertTrue(done[-1].ai_filled, done[-1].why)
        # Transparent border in source photo stays 100% transparent (0 pixels turned opaque).
        self.assertEqual(int((done[-1].img[border_mask, 3] > 0).sum()), 0)
        # Occluded opaque ground area behind red bar was filled.
        self.assertEqual(int((done[-1].img[55:125, 75:145, 3] == 255).sum()), 70 * 70)

    def test_clean_non_occluded_outer_aa_edges_stay_bit_exact_including_thin_straps(self):
        # Build a crop with:
        # - A main solid body (y=40..140, x=100..170) occluded on the left (x=30..100).
        # - Clean non-occluded anti-aliased outer edges (0 < alpha < 255) on top (y=38..39), bottom (y=140..141),
        #   and right (x=170..171) — including right near the occluded T-junctions AND across a thin 8px solid strap!
        ch, cw = 180, 220
        orig_rgba = np.zeros((ch, cw, 4), np.uint8)
        body_rgb = np.array([52, 74, 118], np.uint8)
        # Main solid rectangle on the right of the occluder.
        orig_rgba[40:140, 100:170, :3] = body_rgb
        orig_rgba[40:140, 100:170, 3] = 255
        # Thin 8px vertical strap (x=100..108, y=140..165) right next to occ_crop so a blind 15px dilation jumps across it!
        orig_rgba[140:165, 100:108, :3] = body_rgb
        orig_rgba[140:165, 100:108, 3] = 255
        # Clean outer anti-aliased rims (alpha 90 and 180) along top, bottom, right, and the opposite side of the thin strap.
        orig_rgba[39, 100:170, :3] = body_rgb
        orig_rgba[39, 100:170, 3] = 180
        orig_rgba[38, 100:170, :3] = body_rgb
        orig_rgba[38, 100:170, 3] = 90
        orig_rgba[140, 108:170, :3] = body_rgb
        orig_rgba[140, 108:170, 3] = 180
        orig_rgba[141, 108:170, :3] = body_rgb
        orig_rgba[141, 108:170, 3] = 90
        orig_rgba[140:165, 108, :3] = body_rgb
        orig_rgba[140:165, 108, 3] = 160
        orig_rgba[140:165, 109, :3] = body_rgb
        orig_rgba[140:165, 109, 3] = 70
        # Occluded-border soft rim on the left seam (x=98..99, y=45..135) with red contamination.
        orig_rgba[45:135, 98:100, :3] = [205, 30, 30]
        orig_rgba[45:135, 98:100, 3] = 128

        occ_crop = np.zeros((ch, cw), bool)
        occ_crop[40:165, 30:100] = True
        mark_crop = occ_crop.copy()

        # Generated sheet completes the hidden left half [40:140, 30:100] cleanly and leaves plain bg outside the outer edges.
        gen_rgb = np.full((ch, cw, 3), cp.BG_RGB, np.uint8)
        gen_rgb[40:140, 30:170] = body_rgb
        gen_rgb[140:165, 100:108] = body_rgb

        sheet = np.full((420, 420, 3), cp.BG_RGB, np.uint8)
        sheet[100:100 + ch, 100:100 + cw] = gen_rgb
        placement = {
            'part_idx': 0,
            'name': 'blue pack',
            'crop_box': (0, 0, cw, ch),
            'cell_box': (80, 80, 340, 340),
            'placed_box': (100, 100, 100 + cw, 100 + ch),
            'sheet_scale': 1.0,
            'crop_rgba': orig_rgba,
            'crop_occ': occ_crop,
            'clean_mark': mark_crop,
        }
        res = cp.complete_piece_from_sheet(placement, sheet, sheet_size=(420, 420))
        self.assertTrue(res['accepted'], res['reasons'])
        out = res['out_rgba']

        # 1. Clean non-occluded outer AA edges (top, bottom, and opposite side of thin 8px strap) stay 100% bit-exact!
        self.assertTrue(np.array_equal(out[38:40, 100:170], orig_rgba[38:40, 100:170]))
        self.assertTrue(np.array_equal(out[140:142, 108:170], orig_rgba[140:142, 108:170]))
        self.assertTrue(np.array_equal(out[140:165, 108:110], orig_rgba[140:165, 108:110]))
        # 2. Occluded-border soft rim inside the completed interior IS sealed and de-reddened.
        self.assertTrue((out[50:130, 98:100, 3] == 255).all())
        self.assertLess(float(out[50:130, 98:100, 0].mean()), 80.0)

    def test_no_ai_pixels_painted_outside_occluded_zone_and_stacked_doc_matches_photo(self):
        # 1. Synthetic 6px AI protrusion into unoccluded visible background next to the occluded seam -> 0 unoccluded pixels painted!
        ch, cw = 180, 220
        body_rgb = np.array([48, 82, 165], np.uint8)
        orig_rgba = np.zeros((ch, cw, 4), np.uint8)
        orig_rgba[40:140, 100:170, :3] = body_rgb
        orig_rgba[40:140, 100:170, 3] = 255
        occ_crop = np.zeros((ch, cw), bool)
        occ_crop[40:140, 30:100] = True
        mark_crop = occ_crop.copy()

        # AI draws the completed left half AND protrudes 6px above y=40 (y=34..40, x=100..150) into unoccluded background!
        gen_rgb = np.full((ch, cw, 3), cp.BG_RGB, np.uint8)
        gen_rgb[40:140, 30:170] = body_rgb
        gen_rgb[34:40, 80:150] = body_rgb

        sheet = np.full((420, 420, 3), cp.BG_RGB, np.uint8)
        sheet[100:100 + ch, 100:100 + cw] = gen_rgb
        placement = {
            'part_idx': 0,
            'name': 'blue box',
            'crop_box': (0, 0, cw, ch),
            'cell_box': (80, 80, 340, 340),
            'placed_box': (100, 100, 100 + cw, 100 + ch),
            'sheet_scale': 1.0,
            'crop_rgba': orig_rgba,
            'crop_occ': occ_crop,
            'clean_mark': mark_crop,
        }
        res = cp.complete_piece_from_sheet(placement, sheet, sheet_size=(420, 420))
        self.assertTrue(res['accepted'], res['reasons'])
        out = res['out_rgba']
        outside_occ = (~occ_crop) & (orig_rgba[..., 3] == 0)
        self.assertEqual(int((out[outside_occ, 3] > 0).sum()), 0)
        self.assertTrue(np.array_equal(out[~occ_crop], orig_rgba[~occ_crop]))

        # 2. Full stacked cg.parts -> cg.complete_parts composite still passes measure_reconstruction even if AI spills outside occ!
        img, _, _, back_box, front_bar = self._scene_with_occluded_box()

        def spilling_handler(args, given):
            reply = _replace_marker_with(given[0], np.array([45, 80, 175], np.uint8))
            # Paint a 16px protrusion of blue strictly above the mint-marker seam (unoccluded visible background), leaving the visible box scale intact.
            small = cv2.resize(given[0][..., :3], (reply.shape[1], reply.shape[0]), interpolation=cv2.INTER_AREA)
            is_mark = np.abs(small.astype(np.int16) - cp.MARK_RGB_MINT.astype(np.int16)).max(axis=-1) < 28
            ys, xs = np.nonzero(is_mark)
            if ys.size:
                y_top = max(0, int(ys.min()) - 16)
                reply[y_top:int(ys.min()), int(xs.min()):int(xs.max()) + 1, :3] = [45, 80, 175]
            return {'ok': True, 'value': {'available': True, 'agreed': True, 'pictures': [{'width': reply.shape[1], 'height': reply.shape[0]}]}}, [np.ascontiguousarray(reply).tobytes()]

        desk = FakeCompleteDesk({'red bar': [front_bar], 'blue box': [back_box]}, complete_handler=spilling_handler)
        with mock.patch.object(link, 'desk', desk):
            before, _ = _quiet(lambda: cg.parts(img, ['red bar', 'blue box', 'the rest']))
            done, _ = _quiet(lambda: cg.complete_parts(before))
        self.assertTrue(done[1].ai_filled, done[1].why)
        recon_ok, recon_reasons, _ = importlib.import_module('cg.part_fill').measure_reconstruction(img, done)
        self.assertTrue(recon_ok, recon_reasons)

    def test_rebuild_parts_preserves_reconstruction_warning_even_when_hidden_part_is_completed(self):
        # 1. No hidden pieces case: prior reconstruction warning stays False and keeps its reason.
        img = np.full((H, W, 4), (120, 130, 140, 255), np.uint8)
        part = cp.Part('box', img.copy(), np.ones((H, W), np.float32), None, True, '', np.zeros((H, W), np.float32), _is_rest=False)
        parts_obj = cp.Parts([part], (H, W), False, 'reconstruction differs on 4% of pixels.', [], photo=img)
        desk = FakeCompleteDesk({})
        with mock.patch.object(link, 'desk', desk):
            out, _ = _quiet(lambda: cg.complete_parts(parts_obj))
        self.assertEqual(len(desk.complete_calls), 0)
        self.assertFalse(out.ok)
        self.assertIn('reconstruction differs', out.why)

        # 2. Hidden part IS completed (ok flips False -> True) while Parts also had a reconstruction warning (both manual Parts and _recon_ok=False)!
        scene_img, _, _, back_box, front_bar = self._scene_with_occluded_box()

        def handler(_args, given):
            reply = _replace_marker_with(given[0], np.array([45, 80, 175], np.uint8))
            return {'ok': True, 'value': {'available': True, 'agreed': True, 'pictures': [{'width': reply.shape[1], 'height': reply.shape[0]}]}}, [np.ascontiguousarray(reply).tobytes()]

        desk2 = FakeCompleteDesk({'red bar': [front_bar], 'blue box': [back_box]}, complete_handler=handler)
        with mock.patch.object(link, 'desk', desk2):
            base, _ = _quiet(lambda: cg.parts(scene_img, ['red bar', 'blue box', 'the rest']))
            # Case A: manually constructed Parts without _recon_ok (Attack B pattern).
            recon_msg = 'With all parts on, hard pixels differ from the photo by up to 40 of 255.'
            manual_parts = cp.Parts(
                [base[0], base[1], base[2]],
                scene_img.shape[:2],
                False,
                f'{recon_msg} {base[1].name}: {base[1].why} {base[2].name}: {base[2].why}',
                [],
                photo=scene_img,
            )
            manual_parts[2].ok = True
            manual_parts[2].why = ''
            manual_parts.why = f'{recon_msg} {base[1].name}: {base[1].why}'
            done_manual, _ = _quiet(lambda: cg.complete_parts(manual_parts))
            self.assertTrue(done_manual[1].ai_filled)
            self.assertTrue(done_manual[1].ok)
            self.assertFalse(done_manual.ok)
            self.assertIn(recon_msg, done_manual.why)

            # Case B: Parts carrying explicit _recon_ok=False from cg.parts.
            flagged_parts = cp.Parts(
                [base[0], base[1]],
                scene_img.shape[:2],
                False,
                f'{recon_msg} {base[1].name}: {base[1].why}',
                [],
                photo=scene_img,
                _recon_ok=False,
                _recon_reasons=[recon_msg],
            )
            done_flagged, _ = _quiet(lambda: cg.complete_parts(flagged_parts))
            self.assertTrue(done_flagged[1].ai_filled)
            self.assertTrue(done_flagged[1].ok)
            self.assertFalse(done_flagged.ok)
            self.assertIn(recon_msg, done_flagged.why)

            # Case C: Clean reconstruction (_recon_ok=True) with only the hidden part -> ok cleanly becomes True after completion.
            clean_parts = cp.Parts(
                [base[0], base[1], manual_parts[2]],
                scene_img.shape[:2],
                False,
                f'{base[1].name}: {base[1].why}',
                [],
                photo=scene_img,
                _recon_ok=True,
            )
            done_clean, _ = _quiet(lambda: cg.complete_parts(clean_parts))
            self.assertTrue(done_clean[1].ai_filled)
            self.assertTrue(done_clean.ok, done_clean.why)
            self.assertEqual(done_clean.why, '')

    def test_partial_why_keeps_completed_sheet_pieces_and_reports_uncompleted_ground(self):
        img, _, _, back_box, front_bar = self._scene_with_occluded_box()

        def partial_handler(_args, given):
            reply = _replace_marker_with(given[0], np.array([45, 80, 175], np.uint8))
            return {
                'ok': True,
                'value': {
                    'available': True,
                    'agreed': True,
                    'by': 'gemini',
                    'usd': 0.9,
                    'pictures': [{'width': reply.shape[1], 'height': reply.shape[0]}],
                    'partialWhy': 'The remaining picture would exceed the spending cap ($1.20), so it was not sent.',
                },
            }, [np.ascontiguousarray(reply).tobytes()]

        desk = FakeCompleteDesk({'red bar': [front_bar], 'blue box': [back_box]}, complete_handler=partial_handler)
        with mock.patch.object(link, 'desk', desk):
            res, _ = _quiet(lambda: cg.parts(img, ['red bar', 'blue box', 'the rest']))
            done, _ = _quiet(lambda: cg.complete_parts(res, ground=True))
        self.assertTrue(done[1].ai_filled)
        self.assertFalse(done[2].ai_filled)
        self.assertIn('spending cap ($1.20)', done[2].why)
        self.assertIn('spending cap ($1.20)', done.why)

    def test_long_piece_name_is_truncated_cleanly_for_tool_call(self):
        img, _, _, back_box, front_bar = self._scene_with_occluded_box()
        long_name = ('blue suitcase ' * 250).strip()  # > 3,000 chars
        desk = FakeCompleteDesk({'red bar': [front_bar], 'blue box': [back_box]})
        with mock.patch.object(link, 'desk', desk):
            res, _ = _quiet(lambda: cg.parts(img, ['red bar', 'blue box', 'the rest']))
            res[1].name = long_name
            _quiet(lambda: cg.complete_parts(res, ground=True))
        self.assertEqual(len(desk.complete_calls), 1)
        args = desk.complete_calls[0][0]
        self.assertLessEqual(len(args['pieces'][0]), 200)
        self.assertLessEqual(len(args['sheetWords']), 8000)
        self.assertLessEqual(len(args['groundWords']), 8000)

    def test_real_cg_parts_soft_front_edge_seals_seam_without_crack_and_cleans_soft_rim(self):
        # Realistic cg.parts output: feathered front red scarf over dark bag where orig_soft and _occluded are disjoint.
        sh, sw = 200, 240
        rng = np.random.default_rng(7)
        bg = np.clip(210 + rng.normal(0, 4, (sh, sw, 3)), 0, 255).astype(np.uint8)
        bag_rgb = np.clip(40 + rng.normal(0, 6, (sh, sw, 3)), 0, 255).astype(np.uint8)
        scarf_rgb = np.clip(np.array([210, 30, 30])[None, None, :] + rng.normal(0, 4, (sh, sw, 3)), 0, 255).astype(np.uint8)

        bag_mask = np.zeros((sh, sw), np.float32)
        bag_mask[40:160, 108:190] = 1.0
        bag_mask[135:160, 40:190] = 1.0
        bag_mask = cv2.GaussianBlur(bag_mask, (5, 5), 1.0)
        scarf_mask = np.zeros((sh, sw), np.float32)
        scarf_mask[20:136, 20:107] = 1.0
        scarf_mask = cv2.GaussianBlur(scarf_mask, (7, 7), 1.5)

        comp = bg.astype(np.float32)
        comp = bag_rgb * bag_mask[..., None] + comp * (1.0 - bag_mask[..., None])
        comp = scarf_rgb * scarf_mask[..., None] + comp * (1.0 - scarf_mask[..., None])
        photo = np.dstack([np.clip(np.rint(comp), 0, 255).astype(np.uint8), np.full((sh, sw), 255, np.uint8)])

        def handler(_args, given):
            sheet = given[0][..., :3].copy()
            is_mark = np.abs(sheet.astype(np.int16) - cp.MARK_RGB_MINT.astype(np.int16)).max(axis=-1) < 28
            sheet[is_mark] = [40, 40, 40]
            reply = np.dstack([sheet, np.full(sheet.shape[:2], 255, np.uint8)])
            return {'ok': True, 'value': {'available': True, 'agreed': True, 'pictures': [{'width': reply.shape[1], 'height': reply.shape[0]}]}}, [np.ascontiguousarray(reply).tobytes()]

        desk = FakeCompleteDesk({'red scarf': [scarf_mask], 'dark bag': [bag_mask]}, complete_handler=handler)
        with mock.patch.object(link, 'desk', desk):
            before, _ = _quiet(lambda: cg.parts(photo, ['red scarf', 'dark bag', 'the rest'], fill='none'))
            done, _ = _quiet(lambda: cg.complete_parts(before))

        bag_before, bag_after = before[1], done[1]
        self.assertTrue(bag_after.ai_filled, bag_after.why)
        orig_soft = (bag_before.img[..., 3] > 0) & (bag_before.img[..., 3] < 255)
        # Confirm real cg.parts precondition: soft border pixels are disjoint from _occluded (t_live == 0).
        self.assertEqual(int((orig_soft & bag_before._occluded).sum()), 0)
        # 1. Solid real pixels stay bit-exact.
        true_photo = _shown(bag_before.img, photo)
        self.assertTrue(np.array_equal(bag_after.img[true_photo], bag_before.img[true_photo]))
        self._check_stack(photo, before, done)
        # 2. Occluded-seam interior strip has zero transparent crack pixels.
        seam_strip = bag_after.img[60:130, 90:130, 3]
        self.assertEqual(int((seam_strip < 255).sum()), 0)
        # 3. Occluded-seam soft border pixels WERE actually cleaned by _clean_soft_border_rim (not dead code).
        soft_changed = int((bag_after.img[orig_soft] != bag_before.img[orig_soft]).any(axis=-1).sum())
        self.assertGreater(soft_changed, 50)
        # 4. Clean non-occluded outer AA edge on the far right side (x=185..195) stays bit-exact.
        self.assertTrue(np.array_equal(bag_after.img[50:150, 185:195], bag_before.img[50:150, 185:195]))

    def test_strip_that_neither_mask_took_is_filled_and_whiter_paper_is_not(self):
        sh, sw = 220, 280
        rng = np.random.default_rng(5)
        tex = lambda rgb, n: np.clip(np.asarray(rgb)[None, None, :] + rng.normal(0, n, (sh, sw, 3)), 0, 255).astype(np.uint8)
        bag, scarf = np.zeros((sh, sw), np.float32), np.zeros((sh, sw), np.float32)
        bag[50:190, 60:230] = 1.0
        scarf[20:160, 30:130] = 1.0
        photo = np.dstack([np.where(scarf[..., None] > 0, tex((200, 40, 40), 4), np.where(bag[..., None] > 0, tex((45, 48, 52), 5), tex((120, 170, 130), 4))), np.full((sh, sw), 255, np.uint8)]).astype(np.uint8)
        # Both masks stop short of each other, as two cut-outs do: the strip x=125..135 is in neither over most of the height.
        scarf_mask, bag_mask = scarf.copy(), bag.copy()
        scarf_mask[:, 125:] = 0.0
        bag_mask[:160, :136] = 0.0
        scarf_mask = cv2.GaussianBlur(scarf_mask, (5, 5), 1.0)

        def handler(_args, given):
            sheet = given[0][..., :3].copy()
            is_mark = np.abs(sheet.astype(np.int16) - cp.MARK_RGB_MINT.astype(np.int16)).max(axis=-1) < 28
            sheet[is_mark] = [45, 48, 52]
            ys, xs = np.nonzero(is_mark)
            # The model ends the bag short of the marker and leaves that ground whiter than it got it.
            edge = int(xs.min() + 0.4 * (xs.max() - xs.min()))
            sheet[int(ys.min()):int(ys.max()) + 1, int(xs.min()):edge] = 253
            reply = np.dstack([sheet, np.full(sheet.shape[:2], 255, np.uint8)])
            return {'ok': True, 'value': {'available': True, 'agreed': True, 'pictures': [{'width': reply.shape[1], 'height': reply.shape[0]}]}}, [np.ascontiguousarray(reply).tobytes()]

        desk = FakeCompleteDesk({'red scarf': [scarf_mask], 'dark bag': [bag_mask]}, complete_handler=handler)
        with mock.patch.object(link, 'desk', desk):
            before, _ = _quiet(lambda: cg.parts(photo, ['red scarf', 'dark bag', 'the rest'], fill='none'))
            done, _ = _quiet(lambda: cg.complete_parts(before))
        was, now = before[1].img, done[1].img
        self.assertTrue(done[1].ai_filled, done[1].why)
        solid = _shown(was, photo)
        self.assertTrue(np.array_equal(now[solid], was[solid]))
        self._check_stack(photo, before, done)
        self.assertEqual(int((now[56:150, 112:145, 3] < 255).sum()), 0)
        self.assertEqual(int(((now[..., 3] > 0) & (now[..., :3].min(axis=-1) > 200)).sum()), 0)
        # Ground that the photo shows stays seen: nothing is made above or below the bag beside the scarf.
        self.assertEqual(int((now[:46, 130:, 3] > 0).sum() + (now[194:, 130:, 3] > 0).sum()), 0)

    def test_one_front_over_two_pieces_keeps_the_photo_and_hides_no_part_between(self):
        sh, sw = 220, 300
        rng = np.random.default_rng(4)
        flat = lambda rgb: np.clip(np.asarray(rgb)[None, None, :] + rng.normal(0, 4, (sh, sw, 3)), 0, 255).astype(np.float32)
        box = lambda y0, y1, x0, x1: cv2.GaussianBlur(np.pad(np.ones((y1 - y0, x1 - x0), np.float32), ((y0, sh - y1), (x0, sw - x1))), (5, 5), 1.1)
        scarf, near, far = box(30, 150, 90, 190), box(70, 200, 130, 250), box(20, 180, 30, 160)
        rgb = flat((120, 170, 130))
        for color, mask in (((60, 80, 150), far), ((50, 48, 46), near), ((200, 40, 40), scarf)):
            rgb = flat(color) * mask[..., None] + rgb * (1 - mask[..., None])
        photo = np.dstack([np.clip(np.rint(rgb), 0, 255).astype(np.uint8), np.full((sh, sw), 255, np.uint8)])

        def paint(sheet, mark):
            left = np.arange(sheet.shape[1])[None, :] < sheet.shape[1] // 2
            sheet[mark & left], sheet[mark & ~left] = (50, 48, 46), (60, 80, 150)

        desk = FakeCompleteDesk({'scarf': [scarf], 'bag': [near], 'case': [far]}, complete_handler=_sheet_reply(paint))
        with mock.patch.object(link, 'desk', desk):
            before, _ = _quiet(lambda: cg.parts(photo, ['scarf', 'bag', 'case', 'the rest'], fill='none'))
            done, _ = _quiet(lambda: cg.complete_parts(before))
        self.assertEqual([one.ai_filled for one in done], [False, True, True, False])
        self._check_stack(photo, before, done)
        self.assertIn('scarf with its seam', [one['name'] for one in done.doc._groups])
        # The scarf and its seam away: the bag is whole above the case, and no seam of the scarf is left on it.
        bag = done[1].img
        self.assertEqual(int((bag[80:190, 140:240, 3] < 255).sum()), 0)
        self.assertLess(int(bag[80:190, 140:240, 0].max()), 110)
        alone = _stack([done[1].img, done[2].img], (sh, sw))
        self.assertTrue(np.array_equal(alone[80:190, 140:240], bag[80:190, 140:240]))

    def test_layers_that_no_longer_give_the_photo_are_told(self):
        img, _, _, back_box, front_bar = self._scene_with_occluded_box()
        desk = FakeCompleteDesk({'red bar': [cv2.GaussianBlur(front_bar, (7, 7), 1.5)], 'blue box': [back_box]}, complete_handler=_sheet_reply(lambda sheet, mark: sheet.__setitem__(mark, (45, 80, 175))))
        with mock.patch.object(link, 'desk', desk), mock.patch.object(cp, 'keep_photo_at_seams', lambda *_: None):
            before, _ = _quiet(lambda: cg.parts(img, ['red bar', 'blue box', 'the rest']))
            done, _ = _quiet(lambda: cg.complete_parts(before))
        self.assertTrue(before._recon_ok)
        self.assertTrue(done[1].ai_filled)
        self.assertFalse(done.ok)
        self.assertIn('differ from the photo', done.why)

    def test_white_tag_shut_in_by_the_made_side_stays_and_an_opening_does_not(self):
        ch, cw = 180, 220
        part = np.zeros((ch, cw, 4), np.uint8)
        part[30:150, 110:190] = (30, 42, 70, 255)
        hidden = np.zeros((ch, cw), bool)
        hidden[30:150, 30:110] = True
        sheet = np.full((420, 420, 3), cp.BG_RGB, np.uint8)
        made = sheet[100:100 + ch, 100:100 + cw]
        made[30:150, 30:190] = (30, 42, 70)
        made[75:105, 45:65] = 248
        made[75:105, 78:98] = cp.BG_RGB + 3
        res = cp.complete_piece_from_sheet({
            'part_idx': 0, 'name': 'navy bag', 'crop_box': (0, 0, cw, ch), 'cell_box': (80, 80, 340, 340), 'placed_box': (100, 100, 100 + cw, 100 + ch),
            'sheet_scale': 1.0, 'crop_rgba': part, 'crop_occ': hidden, 'clean_mark': hidden.copy(),
        }, sheet, sheet_size=(420, 420))
        self.assertTrue(res['accepted'], res['reasons'])
        alpha = res['out_rgba'][..., 3]
        self.assertEqual(int((alpha[75:105, 45:65] < 255).sum()), 0)
        self.assertEqual(int((alpha[78:102, 81:95] > 0).sum()), 0)

    def test_ground_of_the_same_dark_color_beside_a_corner_is_not_taken(self):
        solid, covered = np.zeros((200, 240), bool), np.zeros((200, 240), bool)
        solid[60:160, 100:180] = True
        covered[20:160, 20:95] = True
        rgb = np.full((200, 240, 3), 60, np.uint8)
        rgb[solid], rgb[covered] = 40, (200, 30, 30)
        may = cp._fillable(solid, covered, rgb)
        self.assertEqual(int((may & ~covered)[:58].sum()), 0)
        self.assertTrue(may[62:158, 95:100].all())

    def test_parts_without_a_photo_are_judged_by_their_own_stack(self):
        img, _, _, back_box, front_bar = self._scene_with_occluded_box()
        desk = FakeCompleteDesk({'red bar': [front_bar], 'blue box': [back_box]}, complete_handler=_sheet_reply(lambda sheet, mark: sheet.__setitem__(mark, (45, 80, 175))))
        with mock.patch.object(link, 'desk', desk):
            before, _ = _quiet(lambda: cg.parts(img, ['red bar', 'blue box', 'the rest']))
            before._photo = None
            done, _ = _quiet(lambda: cg.complete_parts(before))
        self.assertTrue(done[1].ai_filled, done[1].why)
        self._check_stack(img, before, done)


if __name__ == '__main__':
    unittest.main()
