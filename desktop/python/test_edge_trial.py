"""Whether the networks of the fine edge see right is judged by what they answer themselves, with networks that are made up. Run: desktop/python/test.sh"""
import unittest
from unittest import mock

import cv2
import numpy as np

import edge_trial
import finer_edge


def seen(picture):
    """What is there: what has another color than the corner. Like the true networks it sees nothing of a thing without light on it or in a picture without grain, as no photo is."""
    is_there = np.abs(picture[:3] - picture[:3, :1, :1]).max(0) > 0.6
    is_even = (np.diff(picture[1]) == 0).mean() > 0.5 or picture[0][is_there].std() < 0.3
    # Beside the place where it is asked the second one may answer what it likes.
    counts = picture[3] == 0.5 if len(picture) > 3 else True
    return (is_there & (not is_even) & counts).astype(np.float32)


HARMS = {
    'nothing': lambda one: one * 0, 'everything': lambda one: one * 0 + 1, 'gray': lambda one: one * 0 + 0.5, 'no numbers': lambda one: one * np.nan, 'its rows out of place': lambda one: np.roll(one, 128, 1),
    'without a part': lambda one: np.where(np.arange(1024) < 384, 0, one), 'blurred': lambda one: cv2.GaussianBlur(one, (0, 0), 24),
}


class Trial(unittest.TestCase):
    def test_networks_that_see_as_the_true_ones_do_see_right_and_an_edge_comes_of_it(self):
        self.assertEqual(edge_trial.tried(seen, seen), ([], True))

    def test_who_does_not_see_what_is_there_is_named_whatever_comes_of_it(self):
        for name, harm in HARMS.items():
            with self.subTest(name), np.errstate(invalid='ignore'):
                self.assertEqual(edge_trial.tried(lambda picture: harm(seen(picture)), seen)[0], ['outline'])
                self.assertEqual(edge_trial.tried(seen, lambda picture: harm(seen(picture)))[0], ['strands'])

    def test_where_the_rules_draw_no_edge_the_networks_are_not_to_blame(self):
        for name, rule in (('AGREED', 1.1), ('chosen', lambda _, mask, *more: np.zeros_like(mask))):
            with self.subTest(name), mock.patch.object(finer_edge, name, rule):
                self.assertEqual(edge_trial.tried(seen, seen), ([], False))


if __name__ == '__main__':
    unittest.main()
