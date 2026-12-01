"""Build whole-image comparisons and the frozen six-crop native sibling review."""
import argparse
from collections import Counter
from html import escape
from pathlib import Path
from statistics import median

import numpy as np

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


def section(case, label, sides, status):
    links = ''.join(f'<figure><a href="{case}-{side}.png"><img alt="{side} at native size" '
                    f'loading="lazy" src="{case}-{side}.png"></a><figcaption>{side}</figcaption></figure>'
                    for side in sides)
    return (f'<section id="{case}"><h2>{escape(label)}</h2><p>{escape(status)}</p>'
            f'<div class="photos">{links}</div><a href="{case}-crops.png">Six 1:1 crops</a></section>')


def review(batch, drafts, out):
    here = Path(__file__).resolve().parent
    result = load(child(drafts, 'sibling-fill.json'))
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
    if len(rows) != 275 or set(rows) != set(prior) or set(rows) != set(plan_rows) or set(fixed_ids) != set(fixed_boxes):
        raise ValueError('Sibling review case coverage differs from the prior review')
    models = {key: model_from_record(batch, row) for key, row in plan['cohorts'].items()}
    priors = {key: prepare_photo_prior(model, model_planes(model)) for key, model in models.items()}
    output_ids = set(fixed_ids)
    output_ids.update(case for case, row in rows.items() if 'candidateSha256' in row)
    if any(rows[row['id']]['sourceSha256'] != row['sourceSha256'] for row in fixed_rows):
        raise ValueError('The fixed review source digests differ')
    if any(row['sourceSha256'] != plan_rows[case]['sha'] or row['sourceSha256'] != prior[case]['sourceSha256']
           for case, row in rows.items()):
        raise ValueError('A case source digest differs from the prior review')
    out.mkdir()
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
            images['sibling'] = draft
        else:
            images['retained'] = before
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
        items.append(section(case, f"{case[-4:]} · {row['artwork']}", images,
                             row.get('reason', 'Registered sibling · Visual review pending')))
    if page:
        overview(out, page_number, page)
        pages.append(f'overview-{page_number:03}.jpg')
    for case, row in rows.items():
        row['priorMachineAccepted'] = prior[case]['machineAcceptedBefore']
        row['fixed'] = case in fixed_boxes
    summary = {"all": counts(list(rows.values())), "fixed": counts([rows[case] for case in fixed_ids]),
               **{f'aligned {name}': counts([rows[case] for case in ids]) for name, ids in groups.items()}}
    write_json(out / 'paired.json', {"planSha256": plan_sha, "summary": summary, "rows": list(rows.values()),
               "fixedCases": fixed_ids, "overviewPages": pages})
    safe(out / 'index.html', exists=False).write_text('\n'.join([
        '<!doctype html><meta charset="utf-8"><title>Sibling fill review</title>',
        '<style>body{font:16px system-ui;margin:24px;background:#edf0f5;color:#181c28}'
        'section{background:white;margin:24px 0;padding:16px}img{width:180px;height:auto;display:block}'
        '.photos{display:flex;gap:12px}figure{margin:0}a:focus-visible{outline:3px solid #1457a8}</style>',
        '<h1>Sibling fill review</h1>', *items,
    ]))
    print(summary)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ('batch', 'drafts', 'out'):
        parser.add_argument('--' + name, type=Path, required=True)
    args = parser.parse_args()
    out = safe(args.out, exists=False)
    if not out.is_relative_to(Path.cwd() / '.tmp'):
        raise ValueError('Write review assets to a fresh .tmp directory in the current worktree')
    review(safe(args.batch), safe(args.drafts), out)


if __name__ == '__main__':
    main()
