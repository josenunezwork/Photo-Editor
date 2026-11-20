"""Behaviour of merge_candidate_regions across copy, darken_ratio, ratio, luma_match, luma, and chroma modes,
plus a T2-composite replay test proving the merge preserves cool locker lighting AND transfers the floor contact shadow.

Run with host python3 (NumPy/SciPy/Pillow): python3 -I scripts/generalImageWorker/mergeCandidateRegions_test.py
"""
import math
import os
import tracemalloc
import unittest

import numpy as np
from scipy import ndimage as ndi

HERE = os.path.dirname(os.path.abspath(__file__))
HELPER = os.path.join(HERE, "mergeCandidateRegions.py")
T2_CROP_FIXTURE = os.path.join(HERE, "__fixtures__", "t2-merge-crop")
RECORDED_T2_RUN = (
    "/private/tmp/claude-501/-Users-josenunez--claude-spares-spare-HM34va/"
    "9338108a-b2be-4bf6-b52f-720f3f41bf21/scratchpad/codex/out/engbench10.report/runs/T2-composite"
)


def load_helper():
    ns = {}
    with open(HELPER, encoding="utf-8") as fh:
        exec(compile(fh.read(), HELPER, "exec"), ns)
    return ns["merge_candidate_regions"], ns["MERGE_CANDIDATE_REGIONS_REVISION"]


def load_png_rgba(path):
    from PIL import Image
    return np.array(Image.open(path).convert("RGBA"), dtype=np.uint8)


def load_png_mask(path):
    from PIL import Image
    arr = np.array(Image.open(path))
    if arr.ndim == 3:
        return arr[..., 0] > 127
    return arr > 127


def make_synthetic_pair(h=96, w=128):
    src = np.full((h, w, 4), 255, dtype=np.uint8)
    src[:54, :, :3] = (170, 174, 180)
    src[54:, :, :3] = (156, 162, 168)
    subject = np.zeros((h, w), dtype=bool)
    subject[14:58, 16:88] = True
    src[subject, :3] = (68, 58, 50)
    floor = np.zeros((h, w), dtype=bool)
    floor[54:, :] = True
    floor[subject] = False

    base = src.copy()
    base[subject, :3] = (74, 80, 88)  # cool warehouse lighting on subject

    donor = src.copy()
    donor[subject, :3] = (140, 136, 130)  # unwanted warm-grey shift on subject
    for y in range(58, 82):
        decay = math.exp(-((y - 58) / 8.0) ** 2)
        factor = 1.0 - 0.55 * decay
        donor[y, 12:94, :3] = np.clip(np.rint(src[y, 12:94, :3] * factor), 0, 255).astype(np.uint8)
    return src, base, donor, subject, floor


