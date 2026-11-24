"""Run one fixed, mask-bounded local skill parameter set."""

import numpy as np
from scipy import ndimage as _skill_ndi

_LOCAL_SKILL = {}


def _recolor_allowed_support(subject, scope, edge_margin):
    if scope is None or edge_margin <= 0:
        return subject
    x0, y0, x1, y1 = scope
    h, w = subject.shape
    x0, y0 = max(0, int(x0)), max(0, int(y0))
    x1, y1 = min(w, int(x1)), min(h, int(y1))
    if x0 >= x1 or y0 >= y1:
        return subject
    expanded = _skill_ndi.binary_dilation(
        subject, structure=np.ones((3, 3), bool), iterations=int(edge_margin)
    )
    box = np.zeros_like(subject)
    box[y0:y1, x0:x1] = True
    return expanded & box


def _thin_enclosed_seams(subject):
    """Finds 1-2 px elongated holes inside a filled subject mask caused by specular paint seams."""
    holes = _skill_ndi.binary_fill_holes(subject) & ~subject
    if not holes.any():
        return None
    lbl, count = _skill_ndi.label(holes, structure=np.ones((3, 3), bool))
    if count == 0:
        return None
    seams = None
    for cid, sl in enumerate(_skill_ndi.find_objects(lbl), 1):
        if sl is None:
            continue
        sy, sx = sl
        comp = lbl[sy, sx] == cid
        if int(comp.sum()) < 20:
            continue
        ch, cw = sy.stop - sy.start, sx.stop - sx.start
        max_r = float(_skill_ndi.distance_transform_edt(np.pad(comp, 1)).max())
        diag = float(np.hypot(cw, ch))
        if max_r <= 1.5 and diag / max(2.0 * max_r, 1.0) >= 8.0:
            if seams is None:
                seams = np.zeros_like(subject)
            seams[sy, sx] |= comp
    return seams


def _shift_target_lightness(rgb, delta_l):
    """Shifts an sRGB swatch's lightness modestly while preserving hue direction for tone repairs."""
    v = np.asarray(rgb, dtype=np.float64) / 255.0
    lin = np.where(v <= 0.04045, v / 12.92, ((v + 0.055) / 1.055) ** 2.4)
    lum = float(lin @ np.array([0.2126729, 0.7151522, 0.0721750]))
    cur_l = 116.0 * (lum ** (1.0 / 3.0)) - 16.0 if lum > 216.0 / 24389.0 else lum * 24389.0 / 27.0
    goal_l = max(8.0, min(92.0, cur_l + delta_l))
    goal_y = ((goal_l + 16.0) / 116.0) ** 3 if goal_l > 8.0 else goal_l * 27.0 / 24389.0
    scale = goal_y / max(lum, 1e-6)
    moved = np.clip(lin * scale, 0.0, 1.0)
    enc = np.where(moved <= 0.0031308, moved * 12.92, 1.055 * (moved ** (1.0 / 2.4)) - 0.055)
    out = np.clip(np.rint(enc * 255.0), 0, 255).astype(int)
    return (int(out[0]), int(out[1]), int(out[2]))


def _recolor_loss(measurements):
    median = measurements.get("deltaE2000After")
    tail = measurements.get("deltaE2000P95")
    if median is None or tail is None:
        return None
    outer_hue = float(measurements.get("outerEdgeSourceHuePixels", 0) or 0)
    flecks = float(measurements.get("outerEdgeFlecks", 0) or 0) + float(measurements.get("protectEdgeFlecks", 0) or 0)
    return float(median + 0.25 * tail + 0.02 * outer_hue + 0.01 * flecks)


