import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import type { ProjectPhotoLookState } from '@/lib/automation/project/jobs/projectMethodCoverage';

import { exportGap, type ExportGap, type ExportGapWhy } from './exportGap';

type Photo = { readonly id: string; readonly title: string };
const photos = (prefix: string, count: number): Photo[] =>
  Array.from({ length: count }, (_, index) => ({ id: `${prefix}${index + 1}`, title: `${prefix}-${index + 1}.jpg` }));
const statesOf = (groups: readonly (readonly [readonly Photo[], ProjectPhotoLookState])[]) =>
  new Map(groups.flatMap(([group, state]) => group.map(photo => [photo.id, state] as const)));
const count = (gap: ExportGap, why: ExportGapWhy) => gap.notInExport.filter(photo => photo.why === why).length;

/** The account: every project photo is either in the export or named as outside it. */
function addsUp(gap: ExportGap, universe: readonly Photo[], included: readonly Photo[]): void {
  const inside = new Set(included.map(photo => photo.id));
  expect(gap.notInExport.length + universe.filter(photo => inside.has(photo.id)).length).toBe(universe.length);
  expect(gap.notInExport.every(photo => !inside.has(photo.id))).toBe(true);
  expect(new Set(gap.notInExport.map(photo => photo.id)).size).toBe(gap.notInExport.length);
}

// The mixed project: 164 kept in the export, 3 need you, 20 ready, 10 with no look, and 3 kept outside the scope.
const kept = photos('kept', 164);
const needYou = photos('need', 3);
const ready = photos('ready', 20);
const noLook = photos('plain', 10);
const keptOutside = photos('other', 3);
const mixed = [...kept.slice(0, 80), ...needYou, ...ready, ...kept.slice(80), ...noLook, ...keptOutside];
const mixedStates = statesOf([[kept, 'kept'], [needYou, 'needs-check'], [ready, 'ready'], [keptOutside, 'kept'], [noLook.slice(0, 4), 'none']]);

