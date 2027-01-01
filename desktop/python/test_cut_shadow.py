"""A shadow that ends in a straight line is told with its place, and nothing else that has a straight edge. Run: desktop/python/test.sh"""
import tracemalloc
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


VASE, BOWL = oval((FOOT[0], FOOT[1] - 130), (90, 130)), oval((FOOT[0], FOOT[1] + 45), (100, 55))


def vase(img, color=(150, 82, 52)):
    """A round thing that stands on the foot."""
    return laid(img, VASE, color)


def written(img, *lines, size=2.5, color=(60, 60, 60)):
    """Words in the middle of the page."""
    mask = np.zeros((HIGH, WIDE), np.uint8)
    for n, line in enumerate(lines):
        (wide, high), _ = cv2.getTextSize(line, cv2.FONT_HERSHEY_SIMPLEX, size, 9)
        cv2.putText(mask, line, ((WIDE - wide) // 2, int(HIGH / 2 + high * (0.5 + 1.5 * (n + 0.5 - len(lines) / 2)))), cv2.FONT_HERSHEY_SIMPLEX, size, 255, 9, cv2.LINE_AA)
    return laid(img, mask / np.float32(255), color)


def picture(img):
    fine = np.random.default_rng(1).random((HIGH, WIDE, 1))
    return np.dstack([np.floor(np.clip(img + fine, 0, 255)), np.full((HIGH, WIDE), 255)]).astype(np.uint8)


# Of the shadow only what lies in here is left, as when the finished picture is cropped there and laid on a larger page; and where the line is then.
CROPPED = {'right of': ((0, 0, 640, HIGH), (640, 430)), 'left of': ((370, 0, WIDE, HIGH), (370, 430)), 'below': ((0, 0, WIDE, 452), (500, 452)), 'above': ((0, 395, WIDE, HIGH), (500, 395))}


def cropped(side='right of', dark=0.3):
    lost = dimmed(ground(), shade(dark) * box(*CROPPED[side][0]))
    return picture(laid(lost, BOWL, (150, 82, 52)) if side == 'above' else vase(lost))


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
        clear[..., 3] = np.rint(np.maximum(shade() * box(*CROPPED['right of'][0]), VASE) * 255)
        clear[VASE > 0, :3] = 150, 82, 52
        jpeg = cv2.imencode('.jpg', cv2.cvtColor(cut, cv2.COLOR_RGBA2BGR), [cv2.IMWRITE_JPEG_QUALITY, 88])[1]
        for name, img in {'smaller': cv2.resize(cut, None, fx=0.6, fy=0.6, interpolation=cv2.INTER_AREA), 'jpeg': cv2.cvtColor(cv2.imdecode(jpeg, cv2.IMREAD_COLOR), cv2.COLOR_BGR2RGBA), 'clear': clear}.items():
            with self.subTest(name):
                self.assertFalse(check.cut_shadow(img).ok)

    def test_tells_it_of_a_pale_thing_of_one_that_lies_in_its_shadow_and_of_a_row(self):
        flat, feet = oval((450, 350), (200, 200)), range(160, 581, 140)
        around = cv2.GaussianBlur(flat, (0, 0), 30) * 0.5 * box(0, 0, 665, HIGH)
        row = np.max([oval((x, 310), (55, 120)) for x in feet], 0)
        under = np.max([np.roll(shade(0.3, (110, 45)), x - FOOT[0], 1) for x in feet], 0) * box(0, 0, 660, HIGH)
        lit = np.float32((200, 110, 70)) * (1 - (ACROSS - 105) % 140 / 220)[..., None]
        for name, img in {
            'pale': vase(dimmed(ground(), shade() * box(*CROPPED['right of'][0])), (226, 222, 216)),
            'in its shadow': laid(dimmed(ground(), around), flat, (150, 82, 52)),
            'four in a row': laid(dimmed(ground(), under), row, lit),
        }.items():
            with self.subTest(name):
                self.assertEqual([one.kind for one in check.cut_shadow(picture(img)).faults], ['cut shadow'])

    def test_says_nothing_of_a_soft_dark_place_that_is_drawn_and_no_shadow_of_a_thing(self):
        fading, falling = (np.clip(1 - np.abs(2 * place / size - 1), 0, 1) for place, size in ((ACROSS, WIDE), (DOWN, HIGH)))
        bar = dimmed(ground(), 0.4 * fading * box(0, 300, WIDE, 400))
        soft = dimmed(ground(), 0.3 * np.clip(1 - np.hypot((ACROSS - 500) / 330, (DOWN - 350) / 210), 0, 1) * box(260, 200, 740, 500))
        for name, img in {
            'a bar that fades out at both sides': bar,
            'words on it': written(bar, 'New in May'),
            'a thing that stands on it': vase(dimmed(ground(), 0.4 * fading * box(0, 340, WIDE, 440))),
            'an upright one': dimmed(ground(), 0.4 * falling * box(600, 0, 700, HIGH)),
            'one that runs out of the page': dimmed(ground(), 0.4 * fading * box(0, 600, WIDE, HIGH)),
            'a soft panel': soft,
            'a soft panel in a grainy picture': soft + np.random.default_rng(2).normal(0, 3, soft.shape),
            'words on a soft panel': written(soft, 'New in May', 'Free shipping', size=2),
            'words higher than the soft panel behind them': written(dimmed(ground(), 0.3 * np.clip(1 - np.hypot((ACROSS - 500) / 460, (DOWN - 350) / 50), 0, 1) * box(200, 300, 800, 400)), 'SALE', size=7),
            'a white badge on a soft panel': laid(soft, oval((500, 350), (110, 110)), (255, 255, 255)),
            'a shade under a header': dimmed(ground(), 0.3 * np.clip(1 - np.hypot((ACROSS - 500) / 400, (DOWN - 200) / 300), 0, 1) * (DOWN >= 200)),
            'an empty stage': dimmed(ground(), shade(0.3, (200, 200)) * (DOWN >= 430)),
        }.items():
            with self.subTest(name):
                self.assertEqual(check.cut_shadow(picture(img)).why, 'No shadow is cut off in a straight line.')

    def test_a_thin_picture_is_right(self):
        for size in ((1, 4000), (4000, 1), (3, 20000), (90, 4000), (0, 5)):
            with self.subTest(size):
                self.assertTrue(check.cut_shadow(np.full((*size, 4), 200, np.uint8)).ok)

    def test_a_thin_picture_breaks_no_look_at_a_result(self):
        for size in ((1, 4000), (4000, 1), (3, 20000)):
            photo = np.full((*size, 4), 255, np.uint8)
            result = photo.copy()
            result[size[0] // 2, size[1] // 2, :3] = 40
            seen = glance.Seen(result, {'photo.png': photo}, 'photo.png', (result != photo).any(2), [], 1)
            for table in (glance.CHECKS, glance.SIGNS):
                with self.subTest(size, signs=table is glance.SIGNS):
                    self.assertEqual(glance._checked(table, seen)[1], [])

    def test_a_larger_picture_needs_no_more_memory(self):
        def room(k):
            img = np.repeat(np.repeat(cropped(), k, 0), k, 1)
            img[:, :40 * k, 3] = 90
            tracemalloc.start()
            self.assertFalse(check.cut_shadow(img).ok)
            most = tracemalloc.get_traced_memory()[1]
            tracemalloc.stop()
            return most / 2 ** 20
        self.assertLess(room(5), room(2) + 20)

    def test_says_nothing_of_other_straight_edges(self):
        card, panel, soft, pale = box(250, 150, 750, 480), box(370, 40, 640, 660), shade(0.15, (300, 110)), (214, 211, 207)
        in_panel = (1 - shade() * panel)[..., None]
        close = np.roll(cv2.GaussianBlur(card, (0, 0), 6), 4, 0) * 0.2
        inside = np.clip(np.roll(cv2.GaussianBlur(1 - card, (0, 0), 14), 10, 0), 0, 1) * card * 0.35
        ribbon = shade(1, (300, 60)) * box(0, 0, 640, HIGH)
        for name, img in {
            'a shadow that dies out by itself': vase(dimmed(ground(), shade())),
            'a shadow that gets lighter within twenty pixels at one side': vase(dimmed(ground(), shade() * np.clip((640 - ACROSS) / 20, 0, 1))),
            'a small one under a pale thing': vase(dimmed(ground(), shade(0.1, (190, 12))), PALE),
            'a panel darker than its page, with a shadow up to its edge': vase(laid(ground(), panel, PALE) * in_panel),
            'a panel lighter than its page, with a shadow up to its edge': vase(laid(ground(PALE), panel, PAGE) * in_panel),
            'a card of the color of its page over its shadow': laid(dimmed(ground(), close), card, PAGE),
            'a mat of the color of the picture in it': dimmed(ground(), inside),
            'the front edge of a table': laid(vase(dimmed(ground(), shade())), box(0, 470, WIDE, HIGH), (205, 196, 186)),
            'the under edge of a pale round thing': laid(ground(), oval((500, 300), (900, 150), 60, 120), pale),
            'the leaning side of a pale box behind a thing': vase(dimmed(ground(), soft * (ACROSS < 640 + 0.03 * (DOWN - 430)))),
            'the bent side of a pale box behind a thing': vase(dimmed(ground(), soft * (ACROSS < 640 + 2 * np.sin((DOWN - 430) / 90)))),
            'a flat gray box': laid(ground(), card, pale),
            'a faint blue light behind a thing': vase(laid(ground(), ribbon * 0.08, (120, 160, 250))),
            'a black ribbon behind a thing': vase(laid(ground(), ribbon, (0, 0, 0))),
            'words': written(ground(), 'Hill ITEM 117', size=4),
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
