"""When cg.clear asks the fill model, what the model is given, and which filling stands. The model is played. Run: desktop/python/test.sh"""
import unittest
from unittest import mock

import numpy as np

from cg import check, clearing, groundfill, left_over
from cg.check import _cleared
from test_clearing import Clears, BOARDS, DISC, HIGH, SKY, THING, WIDE, XS, YS, colored, dimmed, grain, near, standing


class Model(Clears):
    def test_the_fill_model_is_asked_after_the_first_way_that_shows_and_the_other_ways_where_it_shows_too(self):
        whole = np.ones((HIGH, WIDE))
        photo, patch, worse = standing(BOARDS, DISC), dimmed(BOARDS, whole, 0.12), colored(np.full((HIGH, WIDE), 70.0))
        first = {'around': lambda photo, mask: (np.where(near(mask, 4)[..., None], patch, photo), None)}
        good, asked, given = self.drawn(photo, DISC, BOARDS, BOARDS, **first)
        self.assertEqual((good.ok, asked, len(given), good.why), (True, ['around'], 1, clearing.DREW))
        np.testing.assert_array_equal(good, BOARDS)
        # Where both show the other ways are tried, too, and the best one stands, and says so.
        every = ['around', 'exact']
        for made, is_drawn in ((worse, False), (dimmed(BOARDS, whole, 0.07), True)):
            both, asked, _ = self.drawn(photo, DISC, BOARDS, made, exact=first['around'], **first)
            self.assertEqual((both.ok, asked, clearing.DREW in both.why), (False, every, is_drawn), both.why)
            self.assertRegex(both.why, r'edge of the filled place shows at \(\d+')
        rest, asked, _ = self.drawn(photo, DISC, BOARDS, worse, **first)
        self.assertEqual((rest.ok, asked, rest.why), (True, every, clearing.AROUND))
        # Less than half a fault between two that show says nothing, and the model's stands.
        for much, late, is_drawn in ((1.4, 2, True), (1.6, 2, False), (1.9, 1, True), (2.1, 1, False)):
            ways = {way: lambda photo, mask, much=of: (BOARDS, {'why': 'it shows', 'much': much, 'at': None}) for way, of in (('around', 1 if late == 2 else 3), ('exact', late))}
            both, _, _ = self.drawn(photo, DISC, BOARDS, BOARDS, judge={'why': 'it shows', 'much': much, 'at': None}, **ways)
            self.assertEqual((both.ok, clearing.DREW in both.why), (False, is_drawn), both.why)
        # That nothing is told of a later way is no reason to take it: the model's is the nearer one, and the looks do not see all.
        for much, is_drawn in ((1, True), (1.1, False)):
            one, _, _ = self.drawn(photo, DISC, BOARDS, BOARDS, judge={'why': 'it shows', 'much': much, 'at': None}, **first)
            self.assertEqual((one.ok, clearing.DREW in one.why), (not is_drawn, is_drawn), one.why)
        # The app's own judge is heard, too: a fault, and a word that is none.
        for why, much, said in (('the pattern of the ground is missing in it', 1, f' {clearing.SHOWS}'), ('what lay behind is only guessed', 0.5, '')):
            shows = lambda photo, mask: (np.where(near(mask, 4)[..., None], worse, photo), None)
            judged, _, _ = self.drawn(photo, DISC, BOARDS, BOARDS, judge={'why': why, 'much': much, 'at': None}, around=shows, exact=shows)
            self.assertEqual((judged.ok, judged.why), (not said, f'{clearing.DREW} {why[0].upper()}{why[1:]}.{said}'))
        # Without that model the other ways follow, and where the first is fine it is not asked.
        rest, asked = self.cleared(photo, DISC, BOARDS, **first)
        self.assertEqual((rest.ok, asked), (True, ['around', 'exact']))
        fine, asked, given = self.drawn(photo, DISC, BOARDS, worse, around=lambda photo, mask: (BOARDS, None))
        self.assertEqual((fine.ok, asked, given), (True, ['around'], []))

    def test_where_there_is_no_model_the_photo_is_not_searched_for_what_that_must_not_see(self):
        shows = lambda photo, mask: (np.where(near(mask, 4)[..., None], dimmed(BOARDS, np.ones((HIGH, WIDE)), 0.12), photo), None)
        for larger, times, is_told in (('lacking', 0, True), ('stuck', 1, True), ('here', 1, False), ('none', 0, False)):
            with mock.patch.object(groundfill, 'filled', return_value=None) as filled:
                made, asked = self.cleared(standing(BOARDS, DISC), DISC, BOARDS, larger=larger, around=shows)
            self.assertEqual((made.ok, asked, filled.call_count), (True, ['around', 'exact'], times), larger)
            # Inside the Mac app there is none, and a command that could not help there is not named.
            self.assertEqual('npm run desk:models' in made.why, is_told, larger)

    def test_on_plain_ground_no_model_is_asked_and_under_a_line_on_any_other_it_is(self):
        # There a model draws the shadow beside the thing on into its place.
        plain = colored(200 + grain(1, 1.2))
        shows = lambda photo, mask: (np.where(near(mask, 4)[..., None], dimmed(plain, np.ones((HIGH, WIDE)), 0.12), photo), None)
        for way in ('even', 'around', 'light'):
            made, asked, given = self.drawn(standing(plain, DISC), DISC, plain, plain, shadow=way != 'light', exact=shows, **{'light': shows, way: shows})
            self.assertEqual((made.ok, ('around' if way == 'even' else way) in asked, given), (False, True, []))
        # Where a pole stood the kit lays the light of any ground, and here joints end at it.
        pole = (np.abs(XS - 200) < 7).astype(np.float32)
        joints, blank = (colored(tone + grain(3, 1.4)) for tone in (np.where(YS % 40 < 3, 50, 160), np.full((HIGH, WIDE), 160)))
        for shadow in (True, False):
            light = {way: lambda photo, mask: (np.where(near(mask, 4)[..., None], blank, photo), None) for way in ('even', 'light')}
            made, asked, given = self.drawn(standing(joints, pole), pole, joints, joints, shadow=shadow, **light)
            self.assertEqual((made.ok, asked, len(given)), (True, ['around' if shadow else 'light'], 1), made.why)

    def test_a_sky_over_trees_is_no_plain_ground_though_most_of_it_is_calm(self):
        tops = np.max([height - 5 * np.abs(XS[0] - x) for x, height in zip(range(0, WIDE, 9), np.random.default_rng(1).uniform(20, 75, WIDE))], axis=0)
        ground = np.where((YS > 220 - tops)[..., None], colored(70 + grain(16, 2.5)), SKY)
        tall = ((np.abs(XS - 200) < 30) & (YS > 20) & (YS < 180)).astype(np.float32)
        ghost = lambda photo, mask: (np.where(near(mask, 4)[..., None], dimmed(ground, np.ones((HIGH, WIDE)), 0.12), photo), None)
        made, _, given = self.drawn(standing(ground, tall), tall, ground, ground, around=ghost, exact=ghost)
        self.assertEqual((made.ok, len(given)), (True, 1), made.why)
        np.testing.assert_array_equal(made, ground)
        # A sky alone is plain, and there the model is not asked.
        made, _, given = self.drawn(standing(SKY, tall), tall, SKY, SKY, around=ghost, exact=ghost)
        self.assertEqual(given, [])

    def test_a_joint_of_a_clean_wall_that_breaks_off_is_told_and_the_model_carries_it_on(self):
        clean = 190 + 0.05 * XS + grain(1, 1.2)
        blank = colored(clean)
        for name, joint in (('joints', (np.abs(XS - 200) < 2) | (np.abs(YS - 150) < 2)), ('corner', XS > 200), ('joint', np.abs(XS - 200) < 2)):
            with self.subTest(wall=name):
                wall = colored(np.where(joint, 0.7 * clean, clean))
                photo, wiped = standing(wall, DISC), [np.where(near(DISC, by)[..., None], blank, wall) for by in (0, 4)]
                self.assertEqual([any(one.kind == 'edge' for one in check.fill(photo, out, DISC).faults) for out in (*wiped, wall)], [True, True, False])
        # The kit's own way wipes the joint away beside the place, too. That is no light of a shadow.
        even = lambda photo, mask: (np.where(near(mask, 13)[..., None], blank, photo), None)
        made, _ = self.cleared(photo, DISC, blank, even=even)
        self.assertRegex(made.why, r'^A long edge of the ground breaks off in the filled place at \(\d+')
        self.assertEqual((made.ok, made.changed[~near(DISC, 4)].any()), (False, False))
        made, asked, _ = self.drawn(photo, DISC, blank, wall, even=even)
        self.assertEqual((made.ok, asked, made.why), (True, ['around'], clearing.DREW))
        np.testing.assert_array_equal(made, wall)

    def test_the_model_gets_the_ground_in_the_light_that_it_got_back(self):
        soft = np.exp(-np.hypot((XS - 200) / 95, (YS - 150) / 75) ** 2)
        plain = colored(170 + 0.1 * XS - 0.08 * YS + grain(1, 1.2))
        photo, patch = standing(dimmed(plain, soft, 0.35), DISC), np.where(near(DISC, 4)[..., None], dimmed(plain, np.ones((HIGH, WIDE)), 0.2), plain)
        # On this ground a soft shadow is seen best, and no model would be asked.
        with mock.patch.object(clearing, 'is_plain', lambda img, mask: False):
            made, asked, (given,) = self.drawn(photo, DISC, plain, plain, around=lambda photo, mask: (patch, None))
        self.assertEqual((made.ok, asked, made.why), (True, ['around'], f'{clearing.DREW} {clearing.WITH_SHADOW}'))
        np.testing.assert_allclose(given[~near(DISC, 4)].astype(int), plain[~near(DISC, 4)], atol=1)
        np.testing.assert_array_equal(given[near(DISC, 4)], photo[near(DISC, 4)])

    def test_what_a_careless_mask_left_standing_is_told_however_good_the_filling_is(self):
        photo, mask = standing(BOARDS, THING), THING * (YS < 165)
        foot = (THING > 0.5) & ~near(mask, 4)
        bare = np.where(foot[..., None], photo, BOARDS)
        said = [one for one in check.rest(photo, bare, mask).faults if one.kind == 'left out']
        self.assertEqual(len(said), 1)
        ys, xs = np.nonzero(foot)
        np.testing.assert_allclose(said[0].box, (xs.min(), ys.min(), xs.max() + 1, ys.max() + 1), atol=3)
        # It is told only while it stands there: not where it went since, and not where it was to stay.
        for after, stays in ((BOARDS, None), (bare, foot.astype(np.float32))):
            self.assertNotIn('left out', [one.kind for one in check.rest(photo, after, mask, stays).faults])
        made, _, _ = self.drawn(photo, mask, BOARDS, BOARDS)
        self.assertFalse(made.ok)
        # Its color gives it away, so the mask that has it is handed back.
        self.assertIn('the mask .wider, which has them.', made.why)
        self.assertGreater(near(made.wider, 4)[foot].mean(), 0.98)
        # No color gives it away here, but the model was asked twice: it stands there whichever filling is taken.
        with mock.patch.object(_cleared, '_left_in', lambda img, place: None), mock.patch.object(left_over, 'strokes', lambda img, mask, rim: None):
            self.assertNotIn('left out', [one.kind for one in check.rest(photo, bare, mask).faults])
            for first in (BOARDS, dimmed(BOARDS, np.ones((HIGH, WIDE)), 0.3)):
                twice, _, given = self.drawn(photo, mask, BOARDS, BOARDS, (158, 170, 242, 190), around=lambda photo, mask: (np.where(near(mask, 4)[..., None], first, photo), {'why': 'what lay behind is only guessed', 'much': 0.5, 'at': None}))
                self.assertEqual((len(given), twice.ok), (1, False))
                self.assertIn(f'{left_over.STANDS} at (158, 170, 242, 190)', twice.why)


if __name__ == '__main__':
    unittest.main()
