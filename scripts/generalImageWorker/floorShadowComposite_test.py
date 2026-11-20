"""Behaviour of composite_floor_shadow on synthetic multi-candidate composites.

Run with host python3 (NumPy/SciPy): python3 -I scripts/generalImageWorker/floorShadowComposite_test.py
"""
import math
import os
import tracemalloc
import unittest

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))


def load_helper():
    ns = {}
    # The host ships merge_candidate_regions with composite_floor_shadow (pythonPreludes HELPER_DEPENDENCIES).
    for name in ("mergeCandidateRegions.py", "floorShadowComposite.py"):
        path = os.path.join(HERE, name)
        with open(path, encoding="utf-8") as fh:
            exec(compile(fh.read(), path, "exec"), ns)
    return ns["composite_floor_shadow"], ns["FLOOR_SHADOW_COMPOSITE_REVISION"]


def make_composite_pair(h=120, w=160):
    """Builds source, on-device lit base (dark brown/cool lockers, no shadow), and IE shadow candidate (good floor shadow, light grey frames)."""
    src = np.full((h, w, 4), 255, dtype=np.uint8)
    # Wall upper half, concrete floor lower half with yellow safety stripe
    src[:70, :, :3] = (170, 174, 180)
    src[70:, :, :3] = (152, 160, 166)
    src[94:102, :, :3] = (182, 174, 118)
    # Dark brown locker bank sitting on y=20..76, x=15..105
    subject_mask = np.zeros((h, w), dtype=bool)
    subject_mask[20:76, 15:105] = True
    src[subject_mask, :3] = (62, 54, 48)
    floor_mask = np.zeros((h, w), dtype=bool)
    floor_mask[70:, :] = True
    floor_mask[subject_mask] = False

    # Base candidate (on-device harmonize): cool dark warehouse lockers, untouched floor
    base = src.copy()
    base[subject_mask, :3] = (72, 74, 78)

    # Image-service candidate: shifted locker frames to light cool grey AND added a soft contact shadow on floor rows 76..98
    shadow_cand = src.copy()
    shadow_cand[subject_mask, :3] = (145, 148, 152)  # unwanted frame colour shift!
    for y in range(76, 102):
        decay = math.exp(-((y - 76) / 9.0) ** 2)
        factor = 1.0 - 0.55 * decay
        shadow_cand[y, 12:112, :3] = np.clip(np.rint(src[y, 12:112, :3] * factor), 0, 255).astype(np.uint8)
    # Also simulate slight unwanted brightening on far right floor in IE candidate
    shadow_cand[80:115, 130:155, :3] = np.clip(src[80:115, 130:155, :3].astype(np.int16) + 22, 0, 255).astype(np.uint8)

    return src, base, shadow_cand, subject_mask, floor_mask


