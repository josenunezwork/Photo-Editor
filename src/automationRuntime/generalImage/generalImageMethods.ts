import { sha256Bytes } from '@/lib/automation/core/digest';
import { decodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import {
  digestGeneralImageMethodDefinition,
  digestGeneralImageMethodInvocation,
  generalImageMethodMetadata,
  parseGeneralImageMethodDefinition,
  parseGeneralImageMethodInvocation,
  parseGeneralImageMethodVersion,
  validateGeneralImageMethodInvocation,
} from '@/lib/automation/generalImage/methodProtocol';
import { GENERAL_IMAGE_METHOD_LIMITS, type GeneralImageMethodExecution, type GeneralImageMethodInvocation, type GeneralImageMethodMetadata, type GeneralImageMethodTrial, type GeneralImageMethodVersion, type GeneralImageMethodView, type GeneralImageSelectedMethodEvidence } from '@/lib/automation/generalImage/methodTypes';
import type { GeneralImageAsset, GeneralImagePixels } from '@/lib/automation/generalImage/types';

function freezeValue<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) freezeValue(child);
    Object.freeze(value);
  }
  return value;
}

const candidateKey = (taskId: string, candidateId: string) => JSON.stringify([taskId, candidateId]);

type Entry = { version: GeneralImageMethodVersion; trials: GeneralImageMethodTrial[]; retired: boolean; selected: boolean };

async function pixelsDigest(pixels: GeneralImagePixels): Promise<string> {
  const bytes = decodeGeneralImagePixels(pixels);
  if (bytes === null) throw new Error('Invalid image pixels.');
  return sha256Bytes(bytes);
}

/** Assignment-local method identity and host-observed trials; no record grants execution authority. */
export class GeneralImageMethods {
  private readonly entries: Entry[] = [];
  private readonly candidateTrials = new Map<string, { entry: Entry; index: number; requirementIds: readonly string[] }>();
  private loaded: GeneralImageMethodVersion | null = null;
  private invocationSequence = 0;
  private priorSources: readonly GeneralImageSelectedMethodEvidence[] = [];
  constructor(private readonly id: () => string) {}

  async addSelected(values: readonly GeneralImageMethodVersion[], evidence: readonly GeneralImageSelectedMethodEvidence[] = []): Promise<boolean> {
    if (values.length > GENERAL_IMAGE_METHOD_LIMITS.methods) return false;
    const entries: Entry[] = [];
    for (const value of values) {
      const parsed = parseGeneralImageMethodVersion(value);
      if (!parsed || await digestGeneralImageMethodDefinition(parsed.definition) !== parsed.contentDigest || entries.some(entry => entry.version.methodId === parsed.methodId && entry.version.contentDigest === parsed.contentDigest)) return false;
      entries.push({ version: freezeValue(parsed), trials: [], retired: false, selected: true });
    }
    if (evidence.length > values.length || evidence.some(item => !/^[a-f0-9]{64}$/.test(item.sourceDigest) || (item.serviceContextDigest !== undefined && !/^[a-f0-9]{64}$/.test(item.serviceContextDigest)) || !entries.some(entry => entry.version.methodId === item.methodId && entry.version.contentDigest === item.contentDigest)) || new Set(evidence.map(item => `${item.methodId}:${item.contentDigest}`)).size !== evidence.length) return false;
    this.priorSources = evidence.map(item => ({ ...item }));
    this.entries.push(...entries);
    return true;
  }

  async create(value: unknown, parentDigest: string | null, model: string, route: 'routine' | 'repair'): Promise<GeneralImageMethodVersion | null> {
    const definition = parseGeneralImageMethodDefinition(value);
    if (!definition || this.remainingCreations() === 0) return null;
    const parent = parentDigest === null ? null : this.entries.find(entry => entry.version.contentDigest === parentDigest);
    if (parentDigest !== null && !parent) return null;
    const contentDigest = await digestGeneralImageMethodDefinition(definition);
    if (this.entries.some(entry => entry.version.contentDigest === contentDigest)) return null;
    const version = parseGeneralImageMethodVersion({ methodId: parent?.version.methodId ?? `method-${this.id()}`, version: parent ? parent.version.version + 1 : 1, contentDigest, parentDigest, definition, provenance: { model, route } });
    if (!version || this.entries.some(entry => entry.version.methodId === version.methodId && entry.version.version === version.version)) return null;
    this.entries.push({ version: freezeValue(version), trials: [], retired: false, selected: false });
    return version;
  }

