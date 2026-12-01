"""Offline batch bridge for invoking main's Python & Docker executors during L0 kill tests (KT0, KT2)."""
from __future__ import annotations

import base64
import json
import os
from pathlib import Path
import subprocess
import sys
import numpy as np
from scipy import ndimage

SCRIPT_DIR = Path(__file__).resolve().parent
WORKER_DIR = SCRIPT_DIR.parent / "generalImageWorker"
sys.path.insert(0, str(WORKER_DIR))

from recolorToTarget import recolor_to_target
from unmixOverlayText import recover_refused_overlay, refine_overlay_residue, unmix_overlay_text
import unmixOverlayText as overlay_recovery
import measuredMarkRemoval as mmr

# Wire unmix helpers into measuredMarkRemoval globals the same way the worker sandbox does.
mmr.unmix_overlay_text = unmix_overlay_text
mmr.refine_overlay_residue = refine_overlay_residue
mmr.recover_refused_overlay = recover_refused_overlay
mmr._removal_has_mark = overlay_recovery._removal_has_mark
mmr._removal_surface_faithful_fill = overlay_recovery._removal_surface_faithful_fill
mmr._uot_robust_rgb_span = overlay_recovery._uot_robust_rgb_span
mmr._removal_opaque_ink = overlay_recovery._removal_opaque_ink

LAMA_DOCKER_IMAGE = "gimpshop/general-image-worker:cx-lama1-v4"
LAMA_DOCKER_HOST = f"unix://{Path.home()}/.colima/gimpshop-image-agent/docker.sock"

LAMA_BATCH_DRIVER = r"""
import base64, json, sys
import numpy as np
sys.path.insert(0, "/opt/gimpshop")
from lama_model import predict
from lama_region import inpaint_region

for line in sys.stdin:
    line = line.strip()
    if not line:
        continue
    item = json.loads(line)
    w, h = int(item["width"]), int(item["height"])
    src = np.frombuffer(base64.b64decode(item["rgbaBase64"]), dtype=np.uint8).reshape((h, w, 4))
    mask = np.frombuffer(base64.b64decode(item["maskBase64"]), dtype=np.uint8).reshape((h, w)) >= 128
    try:
        res = inpaint_region(src, mask, predict)
        out = res["pixels"]
        assert np.array_equal(src[~mask], out[~mask]), "LaMa modified exterior pixels"
        assert np.array_equal(src[..., 3], out[..., 3]), "LaMa modified alpha"
        reply = {
            "id": item["id"],
            "ok": True,
            "rgbaBase64": base64.b64encode(out.tobytes()).decode("ascii"),
            "measurements": res["measurements"],
        }
    except Exception as exc:
        reply = {"id": item["id"], "ok": False, "error": str(exc)}
    sys.stdout.write(json.dumps(reply) + "\n")
    sys.stdout.flush()
"""


def decode_rgba(b64: str, w: int, h: int) -> np.ndarray:
    return np.frombuffer(base64.b64decode(b64), dtype=np.uint8).reshape((h, w, 4)).copy()


def decode_mask(b64: str, w: int, h: int) -> np.ndarray:
    return np.frombuffer(base64.b64decode(b64), dtype=np.uint8).reshape((h, w)).copy()


def encode_bytes(arr: np.ndarray) -> str:
    return base64.b64encode(np.ascontiguousarray(arr).tobytes()).decode("ascii")


def run_clean_sample_fill(rgba: np.ndarray, mask_bool: np.ndarray) -> np.ndarray:
    rim = ndimage.binary_dilation(mask_bool, iterations=8) & ~mask_bool
    out = rgba.copy()
    if np.any(rim):
        out[mask_bool, :3] = np.rint(np.median(rgba[rim, :3], axis=0)).astype(np.uint8)
    return out


def run_unmix(rgba: np.ndarray, mask_bool: np.ndarray) -> tuple[np.ndarray, dict]:
    try:
        unmixed = unmix_overlay_text(rgba, mask_bool, mode="auto", edit_mask=mask_bool,
                                     clean_white_backdrop=True, report_opacity_evidence=True)
        recovered = refine_overlay_residue(unmixed["pixels"], rgba, mask_bool, edit_mask=mask_bool,
                                           clean_white_backdrop=True)["pixels"]
        out = rgba.copy()
        out[mask_bool, :3] = recovered[mask_bool, :3]
        return out, dict(unmixed.get("measurements", {}))
    except Exception as exc:
        return rgba.copy(), {"error": str(exc)}


def run_lama_batch(items: list[dict]) -> dict[str, dict]:
    if not items:
        return {}
    env = dict(os.environ)
    env.setdefault("DOCKER_HOST", LAMA_DOCKER_HOST)
    cmd = [
        "docker", "run", "--rm", "--interactive",
        "--network", "none", "--read-only", "--cap-drop", "ALL",
        "--security-opt", "no-new-privileges", "--security-opt", "seccomp=builtin",
        "--pids-limit", "32", "--memory", "1024m", "--memory-swap", "1024m", "--cpus", "2",
        "--user", "65534:65534", "--tmpfs", "/tmp:rw,noexec,nosuid,size=67108864",
        "--entrypoint", "python3",
        LAMA_DOCKER_IMAGE, "-c", LAMA_BATCH_DRIVER,
    ]
    payload = "\n".join(json.dumps(item) for item in items) + "\n"
    proc = subprocess.run(cmd, input=payload, text=True, capture_output=True, env=env, timeout=300)
    if proc.returncode != 0:
        raise RuntimeError(f"LaMa Docker batch failed ({proc.returncode}): {proc.stderr[:400]}")
    results: dict[str, dict] = {}
    for line in proc.stdout.splitlines():
        line = line.strip()
        if not line:
            continue
        row = json.loads(line)
        results[row["id"]] = row
    return results


