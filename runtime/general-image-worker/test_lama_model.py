"""Big LaMa NumPy forward pass: exactness against direct definitions, and speed shape."""
from __future__ import annotations

import json
import tempfile
import time
import unittest
from pathlib import Path
from unittest.mock import patch

import numpy as np
from scipy.fft import irfft2, rfft2

import lama_model


def direct_convolve(image, weights, stride=1):
    outputs, inputs, kernel, _ = weights.shape
    pad = kernel // 2
    padded = np.pad(image.astype(np.float64), ((pad, pad), (pad, pad), (0, 0)), mode="reflect")
    h = (padded.shape[0] - kernel) // stride + 1
    w = (padded.shape[1] - kernel) // stride + 1
    out = np.zeros((h, w, outputs))
    for ky in range(kernel):
        for kx in range(kernel):
            window = padded[ky:ky + (h - 1) * stride + 1:stride, kx:kx + (w - 1) * stride + 1:stride]
            out += window @ weights[:, :, ky, kx].T.astype(np.float64)
    return out


def direct_upsample(image, weights):
    h, w = image.shape[:2]
    out = np.zeros((2 * h + 2, 2 * w + 2, weights.shape[1]))
    for ky in range(3):
        for kx in range(3):
            out[ky:ky + 2 * h:2, kx:kx + 2 * w:2] += image.astype(np.float64) @ weights[:, :, ky, kx]
    return out[1:2 * h + 1, 1:2 * w + 1]


def direct_normalize_relu(image, weights, layer):
    scale = weights[layer + ".weight"] / np.sqrt(weights[layer + ".running_var"] + 1e-5)
    return np.maximum(image * scale + weights[layer + ".bias"] - weights[layer + ".running_mean"] * scale, 0)


def direct_predict(rgb, mask, weights):
    """The generator written plainly, in float64, one convolution per PyTorch module."""
    features = np.concatenate((np.where(mask[..., None], 0, rgb / 255), mask[..., None]), axis=2)
    for layer in (1, 2, 3):
        features = direct_normalize_relu(
            direct_convolve(features, weights[f"{layer}.ffc.convl2l.weight"], 1 if layer == 1 else 2),
            weights, f"{layer}.bn_l",
        )
    local = direct_normalize_relu(direct_convolve(features, weights["4.ffc.convl2l.weight"], 2), weights, "4.bn_l")
    glob = direct_normalize_relu(direct_convolve(features, weights["4.ffc.convl2g.weight"], 2), weights, "4.bn_g")

    def spectral(image, layer):
        reduced = direct_normalize_relu(direct_convolve(image, weights[layer + ".conv1.0.weight"]), weights, layer + ".conv1.1")
        spectrum = rfft2(reduced, axes=(0, 1), norm="ortho")
        parts = np.stack((spectrum.real, spectrum.imag), axis=3).reshape(*spectrum.shape[:2], -1)
        values = direct_normalize_relu(direct_convolve(parts, weights[layer + ".fu.conv_layer.weight"]), weights, layer + ".fu.bn")
        values = values.reshape(*spectrum.shape, 2)
        reduced = reduced + irfft2(values[..., 0] + 1j * values[..., 1], s=reduced.shape[:2], axes=(0, 1), norm="ortho")
        return direct_convolve(reduced, weights[layer + ".conv2.weight"])

    def ffc(local, glob, layer):
        conv = layer + ".ffc."
        next_local = direct_convolve(local, weights[conv + "convl2l.weight"]) + direct_convolve(glob, weights[conv + "convg2l.weight"])
        next_glob = direct_convolve(local, weights[conv + "convl2g.weight"]) + spectral(glob, conv + "convg2g")
        return direct_normalize_relu(next_local, weights, layer + ".bn_l"), direct_normalize_relu(next_glob, weights, layer + ".bn_g")

    for block in range(5, 23):
        first = ffc(local, glob, f"{block}.conv1")
        second = ffc(*first, f"{block}.conv2")
        local, glob = local + second[0], glob + second[1]
    features = np.concatenate((local, glob), axis=2)
    for layer in (24, 27, 30):
        features = direct_upsample(features, weights[f"{layer}.weight"]) + weights[f"{layer}.bias"]
        features = direct_normalize_relu(features, weights, str(layer + 1))
    logits = direct_convolve(features, weights["34.weight"]) + weights["34.bias"]
    return 255 / (1 + np.exp(-np.clip(logits, -80, 80)))


