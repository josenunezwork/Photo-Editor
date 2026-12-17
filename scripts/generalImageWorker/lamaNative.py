"""Big LaMa (big-lama-local-v1) on Apple Silicon MPS: a warm child that inpaints one tile per stdin line.

The geometry (512 px crop, context, reflect padding, write-only-inside-mask) is the sandbox's own
lama_region.inpaint_region, imported from runtime/general-image-worker; only the forward pass differs. It mirrors
runtime/general-image-worker/lama_model.py layer for layer with torch ops in float32, from the same pinned weights.
"""
import argparse, base64, hashlib, json, os, resource, struct, sys, time

import numpy as np
import torch
import torch.nn.functional as F

VERSION = 'lama-native-v1'
MODEL = 'big-lama-local-v1'
WEIGHTS_SHA256 = '326ae1889b92d07c8819c35eaf561f8b290d057536eeb12524b72997f31005ec'
MAX_TILE_SIDE = 4096


def load_weights(path, device):
    with open(path, 'rb') as source:
        raw = source.read()
    if hashlib.sha256(raw).hexdigest() != WEIGHTS_SHA256:
        raise ValueError('weights-digest')
    header_size, = struct.unpack('<Q', raw[:8])
    tensors = json.loads(raw[8:8 + header_size])
    prefix = 'generator.model.'
    out = {}
    for name, tensor in tensors.items():
        if not name.startswith(prefix) or tensor['dtype'] != 'F32':
            continue
        start, end = tensor['data_offsets']
        values = np.frombuffer(raw, dtype='<f4', count=(end - start) // 4, offset=8 + header_size + start)
        out[name.removeprefix(prefix)] = torch.from_numpy(values.reshape(tensor['shape']).copy()).to(device)
    return out


class Lama:
    def __init__(self, weights):
        self.w = weights

    def conv(self, x, name, stride=1, bias=None):
        weight = self.w[name]
        pad = weight.shape[-1] // 2
        if pad:
            x = F.pad(x, (pad, pad, pad, pad), mode='reflect')
        return F.conv2d(x, weight, bias, stride=stride)

    def bn_relu(self, x, layer):
        w = self.w
        scale = w[layer + '.weight'] / torch.sqrt(w[layer + '.running_var'] + 1e-5)
        offset = w[layer + '.bias'] - w[layer + '.running_mean'] * scale
        return torch.relu(x * scale[None, :, None, None] + offset[None, :, None, None])

    def spectral(self, x, layer):
        reduced = self.bn_relu(self.conv(x, layer + '.conv1.0.weight'), layer + '.conv1.1')
        n, c, h, wd = reduced.shape
        # rfft2 runs on the CPU: it is a small fraction of the work and keeps the spectrum bit-stable.
        spectrum = torch.fft.rfft2(reduced.cpu(), dim=(2, 3), norm='ortho')
        parts = torch.stack((spectrum.real, spectrum.imag), dim=2).reshape(n, 2 * c, h, -1).to(x.device)
        values = self.bn_relu(self.conv(parts, layer + '.fu.conv_layer.weight'), layer + '.fu.bn')
        values = values.reshape(n, c, 2, h, -1).cpu()
        back = torch.fft.irfft2(torch.complex(values[:, :, 0], values[:, :, 1]), s=(h, wd), dim=(2, 3), norm='ortho')
        return self.conv(reduced + back.to(x.device), layer + '.conv2.weight')

    def ffc(self, local, global_features, layer):
        conv = layer + '.ffc.'
        next_local = self.conv(local, conv + 'convl2l.weight') + self.conv(global_features, conv + 'convg2l.weight')
        next_global = self.conv(local, conv + 'convl2g.weight') + self.spectral(global_features, conv + 'convg2g')
        return self.bn_relu(next_local, layer + '.bn_l'), self.bn_relu(next_global, layer + '.bn_g')

    @torch.inference_mode()
    def predict(self, rgb, mask, device):
        """rgb uint8 HxWx3 and mask bool HxW (aligned to 8) -> uint8 HxWx3, like lama_model.predict."""
        w = self.w
        image = torch.from_numpy(np.ascontiguousarray(rgb)).to(device).permute(2, 0, 1)[None].float() / 255
        hole = torch.from_numpy(np.ascontiguousarray(mask)).to(device)[None, None].float()
        x = torch.cat((image * (1 - hole), hole), dim=1)
        for layer in (1, 2, 3):
            x = self.bn_relu(self.conv(x, f'{layer}.ffc.convl2l.weight', stride=1 if layer == 1 else 2), f'{layer}.bn_l')
        split = w['4.ffc.convl2l.weight'].shape[0]
        x = F.pad(x, (1, 1, 1, 1), mode='reflect')
        x = F.conv2d(x, torch.cat((w['4.ffc.convl2l.weight'], w['4.ffc.convl2g.weight'])), stride=2)
        local = self.bn_relu(x[:, :split], '4.bn_l')
        global_features = self.bn_relu(x[:, split:], '4.bn_g')
        for block in range(5, 23):
            first_local, first_global = self.ffc(local, global_features, f'{block}.conv1')
            second_local, second_global = self.ffc(first_local, first_global, f'{block}.conv2')
            local = local + second_local
            global_features = global_features + second_global
        x = torch.cat((local, global_features), dim=1)
        for layer in (24, 27, 30):
            x = F.conv_transpose2d(x, w[f'{layer}.weight'], w[f'{layer}.bias'], stride=2, padding=1, output_padding=1)
            x = self.bn_relu(x, str(layer + 1))
        logits = self.conv(x, '34.weight', bias=w['34.bias']).clamp(-80, 80)
        out = torch.round(255 * torch.sigmoid(logits))[0].permute(1, 2, 0)
        return out.to('cpu', torch.uint8).numpy()


def device_name():
    return 'mps' if torch.backends.mps.is_available() else 'cpu'


def synchronize(device):
    if device == 'mps':
        torch.mps.synchronize()


def peak_rss_bytes():
    peak = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
    return int(peak if sys.platform == 'darwin' else peak * 1024)


def decode_request(request):
    width, height = request['width'], request['height']
    if not (isinstance(width, int) and isinstance(height, int) and 0 < width <= MAX_TILE_SIDE and 0 < height <= MAX_TILE_SIDE):
        raise ValueError('size')
    rgba = base64.b64decode(request['rgbaBase64'], validate=True)
    mask = base64.b64decode(request['maskBase64'], validate=True)
    if len(rgba) != width * height * 4 or len(mask) != width * height:
        raise ValueError('size')
    return (np.frombuffer(rgba, dtype=np.uint8).reshape(height, width, 4),
            np.frombuffer(mask, dtype=np.uint8).reshape(height, width) != 0)


def serve(model, device, inpaint_region, lines, write):
    for line in lines:
        request_id = None
        try:
            request = json.loads(line)
            request_id = request.get('id')
            if not isinstance(request_id, str):
                raise ValueError('request')
            rgba, mask = decode_request(request)
            started = time.perf_counter()
            infer = lambda rgb, unknown: model.predict(rgb, unknown, device)
            res = inpaint_region(rgba, mask, infer)
            synchronize(device)
            elapsed = (time.perf_counter() - started) * 1000
            pixels = np.ascontiguousarray(res['pixels'], dtype=np.uint8)
            write({'kind': 'pixels', 'id': request_id, 'rgbaBase64': base64.b64encode(pixels.tobytes()).decode('ascii'),
                   'measurements': {key: int(value) for key, value in res['measurements'].items()}, 'elapsedMs': elapsed,
                   'peakRssBytes': peak_rss_bytes()})
        except ValueError as error:
            # inpaint_region's own refusals (no context, region too large) keep their text for the caller.
            write({'kind': 'refused', 'id': request_id, 'reason': str(error)[:200]})
        except (MemoryError, BrokenPipeError):
            # Memory exhaustion and a closed stdout leave the process unfit to continue: exit, the parent restarts it.
            raise
        except Exception as error:  # noqa: BLE001
            # Any other tile-level failure refuses that tile with a closed reason (no exception text) and the loop goes on.
            # An MPS out-of-memory error surfaces as RuntimeError: it ends the process like MemoryError does.
            if 'out of memory' in str(error).lower():
                raise
            write({'kind': 'refused', 'id': request_id, 'reason': 'tile-failed'})


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--weights', required=True)
    parser.add_argument('--region-root', required=True)
    parser.add_argument('--device', default=None)
    args = parser.parse_args()
    if not os.path.isabs(args.weights) or not os.path.isabs(args.region_root):
        sys.exit(2)
    sys.path.insert(0, args.region_root)
    from lama_region import inpaint_region
    device = args.device or device_name()
    torch.set_num_threads(max(1, min(4, os.cpu_count() or 1)))
    model = Lama(load_weights(args.weights, device))
    # One small warm pass compiles the MPS kernels before the ready line.
    model.predict(np.zeros((128, 128, 3), np.uint8), np.pad(np.ones((32, 32), bool), 48), device)
    synchronize(device)
    write = lambda value: print(json.dumps(value, separators=(',', ':')), flush=True)
    write({'kind': 'ready', 'version': VERSION, 'modelId': MODEL, 'weightsSha256': WEIGHTS_SHA256, 'backend': device})
    serve(model, device, inpaint_region, sys.stdin, write)


if __name__ == '__main__':
    main()
