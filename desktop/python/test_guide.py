"""The page tells whoever writes a program all that cg can do, and only what it can. Run: desktop/python/test.sh"""
import inspect
import re
import unittest
from unittest import mock

import cg
from cg.layers import Doc
from guide import guide


def taken(call):
    """How many values a call must have, and what it says of the others."""
    values = list(inspect.signature(call).parameters.values())
    return sum(one.default is one.empty for one in values if one.name != 'self'), {one.name: one.default for one in values if one.default is not one.empty}


class Guide(unittest.TestCase):
    pages = guide(cg), guide(cg, True)

    def test_every_call_on_the_page_is_there_with_these_options(self):
        calls = re.findall(r'(?:^|(?<=\. ))(cg|page)\.(\w+)\(((?:[^()"]|"[^"]*"|\([^()]*\))*)\)(?= ->|: a view| lays)', self.pages[0], re.M)
        self.assertGreater(len(calls), 20)
        for of, name, given in calls:
            with self.subTest(call=f'{of}.{name}'):
                room = {}
                exec(f'def said({given}): pass', room)
                self.assertEqual(taken(room['said']), taken(getattr(cg if of == 'cg' else Doc, name)))

    def test_all_that_the_package_gives_out_is_on_the_page(self):
        checks = next(line for line in self.pages[0].splitlines() if line.startswith('cg.check: ')).split(':')[1].split('.')[0].split(', ')
        self.assertEqual([one.strip() for one in checks], [one for one in cg.check.__all__ if inspect.isfunction(getattr(cg.check, one))])
        for page in self.pages:
            self.assertEqual([name for name in cg.__all__ if f'cg.{name}' not in page], [])

    def test_a_function_that_comes_is_told_by_the_first_paragraph_of_its_help(self):
        def bend(img):
            """cg.bend(img) -> the picture,
            bent.

            The rest comes with a wrong call."""
        with mock.patch.object(cg, 'bend', bend, create=True), mock.patch.object(cg, '__all__', [*cg.__all__, 'bend']):
            page = guide(cg)
        self.assertIn('\nMore\ncg.bend(img) -> the picture, bent.\n\nHow to write\n', page)

    def test_both_readers_are_told_the_same_of_pictures_and_of_cg(self):
        def middle(written, end):
            return written[written.index('What holds\n'):written.index(end)]
        self.assertEqual(middle(self.pages[0], '\nHow to write\n'), middle(self.pages[1], '\nStages\n'))


if __name__ == '__main__':
    unittest.main()
