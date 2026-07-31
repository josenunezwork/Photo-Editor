import { describe, expect, it } from 'vitest';

import {
  createOpenAiAutomationVisionGrid,
  openAiAutomationVisionGridProviderMetadata,
} from './visionGrid';

describe('OpenAI automation vision grid', () => {
  it('describes a stable 6 by 6 A1 through F6 planning-image grid', () => {
    const grid = createOpenAiAutomationVisionGrid(1200, 600);

    expect(grid).toMatchObject({
      columns: 6,
      coordinateSystem: 'normalized-planning-image-v1',
      height: 600,
      rows: 6,
      width: 1200,
    });
    expect(grid.cells).toHaveLength(36);
    expect(grid.cells[0]).toEqual({
      column: 0,
      id: 'A1',
      normalized: { height: 1 / 6, width: 1 / 6, x: 0, y: 0 },
      row: 0,
    });
    expect(grid.cells[grid.cells.length - 1]).toEqual({
      column: 5,
      id: 'F6',
      normalized: { height: 1 / 6, width: 1 / 6, x: 5 / 6, y: 5 / 6 },
      row: 5,
    });
  });

  it('keeps the adaptive 461 by 288 derivative metadata at its local coordinate boundary', () => {
    const grid = createOpenAiAutomationVisionGrid(461, 288);

    expect(openAiAutomationVisionGridProviderMetadata(grid)).toMatchObject({
      coordinateSystem: 'normalized-planning-image-v1',
      height: 288,
      width: 461,
    });
    expect(grid.cells[grid.cells.length - 1]).toMatchObject({
      id: 'F6',
      normalized: { height: 1 / 6, width: 1 / 6, x: 5 / 6, y: 5 / 6 },
    });
  });

  it('keeps per-cell planning geometry local when serializing provider metadata', () => {
    const grid = createOpenAiAutomationVisionGrid(1200, 600);
    const metadata = openAiAutomationVisionGridProviderMetadata(grid);

    expect(metadata).toEqual({
      columns: 6,
      coordinateSystem: 'normalized-planning-image-v1',
      height: 600,
      labelRange: 'A1-F6',
      rows: 6,
      transferableCoordinates: false,
      width: 1200,
    });
    expect(JSON.stringify(metadata)).not.toMatch(/\"cells\"|\"normalized\"|\"x\"|\"y\"|\"column\"|\"row\"/);
  });

  it('removes 4,949 serialized characters from a full six-by-six grid', () => {
    const grid = createOpenAiAutomationVisionGrid(1200, 600);
    const fullGridCharacters = JSON.stringify(grid).length;
    const providerMetadataCharacters = JSON.stringify(openAiAutomationVisionGridProviderMetadata(grid)).length;

    expect(fullGridCharacters - providerMetadataCharacters).toBe(4_949);
  });
});
