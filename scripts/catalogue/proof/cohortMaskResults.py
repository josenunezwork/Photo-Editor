"""Summarize paired native truth and publication receipts without opening other photos."""
import argparse
from collections import Counter
import hashlib
import json
from pathlib import Path
from statistics import mean
import sys

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from cohortTextProof import PRIMARY, child, safe, write_json
from cohortTextRealProof import load


def mean_defined(values):
    present = [value for value in values if value is not None]
    return mean(present) if present else None


def paired(bank, results):
    rows = []
    for entry in load(bank / "cases.json"):
        if "artwork" not in entry:
            raise ValueError("Expected the planted truth bank")
        key = entry["case"]["id"]
        rec = load(child(results, key + ".json"))
        rows.append({"id": key, "artwork": entry["artwork"], "sourceSha256": entry["sourceSha256"],
                     "perturbation": entry["perturbation"], "registration": rec["registration"],
                     "arms": {arm["arm"]: arm for arm in rec["arms"]}})
    if len(rows) != 24:
        raise ValueError("Expected all 24 scored plants")
    summaries = {}
    for family in ("all", *PRIMARY):
        group = [row for row in rows if family == "all" or row["artwork"] == family]
        arms = {}
        for arm in ("main", "registered", "cohort", "exact"):
            measures = [row["arms"][arm] for row in group]
            score = [row["score"] for row in measures]
            stats = [row["stats"] for row in measures]
            arms[arm] = {
                "n": len(group), "drafts": sum(bool(s.get("route")) for s in stats),
                "inkMae": mean(item["ink"] for item in score),
                "shadowMae": mean_defined(item["shadow"] for item in score),
                "ghost": mean(item["ghost"] for item in score), "loss": mean(item["loss"] for item in score),
                "cleanOutsideChanges": sum(item["outsideChanged"] for item in score),
                "cleanOutsidePixels": sum(item["outsidePixels"] for item in score),
                "previewOutsideChanges": sum(item.get("previewOutsideWrites", 0) for item in stats),
                "nativeOutsideChanges": sum(item.get("nativeOutsideWrites", 0) for item in stats),
                "alphaChanges": sum(item["alphaChanged"] for item in score),
                "workerCalls": dict(Counter(kind for item in stats for kind in item.get("workerCalls", []))),
                "elapsedSeconds": sum(item.get("wallSeconds", 0) for item in stats),
            }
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


def publication(source_root, release):
    receipt = load(release / "cohort-removal.json")
    decisions, reasons, by_art = Counter(), Counter(), {}
    model_calls = Counter()
    original_copies, seen, accepted = 0, 0, []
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
        seen += 1
        decisions[row["selected"] or "copy"] += 1
        by_art.setdefault(row["artwork"], Counter())[row["selected"] or "copy"] += 1
        reasons[row["reason"] or "registered"] += 1
        for arm, stats in row["engine"].items():
            if stats:
                model_calls.update((f"{arm}:{kind}" for kind in stats["workerCalls"]))
    return {"labelled": seen, "decisions": decisions, "byArtwork": by_art,
            "maskDecisions": reasons, "workerCalls": model_calls, "accepted": accepted, "originalCopies": original_copies,
            "preparationSeconds": receipt["preparationSeconds"],
            "maskSeconds": sum(row.get("maskSeconds", 0) for row in receipt["rows"]),
            "worker": load(release / "engine-worker.json")}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path, required=True)
    for name in ("plant-bank", "plant-results", "release", "source-root"):
        parser.add_argument("--" + name, type=Path)
    args = parser.parse_args()
    if (bool(args.plant_bank) != bool(args.plant_results) or bool(args.release) != bool(args.source_root)
            or not (args.plant_bank or args.release)):
        parser.error("Supply the plant bank/results and/or the catalogue root/release")
    result = {}
    if args.plant_bank:
        result["plants"] = paired(safe(args.plant_bank), safe(args.plant_results))
    if args.release:
        result["catalogue"] = publication(safe(args.source_root), safe(args.release))
    write_json(args.out, result)
    print(json.dumps({key: data.get("summary", data) for key, data in result.items()}, indent=2))


if __name__ == "__main__":
    main()
