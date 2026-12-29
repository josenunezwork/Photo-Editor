import { describe, expect, it } from 'vitest';

import type { LibraryDocumentRef } from '@/lib/library/types';
import { plannedBatchExportOutput } from '@/ui/projects/batch-export-review-lazy/batchExportDimensions';
import { DESTINATION_STARTERS } from './destination';
import { destinationExportSettings, destinationNameClashes, destinationNames, destinationTemplateError, templateWithDate } from './destinationSettings';
import { deliveryReportCsv, type DeliveryReport, type ReportWords } from './deliveryReport';
import { canvasPaddingSides, isTooSmall, needsPadding, photoAccess, preflight } from './preflight';
import { hasVisibleEdgeBand, sampleBorderEdges } from '@/ui/projects/destinations/window/edgeBackgroundCheck';

const now = new Date(2026, 0, 5, 23, 59);
const photo = (id: string, title: string, extra: Partial<LibraryDocumentRef> = {}): LibraryDocumentRef => ({
  id, title, width: 3000, height: 2000, layerCount: 1, thumbnail: null, addedAt: 1, source: { kind: 'snapshot', tileDocumentId: id, fidelity: 'editable' }, ...extra,
} as LibraryDocumentRef);
const named = (nameTemplate: string) => destinationExportSettings({ ...DESTINATION_STARTERS['social-tall'], nameTemplate }, now);
const names = (template: string, photos: readonly LibraryDocumentRef[], universe = photos) =>
  destinationNames(photos, universe, 'Spring', named(template), plannedBatchExportOutput).map(entry => entry.fileName);

describe('a recipe as export settings', () => {
  it('makes every file exactly the canvas, and never enlarges the photo', () => {
    const settings = named('{title}');
    expect(settings).toMatchObject({ canvas: { width: 1080, height: 1350 }, backgroundColor: '#ffffff', sourceChoice: 'edited' });
    expect(plannedBatchExportOutput(3000, 2000, settings)).toMatchObject({
      width: 1080, height: 1350, padToCanvas: { width: 1080, height: 1350 }, resize: { mode: 'pixels', width: 1080, height: 720 }, outcome: 'reduced-and-padded',
    });
    const small = plannedBatchExportOutput(500, 400, settings);
    expect([small.width, small.height, small.resize, small.outcome]).toEqual([1080, 1350, undefined, 'padded']);
    expect(plannedBatchExportOutput(1080, 1350, settings).outcome).toBe('unchanged');
  });

  it('keeps the photo’s own size for full size, and gives PNG no file-size limit', () => {
    expect(destinationExportSettings(DESTINATION_STARTERS.full, now)).toMatchObject({ longEdgePreset: 'full' });
    expect(destinationExportSettings(DESTINATION_STARTERS.full, now)).not.toHaveProperty('backgroundColor');
    expect(destinationExportSettings(DESTINATION_STARTERS.email, now).maxFileKb).toBe(500);
    expect(destinationExportSettings({ ...DESTINATION_STARTERS.email, format: 'png' }, now)).not.toHaveProperty('maxFileKb');
  });

  it('scales portrait photos to an exact width when fitBy is width, without enlarging narrower ones', () => {
    const byWidth = destinationExportSettings({ ...DESTINATION_STARTERS.email, shape: 'fit', fitBy: 'width', longEdge: 2000 }, now);
    const byLong = destinationExportSettings({ ...DESTINATION_STARTERS.email, shape: 'fit', longEdge: 2000 }, now);
    expect(plannedBatchExportOutput(3000, 4000, byWidth)).toMatchObject({ width: 2000, height: 2667, outcome: 'reduced' });
    expect(plannedBatchExportOutput(3000, 4000, byLong)).toMatchObject({ width: 1500, height: 2000, outcome: 'reduced' });
    expect(plannedBatchExportOutput(1600, 2000, byWidth)).toMatchObject({ width: 1600, height: 2000, outcome: 'unchanged' });
  });
});

