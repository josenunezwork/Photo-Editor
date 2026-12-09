"""Big LaMa generator inference using the sandbox's NumPy/BLAS and SciPy FFT."""
from __future__ import annotations

import json
import mmap
import struct
from pathlib import Path

import numpy as np
from scipy.fft import irfft2, rfft2

WEIGHTS = Path(__file__).with_name("big-lama.safetensors")


def map_weights(path: Path) -> tuple[np.memmap, dict[str, np.ndarray]]:
    # The build verifies the complete file. Mapping its read-only tensors lets Linux
    # reclaim weight pages under the cgroup cap instead of duplicating them on the heap.
    with path.open("rb") as source:
        header_size, = struct.unpack("<Q", source.read(8))
        tensors = json.loads(source.read(header_size))
    data = np.memmap(path, mode="r", offset=8 + header_size, dtype=np.uint8)
    prefix = "generator.model."
    return data, {
        name.removeprefix(prefix): np.frombuffer(
            data[start:end], dtype="<f4",
        ).reshape(tensor["shape"])
        for name, tensor in tensors.items()
        if name.startswith(prefix) and tensor["dtype"] == "F32"
        for start, end in [tensor["data_offsets"]]
    }


# Bound each lowered block so the container's 512 MiB cap keeps headroom.
BLOCK_FLOATS = 1 << 22


