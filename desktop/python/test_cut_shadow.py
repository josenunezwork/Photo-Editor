"""A shadow that ends in a straight line is told with its place, and nothing else that has a straight edge. Run: desktop/python/test.sh"""
import unittest

import cv2
import numpy as np

import glance
from cg import check

HIGH, WIDE, PAGE, PALE = 700, 1000, (244, 241, 236), (232, 229, 224)
FOOT = 500, 430
DOWN, ACROSS = np.mgrid[:HIGH, :WIDE].astype(np.float32)


def ground(color=PAGE):
    return np.full((HIGH, WIDE, 3), color, np.float32)


def shade(dark=0.3, size=(190, 45)):
    """How much of its light the floor around a foot has lost: most at the foot, and it dies out on all sides."""
    return dark * np.exp(-((ACROSS - FOOT[0]) / size[0]) ** 2 - ((DOWN - FOOT[1]) / size[1]) ** 2)


def box(x0, y0, x1, y1):
    return ((ACROSS >= x0) & (ACROSS < x1) & (DOWN >= y0) & (DOWN < y1)).astype(np.float32)


def laid(img, mask, color):
    return img * (1 - mask[..., None]) + np.asarray(color, np.float32) * mask[..., None]


def dimmed(img, lost):
    return img * (1 - lost[..., None])


def oval(middle, size, *part):
    return cv2.ellipse(np.zeros((HIGH, WIDE), np.float32), middle, size, 0, *(part or (0, 360)), 1, -1, cv2.LINE_AA)


def vase(img):
    """A round thing that stands on the foot."""
    return laid(img, oval((FOOT[0], FOOT[1] - 130), (90, 130)), (150, 82, 52))


def picture(img):
    fine = np.random.default_rng(1).random((HIGH, WIDE, 1))
    return np.dstack([np.floor(np.clip(img + fine, 0, 255)), np.full((HIGH, WIDE), 255)]).astype(np.uint8)


# Of the shadow only what lies in here is left, as when the finished picture is cropped there and laid on a larger page; and where the line is then.
CROPPED = {'right of': ((0, 0, 640, HIGH), (640, 430)), 'left of': ((370, 0, WIDE, HIGH), (370, 430)), 'below': ((0, 0, WIDE, 452), (500, 452)), 'above': ((0, 395, WIDE, HIGH), (500, 395))}


def cropped(side='right of', dark=0.3):
    lost = dimmed(ground(), shade(dark) * box(*CROPPED[side][0]))
    return picture(lost if side == 'above' else vase(lost))


