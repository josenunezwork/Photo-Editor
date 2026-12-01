"""Deterministic development bank for post-draft repair, at the photo's native pixel scale."""

from __future__ import annotations

import argparse
from dataclasses import dataclass
from hashlib import sha256
from io import BytesIO
import json
import os
from pathlib import Path
import re
import stat
import zlib

import numpy as np
from PIL import Image, ImageCms, ImageDraw, ImageFont, ImageOps
from scipy import ndimage as ndi


EDGE = 256
SEED = 12012604
FAMILIES = (
    "chroma-sliver-ghost", "knockout-shadow-cloud", "broken-rail-and-junction",
    "silhouette-notch-and-seam-step", "erased-and-duplicated-hardware",
    "wiped-grain-and-rim-halo", "clean-sham",
)
DEFAULT_PHOTO_ROOT = Path("/Users/josenunez/Projects/Photo Editor/tests/fixtures/photos")
FORBIDDEN = re.compile(r"holdout|heldout|held[-_]out|engine-baselines", re.I)
PHOTOS = {
    ("fit", "vendor"): (
        "smb/lockers-1000/01-61362GY-A_f1.jpg",
        "smb/lockers-1000/02-62362TN-A_f.jpg",
        "smb/lockers-1000/03-63362BL-A_f1.jpg",
        "smb/mailboxes/02-recessed-mounted-4c-horizontal-mailbox-6-door-high-unit-23-7.jpg",
        "smb/mailboxes/05-vertical-mailbox-3-doors-surface-mounted-usps-access.jpg",
        "smb/mailboxes/07-rear-cover-locking-for-aluminum-mailbox-standard-system-with.jpg",
    ),
    ("test", "vendor"): (
        "smb/lockers-1000/06-66016TN-A_f.jpg",
        "smb/lockers-1000/07-51365GY-A_f.jpg",
        "smb/lockers-1000/08-52365TN-A_f1.jpg",
        "smb/mailboxes/03-surface-mounted-4c-horizontal-mailbox-unit-includes-3706d-cc.jpg",
        "smb/mailboxes/04-free-standing-4c-horizontal-mailbox-unit-includes-3716s-czfu.jpg",
        "smb/mailboxes/13-vertical-mailbox-6-doors-recessed-mounted-usps-access.jpg",
    ),
    ("fit", "native"): (
        "stores/eatfishwife.com/albacore-tuna-with-soy-ginger-1-pack-1.jpg",
        "stores/eatfishwife.com/bag-balm-x-fishwife-original-skin-moisturizer-tin-1.jpg",
        "stores/www.studioneat.com/adapter-d1-1.jpg",
        "stores/www.studioneat.com/adapter-d1-3.jpg",
    ),
    ("test", "native"): (
        "stores/eatfishwife.com/fishwife-fish-knife-1.jpg",
        "stores/eatfishwife.com/gift-tin-claire-dufornier-1.jpg",
        "stores/eatfishwife.com/little-sardines-1-pack-1.png",
        "stores/www.studioneat.com/limited-edition-021-1.jpg",
    ),
}
# The first four crops sample different parts of the frame. The last two use a second
# non-overlapping crop from the first two native sources, staying within their source split.
CENTRES = ((.44, .43), (.53, .45), (.49, .54), (.51, .55), (.65, .64), (.34, .65))

Y, X = np.mgrid[:EDGE, :EDGE]
LINEAR = np.arange(256, dtype=np.float32) / 255
LINEAR = np.where(LINEAR <= .04045, LINEAR / 12.92, ((LINEAR + .055) / 1.055) ** 2.4)


def _check_path(path):
    if FORBIDDEN.search(str(path)):
        raise ValueError("The damage bank accepts development paths only.")


def development_path(raw, *, new_leaf=False):
    """Resolve links one component at a time, rejecting a target before traversing it."""
    _check_path(raw)
    absolute = Path(raw).absolute()
    _check_path(absolute)
    current = Path(absolute.anchor)
    pending = list(absolute.parts[1:])
    link_count = 0
    while pending:
        part = pending.pop(0)
        if part == "..":
            current = current.parent
            continue
        candidate = current / part
        try:
            mode = candidate.lstat().st_mode
        except FileNotFoundError:
            if new_leaf and not pending:
                return candidate
            raise
        if stat.S_ISLNK(mode):
            target = Path(os.readlink(candidate))
            _check_path(target)
            link_count += 1
            if link_count > 40:
                raise ValueError("Too many links in development path.")
            if target.is_absolute():
                current = Path(target.anchor)
                pending[:0] = target.parts[1:]
            else:
                pending[:0] = target.parts
        else:
            current = candidate
    resolved = current.resolve(strict=True)
    _check_path(resolved)
    return resolved