class MergeCandidateRegionsTests(unittest.TestCase):
    def test_linear_light_copy_and_straight_alpha_preservation(self):
        merge_candidate_regions, rev = load_helper()
        h, w = 24, 24
        # 0 and 255 blended at 50% in linear light lands at sRGB ~188 (not gamma midpoint 128).
        base = np.zeros((h, w, 4), dtype=np.uint8)
        base[..., 3] = 217
        base[0:4, 0:4, 3] = 0
        donor = np.full((h, w, 4), 255, dtype=np.uint8)
        donor[..., 3] = 99  # donor alpha must be ignored; base alpha stays bit-exact
        donor_mask = np.zeros((h, w), dtype=bool)
        donor_mask[4:20, 4:20] = True

        res = merge_candidate_regions(
            base, donor, donor_mask, mode="copy", strength=0.5, feather_px=0.0
        )
        self.assertEqual(res["revision"], rev)
        self.assertEqual(rev, "merge-candidate-regions-v1")
        out = res["pixels"]
        # Linear midpoint of 0 and 1 is 0.5 -> sRGB = 1.055 * 0.5**(1/2.4) - 0.055 ~= 0.7354 -> 188.
        mid = int(out[10, 10, 0])
        self.assertGreaterEqual(mid, 186)
        self.assertLessEqual(mid, 190)
        self.assertTrue(np.array_equal(out[..., 3], base[..., 3]))
        self.assertTrue(np.array_equal(out[~donor_mask], base[~donor_mask]))
        self.assertTrue(np.array_equal(out[0:4, 0:4], base[0:4, 0:4]))

        # "replace" is an exact alias for "copy".
        rep = merge_candidate_regions(
            base, donor, donor_mask, mode="replace", strength=0.5, feather_px=0.0
        )
        self.assertTrue(np.array_equal(rep["pixels"], out))

    def test_protect_mask_people_mask_and_edit_mask_keep_outside_and_people_bit_exact(self):
        merge_candidate_regions, _ = load_helper()
        src, base, donor, subject, floor = make_synthetic_pair()
        base[..., 3] = 250
        base[2:10, 2:10, 3] = 177
        people = np.zeros(floor.shape, dtype=np.float32)
        # Include even a faint nonzero edge (0.05) on people_mask to verify ANY nonzero person pixel is never written.
        people[56:88, 60:78] = 1.0
        people[55:89, 59:79] = np.maximum(people[55:89, 59:79], 0.05)
        edit_mask = np.zeros(floor.shape, dtype=bool)
        edit_mask[10:86, 8:100] = True

        for mode in ("copy", "darken_ratio", "ratio", "luma_match", "luma", "chroma"):
            res = merge_candidate_regions(
                base,
                donor,
                floor,
                source_rgba=src,
                mode=mode,
                feather_px=2.5,
                protect_mask=subject,
                people_mask=people,
                edit_mask=edit_mask,
            )
            out = res["pixels"]
            self.assertTrue(np.array_equal(out[..., 3], base[..., 3]), mode)
            self.assertTrue(np.array_equal(out[~edit_mask], base[~edit_mask]), mode)
            self.assertTrue(np.array_equal(out[~floor], base[~floor]), mode)
            self.assertTrue(np.array_equal(out[subject], base[subject]), mode)
            self.assertTrue(np.array_equal(out[people > 0.0], base[people > 0.0]), mode)
            self.assertGreater(res["measurements"]["peopleProtectedPixels"], 0, mode)
            m = res["measurements"]
            self.assertLessEqual(len(m), 20)
            for k, v in m.items():
                self.assertNotIsInstance(v, bool, f"{mode}.{k}")
                self.assertIsInstance(v, (int, float), f"{mode}.{k}")
                self.assertTrue(math.isfinite(float(v)), f"{mode}.{k}")

    def test_luma_match_luma_and_chroma_modes(self):
        merge_candidate_regions, _ = load_helper()
        h, w = 32, 32
        base = np.full((h, w, 4), (120, 120, 120, 255), dtype=np.uint8)
        # Donor is much brighter and strongly blue-tinted.
        donor = np.full((h, w, 4), (140, 175, 225, 255), dtype=np.uint8)
        mask = np.zeros((h, w), dtype=bool)
        mask[6:26, 6:26] = True

        matched = merge_candidate_regions(base, donor, mask, mode="luma_match", feather_px=0.0)
        out_m = matched["pixels"]
        # Matched median luminance stays close to base (120) while importing donor's cool blue tint (B > R).
        luma_m = float((out_m[mask, :3] @ np.array([0.2126, 0.7152, 0.0722])).mean())
        self.assertLess(abs(luma_m - 120.0), 8.0)
        self.assertGreater(float(out_m[mask, 2].mean()) - float(out_m[mask, 0].mean()), 25.0)
        self.assertLess(matched["measurements"]["lumaMatchGain"], 0.7)

        # luma mode: takes donor brightness onto neutral base (stays grey, brighter than 120).
        luma_only = merge_candidate_regions(base, donor, mask, mode="luma", feather_px=0.0)["pixels"]
        self.assertGreater(float(luma_only[mask, 0].mean()), 155.0)
        self.assertLess(abs(float(luma_only[mask, 2].mean()) - float(luma_only[mask, 0].mean())), 2.0)

        # chroma mode: keeps base luminance (~120) while taking donor chromaticity (B > R).
        chroma_only = merge_candidate_regions(base, donor, mask, mode="chroma", feather_px=0.0)["pixels"]
        luma_c = float((chroma_only[mask, :3] @ np.array([0.2126, 0.7152, 0.0722])).mean())
        self.assertLess(abs(luma_c - 120.0), 8.0)
        self.assertGreater(float(chroma_only[mask, 2].mean()) - float(chroma_only[mask, 0].mean()), 25.0)

    def test_t2_composite_real_crop_replay_preserves_cool_lockers_and_transfers_floor_shadow(self):
        """Real-crop replay from engbench10 T2-composite: Cand-1 cool warehouse lighting + Cand-2 floor shadow."""
        merge_candidate_regions, _ = load_helper()
        src = load_png_rgba(os.path.join(T2_CROP_FIXTURE, "source.png"))
        cand1 = load_png_rgba(os.path.join(T2_CROP_FIXTURE, "candidate-1.png"))
        cand2 = load_png_rgba(os.path.join(T2_CROP_FIXTURE, "candidate-2.png"))
        floor_mask = load_png_mask(os.path.join(T2_CROP_FIXTURE, "region_2_1.png"))
        locker_mask = load_png_mask(os.path.join(T2_CROP_FIXTURE, "region_4_1.png"))

        # Confirm the two recorded candidates really hold complementary strengths before merging:
        # Cand-1 has cool warehouse lighting on lockers (B > R), whereas Cand-2 shifted lockers warm/light.
        c1_locker_rgb = cand1[locker_mask, :3].mean(axis=0)
        c2_locker_rgb = cand2[locker_mask, :3].mean(axis=0)
        self.assertGreater(c1_locker_rgb[2] - c1_locker_rgb[0], 5.0)
        self.assertGreater(c2_locker_rgb[0] - c1_locker_rgb[0], 10.0)

        res = merge_candidate_regions(
            cand1,
            cand2,
            floor_mask,
            source_rgba=src,
            mode="darken_ratio",
            feather_px=2.5,
            protect_mask=locker_mask,
        )
        out = res["pixels"]

        # 1. Lockers keep Cand-1's cool warehouse lighting bit-exact (ΔE == 0 vs Cand-1).
        self.assertTrue(np.array_equal(out[locker_mask], cand1[locker_mask]))
        # 2. Outside floor_mask (wall/background) stays bit-exact to Cand-1 and alpha is bit-exact everywhere.
        self.assertTrue(np.array_equal(out[~floor_mask], cand1[~floor_mask]))
        self.assertTrue(np.array_equal(out[..., 3], cand1[..., 3]))

        # 3. Floor contact band right against the locker base darkens by >= 8% relative to source (and below Cand-1).
        contact = ndi.binary_dilation(locker_mask, iterations=20) & floor_mask & (~locker_mask)
        self.assertGreater(int(contact.sum()), 500)
        luma_w = np.array([0.2126, 0.7152, 0.0722], dtype=np.float64)
        src_luma = float((src[contact, :3] @ luma_w).mean())
        c1_luma = float((cand1[contact, :3] @ luma_w).mean())
        out_luma = float((out[contact, :3] @ luma_w).mean())
        darkening_vs_src = (src_luma - out_luma) / src_luma
        self.assertGreaterEqual(darkening_vs_src, 0.08)
        self.assertLess(out_luma, c1_luma - 12.0)

    def test_t2_composite_full_recorded_run_replay_when_present(self):
        """Full-frame replay against the recorded engbench10 T2-composite candidates when present on disk."""
        if not os.path.isdir(RECORDED_T2_RUN):
            self.skipTest("Recorded engbench10 T2-composite directory is not present on this host.")
        from PIL import Image

        merge_candidate_regions, _ = load_helper()
        cand1 = load_png_rgba(os.path.join(RECORDED_T2_RUN, "candidates", "candidate-1.png"))
        cand2 = load_png_rgba(os.path.join(RECORDED_T2_RUN, "candidates", "candidate-2.png"))
        src = np.array(
            Image.open(os.path.join(RECORDED_T2_RUN, "source.png"))
            .convert("RGBA")
            .resize((cand1.shape[1], cand1.shape[0]), Image.LANCZOS),
            dtype=np.uint8,
        )
        floor_mask = load_png_mask(os.path.join(RECORDED_T2_RUN, "masks", "region_2_1.png"))
        locker_mask = load_png_mask(os.path.join(RECORDED_T2_RUN, "masks", "region_4_1.png"))

        res = merge_candidate_regions(
            cand1,
            cand2,
            floor_mask,
            source_rgba=src,
            mode="darken_ratio",
            feather_px=2.5,
            protect_mask=locker_mask,
        )
        out = res["pixels"]
        # Locker pixels identical to Cand-1 (cool lighting preserved, ΔE == 0).
        self.assertTrue(np.array_equal(out[locker_mask], cand1[locker_mask]))
        # Outside floor untouched, alpha bit-exact.
        self.assertTrue(np.array_equal(out[~floor_mask], cand1[~floor_mask]))
        self.assertTrue(np.array_equal(out[..., 3], cand1[..., 3]))
        # Contact band along locker base darkens by >= 8% (actually ~35%+ on the 15 px contact seam).
        contact = ndi.binary_dilation(locker_mask, iterations=20) & floor_mask & (~locker_mask)
        luma_w = np.array([0.2126, 0.7152, 0.0722], dtype=np.float64)
        src_luma = float((src[contact, :3] @ luma_w).mean())
        c1_luma = float((cand1[contact, :3] @ luma_w).mean())
        out_luma = float((out[contact, :3] @ luma_w).mean())
        self.assertGreaterEqual((src_luma - out_luma) / src_luma, 0.08)
        self.assertLess(out_luma, c1_luma - 10.0)

    def test_validates_bad_inputs_and_stays_within_memory_budget(self):
        merge_candidate_regions, _ = load_helper()
        src, base, donor, subject, floor = make_synthetic_pair()
        with self.assertRaises(ValueError):
            merge_candidate_regions(base, donor, floor, mode="unknown")
        with self.assertRaises(ValueError):
            merge_candidate_regions(base[..., :3], donor, floor)
        with self.assertRaises(ValueError):
            merge_candidate_regions(base, donor[:40, :40], floor)
        with self.assertRaises(ValueError):
            merge_candidate_regions(base, donor, np.zeros_like(floor))
        with self.assertRaises(ValueError):
            merge_candidate_regions(base, donor, floor, strength=1.2)
        with self.assertRaises(ValueError):
            merge_candidate_regions(base, donor, floor, feather_px=-0.5)

        tracemalloc.start()
        try:
            _ = merge_candidate_regions(base, donor, floor, source_rgba=src, mode="darken_ratio", protect_mask=subject)
            _, peak = tracemalloc.get_traced_memory()
        finally:
            tracemalloc.stop()
        self.assertLess(peak, 32 * 1024 * 1024)


if __name__ == "__main__":
    unittest.main()
