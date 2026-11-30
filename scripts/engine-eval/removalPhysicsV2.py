"""Build a separate development-only removal bank with vendor JPEG physics."""
import hashlib
from io import BytesIO
import json
from pathlib import Path
import re
import sys

import numpy as np
import PIL
from PIL import Image, ImageDraw, ImageFont, ImageOps, features
from scipy import ndimage

BANK = "physics-v2"
HOLDOUT = re.compile(r"holdout|heldout|held[-_]out", re.I)
REGISTERED = Path(__file__).with_name("devMarkRemovalCases.json")
SHADOW_SCENES = (
    ("smb/mailboxes/01-custom-door-engraving-black-filled-for-aluminum-4c-horizonta.jpg", (.50, .46)),
    ("smb/mailboxes/13-vertical-mailbox-6-doors-recessed-mounted-usps-access.jpg", (.51, .53)),
    ("smb/lockers-1000/01-61362GY-A_f1.jpg", (.50, .53)),
)
DARK_SCENES = (
    ("smb/mailboxes/31-custom-door-engraving-regular-for-black-cluster-box-unit-and.jpg", (.52, .53)),
    ("smb/lockers-1000/31-47361ST-BE_ff.jpg", (.51, .52)),
    ("smb/lockers/86-designer-triple-tier-3wide-33365gry_f.jpg", (.56, .46)),
)
SHADOWS = (
    # y offset, x offset, Gaussian sigma, opacity before blur/spread, spread exponent
    (3.16, -3.90, 4.25, .783, .643),
    (4.25, 3.25, 4.50, .83, .64),
    (-3.75, 4.60, 3.75, .71, .68),
)
TERRACOTTA = (205, 70, 51)
CRIMSON = (223, 29, 44)
TEXT_COLOURS = (TERRACOTTA, TERRACOTTA, CRIMSON)


def dev_path(path, *, exists=True):
    path = Path(path)
    for candidate in (path, path.absolute()):
        if HOLDOUT.search(str(candidate)):
            raise ValueError("The physics bank accepts development paths only.")
    resolved = path.resolve(strict=exists)
    if HOLDOUT.search(str(resolved)):
        raise ValueError("The physics bank accepts development paths only.")
    return resolved


def named_photo(root, relative):
    path = dev_path(root / relative)
    if not path.is_relative_to(root):
        raise ValueError(f"Development photo escapes its root: {relative}")
    return path


def sha256(path):
    with dev_path(path).open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def clean_photo(path):
    with Image.open(dev_path(path)) as source:
        return ImageOps.exif_transpose(source).convert("RGBA")


def jpeg(image, quality, subsampling):
    encoded = BytesIO()
    image.convert("RGB").save(encoded, "JPEG", quality=quality, subsampling=subsampling)
    with Image.open(encoded) as source:
        return source.convert("RGBA")


def vendor_jpeg(image):
    return jpeg(jpeg(image, quality=85, subsampling=2), quality=88, subsampling=0)


def shadow_alpha(glyph, model, scale=1):
    dy, dx, sigma, strength, spread = model
    shifted = ndimage.shift(glyph.astype(np.float32) / 255, (dy * scale, dx * scale),
                            order=1, mode="constant", prefilter=False)
    blurred = ndimage.gaussian_filter(shifted, sigma * scale, mode="constant")
    return strength * np.power(blurred.clip(0, 1), spread)


def shadow_composite(photo, glyph, colour, opacity, model, scale=1):
    """Evaluate Normal ink over black Multiply in gamma-encoded sRGB."""
    ink = np.rint(glyph.astype(np.float32) * opacity).astype(np.uint8)
    cast = shadow_alpha(glyph, model, scale)
    shadow = np.rint(255 * cast * (1 - glyph.astype(np.float32) / 255)).astype(np.uint8)
    tint = ink[..., None].astype(np.float32) / 255
    keep = 1 - shadow[..., None].astype(np.float32) / 255
    output = np.array(photo)
    output[..., :3] = np.rint(output[..., :3] * keep * (1 - tint) + np.array(colour) * tint)
    return Image.fromarray(output), Image.fromarray(ink), Image.fromarray(shadow)


def text_coverage(size, center, scale, style):
    mask = Image.new("L", size)
    draw = ImageDraw.Draw(mask)
    x, y = center
    if style == "shadow":
        for index, text in enumerate(("STUDIO MADE", "NEW SEASON", "NOW IN STOCK")):
            draw.text((x, y + (index - 1) * 37 * scale), text,
                      font=ImageFont.load_default(size=round(34 * scale)), anchor="mm", fill=255)
    else:
        draw.text(center, "STUDIO SELECTION" if style == "diagonal" else "NEW STOCK",
                  font=ImageFont.load_default(size=round(58 * scale)), anchor="mm", fill=255)
        if style == "diagonal":
            mask = mask.rotate(24, Image.Resampling.BICUBIC, center=center)
    return mask


def planted_text(photo, center, style, colour, opacity, model, scale):
    # Work on the local patch so native-resolution cases don't allocate full-frame float intermediates.
    x, y = center
    radius_x, radius_y = round(365 * scale), round(145 * scale)
    box = (max(0, x - radius_x), max(0, y - radius_y),
           min(photo.width, x + radius_x), min(photo.height, y + radius_y))
    patch = photo.crop(box)
    glyph = text_coverage(patch.size, (x - box[0], y - box[1]), scale, style)
    if model:
        marked, ink, shadow = shadow_composite(patch, np.asarray(glyph), colour, opacity, model, scale)
    else:
        ink = glyph.point([round(level * opacity) for level in range(256)])
        layer = Image.new("RGBA", patch.size, colour)
        layer.putalpha(ink)
        marked = Image.alpha_composite(patch, layer)
        shadow = Image.new("L", patch.size)
    full = photo.copy()
    full.paste(marked, box)
    masks = [Image.new("L", photo.size) for _ in range(2)]
    for destination, mask in zip(masks, (ink, shadow)):
        destination.paste(mask, box)
    return full, *masks


