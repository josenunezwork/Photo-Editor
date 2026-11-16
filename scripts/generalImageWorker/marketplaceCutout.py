"""marketplace_cutout: deterministic product cutout for marketplace main images (MKT1 lane B).

Host stage (python3 -I, NumPy/SciPy only, no pymatting, no model code). Given an RGBA photo and an
optional coarse subject mask it returns a soft alpha and a decontaminated foreground:

1. white fast path (no mask): the border colour is estimated from the outer ring, a 4-connected
   flood fill from the border over pixels within CIEDE2000 3 of it is the background, and the
   complement (minus specks, with gaps narrower than 2 % of the subject closed) is the coarse mask.
   whiteBorderFraction lets the caller skip SAM.
2. matte refinement: a trimap band around the coarse mask is solved with a colour guided filter
   (He et al. 2010, radius from the subject bbox, eps 1e-4); outside the band alpha is 0 or 1.
3. colour decontamination in the band only: fg = (I - (1 - a) B) / a in linear light, clamped,
   with B the local background estimate (the border colour on white, else the nearest clear
   background pixel, 3x3-averaged); at very low alpha it leans on the nearest core colour.
4. defringe_subject_edges(..., alpha_source="mask") from the repository helper, run on the
   over-white composite with edit_mask = band, then the band foreground is recovered from it.

Core pixels (alpha == 1) are the input bytes, verbatim; the stage checks this before returning
and raises otherwise. The same input and options give byte-identical output.
"""
import os as _mkc_os

import numpy as _mkc_np
from scipy import ndimage as _mkc_ndi

MARKETPLACE_CUTOUT_REVISION = "marketplace-cutout-v1"
_mkc_DE_FLOOD = 3.0  # CIEDE2000 radius of the white-background flood fill
# whiteBorderFraction at which the caller may skip SAM. Calibrated 2026-11-06 on the 49 ABO pack shots:
# their 2 px ring is 0.898..1.0 uniform (a product standing on the frame edge takes up to 10 %), and 14 of
# them were sent to SAM by the old 0.97, which on white backgrounds often returned the backdrop. The flood
# result is still polarity-checked by the caller (scripts/marketplaceBatch/segmentation.ts).
_mkc_WHITE_SKIP = 0.85
_mkc_NEAR_WHITE = 10.0  # border estimate within this CIEDE2000 of 255 counts as a white background
_mkc_RING = 2  # border ring width sampled for the background estimate, px
_mkc_EPS = 1e-4  # guided filter regulariser (intensities in [0, 1])
_mkc_SNAP = 0.02  # alpha within this of 0 or 1 snaps to it
_mkc_LOW_ALPHA = 0.25  # below this alpha the decontaminated colour leans on the nearest core colour
_mkc_DEFRINGE_PAD = 24  # context around the band handed to defringe, px
_mkc_DEFRINGE_MAX = 4_194_304  # defringe_subject_edges size limit
_mkc_TILE, _mkc_TILE_PAD = 1536, 64  # defringe tiles for windows above the limit, px
_mkc_MAX_PIXELS = 64_000_000


def _mkc_load_helper(name, symbol, helper_dir=None):
    """Exec a repository helper file by absolute path (as defringeSubjectEdges_test.py does)."""
    base = helper_dir or _mkc_os.path.dirname(_mkc_os.path.abspath(__file__))
    path = _mkc_os.path.join(_mkc_os.path.abspath(base), name)
    ns = {"__name__": "_mkc_" + name.split(".")[0], "__file__": path}
    with open(path, encoding="utf-8") as fh:
        exec(compile(fh.read(), path, "exec"), ns)
    return ns[symbol], ns


def _mkc_linear(srgb01):
    return _mkc_np.where(srgb01 <= 0.04045, srgb01 / 12.92, ((srgb01 + 0.055) / 1.055) ** 2.4)


def _mkc_srgb(linear):
    linear = _mkc_np.clip(linear, 0.0, 1.0)
    return _mkc_np.where(linear <= 0.0031308, linear * 12.92, 1.055 * linear ** (1.0 / 2.4) - 0.055)


_mkc_LUT = _mkc_linear(_mkc_np.arange(256, dtype=_mkc_np.float64) / 255.0)


