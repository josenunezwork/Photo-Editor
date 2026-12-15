import { expect, it } from 'vitest';
import type { ProjectChange } from '@/lib/library/projectChangeUndo';
import { newestProjectChange, projectChangeHeld, recordProjectChange, retireProjectChange } from './projectChangeOrder';

const change = (projectId: string, photos = 1, createdAt = 1): ProjectChange => ({ projectId, createdAt, field: 'rating',
  changes: Array.from({ length: photos }, (_, index) => ({ id: `p${index}`, before: null, after: 1 })) });
const record = (...args: Parameters<typeof change>) => { const entry = change(...args); recordProjectChange(entry); return entry; };

it('keeps the newest 100 changes of a project, whatever other projects hold', () => {
  const other = record('cap-other');
  const all = Array.from({ length: 101 }, () => record('cap'));
  expect(all.map(projectChangeHeld)).toEqual([false, ...Array<boolean>(100).fill(true)]);
  expect(projectChangeHeld(other)).toBe(true);
  expect(newestProjectChange('cap', 1)).toBe(all[100]);
  retireProjectChange(all[100]!);
  expect(newestProjectChange('cap', 1)).toBe(all[99]);
});

it('drops the oldest changes of any project once 100,000 photo values are held, but never the one just made', () => {
  const old = record('memory-old', 5_000);
  const large = Array.from({ length: 20 }, () => record('memory', 5_000));
  expect(projectChangeHeld(old)).toBe(false);
  expect(large.every(projectChangeHeld)).toBe(true);
  const huge = record('memory', 150_000);
  expect(large.some(projectChangeHeld)).toBe(false);
  expect(newestProjectChange('memory', 1)).toBe(huge);
});

it('never offers a change to a project that replaced another under the same id, and drops the old ones on the next write', () => {
  const first = record('replaced');
  expect(newestProjectChange('replaced', 2)).toBeNull();
  const second = record('replaced', 1, 2);
  expect(newestProjectChange('replaced', 2)).toBe(second);
  expect(projectChangeHeld(first)).toBe(false);
});
