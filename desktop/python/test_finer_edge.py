"""The rules around the two networks of the fine edge, with networks that are made up: what they may change, and what they may not. Run: desktop/python/test.sh"""
import unittest
from unittest import mock

import cv2
import numpy as np

import finer_edge

HIGH, WIDE = 600, 800
RED, GREEN, WHITE = (200, 40, 30), (40, 160, 60), (245, 245, 243)
GRAIN = np.random.default_rng(3).normal(0, 3, (HIGH, WIDE, 3))


def drawn(*shapes):
    """Each a call of cv2 on a picture four times as large, 0 to 1."""
    big = np.zeros((HIGH * 4, WIDE * 4), np.uint8)
    for shape in shapes:
        shape(big)
    return cv2.resize(big, (WIDE, HIGH), interpolation=cv2.INTER_AREA).astype(np.float32) / 255


def ball(x, y, radius, value=255):
    return lambda big: cv2.circle(big, (x * 4, y * 4), radius * 4, value, -1)


def bar(x0, y0, x1, y1, wide, value=255):
    return lambda big: cv2.line(big, (x0 * 4, y0 * 4), (x1 * 4, y1 * 4), value, wide * 4)


def loop(wide, value=255):
    return lambda big: cv2.ellipse(big, (1900, 1200), (1000, 700), 0, -160, 160, value, wide * 4)


def photo_of(cover, thing=RED, ground=GREEN):
    """The thing on its ground, with a little grain."""
    a = cover[..., None]
    return np.clip(np.array(thing) * a + np.array(ground) * (1 - a) + GRAIN, 0, 255).round().astype(np.uint8)


def stripes(wide, each, place):
    return ((np.arange(WIDE) % each) < wide) * place


def whole(cover):
    return np.rint(cover * 255).astype(np.uint8)


def with_spot(photo, spot, color):
    return np.rint(photo * (1 - spot[..., None]) + np.array(color) * spot[..., None]).astype(np.uint8)


def off(made, true):
    return float(np.abs(made / 255 - true).sum())


def blurred(cover, by):
    return cv2.GaussianBlur(cover, (0, 0), by)


class Seeing:
    """Networks that see what they are told. The crop is found again in the whole by the size that `finer` makes of the mask."""

    def __init__(self, mask, outline, strands=None):
        x, y, wide, high = cv2.boundingRect((mask >= 128).astype(np.uint8))
        room = max(32, round(finer_edge.ROOM * max(wide, high)))
        self.spot = np.s_[max(0, y - room):y + high + room, max(0, x - room):x + wide + room]
        self.seen, self.fine = outline[self.spot], (outline if strands is None else strands)[self.spot]

    def outline(self, picture):
        assert picture.shape == (3, 1024, 1024)
        return cv2.resize(self.seen, (1024, 1024), interpolation=cv2.INTER_LINEAR)

    def strands(self, picture):
        # The crop is smaller than a square of the network, so there is one square, filled up with its mirror.
        high, wide = self.fine.shape
        return cv2.copyMakeBorder(self.fine, 0, 1024 - high, 0, 1024 - wide, cv2.BORDER_REFLECT_101)


def looked(photo, mask, outline, strands=None, own=False, is_settled=False):
    seeing = Seeing(mask, outline, strands)
    return finer_edge.finer(photo, mask, seeing.outline, seeing.strands, own, is_settled)


def asked(*given, **named):
    """The mask that comes back, and the band."""
    made = looked(*given, **named)
    return None if made is None else made[:2]


def furry():
    """A ball with hair all around it."""
    dice = np.random.default_rng(7)
    return drawn(ball(400, 300, 150), *[bar(int(400 + 148 * np.cos(turn)), int(300 + 148 * np.sin(turn)), int(400 + far * np.cos(turn + 0.1)), int(300 + far * np.sin(turn + 0.1)), 1) for turn, far in zip(dice.uniform(0, 6.28, 240), dice.uniform(155, 172, 240))])