describe('exportGap', () => {
  it('finds nothing left behind and nothing unfinished when every photo is kept and exported', () => {
    const universe = photos('all', 200);
    const gap = exportGap({ universe, included: universe, lookStates: statesOf([[universe, 'kept']]), lookStatusReady: true });
    expect(gap).toEqual({ notInExport: [], unfinishedInExport: [], earlierLookInExport: [] });
    addsUp(gap, universe, universe);
  });

  it('accounts for the whole mixed project and gives each photo outside the export its state', () => {
    const gap = exportGap({ universe: mixed, included: kept, lookStates: mixedStates, lookStatusReady: true });
    addsUp(gap, mixed, kept);
    expect(gap.notInExport).toHaveLength(36);
    expect([count(gap, 'need-you'), count(gap, 'ready-not-kept'), count(gap, 'no-look'), count(gap, 'not-chosen')]).toEqual([3, 20, 10, 3]);
    const why = new Map(gap.notInExport.map(photo => [photo.id, photo.why]));
    for (const photo of needYou) expect(why.get(photo.id)).toBe('need-you');
    for (const photo of ready) expect(why.get(photo.id)).toBe('ready-not-kept');
    // A state of none and no entry at all both read as no look.
    for (const photo of noLook) expect(why.get(photo.id)).toBe('no-look');
    for (const photo of keptOutside) expect(why.get(photo.id)).toBe('not-chosen');
    // Names come from the project, in the project's own order: nothing is ranked.
    expect(gap.notInExport.map(photo => photo.id)).toEqual(mixed.filter(photo => !kept.includes(photo)).map(photo => photo.id));
    expect(gap.notInExport[0]).toEqual({ id: 'need1', title: 'need-1.jpg', why: 'need-you' });
    expect(gap.unfinishedInExport).toEqual([]);
  });

  it('names the photos inside the export that have no kept look, while another photo in it is kept', () => {
    const included = mixed.filter(photo => !keptOutside.includes(photo));
    const gap = exportGap({ universe: mixed, included, lookStates: mixedStates, lookStatusReady: true });
    addsUp(gap, mixed, included);
    expect(gap.notInExport.map(photo => photo.why)).toEqual(['not-chosen', 'not-chosen', 'not-chosen']);
    expect(gap.unfinishedInExport).toHaveLength(33);
    expect(gap.unfinishedInExport.map(photo => photo.id)).toEqual(
      mixed.filter(photo => needYou.includes(photo) || ready.includes(photo) || noLook.includes(photo)).map(photo => photo.id));
    expect(gap.unfinishedInExport.filter(photo => photo.why === 'need-you')).toHaveLength(3);
    expect(gap.unfinishedInExport.filter(photo => photo.why === 'ready-not-kept')).toHaveLength(20);
    expect(gap.unfinishedInExport.filter(photo => photo.why === 'no-look')).toHaveLength(10);
  });

  it('calls nothing unfinished when no photo in the export is kept', () => {
    const included = [...needYou, ...ready, ...noLook];
    const gap = exportGap({ universe: mixed, included, lookStates: mixedStates, lookStatusReady: true });
    addsUp(gap, mixed, included);
    expect(gap.unfinishedInExport).toEqual([]);
    expect(count(gap, 'not-chosen')).toBe(167);
  });

  it('calls plain photos outside the export not-chosen rather than no-look when nothing in the export has a kept look', () => {
    const three = photos('shot', 3);
    const gap = exportGap({ universe: three, included: three.slice(0, 2), lookStates: new Map(), lookStatusReady: true });
    addsUp(gap, three, three.slice(0, 2));
    expect(gap.notInExport).toEqual([{ id: 'shot3', title: 'shot-3.jpg', why: 'not-chosen' }]);
    expect(gap.unfinishedInExport).toEqual([]);
  });

  it('still adds up while the look states are not known, and claims no state for any photo', () => {
    const gap = exportGap({ universe: mixed, included: mixed.slice(0, 120), lookStates: mixedStates, lookStatusReady: false });
    addsUp(gap, mixed, mixed.slice(0, 120));
    expect(gap.notInExport).toHaveLength(80);
    expect(gap.notInExport.every(photo => photo.why === 'not-chosen')).toBe(true);
    expect(gap.unfinishedInExport).toEqual([]);
  });

  it('counts a photo the person fixed by hand as finished, inside the export and outside it', () => {
    const fixedPhotoIds = new Set([needYou[0]!.id, noLook[0]!.id, ready[0]!.id]);
    const included = [...kept, needYou[0]!, needYou[1]!, noLook[0]!];
    const gap = exportGap({ universe: mixed, included, lookStates: mixedStates, fixedPhotoIds, lookStatusReady: true });
    addsUp(gap, mixed, included);
    expect(gap.unfinishedInExport).toEqual([{ id: needYou[1]!.id, title: needYou[1]!.title, why: 'need-you' }]);
    expect(gap.notInExport.find(photo => photo.id === ready[0]!.id)?.why).toBe('not-chosen');
    expect(count(gap, 'ready-not-kept')).toBe(19);
  });

  it('counts a photo edited by hand as finished, as the page\u2019s "Finished photos" scope does, never as "No look"', () => {
    // Retouched by hand: an earlier version, and no look of any run. One has a linked original instead.
    const edited = photos('edited', 3).map((photo, index) => index === 2
      ? { ...photo, originalFolder: { folderId: 'f', relativePath: 'a.jpg' } } as unknown as Photo
      : { ...photo, versions: [{ id: `v${index}` }] } as unknown as Photo);
    const universe = [...mixed, ...edited];
    const included = [...kept, ...edited, noLook[0]!];
    const gap = exportGap({ universe, included, lookStates: mixedStates, lookStatusReady: true });
    addsUp(gap, universe, included);
    // Only the plain photo is unfinished; "Leave Those N Out" would take that one and no edited photo.
    expect(gap.unfinishedInExport).toEqual([{ id: noLook[0]!.id, title: noLook[0]!.title, why: 'no-look' }]);
    const outside = exportGap({ universe, included: kept, lookStates: mixedStates, lookStatusReady: true });
    for (const photo of edited) expect(outside.notInExport.find(entry => entry.id === photo.id)?.why).toBe('not-chosen');
    expect(count(outside, 'no-look')).toBe(10);
  });

  it('keeps the account when the export holds a photo the project list does not', () => {
    const stray = { id: 'stray', title: 'stray.jpg' };
    const gap = exportGap({ universe: mixed, included: [...kept, stray], lookStates: mixedStates, lookStatusReady: true });
    addsUp(gap, mixed, [...kept, stray]);
    expect(gap.unfinishedInExport).toEqual([]);
  });

  it('is plain arithmetic: the module imports no React and no store', () => {
    const source = readFileSync('src/ui/projects/batch-export-review-lazy/export-record/exportGap.ts', 'utf8');
    const imports = [...source.matchAll(/^import .*$/gm)].map(match => match[0]);
    expect(imports).toEqual([
      "import type { ProjectPhotoLookState } from '@/lib/automation/project/jobs/projectMethodCoverage';",
      "import type { LibraryDocumentRef } from '@/lib/library/types';",
      "import { earlierVersionCount } from '@/ui/projects/projectPhotoCardMeta';",
    ]);
  });

  it('says a reject was rejected, a photo on another device is there, and an unchanged one is unchanged', () => {
    const at = (id: string, flag?: 'reject') => ({ id, title: `${id}.jpg`, ...(flag ? { flag } : {}) });
    const universe = [at('sent'), at('culled', 'reject'), at('waiting'), at('same')];
    const gap = exportGap({
      universe, elsewhere: [at('away')], unchangedIds: new Set(['culled', 'waiting', 'same']), included: [universe[0]!],
      lookStates: new Map([['sent', 'kept'], ['culled', 'needs-check'], ['waiting', 'needs-check'], ['same', 'kept']]), lookStatusReady: true,
    });
    expect(gap.notInExport.map(({ id, why }) => [id, why])).toEqual([
      ['culled', 'rejected'], ['waiting', 'need-you'], ['same', 'unchanged'], ['away', 'on-another-device'],
    ]);
    // A reject the person exports anyway keeps its look state: it goes out unfinished and the sheet still says so.
    const all = exportGap({ universe, included: universe,
      lookStates: new Map([['sent', 'kept'], ['culled', 'needs-check']]), lookStatusReady: true });
    expect(all.unfinishedInExport.map(({ id, why }) => [id, why])).toContainEqual(['culled', 'need-you']);
  });
});
