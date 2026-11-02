import { renderGeneralImageMethodPrompt, validateGeneralImageMethodInvocation, verifyGeneralImageMethodExecution } from '@/lib/automation/generalImage/methodProtocol';
import { digestGeneralImageImageServiceContext } from '@/lib/automation/generalImage/imageServiceContext';
import type { GeneralImageAssetInfo, GeneralImageExperimentRequest, GeneralImageImageServiceDescriptor, GeneralImageServiceRequest } from '@/lib/automation/generalImage/types';

/** An execution envelope binds the exact program and data before either worker boundary executes it. */
export async function validMethodExecution(request: GeneralImageExperimentRequest, admitted?: readonly GeneralImageAssetInfo[], preparedReferenceCapability?: unknown, supportSetCapability?: unknown): Promise<boolean> {
  const method = request.method;
  if (!method) return true;
  if ((method.definition.schema==='general-image-method-v3' || method.definition.schema==='general-image-method-v4' || method.definition.schema==='general-image-method-v5') && (!method.preparation || method.preparation.resolvedInvocationDigest!==method.invocationDigest || method.preparation.targetRegionId!==request.targetRegionId || method.preparation.taskId!==request.taskId || method.preparation.intentEpoch!==request.intentEpoch)) return false;
  if (method.definition.artifact.kind !== 'python' || method.definition.artifact.program !== request.program || method.invocation.targetRegionId !== request.targetRegionId) return false;
  if (!validateGeneralImageMethodInvocation(method.definition, method.invocation, request.assets)) return false;
  if (admitted && method.invocation.referenceBindings.some(({ assetId }) => {
    const asset = request.assets.find(item => item.id === assetId && item.role === 'reference');
    return !asset || !admitted.some(item => item.id === asset.id && item.role === asset.role && item.name === asset.name && item.width === asset.width && item.height === asset.height);
  })) return false;
  return await verifyGeneralImageMethodExecution(method, preparedReferenceCapability, supportSetCapability);
}

export function methodContext(request: GeneralImageExperimentRequest): Readonly<{ parameters: Readonly<Record<string, string | number | boolean>>; referenceBindings: Readonly<Record<string, string>> }> | undefined {
  if (!request.method) return undefined;
  return {
    parameters: Object.fromEntries(request.method.invocation.parameters.map(({ name, value }) => [name, value])),
    referenceBindings: Object.fromEntries(request.method.invocation.referenceBindings.map(({ name, assetId }) => [name, assetId])),
  };
}

/** A service-method execution is bound to the exact prompt, target, artifact and adapter behavior. */
export async function validImageMethodExecution(request: GeneralImageServiceRequest, descriptor: GeneralImageImageServiceDescriptor, supportSetCapability?: unknown): Promise<boolean> {
  const method = request.method;
  if (!method) return true;
  if (method.definition.schema === 'general-image-method-v4') return false;
  if ((method.definition.schema==='general-image-method-v3' || method.definition.schema==='general-image-method-v5') && (!method.preparation || method.preparation.resolvedInvocationDigest!==method.invocationDigest || method.preparation.targetRegionId!==request.targetRegionId || method.preparation.taskId!==request.taskId || method.preparation.intentEpoch!==request.intentEpoch)) return false;
  if (method.definition.artifact.kind !== 'image-service' || !method.serviceContextDigest || method.invocation.targetRegionId !== request.targetRegionId || renderGeneralImageMethodPrompt(method.definition, method.invocation) !== request.prompt) return false;
  return await verifyGeneralImageMethodExecution(method, undefined, supportSetCapability) && await digestGeneralImageImageServiceContext(descriptor) === method.serviceContextDigest;
}
