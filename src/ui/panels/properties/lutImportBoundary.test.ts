import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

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
});
