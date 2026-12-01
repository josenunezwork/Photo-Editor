"""Rebuild the development mask bank from the catalogue and retained source identities."""
import argparse
import json
from pathlib import Path

from cohortMaskBatch import prepare
from cohortText import child, digest, safe, write_json


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ('input', 'out', 'measured', 'sibling', 'fixed'):
        parser.add_argument(f'--{name}', type=Path, required=True)
    args = parser.parse_args()
    root = safe(args.input)
    if root.parts[-2:] != ('catalogue-full', 'mailboxes'):
        raise ValueError('Use the named development mailbox catalogue.')
    out = safe(args.out, exists=False)
    if not out.is_relative_to(Path.cwd().resolve()):
        raise ValueError('Write the bank in the current worktree.')
    measured = json.loads(safe(args.measured).read_text())['catalogue']['perPhoto']
    sibling = json.loads(safe(args.sibling).read_text())
    fixed = json.loads(safe(args.fixed).read_text())
    by_file = {row['path']: row for row in measured}
    by_id = {row['id']: row for row in sibling['rows']}
    fixed_rows = [row for group in fixed['reviewCases'].values() for row in group]
    if (len(measured) != len(by_file) or len(by_file) != 275 or len(by_id) != 275
            or fixed['maskPlanSha256'] != sibling['planSha256'] or len(fixed_rows) != 48
            or any(by_id[row['id']]['sourceSha256'] != row['sourceSha256'] for row in fixed_rows)):
        raise ValueError('Expected the 275 unique development identities.')
    manifest = child(root, 'manifest.jsonl')
    census = []
    for line in manifest.read_text().splitlines():
        item = json.loads(line)
        path = child(root, item['filename'])
        row = by_file.get(path.name)
        marks = {}
        if row:
            if item['sha256'] != row['sha'] or item['pixelSize'] != [row['width'], row['height']]:
                raise ValueError('Listing metadata disagrees with the retained source.')
            box = [edge / size for edge, size in zip(row['case']['seedBox'], item['pixelSize'] * 2)]
            marks[row['artwork']] = {'box': box}
        census.append({'sourceName': path.name, 'sha256': item['sha256'], 'pixelSize': item['pixelSize'],
                       'marks': marks, 'productHandles': item['productHandles']})
    if len(census) != 794 or not by_file.keys() <= {row['sourceName'] for row in census}:
        raise ValueError('The listing manifest does not cover the frozen input catalogue.')
    census_path = safe(out.with_name(out.name + '-census.json'), exists=False)
    write_json(census_path, census)
    prepare(root, out, census_path, sorted({row['artwork'] for row in measured}))
    rows = json.loads(child(out, 'mask-plan.json').read_text())['rows']
    checked = 0
    mismatches = []
    for row in rows:
        if not row.get('case'):
            continue
        case = row['case']['id']
        old = by_id[case]
        if old['sourceSha256'] != row['sha'] or by_file[row['path']]['case'] != row['case']:
            raise ValueError('Rebuilt case disagrees with the frozen source and seed.')
        if row['reason'] or digest(child(safe(out / 'cases' / case), 'cohort-mask.png').read_bytes()) != old['maskSha256']:
            mismatches.append(case)
        checked += 1
    receipt = {'checked': checked, 'maskMismatches': mismatches, 'planSha256': digest(child(out, 'mask-plan.json').read_bytes())}
    write_json(out / 'rebuild.json', receipt)
    print(json.dumps(receipt))
    if checked != 275 or mismatches:
        raise ValueError('Could not reproduce the frozen set of cohort masks.')
    write_json(out / 'fixed-review.json', {**fixed, 'maskPlanSha256': receipt['planSha256']})


if __name__ == '__main__':
    main()
