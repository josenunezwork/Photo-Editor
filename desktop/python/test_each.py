"""The same work for each photo of a folder: what one that stops costs the others. Run: desktop/python/test.sh"""
import contextlib
import io
import os
import tempfile
import time
import types
import unittest
from unittest import mock

import numpy as np

import cg
from cg import link

PLAIN = {f'{name}.png': np.full((20, 30, 4), (value, value, value, 255), np.uint8) for name, value in (('a', 40), ('b', 90), ('c', 140), ('d', 200))}


class Each(unittest.TestCase):
    def setUp(self):
        was, at = os.getcwd(), tempfile.TemporaryDirectory()
        os.chdir(at.name)
        self.addCleanup(at.cleanup)
        self.addCleanup(os.chdir, was)
        self.began = time.perf_counter()
        self.desk = types.SimpleNamespace(steps=[], cell=1, said={}, seconds=None, worked=lambda: time.perf_counter() - self.began, is_speaking=lambda: False)
        for one in (mock.patch.object(link, 'desk', self.desk), contextlib.redirect_stdout(io.StringIO())):
            one.__enter__()
            self.addCleanup(one.__exit__, None, None, None)

    def test_one_that_stops_is_left_and_nothing_of_it_is_handed_over(self):
        def work(one):
            os.makedirs('steps', exist_ok=True)
            cg.save(one.img, f'first-{one.name}')
            with open(f'steps/{one.name}.txt', 'w') as file:
                file.write('half')
            if one.name == 'b.png':
                raise ValueError('operands could not be broadcast')
            return one.img[:10, :10]
        made = cg.each(PLAIN, work)
        self.assertEqual([one.name for one in made], ['a.png', 'c.png', 'd.png'])
        self.assertEqual([(one.name, one.why) for one in made.left], [('b.png', 'the program stopped at it')])
        self.assertEqual([os.path.exists(name) for name in ('first-b.png', 'steps/b.png.txt', 'first-a.png', 'steps/a.png.txt')], [False, False, True, True])

    def test_what_an_earlier_step_saved_of_it_goes_too(self):
        cg.each(PLAIN, lambda one: cg.save(one.img, f'card-{one.name}') or f'card-{one.name}')
        def second(one):
            assert one.name != 'c.png'
            return one.img
        cg.each(PLAIN, second)
        self.assertEqual([os.path.exists(f'card-{name}') for name in PLAIN], [True, True, False, True])

    def test_a_wrong_program_ends_at_once(self):
        for work, kind, most in ((lambda one: nothing, NameError, 1), (lambda one: one.img + 'x', Exception, 3), (lambda one: None, cg.WrongCall, 3)):
            seen = []
            with self.assertRaises(kind):
                cg.each({f'{n}.png': PLAIN['a.png'] for n in range(9)}, lambda one: seen.append(one.name) or work(one))
            self.assertEqual(len(seen), most)
        with self.assertRaises(cg.WrongCall):
            cg.each(PLAIN, lambda one: cg.finish(one.img, 'Done.'))
        self.assertNotIn('finished', self.desk.said)

    def test_where_none_was_finished_it_ends_with_what_stopped_it(self):
        def work(one):
            raise cg.NothingFound(f'nothing was found in {one.name}')
        with self.assertRaises(cg.NothingFound):
            cg.each(PLAIN, work)

    def test_one_that_never_ends_costs_the_others_nothing_and_no_time_is_named(self):
        self.desk.seconds = 1
        def work(one):
            while one.name == 'b.png':
                pass
            return one.img
        made = cg.each(PLAIN, work)
        self.assertEqual([[one.name for one in made], made.left[0].name, 'too long' in made.left[0].why], [['a.png', 'c.png', 'd.png'], 'b.png', True])
        self.desk.seconds = 0.5
        self.began = time.perf_counter()
        late = cg.each(PLAIN, lambda one: time.sleep(0.15) or one.img)
        self.assertEqual([len(late) + len(late.left), {one.why for one in late.left} <= {'there was no time left for it', 'the work on it took too long and was stopped'}, 1 <= len(late) < 4], [4, True, True])

    def test_it_is_never_stopped_in_the_middle_of_a_message_to_the_app(self):
        self.desk.seconds, until = 0.4, time.perf_counter() + 0.5
        self.desk.is_speaking = lambda: time.perf_counter() < until
        made = cg.each({'a.png': PLAIN['a.png'], 'b.png': PLAIN['b.png']}, lambda one: one.name == 'a.png' and time.sleep(0.45) or one.img)
        self.assertEqual(made[0].name, 'a.png')


if __name__ == '__main__':
    unittest.main()
