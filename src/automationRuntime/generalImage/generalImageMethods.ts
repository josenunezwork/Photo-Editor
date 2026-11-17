import { parseGeneralImageMethodSupportSetCapability, matchesGeneralImageMethodSupportSetCapability, matchesGeneralImageMethodSupportSetSummary } from '@/lib/automation/generalImage/methodSupportSetPreparationProtocol';
import { parseGeneralImageMethodPreparedReferenceCapability, matchesGeneralImageMethodPreparedReferenceCapability } from '@/lib/automation/generalImage/methodRegionPreparationProtocol';
import { verifyGeneralImageMethodReferenceWitness, digestGeneralImageMethodReferenceWitness } from '@/lib/automation/generalImage/methodReferenceWitness';
import { generalImagePreparedReferenceDigest } from './generalImagePreparedReference';
import type { GeneralImageMethodRegionPreparationSummary } from '@/lib/automation/generalImage/methodRegionPreparationTypes';
import { isVerifiedGeneralImageMethodPreparation, type VerifiedGeneralImageMethodPreparation } from './generalImageMethodPreparation';
import { GENERAL_IMAGE_METHOD_LEARNING_LIMITS, parseGeneralImageMethodLearningObservations, projectGeneralImageMethodLearning, type GeneralImageMethodLearningObservation, type GeneralImageMethodLearningConditions } from '@/lib/automation/generalImage/methodLearning';
import { GENERAL_IMAGE_QUALIFICATION_LIMITS, GENERAL_IMAGE_QUALIFICATION_SCHEMA, matchesGeneralImageMethodQualification, isIssuedGeneralImageMethodQualification, issueGeneralImageMethodQualification, type GeneralImageMethodQualification } from '@/lib/automation/generalImage/methodQualification';
import type { GeneralImageModelReceipt } from '@/lib/automation/generalImage/types';
import { digestGeneralImagePixels } from '@/lib/automation/generalImage/pixelDigest';
import {
  digestGeneralImageMethodDefinition,
  digestGeneralImageMethodInvocation,
  generalImageMethodMetadata,
  parseGeneralImageMethodDefinition,
  parseGeneralImageMethodInvocation,
  parseGeneralImageMethodVersion,
  validateGeneralImageMethodInvocation,
} from '@/lib/automation/generalImage/methodProtocol';
import { GENERAL_IMAGE_METHOD_LIMITS, type GeneralImageMethodExecution, type GeneralImageMethodInvocation, type GeneralImageMethodMetadata, type GeneralImageMethodTrial, type GeneralImageMethodVersion, type GeneralImageMethodView, type GeneralImageSelectedMethodEvidence, type GeneralImageSelectedMethodLearning } from '@/lib/automation/generalImage/methodTypes';
import type { GeneralImageAsset, GeneralImagePixels } from '@/lib/automation/generalImage/types';

function freezeValue<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) freezeValue(child);
    Object.freeze(value);
  }
  return value;
}

const candidateKey = (taskId: string, candidateId: string) => JSON.stringify([taskId, candidateId]);

type Entry = { learning: readonly GeneralImageMethodLearningObservation[]; version: GeneralImageMethodVersion; trials: GeneralImageMethodTrial[]; qualifications: GeneralImageMethodQualification[]; qualificationAttempts: Map<string, Set<string>>; reviewedCandidates: Set<string>; retired: boolean; selected: boolean };
type CandidateTrial = { entry: Entry; index: number; requirementIds: readonly string[]; qualification?: GeneralImageMethodQualification };

