#!/usr/bin/env python3
"""Summarize accepted PERF3 IO/CAS receipts without rerunning any workload.

The parser intentionally treats UUID-bearing archive filenames as unstable. It
compares ordered raster/mask roles, dimensions, decoded byte counts, and decoded
hashes, then reports archive-container bytes separately. It also preserves the
distinction between measured stage records and receipts that explicitly omit
them (for example the candidate CAS worker path).
"""

from __future__ import annotations

import argparse
import json
import math
import statistics
from pathlib import Path
from typing import Any

Json = Any


def load(path: str) -> Json:
    with open(path, encoding="utf-8") as handle:
        return json.load(handle)


def median(values: list[float | int]) -> float | None:
    return statistics.median(values) if values else None


def delta_percent(candidate: float | None, baseline: float | None) -> float | None:
    if candidate is None or baseline in (None, 0):
        return None
    return (candidate - baseline) / baseline * 100


def finite_number(value: Json) -> bool:
    return isinstance(value, (int, float)) and math.isfinite(value)


def metric_medians(rows: list[dict[str, Json]], key: str) -> dict[str, float | None]:
    ordered = [row[key] for row in rows if finite_number(row.get(key))]
    return {
        "all": median(ordered),
        "count": len(ordered),
        "coldFirst": ordered[0] if ordered else None,
        "warmedLast2Median": median(ordered[-2:]),
    }


def asset_signature(asset: dict[str, Json]) -> dict[str, Json]:
    path = str(asset.get("asset", ""))
    kind = "mask" if path.startswith("masks/") else "raster" if path.startswith("layers/") else path.split("/", 1)[0]
    return {
        "kind": kind,
        "width": asset.get("width"),
        "height": asset.get("height"),
        "decodedBytes": asset.get("decodedBytes"),
        "decodedSha256": asset.get("decodedSha256"),
    }


def archive_signature(action: dict[str, Json]) -> dict[str, Json]:
    archive = action.get("archive", {})
    return {
        "archiveBytes": archive.get("archiveBytes"),
        "manifestLayers": archive.get("manifestLayers"),
        "assets": [asset_signature(asset) for asset in archive.get("assets", [])],
    }


def export_signature(action: dict[str, Json]) -> dict[str, Json]:
    return {
        "bytes": action.get("bytes"),
        "width": action.get("width"),
        "height": action.get("height"),
        "decodedSha256": action.get("decodedSha256"),
    }


def io_parity(baseline: Json, candidate: Json) -> dict[str, Json]:
    rows: list[dict[str, Json]] = []
    base_by_case: dict[str, list[dict[str, Json]]] = {}
    candidate_by_case: dict[str, list[dict[str, Json]]] = {}
    for result in baseline.get("results", []):
        base_by_case.setdefault(str(result.get("case", "unknown")), []).append(result)
    for result in candidate.get("results", []):
        candidate_by_case.setdefault(str(result.get("case", "unknown")), []).append(result)
    for case in sorted(set(base_by_case) | set(candidate_by_case)):
        for occurrence in range(max(len(base_by_case.get(case, [])), len(candidate_by_case.get(case, [])))):
            base_result = base_by_case.get(case, [])[occurrence] if occurrence < len(base_by_case.get(case, [])) else {}
            cand_result = candidate_by_case.get(case, [])[occurrence] if occurrence < len(candidate_by_case.get(case, [])) else {}
            case_label = case if occurrence == 0 else f"{case}#{occurrence + 1}"
            base_saves = base_result.get("save", {}).get("actions", [])
            cand_saves = cand_result.get("save", {}).get("actions", [])
            base_exports = base_result.get("export", {}).get("actions", [])
            cand_exports = cand_result.get("export", {}).get("actions", [])
            save_rows = []
            for action_index, (base_action, cand_action) in enumerate(zip(base_saves, cand_saves), start=1):
                base_sig = archive_signature(base_action)
                cand_sig = archive_signature(cand_action)
                base_assets = base_sig["assets"]
                cand_assets = cand_sig["assets"]
                save_rows.append({
                    "rep": action_index,
                    "archiveBytes": {"baseline": base_sig["archiveBytes"], "candidate": cand_sig["archiveBytes"]},
                    "archiveByteDelta": cand_sig["archiveBytes"] - base_sig["archiveBytes"],
                    "rasterMaskParity": base_assets == cand_assets,
                    "rasterMaskMismatches": [] if base_assets == cand_assets else {"baseline": base_assets, "candidate": cand_assets},
                })
            export_rows = []
            for action_index, (base_action, cand_action) in enumerate(zip(base_exports, cand_exports), start=1):
                base_sig = export_signature(base_action)
                cand_sig = export_signature(cand_action)
                export_rows.append({
                    "rep": action_index,
                    "baseline": base_sig,
                    "candidate": cand_sig,
                    "parity": base_sig == cand_sig,
                })
            rows.append({"case": case_label, "save": save_rows, "export": export_rows})
    all_save_parity = all(row["rasterMaskParity"] for result in rows for row in result["save"])
    all_export_parity = all(row["parity"] for result in rows for row in result["export"])
    return {
        "resultCountCompared": len(rows),
        "allSaveRasterMaskParity": all_save_parity,
        "allExportParity": all_export_parity,
        "cases": rows,
    }