def small_generator(rng):
    """Big LaMa's module layout with narrow channels, so the full pass runs in a test."""
    tensors = {}

    def conv(name, outputs, inputs, kernel, transposed=False):
        shape = (inputs, outputs, kernel, kernel) if transposed else (outputs, inputs, kernel, kernel)
        tensors[name] = rng.normal(0, np.sqrt(1.0 / (inputs * kernel * kernel)), shape)

    def norm(name, channels):
        tensors[name + ".weight"] = rng.uniform(0.6, 1.4, channels)
        tensors[name + ".bias"] = rng.normal(0, 0.1, channels)
        tensors[name + ".running_mean"] = rng.normal(0, 0.05, channels)
        tensors[name + ".running_var"] = rng.uniform(0.3, 1.0, channels)

    conv("1.ffc.convl2l.weight", 8, 4, 7)
    norm("1.bn_l", 8)
    conv("2.ffc.convl2l.weight", 16, 8, 3)
    norm("2.bn_l", 16)
    conv("3.ffc.convl2l.weight", 24, 16, 3)
    norm("3.bn_l", 24)
    local, glob = 12, 20
    conv("4.ffc.convl2l.weight", local, 24, 3)
    conv("4.ffc.convl2g.weight", glob, 24, 3)
    norm("4.bn_l", local)
    norm("4.bn_g", glob)
    for block in range(5, 23):
        for half in ("conv1", "conv2"):
            layer = f"{block}.{half}"
            conv(layer + ".ffc.convl2l.weight", local, local, 3)
            conv(layer + ".ffc.convg2l.weight", local, glob, 3)
            conv(layer + ".ffc.convl2g.weight", glob, local, 3)
            spectral = layer + ".ffc.convg2g"
            conv(spectral + ".conv1.0.weight", glob // 2, glob, 1)
            norm(spectral + ".conv1.1", glob // 2)
            conv(spectral + ".fu.conv_layer.weight", glob, glob, 1)
            norm(spectral + ".fu.bn", glob)
            conv(spectral + ".conv2.weight", glob, glob // 2, 1)
            norm(layer + ".bn_l", local)
            norm(layer + ".bn_g", glob)
    for layer, inputs, outputs in ((24, local + glob, 32), (27, 32, 32), (30, 32, 32)):
        conv(f"{layer}.weight", outputs, inputs, 3, transposed=True)
        tensors[f"{layer}.bias"] = rng.normal(0, 0.05, outputs)
        norm(str(layer + 1), outputs)
    conv("34.weight", 3, 32, 7)
    tensors["34.weight"] *= 4
    tensors["34.bias"] = rng.normal(0, 0.1, 3)
    return {name: value.astype(np.float32) for name, value in tensors.items()}


def write_safetensors(path, tensors):
    header, offset, blobs = {}, 0, []
    for name, value in tensors.items():
        blob = value.astype("<f4").tobytes()
        header["generator.model." + name] = {"dtype": "F32", "shape": list(value.shape), "data_offsets": [offset, offset + len(blob)]}
        offset += len(blob)
        blobs.append(blob)
    encoded = json.dumps(header).encode()
    path.write_bytes(len(encoded).to_bytes(8, "little") + encoded + b"".join(blobs))


def fastest(run, repeats=3):
    best = float("inf")
    for _ in range(repeats):
        start = time.perf_counter()
        run()
        best = min(best, time.perf_counter() - start)
    return best


class ConvolutionExactnessTests(unittest.TestCase):
    def test_lowered_and_narrow_convolutions_match_the_direct_definition(self):
        rng = np.random.default_rng(1)
        cases = [((19, 23, 4), (8, 4, 7, 7), 1), ((20, 22, 6), (9, 6, 3, 3), 2), ((18, 21, 5), (7, 5, 3, 3), 1),
                 ((21, 17, 40), (3, 40, 7, 7), 1), ((9, 11, 12), (10, 12, 1, 1), 1)]
        for shape, weight_shape, stride in cases:
            image = rng.normal(size=shape).astype(np.float32)
            weights = rng.normal(size=weight_shape).astype(np.float32)
            got = lama_model.convolve(image, weights, stride)
            self.assertEqual(got.dtype, np.float32)
            np.testing.assert_allclose(got, direct_convolve(image, weights, stride), rtol=1e-4, atol=1e-4)

    def test_upsample_matches_direct_transposed_convolution(self):
        rng = np.random.default_rng(2)
        image = rng.normal(size=(7, 9, 6)).astype(np.float32)
        weights = rng.normal(size=(6, 5, 3, 3)).astype(np.float32)
        with patch.object(lama_model, "BLOCK_FLOATS", 900):  # several row blocks
            got = lama_model.upsample(image, weights)
        np.testing.assert_allclose(got, direct_upsample(image, weights), rtol=1e-4, atol=1e-4)

    def test_winograd_matches_direct_convolution_on_ragged_tiles(self):
        rng = np.random.default_rng(3)
        for h, w in ((16, 16), (9, 13), (5, 6)):
            image = rng.normal(size=(h, w, 7)).astype(np.float32)
            weights = rng.normal(size=(5, 7, 3, 3)).astype(np.float32)
            product = lama_model.winograd_tiles(image) @ lama_model.winograd_kernel(weights)
            got = lama_model.winograd_output(product, h, w)
            self.assertEqual(got.shape, (h, w, 5))
            np.testing.assert_allclose(got, direct_convolve(image, weights), rtol=1e-4, atol=2e-4)

    def test_full_generator_matches_the_plain_forward_pass(self):
        rng = np.random.default_rng(5)
        weights = small_generator(rng)
        y, x = np.mgrid[:64, :72]
        rgb = np.clip(np.stack((128 + 90 * np.sin(x / 7), 120 + 80 * np.cos(y / 9), 100 + x + y // 2), -1)
                      + rng.normal(0, 10, (64, 72, 3)), 0, 255).astype(np.uint8)
        mask = np.zeros((64, 72), dtype=bool)
        mask[20:40, 10:50] = True
        expected = direct_predict(rgb, mask, weights)
        self.assertGreater(expected.std(), 20)  # not saturated, so the comparison has teeth
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "small-lama.safetensors"
            write_safetensors(path, weights)
            with patch.object(lama_model, "WEIGHTS", path):
                got = lama_model.predict(rgb, mask)
                again = lama_model.predict(rgb, mask)  # weight pages were released and refault
        self.assertEqual((got.shape, got.dtype), ((64, 72, 3), np.uint8))
        np.testing.assert_array_equal(got, again)
        difference = np.abs(got.astype(float) - expected)
        self.assertLessEqual(difference.max(), 0.5 + 1e-3)  # only rounding-boundary flips


class ConvolutionSpeedTests(unittest.TestCase):
    """Each layer kind must run near BLAS speed for its multiply count, measured in-process."""

    def test_upsample_runs_as_one_blas_gemm_per_block(self):
        rng = np.random.default_rng(6)
        image = rng.normal(size=(32, 32, 256)).astype(np.float32)
        weights = rng.normal(size=(256, 128, 3, 3)).astype(np.float32)
        flat, taps = image.reshape(-1, 256), np.ascontiguousarray(weights.transpose(0, 2, 3, 1)).reshape(256, -1)
        gemm = fastest(lambda: flat @ taps)
        layer = fastest(lambda: lama_model.upsample(image, weights))
        self.assertLess(layer, 4 * gemm, f"upsample {layer:.4f}s vs equivalent GEMM {gemm:.4f}s")

    def test_rgb_head_avoids_a_memory_bound_lowered_gemm(self):
        rng = np.random.default_rng(7)
        image = rng.normal(size=(128, 128, 64)).astype(np.float32)
        weights = rng.normal(size=(3, 64, 7, 7)).astype(np.float32)
        flat, taps = image.reshape(-1, 64), rng.normal(size=(64, 147)).astype(np.float32)
        gemm = fastest(lambda: flat @ taps)
        layer = fastest(lambda: lama_model.convolve(image, weights))
        self.assertLess(layer, 5 * gemm, f"head {layer:.4f}s vs equivalent GEMM {gemm:.4f}s")


if __name__ == "__main__":
    unittest.main()
