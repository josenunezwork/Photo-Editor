"""Frozen DINOv2 ViT-S/14 patch tokens in a warm child: one square crop per stdin line, one NDJSON reply per line.

The contract mirrors lamaNative.py: a ready line naming the version, model, weights digest and backend, then one
request at a time. Request {id, width, height, rgbBase64, block}; reply {kind: 'tokens', id, grid, dim,
tokensBase64, elapsedMs, peakRssBytes} or {kind: 'refused', id, reason}. The crop is resized to 518 x 518 (PIL
bicubic, RGB, ImageNet mean/std), run through the patch embedding and the first `block` transformer blocks (no final
norm), and every patch token is L2-normalised and sent as little-endian float32, row-major over the 37 x 37 grid.
The weights file is hashed before anything is loaded; any other file ends the child without a ready line.
"""
import argparse, base64, hashlib, json, os, resource, sys, time

import numpy as np
import torch

VERSION = 'embed-native-v1'
MODEL = 'dinov2-vits14-lvd142m-v1'
TIMM_NAME = 'vit_small_patch14_dinov2.lvd142m'
WEIGHTS_SHA256 = '04d27f3400d059fc0cfd7d17dd1909a75bf3ea8fb3eeb48b97cb99e57ee20081'
INPUT_SIDE = 518
MAX_CROP_SIDE = 4096
MEAN = np.array([0.485, 0.456, 0.406], np.float32)
STD = np.array([0.229, 0.224, 0.225], np.float32)


def load_model(path, device):
    with open(path, 'rb') as source:
        raw = source.read()
    if hashlib.sha256(raw).hexdigest() != WEIGHTS_SHA256:
        raise ValueError('weights-digest')
    import timm
    from safetensors.torch import load as load_safetensors
    model = timm.create_model(TIMM_NAME, pretrained=False, img_size=INPUT_SIDE)
    model.load_state_dict(load_safetensors(raw), strict=True)
    return model.eval().to(device)


def prepare(rgb):
    from PIL import Image
    image = Image.fromarray(np.ascontiguousarray(rgb)).resize((INPUT_SIDE, INPUT_SIDE), Image.BICUBIC)
    return ((np.asarray(image, np.float32) / 255 - MEAN) / STD).transpose(2, 0, 1)


@torch.inference_mode()
def tokens(model, rgb, block, device):
    """Patch tokens after `block` transformer blocks (1 = the output of blocks[0]), L2-normalised, float32 (grid*grid, dim)."""
    x = torch.from_numpy(prepare(rgb)[None]).to(device)
    # timm's forward_features up to the blocks; stopping after `block` leaves those tokens unchanged.
    x = model.norm_pre(model.patch_drop(model._pos_embed(model.patch_embed(x))))
    for layer in model.blocks[:block]:
        x = layer(x)
    x = torch.nn.functional.normalize(x[:, model.num_prefix_tokens:], dim=-1)
    return x[0].to('cpu', torch.float32).numpy()


def device_name():
    return 'mps' if torch.backends.mps.is_available() else 'cpu'


def synchronize(device):
    if device == 'mps':
        torch.mps.synchronize()


def peak_rss_bytes():
    peak = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
    return int(peak if sys.platform == 'darwin' else peak * 1024)


def decode_request(request, depth):
    width, height, block = request.get('width'), request.get('height'), request.get('block')
    if not all(isinstance(v, int) and not isinstance(v, bool) for v in (width, height, block)):
        raise ValueError('request')
    if not (0 < width <= MAX_CROP_SIDE and 0 < height <= MAX_CROP_SIDE):
        raise ValueError('size')
    if not 1 <= block <= depth:
        raise ValueError('block')
    rgb = base64.b64decode(request.get('rgbBase64', ''), validate=True)
    if len(rgb) != width * height * 3:
        raise ValueError('size')
    return np.frombuffer(rgb, dtype=np.uint8).reshape(height, width, 3), block


def serve(model, device, lines, write):
    depth = len(model.blocks)
    for line in lines:
        request_id = None
        try:
            request = json.loads(line)
            request_id = request.get('id') if isinstance(request, dict) else None
            if not isinstance(request_id, str):
                raise ValueError('request')
            rgb, block = decode_request(request, depth)
            started = time.perf_counter()
            values = tokens(model, rgb, block, device)
            synchronize(device)
            elapsed = (time.perf_counter() - started) * 1000
            grid = INPUT_SIDE // 14
            write({'kind': 'tokens', 'id': request_id, 'grid': grid, 'dim': int(values.shape[1]),
                   'tokensBase64': base64.b64encode(np.ascontiguousarray(values, '<f4').tobytes()).decode('ascii'),
                   'elapsedMs': elapsed, 'peakRssBytes': peak_rss_bytes()})
        except ValueError as error:
            write({'kind': 'refused', 'id': request_id, 'reason': str(error)[:200]})
        except (MemoryError, BrokenPipeError):
            raise
        except Exception as error:  # noqa: BLE001
            if 'out of memory' in str(error).lower():
                raise
            write({'kind': 'refused', 'id': request_id, 'reason': 'embed-failed'})


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--weights', required=True)
    parser.add_argument('--device', default=None)
    args = parser.parse_args()
    if not os.path.isabs(args.weights):
        sys.exit(2)
    write = lambda value: print(json.dumps(value, separators=(',', ':')), flush=True)
    device = args.device or device_name()
    torch.set_num_threads(max(1, min(4, os.cpu_count() or 1)))
    try:
        model = load_model(args.weights, device)
    except ValueError as error:
        # The parent reads this as "not ready" and stops for good: a restart cannot change the file.
        write({'kind': 'failed', 'reason': str(error)[:200]})
        sys.exit(3)
    # One warm pass compiles the backend's kernels before the ready line.
    tokens(model, np.zeros((64, 64, 3), np.uint8), 1, device)
    synchronize(device)
    write({'kind': 'ready', 'version': VERSION, 'modelId': MODEL, 'weightsSha256': WEIGHTS_SHA256, 'backend': device,
           'depth': len(model.blocks)})
    serve(model, device, sys.stdin, write)


if __name__ == '__main__':
    main()
