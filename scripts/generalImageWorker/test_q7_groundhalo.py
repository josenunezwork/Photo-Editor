"""Ground composite: a soft-edged cut-out's partial-coverage rim is subject, not an exposed floor edge.

The ground-composite worker passes the matte coverage to add_contact_shadow. The broad-base floor fade used to
start at the first pixel with coverage >= 0.5, so the floor next to the soft rim (0 < coverage < 0.5) was faded
to near zero and the contact shadow began 2-3 px away from the product. That left a light seam under the edge,
which the rim unmix then reads as the new ground. Binary masks are unaffected (pinned digest).

Run with host python3 (NumPy/SciPy): python3 -I scripts/generalImageWorker/test_q7_groundhalo.py
"""
import hashlib
import os
import unittest

import numpy as np
from scipy import ndimage

HELPER = os.path.join(os.path.dirname(os.path.abspath(__file__)), "contactShadow.py")
NS = {}
exec(compile(open(HELPER, encoding="utf-8").read(), HELPER, "exec"), NS)
add_contact_shadow = NS["add_contact_shadow"]

H, W = 160, 200
TOP, BASE, LEFT, RIGHT = 40, 100, 30, 170
FLOOR_RGB = np.array([182, 176, 170], np.float32)
PRODUCT_RGB = np.array([50, 80, 150], np.float32)


def scene(soft=True):
    """A broad product (footprint >= 0.8 * height) on a floor; soft 4 px matte ramp with planted backdrop spill."""
    rng = np.random.default_rng(11)
    yy, xx = np.mgrid[:H, :W]
    hard = (yy >= TOP) & (yy <= BASE) & (xx >= LEFT) & (xx <= RIGHT)
    signed = ndimage.distance_transform_edt(hard) - ndimage.distance_transform_edt(~hard)
    coverage = np.clip((signed + 2) / 4, 0, 1).astype(np.float32) if soft else hard.astype(np.float32)
    rgb = FLOOR_RGB + rng.normal(0, 2.0, (H, W, 1)).astype(np.float32)
    # Planted spill: the rim's foreground carries a third of the old backdrop colour.
    rim = (np.abs(signed) <= 2)[..., None]
    foreground = np.where(rim, PRODUCT_RGB * 0.66 + FLOOR_RGB * 0.34, PRODUCT_RGB)
    rgb = foreground * coverage[..., None] + rgb * (1 - coverage[..., None])
    img = np.zeros((H, W, 4), np.uint8)
    img[..., :3] = np.clip(np.rint(rgb), 0, 255).astype(np.uint8)
    img[..., 3] = 255
    subject = coverage > 0
    floor = (yy > TOP + 20) & ~subject
    return img, coverage, subject, floor


def ground_shadow(img, coverage, subject, floor):
    # The ground-composite route's call (layerSourceExecutor buildGroundCompositeProgram), contact only.
    protected = ~(subject | floor)
    return add_contact_shadow(img, coverage, ground_mask=floor, edit_mask=floor, protect_mask=protected,
                              contact_strength=0.5, cast_strength=0)


class SoftRimContactSeam(unittest.TestCase):
    def test_shadow_meets_the_soft_rim(self):
        img, coverage, subject, floor = scene()
        out = ground_shadow(img, coverage, subject, floor)
        shade = np.asarray(out["shadow"], np.float32)
        cols = slice(LEFT + 20, RIGHT - 20)
        first_floor = BASE + 2  # coverage reaches 0 two rows below the hard base
        self.assertEqual(float(coverage[first_floor, cols].max()), 0.0)
        self.assertGreater(float(coverage[first_floor - 1, cols].min()), 0.0)
        first = shade[first_floor, cols]
        peak = shade[first_floor:first_floor + 10, cols].max(axis=0)
        ratio = float(first.mean() / max(float(peak.mean()), 1e-6))
        print(f"softRimSeam firstRow={first.mean():.4f} peak={peak.mean():.4f} ratio={ratio:.3f}")
        self.assertGreater(float(peak.mean()), 0.02, "the contact shadow must exist under the base")
        self.assertGreaterEqual(ratio, 0.8, "the floor touching the soft rim must carry the contact shadow")
        # Product pixels (any coverage, including the planted spill) are never written or shaded.
        self.assertTrue(np.array_equal(out["pixels"][subject], img[subject]))
        self.assertEqual(float(shade[subject].max(initial=0)), 0.0)

    def test_binary_mask_is_byte_identical(self):
        img, coverage, subject, floor = scene(soft=False)
        out = ground_shadow(img, coverage, subject, floor)
        digest = hashlib.sha256(np.ascontiguousarray(out["pixels"]).tobytes()).hexdigest()
        print(f"binaryDigest={digest}")
        self.assertEqual(digest, BINARY_DIGEST)


# Output of the binary-mask scene on main before this change (16a8ccae72).
BINARY_DIGEST = "90fc270aef7d992748161b46aef41fb5dbf1c85a827c44747e50aeda111aaf0c"

if __name__ == "__main__":
    unittest.main()
