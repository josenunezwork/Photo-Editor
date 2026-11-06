"""Behaviour of marketplace_cutout v1 and its JSON-lines child (MKT1 lane B).

Run with host python3 (NumPy/SciPy): python3 -I scripts/generalImageWorker/marketplaceCutout_test.py
"""
import base64
import hashlib
import json
import os
import subprocess
import sys
import unittest

import numpy as np
from scipy import ndimage as ndi

HERE = os.path.dirname(os.path.abspath(__file__))
HELPER = os.path.join(HERE, "marketplaceCutout.py")
CHILD = os.path.join(HERE, "marketplaceCutoutChild.py")
NS = {"__file__": HELPER}
exec(compile(open(HELPER, encoding="utf-8").read(), HELPER, "exec"), NS)
cutout = NS["marketplace_cutout"]
LUT = NS["_mkc_LUT"]
to_srgb = NS["_mkc_srgb"]

S = 320
YY, XX = np.mgrid[:S, :S]


def white_on_white():
    """Off-white box on pure white with a 2 % contact shadow under it (250/255)."""
    img = np.full((S, S, 4), 255, np.uint8)
    obj = (np.abs(YY - 150) <= 90) & (np.abs(XX - 160) <= 60)
    img[obj, :3] = (233, 231, 226)
    img[obj & (YY < 110), :3] = (40, 60, 150)  # a printed band
    shadow = ~obj & (YY > 240) & (YY < 262) & (np.abs(XX - 160) < 85)
    img[shadow, :3] = 250
    return img, obj, shadow