describe('file names', () => {
  it('fills the date from this device’s day and says which pattern is wrong', () => {
    expect(templateWithDate('{date}-{title}', now)).toBe('2026-01-05-{title}');
    expect(names('{date}_{title}', [photo('a', 'Mug.png')])).toEqual(['2026-01-05_Mug.jpg']);
    expect([destinationTemplateError('{title}-{date}'), destinationTemplateError('{colour}'), destinationTemplateError('{look}')])
      .toEqual([null, { kind: 'unknown-token', token: '{colour}' }, { kind: 'unknown-token', token: '{look}' }]);
  });

  it('gives one photo the name it has in a full export', () => {
    const universe = [photo('a', 'Mug'), photo('b', 'Mug'), photo('c', 'Cup')];
    const all = names('{seq}-{title}', universe);
    expect(names('{seq}-{title}', [universe[2]!], universe)).toEqual([all[2]]);
    expect(names('{title}', [universe[1]!], universe)).toEqual([names('{title}', universe)[1]]);
  });

  it('finds the photos one pattern gives the same name, ignoring case', () => {
    const universe = [photo('a', 'Mug'), photo('b', 'mug'), photo('c', 'Cup')];
    const clashes = (template: string) => destinationNameClashes(universe, 'Spring', named(template), plannedBatchExportOutput);
    expect(clashes('{title}')).toEqual([{ name: 'Mug.jpg', photoIds: ['a', 'b'] }]);
    expect(clashes('sale')).toMatchObject([{ photoIds: ['a', 'b', 'c'] }]);
    expect(clashes('{title}-{seq}')).toEqual([]);
    expect(clashes('{sku}-{position}')).toEqual([]);
  });
});

