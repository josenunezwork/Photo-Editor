import { describe, expect, it } from 'vitest';
import type { RemovalDraftDefectKind, RemovalDraftDefectScores } from '@/lib/automation/generalImage/sources/removalFloorTrigger';
import {
  chooseThreshold, compareWithDeparture, crossValidate, departureThresholdAtRate, fitLogistic, formatDepartureReport,
  joinDepartureRows, ruleEscalates, witnessFeatures, witnessProbability, type EmbedRow, type WitnessRow,
} from './witnessCalibration';

const CLEAN: RemovalDraftDefectScores = {
  maskPixels: 400, maxInscribedRadius: 8, thinRegion: false, retainedContour: null, haloFraction: 0, haloPixels: 0,
  seamStep: 2, surroundStep: 2, interiorHighPassStd: 1, surroundHighPassStd: 1, textureRatio: 1, invertedContour: null,
  chromaHaloFraction: 0, chromaHaloPixels: 0, labSeamStep: 1, labSeamFloor: 1, chromaSeamStep: 1, chromaSeamFloor: 1,
  coherentSeamStep: 0, interiorDeparture: 0, interiorBlotchShare: 0, surroundPlaneSpread: 1, castShadowFraction: 0,
  tonalRingFraction: 0, tonalRingNullFraction: 0, tonalRingDepth: 0,
};

function row(id: string, group: string, bad: boolean, seam: number, kinds: RemovalDraftDefectKind[], extra: Partial<WitnessRow> = {}): WitnessRow {
  return { source: 'choicebank', id, group, family: 'synthetic', bad, loss: null, kinds,
    scores: { ...CLEAN, seamStep: seam, labSeamStep: seam / 2, chromaSeamStep: seam / 2 }, ...extra };
}

/** Bad drafts carry a large seam; one hand-flagged good draft per photo has a small one (a false escalation). */
function bank(): WitnessRow[] {
  const rows: WitnessRow[] = [];
  for (let photo = 0; photo < 6; photo++) {
    const group = `photo-${photo}`;
    rows.push(row(`${group}:bad`, group, true, 12, ['seam']));
    rows.push(row(`${group}:flagged-good`, group, false, 3 + photo * 0.1, ['seam']));
    rows.push(row(`${group}:clean`, group, false, 2, []));
  }
  return rows;
}

describe('witnessCalibration', () => {
  it('fits a model that ranks a large seam above a small one', () => {
    const rows = bank();
    const x = rows.map(item => witnessFeatures(item.scores));
    const model = fitLogistic(x, rows.map(item => item.bad));
    expect(witnessProbability(model, x[0]!)).toBeGreaterThan(witnessProbability(model, x[1]!));
  });

  it('the veto rule never escalates a draft the hand witness calls clean', () => {
    const clean = row('c', 'g', true, 40, []);
    expect(ruleEscalates('veto', clean, 1, 0)).toBe(false);
    expect(ruleEscalates('hand', clean, 1, 0)).toBe(false);
    expect(ruleEscalates('calibrated', clean, 1, 0.5)).toBe(true);
  });

  it('chooses a threshold that keeps every banked row escalating', () => {
    const rows = [row('a', 'g', true, 12, ['seam']), row('banked', 'g', true, 3, ['seam'], { banked: true }), row('b', 'g', false, 3, ['seam'])];
    const threshold = chooseThreshold('veto', rows, [0.9, 0.2, 0.3]);
    expect(threshold).toBeLessThanOrEqual(0.2);
  });

  it('cross-validates by photo, cuts the false escalations and keeps recall', () => {
    const cv = crossValidate(bank());
    expect(cv.groups).toBe(6);
    expect(cv.hand).toMatchObject({ truePositive: 6, falsePositive: 6 });
    expect(cv.veto.truePositive).toBe(6);
    expect(cv.veto.falsePositive).toBeLessThan(cv.hand.falsePositive);
    expect(cv.veto.lostBanked).toEqual([]);
  });

  it('leaves rows the receipt cannot replay out of every fold', () => {
    const rows = [...bank(), row('live:watch', 'live:watch', true, 2, [], { source: 'live', banked: true, replayable: false })];
    const cv = crossValidate(rows);
    expect(cv.groups).toBe(6);
    expect(cv.hand.truePositive + cv.hand.falseNegative).toBe(6);
  });
});

describe('witnessCalibration --embed-rows: witness vs background departure E', () => {
  /** E is high on bad drafts and on the hand-flagged good one of photos 0-2, low elsewhere. */
  const e = (item: WitnessRow, photo: number) => (item.bad ? 0.2 : item.id.endsWith('flagged-good') && photo < 3 ? 0.15 : 0.01);
  const embedRows = (rows: readonly WitnessRow[]): EmbedRow[] => rows.map(item => {
    const [caseId, route] = item.id.split(':') as [string, string];
    return { group: item.group, score: -e(item, Number(item.group.slice(-1))), bad: item.bad, family: item.family,
      case: caseId, draft: `remove-planted-mark:${route}` };
  });

  it('joins by case and route, and counts what does not join', () => {
    const rows = bank();
    const embed = embedRows(rows);
    const join = joinDepartureRows(rows, [...embed.slice(1), { ...embed[1]!, case: 'other', draft: 'x:y' }]);
    expect(join.rows).toHaveLength(rows.length - 1);
    expect(join.witnessOnly).toEqual([rows[0]!.id]);
    expect(join.embedOnly).toBe(1);
    expect(join.rows[0]!.e).toBe(0.15);
    const flipped = joinDepartureRows(rows, embed.map((item, i) => (i === 2 ? { ...item, bad: !item.bad } : item)));
    expect(flipped.mismatched).toEqual([rows[2]!.id]);
    expect(() => joinDepartureRows(rows, [embed[0]!, embed[0]!])).toThrow(/Two E rows/);
  });

  it('picks the lowest E threshold at or under the false-escalation rate', () => {
    const rows = bank().map((item, i) => ({ row: item, e: i / 100 }));
    const threshold = departureThresholdAtRate(rows, 0.5);
    const good = rows.filter(item => !item.row.bad);
    expect(good.filter(item => item.e >= threshold).length / good.length).toBeLessThanOrEqual(0.5);
    expect(departureThresholdAtRate(rows.filter(item => item.row.bad), 0)).toBe(Infinity);
  });

  it('reports witness, E and witness|E leave-one-photo-out, with agreement', () => {
    const rows = bank();
    const join = joinDepartureRows(rows, embedRows(rows));
    const cv = compareWithDeparture(join.rows, 0.1);
    expect(cv.groups).toBe(6);
    expect(cv.matched.witness).toMatchObject({ truePositive: 6, falsePositive: 6, falseNegative: 0 });
    // Fixed threshold: E flags every bad draft and the three high-E flagged-good drafts.
    expect(cv.frozen!.departure).toMatchObject({ truePositive: 6, falsePositive: 3, trueNegative: 9 });
    expect(cv.frozen!.either).toMatchObject({ truePositive: 6, falsePositive: 6 });
    expect(cv.frozen!.agreement.table).toEqual({ bothTrue: 9, aOnly: 3, bOnly: 0, bothFalse: 6 });
    expect(cv.frozen!.agreement.n).toBe(18);
    const text = formatDepartureReport(join, cv);
    expect(text).toMatch(/18 joined drafts, photo groups 6/);
    expect(text).toMatch(/witness\|E/);
    expect(text).toMatch(/AC1 [-0-9.]+ kappa [-0-9.]+/);
  });
});
