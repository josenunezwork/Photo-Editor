"""Idle tile speculation checks: drives sam31Native.main() with stub models over a scripted stdin pipe.

Run with the native worker Python environment: `python3 -m pytest scripts/generalImageWorker/sam31Native_speculative_test.py`.
No checkpoint, model or photo is loaded; the encoder stub counts its calls and the pixels are synthetic.
"""

import base64
import hashlib
import json
import os
import queue
import sys
import threading
import time
import types
import unittest
from unittest import mock

import numpy as np
import torch
import sam31Native as native

TILE_SECONDS = 0.15


class Encoded:
    def __init__(self, height, width):
        self.height, self.width = height, width


class CountingEncoder:
    """Stands in for ImageEncoder: records every call as ('photo' | 'tile', start, end)."""
    name = 'mps'

    def __init__(self, photo_shape, tile_seconds):
        self.photo_shape, self.tile_seconds = photo_shape, tile_seconds
        self.calls, self.lock = [], threading.Lock()
        self.tile_started = threading.Event()

    def __call__(self, image):
        kind = 'photo' if image.shape[:2] in self.photo_shape else 'tile'
        started = time.perf_counter()
        if kind == 'tile':
            self.tile_started.set()
            time.sleep(self.tile_seconds)
        with self.lock:
            self.calls.append((kind, started, time.perf_counter()))
        return Encoded(*image.shape[:2])

    def count(self, kind=None, after=0.0):
        with self.lock:
            return sum(1 for call in self.calls if (kind is None or call[0] == kind) and call[1] >= after)


def pattern_masks(encoded, count):
    # Deterministic per-encoding masks so a tile mix-up changes the serialized reply.
    masks = torch.full((1, count, 8, 8), -1.0)
    for index in range(count):
        masks[0, index, (encoded.height + index) % 8:, :(encoded.width + 3 * index) % 8 + 1] = 1.0
    return masks


class Detector:
    def __init__(self):
        self.texts = []

    def encode_exemplars(self, encoded, text):
        self.texts.append((text, time.perf_counter()))
        return text

    def generate_detections(self, encoded, exemplars):
        # The full photo finds nothing above 0.5, so the adaptive pass runs; each tile finds one confident instance.
        is_tile = encoded.width < self.photo_width
        scores = torch.tensor([[0.8 if is_tile else 0.3, 0.1]])
        return pattern_masks(encoded, 2), None, scores, None


class Interactive:
    def encode_prompts(self, boxes, foreground, background):
        return None

    def generate_masks(self, encoded, prompts):
        return pattern_masks(encoded, 4), torch.tensor([[0.9, 0.8, 0.7, 0.6]])


class Core:
    def __init__(self, detector):
        self.detector, self.interactive = detector, Interactive()

    def to(self, **_):
        return self

    def get_detector_context(self):
        return self.detector

    def get_interactive_context(self):
        return self.interactive


def source(width, height, seed=1):
    rgba = np.random.default_rng(seed).integers(0, 256, size=(height, width, 4), dtype=np.uint8).tobytes()
    return {'width': width, 'height': height, 'sha256': hashlib.sha256(rgba).hexdigest(), 'rgbaBase64': base64.b64encode(rgba).decode('ascii')}


def prewarm(src):
    return {'version': native.VERSION, 'requestId': 'photo-warmup', 'source': src, 'mode': 'interactive', 'prompts': {'foreground': [[0.5, 0.5]], 'background': [], 'box': None}}


def text_query(src, request_id='q1', text='crumbs'):
    ref = {key: src[key] for key in ('sha256', 'width', 'height')}
    return {'version': native.VERSION, 'requestId': request_id, 'source': {'sourceRef': ref}, 'mode': 'text', 'text': text}