class FloorShadowCompositeTests(unittest.TestCase):
    def test_transfers_floor_shadow_without_touching_subject_frames_or_outside_mask(self):
        composite_floor_shadow, rev = load_helper()
        src, base, shadow_cand, subject_mask, floor_mask = make_composite_pair()
        base[..., 3] = 244
        base[10:30, 10:30, 3] = 190
        edit_mask = np.zeros(floor_mask.shape, dtype=bool)
        edit_mask[15:108, 8:125] = True

        res = composite_floor_shadow(
            base,
            shadow_cand,
            floor_mask,
            source_rgba=src,
            subject_mask=subject_mask,
            edit_mask=edit_mask,
        )
        self.assertEqual(res["revision"], rev)
        self.assertEqual(rev, "composite-floor-shadow-v1")
        out = res["pixels"]
        self.assertEqual(out.shape, base.shape)
        self.assertEqual(out.dtype, np.uint8)

        # Alpha stays bit-exact everywhere.
        self.assertTrue(np.array_equal(out[..., 3], base[..., 3]))
        # Subject pixels (locker frames) keep base_rgba bit-exact — zero light-grey bleed from shadow_cand.
        self.assertTrue(np.array_equal(out[subject_mask], base[subject_mask]))
        # Pixels outside approved edit_mask stay bit-exact to base_rgba (ADR 0163).
        self.assertTrue(np.array_equal(out[~edit_mask], base[~edit_mask]))
        # Pixels outside floor_mask (wall, sky, people) stay bit-exact to base_rgba.
        self.assertTrue(np.array_equal(out[~floor_mask], base[~floor_mask]))

        # Contact shadow right under the locker base (y=76..84, x=20..100) is visibly transferred.
        under_base = out[76:84, 20:100, :3].mean()
        orig_under = base[76:84, 20:100, :3].mean()
        self.assertLess(under_base, orig_under - 35.0)
        # Shadow hugs the contact row y=76 at full strength (not faded out against subject_mask).
        row76_drop = float(base[76, 20:100, :3].mean() - out[76, 20:100, :3].mean())
        self.assertGreater(row76_drop, 45.0)

        # Measurements are flat finite numbers (no bools), <= 20 keys.
        m = res["measurements"]
        self.assertLessEqual(len(m), 20)
        for k, v in m.items():
            self.assertNotIsInstance(v, bool, k)
            self.assertIsInstance(v, (int, float), k)
            self.assertTrue(math.isfinite(float(v)), k)
        self.assertGreater(m["shadowPixels"], 500)
        self.assertGreater(m["maxDarkening"], 0.4)
        self.assertLess(m["meanLumaDelta"], -10.0)

    def test_darken_only_blocks_brightening_and_neutral_preserves_floor_stripe_hue(self):
        composite_floor_shadow, _ = load_helper()
        src, base, shadow_cand, subject_mask, floor_mask = make_composite_pair()
        res = composite_floor_shadow(
            base,
            shadow_cand,
            floor_mask,
            source_rgba=src,
            subject_mask=subject_mask,
            darken_only=True,
            neutral=True,
        )
        out = res["pixels"]
        # Unwanted brightening patch on far right floor (y=80..115, x=130..155) must NEVER brighten base.
        self.assertTrue((out[80:115, 130:155, :3] <= base[80:115, 130:155, :3]).all())
        self.assertTrue(np.array_equal(out[80:115, 130:155, :3], base[80:115, 130:155, :3]))
        # Yellow stripe under shadow keeps yellow hue (R and G stay much higher than B).
        stripe = out[94:100, 30:90, :3].mean(axis=(0, 1))
        self.assertGreater(stripe[0] - stripe[2], 40.0)
        self.assertGreater(stripe[1] - stripe[2], 35.0)

    def test_accepts_list_of_subject_masks_and_strength_scaling(self):
        composite_floor_shadow, _ = load_helper()
        src, base, shadow_cand, subject_mask, floor_mask = make_composite_pair()
        person_mask = np.zeros(floor_mask.shape, dtype=bool)
        person_mask[75:110, 95:115] = True
        full = composite_floor_shadow(
            base,
            shadow_cand,
            floor_mask,
            source_rgba=src,
            subject_mask=[subject_mask, person_mask],
            strength=1.0,
        )["pixels"]
        half = composite_floor_shadow(
            base,
            shadow_cand,
            floor_mask,
            source_rgba=src,
            subject_mask=[subject_mask, person_mask],
            strength=0.5,
        )["pixels"]
        # Person mask stays bit-exact even where it overlaps floor_mask.
        self.assertTrue(np.array_equal(full[person_mask], base[person_mask]))
        # Half strength darkens roughly half as much as full strength.
        drop_full = float(base[78:84, 25:80, :3].mean() - full[78:84, 25:80, :3].mean())
        drop_half = float(base[78:84, 25:80, :3].mean() - half[78:84, 25:80, :3].mean())
        self.assertGreater(drop_full, drop_half * 1.4)
        self.assertGreater(drop_half, 10.0)

    def test_validates_bad_inputs_and_stays_within_memory_budget(self):
        composite_floor_shadow, _ = load_helper()
        src, base, shadow_cand, subject_mask, floor_mask = make_composite_pair()
        with self.assertRaises(ValueError):
            composite_floor_shadow(base[..., :3], shadow_cand, floor_mask)
        with self.assertRaises(ValueError):
            composite_floor_shadow(base, shadow_cand[:50, :50], floor_mask)
        with self.assertRaises(ValueError):
            composite_floor_shadow(base, shadow_cand, np.zeros_like(floor_mask))
        with self.assertRaises(ValueError):
            composite_floor_shadow(base, shadow_cand, floor_mask, strength=1.5)
        with self.assertRaises(ValueError):
            composite_floor_shadow(base, shadow_cand, floor_mask, feather_px=-1.0)

        tracemalloc.start()
        try:
            _ = composite_floor_shadow(base, shadow_cand, floor_mask, source_rgba=src, subject_mask=subject_mask)
            _, peak = tracemalloc.get_traced_memory()
        finally:
            tracemalloc.stop()
        self.assertLess(peak, 32 * 1024 * 1024)


if __name__ == "__main__":
    unittest.main()
