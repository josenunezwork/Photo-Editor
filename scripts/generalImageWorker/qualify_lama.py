"""Compare bounded LaMa with current local removal on native shop-photo detail."""
import argparse
import base64
import hashlib
import json
from pathlib import Path
import re
import subprocess
from time import monotonic

import numpy as np
from PIL import Image, ImageDraw, ImageFont
from scipy import ndimage

from unmixOverlayText import refine_overlay_residue, unmix_overlay_text

# Choose different structures (grilles, seams, handles, lettering, transparent
# and reflective surfaces) from the development photo library.
CASES = (
    ("lockers/59-High_School_3_Tier.jpg", 0.67, 0.52),
    ("lockers/60-Business_Lockers2.jpg", 0.36, 0.41),
    ("lockers/67-band-room-1.jpg", 0.43, 0.52),
    ("lockers/72-Country_Club_2.jpg", 0.42, 0.62),
    ("lockers/86-designer-triple-tier-3wide-33365gry_f.jpg", 0.69, 0.35),
    ("mailboxes/06-traditional-mailbox-decorative-vertical-style.jpg", 0.51, 0.57),
    ("mailboxes/19-regency-decorative-cbu-includes-cbu-pedestal-cbu-top-and-ped.jpg", 0.57, 0.38),
    ("mailboxes/24-tenant-parcel-lock-cylinder-for-outdoor-parcel-locker-door-w.jpg", 0.53, 0.58),
    ("mailboxes/35-custom-window-engraving-on-clear-plastic-window-for-mail-ban.jpg", 0.48, 0.45),
)
PROGRAM = """
from time import monotonic

def edit(images, context):
    start = monotonic()
    result = inpaint_local_region(images[context["sourceAssetId"]])
    return {"pixels": result["pixels"], "summary": "Filled the supplied region.",
            "measurements": dict(result["measurements"], inpaintSeconds=monotonic()-start)}
"""


def make_mark(original, center, family):
    size = original.shape[1], original.shape[0]
    overlay = Image.new("RGBA", size)
    draw = ImageDraw.Draw(overlay)
    x, y = center
    font = ImageFont.load_default(size=25 if family == "overlay-text" else 15)
    if family == "overlay-text":
        draw.text((x + 2, y + 2), "NEW STOCK", fill=(20, 15, 15, 120), font=font, anchor="mm")
        draw.text((x, y), "NEW STOCK", fill=(224, 22, 33, 215), font=font, anchor="mm")
    else:
        draw.rounded_rectangle((x - 35, y - 18, x + 35, y + 18), 6, fill=(206, 23, 30, 255))
        draw.text((x, y), "NEW", fill=(255, 241, 232, 255), font=font, anchor="mm")
    marked = Image.alpha_composite(Image.fromarray(original), overlay)
    return np.asarray(marked), np.asarray(overlay)[..., 3] > 0


def run_lama(docker, source, mask):
    h, w = mask.shape
    mask_rgba = np.zeros_like(source)
    mask_rgba[..., 3] = mask * 255

    def asset(name, role, image):
        return {"id": name, "role": role, "width": w, "height": h,
                "rgbaBase64": base64.b64encode(image.tobytes()).decode("ascii")}

    wire = {"program": PROGRAM, "assets": [asset("source", "source", source), asset("mask", "mask", mask_rgba)]}
    start = monotonic()
    process = subprocess.run(docker, input=json.dumps(wire).encode(), capture_output=True, check=True, timeout=30)
    elapsed = monotonic() - start
    reply = json.loads(process.stdout)
    if reply["kind"] != "candidate":
        raise RuntimeError(reply)
    output = np.frombuffer(base64.b64decode(reply["pixels"]["rgbaBase64"]), dtype=np.uint8).reshape(source.shape)
    return output, reply["report"]["measurements"], elapsed


def run_baseline(source, mask, badge):
    if badge:
        # This is the planner's existing local clean-sample fill for badges.
        # A badge over texture can instead lead to a subsequent paid edit.
        rim = ndimage.binary_dilation(mask, iterations=8) & ~mask
        output = source.copy()
        output[mask, :3] = np.rint(np.median(source[rim, :3], axis=0)).astype(np.uint8)
        return output
    unmixed = unmix_overlay_text(source, mask, mode="auto")
    if unmixed["measurements"].get("sourceDetailRecovered") == 1:
        return unmixed["pixels"]
    return refine_overlay_residue(unmixed["pixels"], source, mask, edit_mask=mask)["pixels"]


