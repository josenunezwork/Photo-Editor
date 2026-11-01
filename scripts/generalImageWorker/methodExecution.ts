import { validateGeneralImageMethodInvocation, verifyGeneralImageMethodExecution } from '@/lib/automation/generalImage/methodProtocol';
import type { GeneralImageAssetInfo, GeneralImageExperimentRequest } from '@/lib/automation/generalImage/types';

/** An execution envelope binds the exact program and data before either worker boundary executes it. */
export async function validMethodExecution(request: GeneralImageExperimentRequest, admitted?: readonly GeneralImageAssetInfo[]): Promise<boolean> {
  const method = request.method;
  if (!method) return true;
  if (method.definition.artifact.kind !== 'python' || method.definition.artifact.program !== request.program || method.invocation.targetRegionId !== request.targetRegionId) return false;
  if (!validateGeneralImageMethodInvocation(method.definition, method.invocation, request.assets)) return false;
  if (admitted && method.invocation.referenceBindings.some(({ assetId }) => {
    const asset = request.assets.find(item => item.id === assetId && item.role === 'reference');
    return !asset || !admitted.some(item => item.id === asset.id && item.role === asset.role && item.name === asset.name && item.width === asset.width && item.height === asset.height);
  })) return false;
  return await verifyGeneralImageMethodExecution(method);
}

export function methodContext(request: GeneralImageExperimentRequest): Readonly<{ parameters: Readonly<Record<string, string | number | boolean>>; referenceBindings: Readonly<Record<string, string>> }> | undefined {
  if (!request.method) return undefined;
  return {
    parameters: Object.fromEntries(request.method.invocation.parameters.map(({ name, value }) => [name, value])),
    referenceBindings: Object.fromEntries(request.method.invocation.referenceBindings.map(({ name, assetId }) => [name, assetId])),
  };
}
