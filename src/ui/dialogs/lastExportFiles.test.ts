// @vitest-environment jsdom
import { afterEach, expect, it } from 'vitest';
import { photoProject } from '@/lib/export/photoProject';
import { QUICK_EXPORT_PRESETS, saveLastExportPreset } from '@/lib/export/quickPresets';
import { openingExportPreset } from './lastExportFiles';

const noProject = photoProject.of;
afterEach(() => { photoProject.of = noProject; localStorage.clear(); });

it('opens a see-through photo as the last one of its own project went, never as one of another project', () => {
  photoProject.of = id => ({ 'elm-1': 'elm', 'elm-2': 'elm', 'elm-3': 'elm', 'birch-1': 'birch' })[id];
  const last = { ...QUICK_EXPORT_PRESETS[0]!, id: 'last-used' };
  saveLastExportPreset({ ...last, format: 'webp', background: 'transparent', quality: 0.5 }, undefined, 'elm-1', { seeThrough: true });
  saveLastExportPreset({ ...last, quality: 0.6 }, undefined, 'elm-2', { seeThrough: false });
  const opens = (id: string, seeThrough: boolean) => {
    const preset = openingExportPreset(id, seeThrough, QUICK_EXPORT_PRESETS)!;
    return [preset.id, preset.format, preset.quality];
  };
  expect(opens('elm-3', true)).toEqual(['last-used', 'webp', 0.5]);
  expect(opens('elm-3', false)).toEqual(['last-used', last.format, 0.6]);
  for (const other of ['birch-1', 'loose']) {
    expect(opens(other, true).slice(0, 2)).toEqual(['png', 'png']);
    expect(opens(other, false)[0]).toBe('jpeg');
  }
});
