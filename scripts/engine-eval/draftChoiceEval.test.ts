import { existsSync, readFileSync, statSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { afterAll, describe, expect, it } from 'vitest';
import type { Raster, ResolvedMatte } from '@/lib/automation/generalImage/layerProgramTypes';
import { GENERAL_IMAGE_DOCKER_LIMITS } from '../generalImageWorker/dockerRunner';
import {
  DRAFT_CHOICE_DUMP_MEMORY, compareProductionFinalists, draftChoiceCasesFromBudgetCsv, evaluateDraftChoice,
  evaluateProductionFinalist, formatDraftChoiceReport, formatFinalistReplayTable, hasDraftChoiceCase,
  loadDraftChoiceDump, matchRingYieldsToLamaChooser, privateDumpDirectory, randomChooser, recordedMainChooser, replayFinalistChoice, selectorChooser,
  signalTournamentSelector,
  signTestP, truthBestChooser, writeDraftChoiceCase, writeDraftChoiceManifest,
  type DraftChoiceCase, type DraftChoiceDumpCase, type DraftChoiceTruth,
} from './draftChoiceEval';
import { developmentSplit } from './developmentSplit';
import { scoreLayerCandidate } from '@/lib/automation/generalImage/measuredVerification';
import type { PhysicalDraftFeatures } from '@/lib/automation/generalImage/sources/physicalDraftFeatures';
import { physicalFeatures } from './oracleBudget';

const repository = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const scratch: string[] = [];
async function temporary() {
  const directory = await mkdtemp(join(tmpdir(), 'draft-choice-'));
  scratch.push(directory);
  return directory;
}
afterAll(async () => { await Promise.all(scratch.map(directory => rm(directory, { recursive: true, force: true }))); });

const SIZE = 128;
const ROI = { x: 32, y: 32, width: 64, height: 64 };
const inMark = (x: number, y: number) => x >= 52 && x < 76 && y >= 52 && y < 76;

/** A lightly grained grey wall, optionally with a dark square mark and a grey level painted over the mark. */
function wall(mark: boolean, fill?: number): Raster {
  const data = new Uint8Array(SIZE * SIZE * 4);
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const grain = ((x * 7 + y * 13) % 5) - 2;
      const value = inMark(x, y) ? fill ?? (mark ? 30 : 150 + grain) : 150 + grain;
      data.set([value, value, value, 255], (y * SIZE + x) * 4);
    }
  }
  return { width: SIZE, height: SIZE, data };
}

function matte(): ResolvedMatte {
  const alpha = new Uint8Array(ROI.width * ROI.height), band = new Uint8Array(ROI.width * ROI.height);
  for (let y = 0; y < ROI.height; y++) {
    for (let x = 0; x < ROI.width; x++) {
      const px = x + ROI.x, py = y + ROI.y;
      if (inMark(px, py)) alpha[y * ROI.width + x] = 255;
      else if (px >= 44 && px < 84 && py >= 44 && py < 84) band[y * ROI.width + x] = 255;
    }
  }
  return { roi: ROI, alpha, band, reliable: true, edge: 'bounded' };
}

const truth = (loss: number, outsideChanged = 0): DraftChoiceTruth => ({ ink: loss, shadow: null, loss, outsideChanged });

function dumpCase(id: string): DraftChoiceDumpCase {
  return {
    id, group: 'synthetic', sourceSha256: 'a'.repeat(64), frames: 1, mainChoice: 'remove-planted-mark:ghost',
    noDraft: truth(120), before: wall(true), matte: matte(),
    candidates: [
      { id: 'remove-planted-mark:ghost', hardChecks: true, digest: 'd1', truth: truth(60), raster: wall(true, 90) },
      { id: 'remove-planted-mark:clean', hardChecks: true, digest: 'd2', truth: truth(1), raster: wall(false) },
      { id: 'remove-planted-mark:untouched', hardChecks: false, digest: 'd3', truth: truth(120), raster: wall(true) },
    ],
  };
}

const manifest = (cases: { id: string; candidates: number }[], memory = DRAFT_CHOICE_DUMP_MEMORY, complete = true) =>
  ({ revision: 'r', image: 'sha256:0', memory, complete, cases });