/** Assignment-local method identity and host-observed trials; no record grants execution authority. */
export class GeneralImageMethods {
  private readonly entries: Entry[] = [];
  private readonly candidateTrials = new Map<string, CandidateTrial>();
  private loaded: GeneralImageMethodVersion | null = null;
  private invocationSequence = 0;
  private readonly trialConditions = new Map<string, GeneralImageMethodLearningConditions>();
  private readonly trialLearning = new Map<string, GeneralImageMethodLearningObservation>();
  private readonly consumedPreparations = new WeakSet<object>();
  private readonly preparationInputDigests = new Map<string, string>();
  private readonly namedTrialInputs = new Map<string, string>();
  private preparedReferenceCapability: unknown = undefined;
  private supportSetCapability: unknown = undefined;
  constructor(private readonly id: () => string, preparedReferenceCapability?: unknown, supportSetCapability?: unknown) { this.setPreparedReferenceCapability(preparedReferenceCapability); this.setSupportSetCapability(supportSetCapability); }
  setPreparedReferenceCapability(value: unknown): void { this.preparedReferenceCapability = parseGeneralImageMethodPreparedReferenceCapability(value); }
  setSupportSetCapability(value: unknown): void { this.supportSetCapability = parseGeneralImageMethodSupportSetCapability(value); }
  private admitted(version: GeneralImageMethodVersion): boolean {
    if (version.definition.schema === 'general-image-method-v5') return matchesGeneralImageMethodSupportSetCapability(version.definition, this.supportSetCapability);
    return version.definition.schema !== 'general-image-method-v4' || matchesGeneralImageMethodPreparedReferenceCapability(version.definition, this.preparedReferenceCapability);
  }

  async addSelected(values: readonly GeneralImageMethodVersion[], evidence: readonly GeneralImageSelectedMethodEvidence[] = [], learning: readonly GeneralImageSelectedMethodLearning[] = []): Promise<boolean> {
    if (values.length > GENERAL_IMAGE_METHOD_LIMITS.methods) return false;
    const entries: Entry[] = [];
    for (const value of values) {
      const parsed = parseGeneralImageMethodVersion(value, this.preparedReferenceCapability, this.supportSetCapability);
      if (!parsed || await digestGeneralImageMethodDefinition(parsed.definition) !== parsed.contentDigest || entries.some(entry => entry.version.methodId === parsed.methodId && entry.version.contentDigest === parsed.contentDigest)) return false;
      entries.push({ learning: [], version: freezeValue(parsed), trials: [], qualifications: [], qualificationAttempts: new Map(), reviewedCandidates: new Set(), retired: false, selected: true });
    }
    if (evidence.length > values.length || evidence.some(item => !/^[a-f0-9]{64}$/.test(item.sourceDigest) || (item.serviceContextDigest !== undefined && !/^[a-f0-9]{64}$/.test(item.serviceContextDigest)) || !entries.some(entry => entry.version.methodId === item.methodId && entry.version.contentDigest === item.contentDigest)) || new Set(evidence.map(item => `${item.methodId}:${item.contentDigest}`)).size !== evidence.length) return false;
    for (const item of evidence) {
      const selected = entries.find(value => value.version.methodId === item.methodId && value.version.contentDigest === item.contentDigest);
      if (selected?.version.definition.regionPreparation && (!item.preparation || item.preparation.sourceDigest !== item.sourceDigest || item.preparation.methodContentDigest !== item.contentDigest || JSON.stringify(item.preparation.model) !== JSON.stringify(selected.version.definition.regionPreparation.model))) return false;
      if (selected?.version.definition.schema === 'general-image-method-v4' && item.preparation?.proofRevision !== 'sam-source-reference-v1') return false;
      if (selected?.version.definition.schema === 'general-image-method-v5' && !matchesGeneralImageMethodSupportSetSummary(selected.version.definition, item.preparation)) return false;
      if (!item.qualification) continue;
      const qualification = item.qualification;
      const entry = entries.find(value => value.version.methodId === item.methodId && value.version.contentDigest === item.contentDigest);
      if (!isIssuedGeneralImageMethodQualification(qualification) || !entry || qualification.methodContentDigest !== item.contentDigest || qualification.serviceContextDigest !== (item.serviceContextDigest ?? null)) return false;
      const recipe = entry.version.definition.regionPreparation;
      if (recipe && (!qualification.preparation || JSON.stringify(qualification.preparation.model) !== JSON.stringify(recipe.model))) return false;
      if (entry.version.definition.schema === 'general-image-method-v4' && (generalImagePreparedReferenceDigest(qualification.preparation) === undefined || generalImagePreparedReferenceDigest(qualification.preparation) !== generalImagePreparedReferenceDigest(item.preparation))) return false;
      if (entry.version.definition.schema === 'general-image-method-v5' && !matchesGeneralImageMethodSupportSetSummary(entry.version.definition, qualification.preparation)) return false;
      entry.qualifications.push(freezeValue(qualification));
    }
    if (learning.length > values.length || new Set(learning.map(item => `${item.methodId}:${item.contentDigest}`)).size !== learning.length) return false;
    for (const item of learning) {
      const entry = entries.find(value => value.version.methodId === item.methodId && value.version.contentDigest === item.contentDigest);
      const observations = parseGeneralImageMethodLearningObservations(item.observations, item);
      if (!entry || !observations) return false;
      entry.learning = observations;
    }
    if (entries.some(entry => entry.version.definition.schema === 'general-image-method-v5' && !this.admitted(entry.version))) return false;
    this.entries.push(...entries);
    return true;
  }

