"""What cg makes of the app's answer about a thing that was named. Run: desktop/python/test.sh"""
import contextlib
import io
import unittest
from unittest import mock

import numpy as np

import cg
from cg import link, selfcheck
from test_apart import BEADS, GOLD, RADIUS, spotted
from test_missing_parts import HANDLE, ground, mug, photo, without

IMG = np.full((4, 6, 4), 255, np.uint8)


class ByWords(unittest.TestCase):
    def answering(self, value, *masks):
        desk, said = mock.Mock(steps=[]), ({'ok': True, 'value': value}, [(one * 255).astype(np.uint8).tobytes() for one in masks])
        # This Mac has no networks for a finer edge.
        desk.call.side_effect = lambda tool, *_: ({'ok': True, 'value': {'by': 'mask', 'why': '', 'isPassing': False}}, []) if tool == 'edge' else said
        return mock.patch.object(link, 'desk', desk)

    def test_without_a_finder_nothing_is_given_in_its_place(self):
        with self.answering({'noFinder': 'This Mac has none.'}):
            for work in (cg.find, cg.cutout):
                with self.assertRaisesRegex(cg.NoFinder, 'This Mac has none'):
                    work(IMG, 'the mug')
        self.assertFalse(issubclass(cg.NoFinder, cg.NothingFound) or issubclass(cg.NothingFound, cg.NoFinder))

    def test_what_is_not_there_is_an_empty_list_and_is_said(self):
        with self.answering({'things': []}), contextlib.redirect_stdout(io.StringIO()) as said:
            self.assertEqual(cg.find(IMG, 'the mug'), [])
        self.assertIn('nothing in the picture was found as "the mug"', said.getvalue())

    def test_a_look_without_the_cutter_that_found_nothing_says_what_it_does_not_know(self):
        for why in ('The cut-out model is not on this Mac.', ''):
            with self.answering({'why': why, 'things': []}), contextlib.redirect_stdout(io.StringIO()) as said:
                self.assertEqual(cg.find(IMG), [])
            self.assertEqual(why in said.getvalue() and bool(said.getvalue()), bool(why))

    def test_a_cut_that_lost_a_part_says_so_and_a_mask_of_ones_own_is_left_alone(self):
        img, short = photo(ground(), mug()), without(mug(), HANDLE)
        for cut, words in ((lambda: cg.cutout(img), 'left out'), (lambda: cg.cutout(img, mask=short), None)):
            with self.answering({'sure': True, 'why': ''}, short), mock.patch.object(selfcheck, 'tell') as tell, contextlib.redirect_stdout(io.StringIO()) as said:
                made = cut()
            told = [one for call in tell.call_args_list for one in call.args[1] if one.check == 'parts']
            self.assertEqual((bool(told), any(one.is_certain for one in told), 'left out' in said.getvalue()), (bool(words), False, bool(words)))
            self.assertEqual('left out' in made.why, bool(words))

    def test_loose_beads_that_the_cut_has_lost_are_told_but_not_beside_a_thing_that_was_named(self):
        img = photo(spotted(ground(), BEADS, GOLD, RADIUS), mug())
        for words, is_told in ((None, True), ('the mug', False)):
            with self.answering({'sure': True, 'why': ''}, mug()), contextlib.redirect_stdout(io.StringIO()) as said:
                made = cg.cutout(img, words)
            self.assertEqual((made.ok, 'lies apart' in made.why, 'lies apart' in said.getvalue()), (not is_told, is_told, is_told))

    def test_a_mac_with_the_smaller_model_alone_hears_of_the_other_one_once_and_apart_from_the_doubt(self):
        lacks = 'Here is only the smaller one, and this command brings the other.'
        with self.answering({'sure': False, 'why': 'Give a closer box.', 'lacks': lacks}, mug()), contextlib.redirect_stdout(io.StringIO()) as said:
            first, _ = (cg.cutout(photo(ground(), mug()), box=(0, 0, 40, 40)) for _ in range(2))
        self.assertEqual(said.getvalue().count(lacks), 1)
        self.assertIn('Give a closer box.', first.why)
        self.assertNotIn(lacks, first.why)

    def test_what_is_read_off_a_view_comes_in_pixels_and_pixels_are_not_taken_for_it(self):
        img = np.zeros((1600, 1280, 4), np.uint8)
        self.assertEqual(cg.from_view(img, (20, 60, 180, 140)), (25, 96, 231, 224))
        for wrong in ((350, 780, 905, 1040), (0.1, 0.2, 0.3, 0.4), (0, 0.2, 1.5, 0.9), (500, 10, 400, 20), (1, 2)):
            with self.assertRaisesRegex(cg.WrongCall, 'thousandths'):
                cg.from_view(img, wrong)


if __name__ == '__main__':
    unittest.main()