class Child:
    """main() on a thread: stdin is a real pipe, stdout lines arrive on a queue."""

    def __init__(self, photo_shapes, speculate=True, tile_seconds=TILE_SECONDS):
        self.encoder = CountingEncoder(photo_shapes, tile_seconds)
        self.detector = Detector()
        self.detector.photo_width = max(width for _, width in photo_shapes)
        self.replies = queue.Queue()
        read_fd, self.write_fd = os.pipe()
        self.stdin = os.fdopen(read_fd, 'r')
        child = self

        class Out:
            def write(self, text):
                for line in text.splitlines():
                    if line:
                        child.replies.put(json.loads(line))

            def flush(self):
                pass

        fake = types.ModuleType('muggled_sam.v3p1_sam.make_sam_v3p1')
        fake.make_samv3p1_from_state_dict = None
        patches = [
            mock.patch.object(sys, 'argv', ['sam31Native.py', '--checkpoint', '/c.pt', '--code-root', '/code']),
            mock.patch.object(sys, 'stdin', self.stdin),
            mock.patch.object(sys, 'stdout', Out()),
            mock.patch.dict(sys.modules, {'muggled_sam': types.ModuleType('muggled_sam'), 'muggled_sam.v3p1_sam': types.ModuleType('muggled_sam.v3p1_sam'), 'muggled_sam.v3p1_sam.make_sam_v3p1': fake}),
            mock.patch.object(torch.backends.mps, 'is_available', lambda: True),
            mock.patch.object(native, 'checkpoint_sha256', lambda path: native.CHECKPOINT),
            mock.patch.object(native, 'load_core', lambda checkpoint, make: Core(self.detector)),
            mock.patch.object(native, 'ImageEncoder', lambda core, interactive, checkpoint: self.encoder),
            mock.patch.object(native, 'warm', lambda *args: None),
            mock.patch.object(native, 'synchronize', lambda: None),
            mock.patch.object(native, 'SPECULATION_GRACE_S', 0, create=True),
        ]
        if not speculate:
            patches.append(mock.patch.object(native, 'speculate_tiles', lambda *args: 0, create=True))
        self.patches = patches

    def __enter__(self):
        for patch in self.patches:
            patch.start()
        self.path = list(sys.path)
        self.thread = threading.Thread(target=native.main, daemon=True)
        self.thread.start()
        assert self.reply()['kind'] == 'ready'
        return self

    def __exit__(self, *exc):
        os.close(self.write_fd)
        self.thread.join(5)
        for patch in reversed(self.patches):
            patch.stop()
        sys.path[:] = self.path
        self.stdin.close()

    def send(self, request):
        sent = time.perf_counter()
        os.write(self.write_fd, (json.dumps(request, separators=(',', ':')) + '\n').encode())
        return sent

    def reply(self):
        return self.replies.get(timeout=10)

    def idle_until(self, tiles, timeout=3.0):
        deadline = time.perf_counter() + timeout
        while self.encoder.count('tile') < tiles and time.perf_counter() < deadline:
            time.sleep(0.01)
        time.sleep(0.05)


def without_encode_ms(reply):
    # Everything but the timings is compared byte for byte; the elapsedMs field shape (keys, order) is kept.
    reply = json.loads(json.dumps(reply))
    reply['elapsedMs'] = {key: 'ms' for key in reply['elapsedMs']}
    return json.dumps(reply, separators=(',', ':'))


def reference_reply(width, height, request, seed=1):
    # The same query on a child that never speculates: main's request path, tiles encoded inside the query.
    src = source(width, height, seed)
    with Child([(height, width)], speculate=False) as child:
        child.send(prewarm(src)); child.reply()
        child.send(request)
        return child.reply()


