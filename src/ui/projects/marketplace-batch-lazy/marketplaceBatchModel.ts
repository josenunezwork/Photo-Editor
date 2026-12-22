import type { ProfileVerdict } from '@/lib/marketplace/checker';
import type { MarketplaceReportImage, MarketplaceReportOutput } from '@/lib/marketplace/report';
import { COPY, RULE_HELP, RULE_LABELS } from './marketplaceBatchCopy';
import type { MarketplaceRunResult } from './marketplaceRun';
export interface ResultCard { name: string; image: MarketplaceReportImage; output?: MarketplaceReportOutput; verdict: 'error' | 'fail' | 'warn' | 'pass' }
export function orderMarketplaceResults(cards: readonly ResultCard[]): ResultCard[] {
  const rank = { error: 0, fail: 1, warn: 2, pass: 3 }; return [...cards].sort((a, b) => rank[a.verdict] - rank[b.verdict] || a.name.localeCompare(b.name));
}
export function resultCards(result: MarketplaceRunResult): ResultCard[] { return orderMarketplaceResults(result.report.images.flatMap<ResultCard>(image => { const name = image.source.path.split('/').pop() || image.stem; return image.error ? [{ name, image, verdict: 'error' }] : image.outputs.map(output => ({ name, image, output, verdict: output.verdict.overall })); })); }
export function ruleReasons(verdict: ProfileVerdict) { return verdict.rules.filter(rule => rule.verdict !== 'pass').sort((a, b) => verdict.driftOverride ? Number(b.rule === 'drift') - Number(a.rule === 'drift') : 0).map(rule => ({ ...rule, label: RULE_LABELS[rule.rule], help: rule.limit.includes('not measured') ? COPY.notMeasured(RULE_LABELS[rule.rule]) : RULE_HELP[rule.rule], value: rule.value === null ? '—' : String(Number(rule.value.toPrecision(4))) })); }
/** How the photos in one marketplace's set compare. One photo has nothing to compare with, so it gets no line. */
export function setNotes(sets: MarketplaceRunResult['report']['set']): { profileId: string; text: string }[] {
  return Object.entries(sets).filter(([, set]) => set.count > 1).map(([profileId, set]) => {
    const odd = [...new Set(set.outliers.map(outlier => outlier.stem))];
    const same = set.presetHashIdentical && set.layoutHashIdentical;
    return { profileId, text: [odd.length ? COPY.setOdd(odd) : same ? COPY.setMatches : '', same ? '' : COPY.setMixed].filter(Boolean).join(' ') };
  });
}
export function exportPlan(result: MarketplaceRunResult, includeWarnings: boolean): { blob: Blob; fileName: string }[] {
  const seen = new Set<string>(); const out: { blob: Blob; fileName: string }[] = [];
  for (const image of result.report.images) for (const output of image.outputs) {
    if (output.verdict.overall !== 'pass' && !(includeWarnings && output.verdict.overall === 'warn')) continue;
    const blob = result.files.get(output.path); if (!blob) continue;
    const base = `${image.stem}-${output.profileId}`; let fileName = `${base}.png`, n = 2; while (seen.has(fileName.toLowerCase())) fileName = `${base}_${n++}.png`; seen.add(fileName.toLowerCase()); out.push({ blob, fileName });
  } return out;
}
