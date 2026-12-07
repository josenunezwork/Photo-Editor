import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import census from './censusDevTasks.json';
import removalCases from './devMarkRemovalCases.json';
import upstream from './tasks.json';
import { ADDITIONAL_EVAL_TASKS, evalTaskSet } from './taskSets';
import { expandHomePath, loadEvalTaskSelection, parseEvalTaskFile, resolveEvalPhotoPath } from './tasks';

const manifest = fileURLToPath(new URL('./devHard24Tasks.json', import.meta.url));
const removalIds = [
  'R02-tan-grille-sticker', 'R04-wood-door-seam-price-tag',
  'R07-mailbox-vents-sale-mark', 'R11-see-through-shop-caption',
];
const everydayIds = ['E05-both-margin-captions', 'E06-grommet-white', 'E09-square-locker-bank', 'E14-straighten-crop'];
const hardIds = ['T11-recolor-92', 'T12-recolor-95'];
const native = [[3600, 3600], [4000, 4000], [4496, 3297], [4000, 4000]] as const;
const photoRoot = 'tests/fixtures/photos/smb';
const loadMix = () => loadEvalTaskSelection(manifest, ['hard'], 'dev');

const example = census.tasks[0]!;
const crop = example.cropBoxes[0]!.label;
const thresholds = { full: 0, zero: 1 };
const measures = [
  { id: 'outside', kind: 'outside' },
  { id: 'size', kind: 'size', width: 1000, height: 1000 },
  { id: 'margin', kind: 'margin', inset: 8 },
  { id: 'white', kind: 'white' },
  { id: 'white-detail', kind: 'white', crop },
  { id: 'residue', kind: 'overlay', crop, color: [170, 60, 60], tolerance: 40 },
  { id: 'edge', kind: 'edge', crop },
  { id: 'color', kind: 'color', crop, target: [32, 82, 148] },
  { id: 'tone', kind: 'tone', crop, target: 145 },
].map(measure => ({ ...measure, ...thresholds }));
const parseMeasures = (value: unknown) => parseEvalTaskFile({
  version: 1, defaultPhotoRoot: photoRoot, tasks: [{ ...example, measures: value }],
}).tasks[0]!;

