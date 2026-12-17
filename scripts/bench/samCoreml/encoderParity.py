"""Spike: does Core ML run the SAM 3.1 image encoder faster than PyTorch fp16 on MPS, with matching masks?

Bench-only. Changes no product code and never installs into the engine's SAM venv: run it with the separate venv that
`measure.sh` builds. Checkpoint and code-root paths are read from the engine settings keys and never printed.
Images are synthetic (generated here); any path containing holdout/heldout is refused.

Subcommands (each runs in its own process so memory peaks stay per runtime):
  convert  trace image_encoder + image_projection at the production 1008x1008 input, convert to Core ML fp16
  run      --backend mps|coreml-all|coreml-ne: encode 20 synthetic images (median of 5 after warm-up), then decode
           with the unchanged PyTorch decoder (interactive box + text detection, as sam31Native.py does)
  compare  per-image feature max-abs / cosine and mask IoU of each Core ML backend against MPS, plus the verdict
"""
import argparse, json, os, resource, statistics, sys, time

import numpy as np

MAX_SIDE = 1008  # sam31Native.MAX_SIDE, square sizing
IMAGES = 20
REPEATS = 5
MIN_DETECTION_SCORE = 0.5  # sam31Native.MIN_DETECTION_SCORE
TEXT_PROMPT = 'circle'
SPEED_BAR = 0.10
IOU_BAR = 0.99
FEATURE_NAMES = [f'v{v}_x{x}' for v in (1, 2, 3) for x in (1, 2, 4)]


def refuse_held_out(path):
    lowered = str(path).lower()
    if 'holdout' in lowered or 'heldout' in lowered:
        raise SystemExit('refused: held-out path')
    return path


def settings():
    with open(os.path.expanduser('~/.config/gimpshop/engine.json')) as handle:
        config = json.load(handle)
    return refuse_held_out(config['sam31-checkpoint']), refuse_held_out(config['sam31-code-root'])


def out_dir(args):
    path = refuse_held_out(os.path.abspath(args.out))
    os.makedirs(path, exist_ok=True)
    return path


def peak_rss_mb():
    # ru_maxrss is bytes on macOS.
    return resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / (1024 * 1024)


def load_core(device, dtype):
    import torch
    checkpoint, code_root = settings()
    sys.path.insert(0, code_root)
    from muggled_sam.v3p1_sam.make_sam_v3p1 import make_samv3p1_from_state_dict
    core = make_samv3p1_from_state_dict(checkpoint, strict_load=True, weights_only=True)
    core.to(device=device, dtype=dtype)
    core.eval()
    return core