def delta_mask(clean, marked):
    delta = np.empty((clean.height, clean.width), dtype=np.uint8)
    for y in range(0, clean.height, 128):
        box = (0, y, clean.width, min(y + 128, clean.height))
        a, b = (np.asarray(image.crop(box), dtype=np.int16) for image in (clean, marked))
        delta[y:box[3]] = np.abs(a - b).max(axis=2)
    return Image.fromarray(delta)


def write_case(case, clean, marked, ink, shadow):
    case = dev_path(case, exists=False)
    case.mkdir()
    encoded_clean, encoded_marked = map(vendor_jpeg, (clean, marked))
    footprint = Image.fromarray(np.maximum(np.asarray(ink), np.asarray(shadow)))
    truth = delta_mask(encoded_clean, encoded_marked)
    for name, image in (("clean-original", clean), ("clean", encoded_clean), ("marked", encoded_marked),
                        ("ink", ink), ("shadow", shadow), ("footprint", footprint), ("truth", truth)):
        image.save(dev_path(case / f"{name}.png", exists=False), compress_level=1)
    return {name: sha256(case / f"{name}.png") for name in ("clean-original", "clean", "marked", "ink", "shadow", "truth")}


def registered_cases():
    return json.loads(dev_path(REGISTERED).read_text())


def prepare(root, out, native_paths, *, oracle_capture=None):
    from replayMarkRemoval import make_mark
    root, out = dev_path(root), dev_path(out, exists=False)
    out.mkdir(parents=True, exist_ok=True)
    if any(out.iterdir()):
        raise ValueError("Prepare into an empty directory so masks and outputs cannot be mixed.")
    rows = []

    def record(case_id, group, grounding, path, photo, layers, *, noun, surface, crop,
               colour, opacity, shadow=None):
        marked, ink, shadow_mask = layers
        case_id = f"v2-{case_id}"
        rows.append({
            "id": case_id, "group": group, "grounding": grounding, "erodedSam": False, "noun": noun,
            "surface": surface, "seedBox": list(ink.getbbox()), "nativeSize": list(photo.size),
            "nativeBox": list(crop), "photo": str(path.relative_to(root)), "sha256": sha256(path),
            "shadowModel": shadow, "artifactSha256": write_case(out / case_id, photo, marked, ink, shadow_mask),
        })
        if oracle_capture:
            oracle_capture(out / case_id, shadow_mask, colour, opacity,
                           (*shadow, 0) if shadow else None, opacity == 1, True)

    for family, scenes in (("shadow", SHADOW_SCENES), ("diagonal", DARK_SCENES)):
        for index, (relative, center) in enumerate(scenes):
            path = named_photo(root, relative)
            full = clean_photo(path)
            x, y = (round(n * f) for n, f in zip(full.size, center))
            box = (max(0, x - 560), max(0, y - 380), min(full.width, x + 560), min(full.height, y + 380))
            photo = full.crop(box)
            model = SHADOWS[index] if family == "shadow" else None
            layers = planted_text(photo, (x - box[0], y - box[1]), family,
                                  TEXT_COLOURS[index], (.65, .62, .69)[index], model, 1)
            for route in ("find", "mark-stroke"):
                record(f"{family}-{index + 1}-{route}", family, route, path, photo, layers,
                       noun="red overlay text", surface="nameplate, door joins and panel" if model
                       else "dark product and margin", crop=box, shadow=model,
                       colour=TEXT_COLOURS[index], opacity=(.65, .62, .69)[index])

    for index, relative in enumerate(native_paths):
        path = named_photo(root, f"stores/{relative}")
        photo = clean_photo(path)
        if photo.width * photo.height < 12_000_000:
            raise ValueError(f"{path.name} is smaller than 12 MP.")
        scale = max(photo.size) / 1024
        center = round(photo.width * .50), round(photo.height * .52)
        model = SHADOWS[index % len(SHADOWS)] if index % 2 == 0 else None
        layers = planted_text(photo, center, "native", TERRACOTTA, .65 if model else 1, model, scale)
        record(f"native-{index + 1}", "native", "find" if index % 2 == 0 else "mark-stroke", path,
               photo, layers, noun="red overlay text", surface="native product detail",
               crop=(0, 0, *photo.size), shadow=model, colour=TERRACOTTA, opacity=.65 if model else 1)

    for spec in registered_cases():
        path = named_photo(root, f"smb/{spec['photo']}")
        photo = clean_photo(path)
        text = spec["mark"] == "overlay-text"
        colour = "blue" if spec["id"].startswith("R12-") else "red"
        marked, ink = make_mark(photo, spec)
        layers = marked, ink, Image.new("L", photo.size)
        record(spec["id"].lower(), "caption" if text else "opaque", "find" if text else "mark-stroke", path,
               photo, layers, noun=f"{colour} overlay text" if text else "coloured sale sticker",
               surface=spec["id"].split("-", 1)[1], crop=(0, 0, *photo.size),
               colour=spec["color"], opacity=150 / 255 if text else 1)

    (out / "cases.json").write_text(json.dumps(rows, indent=2) + "\n")
    (out / "bank.json").write_text(json.dumps({
        "bank": BANK, "cases": len(rows), "python": sys.version.split()[0], "pillow": PIL.__version__,
        "numpy": np.__version__, "jpeg": features.version_codec("jpg"),
        "libjpegTurbo": features.version_feature("libjpeg_turbo"),
        "jpegGenerations": [[85, "4:2:0"], [88, "4:4:4"]],
    }, indent=2) + "\n")