  async create(value: unknown, parentDigest: string | null, model: string, route: 'routine' | 'repair'): Promise<GeneralImageMethodVersion | null> {
    const definition = parseGeneralImageMethodDefinition(value, this.preparedReferenceCapability, this.supportSetCapability);
    if (!definition || this.remainingCreations() === 0) return null;
    const parent = parentDigest === null ? null : this.entries.find(entry => entry.version.contentDigest === parentDigest);
    if (parentDigest !== null && !parent) return null;
    const contentDigest = await digestGeneralImageMethodDefinition(definition);
    if (this.entries.some(entry => entry.version.contentDigest === contentDigest)) return null;
    const version = parseGeneralImageMethodVersion({ methodId: parent?.version.methodId ?? `method-${this.id()}`, version: parent ? parent.version.version + 1 : 1, contentDigest, parentDigest, definition, provenance: { model, route } }, this.preparedReferenceCapability, this.supportSetCapability);
    if (!version || !this.admitted(version) || this.entries.some(entry => entry.version.methodId === version.methodId && entry.version.version === version.version)) return null;
    this.entries.push({ learning: [], version: freezeValue(version), trials: [], qualifications: [], qualificationAttempts: new Map(), reviewedCandidates: new Set(), retired: false, selected: false });
    return version;
  }

  inspect(methodId: string, contentDigest: string): GeneralImageMethodVersion | null { return this.entries.find(entry => entry.version.methodId === methodId && entry.version.contentDigest === contentDigest)?.version ?? null; }
  find(methodId: string, contentDigest: string): GeneralImageMethodVersion | null {
    return this.entries.find(entry => !entry.retired && this.admitted(entry.version) && entry.version.methodId === methodId && entry.version.contentDigest === contentDigest)?.version ?? null;
  }
  reusable(methodId: string, contentDigest: string): GeneralImageMethodVersion | null { return this.find(methodId, contentDigest); }
  remainingCreations(): number { return GENERAL_IMAGE_METHOD_LIMITS.createdVersions - this.entries.filter(entry => !entry.selected).length; }
  load(methodId: string, contentDigest: string): boolean {
    this.loaded = this.find(methodId, contentDigest);
    return this.loaded !== null;
  }
  loadedMethod(): GeneralImageMethodVersion | null { return this.loaded ? this.find(this.loaded.methodId, this.loaded.contentDigest) : null; }
  retire(methodId: string, contentDigest: string): boolean {
    const entry = this.entries.find(item => item.version.methodId === methodId && item.version.contentDigest === contentDigest);
    if (!entry) return false;
    entry.retired = true;
    if (this.loaded?.contentDigest === contentDigest) this.loaded = null;
    return true;
  }
  metadata(): readonly GeneralImageMethodMetadata[] { return this.entries.filter(entry => !entry.retired && this.admitted(entry.version)).map(entry => generalImageMethodMetadata(entry.version)); }
  hasSelected(): boolean { return this.entries.some(entry => entry.selected && !entry.retired && this.admitted(entry.version)); }
  views(): readonly GeneralImageMethodView[] {
    return this.entries.filter(entry => !entry.selected || entry.trials.length > 0 || entry.learning.length > 0).map(({ version, trials, qualifications, selected, retired, learning }) => { const trial = trials.at(-1); return { methodId: version.methodId, version: version.version, contentDigest: version.contentDigest, name: version.definition.name, status: trial?.outcome ?? 'unreviewed', trials: trials.length, qualification: qualifications.at(-1) ?? null, learningObservations: learning, origin: selected ? 'reused' : 'created', retired, ...(selected ? { saved: true } : {}), latestTrial: trial ? { outcome: trial.outcome, requirementIds: trial.review?.requirementIds ?? [], summary: this.trialLearning.get(trial.invocationId)?.summary ?? null } : null }; });
  }
  export(methodId: string, digest: string, taskId: string, intentEpoch: number, eligible: ReadonlySet<string>): GeneralImageMethodVersion | null {
    const entry = this.entries.find(item => item.version.methodId === methodId && item.version.contentDigest === digest);
    return entry && this.admitted(entry.version) && entry.trials.some(trial => trial.outcome === 'tested-here' && trial.taskId === taskId && trial.intentEpoch === intentEpoch && trial.candidateId !== null && eligible.has(trial.candidateId)) ? entry.version : null;
  }

