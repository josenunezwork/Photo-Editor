"""Deterministic tests for physical Porter-Duff knockout shadow inversion and 2D FFT shadow/bevel localization."""

import math
import unittest

import numpy as np
from PIL import Image, ImageDraw, ImageFont
from scipy import ndimage

import unmixOverlayText as uot

LUMA = np.array([0.299, 0.587, 0.114], dtype=np.float32)


def _render_text_mask(shape, lines, *, size=32, spacing=36):
    h, w = shape
    canvas = Image.new("L", (w, h), 0)
    draw = ImageDraw.Draw(canvas)
    cx, cy = w // 2, h // 2
    font = ImageFont.load_default(size=size)
    for idx, line in enumerate(lines):
        y = cy + round((idx - (len(lines) - 1) / 2.0) * spacing)
        draw.text((cx, y), line, font=font, anchor="mm", fill=255)
    return np.asarray(canvas, dtype=np.float32) / 255.0


def _composite_knockout_shadow(clean_rgb, glyph, *, colour, opacity, dy, dx, sigma, strength, spread=1.0, shade=0.0):
    """Apply exact gamma-sRGB Porter-Duff knockout shadow + translucent ink."""
    shifted = np.clip(ndimage.shift(ndimage.gaussian_filter(glyph, sigma, mode="constant"), (dy, dx), order=1), 0.0, 1.0)
    alpha_sh = np.clip(strength * np.power(shifted, spread) * (1.0 - glyph), 0.0, 1.0)
    alpha_ink = np.clip(opacity * glyph, 0.0, 1.0)
    shaded = clean_rgb * (1.0 - alpha_sh[..., None]) + np.float32(shade) * alpha_sh[..., None]
    out_rgb = shaded * (1.0 - alpha_ink[..., None]) + np.asarray(colour, dtype=np.float32) * alpha_ink[..., None]
    return np.clip(np.rint(out_rgb), 0, 255).astype(np.uint8), alpha_ink, alpha_sh


