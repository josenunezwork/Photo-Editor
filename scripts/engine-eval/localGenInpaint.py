"""Local generative inpainting worker for the localGenBake bake-off (offline, $0, no network at run time).

Reads one JSON request per stdin line: {"image": png, "mask": png, "out": png, "seed": int}. The mask is white where
the model must fill. Writes the filled RGB crop (same size as the input) and answers one JSON line per request:
{"ok": true, "seconds": s, "peakRssMiB": m} or {"ok": false, "error": text}.

Models: flat (a ring-mean fill with no weights, for tests), migan, moebius, sdxl. Weights are read from --weights,
which must lie outside the repository; nothing is downloaded here.
"""
import argparse
import json
import re
import resource
import sys
import time
from pathlib import Path

import numpy as np
from PIL import Image, ImageFilter

FORBIDDEN = re.compile(r"holdout|heldout|held[-_]out", re.I)


def checked(path):
    path = Path(path)
    if FORBIDDEN.search(str(path)) or FORBIDDEN.search(str(path.resolve())):
        raise ValueError("Expected a development path.")
    return path.resolve()


def peak_rss_mib():
    # macOS reports bytes, Linux kibibytes.
    peak = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
    return peak / 2**20 if sys.platform == "darwin" else peak / 2**10


def square_resize(image, size, resample):
    return image.resize((size, size), resample)


class Flat:
    """Fills the hole with the mean colour of a thin ring around it. Deterministic; used by the harness test."""

    def __call__(self, rgb, hole, seed):
        array = np.asarray(rgb, dtype=np.float32)
        mask = np.asarray(hole) > 127
        ring = np.asarray(hole.filter(ImageFilter.MaxFilter(5))) > 127
        ring &= ~mask
        colour = array[ring].mean(axis=0) if ring.any() else array[~mask].mean(axis=0)
        array[mask] = colour
        return Image.fromarray(np.clip(np.rint(array), 0, 255).astype(np.uint8))


class Migan:
    """MI-GAN (Picsart, ICCV 2023, MIT), the 512 px traced generator IOPaint ships."""

    size = 512

    def __init__(self, weights, device):
        import torch
        self.torch = torch
        self.device = device
        self.model = torch.jit.load(str(weights / "migan" / "migan_traced.pt"), map_location="cpu").to(device).eval()

    def __call__(self, rgb, hole, seed):
        torch = self.torch
        w, h = rgb.size
        image = np.asarray(square_resize(rgb, self.size, Image.BICUBIC), dtype=np.float32) / 127.5 - 1
        mask = (np.asarray(square_resize(hole, self.size, Image.NEAREST)) > 120).astype(np.float32)
        image_t = torch.from_numpy(image).permute(2, 0, 1)[None].to(self.device)
        mask_t = torch.from_numpy(mask)[None, None].to(self.device)
        with torch.no_grad():
            output = self.model(torch.cat([0.5 - mask_t, image_t * (1 - mask_t)], dim=1))
        output = (output[0].permute(1, 2, 0) * 127.5 + 127.5).round().clamp(0, 255).byte().cpu().numpy()
        return Image.fromarray(output).resize((w, h), Image.BICUBIC)


class Moebius:
    """Moebius (hustvl, 2026, MIT): 0.2B latent diffusion inpainter, ONNX export with the PixelHacker VAE."""

    size = 512
    steps = 20
    guidance = 2.0

    def __init__(self, weights, device):
        import onnxruntime as ort
        folder = weights / "moebius"
        # The CPU provider takes ~10 s per UNet step at 64x64 latents; CoreML runs most of the graph on the GPU.
        coreml = ("CoreMLExecutionProvider", {"MLComputeUnits": "ALL", "ModelFormat": "MLProgram"})
        providers = ["CPUExecutionProvider"] if device == "cpu" else [coreml, "CPUExecutionProvider"]
        options = ort.SessionOptions()
        self.unet = ort.InferenceSession(str(folder / "moebius_unet.onnx"), options, providers=providers)
        self.encoder = ort.InferenceSession(str(folder / "vae_encoder.onnx"), options, providers=providers)
        self.decoder = ort.InferenceSession(str(folder / "vae_decoder.onnx"), options, providers=providers)
        betas = np.linspace(0.00085 ** 0.5, 0.012 ** 0.5, 1000, dtype=np.float64) ** 2
        self.alphas = np.cumprod(1 - betas)

    def __call__(self, rgb, hole, seed):
        w, h = rgb.size
        image = np.asarray(square_resize(rgb, self.size, Image.BICUBIC), dtype=np.float32) / 255
        mask = (np.asarray(square_resize(hole, self.size, Image.NEAREST)) > 127).astype(np.float32)
        masked = (image * 2 - 1) * (1 - mask[..., None])
        latent_image = self.encoder.run(None, {self.encoder.get_inputs()[0].name: masked.transpose(2, 0, 1)[None]})[0]
        small = mask[::8, ::8][None, None].astype(np.float32)
        latent = np.random.default_rng(seed).standard_normal((1, 4, 64, 64)).astype(np.float32)
        stride = 1000 // self.steps
        names = [item.name for item in self.unet.get_inputs()]
        for t in range(1000 - stride, -1, -stride):
            feeds = dict(zip(names, [np.concatenate([latent, small, latent_image], axis=1).astype(np.float32),
                                     np.array([t], dtype=np.int64), np.array(self.guidance, dtype=np.float32)]))
            eps = self.unet.run(None, feeds)[0].astype(np.float64)
            a_t = self.alphas[t]
            a_prev = self.alphas[t - stride] if t - stride >= 0 else 1.0
            x0 = (latent - np.sqrt(1 - a_t) * eps) / np.sqrt(a_t)
            latent = (np.sqrt(a_prev) * x0 + np.sqrt(1 - a_prev) * eps).astype(np.float32)
        decoded = self.decoder.run(None, {self.decoder.get_inputs()[0].name: latent})[0][0].transpose(1, 2, 0)
        output = np.clip(np.rint(decoded * 255), 0, 255).astype(np.uint8)
        return Image.fromarray(output).resize((w, h), Image.BICUBIC)