describe('candidate dump', () => {
  it('restores every draft byte for byte and hands selectors no truth value', async () => {
    const directory = await temporary();
    const written = dumpCase('synthetic-01');
    await writeDraftChoiceCase(directory, written);
    await writeDraftChoiceManifest(directory, manifest([{ id: 'synthetic-01', candidates: 3 }]));
    expect(await hasDraftChoiceCase(directory, 'synthetic-01')).toBe(true);
    expect(await hasDraftChoiceCase(directory, 'synthetic-02')).toBe(false);
    const { cases } = await loadDraftChoiceDump(directory);
    const [item] = cases;
    expect(item!.truth.candidates.map(candidate => candidate.truth.loss)).toEqual([60, 1, 120]);
    expect(item!.truth.mainChoice).toBe('remove-planted-mark:ghost');
    const view = item!.view!;
    expect(Buffer.from(view.before.data).equals(Buffer.from(written.before.data))).toBe(true);
    view.candidates.forEach((candidate, i) => {
      expect(Buffer.from(candidate.raster.data).equals(Buffer.from(written.candidates[i]!.raster.data))).toBe(true);
    });
    expect(Buffer.from(view.matte.alpha).equals(Buffer.from(written.matte.alpha))).toBe(true);
    expect(Buffer.from(view.matte.band).equals(Buffer.from(written.matte.band))).toBe(true);
    expect(view.matte).toMatchObject({ roi: ROI, reliable: true, edge: 'bounded' });
    expect(view.candidates.map(candidate => candidate.route)).toEqual(['ghost', 'clean', 'untouched']);
    expect(Object.keys(view).sort()).toEqual(['before', 'candidates', 'matte']);
    for (const candidate of view.candidates) expect(Object.keys(candidate).sort()).toEqual(['hardChecks', 'id', 'raster', 'route']);
    expect(JSON.stringify(view, (key, value) => key === 'data' || key === 'alpha' || key === 'band' ? undefined : value))
      .not.toMatch(/loss|truth|ink|shadow|digest|mainChoice/);
    // The unchanged draft needs no pixel file.
    expect(existsSync(join(directory, 'synthetic-01', 'candidate-1.rgba.gz'))).toBe(true);
    expect(existsSync(join(directory, 'synthetic-01', 'candidate-2.rgba.gz'))).toBe(false);
  });

  it('refuses a dump rendered above the Ask worker memory, an incomplete dump and changed pixels', async () => {
    expect(DRAFT_CHOICE_DUMP_MEMORY).toBe(`${Math.round(GENERAL_IMAGE_DOCKER_LIMITS.memoryBytes / (1024 * 1024))}m`);
    const directory = await temporary();
    await writeDraftChoiceCase(directory, dumpCase('synthetic-01'));
    await writeDraftChoiceManifest(directory, manifest([{ id: 'synthetic-01', candidates: 3 }], '1024m'));
    await expect(loadDraftChoiceDump(directory)).rejects.toThrow(/1024m/);
    await writeDraftChoiceManifest(directory, manifest([{ id: 'synthetic-01', candidates: 3 }], DRAFT_CHOICE_DUMP_MEMORY, false));
    await expect(loadDraftChoiceDump(directory)).rejects.toThrow(/incomplete/);
    expect((await loadDraftChoiceDump(directory, { allowIncomplete: true })).cases).toHaveLength(1);
    await writeDraftChoiceManifest(directory, manifest([{ id: 'synthetic-01', candidates: 2 }]));
    await expect(loadDraftChoiceDump(directory)).rejects.toThrow(/lost candidates/);
    await writeDraftChoiceManifest(directory, manifest([{ id: 'synthetic-01', candidates: 3 }]));
    const crop = join(directory, 'synthetic-01', 'candidate-0.rgba.gz');
    await writeFile(crop, gzipSync(new Uint8Array(24 * 24 * 4).fill(7)));
    await expect(loadDraftChoiceDump(directory)).rejects.toThrow(/recorded digest/);
  });

  it('records the physical ranking of every draft through the oracle hook and hands it back without truth', async () => {
    const written = dumpCase('synthetic-01');
    const before = written.before;
    const candidates = written.candidates.map(candidate => ({
      proposal: { id: candidate.id }, raster: candidate.raster,
      score: scoreLayerCandidate({ kind: 'removal', before, after: candidate.raster, matte: written.matte }),
    }));
    // A draft compete.ts adds after ranking: identical to the clean one and listed first, so only the
    // structural exclusion keeps it from leading.
    const rail = { ...candidates[1]!, proposal: { id: 'remove-planted-mark:extrude-rail' } };
    const all = physicalFeatures(before, written.matte, { fastPathTaken: false, candidates: [rail, ...candidates] });
    expect(all.context.leader).toBe('remove-planted-mark:clean');
    expect(all.drafts.map(draft => draft.baseline)).toEqual([false, false, true, false]);
    const physical = { context: all.context, drafts: all.drafts.slice(1) };
    const directory = await temporary();
    await writeDraftChoiceCase(directory, {
      ...written, physical: physical.context,
      candidates: written.candidates.map((candidate, i) => ({ ...candidate, physical: physical.drafts[i] })),
    });
    await writeDraftChoiceManifest(directory, manifest([{ id: 'synthetic-01', candidates: 3 }]));
    const view = (await loadDraftChoiceDump(directory)).cases[0]!.view!;
    expect(view.physical).toEqual(physical.context);
    view.candidates.forEach((candidate, i) => {
      expect(candidate.physical?.compositeScore).toBe(physical.drafts[i]!.compositeScore);
      expect(candidate.physical?.continuity).toEqual(physical.drafts[i]!.continuity);
    });
    expect(JSON.stringify([view.physical, view.candidates.map(candidate => candidate.physical)]))
      .not.toMatch(/loss|truth|digest|mainChoice|productionChoice|productionTruth/);
  });

  it('keeps the production finalist of a --finalist-path dump and scores it from its own truth', async () => {
    const directory = await temporary();
    // The route chose the clean draft, whose grain finish lands at loss 4 where the dumped (unfinished) draft is 1.
    await writeDraftChoiceCase(directory, {
      ...dumpCase('synthetic-01'), productionChoice: 'remove-planted-mark:clean', productionTruth: truth(4),
      productionPath: 'signal-challenger',
    });
    await writeDraftChoiceCase(directory, {
      ...dumpCase('synthetic-02'), productionChoice: 'remove-planted-mark:ghost', productionTruth: truth(60),
      productionPath: 'ranker',
    });
    await writeDraftChoiceManifest(directory, manifest([{ id: 'synthetic-01', candidates: 3 }, { id: 'synthetic-02', candidates: 3 }]));
    const { cases } = await loadDraftChoiceDump(directory);
    expect(cases[0]!.truth).toMatchObject({
      productionChoice: 'remove-planted-mark:clean', productionTruth: truth(4), productionPath: 'signal-challenger',
    });
    const production = evaluateProductionFinalist(cases)!;
    expect(production).toMatchObject({ cases: 2, ranker: 1, rerunDiffers: 0, signalChallenger: 1, leaderKept: 0 });
    // Scored from productionTruth (4), not from the dumped clean draft (1): mean of 4 and 60.
    expect(production.report.all.meanLoss).toBeCloseTo(32);
    expect(evaluateDraftChoice(cases, item => item.truth.productionChoice ?? null).all.meanLoss).toBeCloseTo(30.5);
    for (const item of cases) {
      expect(JSON.stringify(item.view, (key, value) => key === 'data' || key === 'alpha' || key === 'band' ? undefined : value))
        .not.toMatch(/loss|truth|ink|shadow|digest|mainChoice|productionChoice|productionTruth|productionPath/);
    }

    // Two dumps of the same bank pair case by case; a different pool is refused.
    const other = cases.map(item => ({ ...item, truth: { ...item.truth, productionChoice: 'remove-planted-mark:clean', productionTruth: truth(4) } }));
    expect(compareProductionFinalists(cases, other)).toMatchObject({
      cases: 2, photos: 1, meanLoss: 32, meanOtherLoss: 4, casesImproved: 1, casesWorse: 0, photosImproved: 1, choiceChanged: 1,
    });
    const changedPool = other.map(item => ({ ...item, truth: { ...item.truth, candidates: item.truth.candidates.slice(1) } }));
    expect(() => compareProductionFinalists(cases, changedPool)).toThrow(/same case and drafts/);
  });

  it('loads a dump without production fields exactly as before, with no production row', async () => {
    const directory = await temporary();
    await writeDraftChoiceCase(directory, dumpCase('synthetic-01'));
    await writeDraftChoiceManifest(directory, manifest([{ id: 'synthetic-01', candidates: 3 }]));
    const stored = JSON.parse(await readFile(join(directory, 'synthetic-01', 'case.json'), 'utf8')) as Record<string, unknown>;
    expect(Object.keys(stored).filter(key => key.startsWith('production'))).toEqual([]);
    const { cases } = await loadDraftChoiceDump(directory);
    expect(Object.keys(cases[0]!.truth).sort()).toEqual(['candidates', 'group', 'id', 'mainChoice', 'noDraft', 'sourceSha256']);
    expect(evaluateProductionFinalist(cases)).toBeNull();
  });

  it('writes only to an absolute directory outside the repository that reaches no held-out folder', async () => {
    const directory = await temporary();
    expect(await privateDumpDirectory(join(directory, 'new', 'dump'), repository)).toMatch(/new\/dump$/);
    await expect(privateDumpDirectory('relative/dump', repository)).rejects.toThrow(/absolute/);
    await expect(privateDumpDirectory(join(repository, '.tmp', 'dump'), repository)).rejects.toThrow(/outside the repository/);
    await expect(privateDumpDirectory(repository, repository)).rejects.toThrow(/outside the repository/);
    await expect(privateDumpDirectory(join(directory, 'holdout-set'), repository)).rejects.toThrow(/development paths/);
    await mkdir(join(directory, 'heldout'));
    await symlink(join(directory, 'heldout'), join(directory, 'plain-name'));
    await expect(privateDumpDirectory(join(directory, 'plain-name', 'dump'), repository)).rejects.toThrow(/development paths/);
    await expect(loadDraftChoiceDump(join(directory, 'plain-name'))).rejects.toThrow(/development paths/);
  });
});

