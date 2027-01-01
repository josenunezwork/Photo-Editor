"""The guide tells all that cg can do, whole, to whoever writes a program. Run: desktop/python/test.sh"""
import inspect
import sys
import types
import unittest
from unittest import mock

import cg
from cg.layers import Doc
from guide import guide


def whole(function):
    return '\n'.join(f'  {line}' for line in inspect.getdoc(function).splitlines())


class Guide(unittest.TestCase):
    def test_it_holds_every_function_with_the_whole_of_its_help(self):
        def functions(package, name):
            return [(f'{name}.{one}', getattr(package, one)) for one in package.__all__ if inspect.isfunction(getattr(package, one))]
        every = functions(cg, 'cg') + functions(cg.check, 'cg.check') + [(f'doc.{one}', getattr(Doc, one)) for one in ('add', 'group', 'save')]
        self.assertGreater(len(every), 30)
        for written in (guide(cg), guide(cg, True)):
            self.assertEqual([name for name, one in every if f'\n{name}(' not in written or whole(one) not in written], [])

    def test_a_function_that_comes_is_told_and_none_makes_the_others_shorter(self):
        def many(count):
            made, part = types.ModuleType('cg'), types.ModuleType('cg.things')
            made.__all__ = [f'tool{n}' for n in range(count)]
            for name in made.__all__:
                exec(f'def {name}(img, mask=None):\n    """cg.{name}(img, mask) -> a picture.\n    {"More of it. " * 40}The end."""', made.__dict__)
            exec('class Tool0:\n    def add(self, one):\n        """tool0.add(one) puts one more in."""\nTool0.add.__name__ = "tool0.add"', part.__dict__)
            part.Tool0.__module__ = 'cg.things'
            with mock.patch.dict(sys.modules, {'cg.things': part}):
                return guide(made)
        written = many(200)
        self.assertEqual([written.count('The end.'), all(f'\ncg.tool{n}(img, mask=None)\n' in written for n in range(200))], [200, True])
        self.assertIn('\ntool0.add(one)\n  tool0.add(one) puts one more in.\n', written)

    def test_an_error_with_a_help_of_its_own_is_told_by_its_name(self):
        for written in (guide(cg), guide(cg, True)):
            self.assertIn(f'\ncg.NoFinder, an error\n  {inspect.getdoc(cg.NoFinder)}\n', written)

    def test_both_readers_are_told_the_same_of_pictures_and_of_cg(self):
        def middle(written, end):
            return written[written.index('What holds\n'):written.index(end)]
        self.assertEqual(middle(guide(cg), '\nHow to write\n'), middle(guide(cg, True), '\nStages\n'))


if __name__ == '__main__':
    unittest.main()