class Sdxl:
    """SDXL 1.0 inpainting 0.1 (diffusers, CreativeML Open RAIL++-M), fp16 on MPS."""

    size = 1024
    steps = 20

    def __init__(self, weights, device):
        import torch
        from diffusers import AutoencoderKL, AutoPipelineForInpainting
        self.torch = torch
        self.device = device
        # The stock SDXL VAE overflows in fp16 (speckled, washed-out fills; on MPS the pipeline casts it back to fp16
        # even when upcast), so the fp16-fix VAE (madebyollin/sdxl-vae-fp16-fix, MIT) replaces it.
        vae = AutoencoderKL.from_pretrained(str(weights / "sdxl-vae-fp16-fix"), torch_dtype=torch.float16, local_files_only=True)
        self.pipe = AutoPipelineForInpainting.from_pretrained(
            str(weights / "sdxl-inpaint"), vae=vae, torch_dtype=torch.float16, variant="fp16",
            local_files_only=True).to(device)
        self.pipe.set_progress_bar_config(disable=True)

    def __call__(self, rgb, hole, seed):
        w, h = rgb.size
        generator = self.torch.Generator("cpu").manual_seed(seed)
        # strength 1 starts from pure noise. At 0.99 the noised photo latents carry the mark back into the fill
        # (measured: SDXL redrew the red sticker on the opaque and badge cases).
        result = self.pipe(
            prompt="empty clean background, seamless continuation of the surrounding surface",
            negative_prompt="object, text, logo, sticker, label, watermark, person, shadow of an object",
            image=square_resize(rgb, self.size, Image.BICUBIC), mask_image=square_resize(hole, self.size, Image.NEAREST),
            width=self.size, height=self.size, num_inference_steps=self.steps, guidance_scale=6.0, strength=1.0,
            generator=generator).images[0]
        return result.resize((w, h), Image.BICUBIC)


MODELS = {"flat": Flat, "migan": Migan, "moebius": Moebius, "sdxl": Sdxl}


def build(name, weights, device, steps):
    if name == "flat":
        return Flat()
    model = MODELS[name](weights, device)
    if steps:
        model.steps = steps
    return model


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--model", choices=sorted(MODELS), required=True)
    parser.add_argument("--weights", type=checked, default=None)
    parser.add_argument("--device", default="mps")
    parser.add_argument("--steps", type=int, default=0, help="Sampler steps for diffusion models (0 = model default).")
    args = parser.parse_args()
    if args.model != "flat" and args.weights is None:
        parser.error("--weights is required for a real model")
    started = time.perf_counter()
    model = build(args.model, args.weights, args.device, args.steps)
    print(json.dumps({"ready": True, "loadSeconds": time.perf_counter() - started, "peakRssMiB": peak_rss_mib()}), flush=True)
    for line in sys.stdin:
        if not line.strip():
            continue
        try:
            request = json.loads(line)
            rgb = Image.open(checked(request["image"])).convert("RGB")
            hole = Image.open(checked(request["mask"])).convert("L")
            if hole.size != rgb.size:
                raise ValueError("mask and image sizes differ")
            began = time.perf_counter()
            filled = model(rgb, hole, int(request.get("seed", 0)))
            seconds = time.perf_counter() - began
            filled.convert("RGB").save(checked(request["out"]), compress_level=1)
            print(json.dumps({"ok": True, "seconds": seconds, "peakRssMiB": peak_rss_mib()}), flush=True)
        except Exception as error:  # noqa: BLE001 - every failure is reported to the harness as one line
            print(json.dumps({"ok": False, "error": f"{type(error).__name__}: {error}"}), flush=True)


if __name__ == "__main__":
    main()