describe('split and sign test', () => {
  it('keeps every case of a photo on one side and holds about a third back', () => {
    const photos = Array.from({ length: 300 }, (_, i) => i.toString(16).padStart(64, '0'));
    const check = photos.filter(photo => developmentSplit(photo) === 'check').length;
    expect(check).toBeGreaterThan(70);
    expect(check).toBeLessThan(130);
    for (const photo of photos.slice(0, 20)) expect(developmentSplit(photo)).toBe(developmentSplit(photo));
  });

  it('reaches p < 0.05 at 5 of 5, 7 of 8, 9 of 11 and 12 of 16 photos, and not one photo earlier', () => {
    for (const [improved, worse] of [[5, 0], [7, 1], [9, 2], [12, 4]] as const) expect(signTestP(improved, worse)).toBeLessThan(0.05);
    for (const [improved, worse] of [[4, 0], [6, 2], [8, 3], [11, 5]] as const) expect(signTestP(improved, worse)).toBeGreaterThanOrEqual(0.05);
    expect(signTestP(5, 0)).toBeCloseTo(1 / 32, 12);
    expect(signTestP(0, 0)).toBe(1);
    expect(signTestP(0, 6)).toBe(1);
  });
});

function truthCase(id: string, photo: string, losses: readonly number[], main: number | null): DraftChoiceCase {
  return {
    truth: {
      id, group: 'synthetic', sourceSha256: photo, noDraft: truth(100),
      mainChoice: main === null ? null : `c${main}`,
      candidates: losses.map((loss, i) => ({ id: `c${i}`, hardChecks: true, truth: truth(loss) })),
    },
    view: null, frames: 1,
  };
}