def _mkc_lab(rgb8):
    """uint8 sRGB (..., 3) -> CIE Lab (D65), float64."""
    lin = _mkc_LUT[_mkc_np.asarray(rgb8, _mkc_np.uint8)]
    m = _mkc_np.array([[0.4124564, 0.3575761, 0.1804375],
                       [0.2126729, 0.7151522, 0.0721750],
                       [0.0193339, 0.1191920, 0.9503041]])
    xyz = lin @ m.T / _mkc_np.array([0.95047, 1.0, 1.08883])
    f = _mkc_np.where(xyz > 216 / 24389, _mkc_np.cbrt(xyz), (24389 / 27 * xyz + 16) / 116)
    return _mkc_np.stack([116 * f[..., 1] - 16, 500 * (f[..., 0] - f[..., 1]), 200 * (f[..., 1] - f[..., 2])], -1)


def _mkc_de2000(lab1, lab2):
    """Vectorised CIEDE2000 (Sharma et al. 2005); lab2 may broadcast."""
    L1, a1, b1 = lab1[..., 0], lab1[..., 1], lab1[..., 2]
    L2, a2, b2 = lab2[..., 0], lab2[..., 1], lab2[..., 2]
    c_bar = (_mkc_np.hypot(a1, b1) + _mkc_np.hypot(a2, b2)) / 2
    g = 0.5 * (1 - _mkc_np.sqrt(c_bar ** 7 / (c_bar ** 7 + 25.0 ** 7)))
    a1p, a2p = (1 + g) * a1, (1 + g) * a2
    c1p, c2p = _mkc_np.hypot(a1p, b1), _mkc_np.hypot(a2p, b2)
    h1p = _mkc_np.degrees(_mkc_np.arctan2(b1, a1p)) % 360
    h2p = _mkc_np.degrees(_mkc_np.arctan2(b2, a2p)) % 360
    dlp, dcp = L2 - L1, c2p - c1p
    dh = h2p - h1p
    dh = _mkc_np.where(dh > 180, dh - 360, _mkc_np.where(dh < -180, dh + 360, dh))
    dh = _mkc_np.where(c1p * c2p == 0, 0.0, dh)
    dhp = 2 * _mkc_np.sqrt(c1p * c2p) * _mkc_np.sin(_mkc_np.radians(dh / 2))
    lp = (L1 + L2) / 2
    cp = (c1p + c2p) / 2
    hs = h1p + h2p
    hp = _mkc_np.where(c1p * c2p == 0, hs,
                       _mkc_np.where(_mkc_np.abs(h1p - h2p) <= 180, hs / 2,
                                     _mkc_np.where(hs < 360, (hs + 360) / 2, (hs - 360) / 2)))
    t = (1 - 0.17 * _mkc_np.cos(_mkc_np.radians(hp - 30)) + 0.24 * _mkc_np.cos(_mkc_np.radians(2 * hp))
         + 0.32 * _mkc_np.cos(_mkc_np.radians(3 * hp + 6)) - 0.20 * _mkc_np.cos(_mkc_np.radians(4 * hp - 63)))
    sl = 1 + 0.015 * (lp - 50) ** 2 / _mkc_np.sqrt(20 + (lp - 50) ** 2)
    sc = 1 + 0.045 * cp
    sh = 1 + 0.015 * cp * t
    rt = (-2 * _mkc_np.sqrt(cp ** 7 / (cp ** 7 + 25.0 ** 7))
          * _mkc_np.sin(_mkc_np.radians(60 * _mkc_np.exp(-(((hp - 275) / 25) ** 2)))))
    return _mkc_np.sqrt((dlp / sl) ** 2 + (dcp / sc) ** 2 + (dhp / sh) ** 2 + rt * (dcp / sc) * (dhp / sh))


def _mkc_border(rgb, ring):
    h, w = rgb.shape[:2]
    edge = _mkc_np.zeros((h, w), bool)
    edge[:ring], edge[-ring:], edge[:, :ring], edge[:, -ring:] = True, True, True, True
    return edge


