import { digestGeneralImageImageServiceContext } from '@/lib/automation/generalImage/imageServiceContext';
import { digestGeneralImageMethodInvocation, validateGeneralImageMethodInvocation, validateGeneralImageMethodPreparationInvocation } from '@/lib/automation/generalImage/methodProtocol';
import { matchesGeneralImageMethodRegionPreparationCapability } from '@/lib/automation/generalImage/methodRegionPreparationProtocol';
import { digestGeneralImageCohortManifest, parseGeneralImageCohortManifest } from '@/lib/automation/generalImage/cohortProtocol';
import type { GeneralImageMethodScalar, GeneralImageMethodVersion } from '@/lib/automation/generalImage/methodTypes';
import type { GeneralImageWorkerStatus } from '@/lib/automation/generalImage/types';
import type { GeneralImageCohortBudgets, GeneralImageCohortManifest } from '@/lib/automation/generalImage/cohortTypes';
import type { GeneralImageCohortCreateInput, GeneralImageCohortProjectTicket } from '@/lib/automation/generalImage/cohortStoreTypes';
import { canChooseCohortRepresentative, prepareCohortRepresentativeSheet } from './cohortRepresentativePrepare';
import type { CohortPreparedSource } from './cohortAssetIntake';

export function isCohortMethodEligible(method: GeneralImageMethodVersion, status?: GeneralImageWorkerStatus | null): boolean {
  const artifact = method.definition.artifact;
  if (method.definition.schema === 'general-image-method-v3') return method.definition.referenceSlots.length === 0
    && (artifact.kind === 'python' || artifact.kind === 'image-service')
    && status?.runtime === 'ready'
    && matchesGeneralImageMethodRegionPreparationCapability(method.definition, status.methodRegionPreparation);
  return method.definition.referenceSlots.length === 0 && (artifact.kind === 'python' || (artifact.kind === 'image-service' && artifact.target === 'task-allowed-area'));
}

export async function prepareCohortInput(input: Readonly<{
  projectId: string; projectTicket: GeneralImageCohortProjectTicket; goal: string; method: GeneralImageMethodVersion; sources: readonly CohortPreparedSource[];
  values: readonly Readonly<Record<string, GeneralImageMethodScalar>>[]; status: GeneralImageWorkerStatus;
  visualSharing: boolean; imageSharing: boolean; budgets: GeneralImageCohortBudgets;
  representative?: boolean; signal?: AbortSignal; isCurrent?: () => boolean; onSelectionSheetPrepared?: (png: Uint8Array) => void;
}>): Promise<GeneralImageCohortCreateInput | null> {
  const { method, status } = input;
  if (!isCohortMethodEligible(method, status) || !input.visualSharing || !status.cohortCapabilities?.ready || status.cohortCapabilities.version !== 'general-image-cohort-v1') return null;
  const imageMethod = method.definition.artifact.kind === 'image-service';
  if (imageMethod && (!input.imageSharing || !status.imageService)) return null;
  const imageService = imageMethod ? status.imageService : null;
  const items = await Promise.all(input.sources.map(async (source, index) => {
    const invocation = { parameters: method.definition.parameters.map(parameter => ({ name: parameter.name, value: input.values[index]?.[parameter.name] ?? parameter.default })), referenceBindings: [] };
    const valid = method.definition.schema === 'general-image-method-v3'
      ? validateGeneralImageMethodPreparationInvocation(method.definition, invocation, [])
      : validateGeneralImageMethodInvocation(method.definition, invocation, []);
    if (!valid) return null;
    return { itemId: source.itemId, sourcePixelDigest: source.sourcePixelDigest, width: source.width, height: source.height, invocation, invocationDigest: await digestGeneralImageMethodInvocation(invocation) };
  }));
  if (items.some(item => item === null)) return null;
  if (input.representative && !canChooseCohortRepresentative(status, method, input.visualSharing, input.budgets)) return null;
  const sheet = input.representative ? await prepareCohortRepresentativeSheet(input.sources, input.signal, input.isCurrent ?? (() => !input.signal?.aborted)) : null;
  let transferred = false;
  try {
    if (sheet) input.onSelectionSheetPrepared?.(sheet.png);
    const manifest: GeneralImageCohortManifest = {
      cohortId: `cohort-${crypto.randomUUID()}`, items: items as NonNullable<typeof items[number]>[], method, goal: input.goal,
      visualRequirements: [{ id: 'req-1', text: input.goal }], sharePreviews: true,
      shareImageService: imageMethod, imageService, serviceContextDigest: imageService ? await digestGeneralImageImageServiceContext(imageService) : null,
      routingPolicy: status.modelRouting, budgets: input.budgets,
      ...(sheet ? { canarySelectionPolicy: { kind: 'representative' as const, version: 'general-image-cohort-selection-v1' as const, sheet: sheet.identity, sheetDigest: sheet.sheetDigest, routingPolicyId: status.modelRouting.policyId, model: status.modelRouting.routine.model, modelCeilingMicros: status.modelRouting.routine.maxCostMicrosPerCall } } : {}),
    };
    if (!parseGeneralImageCohortManifest(manifest)) return null;
    const prepared = { projectId: input.projectId, projectTicket: input.projectTicket, manifest, manifestDigest: await digestGeneralImageCohortManifest(manifest), sources: input.sources.map(source => ({ itemId: source.itemId, name: source.name, sourcePng: source.sourcePng, thumbnail: source.thumbnail })), ...(sheet ? { selectionSheetPng: sheet.png } : {}) };
    transferred = true;
    return prepared;
  } finally { if (!transferred) sheet?.png.fill(0); }
}
