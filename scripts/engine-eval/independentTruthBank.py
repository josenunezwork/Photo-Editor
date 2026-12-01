"""Generate development-only clean/marked pairs using Pillow drawing and codecs."""

from dataclasses import dataclass
from hashlib import sha256
from io import BytesIO
from pathlib import Path
import random
import re

from PIL import Image, ImageChops, ImageDraw, ImageFilter, ImageFont, ImageOps

SEED = 80261130
FAMILIES = ("text", "logo", "badge", "sticker", "caption", "engraving", "sham")
SURFACES = ("white", "studio", "textured")
FORBIDDEN = re.compile(r"holdout|heldout|held[-_]out", re.I)
PHOTO_ROOT = Path("/Users/josenunez/Projects/Photo Editor/tests/fixtures/photos")
PHOTOS = {
    ("white", False): (
        "smb/lockers-1000/02-62362TN-A_f.jpg",
        "smb/lockers-1000/06-66016TN-A_f.jpg",
    ),
    ("studio", True): (
        "stores/www.studioneat.com/adapter-d1-1.jpg",
        "stores/www.studioneat.com/adapter-d1-2.jpg",
    ),
    ("textured", True): (
        "stores/eatfishwife.com/albacore-tuna-with-soy-ginger-1-pack-1.jpg",
        "stores/eatfishwife.com/fishwife-fish-knife-1.jpg",
    ),
}


def dev_path(raw, *, exists=True):
    path = Path(raw)
    if FORBIDDEN.search(str(path)) or FORBIDDEN.search(str(path.absolute())):
        raise ValueError("Truth evaluation accepts development paths only.")
    actual = path.resolve(strict=exists)
    if FORBIDDEN.search(str(actual)):
        raise ValueError("Truth evaluation accepts development paths only.")
    return actual


@dataclass(frozen=True)
class Scene:
    id: str
    split: str
    surface: str
    native: bool
    seed: int
    file: Path | None


@dataclass
class Pair:
    family: str
    clean: Image.Image
    marked: Image.Image
    ink: Image.Image
    shadow: Image.Image
    context: tuple
    patch: tuple
    permission: Image.Image
    protected: Image.Image
    parameters: dict


def scenes(photo_root, seed):
    root = dev_path(photo_root)
    rng = random.Random(seed)
    for surface in SURFACES:
        for native in (False, True):
            files = list(PHOTOS.get((surface, native), ())) + [None, None]
            files.extend([None] * (4 - len(files)))
            rng.shuffle(files)
            for index, name in enumerate(files):
                file = dev_path(root / name) if name else None
                if file is not None and not file.is_relative_to(root):
                    raise ValueError("A source photo escaped its development root.")
                yield Scene(f"{surface}-{int(native)}-{index}", "fit" if index < 2 else "test",
                            surface, native, rng.getrandbits(64), file)


