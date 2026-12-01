"""Build review-only catalogue drafts from independently registered sibling tiles."""
import argparse
from collections import Counter
from dataclasses import dataclass
from functools import lru_cache
import json
from pathlib import Path
import re
from time import monotonic
from urllib.parse import urlsplit

import numpy as np
from PIL import Image, ImageCms
from scipy.ndimage import distance_transform_edt, gaussian_filter

from cohortMaskBatch import load
from cohortText import child, digest, safe, write_json
from siblingFill import (artwork_planes, convert_donor_profile, neutral_background,
                         read_photo, repeated_red_mark, save_draft)
from siblingPatchRegistration import (REFINE_LIMIT, SEARCH_EDGE, Donor, cell_size, measure_noise, native_affine,
                                      product_box, rank_ring, refine_affine, search_grid, select_indices)
from siblingPatchStructure import continues_structure, structure_probes
from siblingRegistration import coordinates, luma, project, sample, tone_fit


@dataclass
class Tile:
    left: int
    top: int
    right: int
    bottom: int

    def contains(self, x, y):
        return (x >= self.left) & (x < self.right) & (y >= self.top) & (y < self.bottom)


@dataclass
class Patch:
    tile: Tile
    donor: Donor
    matrix: np.ndarray
    y: np.ndarray
    x: np.ndarray
    rgb: np.ndarray
    ring_error: float


def model_family(item):
    # The series and column layout precede the finish and door options in a catalogue model number.
    name = urlsplit(item['url']).path.rsplit('/', 1)[-1]
    model = re.match(r'^(\d{2})\d{2}([a-z])(?=[_-])', name, re.I)
    handles = frozenset('listing:' + handle for handle in item['productHandles'])
    return handles | ({'series:' + ''.join(model.groups()).upper()} if model else set())


def catalogue_families(listings, rows):
    expected = {row['path']: row['sha'] for row in rows}
    families = {}
    for line in safe(listings).read_text().splitlines():
        item = json.loads(line)
        name = item['filename']
        if name in expected:
            if name in families or expected[name] != item['sha256']:
                raise ValueError('Listing manifest disagrees with the mask plan')
            families[name] = model_family(item)
    if set(expected) != families.keys():
        raise ValueError('Listing manifest does not cover the mask plan')
    return families


