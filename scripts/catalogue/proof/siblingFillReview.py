"""Build whole-image comparisons and the frozen six-crop native sibling review."""
import argparse
from collections import Counter
from html import escape
from pathlib import Path
from statistics import median

import numpy as np
from PIL import Image

from cohortTextProof import child, rgba, safe, write_json
from cohortText import digest
from cohortFillReview import overview
from cohortMaskReview import asset, seed_crops
from cohortTextRealProof import crop_boxes
from cohortMaskBatch import load, model_from_record
from cohortMask import accept_raster
from cohortTextModel import Placement, model_planes
from cohortTextPhotoFit import prepare_photo_prior
from siblingFill import artwork_planes


def counts(rows):
    trials = [trial for row in rows for trial in row.get('search', [])]
    written = [row for row in rows if row.get('candidateSha256')]
    selected = [next(trial for trial in row.get('search', []) if trial['donorSha256'] == row['donorSha256'])
                for row in written]
    result = {
        'photos': len(rows),
        'withFeatureFit': sum(any(t.get('featureFit') for t in row.get('search', [])) for row in rows),
        'withDenseFit': sum(any(t.get('densePassed') for t in row.get('search', [])) for row in rows),
        'withDraft': len(written), 'machineAccepted': sum(row.get('machineAccepted', False) for row in rows),
        'priorMachineAccepted': sum(row['priorMachineAccepted'] for row in rows),
        'searchAttempts': len(trials), 'denseAttempts': sum(t.get('denseEntered', False) for t in trials),
        'nativeAttempts': sum(t.get('nativeEntered', False) for t in trials),
        'refusals': dict(Counter(trial['reason'] for trial in trials if 'reason' in trial)),
    }
    for label, values in (
        ('initialEdgeP90', [trial['initial']['edgeP90'] for trial in selected]),
        ('finalEdgeP90', [row['residual']['edgeP90'] for row in written]),
        ('nativeRingP90', [row['nativeRingP90'] for row in written]),
        ('seconds', [row['seconds'] for row in rows if 'seconds' in row]),
    ):
        result[label] = {'median': median(values), 'max': max(values)} if values else None
    return result


def patch_counts(rows):
    totals = Counter()
    for row in rows:
        totals.update(row.get('counts', {}))
    complete = [row for row in rows if row.get('counts', {}).get('tiles', 0)
                and row['counts']['tiles'] == row['counts'].get('donor-tiles')]
    written = [row for row in rows if 'candidateSha256' in row]
    return {
        'photos': len(rows),
        'withAnyDonorTile': sum(row.get('counts', {}).get('donor-tiles', 0) > 0 for row in rows),
        'fullyTileCovered': len(complete),
        'withDraft': len(written),
        'fullyCoveredDrafts': sum('candidateSha256' in row for row in complete),
        'machineAccepted': sum(row.get('machineAccepted', False) for row in written),
        'wholeSiblingShopReady': sum(row['wholeSiblingShopReady'] for row in rows),
        'priorMachineAccepted': sum(row['priorMachineAccepted'] for row in rows),
        'totals': dict(totals),
        'refusals': dict(Counter(row['reason'] for row in rows if row.get('reason'))),
        'seconds': {'median': median(row['seconds'] for row in rows if 'seconds' in row),
                    'max': max(row['seconds'] for row in rows if 'seconds' in row)},
    }


def section(case, label, sides, status, *, coverage=False):
    links = ''.join(f'<figure><a href="{case}-{side}.png"><img alt="{side} at native size" '
                    f'loading="lazy" src="{case}-{side}.png"></a><figcaption>{side}</figcaption></figure>'
                    for side in sides)
    diagnostic = f' · <a href="{case}-coverage.png">Donor coverage</a>' if coverage else ''
    return (f'<section id="{case}"><h2>{escape(label)}</h2><p>{escape(status)}</p>'
            f'<div class="photos">{links}</div><a href="{case}-crops.png">Six 1:1 crops</a>{diagnostic}</section>')


def coverage_map(out, case, source, mask, patches):
    assigned = np.zeros(mask.shape, bool)
    for patch in patches:
        box = patch['box']
        assigned[box['top']:box['bottom'], box['left']:box['right']] = True
    shown = source.copy()
    for area, color in ((mask & assigned, [31, 170, 108]), (mask & ~assigned, [236, 134, 47])):
        shown[area, :3] = np.rint(.25 * shown[area, :3] + .75 * np.array(color)).astype(np.uint8)
    with child(out, case + '-coverage.png', exists=False).open('xb') as stream:
        Image.fromarray(shown).save(stream, format='PNG', compress_level=2)