  inspect(methodId: string, contentDigest: string): GeneralImageMethodVersion | null { return this.entries.find(entry => entry.version.methodId === methodId && entry.version.contentDigest === contentDigest)?.version ?? null; }
  find(methodId: string, contentDigest: string): GeneralImageMethodVersion | null {
    return this.entries.find(entry => !entry.retired && entry.version.methodId === methodId && entry.version.contentDigest === contentDigest)?.version ?? null;
  }
  reusable(methodId: string, contentDigest: string): GeneralImageMethodVersion | null { return this.find(methodId, contentDigest); }
  remainingCreations(): number { return GENERAL_IMAGE_METHOD_LIMITS.createdVersions - this.entries.filter(entry => !entry.selected).length; }
  load(methodId: string, contentDigest: string): boolean {
    this.loaded = this.find(methodId, contentDigest);
    return this.loaded !== null;
  }
  loadedMethod(): GeneralImageMethodVersion | null { return this.loaded; }
  retire(methodId: string, contentDigest: string): boolean {
    const entry = this.entries.find(item => item.version.methodId === methodId && item.version.contentDigest === contentDigest);
    if (!entry) return false;
    entry.retired = true;
    if (this.loaded?.contentDigest === contentDigest) this.loaded = null;
    return true;
  }
  metadata(): readonly GeneralImageMethodMetadata[] { return this.entries.filter(entry => !entry.retired).map(entry => generalImageMethodMetadata(entry.version)); }
  hasSelected(): boolean { return this.entries.some(entry => entry.selected && !entry.retired); }
  views(): readonly GeneralImageMethodView[] {
    return this.entries.filter(entry => !entry.selected || entry.trials.length > 0).map(({ version, trials, selected, retired }) => { const trial = trials.at(-1); return { methodId: version.methodId, version: version.version, contentDigest: version.contentDigest, name: version.definition.name, status: trial?.outcome ?? 'unreviewed', trials: trials.length, origin: selected ? 'reused' : 'created', retired, ...(selected ? { saved: true } : {}), latestTrial: trial ? { outcome: trial.outcome, requirementIds: trial.review?.requirementIds ?? [], summary: null } : null }; });
  }
  export(methodId: string, digest: string, taskId: string, intentEpoch: number, eligible: ReadonlySet<string>): GeneralImageMethodVersion | null {
    const entry = this.entries.find(item => item.version.methodId === methodId && item.version.contentDigest === digest);
    return entry?.trials.some(trial => trial.outcome === 'tested-here' && trial.taskId === taskId && trial.intentEpoch === intentEpoch && trial.candidateId !== null && eligible.has(trial.candidateId)) ? entry.version : null;
  }

  evidence(methodId: string, digest: string, taskId: string, intentEpoch: number, eligible: ReadonlySet<string>): Readonly<{ basis: 'model' | 'human'; requirementCount: number; sourceDigest: string; serviceContextDigest?: string }> | null {
    const entry = this.entries.find(item => item.version.methodId === methodId && item.version.contentDigest === digest);
    const trial = entry ? [...entry.trials].reverse().find(item => item.outcome === 'tested-here' && item.taskId === taskId && item.intentEpoch === intentEpoch && item.candidateId !== null && eligible.has(item.candidateId)) : undefined;
    return trial?.review ? { basis: trial.review.basis, requirementCount: trial.review.requirementIds.length, sourceDigest: trial.sourceDigest, ...(trial.serviceContextDigest ? { serviceContextDigest: trial.serviceContextDigest } : {}) } : null;
  }

  proves(candidateId: string, taskId: string, intentEpoch: number, required: readonly string[], kind: 'method-tested' | 'method-reused'): boolean {
    const binding = this.candidateTrials.get(candidateKey(taskId, candidateId));
    const trial = binding?.entry.trials[binding.index];
    if (!binding || !trial || trial.outcome !== 'tested-here' || trial.taskId !== taskId || trial.intentEpoch !== intentEpoch || trial.candidateId !== candidateId || !trial.review || required.length === 0 || required.some(id => !binding.requirementIds.includes(id) || !trial.review!.requirementIds.includes(id))) return false;
    if (kind === 'method-tested') return true;
    return binding.entry.trials.some(other => other !== trial && other.outcome === 'tested-here' && other.methodDigest === trial.methodDigest && other.sourceDigest !== trial.sourceDigest && (binding.entry.version.definition.artifact.kind !== 'image-service' || !!trial.serviceContextDigest && other.serviceContextDigest === trial.serviceContextDigest))
      || this.priorSources.some(other => other.methodId === binding.entry.version.methodId && other.contentDigest === trial.methodDigest && other.sourceDigest !== trial.sourceDigest && (binding.entry.version.definition.artifact.kind !== 'image-service' || !!trial.serviceContextDigest && other.serviceContextDigest === trial.serviceContextDigest));
  }