  evidence(methodId: string, digest: string, taskId: string, intentEpoch: number, eligible: ReadonlySet<string>): Readonly<{ basis: 'model' | 'human'; requirementCount: number; sourceDigest: string; preparation?: GeneralImageMethodRegionPreparationSummary; serviceContextDigest?: string; qualification?: GeneralImageMethodQualification }> | null {
    const entry = this.entries.find(item => item.version.methodId === methodId && item.version.contentDigest === digest);
    const trial = entry ? [...entry.trials].reverse().find(item => item.outcome === 'tested-here' && item.taskId === taskId && item.intentEpoch === intentEpoch && item.candidateId !== null && eligible.has(item.candidateId)) : undefined;
    const binding = trial?.candidateId ? this.candidateTrials.get(candidateKey(taskId, trial.candidateId)) : undefined;
    return entry && this.admitted(entry.version) && trial?.review && binding?.qualification ? { basis: trial.review.basis, requirementCount: trial.review.requirementIds.length, sourceDigest: trial.sourceDigest, ...(trial.preparation ? { preparation: trial.preparation } : {}), ...(trial.serviceContextDigest ? { serviceContextDigest: trial.serviceContextDigest } : {}), qualification: binding.qualification } : null;
  }

  proves(candidateId: string, taskId: string, intentEpoch: number, required: readonly string[], kind: 'method-tested' | 'method-reused'): boolean {
    const binding = this.candidateTrials.get(candidateKey(taskId, candidateId));
    const trial = binding?.entry.trials[binding.index];
    if (!binding || !trial || !this.admitted(binding.entry.version) || (binding.entry.version.definition.regionPreparation && !trial.preparation) || trial.outcome !== 'tested-here' || trial.taskId !== taskId || trial.intentEpoch !== intentEpoch || trial.candidateId !== candidateId || !trial.review || required.length === 0 || required.some(id => !binding.requirementIds.includes(id) || !trial.review!.requirementIds.includes(id))) return false;
    if (kind === 'method-tested') return true;
    const qualification = binding.qualification;
    if (!qualification) return false;
    return qualification.sourceDigest !== trial.sourceDigest || binding.entry.trials.some(other => {
      if (other === trial || other.outcome !== 'tested-here' || other.sourceDigest === trial.sourceDigest || !other.candidateId) return false;
      const prior = this.candidateTrials.get(candidateKey(other.taskId, other.candidateId))?.qualification;
      return !!prior && matchesGeneralImageMethodQualification(prior, { methodContentDigest: trial.methodDigest, serviceContextDigest: trial.serviceContextDigest ?? null, scopeDigest: qualification.scopeDigest, referenceWitnessDigest: generalImagePreparedReferenceDigest(trial.preparation) }, this.preparedReferenceCapability, this.supportSetCapability);
    });
  }

  plannerLearning() {
    return projectGeneralImageMethodLearning(this.entries.filter(entry => !entry.retired && this.admitted(entry.version)).map(entry => ({ methodId: entry.version.methodId, contentDigest: entry.version.contentDigest, observations: entry.learning })));
  }

