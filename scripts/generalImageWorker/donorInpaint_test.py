"""Unit tests for same-photo periodic donor patching (donorInpaint.py)."""
import tracemalloc
import unittest
from unittest import mock
import numpy as np
from scipy import ndimage

import donorInpaint as donor_mod
from donorInpaint import (
    _clean_donor_taps,
    _estimate_local_rectification,
    _has_solid_opaque_mark,
    _periodic_origins,
    donor_inpaint,
    edit,
)


def _fixture_cabinet(noise=9, shadow=25, plain=False):
    h, w = 280, 150
    yy, xx = np.mgrid[:h, :w]
    rng = np.random.default_rng(17)
    luma = 178 + 0.04 * xx + 0.02 * yy + rng.normal(0, noise, (h, w))
    # The taller middle panel prevents global periodic consensus from hiding single-donor copying.
    for i, y in enumerate((10, 52, 94, 136, 190, 232, 274)):
        luma[y:y + 2, 20:132] = 65
        if not plain and y + 30 < h:
            luma[y + 10:y + 20, 48:65] = 40
            luma[y + 12:y + 18, 50 + 2 * (i % 4):53 + 2 * (i % 4)] = 220
            luma[(yy - y - 16) ** 2 + (xx - 99) ** 2 < 36] = 45
    luma[:, 20:23] = 60
    luma[:, 129:132] = 60
    truth = np.full((h, w, 4), 255, np.uint8)
    truth[..., :3] = np.clip(np.rint(luma[..., None]), 0, 255)
    mask = (yy >= 142) & (yy < 174) & (xx >= 38) & (xx < 116) & ((yy % 12 < 6) | (xx % 29 < 3))
    marked = truth.copy()
    shade = ndimage.gaussian_filter(mask.astype(float), 3) * shadow
    marked[..., :3] = np.clip(marked[..., :3].astype(float) - shade[..., None], 0, 255)
    marked[mask, :3] = np.rint(0.6 * marked[mask, :3] + 0.4 * np.array([235, 35, 45]))
    return marked, mask, truth


