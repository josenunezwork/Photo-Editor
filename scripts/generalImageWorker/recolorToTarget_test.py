"""Behaviour of recolor_to_target on a shaded synthetic surface.

Run with host python3 (NumPy/SciPy): python3 -I scripts/generalImageWorker/recolorToTarget_test.py
"""
import hashlib
import os
import unittest

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
NS = {}
# The host ships refine_mask_edges with this helper (pythonPreludes HELPER_DEPENDENCIES), in the same globals.
for name in ("refineMaskEdges.py", "recolorToTarget.py"):
    path = os.path.join(HERE, name)
    exec(compile(open(path, encoding="utf-8").read(), path, "exec"), NS)
recolor, de2000, lab = NS["recolor_to_target"], NS["_rct_de2000"], NS["_rct_lab"]

H, W = 120, 160


def surface():
    image = np.zeros((H, W, 4), np.uint8)
    image[..., :3] = (200, 200, 200)
    image[..., 3] = 255
    mask = np.zeros((H, W), bool)
    mask[20:100, 30:130] = True
    shade = np.linspace(0.6, 1.1, 100)[None, :]
    red = np.stack([np.clip(170 * shade, 0, 255), np.clip(40 * shade, 0, 255), np.clip(45 * shade, 0, 255)], axis=-1)
    image[20:100, 30:130, :3] = np.broadcast_to(red, (80, 100, 3)).astype(np.uint8)
    return image, mask


