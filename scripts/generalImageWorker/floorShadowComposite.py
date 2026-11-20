# composite_floor_shadow: transfer a floor contact/cast shadow from one candidate onto another.
# Thin backwards-compatible wrapper over merge_candidate_regions (shipped together via pythonPreludes
# HELPER_DEPENDENCIES). Restricts shadow transfer strictly to floor_mask & ~subject_mask & edit_mask
# in linear light while preserving base_rgba outside that support and source alpha bit-exact (ADR 0163).

FLOOR_SHADOW_COMPOSITE_REVISION = "composite-floor-shadow-v1"


def composite_floor_shadow(
    base_rgba,
    shadow_rgba,
    floor_mask,
    *,
    source_rgba=None,
    subject_mask=None,
    edit_mask=None,
    strength=1.0,
    feather_px=2.0,
    darken_only=True,
    neutral=True,
):
    """Transfer a floor shadow from shadow_rgba onto base_rgba strictly inside the floor-only approved area.

    Delegates to merge_candidate_regions in darken_ratio (or ratio when darken_only=False) mode so
    subject frames/colours, outside-mask pixels, and all alpha bytes stay bit-exact to base_rgba (ADR 0163).
    """
    merged = merge_candidate_regions(
        base_rgba,
        shadow_rgba,
        floor_mask,
        source_rgba=source_rgba,
        mode="darken_ratio" if darken_only else "ratio",
        strength=strength,
        feather_px=feather_px,
        protect_mask=subject_mask,
        edit_mask=edit_mask,
        neutral=neutral,
    )
    m = merged["measurements"]
    measurements = {
        "floorPixels": m["activePixels"],
        "changedPixels": m["changedPixels"],
        "shadowPixels": m["shadowPixels"],
        "meanDarkening": m["meanDarkening"],
        "maxDarkening": m["maxDarkening"],
        "meanLumaDelta": m["meanLumaDelta"],
        "maxChannelDelta": m["maxChannelDelta"],
        "strength": m["strength"],
        "featherPx": m["featherPx"],
        "darkenOnly": int(bool(darken_only)),
        "neutral": m["neutral"],
    }
    return {
        "revision": FLOOR_SHADOW_COMPOSITE_REVISION,
        "pixels": merged["pixels"],
        "shadow": merged["shadow"],
        "measurements": measurements,
    }
