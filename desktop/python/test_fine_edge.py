"""The last step of each cut-out: when the networks of this Mac are asked for its edge, and what becomes of their answer. Run: desktop/python/test.sh"""
import contextlib
import io
import types
import unittest
import zlib
from unittest import mock

import cv2
import numpy as np

import cg
from cg import fine_edge, known_cuts, link, sets
from test_edges import disc, mixed, tufted

OLD_RIM = 'Its outline misses the edge in the photo at many short stretches: it may be ragged.'


def eight_bit(mask):
    return np.rint(mask * 255).astype(np.uint8)


class LastStep(unittest.TestCase):
    """The app finds a disc with a line that is a little too wide, and its networks draw the right one."""

    def setUp(self):
        self.right = disc()
        self.photo, self.found = mixed(self.right), cv2.dilate(self.right, np.ones((5, 5)))
        self.edge, self.asked = {'by': 'networks', 'why': 'Two networks drew it.', 'isPassing': False, 'isSame': False, 'still': []}, []
        fine = {'sure': True, 'why': ''}
        self.anew = {'redrawn': fine, 'seenAlike': fine, 'isSettled': True}
        self.desk = types.SimpleNamespace(steps=[], cell=1, said={}, call=self.call)
        self.said = io.StringIO()
        for one in (mock.patch.object(link, 'desk', self.desk), mock.patch.object(known_cuts, '_known', []), mock.patch.object(known_cuts, '_masks', []), contextlib.redirect_stdout(self.said)):
            one.__enter__()
            self.addCleanup(one.__exit__, None, None, None)
        fine_edge._drawn.clear()
        fine_edge._settled.clear()

    def call(self, tool, args, pictures):
        if tool == 'cutout':
            return {'ok': True, 'value': {'sure': False, 'why': OLD_RIM, 'anew': self.anew}}, [eight_bit(self.found).tobytes()]
        self.asked.append(args)
        if self.edge is None:
            return {'ok': False, 'why': 'It broke.'}, []
        return {'ok': True, 'value': self.edge}, [eight_bit(self.right).tobytes()] if self.edge['by'] == 'networks' else []

    def test_a_cut_out_has_the_edge_that_the_networks_drew_and_nothing_counts_that_was_said_of_the_old_one(self):
        cut = cg.cutout(self.photo)
        np.testing.assert_array_equal(cut[..., 3], eight_bit(self.right))
        self.assertEqual((cut.sure, cut.ok, cut.why, self.said.getvalue()), (True, True, '', ''))
        self.assertEqual(self.asked, [{'own': False, 'said': OLD_RIM, 'settled': True, 'waits': False}])

    def test_what_was_said_of_the_old_rim_stays_where_the_new_one_lies_there_still(self):
        self.edge['still'] = [OLD_RIM]
        self.anew = {**self.anew, 'redrawn': {'sure': True, 'why': 'The photo ends there.'}}
        cut = cg.cutout(self.photo)
        self.assertEqual((cut.sure, cut.why), (False, f'{OLD_RIM} The photo ends there.'))
        # Where the networks changed nothing, its finished mask is the one that the app finds: it is known again, and so is what holds for it.
        self.found = self.right
        self.assertEqual((cg.cutout(self.photo).why, len(self.asked)), (cut.why, 1))

    def test_its_mask_given_back_for_another_light_is_not_drawn_twice_and_one_of_ones_own_is_known_as_such(self):
        mask = cg.cutout(self.photo).mask
        darker = self.photo.copy()
        darker[..., :3] //= 2
        np.testing.assert_array_equal(cg.cutout(darker, mask=mask)[..., 3], eight_bit(self.right))
        self.assertEqual(len(self.asked), 1)
        cg.cutout(self.photo, mask=cv2.erode(self.found, np.ones((3, 3))))
        self.assertEqual(self.asked[1:], [{'own': True, 'said': '', 'settled': False, 'waits': False}])

    def test_what_the_networks_saw_holds_for_its_own_photo_and_in_any_other_one_the_rim_is_looked_at(self):
        self.edge['isSame'] = True
        mask, darker, board = cg.cutout(self.photo).mask, self.photo.copy(), np.zeros_like(self.right)
        darker[..., :3] //= 2
        board[30:110, 20:150] = 1
        for name, photo, is_right in (('its own', self.photo, True), ('in another light', darker, True), ('the thing stands aside', np.roll(self.photo, 6, 1), False), ('quite another', mixed(board), False)):
            with self.subTest(name):
                cut = cg.cutout(photo, mask=mask)
                self.assertEqual((cut.ok, 'lies on an edge of the photo' in cut.why, cut.is_drawn, len(self.asked)), (is_right, not is_right, True, 1))

    def test_where_the_same_mask_is_found_in_another_photo_the_networks_look_there_too(self):
        # They leave it as it is, so the app finds the finished mask itself.
        self.found, self.edge['isSame'], darker = self.right, True, self.photo.copy()
        darker[..., :3] //= 2
        self.assertTrue(cg.cutout(self.photo).sure)
        self.edge = {**self.edge, 'isSame': False, 'still': [OLD_RIM]}
        cut = cg.cutout(darker)
        self.assertEqual((cut.sure, cut.why, len(self.asked)), (False, OLD_RIM, 2))

    def test_who_gets_no_answer_hears_of_it(self):
        self.edge = None
        self.assertIn('gave no answer this time', cg.cutout(self.photo).why)
        self.assertIn('gave no answer this time', self.said.getvalue())

    def test_without_them_the_edge_is_that_of_the_mask_and_the_program_hears_of_it_where_it_matters(self):
        sharp, (clean, fur) = self.found, tufted(0)
        for why, is_passing, found, photo, is_told in (('No room now.', True, sharp, self.photo, True), ('They are not here.', False, sharp, self.photo, False), ('They are not here.', False, fur, mixed(clean), True)):
            self.edge, self.found, self.photo = {'by': 'mask', 'why': why, 'isPassing': is_passing, 'isSame': False}, found, photo
            self.said.truncate(0)
            cut = cg.cutout(self.photo)
            np.testing.assert_array_equal(cut[..., 3], eight_bit(found))
            self.assertEqual((why in cut.why, why in self.said.getvalue(), cut.sure, OLD_RIM in cut.why), (is_told, is_told, False, True))
        # Who found no room is asked again, and a mask that comes back is settled as it was.
        for more, said in (({}, OLD_RIM), ({'mask': cut.mask}, '')):
            before = len(self.asked)
            cg.cutout(self.photo, **more)
            self.assertEqual(self.asked[before:], [{'own': False, 'said': said, 'settled': True, 'waits': False}])

    def test_where_the_network_sees_the_same_thing_nobody_has_to_look_at_its_openings_or_its_rim(self):
        # The edge that comes back lies a little outside of the one in the photo.
        self.right = cv2.dilate(self.right, np.ones((9, 9)))
        self.anew = {**self.anew, 'redrawn': {'sure': False, 'why': 'Is it a hole?'}}
        for is_same in (False, True):
            with self.subTest(is_same=is_same):
                fine_edge._drawn.clear()
                self.edge['isSame'] = is_same
                cut = cg.cutout(self.photo)
                self.assertEqual((cut.sure, cut.ok, 'Is it a hole?' in cut.why, len(cut.why) > 20), (is_same, is_same, not is_same, not is_same))
                # Nor where a program gives its mask back for this photo.
                self.assertIs(cg.cutout(self.photo, mask=cut.mask).ok, is_same)

    def test_fur_that_they_drew_needs_no_second_look_at_a_finer_rim(self):
        clean, self.found = tufted(0)
        self.photo, self.right = mixed(clean), self.found
        cut = cg.cutout(self.photo)
        self.assertTrue(cut.is_soft)
        self.assertIs(cut.soft, cut)
        self.assertNotIn('.soft', self.said.getvalue())

    def test_who_looks_only_for_what_stands_where_asks_for_no_edge_and_hears_nothing_of_it(self):
        with fine_edge.without():
            cut = cg.cutout(self.photo)
        self.assertEqual((self.asked, cut.sure, OLD_RIM in cut.why), ([], True, False))

    def of_a_set(self, doubt, is_settled=False):
        one = sets.Photo('disc.png', 'disc.png')
        one._cover, one._row = zlib.compress(eight_bit(self.found)), {'width': self.photo.shape[1], 'height': self.photo.shape[0], 'why': '', 'doubt': doubt, 'rim': [OLD_RIM], 'isSettled': is_settled, 'box': None}
        return one

    def test_in_a_set_each_photo_waits_for_room_and_when_stayed_out_it_is_said_once_per_set(self):
        with mock.patch.object(sets, '_opened', lambda path: self.photo):
            one = self.of_a_set(f'Two looks at it agree on only 90 %. {OLD_RIM}')
            np.testing.assert_array_equal(one.thing()[0][..., 3].max(), 255)
            np.testing.assert_array_equal(one.cut[..., 3], eight_bit(self.right))
            self.assertEqual((self.asked, one._row['doubt']), ([{'own': False, 'said': OLD_RIM, 'settled': False, 'waits': True}], 'Two looks at it agree on only 90 %.'))
            self.edge['still'] = [OLD_RIM]
            fine_edge._drawn.clear()
            one = self.of_a_set(OLD_RIM)
            self.assertEqual((one.cut.ok, one._row['doubt']), (False, OLD_RIM))
            self.edge = {'by': 'mask', 'why': 'No room now.', 'isPassing': True, 'isSame': False}
            fine_edge._drawn.clear()
            one, two = self.of_a_set(''), self.of_a_set('', True)
            two.name = 'disc-2.png'
            told = set()
            one._among = two._among = [one, two]
            one._edge_told = two._edge_told = told
            self.said.truncate(0)
            self.said.seek(0)
            cut_one, cut_two = one.cut, two.cut
            np.testing.assert_array_equal(cut_one[..., 3], eight_bit(self.found))
            self.assertEqual((cut_one.ok, 'No room now.' in cut_one.why, one._row['doubt'], len(self.asked)), (True, True, '', 4))
            # A pale face of it that only its light told from the ground: the networks would open it again.
            self.assertEqual((cut_two.ok, 'No room now.' in cut_two.why, two._row['doubt'], self.asked[3]['settled']), (True, True, '', True))
            # Printed once for the set, not once per photo, and edge_notes gives it once.
            self.assertEqual((self.said.getvalue().count('No room now.'), sets.edge_notes([one, two])), (1, ['No room now.']))


if __name__ == '__main__':
    unittest.main()
