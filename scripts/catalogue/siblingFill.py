"""Create review-only catalogue drafts from registered, unmarked sibling photographs."""
import argparse
from collections import Counter
from dataclasses import dataclass
from io import BytesIO
import json
from pathlib import Path
import re
from time import monotonic

import numpy as np
from PIL import Image, ImageCms, ImageOps
from scipy.ndimage import distance_transform_edt, gaussian_filter, maximum_filter, minimum_filter

from cohortMaskBatch import load
from cohortText import child, digest, safe, write_json
from siblingPatchRegistration import measure_noise
from siblingRegistration import (WORK_EDGE, Features, coordinates, correspondence, dense_evidence,
                                 feature_homography, features, luma, project, refine_registration,
                                 residual, resize, sample, tone_fit, work_mask)

SHORTLIST = 24
DENSE_LIMIT = 5


@dataclass
class Photo:
    path: str
    sha: str
    products: frozenset
    tokens: frozenset
    gray: np.ndarray
    overview: np.ndarray
    points: Features


def read_photo(root, row):
    raw = child(root, row['path']).read_bytes()
    if digest(raw) != row['sha']:
        raise ValueError('Catalogue source digest mismatch')
    with Image.open(BytesIO(raw)) as original:
        return np.asarray(ImageOps.exif_transpose(original).convert('RGBA')), original.info.get('icc_profile')


def artwork_planes(packed, source):
    if packed.shape != source.shape or packed.shape[2] != 4:
        raise ValueError('Support and source must use the same RGBA grid')
    covered = (packed[..., 0] != 0) | (packed[..., 1] != 0)
    protected = (packed[..., 3] != 255) | (source[..., 3] != 255)
    return covered & ~protected, covered | protected


def build_photo(row, products, rgba, exclusion):
    work = resize(rgba, WORK_EDGE)
    gray = gaussian_filter(luma(work), .65)
    small = np.asarray(Image.fromarray(gray).resize((48, 48), Image.Resampling.BILINEAR))
    tokens = frozenset(token for handle in products for token in re.findall('[a-z0-9]+', handle))
    return Photo(row['path'], row['sha'], products, tokens, gray, small, features(gray, exclusion))


def shortlist(target, donors, excluded):
    # The census is a prior. Two listings can use the same photograph even without sharing a handle.
    visible = ~work_mask(excluded, (48, 48))
    reference = target.overview[visible]
    candidates = []
    for donor in donors:
        if target.sha == donor.sha:
            continue
        delta = reference - donor.overview[visible]
        pixels = np.mean(np.minimum(np.abs(delta - np.median(delta)), 64)) if len(delta) else 64
        shared = bool(target.products & donor.products)
        token_score = len(target.tokens & donor.tokens) / max(len(target.tokens | donor.tokens), 1)
        candidates.append((not shared, pixels - 5 * token_score, donor.path, donor))
    candidates.sort(key=lambda row: row[:3])
    return [row[-1] for row in candidates[:SHORTLIST]]


def match_candidates(target, donors, mask, excluded):
    coarse = shortlist(target, donors, excluded)
    fit, check = dense_evidence(target.gray, mask, excluded)
    matches = []
    stats = []
    for donor in coarse:
        a, b = correspondence(target.points, donor.points)
        matrix, inliers = feature_homography(a, b, max(donor.gray.shape))
        item = {"donorSha256": donor.sha, "matches": len(a), "inliers": inliers}
        stats.append(item)
        if matrix is None:
            item['reason'] = 'no-feature-homography'
            continue
        item['featureFit'] = True
        if min(len(fit[0]), len(check[0])) < 100:
            item['reason'] = 'insufficient-local-evidence'
            continue
        initial = residual(donor.gray, matrix, fit, check)
        item['initial'] = initial
        if initial is None or initial['edgeP90'] > 60:
            item['reason'] = 'initial-ring-mismatch'
            continue
        # Repeated hardware can have many keypoint matches while the nearby product is wrong.
        matches.append((initial['edgeP90'] + initial['median'], donor.path, donor, matrix, item))
    matches.sort(key=lambda row: row[:2])
    accepted = []
    for _, _, donor, matrix, item in matches[:DENSE_LIMIT]:
        item['denseEntered'] = True
        refined, metrics = refine_registration(donor.gray, matrix, fit, check, item['initial'])
        item.update(metrics)
        if refined is not None:
            item['densePassed'] = True
            final = item['final']
            accepted.append((final['edgeP90'] + final['median'], donor.path, donor, refined, item))
    for *_, item in matches[DENSE_LIMIT:]:
        item['reason'] = 'outside-dense-budget'
    accepted.sort(key=lambda row: row[:2])
    return accepted, stats


