import type { CapabilityDefinition } from '@/lib/automation/generalImage/capability/capabilityProtocol';
import { resolveMethodSubject, type MethodSamPort } from '@/lib/automation/generalImage/methodLocalSam';
import { noteAnsweredWithoutModel } from '@/lib/segmentation/objectModelChoice';
import { methodRequiresSubject } from '@/lib/automation/generalImage/methodLocalSubject';
import type { LocalMethodSource } from '@/lib/automation/generalImage/methodLocalRunner';
import type { GeneralImageMethodDefinition } from '@/lib/automation/generalImage/methodTypes';
import type { ProjectMethodSubjectEvidenceOptions } from '@/lib/automation/project/jobs/projectMethodExecutor';
import { generalImageSessionSetup } from '@/ui/automation/agentRun/generalImage/generalImageSessionSetup';

/** Reuses the tab’s explicit pairing and reads it again before sending each mask request. */
export async function pairedProjectMethodSam(): Promise<MethodSamPort | undefined> {
  const address = () => generalImageSessionSetup.get()?.pairingAddress;
  const paired = address();
  if (!paired) return undefined;
  try {
    const { createSamSelectionClient } = await import('@/ui/canvas/segmentation-lazy/samSelectionClient');
    const client = createSamSelectionClient(paired);
    return {
      segment(input, signal) {
        if (address() !== paired) return Promise.reject(new Error('The local SAM pairing changed.'));
        return client.segmentSubject(input, signal);
      },
    };
  } catch { return undefined; }
}

/** Jobs and sample trials share the current pairing and load the object model only for eligible photos. */
export async function projectMethodSubjectEvidence(
  definition: GeneralImageMethodDefinition,
  source: LocalMethodSource,
  signal?: AbortSignal,
  options?: ProjectMethodSubjectEvidenceOptions,
): Promise<LocalMethodSource['evidence']> {
  if (definition.schema !== 'general-image-method-v6' || !methodRequiresSubject(definition.artifact) || source.evidence) return source.evidence;
  signal?.throwIfAborted();
  const segmenter = __AGENTIC_PROVIDERS__ ? await pairedProjectMethodSam() : undefined;
  const hasCapabilities = Boolean(definition.artifact.capabilities?.length);
  const openCapabilitySandbox = options?.openCapabilitySandbox
    ?? (hasCapabilities && !options?.capabilitySessions && typeof document !== 'undefined'
      ? async (def: CapabilityDefinition) => (await import('@/lib/automation/generalImage/capability/capabilityBrowserSandbox')).openBrowserCapabilitySandbox(def)
      : undefined);
  const { evidence, record } = await resolveMethodSubject(definition.artifact, source, {
    segmenter, signal,
    getObjectModel: async () => (await import('@/ui/canvas/segmentation-lazy/localObjectEvidence')).browserLocalObjectModel(signal),
    ...(options?.readClassical ? { readClassical: options.readClassical } : {}),
    ...(options?.capabilitySessions ? { capabilitySessions: options.capabilitySessions } : {}),
    ...(openCapabilitySandbox ? { openCapabilitySandbox } : {}),
  });
  noteAnsweredWithoutModel(evidence, record.attempts);
  return evidence;
}