class CutShadow(unittest.TestCase):
    def assertLies(self, place, at, near):
        x0, y0, x1, y1 = place
        self.assertLess(max(abs((x0 + x1) / 2 - at[0]), abs((y0 + y1) / 2 - at[1])), near)

    def test_tells_on_which_side_a_shadow_is_cut_off_and_where(self):
        for side, (_, line) in CROPPED.items():
            for dark in (0.3, 0.1):
                with self.subTest(side=side, dark=dark):
                    said = check.cut_shadow(cropped(side, dark))
                    self.assertEqual([one.kind for one in said.faults], ['cut shadow'])
                    self.assertIn(f'{side} which the ground is bare', said.why)
                    self.assertLies(said.faults[0].box, line, 20)

    def test_gives_the_place_in_the_pixels_of_the_picture_itself(self):
        said = check.cut_shadow(cv2.resize(cropped(), None, fx=2.5, fy=2.5, interpolation=cv2.INTER_LINEAR))
        self.assertLies(said.faults[0].box, (1600, 1075), 50)

    def test_tells_it_in_a_smaller_picture_in_a_jpeg_and_on_clear_ground(self):
        cut, clear = cropped(), np.zeros((HIGH, WIDE, 4), np.uint8)
        clear[..., 3] = np.rint(shade() * box(*CROPPED['right of'][0]) * 255)
        jpeg = cv2.imencode('.jpg', cv2.cvtColor(cut, cv2.COLOR_RGBA2BGR), [cv2.IMWRITE_JPEG_QUALITY, 88])[1]
        for name, img in {'smaller': cv2.resize(cut, None, fx=0.6, fy=0.6, interpolation=cv2.INTER_AREA), 'jpeg': cv2.cvtColor(cv2.imdecode(jpeg, cv2.IMREAD_COLOR), cv2.COLOR_BGR2RGBA), 'clear': clear}.items():
            with self.subTest(name):
                self.assertFalse(check.cut_shadow(img).ok)

    def test_says_nothing_of_other_straight_edges(self):
        card, panel, soft, pale = box(250, 150, 750, 480), box(370, 40, 640, 660), shade(0.15, (300, 110)), (214, 211, 207)
        in_panel = (1 - shade() * panel)[..., None]
        close = np.roll(cv2.GaussianBlur(card, (0, 0), 6), 4, 0) * 0.4
        inside = np.clip(np.roll(cv2.GaussianBlur(1 - card, (0, 0), 14), 10, 0), 0, 1) * card * 0.35
        ribbon = shade(1, (300, 60)) * box(0, 0, 560, HIGH)
        words = cv2.putText(np.zeros((HIGH, WIDE), np.uint8), 'Hill ITEM 117', (20, 400), cv2.FONT_HERSHEY_SIMPLEX, 4, 255, 12, cv2.LINE_AA) / np.float32(255)
        spot = 0.3 * np.clip(1 - ((ACROSS - 500) / 104) ** 2 - ((DOWN - 430) / 80) ** 2, 0, 1) ** 1.5
        for name, img in {
            'a shadow that dies out by itself': vase(dimmed(ground(), shade())),
            'a small spot of shade that dies out quickly': dimmed(ground(), spot),
            'a panel darker than its page, with a shadow up to its edge': vase(laid(ground(), panel, PALE) * in_panel),
            'a panel lighter than its page, with a shadow up to its edge': vase(laid(ground(PALE), panel, PAGE) * in_panel),
            'a card of the color of its page over its shadow': laid(dimmed(ground(), close), card, PAGE),
            'a mat of the color of the picture in it': dimmed(ground(), inside),
            'the front edge of a table': laid(vase(dimmed(ground(), shade())), box(0, 470, WIDE, HIGH), (205, 196, 186)),
            'the under edge of a pale round thing': laid(ground(), oval((500, 300), (900, 150), 60, 120), pale),
            'the leaning side of a pale thing': dimmed(ground(), soft * (ACROSS < 560 + 0.03 * (DOWN - 430))),
            'the bent side of a pale thing': dimmed(ground(), soft * (ACROSS < 560 + 2 * np.sin((DOWN - 430) / 90))),
            'a flat gray box': laid(ground(), card, pale),
            'a blue light that ends in a line': laid(ground(), ribbon * 0.3, (120, 160, 250)),
            'a black ribbon that fades at its ends': laid(ground(), ribbon, (0, 0, 0)),
            'words': laid(ground(), words, (60, 60, 60)),
        }.items():
            with self.subTest(name):
                self.assertEqual(check.cut_shadow(picture(img)).why, 'No shadow is cut off in a straight line.')
        self.assertTrue(check.cut_shadow(np.zeros((9, 9, 4), np.uint8)).ok)

    def test_of_a_photo_that_shows_such_a_line_itself_the_end_check_says_nothing(self):
        cut, whole = cropped(), picture(vase(dimmed(ground(), shade())))

        def said(photo):
            return glance.CHECKS['cut_shadow'](glance.Seen(cut, {'photo.png': photo}, None, np.ones(cut.shape[:2], bool), [], 1))
        self.assertFalse(said(whole).ok)
        self.assertIsNone(said(cut))


if __name__ == '__main__':
    unittest.main()
