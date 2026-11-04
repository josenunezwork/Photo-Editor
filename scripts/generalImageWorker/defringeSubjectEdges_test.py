"""Behaviour of defringe_subject_edges v5 on synthetic pasted subjects.

Run with host python3 (NumPy/SciPy): python3 -I scripts/generalImageWorker/defringeSubjectEdges_test.py
matte_foreground lives only in the toolkit image, so every call passes alpha_source="mask".
"""
import math
import os
import unittest

import numpy as np
from scipy import ndimage as ndi

HELPER = os.path.join(os.path.dirname(os.path.abspath(__file__)), "defringeSubjectEdges.py")
NS = {}
exec(compile(open(HELPER, encoding="utf-8").read(), HELPER, "exec"), NS)
defringe = NS["defringe_subject_edges"]

SIZE, CY, CX, R = 200, 100, 100, 60
SCENE = (60, 70, 60)
SUBJECT = (40, 60, 140)
MATTE = (235, 235, 235)
SKIN = (225, 170, 140)
TUBE = (220, 40, 120)


def disk():
    yy, xx = np.mgrid[:SIZE, :SIZE]
    inside = (yy - CY) ** 2 + (xx - CX) ** 2 <= R * R
    depth = ndi.distance_transform_edt(inside)
    angle = np.degrees(np.arctan2(yy - CY, xx - CX)) % 360
    img = np.zeros((SIZE, SIZE, 4), np.uint8)
    img[..., :3] = SCENE
    img[inside, :3] = SUBJECT
    img[..., 3] = 255
    return img, inside, depth, angle


def rimmed(img, inside, depth, width=2):
    img[inside & (depth <= width), :3] = MATTE
    return img


def segment_with(result, x, y):
    return next(g for g in result["segments"] if g["bbox"][0] <= x < g["bbox"][2] and g["bbox"][1] <= y < g["bbox"][3])