def soft_disk_on_clutter(seed=3):
    """A red disk with a 3 px linear-light soft edge composited over blocky random clutter."""
    rng = np.random.default_rng(seed)
    clutter = ndi.zoom(rng.integers(0, 256, (S // 8, S // 8, 3)).astype(np.float64), (8, 8, 1), order=0)
    radius = np.hypot(YY - 160, XX - 160)
    true = np.clip((100 - radius) / 3 + 0.5, 0, 1)
    comp = true[..., None] * LUT[np.array([200, 40, 40], np.uint8)] + (1 - true[..., None]) * LUT[clutter.astype(np.uint8)]
    img = np.full((S, S, 4), 255, np.uint8)
    img[..., :3] = np.rint(to_srgb(comp) * 255)
    return img, true


def digest(result):
    h = hashlib.sha256()
    h.update(result["alpha"].astype("<f4").tobytes())
    h.update(result["foreground"].tobytes())
    h.update(json.dumps(result["measurements"], sort_keys=True).encode())
    return h.hexdigest()


class Child:
    def __init__(self):
        self.proc = subprocess.Popen([sys.executable, "-I", CHILD, HERE], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                     stderr=subprocess.PIPE, cwd="/", text=True)

    def ask(self, payload):
        line = payload if isinstance(payload, str) else json.dumps(payload)
        self.proc.stdin.write(line + "\n")
        self.proc.stdin.flush()
        return json.loads(self.proc.stdout.readline())

    def close(self):
        self.proc.stdin.close()
        code = self.proc.wait(30)
        self.proc.stdout.close()
        self.proc.stderr.close()
        return code


def b64(arr):
    return base64.b64encode(np.ascontiguousarray(arr).tobytes()).decode()


class MarketplaceCutoutTest(unittest.TestCase):
    def test_a_white_fast_path_excludes_the_shadow(self):
        img, obj, shadow = white_on_white()
        r = cutout(img, None)
        m = r["measurements"]
        self.assertEqual(m["route"], "white-flood")
        self.assertGreaterEqual(m["whiteBorderFraction"], NS["_mkc_WHITE_SKIP"])
        self.assertTrue(m["skipSegmentation"])
        mask = r["alpha"] >= 0.5
        iou = (mask & obj).sum() / (mask | obj).sum()
        self.assertGreaterEqual(iou, 0.98)
        self.assertEqual(int((mask & shadow).sum()), 0, "the 2% shadow is background")
        far = shadow & ~ndi.binary_dilation(obj, iterations=m["bandPx"])
        self.assertEqual(int((r["alpha"][far] > 0).sum()), 0, "no matte beyond the trimap band")

    def test_b_cluttered_border_needs_a_mask(self):
        img, true = soft_disk_on_clutter()
        with self.assertRaisesRegex(ValueError, "coarse_mask required"):
            cutout(img, None)

    def test_c_guided_matte_bounds_boundary_alpha_error(self):
        img, true = soft_disk_on_clutter()
        coarse = true >= 0.5
        r = cutout(img, coarse)
        hard = cutout(img, coarse, matting="none")
        alpha = r["alpha"].astype(np.float64)
        edge = ndi.binary_dilation((true > 0) & (true < 1), iterations=2)
        err = np.abs(alpha - true)[edge].mean()
        hard_err = np.abs(hard["alpha"] - true)[edge].mean()
        self.assertLess(err, 0.10)
        self.assertLess(err, 0.5 * hard_err, "the guided matte beats the hard mask on the edge")
        self.assertEqual(float(np.abs(alpha - true)[~edge].max()), 0.0, "alpha is exact away from the edge")
        self.assertGreater(r["measurements"]["softPixels"], 0)
        # Decontamination: band foreground is nearer the true red than the input band pixels.
        band = (alpha > 0.3) & (alpha < 1)
        red = np.array([200, 40, 40])
        before = np.abs(img[band, :3].astype(int) - red).mean()
        after = np.abs(r["foreground"][band].astype(int) - red).mean()
        self.assertLess(after, 0.7 * before)

    def test_d_core_pixels_are_verbatim(self):
        for img, mask in ((white_on_white()[0], None), (soft_disk_on_clutter()[0], soft_disk_on_clutter()[1] >= 0.5)):
            r = cutout(img, mask)
            core = r["alpha"] == 1.0
            self.assertGreater(int(core.sum()), 1000)
            self.assertTrue(np.array_equal(r["foreground"][core], img[core, :3]))

    def test_e_two_runs_are_byte_identical(self):
        img, true = soft_disk_on_clutter(seed=11)
        self.assertEqual(digest(cutout(img, true >= 0.5)), digest(cutout(img, true >= 0.5)))
        w = white_on_white()[0]
        self.assertEqual(digest(cutout(w, None)), digest(cutout(w, None)))

    def test_f_child_round_trip_cutout_shadow_and_malformed(self):
        img, true = soft_disk_on_clutter()
        coarse = true >= 0.5
        child = Child()
        try:
            hello = child.ask({"op": "hello", "id": "h"})
            self.assertTrue(hello["ok"])
            self.assertEqual(hello["helpers"]["cutout"], "marketplace-cutout-v1")
            req = {"id": "c1", "width": S, "height": S, "rgbaBase64": b64(img),
                   "maskBase64": b64(coarse.astype(np.uint8) * 255), "options": {"bgHint": "auto"}}
            first = child.ask(req)
            second = child.ask(dict(req, id="c2"))
            self.assertTrue(first["ok"], first.get("error"))
            self.assertEqual(first["id"], "c1")
            alpha = np.frombuffer(base64.b64decode(first["alphaF32Base64"]), "<f4").reshape(S, S)
            fg = np.frombuffer(base64.b64decode(first["foregroundRgbBase64"]), np.uint8).reshape(S, S, 3)
            direct = cutout(img, coarse)
            self.assertTrue(np.array_equal(alpha, direct["alpha"]))
            self.assertTrue(np.array_equal(fg, direct["foreground"]))
            self.assertEqual(first["measurements"], json.loads(json.dumps(direct["measurements"])))
            for key in ("alphaF32Base64", "foregroundRgbBase64", "measurements", "revision"):
                self.assertEqual(first[key], second[key], key)

            # Malformed requests answer ok:false and the child keeps serving.
            bad = child.ask("{not json")
            self.assertFalse(bad["ok"])
            short = child.ask(dict(req, id="c3", rgbaBase64=b64(img[:10])))
            self.assertEqual((short["id"], short["ok"]), ("c3", False))
            self.assertIn("rgbaBase64", short["error"])
            unknown = child.ask({"op": "explode", "id": 7})
            self.assertEqual((unknown["id"], unknown["ok"]), (7, False))
            white = white_on_white()[0]
            fast = child.ask({"id": "w", "width": S, "height": S, "rgbaBase64": b64(white), "maskBase64": None,
                              "options": {}})
            self.assertTrue(fast["ok"], fast.get("error"))
            self.assertEqual(fast["measurements"]["route"], "white-flood")

            # Shadow op on a white canvas with the matte as the subject.
            canvas = np.full((S, S, 4), 255, np.uint8)
            matte = np.frombuffer(base64.b64decode(fast["alphaF32Base64"]), "<f4").reshape(S, S)
            fgw = np.frombuffer(base64.b64decode(fast["foregroundRgbBase64"]), np.uint8).reshape(S, S, 3)
            canvas[matte == 1.0, :3] = fgw[matte == 1.0]
            sreq = {"op": "shadow", "id": "s1", "width": S, "height": S, "rgbaBase64": b64(canvas),
                    "alphaF32Base64": b64(matte.astype("<f4")), "args": {"contactStrength": 0.4, "softnessPx": 8}}
            s1, s2 = child.ask(sreq), child.ask(dict(sreq, id="s2"))
            self.assertTrue(s1["ok"], s1.get("error"))
            out = np.frombuffer(base64.b64decode(s1["rgbaBase64"]), np.uint8).reshape(S, S, 4)
            dark = np.frombuffer(base64.b64decode(s1["darkeningF32Base64"]), "<f4").reshape(S, S)
            self.assertGreater(s1["measurements"]["shadowPixels"], 0)
            self.assertTrue(np.array_equal(out[matte >= 0.5], canvas[matte >= 0.5]), "subject pixels never change")
            self.assertTrue(((dark > 0) <= (matte < 0.5)).all())
            self.assertEqual(s1["rgbaBase64"], s2["rgbaBase64"])
            self.assertEqual(s1["darkeningF32Base64"], s2["darkeningF32Base64"])
            bad_arg = child.ask(dict(sreq, id="s3", args={"rm_rf": 1}))
            self.assertFalse(bad_arg["ok"])
            self.assertTrue(child.ask({"op": "hello", "id": "still-alive"})["ok"])
        finally:
            self.assertEqual(child.close(), 0)

    def test_g_child_shadow_above_the_helper_limit_uses_the_reduced_grid(self):
        side = 2100  # 4.41 MP > add_contact_shadow's 4.19 MP limit
        canvas = np.full((side, side, 4), 255, np.uint8)
        yy, xx = np.mgrid[:side, :side]
        matte = ((np.abs(yy - 1000) <= 800) & (np.abs(xx - 1050) <= 500)).astype(np.float32)
        canvas[matte == 1, :3] = (30, 60, 120)
        child = Child()
        try:
            r = child.ask({"op": "shadow", "id": "big", "width": side, "height": side, "rgbaBase64": b64(canvas),
                           "alphaF32Base64": b64(matte.astype("<f4")),
                           "args": {"contact_strength": 0.4, "softness_px": 20}})
        finally:
            child.close()
        self.assertTrue(r["ok"], r.get("error"))
        self.assertEqual(r["measurements"]["shadowScale"], 2)
        out = np.frombuffer(base64.b64decode(r["rgbaBase64"]), np.uint8).reshape(side, side, 4)
        self.assertTrue(np.array_equal(out[matte == 1], canvas[matte == 1]))
        changed = (out[..., :3] != canvas[..., :3]).any(-1)
        self.assertGreater(int(changed.sum()), 0)
        self.assertGreaterEqual(int(np.nonzero(changed.any(1))[0].min()), 1700, "shadow sits at the base")

    def test_i_white_fast_path_takes_a_product_standing_on_the_frame(self):
        # ABO pack shots often have the product touching the frame edge (up to 10 % of the 2 px ring);
        # the white flood still separates them, so the fast path must not refuse them.
        img = np.full((S, S, 4), 255, np.uint8)
        obj = (YY >= 120) & (np.abs(XX - 160) <= 55)  # reaches the bottom edge: about 9 % of the 2 px ring
        img[obj, :3] = (60, 50, 40)
        r = cutout(img, None)
        m = r["measurements"]
        self.assertLess(m["whiteBorderFraction"], 0.97)
        self.assertGreaterEqual(m["whiteBorderFraction"], 0.85)
        self.assertEqual(m["route"], "white-flood")
        self.assertTrue(np.array_equal(r["coarseMask"], obj))
        # Below the calibrated fraction the stage still asks for a mask.
        busy = img.copy()
        busy[:, :40, :3] = (90, 90, 90)
        with self.assertRaisesRegex(ValueError, "coarse_mask required"):
            cutout(busy, None)

    def test_h_rejects_bad_inputs(self):
        img = white_on_white()[0]
        with self.assertRaisesRegex(ValueError, "uint8"):
            cutout(img.astype(np.float32), None)
        with self.assertRaisesRegex(ValueError, "both product and background"):
            cutout(img, np.zeros((S, S), bool))
        with self.assertRaisesRegex(ValueError, "bg_hint"):
            cutout(img, None, bg_hint="grey")


if __name__ == "__main__":
    unittest.main(verbosity=2)
