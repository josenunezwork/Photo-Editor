"""Compare frozen revisions on both photo-disjoint halves of the independent truth bank."""

import argparse
from collections import Counter, defaultdict
from hashlib import sha256
import json
from math import isfinite
import os
from pathlib import Path
import re
from statistics import mean
import subprocess
from time import perf_counter

# A slot holds this process for the whole bank. Small crop solves need no BLAS pool.
os.environ.setdefault("OPENBLAS_NUM_THREADS", "1")

import numpy as np
from PIL import Image, ImageChops, __version__ as pillow_version, features

from independentTruthBank import FAMILIES, PHOTO_ROOT, SEED, dev_path, plant, scene_digest, scenes, source_scene

REPO = Path(__file__).resolve().parents[2]
WORKER_FILES = ("unmixOverlayText", "measuredMarkRemoval")
GIT_SHA = re.compile(r"[a-f0-9]{40}")


def git(*args):
    return subprocess.check_output(("git", "-C", str(REPO), *args), stderr=subprocess.DEVNULL)


def commit(ref):
    return git("rev-parse", "--verify", "--end-of-options", ref + "^{commit}").decode().strip()


def worker_sources(revision):
    if not GIT_SHA.fullmatch(revision):
        raise ValueError("Expected an immutable git revision.")
    return tuple(git("show", f"{revision}:scripts/generalImageWorker/{name}.py") for name in WORKER_FILES)


def worker(sources):
    scope = {}
    for name, source in zip(WORKER_FILES, sources, strict=True):
        exec(compile(source, f"{name}.py", "exec"), scope)
    return scope["edit"]


def measure(pair, edit):
    cx, cy = pair.context[:2]
    px, py = pair.patch[:2]
    before = np.array(pair.marked.crop(pair.context).convert("RGBA"))
    mask = Image.new("L", (before.shape[1], before.shape[0]))
    mask.paste(pair.permission, (px - cx, py - cy))
    matte = np.zeros_like(before)
    matte[..., 3] = np.asarray(mask)
    result = edit({"source": before.copy(), "mask": matte}, {"sourceAssetId": "source"})
    stage = result["pixels"]
    if stage.shape != before.shape or stage.dtype != np.uint8:
        raise ValueError("Expected a matching native 8-bit RGBA worker result.")

    # The worker only receives the native rectangle. Bytes outside it come
    # directly from the marked raster, as they do when a patch is replayed.
    output = pair.marked.copy()
    output.paste(Image.fromarray(stage[..., :3]), (cx, cy))
    rgb_effect = ImageChops.difference(pair.clean, pair.marked)
    effect = rgb_effect.getbbox()
    bounds = pair.context if effect is None else (
        min(cx, effect[0]), min(cy, effect[1]), max(pair.context[2], effect[2]), max(pair.context[3], effect[3]))
    truth = np.asarray(pair.clean.crop(bounds), dtype=np.int16)
    marked = np.asarray(pair.marked.crop(bounds), dtype=np.int16)
    recovered = np.asarray(output.crop(bounds), dtype=np.int16)
    affected = np.any(truth != marked, axis=2)
    changed = np.any(marked != recovered, axis=2)
    delta = np.abs(recovered - truth)
    alpha_changed = int(np.count_nonzero(before[..., 3] != stage[..., 3]))

    def placed(image):
        full = Image.new("L", (bounds[2] - bounds[0], bounds[3] - bounds[1]))
        full.paste(image, (px - bounds[0], py - bounds[1]))
        return np.asarray(full) > 0

    ink = placed(pair.ink)
    support = affected | ink | placed(pair.shadow)
    permission = placed(pair.permission)
    # No mark has no physical support. Score the requested area so a sham edit
    # still accrues truth error if the remover fills it.
    if not support.any():
        support = permission
    before_error = float(np.abs(marked - truth)[support].mean()) if support.any() else 0.0
    after_error = float(delta[support].mean()) if support.any() else 0.0
    return {
        "truthError": after_error,
        "markedError": before_error,
        "exteriorWrites": int(np.count_nonzero(changed & ~affected)),
        "forbiddenWrites": int(np.count_nonzero(changed & ~permission)),
        "protectedWrites": int(np.count_nonzero(changed & placed(pair.protected))),
        "alphaWrites": alpha_changed,
        "changed": int(changed.sum()),
        "method": int(result["measurements"]["removalMethod"]),
        "outputDigest": sha256(stage.tobytes()).hexdigest(),
    }


def summarize(rows):
    families = {}
    for (bank, family), cases in sorted(rows.items()):
        arms = {}
        for arm in ("main", "candidate"):
            results = [case[arm] for case in cases]
            arms[arm] = {
                "truthError": round(mean(row["truthError"] for row in results), 6),
                "markedError": round(mean(row["markedError"] for row in results), 6),
                "exteriorWrites": sum(row["exteriorWrites"] for row in results),
                "forbiddenWrites": sum(row["forbiddenWrites"] for row in results),
                "protectedWrites": sum(row["protectedWrites"] for row in results),
                "alphaWrites": sum(row["alphaWrites"] for row in results),
                "editedCases": sum(row["changed"] > 0 for row in results),
                "methods": dict(sorted(Counter(row["method"] for row in results).items())),
            }
        families.setdefault(bank, {})[family] = {"cases": len(cases), **arms}
    return families


