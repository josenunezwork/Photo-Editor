"""Tests for joint linear 2-side colour-line unmixing (alpha_hat, F_hat) and 4:2:0 chroma pullback in defringeSubjectEdges.py."""
from pathlib import Path
import unittest

import numpy as np
from scipy import ndimage as ndi

HELPER = Path(__file__).resolve().with_name("defringeSubjectEdges.py")
NS = {}
exec(compile(HELPER.read_text(encoding="utf-8"), str(HELPER), "exec"), NS)
defringe = NS["defringe_subject_edges"]
to_lin = NS["_dfr_linear"]
to_srgb = NS["_dfr_srgb"]
LUMA = NS["_dfr_LUMA"]


def _enc(lin):
    return np.clip(np.rint(to_srgb(lin) * 255.0), 0, 255).astype(np.uint8)


def _disk_alpha(size=180, radius=56.0):
    yy, xx = np.mgrid[:size, :size]
    dist = radius - np.hypot(yy - size / 2.0, xx - size / 2.0)
    alpha = np.clip((dist + 1.0) / 2.0, 0.0, 1.0)
    inside = alpha >= 0.5
    d_in = ndi.distance_transform_edt(inside)
    return alpha, inside, d_in


class DefringeColorLineTest(unittest.TestCase):
    def test_three_px_color_line_spill_rim_unmixes_below_2_5_srgb_rms(self):
        alpha, inside, d_in = _disk_alpha()
        rng = np.random.default_rng(11)
        fg_lin = np.clip(
            to_lin(np.array([44, 62, 92], dtype=np.float64) / 255.0)[None, None, :]
            + rng.normal(0.0, 0.001, (*alpha.shape, 3)),
            0.0, 1.0,
        )
        bg_lin = np.broadcast_to(to_lin(np.array([248, 248, 248], dtype=np.float64) / 255.0), fg_lin.shape).copy()
        truth_rgb = _enc(alpha[..., None] * fg_lin + (1.0 - alpha[..., None]) * bg_lin)

        # Plant 3 px linear background spill inside the subject (between F and B, invisible to out-of-range halo).
        rim3 = inside & (d_in <= 3.0)
        dirty_fg = np.where(rim3[..., None], 0.66 * fg_lin + 0.34 * bg_lin, fg_lin)
        src = np.full((*alpha.shape, 4), 255, dtype=np.uint8)
        src[..., :3] = _enc(alpha[..., None] * dirty_fg + (1.0 - alpha[..., None]) * bg_lin)
        src[..., 3] = rng.integers(200, 256, alpha.shape, dtype=np.uint8)

        legacy = defringe(src, alpha, alpha_source="mask", smooth_outline=0.0, speckle_px=0, hole_px=0,
                          color_line_unmix=False, chroma_pullback=False)
        upgraded = defringe(src, alpha, alpha_source="mask", smooth_outline=0.0, speckle_px=0, hole_px=0)

        c = upgraded["colorLineCounters"]
        self.assertGreater(c["reached"], 0)
        self.assertGreater(c["triggered"], 0)
        self.assertGreater(c["colorLineUnmixed"], 0)

        rms_in = float(np.sqrt(((src[rim3, :3].astype(float) - truth_rgb[rim3]) ** 2).mean()))
        rms_legacy = float(np.sqrt(((legacy["pixels"][rim3, :3].astype(float) - truth_rgb[rim3]) ** 2).mean()))
        rms_b15 = float(np.sqrt(((upgraded["pixels"][rim3, :3].astype(float) - truth_rgb[rim3]) ** 2).mean()))
        self.assertGreater(rms_in, 40.0)
        self.assertGreater(rms_legacy, 30.0)
        self.assertLess(rms_b15, rms_legacy * 0.15)
        self.assertLessEqual(rms_b15, 2.5)
        # Alpha and exterior bytes are preserved verbatim.
        np.testing.assert_array_equal(upgraded["pixels"][..., 3], src[..., 3])
        np.testing.assert_array_equal(upgraded["pixels"][alpha == 0], src[alpha == 0])
        self.assertLessEqual(len(upgraded["measurements"]), 25)
        self.assertEqual(upgraded["revision"], "defringe-subject-edges-v6")

    def test_five_px_wide_color_line_rim_is_unmixed_while_interior_stays_exact(self):
        alpha, inside, d_in = _disk_alpha()
        fg_lin = np.broadcast_to(to_lin(np.array([58, 48, 44], dtype=np.float64) / 255.0), (*alpha.shape, 3)).copy()
        bg_lin = np.broadcast_to(to_lin(np.array([236, 240, 244], dtype=np.float64) / 255.0), fg_lin.shape).copy()
        truth_rgb = _enc(alpha[..., None] * fg_lin + (1.0 - alpha[..., None]) * bg_lin)

        rim5 = inside & (d_in <= 5.0)
        spill_w = np.clip(0.40 * (1.0 - (d_in - 1.0) / 6.0), 0.12, 0.40)
        dirty_fg = np.where(rim5[..., None], (1.0 - spill_w[..., None]) * fg_lin + spill_w[..., None] * bg_lin, fg_lin)
        src = np.full((*alpha.shape, 4), 255, dtype=np.uint8)
        src[..., :3] = _enc(alpha[..., None] * dirty_fg + (1.0 - alpha[..., None]) * bg_lin)

        res = defringe(src, alpha, alpha_source="mask", smooth_outline=0.0, speckle_px=0, hole_px=0)
        rms_in = float(np.sqrt(((src[rim5, :3].astype(float) - truth_rgb[rim5]) ** 2).mean()))
        rms_out = float(np.sqrt(((res["pixels"][rim5, :3].astype(float) - truth_rgb[rim5]) ** 2).mean()))
        self.assertGreater(rms_in, 35.0)
        self.assertLessEqual(rms_out, 2.5)
        deep = inside & (d_in > 5.5)
        np.testing.assert_array_equal(res["pixels"][deep], src[deep])

    def test_420_jpeg_chroma_bleed_inward_pullback_preserves_sharp_luma(self):
        alpha, inside, d_in = _disk_alpha()
        # Hard binary cutout: neutral grey subject on vivid green backdrop.
        fg_lin = np.broadcast_to(to_lin(np.array([128, 128, 128], dtype=np.float64) / 255.0), (*alpha.shape, 3)).copy()
        bg_lin = np.broadcast_to(to_lin(np.array([28, 185, 62], dtype=np.float64) / 255.0), fg_lin.shape).copy()
        y_fg = fg_lin @ LUMA
        y_bg = bg_lin @ LUMA
        c_fg = fg_lin - y_fg[..., None]
        c_bg = bg_lin - y_bg[..., None]

        # Plant 3 px 4:2:0 chroma bleed inward: luma stays pure foreground, only chroma bleeds from bg.
        bleed_zone = inside & (d_in <= 3.0)
        beta = np.where(bleed_zone, np.clip(0.55 - 0.14 * (d_in - 1.0), 0.15, 0.55), 0.0)
        bled_fg = np.clip(fg_lin + beta[..., None] * (c_bg - c_fg), 0.0, 1.0)
        src = np.full((*alpha.shape, 4), 255, dtype=np.uint8)
        src[..., :3] = np.where(inside[..., None], _enc(bled_fg), _enc(bg_lin))
        truth_rgb = np.where(inside[..., None], _enc(fg_lin), _enc(bg_lin))

        res = defringe(src, inside, alpha_source="mask", smooth_outline=0.0, speckle_px=0, hole_px=0)
        self.assertGreater(res["colorLineCounters"]["chromaPulledBack"], 0)
        rms_in = float(np.sqrt(((src[bleed_zone, :3].astype(float) - truth_rgb[bleed_zone]) ** 2).mean()))
        rms_out = float(np.sqrt(((res["pixels"][bleed_zone, :3].astype(float) - truth_rgb[bleed_zone]) ** 2).mean()))
        self.assertGreater(rms_in, 15.0)
        self.assertLess(rms_out, rms_in * 0.20)
        self.assertLessEqual(rms_out, 2.5)
        # Linear-light luminance stays crisp while chroma bleed is pulled back.
        y_before = to_lin(src[bleed_zone, :3].astype(float) / 255.0) @ LUMA
        y_after = to_lin(res["pixels"][bleed_zone, :3].astype(float) / 255.0) @ LUMA
        self.assertLessEqual(float(np.abs(y_after - y_before).mean()), 0.01)

    def test_clean_cutout_without_spill_or_bleed_is_byte_identical(self):
        alpha, inside, _ = _disk_alpha()
        fg_lin = np.broadcast_to(to_lin(np.array([52, 74, 118], dtype=np.float64) / 255.0), (*alpha.shape, 3)).copy()
        bg_lin = np.broadcast_to(to_lin(np.array([240, 240, 240], dtype=np.float64) / 255.0), fg_lin.shape).copy()
        src = np.full((*alpha.shape, 4), 255, dtype=np.uint8)
        src[..., :3] = _enc(alpha[..., None] * fg_lin + (1.0 - alpha[..., None]) * bg_lin)

        res = defringe(src, alpha, alpha_source="mask", smooth_outline=0.0, speckle_px=0, hole_px=0)
        self.assertEqual(res["colorLineCounters"]["colorLineUnmixed"], 0)
        self.assertEqual(res["colorLineCounters"]["chromaPulledBack"], 0)
        self.assertEqual(res["changedPixels"], 0)
        np.testing.assert_array_equal(res["pixels"], src)

    def test_adversarial_edge_detail_off_color_line_is_rejected_and_preserved(self):
        alpha, inside, d_in = _disk_alpha()
        yy, xx = np.mgrid[:alpha.shape[0], :alpha.shape[1]]
        fg_lin = np.broadcast_to(to_lin(np.array([45, 70, 130], dtype=np.float64) / 255.0), (*alpha.shape, 3)).copy()
        bg_lin = np.broadcast_to(to_lin(np.array([245, 245, 245], dtype=np.float64) / 255.0), fg_lin.shape).copy()
        # Plant a real vivid orange trim/logo right inside the 1..4 px rim on the right arc.
        trim = inside & (d_in <= 4.0) & (xx > 110) & (np.abs(yy - 90) <= 18)
        fg_lin[trim] = to_lin(np.array([225, 92, 24], dtype=np.float64) / 255.0)
        src = np.full((*alpha.shape, 4), 255, dtype=np.uint8)
        src[..., :3] = _enc(alpha[..., None] * fg_lin + (1.0 - alpha[..., None]) * bg_lin)

        res = defringe(src, alpha, alpha_source="mask", smooth_outline=0.0, speckle_px=0, hole_px=0)
        self.assertGreater(res["colorLineCounters"]["adversarialRejected"], 0)
        trim_core = trim & (d_in >= 1.5)
        max_trim_delta = int(np.abs(res["pixels"][trim_core, :3].astype(int) - src[trim_core, :3]).max())
        self.assertLessEqual(max_trim_delta, 2)


if __name__ == "__main__":
    unittest.main()
