"""The same work for each photo of a folder: what one that stops costs the others. Run: desktop/python/test.sh"""
import contextlib
import io
import json
import os
import tempfile
import time
import types
import unittest
from unittest import mock

import numpy as np

import cg
from cg import link, selfcheck, sets, talk
from test_missing_parts import ground, mug, photo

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
        for work, kind, most in ((lambda one: nothing, NameError, 1), (lambda one: one.img + 'x', Exception, 5), (lambda one: None, cg.WrongCall, 5)):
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
        self.desk.seconds, self.began, speaking, checked = 0.4, time.perf_counter(), True, 0
        def is_speaking():
            nonlocal checked
            checked += 1
            return speaking
        self.desk.is_speaking = is_speaking
        def work(one):
            nonlocal speaking
            if one.name == 'a.png':
                deadline = time.perf_counter() + 2.0
                while checked < 2 and time.perf_counter() < deadline:
                    time.sleep(0.02)
                return one.img
            speaking = False
            return one.img
        made = cg.each({'a.png': PLAIN['a.png'], 'b.png': PLAIN['b.png']}, work)
        self.assertGreaterEqual(checked, 2)
        self.assertEqual(made[0].name, 'a.png')

    def handed_over(self, made):
        with self.assertRaises(link.Ended):
            cg.finish(made, 'Done.')
        return self.desk.said['finished']

    def test_what_is_to_be_looked_at_stays_said_to_the_end(self):
        some = cg.photos({f'{n:03d}.png': PLAIN['a.png'] for n in range(150)})
        for one in some:
            one.doubt = f'a part of the thing in it seems to be left out of the mask at the right, number {one.name}'
        made = cg.each(cg.each(some, lambda one: one.img[:10]), lambda one: one.img[:5])
        self.assertEqual([one.name for one in made if not one.doubt], [])
        sheet, saved = cg.sheet(made, columns=12, gutter=4, names=False, width=330), cg.each(made[:3], lambda one: cg.save(one.img, f'card-{one.name}') or f'card-{one.name}')
        for result, names in ((made, some), (sheet, some), (sheet[:50], some), (made[7], some[7:8]), (made[7].img, some), (saved, some[:3])):
            note = self.handed_over(result)['note']
            self.assertEqual([one.name for one in some if one.name in note], [one.name for one in names])
        self.assertRegex(self.handed_over(made[:2])['note'], r'^Done\. Look at: 000\.png \(a part of .*\); 001\.png \(a part')

    def test_a_cut_out_that_is_right_after_all_is_not_told(self):
        one = cg.photos(PLAIN)[0]
        one.doubt, cut = 'a part may be missing', one.img.copy()
        cut[:5, ..., 3] = 0
        one.img = cut
        self.assertNotIn('Look at', self.handed_over(one)['note'])

    def test_a_cut_out_that_is_not_sure_is_told_in_look_at_without_a_desk_step(self):
        mask = mug()
        img = photo(ground(), mask)
        mask_bytes = (mask * 255).astype(np.uint8).tobytes()
        answers = iter([
            {'sure': False, 'why': 'Give a closer box.'},
            {'sure': True, 'why': ''},
            {'sure': False, 'why': ''},
        ])
        def call(tool, *_):
            if tool == 'edge':
                return {'ok': True, 'value': {'by': 'mask', 'why': '', 'isPassing': False}}, []
            return {'ok': True, 'value': next(answers)}, [mask_bytes]
        self.desk.call = call
        made = cg.each({'doubtful.png': img, 'clean.png': img}, lambda one: cg.cutout(one.img))
        self.assertEqual([one.name for one in made], ['doubtful.png', 'clean.png'])
        self.assertIn('Give a closer box', made[0].doubt)
        self.assertEqual(made[1].doubt, '')
        note = self.handed_over(made)['note']
        self.assertIn('Look at:', note)
        self.assertIn('doubtful.png (Give a closer box)', note)
        self.assertNotIn('clean.png', note.split('Look at:', 1)[1])
        self.assertEqual([step for _, step in self.desk.steps if isinstance(step, selfcheck.Step)], [])
        blank = cg.each({'blank.png': img}, lambda one: cg.cutout(one.img))
        self.assertIn('the cut-out is not sure', blank[0].doubt)
        blank_note = self.handed_over(blank)['note']
        self.assertIn('Look at: blank.png (the cut-out is not sure)', blank_note)
        self.assertEqual([step for _, step in self.desk.steps if isinstance(step, selfcheck.Step)], [])

    def test_photos_that_save_under_one_name_are_told_with_both_names(self):
        def work(one):
            name = 'card.png' if one.name in 'a.png c.png' else f'card-{one.name}'
            return cg.save(one.img, name) or name
        made = cg.each(PLAIN, work)
        self.assertEqual([list(made), [one.name for one in made.left]], [['card-b.png', 'card.png', 'card-d.png'], ['a.png']])
        fault, = [step for _, step in self.desk.steps if step.faults]
        self.assertRegex(fault.told()['why'], 'card.png was saved for a.png, c.png')
        self.assertRegex(self.handed_over(made)['note'], 'Left out: a.png: c.png was saved under the same name')

    def test_a_list_that_all_photos_write_costs_none_of_them(self):
        def work(one):
            cg.save(one.img, f'card-{one.name}')
            if one.name != 'c.png':
                with open('list.csv', 'a') as file:
                    file.write(one.name)
            assert one.name != 'd.png', 'the sole is cut'
            return [f'card-{one.name}', 'list.csv']
        made = cg.each(PLAIN, work)
        self.assertEqual([[one.name for one in made.left], [step for _, step in self.desk.steps if step.faults]], [['d.png'], []])
        self.assertEqual(sorted(self.handed_over(made)['files']), ['card-a.png', 'card-b.png', 'card-c.png', 'list.csv'])

    def test_a_text_that_each_photo_writes_anew_is_told_and_one_that_grows_is_not(self):
        rows = []
        def write(name, text, how='w'):
            with open(name, how) as file:
                file.write(text)
        def work(one):
            rows.append(f'{one.name},{len(one.name) + len(rows)}')
            write('last.csv', f'name,price\n{rows[-1]}\n')
            write('steps.txt', f'{len(rows)} photos, {len(PLAIN) - len(rows)} to do')
            write('mended.csv', rows[-1])
            write('added.csv', f'{rows[-1]}\n', 'a')
            write('whole.csv', '\n'.join([f'{len(rows)} photos', *rows, f'mean {len(rows) / 7}']))
            write('whole.json', json.dumps({'last': rows[-1], 'photos': rows}))
            write('how.json', '{"ground": "#ffffff"}')
            write('tmp.txt', one.name)
            assert one.name != 'd.png', 'the sole is cut'
            return one.img
        made = cg.each(PLAIN, work)
        self.assertEqual([one.name for one in made.left], ['d.png'])
        self.assertEqual([step for _, step in self.desk.steps if step.faults], [])
        self.assertEqual([step for _, step in self.desk.steps if step.told()], [])
        # What the program puts right behind it is right.
        write('mended.csv', '\n'.join(rows))
        note = self.handed_over(made)['note']
        self.assertIn('last.csv no longer has what was written there for a.png; b.png; c.png: the file was written anew', note)
        for name, is_told in (('mended.csv', False), ('steps.txt', False), ('added.csv', False), ('whole.csv', False), ('whole.json', False), ('how.json', False), ('tmp.txt', False)):
            self.assertEqual(name in note, is_told, name)

    def test_what_was_finished_before_a_stop_is_there_and_says_that_nobody_checked_it(self):
        self.assertIsNone(talk.so_far())
        small = cg.each(PLAIN, lambda one: one.img[:10])
        def card(one):
            cg.save(one.img, f'card-{one.name}')
            cg.save(one.img, f'tmp-{one.name}')
            with open('list.csv', 'a') as file:
                file.write(one.name)
            assert one.name != 'c.png', 'the sole is cut'
            return f'card-{one.name}'
        cards = cg.each(small, card)
        cg.save(PLAIN['a.png'], 'half-done.png')
        rest = talk.so_far()
        self.assertEqual(rest['files'], ['card-a.png', 'card-b.png', 'card-d.png'])
        self.assertRegex(rest['note'], 'nobody has checked.*Not among them.*: list.csv.*Left out: c.png: what was made of it')
        # A later step that stops at all of them takes nothing of it away.
        with self.assertRaises(NameError):
            cg.each(cards, lambda one: nothing)
        self.assertEqual(talk.so_far()['files'], rest['files'])
        # What a later step wrote over is not what was finished.
        cg.save(PLAIN['b.png'], 'card-b.png')
        rest = talk.so_far()
        self.assertEqual(rest['files'], ['card-a.png', 'card-d.png'])
        self.assertRegex(rest['note'], 'Not among them.*: card-b.png; list.csv')
        # Pictures that were never saved are there under the names of their photos.
        cg.each(cards, lambda one: one.img[:5])
        self.assertEqual(talk.so_far()['files'], ['card-a.png', 'card-b.png', 'card-d.png'])
        self.assertEqual(cg.open('card-a.png').shape[0], 5)

    def test_a_file_of_an_earlier_step_goes_out_only_as_that(self):
        first = cg.each(PLAIN, lambda one: cg.save(one.img, f'card-{one.name}') or f'card-{one.name}')
        def again(one):
            assert one.name != 'b.png', 'the sole is cut'
            if one.name != 'c.png':
                cg.save(one.img[:5], f'card-{one.name}')
            return f'card-{one.name}'
        made = cg.each(PLAIN, again)
        self.assertEqual([list(made), [one.name for one in made.left]], [['card-a.png', 'card-d.png'], ['b.png', 'c.png']])
        said = self.handed_over([*dict.fromkeys([*first, *made])])
        self.assertEqual(sorted(said['files']), [f'card-{name}' for name in PLAIN])
        self.assertRegex(said['note'], r'The last step stopped at these, and they are the ones before it: b\.png \(.*sole is cut.*; c\.png \(')
        pictures = cg.each(PLAIN, lambda one: one.img)
        cg.each(pictures, again)
        self.assertRegex(self.handed_over(pictures)['note'], r'the ones before it: b\.png')

    def test_photos_of_one_name_are_counted_by_their_place(self):
        path = cg.photos(PLAIN)[0]._path
        def work(one):
            assert one.label != 'a.png (number 2 of that name)'
            cg.save(one.img, f'{one.label}.png')
            return f'{one.label}.png'
        made = cg.each([sets.Photo('a.png', path) for _ in range(3)], work)
        said = self.handed_over(made)
        self.assertEqual([len(said['files']), 'Left out: a.png (number 2 of that name)' in said['note']], [2, True])

    def test_three_of_one_kind_at_the_start_do_not_end_the_folder(self):
        many, tried = {f'{n}.png': PLAIN['a.png'] for n in range(9)}, []
        def work(one):
            tried.append(one.name)
            if one.name < '3':
                raise ValueError('no handle here')
            return one.img
        self.assertEqual([one.name for one in cg.each(many, work)], [f'{n}.png' for n in range(3, 9)])
        self.assertEqual([tried[:5], len(tried)], [['0.png', '1.png', '2.png', '8.png', '6.png'], 9])


if __name__ == '__main__':
    unittest.main()
