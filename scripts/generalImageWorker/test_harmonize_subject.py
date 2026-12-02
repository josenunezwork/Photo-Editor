"""Tests for spatially varying illumination wrap, specular preservation, and studio-white exclusion in harmonizeSubject.py."""
from pathlib import Path
import unittest

import numpy as np
from scipy import ndimage as ndi

HELPER = Path(__file__).resolve().with_name("harmonizeSubject.py")
NS = {}
exec(compile(HELPER.read_text(encoding="utf-8"), str(HELPER), "exec"), NS)
harmonize = NS["harmonize_subject_to_scene"]
to_lin = NS["_hrm_lin"]
encode_lin = NS["_hrm_encode_lin"]
to_lab = NS["_hrm_lab"]


def _delta_e00_array(rgb_a, rgb_b):
    """Vectorized CIEDE2000 between two Nx3 uint8 sRGB arrays."""
    lab1 = to_lab(rgb_a)
    lab2 = to_lab(rgb_b)
    L1, a1, b1 = lab1[:, 0], lab1[:, 1], lab1[:, 2]
    L2, a2, b2 = lab2[:, 0], lab2[:, 1], lab2[:, 2]
    C1 = np.hypot(a1, b1)
    C2 = np.hypot(a2, b2)
    Cbar = 0.5 * (C1 + C2)
    Cbar7 = Cbar ** 7
    G = 0.5 * (1.0 - np.sqrt(Cbar7 / (Cbar7 + 25.0 ** 7)))
    ap1 = (1.0 + G) * a1
    ap2 = (1.0 + G) * a2
    Cp1 = np.hypot(ap1, b1)
    Cp2 = np.hypot(ap2, b2)
    hp1 = np.degrees(np.arctan2(b1, ap1)) % 360.0
    hp2 = np.degrees(np.arctan2(b2, ap2)) % 360.0
    dLp = L2 - L1
    dCp = Cp2 - Cp1
    dh = hp2 - hp1
    dhp = np.where((Cp1 * Cp2) == 0, 0.0, np.where(np.abs(dh) <= 180.0, dh, np.where(dh > 180.0, dh - 360.0, dh + 360.0)))
    dHp = 2.0 * np.sqrt(Cp1 * Cp2) * np.sin(np.radians(dhp * 0.5))
    Lbarp = 0.5 * (L1 + L2)
    Cbarp = 0.5 * (Cp1 + Cp2)
    hsum = hp1 + hp2
    hbarp = np.where(
        (Cp1 * Cp2) == 0, hsum,
        np.where(np.abs(hp1 - hp2) <= 180.0, 0.5 * hsum, np.where(hsum < 360.0, 0.5 * (hsum + 360.0), 0.5 * (hsum - 360.0))),
    )
    T = (1.0 - 0.17 * np.cos(np.radians(hbarp - 30.0)) + 0.24 * np.cos(np.radians(2.0 * hbarp))
         + 0.32 * np.cos(np.radians(3.0 * hbarp + 6.0)) - 0.20 * np.cos(np.radians(4.0 * hbarp - 63.0)))
    dtheta = 30.0 * np.exp(-(((hbarp - 275.0) / 25.0) ** 2))
    RC = 2.0 * np.sqrt((Cbarp ** 7) / (Cbarp ** 7 + 25.0 ** 7))
    SL = 1.0 + (0.015 * (Lbarp - 50.0) ** 2) / np.sqrt(20.0 + (Lbarp - 50.0) ** 2)
    SC = 1.0 + 0.045 * Cbarp
    SH = 1.0 + 0.015 * Cbarp * T
    RT = -np.sin(np.radians(2.0 * dtheta)) * RC
    return np.sqrt((dLp / SL) ** 2 + (dCp / SC) ** 2 + (dHp / SH) ** 2 + RT * (dCp / SC) * (dHp / SH))