@dataclass(frozen=True)
class Scene:
    id: str
    split: str
    scale: str
    photo: str
    photo_sha256: str
    photo_size: tuple[int, int]
    origin: tuple[int, int]
    seed: int


@dataclass(frozen=True)
class Case:
    scene: Scene
    family: str
    source: np.ndarray
    truth: np.ndarray
    draft: np.ndarray
    overlay: np.ndarray
    authorized: np.ndarray
    protected: np.ndarray
    defect: np.ndarray
    components: dict[str, np.ndarray]
    parameters: dict

    @property
    def id(self):
        return f"{self.scene.id}-{self.family}"

    def packed(self):
        rasters = [self.source, self.truth, self.draft]
        masks = [self.overlay, self.authorized, self.protected, self.defect, *self.components.values()]
        return b"".join(raster.tobytes() for raster in rasters) + b"".join(
            (mask.astype(np.uint8) * 255).tobytes() for mask in masks
        )

    def record(self, digest, metrics):
        return {
            "id": self.id, "family": self.family, "scene": self.scene.__dict__,
            "components": list(self.components), "parameters": self.parameters,
            "sha256": digest, **metrics,
        }


def _to_srgb(image):
    profile = image.info.get("icc_profile")
    if profile:
        return ImageCms.profileToProfile(image, BytesIO(profile), ImageCms.createProfile("sRGB"), outputMode="RGB")
    return image.convert("RGB")


def _photo_crops(root, scale, photo, indices):
    path = development_path(root / photo)
    if path.relative_to(root).as_posix() != photo:
        raise ValueError("A source photo resolved outside its registered development path.")
    payload = path.read_bytes()
    digest = sha256(payload).hexdigest()
    with Image.open(BytesIO(payload)) as image:
        oriented = ImageOps.exif_transpose(image)
        width, height = oriented.size
        pixels = width * height
        if (scale == "vendor" and oriented.size != (1000, 1000)) or (
            scale == "native" and not 12_000_000 <= pixels <= 16_000_000
        ):
            raise ValueError(f"Unexpected dimensions for {scale} development photo {photo}.")
        for index in indices:
            cx, cy = CENTRES[index]
            left, top = round(cx * width) - EDGE // 2, round(cy * height) - EDGE // 2
            crop = _to_srgb(oriented.crop((left, top, left + EDGE, top + EDGE)))
            yield index, digest, (width, height), (left, top), np.asarray(crop)


def scenes(photo_root):
    root = development_path(photo_root)
    split_sources = {}
    for cohort, photos in PHOTOS.items():
        split, scale = cohort
        crops = {}
        for slot, photo in enumerate(photos):
            indices = [slot, slot + 4] if scale == "native" and slot < 2 else [slot]
            for index, digest, size, origin, raster in _photo_crops(root, scale, photo, indices):
                if split_sources.setdefault(digest, split) != split:
                    raise ValueError("A source digest appears in both development splits.")
                scene_id = f"{split}-{scale}-{index + 1:02}"
                seed = int.from_bytes(sha256(f"{SEED}/{scene_id}".encode()).digest()[:8], "big")
                crops[index] = Scene(scene_id, split, scale, photo, digest, size, origin, seed), raster
        yield from (crops[index] for index in sorted(crops))


def _srgb(linear):
    bounded = np.clip(linear, 0, 1)
    encoded = np.where(bounded <= .0031308, bounded * 12.92, 1.055 * bounded ** (1 / 2.4) - .055)
    return np.rint(encoded * 255).astype(np.uint8)


def _rgba(rgb):
    rgba = np.full((*rgb.shape[:2], 4), 255, dtype=np.uint8)
    rgba[..., :3] = rgb
    return rgba


def _mix_linear(base, target, alpha):
    weight = np.asarray(alpha, dtype=np.float32)[..., None]
    return _srgb(LINEAR[base] * (1 - weight) + LINEAR[target] * weight)


def _baked_overlay(rgb, colour, alpha):
    return np.rint(rgb * (1 - alpha[..., None]) + colour * alpha[..., None]).astype(np.uint8)


def _box(left, top, right, bottom):
    return (left <= X) & (X < right) & (top <= Y) & (Y < bottom)


