"""Summarize paired native truth and publication receipts without opening other photos."""
import argparse
from collections import Counter
import hashlib
import json
from pathlib import Path
from statistics import mean
import sys

import numpy as np

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from cohortTextProof import PRIMARY, child, rgba, rgba_digest, safe, write_json
from cohortTextRealProof import load


def mean_defined(values):
    present = [value for value in values if value is not None]
    return mean(present) if present else None


def plant_exterior(bank, results, key, arms):
    case = safe(bank / key)
    marked = rgba(child(case, "source.png"))
    clean = rgba(child(case, "clean.png"))
    ink = rgba(child(case, "ink.png"))[..., 0]
    shadow = rgba(child(case, "shadow.png"))[..., 0]
    outside_truth = (ink == 0) & (shadow == 0)
    clean_exterior = outside_truth & np.all(marked == clean, axis=-1)
    for name, arm in arms.items():
        draft = rgba(child(results, f"{key}-{name}.png"))
        changed = np.any(marked != draft, axis=-1)
        arm["exterior"] = {
            "outsideTruthWrites": int(np.count_nonzero(changed & outside_truth)),
            "outsideTruthPixels": int(np.count_nonzero(outside_truth)),
            "cleanExteriorWrites": int(np.count_nonzero(changed & clean_exterior)),
            "cleanExteriorPixels": int(np.count_nonzero(clean_exterior)),
            "rasterSha256": rgba_digest(draft),
        }
        if name == "exact" and arm["exterior"]["outsideTruthWrites"]:
            raise ValueError(f"Oracle wrote beyond true support: {key}")


def paired(bank, results):
    rows = []
    for entry in load(bank / "cases.json"):
        if "artwork" not in entry:
            raise ValueError("Expected the planted truth bank")
        key = entry["case"]["id"]
        rec = load(child(results, key + ".json"))
        if rec["id"] != key or set(entry["plantScenes"]).intersection(entry["estimateScenes"]):
            raise ValueError(f"Reused or misbound plant evidence: {key}")
        arms = {arm["arm"]: arm for arm in rec["arms"]}
        plant_exterior(bank, results, key, arms)
        rows.append({"id": key, "artwork": entry["artwork"], "sourceSha256": entry["sourceSha256"],
                     "perturbation": entry["perturbation"], "registration": rec["registration"],
                     "plantScenes": entry["plantScenes"], "estimateScenes": entry["estimateScenes"],
                     "arms": arms})
    if Counter(row["artwork"] for row in rows) != {family: 12 for family in PRIMARY}:
        raise ValueError("Expected twelve scored plants per artwork")
    summaries = {}
    for family in ("all", *PRIMARY):
        group = [row for row in rows if family == "all" or row["artwork"] == family]
        arms = {}
        for arm in ("main", "registered", "cohort", "exact"):
            measures = [row["arms"][arm] for row in group]
            score = [row["score"] for row in measures]
            stats = [row["stats"] for row in measures]
            preview_audits = sum(item.get("previewAudits", 0) for item in stats)
            native_audits = sum(item.get("nativeAudits", 0) for item in stats)
            arms[arm] = {
                "n": len(group), "drafts": sum(bool(s.get("route")) for s in stats),
                "inkMae": mean(item["ink"] for item in score),
                "shadowMae": mean_defined(item["shadow"] for item in score),
                "ghost": mean(item["ghost"] for item in score), "loss": mean(item["loss"] for item in score),
                "cleanOutsideChanges": sum(item["outsideChanged"] for item in score),
                "cleanOutsidePixels": sum(item["outsidePixels"] for item in score),
                "previewOutsideChanges": sum(item["previewOutsideWrites"] for item in stats if item.get("previewAudits"))
                if preview_audits else None,
                "nativeOutsideChanges": sum(item["nativeOutsideWrites"] for item in stats if item.get("nativeAudits"))
                if native_audits else None,
                "alphaChanges": sum(item["alphaChanged"] for item in score),
                "substitutions": sum(item.get("substitutions", 0) for item in stats),
                "previewAudits": preview_audits,
                "nativeAudits": native_audits,
                "workerCalls": dict(Counter(kind for item in stats for kind in item.get("workerCalls", []))),
                "elapsedSeconds": sum(item.get("wallSeconds", 0) for item in stats),
            }
            for field in ("outsideTruthWrites", "outsideTruthPixels", "cleanExteriorWrites", "cleanExteriorPixels"):
                arms[arm][field] = sum(item["exterior"][field] for item in measures)
            for region in ("ink", "shadow", "union"):
                overlap = [item[region + "Coverage"] for item in measures]
                tp, predicted, actual = (sum(item[key] for item in overlap)
                                         for key in ("intersection", "predicted", "actual"))
                arms[arm][region + "Support"] = {"precision": tp / predicted if predicted else None,
                                                "recall": tp / actual if actual else None}
        gap = arms["main"]["loss"] - arms["exact"]["loss"]
        gain = arms["main"]["loss"] - arms["cohort"]["loss"]
        summaries[family] = {"arms": arms, "exactGain": gap, "cohortGain": gain,
                             "shareCaptured": gain / gap if gap > 0 else None}
    return {"summary": summaries, "paired": rows}


