"""Match a subject and its floor contact inside the admitted masks."""

_LOCAL_SKILL = {}


def edit(images, context):
    source = images[context["sourceAssetId"]]
    subject = images["subject-mask"][..., 3] > 0
    if not subject.any() or subject.all():
        raise ValueError("A subject and its surrounding context are required.")
    config = _LOCAL_SKILL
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
    output = source.copy()
    output[allowed, :3] = pixels[allowed, :3]
    return {"pixels": output, "summary": summary, "measurements": measurements}
