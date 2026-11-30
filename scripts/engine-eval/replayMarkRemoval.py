"""Generate development mark requests with known originals, then compare local methods after plan admission."""
import argparse
import base64
import hashlib
import json
from pathlib import Path
import subprocess
import sys
from time import monotonic

import numpy as np
from PIL import Image, ImageDraw, ImageFont

SCRIPT_DIR = Path(__file__).resolve().parent
WORKER_DIR = SCRIPT_DIR.parent / "generalImageWorker"
sys.path.insert(0, str(WORKER_DIR))
from qualify_lama import PROGRAM as LAMA_PROGRAM, errors, run_baseline

CASES = json.loads((SCRIPT_DIR / "devMarkRemovalCases.json").read_text())
GRID = 10_000


def dev_path(root, relative):
    target = (root / relative).resolve()
    if not target.is_relative_to(root) or any(
        part.lower().startswith(("heldout", "holdout")) for part in target.parts
    ):
        raise ValueError("Mark replay accepts only development photos inside the supplied root")
    return target


def make_mark(original, case):
    w, h = original.size
    x, y = (round(q * n) for q, n in zip(case["center"], (w, h)))
    color = tuple(case["color"])
    mark = Image.new("RGBA", original.size)
    draw = ImageDraw.Draw(mark)
    dark = (23, 27, 38, 255)
    light = (251, 248, 235, 255)
    text_color = light if np.mean(color) < 147 else dark
    label = case["mark"]
    if label == "price-tag":
        draw.polygon([(x - 40, y - 19), (x + 25, y - 19), (x + 40, y), (x + 25, y + 19), (x - 40, y + 19)], fill=(*color, 255))
        draw.text((x - 4, y), "$29", font=ImageFont.load_default(size=15), fill=text_color, anchor="mm")
    elif label == "round-sticker":
        draw.ellipse((x - 27, y - 25, x + 27, y + 25), fill=(*color, 255))
        draw.text((x, y), "SALE", font=ImageFont.load_default(size=14), fill=text_color, anchor="mm")
    elif label == "stock-label":
        draw.rounded_rectangle((x - 47, y - 17, x + 47, y + 17), radius=4, fill=(*color, 255))
        draw.text((x, y), "STOCK 12", font=ImageFont.load_default(size=15), fill=text_color, anchor="mm")
    elif label == "overlay-text":
        draw.text((x, y), "SALE", font=ImageFont.load_default(size=49), fill=(*color, 150),
                  stroke_width=2, stroke_fill=(*color, 150), anchor="mm")
    else:
        raise ValueError(f"Unknown development mark: {label}")
    alpha = mark.getchannel("A")
    return Image.alpha_composite(original, mark), alpha