describe('before an export', () => {
  const recipe = DESTINATION_STARTERS['social-square'];
  it('calls a photo too small only when neither side reaches the size, or narrower than Width', () => {
    expect(isTooSmall(photo('a', 'A', { width: 800, height: 600 }), recipe)).toBe(true);
    expect(isTooSmall(photo('a', 'A', { width: 1080, height: 600 }), recipe)).toBe(false);
    expect(isTooSmall(photo('a', 'A', { width: 10, height: 10 }), DESTINATION_STARTERS.full)).toBe(false);
    expect(isTooSmall(photo('a', 'A', { width: 1600, height: 2000 }), { ...DESTINATION_STARTERS.email, longEdge: 2000 })).toBe(false);
    expect(isTooSmall(photo('a', 'A', { width: 1600, height: 2000 }), { ...DESTINATION_STARTERS.email, longEdge: 2000, fitBy: 'width' })).toBe(true);
    expect(isTooSmall(photo('a', 'A', { width: 2000, height: 2500 }), { ...DESTINATION_STARTERS.email, longEdge: 2000, fitBy: 'width' })).toBe(false);
    expect(needsPadding(photo('a', 'A', { width: 3001, height: 3000 }), recipe)).toBe(false);
    expect(needsPadding(photo('a', 'A'), recipe)).toBe(true);
  });

  it('flags padded photos whose light edge differs from the chosen background (e.g. #f8f8f6 beside #ffffff)', () => {
    const fill = (r: number, g: number, b: number, a = 255) => {
      const data = new Uint8Array(16 * 16 * 4);
      for (let i = 0; i < data.length; i += 4) { data[i] = r; data[i + 1] = g; data[i + 2] = b; data[i + 3] = a; }
      return sampleBorderEdges(16, 16, data);
    };
    const portrait = photo('p', 'P', { width: 1200, height: 1600 });
    const square = { ...DESTINATION_STARTERS.marketplace, width: 1600, height: 1600, background: '#ffffff' };
    const sides = canvasPaddingSides(portrait, square);
    expect(sides).toEqual({ horizontal: true, vertical: false });
    expect(hasVisibleEdgeBand(fill(248, 248, 246), sides, '#ffffff')).toBe(true);
    expect(hasVisibleEdgeBand(fill(255, 255, 255), sides, '#ffffff')).toBe(false);
    expect(hasVisibleEdgeBand(fill(248, 248, 246), sides, '#f8f8f6')).toBe(false);
    expect(hasVisibleEdgeBand(fill(32, 32, 32), sides, '#ffffff')).toBe(false);
    expect(hasVisibleEdgeBand(fill(248, 248, 246, 0), sides, '#ffffff')).toBe(false);
    const checked = preflight({
      recipe: square, wanted: [portrait], elsewhere: [], decisions: { lookStates: new Map(), fixKinds: new Map() },
      unsavedIds: new Set(), access: new Map(), edgeBandIds: new Set(['p']),
    });
    expect(checked.checks).toContainEqual({ id: 'edge-band', photoIds: ['p'], blocks: false });
  });

  it('holds back drafts, photos left out and unreadable files, and lets the rest go with a note', () => {
    const wanted = [photo('draft', 'D'), photo('out', 'X'), photo('gone', 'G'), photo('small', 'S', { width: 300, height: 300 }), photo('open', 'O', { width: 2000, height: 2000 })];
    const result = preflight({
      recipe, wanted, elsewhere: [photo('away', 'A')], unsavedIds: new Set(['open']),
      access: new Map([['gone', 'unreadable'], ['small', 'ask']]),
      // `small` goes out as the original the person chose, and is checked like any other photo.
      decisions: {
        lookStates: new Map([['draft', 'ready'], ['out', 'ready'], ['small', 'needs-check']]), fixKinds: new Map([['small', 'original'], ['out', 'left-out']]),
      },
    });
    expect(result.ready.map(ref => ref.id)).toEqual(['small', 'open']);
    expect(result.checks).toEqual([
      { id: 'draft', photoIds: ['draft'], blocks: true }, { id: 'elsewhere', photoIds: ['away'], blocks: true },
      { id: 'unreadable', photoIds: ['gone'], blocks: true }, { id: 'permission', photoIds: ['small'], blocks: false },
      { id: 'unsaved', photoIds: ['open'], blocks: false }, { id: 'small', photoIds: ['small'], blocks: false },
    ]);
  });

  it('checks linked files without asking for permission', async () => {
    const linked = (id: string, handle: object) => photo(id, id, { source: { kind: 'handle', handle } } as unknown as Partial<LibraryDocumentRef>);
    let asked = 0;
    const handle = (state: string, read: () => Promise<unknown>) => ({
      queryPermission: () => Promise.resolve(state), requestPermission: () => { asked += 1; return Promise.resolve('granted'); }, getFile: read,
    });
    const access = await photoAccess([
      photo('saved', 'S'), linked('ok', handle('granted', () => Promise.resolve({}))), linked('ask', handle('prompt', () => Promise.reject(new Error()))),
      linked('gone', handle('granted', () => Promise.reject(new DOMException('', 'NotFoundError')))),
    ], new AbortController().signal);
    expect([...access]).toEqual(expect.arrayContaining([['ask', 'ask'], ['gone', 'unreadable']]));
    expect([access.size, asked]).toEqual([2, 0]);
  });
});

describe('the saved report', () => {
  const words: ReportWords = {
    title: name => name, when: () => 'today', where: count => `${count.toString()} in a folder`,
    outcome: { exported: 'Exported', problem: 'Not exported', 'not-reached': 'Not reached', 'left-out': 'Left out' },
    columns: ['Destination', 'Photo', 'Result', 'File', 'Reason'],
  };
  const report: DeliveryReport = {
    projectName: 'Spring', at: 1, via: 'folder',
    sections: [{ destinationId: 'd', name: 'Web shop', recipe: '2048', rows: [
      { photo: '=cmd()', outcome: 'exported', file: 'a, "b".jpg' }, { photo: 'Cup', outcome: 'problem', reason: 'Gone' },
    ] }],
  };
  it('quotes cells and disarms a formula in the CSV', () => {
    expect(deliveryReportCsv(report, words).split('\r\n').slice(1, 3)).toEqual([
      `"Web shop","'=cmd()","Exported","a, ""b"".jpg",""`, '"Web shop","Cup","Not exported","","Gone"',
    ]);
  });
});
