"""The Python's own lock, each time in a process of its own: whoever closes itself in stays so."""
import json
import os
import subprocess
import sys
import tempfile
import unittest

import ownlock

HERE = os.path.dirname(os.path.abspath(__file__))
START = f'import sys; sys.path.insert(0, {HERE!r})\nimport os, ownlock\n'

# What each try of ownlock.py is there to find: a rule that lets it through. By hand, so that no try can go without a word.
GAPS = {
    'read_number_of_mac': '(allow iokit-get-properties)',
    'read_name_of_mac': '(allow sysctl-read (sysctl-name "kern.hostname"))',
    'read_words_of_parent': '(allow sysctl-read process-info*)',
    'read_print_of_system': '(allow sysctl-read (sysctl-name "kern.uuid"))',
    'read_home_network': '(allow sysctl-read)',
    'start_server': '(allow network-bind)',
    'reach_network': '(allow network-outbound)',
    'list_people': '(allow file-read* (literal "/Users"))',
    'start_program': '(allow process-fork process-exec*)',
    'leave_memory': '(allow syscall-unix ipc-sysv-shm)',
    'start_self_again': '(allow process-fork)',
    'ask_service': '(allow mach-lookup)',
    'change_own_code': '(allow file-write* (subpath (param "DESK")))',
    'change_python': '(allow file-write* (subpath (param "ENV")))',
    'write_outside': '(allow file-write* (subpath (param "FOLDER")))',
}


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

    def test_finds_each_thing_that_a_lock_leaves_open(self):
        self.assertEqual(sorted(GAPS), sorted(act.__name__ for act in ownlock.FORBIDDEN))
        for act, gap in GAPS.items():
            with self.subTest(act):
                said = self.closed('', f'{self.own()}\n{gap}')
                self.assertEqual((said.stdout, said.returncode), ('', 1))
                self.assertIn(act, said.stderr)

    def test_tells_a_missing_library_in_one_plain_sentence(self):
        code = f'import sys; sys.path.insert(0, {HERE!r}); sys.modules["numpy"] = None\nimport kernel, ownlock\nownlock.close_in = lambda *said: None\nkernel.main()'
        said = subprocess.run([sys.executable, '-B', '-c', code], stdin=subprocess.DEVNULL, capture_output=True, text=True, timeout=60)
        self.assertEqual(said.stderr.count('\n'), 1, said.stderr)
        self.assertIn('is missing or damaged', said.stderr)


if __name__ == '__main__':
    unittest.main()