def edit(images, context):
    source = images[context["sourceAssetId"]]
    subject = images["subject-mask"][..., 3] > 0
    if not subject.any() or subject.all():
        raise ValueError("A subject and its surrounding context are required.")
    config = _LOCAL_SKILL
    if config["kind"] == "recolor-surface":
        scope = config.get("scope")
        edge_margin = int(config.get("edgeMarginPx", 0) or 0)
        allowed = _recolor_allowed_support(subject, scope, edge_margin)
        repair = config.get("repairMode")
        target = (config["red"], config["green"], config["blue"])
        strength = float(config["strength"])
        feather_px = float(config["featherPx"])
        grow_px = int(config.get("growPx", 4 if edge_margin > 0 else 0))
        refine_edges = bool(config.get("refineEdges", edge_margin > 0))
        unmix_edges = bool(config.get("unmixEdges", edge_margin > 0))
        work_mask = subject
        seam_mask = None
        if repair == "edge-reach":
            strength, feather_px, grow_px = 1.0, 0.5, 6
            seam_mask = _thin_enclosed_seams(subject)
            if seam_mask is not None:
                work_mask = (subject | seam_mask) & allowed
        elif repair == "seam-highlights":
            strength, feather_px, grow_px = 1.0, 0.5, 6
            seam_mask = _thin_enclosed_seams(subject)
            if seam_mask is not None:
                work_mask = (subject | seam_mask) & allowed
        elif repair == "hardware-rim":
            strength, feather_px, grow_px = 1.0, min(2.0, max(1.5, feather_px)), 4
        elif repair == "tone-lift":
            strength, feather_px, grow_px = 1.0, 1.0, 4
            target = _shift_target_lightness(target, 10.0)
        elif repair == "tone-deepen":
            strength, feather_px, grow_px = 1.0, 1.0, 4
            target = _shift_target_lightness(target, -10.0)

        result = recolor_to_target(
            source, work_mask, target,
            strength=strength, feather_px=feather_px,
            grow_px=grow_px, refine_edges=refine_edges, unmix_edges=unmix_edges,
            keep_details=True, protect_hardware=True, exclude_white_holes=True,
        )
        measurements = dict(result["measurements"])
        pixels = result["pixels"]

        # Scene-measured edge-reach retry: if source-coloured edge pixels remain on the outer contour, retry once with grow_px=6.
        if edge_margin > 0 and grow_px < 6 and int(measurements.get("outerEdgeSourceHuePixels", 0) or 0) > 0:
            wider = recolor_to_target(
                source, work_mask, target,
                strength=strength, feather_px=min(feather_px, 1.0),
                grow_px=6, refine_edges=refine_edges, unmix_edges=unmix_edges,
                keep_details=True, protect_hardware=True, exclude_white_holes=True,
            )
            w_meas = dict(wider["measurements"])
            prev_hue = int(measurements.get("outerEdgeSourceHuePixels", 0) or 0)
            next_hue = int(w_meas.get("outerEdgeSourceHuePixels", 0) or 0)
            prev_de = float(measurements.get("deltaE2000After", 0) or 0)
            next_de = float(w_meas.get("deltaE2000After", 0) or 0)
            if next_hue < prev_hue and next_de <= prev_de + 0.5:
                result, measurements, pixels = wider, w_meas, wider["pixels"]

        # Seam-highlights repair: recolour washed-out specular crease lines while keeping compact labels and hardware intact.
        if repair == "seam-highlights" and seam_mask is not None and seam_mask.any():
            seam_band = _skill_ndi.binary_dilation(seam_mask, structure=np.ones((3, 3), bool), iterations=1) & allowed
            seam_pass = recolor_to_target(
                source, work_mask, target,
                strength=1.0, feather_px=0.5,
                grow_px=6, refine_edges=refine_edges, unmix_edges=unmix_edges,
                keep_details=False, protect_hardware=True, exclude_white_holes=True,
            )
            merged = pixels.copy()
            merged[seam_band, :3] = seam_pass["pixels"][seam_band, :3]
            pixels = merged
            measurements["seamHighlightsRepaired"] = int(seam_band.sum())

        loss = _recolor_loss(measurements)
        if loss is not None:
            measurements["skillLoss"] = loss
        summary = "Recoloured the selected surface."
    elif config["kind"] == "ground-composite":
        floor = (images["floor-mask"][..., 3] > 0) & ~subject
        if not floor.any():
            raise ValueError("A floor outside the subject is required.")
        rim = defringe_subject_edges(source, subject, edit_mask=subject, alpha_source="mask")
        harmonized = harmonize_subject_to_scene(
            rim["pixels"], subject, strength=config["harmonize"], edit_mask=subject,
            fill_holes=False,
        )
        shadow = add_contact_shadow(
            source, subject, ground_mask=floor, edit_mask=floor,
            contact_strength=config["contact"], cast_strength=0,
        )
        merged = composite_floor_shadow(
            harmonized["pixels"], shadow["pixels"], floor, source_rgba=source,
            subject_mask=subject, edit_mask=floor, feather_px=0,
        )
        pixels = merged["pixels"]
        allowed = subject | floor
        halo = rim["measurements"].get("haloEnergyAfter")
        cast = harmonized["measurements"].get("castDeltaEAfter")
        measurements = {
            "haloBefore": float(rim["measurements"].get("haloEnergyBefore", 0)),
            "haloAfter": float(rim["measurements"].get("haloEnergyAfter", 0)),
            "floorPixels": int(merged["measurements"].get("floorPixels", 0)),
            "shadowPixels": int(merged["measurements"].get("shadowPixels", 0)),
            "maxDarkening": float(merged["measurements"].get("maxDarkening", 0)),
        }
        if halo is not None and cast is not None and measurements["shadowPixels"] > 0:
            measurements["skillLoss"] = float(halo + cast)
        summary = "Matched the subject and its floor contact."
    else:
        raise ValueError("The local skill is unavailable.")
    output = source.copy()
    output[allowed, :3] = pixels[allowed, :3]
    return {"pixels": output, "summary": summary, "measurements": measurements}