def _ink_shape(index):
    pencil = Image.new("L", (EDGE, EDGE))
    draw = ImageDraw.Draw(pencil)
    shift = (index % 5) - 2
    draw.line([(79, 137 + shift), (103, 91), (128, 137 + shift)], 255, width=11)
    draw.line([(90, 118 + shift), (116, 118 + shift)], 255, width=9)
    draw.line([(132, 133 + shift), (164, 93), (181, 110)], 255, width=11)
    return np.asarray(pencil) > 0


def _tone_step(base, support, levels):
    # Calibrate a constant linear-light offset on the photographed surface.
    midpoint = int(np.median(base[support]))
    signed_step = -levels if midpoint > 128 else levels
    offset = LINEAR[midpoint + signed_step] - LINEAR[midpoint]
    return _srgb(LINEAR[base] + support[..., None] * offset)


def _sliver(truth, ink, colour, variant):
    width = variant % 3 + 1
    sliver = (ink & ~ndi.binary_erosion(ink, iterations=width)) & _box(76, 88, 114, 138)
    draft = _baked_overlay(truth, colour, sliver * (.24 + .05 * (variant % 4)))
    return truth, draft, {"sliver": sliver}, {"sliverWidth": width, "inkRgb": colour.tolist()}


def _shadow(truth, ink, colour, variant):
    del colour
    # The substrate needs highlight headroom for the bright deconvolution rim.
    truth = _mix_linear(truth, np.array([145, 146, 148], dtype=np.uint8), .30)
    dx = 6 + variant % 9
    dy = 2 + variant % 4
    blurred = ndi.gaussian_filter(ink.astype(np.float32), 2.0)
    shifted = ndi.shift(blurred, (dy, dx), order=0)
    distance = ndi.distance_transform_edt(~ink)
    collar = (distance >= 3) & (distance <= 18) & (shifted >= .26)
    rim = (distance > 0) & (distance <= 3) & (shifted < .06)
    strength = .38 + (variant % 5) * .035
    alpha = np.where(collar, shifted * strength, 0)
    dark = _baked_overlay(truth, np.array([11, 11, 11], dtype=np.uint8), alpha)
    draft = np.rint(np.minimum(255, dark + rim[..., None] * (.22 * strength) * truth)).astype(np.uint8)
    return truth, draft, {"shadowCloud": collar, "brightRim": rim}, {
        "dropOffset": [dx, dy], "shadowStrength": strength, "rimOvershootFraction": .22,
    }


def _rail(base, variant):
    rail_y, rail_x = 122 + variant % 11, 134 + variant % 9
    horizontal = np.abs(Y - rail_y) <= 2 + variant % 3
    vertical = (np.abs(X - rail_x) < 3) & (Y >= rail_y)
    structure = horizontal | (vertical if variant % 3 else False)
    bright = np.median(base) <= 112
    rail_colour = np.array((215, 213, 208) if bright else (18, 19, 21), dtype=np.uint8)
    truth = _mix_linear(base, rail_colour, structure * .81)
    pinch = np.minimum(1, np.maximum(0, (48 - np.abs(X - 125)) / 15))
    pinch *= np.minimum(1, np.maximum(0, (45 - np.abs(Y - 135)) / 12))
    draft = _mix_linear(truth, base, pinch * structure)
    return truth, draft, {"railBreak": structure & (pinch > 0)}, {"orthogonalJunction": bool(variant % 3)}


def _silhouette(base, variant):
    edge_at = 129 + variant % 11
    edge = edge_at + (Y - 120) // (9 + variant % 4)
    bright = np.median(base) <= 130
    material = np.array((226, 218, 202) if bright else (42, 39, 34), dtype=np.uint8)
    subject = _mix_linear(base, material, .73)
    truth = np.where((X < edge)[..., None], subject, base)
    span = (Y >= 101) & (Y < 155)
    depth = 6 + variant % 8
    notch = span & (X >= edge - depth) & (X < edge)
    step = _box(87, 91, 116, 162)
    levels = 9 + variant % 6
    draft = _tone_step(truth, step, levels)
    draft[notch] = base[notch]
    return truth, draft, {"silhouetteNotch": notch, "toneStep": step}, {"stepLevels": levels, "notchDepth": depth}


def _stamp(text, position):
    mask = Image.new("L", (EDGE, EDGE))
    ImageDraw.Draw(mask).text(position, text, font=ImageFont.load_default(size=16), fill=255)
    return np.asarray(mask, dtype=np.float32) / 255


def _relief(base, ink, metal):
    lip = ndi.shift(ink, (1, 1), order=0) * (1 - ink)
    highlight = _mix_linear(base, np.array([252, 247, 227], dtype=np.uint8), lip * .52)
    return _mix_linear(highlight, metal, ink * .84), (ink > 0) | (lip > 0)


