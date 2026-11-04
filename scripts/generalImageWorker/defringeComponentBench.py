"""Judge-free offline bench for defringe_subject_edges against synthetic ground truth.

Each case pastes a textured subject onto a textured scene with a known anti-aliased
alpha (the truth), then damages the edge the way real cut-outs are damaged: a pale or
dark matte fringe 1/2/4 px wide, a binary threshold paste (pixel or coarse 3 px stair
steps), or a fringe over real structure along the edge (a skin-colored finger). The
helper sees only the damaged image and the thresholded mask. Per case it prints, for
the working-tree helper and a git baseline: band DeltaE76 mean/p95 against the truth,
band gradient error (mean |grad L*| difference) and the changed fraction outside the
band. No model, judge or network.

Usage: python3 scripts/generalImageWorker/defringeComponentBench.py [--baseline REF]
"""
import argparse
import os
import subprocess

import numpy as np
from scipy import ndimage as ndi

HERE = os.path.dirname(os.path.abspath(__file__))
HELPER = os.path.join(HERE, "defringeSubjectEdges.py")
SIZE = 320


def linear(srgb):
    return np.where(srgb <= 0.04045, srgb / 12.92, ((srgb + 0.055) / 1.055) ** 2.4)


def encode(lin):
    lin = np.clip(lin, 0.0, 1.0)
    return np.where(lin <= 0.0031308, lin * 12.92, 1.055 * lin ** (1 / 2.4) - 0.055)


def lab(rgb8):
    lin = linear(rgb8.astype(np.float64) / 255.0)
    xyz = lin @ np.array([[0.4124, 0.3576, 0.1805], [0.2126, 0.7152, 0.0722], [0.0193, 0.1192, 0.9505]]).T
    xyz = xyz / np.array([0.95047, 1.0, 1.08883])
    f = np.where(xyz > 0.008856, np.cbrt(xyz), 7.787 * xyz + 16 / 116)
    return np.stack([116 * f[..., 1] - 16, 500 * (f[..., 0] - f[..., 1]), 200 * (f[..., 1] - f[..., 2])], -1)


def shape(step=1, ss=4):
    """Anti-aliased coverage of a lobed blob (supersampled), optionally as coarse steps."""
    n = -(-SIZE // step) * ss
    yy, xx = (np.mgrid[:n, :n] + 0.5) * step / ss
    ang = np.arctan2(yy - 160, xx - 160)
    radius = 95 + 14 * np.sin(3 * ang) + 6 * np.cos(5 * ang + 1)
    inside = np.hypot(yy - 160, xx - 160) <= radius
    cover = inside.reshape(n // ss, ss, n // ss, ss).mean((1, 3))
    return np.repeat(np.repeat(cover, step, 0), step, 1)[:SIZE, :SIZE]


def fields(seed=3):
    rng = np.random.default_rng(seed)
    yy, xx = np.mgrid[:SIZE, :SIZE] / SIZE
    noise = ndi.gaussian_filter(rng.normal(0, 1, (SIZE, SIZE, 3)), (1.2, 1.2, 0))
    fg = np.stack([0.16 + 0.05 * np.sin(xx * 40), 0.22 + 0.04 * yy, 0.48 + 0.05 * np.sin(yy * 25)], -1) + 0.025 * noise
    bg = np.stack([0.30 + 0.15 * xx, 0.34 + 0.08 * yy, 0.24 + 0.1 * xx * yy], -1) + 0.02 * noise[::-1]
    return np.clip(fg, 0, 1), np.clip(bg, 0, 1)  # sRGB 0..1


def composite(fg, bg, alpha):
    a = alpha[..., None]
    return np.rint(encode(a * linear(fg) + (1 - a) * linear(bg)) * 255).astype(np.uint8)


def cases():
    fg, bg = fields()
    alpha = shape()
    depth = ndi.distance_transform_edt(alpha >= 0.5)
    truth = composite(fg, bg, alpha)
    ang = np.degrees(np.arctan2(*(np.mgrid[:SIZE, :SIZE] - 160))) % 360
    for width, matte, name in ((1, 0.93, "pale-1px"), (2, 0.93, "pale-2px"), (4, 0.93, "pale-4px"), (2, 0.04, "dark-2px")):
        ramp = np.clip(1.0 - (depth - 1.0) / width, 0.0, 1.0)[..., None] * (depth > 0)[..., None]
        yield name, truth, composite(fg * (1 - ramp) + matte * ramp, bg, alpha), alpha >= 0.5
    for step in (1, 3):
        hard = shape(step) >= 0.5
        yield f"stairs-{step}px", truth, composite(fg, bg, hard.astype(float)), hard
    finger = (depth > 0) & (depth <= 12) & (ang >= 30) & (ang <= 60)
    skin = np.where(finger[..., None], np.array([0.86, 0.66, 0.55]), fg)
    ramp = np.clip(1.0 - (depth - 1.0) / 2, 0.0, 1.0)[..., None] * (depth > 0)[..., None]
    yield "finger-2px", composite(skin, bg, alpha), composite(skin * (1 - ramp) + 0.93 * ramp, bg, alpha), alpha >= 0.5


def load(source):
    ns = {}
    exec(compile(source, "<defringe>", "exec"), ns)
    return ns["defringe_subject_edges"], ns.get("DEFRINGE_REVISION", "?")


def score(truth, damaged, out, mask):
    inside, outside = ndi.distance_transform_edt(mask), ndi.distance_transform_edt(~mask)
    band = np.maximum(inside, outside) <= 7
    de = np.linalg.norm(lab(out[..., :3]) - lab(truth[..., :3]), axis=-1)[band]
    grad = lambda img: np.hypot(*np.gradient(lab(img[..., :3])[..., 0]))
    changed = (out[..., :3] != damaged[..., :3]).any(-1)
    return de.mean(), np.percentile(de, 95), np.abs(grad(out) - grad(truth))[band].mean(), changed[~band].mean()


def main():
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("--baseline", default="024aa58ee", help="git ref whose helper is compared (default: the v4 commit)")
    args = parser.parse_args()
    rel = os.path.relpath(HELPER, subprocess.check_output(["git", "-C", HERE, "rev-parse", "--show-toplevel"], text=True).strip())
    base = subprocess.check_output(["git", "-C", HERE, "show", f"{args.baseline}:{rel}"], text=True)
    helpers = [load(base), load(open(HELPER, encoding="utf-8").read())]
    print(f"{'case':<12} {'helper':<28} {'dE mean':>8} {'dE p95':>8} {'grad err':>9} {'out chg':>8}")
    worse = 0
    for name, truth, damaged, mask in cases():
        print(f"{name:<12} {'(input)':<28} {'%8.2f %8.2f %9.2f %8.4f' % score(truth, damaged, damaged, mask)}")
        means = []
        for run, revision in helpers:
            img = np.dstack([damaged, np.full(mask.shape, 255, np.uint8)])
            out = run(img, mask, alpha_source="mask")["pixels"]
            s = score(truth, damaged, out, mask)
            means.append(s[0])
            print(f"{'':<12} {revision:<28} {'%8.2f %8.2f %9.2f %8.4f' % s}")
        worse += means[1] > means[0] + 0.05
    print(f"working tree band DeltaE mean worse than {args.baseline} on {worse} case(s)")


if __name__ == "__main__":
    main()
