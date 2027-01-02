"""What the tools say of their own work, and whether it went on into the finished picture. Run: desktop/python/test.sh"""
import contextlib
import io
import types
import unittest
from unittest import mock

import cv2
import numpy as np

import cg
from cg import known_cuts, link, seeing, selfcheck
from cg.known_cuts import is_known
from test_edges import disc, flat, mixed, tufted


class OwnWork(unittest.TestCase):
    def setUp(self):
        # This Mac has no networks for a finer edge, and says nothing of it.
        self.desk = types.SimpleNamespace(steps=[], cell=3, call=lambda *_: ({'ok': True, 'value': {'by': 'mask', 'why': '', 'isPassing': False}}, []))
        for one in (mock.patch.object(link, 'desk', self.desk), mock.patch.object(known_cuts, '_known', []), mock.patch.object(known_cuts, '_masks', []), contextlib.redirect_stdout(io.StringIO())):
            one.__enter__()
            self.addCleanup(one.__exit__, None, None, None)

    def ways(self, *results):
        return [(one['tool'], one['went'], one['picture']) for one in selfcheck.end(list(results), cg.open)]

    def test_a_step_is_known_again_in_the_finished_picture(self):
        before = flat((90, 140, 200))
        after = before.copy()
        after[40:80, 50:90, :3] = 10
        selfcheck.tell('clear', [selfcheck.Doubt('rest', 'A smear is left.', (50, 40, 90, 80), {'step': 0.2, 'pattern': None})], before, after)
        elsewhere, painted, noise = after.copy(), after.copy(), np.random.default_rng(1).integers(-3, 4, after.shape)
        elsewhere[100:, :, :3] = 250
        painted[40:80, 50:90, :3] = 160
        saved_as_jpg = np.clip(after.astype(int) + noise, 0, 255).astype(np.uint8)
        for result, way in ((after, 'on'), (elsewhere, 'on'), (saved_as_jpg, 'on'), (before, 'gone'), (painted, 'unknown'), (after[:100], 'unknown')):
            self.assertEqual(self.ways(result), [('clear', way, 0)])
        self.assertEqual(self.ways(before, after), [('clear', 'on', 1)])
        self.assertEqual(self.ways('page.psd'), [('clear', 'unknown', 0)])
        self.assertEqual(selfcheck.end([after], cg.open)[0]['numbers'], {'step': 0.2})

    def test_a_cut_out_with_a_bad_rim_counts_where_it_lies_on_a_new_ground(self):
        mask = disc()
        photo, wide = mixed(mask), cv2.dilate(mask, np.ones((13, 13)))
        cut = cg.cutout(photo, mask=wide)
        self.assertEqual([cut.ok, {step.doubt.check for _, step in self.desk.steps}], [False, {'rim'}])
        self.assertIn('lies on an edge of the photo', cut.why)
        many = len(self.desk.steps)
        good = cg.cutout(photo, mask=mask)
        self.assertEqual([good.ok, good.why, len(self.desk.steps)], [True, '', many])
        self.assertEqual([self.ways(one)[0][1] for one in (cg.lay(cut, flat((0, 0, 0))), photo, cg.lay(good, flat((0, 0, 0))))], ['on', 'gone', 'unknown'])

    def test_fur_has_no_line_that_could_be_ragged_but_at_its_foot_something_may_hide_it(self):
        gnawed = np.zeros((700, 900), np.uint8)
        turn = np.linspace(0, 2 * np.pi, 4000)
        far = 200 + np.where(np.cos(turn) > 0.88, 8 * np.sin(turn * 40), 0)
        cv2.fillPoly(gnawed, [np.rint(np.stack([450 + far * np.cos(turn), 350 + far * np.sin(turn)], axis=1)).astype(np.int32)], 255, lineType=cv2.LINE_AA)
        (clean, fur), (_, foot) = tufted(0), tufted(90)
        told = [[one.why.split(' at ')[0] for one in selfcheck.rim(mixed(clean), mask, is_own)] for mask, is_own in ((fur, True), (fur, False), (gnawed / np.float32(255), True), (foot, True))]
        self.assertEqual(told, [[], *[['The edge of the thing is ragged']] * 3])

    def test_the_fur_that_a_model_drew_is_fur_too_where_its_mask_is_given_back_for_the_photo_in_another_light(self):
        clean, fur = tufted(0)
        photo = mixed(clean)
        with mock.patch.object(seeing, '_asked', return_value=({'sure': True, 'why': ''}, [np.rint(fur * 255).astype(np.float32) / 255])):
            cut = cg.cutout(photo)
        lit = photo.copy()
        lit[..., :3] = photo[..., :3] // 2
        self.assertEqual([cut.ok, cg.cutout(lit, mask=cut.mask).ok, cg.cutout(lit, mask=np.roll(cut.mask, 1, 0)).ok], [True, True, False])

    def test_an_edge_in_a_dark_photo_is_an_edge(self):
        mask = disc()
        dark = mixed(mask, (30, 30, 30), (22, 22, 22))
        self.assertTrue(cg.cutout(dark, mask=mask).ok)
        self.assertIn('lies on an edge of the photo', cg.cutout(dark, mask=cv2.dilate(mask, np.ones((13, 13)))).why)

    def test_feet_at_two_heights_are_said_and_are_no_fault_of_the_cut_out(self):
        mask = np.zeros((160, 200), np.float32)
        mask[30:90, 40:160] = mask[90:130, 40:60] = 1
        cut = cg.cutout(mixed(mask), mask=mask)
        self.assertEqual([cut.ok, self.desk.steps], [True, []])
        self.assertIn('stands on feet at two heights', cut.why)

    def test_a_cut_out_made_by_hand_is_told_when_it_is_laid(self):
        mask = disc()
        photo = mixed(mask)
        by_hand = np.dstack([photo[..., :3], np.rint(mask * 255).astype(np.uint8)])
        by_hand[..., 3][cv2.dilate(mask, np.ones((5, 5))) > 0.5] = 255
        laid = cg.lay(by_hand, flat((0, 0, 0)))
        self.assertEqual([laid.ok, cg.lay(cg.cutout(photo, mask=mask).copy(), flat((0, 0, 0))).ok], [False, True])
        self.assertIn('color of the old ground', laid.why)

    def test_a_mask_over_what_is_clear_is_refused_in_words(self):
        mask = disc()
        for call in (lambda img: cg.cutout(img, mask=mask), lambda img: cg.shadow(img, mask, ground='#ffffff')):
            with self.assertRaisesRegex(cg.told.WrongCall, 'is clear in the photo'):
                call(np.zeros((*mask.shape, 4), np.uint8))

    def test_a_cut_out_of_the_desk_is_known_again_and_one_made_by_hand_is_checked_as_ever(self):
        mask = disc()
        high, wide = mask.shape
        photo = mixed(mask)
        photo[..., :3] = np.rint(photo[..., :3] * np.linspace(0.6, 1, wide, dtype=np.float32)[None, :, None])
        ours = np.array(cg.cutout(photo, mask=mask))
        rows, columns = np.where(mask > 0.5)
        x0, y0, x1, y1 = columns.min() - 4, rows.min() - 4, columns.max() + 5, rows.max() + 5
        page = np.zeros((high + 80, 2 * wide + 80, 4), np.uint8)
        page[30:30 + y1 - y0, 20:20 + x1 - x0] = ours[y0:y1, x0:x1]
        alone = page[:, :wide + 20].copy()
        page[60:60 + y1 - y0, wide + 50:wide + 50 + x1 - x0] = ours[y0:y1, x0:x1][:, ::-1]
        smaller = cv2.resize(ours, None, fx=0.6, fy=0.6, interpolation=cv2.INTER_AREA)
        for what, one in {'mirrored': ours[:, ::-1], 'cropped': ours[y0:y1, x0:x1], 'on a page': alone, 'two on a page': page, 'smaller': smaller}.items():
            with self.subTest(what):
                self.assertEqual([selfcheck.rim(one, one[..., 3] / np.float32(255), False), selfcheck.old_ground_on(one)], [[], []])
        self.assertTrue(cg.cutout(alone, mask=alone[..., 3] / np.float32(255)).ok)
        # With a piece cut out of it by hand it is another.
        holed = ours.copy()
        holed[y0 + 40:y0 + 60, x0 + 40:x0 + 60, 3] = 0
        self.assertEqual([is_known(ours), is_known(holed)], [True, False])
        # Its photo lies under the clear pixels of these, or around them, and the mask is off: a little, by much, and a mere box.
        boxed = np.zeros_like(mask)
        boxed[y0:y1, x0:x1] = 1
        for off in (cv2.dilate(mask, np.ones((13, 13))), cv2.dilate(mask, np.ones((31, 31))), boxed):
            by_hand = np.dstack([photo[..., :3], np.rint(off * 255).astype(np.uint8)])
            self.assertEqual([bool(selfcheck.rim(one, off, False)) for one in (photo, by_hand)], [True, True])
        self.assertEqual(selfcheck.rim(photo, mask, False), [])

    def test_a_cut_out_in_doubt_does_not_vouch_for_itself(self):
        """Made by hand, with its photo under the clear pixels, and the mask off. It goes through the tools that remember, more than once, and also after a good one of the same thing."""
        mask = disc()
        photo, boxed = mixed(mask), np.zeros_like(mask)
        rows, columns = np.where(mask > 0.5)
        boxed[rows.min() - 9:rows.max() + 10, columns.min() - 9:columns.max() + 10] = 1
        off = {'narrow': cv2.erode(mask, np.ones((13, 13))), 'wide': cv2.dilate(mask, np.ones((13, 13))), 'very wide': cv2.dilate(mask, np.ones((31, 31))), 'a box': boxed}
        for is_good_one_known in (False, True):
            if is_good_one_known:
                self.assertTrue(cg.cutout(photo, mask=mask).ok)
            for what, one in off.items():
                by_hand = np.dstack([photo[..., :3], np.rint(one * 255).astype(np.uint8)])
                with self.subTest(what, is_good_one_known=is_good_one_known):
                    self.assertEqual([cg.cutout(by_hand, mask=one).ok for _ in range(2)], [False, False])
                    self.assertFalse(is_known(np.array(cg.cutout(photo, mask=one))))

    def test_a_mask_that_is_a_little_narrow_is_told_though_the_good_one_looks_nearly_the_same(self):
        """A pale thing on a pale ground, as a white vase before a wall: a rim that is off by a hundredth changes little there."""
        mask = cv2.GaussianBlur(cv2.ellipse(np.zeros((700, 420), np.float32), (210, 350), (130, 300), 0, 0, 360, 1, -1), (3, 3), 0)
        photo = np.dstack([np.rint(mask[..., None] * (228, 226, 219) + (1 - mask[..., None]) * (168, 181, 198)).astype(np.uint8), np.full(mask.shape, 255, np.uint8)])
        self.assertTrue(cg.cutout(photo, mask=mask).ok)
        narrow = cv2.erode(mask, np.ones((11, 11)))
        by_hand = np.dstack([photo[..., :3], np.rint(narrow * 255).astype(np.uint8)])
        # As large as the good one, for a dot of it lies at each end.
        as_large = by_hand.copy()
        as_large[[49, 50, 649, 650], 210, 3] = as_large[350, [79, 80, 339, 340], 3] = 255
        self.assertEqual([cg.cutout(one, mask=one[..., 3] / np.float32(255)).ok for one in (by_hand, as_large)], [False, False])

    def test_what_looks_like_a_cut_out_of_the_desk_but_has_its_photo_under_it_is_checked(self):
        mask = disc()
        photo = mixed(mask)
        good = np.array(cg.cutout(photo, mask=mask))
        by_hand = np.dstack([photo[..., :3], np.rint(mask * 255).astype(np.uint8)])
        by_hand[..., 3][cv2.dilate(mask, np.ones((3, 3))) > 0.5] = 255
        small, smaller = (cv2.resize(one, None, fx=0.6, fy=0.6, interpolation=cv2.INTER_AREA) for one in (by_hand, good))
        self.assertEqual([cg.lay(one, flat((0, 0, 0))[:one.shape[0], :one.shape[1]]).ok for one in (small, smaller)], [False, True])

    def test_the_finer_rim_of_a_cut_out_in_doubt_is_in_doubt(self):
        with mock.patch.object(cg.edges, 'SOFT_SHARE', 0), mock.patch.object(cg.edges, 'fine_mask', lambda _, mask: mask):
            mask = disc()
            photo, wide = mixed(mask), cv2.dilate(mask, np.ones((13, 13)))
            good, bad = cg.cutout(photo, mask=mask), cg.cutout(photo, mask=wide)
            self.assertEqual([good.ok, good.soft.ok, bad.ok, bad.soft.ok], [True, True, False, False])
            self.assertEqual([is_known(np.array(one.soft)[:, ::-1]) for one in (good, bad)], [True, False])

    def test_the_place_is_told_in_the_pixels_of_the_whole_picture(self):
        mask = np.zeros((900, 1400), np.float32)
        mask[600:760, 1000:1200] = 1
        photo = mixed(mask)
        cut = cg.cutout(photo, mask=cv2.dilate(mask, np.ones((61, 61))))
        self.assertIn('(970, 570, 1230, 790)', cut.why)
        self.assertEqual(self.desk.steps[0][1].told()['at'], [970, 570, 1230, 790])

    def test_a_piece_beside_the_mask_is_no_finding_and_one_in_it_is(self):
        fault = types.SimpleNamespace
        faults = [fault(kind='old color', why='beside', box=(0, 0, 9, 9), sure=0.95), fault(kind='old color', why='in it', box=(20, 20, 29, 29), sure=0.95), fault(kind='old color', why='a guess', box=(0, 0, 9, 9), sure=0.85), fault(kind='patchy', why='spots', box=(20, 20, 29, 29), sure=0.6)]
        mask = np.zeros((40, 40), np.float32)
        mask[15:35, 15:35] = 1
        with mock.patch.object(selfcheck.check, 'color', lambda *_: fault(faults=faults, numbers={})):
            self.assertEqual([(one.why, one.is_certain) for one in selfcheck.color(None, None, mask, '#112233')], [('beside', False), ('in it', True), ('spots', True)])

    def test_a_bad_cut_out_reaching_finish_through_aliasing_or_indirect_writes_is_never_hidden(self):
        mask = disc()
        photo, wide = mixed(mask), cv2.dilate(mask, np.ones((13, 13)))
        black = np.zeros_like(photo)
        black[..., 3] = 255
        cases = {
            'map_copyto': 'page = np.zeros_like(laid)\nlist(map(np.copyto, [page], [laid]))\ncg.finish(page)',
            'map_append': 'out = []\nlist(map(out.append, [laid]))\ncg.finish(out[0])',
            'nested_copy': 'outer = [[np.zeros_like(laid)]]\ninner = outer[0]\ndup = inner.copy()\ndup[0][:] = laid\ncg.finish(outer[0][0])',
            'astype_positional_nocopy': 'page = np.zeros_like(laid)\nsame = page.astype(np.uint8, "K", "unsafe", True, False)\nsame[:] = laid\ncg.finish(page)',
            'ndarray_buffer_view': 'page = np.zeros_like(laid)\nsame = np.ndarray(page.shape, page.dtype, page)\nsame[:] = laid\ncg.finish(page)',
            'cv2_split_mv': 'chs = [np.zeros(laid.shape[:2], np.uint8) for _ in range(4)]\ncv2.split(laid, chs)\ncg.finish(cv2.merge(chs))',
        }
        first = 'cut = cg.cutout(photo, mask=wide)\nlaid = cg.lay(cut, black)\n'
        for name, tail in cases.items():
            with self.subTest(name):
                self.desk.steps.clear()
                self.desk.said = {}
                room = {'cg': cg, 'np': np, 'cv2': cv2, 'photo': photo, 'wide': wide, 'black': black}
                for cell, code in ((1, first), (2, tail)):
                    self.desk.cell = cell
                    with mock.patch('cg.talk.save'), contextlib.suppress(link.Ended):
                        exec(compile(code, f'<cell {cell}>', 'exec'), room)
                self.assertEqual({one['went'] for one in self.desk.said['steps_end']}, {'on'})


if __name__ == '__main__':
    unittest.main()
