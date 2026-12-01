"""Prepare the registered development banks with the exact plant metadata."""
import argparse
import json
from pathlib import Path
import re
import sys


def checked(path):
    path = Path(path)
    forbidden = re.compile(r"holdout|heldout|held[-_]out", re.I)
    for candidate in (path, path.absolute()):
        if forbidden.search(str(candidate)):
            raise ValueError("Expected a development path.")
    resolved = path.resolve()
    if forbidden.search(str(resolved)):
        raise ValueError("Expected a development path.")
    return resolved


HERE = checked(__file__).parent
sys.path.insert(0, str(HERE))

from rehearseStructuredRemoval import STORES, prepare as prepare_v1
from removalPhysicsV2 import prepare as prepare_v2


def capture(case, shadow, colour, opacity, model, opaque, single_cast):
    checked(case / "oracle-shadow.png").parent.mkdir(parents=True, exist_ok=True)
    shadow.save(checked(case / "oracle-shadow.png"), compress_level=1)
    checked(case / "oracle-parameters.json").write_text(json.dumps({
        "colour": colour, "opacity": opacity, "shadow": model,
        "opaque": opaque, "singleCast": single_cast, "hasCompanion": shadow.getbbox() is not None,
    }) + "\n")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=checked, required=True)
    parser.add_argument("--photos", type=checked, required=True)
    args = parser.parse_args()
    args.out.mkdir(parents=True, exist_ok=False)
    v1 = checked(args.out / "v1")
    v1.mkdir()
    prepare_v1(args.photos, v1, oracle_capture=capture, safe_path=checked)
    prepare_v2(args.photos, checked(args.out / "v2"), STORES, oracle_capture=capture)


if __name__ == "__main__":
    main()