def _mkc_white_flood(rgb, border_lab):
    """Background = 4-connected near-border-colour pixels that reach the image border."""
    near = _mkc_de2000(_mkc_lab(rgb), border_lab) <= _mkc_DE_FLOOD
    labels, _ = _mkc_ndi.label(near)
    edge_ids = _mkc_np.unique(_mkc_np.concatenate([labels[0], labels[-1], labels[:, 0], labels[:, -1]]))
    edge_ids = edge_ids[edge_ids > 0]
    background = _mkc_np.isin(labels, edge_ids)
    return ~background


def _mkc_drop_specks(mask, min_px):
    labels, count = _mkc_ndi.label(mask)
    if count <= 1:
        return mask, 0
    areas = _mkc_np.bincount(labels.ravel())[1:]
    keep = _mkc_np.zeros(count + 1, bool)
    keep[1:] = areas >= min_px
    keep[1 + int(_mkc_np.argmax(areas))] = True
    return keep[labels], int((~keep[1:]).sum())


def _mkc_close_bays(mask):
    """Close narrow background intrusions (< 2 x 1 % of the subject's longest side) on the white route.

    A white facet or label on the outline joins the flood fill through a narrow gap; closing re-attaches
    it, as enclosed white regions already are. Every pixel it adds is within the flood ΔE of the
    background colour, so on a white canvas the visual cost of a wrongly closed gap is near zero.
    """
    x0, y0, x1, y1 = _mkc_bbox(mask)
    r = int(min(24, max(3, round(0.01 * max(x1 - x0, y1 - y0)))))
    padded = _mkc_np.pad(mask, r + 1, mode="edge")
    disk = _mkc_ndi.generate_binary_structure(2, 1)
    closed = _mkc_ndi.binary_erosion(_mkc_ndi.binary_dilation(padded, disk, iterations=r), disk, iterations=r,
                                     border_value=1)[r + 1:-(r + 1), r + 1:-(r + 1)] | mask
    return closed, int((closed & ~mask).sum())


def _mkc_box(x, r):
    return _mkc_ndi.uniform_filter(x, size=2 * r + 1, mode="reflect")


def _mkc_guided(guide, p, r, eps):
    """Colour guided filter (He et al. 2010, eq. 19-21); guide HxWx3 in [0,1], p HxW."""
    mean_i = [_mkc_box(guide[..., c], r) for c in range(3)]
    mean_p = _mkc_box(p, r)
    cov_ip = [_mkc_box(guide[..., c] * p, r) - mean_i[c] * mean_p for c in range(3)]
    var = _mkc_np.empty(p.shape + (3, 3))
    for i in range(3):
        for j in range(i, 3):
            v = _mkc_box(guide[..., i] * guide[..., j], r) - mean_i[i] * mean_i[j]
            var[..., i, j] = var[..., j, i] = v
    var += eps * _mkc_np.eye(3)
    a = _mkc_np.linalg.solve(var, _mkc_np.stack(cov_ip, -1)[..., None])[..., 0]
    b = mean_p - (a * _mkc_np.stack(mean_i, -1)).sum(-1)
    mean_a = _mkc_np.stack([_mkc_box(a[..., c], r) for c in range(3)], -1)
    return (mean_a * guide).sum(-1) + _mkc_box(b, r)


def _mkc_bbox(mask):
    rows, cols = _mkc_np.nonzero(mask.any(1))[0], _mkc_np.nonzero(mask.any(0))[0]
    return int(cols[0]), int(rows[0]), int(cols[-1]) + 1, int(rows[-1]) + 1


def _mkc_window(box, pad, h, w):
    x0, y0, x1, y1 = box
    return max(0, y0 - pad), min(h, y1 + pad), max(0, x0 - pad), min(w, x1 + pad)


