import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';

import { CUBE_LUT_MAX_BYTES } from '@/lib/pixelOps/lutCube';
import { importLocalLutAsset } from './lutImport';

const PROPERTIES_PANEL = readFileSync(fileURLToPath(new URL('../PropertiesPanel.tsx', import.meta.url)), 'utf8');
const IMPORTER = readFileSync(fileURLToPath(new URL('./lutImport.ts', import.meta.url)), 'utf8');

describe('local LUT import boundary', () => {
  it('keeps parsing behind the person-selected file handler', () => {
    expect(PROPERTIES_PANEL).not.toContain("from '@/lib/pixelOps/lutCube'");
    expect(PROPERTIES_PANEL).toContain("import('./properties/lutImport')");
    expect(IMPORTER).toContain("from '@/lib/pixelOps/lutCube'");
    expect(IMPORTER).not.toContain('fetch(');
    expect(IMPORTER).not.toContain('provider');
  });

  it('rejects oversized .cube files before reading file.text() and still imports valid .cube files', async () => {
    const text = vi.fn<() => Promise<string>>();
    const oversized = { size: CUBE_LUT_MAX_BYTES + 1, text } as unknown as File;

    await expect(importLocalLutAsset(oversized, 'lut-big')).rejects.toThrow('LUT text is empty or exceeds the 2 MiB limit.');
    expect(text).not.toHaveBeenCalled();

    const validCube = [
      'TITLE "Identity"',
      'LUT_3D_SIZE 2',
      '0 0 0',
      '1 0 0',
      '0 1 0',
      '1 1 0',
      '0 0 1',
      '1 0 1',
      '0 1 1',
      '1 1 1',
    ].join('\n');
    const validFile = { size: validCube.length, text: async () => validCube } as unknown as File;
    const asset = await importLocalLutAsset(validFile, 'lut-ok');
    expect(asset).toMatchObject({ id: 'lut-ok', title: 'Identity', size: 2 });
  });
});
