import { expect, it } from 'vitest';

import { OVERSIZED_FILE_COPY, oversizedFileReview } from './oversizedFileCopy';

type Plan = Parameters<typeof oversizedFileReview>[0];
const picture = (name: string, outcome: Plan['pictures'][number]['outcome']): Plan['pictures'][number] => ({
  layerId: name, name, outcome, from: { w: 8000, h: 6000 }, to: { w: 4000, h: 3000 }, factor: 2, raster: null, mask: null,
});
const plan = {
  document: { name: 'poster copy', layers: Array.from({ length: 6 }) },
  pictures: [picture('Sky', 'full'), picture('Lake', 'reduced'), picture('n'.repeat(60), 'empty'), picture('Levels', 'mask-left-out')],
  selectionLeftOut: true, mayBeTooLargeToSave: true, editingChangesSize: true, warning: null,
} as unknown as Plan;

it('names every layer that changed, after what concerns the whole copy', () => {
  const { facts, reason } = oversizedFileReview(plan, { code: 'compressed-file-limit', actual: 1.3 * 1024 ** 3, limit: 512 * 1024 ** 2 });
  expect(reason).toBe('The file is 1.3 GB, above the 512 MB limit.');
  expect(facts.map(({ label, value }) => value ? `${label}: ${value}` : label)).toEqual([
    '3 layers unchanged',
    'May be too large to save as one project file. Image Size makes it smaller',
    'Text and shapes on reduced layers change size if you edit them',
    'Selection: Left out',
    'Lake: Reduced to 4000 × 3000 px',
    `${'n'.repeat(20)}…${'n'.repeat(19)}: Left empty`,
    'Levels: Without its mask',
  ]);
});

it('gives only the limit when the reader stopped before it knew the whole size', () => {
  expect(oversizedFileReview(plan, { code: 'total-expanded-limit', actual: 1.1 * 1024 ** 3, limit: 1024 ** 3 }).reason).toBe('Unpacked, it is over the 1.0 GB limit.');
});

it('sums the result up in one line', () => {
  expect(OVERSIZED_FILE_COPY.opened(plan)).toBe(
    'Opened “poster copy”: 3 layers unchanged, 1 smaller, 1 left empty, 1 without its mask, the selection left out. It isn’t saved yet.',
  );
});
