// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { loadExportFlowSettings, saveExportFlowSettings } from './exportFlowSettings';

afterEach(() => localStorage.clear());
describe('per-format export settings', () => {
  it('remembers settings separately for each format', () => {
    const jpeg = { quality: .8, scale: .5, background: 'white', metadataPolicy: 'strip-all' } as const;
    const png = { quality: 1, scale: 1, background: 'transparent', metadataPolicy: 'keep' } as const;
    saveExportFlowSettings('jpeg', jpeg); saveExportFlowSettings('png', png);
    expect(loadExportFlowSettings('jpeg')).toEqual(jpeg);
    expect(loadExportFlowSettings('png')).toEqual(png);
    expect(loadExportFlowSettings('webp')).toBeNull();
  });
  it('ignores corrupt and out-of-range settings', () => {
    localStorage.setItem('gimpshop:export-last:jpeg', '{');
    expect(loadExportFlowSettings('jpeg')).toBeNull();
    localStorage.setItem('gimpshop:export-last:jpeg', JSON.stringify({ quality: 2, scale: 1, background: 'white', metadataPolicy: 'keep' }));
    expect(loadExportFlowSettings('jpeg')).toBeNull();
  });
});
