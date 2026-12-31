"""Whether the check hears of a part that was left out of a mask, and keeps silent where nothing was. Run: desktop/python/test.sh"""
import unittest
from pathlib import Path

import cv2
import numpy as np

import cg
from cg import check

SAMPLES = Path(__file__).resolve().parents[2] / 'src/ui/hub/samples'
HANDLE, BODY = np.s_[150:300, 330:], np.s_[120:340, 140:330]


def ground(lively=False):
    y, x = np.mgrid[0:460, 0:520].astype(np.float32)
    img = np.array([205, 212, 220], np.float32) * (1.04 - 0.1 * y / 460)[..., None]
    if lively:
        soft = cv2.resize(np.random.default_rng(4).normal(size=(12, 14, 3)).astype(np.float32), (520, 460), interpolation=cv2.INTER_CUBIC)
        img = img * 0.7 + soft * 28
    return img


def mug():
    mask = np.zeros((460, 520), np.uint8)
    cv2.ellipse(mask, (335, 225), (62, 62), 0, 0, 360, 255, 22, cv2.LINE_AA)
    mask[BODY] = 255
    return mask / np.float32(255)


def photo(on, mask, color=(150, 62, 48), shadow=0.0):
    """A thing with rounded light on a ground, a soft shadow at its foot, and grain."""
    x = np.arange(520, dtype=np.float32)
    thing = np.array(color, np.float32) * (1.12 - 0.3 * np.abs(x - 210) / 200)[None, :, None]
    fall = np.zeros(mask.shape, np.float32)
    cv2.ellipse(fall, (235, 342), (120, 14), 0, 0, 360, 1, -1)
    under = on * (1 - shadow * cv2.GaussianBlur(fall, (0, 0), 7))[..., None]
    mixed = cv2.GaussianBlur(thing * mask[..., None] + under * (1 - mask[..., None]), (0, 0), 0.7) + np.random.default_rng(2).normal(0, 1.5, (*mask.shape, 3))
    return np.dstack([np.clip(mixed, 0, 255), np.full(mask.shape, 255)]).astype(np.uint8)


def without(mask, place):
    left = mask.copy()
    left[place] = 0
    return left


class MissingParts(unittest.TestCase):
    def test_a_lost_handle_is_told_with_its_place_and_a_whole_mask_is_not(self):
        mask = mug()
        for on in (ground(), ground(lively=True)):
            img = photo(on, mask, shadow=0.5)
            self.assertTrue(check.parts(img, mask).ok)
            said = check.parts(img, without(mask, HANDLE))
            self.assertEqual([one.kind for one in said.faults], ['part missing'])
            x0, y0, x1, y1 = said.faults[0].box
            self.assertTrue(abs(x0 - 331) < 12 and abs(x1 - 408) < 12 and abs(y0 - 152) < 12 and abs(y1 - 298) < 12, said.why)
            self.assertIn(str(said.faults[0].box), said.why)

    def test_a_shadow_a_handles_opening_and_a_thing_that_stands_apart_are_no_parts(self):
        mask = mug()
        on = ground()
        on[260:360, 30:80] = (40, 110, 60)
        self.assertTrue(check.parts(photo(on, mask, shadow=0.7), mask).ok)

    def test_a_hole_in_the_thing_is_told_and_so_is_a_part_in_another_color(self):
        mask = mug()
        img = photo(ground(), mask)
        self.assertFalse(check.parts(img, without(mask, np.s_[200:250, 190:240])).ok)
        img[300:340, 140:330, :3] = (240, 236, 60)
        self.assertFalse(check.parts(img, without(mask, np.s_[300:, :])).ok)

    def test_it_takes_a_cut_out_and_a_mask_of_nothing(self):
        mask = mug()
        img = photo(ground(), mask)
        self.assertEqual([check.parts(img, cg.cutout(img, mask=mask)).ok, check.parts(img, mask * 0).faults[0].kind], [True, 'nothing'])
        self.assertTrue(check.parts(img, np.ones_like(mask)).ok)

    def test_the_sample_shoe_without_the_front_of_its_white_sole(self):
        img = cg.open(str(SAMPLES / 'sample-product-shoe.jpg'))
        lab = cv2.cvtColor(img[..., :3].astype(np.float32) / 255, cv2.COLOR_RGB2LAB)
        far = np.linalg.norm(lab - np.median(lab[:80].reshape(-1, 3), axis=0), axis=2) > 11
        many, labels, stats, _ = cv2.connectedComponentsWithStats(cv2.morphologyEx(far.astype(np.uint8), cv2.MORPH_CLOSE, np.ones((5, 5), np.uint8)))
        whole = cv2.morphologyEx((labels == 1 + stats[1:, cv2.CC_STAT_AREA].argmax()).astype(np.uint8), cv2.MORPH_CLOSE, np.ones((25, 25), np.uint8))
        self.assertTrue(check.parts(img, whole.astype(np.float32)).ok)
        red = lab[..., 1] > 20
        red = cv2.morphologyEx(red.astype(np.uint8), cv2.MORPH_CLOSE, np.ones((15, 15), np.uint8))
        lost = whole.copy()
        lost[:, :760] &= red[:, :760]
        said = check.parts(img, lost.astype(np.float32))
        self.assertFalse(said.ok)
        x0, y0, x1, y1 = said.faults[0].box
        self.assertTrue(x0 < 430 and y1 > 730 and x1 < 800, said.why)


if __name__ == '__main__':
    unittest.main()
