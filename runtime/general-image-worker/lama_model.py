"""Big LaMa generator inference using the sandbox's NumPy/BLAS and SciPy FFT."""
from __future__ import annotations

import json
import struct
from pathlib import Path

import numpy as np
from numpy.lib.stride_tricks import sliding_window_view
from scipy.fft import irfft2, rfft2

WEIGHTS = Path(__file__).with_name("big-lama.safetensors")


def read_weights(path: Path) -> dict[str, np.ndarray]:
    # The build verifies the complete file. Mapping its read-only tensors lets Linux
    # reclaim weight pages under the cgroup cap instead of duplicating them on the heap.
    with path.open("rb") as source:
        header_size, = struct.unpack("<Q", source.read(8))
        tensors = json.loads(source.read(header_size))
    data = np.memmap(path, mode="r", offset=8 + header_size, dtype=np.uint8)
    prefix = "generator.model."
    return {
        name.removeprefix(prefix): np.frombuffer(
            data[start:end], dtype="<f4",
        ).reshape(tensor["shape"])
        for name, tensor in tensors.items()
        if name.startswith(prefix) and tensor["dtype"] == "F32"
        for start, end in [tensor["data_offsets"]]
    }


def convolve(image, weights, stride=1):
    outputs, inputs, kernel, _ = weights.shape
    if kernel == 1:
        return image @ weights[:, :, 0, 0].T
    pad = kernel // 2
    padded = np.pad(image, ((pad, pad), (pad, pad), (0, 0)), mode="reflect")
    windows = sliding_window_view(padded, (kernel, kernel), axis=(0, 1))[::stride, ::stride]
    h, w = windows.shape[:2]
    kernel_matrix = weights.reshape(outputs, -1).T
    out = np.empty((h, w, outputs), dtype=np.float32)
    # Lower a few rows at a time. A full im2col can exceed the container limit.
    rows = max(1, (1 << 20) // (w * inputs * kernel * kernel))
    for top in range(0, h, rows):
        block = windows[top:top + rows]
        columns = block.reshape(-1, inputs * kernel * kernel)
        np.matmul(columns, kernel_matrix, out=out[top:top + rows].reshape(-1, outputs))
    return out


def upsample(image, weights):
    # ConvTranspose2d with stride 2, padding 1 and output padding 1. Each
    # kernel offset contributes only to its own output row/column parity.
    h, w = image.shape[:2]
    out = np.zeros((h * 2, w * 2, weights.shape[1]), dtype=np.float32)
    for ky in range(3):
        for kx in range(3):
            dy, dx = ky - 1, kx - 1
            y0, x0 = max(0, -dy), max(0, -dx)
            for y in range(y0, h, 16):
                y1 = min(y + 16, h)
                out[2*y + dy:2*y1 + dy:2, 2*x0 + dx:2*w + dx:2] += (
                    image[y:y1, x0:] @ weights[:, :, ky, kx]
                )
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


def fourier_convolution(local, global_features, weights, layer):
    conv = layer + ".ffc."
    next_local = convolve(local, weights[conv + "convl2l.weight"])
    next_local += convolve(global_features, weights[conv + "convg2l.weight"])
    next_global = convolve(local, weights[conv + "convl2g.weight"])
    next_global += spectral(global_features, weights, conv + "convg2g")
    return (
        normalize_relu(next_local, weights, layer + ".bn_l"),
        normalize_relu(next_global, weights, layer + ".bn_g"),
    )


def predict(rgb: np.ndarray, mask: np.ndarray) -> np.ndarray:
    """Predict sRGB for a single small H×W crop aligned to the three downsamplings."""
    weights = read_weights(WEIGHTS)
    features = np.empty((*mask.shape, 4), dtype=np.float32)
    features[..., :3] = rgb / np.float32(255)
    features[..., :3][mask] = 0
    features[..., 3] = mask

    for layer in (1, 2, 3):
        features = normalize_relu(
            convolve(features, weights[f"{layer}.ffc.convl2l.weight"], stride=1 if layer == 1 else 2),
            weights, f"{layer}.bn_l",
        )
    local = normalize_relu(convolve(features, weights["4.ffc.convl2l.weight"], stride=2), weights, "4.bn_l")
    global_features = normalize_relu(convolve(features, weights["4.ffc.convl2g.weight"], stride=2), weights, "4.bn_g")
    del features
    for block in range(5, 23):
        first_local, first_global = fourier_convolution(local, global_features, weights, f"{block}.conv1")
        second_local, second_global = fourier_convolution(first_local, first_global, weights, f"{block}.conv2")
        local += second_local
        global_features += second_global
    features = np.concatenate((local, global_features), axis=2)

    for layer in (24, 27, 30):
        features = upsample(features, weights[f"{layer}.weight"])
        features += weights[f"{layer}.bias"]
        normalize_relu(features, weights, str(layer + 1))
    logits = convolve(features, weights["34.weight"])
    logits += weights["34.bias"]
    np.clip(logits, -80, 80, out=logits)
    return np.rint(255 / (1 + np.exp(-logits))).astype(np.uint8)