class FinerEdge(unittest.TestCase):
    def test_outside_of_the_band_every_pixel_stays_whatever_the_networks_say(self):
        thing, dice = drawn(ball(400, 300, 150)), np.random.default_rng(5)
        mask, photo = whole(thing), photo_of(thing)
        mask[20:40, 20:40] = 30
        inside = mask >= 128
        far_out = cv2.distanceTransform((~inside).astype(np.uint8), cv2.DIST_L2, 5) > 0.08 * WIDE + 3
        deep = cv2.distanceTransform(inside.astype(np.uint8), cv2.DIST_L2, 5) > 0.018 * WIDE + 3
        clouds = 0.5 + 0.5 * cv2.resize(dice.random((6, 8)).astype(np.float32), (WIDE, HIGH), interpolation=cv2.INTER_CUBIC)
        for name, outline in {'all': np.ones_like(thing), 'clouds': clouds, 'elsewhere': np.roll(thing, 60, 1), 'blurred': blurred(thing, 30), 'half': np.where(np.arange(WIDE) < 410, thing, 0)}.items():
            with self.subTest(outline=name):
                made, band = asked(photo, mask, np.clip(outline, 0, 1).astype(np.float32), dice.random(mask.shape).astype(np.float32))
                np.testing.assert_array_equal(made[~band], mask[~band])
                np.testing.assert_array_equal(made[far_out | deep], mask[far_out | deep])
                self.assertLess(band.mean(), 0.35)
        # A hair that the second network sees so faintly that it does not count as found.
        hair = drawn(bar(400, 300, 580, 300, 3))
        made, band = asked(photo, mask, np.maximum(thing, 0.6 * hair), np.maximum(thing, 0.1 * hair))
        self.assertFalse(band[300, 565])
        np.testing.assert_array_equal(made[~band], mask[~band])

    def test_hairs_that_the_mask_lacks_are_found_and_the_edge_comes_nearer_to_the_truth(self):
        true, mask = furry(), whole(blurred(drawn(ball(400, 300, 153)), 3))
        made, _ = asked(photo_of(true), mask, blurred(true, 1.5), true)
        self.assertLess(off(made, true), 0.35 * off(mask, true))

    def test_a_mask_that_a_program_drew_stays_as_it_was_meant_and_a_rough_line_gets_its_edge(self):
        true, down = drawn(ball(400, 300, 150)), np.arange(HIGH)[:, None]
        for name, meant, most in (
                ('a card with its ground', drawn(lambda big: cv2.rectangle(big, (996, 596), (2204, 1804), 255, -1)), 0), ('half of it', true * (down < 300), 0), ('a window in it', drawn(ball(400, 340, 105)), 0),
                ('a rim around it', drawn(ball(400, 300, 156)), 0), ('a feather', blurred(true, 6), 0), ('a fade', true * np.clip((450 - down) / 30, 0, 1), 60)):
            with self.subTest(name):
                mask = whole(meant)
                made = asked(photo_of(true), mask, true, own=True)
                self.assertLessEqual(off(mask if made is None else made[0], mask / 255), most)
        for name, true, beyond in (('hair', furry(), 2), ('a plain edge', true, 1)):
            with self.subTest(name):
                mask = whole(drawn(ball(400, 300, 150 + beyond)))
                self.assertLess(off(asked(photo_of(true), mask, blurred(true, 0.8), true, own=True)[0], true), 0.35 * off(mask, true))

    def test_a_fringe_that_came_with_the_mask_of_a_program_is_not_drawn_anew(self):
        big, hairs = drawn(ball(400, 300, 230)), drawn(*[bar(int(400 + 148 * np.cos(turn)), int(300 + 148 * np.sin(turn)), int(400 + 172 * np.cos(turn)), int(300 + 172 * np.sin(turn)), 1) for turn in np.arange(0, 6.28, 0.12)])
        for name, true, meant in (('a soft edge', big, blurred(big, 1.5)), ('a few hairs, where the photo has many', furry(), np.maximum(drawn(ball(400, 300, 150)), 0.5 * hairs))):
            with self.subTest(name):
                mask = whole(meant)
                self.assertLess(off(asked(photo_of(true), mask, true, own=True)[0], mask / 255), 40)
                # Of a mask that the app found, the networks' edge is taken.
                self.assertGreater(off(asked(photo_of(true), mask, true)[0], mask / 255), 250)

    def test_the_photo_has_to_speak_more_plainly_against_the_mask_of_a_program(self):
        true, noise = drawn(ball(400, 300, 230)), np.random.default_rng(11).normal(0, 1, (HIGH, WIDE, 3))
        beside, soft = whole(drawn(ball(400, 300, 231))), whole(blurred(true, 0.9))
        for name, mask, much, own, changes in (('beside', beside, 8, True, True), ('beside', beside, 20, True, False), ('beside', beside, 20, False, True), ('soft', soft, 20, True, False), ('soft', soft, 20, False, True)):
            with self.subTest(name, noise=much, own=own):
                made, _ = asked(np.clip(photo_of(true) + much * noise, 0, 255).astype(np.uint8), mask, true, own=own)
                self.assertLess(off(made, true if changes else mask / 255), 0.1 * off(mask, true))

    def test_nothing_thick_goes_out_of_the_mask_of_a_program_for_its_colors(self):
        true, white = drawn(ball(400, 300, 150)), drawn(ball(400, 300, 30))
        for name, seen, meant, photo, at in (('a corner', true, drawn(ball(400, 300, 150), bar(400, 300, 562, 300, 40)), photo_of(true), np.s_[295:306, 553:560]),
                                             ('a white field', true * (1 - white), true, with_spot(photo_of(true, (30, 30, 34), WHITE), white, WHITE), np.s_[290:311, 390:411])):
            with self.subTest(name):
                self.assertGreater(asked(photo, whole(meant), seen, own=True)[0][at].min(), 250)
                self.assertLess(asked(photo, whole(meant), seen)[0][at].max(), 30)

    def test_a_part_that_the_networks_miss_stays(self):
        # An arm, and a thread of a fringe: on a ground unlike them, white on white and dark on dark. And a button that lies apart.
        body = ball(330, 300, 130)
        for wide, thing, ground in ((18, RED, GREEN), (7, RED, GREEN), (7, WHITE, WHITE), (18, (60, 52, 48), (52, 46, 44))):
            with self.subTest(wide=wide, thing=thing):
                true = drawn(body, bar(440, 300, 640, 300, wide), ball(330, 480, 9))
                made, _ = asked(photo_of(true, thing, ground), whole(true), drawn(body))
                self.assertGreater(min(made[300, 480:630].min(), made[478:483, 328:333].min()), 250)

    def test_a_small_part_that_the_networks_see_in_bits_stays_and_a_rim_of_ground_goes(self):
        # A dark paw in flying sand: less than half of it would be left, with holes and grains in it.
        body, paw, dice = ball(400, 260, 130), bar(400, 380, 400, 412, 26), np.random.default_rng(9)
        true, photo = drawn(body, paw), photo_of(drawn(body, paw))
        photo[(true - drawn(body)) > 0.5] = (70, 50, 40)
        seen = np.maximum(drawn(body), 0.42 * true)
        grains = np.clip(seen + np.where((seen > 0.1) & (seen < 0.9), dice.normal(0, 0.35, seen.shape), 0), 0, 1).astype(np.float32)
        made, _ = asked(photo, whole(true), seen, grains)
        self.assertGreater(made[395:412, 392:408].min(), 250)
        # The mask of the same thing with seven pixels of its ground all around it.
        made, _ = asked(photo_of(drawn(body)), whole(drawn(ball(400, 260, 137))), drawn(body))
        self.assertLess(off(made, drawn(body)), 400)

    def test_a_thin_whole_thing_that_the_networks_fade_or_break_stays_whole(self):
        # A wire in a loop and a string, close to the colors of their ground.
        body, dashes = ball(230, 300, 110), (np.add.outer(np.arange(HIGH), np.arange(WIDE)) // 17 % 2).astype(np.float32)
        along = (drawn(loop(1)) > 0.3) & (drawn(body) < 0.01)
        for wide, thing, ground, seen in ((5, (250, 250, 249), (232, 230, 226), 'faded'), (3, (226, 224, 219), (202, 200, 202), 'in dashes')):
            with self.subTest(wide=wide, seen=seen):
                true = drawn(body, loop(wide))
                made, _ = asked(photo_of(true, thing, ground), whole(true), drawn(body, loop(wide, 128)) if seen == 'faded' else np.maximum(drawn(body), true * dashes))
                self.assertGreater(made[along].min(), 204)

    def test_an_edge_that_fits_the_photo_stays_wherever_the_networks_see_it(self):
        shapes = lambda more: drawn(ball(400, 300, 150 + more), bar(300, 500, 520, 500, 60 + 2 * more))
        true = shapes(0)
        for name, seen in (('blurred', blurred(true, 4)), ('farther in', shapes(-3)), ('aside', np.roll(true, 2, 1))):
            with self.subTest(seen=name):
                self.assertLess(off(asked(photo_of(true), whole(true), seen)[0], true), 40)

    def test_a_piece_of_the_mask_goes_or_stays_as_a_whole(self):
        body, wedge = ball(300, 300, 130), bar(300, 300, 470, 300, 90)
        both, true = drawn(body, wedge), drawn(body)
        for name, color, goes in (('a part of the thing', RED, False), ('a piece of the ground', GREEN, True), ('neither', (120, 110, 60), False)):
            with self.subTest(name):
                made, _ = asked(with_spot(photo_of(true), both - true, color), whole(both), true)
                there = made[275:325, 440:500]
                self.assertTrue(there.max() < 5 if goes else there.min() > 250, (there.min(), there.max()))
        # Where the edge moves in all along, a crumb goes with it, and a part stays.
        for wide, goes in ((3, True), (10, False)):
            with self.subTest(wide=wide):
                true, bump = drawn(ball(400, 300, 150)), ball(552, 300, wide)
                made, _ = asked(with_spot(photo_of(true), np.clip(drawn(bump) - true, 0, 1), (190, 45, 32)), whole(drawn(ball(400, 300, 153), bump)), true)
                self.assertLess(made[148, 390:410].max(), 5)
                self.assertTrue(made[300, 553] < 80 if goes else made[300, 553:560].min() > 200, made[300, 550:564])

    def test_the_choice_goes_by_what_the_photo_shows_at_each_place(self):
        body, within = drawn(ball(400, 300, 190)), lambda far: drawn(ball(400, 300, 190 - far))
        black, pale, steel, shade = (30, 28, 30), (226, 225, 222), (60, 60, 66), (120, 22, 16)
        zebra, dots = stripes(3, 9, body), drawn(*[ball(int(400 + 181 * np.cos(turn)), int(300 + 181 * np.sin(turn)), 4) for turn in np.arange(0, 6.2, 0.2)])
        post = drawn(ball(230, 300, 110))
        on, off_wire = np.maximum(post, drawn(loop(5))), np.maximum(post, drawn(loop(9)))
        along = (drawn(loop(1)) > 0.3) & (post < 0.01)

        def light_side(wide):
            """A wire whose outer half has the color of the ground. -> with it, and the dark half alone."""
            return [np.maximum(post, drawn(lambda big: cv2.ellipse(big, (1900, 1200), (1000 - less, 700 - less), 0, -160, 160, 255, 4 * wide - 2 * less))) for less in (0, wide)]
        outer = [(drawn(lambda big: cv2.ellipse(big, (1900, 1200), (1000 + wide, 700 + wide), 0, -160, 160, 255, 4)) > 0.3) & (post < 0.01) for wide in (6, 12)]
        apart, gaps, deep = drawn(ball(400, 300, 190), ball(616, 300, 25)), stripes(3, 9, body - within(18)), stripes(3, 9, within(40) - within(66))
        fine = np.clip(within(20) + (body - within(20)) * 0.7 * blurred(stripes(2, 4, np.ones_like(body)), 0.7), 0, 1)
        wedge, crack = np.maximum(blurred(np.maximum(body, drawn(bar(400, 300, 620, 300, 90))), 4), body), drawn(bar(520, 200, 560, 380, 3))
        comb, block, hole = drawn(bar(200, 150, 600, 150, 120), *[bar(x, 200, x, 420, 3) for x in range(150, 650, 8)]), drawn(bar(200, 150, 600, 150, 120), bar(150, 310, 650, 310, 220)), drawn(ball(400, 330, 7))
        weave = np.sin(np.arange(WIDE) * 1.6) * np.sin(np.arange(HIGH) * 1.3)[:, None]
        cloth, frayed = np.clip(photo_of(body, (190, 170, 140), (240, 170, 150)) + 60 * (weave * body)[..., None], 0, 255).astype(np.uint8), (within(1) - within(5)) * (np.arange(WIDE) > 480)
        half = np.clip(within(40) + (body - within(40)) * (0.5 + 0.45 * np.sin(np.add.outer(0.5 * np.arange(HIGH), np.arange(WIDE)) * np.pi / 2)), 0, 1)
        rows, full, empty = np.s_[100:500], (204, 256), (-1, 26)
        for name, photo, mask, made, there, (least, most) in (
                ('stripes of its own', with_spot(photo_of(body, WHITE), zebra, black), drawn(ball(400, 300, 193)), body - stripes(3, 9, body - within(30)), (zebra > 0.9) & (within(8) > 0.9) & (within(30) < 0.1), full),
                ('dots of its own', with_spot(photo_of(body), dots, (30, 30, 90)), body, body * (1 - 0.9 * dots), dots > 0.9, full),
                ('a wire that the networks see half', photo_of(on, steel, pale), off_wire, np.maximum(post, 0.5 * on), along, full),
                ('the light side of a thin wire', photo_of(light_side(6)[1], steel, pale), *light_side(6), outer[0], full),
                ('the light side of a thick wire', photo_of(light_side(12)[1], steel, pale), *light_side(12), outer[1], full),
                ('a part in the colors of the ground', photo_of(body), apart, body, drawn(ball(618, 300, 8)) > 0.9, full),
                ('shadows deep between hairs', with_spot(photo_of(body - gaps), deep, shade), body, body - gaps - 0.6 * deep, deep > 0.9, full),
                ('shadows where the mask is nearly solid', with_spot(photo_of(body), deep, shade), 0.985 * body, body - 0.6 * deep, deep > 0.9, full),
                ('a gap in a fringe', photo_of(comb * (1 - hole)), block * (1 - hole), comb * (1 - hole) + hole, hole > 0.9, empty),
                ('a rim that the mask cut off', photo_of(body), within(3), body, (body > 0.9) & (within(3) < 0.1), full),
                ('a crack that the mask has half clear', photo_of(body), body * (1 - 0.6 * crack), body, crack > 0.9, full),
                ('a rim of cloth that the mask has frayed', cloth, body * (1 - frayed * np.random.default_rng(8).random(body.shape)), body, frayed > 0.9, full),
                ('hair before hair, half clear by right', photo_of(half), half, body, (within(12) - within(28)) > 0.9, (-1, 250)),
                ('ground with a soft end', photo_of(body), wedge, body, body == 0, empty)):
            with self.subTest(name):
                mask, made = mask[rows].astype(np.float32), made[rows].astype(np.float32)
                take = finer_edge.chosen(photo[rows], mask, made)
                got = ((made * take + mask * (1 - take)) * 255)[there[rows]]
                self.assertTrue(least < got.min() and got.max() < most, (got.min(), got.max()))
        take = finer_edge.chosen(photo_of(fine), body, fine)
        self.assertLess(off((fine * take + body * (1 - take)) * 255, fine), 0.1 * off(body * 255, fine))

    def test_the_middle_of_a_hairy_body_stays_full_where_it_looks_like_its_ground(self):
        dice, spot = np.random.default_rng(7), blurred(drawn(ball(400, 300, 30)), 8)
        hairs = [bar(int(400 + 188 * np.cos(turn)), int(300 + 188 * np.sin(turn)), int(400 + far * np.cos(turn + 0.1)), int(300 + far * np.sin(turn + 0.1)), 1) for turn, far in zip(dice.uniform(0, 6.28, 240), dice.uniform(195, 212, 240))]
        true, mask = drawn(ball(400, 300, 190), *hairs), whole(drawn(ball(400, 300, 193)))
        for share in (0.35, 0.8):
            with self.subTest(share=share):
                photo = with_spot(photo_of(true), spot, np.array(RED) * (1 - share) + np.array(GREEN) * share)
                made, _ = asked(photo, mask, blurred(true, 1.2) * (1 - 0.9 * spot), true * (1 - 0.9 * spot))
                self.assertGreater(made[280:320, 380:420].min(), 250)
                self.assertLess(off(made, true), 0.6 * off(mask, true))

    def test_a_body_that_the_networks_see_half_clear_on_a_ground_like_itself_stays_full(self):
        # White down on white paper: nothing in the picture speaks for either.
        true = drawn(ball(330, 300, 120), ball(520, 340, 50))
        made, _ = asked(photo_of(true, WHITE, WHITE), whole(true), drawn(ball(330, 300, 120), ball(520, 340, 50, 90)))
        self.assertGreater(made[320:360, 500:540].min(), 250)

    def test_gaps_between_hairs_are_opened_where_the_networks_see_each_hair(self):
        # The mask has the whole fringe as one piece.
        body, hairs = bar(200, 150, 600, 150, 120), [bar(x, 200, x, 420, 3) for x in range(150, 650, 8)]
        true, mask = drawn(body, *hairs), whole(drawn(body, lambda big: cv2.rectangle(big, (600, 800), (2580, 1680), 255, -1)))
        made, _ = asked(photo_of(true), mask, blurred(true, 1), true)
        self.assertLess(off(made, true), 0.15 * off(mask, true))

    def test_an_opening_that_shows_the_ground_is_opened_and_one_that_does_not_stays(self):
        true, filled = drawn(ball(400, 300, 180), ball(400, 300, 50, 0)), drawn(ball(400, 300, 180))
        made, band = asked(photo_of(true), whole(filled), true)
        self.assertLess(made[270:330, 370:430].max(), 5)
        self.assertTrue(band[300, 400])
        # The networks see the same opening, and the photo has the thing's own color there.
        made, _ = asked(photo_of(filled), whole(filled), true)
        np.testing.assert_array_equal(made[270:330, 370:430], 255)

    def test_nothing_is_opened_in_the_midst_of_a_thing_whose_openings_are_settled(self):
        # White fields of a black thing on white paper: a key beside the rim, a dial, the same dial beside an opening that is one, and dots too small to be a piece.
        body, black = ball(400, 300, 180), (30, 30, 34)
        dots = [ball(x, y, 2) for x in range(330, 480, 20) for y in range(230, 380, 20)]
        for name, fields, more in (('a key', [ball(400, 450, 22)], []), ('a dial', [ball(400, 300, 60)], []), ('beside an opening', [ball(360, 300, 40)], [ball(460, 300, 30, 0)]), ('small dots', dots, [])):
            with self.subTest(name):
                true, white = drawn(body, *more), drawn(*fields)
                photo, seen = with_spot(photo_of(true, black, WHITE), white, WHITE), true * (1 - white)
                made, _ = asked(photo, whole(true), seen, is_settled=True)
                self.assertGreater(made[white > 0.99].min(), 250)
                self.assertLess(off(made, true), 60)
                # Where nobody asked about its openings the networks have their way.
                self.assertLess(asked(photo, whole(true), seen)[0][white > 0.99].max(), 60)
        # Ground that the mask took along at the rim goes all the same.
        body, wedge = ball(300, 300, 130), bar(300, 300, 470, 300, 90)
        made, _ = asked(photo_of(drawn(body)), whole(drawn(body, wedge)), drawn(body), is_settled=True)
        self.assertLess(made[275:325, 440:500].max(), 5)
        # So does a faint rest of cover in an opening that the mask has itself.
        true, rest = drawn(ball(400, 300, 180), ball(400, 300, 90, 0)), drawn(ball(400, 300, 90)) * (np.arange(WIDE) < 360)
        made, _ = asked(photo_of(true), whole(np.maximum(true, 0.4 * rest)), true, is_settled=True)
        self.assertLess(made[(rest > 0.99) & (true < 0.01)].max(), 5)

    def test_a_rim_in_the_things_own_colors_stays_where_the_networks_tear_it_away_with_the_pale_inside(self):
        # On white paper: a black plate with a white middle, a red tin with a white inside, a blue frame round a white sheet. The network sees the lower part of each as ground, with the white.
        for name, body, white, color in (('a plate', ball(400, 300, 180), ball(400, 300, 90), (30, 30, 34)), ('a tin', ball(400, 320, 170), ball(400, 290, 100), (180, 30, 40)),
                                         ('a frame', bar(300, 300, 500, 300, 260), bar(340, 300, 460, 300, 120), (40, 60, 150))):
            true, inside = drawn(body), drawn(white)
            photo, seen = with_spot(photo_of(true, color, WHITE), inside, WHITE), true * (1 - inside) * (1 - drawn(bar(400, 300, 400, 500, 110)))
            for is_settled in (True, False):
                with self.subTest(name, is_settled=is_settled):
                    made, _ = asked(photo, whole(true), seen, is_settled=is_settled)
                    self.assertGreater(made[(true > 0.99) & (cv2.dilate(inside, np.ones((9, 9), np.uint8)) < 0.01)].min(), 250)
                    # Whether the white is open is for whoever settled it.
                    self.assertEqual(made[inside > 0.99].min() > 250, is_settled)

    def test_between_hairs_it_is_the_rim_still_however_far_in(self):
        # Hairs with others across them close in gaps beside the body, and the mask has them all as one piece.
        rings = [lambda big, r=r: cv2.circle(big, (1600, 1200), r * 4, 255, 8) for r in (150, 170)]
        for name, many in (('wide gaps', 48), ('gaps too narrow to be a piece', 192)):
            with self.subTest(name):
                hairs = [bar(400, 300, 400 + round(170 * np.cos(a)), 300 + round(170 * np.sin(a)), 2) for a in np.arange(many) * 2 * np.pi / many]
                true = drawn(ball(400, 300, 130), *hairs, *rings)
                made, _ = asked(photo_of(true), whole(drawn(ball(400, 300, 171))), true, is_settled=True)
                self.assertLess(made[(true < 0.01) & (drawn(ball(400, 300, 149)) > 0.99)].max(), 5)

    def test_a_shadow_on_the_ground_is_no_part_of_the_thing_and_hair_as_faint_as_that_is(self):
        foot = lambda big: cv2.ellipse(big, (1600, 1830), (560, 60), 0, 0, 360, 255, -1)
        for name, true, shade in (('at its foot', drawn(ball(400, 300, 150)), drawn(foot)), ('in an opening', drawn(ball(400, 300, 180), ball(400, 300, 70, 0)), drawn(ball(385, 290, 70))),
                                  ('along a frame', drawn(bar(150, 150, 650, 150, 50), bar(150, 450, 650, 450, 50), bar(170, 150, 170, 450, 50), bar(630, 150, 630, 450, 50)), drawn(bar(190, 190, 610, 190, 40)))):
            with self.subTest(name):
                faint = 0.12 * blurred(shade, 6) * (1 - true)
                photo = np.rint(photo_of(true) * (1 - 2 * faint[..., None])).clip(0, 255).astype(np.uint8)
                # The mask is a little too wide, so that the networks' edge is taken all along.
                made, _ = asked(photo, whole(cv2.dilate(true, np.ones((7, 7), np.uint8))), np.maximum(true, faint))
                there = (faint > 0.05) & (cv2.dilate(true, np.ones((9, 9), np.uint8)) < 0.01)
                self.assertGreater(there.sum(), 400)
                self.assertLess(made[there].mean(), 1)
        body = drawn(ball(400, 300, 150))
        true = np.maximum(body, 0.24 * furry())
        made, _ = asked(photo_of(true, (250, 30, 20), (20, 60, 200)), whole(drawn(ball(400, 300, 153))), np.maximum(body, 0.24 * blurred(furry(), 1)), true)
        hairs = (true > 0.2) & (cv2.dilate(body, np.ones((7, 7), np.uint8)) < 0.01)
        self.assertGreater(made[hairs].mean(), 0.7 * 255 * true[hairs].mean())

    def test_it_says_whether_the_network_that_looks_at_the_whole_thing_sees_the_same_one(self):
        true, one_more, one_less = drawn(ball(400, 300, 150)), ball(400, 470, 9), ball(400, 200, 9, 0)
        for name, mask, outline, is_same in (
                ('the same', true, true, True), ('a line that is a little off', drawn(ball(400, 300, 152)), true, True), ('a hair more', true, drawn(ball(400, 300, 150), bar(400, 300, 400, 470, 1)), True),
                ('a part that the mask has not', true, drawn(ball(400, 300, 150), one_more), False), ('a mark of the thing that it takes for a hole', true, drawn(ball(400, 300, 150), one_less), False),
                # What counts is the finished mask.
                ('ground in the mask that goes', drawn(ball(400, 300, 150), bar(400, 300, 590, 300, 60)), true, True)):
            with self.subTest(name):
                photo = photo_of(true)
                self.assertIs(bool(looked(photo, whole(mask), outline)[2]), is_same)
        # How far off it may be is a share of the thing, and a pixel at least.
        for size, by, is_same in ((50, 1, True), (50, 2, False), (250, 2, True), (250, 4, False)):
            with self.subTest(size=size, by=by):
                body = drawn(ball(400, 300, size))
                self.assertIs(bool(looked(photo_of(body), whole(body), drawn(ball(400, 300, size + by)))[2]), is_same)

    def test_it_does_not_vouch_for_what_it_opened_by_itself(self):
        # A hole or a pale part of the thing: both have the color of the ground.
        true, hole = drawn(ball(400, 300, 150)), drawn(ball(400, 300, 50))
        for name, mask, is_same in (('solid in the mask', true, False), ('open in the mask, too', true * (1 - hole), True)):
            with self.subTest(name):
                made, _, says = looked(with_spot(photo_of(true), hole, GREEN), whole(mask), true * (1 - hole))
                self.assertLess(made[hole > 0.99].max(), 5)
                self.assertIs(bool(says), is_same)

    def test_a_small_part_that_the_mask_lost_is_found_and_another_thing_beside_it_is_not_taken_along(self):
        body = drawn(ball(300, 300, 110))
        for name, more, color, is_own in (('a foot', ball(300, 420, 16), RED, True), ('something blue', ball(300, 420, 16), (30, 60, 190), False), ('something large', ball(300, 470, 70), RED, False)):
            with self.subTest(name):
                both = drawn(ball(300, 300, 110), more)
                photo = photo_of(both)
                photo[both - body > 0.5] = color
                made, _ = asked(photo, whole(body), both)
                there = made[422:432, 295:306]
                self.assertTrue(there.min() > 250 if is_own else there.max() < 5, (there.min(), there.max()))

    def test_networks_that_see_something_else_change_nothing(self):
        thing, other = drawn(ball(300, 300, 80)), drawn(ball(480, 300, 110))
        for outline in (other, np.zeros(thing.shape, np.float32)):
            self.assertIsNone(asked(photo_of(np.maximum(thing, other)), whole(thing), outline))

    def test_a_photo_that_is_too_large_is_worked_on_in_a_copy(self):
        true, mask = drawn(ball(400, 300, 150)), whole(drawn(ball(400, 300, 155)))
        plain = asked(photo_of(true), mask, true)[0]
        seeing, sizes = Seeing(mask, true), []

        def strands(picture):
            high, wide = (round(one * (60_000 / seeing.fine.size) ** 0.5) for one in seeing.fine.shape)
            sizes.append((high, wide))
            return cv2.copyMakeBorder(cv2.resize(seeing.fine, (wide, high), interpolation=cv2.INTER_AREA), 0, 1024 - high, 0, 1024 - wide, cv2.BORDER_REFLECT_101)
        with mock.patch.object(finer_edge, 'MOST_PIXELS', 60_000):
            made, band, _ = finer_edge.finer(photo_of(true), mask, seeing.outline, strands)
        self.assertEqual(len(sizes), 1)
        np.testing.assert_array_equal(made[~band], mask[~band])
        self.assertLess(off(made, true), 0.4 * off(mask, true))
        self.assertLess(off(plain, true), 0.1 * off(mask, true))

    def test_a_large_photo_goes_in_squares_that_run_into_one_another(self):
        cover = np.zeros((1500, 2300), np.float32)
        cv2.ellipse(cover, (1150, 750), (1000, 600), 0, 0, 360, 1, -1)
        cover = blurred(cover, 3)
        band, squares = finer_edge.unsure(cover, 2300), []

        def strands(picture):
            self.assertEqual(picture.shape, (4, 1024, 1024))
            squares.append(1)
            return np.where(picture[3] == 0.5, picture[0] / 2 + 0.5, 0)
        photo = np.repeat((cover * 255).round().astype(np.uint8)[..., None], 3, 2)
        fine = finer_edge.strands_in(strands, photo, cover, band)
        self.assertEqual(len(squares), 6)
        self.assertLess(np.abs(fine - cover)[band].max(), 0.01)
        np.testing.assert_array_equal(fine[~band], cover[~band])
        # Squares that do not agree leave no seam.
        answers = iter((0.4, 0.6) * 3)
        fine = finer_edge.strands_in(lambda _: np.full((1024, 1024), next(answers), np.float32), photo, cover, np.ones(cover.shape, bool))
        self.assertLess(max(np.abs(np.diff(fine, axis=axis)).max() for axis in (0, 1)), 0.01)


if __name__ == '__main__':
    unittest.main()