def native_ring(mask, excluded):
    distance = distance_transform_edt(~mask)
    y, x = np.nonzero((distance >= 3) & (distance <= 32) & ~excluded)
    if len(y) > 18000:
        choose = np.random.default_rng(0).choice(len(y), 18000, replace=False)
        y, x = y[choose], x[choose]
    return y, x


def repeated_red_mark(source, donor, ring, donor_ring):
    def red(rgb):
        return rgb[:, 0] - np.maximum(rgb[:, 1], rgb[:, 2])

    source_red = red(source.astype(np.float32)) > max(24, np.quantile(red(ring), .9) + 18)
    donor_red = red(donor) > max(24, np.quantile(red(donor_ring), .9) + 18)
    return source_red.sum() >= 40 and np.mean(donor_red[source_red]) > .35


def neutral_background(rgb):
    return (rgb.min(axis=1) >= 245) & (np.ptp(rgb, axis=1) <= 7)


def visible_structure(source, donor, matrix, distance, matte):
    # A flat patch of translucent ink attenuates a product edge without moving or reversing it.
    matte_range = maximum_filter(matte, size=7) - minimum_filter(matte, size=7)
    y, x = np.nonzero((distance >= 5) & (matte_range <= 6))
    inside = (x >= 3) & (x < source.shape[1] - 3) & (y >= 3) & (y < source.shape[0] - 3)
    y, x = y[inside], x[inside]
    gray = gaussian_filter(luma(source), .65)
    horizontal = gray[y, x + 2] - gray[y, x - 2]
    vertical = gray[y + 2, x] - gray[y - 2, x]
    across = np.abs(horizontal) >= np.abs(vertical)
    slope = np.where(across, horizontal, vertical)
    distinct = np.abs(slope) >= 14
    y, x, slope = y[distinct], x[distinct], slope[distinct]
    dx, dy = across[distinct].astype(int), (~across[distinct]).astype(int)
    donor_gray = gaussian_filter(luma(donor), .65)

    def at(offset):
        return sample(donor_gray, project(matrix, coordinates(x + offset * dx, y + offset * dy, distance.shape)))

    predicted = np.stack([(at(offset + 2) - at(offset - 2)) * np.sign(slope) for offset in (-1, 0, 1)])
    aligned = np.max(np.nan_to_num(predicted, nan=0), axis=0) >= np.maximum(8, .55 * np.abs(slope))
    failed_blocks = 0
    for shift in (0, 24):
        cells = ((y + shift) // 48) * (distance.shape[1] // 48 + 2) + (x + shift) // 48
        support = np.bincount(cells)
        missing = np.bincount(cells, weights=~aligned)
        failed_blocks += int(np.count_nonzero((missing >= 24) & (missing > .30 * support)))
    unmatched = int((~aligned).sum())
    return {"visibleEdges": len(slope), "unmatchedVisibleEdges": unmatched,
            "incompatibleEdgeBlocks": failed_blocks,
            "incompatibleOverallEdges": unmatched >= 24 and unmatched > .30 * len(slope)}


def tone_and_fill(source, donor, matrix, mask, excluded, matte, *, noise_limited=False):
    """Estimate the colour change on the clean ring and write only authorised pixels."""
    y, x = native_ring(mask, excluded)
    if len(y) < 150:
        return None, {"reason": "insufficient-native-ring"}
    ring = source[y, x, :3].astype(np.float32)
    # White backdrop samples do not certify agreement on the product itself.
    product = (ring.min(axis=1) < 237)
    donor_ring = sample(donor, project(matrix, coordinates(x, y, mask.shape)))
    valid = product & np.isfinite(donor_ring).all(axis=1) & (donor_ring[:, 3] > 254.5)
    if valid.sum() < 150 or valid.sum() < .97 * product.sum():
        return None, {"reason": "donor-product-coverage"}
    blocks = (x // 16 + y // 16) % 3
    fit = valid & (blocks != 0)
    check = valid & (blocks == 0)
    if min(fit.sum(), check.sum()) < 55:
        return None, {"reason": "insufficient-native-check"}
    gain, offset = tone_fit(donor_ring[fit, :3], ring[fit])
    white = neutral_background(ring) & neutral_background(donor_ring[:, :3]) & (blocks != 0)
    white_offset = np.median(ring[white] - donor_ring[white, :3], axis=0) if white.sum() >= 150 else None
    error = np.abs(donor_ring[check, :3] * gain + offset - ring[check]).mean(axis=1)
    tile = (x[check] * 6 // mask.shape[1]) + 6 * (y[check] * 6 // mask.shape[0])
    tile_errors = [float(np.median(error[tile == cell])) for cell, count in Counter(tile).items() if count >= 30]
    stats = {"nativeRingP90": float(np.quantile(error, .90)), "nativeRingWorstTile": max(tile_errors, default=None),
             "nativeFitSamples": int(fit.sum()), "nativeCheckSamples": int(check.sum()),
             "toneGain": gain.tolist(), "toneOffset": offset.tolist(), "backgroundFitSamples": int(white.sum()),
             "backgroundOffset": None if white_offset is None else white_offset.tolist()}
    if not tile_errors or max(tile_errors) > 17 or stats['nativeRingP90'] > 19:
        return None, {**stats, "reason": "native-ring-mismatch"}
    if noise_limited:
        visible = np.zeros(mask.shape, bool)
        visible[y[valid], x[valid]] = True
        stats['noiseFloor'] = measure_noise(source, visible)
        if stats['nativeRingP90'] > stats['noiseFloor']:
            return None, {**stats, "reason": "native-ring-above-noise"}
    y, x = np.nonzero(mask & (source[..., 3] == 255))
    rgb = sample(donor, project(matrix, coordinates(x, y, mask.shape)))
    if not np.isfinite(rgb).all() or np.any(rgb[:, 3] < 254.5):
        return None, {**stats, "reason": "donor-mask-coverage"}
    original = source[y, x, :3]
    if repeated_red_mark(original, rgb[:, :3], ring[valid], donor_ring[valid, :3]):
        return None, {**stats, "reason": "donor-repeats-red-artwork"}
    distance = distance_transform_edt(mask)
    stats.update(visible_structure(source, donor, matrix, distance, matte))
    if stats['incompatibleEdgeBlocks'] or stats['incompatibleOverallEdges']:
        return None, {**stats, "reason": "donor-changes-visible-structure"}
    # A narrow internal feather preserves the untouched ring, even beside protected ink.
    feather = np.clip((distance[y, x] + .6) / 2.5, 0, 1)[:, None]
    corrected = rgb[:, :3] * gain + offset
    if white_offset is not None:
        # White sweep backgrounds do not inherit the lighting or finish of the product.
        white_weight = (np.clip((rgb[:, :3].min(axis=1) - 235) / 17, 0, 1)
                        * np.clip((15 - np.ptp(rgb[:, :3], axis=1)) / 8, 0, 1))[:, None]
        corrected += white_weight * (rgb[:, :3] + white_offset - corrected)
    corrected = np.clip(corrected, 0, 255)
    draft = source.copy()
    draft[y, x, :3] = np.rint(original + feather * (corrected - original)).astype(np.uint8)
    changed = np.any(draft != source, axis=-1)
    if np.any(changed & ~mask) or np.any(draft[..., 3] != source[..., 3]):
        raise ValueError('Sibling candidate wrote outside the authorised native mask')
    return draft, {**stats, "changedPixels": int(changed.sum()), "outsideWrites": 0, "alphaWrites": 0}


def convert_donor_profile(rgba, source_profile, target_profile):
    if source_profile == target_profile:
        return rgba
    def profile(raw):
        return ImageCms.getOpenProfile(BytesIO(raw)) if raw else ImageCms.createProfile('sRGB')

    image = ImageCms.profileToProfile(Image.fromarray(rgba), profile(source_profile), profile(target_profile),
                                     outputMode='RGBA')
    return np.asarray(image)


def save_draft(path, draft, profile):
    with child(path.parent, path.name, exists=False).open('xb') as stream:
        Image.fromarray(draft).save(stream, format='PNG', compress_level=2, icc_profile=profile)


def listing_products(path, rows):
    result = {}
    expected = {row['path']: row['sha'] for row in rows}
    for line in safe(path).read_text().splitlines():
        item = json.loads(line)
        name = item['filename']
        if name in expected:
            if expected[name] != item['sha256'] or name in result:
                raise ValueError('Listing manifest disagrees with the mask plan')
            result[name] = frozenset(item['productHandles'])
    if set(result) != set(expected):
        raise ValueError('Listing manifest does not cover the mask plan')
    return result


def run(root, batch, listings, out, plan_sha, *, eligible=None):
    start = monotonic()
    plan_path = child(batch, 'mask-plan.json')
    if digest(plan_path.read_bytes()) != plan_sha:
        raise ValueError('Mask plan does not match the requested digest')
    rows = load(plan_path)['rows']
    by_path = {row['path']: row for row in rows}
    if len(by_path) != len(rows):
        raise ValueError('Duplicate paths in the mask plan')
    products = listing_products(listings, rows) if listings else {
        row['path']: frozenset(row.get('productHandles', ())) for row in rows
    }
    out.mkdir()
    donors = []
    targets = []
    donor_counts = Counter()
    for row in rows:
        if row['labelled']:
            if eligible is None or row.get('case', {}).get('id') in eligible:
                targets.append(row)
        else:
            rgba, _ = read_photo(root, row)
            donor = build_photo(row, products[row['path']], rgba, work_mask(rgba[..., 3] != 255,
                                                                            resize(rgba, WORK_EDGE).shape[:2]))
            if len(donor.points.points) >= 12:
                donors.append(donor)
                donor_counts.update(donor.products)
    print(f'{len(targets)} targets, {len(donors)} feature-bearing donors', flush=True)
    receipts = []
    for ordinal, row in enumerate(targets, 1):
        tick = monotonic()
        case = row['case']['id']
        if not re.fullmatch(r'v2-catalogue-mask-\d+', case):
            raise ValueError('Invalid catalogue case ID')
        item = {"id": case, "sourceSha256": row['sha'], "artwork": row['artwork'], "cohort": row['cohort'],
                "sameListingDonors": sum(donor_counts[handle] for handle in products[row['path']])}
        receipts.append(item)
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
        mask, excluded = artwork_planes(packed, source)
        item['maskSha256'] = digest(mask_path.read_bytes())
        if row['supportPixels'] != int(mask.sum()):
            raise ValueError('Cohort support pixel count disagrees with the plan')
        shape = resize(source, WORK_EDGE).shape[:2]
        work_support, work_excluded = work_mask(mask, shape), work_mask(excluded, shape)
        target = build_photo(row, products[row['path']], source, work_excluded)
        admitted, trials = match_candidates(target, donors, work_support, work_excluded)
        item['search'] = trials
        for _, path, donor, matrix, trial in admitted:
            trial['nativeEntered'] = True
            photo, donor_profile = read_photo(root, by_path[path])
            try:
                photo = convert_donor_profile(photo, donor_profile, profile)
            except (OSError, ImageCms.PyCMSError):
                trial['reason'] = 'incompatible-donor-profile'
                continue
            draft, metrics = tone_and_fill(source, photo, matrix, mask, excluded, packed[..., 2],
                                           noise_limited=eligible is not None)
            trial.update(metrics)
            if draft is None:
                continue
            output = out / f'{case}.png'
            save_draft(output, draft, profile)
            item.update(donorSha256=donor.sha, candidateSha256=digest(output.read_bytes()),
                        matrix=matrix.tolist(), residual=trial['final'], nativeRingP90=trial['nativeRingP90'],
                        changedPixels=trial['changedPixels'], outsideWrites=0, alphaWrites=0)
            if eligible is not None:
                item['noiseFloor'] = trial['noiseFloor']
            break
        else:
            item['reason'] = 'no-admissible-native-donor' if admitted else 'no-admissible-registration'
        item['seconds'] = monotonic() - tick
        if ordinal % 25 == 0:
            print(f'{ordinal}/{len(targets)} targets, {sum("candidateSha256" in r for r in receipts)} drafts', flush=True)
    write_json(out / 'sibling-fill.json', {"planSha256": plan_sha,
               "listingsSha256": digest(listings.read_bytes()) if listings else None,
               "providerRequests": 0, "possibleDonors": len(donors), "wallSeconds": monotonic() - start,
               "rows": receipts})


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
