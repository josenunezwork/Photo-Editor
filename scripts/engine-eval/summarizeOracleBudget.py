"""Summarize a complete, paired removal stage substitution study."""
import argparse
from collections import Counter
import csv
import json
from statistics import mean
import sys

from oracleBudget import checked

SINGLES = ("ink", "inkShadow", "parameters", "route", "repair")
ARMS = ("main", *SINGLES, "inkParameters", "unionParameters", "all", "floor")


def avg(rows, arm, metric):
    use = [row["scores"][arm][metric] for row in rows if row["scores"][arm][metric] is not None]
    return mean(use) if use else None


def exact(rows, arm):
    return 100 * mean(1 - row["scores"][arm]["outsideChanged"] / row["scores"][arm]["outsidePixels"]
                      for row in rows)


def n(value, digits=2):
    return "—" if value is None else f"{value:.{digits}f}"


def pct(gain, gap):
    return f"{round(100 * gain / gap):+d}%" if gap > 0 else f"{gain:+.2f} levels"


def table(columns, rows):
    def line(row):
        return "| " + " | ".join(map(str, row)) + " |"

    return "\n".join([line(columns), line(["---"] * len(columns)), *(line(row) for row in rows)])


def groups(rows):
    yield "Overall", rows
    for bank, keep in (("v1", False), ("v2", True)):
        subset = [row for row in rows if row["id"].startswith("v2-") == keep]
        yield bank, subset
        for group in dict.fromkeys(row["group"] for row in subset):
            yield f"{bank} {group}", [row for row in subset if row["group"] == group]


def totals(rows, arm):
    return sum(row["scores"][arm]["id"] != "no-draft" for row in rows)


def budgets(rows):
    for label, group in groups(rows):
        losses = {arm: avg(group, arm, "loss") for arm in ARMS}
        base, all_oracle = losses["main"], losses["all"]
        gain = lambda arm: base - losses[arm]
        yield [label, len(group), n(base), n(all_oracle), n(losses["floor"]),
               *(pct(gain(arm), gain("all")) for arm in SINGLES),
               f"{sum(row['needsCapability'] for row in group)}/{len(group)}"]


def interactions(rows):
    for label, group in groups(rows):
        if not any(row["parameters"]["hasCompanion"] for row in group):
            continue
        losses = {arm: avg(group, arm, "loss") for arm in ARMS}
        param = losses["main"] - losses["parameters"]
        ink_param = losses["ink"] - losses["inkParameters"]
        union_param = losses["inkShadow"] - losses["unionParameters"]
        yield [label, n(param), n(ink_param), n(union_param), n(union_param - param),
               n(losses["ink"] - losses["inkShadow"])]


def render(study):
    rows = study["cases"]
    print("### Single-stage gap recovered\n")
    print(table(("Family", "Cases", "Main", "All", "Floor", "Ink", "Ink + shadow",
                 "Parameters", "Route", "Repair", "Above screen"), budgets(rows)))
    print("\n### Region error and preservation\n")
    print(table(("Arm", "Delivered", "Ink MAE", "Shadow MAE", "Outside exact", "Outside RGB changes", "Ghost"),
                [[arm, f"{totals(rows, arm)}/{len(rows)}", n(avg(rows, arm, "ink")),
                  n(avg(rows, arm, "shadow")), f"{exact(rows, arm):.4f}%",
                  sum(row["scores"][arm]["outsideChanged"] for row in rows), n(avg(rows, arm, "ghost"), 3)]
                 for arm in ARMS]))
    print("\n### Region error by family\n")
    print(table(("Family", "Ink main / all / floor", "Shadow main / all / floor", "Outside exact main / all / floor",
                 "Ghost main / all / floor"),
                [[label, *(" / ".join(n(avg(group, arm, metric), decimals) for arm in ("main", "all", "floor"))
                           for metric, decimals in (("ink", 2), ("shadow", 2))),
                  " / ".join(f"{exact(group, arm):.3f}%" for arm in ("main", "all", "floor")),
                  " / ".join(n(avg(group, arm, "ghost"), 3) for arm in ("main", "all", "floor"))]
                 for label, group in groups(rows)]))
    print("\n### Parameter and mask interaction\n")
    print(table(("Family", "Parameter gain with main mask", "With exact ink", "With ink + shadow",
                 "Interaction vs main mask", "Shadow added to ink, estimated parameters"), interactions(rows)))
    print("\n### Cases above the visibility screen in every perfect-input draft\n")
    print(table(("Case", "Floor route", "Floor ink", "Floor shadow", "1:1 crop"),
                [[row["id"], row["scores"]["floor"]["id"].rsplit(":", 1)[-1],
                  n(row["scores"]["floor"]["ink"]), n(row["scores"]["floor"]["shadow"]),
                  f"[PNG](../../.tmp/p26oracle/{row['cropFile']})"] for row in rows if row["needsCapability"]]))
    print("\n### Execution audit\n")
    variants = [(row, arm) for row in rows for arm in ("main", "ink", "parameters", "inkParameters",
                *(("inkShadow", "unionParameters") if row["parameters"]["hasCompanion"] else ()))]
    seen = Counter()
    for row, arm in variants:
        result = row["arms"][arm]
        seen.update(result["trace"])
        seen.update({"candidateCount": len(result["candidates"]), "repairCompared": result["repairCompared"],
                     "repairRejected": result["repairRejected"], "refusedRoutes": len(result["refused"])})
    print(f"{len(variants)} distinct case-arm combinations. " + ", ".join(f"{key}={value}" for key, value in seen.items()) + ".")


def compact(study):
    metrics = ("id", "ink", "shadow", "loss", "ghost", "outsideChanged", "outsidePixels",
               "alphaChanged", "outsidePreviewScope", "outsideNativeScope", "hardChecks", "digest")
    writer = csv.writer(sys.stdout, lineterminator="\n")
    writer.writerow(("case", "family", "grounding", "width", "height", "sourceSha256",
                     "arm", "aboveScreen", "crop", *metrics))
    for row in study["cases"]:
        for arm in ARMS:
            score = row["scores"][arm]
            writer.writerow((row["id"], row["group"], row["grounding"], row["nativeWidth"],
                             row["nativeHeight"], row["sha256"], arm, row["needsCapability"], row["cropFile"],
                             *(score[metric] for metric in metrics)))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("receipt", type=checked)
    parser.add_argument("--csv", action="store_true")
    args = parser.parse_args()
    data = args.receipt.read_bytes()
    study = json.loads(data)
    rows = study["cases"]
    if not study["complete"] or len(rows) != 80 or len({row["id"] for row in rows}) != 80:
        raise ValueError("Expected all 80 distinct cases before reporting.")
    if sum(row["id"].startswith("v2-") for row in rows) != 28:
        raise ValueError("Expected 28 v2 cases.")
    if args.csv:
        compact(study)
    else:
        render(study)


if __name__ == "__main__":
    main()