def synthetic_image(index):
    # Deterministic BGR uint8 photos-of-objects stand-ins: gradient background, noise, one known circle (the box
    # prompt and the text prompt target) plus distractor rectangles. Sizes vary like product photos.
    rng = np.random.default_rng(1000 + index)
    sizes = [(1500, 2000), (2000, 1500), (2048, 2048), (1200, 1800), (1080, 1920)]
    height, width = sizes[index % len(sizes)]
    ys, xs = np.mgrid[0:height, 0:width]
    base = rng.integers(40, 215, size=3)
    tilt = rng.uniform(-60, 60, size=3)
    image = np.empty((height, width, 3), dtype=np.float32)
    for channel in range(3):
        image[:, :, channel] = base[channel] + tilt[channel] * (xs / width) - tilt[channel] * 0.5 * (ys / height)
    for _ in range(int(rng.integers(2, 5))):
        x0, y0 = int(rng.integers(0, width * 3 // 4)), int(rng.integers(0, height * 3 // 4))
        w, h = int(rng.integers(width // 10, width // 4)), int(rng.integers(height // 10, height // 4))
        image[y0:y0 + h, x0:x0 + w] = rng.integers(0, 255, size=3)
    radius = int(min(width, height) * rng.uniform(0.12, 0.25))
    cx = int(rng.integers(radius, width - radius))
    cy = int(rng.integers(radius, height - radius))
    image[(xs - cx) ** 2 + (ys - cy) ** 2 <= radius ** 2] = rng.integers(0, 255, size=3)
    image += rng.normal(0, 4, size=image.shape).astype(np.float32)
    box = [[(cx - radius * 1.1) / width, (cy - radius * 1.1) / height], [(cx + radius * 1.1) / width, (cy + radius * 1.1) / height]]
    box = [[min(1.0, max(0.0, v)) for v in point] for point in box]
    return np.clip(image, 0, 255).astype(np.uint8), box


def patch_coremltools_scalar_casts():
    # coremltools 9.0 casts a folded shape value with int(array) for torch `int`/`bool`; NumPy >= 2.5 refuses that on a
    # 1-element array ("only 0-dimensional arrays can be converted"). Re-register both casts using .item().
    from coremltools.converters.mil import Builder as mb
    from coremltools.converters.mil.frontend.torch.torch_op_registry import register_torch_op
    from coremltools.converters.mil.frontend.torch.ops import _get_inputs

    def cast(context, node, kind, dtype_name):
        x = _get_inputs(context, node, expected=1)[0]
        if x.can_be_folded_to_const():
            res = mb.const(val=kind(np.asarray(x.val).reshape(-1)[0].item()), name=node.name)
        elif len(x.shape) > 0:
            res = mb.cast(x=mb.squeeze(x=x, name=node.name + '_item'), dtype=dtype_name, name=node.name)
        else:
            res = mb.cast(x=x, dtype=dtype_name, name=node.name)
        context.add(res, node.name)

    @register_torch_op(torch_alias=['int'], override=True)
    def _int(context, node):
        cast(context, node, int, 'int32')

    @register_torch_op(torch_alias=['bool'], override=True)
    def _bool(context, node):
        cast(context, node, bool, 'bool')


def cmd_convert(args):
    import torch
    import coremltools as ct
    out = out_dir(args)
    patch_coremltools_scalar_casts()
    started = time.perf_counter()
    core = load_core('cpu', torch.float32)
    load_s = time.perf_counter() - started
    core.image_encoder.toggle_use_complex_numbers(False)

    class Encoder(torch.nn.Module):
        def __init__(self, encoder, projection):
            super().__init__()
            self.encoder, self.projection = encoder, projection

        def forward(self, image):
            v1, v2, v3 = self.projection(self.encoder(image))
            return (*v1, *v2, *v3)

    module = Encoder(core.image_encoder, core.image_projection).eval()
    example = torch.zeros((1, 3, MAX_SIDE, MAX_SIDE), dtype=torch.float32)
    receipt = {'torch': torch.__version__, 'coremltools': ct.__version__, 'checkpointLoadS': load_s}
    try:
        started = time.perf_counter()
        with torch.inference_mode():
            reference = module(example)
            traced = torch.jit.trace(module, example, check_trace=False)
        receipt['traceS'] = time.perf_counter() - started
        receipt['outputShapes'] = {name: list(t.shape) for name, t in zip(FEATURE_NAMES, reference)}
        started = time.perf_counter()
        mlmodel = ct.convert(
            traced,
            inputs=[ct.TensorType(name='image', shape=example.shape, dtype=np.float32)],
            outputs=[ct.TensorType(name=name, dtype=np.float32) for name in FEATURE_NAMES],
            compute_precision=ct.precision.FLOAT16,
            minimum_deployment_target=ct.target.macOS15,
            convert_to='mlprogram',
        )
        receipt['convertS'] = time.perf_counter() - started
        package = os.path.join(out, 'samEncoder-fp16.mlpackage')
        mlmodel.save(package)
        receipt['packageMB'] = sum(os.path.getsize(os.path.join(root, f)) for root, _, files in os.walk(package) for f in files) / 1e6
        receipt['ok'] = True
    except Exception as error:  # report the unsupported op and stop
        receipt['ok'] = False
        receipt['error'] = f'{type(error).__name__}: {str(error)[:2000]}'
    receipt['peakRssMB'] = peak_rss_mb()
    with open(os.path.join(out, 'convert.json'), 'w') as handle:
        json.dump(receipt, handle, indent=2)
    print(json.dumps({k: v for k, v in receipt.items() if k != 'outputShapes'}))
    return 0 if receipt['ok'] else 3


def binary_mask(mask, height, width):
    import torch
    full = torch.nn.functional.interpolate(mask[None, None].float(), size=(height, width), mode='bilinear', align_corners=False)[0, 0] > 0
    return full.to('cpu').numpy()


def decode(detector, interactive, encoded, box, height, width):
    import torch
    masks, scores = interactive.generate_masks(encoded, interactive.encode_prompts([[box]], [], []))
    best = int(torch.argmax(scores[0]).item())
    box_mask = binary_mask(masks[0][best], height, width)
    exemplars = detector.encode_exemplars(encoded, text=TEXT_PROMPT)
    det_masks, _, det_scores, _ = detector.generate_detections(encoded, exemplars)
    flat_masks = det_masks.reshape((-1, det_masks.shape[-2], det_masks.shape[-1]))
    flat_scores = det_scores.detach().float().reshape(-1)
    order = torch.argsort(flat_scores, descending=True).tolist()
    values = flat_scores.to('cpu').tolist()
    top = binary_mask(flat_masks[order[0]], height, width)
    union = np.zeros((height, width), dtype=bool)
    accepted = [i for i in order if values[i] >= MIN_DETECTION_SCORE]
    for index in accepted[:128]:
        union |= binary_mask(flat_masks[index], height, width)
    return {'box': box_mask, 'textTop': top, 'textUnion': union}, {
        'boxScores': [float(s) for s in scores[0].float().cpu().tolist()], 'textTopScore': values[order[0]], 'textAccepted': len(accepted),
    }


def cmd_run(args):
    import torch
    out = out_dir(args)
    backend = args.backend
    feature_dir = os.path.join(out, 'features', backend)
    os.makedirs(feature_dir, exist_ok=True)
    started = time.perf_counter()
    core = load_core('mps', torch.float16)
    detector, interactive = core.get_detector_context(), core.get_interactive_context()
    receipt = {'backend': backend, 'torch': torch.__version__, 'modelLoadS': time.perf_counter() - started}
    rss_after_torch_load = peak_rss_mb()

    if backend == 'mps':
        def encode(image_tensor):
            with torch.inference_mode():
                v1, v2, v3 = core.image_projection(core.image_encoder(image_tensor))
            return [v1, v2, v3]
    else:
        import coremltools as ct
        receipt['coremltools'] = ct.__version__
        units = {'coreml-all': ct.ComputeUnit.ALL, 'coreml-ne': ct.ComputeUnit.CPU_AND_NE}[backend]
        started = time.perf_counter()
        mlmodel = ct.models.MLModel(os.path.join(out, 'samEncoder-fp16.mlpackage'), compute_units=units)
        receipt['firstLoadS'] = time.perf_counter() - started
        started = time.perf_counter()
        ct.models.MLModel(os.path.join(out, 'samEncoder-fp16.mlpackage'), compute_units=units)
        receipt['secondLoadS'] = time.perf_counter() - started
        # A product would cache the compiled .mlmodelc once and load that on later starts.
        compiled = mlmodel.get_compiled_model_path()
        started = time.perf_counter()
        ct.models.CompiledMLModel(compiled, compute_units=units)
        receipt['compiledLoadS'] = time.perf_counter() - started

        def encode(image_tensor):
            result = mlmodel.predict({'image': image_tensor.float().cpu().numpy()})
            tensors = [torch.from_numpy(np.asarray(result[name])).to(device='mps', dtype=torch.float16) for name in FEATURE_NAMES]
            return [tuple(tensors[0:3]), tuple(tensors[3:6]), tuple(tensors[6:9])]

    def timed(image_tensor):
        torch.mps.synchronize()
        began = time.perf_counter()
        encoded = encode(image_tensor)
        torch.mps.synchronize()
        return encoded, (time.perf_counter() - began) * 1000

    rows = []
    first_call_ms = None
    for index in range(args.images):
        image, box = synthetic_image(index)
        height, width = image.shape[:2]
        with torch.inference_mode():
            image_tensor = core.image_encoder.prepare_image(image, MAX_SIDE, True)
        encoded, ms = timed(image_tensor)  # warm-up (first call on the first image is the cold one)
        if first_call_ms is None:
            first_call_ms = ms
        samples = []
        for _ in range(args.repeats):
            encoded, ms = timed(image_tensor)
            samples.append(ms)
        with torch.inference_mode():
            masks, scores = decode(detector, interactive, encoded, box, height, width)
        np.savez_compressed(
            os.path.join(feature_dir, f'{index:02d}.npz'),
            **{name: tensor.float().cpu().numpy() for name, tensor in zip(FEATURE_NAMES, [t for group in encoded for t in group])},
            **{f'mask_{k}': np.packbits(v) for k, v in masks.items()},
            shape=np.array([height, width]),
        )
        rows.append({'image': index, 'width': width, 'height': height, 'encodeMedianMs': statistics.median(samples), 'encodeSamplesMs': samples, **scores})
        print(json.dumps({'backend': backend, 'image': index, 'encodeMedianMs': round(statistics.median(samples), 1)}), flush=True)
    receipt['firstEncodeMs'] = first_call_ms
    receipt['rows'] = rows
    receipt['encodeMedianOfMediansMs'] = statistics.median(r['encodeMedianMs'] for r in rows)
    receipt['peakRssMB'] = peak_rss_mb()
    receipt['rssAfterTorchLoadMB'] = rss_after_torch_load
    receipt['mpsDriverAllocatedMB'] = torch.mps.driver_allocated_memory() / (1024 * 1024)
    with open(os.path.join(out, f'run-{backend}.json'), 'w') as handle:
        json.dump(receipt, handle, indent=2)
    return 0


def iou(a, b):
    union = np.logical_or(a, b).sum()
    return 1.0 if union == 0 else float(np.logical_and(a, b).sum() / union)


def cmd_compare(args):
    out = out_dir(args)
    with open(os.path.join(out, 'run-mps.json')) as handle:
        base = json.load(handle)
    summary = {'speedBar': SPEED_BAR, 'iouBar': IOU_BAR, 'mps': {k: base.get(k) for k in ('encodeMedianOfMediansMs', 'peakRssMB', 'mpsDriverAllocatedMB', 'firstEncodeMs', 'modelLoadS')}, 'backends': {}}
    for backend in ('coreml-all', 'coreml-ne'):
        path = os.path.join(out, f'run-{backend}.json')
        if not os.path.exists(path):
            continue
        with open(path) as handle:
            run = json.load(handle)
        rows = []
        for base_row, row in zip(base['rows'], run['rows']):
            a = np.load(os.path.join(out, 'features', 'mps', f'{row["image"]:02d}.npz'))
            b = np.load(os.path.join(out, 'features', backend, f'{row["image"]:02d}.npz'))
            height, width = (int(v) for v in a['shape'])
            features = {}
            for name in FEATURE_NAMES:
                x, y = a[name].astype(np.float64).ravel(), b[name].astype(np.float64).ravel()
                cosine = float(x @ y / (np.linalg.norm(x) * np.linalg.norm(y) + 1e-12))
                features[name] = {'maxAbs': float(np.abs(x - y).max()), 'cosine': cosine, 'refMaxAbs': float(np.abs(x).max())}
            ious = {}
            for key in ('box', 'textTop', 'textUnion'):
                ma = np.unpackbits(a[f'mask_{key}'])[: height * width].astype(bool)
                mb = np.unpackbits(b[f'mask_{key}'])[: height * width].astype(bool)
                ious[key] = iou(ma, mb)
            rows.append({
                'image': row['image'], 'mpsMs': base_row['encodeMedianMs'], 'coremlMs': row['encodeMedianMs'],
                'speedup': 1 - row['encodeMedianMs'] / base_row['encodeMedianMs'],
                'minCosine': min(f['cosine'] for f in features.values()), 'maxAbs': max(f['maxAbs'] for f in features.values()),
                'iou': ious, 'minIou': min(ious.values()),
                'textAcceptedMps': base_row['textAccepted'], 'textAcceptedCoreml': row['textAccepted'],
            })
        speedup = 1 - run['encodeMedianOfMediansMs'] / base['encodeMedianOfMediansMs']
        min_iou = min(r['minIou'] for r in rows)
        summary['backends'][backend] = {
            'encodeMedianOfMediansMs': run['encodeMedianOfMediansMs'], 'speedup': speedup, 'minIou': min_iou,
            'minCosine': min(r['minCosine'] for r in rows), 'maxAbs': max(r['maxAbs'] for r in rows),
            'firstLoadS': run.get('firstLoadS'), 'secondLoadS': run.get('secondLoadS'), 'compiledLoadS': run.get('compiledLoadS'), 'firstEncodeMs': run.get('firstEncodeMs'),
            'peakRssMB': run['peakRssMB'], 'rssAfterTorchLoadMB': run['rssAfterTorchLoadMB'], 'mpsDriverAllocatedMB': run['mpsDriverAllocatedMB'],
            'pass': speedup >= SPEED_BAR and min_iou >= IOU_BAR, 'rows': rows,
        }
    summary['verdict'] = 'READY' if any(b['pass'] for b in summary['backends'].values()) else 'BLOCKED'
    with open(os.path.join(out, 'summary.json'), 'w') as handle:
        json.dump(summary, handle, indent=2)
    print(f"{'backend':<11} {'image':>5} {'mps ms':>8} {'cml ms':>8} {'gain':>7} {'minCos':>8} {'box':>7} {'top':>7} {'union':>7}")
    for backend, data in summary['backends'].items():
        for r in data['rows']:
            print(f"{backend:<11} {r['image']:>5} {r['mpsMs']:>8.1f} {r['coremlMs']:>8.1f} {r['speedup']:>7.1%} {r['minCosine']:>8.5f} {r['iou']['box']:>7.4f} {r['iou']['textTop']:>7.4f} {r['iou']['textUnion']:>7.4f}")
        print(f"{backend:<11} median {base['encodeMedianOfMediansMs']:.1f} -> {data['encodeMedianOfMediansMs']:.1f} ms gain {data['speedup']:.1%} minIoU {data['minIou']:.4f} pass={data['pass']}")
    print('verdict', summary['verdict'])
    return 0


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument('command', choices=['convert', 'run', 'compare'])
    parser.add_argument('--backend', choices=['mps', 'coreml-all', 'coreml-ne'], default='mps')
    parser.add_argument('--out', default=os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', '..', '.tmp', 'bench', 'samCoreml'))
    parser.add_argument('--images', type=int, default=IMAGES)
    parser.add_argument('--repeats', type=int, default=REPEATS)
    args = parser.parse_args()
    return {'convert': cmd_convert, 'run': cmd_run, 'compare': cmd_compare}[args.command](args)


if __name__ == '__main__':
    raise SystemExit(main())
