"""Unit tests for same-photo periodic donor patching (donorInpaint.py)."""
import unittest
import numpy as np

from donorInpaint import donor_inpaint, edit


class DonorInpaintTest(unittest.TestCase):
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
        np.testing.assert_array_equal(out[~mask], marked[~mask])
        mae = float(np.abs(out[mask, :3].astype(np.float32) - truth[mask, :3].astype(np.float32)).mean())
        self.assertLess(mae, 2.5, f"Expected clean causal periodic propagation, got MAE={mae:.3f}")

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


if __name__ == "__main__":
    unittest.main()
