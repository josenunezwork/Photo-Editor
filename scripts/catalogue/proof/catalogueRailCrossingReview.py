"""Build the fixed 48 whole-image pairs and their six original 1:1 crops."""
import argparse
from html import escape
import json
from pathlib import Path
import re

import numpy as np

from cohortFillReview import asset, overview
from cohortText import child, digest, safe
from cohortTextProof import rgba


def review(replay, archive, out):
    receipt = json.loads(child(replay, "replay.json").read_text())
    fixed = [row for row in receipt["rows"] if "cropBoxes" in row]
    if len(fixed) != 48 or len({row["id"] for row in fixed}) != 48:
        raise ValueError("Expected the frozen 48-photo review")
    sections, page = [], []
    out.mkdir()
    for index, row in enumerate(fixed, 1):
        case = row["id"]
        if not re.fullmatch(r"v2-catalogue-mask-\d+", case):
            raise ValueError("Invalid catalogue development case id")
        image = child(archive, f"{case}-input.png")
        before = child(archive, f"{case}-before.png")
        after = child(replay, f"{case}-after.png")
        if digest(before.read_bytes()) != row["beforeSha256"] or digest(after.read_bytes()) != row["afterSha256"]:
            raise ValueError(f"Paired draft digest changed for {case}")
        pair = {"input": rgba(image), "before": rgba(before), "after": rgba(after)}
        delta = pair["before"] != pair["after"]
        if np.any(delta[..., 3]) or np.count_nonzero(np.any(delta, axis=-1)) != row["nativeChanged"]:
            raise ValueError(f"Rail stage pixel counts disagree for {case}")
        boxes = row["cropBoxes"]
        if len(boxes) != 6 or any(x1 - x0 != 164 or y1 - y0 != 116 for x0, y0, x1, y1 in boxes):
            raise ValueError(f"Expected six 164 × 116 crops for {case}")
        asset(out, case, pair, boxes)
        page.append((case, pair))
        if index % 4 == 0:
            overview(out, index // 4, page)
            page.clear()
        photos = "".join(
            f'<figure><a href="{case}-{role}.png"><img src="{case}-{role}.png" alt="{role} at native size" '
            f'loading="lazy"></a><figcaption>{role}</figcaption></figure>' for role in pair
        )
        sections.append(f'<section id="{case}"><h2>{case[-4:]} · {escape(row["artwork"])}</h2>'
                        f'<div class="photos">{photos}</div><a href="{case}-crops.png">Six 1:1 crops</a></section>')
    child(out, "index.html", exists=False).write_text("\n".join([
        '<!doctype html><meta charset="utf-8"><title>Catalogue rail crossing review</title>',
        '<style>body{font:16px system-ui;margin:24px;background:#edf0f5;color:#181c28}'
        'section{background:white;margin:24px 0;padding:16px}img{width:180px;height:auto;display:block}'
        '.photos{display:flex;gap:12px}figure{margin:0}a:focus-visible{outline:3px solid #1457a8}</style>',
        '<h1>Catalogue rail crossing review</h1>', *sections,
    ]))
    print(json.dumps({"wholePairs": len(fixed), "nativeCropSets": len(fixed)}))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("replay", "archive", "out"):
        parser.add_argument(f"--{name}", type=Path, required=True)
    args = parser.parse_args()
    out = safe(args.out, exists=False)
    if not out.is_relative_to(Path.cwd().resolve() / ".tmp"):
        raise ValueError("Write review assets under the worktree .tmp directory")
    review(safe(args.replay), safe(args.archive), out)
