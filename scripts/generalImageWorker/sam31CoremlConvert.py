"""Set up (once) the Core ML fp16 SAM 3.1 image encoder that sam31Native.py uses in place of the MPS encoder.

Setup only, never inside a request: about 45 s and 7 GB of memory. It traces image_encoder + image_projection at the
product's 1008x1008 input, converts to an fp16 ML program, compiles it, and writes
`<cache>/<key>/{encoder.mlmodelc,manifest.json}`, where the key names the checkpoint, the coremltools version and the
OS major, so an upgrade of either simply needs this command again. The write goes to a temporary directory first and is
renamed into place, so a stopped conversion never leaves a half model the engine could load.

  <sam-python> -I sam31CoremlConvert.py convert --checkpoint <sam3.1_multiplex.pt> --code-root <dir> [--cache <dir>]
  <sam-python> -I sam31CoremlConvert.py parity  --checkpoint <sam3.1_multiplex.pt> --code-root <dir> [--cache <dir>]

`parity` encodes synthetic images both ways through sam31Native's encoder and prints one JSON line (feature cosine,
interactive and text mask IoU, encode milliseconds, MPS driver memory). It reads no photographs.
The Python environment needs coremltools (9.0 measured, with NumPy 2.5 and the cast patch below).
"""
import argparse, json, os, shutil, statistics, sys, tempfile, time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
import torch

import sam31Native as native

DEFAULT_CACHE = os.path.join(os.path.expanduser('~'), 'Library', 'Caches', 'GIMPshop Web', 'sam31-coreml')


def refuse_held_out(path):
    lowered = str(path).lower()
    if 'holdout' in lowered or 'heldout' in lowered:
        raise SystemExit('refused: held-out path')
    return path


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


def load_core(args, device, dtype):
    if native.checkpoint_sha256(args.checkpoint) != native.CHECKPOINT:
        raise SystemExit('refused: checkpoint does not match ' + native.CHECKPOINT)
    sys.path.insert(0, args.code_root)
    from muggled_sam.v3p1_sam.make_sam_v3p1 import make_samv3p1_from_state_dict
    core = make_samv3p1_from_state_dict(args.checkpoint, strict_load=True, weights_only=True)
    core.to(device=device, dtype=dtype)
    core.eval()
    return core


def cmd_convert(args):
    import coremltools as ct
    key = native.coreml_cache_key(ct.__version__)
    destination = os.path.join(args.cache, key)
    if os.path.isdir(destination) and not args.force:
        print(json.dumps({'ok': True, 'key': key, 'existing': True}))
        return 0
    patch_coremltools_scalar_casts()
    started = time.perf_counter()
    core = load_core(args, 'cpu', torch.float32)
    core.image_encoder.toggle_use_complex_numbers(False)

    class Encoder(torch.nn.Module):
        def __init__(self, encoder, projection):
            super().__init__()
            self.encoder, self.projection = encoder, projection

        def forward(self, image):
            v1, v2, v3 = self.projection(self.encoder(image))
            return (*v1, *v2, *v3)

    module = Encoder(core.image_encoder, core.image_projection).eval()
    example = torch.zeros((1, 3, native.MAX_SIDE, native.MAX_SIDE), dtype=torch.float32)
    with torch.inference_mode():
        # One forward first: the encoder caches its position encodings for this input size, so the trace holds them as
        # constants instead of shape arithmetic Core ML cannot type (an int reciprocal fails to convert).
        module(example)
        traced = torch.jit.trace(module, example, check_trace=False)
    mlmodel = ct.convert(
        traced,
        inputs=[ct.TensorType(name='image', shape=example.shape, dtype=np.float32)],
        outputs=[ct.TensorType(name=name, dtype=np.float32) for name in native.COREML_FEATURES],
        compute_precision=ct.precision.FLOAT16,
        minimum_deployment_target=ct.target.macOS15,
        convert_to='mlprogram',
    )
    os.makedirs(args.cache, exist_ok=True)
    staging = tempfile.mkdtemp(prefix='.' + key + '-', dir=args.cache)
    try:
        shutil.copytree(mlmodel.get_compiled_model_path(), os.path.join(staging, native.COREML_MODEL_DIRECTORY))
        manifest = {
            'key': key, 'checkpointSha256': native.CHECKPOINT, 'coremltools': ct.__version__, 'torch': torch.__version__,
            'features': native.COREML_FEATURES, 'computePrecision': 'float16', 'input': [1, 3, native.MAX_SIDE, native.MAX_SIDE],
            'modelSha256': native.tree_sha256(os.path.join(staging, native.COREML_MODEL_DIRECTORY)),
        }
        with open(os.path.join(staging, native.COREML_MANIFEST), 'w') as handle:
            json.dump(manifest, handle, indent=2)
        if os.path.isdir(destination):
            shutil.rmtree(destination)
        os.rename(staging, destination)
    except BaseException:
        shutil.rmtree(staging, ignore_errors=True)
        raise
    print(json.dumps({'ok': True, 'key': key, 'seconds': round(time.perf_counter() - started, 1)}))
    return 0


