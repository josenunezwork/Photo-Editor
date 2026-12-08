import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { serializeSourcePriorTable, type SourcePriorFeatures } from '@/lib/automation/generalImage/sources/sourcePriorTable';
import { developmentSplit } from './developmentSplit';
import {
  competitionFromDumpCase, competitionFromReceipt, competitionsFromBudgetCsv, competitionsFromDump, competitionsFromReceipts,
  fitAndScore, plantedCaseFeatures, routeSourceKind, type SourcePriorCompetition,
} from './fitSourcePriors';

const OPAQUE_SAM: SourcePriorFeatures = {
  requestClass: 'remove-object', surfaceKind: 'textured', grounding: 'tier1-sam', transmittance: 'opaque',
  periodicity: 'aperiodic', sizeBand: 'medium',
};
const TRANSLUCENT_STROKE: SourcePriorFeatures = { ...OPAQUE_SAM, grounding: 'tier1-mark-stroke', transmittance: 'translucent' };
const hashOn = (side: 'tune' | 'check', seed: number) => {
  for (let i = seed; ; i += 1) {
    const hash = i.toString(16).padStart(64, '0');
    if (developmentSplit(hash) === side) return hash;
  }
};
const receipt = (outcomes: { kind: string; refused: boolean }[]) => ({
  diagnostics: { workerSourceOutcomes: outcomes.map(outcome => ({ ...outcome, summary: 'Worker refused: photo IMG_0001.jpg' })) },
});
const scratch: string[] = [];
afterAll(async () => { for (const dir of scratch) await rm(dir, { recursive: true, force: true }); });
const tempDir = async () => { const dir = await mkdtemp(join(tmpdir(), 'fit-source-priors-')); scratch.push(dir); return dir; };

describe('routeSourceKind and plantedCaseFeatures', () => {
  it('maps draft routes to local source kinds and leaves the planned baseline unattributed', () => {
    expect(routeSourceKind('remove-planted-mark:donor')).toBe('inpaint:donor');
    expect(routeSourceKind('remove-planted-mark:lama')).toBe('inpaint:lama');
    expect(routeSourceKind('remove-planted-mark:match-ring')).toBe('fill:match-ring');
    expect(routeSourceKind('layer-1:remove-mark')).toBe('op:remove-mark');
    expect(routeSourceKind('remove-planted-mark:baseline')).toBeNull();
    expect(routeSourceKind('remove-planted-mark:baseline/before-refine')).toBeNull();
  });

  it('derives physical features from family and grounding, leaving unrecorded ones unknown', () => {
    expect(plantedCaseFeatures('opaque', 'mark-stroke')).toEqual({
      requestClass: 'remove-overlay', surfaceKind: 'unknown', grounding: 'tier1-mark-stroke', transmittance: 'opaque',
      periodicity: 'unknown', sizeBand: 'unknown',
    });
    expect(plantedCaseFeatures('periodic', 'find')).toMatchObject({ grounding: 'tier1-sam', transmittance: 'translucent', periodicity: 'periodic' });
  });
});

describe('budget csv adapter', () => {
  it('counts the route winner as won and a different main choice as lost, on the photo split', () => {
    const header = 'case,family,grounding,sourceSha256,arm,id';
    const tune = hashOn('tune', 1), check = hashOn('check', 1);
    const rows = [
      `a-1,opaque,find,${tune},main,remove-planted-mark:lama`,
      `a-1,opaque,find,${tune},route,remove-planted-mark:donor`,
      `a-1,opaque,find,${tune},ink,remove-planted-mark:match-ring`,
      `b-1,shadow,mark-stroke,${check},main,remove-planted-mark:baseline`,
      `b-1,shadow,mark-stroke,${check},route,remove-planted-mark:baseline`,
    ];
    const [a, b] = competitionsFromBudgetCsv([header, ...rows].join('\n'));
    expect(a).toMatchObject({ split: 'tune', observations: [
      { sourceKind: 'inpaint:donor', outcome: 'won' }, { sourceKind: 'inpaint:lama', outcome: 'lost' }] });
    expect(a!.observations).toHaveLength(2);
    expect(b).toMatchObject({ split: 'check', observations: [] });
  });

  it('reads the committed error-budget table without error', async () => {
    const text = await readFile(join(process.cwd(), 'docs/engine-loop/error-budget-cases.csv'), 'utf8');
    const competitions = competitionsFromBudgetCsv(text);
    expect(competitions).toHaveLength(80);
    const report = fitAndScore('toolkit-csv', competitions);
    // Planted cases record no surface kind, so the committed table alone can never prune a source.
    expect(report.skipCells).toEqual([]);
    expect(report.check.pruned).toBe(0);
  });
});

