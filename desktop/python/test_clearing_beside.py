"""What cg.clear leaves alone: whatever else stands beside the thing that goes, on four grounds. Run: desktop/python/test.sh"""
import unittest

import numpy as np

from test_clearing import Clears, BOARDS, SAND, SHADOW, THING, WALL, XS, YS, colored, dimmed, grain, near, standing


class Beside(Clears):
    def test_what_stands_beside_the_thing_stays_to_the_pixel(self):
        # A black phone, a red box, a green tin, a piece of a blue bag with a hole in it, a dark and a gray ball, a second block, and one that touches the thing.
        box = lambda x, y, wide, high: (np.abs(XS - x) < wide / 2) & (np.abs(YS - y) < high / 2)
        ball = lambda x, y, r: np.hypot(XS - x, YS - y) < r
        beside = {'phone': (box(282, 190, 40, 22), (30, 28, 28)), 'red box': (box(276, 180, 30, 34), (120, 25, 30)), 'green tin': (box(272, 176, 26, 44), (30, 90, 55)), 'bag': (box(280, 176, 44, 32) & ~box(284, 180, 8, 8), (45, 60, 110)),
                  'dark ball': (ball(276, 178, 18), (40, 42, 46)), 'gray ball': (ball(118, 176, 17), (100, 98, 94)), 'second block': (box(300, 150, 50, 90), (40, 70, 160)), 'phone that touches': (box(262, 180, 36, 20), (30, 28, 28))}
        soft = np.exp(-np.hypot((XS - 200) / 110, (YS - 150) / 85) ** 2)
        calm = colored(170 + 0.1 * XS - 0.08 * YS + grain(1, 1.2))
        for name, (place, color) in beside.items():
            for under, ground, shade, much in (('wall', WALL, SHADOW, 0.6), ('boards', BOARDS, SHADOW, 0.6), ('sand', SAND, SHADOW, 0.6), ('calm wall', calm, soft, 0.35)):
                with self.subTest(beside=name, ground=under):
                    photo = standing(standing(dimmed(ground, shade, much), THING), place.astype(np.float32), color)
                    # The worst that the chain could do: it takes all of it for shadow.
                    made, _ = self.cleared(photo, THING, ground, around=lambda photo, mask, clean=ground: (clean, None))
                    its = place & ~near(THING, 4)
                    np.testing.assert_array_equal(np.asarray(made)[its], photo[its])


if __name__ == '__main__':
    unittest.main()
