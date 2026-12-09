"""Behaviour of recolor_to_target on a shaded synthetic surface.

Run with host python3 (NumPy/SciPy): python3 -I scripts/generalImageWorker/recolorToTarget_test.py
"""
import hashlib
import os
import unittest

import numpy as np
from scipy import ndimage as ndi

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


def labelled(base=(215, 70, 35)):
    """A textured surface carrying a label with a white border and a teal face, drawn at 4x and averaged down in linear
    light, so its edge pixels are true mixes of the surface and the border, as in a photo. (The face is teal so that no
    pixel of the label itself is near the surface's hue.)"""
    rng = np.random.default_rng(7)
    scale = 4
    yy, xx = np.mgrid[0:H * scale, 0:W * scale] / scale
    big = np.empty((H * scale, W * scale, 3))
    big[...] = NS["_rct_linear"](np.array((245, 245, 245)))
    surface_area = (yy >= 10) & (yy < 110) & (xx >= 20) & (xx < 140)
    big[surface_area] = NS["_rct_linear"](np.array(base))
    outer = (yy >= 40.3) & (yy < 69.6) & (xx >= 50.4) & (xx < 109.7)
    inner = (yy >= 42.1) & (yy < 67.8) & (xx >= 52.2) & (xx < 107.9)
    big[outer] = NS["_rct_linear"](np.array((247, 244, 244)))
    big[inner] = NS["_rct_linear"](np.array((30, 120, 140)))
    linear = big.reshape(H, scale, W, scale, 3).mean(axis=(1, 3))
    texture = 1.0 + rng.normal(0.0, 0.04, (H, W, 1))
    cover = outer.reshape(H, scale, W, scale).mean(axis=(1, 3))
    surface_cover = surface_area.reshape(H, scale, W, scale).mean(axis=(1, 3))
    linear = np.where((surface_cover > 0)[..., None] & (cover < 1)[..., None], linear * texture, linear)
    image = np.zeros((H, W, 4), np.uint8)
    image[..., :3] = np.clip(np.rint(NS["_rct_encode"](np.clip(linear, 0, 1)) * 255), 0, 255)
    image[..., 3] = 255
    return image, surface_cover >= 0.5, cover >= 0.5


def hue(rgb):
    v = np.asarray(rgb, float) / 255.0
    top, spread = v.max(-1), v.max(-1) - v.min(-1)
    safe = np.maximum(spread, 1e-9)
    r, g, b = v[..., 0], v[..., 1], v[..., 2]
    return np.where(top == r, ((g - b) / safe) % 6, np.where(top == g, (b - r) / safe + 2, (r - g) / safe + 4)) * 60.0


def saturation(rgb):
    v = np.asarray(rgb, float) / 255.0
    return np.where(v.max(-1) > 0, (v.max(-1) - v.min(-1)) / np.maximum(v.max(-1), 1e-9), 0.0)


def disc(background, radius=35.0):
    """An orange, textured disc drawn at 4x and averaged down in linear light over the given sRGB background (HxWx3), so
    its edge pixels are true mixes of the surface and whatever is behind it. Returns the image and the disc's coverage."""
    rng = np.random.default_rng(11)
    scale = 4
    yy, xx = np.mgrid[0:H * scale, 0:W * scale] / scale
    inside = (yy - 60.0) ** 2 + (xx - 80.0) ** 2 < radius ** 2
    cover = inside.reshape(H, scale, W, scale).mean(axis=(1, 3))
    surface = NS["_rct_linear"](np.array((215, 85, 35))) * (1.0 + rng.normal(0.0, 0.04, (H, W, 1)))
    linear = cover[..., None] * surface + (1.0 - cover[..., None]) * NS["_rct_linear"](np.asarray(background, float))
    image = np.zeros((H, W, 4), np.uint8)
    image[..., :3] = np.clip(np.rint(NS["_rct_encode"](np.clip(linear, 0, 1)) * 255), 0, 255)
    image[..., 3] = 255
    return image, cover


def backgrounds():
    white = np.full((H, W, 3), 245.0)
    grain = np.clip(245.0 + np.random.default_rng(3).normal(0.0, 2.0, (H, W, 1)), 0, 255).repeat(3, axis=-1)
    green = np.broadcast_to(np.array((70.0, 130.0, 60.0)), (H, W, 3)).copy()
    ramp = np.linspace(0.0, 1.0, W)[None, :, None]
    gradient = np.broadcast_to(np.array((235.0, 230.0, 220.0)) * (1.0 - ramp) + np.array((110.0, 135.0, 170.0)) * ramp, (H, W, 3)).copy()
    return {"white": white, "grain": grain, "green": green, "gradient": gradient}


def old_hue_pixels(pixels, where):
    h, s = hue(pixels[..., :3]), saturation(pixels[..., :3])
    return int((where & (np.abs((h - hue((215, 85, 35)) + 180.0) % 360.0 - 180.0) <= 25.0) & (s > 0.3)).sum())


def roughness(lightness, row):
    """Mean |difference| of lightness between 8-neighbours that are both on the row: how broken a line looks."""
    steps = []
    for dy, dx in ((0, 1), (1, 0), (1, 1), (1, -1)):
        a = row[max(0, -dy):H - max(0, dy), max(0, -dx):W - max(0, dx)]
        b = row[max(0, dy):, max(0, dx):][:a.shape[0], :a.shape[1]]
        la = lightness[max(0, -dy):H - max(0, dy), max(0, -dx):W - max(0, dx)]
        lb = lightness[max(0, dy):, max(0, dx):][:a.shape[0], :a.shape[1]]
        steps.append(np.abs(la - lb)[a & b])
    return float(np.concatenate(steps).mean())


def fabric(base=(215, 205, 190), grain=0.035):
    """A surface with a woven texture (fine noise plus noise blurred at 1.5 px) under a slow shading ramp, in linear light,
    on a white ground. Returns the image and the surface mask."""
    rng = np.random.default_rng(13)
    noise = rng.normal(0.0, 1.0, (H, W)) + ndi.gaussian_filter(rng.normal(0.0, 2.5, (H, W)), 1.5)
    shade = np.linspace(0.75, 1.05, W)[None, :] * np.linspace(1.05, 0.85, H)[:, None]
    linear = NS["_rct_linear"](np.array(base)) * (shade * (1.0 + grain * noise))[..., None]
    mask = np.zeros((H, W), bool)
    mask[15:105, 20:140] = True
    linear = np.where(mask[..., None], linear, NS["_rct_linear"](np.array((250, 250, 250))))
    image = np.zeros((H, W, 4), np.uint8)
    image[..., :3] = np.clip(np.rint(NS["_rct_encode"](np.clip(linear, 0, 1)) * 255), 0, 255)
    image[..., 3] = 255
    return image, mask


def texture_ratio(before, after, mask):
    """High-pass L* standard deviation (above a Gaussian of 2.5 px within the mask), result over source, 4 px inside."""
    inner = ndi.binary_erosion(mask, iterations=4)
    weight = ndi.gaussian_filter(mask.astype(float), 2.5)
    high = lambda image: (lambda lightness: lightness - ndi.gaussian_filter(np.where(mask, lightness, 0.0), 2.5) / np.maximum(weight, 1e-9))(lab(image[..., :3])[..., 0])
    return float(high(after)[inner].std() / high(before)[inner].std())


def shading(before, after, mask):
    """Correlation of the source's and the result's L* low-pass (8 px) inside the mask."""
    inner = ndi.binary_erosion(mask, iterations=4)
    weight = ndi.gaussian_filter(mask.astype(float), 8.0)
    low = lambda image: ndi.gaussian_filter(np.where(mask, lab(image[..., :3])[..., 0], 0.0), 8.0) / np.maximum(weight, 1e-9)
    return float(np.corrcoef(low(before)[inner], low(after)[inner])[0, 1])