class IdleTileSpeculation(unittest.TestCase):
    def test_idle_encodes_tiles_and_tiling_query_makes_no_encoder_calls(self):
        src = source(1000, 40)
        with Child([(40, 1000)]) as child:
            child.send(prewarm(src)); child.reply()
            child.idle_until(4)
            self.assertEqual(child.encoder.count('tile'), 4, 'idle speculation encodes the four tiles')
            sent = child.send(text_query(src))
            reply = child.reply()
            self.assertEqual(child.encoder.count(after=sent), 0, 'the tiling query reads cache tiles (main: 4 encodes)')
            self.assertEqual(reply['elapsedMs']['encode'], 0.0)
        self.assertEqual(without_encode_ms(reply), without_encode_ms(reference_reply(1000, 40, text_query(src))))
        self.assertGreater(reply['detectedCount'], 0)

    def test_input_mid_speculation_waits_at_most_one_tile(self):
        src = source(1000, 40)
        with Child([(40, 1000)], tile_seconds=0.3) as child:
            child.send(prewarm(src)); child.reply()
            self.assertTrue(child.encoder.tile_started.wait(3))
            sent = child.send(text_query(src))
            reply = child.reply()
            served = next(at for text, at in child.detector.texts if text == 'crumbs')
            # Speculation stops after the tile in flight; the query encodes only the remaining tiles itself.
            self.assertEqual(child.encoder.count('tile'), 4)
            self.assertLessEqual(served - sent, 0.3 + 0.2, 'request waited at most one speculative tile')
            speculative = [call for call in child.encoder.calls if call[0] == 'tile' and call[1] < sent]
            self.assertEqual(len(speculative), 1)
            self.assertGreater(reply['elapsedMs']['encode'], 0.0)
        self.assertEqual(without_encode_ms(reply), without_encode_ms(reference_reply(1000, 40, text_query(src))))

    def test_new_photo_drops_partial_tiles(self):
        first, second = source(1000, 40, seed=1), source(1000, 40, seed=2)
        with Child([(40, 1000)], tile_seconds=0.3) as child:
            child.send(prewarm(first)); child.reply()
            self.assertTrue(child.encoder.tile_started.wait(3))
            child.send(prewarm(second)); child.reply()
            child.idle_until(5)
            sent = child.send(text_query(second))
            reply = child.reply()
            self.assertEqual(child.encoder.count(after=sent), 0)
            self.assertEqual(child.encoder.count('tile'), 5, 'one dropped tile of the first photo, four of the second')
        self.assertEqual(without_encode_ms(reply), without_encode_ms(reference_reply(1000, 40, text_query(second), seed=2)))

    def test_photo_at_or_under_tile_threshold_never_speculates(self):
        src = source(native.TILE_MIN_LONG_SIDE, 40)
        with Child([(40, native.TILE_MIN_LONG_SIDE)]) as child:
            child.send(prewarm(src)); child.reply()
            time.sleep(0.3)
            child.send(text_query(src)); child.reply()
            time.sleep(0.3)
            self.assertEqual(child.encoder.count('tile'), 0)
            self.assertEqual(child.encoder.count('photo'), 1)

    def test_stdin_lines_idle_check_sees_buffered_and_partial_lines(self):
        read_fd, write_fd = os.pipe()
        idle_calls = []
        lines = native.StdinLines(read_fd, lambda waiting: idle_calls.append(waiting(0)))
        os.write(write_fd, b'{"a":1}\n{"b":2}\n{"c"')
        iterator = iter(lines)
        self.assertEqual(next(iterator), '{"a":1}\n')
        # The second line is already in the reader's buffer: no fd data, yet the idle check must report it waiting.
        self.assertTrue(lines.waiting(0))
        self.assertEqual(next(iterator), '{"b":2}\n')
        self.assertTrue(lines.waiting(0), 'a partial line counts as waiting')
        os.write(write_fd, b':3}\n')
        self.assertEqual(next(iterator), '{"c":3}\n')
        # Idle is offered only with an empty reader buffer, and there every offer so far saw the arriving bytes.
        self.assertTrue(all(idle_calls))
        offered = len(idle_calls)
        os.close(write_fd)
        self.assertEqual(list(iterator), [])
        self.assertEqual(idle_calls[offered:], [True], 'EOF counts as waiting, so shutdown is not delayed past one tile')
        os.close(read_fd)


if __name__ == '__main__':
    unittest.main()
