import { parseMethodSampleWitness, type MethodSampleWitness } from './methodSampleProof';
import { METHOD_MODEL_COPY } from './methodModelCopy';

/** Features come from a local inventory. Unknown material or background evidence remains null. */
export interface MethodSampleOption {
  readonly sample: MethodSampleWitness;
  readonly group: string;
  readonly alpha: number | null;
  readonly plainBackground: number | null;
  readonly subjectConfidence: number | null;
  readonly tone: number | null;
  readonly materialRisk: number | null;
}
export interface MethodSampleSelectionView {
  readonly selected: readonly MethodSampleOption[];
  readonly uncoveredGroups: readonly string[];
  readonly canTry: boolean;
  readonly message: string | null;
  readonly coverageMessage: string | null;
  readonly featureMessage: string | null;
}
const featureKeys = ['alpha', 'plainBackground', 'subjectConfidence', 'tone', 'materialRisk'] as const;
function inventoryValid(options: readonly MethodSampleOption[]): boolean {
  return options.every(o => parseMethodSampleWitness(o.sample) && typeof o.group === 'string' && o.group.length <= 128
    && featureKeys.every(k => o[k] === null || typeof o[k] === 'number' && Number.isFinite(o[k]) && o[k] >= 0 && o[k] <= 1))
    && new Set(options.map(o => o.sample.id)).size === options.length;
}
export function methodSampleSelectionView(options: readonly MethodSampleOption[], selectedIds: readonly string[]): MethodSampleSelectionView {
  const selected = selectedIds.flatMap(id => options.find(o => o.sample.id === id) ?? []);
  const valid = inventoryValid(options) && selected.length === selectedIds.length && new Set(selectedIds).size === selectedIds.length
    && new Set(selected.map(o => o.sample.originalByteDigest)).size === selected.length;
  const groups = [...new Set(options.map(o => o.group))].sort();
  const uncoveredGroups = groups.filter(group => !selected.some(o => o.group === group));
  const message = !valid || selected.length < 3 ? METHOD_MODEL_COPY.tooFewSamples : selected.length > 5 ? METHOD_MODEL_COPY.tooManySamples : null;
  return { selected, uncoveredGroups, canTry: valid && selected.length >= 3 && selected.length <= 5, message,
    coverageMessage: uncoveredGroups.length ? METHOD_MODEL_COPY.uncovered : null,
    featureMessage: selected.some(o => featureKeys.some(k => o[k] === null)) ? METHOD_MODEL_COPY.unknownFeatures : null };
}
function vector(o: MethodSampleOption): readonly number[] {
  const { width, height } = o.sample;
  return [width / (width + height), Math.log2(width * height) / 28, ...featureKeys.map(k => o[k] ?? 0.5)];
}
const distance = (a: readonly number[], b: readonly number[]) => a.reduce((sum, v, i) => sum + (v - b[i]!) ** 2, 0);
/** A medoid starts the selection; farthest remaining features and uncovered groups supply difficult extremes. */
export function suggestMethodSamples(options: readonly MethodSampleOption[], count = 3): MethodSampleSelectionView {
  if (!inventoryValid(options) || !Number.isInteger(count) || count < 3 || count > 5) return methodSampleSelectionView(options, []);
  const candidates = [...options].sort((a, b) => a.sample.id < b.sample.id ? -1 : a.sample.id > b.sample.id ? 1 : 0)
    .filter((o, i, all) => all.findIndex(c => c.sample.originalByteDigest === o.sample.originalByteDigest) === i);
  const vectors = new Map(candidates.map(o => [o, vector(o)]));
  const centre = Array.from({ length: 7 }, (_, i) => candidates.reduce((sum, c) => sum + vectors.get(c)![i]!, 0) / Math.max(1, candidates.length));
  const score = (o: MethodSampleOption) => distance(vectors.get(o)!, centre);
  const first = [...candidates].sort((a, b) => score(a) - score(b))[0];
  const selected = first ? [first] : [];
  while (selected.length < Math.min(count, candidates.length)) {
    const remaining = candidates.filter(c => !selected.includes(c));
    const rank = (o: MethodSampleOption) => Math.min(...selected.map(s => distance(vectors.get(o)!, vectors.get(s)!)))
      + (selected.some(s => s.group === o.group) ? 0 : 8);
    const next = remaining.sort((a, b) => rank(b) - rank(a))[0];
    if (!next) break;
    selected.push(next);
  }
  return methodSampleSelectionView(options, selected.map(o => o.sample.id));
}
/** Replacing a sample changes only local selection; callers must request fresh proof for the resulting context. */
export function replaceMethodSample(options: readonly MethodSampleOption[], selectedIds: readonly string[], oldId: string, newId: string): MethodSampleSelectionView {
  return methodSampleSelectionView(options, selectedIds.map(id => id === oldId ? newId : id));
}
