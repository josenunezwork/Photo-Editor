"""The last step of each cut-out: when the networks of this Mac are asked for its edge, and what becomes of their answer. Run: desktop/python/test.sh"""
import contextlib
import importlib
import io
import os
import tempfile
import types
import unittest
import zlib
from unittest import mock

import cv2
import numpy as np

import cg
from cg import fine_edge, known_cuts, link, sets
from test_edges import disc, mixed, tufted

layered_mod = importlib.import_module('cg.layered')
variants_mod = importlib.import_module('cg.variants')

OLD_RIM = 'Its outline misses the edge in the photo at many short stretches: it may be ragged.'
BUSY_ONE = 'Its edge is that of the mask and may be finer another time: the networks that draw it stayed out, for another large model is in memory on this Mac.'
BUSY_SET = 'Their edges are those of the masks and may be finer another time: the networks that draw them stayed out, for another large model is in memory on this Mac.'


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

    def test_in_a_set_each_photo_waits_for_room_and_when_stayed_out_the_whole_set_keeps_the_mask_edge_once(self):
        with mock.patch.object(sets, '_opened', lambda path: self.photo):
            one = self.of_a_set(f'Two looks at it agree on only 90 %. {OLD_RIM}')
            np.testing.assert_array_equal(one.thing()[0][..., 3].max(), 255)
            np.testing.assert_array_equal(one.cut[..., 3], eight_bit(self.right))
            self.assertEqual((self.asked, one._row['doubt']), ([{'own': False, 'said': OLD_RIM, 'settled': False, 'waits': True}], 'Two looks at it agree on only 90 %.'))
            self.edge['still'] = [OLD_RIM]
            fine_edge._drawn.clear()
            one = self.of_a_set(OLD_RIM)
            self.assertEqual((one.cut.ok, one._row['doubt']), (False, OLD_RIM))
            # One-photo set keeps singular phrasing, and a settled face passes settled=True.
            self.edge = {'by': 'mask', 'why': BUSY_ONE, 'isPassing': True, 'isSame': False}
            fine_edge._drawn.clear()
            solo = self.of_a_set('', True)
            self.said.truncate(0)
            self.said.seek(0)
            cut_solo = solo.cut
            np.testing.assert_array_equal(cut_solo[..., 3], eight_bit(self.found))
            self.assertEqual((cut_solo.ok, BUSY_ONE in cut_solo.why, solo._row['doubt'], self.asked[-1]['settled']), (True, True, '', True))
            self.assertEqual((self.said.getvalue().count(BUSY_ONE), sets.edge_notes([solo])), (1, [BUSY_ONE]))
            # Multi-photo set: room opens right after photo 1 stays out, yet photo 2 keeps the mask edge too (one hand), and the note is plural once.
            fine_edge._drawn.clear()
            before = len(self.asked)
            one, two = self.of_a_set(''), self.of_a_set('')
            two.name = 'disc-2.png'
            sets.set_hand([one, two])
            self.said.truncate(0)
            self.said.seek(0)
            cut_one = one.cut
            self.edge = {'by': 'networks', 'why': 'Two networks drew it.', 'isPassing': False, 'isSame': False, 'still': []}
            cut_two = two.cut
            np.testing.assert_array_equal(cut_one[..., 3], eight_bit(self.found))
            np.testing.assert_array_equal(cut_two[..., 3], eight_bit(self.found))
            self.assertEqual((cut_one.is_drawn, cut_two.is_drawn, len(self.asked) - before), (False, False, 1))
            self.assertEqual((BUSY_SET in cut_one.why, BUSY_SET in cut_two.why), (True, True))
            self.assertEqual((self.said.getvalue().count(BUSY_SET), sets.edge_notes([one, two])), (1, [BUSY_SET]))