def review(batch, drafts, out, *, whole=None):
    here = Path(__file__).resolve().parent
    result = load(child(drafts, 'sibling-patches.json' if whole is not None else 'sibling-fill.json'))
    plan = child(batch, 'mask-plan.json')
    frozen = load(child(here, 'cohortMaskCataloguePlan.json'))
    plan_sha = digest(plan.read_bytes())
    if plan_sha != frozen['maskPlanSha256'] or plan_sha != result['planSha256']:
        raise ValueError('Sibling review requires the same frozen mask plan')
    plan = load(plan)
    fixed_rows = [row for rows in frozen['reviewCases'].values() for row in rows]
    fixed_boxes = {row['id']: row['boxCoordinates']
                   for row in load(child(here, 'cohortMaskNativeReview.json'))['review']}
    fixed_ids = [row['id'] for row in fixed_rows]
    groups = {name: group['cases'] for name, group in load(child(here, 'cohortMaskCatalogueMeasurements.json'))[
        'catalogue']['alignedPlacements'].items()}
    prior = {row['id']: row for row in load(child(here, 'cohortFillResults.json'))['perPhoto']}
    plan_rows = {row['case']['id']: row for row in plan['rows'] if row['labelled']}
    rows = {row['id']: row for row in result['rows']}
    whole_approved = {}
    if len(rows) != 275 or set(rows) != set(prior) or set(rows) != set(plan_rows) or set(fixed_ids) != set(fixed_boxes):
        raise ValueError('Sibling review case coverage differs from the prior review')
    if whole is not None:
        prior_sibling = load(child(here, 'siblingFillResults.json'))
        if prior_sibling['planSha256'] != plan_sha:
            raise ValueError('The whole-sibling review uses a different mask plan')
        whole_approved = {row['id']: row for row in prior_sibling['rows'] if row['shopReady']}
        for case, record in whole_approved.items():
            path = child(whole, case + '.png')
            if (digest(path.read_bytes()) != record['candidateSha256']
                    or rows[case]['sourceSha256'] != record['sourceSha256']
                    or rows[case]['maskSha256'] != record['maskSha256']):
                raise ValueError('A previously approved whole-sibling draft differs from its review')
            rows[case]['wholeSiblingSha256'] = record['candidateSha256']
    models = {key: model_from_record(batch, row) for key, row in plan['cohorts'].items()}
    priors = {key: prepare_photo_prior(model, model_planes(model)) for key, model in models.items()}
    output_ids = set(fixed_ids) | whole_approved.keys()
    output_ids.update(case for case, row in rows.items() if 'candidateSha256' in row)
    if whole is not None:
        for cases in groups.values():
            refused = [case for case in cases if rows[case].get('patches') and 'candidateSha256' not in rows[case]]
            output_ids.update(sorted(refused, key=lambda case: (
                -rows[case]['counts']['donor-pixels'] /
                (rows[case]['counts']['donor-pixels'] + rows[case]['counts']['fallback-pixels']), case))[:2])
    if any(rows[row['id']]['sourceSha256'] != row['sourceSha256'] for row in fixed_rows):
        raise ValueError('The fixed review source digests differ')
    if any(row['sourceSha256'] != plan_rows[case]['sha'] or row['sourceSha256'] != prior[case]['sourceSha256']
           for case, row in rows.items()):
        raise ValueError('A case source digest differs from the prior review')
    out.mkdir()
    title = 'Local sibling patch review' if whole is not None else 'Sibling fill review'
    items, pages, page = [], [], []
    page_number = 1
    for case in [*fixed_ids, *sorted(output_ids - set(fixed_ids))]:
        row = rows[case]
        record = plan_rows[case]
        folder = safe(batch / 'cases' / case)
        source = rgba(child(folder, 'source.png'))
        before_path = safe(folder / 'cohort-before.png', exists=False)
        before = rgba(before_path) if before_path.is_file() else source
        images = {'input': source, 'prior': before}
        if 'candidateSha256' in row:
            draft_path = child(drafts, case + '.png')
            mask_path = child(folder, 'cohort-mask.png')
            if digest(draft_path.read_bytes()) != row['candidateSha256'] or digest(mask_path.read_bytes()) != row['maskSha256']:
                raise ValueError('Draft and support hashes must match the recorded run')
            draft = rgba(draft_path)
            mask, _ = artwork_planes(rgba(mask_path), source)
            if not np.array_equal(source[~mask], draft[~mask]) or not np.array_equal(source[..., 3], draft[..., 3]):
                raise ValueError('Review found an unauthorised write')
            row['machineAccepted'], row['validation'] = accept_raster(
                source, draft, priors[record['cohort']], Placement(**record['registration']))
            images['patches' if whole is not None else 'sibling'] = draft
        elif case in whole_approved:
            images['whole-sibling'] = rgba(child(whole, case + '.png'))
        else:
            images['retained'] = before
        coverage = whole is not None and bool(row.get('patches'))
        if coverage:
            mask_path = child(folder, 'cohort-mask.png')
            if digest(mask_path.read_bytes()) != row['maskSha256']:
                raise ValueError('Coverage mask differs from the recorded run')
            coverage_map(out, case, source, artwork_planes(rgba(mask_path), source)[0], row['patches'])
        boxes = fixed_boxes.get(case)
        if not boxes and record.get('registration'):
            boxes = crop_boxes(models[record['cohort']].glyph, Placement(**record['registration']), source.shape)
        if not boxes or len(boxes) != 6:
            boxes = seed_crops(record['case']['seedBox'], source.shape)
        asset(out, case, images, boxes)
        if case in fixed_boxes:
            prior_digest = digest(child(out, case + '-prior.png').read_bytes())
            old_digest = prior[case]['review']['beforeSha256']
            if prior_digest != old_digest:
                raise ValueError('A fixed prior draft differs from the recorded visual review')
            row['priorVisualSha256'] = prior_digest
            row['retainedPriorReview'] = ('retained' in images
                                          and digest(child(out, case + '-retained.png').read_bytes()) == old_digest)
        page.append((case, images))
        if len(page) == 4:
            overview(out, page_number, page)
            pages.append(f'overview-{page_number:03}.jpg')
            page_number += 1
            page.clear()
        status = 'Visual review pending' if whole is not None else 'Registered sibling · Visual review pending'
        items.append(section(case, f"{case[-4:]} · {row['artwork']}", images,
                             row.get('reason') or status, coverage=coverage))
    if page:
        overview(out, page_number, page)
        pages.append(f'overview-{page_number:03}.jpg')
    for case, row in rows.items():
        row['priorMachineAccepted'] = prior[case]['machineAcceptedBefore']
        row['fixed'] = case in fixed_boxes
        if whole is not None:
            row['wholeSiblingShopReady'] = case in whole_approved
    summarize = patch_counts if whole is not None else counts
    summary = {"all": summarize(list(rows.values())), "fixed": summarize([rows[case] for case in fixed_ids]),
               **{f'aligned {name}': summarize([rows[case] for case in ids]) for name, ids in groups.items()}}
    paired = {"planSha256": plan_sha, "summary": summary, "rows": list(rows.values()),
              "fixedCases": fixed_ids, "overviewPages": pages}
    if whole is not None:
        paired.update(wallSeconds=result['wallSeconds'], cleanDonors=result['cleanDonors'],
                      listingsSha256=result['listingsSha256'], providerRequests=result['providerRequests'])
    write_json(out / 'paired.json', paired)
    safe(out / 'index.html', exists=False).write_text('\n'.join([
        f'<!doctype html><meta charset="utf-8"><title>{title}</title>',
        '<style>body{font:16px system-ui;margin:24px;background:#edf0f5;color:#181c28}'
        'section{background:white;margin:24px 0;padding:16px}img{width:180px;height:auto;display:block}'
        '.photos{display:flex;gap:12px}figure{margin:0}a:focus-visible{outline:3px solid #1457a8}</style>',
        f'<h1>{title}</h1>', *items,
    ]))
    print(summary)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ('batch', 'drafts', 'out'):
        parser.add_argument('--' + name, type=Path, required=True)
    parser.add_argument('--whole', type=Path, help='Frozen whole-sibling drafts for a local patch comparison')
    args = parser.parse_args()
    out = safe(args.out, exists=False)
    if not out.is_relative_to(Path.cwd() / '.tmp'):
        raise ValueError('Write review assets to a fresh .tmp directory in the current worktree')
    review(safe(args.batch), safe(args.drafts), out, whole=safe(args.whole) if args.whole else None)


if __name__ == '__main__':
    main()