class RecolorToTarget(unittest.TestCase):
    def test_ciede2000_reference_pairs(self):
        # Sharma, Wu and Dalal (2005) test data.
        pairs = [((50.0, 2.6772, -79.7751), (50.0, 0.0, -82.7485), 2.0425), ((50.0, 2.5, 0.0), (73.0, 25.0, -18.0), 27.1492), ((60.2574, -34.0099, 36.2677), (60.4626, -34.1751, 39.4387), 1.2644)]
        for a, b, expected in pairs:
            self.assertAlmostEqual(float(de2000(np.array(a), np.array(b))), expected, places=3)

    def test_lands_on_the_swatch_and_keeps_shading(self):
        image, mask = surface()
        target = (30, 70, 160)
        result = recolor(image, mask, target)
        m = result["measurements"]
        self.assertGreater(m["deltaE2000Before"], 30)
        self.assertLess(m["deltaE2000After"], 2.0)
        self.assertEqual(m["recoloredPixels"], 80 * 100)
        pixels = result["pixels"]
        # The left of the surface was darker than the right, and still is, by the same luminance ratio.
        self.assertLess(int(pixels[60, 35].sum()), int(pixels[60, 125].sum()))
        luma = lambda rgb: float(NS["_rct_linear"](rgb) @ NS["_rct_LUMA"])
        self.assertAlmostEqual(luma(pixels[60, 35, :3]) / luma(pixels[60, 125, :3]), luma(image[60, 35, :3]) / luma(image[60, 125, :3]), delta=0.03)
        self.assertEqual(m["gamutClippedFraction"], 0.0)
        self.assertGreater(int(pixels[60, 80, 2]), int(pixels[60, 80, 0]))

    def test_changes_nothing_outside_the_mask_or_in_alpha(self):
        image, mask = surface()
        pixels = recolor(image, mask, (30, 70, 160))["pixels"]
        self.assertTrue((pixels[~mask] == image[~mask]).all())
        self.assertTrue((pixels[..., 3] == image[..., 3]).all())

    def test_keeping_lightness_moves_hue_only(self):
        image, mask = surface()
        result = recolor(image, mask, (30, 70, 160), match_lightness=False)
        before = np.median(lab(image[..., :3][mask]), axis=0)
        after = np.median(lab(result["pixels"][..., :3][mask]), axis=0)
        self.assertAlmostEqual(float(before[0]), float(after[0]), delta=1.5)
        self.assertEqual(result["measurements"]["lightnessMatched"], 0)
        self.assertLess(result["measurements"]["deltaE2000After"], 3.0)

    def test_leaves_labels_and_lettering_on_the_surface_as_they_were(self):
        image, mask = surface()
        image[40:52, 50:90, :3] = (245, 245, 242)   # a white number plate
        image[44:48, 55:85, :3] = (20, 20, 22)      # dark numerals on it
        image[70:76, 100:106, :3] = (150, 152, 155)  # a chrome lock
        result = recolor(image, mask, (30, 70, 160))
        pixels = result["pixels"]
        for y, x in ((41, 51), (46, 60), (72, 102)):
            self.assertTrue((pixels[y, x] == image[y, x]).all(), (y, x))
        self.assertGreater(int(pixels[60, 80, 2]), int(pixels[60, 80, 0]))
        self.assertLess(result["measurements"]["deltaE2000After"], 2.0)
        self.assertGreater(result["measurements"]["detailPixelsKept"], 300)
        everything = recolor(image, mask, (30, 70, 160), keep_details=False)
        self.assertFalse((everything["pixels"][41, 51] == image[41, 51]).all())
        self.assertEqual(everything["measurements"]["detailPixelsKept"], 0)

    def test_grows_into_a_rim_and_holes_of_the_surface_colour_and_nowhere_else(self):
        image, panel = surface()
        # A segmentation mask two pixels short of the panel edge, with a hole in it.
        short = np.zeros((H, W), bool)
        short[22:98, 32:128] = True
        short[50:56, 60:66] = False
        result = recolor(image, short, (30, 70, 160), feather_px=0.0)
        pixels = result["pixels"]
        blue = pixels[..., 2].astype(int) > pixels[..., 0].astype(int)
        self.assertTrue(blue[panel].all(), "the rim and the hole are recoloured too")
        self.assertTrue((pixels[~panel] == image[~panel]).all(), "the backdrop is not the surface colour and is untouched")
        self.assertEqual(result["measurements"]["grownPixels"], int(panel.sum() - short.sum()))
        # Refinement and growth agree on this seam: with the default feather the refined result is the unrefined one.
        seam = recolor(image, short, (30, 70, 160))["pixels"]
        self.assertTrue((seam == recolor(image, short, (30, 70, 160), refine_edges=False)["pixels"]).all())
        strict = recolor(image, short, (30, 70, 160), grow_px=0, refine_edges=False)
        self.assertTrue((strict["pixels"][~short] == image[~short]).all())
        self.assertEqual(strict["measurements"]["grownPixels"], 0)

    def test_refined_edges_reach_the_surface_edge_without_growth_and_stay_near_the_mask(self):
        image, panel = surface()
        short = np.zeros((H, W), bool)
        short[22:98, 32:128] = True  # two pixels short of the panel on every side
        blue = lambda r: r["pixels"][..., 2].astype(int) > r["pixels"][..., 0].astype(int)
        rim = panel & ~short
        refined = recolor(image, short, (30, 70, 160), grow_px=0, feather_px=0.0)
        self.assertEqual(refined["measurements"]["edgesRefined"], 1)
        self.assertGreater(float(blue(refined)[rim].mean()), 0.9, "the edge moved onto the panel's own edge")
        self.assertTrue((refined["pixels"][~panel] == image[~panel]).all(), "the backdrop is untouched")
        plain = recolor(image, short, (30, 70, 160), grow_px=0, feather_px=0.0, refine_edges=False)
        self.assertFalse(blue(plain)[rim].any())
        self.assertEqual(plain["measurements"]["edgesRefined"], 0)
        # A soft mask is used as given.
        self.assertEqual(recolor(image, short.astype(np.float32) * 0.9, (30, 70, 160))["measurements"]["edgesRefined"], 0)

    def test_refine_edges_false_is_recolor_to_target_v4(self):
        # sha256(pixels)[:24] of recolor-to-target-v4 on these fixtures, NumPy 1.26.4 / SciPy 1.13.1.
        image, mask = surface()
        short = np.zeros((H, W), bool)
        short[22:98, 32:128] = True
        short[50:56, 60:66] = False
        detailed = image.copy()
        detailed[40:52, 50:90, :3] = (245, 245, 242)
        detailed[44:48, 55:85, :3] = (20, 20, 22)
        detailed[70:76, 100:106, :3] = (150, 152, 155)
        cases = [
            ("e7e534031885af4ac0f6f155", image, mask, {}),
            ("650b4ac0276c792132e841f5", image, mask, dict(match_lightness=False)),
            ("62ac074927c759b4d4f43bdd", image, short, {}),
            ("532430b01cdc9d31a81350db", image, short, dict(feather_px=0.0)),
            ("529146658aa2e9f13beb4e6e", detailed, mask, {}),
            ("c75a6632b1fe0caf05c46e73", image, mask.astype(np.float32) * 0.9, dict(strength=0.7, feather_px=2.5)),
        ]
        for want, img, m, args in cases:
            got = recolor(img, m, (30, 70, 160), refine_edges=False, **args)["pixels"]
            self.assertEqual(hashlib.sha256(got.tobytes()).hexdigest()[:24], want, args)

    def test_recolours_all_of_a_neutral_surface(self):
        image, mask = surface()
        image[mask, :3] = (128, 128, 128)
        image[40:52, 50:90, :3] = (245, 245, 242)
        result = recolor(image, mask, (30, 70, 160))
        self.assertEqual(result["measurements"]["detailPixelsKept"], 0)
        self.assertFalse((result["pixels"][41, 51] == image[41, 51]).all())

    def test_strength_zero_is_the_identity_and_bad_inputs_are_refused(self):
        image, mask = surface()
        self.assertTrue((recolor(image, mask, (30, 70, 160), strength=0.0)["pixels"] == image).all())
        for call in (
            lambda: recolor(image[..., :3], mask, (0, 0, 0)),
            lambda: recolor(image, mask[:5], (0, 0, 0)),
            lambda: recolor(image, np.zeros((H, W), bool), (0, 0, 0)),
            lambda: recolor(image, mask, (0, 0, 300)),
            lambda: recolor(image, mask, (0, 0, 0), strength=2),
            lambda: recolor(image, mask, (0, 0, 0), grow_px=9),
            lambda: recolor(image, mask, (0, 0, 0), refine_edges=1),
        ):
            self.assertRaises(ValueError, call)


if __name__ == "__main__":
    unittest.main()