def source_scene(scene):
    if scene.file is not None:
        with Image.open(dev_path(scene.file)) as image:
            source = ImageOps.exif_transpose(image).convert("RGB")
        if scene.native and source.width * source.height < 12_000_000:
            raise ValueError("A native photo must contain at least 12 MP.")
        if not scene.native:
            source = ImageOps.fit(source, (1000, 1000))
        return source

    rng = random.Random(scene.seed)
    size = (4000, 3200) if scene.native else (1000, 1000)
    w, h = size
    if scene.surface == "white":
        photo = Image.new("RGB", size, "white")
    else:
        gradient = Image.linear_gradient("L").resize(size)
        tint = tuple(rng.randrange(25, 140) for _ in range(3))
        photo = ImageOps.colorize(gradient, tint, (244, 240, 234))
        if scene.surface == "textured":
            noise = Image.new("L", (173, 127))
            noise.putdata([rng.randrange(0, 256) for _ in range(173 * 127)])
            texture = ImageOps.colorize(noise.resize(size, Image.Resampling.BICUBIC), "#261913", "#d0c5ab")
            photo = Image.blend(photo, texture, .54)
    draw = ImageDraw.Draw(photo)
    # A different subject in each scene keeps flat white surfaces photo-disjoint.
    for _ in range(7):
        x = rng.randint(w // 40, w // 5)
        y = rng.randint(h // 7, h * 6 // 7)
        side = rng.randint(w // 70, w // 13)
        draw.rounded_rectangle((x, y, x + side, min(h - 1, y + side)), radius=side // 4,
                               fill=tuple(rng.randrange(23, 210) for _ in range(3)))
    return photo


def artwork(family, rng, colour, opacity):
    art = Image.new("RGBA", (540, 200))
    draw = ImageDraw.Draw(art)
    variant = rng.randrange(10, 99)
    font = ImageFont.load_default(size=rng.randint(42, 68))
    ink = (*colour, opacity)
    if family == "text":
        draw.text((270, 100), rng.choice(("Field notes", "On location", "New edition")),
                  fill=ink, anchor="mm", font=font)
    elif family == "logo":
        draw.regular_polygon((120, 99, 72), rng.choice((3, 5, 6)), rotation=variant, fill=ink)
        draw.text((206, 104), f"STUDIO {variant}", fill=ink, anchor="lm", font=font)
    elif family == "badge":
        draw.ellipse((183, 14, 357, 188), outline=ink, width=8)
        draw.ellipse((196, 27, 344, 175), outline=ink, width=3)
        draw.text((270, 102), str(variant), fill=ink, anchor="mm", font=font)
    elif family == "sticker":
        draw.rounded_rectangle((102, 34, 438, 167), radius=rng.randint(13, 40), fill=ink)
        draw.text((270, 100), f"LOT {variant}", fill=(245, 244, 232, opacity), anchor="mm", font=font)
    elif family == "caption":
        small = ImageFont.load_default(size=rng.randint(27, 37))
        draw.multiline_text((270, 100), f"Detail of item {variant}\nShown at actual size", fill=ink,
                            anchor="mm", align="center", spacing=5, font=small)
    elif family == "engraving":
        label = f"{variant}-B"
        draw.text((274, 103), label, fill=(250, 246, 223, opacity), anchor="mm", font=font, stroke_width=2)
        draw.text((270, 99), label, fill=(22, 20, 18, opacity), anchor="mm", font=font)
    return art, variant


def codec(image, stages):
    for fmt, quality, sampling in stages:
        encoded = BytesIO()
        if fmt == "JPEG":
            image.save(encoded, fmt, quality=quality, subsampling=sampling)
        else:
            image.save(encoded, fmt, quality=quality, method=0)
        with Image.open(encoded) as decoded:
            image = decoded.convert("RGB")
    return image


def plant(source, scene, family):
    rng = random.Random(f"{scene.seed}/{family}")
    w, h = source.size
    scale = rng.uniform(.55, 1.3) * (1.85 if scene.native else 1)
    opacity = rng.randint(140 if family == "sticker" else 52, 255)
    colour = tuple(rng.randrange(13, 236) for _ in range(3))
    angle = rng.uniform(-26, 26)
    blur = rng.uniform(0, 1.9) * scale
    shadow_opacity = rng.choice((0, rng.randint(20, 147)))
    shadow_shift = (rng.randint(-9, 10), rng.randint(-7, 12))
    shadow_blur = rng.uniform(1, 7)
    stages = [("JPEG", rng.randint(58, 96), rng.choice((0, 2))) for _ in range(rng.randint(1, 2))]
    if rng.randrange(6) == 0:
        stages.insert(0, ("WEBP", rng.randint(62, 95), None))

    art, variant = artwork(family, rng, colour, opacity)
    # Resize and rotate the composite, including the letter edges, before planting.
    method = rng.choice((Image.Resampling.BILINEAR, Image.Resampling.BICUBIC, Image.Resampling.LANCZOS))
    art = art.resize(tuple(round(n * scale) for n in art.size), method)
    art = art.rotate(angle, Image.Resampling.BICUBIC, expand=True).filter(ImageFilter.GaussianBlur(blur))
    if bounds := art.getbbox():
        art = art.crop(bounds)
    else:
        art = art.crop((0, 0, min(180, art.width), min(80, art.height)))
    aw, ah = art.size
    rightmost = w - aw - 65
    x = rng.randint(min(max(64, w // 3), rightmost), rightmost)
    y = rng.randint(64, max(64, h - ah - 65))
    # JPEG blocks use a shared full-frame origin. Metrics crop those decoded pixels.
    patch = (max(0, x - 48), max(0, y - 48), min(w, x + aw + 48), min(h, y + ah + 48))
    px, py = patch[:2]
    pw, ph = patch[2] - px, patch[3] - py
    local_xy = (x - px, y - py)
    ink = Image.new("L", (pw, ph))
    ink.paste(art.getchannel("A"), local_xy)
    shadow = Image.new("L", (pw, ph))
    shadow.paste(art.getchannel("A"), tuple(a + b for a, b in zip(local_xy, shadow_shift)))
    shadow = shadow.filter(ImageFilter.GaussianBlur(shadow_blur)).point(
        [round(value * shadow_opacity / 255) for value in range(256)])
    if rng.choice((False, True)):
        shadow = ImageChops.multiply(shadow, ImageOps.invert(ink))
    clean = source.copy()
    protected = Image.new("L", (pw, ph))
    if family != "sham" and rng.randrange(2) == 0:
        left, top = local_xy
        ImageDraw.Draw(protected).line((left - 3, top, left - 3, top + ah - 1), fill=255, width=2)
        clean_patch = clean.crop(patch)
        clean_patch.paste(colour, mask=protected)
        clean.paste(clean_patch, (px, py))
    combined = clean.crop(patch).convert("RGBA")
    tint = Image.new("RGBA", combined.size, (27, 24, 29))
    tint.putalpha(shadow)
    combined.alpha_composite(tint)
    combined.alpha_composite(art, dest=local_xy)
    marked = clean.copy()
    marked.paste(combined.convert("RGB"), (px, py))

    # The worker gets a loose rectangular locator. Truth alpha, codec parameters,
    # the shadow and the protected-pixel mask never enter its inputs.
    permission = Image.new("L", (pw, ph))
    ImageDraw.Draw(permission).rectangle((x - px - 8, y - py - 8, x - px + aw + 7, y - py + ah + 7), fill=255)
    context = (max(0, px - 32), max(0, py - 32), min(w, patch[2] + 32), min(h, patch[3] + 32))
    parameters = dict(variant=variant, colour=colour, opacity=opacity, resize=scale, filter=method.name,
                      blur=blur, angle=angle, shadow=(shadow_opacity, shadow_shift, shadow_blur),
                      codecs=stages, position=(x, y))
    return Pair(family, codec(clean, stages), codec(marked, stages),
                ink, shadow, context, patch, permission, protected, parameters)


def scene_digest(image):
    return sha256(image.tobytes()).hexdigest()