def io_action_rows(document: Json, phase: str) -> dict[str, list[dict[str, Json]]]:
    grouped: dict[str, list[dict[str, Json]]] = {}
    occurrences: dict[str, int] = {}
    for result in document.get("results", []):
        base_case = str(result.get("case", "unknown"))
        occurrences[base_case] = occurrences.get(base_case, 0) + 1
        case = base_case if occurrences[base_case] == 1 else f"{base_case}#{occurrences[base_case]}"
        elapsed = result.get("elapsedMs", {}).get(f"{phase}ToVisible", [])
        responsiveness = result.get("responsiveness", {}).get(phase, [])
        stages = result.get("stages", {}).get(phase, [])
        rows: list[dict[str, Json]] = []
        for index, total in enumerate(elapsed):
            resp = responsiveness[index] if index < len(responsiveness) else {}
            stage_groups = stages[index] if index < len(stages) else []
            stage_totals: dict[str, float] = {}
            for record in stage_groups:
                name = record.get("name")
                duration = record.get("ms")
                if isinstance(name, str) and finite_number(duration):
                    stage_totals[name] = stage_totals.get(name, 0) + duration
            rows.append({
                "rep": index + 1,
                "totalMs": total,
                "longestFrameMs": resp.get("maxFrameMs"),
                "tbtMs": resp.get("totalBlockingTimeMs"),
                "dominantStage": max(stage_totals, key=stage_totals.get) if stage_totals else None,
                "stageTotalsMs": stage_totals,
            })
        grouped[case] = rows
    return grouped


def io_metrics(document: Json) -> dict[str, Json]:
    output: dict[str, Json] = {}
    for phase in ("save", "export"):
        output[phase] = {}
        for case, rows in io_action_rows(document, phase).items():
            output[phase][case] = {
                "repetitions": rows,
                "medians": {key: metric_medians(rows, key) for key in ("totalMs", "longestFrameMs", "tbtMs")},
                "stageMediansMs": {
                    stage: median([row["stageTotalsMs"][stage] for row in rows if stage in row["stageTotalsMs"]])
                    for stage in sorted({stage for row in rows for stage in row["stageTotalsMs"]})
                },
                "processRss": {
                    "peakRssKb": next((r.get("memory", {}).get("peakRssKb") for r in document.get("results", []) if r.get("case") == case), None),
                    "scope": "whole receipt case; per-action RSS and cold/warmed split are not recorded",
                },
            }
            stage_medians = output[phase][case]["stageMediansMs"]
            output[phase][case]["dominantStageByMedian"] = max(stage_medians, key=stage_medians.get) if stage_medians else None
    return output


def compare_io_metrics(base: Json, candidate: Json) -> dict[str, Json]:
    output: dict[str, Json] = {}
    for phase in ("save", "export"):
        output[phase] = {}
        for case in sorted(set(base[phase]) & set(candidate[phase])):
            output[phase][case] = {}
            for metric in ("totalMs", "longestFrameMs", "tbtMs"):
                base_medians = base[phase][case]["medians"][metric]
                candidate_medians = candidate[phase][case]["medians"][metric]
                output[phase][case][metric] = {
                    "coldFirst": {
                        "baseline": base_medians["coldFirst"],
                        "candidate": candidate_medians["coldFirst"],
                        "candidateMinusBaselinePercent": delta_percent(candidate_medians["coldFirst"], base_medians["coldFirst"]),
                    },
                    "warmedLast2Median": {
                        "baseline": base_medians["warmedLast2Median"],
                        "candidate": candidate_medians["warmedLast2Median"],
                        "candidateMinusBaselinePercent": delta_percent(candidate_medians["warmedLast2Median"], base_medians["warmedLast2Median"]),
                    },
                }
            output[phase][case]["processRss"] = {
                "baselinePeakRssKb": base[phase][case]["processRss"]["peakRssKb"],
                "candidatePeakRssKb": candidate[phase][case]["processRss"]["peakRssKb"],
                "candidateMinusBaselinePercent": delta_percent(
                    candidate[phase][case]["processRss"]["peakRssKb"],
                    base[phase][case]["processRss"]["peakRssKb"],
                ),
                "scope": "whole receipt case; no per-action cold/warmed split",
            }
    return output


def cas_rows(document: Json) -> list[dict[str, Json]]:
    rows = []
    for result in document.get("results", []):
        response = result.get("responsiveness", {})
        memory = result.get("memory", {})
        records = result.get("records", [])
        stage_totals = {record.get("name"): record.get("ms") for record in records if isinstance(record, dict) and isinstance(record.get("name"), str) and finite_number(record.get("ms"))}
        rows.append({
            "iteration": result.get("iteration"),
            "case": result.get("case"),
            "totalMs": result.get("elapsedMs", {}).get("submitToStableCanvas"),
            "longestFrameMs": response.get("maxFrameMs"),
            "tbtMs": response.get("totalBlockingTimeMs"),
            "processRssKb": memory.get("peakRssKb"),
            "visibleSuccess": result.get("visibleSuccess"),
            "publicationFeedback": result.get("publicationFeedback"),
            "dominantStage": max(stage_totals, key=stage_totals.get) if stage_totals else None,
            "stageTotalsMs": stage_totals,
            "export": export_signature(result.get("export", {}).get("result", {})),
            "historyExportParity": all(
                result.get("historyVerification", {}).get(key) == result.get("export", {}).get("result")
                for key in ("resultExport", "redoExport")
            ),
        })
    return rows


