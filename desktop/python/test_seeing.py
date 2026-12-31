"""What cg makes of the app's answer about a thing that was named. Run: desktop/python/test.sh"""
import contextlib
import io
import unittest
from unittest import mock

import numpy as np

import cg
from cg import link

IMG = np.full((4, 6, 4), 255, np.uint8)


class ByWords(unittest.TestCase):
    def answering(self, value):
        desk = mock.Mock()
        desk.call.return_value = ({'ok': True, 'value': value}, [])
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


if __name__ == '__main__':
    unittest.main()
