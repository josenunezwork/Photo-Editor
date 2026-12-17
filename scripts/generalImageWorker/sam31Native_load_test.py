"""SAM 3.1 load-path parity and release checks; run with the SAM Python: `<sam31-python> -I sam31Native_load_test.py`.

Skips unless torch with MPS, the saved sam31-checkpoint and sam31-code-root (~/.config/gimpshop/engine.json, or the
GIMPSHOP_SAM31_CHECKPOINT / GIMPSHOP_SAM31_CODE_ROOT environment variables) are present and the checkpoint hash matches.
"""

import gc
import json
import os
from pathlib import Path
import sys
import unittest
import weakref

sys.path.insert(0, str(Path(__file__).resolve().parent))  # `python -I` (3.11+) no longer puts the script's folder first
try:
    import numpy as np
    import torch
except ImportError:  # the system Python has no torch: nothing to check here
    torch = None
else:
    import sam31Native as native


def sam_paths():
    settings = {}
    config = Path.home() / '.config' / 'gimpshop' / 'engine.json'
    if config.is_file():
        settings = json.loads(config.read_text())
    checkpoint = os.environ.get('GIMPSHOP_SAM31_CHECKPOINT', settings.get('sam31-checkpoint'))
    code_root = os.environ.get('GIMPSHOP_SAM31_CODE_ROOT', settings.get('sam31-code-root'))
    if not (isinstance(checkpoint, str) and isinstance(code_root, str) and os.path.isfile(checkpoint) and os.path.isdir(code_root)):
        return None
    return checkpoint, code_root


PATHS = sam_paths() if torch is not None and torch.backends.mps.is_available() else None


def synthetic_image(index):
    # Plain shapes on a gradient: no photograph is involved.
    height, width = [(240, 320), (480, 640), (600, 800)][index]
    ys, xs = np.mgrid[0:height, 0:width]
    image = np.zeros((height, width, 3), np.uint8)
    image[:, :, 0] = (xs * 255 // width).astype(np.uint8)
    image[:, :, 1] = (ys * 255 // height).astype(np.uint8)
    image[:, :, 2] = 90
    image[height // 4:height // 2, width // 5:width // 2] = (220, 40, 40)
    disc = (xs - width * 0.7) ** 2 + (ys - height * 0.65) ** 2 <= (min(height, width) * 0.15) ** 2
    image[disc] = (30, 200, 60)
    return image


def answers(core):
    # Interactive box and point prompts plus one text prompt per image, through the child's own encode and alpha path.
    detector, interactive = core.get_detector_context(), core.get_interactive_context()
    encoder = native.ImageEncoder(core, interactive, None)
    out = []
    for index in range(3):
        image = synthetic_image(index)
        height, width = image.shape[:2]
        encoded = encoder(image)
        for boxes, foreground in (([[[[0.2, 0.25], [0.5, 0.5]]]], []), (None, [[0.7, 0.65]])):
            masks, scores = interactive.generate_masks(encoded, interactive.encode_prompts(boxes, foreground, []))
            out.append(([native.alpha(mask, height, width) for mask in masks[0]], scores.float().cpu().tolist()))
        masks, _, scores, _ = detector.generate_detections(encoded, detector.encode_exemplars(encoded, text='square'))
        flat = masks.reshape((-1, masks.shape[-2], masks.shape[-1]))
        order = torch.argsort(scores.float().reshape(-1), descending=True).tolist()[:4]
        out.append(([native.alpha(flat[i], height, width) for i in order], scores.float().reshape(-1).cpu().tolist()))
    return out


def bits(tensor):
    # Bitwise comparison: fp16 as int16 so NaN payloads and signed zeros count too.
    return tensor.view(torch.int16) if tensor.dtype == torch.float16 else tensor


def device_weights(core):
    return {name: tensor.detach().to('cpu').clone() for name, tensor in core.state_dict().items()}


@unittest.skipIf(PATHS is None, 'SAM 3.1 checkpoint, code root, torch or MPS unavailable')
class LoadPathTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        checkpoint, code_root = PATHS
        if native.checkpoint_sha256(checkpoint) != native.CHECKPOINT:
            raise unittest.SkipTest('checkpoint hash differs')
        if code_root not in sys.path:
            sys.path.insert(0, code_root)
        from muggled_sam.v3p1_sam.make_sam_v3p1 import make_samv3p1_from_state_dict
        cls.checkpoint, cls.make = checkpoint, staticmethod(make_samv3p1_from_state_dict)

    def test_state_dict_released_before_device_move(self):
        watched = []

        def make(state, **options):
            self.assertTrue(all(value.dtype == torch.float16 for value in state.values() if isinstance(value, torch.Tensor) and value.is_floating_point()))
            watched.extend(weakref.ref(value) for value in state.values() if isinstance(value, torch.Tensor))
            return type(self).make(state, **options)

        core = native.load_core(self.checkpoint, make)
        self.assertGreater(len(watched), 1000)
        alive = sum(ref() is not None for ref in watched)
        self.assertEqual(alive, 0, f'{alive} of {len(watched)} state-dict tensors still alive after load_core')
        del core
        gc.collect()

    def test_restore_mps_reloads_identical_encoder_weights(self):
        # The Core ML fallback path: free the MPS encoder, then reload it through load_core.
        with torch.inference_mode():
            core = native.load_core(self.checkpoint, type(self).make)
            core.to(device='mps', dtype=torch.float16)
            encoder = native.ImageEncoder(core, core.get_interactive_context(), self.checkpoint)
            before = {name: p.detach().to('cpu').clone() for name, p in core.image_encoder.named_parameters()}
            encoder.free_mps()
            self.assertTrue(all(p.numel() == 0 for p in core.image_encoder.parameters()))
            encoder.restore_mps()
            after = {name: p.detach().to('cpu').clone() for name, p in core.image_encoder.named_parameters()}
        self.assertFalse(encoder.freed)
        self.assertEqual(list(after), list(before))
        self.assertEqual([name for name in after if after[name].dtype != torch.float16 or not torch.equal(bits(after[name]), bits(before[name]))], [])

    def test_device_weights_and_answers_match_fp32_file_load(self):
        # Reference: main's path, the fp32 file loaded by the library, then one cast to fp16 on MPS.
        with torch.inference_mode():
            reference = type(self).make(self.checkpoint, strict_load=True, weights_only=True)
            reference.to(device='mps', dtype=torch.float16)
            expected_weights, expected_answers = device_weights(reference), answers(reference)
            del reference
            gc.collect()
            torch.mps.empty_cache()
            core = native.load_core(self.checkpoint, type(self).make)
            core.to(device='mps', dtype=torch.float16)
            weights, got_answers = device_weights(core), answers(core)
        self.assertEqual(list(weights), list(expected_weights))
        differing = [name for name in weights if weights[name].dtype != expected_weights[name].dtype or not torch.equal(bits(weights[name]), bits(expected_weights[name]))]
        self.assertEqual(differing, [])
        self.assertEqual(len(got_answers), 9)
        self.assertEqual(got_answers, expected_answers)


if __name__ == '__main__':
    unittest.main()