def errors(photo, result, mask):
    ys, xs = np.nonzero(mask)
    crop = (
        slice(max(0, ys.min() - 2), ys.max() + 3),
        slice(max(0, xs.min() - 2), xs.max() + 3),
    )
    truth = photo[crop][..., :3].astype(np.float32)
    recovered = result[crop][..., :3].astype(np.float32)
    delta = recovered - truth
    support = mask[crop]
    # Error in both first differences measures the loss or invention of structure.
    gradient_x = np.diff(delta, axis=1)[support[:, 1:] | support[:, :-1]]
    gradient_y = np.diff(delta, axis=0)[support[1:, :] | support[:-1, :]]
    return {"rgbMae": float(np.abs(delta[support]).mean()),
            "gradientMae": float(np.abs(np.concatenate((gradient_x, gradient_y))).mean())}


def development_photo_path(path):
    if re.search(r"hold[-_]?out|held[-_]?out", str(path), re.I):
        raise ValueError("The LaMa qualification requires development photos.")
    resolved = path.resolve(strict=True)
    if re.search(r"hold[-_]?out|held[-_]?out", str(resolved), re.I):
        raise ValueError("The LaMa qualification requires development photos.")
    return resolved


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--photo-root", required=True, type=Path)
    parser.add_argument("--out", required=True, type=Path)
    parser.add_argument("--docker-context", required=True)
    parser.add_argument("--docker-image", required=True)
    args = parser.parse_args()
    photo_root = development_photo_path(args.photo_root)
    args.out.mkdir(mode=0o700)
    docker = [
        "docker", "--context", args.docker_context, "run", "--rm", "--interactive",
        "--network", "none", "--read-only", "--cap-drop", "ALL",
        "--security-opt", "no-new-privileges", "--security-opt", "seccomp=builtin",
        "--pids-limit", "32", "--memory", "512m", "--memory-swap", "512m", "--cpus", "1",
        "--user", "65534:65534", "--tmpfs", "/tmp:rw,noexec,nosuid,size=67108864",
        "--ulimit", "nofile=64:64", "--ulimit", "fsize=67108864:67108864", args.docker_image,
    ]
    rows = []
    cell_w, cell_h = 200, 112
    for family in ("overlay-text", "badge"):
        sheet = Image.new("RGB", (4 * cell_w, 28 + len(CASES) * cell_h), "white")
        draw = ImageDraw.Draw(sheet)
        for col, title in enumerate(("Ground truth", "Marked input", "Current local route", "Big LaMa")):
            draw.text((col * cell_w + 5, 8), title, fill="black")
        for row, (photo_file, fx, fy) in enumerate(CASES):
            path = development_photo_path(photo_root / photo_file)
            with Image.open(path) as image:
                original = np.asarray(image.convert("RGBA"))
            h, w = original.shape[:2]
            x, y = int(w * fx), int(h * fy)
            source, mask = make_mark(original, (x, y), family)
            baseline = run_baseline(source, mask, family == "badge")
            lama, measurements, wall = run_lama(docker, source, mask)
            np.testing.assert_array_equal(lama[~mask], source[~mask])
            np.testing.assert_array_equal(lama[..., 3], source[..., 3])
            rows.append({"family": family, "photo": path.name, "photoSize": [w, h],
                         "photoSha256": hashlib.sha256(path.read_bytes()).hexdigest(),
                         "center": [x, y], "markedPixels": int(mask.sum()),
                         "marked": errors(original, source, mask), "baseline": errors(original, baseline, mask),
                         "lama": errors(original, lama, mask), "wallSeconds": wall, **measurements})
            for col, pixels in enumerate((original, source, baseline, lama)):
                move = (slice(y - 40, y + 40), slice(x - 84, x + 84))
                sheet.paste(Image.fromarray(pixels[move]).convert("RGB"), (col * cell_w + 5, 28 + row * cell_h))
            draw.text((5, 110 + row * cell_h), path.stem[:35], fill="black")
        sheet.save(args.out / (family + ".png"))
    (args.out / "results.json").write_text(json.dumps(rows, indent=2) + "\n")


if __name__ == "__main__":
    main()
