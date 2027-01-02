"""What cg does without the app. Run: desktop/python/test.sh"""
import contextlib
import io
import os
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import numpy as np
from PIL import Image
from psd_tools import PSDImage

import cg
from cg import coloring
from cg.coloring import _burnt


class Burnt(unittest.TestCase):
    def test_white_that_had_run_out_over_a_side_is_told_when_it_gets_dark_and_a_gleam_a_logo_or_a_white_print_is_not(self):
        light = np.tile(np.linspace(150, 330, 100).clip(0, 255), (100, 1))
        ball, navy, whole = (np.dstack([plane] * 3 + [np.full((100, 100), 255)]).astype(np.uint8) for plane in (light, light / 4, np.full((100, 100), 255)))
        mask = np.ones((100, 100), np.float32)
        self.assertIn('burnt out to white', _burnt(ball, navy, mask))
        self.assertEqual(_burnt(ball, ball, mask), '')
        self.assertEqual(_burnt(whole, navy, mask), '')
        gleam = np.minimum(ball, 220)
        gleam[40:60, 40:60] = 255
        self.assertEqual(_burnt(gleam, navy, mask), '')


class OnlyTheThing(unittest.TestCase):
    def test_the_app_gets_the_thing_with_some_ground_and_not_the_whole_photo(self):
        img, mask = np.full((900, 1200, 4), 255, np.uint8), np.zeros((900, 1200), np.float32)
        img[..., :3], mask[400:460, 500:600] = np.random.default_rng(2).integers(60, 200, (900, 1200, 1)), 1
        sent = []

        def app(name, how, pictures):
            sent.append(pictures[0].shape)
            part = pictures[0].copy()
            part[..., :3] //= 2
            return {}, (part.tobytes(),)
        with mock.patch.object(coloring, 'asked', app):
            out = cg.recolor(img, mask, '#1b2a4f')
        self.assertLess(sent[0][0] * sent[0][1], 200 * 200 + 1)
        np.testing.assert_array_equal(out[420, 520, :3], img[420, 520, :3] // 2)
        np.testing.assert_array_equal(out[:300], img[:300])
        np.testing.assert_array_equal(out[:, 700:], img[:, 700:])


class Prints(unittest.TestCase):
    """again() stands for the app: it takes what a thing has of light, and words on it count as its light."""

    @staticmethod
    def kept(thing, word, color, weave=0.0, label=None, lamp=0.0, specks=0):
        import cv2
        from cg import print_kept
        rows, columns = np.mgrid[:240, :320].astype(np.float32)
        letters = np.zeros((240, 320), np.uint8)
        cv2.putText(letters, 'OAT 5', (60, 140), cv2.FONT_HERSHEY_SIMPLEX, 2, 255, 9, cv2.LINE_AA)
        letters = letters / np.float32(255)
        light = (0.94 + 0.06 * np.sin(columns / 50 + rows / 90)) * (1 + weave * cv2.GaussianBlur(np.random.default_rng(5).standard_normal((240, 320)).astype(np.float32), (0, 0), 1.2) * 4)
        img = np.full((240, 320, 4), 255, np.uint8)
        under = np.full((240, 320, 3), thing, np.float32)
        # A lamp at the left: there the thing is nearly as light as the words.
        light = light * (1 + lamp * np.exp(-columns / 70))
        if label:
            under[70:170, 40:280] = label
        for x, y in np.random.default_rng(7).integers((12, 12), (308, 228), (specks, 2)):
            cv2.circle(under, (int(x), int(y)), 2, (120, 70, 30), -1)
        img[..., :3] = np.clip(((1 - letters[..., None]) * under + letters[..., None] * np.float32(word)) * light[..., None], 0, 255)
        mask = np.zeros((240, 320), np.float32)
        mask[10:230, 10:310] = 1

        def again(photo):
            out = photo.copy()
            out[..., :3] = np.where(mask[..., None] > 0, np.clip(np.float32(color) * (photo[..., :3].mean(2, keepdims=True) / np.mean(thing)), 0, 255), photo[..., :3]).astype(np.uint8)
            return out
        got = print_kept.keep(img, mask, again(img), again)
        return img, again(img), got, letters

    def test_white_words_on_a_pale_gray_box_stay_white_when_it_gets_navy(self):
        img, plain, got, letters = self.kept((205, 205, 200), (238, 238, 235), (27, 42, 79))
        core, beside = letters > 0.99, letters == 0
        self.assertEqual(got.lost, [])
        self.assertLess(np.abs(got.out[core].astype(int) - img[core]).max(), 12)
        self.assertLess(np.abs(got.out[beside].astype(int) - plain[beside]).max(), 12)

    def test_no_fleck_of_the_old_linen_stays_beside_white_words_on_it(self):
        img, plain, got, letters = self.kept((205, 178, 140), (240, 240, 238), (27, 42, 79), weave=0.07)
        beside = letters == 0
        self.assertEqual(got.lost, [])
        self.assertGreater(np.median(got.out[letters > 0.99]), 200)
        self.assertLess(int((np.abs(got.out[beside].astype(int) - plain[beside]).max(1) > 90).sum()), 40)

    def test_a_white_label_with_dark_words_on_it_stays_a_white_label(self):
        img, plain, got, letters = self.kept((205, 185, 150), (30, 40, 80), (160, 24, 34), label=(244, 244, 242))
        on_label = np.zeros(letters.shape, bool)
        on_label[74:166, 44:276] = True
        self.assertEqual(got.lost, [])
        self.assertLess(np.abs(got.out[on_label].astype(int) - img[on_label]).max(), 14)
        self.assertLess(np.abs(got.out[20:60, 40:280].astype(int) - plain[20:60, 40:280]).max(), 12)

    def test_a_word_on_coarse_linen_comes_back_with_every_letter(self):
        for lamp in (0, 0.2):
            _, _, got, letters = self.kept((205, 178, 140), (228, 228, 226), (27, 42, 79), weave=0.07, lamp=lamp)
            self.assertEqual(got.lost, [])
            self.assertGreater((got.out[letters > 0.99][:, :3].min(1) > 150).mean(), 0.97)

    def test_a_word_on_a_speckled_mug_is_told_and_one_on_a_plain_mug_is_not(self):
        from cg import print_kept
        for specks in (0, 90):
            _, _, got, letters = self.kept((205, 190, 165), (244, 244, 242), (27, 42, 79), specks=specks)
            words = print_kept.said(got.lost, got.speckled)
            self.assertEqual(bool(words), specks > 0)
        self.assertEqual(len([*got.lost, *got.speckled]), 1)
        rows, columns = np.nonzero(letters > 0.5)
        self.assertLess(np.abs(np.subtract([*got.lost, *got.speckled][0], (columns.min(), rows.min(), columns.max() + 1, rows.max() + 1))).max(), 16)

    def test_gold_words_on_a_white_label_keep_no_rim_of_the_new_black(self):
        img, _, got, letters = self.kept((168, 168, 165), (176, 128, 42), (26, 26, 28), label=(251, 251, 248))
        on_label = np.zeros(letters.shape, bool)
        on_label[74:166, 44:276] = True
        self.assertEqual(got.lost, [])
        self.assertLess(np.abs(got.out[on_label].astype(int) - img[on_label]).max(), 20)

    def test_black_words_that_sink_into_a_new_black_are_told_with_their_place(self):
        from cg import print_kept
        _, plain, got, letters = self.kept((225, 225, 220), (35, 35, 35), (20, 20, 22))
        np.testing.assert_array_equal(got.out, plain)
        rows, columns = np.nonzero(letters > 0.5)
        self.assertEqual(len(got.lost), 1)
        self.assertLess(np.abs(np.subtract(got.lost[0], (columns.min(), rows.min(), columns.max() + 1, rows.max() + 1))).max(), 5)
        self.assertIn(str(got.lost[0]), print_kept.said(got.lost))

    def test_words_that_stay_readable_are_left_alone_and_nothing_is_said(self):
        _, plain, got, _ = self.kept((225, 225, 220), (35, 35, 35), (230, 200, 90))
        np.testing.assert_array_equal(got.out, plain)
        self.assertEqual(got.lost, [])


class Files(unittest.TestCase):
    def setUp(self):
        self.was, self.at = os.getcwd(), tempfile.TemporaryDirectory()
        os.chdir(self.at.name)

    def tearDown(self):
        os.chdir(self.was)
        self.at.cleanup()

    def test_a_picture_comes_back_as_it_was_saved(self):
        img = np.random.default_rng(1).integers(0, 256, (9, 14, 4), np.uint8)
        for name in ('a.png', 'a.tif'):
            np.testing.assert_array_equal(cg.open(cg.save(img, name)), img)

    def test_a_photo_on_its_side_is_opened_upright(self):
        exif = Image.Exif()
        exif[0x0112] = 6
        Image.new('RGB', (30, 20), (200, 10, 10)).save('side.jpg', exif=exif)
        self.assertEqual(cg.open('side.jpg').shape, (30, 20, 4))

    def test_sixteen_bits_keep_their_light(self):
        Image.fromarray(np.full((5, 5), 32896, np.uint16)).save('deep.png')
        self.assertEqual(cg.open('deep.png')[0, 0].tolist(), [128, 128, 128, 255])

    def test_gray_in_any_depth_is_upright_and_as_light_as_it_was(self):
        exif, light = Image.Exif(), np.linspace(0, 255, 600).reshape(20, 30).round()
        exif[0x0112] = 6
        for name, deep in (('deep.png', (light * 257).astype(np.uint16)), ('deep.tif', (light * 257).astype(np.uint16)), ('plain.tif', light.astype(np.uint8)), ('whole.tif', (light * 257).astype(np.int32)), ('share.tif', (light / 255).astype(np.float32)), ('float.tif', light.astype(np.float32))):
            with self.subTest(name):
                Image.fromarray(deep).save(name, exif=exif)
                np.testing.assert_allclose(cg.open(name)[..., 0], np.rot90(light, -1), atol=1)

    def test_a_layered_file_with_damaged_layers_still_gives_its_finished_picture_and_says_where_that_costs_something(self):
        # Only where the finished picture has clear ground are the layers needed for its true colors.
        for channels, costs in ((3, False), (4, True)):
            values = np.random.default_rng(1).integers(0, 256, (20, 30, channels), np.uint8)
            values[..., 3:] = 255
            flat = Image.fromarray(values)
            file = PSDImage.frompil(flat)
            file.create_pixel_layer(flat.convert('RGBA'), name='One')
            file.save('whole.psd')
            whole = Path('whole.psd').read_bytes()
            self.assertEqual((whole.count(b'8BIMnorm'), whole[13]), (1, channels))
            Path('damaged.psd').write_bytes(whole.replace(b'8BIMnorm', b'8BxMnorm'))
            for name, said in (('whole.psd', ''), ('damaged.psd', 'the layers of damaged.psd are damaged' if costs else '')):
                with self.subTest(name, channels=channels), contextlib.redirect_stdout(io.StringIO()) as told:
                    np.testing.assert_array_equal(cg.open(name)[..., :3], values[..., :3])
                    self.assertEqual(told.getvalue().count('\n'), 1 if said else 0)
                    self.assertIn(said, told.getvalue())
        Path('ends.psd').write_bytes(whole[:-20])
        with self.assertRaisesRegex(cg.WrongCall, "'ends.psd' is damaged, or no layered file"):
            cg.open('ends.psd')
        Path('none.psd').write_bytes(whole[:20])
        with self.assertRaisesRegex(cg.WrongCall, "'none.psd' is damaged, or no layered file"):
            cg.open('none.psd')

    def test_see_through_parts_are_white_in_a_jpg(self):
        cg.save(np.zeros((16, 16, 4), np.uint8), 'clear.jpg')
        self.assertGreater(cg.open('clear.jpg')[..., :3].min(), 250)

    def test_a_wrong_name_or_picture_is_told_with_help(self):
        img = np.zeros((4, 4, 4), np.uint8)
        for given in ((img, '../a.png'), (img, 'a.exe'), (img[..., :2], 'a.png'), (img * np.nan, 'a.png'), (np.zeros((0, 4, 4), np.uint8), 'a.png'), (np.full((4, 4), 9e4), 'a.png'), (np.full((4, 4), 'x'), 'a.png'), ([1, 2], 'a.png')):
            with self.assertRaisesRegex(cg.WrongCall, 'A plain name without a folder'):
                cg.save(*given)


class StripMix(unittest.TestCase):
    def test_lay_and_shadow_strips_match_whole_frame_to_the_byte(self):
        import cv2
        from cg import laying, shadows

        def whole_mixed(thing, ground):
            through = 1 - thing[..., 3:]
            ground_covers = ground[..., 3:] * through
            covers = thing[..., 3:] + ground_covers
            colors = (thing[..., :3] + ground[..., :3] * ground_covers) / np.maximum(covers, 1e-6)
            return np.rint(np.clip(np.dstack([colors, covers]), 0, 1) * 255).astype(np.uint8)

        rng = np.random.default_rng(17)
        h, w = laying.STRIP + 37, 90
        for opaque in (True, False):
            ground = rng.integers(0, 256, (h, w, 4), np.uint8)
            if opaque:
                ground[..., 3] = 255
            cut = rng.integers(0, 256, (h, w, 4), np.uint8)
            cut[:12, :, 3] = 0
            cut[-12:, :, 3] = 0
            cut[:, :8, 3] = 0
            cut[:, -8:, 3] = 0
            # Whole-frame reference for scale=1 and scale=0.75
            left, top, wide, high = cv2.boundingRect((cut[..., 3] > 0).astype(np.uint8))
            box = cg.edges.box_of(cut[..., 3] / np.float32(255))
            for scale, at in ((1, None), (1, (-15, 19)), (0.75, (7, -11))):
                part = cv2.copyMakeBorder(cut[top:top + high, left:left + wide], 2, 2, 2, 2, cv2.BORDER_CONSTANT).astype(np.float32) / 255
                part[..., :3] *= part[..., 3:]
                if scale != 1:
                    size = max(1, round(part.shape[1] * scale)), max(1, round(part.shape[0] * scale))
                    part = np.clip(cv2.resize(part, size, interpolation=cv2.INTER_AREA), 0, 1)
                    part[..., :3] = np.minimum(part[..., :3], part[..., 3:])
                px, py = box[:2] if at is None else at
                x0, y0 = px + round((left - 2 - box[0]) * scale), py + round((top - 2 - box[1]) * scale)
                x1, y1 = min(w, x0 + part.shape[1]), min(h, y0 + part.shape[0])
                seen = part[max(0, -y0):y1 - y0, max(0, -x0):x1 - x0]
                ref, spot = ground.copy(), (slice(max(0, y0), y1), slice(max(0, x0), x1))
                ref[spot] = np.where(seen[..., 3:] > 0, whole_mixed(seen, ground[spot].astype(np.float32) / 255), ground[spot])
                got = np.asarray(cg.lay(cut, ground, at=at, scale=scale))
                np.testing.assert_array_equal(got, ref)
            # Whole-frame reference for shadow darkening
            layer = (rng.random((h, w)) * 0.6).astype(np.float32)
            layer[:10, :] = 0
            dark = (layer, 0, 0, (10, 10, w - 10, h - 10))
            got_s, _ = shadows._darkened(ground, dark, (10, 10), (10, 10, w - 10, h - 10), 1.0)
            part_s, sx0, sy0, _ = shadows._inside(layer, 0, 0, [10, 10, w - 10, h - 10], (h, w))
            sy1, sx1 = sy0 + part_s.shape[0], sx0 + part_s.shape[1]
            ref_s, under = ground.copy(), ground[sy0:sy1, sx0:sx1]
            if not opaque:
                ref_s[sy0:sy1, sx0:sx1] = np.where(part_s[..., None] > 0, whole_mixed(np.dstack([np.zeros((*part_s.shape, 3), np.float32), part_s]), under.astype(np.float32) / 255), under)
            else:
                grain = np.random.default_rng(1).random(part_s.shape, np.float32)[..., None]
                ref_s[sy0:sy1, sx0:sx1, :3] = np.where(part_s[..., None] > 0, np.minimum(255, np.floor(under[..., :3] * (1 - part_s[..., None]) + grain)), under[..., :3]).astype(np.uint8)
            np.testing.assert_array_equal(got_s, ref_s)


class Masks(unittest.TestCase):
    def test_is_place_rejects_zero_and_multi_dimensional_arrays_and_keeps_valid_boxes(self):
        from cg.masks import each_of, is_place

        for valid in ([1, 2, 3, 4], (1.0, 2, 3.5, 4), np.array([1, 2, 3, 4]), np.array([1.0, 2.5, 3.0, 4.5])):
            with self.subTest(valid=valid):
                self.assertTrue(is_place(valid))
        for invalid in (
            np.array(1),
            np.array(1.5),
            np.zeros((4, 2)),
            np.zeros((4, 4)),
            np.array([True, False, True, False]),
            (True, 0, 1, 2),
            [1, 2, 3],
            '1234',
            None,
        ):
            with self.subTest(invalid=invalid):
                self.assertFalse(is_place(invalid))
        self.assertEqual(each_of([np.array(1)]), [np.array(1)])


if __name__ == '__main__':
    unittest.main()
