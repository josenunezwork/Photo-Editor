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

    def test_full_accepted_union_covers_all_51_instances_not_truncated_to_12(self):
        # 51 disjoint 2x2 panes arranged on a 30x20 canvas so all 51 fit cleanly without clipping.
        width, height = 30, 20
        total = 51
        masks = torch.full((1, total, height, width), -1.0, dtype=torch.float32)
        for index in range(total):
            col = index % 10
            row = index // 10
            x0, y0 = col * 3, row * 3
            masks[0, index, y0:y0 + 2, x0:x0 + 2] = 1.0
        scores = torch.tensor([[0.91 - index * 0.002 for index in range(total)]], dtype=torch.float32)
        accepted = list(range(total))
        score_values = scores.reshape(-1).tolist()
        union, boxes = native.build_text_union(masks[0], accepted, score_values, height, width)
        self.assertEqual(union['instances'], 51)
        self.assertEqual(len(boxes), 51)
        # Every one of the 51 panes (including indices 12..50) must be set in the union alpha.
        import base64
        alpha_bytes = base64.b64decode(union['alpha8Base64'])
        self.assertEqual(len(alpha_bytes), width * height)
        for index in range(total):
            col = index % 10
            row = index // 10
            x0, y0 = col * 3, row * 3
            self.assertEqual(alpha_bytes[y0 * width + x0], 255)
            self.assertEqual(boxes[index]['bbox'], {'x': x0, 'y': y0, 'width': 2, 'height': 2})
            self.assertEqual(boxes[index]['area'], 4)

    def test_full_accepted_union_respects_count_and_area_bounds(self):
        # Count bound: 140 small masks cap at MAX_UNION_INSTANCES.
        width, height = 160, 10
        masks = torch.full((1, 140, height, width), -1.0, dtype=torch.float32)
        for i in range(140):
            masks[0, i, 0, i] = 1.0
        union, boxes = native.build_text_union(masks[0], list(range(140)), [0.8] * 140, height, width)
        self.assertEqual(union['instances'], native.MAX_UNION_INSTANCES)
        self.assertEqual(len(boxes), native.MAX_UNION_INSTANCES)

        # Area bound: a second mask pushing total coverage over MAX_UNION_AREA_FRACTION is not merged.
        full_masks = torch.full((1, 2, 10, 10), -1.0, dtype=torch.float32)
        full_masks[0, 0, 0:5, :] = 1.0  # 50%
        full_masks[0, 1, 5:10, :] = 1.0  # +50% -> 100% > 95%
        bounded_union, bounded_boxes = native.build_text_union(full_masks[0], [0, 1], [0.9, 0.85], 10, 10)
        self.assertEqual(bounded_union['instances'], 1)
        self.assertEqual(len(bounded_boxes), 1)
        self.assertLessEqual(bounded_union['areaFraction'], native.MAX_UNION_AREA_FRACTION)

    def test_adaptive_secondary_admission_matches_seed_cluster_and_rejects_outliers(self):
        import numpy as np
        h, w = 100, 100
        def rect_inst(x0, y0, bw, bh, score):
            mask = np.zeros((h, w), dtype=bool)
            mask[y0:y0 + bh, x0:x0 + bw] = True
            return native.extract_instance(mask, score)

        seed = rect_inst(10, 10, 10, 20, 0.72)              # area=200, aspect=0.50
        peer = rect_inst(30, 10, 10, 20, 0.28)              # area=200, aspect=0.50 -> admitted
        too_small = rect_inst(50, 10, 3, 5, 0.40)           # area=15 (0.075x) -> rejected
        wrong_aspect = rect_inst(10, 50, 40, 5, 0.35)       # area=200, aspect=8.0 (16x) -> rejected
        below_floor = rect_inst(70, 10, 10, 20, 0.21)       # score < 0.22 -> rejected

        admitted = native.filter_adaptive_instances([seed, peer, too_small, wrong_aspect, below_floor])
        self.assertEqual([round(inst['score'], 2) for inst in admitted], [0.72, 0.28])

        # Without any >= 0.45 seed, sub-0.45 candidates are never admitted.
        self.assertEqual(native.filter_adaptive_instances([peer, too_small]), [])

    def test_strict_threshold_guard_for_hardware_and_person_prompts(self):
        small_boxes = [{'score': 0.8, 'bbox': {'x': 10, 'y': 10, 'width': 12, 'height': 24}, 'area': 288}]
        for strict in ('keypad', 'handle', 'hinge', 'lock', 'latch', 'nameplate', 'person'):
            self.assertFalse(native.should_run_adaptive_text(small_boxes, 1380, 698, strict))
        for adaptive in ('window', 'glass window', 'glass window pane', 'badge', 'logo'):
            self.assertTrue(native.should_run_adaptive_text(small_boxes, 1380, 698, adaptive))
        # Large single product box (>= 15% of frame) does not trigger small-target tiling.
        big_box = [{'score': 0.9, 'bbox': {'x': 100, 'y': 100, 'width': 500, 'height': 500}, 'area': 250000}]
        self.assertFalse(native.should_run_adaptive_text(big_box, 1000, 1000, 'mailbox'))

    def test_strict_threshold_guard_for_animal_face_and_hand_prompts(self):
        # A watch dial scored 0.94 as a bare "face"; people, animals, faces and hands never drop below the strict floor.
        for strict in ('animal', 'animals', 'face', 'human face', 'faces', 'hand', 'human hand', 'hands'):
            self.assertTrue(native.is_strict_prompt(strict), strict)
            self.assertFalse(native.should_run_adaptive_text([], 1024, 1024, strict), strict)
        for adaptive in ('watch dial', 'badge', 'logo', 'window'):
            self.assertFalse(native.is_strict_prompt(adaptive), adaptive)

    def test_2x2_tiles_overlap_and_nms_prefers_unclipped_detections(self):
        import numpy as np
        tiles = native.compute_2x2_tiles(1000, 1000)
        self.assertEqual(len(tiles), 4)
        # Left/right tiles overlap by 20% of frame width (200 px).
        self.assertEqual(tiles[0][2] - tiles[1][0], 200)
        self.assertEqual(tiles[0][3] - tiles[2][1], 200)

        h, w = 100, 100
        full_mask = np.zeros((h, w), dtype=bool)
        full_mask[20:40, 45:55] = True
        full_inst = native.extract_instance(full_mask, 0.70, interior_edges=(False, False, False, False))

        # Clipped half-pane touching the right interior tile cut edge at x=50 with slightly higher score
        # must be suppressed by the unclipped full pane covering it.
        tile_mask = np.zeros((100, 50), dtype=bool)
        tile_mask[20:40, 45:50] = True
        clipped_inst = native.extract_instance(
            tile_mask, 0.85, offset_x=0, offset_y=0, full_width=w, full_height=h,
            interior_edges=(False, False, True, False),
        )
        self.assertTrue(clipped_inst['edge_clipped'])

        # Duplicate overlapping detection with IoU >= 0.45 is suppressed too.
        dup_mask = np.zeros((h, w), dtype=bool)
        dup_mask[21:41, 45:55] = True
        dup_inst = native.extract_instance(dup_mask, 0.65)

        merged = native.nms_merge_instances([clipped_inst, full_inst, dup_inst])
        self.assertEqual(len(merged), 1)
        self.assertAlmostEqual(merged[0]['score'], 0.70)
        self.assertEqual(merged[0]['area'], 200)

    def test_tiling_runs_only_for_missed_or_tiny_objects(self):
        # One confident object covering 5% of the frame: the primary pass found it, so no 2x2 tiling.
        area = int(1000 * 1000 * 0.05)
        large = [{'score': 0.9, 'bbox': {'x': 0, 'y': 0, 'width': 200, 'height': 250}, 'area': area}]
        self.assertFalse(native.should_run_adaptive_text(large, 1000, 1000, 'mailbox'))
        # Five clear objects (>= 1.5% each) also skip tiling.
        five = large * 5
        self.assertFalse(native.should_run_adaptive_text(five, 1000, 1000, 'mailbox'))
        # A tiny object (0.1% of frame) and a missed object (no boxes) still tile.
        tiny = [{'score': 0.8, 'bbox': {'x': 0, 'y': 0, 'width': 20, 'height': 50}, 'area': 1000}]
        self.assertTrue(native.should_run_adaptive_text(tiny, 1000, 1000, 'window'))
        self.assertTrue(native.should_run_adaptive_text([], 1000, 1000, 'window'))

    def test_tiling_skipped_for_one_confident_singular_match_but_kept_for_multi_instance(self):
        # One confident (0.935) primary-pass box for a singular name at 0.85% of the frame: the primary pass already resolved it.
        one = [{'score': 0.9345, 'bbox': {'x': 0, 'y': 8, 'width': 82, 'height': 203}, 'area': 13356}]
        self.assertFalse(native.should_run_adaptive_text(one, 1536, 1024, 'red fuel can'))
        # Plural / multi-instance wording keeps the tile pass even for one confident seed (crumbs).
        for plural in ('crumbs', 'red fuel cans', 'all the crumbs', 'every crumb', 'each speck', 'multiple dents'):
            self.assertTrue(native.should_run_adaptive_text(one, 1536, 1024, plural), plural)
        # A weak single match, two matches, or a miss still tile.
        weak = [dict(one[0], score=0.8)]
        self.assertTrue(native.should_run_adaptive_text(weak, 1536, 1024, 'red fuel can'))
        self.assertTrue(native.should_run_adaptive_text(one * 2, 1536, 1024, 'red fuel can'))
        self.assertTrue(native.should_run_adaptive_text([], 1536, 1024, 'red fuel can'))
        # Singular nouns that end in s are not plurals.
        for singular in ('glass', 'bus', 'canvas', 'wooden table'):
            self.assertFalse(native.should_run_adaptive_text(one, 1536, 1024, singular), singular)

    def test_source_ref_hits_cache_and_misses_once(self):
        import numpy as np
        image = np.zeros((2, 2, 3), dtype=np.uint8)
        ref = {'sourceRef': {'sha256': 'a' * 64, 'width': 2, 'height': 2}}
        cache = {'key': 'a' * 64 + ':2x2', 'encoded': object(), 'image': image}
        line = json.dumps({'version': native.VERSION, 'requestId': 'r', 'mode': 'interactive', 'source': ref,
                           'prompts': {'foreground': [[.5, .5]], 'background': [], 'box': None}})
        (request, source, got), = list(native.requests([line], cache))
        self.assertIs(got, image)
        self.assertEqual((source['sha256'], source['width'], source['height']), ('a' * 64, 2, 2))
        # An evicted or different cache entry reports one miss for the whole line instead of decoding pixels.
        batch = json.dumps({'mode': 'text-batch', 'source': ref, 'prompts': [{'requestId': 'a', 'text': 'x'}, {'requestId': 'b', 'text': 'y'}]})
        import contextlib, io
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            self.assertEqual(list(native.requests([batch], {'key': 'other', 'image': image})), [])
        self.assertEqual(json.loads(out.getvalue()), {'kind': 'cache-miss', 'sourceSha256': 'a' * 64})

    def test_checkpoint_is_hashed_once_per_process(self):
        import tempfile, hashlib
        with tempfile.NamedTemporaryFile() as handle:
            handle.write(b'weights'); handle.flush()
            self.assertEqual(native.checkpoint_sha256(handle.name), hashlib.sha256(b'weights').hexdigest())
        tree = ast.parse(Path(native.__file__).read_text())
        main = next(node for node in tree.body if isinstance(node, ast.FunctionDef) and node.name == 'main')
        calls = [n for n in ast.walk(main) if isinstance(n, ast.Call) and getattr(n.func, 'id', '') == 'checkpoint_sha256']
        self.assertEqual(len(calls), 1)
        self.assertFalse([n for n in ast.walk(main) if isinstance(n, ast.Attribute) and n.attr == 'sha256'])


if __name__ == '__main__':
    unittest.main()
