"""Prepare deterministic development crops for railExtrusionProof.test.ts.

Run with the output directory followed by crossings or independent.
The crossing crops recreate the experiment's sampling method on its named sources.
The independent crops reuse the registered truth generator and the main worker.
"""
import json
import os
from pathlib import Path
import sys

os.environ.setdefault("OPENBLAS_NUM_THREADS", "1")
import numpy as np
from PIL import Image, ImageOps
from scipy.ndimage import gaussian_filter
from independentTruthBank import FAMILIES, PHOTO_ROOT, SEED, dev_path, plant, scenes, source_scene
from truthRevisionReport import worker, worker_sources, commit

out = dev_path(sys.argv[1], exists=False)
mode = sys.argv[2]
if not out.is_relative_to(Path.cwd().resolve()):
    raise ValueError("The proof output belongs in the lane worktree.")
out.mkdir(exist_ok=False)
rows = []

def save(identifier, family, clean, marked, alpha, support, baseline=None, **extra):
    case = dev_path(out / identifier, exists=False)
    case.mkdir()
    for name, image in (("clean", clean), ("marked", marked), ("alpha", alpha), ("support", support), ("baseline", baseline)):
        if image is not None:
            image.save(case / (name + ".png"))
    rows.append(dict(id=identifier, family=family, baseline=baseline is not None, **extra))

if mode == "independent":
    edit = worker(worker_sources(commit("origin/main")))
    for scene in scenes(PHOTO_ROOT, SEED):
        source = source_scene(scene)
        for family in FAMILIES:
            pair = plant(source, scene, family)
            cx, cy = pair.context[:2]
            px, py = pair.patch[:2]
            clean = pair.clean.crop(pair.context).convert("RGBA")
            marked = pair.marked.crop(pair.context).convert("RGBA")
            def as_mask(part):
                mask = Image.new("L", marked.size)
                mask.paste(part, (px - cx, py - cy))
                return np.asarray(mask)
            alpha = as_mask(pair.permission)
            allowed = np.where(as_mask(pair.protected), 0, alpha).astype(np.uint8)
            source_rgba = np.asarray(marked)
            exact = np.any(np.asarray(clean) != source_rgba, axis=2)
            support = exact | (as_mask(pair.ink) != 0) | (as_mask(pair.shadow) != 0)
            if not support.any():
                support = alpha != 0
            matte = np.zeros_like(source_rgba)
            matte[..., 3] = alpha
            result = edit({"source": source_rgba.copy(), "mask": matte}, {"sourceAssetId": "source"})["pixels"]
            result[~allowed.astype(bool)] = source_rgba[~allowed.astype(bool)]
            save(f"{scene.id}-{family}", family, clean, marked, Image.fromarray(allowed),
                 Image.fromarray(support.astype(np.uint8) * 255), Image.fromarray(result),
                 split=scene.split, native=scene.native, photo=scene.id)
        print(f"{scene.id} finished", flush=True)

elif mode == "crossings":
    for folder in ("mailboxes", "lockers-1000"):
        root = dev_path(PHOTO_ROOT / "smb" / folder)
        paths = sorted(p for p in root.iterdir() if p.suffix.lower() in (".jpg", ".jpeg", ".png")
                       and not p.is_symlink() and p.is_file())[:15]
        if len(paths) != 15:
            raise ValueError("Expected 15 named development sources in each folder.")
        for index, path in enumerate(paths):
            with Image.open(dev_path(path)) as image:
                clean = ImageOps.exif_transpose(image).convert("RGBA")
            r = 80
            gray = np.asarray(clean.convert("L"), dtype=np.float32)
            dy, dx = np.gradient(gray)
            xx, yy, xy = (gaussian_filter(value, 8) for value in (dx * dx, dy * dy, dx * dy))
            angle = .5 * np.arctan2(2 * xy, xx - yy) + np.pi / 2
            dominant = np.hypot(xx - yy, 2 * xy)
            coherence = dominant / (xx + yy + 1e-4)
            score = dominant * coherence**4
            corner_score = (xx + yy - dominant) * np.sqrt(dominant)
            for field in (score, corner_score):
                field[:r] = field[-r:] = 0
                field[:, :r] = field[:, -r:] = 0

            for variant in ("bar", "diagonal", "corner"):
                field = corner_score if variant == "corner" else score
                selected = None
                # Recommend a cross-section before planting any mask. A signed rise and fall
                # distinguish a trim profile from an isolated exterior silhouette.
                for _ in range(50):
                    y, x = np.unravel_index(field.argmax(), field.shape)
                    if field[y, x] <= 0:
                        break
                    theta = float(angle[y, x])
                    v = np.arange(-16, 17)
                    profiles = []
                    for u in (-24, 24):
                        sample_x = np.rint(x + u * np.cos(theta) - v * np.sin(theta)).astype(int)
                        sample_y = np.rint(y + u * np.sin(theta) + v * np.cos(theta)).astype(int)
                        profiles.append(np.diff(gray[sample_y, sample_x]))
                    selected = (x, y, theta)
                    field[max(0, y - 24):y + 25, max(0, x - 24):x + 25] = 0
                    if variant == "corner" or all(p.min() < -5 and p.max() > 5 for p in profiles):
                        break
                if selected is None:
                    raise ValueError("A development photo does not have enough crop context.")
                x, y, theta = selected
                crop = clean.crop((x - r, y - r, x + r, y + r))
                yy, xx = np.indices((2 * r, 2 * r)) - r
                u = xx * np.cos(theta) + yy * np.sin(theta)
                v = -xx * np.sin(theta) + yy * np.cos(theta)
                if variant == "diagonal":
                    mask = (np.abs(u + v * .55) <= 14) & (np.abs(v) <= 24)
                else:
                    mask = (np.abs(u) <= 10) & (np.abs(v) <= 21)
                marked = np.array(crop)
                marked[mask, :3] = (211, 48, 66)
                alpha = Image.fromarray(mask.astype(np.uint8) * 255)
                save(f"{folder}-{index + 1:02d}-{variant}", variant, crop, Image.fromarray(marked), alpha, alpha,
                     photo=path.name, center=[int(x), int(y)], angle=theta, nativeSize=clean.size)
    print(f"{len(rows)} development crops prepared", flush=True)
else:
    raise ValueError("Unknown proof bank.")

(out / "cases.json").write_text(json.dumps(rows, indent=2) + "\n")