def marketplace_cutout(image_rgba, coarse_mask=None, *, bg_hint="auto", band_px="auto", matting="guided",
                       helper_dir=None):
    """Soft alpha and decontaminated foreground for one product photo.

    image_rgba: uint8 HxWx4 straight-alpha sRGB (alpha is ignored).
    coarse_mask: HxW bool or float in [0, 1] (>= 0.5 is product), or None for the white fast path.
    bg_hint: "auto" (white border colour when whiteBorderFraction >= 0.85, else local estimate),
      "white" (force the border colour as B, and the flood fill when no mask is given) or "local".
    band_px: "auto" (clamp(round(0.006 x bbox longest side), 3, 12)) or an int 1..32: half-width of
      the trimap unknown band around the coarse mask boundary.
    matting: "guided" (colour guided filter) or "none" (hard coarse mask, no soft band).
    helper_dir: directory holding defringeSubjectEdges.py (default: this file's directory).
    Returns {revision, alpha float32 HxW, foreground uint8 HxWx3, coarseMask bool HxW, measurements}.
    """
    img = _mkc_np.asarray(image_rgba)
    if img.dtype != _mkc_np.uint8 or img.ndim != 3 or img.shape[2] != 4:
        raise ValueError("image must be uint8 HxWx4 RGBA")
    h, w = img.shape[:2]
    if h < 16 or w < 16 or h * w > _mkc_MAX_PIXELS:
        raise ValueError("image size is out of bounds")
    if bg_hint not in ("auto", "white", "local"):
        raise ValueError("bg_hint must be 'auto', 'white' or 'local'")
    if matting not in ("guided", "none"):
        raise ValueError("matting must be 'guided' or 'none'")
    rgb = _mkc_np.ascontiguousarray(img[..., :3])

    edge = _mkc_border(rgb, _mkc_RING)
    border_rgb = _mkc_np.median(rgb[edge].astype(_mkc_np.float64), axis=0)
    border8 = _mkc_np.clip(_mkc_np.rint(border_rgb), 0, 255).astype(_mkc_np.uint8)
    border_lab = _mkc_lab(border8)
    border_de = _mkc_de2000(_mkc_lab(rgb[edge]), border_lab)
    uniform = float((border_de <= _mkc_DE_FLOOD).mean())
    white_de = float(_mkc_de2000(border_lab, _mkc_lab(_mkc_np.array([255, 255, 255], _mkc_np.uint8))))
    white_fraction = uniform if white_de <= _mkc_NEAR_WHITE else 0.0
    is_white = white_fraction >= _mkc_WHITE_SKIP

    removed_specks = closed_px = 0
    if coarse_mask is None:
        if bg_hint == "local" or not (is_white or bg_hint == "white"):
            raise ValueError(f"coarse_mask required: whiteBorderFraction {white_fraction:.4f} < {_mkc_WHITE_SKIP}")
        coarse = _mkc_white_flood(rgb, border_lab)
        coarse, removed_specks = _mkc_drop_specks(coarse, max(16, int(1e-4 * h * w)))
        coarse, closed_px = _mkc_close_bays(coarse)
        route = "white-flood"
    else:
        cm = _mkc_np.asarray(coarse_mask)
        if cm.shape != (h, w):
            raise ValueError("coarse_mask must be HxW on the image grid")
        if cm.dtype == _mkc_np.bool_:
            coarse = cm.copy()
        else:
            cm = cm.astype(_mkc_np.float64)
            if not _mkc_np.isfinite(cm).all():
                raise ValueError("coarse_mask must be finite")
            coarse = (cm / 255.0 if cm.max() > 1.0 else cm) >= 0.5
        route = "mask"
    if not coarse.any() or coarse.all():
        raise ValueError("coarse_mask needs both product and background pixels")

    box = _mkc_bbox(coarse)
    longest = max(box[2] - box[0], box[3] - box[1])
    if isinstance(band_px, str):
        if band_px != "auto":
            raise ValueError("band_px must be 'auto' or 1..32")
        band = int(min(12, max(3, round(0.006 * longest))))
    else:
        band = int(band_px)
        if not 1 <= band <= 32:
            raise ValueError("band_px must be 'auto' or 1..32")
    radius = int(min(12, max(2, round(0.004 * longest))))

    sure_fg = _mkc_ndi.binary_erosion(coarse, iterations=band, border_value=1)
    sure_bg = ~_mkc_ndi.binary_dilation(coarse, iterations=band)
    unknown = ~sure_fg & ~sure_bg
    alpha = sure_fg.astype(_mkc_np.float64)
    if matting == "guided" and unknown.any():
        y0, y1, x0, x1 = _mkc_window(_mkc_bbox(unknown), radius * 2 + 2, h, w)
        guide = rgb[y0:y1, x0:x1].astype(_mkc_np.float64) / 255.0
        p = coarse[y0:y1, x0:x1].astype(_mkc_np.float64)
        q = _mkc_guided(guide, p, radius, _mkc_EPS)
        sub = unknown[y0:y1, x0:x1]
        alpha[y0:y1, x0:x1][sub] = _mkc_np.clip(q[sub], 0.0, 1.0)
    elif matting == "none":
        alpha = coarse.astype(_mkc_np.float64)
    alpha[alpha >= 1.0 - _mkc_SNAP] = 1.0
    alpha[alpha <= _mkc_SNAP] = 0.0
    alpha = alpha.astype(_mkc_np.float32)
    a64 = alpha.astype(_mkc_np.float64)
    soft = (alpha > 0) & (alpha < 1)
    core = alpha == 1.0

    # Local background B (linear light) for the soft band.
    use_border = bg_hint == "white" or (bg_hint == "auto" and is_white)
    lin = _mkc_LUT[rgb]
    foreground = rgb.copy()
    decont_px = 0
    defringe_info = {"defringeRevision": None, "defringeChanged": 0, "defringeTiles": 0, "defringeSkippedTiles": 0,
                     "defringeSkipped": "no-soft-band", "defringeHaloBefore": 0.0, "defringeHaloAfter": 0.0}
    if soft.any():
        y0, y1, x0, x1 = _mkc_window(_mkc_bbox(soft), 4 * band + _mkc_DEFRINGE_PAD, h, w)
        sw = soft[y0:y1, x0:x1]
        lin_w = lin[y0:y1, x0:x1]
        if use_border:
            bgl = _mkc_np.broadcast_to(_mkc_LUT[border8], lin_w.shape)
        else:
            # Nearest clear-background pixel, lightly averaged along the boundary (clutter varies fast,
            # so a wide average is a worse estimate of the colour actually behind the edge).
            known = alpha[y0:y1, x0:x1] == 0
            if known.any():
                _, (by, bx) = _mkc_ndi.distance_transform_edt(~known, return_indices=True)
                nearest = lin_w[by, bx]
                bgl = _mkc_np.stack([_mkc_ndi.uniform_filter(nearest[..., c], 3, mode="nearest")
                                     for c in range(3)], -1)
            else:
                bgl = _mkc_np.broadcast_to(_mkc_LUT[border8], lin_w.shape)
        aw = a64[y0:y1, x0:x1][..., None]
        fg_lin = _mkc_np.clip((lin_w - (1.0 - aw) * bgl) / _mkc_np.maximum(aw, 1e-6), 0.0, 1.0)
        # Nearest core colour for the ill-conditioned low-alpha end.
        core_w = core[y0:y1, x0:x1]
        if core_w.any():
            _, (iy, ix) = _mkc_ndi.distance_transform_edt(~core_w, return_indices=True)
            near = lin_w[iy, ix]
            t = _mkc_np.clip(aw / _mkc_LOW_ALPHA, 0.0, 1.0)
            fg_lin = t * fg_lin + (1.0 - t) * near
        fg8 = _mkc_np.clip(_mkc_np.rint(_mkc_srgb(fg_lin) * 255.0), 0, 255).astype(_mkc_np.uint8)
        fw = foreground[y0:y1, x0:x1]
        fw[sw] = fg8[sw]
        decont_px = int(sw.sum())
        defringe_info = _mkc_defringe(foreground, alpha, soft, (y0, y1, x0, x1), helper_dir)

    if not _mkc_np.array_equal(foreground[core], rgb[core]):
        raise RuntimeError("marketplace_cutout changed core (alpha == 1) product pixels")
    if _mkc_np.any((alpha < 0) | (alpha > 1)) or not _mkc_np.isfinite(alpha).all():
        raise RuntimeError("marketplace_cutout produced alpha outside [0, 1]")

    x0, y0, x1, y1 = _mkc_bbox(alpha > 0) if (alpha > 0).any() else (0, 0, 0, 0)
    measurements = {
        "route": route, "bgEstimate": "border" if use_border else "local",
        "whiteBorderFraction": round(white_fraction, 4), "borderUniformFraction": round(uniform, 4),
        "borderRGB": [int(v) for v in border8], "borderToWhiteDE": round(white_de, 3),
        "skipSegmentation": bool(is_white),
        "bandPx": band, "guidedRadius": radius, "guidedEps": _mkc_EPS, "matting": matting,
        "coarsePixels": int(coarse.sum()), "corePixels": int(core.sum()), "softPixels": int(soft.sum()),
        "alphaMass": round(float(a64.sum()), 3), "removedSpecks": removed_specks, "closedBayPixels": closed_px,
        "decontaminatedPixels": decont_px, "bbox": [x0, y0, x1, y1],
    }
    measurements.update(defringe_info)
    return {"revision": MARKETPLACE_CUTOUT_REVISION, "alpha": alpha, "foreground": foreground,
            "coarseMask": coarse, "measurements": measurements}