def handle_batch(jobs: list[dict]) -> list[dict]:
    # Pre-collect any LaMa requests so all crops run in a single offline Docker invocation.
    lama_queue: list[dict] = []
    for job in jobs:
        if job["kind"] in ("lama", "measured-mark-all"):
            lama_queue.append({
                "id": job["id"],
                "width": job["width"],
                "height": job["height"],
                "rgbaBase64": job["rgbaBase64"],
                "maskBase64": job["maskBase64"],
            })
    lama_map = run_lama_batch(lama_queue) if lama_queue else {}

    out_rows: list[dict] = []
    for job in jobs:
        jid = job["id"]
        kind = job["kind"]
        w, h = int(job["width"]), int(job["height"])
        rgba = decode_rgba(job["rgbaBase64"], w, h)
        mask_u8 = decode_mask(job["maskBase64"], w, h)
        mask_bool = mask_u8 >= 128

        if kind == "recolor":
            target = tuple(int(c) for c in job["targetRgb"])
            protect_b64 = job.get("protectBase64")
            protect = decode_mask(protect_b64, w, h) if protect_b64 else None
            protect_hardware = bool(job.get("protectHardware", True))
            unmix_edges = bool(job.get("unmixEdges", True))
            try:
                res = recolor_to_target(
                    rgba,
                    mask_u8,
                    target,
                    match_lightness=True,
                    strength=float(job.get("strength", 1.0)),
                    feather_px=float(job.get("featherPx", 1.0)),
                    keep_details=True,
                    grow_px=int(job.get("growPx", 4)),
                    refine_edges=bool(job.get("refineEdges", True)),
                    protect_mask=protect,
                    unmix_edges=unmix_edges,
                    texture=1.0,
                    exclude_white_holes=True,
                    protect_hardware=protect_hardware,
                )
                out_rows.append({
                    "id": jid,
                    "ok": True,
                    "rgbaBase64": encode_bytes(res["pixels"]),
                    "measurements": res["measurements"],
                })
            except Exception as exc:
                out_rows.append({"id": jid, "ok": False, "error": str(exc)})

        elif kind == "measured-mark-all":
            clean_px = run_clean_sample_fill(rgba, mask_bool)
            unmix_px, unmix_m = run_unmix(rgba, mask_bool)
            lama_row = lama_map.get(jid, {"ok": False})
            lama_px = decode_rgba(lama_row["rgbaBase64"], w, h) if lama_row.get("ok") else rgba.copy()

            # Run measuredMarkRemoval router with LaMa hooked to the precomputed Docker result.
            def fake_inpaint(img, m):
                out = img.copy()
                out[m, :3] = lama_px[m, :3]
                return {"pixels": out, "measurements": lama_row.get("measurements", {})}

            mask_rgba = np.zeros_like(rgba)
            mask_rgba[..., 3] = mask_bool.astype(np.uint8) * 255
            mmr.inpaint_local_region = fake_inpaint
            mmr._MEASURED_REMOVAL_INPAINT_QUALIFIED = True
            mmr._MEASURED_REMOVAL_VENT_GUARD = False
            routed_res = mmr.edit({"source": rgba, "mask": mask_rgba}, {"sourceAssetId": "source"})
            mmr._MEASURED_REMOVAL_VENT_GUARD = True
            guarded_res = mmr.edit({"source": rgba, "mask": mask_rgba}, {"sourceAssetId": "source"})

            method_names = ("fallback", "clean-sample-fill", "unmix", "lama")
            routed_method = method_names[int(routed_res["measurements"].get("removalMethod", 0))]
            guarded_method = method_names[int(guarded_res["measurements"].get("removalMethod", 0))]

            out_rows.append({
                "id": jid,
                "ok": True,
                "routedMethod": routed_method,
                "guardedMethod": guarded_method,
                "ventGuardTriggered": int(guarded_res["measurements"].get("ventGuardTriggered", 0)),
                "routedBase64": encode_bytes(routed_res["pixels"]),
                "cleanBase64": encode_bytes(clean_px),
                "unmixBase64": encode_bytes(unmix_px),
                "lamaBase64": encode_bytes(lama_px),
                "lamaOk": bool(lama_row.get("ok")),
                "unmixMeasurements": unmix_m,
            })

        elif kind == "lama":
            row = lama_map.get(jid, {"ok": False, "error": "missing"})
            out_rows.append(row)
        else:
            out_rows.append({"id": jid, "ok": False, "error": f"Unknown job kind: {kind}"})
    return out_rows


def main() -> None:
    raw = json.loads(sys.stdin.read())
    jobs = raw["jobs"] if isinstance(raw, dict) else raw
    results = handle_batch(jobs)
    sys.stdout.write(json.dumps({"results": results}))


if __name__ == "__main__":
    main()
