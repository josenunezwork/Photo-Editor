import type { CapabilityDefinition } from '@/lib/automation/generalImage/capability/capabilityProtocol';
import { resolveMethodSubject } from '@/lib/automation/generalImage/methodLocalSam';
import { methodRequiresSubject } from '@/lib/automation/generalImage/methodLocalSubject';
import type { ProjectMethodExecutionPorts } from '@/lib/automation/project/jobs/projectMethodExecutor';

/** Scoped Jobs supply only subject inference that runs inside the browser. */
export const browserProjectMethodSubjectEvidence: NonNullable<ProjectMethodExecutionPorts['browserSubjectEvidence']> = async (definition, source, signal, options) => {
  if (definition.schema !== 'general-image-method-v6' || !methodRequiresSubject(definition.artifact) || source.evidence) return source.evidence;
  const hasCapabilities = Boolean(definition.artifact.capabilities?.length);
  const openCapabilitySandbox = options?.openCapabilitySandbox
    ?? (hasCapabilities && !options?.capabilitySessions && typeof document !== 'undefined'
      ? async (def: CapabilityDefinition) => (await import('@/lib/automation/generalImage/capability/capabilityBrowserSandbox')).openBrowserCapabilitySandbox(def)
      : undefined);
  const { evidence } = await resolveMethodSubject(definition.artifact, source, {
    signal,
    getObjectModel: async () => (await import('@/ui/canvas/segmentation-lazy/localObjectEvidence')).browserLocalObjectModel(signal),
    ...(options?.readClassical ? { readClassical: options.readClassical } : {}),
    ...(options?.capabilitySessions ? { capabilitySessions: options.capabilitySessions } : {}),
    ...(openCapabilitySandbox ? { openCapabilitySandbox } : {}),
  });
  return evidence;
};