  private observe(entry: Entry, trial: GeneralImageMethodTrial, reason: GeneralImageMethodLearningObservation['reason'], reviewBasis: GeneralImageMethodLearningObservation['reviewBasis'], summary: string | null): void {
    if (trial.outcome === 'testing') return;
    const conditions = this.trialConditions.get(trial.invocationId);
    if (!conditions) return;
    const previous = this.trialLearning.get(trial.invocationId);
    const observation: GeneralImageMethodLearningObservation = freezeValue({ methodId: entry.version.methodId, contentDigest: entry.version.contentDigest, outcome: trial.outcome, reason, conditions, reviewBasis, summary: summary?.slice(0, GENERAL_IMAGE_METHOD_LEARNING_LIMITS.summary) ?? null });
    this.trialLearning.set(trial.invocationId, observation);
    entry.learning = Object.freeze([...entry.learning.filter(item => item !== previous), observation].slice(-GENERAL_IMAGE_METHOD_LEARNING_LIMITS.observations));
  }

  async begin(version: GeneralImageMethodVersion, value: GeneralImageMethodInvocation, assets: readonly GeneralImageAsset[], taskId: string, intentEpoch: number, regionDigest: string | null, serviceContextDigest?: string, preparation?: VerifiedGeneralImageMethodPreparation): Promise<Readonly<{ execution: GeneralImageMethodExecution; invocationId: string }> | null> {
    const entry = this.entries.find(item => !item.retired && this.admitted(item.version) && item.version.methodId === version.methodId && item.version.contentDigest === version.contentDigest);
    if (!entry || !this.admitted(entry.version)) return null;
    version = entry.version;
    if (version.definition.artifact.kind === 'recipe') return null;
    if (version.definition.artifact.kind === 'image-service' ? !serviceContextDigest || !/^[a-f0-9]{64}$/.test(serviceContextDigest) : serviceContextDigest !== undefined) return null;
    const supportSet = version.definition.schema === 'general-image-method-v5';
    if (supportSet && (assets.some(asset => asset.role === 'reference') || assets.filter(asset => asset.role === 'source').length !== 1 || assets.filter(asset => asset.role === 'mask').length > 1)) return null;
    const requiresPreparation = version.definition.regionPreparation !== undefined;
    if (requiresPreparation ? (!isVerifiedGeneralImageMethodPreparation(preparation) || this.consumedPreparations.has(preparation)) : preparation !== undefined) return null;
    if (preparation && (preparation.request.method.methodId !== version.methodId || preparation.request.method.contentDigest !== version.contentDigest || preparation.request.taskId !== taskId || preparation.request.intentEpoch !== intentEpoch || preparation.result.receipt.effectiveMaskSha256 !== regionDigest || JSON.stringify(preparation.result.invocation) !== JSON.stringify(value))) return null;
    const invocation = parseGeneralImageMethodInvocation(value);
    if (!entry || !invocation || entry.trials.length >= GENERAL_IMAGE_METHOD_LIMITS.trials || !validateGeneralImageMethodInvocation(version.definition, invocation, assets)) return null;
    const source = assets.find(asset => asset.role === 'source');
    const protection = assets.find(asset => asset.role === 'mask');
    if (!source) return null;
    const [invocationDigest, sourceDigest, protectionDigest, referenceDigests] = await Promise.all([
      digestGeneralImageMethodInvocation(invocation), digestGeneralImagePixels(source), protection ? digestGeneralImagePixels(protection) : Promise.resolve(null),
      Promise.all(invocation.referenceBindings.map(async binding => ({ name: binding.name, digest: await digestGeneralImagePixels(assets.find(asset => asset.id === binding.assetId)!) }))),
    ]);
    if (version.definition.schema === 'general-image-method-v4') {
      const summary = preparation?.summary;
      const reference = invocation.referenceBindings.length === 1 ? assets.find(asset => asset.id === invocation.referenceBindings[0]!.assetId && asset.role === 'reference') : undefined;
      if (summary?.proofRevision !== 'sam-source-reference-v1' || !reference || summary.referenceWitness.slotName !== invocation.referenceBindings[0]?.name
        || !await verifyGeneralImageMethodReferenceWitness(summary.referenceWitness, reference) || await digestGeneralImageMethodReferenceWitness(summary.referenceWitness) !== summary.referenceWitnessDigest) return null;
    }
    if (preparation && (preparation.summary.sourceDigest !== sourceDigest || (preparation.request.protectionMask === null) !== (protection === undefined) || (preparation.request.protectionMask !== null && await digestGeneralImagePixels(preparation.request.protectionMask) !== protectionDigest))) return null;
    if (supportSet && (entry.retired || !this.admitted(version) || preparation?.summary.proofRevision !== 'sam-support-set-v1' || preparation.result.receipt.proofRevision !== 'sam-support-set-v1' || preparation.request.collectionBinding || preparation.request.referencePreparation
      || source.id !== preparation.request.source.id || source.width !== preparation.request.source.width || source.height !== preparation.request.source.height || source.rgbaBase64 !== preparation.request.source.rgbaBase64
      || (protection && preparation.request.protectionMask && (protection.id !== preparation.request.protectionMask.id || protection.width !== preparation.request.protectionMask.width || protection.height !== preparation.request.protectionMask.height || protection.rgbaBase64 !== preparation.request.protectionMask.rgbaBase64))
      || !matchesGeneralImageMethodSupportSetSummary(version.definition, preparation.summary, preparation.request.invocation))) return null;
    const failedInvocationDigest = preparation ? preparation.result.receipt.originalInvocationDigest : invocationDigest;
    // Closed artifacts resolve parameters and references by name; Python observes dictionary insertion order.
    const namedInputs = version.definition.artifact.kind === 'python' ? null : JSON.stringify({
      parameters: [...invocation.parameters].sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0),
      references: [...referenceDigests].sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0),
      targetRegionId: preparation ? null : invocation.targetRegionId ?? null,
    });
    const sameInputs = (trial: GeneralImageMethodTrial) => namedInputs === null
      ? (this.preparationInputDigests.get(trial.invocationId) ?? trial.invocationDigest) === failedInvocationDigest && JSON.stringify(trial.referenceDigests) === JSON.stringify(referenceDigests)
      : this.namedTrialInputs.get(trial.invocationId) === namedInputs;
    const previousFailure = entry.trials.some(trial => trial.outcome === 'failed-here' && trial.taskId === taskId && trial.intentEpoch === intentEpoch && trial.methodDigest === version.contentDigest && sameInputs(trial) && trial.serviceContextDigest === serviceContextDigest && trial.sourceDigest === sourceDigest && trial.protectionDigest === protectionDigest && trial.effectiveRegionDigest === regionDigest);
    if (previousFailure) return null;
    if (preparation && this.consumedPreparations.has(preparation)) return null;
    const invocationId = `${this.id()}-${++this.invocationSequence}`;
    const trial: GeneralImageMethodTrial = { invocationId, methodDigest: version.contentDigest, invocationDigest, ...(serviceContextDigest ? { serviceContextDigest } : {}), taskId, intentEpoch, sourceDigest, referenceDigests, protectionDigest, effectiveRegionDigest: regionDigest, ...(preparation ? { preparation: preparation.summary } : {}), candidateId: null, candidateDigest: null, outcome: 'testing', review: null };
    this.trialConditions.set(invocationId, freezeValue({ artifactKind: version.definition.artifact.kind, referenceCount: invocation.referenceBindings.length, targetMode: invocation.targetRegionId ? 'region' : version.definition.artifact.kind === 'image-service' ? 'task-allowed-area' : 'whole-image', protectedArea: protection !== undefined }));
    entry.trials.push(trial);
    if (preparation) { this.preparationInputDigests.set(invocationId, failedInvocationDigest); this.consumedPreparations.add(preparation); }
    if (namedInputs !== null) this.namedTrialInputs.set(invocationId, namedInputs);
    return { execution: { definition: version.definition, contentDigest: version.contentDigest, invocation, invocationDigest, ...(preparation ? { preparation: preparation.result.receipt } : {}), ...(serviceContextDigest ? { serviceContextDigest } : {}) }, invocationId };
  }
  async attach(invocationId: string, candidateId: string, pixels: GeneralImagePixels, requirementIds: readonly string[]): Promise<void> {
    const entry = this.entries.find(item => item.trials.some(trial => trial.invocationId === invocationId));
    if (!entry) return;
    const index = entry.trials.findIndex(trial => trial.invocationId === invocationId);
    const candidateDigest = await digestGeneralImagePixels(pixels);
    const trial = entry.trials[index];
    if (!trial || trial.outcome !== 'testing') return;
    entry.trials[index] = { ...trial, candidateId, candidateDigest };
    this.candidateTrials.set(candidateKey(trial.taskId, candidateId), { entry, index, requirementIds });
  }
  finish(invocationId: string, outcome: 'failed-here' | 'unreviewed', detail?: Readonly<{ reason: GeneralImageMethodLearningObservation['reason']; summary?: string; reviewBasis?: GeneralImageMethodLearningObservation['reviewBasis'] }>): void {
    const entry = this.entries.find(item => item.trials.some(trial => trial.invocationId === invocationId));
    if (!entry) return;
    const index = entry.trials.findIndex(trial => trial.invocationId === invocationId);
    const trial = entry.trials[index];
    if (trial?.outcome === 'testing') {
      const settled = { ...trial, outcome }; entry.trials[index] = settled;
      this.observe(entry, settled, detail?.reason ?? (outcome === 'unreviewed' ? 'unreviewed' : 'execution-failed'), detail?.reviewBasis ?? 'none', detail?.summary ?? null);
    }
  }
  qualificationRequirements(taskId: string, candidateId: string, intentEpoch: number): readonly string[] | null {
    const binding = this.candidateTrials.get(candidateKey(taskId, candidateId));
    return binding?.entry.trials[binding.index]?.intentEpoch === intentEpoch ? [...binding.requirementIds] : null;
  }
  hasCandidate(taskId: string, candidateId: string, intentEpoch: number): boolean {
    const binding = this.candidateTrials.get(candidateKey(taskId, candidateId));
    return binding?.entry.trials[binding.index]?.intentEpoch === intentEpoch;
  }
  lookupQualification(methodContentDigest: string, serviceContextDigest: string | null, scopeDigest: string, invocationId?: string): boolean {
    return this.entries.some(entry => {
      if (entry.version.contentDigest !== methodContentDigest || !this.admitted(entry.version)) return false;
      const trial = invocationId === undefined ? undefined : entry.trials.find(value => value.invocationId === invocationId);
      if ((invocationId !== undefined && !trial) || (entry.version.definition.schema === 'general-image-method-v4' && !generalImagePreparedReferenceDigest(trial?.preparation))) return false;
      return entry.qualifications.some(value => matchesGeneralImageMethodQualification(value, { methodContentDigest, serviceContextDigest, scopeDigest, referenceWitnessDigest: generalImagePreparedReferenceDigest(trial?.preparation) }, this.preparedReferenceCapability, this.supportSetCapability));
    });
  }
  hasQualificationCapacity(methodContentDigest: string, taskId: string, invocationId?: string): boolean {
    const entry = this.entries.find(item => item.version.contentDigest === methodContentDigest && (invocationId === undefined || item.trials.some(trial => trial.invocationId === invocationId)));
    return !!entry && (entry.qualificationAttempts.get(taskId)?.size ?? 0) < GENERAL_IMAGE_QUALIFICATION_LIMITS.candidateQualificationsPerVersion;
  }
  qualificationRoute(taskId: string, candidateId: string, intentEpoch: number, scopeDigest: string): 'qualified' | 'required' | 'exhausted' | 'none' {
    const binding = this.candidateTrials.get(candidateKey(taskId, candidateId));
    const trial = binding?.entry.trials[binding.index];
    if (!binding || !trial || !this.admitted(binding.entry.version) || trial.taskId !== taskId || trial.intentEpoch !== intentEpoch || !trial.candidateDigest || trial.outcome !== 'testing') return 'none';
    const evidenceKey = JSON.stringify([taskId, intentEpoch, trial.serviceContextDigest ?? null, scopeDigest, trial.sourceDigest, trial.candidateDigest, ...(generalImagePreparedReferenceDigest(trial.preparation) ? [generalImagePreparedReferenceDigest(trial.preparation)] : [])]);
    if (binding.entry.reviewedCandidates.has(evidenceKey)) return 'exhausted';
    const existing = binding.entry.qualifications.find(value => matchesGeneralImageMethodQualification(value, { methodContentDigest: trial.methodDigest, serviceContextDigest: trial.serviceContextDigest ?? null, scopeDigest, referenceWitnessDigest: generalImagePreparedReferenceDigest(trial.preparation) }, this.preparedReferenceCapability, this.supportSetCapability));
    if (existing) { binding.entry.reviewedCandidates.add(evidenceKey); binding.qualification = existing; return 'qualified'; }
    const attempts = binding.entry.qualificationAttempts.get(taskId) ?? new Set<string>();
    const candidateAttemptKey = JSON.stringify([trial.sourceDigest, trial.candidateDigest, ...(generalImagePreparedReferenceDigest(trial.preparation) ? [generalImagePreparedReferenceDigest(trial.preparation)] : [])]);
    if (!attempts.has(candidateAttemptKey) && attempts.size >= GENERAL_IMAGE_QUALIFICATION_LIMITS.candidateQualificationsPerVersion) return 'exhausted';
    attempts.add(candidateAttemptKey); binding.entry.qualificationAttempts.set(taskId, attempts);
    binding.entry.reviewedCandidates.add(evidenceKey);
    return 'required';
  }
  review(taskId: string, candidateId: string, intentEpoch: number, basis: 'model' | 'human', accepted: boolean, met: readonly string[], scopeDigest?: string, expertReceipt?: GeneralImageModelReceipt | null, learning?: Readonly<{ summary: string; reviewBasis: GeneralImageMethodLearningObservation['reviewBasis'] }>): void {
    const binding = this.candidateTrials.get(candidateKey(taskId, candidateId));
    const trial = binding?.entry.trials[binding.index];
    if (!binding || !trial || !this.admitted(binding.entry.version) || trial.taskId !== taskId || trial.intentEpoch !== intentEpoch || trial.candidateId !== candidateId || trial.candidateDigest === null) return;
    const satisfies = accepted && binding.requirementIds.length > 0 && binding.requirementIds.every(id => met.includes(id));
    if (satisfies && scopeDigest && (basis === 'human' || (expertReceipt?.route === 'expert-critic' && expertReceipt.taskId === taskId && expertReceipt.intentEpoch === intentEpoch))) {
      const qualification: GeneralImageMethodQualification = basis === 'human'
        ? { schema: GENERAL_IMAGE_QUALIFICATION_SCHEMA, methodContentDigest: trial.methodDigest, serviceContextDigest: trial.serviceContextDigest ?? null, scopeDigest, sourceDigest: trial.sourceDigest, candidateDigest: trial.candidateDigest, ...(trial.preparation ? { preparation: trial.preparation } : {}), basis: 'human', expertReceipt: null }
        : { schema: GENERAL_IMAGE_QUALIFICATION_SCHEMA, methodContentDigest: trial.methodDigest, serviceContextDigest: trial.serviceContextDigest ?? null, scopeDigest, sourceDigest: trial.sourceDigest, candidateDigest: trial.candidateDigest, ...(trial.preparation ? { preparation: trial.preparation } : {}), basis: 'expert', expertReceipt: expertReceipt! };
      const issued = issueGeneralImageMethodQualification(qualification, this.preparedReferenceCapability, this.supportSetCapability);
      if (issued) { binding.qualification = issued; binding.entry.qualifications.push(issued); }
    }
    const qualified = !!binding.qualification && !!scopeDigest && matchesGeneralImageMethodQualification(binding.qualification, { methodContentDigest: trial.methodDigest, serviceContextDigest: trial.serviceContextDigest ?? null, scopeDigest, referenceWitnessDigest: generalImagePreparedReferenceDigest(trial.preparation) }, this.preparedReferenceCapability, this.supportSetCapability);
    // Missing qualification does not prove an execution failure or justify suppressing the same inputs.
    const outcome = satisfies ? qualified ? 'tested-here' : 'unreviewed' : 'failed-here';
    const settled: GeneralImageMethodTrial = { ...trial, outcome, review: { basis, requirementIds: [...met] } };
    binding.entry.trials[binding.index] = settled;
    this.observe(binding.entry, settled, outcome === 'tested-here' ? 'accepted' : outcome === 'unreviewed' ? 'unreviewed' : 'critic-rejected', basis === 'human' ? 'human' : learning?.reviewBasis ?? 'none', learning?.summary ?? null);
  }
}