def _mkc_defringe(foreground, alpha, soft, window, helper_dir):
    """Defringe the over-white composite inside the soft band; write the recovered band foreground back.

    defringe_subject_edges takes at most 4.19 MP, so a larger window is cut into fixed tiles (cores of
    _mkc_TILE px, each with _mkc_TILE_PAD px of context). Every tile reads the same pre-defringe
    composite and edits only the soft pixels of its own core, so the result does not depend on order.
    """
    y0, y1, x0, x1 = window
    defringe, ns = _mkc_load_helper("defringeSubjectEdges.py", "defringe_subject_edges", helper_dir)
    if (y1 - y0) * (x1 - x0) <= _mkc_DEFRINGE_MAX:
        tiles = [((y0, y1, x0, x1), (y0, y1, x0, x1))]
    else:
        tiles = []
        h, w = alpha.shape
        for ty in range(y0, y1, _mkc_TILE):
            for tx in range(x0, x1, _mkc_TILE):
                core = (ty, min(y1, ty + _mkc_TILE), tx, min(x1, tx + _mkc_TILE))
                ctx = (max(0, core[0] - _mkc_TILE_PAD), min(h, core[1] + _mkc_TILE_PAD),
                       max(0, core[2] - _mkc_TILE_PAD), min(w, core[3] + _mkc_TILE_PAD))
                tiles.append((core, ctx))
    before = foreground.copy()
    changed_total, ran, skipped = 0, 0, []
    halo_before, halo_after = [], []
    for core, (cy0, cy1, cx0, cx1) in tiles:
        edit = _mkc_np.zeros((cy1 - cy0, cx1 - cx0), bool)
        edit[core[0] - cy0:core[1] - cy0, core[2] - cx0:core[3] - cx0] = True
        edit &= soft[cy0:cy1, cx0:cx1]
        if not edit.any():
            continue
        a = alpha[cy0:cy1, cx0:cx1].astype(_mkc_np.float64)
        comp_lin = a[..., None] * _mkc_LUT[before[cy0:cy1, cx0:cx1]] + (1.0 - a[..., None])
        comp = _mkc_np.empty(a.shape + (4,), _mkc_np.uint8)
        comp[..., :3] = _mkc_np.clip(_mkc_np.rint(_mkc_srgb(comp_lin) * 255.0), 0, 255)
        comp[..., 3] = 255
        try:
            result = defringe(comp, a.astype(_mkc_np.float32), alpha_source="mask", edit_mask=edit)
        except ValueError as err:
            skipped.append(str(err))
            continue
        ran += 1
        out = result["pixels"][..., :3]
        changed = edit & (out != comp[..., :3]).any(-1)
        if changed.any():
            c_lin = _mkc_LUT[out[changed]]
            ac = a[changed][:, None]
            rec = _mkc_np.clip((c_lin - (1.0 - ac)) / _mkc_np.maximum(ac, 1e-6), 0.0, 1.0)
            fw = foreground[cy0:cy1, cx0:cx1]
            fw[changed] = _mkc_np.clip(_mkc_np.rint(_mkc_srgb(rec) * 255.0), 0, 255).astype(_mkc_np.uint8)
            changed_total += int(changed.sum())
        m = result.get("measurements", {})
        halo_before.append(m.get("haloEnergyBefore") or 0.0)
        halo_after.append(m.get("haloEnergyAfter") or 0.0)
    return {"defringeRevision": ns.get("DEFRINGE_REVISION"), "defringeChanged": changed_total,
            "defringeTiles": ran, "defringeSkippedTiles": len(skipped),
            "defringeSkipped": None if not skipped else skipped[0][:120],
            "defringeHaloBefore": round(float(max(halo_before, default=0.0)), 3),
            "defringeHaloAfter": round(float(max(halo_after, default=0.0)), 3)}