def _hardware(base, variant):
    label = "U.S. MAIL" if variant % 2 else "1P"
    primary = _stamp(label, (77, 109))
    donor = _stamp("2P", (150, 109))
    copied = np.roll(donor, 34, axis=0)
    metal = np.array((18, 19, 22) if np.median(base) > 98 else (226, 222, 210), dtype=np.uint8)
    intact, _ = _relief(base, donor, metal)
    truth, erased = _relief(intact, primary, metal)
    draft, duplicated = _relief(intact, copied, metal)
    return truth, draft, {"erasedStamp": erased, "duplicateStamp": duplicated}, {
        "primary": label, "donor": "2P", "cloneOffset": [0, 34],
    }


def _grain(base, variant, rng):
    direction = (1.15, .28) if variant % 2 else (.28, 1.15)
    residual = ndi.gaussian_filter(rng.normal(0, 1, X.shape).astype(np.float32), direction)
    residual *= .016 / residual.std()
    linear = LINEAR[base]
    # Reflectance noise on the substrate and a narrow, brighter fringe on the damaged draft.
    truth = _srgb(np.clip(linear, .075, .64) + residual[..., None])
    interior = _box(88, 117, 166, 128 + variant % 4)
    rim = ndi.binary_dilation(interior, iterations=2) & ~interior
    smooth = ndi.gaussian_filter(LINEAR[truth], (2, 2, 0))
    draft = _srgb(np.where(interior[..., None], smooth, LINEAR[truth]))
    draft = _mix_linear(draft, np.array([255, 255, 255], dtype=np.uint8), rim * .63)
    return truth, draft, {"wipedGrain": interior, "rimHalo": rim}, {"rimWidth": 2, "grainSigmaAxes": list(direction)}


def plant(scene, base, family):
    rng = np.random.default_rng(scene.seed)
    variant = int(scene.id.rsplit("-", 1)[1]) - 1 + (6 if scene.split == "test" else 0)
    colour = np.array(((224, 36, 23), (28, 82, 232), (250, 151, 16))[variant % 3], dtype=np.uint8)
    ink = _ink_shape(variant)
    authorized = _box(60, 66, 197, 190)
    # The same-pigment stroke touches the intended mark. The rivet intersects the rail.
    touching = ndi.binary_dilation(ink, iterations=1) & _box(168, 93, 184, 118) & ~ink
    rivet = (X - 182) ** 2 + (Y - 130) ** 2 <= 6 ** 2
    protected = touching | rivet | _box(185, 142, 200, 150)
    authorized &= ~protected
    if family == "chroma-sliver-ghost":
        truth, draft, components, params = _sliver(base, ink, colour, variant)
    elif family == "knockout-shadow-cloud":
        truth, draft, components, params = _shadow(base, ink, colour, variant)
    elif family == "broken-rail-and-junction":
        truth, draft, components, params = _rail(base, variant)
    elif family == "silhouette-notch-and-seam-step":
        truth, draft, components, params = _silhouette(base, variant)
    elif family == "erased-and-duplicated-hardware":
        truth, draft, components, params = _hardware(base, variant)
    elif family == "wiped-grain-and-rim-halo":
        truth, draft, components, params = _grain(base, variant, rng)
    elif family == "clean-sham":
        noisy = variant % 2 == 0
        truth = base.copy()
        if noisy:
            noise = rng.choice((-1, 0, 1), size=X.shape, p=(.2, .6, .2))
            truth = _srgb(LINEAR[base] + (noise * .0025)[..., None])
        draft, components, params = truth.copy(), {}, {"coherentSensorNoise": noisy}
    else:
        raise ValueError(f"Unknown damage class: {family}")

    truth = _mix_linear(truth, np.array([37, 38, 41], dtype=np.uint8), rivet * .78)
    truth[touching] = colour
    draft[~authorized] = truth[~authorized]

    ink_cover = ndi.gaussian_filter(ink.astype(np.float32), .65)
    coverage = ndi.shift(ndi.gaussian_filter(ink_cover, 2.0),
                         (2 + variant % 4, 6 + variant % 9), order=0)
    overlay = ((ink_cover > .02) | (coverage > .025)) & authorized
    # Vendor artwork uses gamma-sRGB Porter-Duff knockout: shadow below the translucent ink.
    ink_alpha = np.where(overlay, ink_cover * (.58 + .04 * (variant % 4)), 0)
    shadow_alpha = np.where(overlay, coverage * (.38 + (variant % 5) * .035) * (1 - ink_cover), 0)
    cover = shadow_alpha[..., None]
    tint = ink_alpha[..., None]
    source = np.rint((truth * (1 - cover) + 11 * cover) * (1 - tint) + colour * tint).astype(np.uint8)
    changed = np.any(draft != truth, axis=-1)
    components = {name: mask & authorized & changed for name, mask in components.items()}
    defect = np.zeros(X.shape, dtype=bool)
    for mask in components.values():
        defect |= mask

    return Case(scene, family, _rgba(source), _rgba(truth), _rgba(draft),
                overlay, authorized, protected, defect, components, params)


