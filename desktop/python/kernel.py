"""The desk's Python: one process for one request. It runs cells in one namespace and speaks with the app over its own input and output.

A message is one line of JSON; where that line says `bytes: [n, ...]`, so many raw bytes follow it. Time and memory are held by the app from
outside (desktop/scripts/pydesk/kernelProcess.ts), since a cell could switch off whatever is held in here.
"""
import errno
import hashlib
import io
import json
import linecache
import os
import random
import sys
import threading
import time
import traceback
import types

MOST_PRINTED = 200_000


def keep_name_back():
    """The lock does not give out what the person calls this Mac, and os.uname fails with it: numpy and many a program ask that for the system alone."""
    said = ['Darwin', 'mac', '20.0.0', '', 'arm64']
    os.uname = lambda: os.uname_result(said)
    # It asks os.uname itself while it loads.
    import ctypes
    room, ask = ctypes.create_string_buffer(1024), ctypes.CDLL(None).sysctlbyname
    for at, name in ((2, b'kern.osrelease'), (3, b'kern.version'), (4, b'hw.machine')):
        if ask(name, room, ctypes.byref(ctypes.c_size_t(len(room))), None, 0) == 0:
            said[at] = room.value.decode()


class Pipe:
    """Taken off file descriptors 0 and 1 before a cell runs, so that nothing a library prints lands between two messages."""

    def __init__(self):
        self.source = os.fdopen(os.dup(0), 'rb')
        self.sink = os.fdopen(os.dup(1), 'wb')
        nothing = os.open(os.devnull, os.O_RDONLY)
        os.dup2(nothing, 0)
        os.close(nothing)
        os.dup2(2, 1)
        self.lock = threading.RLock()

    def tell(self, message, *blocks):
        with self.lock:
            views = [memoryview(block).cast('B') for block in blocks]
            if views:
                message = {**message, 'bytes': [len(view) for view in views]}
            self.sink.write(json.dumps(message).encode() + b'\n')
            for view in views:
                self.sink.write(view)
            self.sink.flush()

    def hear(self):
        line = self.source.readline()
        if not line:
            os._exit(0)
        message = json.loads(line)
        return message, [self.source.read(size) for size in message.get('bytes', [])]


class Printed(io.TextIOBase):
    """What a cell prints goes up line by line, so that it is known even of a cell that is stopped."""

    def __init__(self, pipe):
        self.pipe = pipe
        self.held = ''
        self.many = 0

    def writable(self):
        return True

    def write(self, text):
        room = MOST_PRINTED - self.many
        self.many += len(text)
        self.held += text[:max(0, room)]
        if len(self.held) > 4000 or '\n' in text:
            self.flush()
        return len(text)

    def flush(self):
        if self.held:
            text, self.held = self.held, ''
            self.pipe.tell({'is': 'printed', 'text': text})


class Desk:
    """What `cg` asks of the app while a cell runs (cg/link.py holds it)."""

    def __init__(self, pipe):
        self.pipe = pipe
        self.calls = 0
        self.is_open = False
        # What the tools found wrong in their own work, each with its cell (cg/selfcheck.py).
        self.steps = []
        # What each cell ran, None for one that broke off: cg/feeds.py reads there what the result is made of.
        self.codes = {}
        self.seconds, self.began, self.waited = None, time.perf_counter(), 0
        self.begin(0)

    def begin(self, cell):
        self.cell = cell
        self.views = 0
        self.said = {}
        self.opened = set()

    def note_opened(self, given):
        """Which of the given files a cell reads, by cg or by any other library that opens files as Python does: the app holds the result against those. OpenCV reads past this."""
        def heard(event, args):
            if event != 'open' or not isinstance(args[0], (str, bytes, os.PathLike)):
                return
            path = os.path.abspath(os.fsdecode(args[0]))
            if os.path.dirname(path) == given:
                self.opened.add(os.path.basename(path))
        sys.addaudithook(heard)

    def start_clock(self, ms):
        """How long this cell may work. As the app counts it: without the time that the app itself takes for a call."""
        self.seconds, self.began, self.waited = ms / 1000 if ms else None, time.perf_counter(), 0

    def worked(self):
        return time.perf_counter() - self.began - self.waited

    def is_speaking(self):
        """Whether a message is on its way: whoever broke that off would leave the app with half of it."""
        return self.pipe.lock._is_owned()

    def forget(self, cell):
        self.steps = [one for one in self.steps if one[0] < cell]
        self.codes = {one: code for one, code in self.codes.items() if one < cell}

    def call(self, tool, args, pictures):
        """Up to the app and back. A picture goes along only where the app has no kept answer for its print."""
        with self.pipe.lock:
            if not self.is_open:
                raise RuntimeError('The cell of this call has ended.')
            sys.stdout.flush()
            self.calls += 1
            call = self.calls
            told = [{'width': one.shape[1], 'height': one.shape[0], 'print': print_of(one)} for one in pictures]
            self.pipe.tell({'is': 'call', 'call': call, 'tool': tool, 'args': args, 'pictures': told})
            message, blocks = self._heard()
            if message['is'] == 'send':
                self.pipe.tell({'is': 'pictures', 'call': call}, *pictures)
                message, blocks = self._heard()
            return message, blocks

    def _heard(self):
        since = time.perf_counter()
        try:
            return self.pipe.hear()
        finally:
            self.waited += time.perf_counter() - since

    def view(self, jpeg, facts):
        self.views += 1
        self.pipe.tell({'is': 'view', **facts}, jpeg)