class DonorInpaintTest(unittest.TestCase):
    def test_refuses_high_mae_single_donor_copying_foreign_door_tag_and_lock(self):
        marked, mask, _ = _fixture_cabinet()
        with mock.patch.object(donor_mod, "_single_donor_fixture_violation", return_value=False):
            unguarded = donor_inpaint(marked, mask, enable_rectification=False)
        self.assertEqual(unguarded["measurements"]["donorApplied"], 1)
        self.assertTrue(mask[159, 50])
        self.assertLess(int(unguarded["pixels"][159, 50, 1]), int(marked[159, 50, 1]) - 30)
        for verified in (True, False):
            with self.subTest(require_verified=verified):
                with mock.patch.object(donor_mod, "_single_donor_fixture_violation", wraps=donor_mod._single_donor_fixture_violation) as guard:
                    result = donor_inpaint(marked, mask, enable_rectification=False, require_verified=verified)
                self.assertEqual(guard.call_count, 1)
                m = result["measurements"]
                self.assertEqual(m["donorConsensusCount"], 1)
                self.assertGreater(m["donorRingMae"], 8.5)
                self.assertEqual(m["donorApplied"], 0, m)
                self.assertEqual(m["donorVerified"], 0)
                np.testing.assert_array_equal(result["pixels"], marked)

    def test_allows_high_mae_single_donor_on_plain_panel_without_islands(self):
        marked, mask, _ = _fixture_cabinet(plain=True)
        excluded = np.ones(mask.shape, dtype=bool)
        excluded[100:240] = False
        result = donor_inpaint(marked, mask, donor_exclusion=excluded, enable_rectification=False)
        m = result["measurements"]
        self.assertEqual(m["donorConsensusCount"], 1)
        self.assertGreater(m["donorRingMae"], 8.5)
        self.assertEqual(m["donorApplied"], 1, m)
        self.assertEqual(m["donorVerified"], 1)
        np.testing.assert_array_equal(result["pixels"][~mask], marked[~mask])
        np.testing.assert_array_equal(result["pixels"][..., 3], marked[..., 3])

    def test_fixture_predicate_separates_compact_detail_from_continuous_seams(self):
        mask = np.zeros((80, 180), dtype=bool)
        mask[20:60, 20:60] = True
        dist = ndimage.distance_transform_edt(~mask)
        ring = (dist > 1) & (dist <= 12)
        ys, xs = np.nonzero(mask)
        yy, xx = np.mgrid[:80, :180]
        for kind in ("plain", "speckle", "vertical", "horizontal", "diagonal", "foreign-diagonal", "lock"):
            with self.subTest(kind=kind):
                luma = np.full(mask.shape, 180.0, dtype=np.float32)
                if kind == "speckle":
                    luma[39:41, 139:141] = 25.0
                elif kind == "vertical":
                    luma[:, 39:42] = 25.0
                    luma[:, 139:142] = 25.0
                elif kind == "horizontal":
                    luma[39:42] = 25.0
                elif kind in ("diagonal", "foreign-diagonal"):
                    luma[np.abs(xx - 100 - yy) <= 2] = 25.0
                    if kind == "diagonal":
                        luma[np.abs(xx - yy) <= 2] = 25.0
                elif kind == "lock":
                    luma[(yy - 40) ** 2 + (xx - 140) ** 2 < 64] = 25.0
                rgb = np.repeat(luma[..., None], 3, axis=2)
                gx, gy = (ndimage.sobel(luma, axis=a) / 8.0 for a in (1, 0))
                result = donor_mod._single_donor_fixture_violation(rgb, gx, gy, mask, ring, ys, xs, 0.0, 100.0)
                self.assertEqual(result, kind in ("lock", "foreign-diagonal"))

    def test_strong_ring_and_consensus_fills_never_call_fixture_predicate(self):
        with mock.patch.object(donor_mod, "_single_donor_fixture_violation", side_effect=AssertionError("unexpected fixture guard")) as guard:
            self.test_aligns_three_pixel_seam_across_an_opaque_tag_beside_a_lock()
            self.test_fractional_consensus_ignores_grounded_rgb_in_its_fill_and_illumination()
        self.assertEqual(guard.call_count, 0)

    def test_refuses_high_mae_rectified_single_donor_copying_foreign_fixture(self):
        marked = self._build_perspective_louver_wall(a=-0.00058)
        rng = np.random.default_rng(23)
        marked[..., :3] = np.clip(marked[..., :3].astype(float) + rng.normal(0, 8, marked.shape[:2])[..., None], 0, 255)
        yy, xx = np.mgrid[:marked.shape[0], :marked.shape[1]]
        marked[(yy - 222) ** 2 + (xx - 143) ** 2 < 64, :3] = 25
        mask = np.zeros(marked.shape[:2], dtype=bool)
        mask[192:250, 212:278] = True
        marked[mask, :3] = (232, 46, 52)
        with mock.patch.object(donor_mod, "_donor_crop_fixture_violation", return_value=False):
            unguarded = donor_inpaint(marked, mask)
        self.assertEqual(unguarded["measurements"]["donorRectified"], 1)
        self.assertEqual(unguarded["measurements"]["donorConsensusCount"], 1)
        self.assertGreater(unguarded["measurements"]["donorRingMae"], 8.5)
        with mock.patch.object(donor_mod, "_donor_crop_fixture_violation", wraps=donor_mod._donor_crop_fixture_violation) as guard:
            result = donor_inpaint(marked, mask)
        self.assertEqual(guard.call_count, 1)
        self.assertEqual(result["measurements"]["donorApplied"], 0, result["measurements"])
        self.assertEqual(result["measurements"]["donorVerified"], 0)
        self.assertNotIn("donorRectified", result["measurements"])
        np.testing.assert_array_equal(result["pixels"], marked)

    def test_fractional_donor_rejects_a_single_excluded_tap(self):
        invalid = np.zeros((8, 8), dtype=bool)
        invalid[4, 4] = True
        ys, xs = np.array([3, 3, 7]), np.array([2, 3, 7])
        np.testing.assert_array_equal(_clean_donor_taps(invalid, ys, xs, 0.0, 0.0), [True, True, True])
        np.testing.assert_array_equal(_clean_donor_taps(invalid, ys, xs, 0.25, 0.25), [True, False, False])

    def test_periodic_rays_cannot_cross_an_excluded_relay(self):
        mask = np.array([[False, True, True, True, False]])
        excluded = np.array([[False, False, True, False, False]])
        ys, xs = np.nonzero(mask)
        np.testing.assert_array_equal(_periodic_origins(mask, xs, ys, xs, 0, 1, None), [4, 4, 4])
        np.testing.assert_array_equal(_periodic_origins(mask | excluded, xs, ys, xs, 0, 1, excluded), [-1, 4, 4])
        np.testing.assert_array_equal(_periodic_origins(mask | excluded, xs, ys, xs, 0, -1, excluded), [0, 0, -1])

    def test_repeated_bays_do_not_clone_a_separately_grounded_sticker(self):
        yy, xx = np.mgrid[:112, :252]
        phase = xx % 84
        luma = 148 + 12 * np.sin(yy / 4.1) + 10 * np.cos(phase / 4.3)
        luma -= 42 * ((phase >= 13) & (phase < 17))
        truth = np.full((112, 252, 4), 255, dtype=np.uint8)
        truth[..., :3] = np.rint(luma[..., None])
        truth[:, 168:, :3] += 8
        target = (yy >= 43) & (yy < 65) & (xx >= 111) & (xx < 139)
        distractor = (yy >= 47) & (yy < 61) & (xx >= 33) & (xx < 49)
        clean = truth.copy()
        clean[target, :3] = (30, 175, 55)
        contaminated = clean.copy()
        contaminated[distractor, :3] = (250, 24, 224)
        contamination = donor_inpaint(contaminated, target)
        self.assertEqual(contamination["measurements"]["donorApplied"], 1)
        self.assertGreater(np.count_nonzero(contamination["pixels"][target, 2] > 200), 0)

        permission = np.zeros_like(truth)
        permission[target, 3] = 255
        permission[distractor, 0] = 255
        assets = {"source": contaminated, "mask": permission}
        corrected = edit(assets, {"sourceAssetId": "source"})
        self.assertEqual(corrected["measurements"]["donorApplied"], 1)
        self.assertEqual(np.count_nonzero(corrected["pixels"][target, 2] > 200), 0)
        reference = donor_inpaint(clean, target)
        residual = np.abs(corrected["pixels"][target].astype(float) - reference["pixels"][target])
        self.assertLess(residual.mean(), 1.0)
        np.testing.assert_array_equal(corrected["pixels"][~target], contaminated[~target])
        np.testing.assert_array_equal(corrected["pixels"][..., 3], contaminated[..., 3])

        permission[~target, 0] = 255
        refused = edit(assets, {"sourceAssetId": "source"})
        self.assertEqual(refused["measurements"]["donorApplied"], 0)
        self.assertIn("No verified", refused["summary"])
        np.testing.assert_array_equal(refused["pixels"], contaminated)

    def test_fractional_consensus_ignores_grounded_rgb_in_its_fill_and_illumination(self):
        yy, xx = np.mgrid[:112, :420]
        phase = xx % 84
        luma = 148 + 12 * np.sin(yy / 4.1) + 10 * np.cos(phase / 4.3)
        luma -= 42 * ((phase >= 13) & (phase < 17))
        source = np.full((112, 420, 4), 255, dtype=np.uint8)
        source[..., :3] = np.rint(luma[..., None])
        target = (yy >= 43) & (yy < 65) & (xx >= 111) & (xx < 139)
        source[target, :3] = (30, 175, 55)
        donor_interior = (yy >= 47) & (yy < 61) & (xx >= 33) & (xx < 49)
        donor_perimeter = (yy >= 41) & (yy < 43) & (xx >= 195) & (xx < 222)
        excluded = donor_interior | donor_perimeter
        fills = []
        for colour in ((250, 24, 224), (2, 246, 240)):
            source[excluded, :3] = colour
            result = donor_inpaint(source, target, donor_exclusion=excluded)
            self.assertEqual(result["measurements"]["donorApplied"], 1)
            self.assertEqual(result["measurements"]["donorConsensusCount"], 3)
            self.assertNotEqual(result["measurements"]["donorShiftY"] % 1, 0)
            fills.append(result["pixels"][target])
            np.testing.assert_array_equal(result["pixels"][~target], source[~target])
        np.testing.assert_array_equal(*fills)

    def test_requires_solid_mark_support_around_enclosed_print(self):
        rgba = np.full((16, 16, 4), 255, dtype=np.uint8)
        mask = np.zeros((16, 16), dtype=bool)
        mask[4:12, 5:11] = True
        rgba[mask, :3] = (45, 170, 70)
        rgba[6:9, 7:10, :3] = 245

        self.assertTrue(_has_solid_opaque_mark(rgba, mask))

        # A gap connecting the interior to the surround is unsupported product detail.
        rgba[4:7, 8, :3] = 245
        self.assertFalse(_has_solid_opaque_mark(rgba, mask))

    def test_aligns_three_pixel_seam_across_an_opaque_tag_beside_a_lock(self):
        yy, xx = np.mgrid[:134, :118]
        phase = yy % 62
        shift = np.where(yy >= 62, 0, 0.45)
        seam = np.interp(xx - shift, np.arange(49, 56), [0, 15, 91, 149, 105, 2, 0], left=0, right=0)
        wood = 174 + 2.4 * (np.sin(xx * 1.4) + np.cos(xx * 1.9)) + 5 * np.cos(phase / 4)
        luma = wood - seam
        lock_x = xx - shift * 0.25
        lock = np.clip(np.minimum(lock_x - 55, 70 - lock_x), 0, 1) * ((phase >= 23) & (phase < 39))
        dials = 49 + 10 * np.cos(lock_x * np.pi / 2)
        luma = luma * (1 - lock) + dials * lock
        truth = np.full((134, 118, 4), 255, dtype=np.uint8)
        truth[..., :3] = np.rint(luma[..., None])
        mask = (phase >= 26) & (phase < 35) & (xx >= 43) & (xx < 64) & (yy >= 62) & (yy < 124)
        marked = truth.copy()
        marked[mask, :3] = (35, 166, 72)

        result = donor_inpaint(marked, mask)
        out = result["pixels"]
        self.assertEqual(result["measurements"]["donorVerified"], 1)
        np.testing.assert_array_equal(out[~mask], marked[~mask])
        np.testing.assert_array_equal(out[..., 3], marked[..., 3])
        seam_profile = out[88:97, 48:56, 0].mean(axis=0)
        truth_profile = truth[88:97, 48:56, 0].mean(axis=0)
        self.assertEqual(int(np.count_nonzero(seam_profile < 135)), 3, (seam_profile, result["measurements"]))
        center = np.average(np.arange(48, 56), weights=np.maximum(0, 135 - seam_profile))
        expected = np.average(np.arange(48, 56), weights=np.maximum(0, 135 - truth_profile))
        self.assertLess(abs(center - expected), 0.5, seam_profile)

    def test_reconstructs_perforated_grille_lattice_with_shading_ramp_and_zero_outside_delta(self):
        h, w = 220, 260
        yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
        # Shaded metallic panel with regular 2D lattice of dark 8x8 vent holes every 20 px.
        base = np.stack([
            155.0 + 0.08 * xx + 0.05 * yy,
            148.0 + 0.07 * xx + 0.05 * yy,
            138.0 + 0.06 * xx + 0.04 * yy,
        ], axis=-1)
        for cy in range(20, h - 12, 20):
            for cx in range(20, w - 12, 20):
                base[cy - 4:cy + 4, cx - 4:cx + 4] -= np.array([115.0, 112.0, 108.0], dtype=np.float32)
        truth = np.empty((h, w, 4), dtype=np.uint8)
        truth[..., :3] = np.clip(np.rint(base), 0, 255).astype(np.uint8)
        truth[..., 3] = 255

        mask = np.zeros((h, w), dtype=bool)
        mask[76:124, 96:152] = True
        marked = truth.copy()
        marked[mask, :3] = (224, 38, 42)

        res = donor_inpaint(marked, mask)
        out = res["pixels"]
        self.assertEqual(res["measurements"]["donorApplied"], 1)
        np.testing.assert_array_equal(out[~mask], marked[~mask])
        np.testing.assert_array_equal(out[..., 3], marked[..., 3])
        mae = float(np.abs(out[mask, :3].astype(np.float32) - truth[mask, :3].astype(np.float32)).mean())
        self.assertLess(mae, 1.5, f"Expected near-exact grille reconstruction, got MAE={mae:.3f}")

    def test_reconstructs_horizontal_louver_bank_with_zero_outside_delta(self):
        h, w = 200, 240
        yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
        base = np.stack([
            110.0 + 0.04 * xx + 0.03 * yy,
            130.0 + 0.04 * xx + 0.03 * yy,
            150.0 + 0.04 * xx + 0.03 * yy,
        ], axis=-1)
        # Parallel stamped louvers (period 12 px) across two side-by-side locker doors.
        for door_x0, door_x1 in ((20, 108), (124, 212)):
            for y0 in range(36, 156, 12):
                base[y0:y0 + 3, door_x0:door_x1] += 36.0
                base[y0 + 3:y0 + 6, door_x0:door_x1] -= 48.0
        truth = np.empty((h, w, 4), dtype=np.uint8)
        truth[..., :3] = np.clip(np.rint(base), 0, 255).astype(np.uint8)
        truth[..., 3] = 255

        mask = np.zeros((h, w), dtype=bool)
        mask[68:112, 138:192] = True
        marked = truth.copy()
        marked[mask, :3] = (235, 196, 28)

        permission = np.zeros_like(marked)
        permission[mask, 3] = 255
        res = edit({"source": marked, "mask": permission}, {"sourceAssetId": "source"})
        out = res["pixels"]
        self.assertEqual(res["measurements"]["donorApplied"], 1)
        np.testing.assert_array_equal(out[~mask], marked[~mask])
        np.testing.assert_array_equal(out[..., 3], marked[..., 3])
        mae = float(np.abs(out[mask, :3].astype(np.float32) - truth[mask, :3].astype(np.float32)).mean())
        self.assertLess(mae, 1.8, f"Expected near-exact louver reconstruction, got MAE={mae:.3f}")

    def test_propagates_periodically_when_mask_is_wider_than_single_clean_margin(self):
        h, w = 96, 160
        base = np.full((h, w, 3), 160.0, dtype=np.float32)
        for y0 in range(4, h, 10):
            base[y0:y0 + 3, :] = 210.0
            base[y0 + 3:y0 + 6, :] = 95.0
        truth = np.empty((h, w, 4), dtype=np.uint8)
        truth[..., :3] = base.astype(np.uint8)
        truth[..., 3] = 255

        # Mask occupies > 60% of both width and height, so no single clean shift fits without overlap.
        mask = np.zeros((h, w), dtype=bool)
        mask[16:80, 24:136] = True
        marked = truth.copy()
        marked[mask, :3] = (20, 180, 90)

        res = donor_inpaint(marked, mask)
        out = res["pixels"]
        self.assertEqual(res["measurements"]["donorApplied"], 1)
        self.assertEqual(res["measurements"]["donorPeriodic"], 1)
        self.assertEqual(res["measurements"]["donorVerified"], 1)
        self.assertEqual(res["measurements"]["donorPhaseChecked"], 1)
        np.testing.assert_array_equal(out[~mask], marked[~mask])
        np.testing.assert_array_equal(out[..., 3], marked[..., 3])
        mae = float(np.abs(out[mask, :3].astype(np.float32) - truth[mask, :3].astype(np.float32)).mean())
        self.assertLess(mae, 2.5, f"Expected clean causal periodic propagation, got MAE={mae:.3f}")

        excluded = np.zeros_like(mask)
        excluded[30:65, 16:24] = True
        marked[excluded, :3] = (250, 24, 224)
        strict = donor_inpaint(marked, mask)
        self.assertEqual(strict["measurements"]["donorPhaseChecked"], 1)
        self.assertEqual(strict["measurements"]["donorApplied"], 0)
        np.testing.assert_array_equal(strict["pixels"], marked)

        # The diagnostic route isolates read exclusions when phase verification refuses the fill.
        contaminated = donor_inpaint(marked, mask, require_verified=False)
        self.assertNotIn("donorConsensusCount", contaminated["measurements"])
        self.assertEqual(contaminated["measurements"]["donorVerified"], 0)
        self.assertGreater(np.count_nonzero(contaminated["pixels"][mask, 2] > 220), 0)
        clean = donor_inpaint(marked, mask, require_verified=False, donor_exclusion=excluded)
        self.assertNotIn("donorConsensusCount", clean["measurements"])
        self.assertEqual(clean["measurements"]["donorApplied"], 1)
        self.assertEqual(clean["measurements"]["donorVerified"], 0)
        self.assertEqual(np.count_nonzero(clean["pixels"][mask, 2] > 220), 0)
        np.testing.assert_array_equal(clean["pixels"][~mask], marked[~mask])

    def test_refuses_wide_random_scene_even_when_propagation_can_fill_it(self):
        rng = np.random.default_rng(42)
        source = rng.integers(10, 245, size=(96, 160, 4), dtype=np.uint8)
        source[..., 3] = 255
        mask = np.zeros(source.shape[:2], dtype=bool)
        mask[16:80, 24:136] = True
        source[mask, :3] = (20, 180, 90)

        result = donor_inpaint(source, mask)
        self.assertEqual(result["measurements"]["donorApplied"], 0, result["measurements"])
        self.assertEqual(result["measurements"]["donorPeriodic"], 1)
        self.assertEqual(result["measurements"]["donorPhaseChecked"], 0)
        self.assertEqual(result["measurements"]["donorVerified"], 0)
        np.testing.assert_array_equal(result["pixels"], source)
        unchecked = donor_inpaint(source, mask, require_verified=False)
        self.assertEqual(unchecked["measurements"]["donorApplied"], 1)
        self.assertEqual(unchecked["measurements"]["donorVerified"], 0)
        np.testing.assert_array_equal(unchecked["pixels"][~mask], source[~mask])

    def test_refuses_wide_periodic_scene_when_hardware_breaks_one_side(self):
        y, x = np.mgrid[:111, :161]
        vent = np.take([156, 149, 138, 67, 63, 69, 138, 150, 153, 155], y % 10)
        # A horizontally unique profile keeps alternate translations from using a plain strip.
        column = np.rint(np.interp(x, np.arange(0, 161, 5), np.random.default_rng(5).integers(-35, 36, 33)))
        source = np.full((111, 161, 4), 255, dtype=np.uint8)
        source[..., :3] = (vent + column)[..., None]
        mask = np.zeros(source.shape[:2], dtype=bool)
        mask[22:89, 24:137] = True
        truth = source.copy()
        source[mask, :3] = (20, 180, 90)
        source[40:44, 137:139, :3] = (20, 180, 90)
        source[54:58, 137:139, 3] = 128

        control = donor_inpaint(source, mask)
        self.assertEqual(control["measurements"]["donorVerified"], 1, control["measurements"])
        edited = mask & (source[..., 3] >= 240)
        np.testing.assert_array_equal(control["pixels"][~edited], source[~edited])
        np.testing.assert_array_equal(control["pixels"][..., 3], source[..., 3])
        self.assertLess(np.abs(control["pixels"][edited, :3].astype(np.float32) - truth[edited, :3]).mean(), 2.5)

        # This fastener crosses the boundary in the same phase as a dark vent on the other side.
        source[16:22, 74:79, :3] = (235, 212, 54)
        result = donor_inpaint(source, mask)
        self.assertEqual(result["measurements"]["donorApplied"], 0, result["measurements"])
        self.assertEqual(result["measurements"]["donorPeriodic"], 1)
        self.assertEqual(result["measurements"]["donorPhaseChecked"], 1)
        self.assertEqual(result["measurements"]["donorVerified"], 0)
        np.testing.assert_array_equal(result["pixels"], source)

    def test_distinguishes_a_slanted_repeat_from_drifting_periods(self):
        h, w = 121, 151
        y, x = np.mgrid[:h, :w]
        mask = np.zeros((h, w), dtype=bool)
        mask[24:97, 30:121] = True
        for drift in (0, 35):
            with self.subTest(drift=drift):
                phase = 2 * np.pi * x / 10 + 8 * (y / h) ** 2 + drift * (x / w) ** 2
                tone = 140 + 52 * np.sin(phase) + 12 * np.cos(y / 6)
                truth = np.full((h, w, 4), 255, dtype=np.uint8)
                truth[..., :3] = np.rint(tone[..., None])
                source = truth.copy()
                source[mask, :3] = (20, 180, 90)

                result = donor_inpaint(source, mask)
                self.assertEqual(result["measurements"]["donorPeriodic"], 1)
                self.assertEqual(result["measurements"]["donorPhaseChecked"], 1)
                self.assertEqual(result["measurements"]["donorVerified"], int(drift == 0), result["measurements"])
                if drift:
                    np.testing.assert_array_equal(result["pixels"], source)
                else:
                    np.testing.assert_array_equal(result["pixels"][~mask], source[~mask])
                    self.assertLess(np.abs(result["pixels"][mask, :3].astype(np.float32) - truth[mask, :3]).mean(), 2.5)

    def test_non_periodic_unique_scene_fails_closed_without_modifying_pixels(self):
        rng = np.random.default_rng(42)
        h, w = 140, 160
        source = np.empty((h, w, 4), dtype=np.uint8)
        source[..., :3] = rng.integers(10, 245, size=(h, w, 3), dtype=np.uint8)
        source[..., 3] = 255
        mask = np.zeros((h, w), dtype=bool)
        mask[50:86, 60:100] = True
        res = donor_inpaint(source, mask, require_verified=True)
        self.assertEqual(res["measurements"]["donorApplied"], 0)
        self.assertEqual(res["measurements"]["donorVerified"], 0)
        np.testing.assert_array_equal(res["pixels"], source)

    def _build_perspective_louver_wall(self, a: float = -0.00058, b: float = 0.0, h: int = 340, w: int = 560):
        """Render a multi-bay louvered panel wall under exact planar projective foreshortening."""
        cy, cx = h * 0.5, w * 0.5
        yy, xx = np.mgrid[0:h, 0:w].astype(np.float64)
        xc, yc = xx - cx, yy - cy
        denom = np.maximum(0.25, 1.0 + a * xc + b * yc)
        # Rectified plane coordinates (u, v) where bays and louvers are strictly periodic.
        u = xc / denom
        v = yc / denom
        bay_w = 88.0
        bay_u = np.mod(u + 440.0, bay_w)
        # Base metallic tone with smooth shading ramp across the wall.
        base = 166.0 + 0.03 * xc + 0.02 * yc
        # Crisp vertical door seams and top/bottom frame rails so 2-VP lines are well-defined.
        v_seam = (bay_u < 2.2) | (bay_u > bay_w - 2.2)
        h_rail = (np.abs(v + 128.0) < 2.4) | (np.abs(v - 128.0) < 2.4) | (np.abs(v + 4.0) < 2.0)
        # Stamped horizontal louvers (period 12 px) inside each bay.
        in_louver_u = (bay_u >= 14.0) & (bay_u <= bay_w - 14.0)
        in_louver_v = ((v >= -108.0) & (v <= -18.0)) | ((v >= 18.0) & (v <= 108.0))
        louver_phase = np.mod(v + 240.0, 12.0)
        luma = base.copy()
        luma = np.where(in_louver_u & in_louver_v & (louver_phase < 3.0), luma + 34.0, luma)
        luma = np.where(in_louver_u & in_louver_v & (louver_phase >= 3.0) & (louver_phase < 6.0), luma - 54.0, luma)
        luma = np.where(v_seam | h_rail, 48.0, luma)
        # Uniform off-wall margin above/below the top/bottom rails.
        on_wall = (v >= -130.5) & (v <= 130.5) & (u >= -352.0) & (u <= 352.0)
        luma = np.where(on_wall, luma, 242.0)
        truth = np.empty((h, w, 4), dtype=np.uint8)
        truth[..., 0] = np.clip(np.rint(luma - 4.0), 0, 255).astype(np.uint8)
        truth[..., 1] = np.clip(np.rint(luma), 0, 255).astype(np.uint8)
        truth[..., 2] = np.clip(np.rint(luma + 6.0), 0, 255).astype(np.uint8)
        truth[..., 3] = 255
        return truth

    @staticmethod
    def _boundary_residual_step(out_rgb: np.ndarray, truth_rgb: np.ndarray, mask: np.ndarray) -> float:
        err = out_rgb.astype(np.float32) - truth_rgb.astype(np.float32)
        h, w = mask.shape
        steps = []
        for dy, dx in ((-1, 0), (1, 0), (0, -1), (0, 1)):
            y0, y1 = max(0, -dy), min(h, h - dy)
            x0, x1 = max(0, -dx), min(w, w - dx)
            cross = mask[y0:y1, x0:x1] & ~mask[y0 + dy:y1 + dy, x0 + dx:x1 + dx]
            if cross.any():
                diff = np.abs(err[y0:y1, x0:x1][cross] - err[y0 + dy:y1 + dy, x0 + dx:x1 + dx][cross])
                steps.append(diff.mean(axis=1))
        return float(np.concatenate(steps).mean()) if steps else 0.0

    def test_rectifies_perspective_foreshortened_louver_panel_and_cuts_seam_step(self):
        truth = self._build_perspective_louver_wall(a=-0.00058)
        mask = np.zeros(truth.shape[:2], dtype=bool)
        mask[192:250, 212:278] = True
        marked = truth.copy()
        marked[mask, :3] = (232, 46, 52)

        baseline = donor_inpaint(marked, mask, enable_rectification=False)
        rectified = donor_inpaint(marked, mask, enable_rectification=True)
        self.assertEqual(rectified["measurements"].get("donorRectified"), 1, rectified["measurements"])
        self.assertEqual(rectified["measurements"]["donorVerified"], 1)
        np.testing.assert_array_equal(rectified["pixels"][~mask], marked[~mask])
        np.testing.assert_array_equal(rectified["pixels"][..., 3], marked[..., 3])

        base_mae = float(np.abs(baseline["pixels"][mask, :3].astype(np.float32) - truth[mask, :3]).mean())
        rect_mae = float(np.abs(rectified["pixels"][mask, :3].astype(np.float32) - truth[mask, :3]).mean())
        self.assertLess(rect_mae, 5.5, f"Expected accurate rectified fill, got {rect_mae:.2f} vs base {base_mae:.2f}")
        self.assertLess(rect_mae, base_mae * 0.45, f"Expected >=55% MAE drop: {base_mae:.2f} -> {rect_mae:.2f}")

        base_seam = self._boundary_residual_step(baseline["pixels"][..., :3], truth[..., :3], mask)
        rect_seam = self._boundary_residual_step(rectified["pixels"][..., :3], truth[..., :3], mask)
        self.assertLess(rect_seam, base_seam * 0.65, f"Expected >=35% seam step drop: {base_seam:.2f} -> {rect_seam:.2f}")

        # Verify sub-0.5 px vertical louver phase alignment via cross-correlation along columns.
        pred_col = rectified["pixels"][196:246, 224:266, 1].mean(axis=1).astype(np.float64)
        true_col = truth[196:246, 224:266, 1].mean(axis=1).astype(np.float64)
        pred_col -= pred_col.mean()
        true_col -= true_col.mean()
        shifts = np.linspace(-2.0, 2.0, 41)
        errs = [
            float(np.mean((ndimage.shift(pred_col, s, order=1, mode="nearest")[2:-2] - true_col[2:-2]) ** 2))
            for s in shifts
        ]
        phase_err = abs(float(shifts[int(np.argmin(errs))]))
        self.assertLessEqual(phase_err, 0.5, f"Expected periodic louver phase error <= 0.5 px, got {phase_err:.2f}")

    def test_rectified_donor_has_zero_exclusion_leaks(self):
        truth = self._build_perspective_louver_wall(a=-0.00058)
        mask = np.zeros(truth.shape[:2], dtype=bool)
        mask[192:250, 212:278] = True
        # Plant an adversarial separately-grounded sticker in the nearest perspective bay to the right.
        excluded = np.zeros_like(mask)
        excluded[194:246, 294:356] = True
        fills = []
        for colour in ((250, 24, 224), (2, 246, 240)):
            marked = truth.copy()
            marked[mask, :3] = (232, 46, 52)
            marked[excluded, :3] = colour
            res = donor_inpaint(marked, mask, donor_exclusion=excluded)
            self.assertEqual(res["measurements"]["donorApplied"], 1)
            self.assertEqual(res["measurements"]["donorVerified"], 1)
            np.testing.assert_array_equal(res["pixels"][~mask], marked[~mask])
            # Zero magenta/cyan leakage inside the reconstructed mask.
            self.assertEqual(int(np.count_nonzero(res["pixels"][mask, 2] > 215)), 0)
            fills.append(res["pixels"][mask])
        np.testing.assert_array_equal(*fills)

    def test_rectification_falls_back_to_identity_on_fronto_parallel_and_curved_adversarial_scenes(self):
        # Fronto-parallel scene (a=0, b=0): estimator returns None and output is byte-identical.
        fronto = self._build_perspective_louver_wall(a=0.0, b=0.0)
        mask = np.zeros(fronto.shape[:2], dtype=bool)
        mask[192:250, 212:278] = True
        marked = fronto.copy()
        marked[mask, :3] = (232, 46, 52)
        est = _estimate_local_rectification(marked[..., :3].astype(np.float32), ~mask, mask)
        self.assertIsNone(est)
        base = donor_inpaint(marked, mask, enable_rectification=False)
        auto = donor_inpaint(marked, mask, enable_rectification=True)
        self.assertNotIn("donorRectified", auto["measurements"])
        np.testing.assert_array_equal(auto["pixels"], base["pixels"])

        # Adversarial non-planar scene (converging lines painted over unique noise): H_rect fails self-reconstruction.
        rng = np.random.default_rng(19)
        adv = rng.integers(30, 220, size=(240, 320, 4), dtype=np.uint8)
        adv[..., 3] = 255
        # Paint converging grid lines without repeating texture so H_rect is estimated but self-reconstruction rejects it.
        yy, xx = np.mgrid[0:240, 0:320]
        for x0 in range(30, 300, 45):
            adv[:, x0:x0 + 2, :3] = 20
        for slope in (-0.12, -0.06, 0.0, 0.06, 0.12):
            line_y = np.rint(120 + slope * (xx - 650)).astype(np.int32)
            on = np.abs(yy - line_y) <= 1
            adv[on, :3] = 20
        adv_mask = np.zeros((240, 320), dtype=bool)
        adv_mask[96:144, 128:192] = True
        adv[adv_mask, :3] = (240, 40, 40)
        adv_res = donor_inpaint(adv, adv_mask, require_verified=True)
        self.assertEqual(adv_res["measurements"]["donorApplied"], 0)
        self.assertNotIn("donorRectified", adv_res["measurements"])
        np.testing.assert_array_equal(adv_res["pixels"], adv)

    def test_ribbed_panel_continues_sharp_ribbing_without_copying_nearby_slot(self):
        rng = np.random.default_rng(7)
        h, w = 220, 200
        yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
        # Vertical metallic ribbing (period 4 px) with vertical contrast gradient and sensor noise.
        contrast = 34.0 - 0.04 * yy
        luma = 172.0 + contrast * np.sin(xx * np.pi / 2.0) + rng.normal(0.0, 2.5, size=(h, w))
        # Dark vertical door seams on left and right lock horizontal alignment to the same door.
        luma[:, 22:25] = 28.0
        luma[:, 175:178] = 28.0
        # Recessed horizontal label slot directly below the sticker (like a mailbox door).
        luma[132:135, 58:142] -= 48.0
        luma[152:155, 58:142] += 36.0
        luma[135:152, 58:61] -= 32.0
        luma[135:152, 139:142] -= 32.0
        truth = np.empty((h, w, 4), dtype=np.uint8)
        truth[..., :3] = np.clip(np.rint(luma[..., None]), 0, 255).astype(np.uint8)
        truth[..., 3] = 255

        mask = np.zeros((h, w), dtype=bool)
        mask[68:116, 48:152] = True
        marked = truth.copy()
        marked[mask, :3] = (244, 244, 244)

        res = donor_inpaint(marked, mask)
        out = res["pixels"]
        self.assertEqual(res["measurements"]["donorApplied"], 1)
        self.assertEqual(res["measurements"]["donorVerified"], 1)
        np.testing.assert_array_equal(out[~mask], marked[~mask])
        np.testing.assert_array_equal(out[..., 3], marked[..., 3])
        # Interior must match clean vertical ribbing with zero copied horizontal slot edges.
        out_luma = out[..., 1].astype(np.float32)
        gy = np.abs(ndimage.sobel(out_luma, axis=0) / 8.0)
        gx = np.abs(ndimage.sobel(out_luma, axis=1) / 8.0)
        inner = ndimage.binary_erosion(mask, iterations=3)
        self.assertLess(float(np.percentile(gy[inner], 95)), 6.0)
        self.assertGreater(float(gx[inner].mean()), 0.85 * float(gx[20:55, 48:152].mean()))
        mae = float(np.abs(out[mask, :3].astype(np.float32) - truth[mask, :3].astype(np.float32)).mean())
        self.assertLess(mae, 6.0, f"Expected clean ribbed recovery without slot duplication, got MAE={mae:.2f}")

    def test_single_shift_penalizes_foreign_slot_when_flank_blocks_continuation(self):
        rng = np.random.default_rng(11)
        h, w = 220, 320
        yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
        # Vertical metallic ribbing across two side-by-side doors with realistic sensor noise (rgb_mae > 6).
        base = 162.0 + 30.0 * np.sin((xx % 160) * np.pi / 2.0) + rng.normal(0.0, 9.0, size=(h, w))
        base[:, 160:] += 10.0  # Right door is brighter so ring-only score prefers shifting vertically on left door.
        # Vertical door seams lock horizontal shift to left door unless foreign interior penalty rejects the slot.
        base[:, 10:13] = 28.0
        base[:, 156:159] = 28.0
        base[:, 170:173] = 28.0
        base[:, 316:319] = 28.0
        truth = np.empty((h, w, 4), dtype=np.uint8)
        truth[..., :3] = np.clip(np.rint(base[..., None]), 0, 255).astype(np.uint8)
        truth[..., 3] = 255

        mask = np.zeros((h, w), dtype=bool)
        mask[58:102, 42:126] = True
        marked = truth.copy()
        marked[mask, :3] = (240, 240, 240)
        # Block top flank with a dark bar right above the mask so 1D continuation declines and single-shift runs.
        marked[50:55, 42:126, :3] = 35
        # Plant a recessed horizontal label slot directly below the mask on the left door.
        marked[126:130, 52:116, :3] = 40
        marked[144:148, 52:116, :3] = 235
        marked[130:144, 52:56, :3] = 45
        marked[130:144, 112:116, :3] = 45

        res = donor_inpaint(marked, mask, enable_rectification=False)
        out = res["pixels"]
        self.assertEqual(res["measurements"]["donorApplied"], 1)
        self.assertNotIn("donorAnisotropic", res["measurements"])
        # Must pick the clean right door (dx ~ +160) rather than shifting down onto the slot (dx ~ 0, dy ~ +60).
        self.assertGreater(res["measurements"]["donorShiftX"], 100.0, res["measurements"])
        np.testing.assert_array_equal(out[~mask], marked[~mask])
        out_luma = out[..., 1].astype(np.float32)
        gy = np.abs(ndimage.sobel(out_luma, axis=0) / 8.0)
        inner = ndimage.binary_erosion(mask, iterations=3)
        self.assertLess(float(np.percentile(gy[inner], 95)), 12.0)

    def test_anisotropic_continuation_never_leaks_excluded_flank_pixels(self):
        rng = np.random.default_rng(19)
        h, w = 220, 200
        yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
        contrast = 34.0 - 0.04 * yy
        luma = 170.0 + contrast * np.sin(xx * np.pi / 2.0) + rng.normal(0.0, 5.5, size=(h, w))
        luma[:, 20:23] = 28.0
        luma[:, 177:180] = 28.0
        luma[132:136, 56:144] -= 55.0
        luma[150:154, 56:144] += 42.0
        truth = np.empty((h, w, 4), dtype=np.uint8)
        truth[..., :3] = np.clip(np.rint(luma[..., None]), 0, 255).astype(np.uint8)
        truth[..., 3] = 255
        mask = np.zeros((h, w), dtype=bool)
        mask[68:112, 48:152] = True
        excluded = np.zeros((h, w), dtype=bool)
        excluded[58:66, 94:102] = True
        fills = []
        for colour in ((250, 24, 224), (2, 246, 240)):
            marked = truth.copy()
            marked[mask, :3] = (242, 242, 242)
            marked[excluded, :3] = colour
            res = donor_inpaint(marked, mask, donor_exclusion=excluded)
            self.assertEqual(res["measurements"]["donorApplied"], 1)
            self.assertEqual(res["measurements"].get("donorAnisotropic"), 1, res["measurements"])
            np.testing.assert_array_equal(res["pixels"][~mask], marked[~mask])
            self.assertEqual(int(np.count_nonzero(res["pixels"][mask, 2] > 230)), 0)
            fills.append(res["pixels"][mask])
        np.testing.assert_array_equal(*fills)

    def test_rectified_donor_stays_within_peak_memory_bound_on_large_perspective_scene(self):
        # 1 MP perspective multi-bay wall with a large mask (~30k px) that exercises outer FFT,
        # rectification warp, recursive shift search, and sparse harmonic solve.
        h, w = 1000, 1000
        cy, cx = h * 0.5, w * 0.5
        yy, xx = np.mgrid[0:h, 0:w].astype(np.float64)
        xc, yc = xx - cx, yy - cy
        denom = np.maximum(0.25, 1.0 - 0.00032 * xc)
        u, v = xc / denom, yc / denom
        bay_w = 150.0
        bay_u = np.mod(u + 750.0, bay_w)
        base = 166.0 + 0.015 * xc + 0.01 * yc
        v_seam = (bay_u < 3.0) | (bay_u > bay_w - 3.0)
        h_rail = (np.abs(v + 360.0) < 3.0) | (np.abs(v - 360.0) < 3.0) | (np.abs(v) < 3.0)
        in_lv = (bay_u >= 18.0) & (bay_u <= bay_w - 18.0) & (np.abs(v) >= 24.0) & (np.abs(v) <= 330.0)
        lv = np.mod(v + 480.0, 18.0)
        luma = np.where(in_lv & (lv < 4.5), base + 34.0, np.where(in_lv & (lv < 9.0), base - 54.0, base))
        luma = np.where(v_seam | h_rail, 48.0, luma)
        on_wall = (np.abs(v) <= 363.0) & (np.abs(u) <= 600.0)
        luma = np.where(on_wall, luma, 242.0)
        truth = np.full((h, w, 4), 255, dtype=np.uint8)
        truth[..., 0] = np.clip(np.rint(luma - 4.0), 0, 255).astype(np.uint8)
        truth[..., 1] = np.clip(np.rint(luma), 0, 255).astype(np.uint8)
        truth[..., 2] = np.clip(np.rint(luma + 6.0), 0, 255).astype(np.uint8)
        mask = np.zeros((h, w), dtype=bool)
        mask[560:720, 390:580] = True
        marked = truth.copy()
        marked[mask, :3] = (232, 46, 52)

        tracemalloc.start()
        try:
            tracemalloc.reset_peak()
            res = donor_inpaint(marked, mask, enable_rectification=True)
            _, peak_bytes = tracemalloc.get_traced_memory()
        finally:
            tracemalloc.stop()

        peak_mb = peak_bytes / (1024 * 1024)
        self.assertEqual(res["measurements"]["donorApplied"], 1, res["measurements"])
        self.assertEqual(res["measurements"]["donorVerified"], 1, res["measurements"])
        self.assertEqual(res["measurements"].get("donorRectified"), 1, res["measurements"])
        np.testing.assert_array_equal(res["pixels"][~mask], marked[~mask])
        np.testing.assert_array_equal(res["pixels"][..., 3], marked[..., 3])
        mae = float(np.abs(res["pixels"][mask, :3].astype(np.float32) - truth[mask, :3]).mean())
        self.assertLess(mae, 6.0, f"Expected accurate rectified fill on 1 MP scene, got MAE={mae:.2f}")
        self.assertLess(peak_mb, 220.0, f"Peak traced memory {peak_mb:.1f} MiB exceeds 220 MiB worker budget")

    def test_rectified_donor_downsamples_oversized_rectified_canvas_and_keeps_accuracy(self):
        truth = self._build_perspective_louver_wall(a=-0.00058)
        mask = np.zeros(truth.shape[:2], dtype=bool)
        mask[192:250, 212:278] = True
        marked = truth.copy()
        marked[mask, :3] = (232, 46, 52)

        inv_scales: list[float] = []
        orig_warp = donor_mod._warp_rectified_context

        def spy_warp(*args, **kwargs):
            inv_scales.append(float(kwargs.get("inv_scale", 1.0)))
            return orig_warp(*args, **kwargs)

        with (
            mock.patch.object(donor_mod, "_MAX_RECT_SEARCH_PIXELS", 150_000),
            mock.patch.object(donor_mod, "_warp_rectified_context", side_effect=spy_warp),
        ):
            res = donor_inpaint(marked, mask, enable_rectification=True)

        self.assertTrue(any(s > 1.05 for s in inv_scales), f"Expected bounded downscale path, saw inv_scales={inv_scales}")
        self.assertEqual(res["measurements"]["donorApplied"], 1, res["measurements"])
        self.assertEqual(res["measurements"]["donorVerified"], 1, res["measurements"])
        self.assertEqual(res["measurements"].get("donorRectified"), 1, res["measurements"])
        np.testing.assert_array_equal(res["pixels"][~mask], marked[~mask])
        baseline = donor_inpaint(marked, mask, enable_rectification=False)
        base_mae = float(np.abs(baseline["pixels"][mask, :3].astype(np.float32) - truth[mask, :3]).mean())
        mae = float(np.abs(res["pixels"][mask, :3].astype(np.float32) - truth[mask, :3]).mean())
        self.assertLess(mae, 7.5, f"Expected accurate fill from downsampled rectified search, got MAE={mae:.2f}")
        self.assertLess(mae, base_mae * 0.45, f"Expected >=55% MAE drop: {base_mae:.2f} -> {mae:.2f}")


if __name__ == "__main__":
    unittest.main()
