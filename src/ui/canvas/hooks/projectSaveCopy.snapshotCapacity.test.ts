import { describe, expect, it } from 'vitest';
import { SNAPSHOT_CAPACITY_COPY } from './projectSaveCopy';
import type { PlatformHost } from '@/lib/platform/host/platformHost';

describe('snapshot capacity copy', () => {
  it('names the renamed button', () => {
    expect(SNAPSHOT_CAPACITY_COPY.offerFlattened).toContain('Save Flattened to continue');
    expect(SNAPSHOT_CAPACITY_COPY.offerFlattened).not.toContain('Snapshot to continue');
  });
  it('does not blame a browser on desktop', () => {
    const desktop = { window: null, files: {} } as unknown as PlatformHost;
    expect(SNAPSHOT_CAPACITY_COPY.storageUnavailable(desktop)).not.toContain('browser');
    const web = { window: null } as unknown as PlatformHost;
    expect(SNAPSHOT_CAPACITY_COPY.storageUnavailable(web)).toContain('in this browser');
  });
});
