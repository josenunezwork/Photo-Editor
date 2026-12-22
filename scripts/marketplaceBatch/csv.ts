// report.csv (MKT1 lane C): one row per image × profile, in report order. An image that could not
// be processed still gets one row per profile with verdict `error`, so the row count is always
// images × profiles. Values are copied from report.json; nothing is recomputed here.
import type { MarketplaceBatchReportV1 } from '@/lib/marketplace';

import type { AnsweredImage } from './holds';

export const CSV_COLUMNS = [
  'stem', 'profile', 'verdict', 'driftOverride', 'failedRules', 'warnedRules', 'route', 'width', 'height',
  'bgExact255Fraction', 'bgMinChannel', 'bgNon255Count', 'fillLongest', 'fillArea', 'centreOffsetX', 'centreOffsetY',
  'haloResidualP95', 'haloDarkeningP95', 'fringeInnerMean', 'enclosedHoles', 'suspectedFilledHoles', 'backdropLeaks', 'specks',
  'driftP99', 'driftMax', 'driftCoreCoverage', 'components', 'shadowFootprintFraction', 'shadowMaxDarkening',
  'segmentationStatus', 'opaqueShare', 'visibleFraction', 'sourceBorderContact', 'enlargement', 'subjectContrast', 'canvasReason', 'path', 'error', 'segmentationReason', 'mattePath', 'photoVerdict', 'photoReason',
] as const;

function cell(value: unknown): string {
  if (value === null || value === undefined) return '';
  const text = typeof value === 'number' ? (Number.isInteger(value) ? value.toString() : Number(value.toPrecision(6)).toString()) : String(value);
  return /[",\n\r]/.test(text) ? '"' + text.replace(/"/g, '""') + '"' : text;
}

export function buildCsv(report: MarketplaceBatchReportV1, profileIds: readonly string[]): string {
  const lines = [CSV_COLUMNS.join(',')];
  for (const image of report.images as readonly AnsweredImage[]) {
    const route = image.segmentation?.route ?? '';
    for (const profileId of profileIds) {
      const output = image.outputs.find(entry => entry.profileId === profileId);
      if (!output) {
        const held = image.error === null && image.verdict === 'held';
        lines.push(CSV_COLUMNS.map(column => cell(column === 'stem' ? image.stem : column === 'profile' ? profileId : column === 'verdict' ? (held ? 'held' : 'error') : column === 'photoVerdict' ? image.verdict : column === 'photoReason' ? image.reason : column === 'route' ? route : column === 'error' ? image.error ?? (held ? null : 'no output') : null)).join(','));
        continue;
      }
      const m = output.metrics; const v = output.verdict;
      const row: Record<(typeof CSV_COLUMNS)[number], unknown> = {
        stem: image.stem, profile: profileId, verdict: v.overall, driftOverride: v.driftOverride,
        failedRules: v.rules.filter(rule => rule.verdict === 'fail').map(rule => rule.rule).join(' '),
        warnedRules: v.rules.filter(rule => rule.verdict === 'warn').map(rule => rule.rule).join(' '),
        route, width: m.width, height: m.height,
        bgExact255Fraction: m.bgExact255Fraction, bgMinChannel: m.bgMinChannel, bgNon255Count: m.bgNon255Count,
        fillLongest: m.fillLongest, fillArea: m.fillArea, centreOffsetX: m.centreOffset.x, centreOffsetY: m.centreOffset.y,
        haloResidualP95: m.haloOuter.residualP95, haloDarkeningP95: m.haloOuter.darkeningP95, fringeInnerMean: m.fringeInner.mean,
        enclosedHoles: m.enclosedBackgroundComponents.count, suspectedFilledHoles: m.suspectedFilledHoles.count,
        backdropLeaks: m.backdropLeaks.count, specks: m.specks.count,
        driftP99: m.drift.p99, driftMax: m.drift.max, driftCoreCoverage: m.drift.coreCoverage, components: m.components,
        shadowFootprintFraction: m.shadow.footprintFraction, shadowMaxDarkening: m.shadow.maxDarkening,
        segmentationStatus: image.segmentation?.status ?? '', opaqueShare: m.subject.opaqueShare, visibleFraction: m.subject.visibleFraction,
        sourceBorderContact: m.source?.borderContact, enlargement: m.source?.enlargement,
        subjectContrast: m.source?.contrast?.measured ? m.source.contrast.edgeRatio : null, canvasReason: output.canvasChoice?.reason,
        path: output.path, error: null,
        segmentationReason: image.segmentation?.reason, mattePath: image.segmentation?.mattePath, photoVerdict: image.verdict, photoReason: image.reason,
      };
      lines.push(CSV_COLUMNS.map(column => cell(row[column])).join(','));
    }
  }
  return lines.join('\n') + '\n';
}