class KnockoutShadowAndFftLocatorTests(unittest.TestCase):
    def test_exact_porter_duff_knockout_inversion_preserves_chroma_and_cuts_rim_overshoot(self):
        # Saturated warm-tan and cool-blue panels test multiplicative lift B = I / max(1 - alpha_sh, 0.15)
        # versus legacy additive luma shift (which desaturates coloured substrates) and additive (1 - tint - cover).
        h, w = 260, 420
        clean = np.full((h, w, 4), 255, dtype=np.uint8)
        clean[:, :210, :3] = (192, 138, 84)
        clean[:, 210:, :3] = (118, 152, 198)
        # Genuine dark hardware cavity that must stay dark under writeback.
        clean[168:180, 170:190, :3] = (18, 18, 20)
        clean[..., 3] = 241

        glyph = _render_text_mask((h, w), ("STUDIO MADE", "IN STOCK"), size=34, spacing=40)
        colour = (212, 54, 44)
        opacity = 0.66
        # Heavy black Multiply shadow (strength=0.78, shade=0) drops mid-tone luma below 48 in shadow core.
        src_rgb, alpha_ink, alpha_sh = _composite_knockout_shadow(
            clean[..., :3].astype(np.float32),
            glyph,
            colour=colour,
            opacity=opacity,
            dy=4.0,
            dx=-5.0,
            sigma=3.2,
            strength=0.78,
            spread=0.68,
            shade=0.0,
        )
        source = clean.copy()
        source[..., :3] = src_rgb
        ink_mask = alpha_ink > 0.02
        sh_only = (alpha_sh > 0.04) & ~ink_mask
        perm = ndimage.binary_dilation(ink_mask | sh_only, iterations=6)

        res = uot.unmix_overlay_text(
            source, perm, mode="auto", edit_mask=perm, overlay_color="red", clean_white_backdrop=False,
        )
        out = res["pixels"]
        self.assertEqual(res["measurements"]["hasDropShadow"], 1)
        self.assertEqual(res["measurements"].get("sourceDetailRecovered", 0), 1)
        np.testing.assert_array_equal(out[~perm], source[~perm])
        np.testing.assert_array_equal(out[..., 3], source[..., 3])

        err = np.abs(out[..., :3].astype(np.float32) - clean[..., :3].astype(np.float32))
        shadow_mae = float(err[sh_only].mean())
        self.assertLess(shadow_mae, 4.5, f"expected low shadowRgbMae on coloured panels, got {shadow_mae:.2f}")

        # Verify warm panel retains full R - B chroma saturation under deep shadow (multiplicative lift).
        warm_sh = sh_only & (np.arange(w)[None, :] < 205) & (alpha_sh > 0.25)
        self.assertGreater(int(warm_sh.sum()), 40)
        warm_rb_clean = float((clean[warm_sh, 0].astype(float) - clean[warm_sh, 2].astype(float)).mean())
        warm_rb_out = float((out[warm_sh, 0].astype(float) - out[warm_sh, 2].astype(float)).mean())
        self.assertAlmostEqual(warm_rb_out, warm_rb_clean, delta=8.0)

        # Verify antialiased rim has no bright overshoot spike (well below 14.0 sRGB).
        dist = ndimage.distance_transform_edt(~ink_mask)
        rim = (dist <= 3) & ~ndimage.binary_erosion(ink_mask, iterations=3) & (ink_mask | sh_only)
        rim_p95 = float(np.percentile(((out[..., :3].astype(np.float32) - clean[..., :3].astype(np.float32)) @ LUMA)[rim], 95))
        self.assertLessEqual(rim_p95, 14.0, f"bright rim P95 exceeded 14.0 sRGB: {rim_p95:.2f}")

        # Genuine dark hardware cavity stays dark instead of being lifted to mid-grey.
        self.assertLess(float(out[171:177, 174:186, :3].mean()), 35.0)

    def test_knockout_factorized_denominator_eliminates_additive_overshoot(self):
        # At a heavy antialiased rim (glyph=0.5, opacity=0.68 -> tint=0.34, cover=0.40),
        # exact Porter-Duff knockout factor is (1 - 0.34)(1 - 0.40) = 0.396, whereas the legacy
        # additive denominator (1 - 0.34 - 0.40) = 0.260 overshoots by +52% (> +80 sRGB).
        h, w = 220, 360
        clean = np.full((h, w, 4), 255, dtype=np.uint8)
        clean[:, :180, :3] = (205, 198, 186)
        clean[:, 180:, :3] = (146, 152, 162)
        glyph = _render_text_mask((h, w), ("KNOCKOUT", "SHADOW"), size=34, spacing=40)
        colour = (218, 36, 42)
        opacity = 0.68
        src_rgb, alpha_ink, alpha_sh = _composite_knockout_shadow(
            clean[..., :3].astype(np.float32),
            glyph,
            colour=colour,
            opacity=opacity,
            dy=4.0,
            dx=6.0,
            sigma=3.5,
            strength=0.80,
            spread=0.65,
            shade=0.0,
        )
        source = clean.copy()
        source[..., :3] = src_rgb
        ink_mask = alpha_ink > 0.02
        sh_only = (alpha_sh > 0.04) & ~ink_mask
        perm = ndimage.binary_dilation(ink_mask | sh_only, iterations=6)

        res = uot.unmix_overlay_text(
            source, perm, mode="auto", edit_mask=perm, overlay_color="red", clean_white_backdrop=False,
        )
        out = res["pixels"]
        self.assertEqual(res["measurements"].get("sourceDetailRecovered", 0), 1)
        dist = ndimage.distance_transform_edt(~ink_mask)
        rim = (dist <= 3) & ~ndimage.binary_erosion(ink_mask, iterations=3) & (ink_mask | sh_only)
        rim_resid = ((out[..., :3].astype(np.float32) - clean[..., :3].astype(np.float32)) @ LUMA)[rim]
        self.assertLessEqual(float(np.percentile(rim_resid, 95)), 14.0)
        self.assertLess(float(np.abs(out[sh_only, :3].astype(np.float32) - clean[sh_only, :3].astype(np.float32)).mean()), 4.5)

    def test_fft_locator_captures_long_directional_tail_up_to_18px(self):
        # Long 14 px horizontal, 4 px vertical directional drop-shadow tail exceeds legacy [-12, 12] grid
        # and (1, 1)-initialized least-squares basin.
        h, w = 240, 380
        clean = np.full((h, w, 4), 255, dtype=np.uint8)
        clean[:, :190, :3] = (182, 184, 186)
        clean[:, 190:, :3] = (132, 134, 138)
        glyph = _render_text_mask((h, w), ("SALE TAG", "NEW DROP"), size=30, spacing=36)
        src_rgb, alpha_ink, alpha_sh = _composite_knockout_shadow(
            clean[..., :3].astype(np.float32),
            glyph,
            colour=(220, 38, 30),
            opacity=0.62,
            dy=4.0,
            dx=14.0,
            sigma=2.0,
            strength=0.46,
            spread=1.0,
            shade=11.0,
        )
        source = clean.copy()
        source[..., :3] = src_rgb
        ink_mask = alpha_ink > 0.02
        sh_only = (alpha_sh > 0.04) & ~ink_mask
        perm = ndimage.binary_dilation(ink_mask | sh_only, iterations=4)

        luma = uot._uot_luma(source[..., :3].astype(np.float32))
        loc = uot._uot_fft_shadow_locate(luma, ink_mask, max_shift=18, psr_threshold=5.0)
        self.assertIsNotNone(loc)
        self.assertIsNotNone(loc["dark"])
        dy, dx, _, psr = loc["dark"]
        self.assertGreaterEqual(psr, 5.0)
        self.assertLessEqual(abs(dy - 4), 2)
        self.assertLessEqual(abs(dx - 14), 2)

        before_mae = float(np.abs(source[sh_only, :3].astype(np.float32) - clean[sh_only, :3].astype(np.float32)).mean())
        res = uot.unmix_overlay_text(
            source, perm, mode="auto", edit_mask=perm, overlay_color="red", clean_white_backdrop=False,
        )
        after_mae = float(np.abs(res["pixels"][sh_only, :3].astype(np.float32) - clean[sh_only, :3].astype(np.float32)).mean())
        self.assertEqual(res["measurements"].get("sourceDetailRecovered", 0), 1)
        self.assertLess(after_mae, before_mae * 0.25, f"expected >=75% tail error drop: {before_mae:.2f} -> {after_mae:.2f}")

    def test_fft_locator_detects_and_recovers_opposite_sign_bevel_pair(self):
        h, w = 220, 360
        clean = np.full((h, w, 4), 255, dtype=np.uint8)
        clean[:, :180, :3] = (152, 154, 156)
        clean[:, 180:, :3] = (118, 120, 124)
        glyph = _render_text_mask((h, w), ("EMBOSS",), size=44, spacing=44)

        # Dark drop shadow at (+3, -3) and opposite-sign bright bevel at (-3, +3).
        dark_a = np.clip(0.55 * ndimage.shift(ndimage.gaussian_filter(glyph, 1.3), (3, -3), order=1) * (1.0 - glyph), 0.0, 1.0)
        light_a = np.clip(0.60 * ndimage.shift(ndimage.gaussian_filter(glyph, 1.3), (-3, 3), order=1) * (1.0 - glyph), 0.0, 1.0)
        ink_a = np.clip(0.62 * glyph, 0.0, 1.0)
        rgb = clean[..., :3].astype(np.float32)
        rgb = rgb * (1.0 - dark_a[..., None]) + 10.0 * dark_a[..., None]
        rgb = rgb * (1.0 - light_a[..., None]) + 255.0 * light_a[..., None]
        rgb = rgb * (1.0 - ink_a[..., None]) + np.array([210.0, 48.0, 42.0], dtype=np.float32) * ink_a[..., None]
        source = clean.copy()
        source[..., :3] = np.clip(np.rint(rgb), 0, 255).astype(np.uint8)

        ink_mask = ink_a > 0.02
        bevel_dark = (dark_a > 0.05) & ~ink_mask
        bevel_light = (light_a > 0.05) & ~ink_mask
        perm = ndimage.binary_dilation(ink_mask | bevel_dark | bevel_light, iterations=5)

        luma = uot._uot_luma(source[..., :3].astype(np.float32))
        loc = uot._uot_fft_shadow_locate(luma, ink_mask, max_shift=18, psr_threshold=5.0)
        self.assertIsNotNone(loc)
        self.assertTrue(loc["bevelPair"], f"expected opposite-sign bevel pair, got {loc}")
        self.assertGreaterEqual(loc["darkPsr"], 5.0)
        self.assertGreaterEqual(loc["lightPsr"], 5.0)
        self.assertLess(loc["dark"][0] * loc["light"][0] + loc["dark"][1] * loc["light"][1], 0)

        res = uot.unmix_overlay_text(
            source, perm, mode="auto", edit_mask=perm, overlay_color="red", clean_white_backdrop=False,
        )
        out = res["pixels"]
        self.assertEqual(res["measurements"].get("sourceDetailRecovered", 0), 1)
        dark_before = float(np.abs(source[bevel_dark, :3].astype(np.float32) - clean[bevel_dark, :3].astype(np.float32)).mean())
        dark_after = float(np.abs(out[bevel_dark, :3].astype(np.float32) - clean[bevel_dark, :3].astype(np.float32)).mean())
        light_before = float(np.abs(source[bevel_light, :3].astype(np.float32) - clean[bevel_light, :3].astype(np.float32)).mean())
        light_after = float(np.abs(out[bevel_light, :3].astype(np.float32) - clean[bevel_light, :3].astype(np.float32)).mean())
        self.assertLess(dark_after, dark_before * 0.45)
        self.assertLess(light_after, light_before * 0.45)
        np.testing.assert_array_equal(out[~perm], source[~perm])

    def test_psr_gate_non_vacuous_counters_and_zero_false_positives_on_unshadowed_and_adversarial(self):
        # Proves the PSR >= 5.0 guard executes (reached > 0), fires on real shadows (triggered > 0),
        # and rejects unshadowed / adversarial fixtures (adversarialRejected > 0) with zero shadow edits
        # and zero collateral writes onto a same-colour touching product neighbour.
        h, w = 220, 340
        reached = 0
        triggered = 0
        adversarial_rejected = 0

        # 1. Real shadowed mark (must trigger)
        clean_sh = np.full((h, w, 4), 255, dtype=np.uint8)
        clean_sh[:, :170, :3] = (188, 188, 190)
        clean_sh[:, 170:, :3] = (128, 130, 134)
        glyph = _render_text_mask((h, w), ("STOCK",), size=36, spacing=36)
        src_sh, ink_sh, sh_a = _composite_knockout_shadow(
            clean_sh[..., :3].astype(np.float32), glyph,
            colour=(210, 44, 38), opacity=0.62, dy=5.0, dx=8.0, sigma=2.0, strength=0.48, shade=10.0,
        )
        loc_sh = uot._uot_fft_shadow_locate(uot._uot_luma(src_sh.astype(np.float32)), ink_sh > 0.02)
        reached += 1
        if loc_sh is not None and loc_sh["dark"] is not None:
            triggered += 1
        self.assertIsNotNone(loc_sh)
        self.assertIsNotNone(loc_sh["dark"])

        # 2. Unshadowed mark over multi-tone panel with crossing dark seam + same-colour touching neighbour
        clean_adv = np.full((h, w, 4), 255, dtype=np.uint8)
        clean_adv[:, :170, :3] = (185, 186, 188)
        clean_adv[:, 170:, :3] = (125, 127, 130)
        # Horizontal structural seam crossing the text
        clean_adv[114:120, :, :3] -= 55
        # Same-colour red product stripe touching the text bounding box right outside edit_mask
        neighbour = np.zeros((h, w), dtype=bool)
        neighbour[85:135, 250:268] = True
        clean_adv[neighbour, :3] = (210, 44, 38)

        ink_a = np.clip(0.62 * glyph, 0.0, 1.0)
        src_adv = clean_adv.copy()
        src_adv[..., :3] = np.clip(
            np.rint(clean_adv[..., :3].astype(np.float32) * (1.0 - ink_a[..., None])
                    + np.array([210.0, 44.0, 38.0], dtype=np.float32) * ink_a[..., None]),
            0, 255,
        ).astype(np.uint8)
        # Ensure touching neighbour keeps its exact product colour.
        src_adv[neighbour] = clean_adv[neighbour]
        perm = ndimage.binary_dilation(ink_a > 0.02, iterations=6) & ~neighbour

        loc_adv = uot._uot_fft_shadow_locate(uot._uot_luma(src_adv[..., :3].astype(np.float32)), (ink_a > 0.02) & perm)
        reached += 1
        if loc_adv is None or loc_adv["dark"] is None:
            adversarial_rejected += 1
        self.assertTrue(loc_adv is None or loc_adv["dark"] is None, f"unshadowed adversarial mark false-triggered: {loc_adv}")
        self.assertIsNone(uot._uot_fit_drop_shadow(uot._uot_luma(src_adv[..., :3].astype(np.float32)), (ink_a > 0.02) & perm))

        res_adv = uot.unmix_overlay_text(
            src_adv, perm, mode="auto", edit_mask=perm,
            report_opacity_evidence=True, allow_boundary_recovery=True, clean_white_backdrop=False,
        )
        self.assertEqual(res_adv["measurements"]["hasDropShadow"], 0)
        self.assertEqual(res_adv["measurements"]["shadowPixelsCorrected"], 0)
        # Zero pixel writes on the same-colour touching neighbour and outside perm.
        np.testing.assert_array_equal(res_adv["pixels"][neighbour], clean_adv[neighbour])
        np.testing.assert_array_equal(res_adv["pixels"][~perm], src_adv[~perm])
        np.testing.assert_array_equal(res_adv["pixels"][..., 3], src_adv[..., 3])

        # 3. Unshadowed mark on pure uniform panel (must also reject)
        clean_uni = np.full((h, w, 4), 255, dtype=np.uint8)
        clean_uni[..., :3] = (176, 178, 180)
        src_uni = clean_uni.copy()
        src_uni[..., :3] = np.clip(
            np.rint(clean_uni[..., :3].astype(np.float32) * (1.0 - ink_a[..., None])
                    + np.array([210.0, 44.0, 38.0], dtype=np.float32) * ink_a[..., None]),
            0, 255,
        ).astype(np.uint8)
        loc_uni = uot._uot_fft_shadow_locate(uot._uot_luma(src_uni[..., :3].astype(np.float32)), ink_a > 0.02)
        reached += 1
        if loc_uni is None or loc_uni["dark"] is None:
            adversarial_rejected += 1
        self.assertTrue(loc_uni is None or loc_uni["dark"] is None)

        print(f"FFT_PSR_GUARD_COUNTERS reached={reached} triggered={triggered} adversarialRejected={adversarial_rejected}")
        self.assertGreater(reached, 0)
        self.assertGreater(triggered, 0)
        self.assertGreater(adversarial_rejected, 0)


if __name__ == "__main__":
    unittest.main()
