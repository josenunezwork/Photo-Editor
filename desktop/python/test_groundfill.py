"""The place of a thing on drawn boards, filled as they go on. The network is played: what it draws has the boards, the joints and the light, and little grain, as with the real one. Run: desktop/python/test.sh"""
import resource
import subprocess
import sys
import tracemalloc
import unittest
from pathlib import Path
from unittest import mock

import cv2
import numpy as np

from cg import groundfill, left_over
from cg.groundfill import SEES, filled, grown

JOINTS, BLUE = range(50, 720, 130), (40, 60, 200)


def boards(high=720, wide=1100):
    """Lying boards with dark joints, each of its own tone, with grain along them and light that changes across."""
    dice = np.random.default_rng(2)
    grain = cv2.GaussianBlur(dice.normal(0, 1, (high, wide)).astype(np.float32), (0, 0), sigmaX=7, sigmaY=0.8)
    tone = np.repeat(dice.uniform(110, 170, high // 130 + 2), 130)[130 - JOINTS[0]:][:high]
    photo = (tone[:, None] + grain / grain.std() * 9) * np.linspace(0.85, 1.1, wide)[None]
    for y in JOINTS:
        photo[y:y + 5] *= 0.35
    return np.dstack([np.clip(photo * by, 0, 255) for by in (1.1, 0.95, 0.75)] + [np.full((high, wide), 255)]).astype(np.uint8)


def spot(shape, middle=(360, 550), radii=(190, 300)):
    place = np.zeros(shape[:2], np.uint8)
    cv2.ellipse(place, middle[::-1], radii[::-1], 0, 0, 360, 1, -1)
    return place.astype(np.float32)


def boards_go_on(view, hole):
    """What such a network draws: every board and joint in its tone, and the light across them, as the ground around the place tells them; and some grain, a third as strong as the boards have it."""
    known = (~hole).astype(np.float32)[..., None]
    light = np.ones((1, SEES, 3), np.float32)
    for _ in range(4):
        tone = (view * known).sum(1, keepdims=True) / np.maximum((light * known).sum(1, keepdims=True), 1e-3)
        light = (view * known).sum(0, keepdims=True) / np.maximum((tone * known).sum(0, keepdims=True), 1e-3)
    # Through columns that are hidden from top to bottom the light runs on from both sides.
    seen = np.flatnonzero(~hole.all(0))
    light = np.stack([np.interp(np.arange(SEES), seen, light[0, seen, c]) for c in range(3)], 1)[None].astype(np.float32)
    calm = np.median(np.stack([np.roll(tone, by, 0) for by in range(-6, 7)]), 0)
    tone = np.where(np.abs(tone - calm) < 0.2 * calm, calm, tone)
    grain = cv2.GaussianBlur(np.random.default_rng(5).normal(0, 1, (SEES, SEES, 1)).astype(np.float32), (0, 0), sigmaX=3, sigmaY=0.6)
    made = tone * cv2.GaussianBlur(light, (0, 0), sigmaX=30, sigmaY=0.01) + 3 * (grain / grain.std())[..., None]
    return np.where(hole[..., None], made, view).astype(np.float32)


def carries_on(view, hole, far=SEES):
    """Such a network, but where something blue stands right above or below the place, it draws that on through it, or so many rows far."""
    made, rows = boards_go_on(view, hole), np.arange(SEES)
    for x in np.flatnonzero(hole.any(0)):
        at = rows[hole[:, x]]
        ends = [view[y, x] for y in (at[0] - 3, at[-1] + 3) if 0 <= y < SEES and not hole[y, x]]
        if any(np.abs(one.astype(int) - BLUE).max() < 40 for one in ends):
            made[at[:far], x] = BLUE
    return made


def rows_go_on(view, hole):
    """Such a network for a beach: each row goes on from both of its ends, three quarters of the way from the left one."""
    made = view.astype(np.float32).copy()
    for y in np.flatnonzero(hole.any(1)):
        x = np.flatnonzero(hole[y])
        left, right = max(0, x[0] - 1), min(SEES - 1, x[-1] + 1)
        made[y, x] = np.where((x < x[0] + 0.75 * (x[-1] - x[0]))[:, None], view[y, left] if x[0] else view[y, right], view[y, right] if x[-1] < SEES - 1 else view[y, left])
    return made


def answered(tool, args, pictures):
    """The app's answer with that network behind it."""
    view, = pictures
    made = np.clip(boards_go_on(view[..., :3], view[..., 3] == 0), 0, 255).astype(np.uint8)
    return {'why': None}, [np.dstack([made, np.full((SEES, SEES), 255, np.uint8)]).tobytes()]


def cable(shape):
    place = np.zeros(shape[:2], np.uint8)
    cv2.line(place, (0, 350), (1099, 420), 1, 14)
    return place


def grain_in(photo, where):
    light = photo[..., :3].astype(np.float32).mean(2)
    return float(np.abs(light - cv2.GaussianBlur(light, (0, 0), 2))[where].mean())


class GroundFill(unittest.TestCase):
    def setUp(self):
        self.photo = boards()
        self.place = spot(self.photo.shape) > 0
        self.hidden = self.photo.copy()
        self.hidden[self.place, :3] = (250, 0, 250)

    def test_boards_go_on_with_their_joints_and_their_own_grain(self):
        made = grown(self.hidden, self.place, boards_go_on).out
        self.assertTrue((made[~self.place] == self.hidden[~self.place]).all())
        inner = cv2.erode(self.place.astype(np.uint8), np.ones((25, 25), np.uint8)) > 0
        boards_, joints = np.zeros_like(inner), np.zeros_like(inner)
        for y in JOINTS:
            joints[y + 1:y + 4] = inner[y + 1:y + 4]
            boards_[y + 20:y + 110] = inner[y + 20:y + 110]
        off = np.abs(made.astype(int) - self.photo)[..., :3].mean(2)
        self.assertLess(off[joints].mean(), 25)
        self.assertLess(off[boards_].mean(), 20)
        slow = [cv2.GaussianBlur(one[..., :3].astype(np.float32), (0, 0), 12) for one in (made, self.photo)]
        self.assertLess(np.abs(slow[0] - slow[1])[inner].mean(), 5)
        # Grain as strong as in the boards beside, where the network's own picture has hardly any.
        bare, _, _ = groundfill.drawn(self.hidden, self.place, boards_go_on)
        its, own, drawn = grain_in(made, boards_), grain_in(self.photo, boards_), grain_in(bare, boards_)
        self.assertLess(drawn, 0.5 * own)
        self.assertGreater(its, 0.75 * own)
        self.assertLess(its, 1.3 * own)

    def test_a_small_place_is_what_the_network_draws_and_a_long_one_is_walked_along(self):
        small = spot(self.photo.shape, (300, 500), (60, 80)) > 0
        made = grown(self.hidden, small, boards_go_on).out
        self.assertTrue((made[~small] == self.hidden[~small]).all())
        long_, views = cable(self.photo.shape) > 0, []

        def counted(view, hole):
            self.assertEqual((view.shape, hole.shape), ((SEES, SEES, 3), (SEES, SEES)))
            self.assertTrue(hole.any())
            views.append(1)
            return boards_go_on(view, hole)
        loud = self.photo.copy()
        loud[long_, :3] = (250, 0, 250)
        made = grown(loud, long_, counted).out
        self.assertGreater(len(views), 2)
        self.assertFalse((made[..., :3] == (250, 0, 250)).all(2).any())
        self.assertTrue((made[~long_] == loud[~long_]).all())

    def test_it_says_when_nothing_came_of_it(self):
        img, mask = self.hidden, self.place.astype(np.float32)

        def app(answer):
            return mock.patch.object(groundfill, 'asked', answer)

        def draws(tool, args, pictures):
            self.assertEqual((tool, args), ('draw', {'mb': groundfill.needs(groundfill.place_of(mask)) >> 20}))
            self.assertEqual([one.shape for one in pictures], [(SEES, SEES, 4)])
            return answered(tool, args, pictures)
        with app(draws):
            made = filled(img, mask)
            self.assertIsNone(made.left)
            made = made.out
            self.assertEqual(made.shape, img.shape)
            # Nothing changes farther than four pixels from the mask.
            near = cv2.dilate(mask.astype(np.uint8), np.ones((9, 9), np.uint8)) > 0
            self.assertTrue((made[~near] == img[~near]).all())
            self.assertFalse((made[..., :3] == (250, 0, 250)).all(2).any())
            self.assertIsNone(filled(img, np.zeros_like(mask)))
            self.assertIsNone(filled(img, np.ones_like(mask)))
            clear = img.copy()
            clear[:200, :, 3] = 0
            self.assertIsNone(filled(clear, mask))
        with app(lambda *_: ({'why': 'This Mac has no such network.'}, [])):
            self.assertIsNone(filled(img, mask))
        with app(lambda *_: ({'why': None}, [np.full((SEES, SEES, 4), (255, 0, 255, 255), np.uint8).tobytes()])):
            self.assertIsNone(filled(img, mask))
        with app(mock.Mock(side_effect=RuntimeError('cg.draw did not work: There is no such tool.'))):
            self.assertIsNone(filled(img, mask))

    def test_a_slow_network_is_not_waited_for_view_after_view(self):
        now, views = [0.0], []

        def slow(*call):
            views.append(1)
            now[0] += 15
            return answered(*call)
        with mock.patch.object(groundfill, 'asked', slow), mock.patch('time.monotonic', lambda: now[0]):
            self.assertIsNone(filled(self.photo, cable(self.photo.shape).astype(np.float32)))
        self.assertEqual(len(views), 2)

    def test_pieces_apart_and_what_goes_round_are_filled_and_each_view_takes_some(self):
        poles, hoop, specks, frame = (np.zeros((1400, 1500), np.uint8) for _ in range(4))
        poles[150:1300, 90:110] = poles[150:1300, 1350:1370] = 1
        cv2.circle(hoop, (750, 700), 500, 1, 14)
        specks[np.random.default_rng(3).integers(40, 1360, 60), np.random.default_rng(4).integers(40, 1460, 60)] = 1
        cv2.rectangle(frame, (200, 200), (1300, 1200), 1, 12)
        photo = np.tile(self.photo, (2, 2, 1))[:1400, :1500]
        for name, place, most in (('poles', poles, 12), ('hoop', hoop, 24), ('specks', specks, 25), ('frame', frame, 24)):
            with self.subTest(name):
                views, place = [], cv2.dilate(place, np.ones((5, 5), np.uint8)) > 0
                loud = photo.copy()
                loud[place, :3] = (250, 0, 250)

                def counted(view, hole, views=views):
                    views.append(1)
                    return boards_go_on(view, hole)
                made = grown(loud, place, counted).out
                self.assertTrue((made[~place] == photo[~place]).all())
                self.assertFalse((made[..., :3] == (250, 0, 250)).all(2).any())
                self.assertLessEqual(len(views), most)

    def test_what_lies_under_see_through_ground_is_never_looked_at(self):
        mask = np.zeros((900, 1200), np.float32)
        cv2.circle(mask, (600, 450), 60, 1, -1)
        with mock.patch.object(groundfill, 'asked', answered):
            for room in (100, 200, 300, 500):
                photo = np.tile(self.photo, (2, 2, 1))[:900, :1200]
                away = np.ones((900, 1200), bool)
                away[max(0, 450 - room):450 + room, 600 - room:600 + room] = False
                made = []
                for hidden in ((0, 0, 0), (255, 0, 255)):
                    photo[away] = (*hidden, 0)
                    made.append(filled(photo, mask))
                self.assertEqual(made[0] is None, made[1] is None, room)
                if made[0] is not None:
                    self.assertTrue((made[0].out[~away] == made[1].out[~away]).all(), room)
            # A piece of the thing stands at the rim. Whether its color comes again somewhere must not be read from under see-through ground.
            photo, mask, made = np.tile(self.photo, (2, 2, 1))[:1100, :1500], np.zeros((1100, 1500), np.float32), []
            cv2.circle(mask, (750, 550), 150, 1, -1)
            photo[500:600, 890:960, :3] = (250, 0, 250)
            for hidden in ((0, 0, 0), (250, 0, 250)):
                photo[:140] = photo[-140:] = (*hidden, 0)
                made.append(filled(photo, mask))
            self.assertEqual(made[0] is None, made[1] is None)
            if made[0] is not None:
                self.assertTrue((made[0].out[140:-140] == made[1].out[140:-140]).all())

    def test_what_a_careless_mask_left_standing_is_not_carried_on(self):
        photo, mask = np.tile(self.photo, (2, 2, 1))[:1100, :1500], np.zeros((1100, 1500), bool)
        clean = photo.copy()
        photo[250:850, 690:810, :3] = BLUE
        mask[400:700, 680:820] = True
        made = grown(photo, mask, carries_on)
        self.assertLess(np.abs(made.out.astype(int) - clean)[410:690, 700:800, :3].mean(), 20)
        self.assertTrue((made.out[~mask] == photo[~mask]).all())
        found = left_over.find(photo, mask)
        self.assertTrue(found.aside[300, 750] and found.aside[800, 750] and not found.aside[:200].any())
        left, top, right, bottom = found.box
        self.assertTrue(670 < left < 700 and 800 < right < 830 and (abs(top - 250) < 12 or abs(bottom - 850) < 12), found.box)
        # However good it looks, the place is not fine: the piece stands there still.
        self.assertEqual(made.left, found.box)
        # A mask that holds all of it, or much ground around it, leaves nothing over.
        for more in (10, 60, 150):
            whole = np.zeros(mask.shape, bool)
            whole[250 - more:850 + more, 690 - more:810 + more] = True
            self.assertIsNone(left_over.find(photo, whole), more)
            self.assertIsNone(grown(photo, whole, carries_on).left, more)

    def test_a_piece_that_no_color_gives_away_is_found_by_asking_twice(self):
        photo, mask = np.tile(self.photo, (2, 2, 1))[:1100, :1500], np.zeros((1100, 1500), bool)
        clean = photo.copy()
        photo[350:770, 680:820, :3] = BLUE
        mask[340:700, 670:830] = True
        with mock.patch.object(left_over, 'find', lambda *_: None):
            made = grown(photo, mask, carries_on)
            self.assertLess(np.abs(made.out.astype(int) - clean)[350:690, 690:810, :3].mean(), 20)
            self.assertTrue((made.out[~mask] == photo[~mask]).all())
            left, top, right, bottom = made.left
            self.assertTrue(660 < left < 690 and 690 < top < 710 and 810 < right < 840 and 760 < bottom < 790, made.left)
            # Where the mask holds all of it, nothing is told.
            mask[340:790, 670:830] = True
            self.assertIsNone(grown(photo, mask, carries_on).left)

    def test_a_shore_that_ends_at_the_feet_is_no_piece_of_who_stands_there(self):
        sand, dice = np.array((168, 122, 86)), np.random.default_rng(3)
        photo = np.full((640, 900, 3), (222, 206, 180), np.float32)
        photo[440:560, 370:] = sand
        # A dark coat, trousers of the color of the sand, and boots.
        photo[200:290, 400:470], photo[290:420, 400:470], photo[420:480, 400:470] = (40, 50, 70), sand, (30, 26, 24)
        photo = np.dstack([np.clip(photo + dice.normal(0, 2, photo.shape[:2])[..., None], 0, 255), np.full(photo.shape[:2], 255)]).astype(np.uint8)
        mask = np.zeros(photo.shape[:2], bool)
        mask[190:490, 390:480] = True
        made = grown(photo, mask, rows_go_on)
        self.assertIsNone(made.left)
        # The model sees the shore, and carries it on.
        self.assertLess(np.abs(made.out[445:485, 395:475, :3].astype(int) - sand).mean(), 8)

    def test_a_piece_whose_color_lies_on_the_ground_too_but_apart_from_it_is_named(self):
        photo, mask = np.tile(self.photo, (2, 2, 1))[:1100, :1500], np.zeros((1100, 1500), bool)
        ys, xs = np.mgrid[:1100, :1500]
        cloth = np.array(BLUE) + (25 * ((xs // 18 + ys // 18) % 2 * 2 - 1))[..., None]
        for part in (np.s_[300:720, 680:820], np.s_[300:720, 1000:1080]):
            photo[part][..., :3] = cloth[part]
        mask[340:730, 670:830] = True
        with mock.patch.object(left_over, 'find', lambda *_: None):
            left, top, right, bottom = grown(photo, mask, lambda view, hole: carries_on(view, hole, 60)).left
        self.assertTrue(660 < left < 690 and 280 < top < 310 and 810 < right < 840 and 330 < bottom < 350, (left, top, right, bottom))

    def test_a_blot_in_a_very_wide_place_is_found_like_one_in_a_small_place(self):
        photo, mask = self.photo[:640, :640].copy(), np.zeros((640, 640), bool)
        clean = photo.copy()
        photo[90:400, 300:345, :3] = BLUE
        mask[130:525, 120:515] = True
        with mock.patch.object(left_over, 'find', lambda *_: None):
            made = grown(photo, mask, lambda view, hole: carries_on(view, hole, 20))
        # It was less than a hundredth of the place, and passed for none.
        self.assertIsNotNone(made.left)
        left, top, right, bottom = made.left
        self.assertTrue(280 < left <= 300 and 70 < top <= 90 and 345 <= right < 365 and 125 < bottom < 135, made.left)
        self.assertLess(np.abs(made.out.astype(int) - clean)[135:160, 302:343, :3].mean(), 20)

    def test_it_reckons_what_it_needs_and_stays_below(self):
        img = np.tile(self.photo, (3, 3, 1))[:2000, :3000]
        for radii in ((700, 1050), (60, 90), (20, 1400)):
            mask = spot(img.shape, (1000, 1500), radii)
            with mock.patch.object(groundfill, 'asked', answered):
                place = groundfill.place_of(mask)
                tracemalloc.start()
                made = filled(img, mask)
                most = tracemalloc.get_traced_memory()[1]
                tracemalloc.stop()
                self.assertIsNotNone(made)
                self.assertLess(most, groundfill.needs(place), radii)
                with mock.patch.object(groundfill, 'held', lambda: groundfill.MOST_BYTES - groundfill.needs(place) + 1):
                    self.assertIsNone(filled(img, mask))

    def test_looks_clamps_tiny_negative_boxfilter_rounding_without_nan_or_warning(self):
        import warnings
        flat = np.full((128, 128, 4), (200, 195, 190, 255), np.uint8)
        ys, xs = np.array([16, 48]), np.array([16, 48])
        real_sixteen = groundfill._sixteen

        def negative_texture(channel, size, y, x):
            got = real_sixteen(channel, size, y, x)
            return np.full_like(got, -1e-6) if np.allclose(got, 0) else got

        with warnings.catch_warnings(record=True) as caught, mock.patch.object(groundfill, '_sixteen', negative_texture):
            warnings.simplefilter('always')
            out = groundfill._looks(flat, ys, xs, 1, 4, 16)
        self.assertTrue(np.isfinite(out).all())
        self.assertEqual([w for w in caught if issubclass(w.category, RuntimeWarning)], [])

    def test_48_megapixels_with_a_third_to_fill_stay_under_4_gb(self):
        said = subprocess.run([sys.executable, '-B', __file__, 'large'], capture_output=True, text=True, check=True, cwd=Path(__file__).parent).stdout.split()
        self.assertEqual(said[0], 'filled')
        self.assertLess(int(said[1]), 4096, 'MB at the peak')


def large():
    """48 megapixels, 36 % of them to be filled, in a process of its own: whether it was, and the most memory it held."""
    img = np.tile(boards(720, 1100), (8, 8, 1))[:5657, :8485]
    mask = spot(img.shape, (2900, 4200), (1900, 2900))
    with mock.patch.object(groundfill, 'asked', answered):
        made = filled(img, mask)
    print('none' if made is None else 'filled', resource.getrusage(resource.RUSAGE_SELF).ru_maxrss >> 20)


if __name__ == '__main__':
    if sys.argv[1:] == ['large']:
        large()
        sys.exit()
    unittest.main()
