"""What cg.clear believes of a filling, what it says of it and what it leaves alone. The app is played by a stand-in that fills just what it is told to; its own fillings: pyDeskFill.test.ts. Run: desktop/python/test.sh"""
import contextlib
import io
import tracemalloc
import unittest
from unittest import mock

import cv2
import numpy as np

import cg
from cg import check, clearing, groundfill, link, selfcheck
from cg.check import _fill, _pixels
from cg.check._cleared import Place, both
from cg.check._result import at, moved

HIGH, WIDE = 300, 420
YS, XS = np.mgrid[0:HIGH, 0:WIDE].astype(np.float32)
THING = ((np.abs(XS - 200) < 42) & (np.abs(YS - 140) < 50)).astype(np.float32)
SHADOW = np.exp(-(((XS - 222) / 52) ** 2 + ((YS - 194) / 15) ** 2) ** 2)
DISC = (np.hypot((XS - 200) / 1.3, YS - 150) < 52).astype(np.float32)


def grain(by, size=0.0):
    rough = np.random.default_rng(3).normal(0, 1, (HIGH, WIDE)).astype(np.float32)
    rough = cv2.GaussianBlur(rough, (0, 0), size) if size else rough
    return by * rough / rough.std()


def colored(light, tint=(1.0, 0.86, 0.72)):
    return np.dstack([*(np.clip(np.rint(light * one), 0, 255).astype(np.uint8) for one in tint), np.full((HIGH, WIDE), 255, np.uint8)])