def compare(revision, base, photos, seed):
    started = perf_counter()
    main_sources = worker_sources(base)
    candidate_sources = worker_sources(revision)
    main_edit = worker(main_sources)
    candidate_edit = main_edit if main_sources == candidate_sources else worker(candidate_sources)
    rows = defaultdict(list)
    unique_photos = set()
    changed = []
    case_inputs = []
    counts = Counter()
    for scene in scenes(photos, seed):
        source = source_scene(scene)
        digest = scene_digest(source)
        if digest in unique_photos:
            raise ValueError("A decoded photo was repeated across bank rows.")
        unique_photos.add(digest)
        for family in FAMILIES:
            pair = plant(source, scene, family)
            before = measure(pair, main_edit)
            after = before if main_edit is candidate_edit else measure(pair, candidate_edit)
            case_id = f"{scene.id}/{family}"
            if before["outputDigest"] != after["outputDigest"]:
                changed.append(case_id)
            counts[f"{scene.split}/{scene.surface}/{'native' if scene.native else '1MP'}"] += 1
            rows[scene.split, family].append({"main": before, "candidate": after})
            case_inputs.append({"id": case_id, "split": scene.split, "source": digest, "size": source.size,
                                "marked": scene_digest(pair.marked), "clean": scene_digest(pair.clean),
                                "permission": scene_digest(pair.permission), "parameters": pair.parameters})
    return {
        "main": base, "revision": revision, "seed": seed,
        "codec": {"pillow": pillow_version, "jpeg": features.version_codec("jpg"), "webp": features.version("webp")},
        "photos": len(unique_photos), "wallSeconds": round(perf_counter() - started, 3),
        "measureEditCalls": {"main": len(case_inputs),
            "candidate": len(case_inputs) if main_edit is not candidate_edit else 0 },
        "candidateSharesIdenticalWorkerSources": main_edit is candidate_edit,
        "coverage": dict(counts), "truth": summarize(rows),
        "identity": {"cases": len(case_inputs), "differentCases": changed},
        "inputs": case_inputs,
    }


def read_report(path):
    with dev_path(path).open() as stream:
        return json.load(stream)


def add_receipts(report, args):
    if args.guards:
        guards = read_report(args.guards)
        if guards["main"] != report["main"] or guards["revision"] != report["revision"]:
            raise ValueError("Guard receipt revisions do not match the comparison.")
        report["guards"] = {"ratchetPass": guards["pass"], **guards["counts"]}
    if args.identity:
        identity = read_report(args.identity)
        if identity["base"] != report["main"] or identity["candidate"] != report["revision"]:
            raise ValueError("Identity receipt revisions do not match the comparison.")
        report["savedIdentity"] = {key: identity[key] for key in ("banks", "allowChanged", "unexpected", "allowedDifferences")}
    if args.live:
        live = read_report(args.live)
        if live["offline"] is not False or live["revisions"]["A"] != report["main"] or live["revisions"]["B"] != report["revision"]:
            raise ValueError("Live receipt revisions or evidence mode do not match the comparison.")
        match = next(item for item in live["comparisons"] if item["pair"] == "AB")
        estimate = match["rubric"]["estimate"]
        if estimate and estimate["interval"] is not None and estimate["detectableDifference"] is not None:
            lo, hi = estimate["interval"]
            delta, mde = estimate["difference"], estimate["detectableDifference"]
            if not all(isfinite(value) for value in (lo, hi, delta, mde)) or lo > hi or mde < 0:
                raise ValueError("Invalid paired live uncertainty.")
            power = "below MDE" if abs(delta) < mde else ("inconclusive" if lo <= 0 <= hi else "resolved")
            report["live"] = {"difference": delta, "interval90": (lo, hi), "mde": mde, "power": power}


def print_summary(report, live):
    print(f"Revision {report['revision']} against main {report['main']}")
    print("Bank  Family        N   Main MAE   Candidate MAE   Input MAE   Candidate exterior/protected writes")
    for bank, families in report["truth"].items():
        for family, row in families.items():
            candidate = row["candidate"]
            print(f"{bank:<5} {family:<12} {row['cases']:>2}   {row['main']['truthError']:>8.3f}   "
                  f"{candidate['truthError']:>13.3f}   {candidate['markedError']:>9.3f}   "
                  f"{candidate['exteriorWrites']}/{candidate['protectedWrites']}")
    identity = report["identity"]
    print(f"Local worker identity {identity['cases'] - len(identity['differentCases'])}/{identity['cases']}")
    if "savedIdentity" in report:
        saved = report["savedIdentity"]
        print(f"Saved identity {len(saved['unexpected'])} unexpected, {len(saved['allowedDifferences'])} allowed, "
              f"allow-list {saved['allowChanged']}")
    guards = report.get("guards")
    if guards is None:
        print("Guard receipts unavailable.")
    else:
        for name, values in guards.items():
            if name != "failures":
                print(f"{name} {values}")
    if live is None:
        print("Live score unavailable.")
    else:
        lo, hi = live["interval90"]
        print(f"Live rubric {live['difference']:+.4f} (90% CI [{lo:+.4f}, {hi:+.4f}], "
              f"MDE {live['mde']:.4f}, {live['power']})")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--main", default="main")
    parser.add_argument("--revision", default="HEAD")
    parser.add_argument("--photos", type=Path, default=PHOTO_ROOT)
    parser.add_argument("--seed", type=int, default=SEED)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--guards", type=Path, help="engine:guards ratchet receipt")
    parser.add_argument("--identity", type=Path, help="engine:guards identity receipt")
    parser.add_argument("--live", type=Path, help="optional saved live interleaved A/B report")
    args = parser.parse_args()
    output = dev_path(args.out, exists=False)
    if output.exists():
        raise FileExistsError(output)
    output.parent.mkdir(parents=True, exist_ok=True)
    report = compare(commit(args.revision), commit(args.main), args.photos, args.seed)
    add_receipts(report, args)
    receipt = json.dumps(report, indent=2, allow_nan=False) + '\n'
    with output.open("x") as stream:
        stream.write(receipt)
    print_summary(report, report.get("live"))


if __name__ == "__main__":
    main()