describe('devHard24 task file', () => {
  it('loads and freezes every existing measure kind and leaves the field optional', () => {
    const task = parseMeasures(measures);
    expect(task.measures).toEqual(measures);
    expect(Object.isFrozen(task.measures)).toBe(true);
    expect(task.measures?.every(Object.isFrozen)).toBe(true);
    expect(parseMeasures(undefined)).not.toHaveProperty('measures');
  });

  it.each([
    ['kind', [{ ...measures[0], kind: 'unregistered' }], /kind/],
    ['thresholds', [{ ...measures[0], zero: 0 }], /threshold/],
    ['duplicate id', [measures[0], measures[0]], /duplicate/],
    ['crop', [{ ...measures[5], crop: 'absent' }], /crop/],
    ['RGB channels', [{ ...measures[5], color: [-1, 60, 256] }], /color/],
    ['dimensions', [{ ...measures[1], width: 0 }], /width/],
  ])('rejects malformed %s', (_label, input, error) => {
    expect(() => parseMeasures(input)).toThrow(error);
  });

  it('selects 20 file-backed requests and four registered marked removals with unique dev IDs', async () => {
    const selection = await loadMix();
    expect(selection.version).toBe(1);
    expect(selection.defaultPhotoRoot).toBe(photoRoot);
    expect(selection.tasks).toHaveLength(20);
    expect(selection.tasks.every(task => task.split === 'dev' && task.status === 'frontier' && evalTaskSet(task) === 'hard')).toBe(true);
    expect(selection.tasks.some(task => task.id.startsWith('R'))).toBe(false);
    expect(removalCases.filter(task => removalIds.includes(task.id)).map(task => task.id)).toEqual(removalIds);
    expect(new Set([...selection.tasks.map(task => task.id), ...removalIds]).size).toBe(24);
    const paths = selection.tasks.flatMap(task => [...task.photoPaths, ...task.referencePhotoPaths ?? []]);
    expect([selection.defaultPhotoRoot, ...paths].some(path => /holdout|held[-_]?out/i.test(path))).toBe(false);
  });

  it('stores the shared photo roots under ~/ and parses them to the same absolute path as before', () => {
    expect(upstream.defaultPhotoRoot).toBe('~/Projects/Photo Editor/tests/fixtures/photos/smb');
    expect(census.defaultPhotoRoot).toBe('~/Projects/Photo Editor/tests/fixtures/photos/smb/catalogue-full/mailboxes');
    expect(parseEvalTaskFile(upstream).defaultPhotoRoot).toBe(`${homedir()}/Projects/Photo Editor/tests/fixtures/photos/smb`);
    expect(parseEvalTaskFile(census).defaultPhotoRoot)
      .toBe(`${homedir()}/Projects/Photo Editor/tests/fixtures/photos/smb/catalogue-full/mailboxes`);
    expect(expandHomePath('~/a b/c', '/home/x')).toBe('/home/x/a b/c');
    expect(expandHomePath('~', '/home/x')).toBe('/home/x');
    for (const unchanged of ['/abs/~/x', 'tests/fixtures/photos/smb', '~user/x']) expect(expandHomePath(unchanged, '/home/x')).toBe(unchanged);
  });

  it('resolves the shared store fixture root from an arm without local photos', () => {
    expect(resolveEvalPhotoPath('../stores/www.studioneat.com/adapter-d1-1.jpg', photoRoot, '/missing/smb'))
      .toBe(resolve(expandHomePath(upstream.defaultPhotoRoot), '../stores/www.studioneat.com/adapter-d1-1.jpg'));
  });

  it('checks the target, preservation, and native-size measures', async () => {
    const { tasks } = await loadMix();
    const C = tasks.filter(task => task.id.startsWith('C'));
    const N = tasks.filter(task => task.id.startsWith('N'));
    expect(C).toHaveLength(10);
    expect(N.map(task => task.id.split('-')[0])).toEqual(['N21', 'N22', 'N23', 'N24']);
    for (const task of tasks) {
      for (const measure of task.measures ?? []) {
        if ('crop' in measure && measure.crop) expect(task.cropBoxes.some(box => box.label === measure.crop)).toBe(true);
      }
    }
    for (const task of C) {
      expect(task.paidCallCap).toBe(0);
      const overlays = task.measures?.filter(measure => measure.kind === 'overlay');
      expect(overlays).toHaveLength(1);
      const { label: _label, ...overlayBox } = task.cropBoxes.find(box => box.label === overlays?.[0]?.crop)!;
      expect(task.evaluationTargetBoxes).toContainEqual(overlayBox);
      expect(task.measures?.some(measure => measure.kind === 'edge' &&
        task.preservationCrops?.some(box => box.label === measure.crop))).toBe(true);
    }
    for (const [index, task] of N.entries()) {
      const [width, height] = native[index]!;
      expect(task.notes).toMatch(new RegExp(`^native ${width}x${height} sha256:[a-f0-9]{64}$`));
      expect(task.measures).toContainEqual({ id: 'size', kind: 'size', width, height, ...thresholds });
      const edge = task.measures?.find(measure => measure.kind === 'edge');
      expect(edge).toBeDefined();
      expect(task.preservationCrops?.some(box => box.label === edge?.crop)).toBe(true);
      expect(task.measures?.some(measure => measure.kind === 'color' && measure.crop === edge?.crop)).toBe(false);
    }
  });

  it('keeps the copied tasks equal to their sources apart from cohort wiring and new C measures', async () => {
    const { tasks } = await loadMix();
    const raw = JSON.parse(await readFile(manifest, 'utf8')) as { tasks: { id: string }[] };
    const lookup = (id: string) => tasks.find(task => task.id === id);
    for (const task of parseEvalTaskFile(upstream).tasks.filter(task => hardIds.includes(task.id))) {
      expect(lookup(task.id)).toEqual(task);
    }
    for (const { set: _set, ...task } of ADDITIONAL_EVAL_TASKS.filter(task => everydayIds.includes(task.id))) {
      expect(raw.tasks.find(candidate => candidate.id === task.id)).toEqual(task);
      // The parser keeps the evaluation target geometry and preserves labels on the named crop boxes.
      expect(lookup(task.id)).toEqual(parseEvalTaskFile({ version: 1, defaultPhotoRoot: photoRoot, tasks: [task] }).tasks[0]);
    }
    for (const task of parseEvalTaskFile(census).tasks.slice(0, 10)) {
      const { measures: _measures, ...copied } = lookup(task.id)!;
      expect(copied).toEqual({ ...task, photoPaths: task.photoPaths.map(path => `catalogue-full/mailboxes/${path}`) });
    }
  });
});