def convolve(image, weights, stride=1):
    outputs, inputs, kernel, _ = weights.shape
    if kernel == 1:
        h, w = image.shape[:2]
        return (image.reshape(-1, inputs) @ weights[:, :, 0, 0].T).reshape(h, w, outputs)
    pad = kernel // 2
    padded = np.pad(image, ((pad, pad), (pad, pad), (0, 0)), mode="reflect")
    h = (padded.shape[0] - kernel) // stride + 1
    w = (padded.shape[1] - kernel) // stride + 1
    if stride == 1 and outputs * 8 <= inputs:
        return convolve_narrow(padded, weights, h, w)
    # Lower with channels innermost: every tap copies contiguous channel runs, and
    # the matching (ky, kx, in) x out weight matrix is made once per call.
    kernel_matrix = np.ascontiguousarray(weights.transpose(2, 3, 1, 0)).reshape(-1, outputs)
    out = np.empty((h, w, outputs), dtype=np.float32)
    rows = max(1, min(h, BLOCK_FLOATS // (w * inputs * kernel * kernel)))
    lowered = np.empty((rows, w, kernel, kernel, inputs), dtype=np.float32)
    for top in range(0, h, rows):
        count = min(rows, h - top)
        block = lowered[:count]
        for ky in range(kernel):
            source = padded[top * stride + ky:(top + count - 1) * stride + ky + 1:stride]
            for kx in range(kernel):
                block[:, :, ky, kx] = source[:, kx:kx + (w - 1) * stride + 1:stride]
        np.matmul(
            block.reshape(-1, kernel_matrix.shape[0]), kernel_matrix,
            out=out[top:top + count].reshape(-1, outputs),
        )
    return out


def convolve_narrow(padded, weights, h, w):
    # A few output channels (the RGB head) make a lowered GEMM memory bound. One
    # GEMM per row block yields every tap's product instead; shifted adds sum them.
    outputs, inputs, kernel, _ = weights.shape
    taps = np.ascontiguousarray(weights.transpose(1, 2, 3, 0)).reshape(inputs, -1)
    width = padded.shape[1]
    out = np.zeros((h, w, outputs), dtype=np.float32)
    rows = max(1, min(h, BLOCK_FLOATS // (width * taps.shape[1]) - kernel + 1))
    for top in range(0, h, rows):
        count = min(rows, h - top)
        source = padded[top:top + count + kernel - 1]
        product = (source.reshape(-1, inputs) @ taps).reshape(*source.shape[:2], kernel, kernel, outputs)
        for ky in range(kernel):
            for kx in range(kernel):
                out[top:top + count] += product[ky:ky + count, kx:kx + w, ky, kx]
    return out


def upsample(image, weights):
    # ConvTranspose2d with stride 2, padding 1 and output padding 1. One GEMM per
    # row block yields all nine taps; each tap lands on its own output parity.
    h, w, inputs = image.shape
    outputs = weights.shape[1]
    taps = np.ascontiguousarray(weights.transpose(0, 2, 3, 1)).reshape(inputs, 9 * outputs)
    out = np.zeros((h * 2, w * 2, outputs), dtype=np.float32)
    rows = max(1, min(h, BLOCK_FLOATS // (w * 9 * outputs)))
    for top in range(0, h, rows):
        bottom = min(top + rows, h)
        product = (image[top:bottom].reshape(-1, inputs) @ taps).reshape(bottom - top, w, 3, 3, outputs)
        for ky in range(3):
            for kx in range(3):
                dy, dx = ky - 1, kx - 1
                y0, x0 = max(top, -dy), max(0, -dx)
                out[2*y0 + dy:2*bottom + dy:2, 2*x0 + dx:2*w + dx:2] += product[y0 - top:, x0:, ky, kx]
    return out


def normalize_relu(image, weights, layer):
    scale = weights[layer + ".weight"] / np.sqrt(weights[layer + ".running_var"] + 1e-5)
    offset = weights[layer + ".bias"] - weights[layer + ".running_mean"] * scale
    image *= scale
    image += offset
    np.maximum(image, 0, out=image)
    return image


def spectral(image, weights, layer):
    reduced = normalize_relu(convolve(image, weights[layer + ".conv1.0.weight"]), weights, layer + ".conv1.1")
    spectrum = rfft2(reduced, axes=(0, 1), norm="ortho", workers=1)
    rows, cols, channels = spectrum.shape
    parts = np.empty((rows, cols, channels * 2), dtype=np.float32)
    parts[..., ::2], parts[..., 1::2] = spectrum.real, spectrum.imag
    values = normalize_relu(convolve(parts, weights[layer + ".fu.conv_layer.weight"]), weights, layer + ".fu.bn")
    spectrum.real, spectrum.imag = values[..., ::2], values[..., 1::2]
    reduced += irfft2(spectrum, s=reduced.shape[:2], axes=(0, 1), norm="ortho", workers=1)
    return convolve(reduced, weights[layer + ".conv2.weight"])


# Winograd F(4x4, 3x3) for the stride-1 3x3 convolutions of the residual blocks: 36
# GEMMs over 6x6 input tiles replace nine taps per output pixel (2.25x fewer MACs).
WINOGRAD_INPUT = np.array([
    [4, 0, -5, 0, 1, 0], [0, -4, -4, 1, 1, 0], [0, 4, -4, -1, 1, 0],
    [0, -2, -1, 2, 1, 0], [0, 2, -1, -2, 1, 0], [0, 4, 0, -5, 0, 1],
], dtype=np.float32)
WINOGRAD_KERNEL = np.array([
    [1 / 4, 0, 0], [-1 / 6, -1 / 6, -1 / 6], [-1 / 6, 1 / 6, -1 / 6],
    [1 / 24, 1 / 12, 1 / 6], [1 / 24, -1 / 12, 1 / 6], [0, 0, 1],
], dtype=np.float32)
WINOGRAD_OUTPUT = np.array([
    [1, 1, 1, 1, 1, 0], [0, 1, -1, 2, -2, 0], [0, 1, 1, 4, 4, 0], [0, 1, -1, 8, -8, 1],
], dtype=np.float32)


def winograd_kernel(weights):
    # (out, in, 3, 3) -> (36, in, out), ordered (column tap, row tap) like winograd_tiles.
    rows = np.tensordot(WINOGRAD_KERNEL, weights, axes=([1], [2]))
    both = np.tensordot(rows, WINOGRAD_KERNEL, axes=([3], [1]))
    return np.ascontiguousarray(both.transpose(3, 0, 2, 1)).reshape(36, weights.shape[1], weights.shape[0])


def winograd_tiles(image):
    h, w, channels = image.shape
    tiles_y, tiles_x = -(-h // 4), -(-w // 4)
    padded = np.pad(image, ((1, 1), (1, 1), (0, 0)), mode="reflect")
    if (tiles_y * 4 - h) or (tiles_x * 4 - w):
        # Extra zero rows only feed output pixels that are cropped away.
        padded = np.pad(padded, ((0, tiles_y * 4 - h), (0, tiles_x * 4 - w), (0, 0)))
    step_y, step_x, step_c = padded.strides
    windows = np.lib.stride_tricks.as_strided(
        padded, (tiles_y, tiles_x, 6, 6, channels), (4 * step_y, 4 * step_x, step_y, step_x, step_c),
        writeable=False,
    )
    rows = np.tensordot(WINOGRAD_INPUT, windows, axes=([1], [2]))
    return np.tensordot(WINOGRAD_INPUT, rows, axes=([1], [3])).reshape(36, tiles_y * tiles_x, channels)


def winograd_output(product, h, w):
    tiles_y, tiles_x = -(-h // 4), -(-w // 4)
    product = product.reshape(6, 6, tiles_y, tiles_x, product.shape[-1])
    rows = np.tensordot(WINOGRAD_OUTPUT, product, axes=([1], [1]))
    both = np.tensordot(WINOGRAD_OUTPUT, rows, axes=([1], [1]))
    out = both.transpose(2, 1, 3, 0, 4).reshape(tiles_y * 4, tiles_x * 4, -1)
    return np.ascontiguousarray(out[:h, :w])


def fourier_convolution(local, global_features, weights, layer):
    conv = layer + ".ffc."
    h, w, local_channels = local.shape
    # Both local-input kernels share one tile transform and one GEMM; the two
    # products feeding the local output are summed before the output transform.
    from_local = np.matmul(winograd_tiles(local), np.concatenate((
        winograd_kernel(weights[conv + "convl2l.weight"]),
        winograd_kernel(weights[conv + "convl2g.weight"]),
    ), axis=2))
    local_part = from_local[..., :local_channels]
    local_part += np.matmul(winograd_tiles(global_features), winograd_kernel(weights[conv + "convg2l.weight"]))
    next_local = winograd_output(local_part, h, w)
    next_global = winograd_output(from_local[..., local_channels:], h, w)
    next_global += spectral(global_features, weights, conv + "convg2g")
    return (
        normalize_relu(next_local, weights, layer + ".bn_l"),
        normalize_relu(next_global, weights, layer + ".bn_g"),
    )


def release_pages(mapping: np.memmap) -> None:
    # Read-only file pages refault from the page cache; dropping them keeps the
    # encoder's ~200 MB of weights out of the decoder's resident set.
    advice = getattr(mmap, "MADV_DONTNEED", None)
    if advice is not None and isinstance(getattr(mapping, "_mmap", None), mmap.mmap):
        mapping._mmap.madvise(advice)


def predict(rgb: np.ndarray, mask: np.ndarray) -> np.ndarray:
    """Predict sRGB for a single small H×W crop aligned to the three downsamplings."""
    mapping, weights = map_weights(WEIGHTS)
    features = np.empty((*mask.shape, 4), dtype=np.float32)
    features[..., :3] = rgb / np.float32(255)
    features[..., :3][mask] = 0
    features[..., 3] = mask

    for layer in (1, 2, 3):
        features = normalize_relu(
            convolve(features, weights[f"{layer}.ffc.convl2l.weight"], stride=1 if layer == 1 else 2),
            weights, f"{layer}.bn_l",
        )
    split = weights["4.ffc.convl2l.weight"].shape[0]
    features = convolve(features, np.concatenate(
        (weights["4.ffc.convl2l.weight"], weights["4.ffc.convl2g.weight"]),
    ), stride=2)
    local = normalize_relu(np.ascontiguousarray(features[..., :split]), weights, "4.bn_l")
    global_features = normalize_relu(np.ascontiguousarray(features[..., split:]), weights, "4.bn_g")
    del features
    for block in range(5, 23):
        first_local, first_global = fourier_convolution(local, global_features, weights, f"{block}.conv1")
        second_local, second_global = fourier_convolution(first_local, first_global, weights, f"{block}.conv2")
        local += second_local
        global_features += second_global
    features = np.concatenate((local, global_features), axis=2)
    del local, global_features, first_local, first_global, second_local, second_global
    release_pages(mapping)

    for layer in (24, 27, 30):
        features = upsample(features, weights[f"{layer}.weight"])
        features += weights[f"{layer}.bias"]
        normalize_relu(features, weights, str(layer + 1))
    logits = convolve(features, weights["34.weight"])
    logits += weights["34.bias"]
    np.clip(logits, -80, 80, out=logits)
    return np.rint(255 / (1 + np.exp(-logits))).astype(np.uint8)