class SetEdgePropagation(unittest.TestCase):
    """A stayed-out edge note travels across set steps, Layered.set, variants and back, printed once and reaching cg.finish once; one set keeps one hand."""

    def setUp(self):
        self.was, self.at = os.getcwd(), tempfile.TemporaryDirectory()
        os.chdir(self.at.name)
        self.addCleanup(self.at.cleanup)
        self.addCleanup(os.chdir, self.was)
        self.right = disc()
        self.found = cv2.dilate(self.right, np.ones((5, 5)))
        self.photos = {}
        for idx, name in enumerate(('item-1.png', 'item-2.png', 'item-3.png')):
            img = mixed(self.right).copy()
            img[0, 0, 0] = (int(img[0, 0, 0]) + idx) % 256
            self.photos[name] = img
        self.edge_outcomes = []
        self.edge_calls = 0
        self.desk = types.SimpleNamespace(steps=[], cell=1, said={}, seconds=None, worked=lambda: 0.0, is_speaking=lambda: False, call=self.call)
        self.said = io.StringIO()
        for one in (mock.patch.object(link, 'desk', self.desk), mock.patch.object(known_cuts, '_known', []), mock.patch.object(known_cuts, '_masks', []), contextlib.redirect_stdout(self.said)):
            one.__enter__()
            self.addCleanup(one.__exit__, None, None, None)
        fine_edge._drawn.clear()
        fine_edge._settled.clear()

    def _row(self, img):
        h, w = img.shape[:2]
        return {'width': w, 'height': h, 'box': [20, 20, w - 20, h - 20], 'fills': 0.5, 'foot': 0.8, 'ground': '#dcdcdc', 'shadow': 0.0, 'light': 0.8, 'sharp': 1.0, 'kind': 'plain', 'colors': [], 'why': '', 'isCutOff': False, 'doubt': '', 'isSeenTwice': True, 'later': '', 'rim': [], 'isSettled': False, 'even': [1.0, 1.0, 1.0], 'facts': {}}

    def call(self, tool, args, pictures):
        if tool == 'photos':
            return {'ok': True, 'value': {'rows': [self._row(img) for img in pictures]}}, [eight_bit(self.found).tobytes() for _ in pictures]
        if tool == 'measured':
            return {'ok': True, 'value': {'rows': [self._row(pictures[0])]}}, []
        if tool == 'usual':
            rows = args['rows']
            return {'ok': True, 'value': {'usual': {'width': rows[0]['width'], 'height': rows[0]['height'], 'fills': 0.5, 'foot': 0.8, 'ground': '#dcdcdc', 'brightness': 0.8, 'shadow': 0.0}, 'odd': [], 'twice': [], 'plan': {'target': {'ground': args['how'].get('ground'), 'size': args['how'].get('size'), 'fills': args['how'].get('fills'), 'foot': args['how'].get('foot')}, 'alone': []}}}, []
        if tool == 'edge':
            self.edge_calls += 1
            outcome = self.edge_outcomes.pop(0) if self.edge_outcomes else 'busy'
            if outcome == 'drawn':
                return {'ok': True, 'value': {'by': 'networks', 'why': 'Two networks drew it.', 'isPassing': False, 'isSame': False, 'still': []}}, [eight_bit(self.right).tobytes()]
            return {'ok': True, 'value': {'by': 'mask', 'why': BUSY_ONE, 'isPassing': True, 'isSame': False, 'still': []}}, []
        if tool == 'layered':
            return {'ok': True, 'value': {'width': 120, 'height': 120, 'layers': [{'name': 'Photo', 'kind': 'picture', 'text': None, 'place': [10, 10, 110, 110], 'hidden': False, 'group': None, 'opacity': 1.0, 'color': None, 'font': None, 'size': None}, {'name': 'Photo2', 'kind': 'picture', 'text': None, 'place': [10, 10, 110, 110], 'hidden': False, 'group': None, 'opacity': 1.0, 'color': None, 'font': None, 'size': None}, {'name': 'Title', 'kind': 'text', 'text': 'Mug', 'place': [10, 90, 110, 115], 'hidden': False, 'group': None, 'opacity': 1.0, 'color': '#000000', 'font': 'Helvetica', 'size': 16.0}], 'undrawn': ''}}, []
        if tool == 'pairs':
            put, rows = args.get('put', {}), args.get('rows', [])
            cols = list(rows[0].keys()) if rows else []
            pairs = []
            for layer_name in ('Photo', 'Photo2'):
                if layer_name in put or layer_name.lower() in {c.lower() for c in cols}:
                    col = put.get(layer_name) or next(c for c in cols if c.lower() == layer_name.lower())
                    pairs.append({'layer': layer_name, 'column': col, 'kind': 'photo', 'isLoose': True})
            if 'title' in {c.lower() for c in cols}:
                pairs.append({'layer': 'Title', 'column': next(c for c in cols if c.lower() == 'title'), 'kind': 'words', 'isLoose': False})
            return {'ok': True, 'value': {'width': 120, 'height': 120, 'pairs': pairs, 'named': 'sku' if 'sku' in cols else None, 'lost': [], 'undrawn': []}}, []
        if tool == 'layered_set':
            layers = [{'name': 'Photo', 'kind': 'picture', 'text': None, 'place': [10, 10, 110, 110], 'hidden': False, 'group': None, 'opacity': 1.0, 'color': None, 'font': None, 'size': None}, {'name': 'Photo2', 'kind': 'picture', 'text': None, 'place': [10, 10, 110, 110], 'hidden': False, 'group': None, 'opacity': 1.0, 'color': None, 'font': None, 'size': None}, {'name': 'Title', 'kind': 'text', 'text': 'Mug', 'place': [10, 90, 110, 115], 'hidden': False, 'group': None, 'opacity': 1.0, 'color': '#000000', 'font': 'Helvetica', 'size': 16.0}]
            for name, val in args['set']:
                if val is None:
                    for layer in layers:
                        if layer['name'] == name:
                            layer['hidden'] = True
            return {'ok': True, 'value': {'width': 120, 'height': 120, 'layers': layers, 'undrawn': ''}}, [b'PSD-UPDATED']
        if tool == 'variants':
            rows = args['rows'][args['from']:args['to']]
            names = [row.get('sku', f'row-{i + 1}') for i, row in enumerate(args['rows'])]
            made = [{'row': args['from'] + i, 'size': '', 'isDrawn': True} for i in range(len(rows))]
            return {'ok': True, 'value': {'names': names, 'made': made, 'left': [], 'doubts': [], 'notes': []}}, [b'PSD-VARIANT' for _ in rows]
        raise AssertionError(f'Unexpected tool {tool}')

    def reset_run(self, outcomes=()):
        self.desk.steps.clear()
        self.desk.said.clear()
        self.said.truncate(0)
        self.said.seek(0)
        self.edge_calls = 0
        self.edge_outcomes = list(outcomes)
        fine_edge._drawn.clear()

    def finish(self, result, note='Done.'):
        with self.assertRaises(link.Ended):
            cg.finish(result, note)
        return self.desk.said['finished']['note'], self.said.getvalue()

    def test_multi_step_set_pipelines_carry_plural_note_once_and_print_once(self):
        # cg.same -> cg.each -> cg.finish (and room opens after photo 1: whole set still keeps mask edge!)
        self.reset_run(['busy', 'drawn', 'drawn'])
        look = cg.same(self.photos, ground='#ffffff', size=(160, 160), fills=0.7, foot=0.85, shadow=0)
        step2 = cg.each(look, lambda one: one.img[:120, :120])
        note, out = self.finish(step2, 'One look, step two.')
        self.assertEqual((self.edge_calls, note.count(BUSY_SET), out.count(BUSY_SET), BUSY_ONE in note), (1, 1, 1, False))

        # cg.same -> cg.same(light=True) -> cg.finish
        self.reset_run(['busy', 'drawn', 'drawn'])
        look = cg.same(self.photos, ground='#ffffff', size=(160, 160), fills=0.7, foot=0.85, shadow=0)
        lit = cg.same(look, light=True)
        note, out = self.finish(lit, 'One look, relit.')
        self.assertEqual((self.edge_calls, note.count(BUSY_SET), out.count(BUSY_SET)), (1, 1, 1))

        # cg.each(one.thing) -> cg.finish prints once (without the text-file suffix) and reaches finish once
        self.reset_run(['busy', 'drawn', 'drawn'])
        cut = cg.each(self.photos, lambda one: one.thing()[0])
        note, out = self.finish(cut, 'Each thing.')
        self.assertEqual((self.edge_calls, note.count(BUSY_SET), out.count(BUSY_SET), 'open it with "a"' in out), (1, 1, 1, False))

        # cg.each(one.thing) -> cg.each -> cg.finish
        self.reset_run(['busy', 'drawn', 'drawn'])
        first = cg.each(self.photos, lambda one: one.thing()[0])
        second = cg.each(first, lambda one: one.img[:80, :80])
        note, out = self.finish(second, 'Two each steps.')
        self.assertEqual((self.edge_calls, note.count(BUSY_SET), out.count(BUSY_SET)), (1, 1, 1))

        # cg.each(one.thing -> saved file) -> cg.each -> cg.finish carries via saved file too
        self.reset_run(['busy', 'drawn', 'drawn'])
        saved = cg.each(self.photos, lambda one: cg.save(one.thing()[0], f'out-{one.name}') or f'out-{one.name}')
        after_saved = cg.each(saved, lambda one: one.img[:80, :80])
        note, out = self.finish(after_saved, 'Saved files step.')
        self.assertEqual((self.edge_calls, note.count(BUSY_SET), out.count(BUSY_SET)), (1, 1, 1))

        # cg.each(one.cut) -> cg.finish prints once (via cutout, not again in each) and reaches finish once
        self.reset_run(['busy', 'drawn', 'drawn'])
        cuts = cg.each(self.photos, lambda one: one.cut)
        note, out = self.finish(cuts, 'Each cut.')
        self.assertEqual((self.edge_calls, note.count(BUSY_SET), out.count(BUSY_SET)), (1, 1, 1))

    def test_layered_set_variants_and_back_carry_note_once_and_keep_one_hand(self):
        fake_pic = lambda data: self.photos['item-1.png'].copy()
        real_read = sets.read_picture
        fake_read = lambda path: self.photos['item-1.png'].copy() if path.endswith('.psd') else real_read(path)
        with mock.patch.object(layered_mod, 'finished_picture', fake_pic), mock.patch.object(sets, 'read_picture', fake_read), mock.patch.object(variants_mod, 'finished_picture', fake_pic):
            # Single photo in Layered.set -> cg.variants(card, ...) -> cg.finish
            self.reset_run(['busy'])
            card = layered_mod.Layered('card.psd', b'PSD-START')
            card.set({'Photo': self.photos['item-1.png']})
            out_vars = cg.variants(card, [{'sku': 'A-1', 'title': 'One'}, {'sku': 'A-2', 'title': 'Two'}], files='psd')
            note, out = self.finish(out_vars, 'Cards made.')
            self.assertEqual((note.count(BUSY_ONE), out.count(BUSY_ONE)), (1, 1))

            # Layered.set -> back into cg.each -> cg.finish
            self.reset_run(['busy'])
            card = layered_mod.Layered('card.psd', b'PSD-START')
            card.set({'Photo': self.photos['item-1.png']})
            back = cg.each([card], lambda one: one.img[:80, :80])
            note, out = self.finish(back, 'From card.')
            self.assertEqual((note.count(BUSY_ONE), out.count(BUSY_ONE)), (1, 1))

            # cg.same -> Layered.set -> cg.variants -> cg.each -> cg.finish
            self.reset_run(['busy', 'drawn', 'drawn'])
            look = cg.same(self.photos, ground='#ffffff', size=(160, 160), fills=0.7, foot=0.85, shadow=0)
            card = layered_mod.Layered('card.psd', b'PSD-START')
            card.set({'Photo': look[0]})
            out_vars = cg.variants(card, [{'sku': 'B-1', 'title': 'One'}, {'sku': 'B-2', 'title': 'Two'}], files='psd')
            back = cg.each(out_vars, lambda one: one.img[:80, :80])
            note, out = self.finish(back, 'Round trip.')
            self.assertEqual((self.edge_calls, note.count(BUSY_SET), out.count(BUSY_SET)), (1, 1, 1))

            # Two standing-free photos in cg.variants -> one hand (plural), never mixed!
            self.reset_run(['busy', 'drawn'])
            card = layered_mod.Layered('card.psd', b'PSD-START')
            out_vars = cg.variants(card, [{'sku': 'C-1', 'photo': self.photos['item-1.png']}, {'sku': 'C-2', 'photo': self.photos['item-2.png']}], files='psd')
            note, out = self.finish(out_vars, 'Variant photos.')
            self.assertEqual((self.edge_calls, note.count(BUSY_SET), out.count(BUSY_SET)), (1, 1, 1))

            # Two standing-free photos in one Layered.set -> one hand (plural)!
            self.reset_run(['busy', 'drawn'])
            card = layered_mod.Layered('card.psd', b'PSD-START')
            card.set({'Photo': self.photos['item-1.png'], 'Photo2': self.photos['item-2.png']})
            note, out = self.finish(card, 'Two on card.')
            self.assertEqual((self.edge_calls, note.count(BUSY_SET), out.count(BUSY_SET)), (1, 1, 1))

            # Hiding the layer clears its edge note from the card
            self.reset_run(['busy'])
            card = layered_mod.Layered('card.psd', b'PSD-START')
            card.set({'Photo': self.photos['item-1.png']})
            card.set({'Photo': None})
            note, _ = self.finish(card, 'Hidden.')
            self.assertEqual(note.count(BUSY_ONE), 0)

            # Replacing the layer in cg.variants with drawn photos drops the old layer's stayed-out note
            self.reset_run(['busy', 'drawn', 'drawn'])
            card = layered_mod.Layered('card.psd', b'PSD-START')
            card.set({'Photo': self.photos['item-1.png']})
            out_vars = cg.variants(card, [{'sku': 'D-1', 'photo': self.photos['item-2.png']}, {'sku': 'D-2', 'photo': self.photos['item-3.png']}], files='psd')
            note, _ = self.finish(out_vars, 'Replaced.')
            self.assertEqual((note.count(BUSY_ONE), note.count(BUSY_SET)), (0, 0))


if __name__ == '__main__':
    unittest.main()