def clipped(image, mask):
    return float(((image[..., :3][mask] == 0) | (image[..., :3][mask] == 255)).any(-1).mean())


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
        strict = recolor(image, short, (30, 70, 160), grow_px=0, refine_edges=False, unmix_edges=False)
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
        plain = recolor(image, short, (30, 70, 160), grow_px=0, feather_px=0.0, refine_edges=False, unmix_edges=False)
        self.assertFalse(blue(plain)[rim].any())
        self.assertEqual(plain["measurements"]["edgesRefined"], 0)
        # A soft mask is used as given.
        self.assertEqual(recolor(image, short.astype(np.float32) * 0.9, (30, 70, 160))["measurements"]["edgesRefined"], 0)

    def test_refine_edges_false_is_recolor_to_target_v4(self):
        # Earlier revisions are reproduced with texture=0 (see test_texture_zero_is_recolor_to_target_v7).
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
            got = recolor(img, m, (30, 70, 160), refine_edges=False, unmix_edges=False, texture=0, **args)["pixels"]
            self.assertEqual(hashlib.sha256(got.tobytes()).hexdigest()[:24], want, args)

    def test_protect_mask_none_is_recolor_to_target_v5(self):
        # sha256(pixels)[:24] of recolor-to-target-v5 with its defaults (edge refinement on) and unmix_edges=False,
        # NumPy 1.26.4 / SciPy 1.13.1.
        image, mask = surface()
        short = np.zeros((H, W), bool)
        short[22:98, 32:128] = True
        holed = short.copy()
        holed[50:56, 60:66] = False
        detailed = image.copy()
        detailed[40:52, 50:90, :3] = (245, 245, 242)
        detailed[44:48, 55:85, :3] = (20, 20, 22)
        detailed[70:76, 100:106, :3] = (150, 152, 155)
        cases = [
            ("e7e534031885af4ac0f6f155", image, mask, {}),
            ("650b4ac0276c792132e841f5", image, mask, dict(match_lightness=False)),
            ("62ac074927c759b4d4f43bdd", image, holed, {}),
            ("529146658aa2e9f13beb4e6e", detailed, mask, {}),
            ("c75a6632b1fe0caf05c46e73", image, mask.astype(np.float32) * 0.9, dict(strength=0.7, feather_px=2.5)),
            ("358aec251b0e3e28376b6c1d", detailed, holed, dict(keep_details=False, grow_px=4)),
            ("7d84fe446731e7ec07e92f63", image, short, dict(grow_px=0, feather_px=0.0)),
            ("1c708f2bee769c82f1ee8631", image, short, dict(grow_px=0)),
        ]
        for want, img, m, args in cases:
            for given in ({}, dict(protect_mask=None)):
                got = recolor(img, m, (30, 70, 160), unmix_edges=False, texture=0, **args, **given)
                self.assertEqual(hashlib.sha256(got["pixels"].tobytes()).hexdigest()[:24], want, args)
                self.assertEqual((got["measurements"]["protectedPixels"], got["measurements"]["protectEdgeUnmixed"]), (0, 0))

    def test_never_recolours_a_protected_interior_even_where_the_mask_would_grow(self):
        image, mask = surface()
        kept = np.zeros((H, W), bool)
        kept[50:60, 60:72] = True  # a patch of the surface's own colour the caller wants left alone
        holed = mask & ~kept
        # Without protection, growth fills the hole because it is plainly the surface's colour.
        grown = recolor(image, holed, (30, 70, 160))
        self.assertFalse((grown["pixels"][kept] == image[kept]).all())
        for edit in (mask, holed):
            for args in ({}, dict(grow_px=6, feather_px=4.0), dict(keep_details=False, refine_edges=False)):
                result = recolor(image, edit, (30, 70, 160), protect_mask=kept, **args)
                interior = ndi.binary_erosion(kept)
                self.assertTrue((result["pixels"][interior] == image[interior]).all(), args)
                self.assertTrue((result["pixels"][~mask] == image[~mask]).all(), args)
                self.assertEqual(result["measurements"]["protectedPixels"], int(kept.sum()))
                self.assertEqual(result["measurements"]["grownPixels"], 0, "the kept patch is not counted as growth")
                self.assertEqual(result["measurements"]["recoloredPixels"], int((mask & ~kept).sum()), "nor as the surface")
                self.assertLess(result["measurements"]["deltaE2000After"], 3.0)
        self.assertTrue((recolor(image, mask, (30, 70, 160), strength=0.0, protect_mask=kept)["pixels"] == image).all())

    def test_unmixes_an_anti_aliased_kept_label_instead_of_leaving_a_rim_of_the_old_colour(self):
        image, mask, label = labelled()
        old_hue = hue(image[30, 40, :3])
        band = ndi.binary_dilation(label, iterations=3) & ~ndi.binary_erosion(label, iterations=3, border_value=1)

        def fringe(pixels):
            h, s = hue(pixels[..., :3]), saturation(pixels[..., :3])
            return int((band & (np.abs((h - old_hue + 180.0) % 360.0 - 180.0) <= 25.0) & (s > 0.3)).sum())

        by_hand = recolor(image, mask & ~label, (20, 33, 65), unmix_edges=False)
        protected = recolor(image, mask, (20, 33, 65), protect_mask=label)
        before, after = fringe(by_hand["pixels"]), fringe(protected["pixels"])
        self.assertGreater(before, 40, "the hand-excluded label keeps a rim of the old colour (v6)")
        self.assertLessEqual(after, 0.2 * before)
        # With the outer contour unmixed, a hand-cut hole around the label leaves no rim either: the label is its background.
        self.assertLessEqual(fringe(recolor(image, mask & ~label, (20, 33, 65))["pixels"]), 0.2 * before)
        self.assertGreater(protected["measurements"]["protectEdgeUnmixed"], 0)
        # The unmixed edge follows the mask's strength like the rest of the surface.
        self.assertTrue((recolor(image, mask, (20, 33, 65), strength=0.0, protect_mask=label)["pixels"] == image).all())
        # The label's own colours, the white border and the teal face, are exactly as they were.
        core = ndi.binary_erosion(label)
        self.assertTrue((protected["pixels"][core] == image[core]).all())
        self.assertTrue((protected["pixels"][~ndi.binary_dilation(mask, iterations=3)] == image[~ndi.binary_dilation(mask, iterations=3)]).all())

    def test_a_third_colour_beside_the_kept_detail_is_not_read_as_a_mix(self):
        # The label's right end overhangs a grey shadow that is not part of the surface to recolour.
        image, mask, label = labelled()
        xx = np.arange(W)[None, :]
        shadow = mask & (xx >= 100)
        image[shadow & ~label, :3] = (150, 145, 143)
        edit = mask & ~shadow
        plain = recolor(image, edit & ~label, (20, 33, 65))["pixels"]
        protected = recolor(image, edit, (20, 33, 65), protect_mask=label)["pixels"]
        moved = lambda out: (out[..., :3] != image[..., :3]).any(-1)
        self.assertFalse((shadow & ~label & moved(protected) & ~moved(plain)).any())

    def test_the_unmixed_edge_has_no_halo_brighter_than_both_sides(self):
        for target, base in (((20, 33, 65), (215, 70, 35)), ((235, 220, 120), (60, 30, 90))):
            image, mask, label = labelled(base)
            out = recolor(image, mask, target, protect_mask=label)["pixels"]
            band = ndi.binary_dilation(label, iterations=3) & ~ndi.binary_erosion(label, iterations=1, border_value=1)
            lightness_in, lightness_out = lab(image[..., :3])[..., 0], lab(out[..., :3])[..., 0]
            surface_far = mask & ~ndi.binary_dilation(label, iterations=6)
            # Nothing may be brighter than its source, the recoloured surface and the label's own nearby colour all at once.
            kept_nearby = ndi.maximum_filter(np.where(label, lightness_in, -np.inf), size=5)
            ceiling = np.maximum(np.maximum(lightness_in, kept_nearby), float(lightness_out[surface_far].max()))
            self.assertLessEqual(float((lightness_out - ceiling)[band].max()), 0.5, target)

    def test_unmix_edges_false_is_recolor_to_target_v6(self):
        # sha256(pixels)[:24] of recolor-to-target-v6 with its defaults, NumPy 1.26.4 / SciPy 1.13.1; the four protect cases
        # are new pins, the rest equal v5's above.
        image, mask = surface()
        short = np.zeros((H, W), bool)
        short[22:98, 32:128] = True
        holed = short.copy()
        holed[50:56, 60:66] = False
        kept = np.zeros((H, W), bool)
        kept[50:60, 60:72] = True
        label_image, label_mask, label = labelled()
        cases = [
            ("e7e534031885af4ac0f6f155", image, mask, {}),
            ("62ac074927c759b4d4f43bdd", image, holed, {}),
            ("e7e534031885af4ac0f6f155", image, mask, dict(refine_edges=False)),
            ("4547691b1233c1d53a512a4a", image, mask, dict(protect_mask=kept)),
            ("439a857f9eecb6b599edc56c", image, mask, dict(protect_mask=kept, grow_px=6, feather_px=4.0)),
            ("89cd0ca59c36ff802ca83d57", label_image, label_mask, dict(protect_mask=label)),
            ("665aea7a7db93eed033a9503", label_image, label_mask, dict(protect_mask=[label, kept], strength=0.6)),
        ]
        for want, img, m, args in cases:
            got = recolor(img, m, (30, 70, 160), unmix_edges=False, texture=0, **args)
            self.assertEqual(hashlib.sha256(got["pixels"].tobytes()).hexdigest()[:24], want, sorted(args))
            self.assertEqual(got["measurements"]["outerEdgeUnmixed"], 0)

    def test_unmixes_the_outer_contour_on_white_coloured_and_gradient_backgrounds(self):
        for name, background in backgrounds().items():
            image, cover = disc(background)
            # A segmentation mask a pixel short of the disc's edge.
            mask = ndi.binary_erosion(cover >= 0.5)
            edge = ndi.binary_dilation(cover > 0, iterations=3) & ~ndi.binary_erosion(cover >= 1.0, iterations=3)
            v6 = recolor(image, mask, (20, 33, 65), unmix_edges=False)
            v7 = recolor(image, mask, (20, 33, 65))
            before, after = old_hue_pixels(v6["pixels"], edge), old_hue_pixels(v7["pixels"], edge)
            self.assertGreater(before, 40, name)
            self.assertLessEqual(after, 0.1 * before, name)
            self.assertEqual(v7["measurements"]["outerEdgeSourceHuePixels"], after, name)
            self.assertGreater(v7["measurements"]["outerEdgeUnmixed"], 0, name)
            # No flecks: every edge pixel lies between the background behind it and the recoloured surface, in L*.
            lightness = lab(v7["pixels"][..., :3])[..., 0]
            behind = lab(np.rint(background).astype(np.uint8))[..., 0]
            recoloured = float(np.median(lightness[ndi.binary_erosion(cover >= 1.0, iterations=4)]))
            self.assertLessEqual(float((lightness - np.maximum(behind, recoloured))[edge].max()), 6.0, name)
            self.assertGreaterEqual(float((lightness - np.minimum(behind, recoloured))[edge].min()), -6.0, name)
            self.assertEqual(v7["measurements"]["outerEdgeFlecks"], 0, name)
            # The background beyond the band is exactly as it was, and so is any pixel inside it with no surface in it.
            beyond = ~ndi.binary_dilation(cover > 0, iterations=4)
            self.assertTrue((v7["pixels"][beyond] == image[beyond]).all(), name)
            self.assertTrue((v7["pixels"][cover == 0] == image[cover == 0]).all(), name)
            self.assertTrue((v7["pixels"][..., 3] == image[..., 3]).all(), name)
            self.assertTrue((recolor(image, mask, (20, 33, 65), strength=0.0)["pixels"] == image).all(), name)

    def test_a_protect_mask_one_pixel_short_of_a_light_border_keeps_the_border_whole(self):
        # A grey, textured surface (the case where v6 broke the border into a red line, abo-0058) with a label: a 1 px
        # light border round a teal face, and a protect mask of the face alone.
        rng = np.random.default_rng(5)
        image = np.zeros((H, W, 4), np.uint8)
        image[..., 3] = 255
        image[..., :3] = np.clip(np.array((160, 165, 168)) * (1.0 + rng.normal(0.0, 0.04, (H, W, 1))), 0, 255)
        border = np.zeros((H, W), bool)
        border[40:71, 50:111] = True
        face = np.zeros((H, W), bool)
        face[41:70, 51:110] = True
        border &= ~face
        image[border, :3] = (246, 244, 240)
        image[face, :3] = (30, 120, 140)
        whole = np.ones((H, W), bool)
        lightness = lab(image[..., :3])[..., 0]
        v6 = recolor(image, whole, (160, 30, 40), protect_mask=face, unmix_edges=False)["pixels"]
        v7 = recolor(image, whole, (160, 30, 40), protect_mask=face)
        self.assertGreater(int((v6[border] != image[border]).any(-1).sum()), border.sum() // 2, "v6 recolours the border")
        self.assertTrue((v7["pixels"][border] == image[border]).all(), "the whole light border is kept")
        self.assertLessEqual(roughness(lab(v7["pixels"][..., :3])[..., 0], border), roughness(lightness, border))
        self.assertTrue((v7["pixels"][face] == image[face]).all())
        self.assertEqual(v7["measurements"]["protectedPixels"], int((face | border).sum()))
        # The surface around it is recoloured right up to the border.
        around = ndi.binary_dilation(border, iterations=2) & ~border & ~face
        self.assertTrue((v7["pixels"][around][:, 0].astype(int) > v7["pixels"][around][:, 1].astype(int) + 40).all())

    def test_a_kept_leg_at_the_outline_leaves_no_notch(self):
        # A pale beige seat (anti-aliased onto white, like abo-0448) with a black leg kept where the seat meets the floor.
        scale = 4
        yy, xx = np.mgrid[0:H * scale, 0:W * scale] / scale
        seat = (yy >= 20.4) & (yy < 70.3) & (xx >= 30.3) & (xx < 130.6)
        leg = (yy >= 70.3) & (yy < 110) & (xx >= 60.5) & (xx < 72.5)
        linear = np.where(seat[..., None], NS["_rct_linear"](np.array((205, 190, 175))), NS["_rct_linear"](np.array((250, 250, 250))))
        linear = np.where(leg[..., None], NS["_rct_linear"](np.array((15, 15, 15))), linear)
        linear = linear.reshape(H, scale, W, scale, 3).mean(axis=(1, 3))
        image = np.zeros((H, W, 4), np.uint8)
        image[..., :3] = np.clip(np.rint(NS["_rct_encode"](linear) * 255), 0, 255)
        image[..., 3] = 255
        seat_cover = seat.reshape(H, scale, W, scale).mean(axis=(1, 3))
        kept = leg.reshape(H, scale, W, scale).mean(axis=(1, 3)) >= 0.5
        result = recolor(image, seat_cover >= 0.5, (27, 43, 78), protect_mask=kept)
        out = result["pixels"]
        corner = (seat_cover >= 0.99) & ndi.binary_dilation(kept, iterations=3)
        self.assertTrue((out[corner][:, 2].astype(int) > out[corner][:, 0].astype(int) + 20).all(), "no notch of beige at the junction")

    def test_a_thin_bar_attached_to_the_surface_is_recoloured(self):
        image, cover = disc(np.full((H, W, 3), 245.0), radius=25.0)
        bar = np.zeros((H, W), bool)
        bar[59:62, 100:150] = True  # 3 px wide, attached to the disc's right edge
        image[bar & (cover < 1.0), :3] = image[60, 80, :3]
        mask = (cover >= 0.5) | bar
        out = recolor(image, mask, (20, 33, 65))["pixels"]
        blue = out[..., 2].astype(int) > out[..., 0].astype(int)
        self.assertGreaterEqual(float(blue[bar].mean()), 0.95)

    def test_edge_measurements(self):
        # A surface block whose mask stops two columns short of its edge, with growth and refinement off: those two
        # columns keep the source hue, and v6 leaves exactly them.
        image = np.zeros((H, W, 4), np.uint8)
        image[..., 3] = 255
        image[..., :3] = 245
        image[:, :80, :3] = (215, 85, 35)
        mask = np.zeros((H, W), bool)
        mask[:, :78] = True
        args = dict(grow_px=0, refine_edges=False, feather_px=0.0)
        v6 = recolor(image, mask, (20, 33, 65), unmix_edges=False, **args)["measurements"]
        self.assertEqual((v6["outerEdgeSourceHuePixels"], v6["outerEdgeFlecks"], v6["outerEdgeUnmixed"]), (2 * H, 0, 0))
        v7 = recolor(image, mask, (20, 33, 65), **args)["measurements"]
        self.assertEqual((v7["outerEdgeSourceHuePixels"], v7["outerEdgeFlecks"]), (0, 0))
        self.assertGreaterEqual(v7["outerEdgeUnmixed"], 2 * H)
        for key in ("protectEdgeSourceHuePixels", "protectEdgeFlecks", "outerEdgeUnmixed", "outerEdgeSourceHuePixels", "outerEdgeFlecks"):
            self.assertIsInstance(v7[key], int, key)
        self.assertEqual((v7["protectEdgeSourceHuePixels"], v7["protectEdgeFlecks"]), (0, 0))
        self.assertEqual(len(v7), 18)
        # A target of the surface's own hue, and a neutral surface, have no source hue to count.
        self.assertEqual(recolor(image, mask, (235, 120, 60), unmix_edges=False, **args)["measurements"]["outerEdgeSourceHuePixels"], 0)
        grey = image.copy()
        grey[:, :80, :3] = 128
        self.assertEqual(recolor(grey, mask, (20, 33, 65), unmix_edges=False, **args)["measurements"]["outerEdgeSourceHuePixels"], 0)
        # A fleck is a band pixel the recolour made lighter or darker than both sides: a black one is planted in the result.
        counts = NS["_rct_edge_counts"]
        band = np.zeros((H, W), bool)
        band[:, 76:82] = True
        surface_side, other_side = np.zeros((H, W), bool), np.zeros((H, W), bool)
        surface_side[:, 60:76], other_side[:, 82:100] = True, True
        after = image.copy()
        after[:, :80, :3] = (20, 33, 65)
        after[60, 79, :3] = 0
        found = counts(image, after[..., :3].reshape(-1, 3).copy(), (0, H, 0, W, band, surface_side, other_side), image[30:40, 10:20, :3].reshape(-1, 3), np.array((20.0, 33.0, 65.0)))
        self.assertEqual(found, (0, 1))

    def test_carries_a_pale_surfaces_texture_into_a_dark_colour_at_its_own_lightness_amplitude(self):
        image, mask = fabric()
        flat = recolor(image, mask, (27, 43, 78), texture=0)
        kept = recolor(image, mask, (27, 43, 78))
        # The shading ratio keeps texture contrast in linear light, which is a third of it in L* at this lightness step.
        self.assertLess(texture_ratio(image, flat["pixels"], mask), 0.5)
        ratio = texture_ratio(image, kept["pixels"], mask)
        self.assertGreaterEqual(ratio, 0.85)
        self.assertLessEqual(ratio, 1.15)
        self.assertAlmostEqual(kept["measurements"]["textureRatio"], ratio, delta=0.1)
        self.assertLess(flat["measurements"]["textureRatio"], 0.5)
        self.assertGreaterEqual(shading(image, kept["pixels"], mask), 0.98)
        self.assertLessEqual(clipped(kept["pixels"], mask), clipped(flat["pixels"], mask) + 0.01)
        self.assertLess(abs(kept["measurements"]["deltaE2000After"] - flat["measurements"]["deltaE2000After"]), 1.0)
        # Lightness only: each pixel keeps the chromaticity the recolour gave it (to rounding).
        moved = (kept["pixels"][..., :3] != flat["pixels"][..., :3]).any(-1)
        self.assertGreater(int(moved.sum()), 1000)
        chroma = lambda image: NS["_rct_chromaticity"](NS["_rct_linear"](image[..., :3][moved]))
        self.assertLess(float(np.abs(chroma(kept["pixels"]) - chroma(flat["pixels"])).max()), 0.03)
        # The texture follows the recolour's strength: none at strength 0, part of it in between.
        self.assertTrue((recolor(image, mask, (27, 43, 78), strength=0.0)["pixels"] == image).all())
        half = texture_ratio(image, recolor(image, mask, (27, 43, 78), texture=0.5)["pixels"], mask)
        self.assertLess(texture_ratio(image, flat["pixels"], mask), half)
        self.assertLess(half, ratio)
        lift = lambda **args: float(np.abs(lab(recolor(image, mask, (27, 43, 78), **args)["pixels"][..., :3])[..., 0] - lab(recolor(image, mask, (27, 43, 78), texture=0, **args)["pixels"][..., :3])[..., 0])[mask].mean())
        self.assertLess(lift(strength=0.5), 0.7 * lift())

    def test_a_dark_seam_leaves_no_light_halo_and_is_not_crushed(self):
        # A seam far darker than the fabric is shading the dark target has no room to repeat at full depth: it is not taken
        # as texture, so the pixels beside it are not lifted into a light halo, and nothing is pushed to black.
        image, mask = fabric()
        seam = np.zeros((H, W), bool)
        seam[58:61, 30:130] = True
        image[seam, :3] = (70, 62, 55)
        plain = recolor(image, mask, (27, 43, 78), texture=0)["pixels"]
        kept = recolor(image, mask, (27, 43, 78))
        lightness, before = lab(kept["pixels"][..., :3])[..., 0], lab(plain[..., :3])[..., 0]
        beside = ndi.binary_dilation(seam, iterations=4) & ~ndi.binary_dilation(seam, iterations=1)
        self.assertLess(float((lightness - before)[beside].mean()), 0.5)
        self.assertGreaterEqual(float((lightness - 0.5 * before)[mask].min()), -0.5)
        self.assertGreaterEqual(texture_ratio(image, kept["pixels"], mask & ~ndi.binary_dilation(seam, iterations=6)), 0.85)

    def test_does_not_amplify_a_dark_surfaces_noise_in_a_pale_colour(self):
        image, mask = fabric(base=(40, 32, 30), grain=0.05)
        flat = recolor(image, mask, (230, 220, 200), texture=0)
        kept = recolor(image, mask, (230, 220, 200))
        self.assertGreater(texture_ratio(image, flat["pixels"], mask), 1.5, "the shading ratio inflates it")
        self.assertLessEqual(texture_ratio(image, kept["pixels"], mask), 1.15)
        self.assertLessEqual(kept["measurements"]["textureRatio"], 1.15)
        self.assertLessEqual(clipped(kept["pixels"], mask), clipped(flat["pixels"], mask) + 0.01)
        # Into a bright yellow the term lightens no channel past 255, so it never shifts a pixel's hue (to rounding).
        flat, kept = (recolor(image, mask, (250, 230, 60), texture=amount)["pixels"] for amount in (0, 1))
        moved = (kept[..., :3] != flat[..., :3]).any(-1)
        chroma = lambda image: NS["_rct_chromaticity"](NS["_rct_linear"](image[..., :3][moved]))
        self.assertGreater(int(moved.sum()), 1000)
        self.assertLess(float(np.abs(chroma(kept) - chroma(flat)).max()), 0.006)
        self.assertLessEqual(clipped(kept, mask), clipped(flat, mask))

    def test_a_smooth_surface_stays_smooth(self):
        # A shaded ramp with no texture but 8-bit steps: the term adds no grain (into a pale colour it only tempers the
        # steps the shading ratio enlarged, by at most 2 levels).
        image, mask = surface()
        for target in ((27, 43, 78), (230, 220, 200)):
            plain = recolor(image, mask, target, texture=0)["pixels"]
            smooth = recolor(image, mask, target)["pixels"]
            self.assertLessEqual(int(np.abs(smooth.astype(int) - plain.astype(int)).max()), 2, target)
            self.assertLessEqual(texture_ratio(image, smooth, mask), texture_ratio(image, plain, mask), target)
        image[mask, :3] = (180, 170, 160)
        flat = recolor(image, mask, (27, 43, 78))
        self.assertTrue((flat["pixels"] == recolor(image, mask, (27, 43, 78), texture=0)["pixels"]).all())
        self.assertEqual(flat["measurements"]["textureRatio"], 0.0)

    def test_texture_leaves_the_unmixed_edges_and_kept_details_untouched(self):
        image, cover = disc(np.full((H, W, 3), 245.0))
        rng = np.random.default_rng(2)
        grain = ndi.gaussian_filter(rng.normal(0.0, 1.0, (H, W)), 1.0)[..., None] * 0.08
        image[..., :3] = np.where((cover >= 1.0)[..., None], np.clip(image[..., :3] * (1.0 + grain), 0, 255), image[..., :3]).astype(np.uint8)
        mask = ndi.binary_erosion(cover >= 0.5)
        label = np.zeros((H, W), bool)
        label[50:70, 70:90] = True
        image[label, :3] = (240, 240, 240)
        plain = recolor(image, mask, (20, 33, 65), protect_mask=label, texture=0)
        kept = recolor(image, mask, (20, 33, 65), protect_mask=label)
        moved = (kept["pixels"] != plain["pixels"]).any(-1)
        self.assertGreater(int(moved.sum()), 500)
        # The texture starts 3 px inside the region, beyond the contour's two unmixed rows, and 3 px from the kept label.
        self.assertFalse((moved & ~ndi.binary_erosion(cover > 0, iterations=2)).any())
        self.assertFalse((moved & ndi.binary_dilation(label, iterations=2)).any())
        for key in ("outerEdgeSourceHuePixels", "protectEdgeSourceHuePixels", "outerEdgeUnmixed", "protectEdgeUnmixed"):
            self.assertEqual(kept["measurements"][key], plain["measurements"][key], key)

    def test_texture_zero_is_recolor_to_target_v7(self):
        # sha256(pixels)[:24] of recolor-to-target-v7 with its defaults, NumPy 1.26.4 / SciPy 1.13.1.
        image, mask = surface()
        label_image, label_mask, label = labelled()
        fabric_image, fabric_mask = fabric()
        disc_image, cover = disc(backgrounds()["grain"])
        cases = [
            ("571bcf1c3128ab15dc7c7f52", image, mask, {}),
            ("daa4b5231af3b438f67caecd", label_image, label_mask, dict(protect_mask=label)),
            ("c9d512d3f1871e4bf1c57d43", label_image, label_mask, dict(protect_mask=label, strength=0.6, feather_px=2.5, keep_details=False)),
            ("ba9bac69d36247ff5140223b", fabric_image, fabric_mask, {}),
            ("e7e5f70f1706db3289359cf7", disc_image, ndi.binary_erosion(cover >= 0.5), {}),
        ]
        for want, img, m, args in cases:
            got = recolor(img, m, (20, 33, 65), texture=0, **args)
            self.assertEqual(hashlib.sha256(got["pixels"].tobytes()).hexdigest()[:24], want, sorted(args))

    def test_is_deterministic(self):
        image, mask, label = labelled()
        first = recolor(image, mask, (20, 33, 65), protect_mask=label)
        second = recolor(image.copy(), mask.copy(), (20, 33, 65), protect_mask=[label.copy()])
        self.assertTrue((first["pixels"] == second["pixels"]).all())
        self.assertEqual(first["measurements"], second["measurements"])

    def test_takes_a_list_of_masks_in_any_mask_form(self):
        image, mask, label = labelled()
        second = np.zeros((H, W), bool)
        second[80:90, 100:115] = True
        union = recolor(image, mask, (20, 33, 65), protect_mask=label | second)["pixels"]
        for given in ([label, second], (label.astype(np.uint8) * 255, second.astype(np.float32)), [label, second, label, second]):
            self.assertTrue((recolor(image, mask, (20, 33, 65), protect_mask=given)["pixels"] == union).all())
        # A soft protect mask under one half is a scale on the recolour, never a hard keep.
        soft = recolor(image, mask, (20, 33, 65), protect_mask=second.astype(np.float32) * 0.25)
        self.assertEqual(soft["measurements"]["protectedPixels"], 0)
        self.assertFalse((soft["pixels"][85, 105] == image[85, 105]).all())

    def test_refuses_a_bad_protect_mask(self):
        image, mask = surface()
        good = np.zeros((H, W), bool)
        good[40:50, 40:50] = True
        nan = good.astype(np.float32)
        nan[0, 0] = np.nan
        for bad in (good[:5], [good] * 5, [], good.astype(np.float32) * 2.0, nan, good.astype(np.int32), [good, good[:, :5]], np.stack([good, good])):
            self.assertRaises(ValueError, lambda: recolor(image, mask, (30, 70, 160), protect_mask=bad))

    def test_recolours_all_of_a_neutral_surface(self):
        image, mask = surface()
        image[mask, :3] = (128, 128, 128)
        image[40:52, 50:90, :3] = (245, 245, 242)
        result = recolor(image, mask, (30, 70, 160))
        self.assertEqual(result["measurements"]["detailPixelsKept"], 0)
        self.assertFalse((result["pixels"][41, 51] == image[41, 51]).all())

    def test_excludes_studio_white_holes_inside_perforated_neutral_product_and_grows_4px_without_flecks(self):
        image = np.full((H, W, 4), 255, np.uint8)
        panel = np.zeros((H, W), bool)
        panel[20:100, 30:120] = True
        image[panel, :3] = (176, 174, 171)
        holes = np.zeros((H, W), bool)
        for y0 in (35, 55, 75):
            for x0 in (85, 100):
                holes[y0:y0 + 6, x0:x0 + 6] = True
        image[holes, :3] = (255, 255, 255)
        # Nearby dark corner badge across a 2 px white gap must never be reached by guarded growth.
        badge = np.zeros((H, W), bool)
        badge[90:105, 122:145] = True
        image[badge, :3] = (30, 50, 80)
        # SAM mask stops 4 px short on top and right, and erroneously includes the white perforation holes.
        sam = np.zeros((H, W), bool)
        sam[24:100, 30:116] = True
        result = recolor(image, sam, (29, 51, 86))
        out, m = result["pixels"], result["measurements"]
        self.assertTrue((out[holes] == image[holes]).all(), "studio-white perforation holes must stay untouched")
        self.assertGreaterEqual(m["whiteHolesExcluded"], int(holes.sum()))
        metal = panel & ~holes
        blue = out[..., 2].astype(int) > out[..., 0].astype(int) + 20
        self.assertTrue(blue[metal].all(), "the 4 px missed neutral steel rim must be recoloured")
        self.assertGreater(m["grownPixels"], 0)
        self.assertEqual(m["outerEdgeFlecks"], 0)
        self.assertTrue((out[~panel & ~badge] == image[~panel & ~badge]).all(), "white background must stay untouched")
        self.assertTrue((out[badge] == image[badge]).all(), "separate dark badge across white gap must stay untouched")
        self.assertLess(m["deltaE2000After"], 2.0)
        # Passing a mask that already punched out the white holes must also leave every hole untouched (idempotent with mask cleanup).
        punched = recolor(image, sam & ~holes, (29, 51, 86))
        self.assertTrue((punched["pixels"][holes] == image[holes]).all(), "already-punched studio-white holes must stay untouched")
        self.assertEqual(punched["measurements"]["outerEdgeFlecks"], 0)

    def test_excludes_enclosed_holes_over_shaded_off_white_backdrop(self):
        image, panel = surface()
        backdrop, paint, hole = (214, 213, 210), (145, 143, 140), (210, 209, 206)
        image[~panel, :3] = backdrop
        image[panel, :3] = paint
        holes = np.zeros(panel.shape, bool)
        for y, x in ((34, 51), (55, 67), (74, 89)):
            holes[y:y + 6, x:x + 6] = True
        rim = ndi.binary_dilation(holes, structure=np.ones((3, 3), bool)) & ~holes
        linear = NS["_rct_linear"](np.array([paint, hole]))
        image[rim, :3] = np.rint(NS["_rct_encode"](linear.mean(axis=0)) * 255)
        image[holes, :3] = hole
        image[56:58, 102:104, :3] = hole
        target = (35, 48, 90)

        for matte in (panel, panel & ~holes):
            result = recolor(image, matte, target)
            out, measurements = result["pixels"], result["measurements"]
            np.testing.assert_array_equal(out[holes], image[holes])
            np.testing.assert_array_equal(out[~panel], image[~panel])
            self.assertFalse(np.array_equal(out[56:58, 102:104], image[56:58, 102:104]))
            self.assertGreater(float(lab(out[rim, :3])[:, 0].min()), float(lab(np.array(target))[0]))
            self.assertLess(float(lab(out[rim, :3])[:, 0].max()), float(lab(np.array(hole))[0]))
            self.assertGreater(measurements["outerEdgeUnmixed"], 0)
            self.assertLess(measurements["deltaE2000After"], 2.0)

    def test_white_lettering_on_coloured_panel_keeps_current_behaviour(self):
        image, panel = surface()
        image[panel, :3] = (205, 78, 42)
        letters = np.zeros(panel.shape, bool)
        letters[42:58, 54:56] = True
        letters[42:44, 54:64] = True
        letters[49:51, 54:62] = True
        image[letters, :3] = (248, 248, 246)
        for backdrop in ((250, 250, 250), (214, 213, 210)):
            image[~panel, :3] = backdrop
            result = recolor(image, panel, (35, 48, 90))
            np.testing.assert_array_equal(result["pixels"][letters], image[letters])
            self.assertLess(result["measurements"]["deltaE2000After"], 2.0)
        unprotected = recolor(image, panel, (35, 48, 90), keep_details=False)
        self.assertEqual(unprotected["measurements"]["whiteHolesExcluded"], 0)
        self.assertFalse(np.array_equal(unprotected["pixels"][letters], image[letters]))

    def test_white_label_inside_hull_stays_byte_identical(self):
        image, panel = surface()
        image[~panel, :3] = (255, 255, 255)
        label = np.zeros(panel.shape, bool)
        label[48:62, 53:87] = True
        lettering = np.zeros(panel.shape, bool)
        lettering[53:55, 60:80] = True
        for paint in ((165, 162, 158), (205, 110, 60)):
            image[panel, :3] = paint
            image[label, :3] = (246, 246, 244)
            image[lettering, :3] = (35, 35, 35)
            for protect, expected in ((None, label & ~lettering), (label, label)):
                out = recolor(image, panel, (35, 48, 90), protect_mask=protect)["pixels"]
                np.testing.assert_array_equal(out[expected], image[expected])

    def test_backdrop_matching_notch_touching_diagonal_hull_is_not_a_hole(self):
        y, x = np.indices((H, W))
        panel = (y >= 15) & (y < 105) & (x >= y) & (x < y + 22)
        image = np.full((H, W, 4), 255, np.uint8)
        image[..., :3] = (214, 213, 210)
        image[panel, :3] = (145, 143, 140)
        notch = (y >= 44) & (y < 52) & (x >= y) & (x < y + 4)
        image[notch, :3] = (209, 208, 205)
        self.assertIsNone(NS["_rct_studio_white_mask"](image, panel, image[..., 3] > 0, None, 16))

    def test_shaded_background_at_compact_aperture_matches_the_local_backdrop(self):
        image, panel = surface()
        image[~panel, :3] = (255, 255, 255)
        image[panel, :3] = (165, 163, 160)
        hole = np.zeros(panel.shape, bool)
        hole[52:56, 68:72] = True
        shade = ndi.binary_dilation(hole, structure=np.ones((3, 3), bool)) & ~hole
        image[hole, :3] = (239, 239, 237)
        image[shade, :3] = (226, 225, 222)
        image[53:55, 72, :3] = (222, 226, 224)  # Seventeen codes from the local red channel.
        shade[53:55, 72] = False
        isolated = NS["_rct_studio_white_mask"](image, panel, image[..., 3] > 0, None, 16)
        self.assertFalse(isolated[shade].any())
        punched = panel & ~hole
        white = NS["_rct_studio_white_mask"](image, punched, image[..., 3] > 0, None, 16)
        self.assertTrue(white[shade].all())
        self.assertFalse(white[53:55, 72].any())
        out = recolor(image, punched, (35, 48, 90))["pixels"]
        np.testing.assert_array_equal(out[hole | shade], image[hole | shade])

        # A white label beside the aperture can throw a bright fringe onto the surrounding paint.
        image[43:66, 76:99, :3] = (245, 245, 245)
        white = NS["_rct_studio_white_mask"](image, punched, image[..., 3] > 0, None, 16)
        self.assertFalse(white[52, 72])
        self.assertTrue(white[52, 67])

        # On coloured paint, the same pixels can be printed artwork; the existing colour-based protection handles them.
        image[panel & ~hole & ~shade, :3] = (205, 78, 42)
        white = NS["_rct_studio_white_mask"](image, panel, image[..., 3] > 0, None, 16)
        self.assertTrue(white[hole].all())
        self.assertFalse(white[shade].any())

    def test_dilates_chromatic_edge_up_to_4px_even_through_notched_mask_with_zero_source_hue_left(self):
        image = np.full((H, W, 4), 255, np.uint8)
        panel = np.zeros((H, W), bool)
        panel[20:100, 30:120] = True
        image[panel, :3] = (218, 186, 150)
        holes = np.zeros((H, W), bool)
        holes[40:48, 85:95] = True
        image[holes, :3] = (255, 255, 255)
        # SAM mask stops 4 px short on top/right and has a 2 px notch near the left edge.
        sam = np.zeros((H, W), bool)
        sam[24:100, 30:116] = True
        sam[50:70, 32:34] = False
        result = recolor(image, sam, (25, 49, 91))
        out, m = result["pixels"], result["measurements"]
        self.assertEqual(m["outerEdgeSourceHuePixels"], 0)
        self.assertEqual(m["outerEdgeFlecks"], 0)
        metal = panel & ~holes
        blue = out[..., 2].astype(int) > out[..., 0].astype(int) + 20
        self.assertTrue(blue[metal].all(), "entire tan panel including 4 px rim and notched stile must turn dark blue")
        self.assertTrue((out[holes] == image[holes]).all(), "white hole must stay untouched")
        self.assertTrue((out[~panel] == image[~panel]).all(), "white background must stay untouched")
        self.assertLess(m["deltaE2000After"], 2.0)

    def test_covers_full_height_missed_upright_and_warm_vent_rims_on_studio_white_while_guarding_background(self):
        image = np.full((H, W, 4), 255, np.uint8)
        panel = np.zeros((H, W), bool)
        panel[15:105, 25:125] = True
        image[panel, :3] = (220, 188, 152)
        # 1 px specular highlight line along the door seam where SAM stops short of the outer upright.
        image[20:100, 115, :3] = (248, 232, 205)
        # 1 px anti-aliased tan+white outer edge next to studio white.
        image[15:105, 124, :3] = (205, 186, 168)
        # Interior studio-white diamond-like vent cutouts ringed by 1 px anti-aliased tan+white rim pixels.
        holes = np.zeros((H, W), bool)
        vent_rims = np.zeros((H, W), bool)
        for y0 in (28, 52, 76):
            for x0 in (92, 104):
                holes[y0:y0 + 4, x0:x0 + 4] = True
                ring = np.zeros((H, W), bool)
                ring[y0 - 1:y0 + 5, x0 - 1:x0 + 5] = True
                vent_rims |= ring & ~holes
        image[vent_rims, :3] = (237, 227, 214)
        image[holes, :3] = (255, 255, 255)
        # Separate badge of the same tan colour across a 3 px studio-white gap (inside the 12 px outer-edge envelope) must never be reached.
        badge = np.zeros((H, W), bool)
        badge[85:105, 128:150] = True
        image[badge, :3] = (220, 188, 152)
        # SAM mask stops 10 px short on the right upright over y=20..100 and leaves vent cutouts out.
        sam = panel.copy()
        sam[20:100, 115:125] = False
        sam &= ~holes & ~vent_rims
        result = recolor(image, sam, (22, 46, 88))
        out, m = result["pixels"], result["measurements"]
        out_lab = lab(out[..., :3])
        upright = np.zeros((H, W), bool)
        upright[20:100, 116:124] = True
        blue = out[..., 2].astype(int) > out[..., 0].astype(int) + 20
        self.assertTrue(blue[upright].all(), "full-height missed right upright must turn dark blue")
        self.assertEqual(m["outerEdgeSourceHuePixels"], 0)
        self.assertLessEqual(float(out_lab[..., 2][vent_rims].max()), 4.0, "anti-aliased tan vent rims must not remain warm tan")
        self.assertTrue((out[holes] == image[holes]).all(), "pure studio-white vent holes must stay untouched")
        self.assertTrue((out[~panel & ~badge] == image[~panel & ~badge]).all(), "studio-white background must stay untouched")
        self.assertTrue((out[badge] == image[badge]).all(), "detached object across white gap must stay untouched")

    def test_does_not_exclude_a_white_product_on_a_white_background(self):
        image = np.full((H, W, 4), 255, np.uint8)
        product = np.zeros((H, W), bool)
        product[25:95, 35:125] = True
        image[product, :3] = (245, 245, 245)
        result = recolor(image, product, (29, 51, 86))
        self.assertEqual(result["measurements"]["whiteHolesExcluded"], 0)
        self.assertLess(result["measurements"]["deltaE2000After"], 2.0)

    def test_exclude_white_holes_false_recolours_holes_and_bad_input_refused(self):
        image = np.full((H, W, 4), 255, np.uint8)
        panel = np.zeros((H, W), bool)
        panel[20:100, 30:120] = True
        image[panel, :3] = (176, 174, 171)
        hole = np.zeros((H, W), bool)
        hole[45:55, 65:75] = True
        image[hole, :3] = (255, 255, 255)
        result = recolor(image, panel, (29, 51, 86), exclude_white_holes=False)
        self.assertEqual(result["measurements"]["whiteHolesExcluded"], 0)
        self.assertFalse((result["pixels"][hole] == image[hole]).all())
        self.assertRaises(ValueError, lambda: recolor(image, panel, (29, 51, 86), exclude_white_holes=1))

    def test_auto_protects_neutral_metallic_hardware_on_grey_and_chromatic_surfaces_unless_opted_out(self):
        # Slightly warm grey painted panel (like a real grey steel locker) carrying three repeated metallic silver plates.
        image = np.full((160, 220, 4), 255, np.uint8)
        panel = np.zeros((160, 220), bool)
        panel[15:145, 20:200] = True
        image[panel, :3] = (176, 174, 169)  # near-neutral warm grey paint (C* ~ 2.2)
        plates = []
        for x0 in (40, 100, 160):
            plate = np.zeros((160, 220), bool)
            plate[40:60, x0:x0 + 26] = True
            plates.append(plate)
            # Brushed metallic silver gradient (mid-tone silver + bright specular highlight + dark recessed rim).
            grad = np.linspace(110, 175, 20)[:, None]
            image[40:60, x0:x0 + 26, :3] = np.repeat(grad.astype(np.uint8)[..., None], 3, axis=-1)
            image[42:45, x0 + 3:x0 + 23, :3] = (232, 232, 232)  # specular glint
            image[55:58, x0 + 4:x0 + 22, :3] = (45, 45, 45)     # recessed shadow / engraving
        res = recolor(image, panel, (35, 62, 105))
        m = res["measurements"]
        out = res["pixels"]
        self.assertGreater(m["protectedPixels"], 900)
        self.assertLess(m["deltaE2000After"], 2.0)
        for plate in plates:
            core = ndi.binary_erosion(plate, iterations=2)
            self.assertTrue((out[core] == image[core]).all(), "every repeated silver plate must stay untouched by default")
        # Painted panel away from plates turns dark blue.
        paint_sample = panel & ~ndi.binary_dilation(plates[0] | plates[1] | plates[2], iterations=4)
        self.assertGreater(float(out[paint_sample, 2].mean()), float(out[paint_sample, 0].mean()) + 40.0)
        # Opting out via protect_hardware=False (when request explicitly asks to recolour hardware) recolours the plates too.
        opted_out = recolor(image, panel, (35, 62, 105), protect_hardware=False)
        self.assertEqual(opted_out["measurements"]["protectedPixels"], 0)
        self.assertGreater(float(opted_out["pixels"][plates[0], 2].mean()), float(opted_out["pixels"][plates[0], 0].mean()) + 30.0)
        self.assertRaises(ValueError, lambda: recolor(image, panel, (35, 62, 105), protect_hardware=1))

    def test_recessed_handles_keep_their_silver_core_and_recolour_neutral_paint_beside_them(self):
        image = np.full((165, 240, 4), 255, np.uint8)
        panel = np.zeros(image.shape[:2], bool)
        panel[15:150, 20:220] = True
        paint = np.array([173, 171, 166]) + (np.arange(240) // 25)[None, :, None]
        image[panel, :3] = np.broadcast_to(paint, image.shape[:2] + (3,))[panel]
        core = np.zeros_like(panel)
        neutral_paint = np.zeros_like(panel)
        for x in (50, 108, 166):
            handle = image[54:94, x:x + 25, :3]
            handle[:] = 132
            handle[3:-3, 3:-3] = 106
            handle[:3, 2:-2] = 215
            handle[-3:, 2:-2] = 65
            handle[5:-5, -3:] = 201
            handle[7:14, 8:16] = 48
            handle[-7:-4, 2:-2] = 223
            core[59:90, x + 4:x + 21] = True
            neutral_paint[65:75, x - 5:x - 2] = True
            image[64:76, x - 5:x, :3] = image[64:76, x - 5:x, 1:2]

        out = recolor(image, panel, (29, 55, 95))["pixels"]
        np.testing.assert_array_equal(out[core], image[core])
        rim = out[neutral_paint].astype(np.int16)
        self.assertGreater(float(np.median(rim[:, 2] - rim[:, 0])), 40.0)

    def test_silver_rim_matches_linear_light_composite_without_a_halo(self):
        # Slanted, rounded handles with a dark lip and a specular edge. Render both paint colours from
        # the same subpixel coverage so the expected rim is independent of the helper's detected mask.
        height, width = 232, 252
        panel = np.zeros((height, width), bool)
        panel[10:-10, 10:-10] = True
        yy, xx = np.mgrid[:height, :width]
        alpha = np.zeros((height, width))
        centers = (44, 106, 168)
        for center in centers:
            for dy in np.arange(0.0625, 1, 0.125):
                for dx in np.arange(0.0625, 1, 0.125):
                    y = yy + dy - 70
                    x = xx + dx - center - 0.067 * y
                    a, b = np.maximum(abs(x) - 13, 0), np.maximum(abs(y) - 20, 0)
                    alpha += (a * a + b * b <= 16) / 64
        metal = np.where(yy < 52, 218, np.where(yy < 84, 147, 92))
        metal[(yy >= 57) & (yy < 62)] = 48
        linear, encode = NS["_rct_linear"], NS["_rct_encode"]
        metal_linear = linear(metal)[..., None]
        target = (35, 62, 105)

        def composite(paint):
            image = np.full((height, width, 4), 255, np.uint8)
            rgb = encode(alpha[..., None] * metal_linear + (1 - alpha[..., None]) * linear(paint))
            image[panel, :3] = np.rint(255 * rgb[panel]).astype(np.uint8)
            return image

        paint = (207, 177, 141)
        source, expected = composite(paint), composite(target)
        # A thin dark source fringe three rows from the metal can turn into a detached dark stripe
        # when recoloured as ordinary paint. The rim should transition to the surrounding blue.
        fringe = (yy == 96) & np.logical_or.reduce([abs(xx - center) < 6 for center in centers])
        source[fringe, :3] = np.rint(255 * encode(0.45 * linear(paint))).astype(np.uint8)
        result = recolor(source, panel, target, texture=0)
        out = result["pixels"]
        mixed = (alpha > 0) & (alpha < 1)
        error = np.abs(out.astype(np.int16) - expected.astype(np.int16))
        self.assertGreater(result["measurements"]["protectedPixels"], 3500)
        self.assertLessEqual(float(np.percentile(error[mixed].max(axis=-1), 95)), 12)
        np.testing.assert_array_equal(out[alpha == 1], expected[alpha == 1])
        paint_ring = ndi.binary_dilation(alpha > 0, iterations=2) & (alpha == 0)
        np.testing.assert_array_equal(out[paint_ring], expected[paint_ring])
        np.testing.assert_array_equal(out[fringe], expected[fringe])

    def test_real_t11_and_t12_lockers_auto_protect_all_handles_and_number_plates(self):
        root = os.path.join(os.path.expanduser("~"), "Projects/Photo Editor/tests/fixtures/photos/smb/lockers")
        t11_path = os.path.join(root, "92-vented-single-tier-3wide-71368gy-u_f.jpg")
        t12_path = os.path.join(root, "95-vented-double-tier-3wide-72358tn-u_f.jpg")
        if not (os.path.exists(t11_path) and os.path.exists(t12_path)):
            self.skipTest("real SMB locker photo fixtures not present on this machine")
        from PIL import Image
        cases = [
            (
                "T11",
                t11_path,
                [(410, 58, 22, 11), (538, 65, 22, 11), (667, 73, 18, 7), (384, 434, 38, 58), (512, 431, 38, 58), (642, 425, 36, 56)],
            ),
            (
                "T12",
                t12_path,
                [(406, 78, 19, 9), (546, 85, 19, 9), (682, 91, 19, 9), (406, 463, 19, 9), (547, 457, 18, 9), (681, 452, 18, 8), (377, 222, 38, 64), (518, 224, 36, 62), (655, 225, 36, 60), (375, 597, 38, 64), (517, 588, 38, 64), (655, 578, 36, 62)],
            ),
        ]
        for label, path, hw_boxes in cases:
            img = np.array(Image.open(path).convert("RGBA"))
            src_lab = lab(img[..., :3])
            non_white = ~((src_lab[..., 0] > 92.0) & (np.hypot(src_lab[..., 1], src_lab[..., 2]) < 6.0))
            lbl, _ = ndi.label(non_white)
            sizes = np.bincount(lbl.ravel())
            sizes[0] = 0
            locker = ndi.binary_fill_holes(lbl == sizes.argmax())
            res = recolor(img, locker, (35, 62, 105))
            m = res["measurements"]
            self.assertGreater(m["protectedPixels"], 8000, label)
            self.assertLess(m["deltaE2000After"], 2.0, label)
            if label == "T11":
                self.assertLess(m["protectEdgeFlecks"], 50)
            out_lab = lab(res["pixels"][..., :3])
            for x, y, w, h in hw_boxes:
                patch_c = np.hypot(out_lab[y:y + h, x:x + w, 1], out_lab[y:y + h, x:x + w, 2])
                self.assertLess(float(np.median(patch_c)), 3.0, f"{label} hardware box {(x, y, w, h)} must stay neutral silver")
            opted_out = recolor(img, locker, (35, 62, 105), protect_hardware=False)
            self.assertEqual(opted_out["measurements"]["protectedPixels"], 0, label)

    def test_specular_seam_streak_is_not_locked_as_white_hole_while_compact_holes_stay_excluded(self):
        image = np.full((H, W, 4), 255, np.uint8)
        panel = np.zeros((H, W), bool)
        panel[12:110, 20:140] = True
        image[panel, :3] = (218, 198, 165)  # light tan paint on studio-white backdrop
        # Compact 6x6 studio-white cutout hole inside the panel must stay white.
        hole = np.zeros((H, W), bool)
        hole[30:36, 50:56] = True
        image[hole, :3] = (255, 255, 255)
        # Razor-thin 1 px horizontal specular highlight streak (1x80) along a painted door lip.
        seam = np.zeros((H, W), bool)
        seam[80, 30:110] = True
        image[seam, :3] = (248, 245, 238)  # L* ~ 96, C* ~ 3.5 (within _rct_WHITE_L/_rct_WHITE_C)
        # Suppose SAM excluded both the real hole and the 1 px bright seam.
        sam = panel & ~hole & ~seam
        wb = NS["_rct_studio_white_mask"](image, sam, image[..., 3] > 0, None, 16)
        self.assertIsNotNone(wb)
        self.assertTrue(wb[hole].all(), "compact studio-white cutout hole must stay in white_bg")
        self.assertFalse(wb[seam].any(), "1 px elongated specular seam streak must not be locked into white_bg")
        res = recolor(image, panel, (43, 69, 104))
        self.assertTrue((res["pixels"][hole] == image[hole]).all(), "real white hole must stay untouched")
        self.assertEqual(res["measurements"]["whiteHolesExcluded"], int(hole.sum()))

    def test_guided_rim_matting_removes_jagged_gray_protrusions_on_near_neutral_paint(self):
        # Warm-grey painted panel (C* ~ 1.8) with two recessed silver handles and 2-px neutral-chroma paint
        # lobes (matching the flat paint lightness) immediately bordering each handle rim.
        h, w = 170, 250
        image = np.full((h, w, 4), 255, np.uint8)
        panel = np.zeros((h, w), bool)
        panel[10:160, 10:240] = True
        image[panel, :3] = (176, 174, 169)
        cores = np.zeros((h, w), bool)
        paint_lobes = np.zeros((h, w), bool)
        for x0 in (55, 155):
            # Recessed silver handle with bright specular top bevel and dark inner recess.
            handle = image[54:94, x0:x0 + 26, :3]
            handle[:] = 136
            handle[:3, :] = 228
            handle[-3:, :] = 48
            handle[:, :2] = 52
            handle[:, -2:] = 112
            handle[7:15, 7:17] = 28
            handle[30:35, 3:-3] = 236
            cores[60:88, x0 + 5:x0 + 21] = True
            # 2-px neutral-chroma JPEG-like flat paint lobe right next to the handle rim (same lightness as paint).
            paint_lobes[66:78, x0 + 26:x0 + 28] = True
            image[66:78, x0 + 26:x0 + 28, :3] = (174, 174, 174)
        res = recolor(image, panel, (24, 52, 108))
        out = res["pixels"]
        np.testing.assert_array_equal(out[cores], image[cores])
        lobe_diff = out[paint_lobes, 2].astype(np.int16) - out[paint_lobes, 0].astype(np.int16)
        self.assertGreater(float(lobe_diff.min()), 45.0, "flat near-neutral paint next to a handle rim must not remain as a gray tab")

    def test_auto_protects_isolated_lock_on_achromatic_paint_without_fragmenting_continuous_hinge(self):
        # Pure achromatic grey steel door (C* = 0) with a compact round chrome lock (with a keyhole notch in the mask)
        # and a full-height vertical piano hinge along the right edge.
        h, w = 220, 220
        image = np.full((h, w, 4), 255, np.uint8)
        door = np.zeros((h, w), bool)
        door[10:210, 15:205] = True
        image[door, :3] = (145, 145, 145)
        yy, xx = np.mgrid[:h, :w]
        dist = np.hypot(yy - 110, xx - 65)
        lock = dist <= 15.0
        image[lock, :3] = 128
        image[(dist >= 12.5) & (dist <= 15.0), :3] = 35
        image[(dist >= 9.0) & (dist < 12.5) & (yy < 110), :3] = 235
        image[(dist <= 4.0) & (yy > 110), :3] = 24
        image[(dist <= 3.0) & (yy <= 110), :3] = 245
        # Continuous full-height piano hinge along x=182..192 with alternating bright/dark knuckle seams.
        for y0 in range(14, 206, 16):
            image[y0:y0 + 16, 182:192, :3] = 152
            image[y0:y0 + 2, 182:192, :3] = 34
            image[y0 + 4:y0 + 7, 184:190, :3] = 236
            image[y0 + 14:y0 + 16, 182:192, :3] = 42
        # Simulate a SAM mask with a tiny hole over the dark keyhole/glint inside the lock.
        sam = door.copy()
        sam[(dist <= 3.0)] = False
        res = recolor(image, sam, (86, 107, 121))
        out_lab = lab(res["pixels"][..., :3])
        lock_core = dist <= 11.0
        self.assertLess(float(np.median(np.hypot(out_lab[lock_core, 1], out_lab[lock_core, 2]))), 2.5, "isolated round chrome lock must stay neutral silver")
        # Paint ring 3-6 px outside the lock must be cleanly recoloured with no uneven gray halo.
        around_lock = (dist >= 18.0) & (dist <= 22.0)
        around_b_minus_r = res["pixels"][around_lock, 2].astype(np.int16) - res["pixels"][around_lock, 0].astype(np.int16)
        self.assertGreater(float(np.percentile(around_b_minus_r, 10)), 20.0, "paint around the lock must be evenly recoloured")
        # Continuous hinge must be consistently recoloured without choppy gray fragments.
        hinge = np.zeros((h, w), bool)
        hinge[20:200, 182:192] = True
        hinge_c = np.hypot(out_lab[hinge, 1], out_lab[hinge, 2])
        self.assertGreater(float(np.percentile(hinge_c, 20)), 4.0, "continuous hinge must not be chopped into isolated gray blobs")

    def test_reclaims_bright_specular_chrome_bezel_and_recolours_thin_painted_specular_seam(self):
        # Bright tan panel on studio-white carrying a bright chrome handle bezel (L* > 92),
        # a 2x110 px painted specular door-lip crease omitted from the mask, a 6x6 white hole, and a white label.
        h, w = 180, 240
        image = np.full((h, w, 4), 255, np.uint8)
        panel = np.zeros((h, w), bool)
        panel[10:170, 14:226] = True
        image[panel, :3] = (218, 198, 165)
        # Bright chrome handle whose 3-px outer bezel sits in white_bg luminance range (L* ~ 94, C* ~ 0).
        handle = np.zeros((h, w), bool)
        handle[36:78, 45:71] = True
        image[36:78, 45:71, :3] = (238, 238, 238)
        image[39:75, 48:68, :3] = (165, 165, 165)
        image[44:52, 53:62, :3] = (32, 32, 32)
        image[67:72, 49:67, :3] = (242, 242, 242)
        # Thin 2x110 px bright specular highlight along a painted door lip (omitted from SAM mask).
        seam = np.zeros((h, w), bool)
        seam[130:132, 40:150] = True
        image[seam, :3] = (249, 246, 240)
        # Compact 6x6 studio-white perforation hole (must stay pure white).
        hole = np.zeros((h, w), bool)
        hole[45:51, 155:161] = True
        image[hole, :3] = (255, 255, 255)
        # Compact white label (must stay untouched).
        label = np.zeros((h, w), bool)
        label[100:112, 135:175] = True
        image[label, :3] = (246, 246, 244)
        sam = panel & ~seam & ~hole
        res = recolor(image, sam, (43, 69, 104))
        out = res["pixels"]
        out_lab = lab(out[..., :3])
        # Bright outer silver handle bezel must stay neutral silver (not bitten by blue).
        bezel = handle & ~ndi.binary_erosion(handle, iterations=2)
        self.assertLess(float(np.median(np.hypot(out_lab[bezel, 1], out_lab[bezel, 2]))), 3.0, "bright silver handle bezel must stay neutral")
        # Thin painted specular door-lip crease must take the target hue (blue > red).
        seam_br = out[seam, 2].astype(np.int16) - out[seam, 0].astype(np.int16)
        self.assertGreater(float(np.median(seam_br)), 20.0, "thin painted specular seam must recolour cleanly")
        # Compact white hole and compact label must remain untouched.
        np.testing.assert_array_equal(out[hole], image[hole])
        np.testing.assert_array_equal(out[label], image[label])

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
            lambda: recolor(image, mask, (0, 0, 0), unmix_edges="yes"),
            lambda: recolor(image, mask, (0, 0, 0), texture=-0.1),
            lambda: recolor(image, mask, (0, 0, 0), texture=1.5),
            lambda: recolor(image, mask, (0, 0, 0), texture=True),
            lambda: recolor(image, mask, (0, 0, 0), texture="1"),
            lambda: recolor(image, mask, (0, 0, 0), texture=float("nan")),
        ):
            self.assertRaises(ValueError, call)


if __name__ == "__main__":
    unittest.main()
