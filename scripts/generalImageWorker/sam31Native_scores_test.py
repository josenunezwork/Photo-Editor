"""Deferred score-transfer parity checks; run with the native worker Python environment."""

import ast
import copy
import json
from pathlib import Path
import unittest

import torch
import sam31Native as native


def text_result_function():
    # Compile the actual post-inference branch without loading a model or checkpoint.
    tree = ast.parse(Path(native.__file__).read_text())
    main = next(node for node in tree.body if isinstance(node, ast.FunctionDef) and node.name == 'main')
    loop = next(node for node in main.body if isinstance(node, ast.For))
    mode = next(node for node in loop.body if isinstance(node, ast.If))
    start = next(index for index, node in enumerate(mode.orelse) if isinstance(node, ast.If))
    function = ast.parse('def result(masks, scores, source):\n    pass').body[0]
    function.body = copy.deepcopy(mode.orelse[start:]) + ast.parse('return candidates, detected_count').body
    module = ast.fix_missing_locations(ast.Module(body=[function], type_ignores=[]))
    namespace = vars(native).copy()
    exec(compile(module, str(Path(native.__file__)), 'exec'), namespace)
    return namespace['result']


def scalar_reference(masks, scores, source):
    # This oracle retains the scalar device reads and sort used by the native protocol.
    if not bool(torch.isfinite(masks).all()) or not bool(torch.isfinite(scores).all()):
        raise ValueError('nonfinite-result')
    flat_masks = masks.reshape((-1, masks.shape[-2], masks.shape[-1]))
    flat_scores = scores.detach().float().reshape(-1)
    indices = torch.argsort(flat_scores, descending=True).tolist()
    accepted = [index for index in indices if float(flat_scores[index]) >= native.MIN_DETECTION_SCORE]
    selected = accepted[:native.MAX_TEXT_MASKS]
    candidates = [
        {'alpha8Base64': native.alpha(flat_masks[index], source['height'], source['width']),
         'score': max(0, min(1, float(flat_scores[index]))), 'scoreKind': 'detector-confidence'}
        for index in selected
    ]
    return candidates, len(accepted)


class DetectionScoreTransferParity(unittest.TestCase):
    def compare(self, values, device='cpu', dtype=torch.float32):
        scores = torch.tensor(values, dtype=dtype, device=device).reshape(1, -1)
        # Distinct masks make an index/order change visible in the serialized output.
        masks = torch.tensor([
            [[1 if index & 1 else -1, 1 if index & 2 else -1],
             [1 if index & 4 else -1, 1 if index & 8 else -1]]
            for index in range(len(values))
        ], dtype=torch.float32, device=device).reshape(1, len(values), 2, 2)
        source = {'height': 3, 'width': 5}
        expected = scalar_reference(masks, scores, source)
        actual = text_result_function()(masks, scores, source)
        self.assertEqual(json.dumps(actual), json.dumps(expected))
        self.assertEqual(actual[1] > len(actual[0]), expected[1] > len(expected[0]))
        return actual

    def test_threshold_ties_full_census_truncation_and_score_clamping(self):
        result = self.compare([0.5, 0.9, 0.9, 0.49999997, 1.2, 0.75, 0.5, -0.0] + [0.6] * 8)
        self.assertEqual(result[1], 14)
        # Text keeps twelve detections, interactive prompts four (gia-sam-cross-check decision 2).
        self.assertEqual((native.MAX_TEXT_MASKS, native.MAX_INTERACTIVE_MASKS), (12, 4))
        self.assertEqual(len(result[0]), 12)
        self.assertEqual(result[0][0]['score'], 1)

    def test_no_matches_and_empty_detection_census(self):
        self.assertEqual(self.compare([0.0, -0.0, 0.49999997, -1.0]), ([], 0))
        self.assertEqual(self.compare([]), ([], 0))

    def test_half_precision_score_promotion(self):
        self.compare([0.5, 0.5001, 0.4999, 0.9, 0.9, 1.0], dtype=torch.float16)

    def test_nonfinite_scores_and_masks_refuse_before_serialization(self):
        result = text_result_function()
        source = {'height': 2, 'width': 2}
        for invalid in [float('nan'), float('inf'), -float('inf')]:
            for masks, scores in [
                (torch.zeros((1, 1, 2, 2)), torch.tensor([[invalid]])),
                (torch.full((1, 1, 2, 2), invalid), torch.tensor([[0.9]])),
            ]:
                for implementation in [scalar_reference, result]:
                    with self.assertRaisesRegex(ValueError, '^nonfinite-result$'):
                        implementation(masks, scores, source)

    @unittest.skipUnless(torch.backends.mps.is_available(), 'MPS parity requires the native worker host')
    def test_device_sort_ties_and_masks_match_scalar_mps_oracle(self):
        self.compare([0.9] * 20 + [0.5, 0.49999997, 1.1], device='mps')
        self.compare([0.5, 0.9, 0.9, 0.4999, 1.0], device='mps', dtype=torch.float16)


if __name__ == '__main__':
    unittest.main()
