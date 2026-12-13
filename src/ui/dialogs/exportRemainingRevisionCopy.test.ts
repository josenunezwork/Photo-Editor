import { describe, expect, it } from 'vitest';
import { EXPORT_REMAINING_REVISION_COPY as COPY } from './exportRemainingRevisionCopy';

describe('exportRemainingRevisionCopy', () => {
  it('uses the plain action label everywhere it is named', () => {
    expect(COPY.action).toBe('Export the Rest with New Settings');
    expect(COPY.hint).toContain(COPY.action);
    expect(JSON.stringify(COPY)).not.toContain('Revised');
  });
  it('says which files use the new settings', () => {
    expect(COPY.hint).toMatch(/not yet exported use the new/);
    expect(COPY.hint).toMatch(/requested or skipped keep their old settings/);
  });
  it('keeps the duplicate warning and the existing button names', () => {
    expect(COPY.uncertain).toContain('Continue Without This File');
    expect(COPY.uncertain).toContain('Export Remaining');
    expect(COPY.uncertain).toMatch(/may download a duplicate/);
  });
});