def prepare(photo_root, out, physics_v2=False):
    if physics_v2:
        from removalPhysicsV2 import clean_photo, dev_path as safe, named_photo, write_case

        photo_root, out = safe(photo_root), safe(out, exists=False)
        if out.is_dir() and any(out.iterdir()):
            raise ValueError("Prepare the registered physics inputs into an empty directory.")
    out.mkdir(parents=True, exist_ok=True)
    for case in CASES:
        case_dir = out / case["id"]
        if physics_v2:
            path = named_photo(photo_root, case["photo"])
            original = clean_photo(path)
        else:
            path = dev_path(photo_root, case["photo"])
            case_dir.mkdir(exist_ok=True)
            with Image.open(path) as photo:
                original = photo.convert("RGBA")
        marked, alpha = make_mark(original, case)
        w, h = original.size
        left, top, right, bottom = alpha.getbbox()
        # Leave two native pixels of localization tolerance for the replay planner's tight box.
        pos = {"left": (left - 2) * GRID // w, "top": (top - 2) * GRID // h,
               "right": -(-(right + 2) * GRID // w), "bottom": -(-(bottom + 2) * GRID // h)}
        if physics_v2:
            write_case(case_dir, original, marked, alpha, Image.new("L", original.size))
        else:
            marked.save(case_dir / "marked.png")
        alpha.save(case_dir / "truth-mask.png")
        metadata = {"location": pos, "sourceSha256": hashlib.sha256(path.read_bytes()).hexdigest()}
        if physics_v2:
            metadata["physicsBank"] = "physics-v2"
        (case_dir / "meta.json").write_text(json.dumps(metadata) + "\n")


def docker_command(context, image):
    return [
        "docker", "--context", context, "run", "--rm", "--interactive",
        "--network", "none", "--read-only", "--cap-drop", "ALL",
        "--security-opt", "no-new-privileges", "--security-opt", "seccomp=builtin",
        "--pids-limit", "32", "--memory", "512m", "--memory-swap", "512m", "--cpus", "1",
        "--user", "65534:65534", "--tmpfs", "/tmp:rw,noexec,nosuid,size=67108864",
        "--ulimit", "nofile=64:64", "--ulimit", "fsize=67108864:67108864", image,
    ]


def sandbox(docker, program, source, mask):
    h, w = mask.shape
    mask_rgba = np.zeros_like(source)
    mask_rgba[..., 3] = mask * 255
    assets = []
    for name, pixels in (("source", source), ("mask", mask_rgba)):
        assets.append({"id": name, "role": name, "width": w, "height": h,
                       "rgbaBase64": base64.b64encode(pixels.tobytes()).decode("ascii")})
    start = monotonic()
    process = subprocess.run(docker, input=json.dumps({"program": program, "assets": assets}), text=True,
                             capture_output=True, check=True, timeout=35)
    reply = json.loads(process.stdout)
    if reply["kind"] != "candidate":
        raise RuntimeError(reply)
    result = np.frombuffer(base64.b64decode(reply["pixels"]["rgbaBase64"]), dtype=np.uint8).reshape(source.shape)
    assert np.array_equal(source[~mask], result[~mask]), "Sandbox changed exterior bytes"
    assert np.array_equal(source[..., 3], result[..., 3]), "Sandbox changed alpha"
    return result, reply["report"], monotonic() - start


def rect(box):
    x, y, w, h = (box[key] for key in ("x", "y", "width", "height"))
    return slice(y, y + h), slice(x, x + w)


def compare(photo_root, out, context, image, physics_v2=False):
    if physics_v2:
        from removalPhysicsV2 import dev_path as safe, named_photo
        photo_root, out = safe(photo_root), safe(out)
    else:
        safe = Path
    admissions = {entry["id"]: entry for entry in json.loads(safe(out / "admission.json").read_text())}
    route_program = safe(out / "prepared-removal.py").read_text()
    docker = docker_command(context, image)
    if physics_v2:
        docker[-1:-1] = ["--pull", "never"]
    reports = []
    for case in CASES:
        case_dir = out / case["id"]
        admission = admissions[case["id"]]
        if not admission["admitted"]:
            raise RuntimeError(f"Replay plan was refused for {case['id']}")
        window = admission["window"]
        meta = json.loads(safe(case_dir / "meta.json").read_text())
        if (meta.get("physicsBank") == "physics-v2") != physics_v2:
            raise ValueError("The registered inputs do not match the requested physics bank.")
        source = named_photo(photo_root, case["photo"]) if physics_v2 else dev_path(photo_root, case["photo"])
        if hashlib.sha256(source.read_bytes()).hexdigest() != admission["sourceSha256"]:
            raise RuntimeError(f"The source photo changed after preparing {case['id']}")
        clean = safe(case_dir / "clean.png") if physics_v2 else source
        with Image.open(clean) as file:
            truth = np.asarray(file.convert("RGBA"))[rect(window["crop"])]
        with Image.open(safe(case_dir / "marked.png")) as file:
            marked = np.asarray(file)[rect(window["crop"])]
        with Image.open(safe(case_dir / "truth-mask.png")) as file:
            actual_mark = np.asarray(file)[rect(window["crop"])] > 0
        permission = np.zeros(marked.shape[:2], dtype=bool)
        permission[rect(window["mask"])] = True
        assert actual_mark.any() and not np.any(actual_mark & ~permission)
        if physics_v2:
            with Image.open(safe(case_dir / "truth.png")) as file:
                actual_mark = np.asarray(file)[rect(window["crop"])] > 0
        routed, report, seconds = sandbox(docker, route_program, marked, permission)
        # Use the same admitted rectangle for each method. Synthetic alpha is used only by the metric.
        clean = run_baseline(marked, permission, True)
        unmix = run_baseline(marked, permission, False)
        method = ("fallback", "clean-sample-fill", "unmix", "lama")[int(report["measurements"]["removalMethod"])]
        lama = routed if method == "lama" else sandbox(docker, LAMA_PROGRAM, marked, permission)[0]
        methods = {"clean-sample-fill": clean, "unmix": unmix, "lama": lama}
        old_method = "unmix" if case["mark"] == "overlay-text" else "clean-sample-fill"
        row = {"id": case["id"], "photo": case["photo"], "native": admission["native"], "admitted": True, "dockerImage": image,
               "route": method, "oldMethod": old_method, "reason": report["summary"],
               "measurements": report["measurements"], "wallSeconds": seconds,
               "maskedError": {name: errors(truth, result, actual_mark) for name, result in methods.items()},
               "routedError": errors(truth, routed, actual_mark) if method != "fallback" else None}
        reports.append(row)
        for name, data in {"truth": truth, "marked-detail": marked, "old": methods[old_method], "routed": routed}.items():
            output = case_dir / f"{name}.png"
            if physics_v2:
                output = safe(case_dir / f"comparison-{name}.png", exists=False)
            Image.fromarray(data).save(output)
        print(json.dumps(row), flush=True)
    output = safe(out / "results.json", exists=False) if physics_v2 else out / "results.json"
    output.write_text(json.dumps(reports, indent=2) + "\n")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=("prepare", "compare"))
    parser.add_argument("--photo-root", required=True, type=Path)
    parser.add_argument("--out", required=True, type=Path)
    parser.add_argument("--docker-context", default="colima-gimpshop-image-agent")
    parser.add_argument("--docker-image", default="sha256:9d5f8eabefba50c807e1130086ee60ca7a0c6a131ffe1126a8aa8894f40041d3")
    parser.add_argument("--physics-v2", action="store_true", help="Prepare the separate offline vendor-JPEG inputs.")
    args = parser.parse_args()
    if args.action == "prepare":
        prepare(args.photo_root if args.physics_v2 else args.photo_root.resolve(), args.out, args.physics_v2)
    else:
        compare(args.photo_root if args.physics_v2 else args.photo_root.resolve(), args.out,
                args.docker_context, args.docker_image, args.physics_v2)