class HarmonizeSpatialTest(unittest.TestCase):
    def test_planar_and_hemispherical_illumination_beats_scalar_and_recovers_light_vector(self):
        h, w = 160, 200
        yy, xx = np.mgrid[:h, :w]
        u = (xx - 100.0) / 50.0
        # Warm bright key light on the left (u < 0), cooler dim fill on the right (u > 0).
        light_lin = np.stack([
            0.34 * np.exp(-0.28 * u),
            0.30 * np.exp(-0.22 * u),
            0.25 * np.exp(-0.14 * u),
        ], axis=-1)
        rng = np.random.default_rng(42)
        albedo = np.clip(0.82 + rng.normal(0.0, 0.025, (h, w, 1)), 0.5, 1.0)
        truth_rgb = encode_lin(light_lin * albedo)
        inside = (yy >= 36) & (yy < 124) & (xx >= 50) & (xx < 150)

        flat_subject = encode_lin(np.array([0.28, 0.28, 0.28])[None, None, :] * albedo)
        src = np.full((h, w, 4), 255, dtype=np.uint8)
        src[..., :3] = truth_rgb
        src[inside, :3] = flat_subject[inside]

        scalar = harmonize(src, inside, feather_px=0.0, spatial_illumination=False, rim_wrap_px=0.0)
        spatial = harmonize(src, inside, feather_px=0.0, spatial_illumination=True, rim_wrap_px=0.0)

        self.assertEqual(spatial["counters"]["reached"], 1)
        self.assertEqual(spatial["counters"]["spatialTriggered"], 1)
        self.assertIsNotNone(spatial["illuminationModel"])
        self.assertLess(spatial["illuminationModel"]["lightDir"][0], -0.85)

        core = inside & (ndi.distance_transform_edt(inside) >= 4)
        de_in = float(np.percentile(_delta_e00_array(src[core, :3], truth_rgb[core]), 95))
        de_scalar = float(np.percentile(_delta_e00_array(scalar["pixels"][core, :3], truth_rgb[core]), 95))
        de_spatial = float(np.percentile(_delta_e00_array(spatial["pixels"][core, :3], truth_rgb[core]), 95))
        self.assertLess(de_spatial, de_scalar * 0.55)
        self.assertLessEqual(de_spatial, 3.5)
        self.assertLess(de_spatial, de_in * 0.45)
        self.assertTrue((spatial["pixels"][~inside] == src[~inside]).all())
        self.assertLessEqual(len(spatial["measurements"]), 20)

    def test_spatial_field_stays_byte_identical_when_ring_has_no_gradient(self):
        rng = np.random.default_rng(7)
        h, w = 140, 140
        img = np.full((h, w, 4), 255, dtype=np.uint8)
        img[..., :3] = np.clip(145 + rng.normal(0, 10, (h, w, 1)), 0, 255).astype(np.uint8)
        inside = np.zeros((h, w), bool)
        inside[35:105, 35:105] = True
        img[inside, :3] = (185, 180, 175)

        with_spatial = harmonize(img, inside, spatial_illumination=True, rim_wrap_px=0.0)
        without_spatial = harmonize(img, inside, spatial_illumination=False, rim_wrap_px=0.0)
        self.assertEqual(with_spatial["counters"]["reached"], 1)
        self.assertEqual(with_spatial["counters"]["spatialTriggered"], 0)
        self.assertIsNone(with_spatial["illuminationModel"])
        np.testing.assert_array_equal(with_spatial["pixels"], without_spatial["pixels"])

    def test_soft_rim_light_wrap_decays_inward_by_adjacent_background_luminance(self):
        h, w = 160, 180
        img = np.full((h, w, 4), 255, dtype=np.uint8)
        img[:, :90, :3] = (232, 224, 206)
        img[:, 90:, :3] = (52, 54, 58)
        inside = np.zeros((h, w), bool)
        inside[35:125, 45:135] = True
        img[inside, :3] = (72, 74, 78)

        wrapped = harmonize(img, inside, feather_px=0.0, spatial_illumination=False, rim_wrap_px=6.0)
        plain = harmonize(img, inside, feather_px=0.0, spatial_illumination=False, rim_wrap_px=0.0)
        self.assertGreater(wrapped["counters"]["rimWrapPixels"], 0)

        diff = wrapped["pixels"][..., :3].astype(float) - plain["pixels"][..., :3].astype(float)
        y_mid = slice(55, 105)
        d1 = diff[y_mid, 45].mean()
        d3 = diff[y_mid, 47].mean()
        d5 = diff[y_mid, 49].mean()
        d_deep = np.abs(diff[y_mid, 55:125]).max()
        self.assertGreater(d1, d3)
        self.assertGreater(d3, d5)
        self.assertGreater(d5, 0.0)
        self.assertEqual(d_deep, 0.0)
        self.assertEqual(np.abs(diff[y_mid, 130:135]).max(), 0.0)

    def test_highlight_specular_preservation_retains_gloss_without_tinting(self):
        h, w = 140, 140
        img = np.full((h, w, 4), 255, dtype=np.uint8)
        img[..., :3] = (118, 102, 82)
        inside = np.zeros((h, w), bool)
        inside[30:110, 30:110] = True
        img[inside, :3] = (145, 148, 154)
        spec = np.zeros((h, w), bool)
        spec[58:72, 58:72] = True
        img[spec, :3] = (252, 250, 248)

        kept = harmonize(img, inside, feather_px=0.0, preserve_specular=True, rim_wrap_px=0.0)
        unkept = harmonize(img, inside, feather_px=0.0, preserve_specular=False, rim_wrap_px=0.0)
        self.assertGreaterEqual(kept["counters"]["specularPreservedPixels"], int(spec.sum()))

        kept_drift = np.abs(kept["pixels"][spec, :3].astype(float) - img[spec, :3]).mean()
        unkept_drift = np.abs(unkept["pixels"][spec, :3].astype(float) - img[spec, :3]).mean()
        self.assertLess(kept_drift, unkept_drift * 0.35)
        diffuse = inside & ~spec
        np.testing.assert_array_equal(kept["pixels"][diffuse], unkept["pixels"][diffuse])

    def test_studio_white_backdrop_stays_zero_delta_and_never_bleaches_product(self):
        h, w = 160, 160
        img = np.full((h, w, 4), 255, dtype=np.uint8)
        product = np.zeros((h, w), bool)
        product[40:120, 45:115] = True
        img[product, :3] = (112, 118, 128)
        loose_mask = np.zeros((h, w), bool)
        loose_mask[24:136, 28:132] = True
        backdrop_in_mask = loose_mask & ~product

        res = harmonize(img, loose_mask, feather_px=0.0, match=("tone", "color", "contrast"))
        self.assertEqual(res["counters"]["studioWhiteExcludedPixels"], int(backdrop_in_mask.sum()))
        self.assertEqual(res["counters"]["studioWhiteRing"], 1)
        self.assertEqual(int(np.abs(res["pixels"][backdrop_in_mask, :3].astype(int) - img[backdrop_in_mask, :3]).max()), 0)
        self.assertEqual(int(np.abs(res["pixels"][~loose_mask, :3].astype(int) - img[~loose_mask, :3]).max()), 0)
        self.assertEqual(res["gains"]["lShift"], 0.0)
        self.assertGreater(res["gains"]["bShift"], 0.5)

    def test_off_white_scene_harmonizes_enclosed_white_label_without_changing_backdrop(self):
        img = np.full((100, 120, 4), 246, dtype=np.uint8)
        img[..., 3] = 255
        inside = np.zeros(img.shape[:2], bool)
        inside[20:80, 25:95] = True
        img[inside, :3] = (214, 220, 235)
        label = np.zeros_like(inside)
        label[36:50, 45:65] = True
        img[label, :3] = 251

        res = harmonize(img, inside, feather_px=0.0, preserve_specular=False, rim_wrap_px=0.0)

        self.assertEqual(res["counters"]["studioWhiteExcludedPixels"], 0)
        self.assertEqual(res["counters"]["studioWhiteRing"], 0)
        self.assertGreater(res["gains"]["lShift"], 1.0)
        self.assertTrue((res["pixels"][label, :3] != img[label, :3]).any(axis=1).all())
        np.testing.assert_array_equal(res["pixels"][~inside], img[~inside])

    def test_adversarial_white_subject_on_dark_scene_is_not_excluded_as_studio_backdrop(self):
        h, w = 140, 140
        img = np.full((h, w, 4), 255, dtype=np.uint8)
        img[..., :3] = (115, 118, 122)
        inside = np.zeros((h, w), bool)
        inside[35:105, 35:105] = True
        img[inside, :3] = (250, 250, 252)

        res = harmonize(img, inside, feather_px=0.0)
        self.assertEqual(res["counters"]["studioWhiteExcludedPixels"], 0)
        self.assertEqual(res["counters"]["studioWhiteRing"], 0)
        self.assertLess(res["gains"]["lShift"], -5.0)
        self.assertEqual(res["measurements"]["changedPixels"], int(inside.sum()))

    def test_invalid_rim_wrap_raises(self):
        img = np.full((32, 32, 4), 128, dtype=np.uint8)
        img[..., 3] = 255
        mask = np.zeros((32, 32), bool)
        mask[8:24, 8:24] = True
        with self.assertRaisesRegex(ValueError, "rim_wrap_px"):
            harmonize(img, mask, rim_wrap_px=8.0)


if __name__ == "__main__":
    unittest.main()
