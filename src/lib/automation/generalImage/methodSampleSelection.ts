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
const subjectPriority = (option: MethodSampleOption) => option.subjectConfidence === null ? 1 : option.subjectConfidence > 0 ? 2 : 0;

/** Prefer photos with a found product. If there aren't three, try unmeasured photos before known failures. */
export function suggestMethodSamples(options: readonly MethodSampleOption[], count = 3): MethodSampleSelectionView {
  if (!inventoryValid(options) || !Number.isInteger(count) || count < 3 || count > 5) return methodSampleSelectionView(options, []);
  const ordered = [...options].sort((a, b) => subjectPriority(b) - subjectPriority(a)
    || (a.sample.id < b.sample.id ? -1 : a.sample.id > b.sample.id ? 1 : 0));
  const distinct = new Map<string, MethodSampleOption>();
  for (const option of ordered) {
    if (!distinct.has(option.sample.originalByteDigest)) distinct.set(option.sample.originalByteDigest, option);
  }
  const candidates = [...distinct.values()];
  if (!candidates.length) return methodSampleSelectionView(options, []);
  const foundCount = candidates.filter(o => subjectPriority(o) === 2).length;
  const target = Math.min(count, Math.max(3, foundCount), candidates.length);
  const preferred = candidates.filter(o => subjectPriority(o) === subjectPriority(candidates[0]!));
  const vectors = new Map(candidates.map(o => [o, vector(o)]));
  const centre = Array.from({ length: 7 }, (_, i) => preferred.reduce((sum, c) => sum + vectors.get(c)![i]!, 0) / preferred.length);
  const score = (o: MethodSampleOption) => distance(vectors.get(o)!, centre);
  const selected = [preferred.sort((a, b) => score(a) - score(b))[0]!];
  while (selected.length < target) {
    const remaining = candidates.filter(c => !selected.includes(c));
    const rank = (o: MethodSampleOption) => Math.min(...selected.map(s => distance(vectors.get(o)!, vectors.get(s)!)))
      + (selected.some(s => s.group === o.group) ? 0 : 8);
    selected.push(remaining.sort((a, b) => subjectPriority(b) - subjectPriority(a) || rank(b) - rank(a))[0]!);
  }
  return methodSampleSelectionView(options, selected.map(o => o.sample.id));
}
/** Replacing a sample changes only local selection; callers must request fresh proof for the resulting context. */
export function replaceMethodSample(options: readonly MethodSampleOption[], selectedIds: readonly string[], oldId: string, newId: string): MethodSampleSelectionView {
  return methodSampleSelectionView(options, selectedIds.map(id => id === oldId ? newId : id));
}
