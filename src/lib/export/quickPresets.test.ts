// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  defaultExportPaper, EXPORT_PAPERS, fillsPaper, lastExportOfKind, loadLastExportMetadata, loadLastExportPreset, loadQuickExportPresets, ofSizes, orderedExportPapers, paperScale, QUICK_EXPORT_PRESETS,
  quickExportScale, saveLastExportPreset, saveQuickExportPreset,
} from './quickPresets';
import { photoProject } from './photoProject';
import { sizeExports } from './sizeExports';

const noProject = photoProject.of;
afterEach(() => { photoProject.of = noProject; vi.unstubAllGlobals(); localStorage.clear(); vi.restoreAllMocks(); });
describe('quick export presets', () => {
  it('never sends a photo of one project out as a photo of another project went', () => {
    photoProject.of = id => ({ 'elm-1': 'elm', 'elm-2': 'elm', 'birch-1': 'birch' })[id];
    const last = { ...QUICK_EXPORT_PRESETS[0]!, id: 'last-used' };
    saveLastExportPreset({ ...last, quality: 0.5 }, undefined, 'elm-1', { seeThrough: true });
    expect(loadLastExportPreset('elm-2')?.quality).toBe(0.5);
    expect(loadLastExportPreset('birch-1')).toBeNull();
    expect([lastExportOfKind(true, 'elm-2')?.quality, lastExportOfKind(true, 'birch-1'), lastExportOfKind(true, 'no-project')]).toEqual([0.5, null, null]);
    expect(loadLastExportPreset('no-project')).toBeNull();
    // A photo keeps its own way out when it is saved into a project afterwards.
    saveLastExportPreset({ ...last, quality: 0.7 }, undefined, 'loose');
    photoProject.of = () => 'cedar';
    expect(loadLastExportPreset('loose')?.quality).toBe(0.7);
  });
  it('offers the six destinations and adapts sizes to the current photograph', () => {
    expect(loadQuickExportPresets()).toHaveLength(6);
    expect(quickExportScale(QUICK_EXPORT_PRESETS[0]!, 6000, 4000)).toBe(2048 / 6000);
    expect(quickExportScale(QUICK_EXPORT_PRESETS[1]!, 4000, 6000)).toBe(2000 / 6000);
    expect(quickExportScale(QUICK_EXPORT_PRESETS[2]!, 6000, 4000)).toBe(1);
  });
  it('fits photos within the Web limit while retaining the Shop square scale', () => {
    expect(quickExportScale(QUICK_EXPORT_PRESETS[0]!, 525, 639)).toBe(1);
    expect(quickExportScale(QUICK_EXPORT_PRESETS[0]!, 2048, 1024)).toBe(1);
    expect(quickExportScale(QUICK_EXPORT_PRESETS[1]!, 525, 639)).toBe(2000 / 639);
  });
  it('tells 13 × 18 cm from 5 × 7 inches, and which paper a photo fills to its edges', () => {
    expect(3508 * paperScale(3508, 2533, 'photo-13-18')).toBeCloseTo(18 / 2.54 * 300);
    expect(fillsPaper(3508, 2533, 'photo-13-18')).toBe(true);
    expect(fillsPaper(2533, 3508, 'photo-13-18')).toBe(true);
    expect(fillsPaper(3508, 2533, 'photo-5-7')).toBe(false);
    expect(fillsPaper(3500, 2500, 'photo-13-18')).toBe(false);
  });
  it('keeps edits and last successful export separately in local storage', () => {
    const edited = { ...QUICK_EXPORT_PRESETS[0]!, quality: .73, size: { kind: 'long-edge', pixels: 1600 } as const };
    expect(saveQuickExportPreset(edited)).toBe(true);
    expect(loadQuickExportPresets()[0]).toEqual(edited);
    expect(loadLastExportPreset()).toBeNull();
    saveLastExportPreset(edited);
    expect(loadLastExportPreset()).toEqual(edited);
  });
  it('loads a legacy override without its authored metadata and uses the effective opaque matte', () => {
    const original = QUICK_EXPORT_PRESETS.find((preset) => preset.id === 'png')!;
    localStorage.setItem('gimpshop:export-quick-presets:v1', JSON.stringify([{
      ...original, format: 'jpeg', metadata: { author: 'Earlier photo author' },
    }]));

    const loaded = loadQuickExportPresets().find((preset) => preset.id === original.id);
    expect(loaded).toEqual({ ...original, format: 'jpeg', background: 'white' });
  });

  it.each([.5, 1.25])('round-trips a deliberate %s scale without rebasing it to pixels', (value) => {
    const preset = { ...QUICK_EXPORT_PRESETS[0]!, size: { kind: 'scale', value } as const };
    expect(saveQuickExportPreset(preset)).toBe(true);
    expect(saveLastExportPreset(preset)).toBe(true);
    expect(quickExportScale(loadQuickExportPresets()[0]!, 800, 528)).toBe(value);
    expect(quickExportScale(loadLastExportPreset()!, 320, 320)).toBe(value);
  });
  it('persists reusable settings and remembers authored values only for the exporting document', () => {
    const settings = { ...QUICK_EXPORT_PRESETS[2]!, metadataPolicy: 'keep' as const };
    const owner = { documentId: 'photo-a', replacementEpoch: 7 };
    const values = { author: 'Current author', copyright: 'Current rights', description: 'Current description' };

    expect(saveLastExportPreset(settings, { ...owner, values })).toBe(true);
    expect(JSON.parse(localStorage.getItem('gimpshop:export-last-used:v1')!)).toEqual(settings);
    expect(loadLastExportMetadata(owner)).toEqual(values);
    expect(loadLastExportMetadata({ ...owner, documentId: 'photo-b' })).toBeUndefined();
    expect(loadLastExportMetadata({ ...owner, replacementEpoch: 8 })).toBeUndefined();

    expect(saveLastExportPreset(settings)).toBe(true);
    expect(loadLastExportMetadata(owner)).toBeUndefined();
  });
  it('sends each photo out as it last went out, whatever another photo did in between', () => {
    const print = { ...QUICK_EXPORT_PRESETS[3]!, fileName: 'poster.jpg' }, web = { ...QUICK_EXPORT_PRESETS[0]!, fileName: 'square.jpg' };
    saveLastExportPreset(print, undefined, 'poster');
    saveLastExportPreset(web, undefined, 'square');
    expect(loadLastExportPreset('poster')).toEqual(print);
    expect(loadLastExportPreset('square')).toEqual(web);
    expect(loadLastExportPreset('new photo')).toEqual(web);
    // A size of a picture is known by the id in its file, also when that is opened again as another document.
    ofSizes.exports = { ...sizeExports((id) => (id.startsWith('story') ? 'size-story' : undefined)), sendAll: () => Promise.resolve(false), Button: () => null };
    saveLastExportPreset({ ...print, withSizes: true }, undefined, 'story');
    saveLastExportPreset(web, undefined, 'square');
    expect(loadLastExportPreset('story, opened again')).toEqual({ ...print, withSizes: true });
    ofSizes.exports = null;
  });
  it('keeps legacy named preset settings without reading or resaving authored values', () => {
    const settings = { ...QUICK_EXPORT_PRESETS[0]!, quality: .73 };
    const legacy = { ...settings, metadata: { author: 'Previous author' } };
    const key = 'gimpshop:export-quick-presets:v1';
    localStorage.setItem(key, JSON.stringify([legacy]));

    expect(loadQuickExportPresets()[0]).toEqual(settings);
    expect(saveQuickExportPreset(legacy)).toBe(true);
    expect(JSON.parse(localStorage.getItem(key)!)[0]).toEqual(settings);
  });
  it('ignores corrupt storage and refuses unbounded dimensions', () => {
    localStorage.setItem('gimpshop:export-quick-presets:v1', '{');
    expect(loadQuickExportPresets()).toEqual(QUICK_EXPORT_PRESETS);
    expect(saveQuickExportPreset({ ...QUICK_EXPORT_PRESETS[0]!, size: { kind: 'square', pixels: Infinity } })).toBe(false);
    expect(saveLastExportPreset({ ...QUICK_EXPORT_PRESETS[0]!, size: { kind: 'scale', value: 9 } })).toBe(false);
    localStorage.setItem('gimpshop:export-last-used:v1', JSON.stringify({ ...QUICK_EXPORT_PRESETS[0], quality: 9 }));
    expect(loadLastExportPreset()).toBeNull();
  });
  it('keeps exporting usable when local storage is blocked', () => {
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => { throw new Error('blocked'); } });
    expect(saveQuickExportPreset(QUICK_EXPORT_PRESETS[0]!)).toBe(false);
  });
  it('orders papers and picks the default paper by region while keeping all paper ids intact', () => {
    for (const tag of ['en-US', 'en-CA', 'fr-CA', 'es-MX', 'en-PH', 'es-CL', 'es-CO', 'es-VE', 'es-CR', 'es-PA']) {
      expect(defaultExportPaper(tag), tag).toBe('letter');
    }
    for (const tag of ['en-GB', 'de-DE', 'fr-FR', 'ja-JP', 'es-ES', 'en-AU', 'en', '']) {
      expect(defaultExportPaper(tag), tag).toBe('a4');
    }
    expect(orderedExportPapers('en-US')).toEqual([
      'letter', 'photo-4-6', 'photo-5-7', 'photo-8-10', 'photo-10-15', 'photo-13-18', 'a5', 'a4', 'a3',
    ]);
    expect(orderedExportPapers('en-GB')).toEqual(Object.keys(EXPORT_PAPERS));
  });
});