describe('regret scoring', () => {
  const photo = (n: number) => n.toString(16).padStart(64, '0');
  const bank = Array.from({ length: 60 }, (_, i) =>
    truthCase(`case-${i}`, photo(i % 20), [40 - (i % 7), 3 + (i % 4), 25, 12 + (i % 9)], i % 3 === 0 ? 1 : 0));

  it('scores the truth-best choice at regret 0 and a random choice clearly worse', () => {
    const oracle = evaluateDraftChoice(bank, truthBestChooser);
    expect(oracle.all).toMatchObject({ cases: 60, photos: 20, meanRegret: 0, maxRegret: 0, casesWorse: 0, photosWorse: 0, gainCaptured: 1 });
    expect(oracle.all.casesImproved).toBe(40);
    const random = evaluateDraftChoice(bank, randomChooser(1));
    expect(random.all.meanRegret).toBeGreaterThan(5);
    expect(random.all.gainCaptured!).toBeLessThan(0.75);
    expect(evaluateDraftChoice(bank, randomChooser(1))).toEqual(random);
    const main = evaluateDraftChoice(bank, recordedMainChooser);
    expect(main.all).toMatchObject({ casesImproved: 0, casesWorse: 0, photosImproved: 0, photosWorse: 0, gainCaptured: 0, signTestP: 1 });
    expect(main.all.meanRegret).toBeCloseTo(oracle.all.meanGain, 12);
  });

  it('counts a photo once however many cases it has, and reports the worst single case', () => {
    const cases = [
      truthCase('a-1', photo(1), [10, 4], 0), truthCase('a-2', photo(1), [10, 30], 0),
      truthCase('b-1', photo(2), [10, 4], 0),
    ];
    const report = evaluateDraftChoice(cases, () => 'c1');
    expect(report.all).toMatchObject({ casesImproved: 2, casesWorse: 1, photosImproved: 1, photosWorse: 1, worstCaseLoss: 20 });
    expect(report.all.signTestP).toBe(0.75);
  });

  it('lists per-case rows for the tune split only and totals for check', () => {
    const report = evaluateDraftChoice(bank, truthBestChooser);
    expect(report.check.cases).toBeGreaterThan(0);
    expect(report.tune.cases + report.check.cases).toBe(60);
    expect(report.tuneRows).toHaveLength(report.tune.cases);
    expect(report.tuneRows.every(row => row.split === 'tune')).toBe(true);
  });

  it('separates cases where no dumped draft is below the visibility screen', () => {
    const cases = [truthCase('ok', photo(1), [20, 4], 0), truthCase('stuck', photo(2), [20, 9], 0)];
    const report = evaluateDraftChoice(cases, truthBestChooser);
    expect(report.all.cases).toBe(2);
    expect(report.selectable.all).toMatchObject({ cases: 1, meanLoss: 4 });
  });

  it('counts a case the recorded choice left clean and the new choice makes visible', () => {
    const cases = [truthCase('kept', photo(1), [3, 4], 0), truthCase('broken', photo(2), [3, 9], 0), truthCase('was-bad', photo(3), [8, 30], 0)];
    const report = evaluateDraftChoice(cases, () => 'c1');
    expect(report.all).toMatchObject({ newlyVisible: 1, casesWorse: 3 });
    expect(evaluateDraftChoice(cases, recordedMainChooser).all.newlyVisible).toBe(0);
    expect(formatDraftChoiceReport('one', report)).toContain('newly visible 1.');
  });

  it('scores a refusal as the untouched photo and rejects a choice that is not a draft', () => {
    const cases = [truthCase('a', photo(1), [10, 4], null)];
    expect(evaluateDraftChoice(cases, () => null).all).toMatchObject({ meanLoss: 100, meanMainLoss: 100, meanRegret: 96 });
    expect(evaluateDraftChoice(cases, truthBestChooser).all).toMatchObject({ casesImproved: 1, meanGain: 96 });
    expect(() => evaluateDraftChoice(cases, () => 'c9')).toThrow(/not one of the drafts/);
    expect(() => evaluateDraftChoice(cases, selectorChooser(() => 'c0'))).toThrow(/no rasters/);
  });
});

