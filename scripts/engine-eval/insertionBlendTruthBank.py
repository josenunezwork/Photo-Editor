"""Build a development-only bank of native-pixel insertion and blend cases."""

import argparse
from dataclasses import dataclass
from hashlib import sha256
from io import BytesIO
import json
import os
from pathlib import Path
import re
from time import perf_counter

import numpy as np
from PIL import Image, ImageDraw, ImageFont, ImageOps
from scipy import ndimage

PHOTO_ROOT = Path.home() / "Projects/Photo Editor/tests/fixtures/photos"
DEVELOPMENT_COLLECTIONS = frozenset(
    Path(name) for name in ("smb/mailboxes", "smb/lockers-1000",
                           "stores/eatfishwife.com", "stores/www.studioneat.com")
)
FAMILIES = ("surface-graphic-add", "mark-replace", "cutout-composite-blend", "layer-paste-harmonize")
PERSPECTIVE = "perspective-insertion"
DEFAULT_ROUTE_FAMILIES = ("surface-graphic-add", "mark-replace", "flat-control")
DEFAULT_ROUTE_BANK = "default-route-v2"
FORBIDDEN = re.compile(r"holdout|heldout|held[-_]out|engine-baselines", re.I)
WIDTH, HEIGHT = 320, 256
ART_WIDTH, ART_HEIGHT = 96, 48
SCHEMA = 1
DEFAULT_ROUTE_SCHEMA = 2
Y, X = np.mgrid[:HEIGHT, :WIDTH]
SRGB = np.arange(256, dtype=np.float32) / 255
LINEAR = np.where(SRGB <= .04045, SRGB / 12.92, ((SRGB + .055) / 1.055) ** 2.4)
LUMA = np.array([.2126, .7152, .0722], dtype=np.float32)
PLANAR_RING = (X < 28) | (X >= WIDTH - 28) | (Y < 24) | (Y >= HEIGHT - 24)


@dataclass(frozen=True)
class Photo:
    relative: str
    split: str
    regime: str
    variants: int
    panel: tuple[float, float]
    contact: tuple[float, float]
    product_contrast: float


# The two views of the same adapter share a split. Coordinates register usable
# substrate and product/floor transitions without resizing or searching the bank.
PHOTOS = (
    Photo("smb/mailboxes/05-vertical-mailbox-3-doors-surface-mounted-usps-access.jpg",
          "fit", "vendor", 4, (.49, .57), (.52, .75), 35),
    Photo("smb/mailboxes/06-traditional-mailbox-decorative-vertical-style.jpg",
          "fit", "vendor", 3, (.50, .47), (.52, .84), 38),
    Photo("smb/lockers-1000/29-41361SW_f.jpg",
          "fit", "vendor", 3, (.56, .53), (.48, .88), 35),
    Photo("smb/mailboxes/18-aluminum-mailbox-6-doors-standard-system.jpg",
          "test", "vendor", 4, (.53, .31), (.53, .86), 36),
    Photo("smb/lockers-1000/02-62362TN-A_f.jpg",
          "test", "vendor", 3, (.55, .51), (.53, .90), 36),
    Photo("smb/lockers-1000/65-18-43361RO_f.jpg",
          "test", "vendor", 3, (.54, .38), (.49, .88), 36),
    Photo("stores/eatfishwife.com/albacore-tuna-with-soy-ginger-1-pack-1.jpg",
          "fit", "native", 4, (.37, .67), (.52, .855), 65),
    Photo("stores/www.studioneat.com/adapter-d1-1.jpg",
          "fit", "native", 3, (.50, .488), (.51, .516), 64),
    Photo("stores/www.studioneat.com/adapter-d1-3.jpg",
          "fit", "native", 3, (.52, .45), (.47, .485), 65),
    Photo("stores/eatfishwife.com/bag-balm-x-fishwife-original-skin-moisturizer-tin-1.jpg",
          "test", "native", 4, (.40, .55), (.52, .750), 65),
    Photo("stores/eatfishwife.com/little-sardines-1-pack-1.png",
          "test", "native", 3, (.56, .68), (.51, .850), 66),
    Photo("stores/www.studioneat.com/limited-edition-021-1.jpg",
          "test", "native", 3, (.52, .50), (.270, .825), 65),
)


class DevelopmentPaths:
    def __init__(self):
        self.reached = 0
        self.admitted = 0
        self.rejected = 0

    def resolve(self, raw):
        self.reached += 1

        def check(path):
            if FORBIDDEN.search(str(path)):
                self.rejected += 1
                raise ValueError("Insertion evaluation accepts development paths only.")

        path = Path(raw).absolute()
        check(raw)
        check(path)
        # Inspect links before realpath follows them, so a forbidden target is
        # rejected even when it is missing or points through another link.
        for _ in range(40):
            current = Path(path.anchor)
            for index, part in enumerate(path.parts[1:], 2):
                current /= part
                if current.is_symlink():
                    target = current.readlink()
                    check(target)
                    path = current.parent / target / Path(*path.parts[index:])
                    check(path)
                    break
            else:
                actual = Path(os.path.realpath(path))
                check(actual)
                self.admitted += 1
                return actual
        raise ValueError("Too many development path redirects.")


def encode(linear):
    linear = np.clip(linear, 0, 1)
    srgb = np.where(linear <= .003130804954, 12.92 * linear, 1.055 * linear ** (1 / 2.4) - .055)
    return np.rint(255 * srgb).astype(np.uint8)


def rgba(rgb, alpha=None):
    image = np.full((*rgb.shape[:2], 4), 255, dtype=np.uint8)
    image[..., :3] = rgb
    if alpha is not None:
        image[..., 3] = alpha
    return image


def crop_native(source, center):
    # The benchmark's JPEG probes retain the source image's 8 px block alignment.
    x = max(0, min(source.width - WIDTH, round((center[0] * source.width - WIDTH / 2) / 8) * 8))
    y = max(0, min(source.height - HEIGHT, round((center[1] * source.height - HEIGHT / 2) / 8) * 8))
    return np.asarray(source.crop((x, y, x + WIDTH, y + HEIGHT)).convert("RGB")), [x, y]


def lowpass(rgb, sigma):
    return ndimage.gaussian_filter(rgb, (sigma, sigma, 0), mode="reflect")


