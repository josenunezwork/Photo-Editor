import { describe, expect, it } from 'vitest';
import { PROJECT_METHOD_NEED_CHECK_GROUPS } from './projectMethodsCopy';
import { largerOriginalsCsvFileName } from './FindLargerOriginalsDialog';
import { projectMethodCheckListName } from './projectMethodCheckListName';
import type { ProjectMethodNeedCheckGroupKind } from './projectMethodNeedCheckModel';

const kinds = [...Object.keys(PROJECT_METHOD_NEED_CHECK_GROUPS), 'storage-full'] as ProjectMethodNeedCheckGroupKind[];
const SAFE = /^[a-z0-9]+(-[a-z0-9]+)*-check-list(-[a-z0-9]+(-[a-z0-9]+)*)?\.csv$/;

describe('projectMethodCheckListName', () => {
  it('names the full list and one group for a plain project', () => {
    expect(projectMethodCheckListName('Shop')).toBe('shop-check-list.csv');
    expect(projectMethodCheckListName('Shop', { kind: 'would-enlarge' })).toBe('shop-check-list-would-enlarge.csv');
  });
  it('keeps typed text safe', () => {
    for (const name of ['My  Shop é', '../../etc/passwd', 'a\\b/c', '..', 'say "hi"\n\u0000x', 'x'.repeat(200), '日本']) {
      const out = projectMethodCheckListName(name, { kind: 'would-enlarge' });
      expect(out).toMatch(SAFE);
      expect(out).not.toMatch(/\.\./);
      expect(projectMethodCheckListName(name)).toMatch(SAFE);
    }
    expect(projectMethodCheckListName('x'.repeat(200))).toBe(`${'x'.repeat(48)}-check-list.csv`);
  });
  it('uses project for an empty or all-symbol name', () => {
    for (const name of ['', '   ', '../..', '"\\/']) expect(projectMethodCheckListName(name)).toBe('project-check-list.csv');
  });
  it('gives every group kind a distinct non-empty reason', () => {
    const names = kinds.map(kind => projectMethodCheckListName('Shop', { kind }));
    expect(new Set(names).size).toBe(kinds.length);
    for (const name of names) expect(name).not.toBe('shop-check-list.csv');
  });
  it('falls back to the full list for a kind with no usable text', () => {
    expect(projectMethodCheckListName('Shop', { kind: '' as ProjectMethodNeedCheckGroupKind })).toBe('shop-check-list.csv');
  });
  it('builds the project part like the larger-originals name', () => {
    for (const name of ['Shop', 'My  Shop é', '', 'x'.repeat(200), '../a']) {
      expect(largerOriginalsCsvFileName(name)).toBe(`${projectMethodCheckListName(name).replace('-check-list.csv', '')}-larger-originals.csv`);
    }
  });
});