def synthetic_image(index):
    # Deterministic BGR stand-ins (gradient, noise, distractor rectangles, one known circle the prompts target); the same
    # generator as scripts/bench/samCoreml/encoderParity.py.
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


def masks(detector, interactive, encoded, box, height, width):
    with torch.inference_mode():
        box_masks, scores = interactive.generate_masks(encoded, interactive.encode_prompts([[box]], [], []))
        best = int(torch.argmax(scores[0]).item())
        exemplars = detector.encode_exemplars(encoded, text='circle')
        det_masks, _, det_scores, _ = detector.generate_detections(encoded, exemplars)
    flat = det_masks.reshape((-1, det_masks.shape[-2], det_masks.shape[-1]))
    values = det_scores.detach().float().reshape(-1).cpu().tolist()
    union = np.zeros((height, width), dtype=bool)
    for index, value in enumerate(values):
        if value >= native.MIN_DETECTION_SCORE:
            union |= native.binary_mask(flat[index], height, width)
    return {'box': native.binary_mask(box_masks[0][best], height, width), 'textUnion': union}


def iou(a, b):
    union = np.logical_or(a, b).sum()
    return 1.0 if union == 0 else float(np.logical_and(a, b).sum() / union)


def timed(encoder, image, repeats):
    encoder(image)
    samples = []
    for _ in range(repeats):
        native.synchronize()
        started = time.perf_counter()
        encoded = encoder(image)
        samples.append(native.elapsed(started))
    return encoded, statistics.median(samples)


def cmd_parity(args):
    core = load_core(args, 'mps', torch.float16)
    detector, interactive = core.get_detector_context(), core.get_interactive_context()
    mps = native.ImageEncoder(core, interactive, args.checkpoint)
    reference = []
    for index in range(args.images):
        image, box = synthetic_image(index)
        encoded, ms = timed(mps, image, args.repeats)
        reference.append((image, box, [t.float().cpu().numpy() for group in encoded for t in group], masks(detector, interactive, encoded, box, *image.shape[:2]), ms))
    mps_driver_mb = torch.mps.driver_allocated_memory() / 2 ** 20
    coreml = native.ImageEncoder(core, interactive, args.checkpoint)
    if args.keep_mps_encoder:
        coreml.free_mps = lambda: None  # measurement only: Core ML with the PyTorch encoder weights still on MPS
    coreml.load_coreml(args.cache)
    if coreml.name != native.ENCODER_COREML:
        print(json.dumps({'ok': False, 'error': 'coreml-not-loaded'}))
        return 3
    rows = []
    for image, box, features, reference_masks, mps_ms in reference:
        encoded, ms = timed(coreml, image, args.repeats)
        flat = [t.float().cpu().numpy() for group in encoded for t in group]
        cosine = min(float(a.ravel().astype(np.float64) @ b.ravel().astype(np.float64) / (np.linalg.norm(a) * np.linalg.norm(b) + 1e-12)) for a, b in zip(features, flat))
        produced = masks(detector, interactive, encoded, box, *image.shape[:2])
        rows.append({'mpsMs': mps_ms, 'coremlMs': ms, 'minCosine': cosine, 'iou': {key: iou(reference_masks[key], produced[key]) for key in produced}})
    summary = {
        'ok': coreml.name == native.ENCODER_COREML, 'encoder': coreml.name, 'images': len(rows), 'freedMpsEncoder': coreml.freed,
        'mpsEncodeMedianMs': statistics.median(r['mpsMs'] for r in rows), 'coremlEncodeMedianMs': statistics.median(r['coremlMs'] for r in rows),
        'minCosine': min(r['minCosine'] for r in rows), 'minIou': min(min(r['iou'].values()) for r in rows),
        'mpsDriverMBAfterMps': mps_driver_mb, 'mpsDriverMBAfterCoreml': torch.mps.driver_allocated_memory() / 2 ** 20, 'rows': rows,
    }
    print(json.dumps(summary))
    return 0


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument('command', choices=['convert', 'parity'])
    parser.add_argument('--checkpoint', required=True)
    parser.add_argument('--code-root', required=True)
    parser.add_argument('--cache', default=DEFAULT_CACHE)
    parser.add_argument('--force', action='store_true')
    parser.add_argument('--keep-mps-encoder', action='store_true')
    parser.add_argument('--images', type=int, default=1)
    parser.add_argument('--repeats', type=int, default=3)
    args = parser.parse_args()
    for path in (args.checkpoint, args.code_root, args.cache):
        refuse_held_out(path)
    if not all(os.path.isabs(path) for path in (args.checkpoint, args.code_root, args.cache)):
        raise SystemExit('refused: paths must be absolute')
    return {'convert': cmd_convert, 'parity': cmd_parity}[args.command](args)


if __name__ == '__main__':
    raise SystemExit(main())