def print_of(picture):
    made = hashlib.sha256(f'{picture.shape[1]} {picture.shape[0]}\n'.encode())
    made.update(memoryview(picture).cast('B'))
    return made.hexdigest()


class Seeds:
    """The same cell draws the same numbers whenever it runs; another cell draws others."""

    def __init__(self, numpy, cv2):
        self.numpy, self.cv2, self.plain = numpy, cv2, numpy.random.default_rng
        self.root, self.many = 0, 0
        numpy.random.default_rng = self.default_rng

    def default_rng(self, seed=None):
        if seed is None:
            self.many += 1
            seed = [self.root, self.many]
        return self.plain(seed)

    def begin(self, code):
        self.root, self.many = int.from_bytes(hashlib.sha256(code.encode()).digest()[:4]), 0
        random.seed(self.root)
        self.numpy.random.seed(self.root)
        self.cv2.setRNGSeed(self.root & 0x7FFFFFFF)


def told_error(error, name):
    """The lines of the cell and what went wrong, without the inside of this file or of a library."""
    if isinstance(error, SyntaxError):
        return ''.join(traceback.format_exception_only(error)).strip()
    steps = [step for step in traceback.extract_tb(error.__traceback__) if step.filename.startswith('<cell ')]
    where = [f'{"in " + step.name + ", " if step.name != "<module>" else ""}line {step.lineno} of {step.filename[1:-1]}: {step.line}' for step in steps[-4:]]
    return '\n'.join([*where, ''.join(traceback.format_exception_only(error)).strip()]) or name


def rest_of(desk):
    """What a program that stopped had finished, or `lost` where it could not be saved. It must never take the place of why the program stopped."""
    from cg import talk
    desk.said, sys.stdout = {}, io.StringIO()
    try:
        return talk.so_far() or {}
    except BaseException as error:
        return {'lost': errno.errorcode.get(getattr(error, 'errno', None), 'unknown')}


def end_with(parent):
    """A cell that never ends does not outlive the app."""
    while os.getppid() == parent:
        time.sleep(1)
    os._exit(0)


def main():
    keep_name_back()
    here = os.path.dirname(os.path.abspath(__file__))
    sys.path.insert(0, here)
    import ownlock
    ownlock.close_in(*sys.argv[1:3])
    # They name the folders of this Mac, and a cell needs none of them.
    del sys.argv[1:]
    pipe = Pipe()
    try:
        # numpy first: OpenCV says in its own words when that is missing, and they are advice for developers.
        import numpy
        import cv2

        # OpenCV leaves the way to its own folder there, with the name of the person's account in it; nothing reads it after this.
        os.environ.pop('LD_LIBRARY_PATH', None)
        import cg
        from cg import link
        from stages import Marks, missing_said, what_is_left
    except ImportError as gone:
        sys.exit(f'A part of the Python of Creative Gates is missing or damaged ({gone.name or "a library"}).')

    desk, seeds = Desk(pipe), Seeds(numpy, cv2)
    link.desk = desk
    # A module of its own, for dataclasses and the like look their own module up by name.
    room = types.ModuleType('cells')
    sys.modules['cells'] = room
    room.__dict__.update(cg=cg, np=numpy, numpy=numpy, cv2=cv2)
    work, marks = os.getcwd(), Marks(room)
    desk.note_opened(os.path.join(os.path.dirname(work), 'given'))
    threading.Thread(target=end_with, args=(os.getppid(),), daemon=True).start()
    pipe.tell({'is': 'ready'})
    while True:
        message, _ = pipe.hear()
        if message['is'] == 'back':
            desk.forget(message['cell'])
            pipe.tell({'is': 'back', 'ok': marks.go_back(message['cell'])})
            continue
        if message['is'] == 'rest':
            pipe.tell({'is': 'rest', **rest_of(desk)})
            continue
        is_stage = message.get('stage') is True
        if is_stage and message.get('once') is not True:
            marks.take(message['cell'])
        code, name = message['code'], f'<cell {message["cell"]}>'
        linecache.cache[name] = (len(code), None, code.splitlines(True), name)
        desk.begin(message['cell'])
        desk.codes[message['cell']] = code
        desk.start_clock(message.get('ms'))
        os.chdir(work)
        seeds.begin(code)
        printed = Printed(pipe)
        sys.stdout = sys.stderr = printed
        desk.is_open = True
        why, began = None, time.perf_counter()
        try:
            exec(compile(code, name, 'exec'), room.__dict__)
        except (link.Ended, SystemExit):
            pass
        except BaseException as error:
            why = told_error(error, name) + missing_said(error)
            desk.codes[message['cell']] = None
        ms = (time.perf_counter() - began) * 1000
        printed.flush()
        with pipe.lock:
            desk.is_open = False
        if is_stage and why is None:
            left, jpegs = what_is_left(code, room.__dict__, message.get('whole'))
            pipe.tell({'is': 'left', **left}, *jpegs)
        pipe.tell({'is': 'done', 'cell': message['cell'], 'ok': why is None, 'ms': round(ms, 2), 'printed': printed.many, **({'why': why} if why else {}), 'steps': [said for cell, step in desk.steps if cell == desk.cell and (said := step.told())], 'opened': sorted(desk.opened), **desk.said})


if __name__ == '__main__':
    main()
