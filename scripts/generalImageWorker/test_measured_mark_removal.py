import unittest
from unittest.mock import patch

import numpy as np
from PIL import Image, ImageDraw, ImageFont
from scipy import ndimage

import donorInpaint as donor_module
import measuredMarkRemoval as removal
import unmixOverlayText as overlay_recovery
from unmixOverlayText import _removal_has_mark, _uot_fit_overlay_at_boundary, recover_refused_overlay, refine_overlay_residue, unmix_overlay_text


class MeasuredMarkRemovalTest(unittest.TestCase):
    def setUp(self):
        self.source = np.full((184, 220, 4), 255, dtype=np.uint8)
        self.mask = np.zeros(self.source.shape[:2], dtype=bool)
        self.mask[64:120, 48:174] = True
        # The packed worker loads both modules into one namespace before running edit.
        self.enterContext(patch.multiple(
            removal, create=True, _removal_has_mark=_removal_has_mark,
            _removal_surface_faithful_fill=overlay_recovery._removal_surface_faithful_fill,
            _uot_robust_rgb_span=overlay_recovery._uot_robust_rgb_span,
            _removal_opaque_ink=overlay_recovery._removal_opaque_ink,
        ))

    def test_shadow_geometry_is_shared_without_relaxing_directional_admission(self):
        luma = np.zeros(self.mask.shape, dtype=np.float32)
        samples = (None, None, None, None, 0.01, None)
        fit = (np.ones_like(luma), luma)
        evidence = {}
        with patch.object(overlay_recovery, "_uot_shadow_samples", return_value=samples) as sample, patch.object(
                overlay_recovery, "_uot_fit_shadow_geometry", return_value=(1.0, fit)) as solve:
            self.assertIs(overlay_recovery._uot_fit_drop_shadow(luma, self.mask, evidence=evidence), fit)
            self.assertIsNone(overlay_recovery._uot_fit_drop_shadow(luma, self.mask, directional=True, evidence=evidence))
        sample.assert_called_once()
        solve.assert_called_once()

    def test_measured_unmix_reuses_source_evidence_and_skips_unusable_plate_fits(self):
        self.source[self.mask, :3] = (185, 55, 46)
        fit = {"isTranslucent": True, "pairs": 20, "pairedSurfaceSpan": 24.9, "fitMae": 1.0}
        evidence = {}
        with patch.object(overlay_recovery, "_uot_fit_drop_shadow", return_value=None), patch.object(
                overlay_recovery, "_uot_fit_overlay_across_strokes", return_value=fit) as estimate, patch.object(
                overlay_recovery, "_uot_rgb_to_lab_u8", wraps=overlay_recovery._uot_rgb_to_lab_u8) as lab, patch.object(
                overlay_recovery, "_uot_detect_plates") as plates:
            for boundary in (False, True):
                result = unmix_overlay_text(self.source, self.mask, edit_mask=self.mask, report_opacity_evidence=True,
                                            allow_boundary_recovery=boundary, _measured_evidence=evidence,
                                            _require_measured_fit=True)
                np.testing.assert_array_equal(result["pixels"], self.source)
        estimate.assert_called_once()
        lab.assert_called_once()
        plates.assert_not_called()

    def run_edit(self, source, *, lama=None, vent_guard=False, recover=recover_refused_overlay):
        permission = np.zeros_like(source)
        permission[self.mask, 3] = 255
        with patch.multiple(removal, create=True, unmix_overlay_text=unmix_overlay_text,
                            refine_overlay_residue=refine_overlay_residue,
                            recover_refused_overlay=recover,
                            inpaint_local_region=lama,
                            _MEASURED_REMOVAL_INPAINT_QUALIFIED=lama is not None,
                            _MEASURED_REMOVAL_VENT_GUARD=vent_guard):
            result = removal.edit({"source": source, "mask": permission}, {"sourceAssetId": "source"})
        np.testing.assert_array_equal(result["pixels"][~self.mask], source[~self.mask])
        np.testing.assert_array_equal(result["pixels"][..., 3], source[..., 3])
        return result

    def test_interior_neutral_plate_is_not_opaque_ink(self):
        y, x = np.indices((300, 300))
        ground = np.clip(128 + (y - 150) * 2, 48, 214)
        source = np.full((300, 300, 4), 255, dtype=np.uint8)
        source[..., :3] = ground[..., None]
        self.mask = (x >= 90) & (x < 150) & (y >= 80) & (y < 220)
        pigment = np.array([220, 40, 40])
        opacity = 0.6
        source[self.mask, :3] = np.rint((1 - opacity) * ground[self.mask, None] + opacity * pigment)
        fit = dict(overlayR=220, overlayG=40, overlayB=40, overlayAlpha=opacity, fitMae=1)
        plate = np.rint((1 - opacity) * 240 + opacity * pigment)
        for x_start, colour, protected in ((110, plate, False), (90, plate, True), (110, (204, 90, 48), True)):
            with self.subTest(x=x_start, colour=colour):
                label = (x >= x_start) & (x < x_start + 20) & (y >= 138) & (y < 162)
                marked = source.copy()
                marked[label, :3] = colour
                ink = overlay_recovery._removal_opaque_ink(marked[..., :3], self.mask, fit)
                self.assertEqual(int(ink[label].sum()), int(label.sum()) if protected else 0)
                result = self.run_edit(marked)
                output = result["pixels"]
                if protected:
                    np.testing.assert_array_equal(output[label], marked[label])
                else:
                    self.assertEqual(result["measurements"]["removalMethod"], 2)
                    rgb = output[self.mask, :3].astype(np.int16)
                    self.assertEqual(np.count_nonzero(rgb[:, 0] - rgb[:, 1:].max(axis=1) >= 40), 0)
                    self.assertGreaterEqual(output[label, :3].mean(), 215)

    def test_low_chroma_pigment_does_not_exempt_an_interior_plate(self):
        y, x = np.indices((100, 100))
        ground = np.where(y < 50, 48, 196)
        mask = (x >= 20) & (x < 80) & (y >= 20) & (y < 80)
        label = (x >= 40) & (x < 60) & (y >= 46) & (y < 54)
        pigment = np.array([140, 120, 95])
        opacity = 0.6
        rgb = np.broadcast_to(ground[..., None], (100, 100, 3)).astype(np.uint8).copy()
        rgb[mask] = np.rint((1 - opacity) * ground[mask, None] + opacity * pigment)
        rgb[label] = np.rint((1 - opacity) * 242 + opacity * pigment)
        fit = dict(overlayR=140, overlayG=120, overlayB=95, overlayAlpha=opacity, fitMae=1)
        ink = overlay_recovery._removal_opaque_ink(rgb, mask, fit)
        self.assertTrue(ink[label].all())

    def test_flat_samples_restore_the_uniform_surface(self):
        self.source[..., :3] = 212
        marked = self.source.copy()
        marked[75:106, 60:156, :3] = (125, 15, 180)
        with patch.object(removal, "_removal_directional_grain") as transfer:
            result = self.run_edit(marked)
        transfer.assert_not_called()
        self.assertEqual(result["measurements"]["removalMethod"], 1)
        np.testing.assert_array_equal(result["pixels"], self.source)

    def test_shaded_surface_without_a_mark_is_left_untouched(self):
        for height, width in ((100, 100), (200, 200), (203, 201)):
            with self.subTest(height=height, width=width):
                y, x = np.indices((height, width))
                source = np.full((height, width, 4), 255, dtype=np.uint8)
                source[..., :3] = (100 + 9 * y // height + 3 * (x >= width // 2))[..., None]
                self.mask = ((x >= width // 3) & (x < width * 2 // 3)
                             & (y >= height // 3) & (y < height * 2 // 3))
                before = source.copy()
                result = self.run_edit(source)
                self.assertEqual(result["measurements"]["removalMethod"], 0)
                self.assertEqual(result["summary"], "No mark found to remove.")
                np.testing.assert_array_equal(result["pixels"], before)

    def test_thin_low_contrast_mark_still_admits_uniform_fill(self):
        self.source[..., :3] = 180
        marked = self.source.copy()
        marked[86, 71:83, :3] = (180, 171, 180)
        result = self.run_edit(marked)
        self.assertEqual(result["measurements"]["removalMethod"], 1)
        np.testing.assert_array_equal(result["pixels"], self.source)

    def test_mark_colour_can_differ_from_a_surround_with_matching_channel_ranges(self):
        backdrop = np.array([(shade,) * 3 for shade in range(120, 170, 2)], dtype=np.uint8)
        target = np.tile([124, 144, 164], (2, 2, 1)).astype(np.uint8)
        self.assertTrue(_removal_has_mark(target, np.ones((2, 2), dtype=bool), backdrop))

    def test_same_colour_neighbour_cannot_hide_a_mark_or_receive_its_fill(self):
        for height, width in ((100, 100), (200, 200), (203, 201)):
            with self.subTest(height=height, width=width):
                y, x = np.indices((height, width))
                left, right = width // 3, width * 2 // 3
                top, bottom = height // 3, height * 2 // 3
                self.mask = (x >= left) & (x < right) & (y >= top) & (y < bottom)
                clean = np.full((height, width, 4), 255, dtype=np.uint8)
                clean[..., :3] = 160
                neighbour = (y >= top) & (y < top + 2) & (x >= right) & (x < right + 18)
                clean[neighbour, :3] = 146
                marked = clean.copy()
                ink = self.mask & (x >= right - 5) & (y < bottom - 4)
                marked[ink, :3] = 146
                with patch.object(removal, '_removal_has_mark', wraps=_removal_has_mark) as admission:
                    result = self.run_edit(marked)
                self.assertEqual(admission.call_count, 1)
                self.assertEqual(result['measurements']['removalMethod'], 1)
                self.assertLess(np.abs(result['pixels'][ink, :3].astype(int) - 160).mean(), 14)
                np.testing.assert_array_equal(result['pixels'][neighbour], clean[neighbour])

    def test_a_continuing_same_colour_seam_is_not_a_mark(self):
        for height, width in ((100, 100), (200, 200), (203, 201)):
            with self.subTest(height=height, width=width):
                y, x = np.indices((height, width))
                self.mask = ((x >= width // 3) & (x < width * 2 // 3)
                             & (y >= height // 3) & (y < height * 2 // 3))
                source = np.full((height, width, 4), 255, dtype=np.uint8)
                source[..., :3] = 160
                source[height // 2:height // 2 + 2, :, :3] = 146
                with patch.object(removal, '_removal_has_mark', wraps=_removal_has_mark) as admission:
                    result = self.run_edit(source)
                self.assertEqual(admission.call_count, 1)
                self.assertEqual(result['measurements']['removalMethod'], 0)
                np.testing.assert_array_equal(result['pixels'], source)

    def test_distinct_printed_sticker_over_texture_uses_the_qualified_inpainter(self):
        self.source[:, ::4, :3] = (25, 32, 41)
        marked = self.source.copy()
        marked[69:110, 55:160, :3] = (210, 35, 40)
        marked[85:88, 75:140, :3] = (42, 230, 165)

        def inpaint(source, mask):
            np.testing.assert_array_equal(source, marked)
            np.testing.assert_array_equal(mask, self.mask)
            return {"pixels": self.source, "measurements": {}}

        result = self.run_edit(marked, lama=inpaint)
        self.assertEqual(result["measurements"]["removalMethod"], 3)
        np.testing.assert_array_equal(result["pixels"], self.source)

    def _noisy_texture_with_sticker(self):
        rng = np.random.default_rng(7)
        self.source[..., :3] = rng.integers(40, 200, size=self.source.shape[:2] + (1,)) + rng.integers(-20, 20, size=self.source.shape[:2] + (3,))
        self.source[..., :3] = np.clip(self.source[..., :3], 0, 255)
        marked = self.source.copy()
        marked[69:110, 55:160, :3] = (210, 35, 40)
        marked[85:88, 75:140, :3] = (42, 230, 165)
        return marked

    def test_unqualified_lama_and_unverified_donor_still_synthesises_texture_not_a_flat_fill(self):
        marked = self._noisy_texture_with_sticker()
        unverified = {"pixels": marked, "measurements": {"donorApplied": 0, "donorVerified": 0, "donorConfidence": 0.05}}
        with patch.object(removal, "donor_inpaint", create=True, return_value=unverified):
            result = self.run_edit(marked, lama=None)
        self.assertNotEqual(result["measurements"]["removalMethod"], 0)
        self.assertEqual(result["measurements"]["removalMethod"], 4)
        inside = result["pixels"][self.mask, :3].astype(float)
        near = ndimage.distance_transform_edt(~self.mask)
        ring = self.source[(near > 0) & (near <= 12), :3].astype(float)
        self.assertGreater(inside.std(axis=0).mean(), 0.6 * ring.std(axis=0).mean())
        self.assertLess(inside.std(axis=0).mean(), 1.4 * ring.std(axis=0).mean())
        self.assertLess(abs(inside.mean() - ring.mean()), 12.0)
        # No trace of the red sticker.
        self.assertLess(float(np.mean((inside[:, 0] - inside[:, 1]) > 80)), 0.01)

    def test_mask_above_the_single_pass_limit_is_refused_not_banded(self):
        # 0917732a31 dropped the banded texture path on purpose: unblended bands read as blocks, so a mask over
        # the single-pass limit now gets no draft pixels and a real inpainter or another method takes the region.
        rng = np.random.default_rng(11)
        h, w = 420, 520
        source = np.full((h, w, 4), 255, dtype=np.uint8)
        source[..., :3] = np.clip(rng.integers(40, 200, size=(h, w, 1)) + rng.integers(-20, 20, size=(h, w, 3)), 0, 255)
        mask = np.zeros((h, w), dtype=bool)
        mask[100:320, 80:440] = True  # 79,200 px
        self.assertGreater(int(mask.sum()), removal._TEXTURE_MAX_MASK_PIXELS)
        marked = source.copy()
        marked[mask, :3] = (210, 35, 40)
        permission = np.zeros_like(marked)
        permission[mask, 3] = 255
        with patch.multiple(removal, create=True, unmix_overlay_text=unmix_overlay_text,
                            refine_overlay_residue=refine_overlay_residue,
                            recover_refused_overlay=recover_refused_overlay,
                            inpaint_local_region=None, _MEASURED_REMOVAL_INPAINT_QUALIFIED=False,
                            _MEASURED_REMOVAL_VENT_GUARD=False), patch.object(
                                removal, "_removal_synthesise_texture_pass",
                                wraps=removal._removal_synthesise_texture_pass) as single_pass:
            result = removal.edit({"source": marked, "mask": permission}, {"sourceAssetId": "source"})
        self.assertEqual(single_pass.call_count, 0)
        self.assertEqual(result["measurements"]["removalMethod"], 0)
        self.assertNotIn("textureTiles", result["measurements"])
        np.testing.assert_array_equal(result["pixels"], marked)

    def test_texture_synthesis_needs_an_opaque_mark_and_visible_context(self):
        self.source[..., :3] = np.random.default_rng(3).integers(60, 180, size=(184, 220, 1))
        self.assertEqual(self.run_edit(self.source)["measurements"]["removalMethod"], 0)

    def test_thin_strokes_are_removed_only_with_a_corroborated_thin_fit(self):
        y, x = np.indices(self.mask.shape)
        stroke = np.zeros(self.mask.shape, dtype=bool)
        for row in range(40, 140, 12):
            stroke[row:row + 2, 30:190] = True
        self.mask = ndimage.binary_dilation(stroke, iterations=4)
        for name, low in (("two tones", ((y // 24 + x // 24) % 2).astype(bool)), ("one tone", (x * 7 + y * 13) % 10 == 0)):
            with self.subTest(name):
                source = np.full((*self.mask.shape, 4), 255, dtype=np.uint8)
                source[..., :3] = 205
                source[low, :3] = 120
                marked = source.copy()
                marked[stroke, :3] = np.rint(0.6 * np.array([200, 40, 40]) + 0.4 * source[stroke, :3])
                measurements = self.run_edit(marked)["measurements"]
                if name == "two tones":
                    self.assertEqual(measurements["removalMethod"], 2)
                    self.assertEqual(measurements["measuredThinStrokeFit"], 1)
                    self.assertAlmostEqual(measurements["overlayAlpha"], 0.6, delta=0.03)
                    # An established recovery still wins: the thin fit is tried only after it refuses.
                    established = (marked.copy(), {"overlayAlpha": 0.5, "fitMae": 1.0})
                    with patch.object(overlay_recovery, "_uot_estimate_overlay_thin") as thin:
                        result = self.run_edit(marked, recover=lambda *args, **kwargs: established)
                    thin.assert_not_called()
                    self.assertEqual(result["measurements"]["overlayAlpha"], 0.5)
                    self.assertNotIn("measuredThinStrokeFit", result["measurements"])
                else:
                    self.assertNotEqual(measurements["removalMethod"], 2)
                    self.assertNotIn("measuredThinStrokeFit", measurements)

    def test_translucent_text_over_a_visible_join_recovers_a_measured_opacity(self):
        self.source[:, :114, :3] = 210
        self.source[:, 114:, :3] = 157
        self.source[:, 110:117, :3] = 30
        overlay = Image.new("RGBA", (220, 184))
        draw = ImageDraw.Draw(overlay)
        ink = (196, 24, 80, 145)
        draw.text((112, 94), "EDIT", anchor="mm", font=ImageFont.load_default(size=44),
                  fill=ink, stroke_width=2, stroke_fill=ink)
        support = np.asarray(overlay)[..., 3] > 0
        marked = np.asarray(Image.alpha_composite(Image.fromarray(self.source), overlay))
        result = self.run_edit(marked)
        self.assertEqual(result["measurements"]["removalMethod"], 2)
        self.assertAlmostEqual(result["measurements"]["overlayAlpha"], 145 / 255, delta=0.04)
        diff = result["pixels"][support, :3].astype(float) - self.source[support, :3]
        self.assertLess(np.abs(diff).mean(), 10)

    def test_thin_ink_over_a_multitone_panel_recovers_the_source(self):
        self.source[..., :3] = (191, 195, 197)
        self.source[:, 83:130, :3] = (134, 135, 139)
        self.source[:, 130:163, :3] = (192, 83, 64)
        self.source[97:109, :, :3] //= 2
        ink = np.zeros_like(self.mask)
        ink[86:93, 51:171] = True
        marked = self.source.copy()
        marked[ink, :3] = np.rint(0.41 * self.source[ink, :3] + 0.59 * np.array([25, 64, 223]))
        self.mask = ndimage.binary_dilation(ink, iterations=6)
        fit = _uot_fit_overlay_at_boundary(marked[..., :3].astype(np.float32), ink, ink, None)
        self.assertIsNotNone(fit)
        self.assertAlmostEqual(fit["alpha"], 0.59, delta=0.06)
        self.assertLessEqual(fit["fitMae"], 3.5)
        recovered, measurements = recover_refused_overlay(marked, self.mask)
        self.assertAlmostEqual(measurements["overlayAlpha"], 0.59, delta=0.06)
        self.assertLessEqual(measurements["fitMae"], 3.5)
        error = np.abs(recovered[ink, :3].astype(float) - self.source[ink, :3])
        self.assertLessEqual(error.mean(), 6)
        np.testing.assert_array_equal(recovered[~ink], marked[~ink])

    def test_opaque_green_ink_cannot_establish_transmittance(self):
        self.source[..., :3] = (191, 168, 110)
        self.source[:, 104:132, :3] = (44, 46, 49)
        marked = self.source.copy()
        ink = np.zeros_like(self.mask)
        ink[84:91, 52:170] = True
        marked[ink, :3] = (41, 141, 75)
        self.assertIsNone(_uot_fit_overlay_at_boundary(marked[..., :3].astype(np.float32), ink, ink, None))
        self.assertNotEqual(self.run_edit(marked)["measurements"]["removalMethod"], 2)

    def test_shaded_grained_uniform_surface_preserves_gradient_and_grain(self):
        rng = np.random.default_rng(7)
        h, w = self.source.shape[:2]
        yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
        plane = np.stack([
            54.0 + 0.05 * xx + 0.04 * yy,
            92.0 + 0.04 * xx + 0.05 * yy,
            68.0 + 0.03 * xx + 0.03 * yy,
        ], axis=-1)
        grain = rng.normal(0.0, 1.4, size=(h, w, 3))
        self.source[..., :3] = np.clip(np.rint(plane + grain), 0, 255).astype(np.uint8)
        marked = self.source.copy()
        marked[76:108, 62:158, :3] = (232, 232, 232)
        result = self.run_edit(marked)
        self.assertEqual(result["measurements"]["removalMethod"], 1)
        patch = result["pixels"][self.mask, :3].astype(np.float32)
        plane_truth = plane[self.mask]
        flat_med = np.median(self.source[~self.mask, :3].reshape(-1, 3), axis=0)
        # Underlying shaded surface matches the true plane far better than a flat constant fill,
        # while high-frequency grain std stays close to the surrounding painted metal instead of zero.
        mae_vs_plane = float(np.abs(patch - plane_truth).mean())
        mae_flat_vs_plane = float(np.abs(flat_med - plane_truth).mean())
        self.assertGreater(float(patch.std()), 0.8)
        self.assertLess(mae_vs_plane, mae_flat_vs_plane)
        self.assertLess(mae_vs_plane, 2.2)

    def directional_grain_scene(self):
        self.mask[:] = False
        self.mask[45:139, 49:171] = True
        noise = np.random.default_rng(73).normal(size=self.mask.shape)
        grain = ndimage.gaussian_filter(noise, sigma=(2.2, 0.35))
        self.source[..., :3] = np.rint(170 + 1.9 * grain[..., None] / grain.std())
        marked = self.source.copy()
        marked[self.mask, :3] = (220, 35, 60)
        return marked

    def test_directional_grain_does_not_repeat_the_surround_at_the_mirror_period(self):
        marked = self.directional_grain_scene()
        with patch.object(removal, "_removal_directional_grain", return_value=None):
            mirrored = self.run_edit(marked)["pixels"]
        result = self.run_edit(marked)
        self.assertEqual(result["measurements"]["removalMethod"], 1)

        def correlation(field, axis, lag):
            rows = np.moveaxis(field[51:133, 55:165, 0].astype(float), axis, 0)
            return np.corrcoef(rows[:-lag].ravel(), rows[lag:].ravel())[0, 1]

        repaired = result["pixels"]
        truth_period = correlation(self.source, 0, 28)
        self.assertGreater(abs(correlation(mirrored, 0, 28) - truth_period), 0.60)
        self.assertAlmostEqual(correlation(repaired, 0, 28), truth_period, delta=0.20)
        for axis in range(2):
            self.assertAlmostEqual(correlation(repaired, axis, 2), correlation(self.source, axis, 2),
                                   delta=0.24)
        interior = np.s_[51:133, 55:165, 0]
        self.assertAlmostEqual(repaired[interior].std(), self.source[interior].std(), delta=0.35)
        boundary = self.mask[:, 1:] != self.mask[:, :-1]
        def average_seam(image):
            return np.abs(np.diff(image[..., 0].astype(float), axis=1))[boundary].mean()
        self.assertLessEqual(average_seam(repaired), average_seam(mirrored) + 0.2)
        np.testing.assert_array_equal(repaired, self.run_edit(marked)["pixels"])

    def test_oblique_grain_preserves_its_own_wavelength(self):
        self.mask[:] = False
        self.mask[42:109, 34:113] = True
        yy, xx = np.indices(self.mask.shape)
        noise = np.random.default_rng(245).normal(0, 0.7, self.mask.shape)
        self.source[..., :3] = np.rint(173 + 1.9 * np.sin(0.85 * (xx + yy / 4)) + noise)[..., None]
        marked = self.source.copy()
        marked[self.mask, :3] = (220, 35, 60)
        with patch.object(removal, "_removal_directional_grain", return_value=None):
            mirrored = self.run_edit(marked)["pixels"]
        repaired = self.run_edit(marked)["pixels"]

        def correlation(image, axis, lag):
            samples = np.moveaxis(image[48:103, 40:107, 0].astype(float), axis, 0)
            return np.corrcoef(samples[lag:].ravel(), samples[:-lag].ravel())[0, 1]

        expected = correlation(self.source, 0, 28)
        self.assertLess(abs(correlation(repaired, 0, 28) - expected),
                        abs(correlation(mirrored, 0, 28) - expected))
        self.assertAlmostEqual(correlation(repaired, 1, 7), correlation(self.source, 1, 7), delta=0.25)

    def test_grain_transfer_preserves_the_one_pixel_exclusion(self):
        marked = self.directional_grain_scene()
        self.mask[88, 99] = False
        # Keep an equal-colour pixel touching the mark, inside the mask's bounding rectangle.
        marked[self.mask, :3] = 178
        marked[88, 99, :3] = 178
        with patch.object(removal, "_removal_directional_grain", return_value=None) as transfer:
            legacy = self.run_edit(marked)["pixels"]
        transfer.assert_called_once()
        result = self.run_edit(marked)
        self.assertEqual(result["measurements"]["removalMethod"], 1)
        self.assertGreater(np.count_nonzero(result["pixels"] != legacy), 0)
        np.testing.assert_array_equal(result["pixels"][88, 99], marked[88, 99])

    def test_conflicting_surround_returns_the_exact_prior_fill(self):
        for conflict in ("direction", "contrast", "seam"):
            with self.subTest(conflict=conflict):
                marked = self.directional_grain_scene()
                if conflict == "direction":
                    marked[45:139, 171:195, :3] = self.source[:24, :94, :3].transpose(1, 0, 2)
                elif conflict == "contrast":
                    strip = marked[45:139, 171:195, :3]
                    strip[:] = np.rint((strip.astype(float) - 170) * 1.8 + 170)
                else:
                    marked[45:139, 178:179, :3] += 6
                with patch.object(removal, "_removal_directional_grain", return_value=None) as transfer:
                    legacy = self.run_edit(marked)["pixels"]
                transfer.assert_called_once()
                result = self.run_edit(marked)
                self.assertEqual(result["measurements"]["removalMethod"], 1)
                np.testing.assert_array_equal(result["pixels"], legacy)

    def test_translucent_text_with_drop_shadow_runs_residue_refinement(self):
        self.source[:, :114, :3] = 255
        self.source[:, 114:, :3] = 172
        self.source[:, 114:118, :3] = 52
        overlay = Image.new("RGBA", (220, 184))
        draw = ImageDraw.Draw(overlay)
        font = ImageFont.load_default(size=42)
        # Drop shadow behind translucent crimson lettering (matches promotional overlays with dark shadow).
        draw.text((115, 97), "SALE", anchor="mm", font=font, fill=(24, 18, 20, 130), stroke_width=2, stroke_fill=(24, 18, 20, 130))
        draw.text((112, 94), "SALE", anchor="mm", font=font, fill=(198, 24, 48, 165), stroke_width=2, stroke_fill=(198, 24, 48, 165))
        marked = np.asarray(Image.alpha_composite(Image.fromarray(self.source), overlay))
        refine_calls = []
        def spy_refine(*args, **kwargs):
            refine_calls.append(kwargs)
            return refine_overlay_residue(*args, **kwargs)
        permission = np.zeros_like(marked)
        permission[self.mask, 3] = 255
        with patch.object(overlay_recovery, "refine_overlay_residue", spy_refine), patch.multiple(
                            removal, create=True, unmix_overlay_text=unmix_overlay_text,
                            refine_overlay_residue=spy_refine, recover_refused_overlay=recover_refused_overlay,
                            inpaint_local_region=None,
                            _MEASURED_REMOVAL_INPAINT_QUALIFIED=False):
            result = removal.edit({"source": marked, "mask": permission}, {"sourceAssetId": "source"})
        self.assertEqual(result["measurements"]["removalMethod"], 2)
        self.assertEqual(len(refine_calls), 1)
        self.assertTrue(refine_calls[0].get("clean_white_backdrop"))
        diff = np.abs(result["pixels"][self.mask, :3].astype(float) - self.source[self.mask, :3])
        self.assertLess(float(diff.mean()), 8.0)

    def test_established_overlay_returns_its_refined_pixels_without_trying_recovery(self):
        self.source[:, :114, :3] = 210
        self.source[:, 114:, :3] = 157
        marked = self.source.copy()
        marked[78:105, 60:165, :3] = (210, 60, 45)
        permission = np.zeros_like(marked)
        permission[self.mask, 3] = 255
        fit = {"isTranslucent": 1, "samplePairs": 20, "pairedSurfaceSpan": 53,
               "fitMae": 1.0, "changedPixels": 100, "overlayAlpha": 0.6}
        refined = self.source.copy()
        refined[91, 112, :3] = marked[91, 112, :3]
        with patch.multiple(removal, create=True,
                            unmix_overlay_text=lambda *args, **kwargs: {"pixels": self.source, "measurements": fit},
                            refine_overlay_residue=lambda *args, **kwargs: {"pixels": refined},
                            recover_refused_overlay=lambda *_: self.fail("The established fit was admitted")), patch.object(
                                removal, "_removal_has_occluder", return_value=False):
            result = removal.edit({"source": marked, "mask": permission}, {"sourceAssetId": "source"})
        self.assertEqual(result["measurements"]["removalMethod"], 2)
        self.assertEqual(result["measurements"]["overlayAlpha"], 0.6)
        np.testing.assert_array_equal(result["pixels"], refined)

    def test_unmeasurable_region_returns_no_draft_pixels(self):
        self.source[..., :3] = np.random.default_rng(1).integers(60, 180, size=(184, 220, 1))
        result = self.run_edit(self.source, lama=lambda *_: self.fail("The texture has no covering mark"))
        self.assertEqual(result["measurements"]["removalMethod"], 0)
        np.testing.assert_array_equal(result["pixels"], self.source)

    def test_vent_guard_skips_lama_on_perforated_grille_lattice(self):
        self.source[..., :3] = (182, 170, 152)
        # Stamp a regular 2D lattice of dark 10x10 vent holes across the panel around the mask.
        for cy in range(28, 160, 22):
            for cx in range(24, 198, 22):
                self.source[cy - 5:cy + 5, cx - 5:cx + 5, :3] = (18, 18, 20)
        marked = self.source.copy()
        marked[self.mask, :3] = (220, 32, 54)
        # Default-off: LaMa runs when the vent guard flag is not opted in.
        default_res = self.run_edit(marked, lama=lambda src, _m: {"pixels": self.source, "measurements": {}})
        self.assertEqual(default_res["measurements"]["removalMethod"], 3)
        self.assertNotIn("ventGuardTriggered", default_res["measurements"])
        # Opted-in: vent guard skips LaMa on perforated grilles.
        result = self.run_edit(marked, lama=lambda *_: self.fail("Vent guard must skip LaMa on perforated grilles"), vent_guard=True)
        self.assertEqual(result["measurements"]["removalMethod"], 0)
        self.assertEqual(result["measurements"].get("ventGuardTriggered"), 1)
        np.testing.assert_array_equal(result["pixels"], marked)

    def test_vent_guard_skips_lama_on_stamped_horizontal_louver_bank(self):
        self.source[..., :3] = (128, 146, 162)
        # Stamp parallel horizontal louvers (period 10 px) across an adjacent panel at the mark's Y-band.
        for y0 in (72, 82, 92, 102):
            self.source[y0:y0 + 2, 10:44, :3] = (152, 170, 186)
            self.source[y0 + 2:y0 + 4, 10:44, :3] = (86, 102, 118)
        marked = self.source.copy()
        marked[self.mask, :3] = (232, 102, 48)
        result = self.run_edit(marked, lama=lambda *_: self.fail("Vent guard must skip LaMa on horizontal louver banks"), vent_guard=True)
        self.assertEqual(result["measurements"]["removalMethod"], 0)
        self.assertEqual(result["measurements"].get("ventGuardTriggered"), 1)
        np.testing.assert_array_equal(result["pixels"], marked)

    def test_narrow_uniform_margin_near_product_uses_clean_sample_fill(self):
        # Pure white studio corner with a dark product only 14 px above the mark (inside far 12..24 px ring,
        # outside near 1..10 px ring) and faint gray specks inside the mark.
        self.source[..., :3] = 255
        self.source[:50, :, :3] = (28, 24, 22)
        marked = self.source.copy()
        marked[self.mask, :3] = 241
        result = self.run_edit(marked)
        self.assertEqual(result["measurements"]["removalMethod"], 1)
        np.testing.assert_array_equal(result["pixels"], self.source)

    def test_boundary_fit_rejects_coloured_product_continuing_across_mask_edge(self):
        # A vivid green product surface continuing across the mask edge has near-zero shift between
        # masked and exterior samples, so boundary regression must refuse instead of fitting a phantom overlay.
        h, w = 220, 260
        source = np.full((h, w, 4), 255, dtype=np.uint8)
        source[:, :140, :3] = (12, 146, 68)
        source[:, 140:, :3] = (38, 178, 96)
        self.mask = np.zeros((h, w), dtype=bool)
        self.mask[60:160, 60:200] = True
        L, a, b = overlay_recovery._uot_rgb_to_lab_u8(source[..., :3])
        seed, fringe = overlay_recovery._uot_detect_strokes(L, a, b, self.mask, "auto")
        self.assertGreater(int(seed.sum()), 1000)
        self.assertIsNone(_uot_fit_overlay_at_boundary(source[..., :3].astype(np.float32), seed, fringe, None))
        result = self.run_edit(source)
        self.assertEqual(result["measurements"]["removalMethod"], 0)
        np.testing.assert_array_equal(result["pixels"], source)

    def test_novel_translucent_overlay_recovers_low_chroma_text_over_vivid_product_and_refuses_sham(self):
        h, w = 240, 320
        clean = np.full((h, w, 4), 255, dtype=np.uint8)
        clean[:, :110, :3] = (14, 142, 66)
        clean[:, 110:210, :3] = (26, 94, 118)
        clean[:, 210:, :3] = (196, 188, 168)
        self.mask = np.zeros((h, w), dtype=bool)
        self.mask[50:190, 48:272] = True
        # Clean sham with vivid product surfaces must trigger zero writes.
        sham = self.run_edit(clean)
        self.assertEqual(sham["measurements"]["removalMethod"], 0)
        np.testing.assert_array_equal(sham["pixels"], clean)

        # Plant low-chroma sky-blue translucent strokes (Lab C < 22) over the vivid multi-tone surface.
        ink_mask = np.zeros((h, w), dtype=bool)
        ink_mask[102:118, 72:248] = True
        ink_mask[132:148, 72:248] = True
        ink_rgb = np.array([158.0, 201.0, 222.0], dtype=np.float32)
        alpha = 0.70
        marked = clean.copy()
        marked[ink_mask, :3] = np.clip(
            np.rint((1.0 - alpha) * clean[ink_mask, :3].astype(np.float32) + alpha * ink_rgb),
            0, 255,
        ).astype(np.uint8)

        with patch.object(
            overlay_recovery, "_uot_recover_novel_translucent_overlay",
            wraps=overlay_recovery._uot_recover_novel_translucent_overlay,
        ) as spy_novel:
            result = self.run_edit(marked)
        self.assertEqual(spy_novel.call_count, 1)
        self.assertEqual(result["measurements"]["removalMethod"], 2)
        before_mae = float(np.abs(marked[ink_mask, :3].astype(float) - clean[ink_mask, :3]).mean())
        after_mae = float(np.abs(result["pixels"][ink_mask, :3].astype(float) - clean[ink_mask, :3]).mean())
        self.assertLess(after_mae, before_mae * 0.35)
        # Clean product pixels inside the permission box away from ink strokes remain untouched.
        clean_product = self.mask & ~ndimage.binary_dilation(ink_mask, iterations=2)
        np.testing.assert_array_equal(result["pixels"][clean_product, :3], clean[clean_product, :3])

    def test_scaled_stroke_shadow_fit_recovers_wide_native_drop_shadow_without_affecting_1mp_strokes(self):
        # Ordinary thin 1 MP strokes and solid coloured product regions stay at scale 1 (byte-identical path).
        thin = np.zeros((160, 200), dtype=bool)
        thin[75:81, 40:160] = True
        self.assertEqual(overlay_recovery._uot_stroke_scale(thin), 1)
        solid_blob = np.zeros((200, 200), dtype=bool)
        solid_blob[20:180, 20:180] = True
        self.assertEqual(overlay_recovery._uot_stroke_scale(solid_blob), 1)

        # Native high-resolution thick stroke (half-width >= 10 px) with a wide displaced drop shadow.
        h, w = 320, 420
        luma = np.full((h, w), 210.0, dtype=np.float32)
        strokes = np.zeros((h, w), dtype=bool)
        strokes[90:120, 70:320] = True
        strokes[160:190, 70:320] = True
        strokes[90:190, 70:100] = True
        self.assertGreaterEqual(overlay_recovery._uot_stroke_scale(strokes), 2)
        blurred = ndimage.gaussian_filter(strokes.astype(np.float32), sigma=10.0, mode="constant")
        shifted = ndimage.shift(blurred, (24.0, 28.0), order=1, mode="constant")
        shadow_alpha = np.clip(shifted * 0.45, 0.0, 0.85)
        shadowed_luma = np.where(strokes, luma, luma * (1.0 - shadow_alpha)).astype(np.float32)
        fit = overlay_recovery._uot_fit_drop_shadow(shadowed_luma, strokes, directional=True)
        self.assertIsNotNone(fit)
        recovered_alpha, _ = fit
        shadow_zone = (~strokes) & (shadow_alpha >= 0.25)
        self.assertGreater(float(recovered_alpha[shadow_zone].mean()), 0.15)

    def test_vent_guard_delegates_continuous_louver_bank_to_verified_periodic_donor(self):
        # Continuous stamped horizontal louver bank (period 10 px) across the panel with shading ramp.
        h, w = self.source.shape[:2]
        yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
        base = np.stack([
            124.0 + 0.04 * xx + 0.03 * yy,
            142.0 + 0.04 * xx + 0.03 * yy,
            158.0 + 0.04 * xx + 0.03 * yy,
        ], axis=-1)
        for y0 in range(12, h - 10, 10):
            base[y0:y0 + 2, 10:w - 10] += 30.0
            base[y0 + 2:y0 + 5, 10:w - 10] -= 44.0
        self.source[..., :3] = np.clip(np.rint(base), 0, 255).astype(np.uint8)
        self.mask = np.zeros((h, w), dtype=bool)
        self.mask[64:118, 62:156] = True
        marked = self.source.copy()
        marked[self.mask, :3] = (232, 92, 42)

        # Standalone worker path (built-in verified periodic donor, LaMa never invoked).
        result = self.run_edit(
            marked,
            lama=lambda *_: self.fail("Periodic vent delegation must never invoke LaMa"),
            vent_guard=True,
        )
        self.assertEqual(result["measurements"]["removalMethod"], 3)
        self.assertEqual(result["measurements"].get("ventGuardTriggered"), 1)
        self.assertEqual(result["measurements"].get("ventDonorDelegated"), 1)
        self.assertEqual(result["measurements"].get("donorVerified"), 1)
        mae = float(np.abs(result["pixels"][self.mask, :3].astype(np.float32) - self.source[self.mask, :3]).mean())
        self.assertLess(mae, 2.0, f"Expected accurate periodic louver delegation, got MAE={mae:.3f}")

        # Verify sub-0.5 px louver phase error inside the filled patch.
        pred_col = result["pixels"][68:114, 70:148, 1].mean(axis=1).astype(np.float64)
        true_col = self.source[68:114, 70:148, 1].mean(axis=1).astype(np.float64)
        pred_col -= pred_col.mean()
        true_col -= true_col.mean()
        shifts = np.linspace(-2.0, 2.0, 41)
        errs = [
            float(np.mean((ndimage.shift(pred_col, s, order=1, mode="nearest")[2:-2] - true_col[2:-2]) ** 2))
            for s in shifts
        ]
        self.assertLessEqual(abs(float(shifts[int(np.argmin(errs))])), 0.5)

        # Also verify direct delegation to donor_inpaint when loaded into module globals.
        calls = []
        def spy_donor(src, m, **kwargs):
            calls.append(kwargs)
            return donor_module.donor_inpaint(src, m, **kwargs)

        with patch.multiple(removal, create=True, donor_inpaint=spy_donor):
            delegated = self.run_edit(
                marked,
                lama=lambda *_: self.fail("Periodic vent delegation must never invoke LaMa"),
                vent_guard=True,
            )
        self.assertEqual(len(calls), 1)
        self.assertTrue(calls[0].get("require_verified"))
        self.assertEqual(delegated["measurements"].get("ventDonorDelegated"), 1)
        mae_del = float(np.abs(delegated["pixels"][self.mask, :3].astype(np.float32) - self.source[self.mask, :3]).mean())
        self.assertLess(mae_del, 2.0)

    def test_ink_nullspace_chroma_cone_precleaning_strips_collar_bleed_with_zero_outside_writes(self):
        h, w = self.source.shape[:2]
        self.source[..., :3] = (146, 150, 154)
        for y0 in range(12, h - 10, 10):
            self.source[y0:y0 + 2, 10:w - 10, :3] = (182, 186, 190)
            self.source[y0 + 2:y0 + 5, 10:w - 10, :3] = (96, 100, 104)
        self.mask = np.zeros((h, w), dtype=bool)
        self.mask[68:116, 66:154] = True
        marked = self.source.copy()
        marked[self.mask, :3] = (234, 34, 48)
        # Inject simulated 4:2:0 JPEG red chroma bleed in the 1..3 px exterior collar without shifting luminance.
        dist = ndimage.distance_transform_edt(~self.mask)
        collar = (dist > 0.0) & (dist <= 3.0)
        bled = marked[collar, :3].astype(np.float32)
        bled[:, 0] = np.clip(bled[:, 0] + 36.0, 0, 255)
        bled[:, 1] = np.clip(bled[:, 1] - 18.0, 0, 255)
        bled[:, 2] = np.clip(bled[:, 2] - 18.0, 0, 255)
        marked[collar, :3] = np.rint(bled).astype(np.uint8)

        work, count = removal._removal_preclean_ink_chroma_cone(marked, self.mask)
        self.assertGreater(count, 100)
        # Luminance of pre-cleaned collar pixels stays invariant while chroma spill drops.
        raw_luma = marked[collar, :3].astype(np.float32).mean(axis=1)
        clean_luma = work[collar, :3].astype(np.float32).mean(axis=1)
        self.assertLess(float(np.abs(clean_luma - raw_luma).max()), 2.0)
        raw_red_excess = float((marked[collar, 0].astype(np.float32) - marked[collar, 1].astype(np.float32)).mean())
        clean_red_excess = float((work[collar, 0].astype(np.float32) - work[collar, 1].astype(np.float32)).mean())
        self.assertLess(clean_red_excess, raw_red_excess * 0.35)

        # End-to-end edit must improve inside MAE over un-cleaned scoring while modifying 0 exterior pixels.
        with patch.object(removal, "_removal_preclean_ink_chroma_cone", return_value=(marked, 0)):
            without_preclean = self.run_edit(
                marked, lama=lambda *_: self.fail("Must not invoke LaMa"), vent_guard=True
            )
        with_preclean = self.run_edit(
            marked, lama=lambda *_: self.fail("Must not invoke LaMa"), vent_guard=True
        )
        self.assertEqual(with_preclean["measurements"].get("ventDonorDelegated"), 1)
        self.assertGreater(with_preclean["measurements"].get("chromaPrecleanPixels", 0), 100)
        mae_without = float(np.abs(without_preclean["pixels"][self.mask, :3].astype(np.float32) - self.source[self.mask, :3]).mean())
        mae_with = float(np.abs(with_preclean["pixels"][self.mask, :3].astype(np.float32) - self.source[self.mask, :3]).mean())
        self.assertLess(mae_with, mae_without)
        self.assertLess(mae_with, 4.0)
        np.testing.assert_array_equal(with_preclean["pixels"][~self.mask], marked[~self.mask])

    def test_chroma_cone_precleaning_does_not_alter_same_colour_outer_product_neighbour(self):
        # Adversarial same-colour red panel continuing into the outer ring: ring_p99 suppresses false precleaning.
        self.source[..., :3] = (210, 42, 52)
        marked = self.source.copy()
        marked[self.mask, :3] = (224, 34, 48)
        work, count = removal._removal_preclean_ink_chroma_cone(marked, self.mask)
        self.assertEqual(count, 0)
        np.testing.assert_array_equal(work, marked)

    @staticmethod
    def _panel_with_lock_and_serial(h=184, w=220):
        # Neutral panel with a seam, a dark metallic lock and an engraved serial that cross the banner edge.
        y, x = np.indices((h, w))
        base = np.zeros((h, w, 3), dtype=np.float32)
        base[:] = (152, 154, 158)
        base += (y[..., None] - h / 2) * 0.15
        base[(x >= 90) & (x < 130) & (y >= 50) & (y < 135)] = (58, 60, 66)
        base[(x >= 106) & (x < 114) & (y >= 85) & (y < 105)] = (18, 18, 20)
        for i, x_start in enumerate(range(150, 200, 7)):
            base[(x >= x_start) & (x < x_start + 3) & (y >= 80 + (i % 2) * 4) & (y < 100)] = (90, 92, 96)
        base[:, 40:42] = (110, 112, 116)
        base += np.random.default_rng(5).normal(0, 1.5, size=base.shape)
        source = np.full((h, w, 4), 255, dtype=np.uint8)
        source[..., :3] = np.clip(np.rint(base), 0, 255)
        return source

    def _banner_mask(self):
        self.mask = np.zeros((184, 220), dtype=bool)
        self.mask[64:120, 30:200] = True
        return self.mask

    def _occluder(self, marked):
        # (flat-colour occluder evidence, substrate seen through it)
        rgb = marked[..., :3]
        distance = ndimage.distance_transform_edt(~self.mask)
        samples = rgb[(distance > 0) & (distance <= 24)]
        return (removal._removal_has_occluder(rgb, self.mask, samples, distance=distance),
                removal._removal_substrate_transmits(rgb, self.mask, distance))

    def test_dense_translucent_red_ink_over_a_lock_is_unmixed_not_sent_to_the_inpainter(self):
        source = self._panel_with_lock_and_serial()
        mask = self._banner_mask()
        marked = source.copy()
        marked[mask, :3] = np.clip(np.rint(0.35 * source[mask, :3] + 0.65 * np.array([210, 28, 28])), 0, 255)
        # The flat-colour test alone still sees a covering mark; the substrate seen through it exempts it.
        self.assertEqual(self._occluder(marked), (True, True))

        def inpaint(_source, _mask):
            raise AssertionError("translucent ink must not reach the inpainter")

        result = self.run_edit(marked, lama=inpaint)
        self.assertEqual(result["measurements"]["removalMethod"], 2)
        self.assertEqual(result["measurements"]["translucentInkEvidence"], 1)
        self.assertAlmostEqual(result["measurements"]["overlayAlpha"], 0.65, delta=0.04)
        error = np.abs(result["pixels"][mask, :3].astype(float) - source[mask, :3])
        self.assertLess(error.mean(), 6)
        keyhole = np.zeros_like(mask)
        keyhole[85:105, 106:114] = True
        self.assertLess(np.abs(result["pixels"][keyhole, :3].astype(float) - source[keyhole, :3]).mean(), 6)

    def test_opaque_stickers_over_the_same_lock_stay_occluders(self):
        source = self._panel_with_lock_and_serial()
        mask = self._banner_mask()
        flat = source.copy()
        flat[mask, :3] = (210, 28, 28)
        printed = flat.copy()
        printed[85:88, 60:170, :3] = (42, 230, 165)
        # A sticker whose mask is drawn 1-6 px loose keeps real substrate in the inner band.
        loose = []
        for margin in (1, 2, 3, 6):
            sticker = source.copy()
            sticker[64 + margin:120 - margin, 30 + margin:200 - margin, :3] = (210, 28, 28)
            loose.append((f"loose{margin}", sticker))
        # A glossy opaque sticker: smooth sheen, no substrate edges carried through.
        y, x = np.indices(mask.shape)
        glossy = flat.copy()
        sheen = np.clip(40 - np.hypot(y - 80, x - 90) * 0.6, 0, 40)
        glossy[mask, :3] = np.clip(np.array([210, 28, 28]) + sheen[mask, None], 0, 255)
        for name, marked in [("flat", flat), ("printed", printed), ("glossy", glossy), *loose]:
            with self.subTest(name):
                self.assertEqual(self._occluder(marked), (True, False))
                calls = []

                def inpaint(_source, _mask):
                    calls.append(1)
                    return {"pixels": source, "measurements": {}}

                result = self.run_edit(marked, lama=inpaint)
                self.assertEqual(result["measurements"]["removalMethod"], 3)
                self.assertNotIn("translucentInkEvidence", result["measurements"])
                self.assertEqual(len(calls), 1)

    def test_transmission_without_a_working_unmix_falls_back_to_the_inpainter(self):
        source = self._panel_with_lock_and_serial()
        mask = self._banner_mask()
        marked = source.copy()
        marked[mask, :3] = np.clip(np.rint(0.35 * source[mask, :3] + 0.65 * np.array([210, 28, 28])), 0, 255)
        refused = {"pixels": marked, "measurements": {"isTranslucent": False, "samplePairs": 0, "fitMae": 99,
                                                      "changedPixels": 0, "overlayAlpha": 0}}
        calls = []

        def inpaint(_source, _mask):
            calls.append(1)
            return {"pixels": source, "measurements": {}}

        permission = np.zeros_like(marked)
        permission[mask, 3] = 255
        with patch.multiple(removal, create=True, unmix_overlay_text=lambda *a, **k: refused,
                            refine_overlay_residue=refine_overlay_residue,
                            recover_refused_overlay=lambda *a, **k: None,
                            inpaint_local_region=inpaint, _MEASURED_REMOVAL_INPAINT_QUALIFIED=True,
                            _MEASURED_REMOVAL_VENT_GUARD=False):
            result = removal.edit({"source": marked, "mask": permission}, {"sourceAssetId": "source"})
        self.assertEqual(result["measurements"]["removalMethod"], 3)
        self.assertEqual(len(calls), 1)


if __name__ == "__main__":
    unittest.main()
