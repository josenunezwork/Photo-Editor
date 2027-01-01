"""The Python's own lock, each time in a process of its own: whoever closes itself in stays so."""
import json
import os
import subprocess
import sys
import tempfile
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
START = f'import sys; sys.path.insert(0, {HERE!r})\nimport os, ownlock\n'


class OwnLock(unittest.TestCase):
    def closed(self, before, rules):
        with tempfile.TemporaryDirectory() as folder:
            folder = os.path.realpath(folder)
            work = os.path.join(folder, 'work')
            os.mkdir(work)
            places = json.dumps({'ENV': sys.prefix, 'PYTHON': sys.prefix, 'DESK': HERE, 'FOLDER': folder, 'WORK': work})
            path = os.path.join(folder, 'rules.sb')
            with open(path, 'w') as file:
                file.write(rules)
            code = f'{START}{before}\nownlock.close_in({path!r}, {places!r})\ntry: os.listdir("/Users"); print("open")\nexcept PermissionError: print("closed")'
            return subprocess.run([sys.executable, '-B', '-c', code], cwd=work, capture_output=True, text=True, timeout=60)

    def own(self):
        with open(os.path.join(HERE, 'ownlock.sb')) as file:
            return file.read()

    def test_lays_the_lock_though_every_try_was_refused(self):
        said = self.closed('ownlock.goes_through = lambda act: False', self.own())
        self.assertEqual(said.stdout.strip(), 'closed', said.stderr)

    def test_goes_no_further_where_macos_does_not_lay_it(self):
        said = self.closed('ownlock.goes_through = lambda act: False\nownlock.is_closed = iter([False, True]).__next__', '(version 1)(no such rule)')
        self.assertEqual((said.stdout, said.returncode), ('', 1))
        self.assertIn('does not hold', said.stderr)

    def test_goes_no_further_with_a_lock_that_leaves_one_thing_open(self):
        for rule in ('sysctl-read (sysctl-name "kern.uuid")', 'mach-lookup', 'network-outbound', 'iokit-get-properties'):
            said = self.closed('', f'{self.own()}\n(allow {rule})')
            self.assertEqual((rule, said.stdout, said.returncode), (rule, '', 1))

    def test_tells_a_missing_library_in_one_plain_sentence(self):
        code = f'import sys; sys.path.insert(0, {HERE!r}); sys.modules["numpy"] = None\nimport kernel, ownlock\nownlock.close_in = lambda *said: None\nkernel.main()'
        said = subprocess.run([sys.executable, '-B', '-c', code], stdin=subprocess.DEVNULL, capture_output=True, text=True, timeout=60)
        self.assertEqual(said.stderr.count('\n'), 1, said.stderr)
        self.assertIn('is missing or damaged', said.stderr)


if __name__ == '__main__':
    unittest.main()