def census_groups(census, rows):
    """Recover the census's two largest placements and resolve aliases by source hash."""
    catalogue = {row["sha"]: row for row in rows}
    groups = {}
    for artwork, expected in zip(PRIMARY, (80, 50)):
        representatives = {}
        for item in census:
            mark = item["marks"].get(artwork)
            if not mark:
                continue
            representatives.setdefault(item["sha256"], (item, mark))
        grids = {}
        for sha, (item, mark) in representatives.items():
            if "template" not in mark["evidence"] or sha not in catalogue:
                continue
            size = tuple(item["pixelSize"])
            width, height = item["thumbSize"]
            x, y = size
            if (width - height) * (x - y) < 0:
                x, y = y, x
            box = tuple(round(fraction * pixels) for fraction, pixels in zip(mark["box"], (x, y) * 2))
            grids.setdefault(size, []).append((sha, box))
        cells = []
        for grid in grids.values():
            for _, anchor in grid:
                cells.append(tuple(sorted(sha for sha, box in grid
                                          if max(abs(a - b) for a, b in zip(anchor, box)) <= 2)))
        best = min(cells, key=lambda cell: (-len(cell), cell))
        if len(best) != expected:
            raise ValueError(f"Expected {expected} source-bound cases for {artwork}, got {len(best)}")
        groups[artwork] = [catalogue[sha] for sha in best]
    return groups


def publication(source_root, release, census):
    receipt = load(release / "cohort-removal.json")
    decisions, reasons, by_art = Counter(), Counter(), {}
    worker_calls = Counter()
    original_copies, rows, accepted = 0, [], []
    for row in receipt["rows"]:
        expected = row["outputSha256"]
        relative = Path(row["output"])
        if relative.parent != Path("images"):
            raise ValueError("Unexpected catalogue output location")
        output = child(safe(release / "images"), relative.name).read_bytes()
        if hashlib.sha256(output).hexdigest() != expected:
            raise ValueError("Catalogue output bytes differ from the receipt")
        if not row["selected"]:
            original = child(source_root, row["path"]).read_bytes()
            if original != output:
                raise ValueError("An abstention changed the original file")
            original_copies += 1
        else:
            accepted.append(row["path"])
        if not row["labelled"]:
            continue
        rows.append(row)
        decisions[row["selected"] or "copy"] += 1
        by_art.setdefault(row["artwork"], Counter())[row["selected"] or "copy"] += 1
        reasons[row["reason"] or "registered"] += 1
        for arm, stats in row["engine"].items():
            if stats:
                worker_calls.update((f"{arm}:{kind}" for kind in stats["workerCalls"]))
    groups = {}
    for name, members in census_groups(census, receipt["rows"]).items():
        groups[name] = {"count": len(members), "cases": [item["case"]["id"] for item in members],
                        "arms": catalogue_arms(members),
                        "selected": Counter(item["selected"] or "copy" for item in members)}
    return {"labelled": len(rows), "decisions": decisions, "alignedPlacements": groups, "byArtwork": by_art,
            "arms": catalogue_arms(rows), "maskDecisions": reasons, "workerCalls": worker_calls,
            "accepted": accepted, "originalCopies": original_copies, "providerRequests": receipt["providerRequests"],
            "preparationSeconds": receipt["preparationSeconds"],
            "maskSeconds": sum(row.get("maskSeconds", 0) for row in receipt["rows"]),
            "perPhoto": [{key: row[key] for key in ("case", "path", "sha", "artwork", "width", "height", "reason",
                                                    "engine", "validation", "selected", "outputSha256")} for row in rows],
            "worker": load(release / "engine-worker.json")}


def catalogue_arms(rows):
    arms = {}
    for arm in ("main", "cohort"):
        engine = [row["engine"][arm] for row in rows if row["engine"][arm] is not None]
        validation = [row["validation"][arm] for row in rows if row["validation"][arm] is not None]
        arms[arm] = {
            "attempted": len(engine),
            "drafts": sum(bool(stats.get("route")) for stats in engine),
            "substitutions": sum(stats["substitutions"] for stats in engine),
            "candidateAudits": sum(stats["nativeAudits"] for stats in engine),
            "elapsedSeconds": sum(stats["wallSeconds"] for stats in engine),
            "accepted": sum(item["accepted"] for item in validation),
            "validationReasons": Counter(item["reason"] for item in validation if not item["accepted"]),
        }
    return arms


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path, required=True)
    for name in ("plant-bank", "plant-results", "release", "source-root", "census"):
        parser.add_argument("--" + name, type=Path)
    args = parser.parse_args()
    for key, value in vars(args).items():
        if isinstance(value, Path):
            setattr(args, key, safe(value, exists=key != "out"))
    if (bool(args.plant_bank) != bool(args.plant_results) or bool(args.release) != bool(args.source_root)
            or not (args.plant_bank or args.release)):
        parser.error("Supply the plant bank/results and/or the catalogue root/release")
    result = {}
    if args.plant_bank:
        result["plants"] = paired(safe(args.plant_bank), safe(args.plant_results))
    if args.release:
        if not args.census:
            parser.error("Catalogue summary needs the development census")
        result["catalogue"] = publication(safe(args.source_root), safe(args.release), load(args.census))
    write_json(args.out, result)
    print(json.dumps({key: data.get("summary", {field: value for field, value in data.items() if field != "perPhoto"})
                      for key, data in result.items()}, indent=2))


if __name__ == "__main__":
    main()
