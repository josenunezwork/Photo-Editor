"""Deferred native LaMa checks; run with the native worker Python (torch), e.g. the SAM 3.1 venv:
<venv>/bin/python -m unittest scripts/generalImageWorker/lamaNative_test.py (GIMPSHOP_LAMA_WEIGHTS=<abs path> adds the model run).
Docker-vs-native pixel parity is measured on real weights outside the repository (see the lane receipt)."""

import base64
import json
import os
from pathlib import Path
import sys
import tempfile
import unittest

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
sys.path.insert(0, str(Path(__file__).resolve().parents[2] / 'runtime' / 'general-image-worker'))
import lamaNative as native  # noqa: E402
from lama_region import inpaint_region  # noqa: E402


class FakeModel:
    def predict(self, rgb, mask, device):
        out = rgb.copy()
        out[mask] = 77
        return out


def request(rgba, mask, request_id='t1'):
    h, w = mask.shape
    return json.dumps({'id': request_id, 'width': w, 'height': h, 'rgbaBase64': base64.b64encode(rgba.tobytes()).decode(),
                       'maskBase64': base64.b64encode((mask * 255).astype(np.uint8).tobytes()).decode()})


def tile(size=96):
    rgba = np.full((size, size, 4), 200, np.uint8)
    rgba[..., 3] = 255
    mask = np.zeros((size, size), bool)
    mask[30:60, 30:60] = True
    return rgba, mask


class LamaNativeTest(unittest.TestCase):
    def test_tampered_weights_are_refused_before_loading(self):
        with tempfile.NamedTemporaryFile(suffix='.safetensors') as handle:
            handle.write(b'\0' * 64)
            handle.flush()
            with self.assertRaisesRegex(ValueError, 'weights-digest'):
                native.load_weights(handle.name, 'cpu')

    def test_serve_writes_only_inside_the_mask(self):
        rgba, mask = tile()
        replies = []
        native.serve(FakeModel(), 'cpu', inpaint_region, [request(rgba, mask)], replies.append)
        self.assertEqual(replies[0]['kind'], 'pixels')
        out = np.frombuffer(base64.b64decode(replies[0]['rgbaBase64']), np.uint8).reshape(rgba.shape)
        self.assertTrue((out[mask][:, :3] == 77).all())
        self.assertTrue(np.array_equal(out[~mask], rgba[~mask]))
        self.assertGreater(replies[0]['peakRssBytes'], 0)

    def test_no_context_keeps_the_sandbox_refusal_text(self):
        rgba, mask = tile()
        mask[:] = True
        replies = []
        native.serve(FakeModel(), 'cpu', inpaint_region, [request(rgba, mask)], replies.append)
        self.assertEqual(replies[0], {'kind': 'refused', 'id': 't1', 'reason': 'LaMa requires visible context outside the region'})

    def test_bad_sizes_are_refused(self):
        rgba, mask = tile()
        line = json.loads(request(rgba, mask))
        line['width'] = 95
        replies = []
        native.serve(FakeModel(), 'cpu', inpaint_region, [json.dumps(line)], replies.append)
        self.assertEqual(replies[0]['kind'], 'refused')

    def test_any_tile_exception_refuses_that_tile_and_the_next_succeeds(self):
        rgba, mask = tile()

        class Flaky(FakeModel):
            calls = 0

            def predict(self, rgb, mask, device):
                Flaky.calls += 1
                if Flaky.calls == 1:
                    raise RuntimeError('boom with details')
                return super().predict(rgb, mask, device)

        replies = []
        native.serve(Flaky(), 'cpu', inpaint_region, [request(rgba, mask, 'a'), request(rgba, mask, 'b')], replies.append)
        self.assertEqual(replies[0], {'kind': 'refused', 'id': 'a', 'reason': 'tile-failed'})
        self.assertEqual((replies[1]['kind'], replies[1]['id']), ('pixels', 'b'))

    def test_memory_exhaustion_still_ends_the_process(self):
        rgba, mask = tile()

        class Oom(FakeModel):
            def predict(self, rgb, mask, device):
                raise RuntimeError('MPS backend out of memory')

        with self.assertRaises(RuntimeError):
            native.serve(Oom(), 'cpu', inpaint_region, [request(rgba, mask)], lambda value: None)

    @unittest.skipUnless(os.environ.get('GIMPSHOP_LAMA_WEIGHTS'), 'set GIMPSHOP_LAMA_WEIGHTS to run the real model')
    def test_real_model_fills_a_flat_hole_flat(self):
        device = native.device_name()
        model = native.Lama(native.load_weights(os.environ['GIMPSHOP_LAMA_WEIGHTS'], device))
        rgba, mask = tile()
        rgba[mask, :3] = (230, 20, 20)
        res = inpaint_region(rgba, mask, lambda rgb, unknown: model.predict(rgb, unknown, device))
        filled = res['pixels'][mask][:, :3].astype(int)
        self.assertLess(np.abs(filled - 200).mean(), 6)
        self.assertTrue(np.array_equal(res['pixels'][~mask], rgba[~mask]))


if __name__ == '__main__':
    unittest.main()
