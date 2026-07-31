import { describe, expect, it } from 'vitest';

import type { LibraryProject } from './types';
import {
  TILE_MAINTENANCE_ID_PREFIX,
  collectProjectTileIds,
  createTileMaintenanceRecord,
  decodeTileMaintenanceRecord,
  tileMaintenanceId,
  tileRetryDelayMs,
} from './tileIntegrity';

describe('tileIntegrity pure contracts', () => {
  it('collects both snapshot heads and every version id exactly once', () => {
    const project: LibraryProject = {
      id: 'p',
      name: 'P',
      createdAt: 1,
      updatedAt: 1,
      documents: [
        {
          id: 'd',
          title: 'D',
          width: 1,
          height: 1,
          layerCount: 1,
          thumbnail: null,
          addedAt: 1,
          source: { kind: 'snapshot', tileDocumentId: 'head' },
          versions: [
            { id: 'v1', tileDocumentId: 'version', savedAt: 1, estimatedBytes: 4, revisionAtSave: 1 },
            { id: 'v2', tileDocumentId: 'head', savedAt: 2, estimatedBytes: 4, revisionAtSave: 2 },
          ],
        },
      ],
    };
    expect([...collectProjectTileIds(project)].sort()).toEqual(['head', 'version']);
  });

  it('round-trips valid rows and rejects mismatched keys or illegal lease shapes', () => {
    const record = createTileMaintenanceRecord('tile-a', 'candidate', 'project-delete', 10, 20);
    expect(decodeTileMaintenanceRecord(record)).toEqual(record);
    expect(record.id).toBe(`${TILE_MAINTENANCE_ID_PREFIX}tile-a`);
    expect(decodeTileMaintenanceRecord({ ...record, id: tileMaintenanceId('tile-b') })).toBeNull();
    expect(decodeTileMaintenanceRecord({ ...record, unexpected: true })).toBeNull();
    expect(decodeTileMaintenanceRecord({ ...record, leaseOwner: 'worker' })).toBeNull();
    expect(decodeTileMaintenanceRecord({ ...record, phase: 'deleting', leaseOwner: 'worker' })).toBeNull();
    expect(decodeTileMaintenanceRecord({ ...record, phase: 'deleting', leaseOwner: 'worker', expiresAt: 30 }))
      .toMatchObject({ phase: 'deleting', expiresAt: 30 });
  });

  it('caps exponential retry delay at one hour', () => {
    expect(tileRetryDelayMs(0)).toBe(60_000);
    expect(tileRetryDelayMs(1)).toBe(120_000);
    expect(tileRetryDelayMs(99)).toBe(3_600_000);
  });
});