describe('seeded plant variants', () => {
  const photo = (n: number) => n.toString(16).padStart(64, '0');
  // 30 photos, each with two registered cases and three variants of each: variant ids follow `<case>-v<k>-s<seed>`.
  const bank = Array.from({ length: 30 }, (_, p) => ['a', 'b'].flatMap(base => [`p${p}-${base}`,
    ...[1, 2, 3].map(k => `p${p}-${base}-v${k}-s7`)].map((id, i) =>
    truthCase(id, photo(p + 1), [20 + i, 4 + (p % 5), 9], p % 2)))).flat();

  it('keeps every variant of a photo on its base photo\'s side of the tune/check split', () => {
    const report = evaluateDraftChoice(bank, truthBestChooser);
    const tuneIds = new Set(report.tuneRows.map(row => row.id));
    for (const item of bank) {
      const sameSide = bank.filter(other => other.truth.sourceSha256 === item.truth.sourceSha256)
        .every(other => tuneIds.has(other.truth.id) === tuneIds.has(item.truth.id));
      expect(sameSide).toBe(true);
    }
    expect(report.check.cases).toBeGreaterThan(0);
    expect(report.tune.cases + report.check.cases).toBe(bank.length);
    expect(report.tune.photos + report.check.photos).toBe(30);
  });

  it('reports regret per source photo with its base cases and variant count, tune photos only', () => {
    const report = evaluateDraftChoice(bank, recordedMainChooser);
    expect(report.tunePhotoGroups).toHaveLength(report.tune.photos);
    const group = report.tunePhotoGroups[0]!;
    expect(group.cases).toBe(8);
    expect(group.variants).toBe(6);
    expect(group.baseCases).toHaveLength(2);
    expect(group.baseCases.every(id => !/-v[0-9]+-s[0-9]+$/.test(id))).toBe(true);
    // Main chooses c0 (regret 16 + i - p % 5, i = 0..3) or c1 (regret 0) per photo; each photo's mean is its own.
    for (const entry of report.tunePhotoGroups) expect([0, 17.5, 16.5, 15.5, 14.5, 13.5]).toContain(entry.meanRegret);
    const perPhoto = report.tunePhotoGroups.reduce((sum, entry) => sum + entry.meanRegret, 0) / report.tunePhotoGroups.length;
    expect(report.tune.photoMeanRegret).toBeCloseTo(perPhoto, 12);
    expect(formatDraftChoiceReport('main', report)).toContain(`Tune photo groups (${report.tunePhotoGroups.length})`);
  });

  it('loads a dump whose manifest records skipped cases, and leaves them out', async () => {
    const directory = await temporary();
    await writeDraftChoiceCase(directory, dumpCase('synthetic-01'));
    await writeDraftChoiceManifest(directory, {
      ...manifest([{ id: 'synthetic-01', candidates: 3 }]),
      skipped: [{ id: 'synthetic-02', reason: 'Offline sandbox exited with 137. (memory limit 512m)' }],
    });
    const { manifest: read, cases } = await loadDraftChoiceDump(directory);
    expect(cases.map(item => item.truth.id)).toEqual(['synthetic-01']);
    expect(read.skipped).toEqual([{ id: 'synthetic-02', reason: 'Offline sandbox exited with 137. (memory limit 512m)' }]);
  });
});