class DefringeV5Test(unittest.TestCase):
    def test_a_matte_rim_removed_and_attached_finger_kept(self):
        img, inside, depth, angle = disk()
        finger = inside & (depth <= 12) & (angle >= 20) & (angle <= 70)
        img[finger, :3] = SKIN
        rimmed(img, inside, depth)
        r = defringe(img, inside, alpha_source="mask")
        out = r["pixels"].astype(int)
        rim = inside & (depth <= 2) & ~((angle >= 10) & (angle <= 80))
        self.assertLess(np.abs(out[rim, :3] - SUBJECT).mean(), 20.0)  # pale rim gone
        deep_finger = finger & (depth >= 5)
        self.assertTrue((out[deep_finger] == img[deep_finger]).all(), "finger beyond the capped band is untouched")
        self.assertLess(np.abs(out[finger & (depth >= 3), :3] - img[finger & (depth >= 3), :3]).mean(), 6.0)
        self.assertGreaterEqual(r["measurements"]["offMatteSegments"], 1)
        self.assertLess(np.linalg.norm(np.array(r["matteRGB"][0]) - MATTE), 20.0)

    def test_b_attached_mask_contact_is_byte_identical(self):
        img, inside, depth, angle = disk()
        rimmed(img, inside, depth)
        yy, xx = np.mgrid[:SIZE, :SIZE]
        clipboard = ~inside & (xx >= 135) & (xx <= 190) & (yy >= 60) & (yy <= 140)
        img[clipboard, :3] = (30, 80, 200)
        contact = ndi.binary_dilation(clipboard, iterations=2)
        r = defringe(img, inside, alpha_source="mask", attached_mask=clipboard)
        self.assertTrue((r["pixels"][contact] == img[contact]).all())
        self.assertGreater(r["measurements"]["contactEdgePixels"], 0)
        far = inside & (depth <= 2) & (xx < 100)
        self.assertLess(np.abs(r["pixels"][far, :3].astype(int) - SUBJECT).mean(), 20.0)
        with self.assertRaisesRegex(ValueError, "attached_mask covers every edge pixel"):
            defringe(img, inside, alpha_source="mask", attached_mask=~inside)

    def test_c_structure_gate_keeps_smeared_structure_in_an_improving_segment(self):
        # s01 pattern: a wide on-matte halo admits a wide band over real structure (a
        # stethoscope tube crossing the edge); the segment's energy still drops > 50%.
        img, inside, depth, angle = disk()
        rimmed(img, inside, depth)
        arc = (angle >= 300) & (angle <= 340)
        img[inside & (depth <= 7) & arc, :3] = MATTE
        yy, xx = np.mgrid[:SIZE, :SIZE]
        ux, uy = math.cos(math.radians(320)), math.sin(math.radians(320))
        along = (xx - CX) * -uy + (yy - CY) * ux  # tube runs along the radius at 320 degrees
        tube = inside & (np.abs(along) <= 1.5) & (depth <= 12)
        img[tube, :3] = TUBE
        r = defringe(img, inside, alpha_source="mask")
        g = segment_with(r, int(CX + ux * (R - 3)), int(CY + uy * (R - 3)))
        self.assertGreaterEqual(g["bandInPx"], 6)
        self.assertLess(g["energyAfter"], 0.5 * g["energyBefore"])
        core = tube & (np.abs(along) <= 0.5) & (depth >= 2)
        self.assertLess(np.abs(r["pixels"][core, :3].astype(int) - TUBE).max(), 24, "tube core is kept")
        self.assertGreater(r["measurements"]["keptStructurePixels"], 0)

    def test_d_non_improving_segment_is_restored_and_reported_first(self):
        # A pale halo over a dark stripe: the clean subject just past the band is the
        # stripe, so recomposition would paint the halo dark. That segment is reverted.
        img, inside, depth, angle = disk()
        rimmed(img, inside, depth)
        arc = (angle >= 160) & (angle <= 200)
        img[inside & arc & (depth <= 3), :3] = MATTE
        img[inside & arc & (depth > 3) & (depth <= 6), :3] = (8, 8, 8)
        r = defringe(img, inside, alpha_source="mask")
        x, y = CX - R + 1, CY
        g = segment_with(r, x, y)
        self.assertTrue(g["reverted"])
        self.assertGreaterEqual(r["revertedSegments"], 1)
        core = inside & (angle >= 175) & (angle <= 185) & (depth <= 8)
        self.assertTrue((r["pixels"][core] == img[core]).all(), "reverted segment keeps its original bytes")
        m = r["measurements"]
        self.assertTrue(m["worst1X0"] <= x < m["worst1X1"] and m["worst1Y0"] <= y < m["worst1Y1"])
        bx0, by0, bx1, by1 = r["imageEditBoxes"][0]
        self.assertTrue(bx0 * SIZE <= x < bx1 * SIZE and by0 * SIZE <= y < by1 * SIZE)
        self.assertTrue(all(0.0 <= v <= 1.0 for box in r["residualBoxes"] + r["imageEditBoxes"] for v in box))
        self.assertLessEqual(len(r["imageEditBoxes"]), 4)

    def test_e_alpha_bytes_and_edit_mask_are_preserved(self):
        img, inside, depth, angle = disk()
        rimmed(img, inside, depth, 3)
        img[..., 3] = np.random.default_rng(7).integers(180, 256, (SIZE, SIZE), dtype=np.uint8)
        allowed = np.zeros((SIZE, SIZE), bool)
        allowed[:, :SIZE // 2] = True
        r = defringe(img, inside, alpha_source="mask", edit_mask=allowed)
        out = r["pixels"]
        self.assertEqual(out.dtype, np.uint8)
        self.assertTrue((out[..., 3] == img[..., 3]).all())
        self.assertTrue((out[~allowed] == img[~allowed]).all())
        self.assertGreater(r["changedPixels"], 0)

    def test_g_halo_free_segments_with_deeper_detail_are_not_reverted(self):
        # A pale stripe 9..11 px inside is detail beyond any band: it carries halo
        # energy the pass cannot (and must not) remove, so it is no reason to revert.
        img, inside, depth, angle = disk()
        img[inside & (depth >= 9) & (depth <= 11), :3] = MATTE
        r = defringe(img, inside, alpha_source="mask")
        self.assertTrue(any(g["energyBefore"] >= 24 and g["haloInPx"] == 0 for g in r["segments"]))
        self.assertEqual(r["revertedSegments"], 0)
        stripe = inside & (depth >= 9) & (depth <= 11)
        self.assertTrue((r["pixels"][stripe] == img[stripe]).all())

    def test_f_flat_measurements_fit_the_report_budget(self):
        img, inside, depth, angle = disk()
        rimmed(img, inside, depth)
        img[inside & (depth <= 12) & (angle >= 20) & (angle <= 70), :3] = SKIN
        for kwargs in ({}, {"band_px": 4}, {"attached_mask": ~inside & (np.mgrid[:SIZE, :SIZE][1] > 150)}):
            m = defringe(img, inside, alpha_source="mask", **kwargs)["measurements"]
            self.assertLessEqual(len(m), 25)
            for k, v in m.items():
                self.assertTrue(isinstance(v, (int, float)) and not isinstance(v, bool), k)
                self.assertTrue(math.isfinite(v), k)
        self.assertEqual(NS["DEFRINGE_REVISION"], "defringe-subject-edges-v5")


if __name__ == "__main__":
    unittest.main()
