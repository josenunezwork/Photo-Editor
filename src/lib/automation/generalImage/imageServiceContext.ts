import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import { sha256Text } from '@/lib/automation/core/digest';
import type { GeneralImageImageServiceDescriptor } from './types';

/** Binds image execution behavior, while excluding task, fee and credential data. */
export function digestGeneralImageImageServiceContext(descriptor: GeneralImageImageServiceDescriptor): Promise<string> {
  return sha256Text(canonicalStableJson({ provider: descriptor.provider, model: descriptor.model, executionRevision: descriptor.executionRevision }, { maxDepth: 2, maxNodes: 8, maxStringCodeUnits: 400, maxUtf8Bytes: 1200 }), { domain: 'general-image-service-context-v1' });
}