def cas_metrics(document: Json) -> dict[str, Json]:
    grouped: dict[str, list[dict[str, Json]]] = {}
    for row in cas_rows(document):
        grouped.setdefault(str(row["case"]), []).append(row)
    output: dict[str, Json] = {}
    for case, rows in grouped.items():
        rows.sort(key=lambda row: row.get("iteration") or 0)
        output[case] = {
            "repetitions": rows,
            "medians": {key: metric_medians(rows, key) for key in ("totalMs", "longestFrameMs", "tbtMs", "processRssKb")},
            "dominantStageByRep": [
                {"iteration": row["iteration"], "dominantStage": row["dominantStage"], "stageTotalsMs": row["stageTotalsMs"]}
                for row in rows
            ],
            "stageCoverage": "numeric records unavailable for this receipt" if not any(row["stageTotalsMs"] for row in rows) else "numeric records present",
        }
    probe = document.get("resamplerProbe")
    if isinstance(probe, dict):
        runs = probe.get("runs", [])
        output["__resamplerProbe"] = {
            "helperOnly": probe.get("helperOnly"),
            "outputHashSet": sorted({run.get("outputSha256") for run in runs}),
            "outputBytesSet": sorted({run.get("outputBytes") for run in runs}),
            "elapsedMs": metric_medians([{"elapsedMs": run.get("elapsedMs")} for run in runs], "elapsedMs"),
        }
    return output


def cas_export_parity(baseline: Json, candidate: Json) -> list[dict[str, Json]]:
    base_rows = {(row.get("case"), row.get("iteration")): row for row in cas_rows(baseline)}
    candidate_rows = {(row.get("case"), row.get("iteration")): row for row in cas_rows(candidate)}
    output = []
    for key in sorted(set(base_rows) | set(candidate_rows), key=lambda value: (str(value[0]), value[1] or 0)):
        base_row = base_rows.get(key, {})
        candidate_row = candidate_rows.get(key, {})
        output.append({
            "case": key[0],
            "iteration": key[1],
            "exportParity": base_row.get("export") == candidate_row.get("export"),
            "baseline": base_row.get("export"),
            "candidate": candidate_row.get("export"),
        })
    return output


def compare_cas_metrics(base: Json, cand: Json) -> dict[str, Json]:
    base_metrics = cas_metrics(base)
    cand_metrics = cas_metrics(cand)
    cases: dict[str, Json] = {}
    for case in sorted(set(base_metrics) & set(cand_metrics)):
        if case.startswith("__"):
            continue
        base_medians = base_metrics[case]["medians"]
        cand_medians = cand_metrics[case]["medians"]
        cases[case] = {
            metric: {
                "baseline": base_medians[metric]["warmedLast2Median"],
                "candidate": cand_medians[metric]["warmedLast2Median"],
                "candidateMinusBaselinePercent": delta_percent(cand_medians[metric]["warmedLast2Median"], base_medians[metric]["warmedLast2Median"]),
            }
            for metric in ("totalMs", "longestFrameMs", "tbtMs", "processRssKb")
        }
    return cases


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--io-baseline", required=True)
    parser.add_argument("--io-candidate", required=True)
    parser.add_argument("--cas-baseline", required=True)
    parser.add_argument("--cas-candidate", required=True)
    parser.add_argument("--json-out")
    args = parser.parse_args()

    io_base = load(args.io_baseline)
    io_candidate = load(args.io_candidate)
    cas_base = load(args.cas_baseline)
    cas_candidate = load(args.cas_candidate)
    report = {
        "inputs": {
            "ioBaseline": args.io_baseline,
            "ioCandidate": args.io_candidate,
            "casBaseline": args.cas_baseline,
            "casCandidate": args.cas_candidate,
        },
        "ioParity": io_parity(io_base, io_candidate),
        "io": {
            "baseline": io_metrics(io_base),
            "candidate": io_metrics(io_candidate),
        },
        "ioCandidateVsBaseline": compare_io_metrics(io_metrics(io_base), io_metrics(io_candidate)),
        "cas": {
            "baseline": cas_metrics(cas_base),
            "candidate": cas_metrics(cas_candidate),
            "candidateVsBaselineWarmedLast2": compare_cas_metrics(cas_base, cas_candidate),
        },
        "casExportParity": cas_export_parity(cas_base, cas_candidate),
    }
    text = json.dumps(report, indent=2, sort_keys=True)
    if args.json_out:
        Path(args.json_out).write_text(text + "\n", encoding="utf-8")
    print(text)


if __name__ == "__main__":
    main()