def tile_ring(tile, spacing, available, gray):
    h, w = gray.shape
    padding = max(6, spacing // 4)
    top, bottom = max(0, tile.top - padding), min(h, tile.bottom + padding)
    left, right = max(0, tile.left - padding), min(w, tile.right + padding)
    y, x = np.nonzero(available[top:bottom, left:right])
    y, x = y + top, x + left
    block = max(4, spacing // 9)
    check = (x // block + y // block) % 3 == 0
    if check.sum() < 36 or (~check).sum() < 60:
        return None
    if min(np.ptp(x), np.ptp(y)) < spacing / 2:
        return None
    return y, x, select_indices(np.flatnonzero(~check), 256), select_indices(np.flatnonzero(check), 192)


def patch_pixels(tile, overlap, mask):
    h, w = mask.shape
    top, bottom = max(0, tile.top - overlap), min(h, tile.bottom + overlap)
    left, right = max(0, tile.left - overlap), min(w, tile.right + overlap)
    y, x = np.nonzero(mask[top:bottom, left:right])
    return y + top, x + left


def corrected_rgb(donor_rgb, donor_ring, target_ring, fit):
    matched_white = neutral_background(target_ring[fit]) & neutral_background(donor_ring[fit, :3])
    product = fit[~matched_white]
    color_fit = product if len(product) >= 30 else fit
    gain, offset = tone_fit(donor_ring[color_fit, :3], target_ring[color_fit])
    corrected = donor_rgb * gain + offset
    if matched_white.sum() >= 24:
        white = fit[matched_white]
        white_delta = np.median(target_ring[white] - donor_ring[white, :3], axis=0)
        weight = np.clip((donor_rgb.min(axis=1) - 235) / 17, 0, 1)
        weight *= np.clip((15 - np.ptp(donor_rgb, axis=1)) / 8, 0, 1)
        corrected += weight[:, None] * (donor_rgb + white_delta - corrected)
    return np.clip(corrected, 0, 255)


def find_patch(tile, spacing, overlap, source, gray, work, mask, available, evidence, donor_bank,
               donor_grays, boxes, target_box, load_donor, noise, counts, neighbors):
    ring = tile_ring(tile, spacing, available, gray)
    if ring is None:
        counts['insufficient-ring'] += 1
        return None
    y, x, fit, check = ring
    points = coordinates(x, y, mask.shape)
    center = coordinates(np.array([(tile.left + tile.right - 1) / 2]),
                         np.array([(tile.top + tile.bottom - 1) / 2]), mask.shape)[0]
    extent = spacing / max(mask.shape)
    coarse = select_indices(fit, 48)
    reference = sample(work, points[coarse], outside=255)
    if np.std(reference) < 4:
        counts['unconstrained-ring'] += 1
        return None
    order, scores, matrices = rank_ring(donor_grays, boxes, target_box, points[coarse], reference)
    counts['donor-comparisons'] += len(donor_bank)
    target_ring = source[y, x, :3].astype(np.float32)
    y_out, x_out = patch_pixels(tile, overlap, mask)
    write_points = coordinates(x_out, y_out, mask.shape)
    probes = evidence[(evidence[:, 0] >= tile.left - overlap) & (evidence[:, 0] < tile.right + overlap)
                      & (evidence[:, 1] >= tile.top - overlap) & (evidence[:, 1] < tile.bottom + overlap)]
    fit_work = sample(work, points[fit], outside=255)
    fit_native = gray[y[fit], x[fit]]
    for index in order[:REFINE_LIMIT]:
        if scores[index] > max(9, 2 * noise):
            counts['coarse-ring-mismatch'] += 1
            break
        donor = donor_bank[index]
        counts['affine-fit'] += 1
        work_matrix = refine_affine(donor.gray, matrices[index], points[fit], fit_work,
                                    center, extent, limit=4 / SEARCH_EDGE, steps=12)
        try:
            rgba, donor_gray = load_donor(donor.path)
        except (OSError, ImageCms.PyCMSError):
            counts['incompatible-profile'] += 1
            continue
        adjoining = [patch.matrix for patch in neighbors if patch.donor.sha == donor.sha]
        native_matrix = native_affine(donor_gray, matrices[index], work_matrix, points[fit],
                                      fit_native, center, extent, adjoining, noise)
        indices = np.r_[fit, check]
        target = target_ring[indices]
        donor_ring = sample(rgba, project(native_matrix, points[indices]))
        if not np.isfinite(donor_ring).all() or np.any(donor_ring[:, 3] < 254.5):
            counts['ring-outside-donor'] += 1
            continue
        native_fit = np.arange(len(fit))
        ring_color = corrected_rgb(donor_ring[len(fit):, :3], donor_ring, target, native_fit)
        ring_error = float(np.quantile(np.abs(ring_color - target[len(fit):]).mean(axis=1), .90))
        counts['native-ring-check'] += 1
        if ring_error > noise:
            counts['native-ring-mismatch'] += 1
            continue
        donor_rgb = sample(rgba, project(native_matrix, write_points))
        if not np.isfinite(donor_rgb).all() or np.any(donor_rgb[:, 3] < 254.5):
            counts['tile-outside-donor'] += 1
            continue
        if repeated_red_mark(source[y_out, x_out, :3], donor_rgb[:, :3], target, donor_ring[:, :3]):
            counts['repeated-artwork'] += 1
            continue
        if len(probes):
            counts['donor-structure-check'] += 1
            if not continues_structure(donor_gray, native_matrix, probes, mask.shape):
                counts['donor-changes-structure'] += 1
                continue
        rgb = corrected_rgb(donor_rgb[:, :3], donor_ring, target, native_fit)
        return Patch(tile, donor, native_matrix, y_out, x_out, rgb, ring_error)
    return None


def stitch(source, mask, distance, risk, fallback, patches, overlap, noise, counts):
    owned = np.zeros(mask.shape, bool)
    colors = np.zeros(source.shape[:2] + (3,), np.float32)
    for patch in patches:
        core = patch.tile.contains(patch.x, patch.y)
        y, x = patch.y[core], patch.x[core]
        owned[y, x] = True
        colors[y, x] = patch.rgb[core]
    missing = mask & ~owned
    counts['donor-pixels'] = int(owned.sum())
    counts['fallback-pixels'] = int(missing.sum())
    counts['fallback-structure-pixels'] = int((missing & risk).sum())
    if counts['fallback-structure-pixels']:
        return None, 'fallback-crosses-structure'
    if missing.any() and fallback is None:
        return None, 'no-cohort-fallback'
    if not owned.any():
        # A fallback-only result is already represented by the frozen cohort, with its original digest.
        return None, 'no-donor-tiles'
    weight = owned.astype(np.float32)
    total = colors.copy()
    for patch in patches:
        tile = patch.tile
        y, x = patch.y, patch.x
        margin = np.maximum.reduce([tile.left - x, x - tile.right + 1, tile.top - y, y - tile.bottom + 1])
        shared = (margin > 0) & owned[y, x]
        if shared.any():
            counts['donor-seam-check'] += 1
            delta = np.abs(colors[y[shared], x[shared]] - patch.rgb[shared]).mean(axis=1)
            if np.quantile(delta, .90) > 2 * noise:
                counts['donor-seam-mismatch'] += 1
                return None, 'incompatible-donor-seam'
            blend = np.clip(1 - margin[shared] / (overlap + 1), 0, 1).astype(np.float32)
            yy, xx = y[shared], x[shared]
            total[yy, xx] += patch.rgb[shared] * blend[:, None]
            weight[yy, xx] += blend
    if missing.any():
        colors[missing] = fallback[missing, :3]
        distance_to_fallback = distance_transform_edt(~missing)
        blend = (1 - np.clip(distance_to_fallback[owned] / (overlap + 1), 0, 1))
        blend[risk[owned]] = 0
        total[owned] = (total[owned] / weight[owned, None]) * (1 - blend[:, None])
        total[owned] += fallback[owned, :3] * blend[:, None]
        colors[owned] = total[owned]
    else:
        colors[owned] = total[owned] / weight[owned, None]
    draft = source.copy()
    feather = np.clip((distance[mask] + .6) / 2.5, 0, 1)[:, None]
    feather[risk[mask]] = 1
    result = np.rint(source[mask, :3] + feather * (colors[mask] - source[mask, :3])).astype(np.uint8)
    if missing.any():
        result[missing[mask]] = fallback[missing, :3]
    draft[mask, :3] = result
    changed = np.any(draft != source, axis=2)
    counts['changed-pixels'] = int(changed.sum())
    counts['outside-writes'] = int((changed & ~mask).sum())
    counts['alpha-writes'] = int((draft[..., 3] != source[..., 3]).sum())
    if counts['outside-writes'] or counts['alpha-writes']:
        raise ValueError('Local sibling fill changed an unauthorised pixel')
    return draft, None


def fill_tiles(source, packed, fallback, donor_bank, load_donor):
    """Select and blend sibling patches on the native authorised support."""
    counts = Counter()
    mask, excluded = artwork_planes(packed, source)
    h, w = mask.shape
    work = search_grid(source)
    gray = gaussian_filter(luma(source), .65)
    grid_x, grid_y = np.meshgrid(np.arange(SEARCH_EDGE), np.arange(SEARCH_EDGE))
    grid = coordinates(grid_x.ravel(), grid_y.ravel(), work.shape)
    visible = sample(excluded.astype(np.uint8), grid, outside=1).reshape(work.shape) == 0
    spacing = cell_size(work, visible, max(mask.shape))
    overlap = max(2, spacing // 10)
    distance = distance_transform_edt(mask)
    distance_out = distance_transform_edt(~mask)
    available = ~excluded & (distance_out >= 3)
    noise = measure_noise(source, available)
    evidence, risk = structure_probes(gray, mask, excluded, packed[..., 2], distance, spacing)
    counts['structure-probes'] = len(evidence)
    counts['structure-pixels'] = int(risk.sum())
    donor_grays = np.stack([donor.gray for donor in donor_bank]) if donor_bank else None
    boxes = np.stack([donor.box for donor in donor_bank]) if donor_bank else None
    target_box = product_box(work, ~visible)
    y, x = np.nonzero(mask)
    cells = np.unique(np.column_stack((y // spacing, x // spacing)), axis=0)
    patches = []
    for r, c in cells:
        left, top = int(c * spacing), int(r * spacing)
        tile = Tile(left, top, min(w, left + spacing), min(h, top + spacing))
        if donor_bank:
            neighbors = [patch for patch in patches if abs(left - patch.tile.left) <= spacing
                         and abs(top - patch.tile.top) <= spacing]
            patch = find_patch(tile, spacing, overlap, source, gray, work, mask, available, evidence,
                               donor_bank, donor_grays, boxes, target_box, load_donor, noise, counts, neighbors)
            if patch is not None:
                patches.append(patch)
    counts['tiles'] = len(cells)
    counts['donor-tiles'] = len(patches)
    draft, reason = stitch(source, mask, distance, risk, fallback, patches, overlap, noise, counts)
    return draft, {
        'reason': reason, 'tileEdge': spacing, 'noiseFloor': noise, 'familyDonors': len(donor_bank),
        'counts': dict(counts),
        'patches': [{'box': vars(patch.tile), 'donorSha256': patch.donor.sha, 'ringP90': patch.ring_error,
                     'matrix': patch.matrix.tolist()} for patch in patches],
    }


def read_fallback(directory, source, mask):
    location = safe(directory / 'cohort-before.png', exists=False)
    if not location.is_file():
        return None, None
    path = child(directory, 'cohort-before.png')
    with Image.open(path) as image:
        fallback = np.asarray(image)
    if (fallback.shape != source.shape or not np.array_equal(fallback[~mask], source[~mask])
            or not np.array_equal(fallback[..., 3], source[..., 3])):
        return None, None
    return fallback, digest(path.read_bytes())


def run(root, batch, listings, out, plan_sha):
    start = monotonic()
    plan_path = child(batch, 'mask-plan.json')
    if digest(plan_path.read_bytes()) != plan_sha:
        raise ValueError('Mask plan does not match the requested digest')
    rows = load(plan_path)['rows']
    by_path = {row['path']: row for row in rows}
    if len(rows) != len(by_path):
        raise ValueError('Duplicate paths in the mask plan')
    families = catalogue_families(listings, rows)
    out.mkdir()
    donors = []
    for row in rows:
        if not row['labelled']:
            rgba, _ = read_photo(root, row)
            gray = search_grid(rgba)
            donors.append(Donor(row['path'], row['sha'], families[row['path']], gray, product_box(gray)))

    @lru_cache(maxsize=24)
    def decoded(path, target_profile):
        rgba, profile = read_photo(root, by_path[path])
        converted = convert_donor_profile(rgba, profile, target_profile)
        return converted, gaussian_filter(luma(converted), .65)

    results = []
    for row in rows:
        if not row['labelled']:
            continue
        tick = monotonic()
        case = row['case']['id']
        if not re.fullmatch(r'v2-catalogue-mask-\d+', case):
            raise ValueError('Invalid catalogue case ID')
        item = {'id': case, 'sourceSha256': row['sha'], 'artwork': row['artwork'], 'cohort': row['cohort']}
        results.append(item)
        if row['reason']:
            item['reason'] = 'no-cohort-mask'
            continue
        directory = safe(batch / 'cases' / case)
        source, profile = read_photo(root, row)
        with Image.open(child(directory, 'source.png')) as image:
            if not np.array_equal(source, np.asarray(image)):
                raise ValueError('Cohort mask source raster does not match the listing photo')
        mask_path = child(directory, 'cohort-mask.png')
        with Image.open(mask_path) as image:
            packed = np.asarray(image)
        mask, _ = artwork_planes(packed, source)
        if row['supportPixels'] != int(mask.sum()):
            raise ValueError('Cohort support pixel count disagrees with the plan')
        fallback, fallback_sha = read_fallback(directory, source, mask)
        siblings = [donor for donor in donors if donor.sha != row['sha'] and donor.family & families[row['path']]]
        draft, metrics = fill_tiles(source, packed, fallback, siblings, lambda path: decoded(path, profile))
        item.update(metrics, maskSha256=digest(mask_path.read_bytes()), fallbackSha256=fallback_sha)
        if draft is not None:
            output = out / f'{case}.png'
            save_draft(output, draft, profile)
            item['candidateSha256'] = digest(output.read_bytes())
        item['seconds'] = monotonic() - tick
        if len(results) % 25 == 0:
            print(f'{len(results)} targets, {sum("candidateSha256" in r for r in results)} local drafts', flush=True)
    write_json(out / 'sibling-patches.json', {'planSha256': plan_sha, 'listingsSha256': digest(listings.read_bytes()),
               'providerRequests': 0, 'cleanDonors': len(donors), 'wallSeconds': monotonic() - start, 'rows': results})


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ('input', 'batch', 'listings', 'out'):
        parser.add_argument('--' + name, type=Path, required=True)
    parser.add_argument('--plan-sha256', required=True)
    args = parser.parse_args()
    root, batch, listings, out = (safe(getattr(args, name), exists=name != 'out')
                                  for name in ('input', 'batch', 'listings', 'out'))
    if root.parts[-2:] != ('catalogue-full', 'mailboxes'):
        raise ValueError('Use the explicitly named mailbox development directory')
    if not out.is_relative_to(Path.cwd() / '.tmp') or out.is_relative_to(root) or out.is_relative_to(batch):
        raise ValueError('Write drafts to a fresh .tmp directory in the current worktree')
    run(root, batch, listings, out, args.plan_sha256)


if __name__ == '__main__':
    main()