def artwork(rng, old=False):
    scale = 3
    art = Image.new("RGBA", (ART_WIDTH * scale, ART_HEIGHT * scale))
    draw = ImageDraw.Draw(art)
    ink = tuple(int(x) for x in rng.integers(40, 230, 3))
    serif = ImageFont.load_default(size=(17 if old else 14) * scale)
    code = f"{rng.integers(10, 100)}"
    if old:
        draw.rounded_rectangle((0, 0, art.width - 1, art.height - 1), radius=8 * scale,
                               fill=(*ink, 231), outline=(226, 210, 194, 255), width=2 * scale)
        draw.text((art.width // 2, art.height // 2), f"LOT {code}", font=serif,
                  anchor="mm", fill=(40, 31, 25, 255))
    else:
        draw.regular_polygon((24 * scale, 24 * scale, 23 * scale), int(rng.integers(3, 7)),
                             rotation=int(rng.integers(-30, 30)), fill=(*ink, 236))
        draw.text((69 * scale, 24 * scale), code, font=serif, anchor="mm", fill=(*ink, 255))
        draw.line((43 * scale, 45 * scale, art.width - 1, 45 * scale), fill=(*ink, 215), width=2 * scale)
    return np.asarray(art.resize((ART_WIDTH, ART_HEIGHT), Image.Resampling.LANCZOS))


def solve_projection(width, height, corners):
    rows, rhs = [], []
    for (u, v), (x, y) in zip(((0, 0), (width, 0), (width, height), (0, height)), corners):
        rows += [[u, v, 1, 0, 0, 0, -u * x, -v * x],
                 [0, 0, 0, u, v, 1, -u * y, -v * y]]
        rhs += [x, y]
    return np.append(np.linalg.solve(rows, rhs), 1).reshape(3, 3)


def projective_warp(asset, corners, *, baked=False):
    # Warp coverage and premultiplied samples separately to keep transparent RGB out of ink.
    homography = solve_projection(ART_WIDTH, ART_HEIGHT, corners)
    inv = np.linalg.inv(homography)
    denom = inv[2, 0] * (X + .5) + inv[2, 1] * (Y + .5) + inv[2, 2]
    u = (inv[0, 0] * (X + .5) + inv[0, 1] * (Y + .5) + inv[0, 2]) / denom - .5
    v = (inv[1, 0] * (X + .5) + inv[1, 1] * (Y + .5) + inv[1, 2]) / denom - .5
    alpha = asset[..., 3].astype(np.float32) / 255
    colours = asset[..., :3].astype(np.float32) / 255 if baked else LINEAR[asset[..., :3]]

    def sample(grid):
        return ndimage.map_coordinates(grid, (v, u), order=1, mode="grid-constant", cval=0)

    premultiplied = np.stack([sample(colours[..., c] * alpha) for c in range(3)], axis=-1)
    return premultiplied, sample(alpha), homography


def graphic_case(clean, family, rng):
    source = rgba(clean)
    substrate = LINEAR[clean]
    low = lowpass(substrate, 8)
    light = low @ LUMA
    ring_level = max(.04, float(np.median(light[PLANAR_RING])))
    shading = np.clip((light / ring_level) ** .65, .58, 1.24)
    ring_grain = substrate - lowpass(substrate, 1.1)
    # Use sensor/substrate residuals from a real exterior strip, with no RNG
    # noise added to the target graphic.
    strip = ring_grain[8:24]
    grain = strip[(Y + int(rng.integers(0, len(strip)))) % len(strip), X]
    flip = int(rng.choice((-1, 1)))
    dx, dy = rng.integers(-10, 11, 2)
    corners = np.array([[53, 75 + 17 * flip], [264, 72 - 13 * flip],
                        [246, 179 + 10 * flip], [72, 190 - 15 * flip]]) + [dx, dy]
    asset = artwork(rng)
    ink, a, transform = projective_warp(asset, corners)
    edge_y, edge_x = np.gradient(a)
    bevel = np.clip((-edge_x - edge_y) * .27, -.13, .13)
    truth_rgb = encode(substrate * (1 - a[..., None])
                       + ink * (shading + bevel)[..., None] + .55 * grain * a[..., None])
    inside = a > 0
    if family == "mark-replace":
        old = corners + np.array([[-5, -9], [-11, -4], [7, 7], [5, 6]])
        old_ink, old_alpha, old_transform = projective_warp(artwork(rng, old=True), old, baked=True)
        source[..., :3] = np.rint(clean * (1 - old_alpha[..., None]) + 255 * old_ink).astype(np.uint8)
        inside |= old_alpha > 0
    else:
        old_transform = None

    # The route receives a rectangular target slot with a protected neighbour
    # clipped out of its corner. The truth scorer uses separate support masks.
    fit_box = [28, 34, 286, 224]
    allowed = (X >= fit_box[0]) & (Y >= fit_box[1]) & (X < fit_box[2]) & (Y < fit_box[3])
    protected = allowed & (X < 37) & (Y < 63)
    allowed &= ~protected
    masks = {
        "authorized": allowed, "inside": inside, "protected": protected,
        "grain": a > .84, "subject": a,
    }
    metadata = {
        "corners": corners.tolist(), "homography": transform.tolist(),
        "oldHomography": None if old_transform is None else old_transform.tolist(),
        "assetFitBox": fit_box,
    }
    return source, rgba(truth_rgb), asset, masks, metadata, {}


def plane_mask(corners):
    mask = np.ones((HEIGHT, WIDTH), dtype=bool)
    for (x0, y0), (x1, y1) in zip(corners, np.roll(corners, -1, axis=0)):
        mask &= (x1 - x0) * (Y + .5 - y0) >= (y1 - y0) * (X + .5 - x0)
    return mask


def plane_artwork_corners(panel):
    # Size the artwork in the authored plane, keeping two pixels of clearance on
    # the shorter opposing edges. The oracle projects this using the planted quad.
    edges = np.linalg.norm(panel - np.roll(panel, -1, axis=0), axis=1)
    width, height = (edges[:2] + edges[2:]) / 2
    scale = min(width * (1 - 4 / min(edges[0], edges[2])) / ART_WIDTH,
                height * (1 - 4 / min(edges[1], edges[3])) / ART_HEIGHT)
    u, v = (1 - ART_WIDTH * scale / width) / 2, (1 - ART_HEIGHT * scale / height) / 2
    rect = np.array([(u, v, 1), (1 - u, v, 1), (1 - u, 1 - v, 1), (u, 1 - v, 1)])
    projected = rect @ solve_projection(1, 1, panel).T
    return projected[:, :2] / projected[:, 2:]


def quad_coverage_4x4(corners):
    # 4x4 supersampled anti-aliased boundary coverage, matching optical edge sampling.
    coverage = np.zeros((HEIGHT, WIDTH), dtype=np.float32)
    edges = list(zip(corners, np.roll(corners, -1, axis=0)))
    for sy in range(4):
        py = Y + (sy + 0.5) / 4.0
        for sx in range(4):
            px = X + (sx + 0.5) / 4.0
            inside = np.ones((HEIGHT, WIDTH), dtype=bool)
            for (x0, y0), (x1, y1) in edges:
                inside &= (x1 - x0) * (py - y0) >= (y1 - y0) * (px - x0)
            coverage += inside
    return coverage / 16.0


def render_visible_panel(clean, panel, rng):
    # Composite a realistic matte planar panel over the real photographed crop
    # using the crop's white-balance tint, smooth shading, clipped sensor grain,
    # and a soft ambient-occlusion contact shadow along the four physical edges.
    backdrop = LINEAR[clean]
    pm = plane_mask(panel)
    cov = quad_coverage_4x4(panel)
    dist = ndimage.distance_transform_edt(~pm)
    ao = (1.0 - 0.72 * np.exp(-((dist / 7.0) ** 2))).astype(np.float32)
    surround = backdrop * ao[..., None]

    mean_rgb = backdrop.mean(axis=(0, 1))
    mean_luma = max(0.05, float(mean_rgb @ LUMA))
    tint = 0.7 + 0.3 * np.clip(mean_rgb / mean_luma, 0.85, 1.15)
    tint = tint / max(0.05, float(tint @ LUMA))
    albedo = float(rng.uniform(0.60, 0.74))
    cx, cy = panel.mean(axis=0)
    gx, gy = rng.uniform(-0.14, 0.14, 2)
    ramp = np.clip(1.0 + gx * ((X - cx) / 140.0) + gy * ((Y - cy) / 110.0), 0.78, 1.22).astype(np.float32)
    low = lowpass(backdrop, 18) @ LUMA
    low_ref = max(0.04, float(np.median(low)))
    scene_shade = np.clip((low / low_ref) ** 0.2, 0.88, 1.12).astype(np.float32)
    raw_grain = backdrop - lowpass(backdrop, 1.1)
    # Retain real camera micro-grain while bounding high-contrast background grooves.
    grain = np.clip(raw_grain, -0.014, 0.014).astype(np.float32)
    panel_lin = np.clip(albedo * tint[None, None, :] * (ramp * scene_shade)[..., None] + grain, 0.02, 0.98)
    scene_lin = surround * (1.0 - cov[..., None]) + panel_lin * cov[..., None]
    return encode(scene_lin), pm


def flat_placement_corners(fit_box):
    x0, y0, x1, y1 = fit_box
    width, height = x1 - x0, y1 - y0
    scale = min(width / ART_WIDTH, height / ART_HEIGHT)
    w = int(ART_WIDTH * scale)
    h = int(ART_HEIGHT * scale)
    x = x0 + (width - w) // 2
    y = y0 + (height - h) // 2
    return np.array([[x, y], [x + w, y], [x + w, y + h], [x, y + h]], dtype=np.float64)


def default_route_case(clean, family, variant, photo_index, rng):
    asset = artwork(rng).copy()
    asset[:2] = asset[-2:] = 0
    asset[:, :2] = asset[:, -2:] = 0
    if family == "flat-control":
        split_rank = (photo_index % 3) + (3 if photo_index >= 6 else 0)
        framed = (split_rank % 2 == 0)
        if framed:
            fit_box = [20, 20, 300, 236]
            panel = np.array([[56, 52], [264, 52], [264, 204], [56, 204]], dtype=np.float64)
            clean_scene, _ = render_visible_panel(clean, panel, rng)
        else:
            fit_box = [68, 60, 252, 196]
            panel = None
            clean_scene = clean
        allowed = (X >= fit_box[0]) & (Y >= fit_box[1]) & (X < fit_box[2]) & (Y < fit_box[3])
        protected = ndimage.binary_dilation(allowed, iterations=2) & ~allowed
        corners = flat_placement_corners(fit_box)
        ink, coverage, homography = projective_warp(asset, corners)
        inside = coverage > 0
        substrate = LINEAR[clean_scene]
        marked = substrate * (1 - coverage[..., None]) + ink
        truth = rgba(np.where(inside[..., None], encode(marked), clean_scene))
        source = rgba(clean_scene)
        masks = {
            "authorized": allowed, "protected": protected, "inside": inside,
            "grain": coverage > .84, "subject": coverage,
        }
        return source, truth, asset, masks, {
            "controlKind": "framed-flat" if framed else "plain-flat",
            "assetFitBox": fit_box,
            "panelCorners": None if panel is None else panel.tolist(),
            "corners": corners.tolist(),
            "homography": homography.tolist(),
        }, {}

    # Four distinct camera tilt geometries sitting cleanly inside an axis-aligned user box.
    panels = (
        ((56, 66), (260, 48), (242, 188), (68, 200)),
        ((62, 48), (258, 74), (244, 198), (74, 176)),
        ((58, 68), (244, 54), (262, 186), (72, 198)),
        ((64, 50), (250, 62), (264, 182), (54, 196)),
    )
    panel = np.array(panels[variant], dtype=np.float64) + rng.uniform(-4, 4, 2)
    clean_scene, panel_region = render_visible_panel(clean, panel, rng)
    fit_box = [20, 20, 300, 236]
    box_mask = (X >= fit_box[0]) & (Y >= fit_box[1]) & (X < fit_box[2]) & (Y < fit_box[3])
    notch = box_mask & (X < 34) & (Y < 48)
    allowed = box_mask & ~notch
    protected = notch | (ndimage.binary_dilation(allowed, iterations=2) & ~allowed)
    corners = plane_artwork_corners(panel)
    ink, coverage, homography = projective_warp(asset, corners)
    inside = coverage > 0
    substrate = LINEAR[clean_scene]
    observed = substrate @ LUMA
    density = ndimage.gaussian_filter(panel_region.astype(np.float32), 5)
    light = ndimage.gaussian_filter(observed * panel_region, 5) / np.maximum(density, 1e-6)
    shade = light / max(.01, float(observed[panel_region].mean()))
    grain = (observed - ndimage.gaussian_filter(observed, 1.0)) * .55
    marked = substrate * (1 - coverage[..., None]) + ink * shade[..., None] + (coverage * grain)[..., None]
    truth = rgba(np.where(inside[..., None], encode(marked), clean_scene))
    source = rgba(clean_scene)
    old_support = None
    if family == "mark-replace":
        old_center = panel.mean(axis=0) + [-28, 6]
        old_corners = old_center + (corners - corners.mean(axis=0)) * .44
        old_ink, old_alpha, _ = projective_warp(artwork(rng, old=True), old_corners, baked=True)
        old_support = old_alpha > 0
        source[..., :3] = np.rint(clean_scene * (1 - old_alpha[..., None]) + 255 * old_ink).astype(np.uint8)
        inside |= old_support
    masks = {
        "authorized": allowed, "protected": protected, "inside": inside,
        "grain": coverage > .84, "subject": coverage,
    }
    if old_support is not None:
        masks["oldMark"] = old_support
    return source, truth, asset, masks, {
        "assetFitBox": fit_box,
        "panelCorners": panel.tolist(),
        "corners": corners.tolist(),
        "homography": homography.tolist(),
    }, {}


def perspective_case(clean, edit, variant, rng):
    # Plant different camera angles over the registered, unresized photographic
    # substrate. Mask rasterization and RGB truth know the authored corners.
    panels = (
        ((55, 73), (262, 53), (241, 179), (70, 190)),
        ((63, 54), (259, 84), (245, 190), (76, 169)),
        ((57, 76), (245, 63), (263, 180), (75, 190)),
        ((66, 55), (250, 68), (264, 174), (52, 188)),
    )
    panel = np.array(panels[variant], dtype=np.float64) + rng.uniform(-6, 6, 2)
    allowed = plane_mask(panel)
    protected = ndimage.binary_dilation(allowed, iterations=2) & ~allowed
    corners = plane_artwork_corners(panel)
    asset = artwork(rng).copy()
    # Leave transparent margins so geometric and sampling coverage can be
    # judged separately from the boundary of the admitted plane.
    asset[:2] = asset[-2:] = 0
    asset[:, :2] = asset[:, -2:] = 0
    ink, coverage, homography = projective_warp(asset, corners)
    inside = coverage > 0
    substrate = LINEAR[clean]
    observed = substrate @ LUMA
    density = ndimage.gaussian_filter(allowed.astype(np.float32), 5)
    light = ndimage.gaussian_filter(observed * allowed, 5) / np.maximum(density, 1e-6)
    shade = light / max(.01, float(observed[allowed].mean()))
    grain = (observed - ndimage.gaussian_filter(observed, 1.0)) * .55
    marked = substrate * (1 - coverage[..., None]) + ink * shade[..., None] + (coverage * grain)[..., None]
    truth = rgba(np.where(inside[..., None], encode(marked), clean))
    source = rgba(clean)
    old_support = None
    if edit == "mark-replace":
        old_center = panel.mean(axis=0) + [-31, 7]
        old_corners = old_center + (corners - corners.mean(axis=0)) * .46
        old_ink, old_alpha, _ = projective_warp(artwork(rng, old=True), old_corners, baked=True)
        old_support = old_alpha > 0
        source[..., :3] = np.rint(clean * (1 - old_alpha[..., None]) + 255 * old_ink).astype(np.uint8)
        inside |= old_support
    masks = {"authorized": allowed, "protected": protected, "inside": inside,
             "grain": coverage > .84, "subject": coverage}
    if old_support is not None:
        masks["oldMark"] = old_support
    return source, truth, asset, masks, {
        "edit": edit, "panelCorners": panel.tolist(), "corners": corners.tolist(),
        "homography": homography.tolist(),
    }, {}


def illuminant(kelvin):
    # Planckian RGB band samples, green-normalized to isolate colour from EV.
    wave = np.array([610, 545, 465]) * 1e-9
    glow = 1 / (wave**5 * np.expm1(.01438776877 / (wave * kelvin)))
    return (glow / glow[1]).astype(np.float32)


def shift_layer(foreground, ev, cct, variant, rng):
    white_balance = illuminant(5500 + cct) / illuminant(5500)
    low = lowpass(foreground, 1.2)
    if variant % 2:
        band = (foreground - low) * .25
    else:
        band = foreground - low + rng.normal(0, .004, foreground.shape).astype(np.float32)
    return np.clip((low + band) * (2 ** ev) * white_balance, 0, 1)


def observed_matte(scene, contrast):
    # Infer a locally smooth floor plate from the bottom of a registered scene
    # crop. The original, including its real penumbra, stays the RGB truth.
    floor_strip = scene[-16:, :, :]
    floor_colour = np.percentile(floor_strip.reshape(-1, 3), 80, axis=0)
    plate = np.broadcast_to(floor_colour / 255, scene.shape)
    plate = LINEAR[np.rint(255 * plate).astype(np.uint8)]
    distance = np.max(np.abs(scene.astype(np.float32) - floor_colour), axis=-1)
    subject = ndimage.binary_fill_holes(ndimage.binary_closing(distance > contrast, iterations=2)
                                       | (distance > contrast))
    labels, count = ndimage.label(subject)
    if not count:
        raise ValueError("Registered contact crop has no foreground.")
    sizes = np.bincount(labels.ravel())[1:]
    hard = labels == (int(np.argmax(sizes)) + 1)
    if not hard.any() or hard.all() or not hard[:-15].any() or hard[-12:].any():
        raise ValueError("Registered contact crop needs a product edge and clear floor.")
    inward = ndimage.distance_transform_edt(hard)
    outward = ndimage.distance_transform_edt(~hard)
    signed = inward - outward
    nominal = np.clip((signed + 2) / 4, 0, 1)
    # The lowest observed subject contour seeds a nearby floor witness. Keeping
    # the whole exterior photo would otherwise retain the cast shadow in input.
    bottom = np.max(np.where(hard, Y, -1), axis=0)
    known = np.flatnonzero(bottom >= 0)
    base = np.interp(np.arange(WIDTH), known, bottom[known])
    floor = (Y > base[None, :] - 3) & (Y < base[None, :] + 88) & (Y < HEIGHT - 8) & (outward > 0)
    shadowed = LINEAR[scene].copy()
    _, exterior = ndimage.distance_transform_edt(hard, return_indices=True)
    shadowed[hard] = shadowed[exterior[0, hard], exterior[1, hard]]
    observed = LINEAR[scene]
    delta = observed - shadowed
    # Minimal in-gamut alpha is the bound needed to unmix linear straight RGB.
    required = np.max(np.where(delta < 0, -delta / np.maximum(shadowed, 1e-6),
                               delta / np.maximum(1 - shadowed, 1e-6)), axis=-1)
    alpha = np.clip(np.maximum(nominal, required), 0, 1)
    foreground = shadowed + delta / np.maximum(alpha[..., None], 1e-6)
    return foreground, alpha, signed, floor, plate, shadowed


def cutout_case(clean, contrast, variant, rng):
    foreground, alpha, signed, floor, plate, shadowed = observed_matte(clean, contrast)
    present = alpha > 0
    # Keep the original photograph outside the authorized floor and subject.
    # Shadow is the measured RGB residual against the inferred clean plate.
    shadow = floor & (alpha < 1) & (((plate - LINEAR[clean]) @ LUMA) > .009)
    backdrop = np.where(shadow[..., None] | (floor & present)[..., None], plate, shadowed)
    ev = (-1 if variant % 2 else 1) * (.24 + .12 * variant)
    cct = (-1 if variant % 2 else 1) * (450 + 170 * variant)
    fringe = (np.abs(signed) <= (1 + variant % 3))
    dirty_fg = shift_layer(foreground, ev, cct, variant, rng)
    dirty_fg = np.where(fringe[..., None], dirty_fg * .66 + plate * .34, dirty_fg)
    composed = dirty_fg * alpha[..., None] + backdrop * (1 - alpha[..., None])
    source = rgba(np.where((present | floor)[..., None], encode(composed), clean))
    core = signed >= 5
    reconstructed = foreground * alpha[..., None] + shadowed * (1 - alpha[..., None])
    decomposition_error = int(np.max(np.abs(encode(reconstructed).astype(np.int16) - clean)))
    masks = {
        "authorized": present | floor, "inside": present | shadow,
        "subject": alpha, "floor": floor, "halo": fringe, "shadow": shadow, "grain": core,
    }
    # Use the clean shadow-free plate for the studio shadow-only diagnostic.
    shadow_input = rgba(np.where((shadow & ~present)[..., None], encode(plate), clean))
    alpha8 = np.rint(255 * alpha).astype(np.uint8)
    plates = {"foreground": rgba(encode(dirty_fg), alpha8),
              "plate": rgba(np.where(floor[..., None], encode(plate), clean)),
              "cleanForeground": rgba(encode(foreground), alpha8),
              "shadowedPlate": rgba(encode(shadowed)),
              "studio": shadow_input}
    return source, rgba(clean), None, masks, {
        "exposureEv": ev, "cctOffsetK": cct, "decompositionMaxRgbError": decomposition_error,
    }, plates


def harmonize_case(clean, variant, rng):
    # A cut layer from the same registered native photograph gives exact target
    # RGB under the whole paste, including fine structures crossing its boundary.
    centre_x = rng.integers(137, 183)
    centre_y = rng.integers(108, 147)
    rx, ry = rng.integers(71, 99), rng.integers(44, 70)
    radius = ((np.abs((X - centre_x) / rx) ** 4 + np.abs((Y - centre_y) / ry) ** 4) ** .25)
    distance = (1 - radius) * min(rx, ry)
    alpha = np.clip((distance + 1.5) / 3, 0, 1)
    signs = ((1, -1), (-1, 1), (1, 1), (-1, -1))
    ev, cct = signs[variant][0] * 1.2, signs[variant][1] * 1800
    photo = LINEAR[clean]
    shifted = shift_layer(photo, ev, cct, variant, rng)
    source = rgba(encode(shifted * alpha[..., None] + photo * (1 - alpha[..., None])))
    masks = {
        "authorized": alpha > 0, "inside": alpha > 0, "subject": alpha,
        "halo": np.abs(distance) < 3, "grain": distance > 5,
        "protected": (distance <= -1.5) & (distance > -5),
    }
    return source, rgba(clean), None, masks, {"exposureEv": ev, "cctOffsetK": cct}, {
        "foreground": rgba(encode(shifted), np.rint(alpha * 255).astype(np.uint8)),
        "plate": rgba(clean),
    }


MASK_NAMES = ("authorized", "inside", "protected", "subject", "floor", "halo", "shadow", "grain", "oldMark")


@dataclass
class Case:
    metadata: dict
    source: np.ndarray
    truth: np.ndarray
    asset: np.ndarray | None
    masks: dict
    plates: dict

    def packet(self):
        fields = {"source": self.source, "truth": self.truth}
        if self.asset is not None:
            fields["asset"] = self.asset
        fields.update(self.plates)
        for key in MASK_NAMES:
            if key in self.masks:
                fields[key] = np.rint(255 * self.masks[key]).astype(np.uint8)
        header = {}
        offset = 0
        for key, value in fields.items():
            header[key] = [offset, value.nbytes]
            offset += value.nbytes
        return header, b"".join(value.tobytes() for value in fields.values())


def cases(root, paths, photos=PHOTOS, *, perspective=False, default_route=False):
    if perspective and default_route:
        raise ValueError("Choose at most one of perspective or default_route.")
    root = paths.resolve(root)
    seen = set()
    for photo_index, photo in enumerate(photos):
        relative = Path(photo.relative)
        if relative.parent not in DEVELOPMENT_COLLECTIONS or FORBIDDEN.search(relative.name):
            raise ValueError("Source photo is outside the named development collections.")
        file = paths.resolve(root / relative)
        if file != root / relative:
            raise ValueError("Source photo escaped its registered development path.")
        original = file.read_bytes()
        digest = sha256(original).hexdigest()
        if digest in seen:
            raise ValueError("Source photo bytes must be unique.")
        seen.add(digest)
        with Image.open(BytesIO(original)) as image:
            source = ImageOps.exif_transpose(image)
            native_pixels = source.width * source.height
            if (photo.regime == "vendor" and native_pixels != 1_000_000
                    or photo.regime == "native" and not 12_000_000 <= native_pixels <= 16_000_000):
                raise ValueError(f"Wrong source photo size for {photo.relative}.")
            native_size = list(source.size)
            panel, panel_position = crop_native(source, photo.panel)
            if not perspective and not default_route:
                contact, contact_position = crop_native(source, photo.contact)
        if default_route:
            for family_index, family in enumerate(DEFAULT_ROUTE_FAMILIES):
                variant_count = 1 if family == "flat-control" else photo.variants
                for variant in range(variant_count):
                    seed = 26120300 + photo_index * 1_000 + family_index * 10 + variant
                    source_rgba, truth, asset, masks, parameters, plates = default_route_case(
                        panel, family, variant, photo_index, np.random.default_rng(seed))
                    yield Case({
                        "id": f"{photo_index:02d}-default-{family}-{variant}",
                        "family": family, "seed": seed, "split": photo.split, "regime": photo.regime,
                        "photo": photo.relative, "sourceSha256": digest, "sourceSize": native_size,
                        "nativeCropOrigin": panel_position, "parameters": parameters,
                    }, source_rgba, truth, asset, masks, plates)
            continue
        if perspective:
            for edit_index, edit in enumerate(FAMILIES[:2]):
                for variant in range(photo.variants):
                    seed = 26120200 + photo_index * 1_000 + edit_index * 10 + variant
                    source_rgba, truth, asset, masks, parameters, plates = perspective_case(
                        panel, edit, variant, np.random.default_rng(seed))
                    yield Case({
                        "id": f"{photo_index:02d}-{PERSPECTIVE}-{edit}-{variant}",
                        "family": PERSPECTIVE, "seed": seed, "split": photo.split, "regime": photo.regime,
                        "photo": photo.relative, "sourceSha256": digest, "sourceSize": native_size,
                        "nativeCropOrigin": panel_position, "parameters": parameters,
                    }, source_rgba, truth, asset, masks, plates)
            continue
        for family_index, family in enumerate(FAMILIES):
            for variant in range(photo.variants):
                seed = 26120100 + photo_index * 1_000 + family_index * 10 + variant
                rng = np.random.default_rng(seed)
                position = contact_position if family == "cutout-composite-blend" else panel_position
                if family == "cutout-composite-blend":
                    result = cutout_case(contact, photo.product_contrast, variant, rng)
                elif family == "layer-paste-harmonize":
                    result = harmonize_case(panel, variant, rng)
                else:
                    result = graphic_case(panel, family, rng)
                source_rgba, truth, asset, masks, parameters, plates = result
                yield Case({
                    "id": f"{photo_index:02d}-{family}-{variant}", "family": family, "seed": seed,
                    "split": photo.split, "regime": photo.regime, "photo": photo.relative,
                    "sourceSha256": digest, "sourceSize": native_size, "nativeCropOrigin": position,
                    "parameters": parameters,
                }, source_rgba, truth, asset, masks, plates)


# ---------------------------------------------------------------------------
# Opt-in gap families (--gaps). Separate bank id and manifest; the default bank,
# its seeds and its packets are untouched. Pre-registered in docs/engine-loop/blend-truth.md.
# ---------------------------------------------------------------------------
GAP_FAMILIES = ("layer-paste-crossscene", "studio-softedge", "studio-softbase")
GAPS_BANK = "bank-gaps-v1"
GAPS_SCHEMA = 3
# Donor photo for each plate photo (index into PHOTOS): same split and regime, never the same scene.
GAP_DONORS = {0: 1, 1: 2, 2: 0, 3: 4, 4: 5, 5: 3, 6: 7, 7: 6, 8: 6, 9: 10, 10: 11, 11: 9}
RELIGHT_RING = 24
DONOR_PEAK = .30
RELIGHT_GAIN_LIMITS = (1 / 16, 16.0)
SOFT_EDGE_WIDTHS = (3.0, 4.0)
SOFT_BASE_SIGMAS = (3.0, 4.5, 6.0, 8.0)
DEFOCUS_RAMP = (40, 24)  # fully sharp above contact row - 40, fully defocused from contact row - 16


def relight_gain(layer, alpha, plate):
    """Pre-registered rule: per-channel linear gain that gives the paste's mean (alpha >= .5) the
    mean of the plate ring (alpha == 0, within RELIGHT_RING px of the paste). Invariant to any
    per-channel gain planted on the paste, so an unclipped planted shift is recovered exactly."""
    core = alpha >= .5
    ring = (alpha == 0) & (ndimage.distance_transform_edt(alpha == 0) <= RELIGHT_RING)
    if not core.any() or not ring.any():
        raise ValueError("Relight rule needs a pasted core and a plate ring.")
    gain = plate[ring].mean(axis=0) / np.maximum(layer[core].mean(axis=0), 1e-6)
    return np.clip(gain, *RELIGHT_GAIN_LIMITS).astype(np.float32)


def crossscene_case(plate_clean, layer_clean, variant, rng):
    centre_x = rng.integers(137, 183)
    centre_y = rng.integers(108, 147)
    rx, ry = rng.integers(71, 99), rng.integers(44, 70)
    radius = ((np.abs((X - centre_x) / rx) ** 4 + np.abs((Y - centre_y) / ry) ** 4) ** .25)
    distance = (1 - radius) * min(rx, ry)
    alpha = np.rint(255 * np.clip((distance + 1.5) / 3, 0, 1)).astype(np.uint8) / np.float32(255)
    plate = LINEAR[plate_clean]
    layer = LINEAR[layer_clean]
    # Headroom (truth-neutral: the relight rule is gain-invariant): scale the donor so its 99.5th
    # percentile peak is at most DONOR_PEAK, keeping a +1.2 EV, +1800 K plant below clipping.
    peak = float(np.percentile(layer[alpha > 0].max(axis=-1), 99.5))
    donor_scale = min(1.0, DONOR_PEAK / max(peak, 1e-6))
    layer = layer * np.float32(donor_scale)
    signs = ((1, -1), (-1, 1), (1, 1), (-1, -1))
    ev, cct = signs[variant][0] * 1.2, signs[variant][1] * 1800
    shifted = shift_layer(layer, ev, cct, variant, rng)
    gain = relight_gain(layer, alpha, plate)
    relit = np.clip(layer * gain, 0, 1)
    source = rgba(encode(shifted * alpha[..., None] + plate * (1 - alpha[..., None])))
    truth = rgba(encode(relit * alpha[..., None] + plate * (1 - alpha[..., None])))
    masks = {
        "authorized": alpha > 0, "inside": alpha > 0, "subject": alpha,
        "halo": np.abs(distance) < 3, "grain": distance > 5,
        "protected": (distance <= -1.5) & (distance > -5),
    }
    pasted = alpha > 0
    clipped = float(np.mean(np.max(layer[pasted] * (2 ** ev) * (illuminant(5500 + cct) / illuminant(5500)), axis=-1) > 1))
    return source, truth, None, masks, {
        "exposureEv": ev, "cctOffsetK": cct, "relightGain": [round(float(g), 6) for g in gain],
        "shiftClipFraction": round(clipped, 6), "donorScale": round(donor_scale, 6),
    }, {"foreground": rgba(encode(shifted), np.rint(alpha * 255).astype(np.uint8)),
        "plate": rgba(plate_clean)}


def floor_strip(contact):
    """Floor colour and real sensor grain taken from the bottom strip of a registered contact crop."""
    strip = contact[-16:].reshape(-1, 3)
    colour = LINEAR[np.rint(np.percentile(strip, 80, axis=0)).astype(np.uint8)]
    linear = LINEAR[contact[-16:]]
    residual = np.clip(linear - lowpass(linear, 1.1), -.014, .014).astype(np.float32)
    grain = residual[(Y % 16), X]
    return np.clip(colour[None, None, :] + grain, 0, 1).astype(np.float32)


def rounded_box_sdf(cx, cy, half_w, half_h, radius):
    qx = np.abs(X + .5 - cx) - (half_w - radius)
    qy = np.abs(Y + .5 - cy) - (half_h - radius)
    outside = np.hypot(np.maximum(qx, 0), np.maximum(qy, 0))
    return (outside + np.minimum(np.maximum(qx, qy), 0) - radius).astype(np.float32)


def studio_product(rng, dark):
    """Synthetic product on the floor: signed distance to the hard silhouette, its colour and base row."""
    width = int(rng.integers(110, 171))
    height = int(rng.integers(80, 111))
    base = int(rng.integers(150, 173))
    cx = float(rng.integers(140, 181))
    sdf = rounded_box_sdf(cx, base - height / 2, width / 2, height / 2, 12.0)
    level = .035 if dark else .72
    ramp = np.clip((Y - (base - height)) / height, 0, 1)
    colour = np.clip(level * (1 + (.35 if dark else -.07) * ramp), .01, .98)[..., None] * np.array([1, .96, .9], dtype=np.float32)
    return sdf, colour.astype(np.float32), base


def floor_rows(base, lead=0):
    """Rows that may carry a shadow: from 12 px above the contact row (plus any defocus lead) to 88 px below."""
    return (Y > base - 12 - lead) & (Y < min(base + 88, HEIGHT - 8))


def contact_shade(sdf, base, amplitude, sigma):
    # Shadow strength fades in over the 8 rows above the contact row and exists only in floor_rows.
    outward = np.maximum(sdf, 0)
    weight = np.clip((Y - (base - 12)) / 8, 0, 1) * floor_rows(base)
    return (1 - amplitude * weight * np.exp(-(outward / sigma) ** 2)).astype(np.float32)


def studio_masks(alpha, input_lin, truth_lin, base, lead=0):
    floor = (alpha < 1) & floor_rows(base, lead)
    drop = ((input_lin - truth_lin) @ LUMA) > .009
    shadow = floor & drop
    hard = ndimage.distance_transform_edt(alpha >= .999) >= 5
    return {
        "authorized": (alpha > 0) | floor, "inside": shadow,
        "subject": alpha, "floor": floor, "halo": (alpha > 0) & (alpha < 1),
        "shadow": shadow, "grain": hard,
    }


def softedge_case(contact, variant, rng):
    dark = bool(variant % 2)
    width = SOFT_EDGE_WIDTHS[(variant // 2) % 2]
    sdf, colour, base = studio_product(rng, dark)
    amplitude, sigma = float(rng.choice((.30, .42))), float(rng.choice((10., 16.)))
    alpha = np.rint(255 * np.clip(.5 - sdf / width, 0, 1)).astype(np.uint8) / np.float32(255)
    plate = floor_strip(contact)
    shaded = plate * contact_shade(sdf, base, amplitude, sigma)[..., None]
    clean_lin = colour * alpha[..., None] + plate * (1 - alpha[..., None])
    truth_lin = colour * alpha[..., None] + shaded * (1 - alpha[..., None])
    masks = studio_masks(alpha, clean_lin, truth_lin, base)
    studio = rgba(encode(clean_lin))
    plates = {"studio": studio}
    return studio, rgba(encode(truth_lin)), None, masks, {
        "product": "dark" if dark else "light", "matteWidthPx": width, "contactRow": base,
        "shadowAmplitude": amplitude, "shadowSigmaPx": sigma,
    }, plates


def softbase_case(contact, variant, rng):
    dark = bool(variant % 2)
    sigma_y = SOFT_BASE_SIGMAS[variant % len(SOFT_BASE_SIGMAS)]
    sdf, colour, base = studio_product(rng, dark)
    amplitude, sigma = float(rng.choice((.30, .42))), float(rng.choice((10., 16.)))
    hard = np.clip(.5 - sdf, 0, 1).astype(np.float32)
    plate = floor_strip(contact)
    shaded = plate * contact_shade(sdf, base, amplitude, sigma)[..., None]
    sharp_clean = colour * hard[..., None] + plate * (1 - hard[..., None])
    sharp_truth = colour * hard[..., None] + shaded * (1 - hard[..., None])
    ramp = np.clip((Y - (base - DEFOCUS_RAMP[0])) / DEFOCUS_RAMP[1], 0, 1).astype(np.float32)

    def defocus(image):
        blurred = ndimage.gaussian_filter1d(image, sigma_y, axis=0, mode="nearest")
        weight = ramp if image.ndim == 2 else ramp[..., None]
        return image * (1 - weight) + blurred * weight

    alpha = np.rint(255 * np.clip(defocus(hard), 0, 1)).astype(np.uint8) / np.float32(255)
    clean_lin = defocus(sharp_clean)
    truth_lin = defocus(sharp_truth)
    masks = studio_masks(alpha, clean_lin, truth_lin, base, int(np.ceil(4 * sigma_y)))
    studio = rgba(encode(clean_lin))
    return studio, rgba(encode(truth_lin)), None, masks, {
        "product": "dark" if dark else "light", "contactRow": base, "blurSigmaY": sigma_y,
        "defocusRamp": list(DEFOCUS_RAMP), "shadowAmplitude": amplitude, "shadowSigmaPx": sigma,
    }, {"studio": studio}


def gap_cases(root, paths, photos=PHOTOS, donors=GAP_DONORS):
    root = paths.resolve(root)
    loaded = []
    seen = set()
    for photo in photos:
        relative = Path(photo.relative)
        if relative.parent not in DEVELOPMENT_COLLECTIONS or FORBIDDEN.search(relative.name):
            raise ValueError("Source photo is outside the named development collections.")
        file = paths.resolve(root / relative)
        if file != root / relative:
            raise ValueError("Source photo escaped its registered development path.")
        original = file.read_bytes()
        digest = sha256(original).hexdigest()
        if digest in seen:
            raise ValueError("Source photo bytes must be unique.")
        seen.add(digest)
        with Image.open(BytesIO(original)) as image:
            source = ImageOps.exif_transpose(image)
            native_pixels = source.width * source.height
            if (photo.regime == "vendor" and native_pixels != 1_000_000
                    or photo.regime == "native" and not 12_000_000 <= native_pixels <= 16_000_000):
                raise ValueError(f"Wrong source photo size for {photo.relative}.")
            panel, panel_position = crop_native(source, photo.panel)
            contact, contact_position = crop_native(source, photo.contact)
            loaded.append((digest, list(source.size), panel, panel_position, contact, contact_position))
    for photo_index, photo in enumerate(photos):
        digest, size, panel, panel_position, contact, contact_position = loaded[photo_index]
        donor_index = donors[photo_index]
        donor = photos[donor_index]
        if donor.split != photo.split or donor.regime != photo.regime or donor_index == photo_index:
            raise ValueError("A donor must be another photo in the same split and size regime.")
        for family_index, family in enumerate(GAP_FAMILIES):
            for variant in range(photo.variants):
                seed = 26120400 + photo_index * 1_000 + family_index * 10 + variant
                rng = np.random.default_rng(seed)
                extra = {}
                if family == "layer-paste-crossscene":
                    result = crossscene_case(panel, loaded[donor_index][2], variant, rng)
                    position = panel_position
                    extra = {"donorPhoto": donor.relative, "donorSha256": loaded[donor_index][0],
                             "donorCropOrigin": loaded[donor_index][3]}
                elif family == "studio-softedge":
                    result = softedge_case(contact, variant, rng)
                    position = contact_position
                else:
                    result = softbase_case(contact, variant, rng)
                    position = contact_position
                source_rgba, truth, asset, masks, parameters, plates = result
                yield Case({
                    "id": f"{photo_index:02d}-{family}-{variant}", "family": family, "seed": seed,
                    "split": photo.split, "regime": photo.regime, "photo": photo.relative,
                    "sourceSha256": digest, "sourceSize": size, "nativeCropOrigin": position,
                    "parameters": {**parameters, **extra},
                }, source_rgba, truth, asset, masks, plates)


def score(case, candidate):
    if candidate.shape != case.truth.shape or candidate.dtype != np.uint8:
        raise ValueError("Candidate must use the truth bank RGBA8 grid.")
    inside = case.masks["inside"]
    outside = ~case.masks["authorized"]
    error = np.abs(candidate.astype(np.int16) - case.truth)
    source_delta = np.abs(candidate.astype(np.int16) - case.source)
    return {
        "insideRgbMae": float(error[inside, :3].mean()),
        "outsideAuthorizedMaxDelta": int(source_delta[outside].max()),
        "alphaMaxDelta": int(source_delta[..., 3].max()),
    }


def build(root, destination, *, perspective=False, default_route=False, gaps=False):
    if sum((perspective, default_route, gaps)) > 1:
        raise ValueError("Choose at most one of perspective, default_route or gaps.")
    started = perf_counter()
    paths = DevelopmentPaths()
    root = paths.resolve(root)
    destination = paths.resolve(destination)
    if destination == root or destination.is_relative_to(root):
        raise ValueError("The truth bank output must be outside the photo fixtures.")
    # Each build owns a fresh directory so packets cannot overwrite an earlier receipt.
    destination.mkdir(parents=True)
    rows = []
    source = gap_cases(root, paths) if gaps else cases(root, paths, perspective=perspective, default_route=default_route)
    for case in source:
        layout, packet = case.packet()
        name = case.metadata["id"] + ".bin"
        paths.resolve(destination / name).write_bytes(packet)
        rows.append({**case.metadata, "file": name, "layout": layout,
                     "sha256": sha256(packet).hexdigest(), "selfScore": score(case, case.truth)})
    if default_route:
        manifest = {"schema": DEFAULT_ROUTE_SCHEMA, "bank": DEFAULT_ROUTE_BANK, "width": WIDTH, "height": HEIGHT,
                    "assetWidth": ART_WIDTH, "assetHeight": ART_HEIGHT, "cases": rows}
    elif gaps:
        manifest = {"schema": GAPS_SCHEMA, "bank": GAPS_BANK, "width": WIDTH, "height": HEIGHT,
                    "assetWidth": ART_WIDTH, "assetHeight": ART_HEIGHT, "cases": rows}
    else:
        manifest = {"schema": SCHEMA, "width": WIDTH, "height": HEIGHT,
                    "assetWidth": ART_WIDTH, "assetHeight": ART_HEIGHT, "cases": rows}
    paths.resolve(destination / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n")
    print(f"generated={len(rows)} seconds={perf_counter() - started:.3f} "
          f"pathReached={paths.reached} pathAdmitted={paths.admitted} pathRejected={paths.rejected}")
    return manifest


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--photos", type=Path, default=PHOTO_ROOT)
    parser.add_argument("--out", required=True, type=Path)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--perspective", action="store_true", help="Generate the perspective insertion extension.")
    mode.add_argument("--default-route", action="store_true",
                      help="Generate the v2 default-route bank (visible tilted panels, mark-replace with oldMark, flat controls).")
    mode.add_argument("--gaps", action="store_true",
                      help="Generate the opt-in gap families (cross-scene paste, soft-edge and soft-base studio shadow).")
    args = parser.parse_args()
    build(args.photos, args.out, perspective=args.perspective, default_route=args.default_route, gaps=args.gaps)


if __name__ == "__main__":
    main()
