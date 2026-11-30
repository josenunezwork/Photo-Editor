import { describe, expect, it } from 'vitest';
import { attackGrid, auditNeighbourRung, hasNeighbourViolation, sampleCell, type NeighbourCase } from './neighbourAttackHarness';

const oddSelection: NeighbourCase = {
  id: 'half-covered-working-column',
  frame(grid) {
    const size = attackGrid(grid, { width: 100, height: 100 });
    const area = size.width * size.height;
    const permission = Uint8Array.from({ length: area }, (_, i) => {
      const x = i % size.width;
      if (grid === 'preview') return x === 40 ? 128 : x < 40 ? 255 : 0;
      return x < 81 ? 255 : 0;
    });
    return {
      before: { ...size, data: new Uint8Array(area * 4).fill(128) },
      permission,
      protected: new Uint8Array(area),
      target: new Uint8Array(area).fill(255),
    };
  },
};

describe('neighbour pixel oracle', () => {
  it('catches a projected half-pixel selection leak and records exact coordinates', async () => {
    const rows = await auditNeighbourRung([oddSelection], (fixture, grid) => {
      const { before } = fixture.frame(grid);
      const workingPermission = fixture.frame('preview').permission;
      for (let x = 0; x < before.width; x++) {
        if (workingPermission[sampleCell(x, before.width, 100)]) before.data[x * 4] = 170;
      }
      return { after: before, route: 'working-only-permission' };
    });
    expect(rows.map(row => row.counts.excluded)).toEqual([0, 1, 1]);
    expect(rows[2]?.pixels.excluded).toEqual([[0, 81, 82]]);
  });

  it('accepts native permission while still requiring an observable edit and detecting one alpha change', async () => {
    const rows = await auditNeighbourRung([oddSelection], (fixture, grid) => {
      const { before, permission } = fixture.frame(grid);
      for (let x = 0; x < before.width; x++) if (permission[x]) before.data[x * 4] = 170;
      if (grid === 'keep-odd') before.data[3] = 127;
      return { after: before, route: 'exact-permission' };
    });
    expect(rows.map(row => row.counts.edited)).toEqual([41, 81, 81]);
    expect(rows.map(hasNeighbourViolation)).toEqual([false, false, true]);
    expect(rows[2]?.pixels.alpha).toEqual([[0, 0, 1]]);
  });
});