describe('draft-choice dump adapter', () => {
  const stored = (group: string, sha: string, losses: Record<string, number>) => ({
    group, sourceSha256: sha, width: 100, height: 100, matte: { roi: { width: 20, height: 10 } },
    candidates: Object.entries(losses).map(([id, loss]) => ({ id, truth: { loss, outsideChanged: 0 } })),
  });

  it('marks the truth-best kind won and every other rendered kind lost, with the size band from the matte', () => {
    const item = competitionFromDumpCase('v2-opaque-3-find', stored('opaque', hashOn('tune', 7), {
      'x:baseline': 9, 'x:donor': 4, 'x:lama': 4, 'x:match-ring': 12,
    }));
    expect(item.features).toMatchObject({ grounding: 'tier1-sam', transmittance: 'opaque', sizeBand: 'medium' });
    expect(item.observations.map(o => `${o.sourceKind}=${o.outcome}`)).toEqual([
      'inpaint:donor=won', 'inpaint:lama=won', 'fill:match-ring=lost']);
  });

  it('reads only manifest.json and case.json, and refuses a held-out path', async () => {
    const root = await tempDir();
    await writeFile(join(root, 'manifest.json'), JSON.stringify({ cases: [{ id: 'opaque-1', candidates: 2 }] }));
    await mkdir(join(root, 'opaque-1'));
    await writeFile(join(root, 'opaque-1', 'case.json'), JSON.stringify(stored('opaque', hashOn('check', 3), { 'x:donor': 1, 'x:lama': 2 })));
    const [item] = await competitionsFromDump(root);
    expect(item).toMatchObject({ split: 'check' });
    await expect(competitionsFromDump(join(root, 'heldout'))).rejects.toThrow(/development metadata only/);
    await expect(competitionsFromDump(join(root, 'Hold-Out'.replace('-', '')))).rejects.toThrow(/development metadata only/);
  });
});

describe('receipt adapter and fit', () => {
  it('reads the kinds a live receipt records (the layer-source request kinds)', () => {
    // Saved live receipts hold remove-mark / donor / lama; before the map they yielded no observation at all.
    const item = competitionFromReceipt(OPAQUE_SAM, receipt([
      { kind: 'remove-mark', refused: true }, { kind: 'donor', refused: true }, { kind: 'lama', refused: false },
      { kind: 'somebody-else', refused: true },
    ]));
    expect(item.observations).toEqual([
      { features: OPAQUE_SAM, sourceKind: 'op:remove-mark', outcome: 'refused' },
      { features: OPAQUE_SAM, sourceKind: 'inpaint:donor', outcome: 'refused' },
      { features: OPAQUE_SAM, sourceKind: 'inpaint:lama', outcome: 'admitted' },
    ]);
  });

  it('counts refusals as failures and other outcomes as admitted, ignoring summaries and unknown kinds', () => {
    const item = competitionFromReceipt(OPAQUE_SAM, receipt([
      { kind: 'op:remove-mark', refused: true }, { kind: 'inpaint:lama', refused: false }, { kind: 'source:generative', refused: true },
    ]));
    expect(item.observations).toEqual([
      { features: OPAQUE_SAM, sourceKind: 'op:remove-mark', outcome: 'refused' },
      { features: OPAQUE_SAM, sourceKind: 'inpaint:lama', outcome: 'admitted' },
    ]);
  });

  it('fits a skip for a kind refused on every opaque SAM run, keeps it on translucent strokes, and leaks no names', async () => {
    const root = await tempDir();
    const entries = [];
    for (let i = 0; i < 12; i += 1) {
      const name = `run-${i}-store-photo.json`;
      await writeFile(join(root, name), JSON.stringify(receipt([
        { kind: 'op:remove-mark', refused: true }, { kind: 'inpaint:donor', refused: true }, { kind: 'inpaint:lama', refused: false },
      ])));
      entries.push({ path: name, features: OPAQUE_SAM });
      // The same runs twice over, as each live run competes twice on this class.
      entries.push({ path: name, features: OPAQUE_SAM });
    }
    for (let i = 0; i < 4; i += 1) {
      const name = `stroke-${i}.json`;
      await writeFile(join(root, name), JSON.stringify(receipt([{ kind: 'op:remove-mark', refused: false }])));
      entries.push({ path: name, features: TRANSLUCENT_STROKE });
    }
    await writeFile(join(root, 'manifest.json'), JSON.stringify({ receipts: entries }));
    const competitions = await competitionsFromReceipts(join(root, 'manifest.json'));
    const report = fitAndScore('toolkit-live', competitions);
    expect([...report.skipCells].sort()).toEqual([
      'remove-object|textured|tier1-sam|opaque|aperiodic|medium inpaint:donor',
      'remove-object|textured|tier1-sam|opaque|aperiodic|medium op:remove-mark',
    ]);
    expect(report.fitted).toMatchObject({ pruned: 48, prunedWinners: 0, prunedRefusals: 48 });
    const text = serializeSourcePriorTable(report.table);
    expect(text).not.toMatch(/run-|store|photo|IMG|json|\/|[0-9a-f]{16}/);
  });

  it('never fits on the check split', () => {
    const check: SourcePriorCompetition = { split: 'check', features: OPAQUE_SAM,
      observations: Array.from({ length: 30 }, () => ({ features: OPAQUE_SAM, sourceKind: 'op:remove-mark', outcome: 'refused' as const })) };
    const report = fitAndScore('toolkit-split', [check]);
    expect(report.table.cells).toEqual({});
    expect(report.check).toMatchObject({ observations: 30, pruned: 0 });
  });

  it('refuses a receipt manifest that reaches a held-out folder', async () => {
    const root = await tempDir();
    await writeFile(join(root, 'manifest.json'), JSON.stringify({ receipts: [{ path: '../heldout/receipt.json', features: OPAQUE_SAM }] }));
    await expect(competitionsFromReceipts(join(root, 'manifest.json'))).rejects.toThrow(/development metadata only/);
  });
});
