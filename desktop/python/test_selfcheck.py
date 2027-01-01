"""What the tools say of their own work, and whether it went on into the finished picture. Run: desktop/python/test.sh"""
import contextlib
import io
import types
import unittest
from unittest import mock

import cv2
import numpy as np

import cg
from cg import link, selfcheck
from cg.known_cuts import is_known
from test_edges import disc, flat, mixed


class OwnWork(unittest.TestCase):
    def setUp(self):
        self.desk = types.SimpleNamespace(steps=[], cell=3)
        for one in (mock.patch.object(link, 'desk', self.desk), contextlib.redirect_stdout(io.StringIO())):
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

    def test_a_cut_out_made_by_hand_is_told_when_it_is_laid(self):
        mask = disc()
        photo = mixed(mask)
        by_hand = np.dstack([photo[..., :3], np.rint(mask * 255).astype(np.uint8)])
        by_hand[..., 3][cv2.dilate(mask, np.ones((5, 5))) > 0.5] = 255
        laid = cg.lay(by_hand, flat((0, 0, 0)))
        self.assertEqual([laid.ok, cg.lay(cg.cutout(photo, mask=mask).copy(), flat((0, 0, 0))).ok], [False, True])
        self.assertIn('color of the old ground', laid.why)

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


if __name__ == '__main__':
    unittest.main()
