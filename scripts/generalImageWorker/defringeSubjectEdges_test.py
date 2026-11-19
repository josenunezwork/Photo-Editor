"""Behaviour of defringe_subject_edges v6 on synthetic pasted subjects.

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


class DefringeV6Test(unittest.TestCase):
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
        img[~inside & (ndi.distance_transform_edt(~inside) <= 2), :3] = MATTE  # outer rim: worst1 and worst2 both exist
        widest = 0
        for kwargs in ({}, {"band_px": 4}, {"attached_mask": ~inside & (np.mgrid[:SIZE, :SIZE][1] > 150)}, {"edit_mask": inside}):
            m = defringe(img, inside, alpha_source="mask", **kwargs)["measurements"]
            self.assertLessEqual(len(m), 25)
            widest = max(widest, len(m))
            for key in ("outerHaloBlockedPx", "outerHaloBlockedSegments", "revertedSegments", "holeContoursIgnored",
                        "haloOutPxMax", "haloEnergyBefore", "haloEnergyAfter", "worst1X0", "worst1Energy", "worst2Y1"):
                self.assertIn(key, m)
            for k, v in m.items():
                self.assertTrue(isinstance(v, (int, float)) and not isinstance(v, bool), k)
                self.assertTrue(math.isfinite(v), k)
        self.assertEqual(widest, 25)
        self.assertEqual(NS["DEFRINGE_REVISION"], "defringe-subject-edges-v6")

    def test_h_edit_mask_equal_to_subject_reports_the_blocked_outer_halo(self):
        img, inside, depth, angle = disk()
        rimmed(img, inside, depth)
        img[~inside & (ndi.distance_transform_edt(~inside) <= 2), :3] = MATTE  # the pale rim straddles the SAM edge
        blocked = defringe(img, inside, alpha_source="mask", edit_mask=inside)
        self.assertGreater(blocked["measurements"]["outerHaloBlockedPx"], 0)
        self.assertGreater(blocked["measurements"]["outerHaloBlockedSegments"], 0)
        self.assertTrue((blocked["pixels"][~inside] == img[~inside]).all())
        dilated = defringe(img, inside, alpha_source="mask", edit_mask=ndi.binary_dilation(inside, iterations=6))
        self.assertEqual(dilated["measurements"]["outerHaloBlockedPx"], 0)
        self.assertLess(dilated["haloEnergyAfter"], 0.5 * blocked["haloEnergyAfter"])

    def test_i_fragmented_mask_hole_contours_are_ignored(self):
        # s06 W17 pattern: a SAM alternative full of holes inside hair and sleeves. Hole
        # contours are not paste edges: nothing on them changes, and they are counted.
        img, inside, depth, angle = disk()
        rimmed(img, inside, depth)
        yy, xx = np.mgrid[:SIZE, :SIZE]
        holes = np.zeros((SIZE, SIZE), bool)
        for cy, cx, rr in ((85, 85, 6), (112, 105, 11), (75, 118, 4)):
            holes |= (yy - cy) ** 2 + (xx - cx) ** 2 <= rr * rr
        img[ndi.binary_dilation(holes, iterations=2), :3] = (120, 135, 200)  # a paler highlight straddles each hole outline
        mask = inside & ~holes
        ring = ndi.binary_dilation(holes, iterations=4) & ~ndi.binary_erosion(holes, iterations=4)
        r = defringe(img, mask, alpha_source="mask")
        self.assertEqual(r["measurements"]["holeContoursIgnored"], 3)
        self.assertEqual(r["holeContoursIgnored"], 3)
        self.assertTrue((r["pixels"][ring] == img[ring]).all(), "no changed pixels on interior hole contours")
        far = inside & (depth <= 2)
        self.assertLess(np.abs(r["pixels"][far, :3].astype(int) - SUBJECT).mean(), 20.0)  # the outer rim is still treated
        kept = defringe(img, mask, alpha_source="mask", hole_px=0)
        self.assertEqual(kept["holeContoursIgnored"], 0)
        self.assertGreater(int(((kept["pixels"] != img).any(-1) & ring).sum()), 0, "hole_px=0 measures hole contours")
        with self.assertRaisesRegex(ValueError, "hole_px must be 0..65536"):
            defringe(img, mask, alpha_source="mask", hole_px=-1)

    def test_j_small_holes_are_filled_and_a_large_gap_keeps_its_contour(self):
        # s01 pattern: 56-57 px mask notches where the hand meets the clipboard are filled,
        # while an enclosed scene gap larger than hole_px (an arm-torso gap) is an edge.
        img, inside, depth, angle = disk()
        rimmed(img, inside, depth)
        yy, xx = np.mgrid[:SIZE, :SIZE]
        gap = (yy - 100) ** 2 / 26 ** 2 + (xx - 92) ** 2 / 36 ** 2 <= 1
        img[gap, :3] = SCENE
        mask = inside & ~gap
        gap_rim = mask & (ndi.distance_transform_edt(~gap) <= 2)
        img[gap_rim, :3] = MATTE
        notches = np.zeros((SIZE, SIZE), bool)
        notches[136:143, 120:128] = notches[60:67, 120:128] = True
        mask &= ~notches
        img[ndi.binary_dilation(notches, iterations=1), :3] = SKIN
        self.assertGreater(int(gap.sum()), 2048)
        r = defringe(img, mask, alpha_source="mask")
        self.assertEqual(r["holeContoursIgnored"], 2)
        near = ndi.binary_dilation(notches, iterations=3)
        self.assertTrue((r["pixels"][near] == img[near]).all(), "filled notches are not recomposed")
        self.assertLess(np.abs(r["pixels"][gap_rim, :3].astype(int) - SUBJECT).mean(), 20.0, "the large gap's pale rim is removed")
        self.assertTrue(any(g["bbox"][0] < 92 < g["bbox"][2] and g["bbox"][1] < 75 < g["bbox"][3] for g in r["segments"]))

    def test_k_hole_fill_keeps_alpha_and_edit_mask_byte_exact(self):
        # A filled hole inside the outer band is subject for locating the edge, but an
        # edit_mask that excludes it still forbids every one of its pixels.
        img, inside, depth, angle = disk()
        rimmed(img, inside, depth)
        img[..., 3] = np.random.default_rng(11).integers(180, 256, (SIZE, SIZE), dtype=np.uint8)
        yy, xx = np.mgrid[:SIZE, :SIZE]
        hole = inside & (depth >= 3) & (depth <= 7) & (angle >= 170) & (angle <= 190)
        img[hole, :3] = (120, 135, 200)
        mask = inside & ~hole
        self.assertGreater(int(hole.sum()), 48)
        free = defringe(img, mask, alpha_source="mask", band_px=8)
        self.assertEqual(free["holeContoursIgnored"], 1)
        self.assertGreater(int((free["pixels"][hole] != img[hole]).any(-1).sum()), 0, "the outer band reaches the filled hole")
        r = defringe(img, mask, alpha_source="mask", band_px=8, edit_mask=mask)
        self.assertEqual(r["holeContoursIgnored"], 1)
        self.assertTrue((r["pixels"][..., 3] == img[..., 3]).all())
        self.assertTrue((r["pixels"][~mask] == img[~mask]).all(), "pixels outside edit_mask are byte-identical")
        self.assertGreater(r["changedPixels"], 0)

    def test_l_auto_band_does_not_smear_hair_or_dark_boot_interior_without_matte_rim(self):
        # Attempt B failure mode: a clean cutout (no pale matte rim) with dark hair (8 px deep) over warm skin
        # against a bright pale grey warehouse background. band_px="auto" must stay bounded to the true edge width
        # and must never paint grey/skin into interior hair deeper than 2 px.
        img = np.zeros((SIZE, SIZE, 4), np.uint8)
        img[..., :3] = (185, 192, 198)  # bright pale grey warehouse
        img[..., 3] = 255
        yy, xx = np.mgrid[:SIZE, :SIZE]
        inside = (yy - CY) ** 2 + (xx - CX) ** 2 <= R * R
        depth = ndi.distance_transform_edt(inside)
        img[inside, :3] = SKIN  # interior is warm skin
        hair = inside & (depth <= 8) & (yy < CY)  # 8 px dark hair cap along top half
        img[hair, :3] = (38, 30, 26)
        r = defringe(img, inside, alpha_source="mask", band_px="auto")
        out = r["pixels"]
        deep_hair = hair & (depth > 2.5)
        max_hair_delta = int(np.abs(out[deep_hair, :3].astype(int) - img[deep_hair, :3].astype(int)).max())
        self.assertLessEqual(max_hair_delta, 10, f"defringe smeared into interior hair (max delta={max_hair_delta})")
        self.assertLessEqual(r["measurements"]["bandInPxMax"], 3, "auto band must stay bounded without a matte rim")

    def test_m_uniform_five_pixel_white_rim_is_removed_to_measured_width(self):
        # A uniform 5 px white matte rim around the entire subject must be recognized as a verified matte rim and
        # removed to its measured width (not capped at 2 px leaving >99% of halo energy behind).
        img, inside, depth, _ = disk()
        rimmed(img, inside, depth, width=5)
        r = defringe(img, inside, alpha_source="mask", band_px="auto")
        self.assertGreaterEqual(r["measurements"]["bandInPxMax"], 5, "verified 5 px white rim needs full band width")
        self.assertLess(r["haloEnergyAfter"], 0.1 * r["haloEnergyBefore"], "uniform 5 px white rim must be removed")
        rim = inside & (depth <= 5)
        self.assertLess(np.abs(r["pixels"][rim, :3].astype(int) - SUBJECT).mean(), 20.0)


if __name__ == "__main__":
    unittest.main()