describe('committed error-budget table', () => {
  it('gives back the route arm: 5.10 levels mean gain, 40 cases improved, none worse', async () => {
    const cases = draftChoiceCasesFromBudgetCsv(await readFile(join(repository, 'docs/engine-loop/error-budget-cases.csv'), 'utf8'));
    const { all } = evaluateDraftChoice(cases, truthBestChooser);
    expect(all).toMatchObject({ cases: 80, photos: 32, meanRegret: 0, casesImproved: 40, casesWorse: 0, photosWorse: 0 });
    expect(all.meanMainLoss).toBeCloseTo(15.4252, 3);
    expect(all.meanBestLoss).toBeCloseTo(10.3206, 3);
    expect(all.meanGain).toBeCloseTo(5.1046, 3);
    expect(evaluateDraftChoice(cases, recordedMainChooser).all.meanRegret).toBeCloseTo(5.1046, 3);
  });
});

describe('production comparison as a selector', () => {
  it('prefers the clean fill over a ghost and over the untouched mark, and is scored through the dump', async () => {
    const directory = await temporary();
    await writeDraftChoiceCase(directory, dumpCase('synthetic-01'));
    await writeDraftChoiceManifest(directory, manifest([{ id: 'synthetic-01', candidates: 3 }]));
    const { cases } = await loadDraftChoiceDump(directory);
    const started = performance.now();
    expect(signalTournamentSelector(cases[0]!.view!)).toBe('remove-planted-mark:clean');
    const report = evaluateDraftChoice(cases, selectorChooser(signalTournamentSelector));
    expect(report.all).toMatchObject({ meanRegret: 0, casesImproved: 1, meanGain: 59 });
    // 400 drafts must fit in 30 s, so one three-draft case has to stay far below a second of pure measurement.
    expect(performance.now() - started).toBeLessThan(5000);
  });

  it('returns no draft for a case without drafts', () => {
    expect(signalTournamentSelector({ before: wall(true), matte: matte(), candidates: [] })).toBeNull();
  });
});

