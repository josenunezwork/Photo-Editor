"""What is handed over at the end, under which name, and what the person hears. Run: desktop/python/test.sh"""
import contextlib
import io
import os
import tempfile
import types
import unittest
from unittest import mock

import numpy as np

import cg
from cg import link, sets

PLAIN = [np.full((20, 30, 4), (value, value, value, 255), np.uint8) for value in (40, 90, 200)]


class Finish(unittest.TestCase):
    def setUp(self):
        self.was, self.at = os.getcwd(), tempfile.TemporaryDirectory()
        os.chdir(self.at.name)
        self.addCleanup(self.at.cleanup)
        self.addCleanup(os.chdir, self.was)
        self.desk = types.SimpleNamespace(steps=[], cell=1, said={})
        for one in (mock.patch.object(link, 'desk', self.desk), contextlib.redirect_stdout(io.StringIO())):
            one.__enter__()
            self.addCleanup(one.__exit__, None, None, None)

    def end(self, result, note='Done.'):
        with self.assertRaises(link.Ended):
            cg.finish(result, note)
        return self.desk.said['finished']['files'], self.desk.said['finished']['note']

    def test_what_the_person_should_look_at_goes_beside_the_note_and_never_stops_the_end(self):
        for doubt, told in (((), []), ('White on gray\n is soft.', ['White on gray is soft.']), (['One.', '', 'Two.'], ['One.', 'Two.']), (None, []), (7, [])):
            with self.assertRaises(link.Ended):
                cg.finish(PLAIN[0], 'Done.', doubt)
            self.assertEqual((self.desk.said['finished']['note'], self.desk.said['finished']['doubts']), ('Done.', told))

    def left(self, made, names):
        """As a tool leaves some photos of a set out."""
        made.left = [sets.Named(name, f'{name} is cut off') for name in names]
        sets.keep_account('same', made, [])
        return made

    def test_the_photos_of_a_set_go_out_under_their_own_names(self):
        self.assertEqual(self.end(cg.photos({'mug.png': PLAIN[0], 'bowl.jpg': PLAIN[1], 'lamp': PLAIN[2]})), (['mug.png', 'bowl.jpg', 'lamp.png'], 'Done.'))
        self.assertEqual([int(cg.open(name)[5, 5, 0]) for name in ('mug.png', 'bowl.jpg', 'lamp.png')], [40, 90, 200])

    def test_two_of_one_name_do_not_take_each_others_place(self):
        cg.save(PLAIN[2], 'mug.png')
        twice = [*cg.photos({'mug.png': PLAIN[0]}), *cg.photos({'Mug.png': PLAIN[1]}), 'mug.png']
        files, note = self.end(twice)
        self.assertEqual([[int(cg.open(name)[5, 5, 0]) for name in files], len({name.casefold() for name in files})], [[40, 90, 200], 3])
        self.assertIn('called mug.png, so the second is mug-2.png', note)

    def test_a_picture_with_clear_parts_does_not_lose_them_in_a_jpg(self):
        clear = PLAIN[0].copy()
        clear[:, :10] = 0
        files, _ = self.end(cg.photos({'mug.jpg': clear}))
        self.assertEqual((files, cg.open(files[0])[5, 5].tolist()), (['mug.png'], [0, 0, 0, 0]))

    def test_the_person_hears_what_was_left_out_however_the_result_is_handed_over(self):
        for wrap in (lambda made: made, lambda made: [*made], lambda made: made[0].img):
            self.desk.steps.clear()
            _, note = self.end(wrap(self.left(cg.photos({'mug.png': PLAIN[0]}), ['bowl.png'])))
            self.assertEqual(note, 'Done. Left out: bowl.png: bowl.png is cut off.')

    def test_what_was_made_after_all_or_told_already_is_not_told_as_left_out(self):
        self.left(cg.photos({'mug.png': PLAIN[0]}), ['bowl.png', 'lamp.png', 'vase.png'])
        self.left(cg.photos({'bowl.png': PLAIN[1]}), [])
        note = 'The vase.png stays: vase.png is cut off.'
        self.assertEqual(self.end([*cg.photos({'lamp.png': PLAIN[2]}), PLAIN[0]], note), (['lamp.png', 'result-2.png'], note))

    def test_whatever_has_files_hands_over_those(self):
        for name in ('one.png', 'two.png'):
            cg.save(PLAIN[0], name)
        for own in (['one.png', 'two.png'], lambda: ['one.png', 'two.png']):
            self.assertEqual(self.end([types.SimpleNamespace(name='card', files=own), PLAIN[1]])[0], ['one.png', 'two.png', 'result-2.png'])

    def test_what_is_no_result_is_told(self):
        for result in ([], 'none.png', [PLAIN[0], 7]):
            with self.assertRaisesRegex(cg.WrongCall, 'no result|no picture and no file'):
                cg.finish(result, 'Done.')


if __name__ == '__main__':
    unittest.main()
