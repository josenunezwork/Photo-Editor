"""Reads made Photoshop files with psd-tools, a reader that shares no code with the editor's.

    ~/.gimpshop-psdtools/venv/bin/python scripts/bench/compat/photoshopJudge.py <folder>

For each .psd/.psb in the folder it writes <name>.judge.rgba (what it draws from the layers, straight RGBA) and one
judge.json with the layer tree, times and errors. It never writes to a Photoshop file.
"""
import json
import pathlib
import resource
import sys
import time

from psd_tools import PSDImage


def tree(layers):
    out = []
    for layer in layers:
        entry = {"name": layer.name, "kind": layer.kind, "visible": layer.visible, "box": list(layer.bbox),
                 "blend": layer.blend_mode.name.lower(), "opacity": layer.opacity, "mask": layer.has_mask(),
                 "effects": [type(effect).__name__ for effect in layer.effects] if layer.has_effects() else []}
        if layer.kind == "type":
            entry["text"] = layer.text
        if layer.is_group():
            entry["layers"] = tree(layer)
        out.append(entry)
    return out


def main(folder):
    report = {}
    for path in sorted(p for p in folder.iterdir() if p.suffix in (".psd", ".psb")):
        entry = {}
        try:
            started = time.perf_counter()
            psd = PSDImage.open(path)
            entry["openMs"] = round((time.perf_counter() - started) * 1000, 1)
            entry["layers"] = tree(psd)
            started = time.perf_counter()
            picture = psd.composite(force=True, viewport=(0, 0, psd.width, psd.height), color=0.0, alpha=0.0).convert("RGBA")
            entry["drawMs"] = round((time.perf_counter() - started) * 1000, 1)
            path.with_suffix(".judge.rgba").write_bytes(picture.tobytes())
        except Exception as error:  # A file it cannot read is a result.
            entry["error"] = f"{type(error).__name__}: {error}"
        report[path.stem] = entry
    # macOS counts the peak in bytes, Linux in kilobytes.
    peak = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
    report["peakMb"] = round(peak / (1 << 20 if sys.platform == "darwin" else 1 << 10))
    (folder / "judge.json").write_text(json.dumps(report, indent=1))


main(pathlib.Path(sys.argv[1]))