/** Follows static and dynamic import specifiers from one source file through the repository. */
function importGraph(entry: string): Set<string> {
  const seen = new Set<string>();
  const queue = [entry];
  while (queue.length) {
    const file = queue.pop()!;
    if (seen.has(file)) continue;
    seen.add(file);
    const text = readFileSync(file, 'utf8');
    for (const match of text.matchAll(/(?:from|import)\s*\(?\s*['"]([^'"]+)['"]/g)) {
      const specifier = match[1]!.replace(/\?.*$/, '');
      const base = specifier.startsWith('@/') ? join(repository, 'src', specifier.slice(2))
        : specifier.startsWith('.') ? resolve(dirname(file), specifier) : null;
      if (!base) continue;
      const found = [base, `${base}.ts`, `${base}.tsx`, join(base, 'index.ts')].find(path => /\.tsx?$/.test(path) && existsSync(path));
      // Files that are not TypeScript (worker scripts, JSON, raw text) cannot import the truth loader.
      if (!found && existsSync(base) && statSync(base).isFile()) continue;
      if (!found) throw new Error(`Could not resolve ${specifier} from ${file}.`);
      queue.push(found);
    }
  }
  return seen;
}

describe('live finalist replay', () => {
  /** A saved case whose physical ranking put `first` ahead of `second`. */
  const ranked = (first: Raster, second: Raster, over: Partial<DraftChoiceCase['truth']> = {}): DraftChoiceCase => {
    const physical = (penalty: number) => ({ penalty, axes: [penalty], outerInkResidualPixels: 0 }) as unknown as PhysicalDraftFeatures;
    const draft = (id: string, raster: Raster, penalty: number) => ({ id: `m:${id}`, route: id, hardChecks: true, raster, physical: physical(penalty) });
    return {
      truth: {
        id: 'case-1', group: 'g', sourceSha256: '1'.padStart(64, '0'), mainChoice: 'm:first', noDraft: truth(100),
        candidates: [{ id: 'm:first', hardChecks: true, truth: truth(8) }, { id: 'm:second', hardChecks: true, truth: truth(20) }], ...over,
      },
      view: { before: wall(true), matte: matte(), candidates: [draft('first', first, 0.2), draft('second', second, 0.21)],
        physical: { noiseFloor: 1, witnesses: 0, ringContamination: null, leader: 'm:first', fastPathTaken: false } },
      frames: 1,
    };
  };

  it('runs the production comparison on the two physical finalists without reading a truth loss', () => {
    const item = ranked(wall(true, 60), wall(true, 150));
    const guarded: DraftChoiceCase = { ...item, truth: { ...item.truth,
      get candidates(): never { throw new Error('the replay read the draft truths'); } } };
    // The leader is a ghost of the mark: the penalty rule, not leftover alone, brings the clean fill in.
    expect(replayFinalistChoice(guarded)).toEqual({ choice: 'm:second', path: 'penalty', leader: 'm:first', challenger: 'm:second' });
    expect(replayFinalistChoice(ranked(wall(true, 150), wall(true, 60)))).toMatchObject({ choice: 'm:first', path: 'residue' });
  });

  it('keeps the recorded draft where the ranking did not deliver it, and one draft uncontested', () => {
    expect(replayFinalistChoice(ranked(wall(true, 60), wall(true, 150), { mainChoice: 'm:second' }))).toEqual({ choice: 'm:second', path: 'recorded' });
    expect(replayFinalistChoice(ranked(wall(true, 150), wall(true, 150)))).toEqual({ choice: 'm:first', path: 'uncontested' });
  });

  it('counts for each rule whether the draft it settled on beat the other finalist', () => {
    const item = ranked(wall(true, 60), wall(true, 150));
    expect(formatFinalistReplayTable([item], new Map([['case-1', replayFinalistChoice(item)]])))
      .toContain('penalty: 1, kept 0 (0 better, 0 worse than the other finalist), swapped 1 (0 better, 1 worse than the other finalist)');
  });
});

describe('match-ring route prior', () => {
  const photo = '1'.padStart(64, '0');
  const routed = (id: string, main: string | null, drafts: readonly (readonly [string, number, boolean])[]): DraftChoiceCase => ({
    truth: {
      id, group: 'g', sourceSha256: photo, mainChoice: main, noDraft: truth(100),
      candidates: drafts.map(([route, loss, hardChecks]) => ({ id: `remove-planted-mark:${route}`, hardChecks, truth: truth(loss) })),
    },
    view: null, frames: 1,
  });

  it('moves a match-ring choice to a passing lama draft and leaves every other choice alone', () => {
    const ring = 'remove-planted-mark:match-ring', lama = 'remove-planted-mark:lama', donor = 'remove-planted-mark:donor';
    expect(matchRingYieldsToLamaChooser(routed('a', ring, [['match-ring', 20, true], ['lama', 6, true]]))).toBe(lama);
    expect(matchRingYieldsToLamaChooser(routed('b', ring, [['match-ring', 20, true], ['lama', 6, false]]))).toBe(ring);
    expect(matchRingYieldsToLamaChooser(routed('c', ring, [['match-ring', 20, true], ['donor', 6, true]]))).toBe(ring);
    expect(matchRingYieldsToLamaChooser(routed('d', donor, [['donor', 20, true], ['lama', 6, true]]))).toBe(donor);
    expect(matchRingYieldsToLamaChooser(routed('e', null, [['match-ring', 20, true], ['lama', 6, true]]))).toBeNull();
  });

  it('never reads a truth value', () => {
    const item = routed('a', 'remove-planted-mark:match-ring', [['match-ring', 20, true], ['lama', 6, true]]);
    const guarded: DraftChoiceCase = {
      ...item,
      truth: {
        ...item.truth,
        get noDraft(): never { throw new Error('the route prior read the no-draft truth'); },
        candidates: item.truth.candidates.map(candidate => ({
          id: candidate.id, hardChecks: candidate.hardChecks,
          get truth(): never { throw new Error('the route prior read a draft truth'); },
        })),
      },
    };
    expect(matchRingYieldsToLamaChooser(guarded)).toBe('remove-planted-mark:lama');
  });

  it('is scored against the recorded choice like any other row', () => {
    const report = evaluateDraftChoice([routed('a', 'remove-planted-mark:match-ring', [['match-ring', 20, true], ['lama', 6, true]])],
      matchRingYieldsToLamaChooser);
    expect(report.all).toMatchObject({ casesImproved: 1, casesWorse: 0, meanLoss: 6, meanMainLoss: 20, newlyVisible: 0 });
  });
});

describe('truth isolation', () => {
  it('keeps the production selector module graph away from the truth loader', () => {
    const selector = join(repository, 'src/lib/automation/generalImage/sources/removalDraftSignals.ts');
    const graph = [...importGraph(selector)].map(file => file.slice(repository.length + 1));
    expect(graph).toContain('src/lib/automation/generalImage/photoPhysicsProfile.ts');
    expect(graph.filter(file => !file.startsWith('src/'))).toEqual([]);
    expect(graph.filter(file => /draftChoice|oracleBudget|truth/i.test(file))).toEqual([]);
    // The walker does see the truth loader when a module imports it.
    const evalGraph = [...importGraph(join(repository, 'scripts/engine-eval/oracleBudget.ts'))].map(file => file.slice(repository.length + 1));
    expect(evalGraph).toContain('scripts/engine-eval/draftChoiceEval.ts');
    expect(evalGraph).toContain('scripts/engine-eval/oracleBudgetMetrics.ts');
  });
});