WALL = colored(170 + 0.1 * XS - 0.08 * YS + grain(5, 1.2))
BOARDS = colored(np.where(YS % 40 < 2, 90, 150 + 12 * np.sin(YS // 40 * 2.1)) + grain(7, 1.4))
SAND = colored(150 + grain(9, 1.2) + grain(5, 9))
GLAZE = colored(190 + 0.05 * XS + grain(5, 0.8) - 45 * (grain(1, 1.4) > 2.3))
LETTERS = cv2.putText(np.zeros((HIGH, WIDE), np.uint8), 'GOOD', (70, 170), cv2.FONT_HERSHEY_DUPLEX, 3.6, 1, 13).astype(np.float32)
SKY = colored(120 + 110 * np.exp(-((XS - 290) ** 2 + (YS - 210) ** 2) / 2 / 110 ** 2), (1.0, 0.95, 0.85))


def dimmed(ground, shade=SHADOW, much=0.6):
    return np.dstack([np.rint(ground[..., :3] * np.exp(-much * shade)[..., None]).astype(np.uint8), ground[..., 3]])


def standing(ground, place, color=(40, 70, 160)):
    return np.where(place[..., None] > 0.5, np.array([*color, 255], np.uint8), ground)


def in_rows(photo, place):
    """Filled from both sides, each row from its own row."""
    out, goes = photo.copy(), near(place, 2)
    for y in np.flatnonzero(goes.any(axis=1)):
        for c in range(3):
            out[y, goes[y], c] = np.interp(np.flatnonzero(goes[y]), np.flatnonzero(~goes[y]), photo[y, ~goes[y], c])
    return out


def near(place, by):
    return cv2.dilate((place > 0.15).astype(np.uint8), np.ones((2 * by + 1, 2 * by + 1), np.uint8)) > 0


class App:
    """Fills what is marked and 4 pixels around it with `ground`, and leaves the rest of the picture that it gets as it is. `ways`: what it does otherwise, as picture, mask -> (picture, what speaks against it), `even` for the one that goes on around a place on even ground;
    `judge`: what it has against a picture that somebody else filled; `larger`: whether it says that its fill model is here. Asked for that, it has none."""

    def __init__(self, ground, larger='here', **ways):
        self.steps, self.cell, self.views, self.said = [], 1, 0, {}
        self.ground, self.ways, self.asked, self.larger = ground, ways, [], larger

    def call(self, tool, args, given):
        if tool != 'clear':
            return {'ok': True, 'value': {'why': 'It is not here.'} if tool == 'draw' else {'against': self.ways.get('judge')}}, []
        way, (photo, cover) = args['way'], given
        self.asked.append(way)
        mask = np.ascontiguousarray(cover).reshape(len(photo), -1)[:, :photo.shape[1]] / 255
        is_even = way == 'around' and 'even' in self.ways
        way = 'even' if is_even else way
        made = self.ways[way](photo, mask) if way in self.ways else (np.where(near(mask, 4)[..., None], self.ground, photo), None) if way == 'exact' else None
        if made is None:
            return {'ok': True, 'value': {'isFilled': False, 'isEven': False, 'against': None, 'larger': self.larger}}, []
        picture, against = made
        return {'ok': True, 'value': {'isFilled': True, 'isEven': is_even, 'against': against, 'larger': self.larger}}, [np.ascontiguousarray(picture).tobytes()]


def only_light(photo, mask):
    return np.where(near(mask, 4)[..., None], colored(np.full((HIGH, WIDE), 150.0)), photo), {'why': 'the pattern of the ground is missing in it', 'much': 2.5, 'at': None}


class Clears(unittest.TestCase):
    """No test of its own: what those of cg.clear share, here and in test_clearing_*.py, which run beside this file."""

    def cleared(self, photo, mask, ground, shadow=True, **ways):
        app = App(ground, **{'light': only_light, **ways})
        with mock.patch.object(link, 'desk', app), contextlib.redirect_stdout(io.StringIO()):
            return cg.clear(photo, mask, shadow=shadow), app.asked

    def unlike(self, made, truth, where):
        return np.abs(made[..., :3].astype(int) - truth[..., :3])[where].mean()

    def drawn(self, photo, mask, ground, made, left=None, **ways):
        """As `cleared`, on a Mac with the fill model, which has the place go on as `made`; and the photos that it was given."""
        given = []

        def draws(img, place):
            given.append(img)
            return groundfill.Filled(np.where(near(place, 4)[..., None], made, img), left)
        with mock.patch.object(groundfill, 'filled', draws):
            return *self.cleared(photo, mask, ground, **ways), given


class Clearing(Clears):
    def test_no_other_way_is_begun_once_that_took_long(self):
        with mock.patch.object(clearing, 'ENOUGH', 0):
            made, asked = self.cleared(standing(BOARDS, DISC), DISC, BOARDS, shadow=False)
        self.assertEqual((made.ok, asked), (False, ['light']))

    def test_a_patch_of_another_light_or_color_shows_and_true_ground_does_not(self):
        flat = colored(np.full((HIGH, WIDE), 165.0), (1.0, 0.95, 0.85))
        for name, ground, patch in (('sky', SKY, flat), ('boards', BOARDS, dimmed(BOARDS, np.ones((HIGH, WIDE)), 0.12)), ('sand', SAND, colored(SAND[..., 0] * 1.0, (1.0, 0.9, 0.9))), ('wall', WALL, dimmed(WALL, XS / 200 - 1, 0.4))):
            photo = standing(ground, DISC)
            with self.subTest(ground=name):
                self.assertTrue(check.fill(photo, ground, DISC).ok)
                said = check.fill(photo, np.where(near(DISC, 4)[..., None], patch, ground), DISC)
                self.assertIn('step', [one.kind for one in said.faults])
                self.assertRegex(said.why, r'edge of the filled place shows at \(\d+.*(darker|lighter|another color) than')
                made, _ = self.cleared(photo, DISC, ground, exact=lambda photo, mask, by=patch: (np.where(near(mask, 4)[..., None], by, photo), None))
                self.assertFalse(made.ok)
                good, _ = self.cleared(photo, DISC, ground)
                self.assertTrue(good.ok, good.why)

    def test_a_guess_is_a_word_about_a_fine_place_and_no_fault(self):
        guess = {'why': 'what lay behind is only guessed', 'much': 0.5, 'at': None}
        made, asked = self.cleared(standing(GLAZE, LETTERS), LETTERS, GLAZE, shadow=False, exact=lambda photo, mask: (GLAZE, guess))
        self.assertEqual((made.ok, asked), (True, ['light', 'exact']))
        self.assertRegex(made.why, r'goes on out of what lies around the place\. What lay behind is only guessed\.$')
        np.testing.assert_array_equal(made, GLAZE)

    def test_a_smear_shows_and_of_two_fillings_the_one_with_the_grain_of_the_ground_is_given(self):
        lacks = only_light(WALL, DISC)[1]
        for name, ground, place in (('glaze', GLAZE, LETTERS), ('sand', SAND, LETTERS), ('boards', BOARDS, DISC)):
            photo = standing(ground, place)
            for smear in (in_rows(photo, place), np.where(near(place, 2)[..., None], cv2.GaussianBlur(ground, (0, 0), 6), ground)):
                with self.subTest(ground=name):
                    made, _ = self.cleared(photo, place, ground, shadow=False, light=lambda photo, mask, by=smear: (by, lacks), exact=lambda photo, mask, by=ground: (by, None))
                    self.assertTrue(made.ok, made.why)
                    np.testing.assert_array_equal(made, ground)
                    # The other way round the one with the right grain stands, too, though the app says what it lacks.
                    made, _ = self.cleared(photo, place, ground, shadow=False, light=lambda photo, mask, by=ground: (by, lacks), exact=lambda photo, mask, by=smear: (by, None))
                    np.testing.assert_array_equal(made, ground)
                    # A program that fills by itself hears it, and what to do.
                    self.assertRegex(check.fill(photo, smear, place).why, r'The filling is smeared at \(\d+.* Lay a piece of the same ground from beside it there, with a soft edge\.')
        # Plain ground has no grain to miss, and a row on it is as good as anything.
        plain = colored(170 + 0.1 * XS - 0.08 * YS)
        self.assertTrue(check.fill(standing(plain, DISC), in_rows(standing(plain, DISC), DISC), DISC).ok)

    def test_a_line_of_the_thing_that_was_left_shows(self):
        photo, line = standing(SAND, DISC), (np.abs(np.hypot((XS - 200) / 1.3, YS - 150) - 48) < 0.6) & (YS < 130)
        said = check.rest(photo, np.where(line[..., None], photo, SAND), DISC)
        self.assertIn('left over', [one.kind for one in said.faults])
        self.assertRegex(said.why, r'A piece of it still stands at \(\d+')
        self.assertTrue(check.rest(photo, SAND, DISC).ok)
        # White ground that a wide mask took in and that is white again is no piece of it.
        white = np.full((HIGH, WIDE, 4), 255, np.uint8)
        self.assertTrue(check.rest(standing(white, DISC), white, near(DISC, 20).astype(np.float32)).ok)

    def test_lines_that_end_at_the_rim_show_also_where_the_photo_ends(self):
        # The place lies at the left edge of the photo: its lines come in from the right alone.
        place = ((XS < 120) & (YS > 60) & (YS < 240)).astype(np.float32)
        joints, blank = (colored(tone + grain(3, 1.4)) for tone in (np.where(YS % 40 < 3, 50, 160), np.full((HIGH, WIDE), 160)))
        photo = standing(joints, place)
        said = check.fill(photo, np.where(near(place, 4)[..., None], blank, joints), place)
        self.assertIn('ends', [one.kind for one in said.faults])
        self.assertNotIn('ends', [one.kind for one in check.fill(photo, joints, place).faults])

    def test_a_piece_that_lies_there_again_and_again_shows(self):
        own = 150 + grain(20, 3)
        ground, again = colored(own), colored(np.tile(own[100:144, 20:70], (8, 9))[:HIGH, :WIDE])
        photo = standing(ground, DISC)
        self.assertNotIn('again', [one.kind for one in check.fill(photo, ground, DISC).faults])
        self.assertIn('again', [one.kind for one in check.fill(photo, np.where(near(DISC, 4)[..., None], again, ground), DISC).faults])
        made, _ = self.cleared(photo, DISC, ground, exact=lambda photo, mask: (np.where(near(mask, 4)[..., None], again, photo), None))
        self.assertFalse(made.ok)
        # One that catches the eye, as foam on a shore, shows where it lies twice.
        foam, tile = SAND.copy(), 3 * grain(20, 2.5)[100:140, 60:100]
        for x in 155, 200:
            foam[130:170, x:x + 40, :3] = np.clip(SAND[130:170, x:x + 40, :3] + tile[..., None], 0, 255)
        self.assertIn('again', [one.kind for one in check.fill(standing(SAND, DISC), foam, DISC).faults])

    def test_a_thin_line_along_the_rim_shows_and_a_joint_of_the_ground_does_not(self):
        far, turn = np.hypot((XS - 200) / 1.3, YS - 150) - 54, np.arctan2(YS - 150, XS - 200)
        for name, ground in (('wall', WALL), ('sand', SAND)):
            with self.subTest(ground=name):
                photo = standing(ground, DISC)
                left = np.where(((np.abs(far) < 1.2) & (np.abs(turn - 1.4) < 1.3))[..., None], dimmed(ground, np.ones((HIGH, WIDE)), 0.5), ground)
                self.assertIn('line', [one.kind for one in check.fill(photo, left, DISC).faults])
        # Of these boards one joint runs along the upper rim for a while.
        joints = colored(np.where(np.abs(YS - 96) < 1.5, 60, 150) + grain(4, 1.3))
        self.assertNotIn('line', [one.kind for one in check.fill(standing(joints, DISC), joints, DISC).faults])

    def test_a_large_photo_is_looked_at_in_strips_with_the_same_answer_and_little_memory(self):
        def looked(by, rows=_pixels.ROWS):
            photo, mask = (cv2.resize(one, None, fx=by, fy=by, interpolation=cv2.INTER_LINEAR) for one in (BOARDS, THING))
            smear = np.where(mask[..., None] > 0.15, cv2.blur(photo, (41, 41)), photo)
            with mock.patch.object(_pixels, 'ROWS', rows):
                tracemalloc.start()
                rest = check.rest(photo, smear, mask)
                most = tracemalloc.get_traced_memory()[1] / mask.size
                tracemalloc.stop()
                return most, (rest, check.fill(photo, smear, mask))
        # Bytes for each pixel. All at once it was 19 here and 34 where the place is larger: 1.6 GB at 48 megapixels, and the desk ends a program that holds 6.
        self.assertLess(looked(8)[0], 10)
        _, whole = looked(3, 1 << 30)
        self.assertEqual(looked(3, 100)[1], whole)
        self.assertEqual([one.ok for one in whole], [False, False])

    def test_the_photo_is_looked_at_once_and_each_filling_hears_what_it_hears_alone(self):
        # Larger than the copy on which the app's check looks, with the place near a corner.
        ground, mask = (cv2.resize(one, None, fx=3.5, fy=3.5, interpolation=cv2.INTER_LINEAR) for one in (BOARDS, np.roll(DISC, (90, 120), axis=(0, 1))))
        photo = np.where(mask[..., None] > 0.5, np.array([40, 70, 160, 255], np.uint8), ground)
        made = [np.where(cv2.dilate(mask, np.ones((9, 9), np.uint8))[..., None] > 0.15, one, photo) for one in (cv2.blur(ground, (41, 41)), ground)]
        with mock.patch.object(_fill, 'scaled', wraps=_fill.scaled) as scaled:
            place = Place(photo, mask)
            said = [both(place, one) for one in made]
        self.assertEqual(scaled.call_count, 1 + len(made))
        self.assertEqual(said, [{'rest': check.rest(photo, one, mask), 'fill': check.fill(photo, one, mask)} for one in made])
        self.assertEqual([one['fill'].ok for one in said], [False, True])

    def test_a_small_place_in_a_large_photo_is_cleared_in_its_surroundings(self):
        large = np.tile(SAND, (9, 8, 1))
        mask = np.zeros(large.shape[:2], np.float32)
        mask[2200:2200 + HIGH, 2100:2100 + WIDE] = DISC
        photo, given = np.where(mask[..., None] > 0.5, np.array([40, 70, 160, 255], np.uint8), large), []
        # 700 pixels to the left of the disc and above it; below it the photo ends before that.
        x0, y0, x1, _ = _pixels.box_of(mask)
        left, top = x0 - 700, y0 - 700
        part = np.s_[top:, left:x1 + 700]

        def fills(against=None):
            def exact(one, cover):
                given.append(one.shape[:2])
                return np.where(near(cover, 4)[..., None], large[part], one), against
            return {'exact': exact, 'light': lambda one, cover: (cv2.blur(one, (41, 41)), only_light(WALL, DISC)[1])}
        made, _ = self.cleared(photo, mask, None, shadow=False, **fills())
        self.assertEqual((made.ok, given), (True, [(len(photo) - top, x1 + 700 - left)]), made.why)
        np.testing.assert_array_equal(made, large)
        np.testing.assert_array_equal(made.changed, (photo != large).any(axis=-1))
        # What is said of it names the place in the photo, to the person and in the record.
        with mock.patch.object(selfcheck, 'tell') as tell:
            made, _ = self.cleared(photo, mask, None, shadow=False, **fills({'why': 'a line of the ground breaks off in it', 'much': 1, 'at': [710, 720, 800, 730]}))
        self.assertIn(f'breaks off in it{at((left + 710, top + 720, left + 800, top + 730))}', made.why)
        self.assertEqual(tell.call_args.args[1][0].box, (left + 710, top + 720, left + 800, top + 730))
        # A word about it that is no fault stands in the sentence on how it was filled.
        made, _ = self.cleared(photo, mask, None, shadow=False, **fills({'why': 'it is only guessed', 'much': 0.5, 'at': [710, 720, 800, 730]}))
        self.assertEqual((made.ok, f'guessed{at((left + 710, top + 720, left + 800, top + 730))}' in made.why), (True, True), made.why)
        # A large place has to do with all of the photo, and a small one of a small photo, too.
        given.clear()
        for size in ((2400, 2600), (900, 800)):
            whole, cover = large[:size[0], :size[1]], np.zeros(size, np.float32)
            cover[size[0] // 3:size[0] * 2 // 3, size[1] // 3:size[1] * 2 // 3] = 1
            self.cleared(whole, cover, None, shadow=False, exact=lambda one, cover: (given.append(one.shape[:2]), (one, None))[1], light=lambda one, cover: (one, only_light(WALL, DISC)[1]))
        self.assertEqual(given, [(2400, 2600), (900, 800)])

    def test_every_place_in_a_sentence_moves_along(self):
        one, other = (3, 4, 50, 60), (0, 0, 7, 8)
        self.assertEqual(moved(f'It stands{at(one)}, and{at(other)} (5, 6): look.', 100, 2000), f'It stands{at((103, 2004, 150, 2060))}, and{at((100, 2000, 107, 2008))} (5, 6): look.')

    def test_it_says_which_filling_it_is_and_takes_none_in_silence(self):
        broken = {'why': 'a line of the ground breaks off in it', 'much': 1, 'at': [150, 118, 250, 122]}
        both, _ = self.cleared(standing(BOARDS, DISC), DISC, BOARDS, shadow=False, exact=lambda photo, mask: (np.where(near(mask, 4)[..., None], BOARDS, photo), broken))
        self.assertFalse(both.ok)
        self.assertRegex(both.why, r'goes on out of what lies around.*a line of the ground breaks off in it at \(150, 118, 250, 122\).*Where \.ok is False the place shows')
        # On a wall that has no pattern the light is enough, and that is said, too.
        plain, asked = self.cleared(standing(SKY, DISC), DISC, SKY, shadow=False, light=lambda photo, mask: (np.where(near(mask, 4)[..., None], SKY, photo), None))
        self.assertEqual((plain.ok, asked, plain.why), (True, ['light'], 'Only the light of the ground was laid there.'))


if __name__ == '__main__':
    unittest.main()