  async begin(version: GeneralImageMethodVersion, value: GeneralImageMethodInvocation, assets: readonly GeneralImageAsset[], taskId: string, intentEpoch: number, regionDigest: string | null, serviceContextDigest?: string): Promise<Readonly<{ execution: GeneralImageMethodExecution; invocationId: string }> | null> {
    const entry = this.entries.find(item => !item.retired && item.version.methodId === version.methodId && item.version.contentDigest === version.contentDigest);
    if (!entry) return null;
    version = entry.version;
    if (version.definition.artifact.kind === 'image-service' ? !serviceContextDigest || !/^[a-f0-9]{64}$/.test(serviceContextDigest) : serviceContextDigest !== undefined) return null;
    const invocation = parseGeneralImageMethodInvocation(value);
    if (!entry || !invocation || entry.trials.length >= GENERAL_IMAGE_METHOD_LIMITS.trials || !validateGeneralImageMethodInvocation(version.definition, invocation, assets)) return null;
    const source = assets.find(asset => asset.role === 'source');
    const protection = assets.find(asset => asset.role === 'mask');
    if (!source) return null;
    const [invocationDigest, sourceDigest, protectionDigest, referenceDigests] = await Promise.all([
      digestGeneralImageMethodInvocation(invocation), pixelsDigest(source), protection ? pixelsDigest(protection) : Promise.resolve(null),
      Promise.all(invocation.referenceBindings.map(async binding => ({ name: binding.name, digest: await pixelsDigest(assets.find(asset => asset.id === binding.assetId)!) }))),
    ]);
    const previousFailure = entry.trials.some(trial => trial.outcome === 'failed-here' && trial.taskId === taskId && trial.intentEpoch === intentEpoch && trial.methodDigest === version.contentDigest && trial.invocationDigest === invocationDigest && trial.serviceContextDigest === serviceContextDigest && trial.sourceDigest === sourceDigest && trial.protectionDigest === protectionDigest && trial.effectiveRegionDigest === regionDigest && JSON.stringify(trial.referenceDigests) === JSON.stringify(referenceDigests));
    if (previousFailure) return null;
    const invocationId = `${this.id()}-${++this.invocationSequence}`;
    const trial: GeneralImageMethodTrial = { invocationId, methodDigest: version.contentDigest, invocationDigest, ...(serviceContextDigest ? { serviceContextDigest } : {}), taskId, intentEpoch, sourceDigest, referenceDigests, protectionDigest, effectiveRegionDigest: regionDigest, candidateId: null, candidateDigest: null, outcome: 'testing', review: null };
    entry.trials.push(trial);
    return { execution: { definition: version.definition, contentDigest: version.contentDigest, invocation, invocationDigest, ...(serviceContextDigest ? { serviceContextDigest } : {}) }, invocationId };
  }
  async attach(invocationId: string, candidateId: string, pixels: GeneralImagePixels, requirementIds: readonly string[]): Promise<void> {
    const entry = this.entries.find(item => item.trials.some(trial => trial.invocationId === invocationId));
    if (!entry) return;
    const index = entry.trials.findIndex(trial => trial.invocationId === invocationId);
    const candidateDigest = await pixelsDigest(pixels);
    const trial = entry.trials[index];
    if (!trial || trial.outcome !== 'testing') return;
    entry.trials[index] = { ...trial, candidateId, candidateDigest };
    this.candidateTrials.set(candidateKey(trial.taskId, candidateId), { entry, index, requirementIds });
  }
  finish(invocationId: string, outcome: 'failed-here' | 'unreviewed'): void {
    const entry = this.entries.find(item => item.trials.some(trial => trial.invocationId === invocationId));
    if (!entry) return;
    const index = entry.trials.findIndex(trial => trial.invocationId === invocationId);
    const trial = entry.trials[index];
    if (trial?.outcome === 'testing') entry.trials[index] = { ...trial, outcome };
  }
  review(taskId: string, candidateId: string, intentEpoch: number, basis: 'model' | 'human', accepted: boolean, met: readonly string[]): void {
    const binding = this.candidateTrials.get(candidateKey(taskId, candidateId));
    const trial = binding?.entry.trials[binding.index];
    if (!binding || !trial || trial.taskId !== taskId || trial.intentEpoch !== intentEpoch || trial.candidateId !== candidateId || trial.candidateDigest === null) return;
    const satisfies = accepted && binding.requirementIds.length > 0 && binding.requirementIds.every(id => met.includes(id));
    binding.entry.trials[binding.index] = { ...trial, outcome: satisfies ? 'tested-here' : 'failed-here', review: { basis, requirementIds: [...met] } };
  }
}
