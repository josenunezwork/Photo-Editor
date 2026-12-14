import { describe, expect, it } from 'vitest';
import { formatBytes } from '@/lib/document/documentStats';
import { formatSnapshotSpaceExhaustedMessage } from './projectDocuments';

const INTERNAL_WORDS = /headroom|snapshot|Library|browser storage|0 B/i;

describe('formatSnapshotSpaceExhaustedMessage', () => {
  it('names an action when nothing in Projects can be freed', () => {
    const message = formatSnapshotSpaceExhaustedMessage(10e6, 2e6, 0);
    expect(message).not.toMatch(INTERNAL_WORDS);
    expect(message).toContain(`needs ${formatBytes(8e6)} more`);
    expect(message).toContain('Save Project As');
    expect(message).toContain('Free space on this device');
  });

  it('points to older saved versions when they can be removed', () => {
    const message = formatSnapshotSpaceExhaustedMessage(10e6, 2e6, 30e6, 12e6);
    expect(message).not.toMatch(INTERNAL_WORDS);
    expect(message).toContain(`Remove older saved versions in Projects to free up to ${formatBytes(12e6)}.`);
  });

  it('points to Projects when only current photos hold removable space', () => {
    const message = formatSnapshotSpaceExhaustedMessage(10e6, 2e6, 30e6, 0);
    expect(message).not.toMatch(INTERNAL_WORDS);
    expect(message).toContain(`free up to ${formatBytes(30e6)}.`);
    expect(message).toContain('Projects');
  });
});