def verify(case):
    delta = np.abs(case.draft.astype(np.int16) - case.truth)
    changed = np.any(delta[..., :3], axis=-1)
    if not np.array_equal(case.defect, changed):
        raise ValueError(f"{case.id}: labelled defect differs from planted pixels.")
    if not case.authorized.any() or not case.protected.any() or not case.overlay.any():
        raise ValueError(f"{case.id}: missing scope, protected neighbour or original overlay evidence.")
    if (case.authorized & case.protected).any() or (changed & ~case.authorized).any() or delta[..., 3].any():
        raise ValueError(f"{case.id}: damage escaped its RGB write scope.")
    if (np.any(case.source != case.truth, axis=-1) & ~case.overlay).any():
        raise ValueError(f"{case.id}: the original overlay escaped its footprint.")
    if not np.any(case.source != case.draft):
        raise ValueError(f"{case.id}: original and post-edit draft are identical.")
    mae = float(delta[case.defect, :3].mean()) if changed.any() else 0.0
    sham = case.family == "clean-sham"
    if (sham and changed.any()) or (not sham and (mae < 6.0 or not all(mask.any() for mask in case.components.values()))):
        raise ValueError(f"{case.id}: missing or weak planted damage, insideRgbMae={mae:.4f}.")
    return {
        "insideRgbMae": mae, "defectPixels": int(changed.sum()),
        "authorizedPixels": int(case.authorized.sum()), "protectedPixels": int(case.protected.sum()),
    }


def cases(photo_root):
    for scene, base in scenes(photo_root):
        for family in FAMILIES:
            yield plant(scene, base, family)


def full_frame(photo_root, scene, roi_rgba):
    """Materialize one full-size source, draft or truth raster from its pinned ROI."""
    root = development_path(photo_root)
    path = development_path(root / scene.photo)
    if path.relative_to(root).as_posix() != scene.photo:
        raise ValueError("The source resolved outside its registered development path.")
    payload = path.read_bytes()
    if sha256(payload).hexdigest() != scene.photo_sha256:
        raise ValueError("The photographed source no longer matches the bank.")
    if roi_rgba.shape != (EDGE, EDGE, 4) or roi_rgba.dtype != np.uint8:
        raise ValueError("Expected an RGBA8 damage-bank ROI.")
    with Image.open(BytesIO(payload)) as image:
        frame = _to_srgb(ImageOps.exif_transpose(image)).convert("RGBA")
    left, top = scene.origin
    if frame.size != scene.photo_size or not (
        0 <= left <= frame.width - EDGE and 0 <= top <= frame.height - EDGE
    ):
        raise ValueError("The ROI does not fit its original grid.")
    frame.paste(Image.fromarray(roi_rgba, "RGBA"), (left, top))
    return frame


def manifest(photo_root, out=None):
    directory = development_path(out, new_leaf=True) if out is not None else None
    if directory is not None:
        directory.mkdir()
    rows = []
    for case in cases(photo_root):
        measurements = verify(case)
        payload = case.packed()
        rows.append(case.record(sha256(payload).hexdigest(), measurements))
        if directory is not None:
            (directory / f"{case.id}.bin.z").write_bytes(zlib.compress(payload, level=1))
    digest = sha256(json.dumps(rows, sort_keys=True, separators=(",", ":")).encode()).hexdigest()
    result = {"version": 1, "roiSize": [EDGE, EDGE], "bankSha256": digest, "cases": rows}
    if directory is not None:
        (directory / "manifest.json").write_text(json.dumps(result, indent=2) + "\n")
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--photo-root", type=Path, default=DEFAULT_PHOTO_ROOT)
    parser.add_argument("--out", type=Path, required=True, help="new directory for manifest and ROI payloads")
    args = parser.parse_args()
    result = manifest(args.photo_root, args.out)
    print(f"{len(result['cases'])} cases; bank SHA-256 {result['bankSha256']}")


if __name__ == "__main__":
    main()
