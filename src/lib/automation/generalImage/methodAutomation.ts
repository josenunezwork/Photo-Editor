import { parseLocalMethodRequest, type AutomationLocalMethodRequest } from '@/lib/automation/recipe/localMethodCommand';
import { resolveLocalMethodInvocation } from './methodInvocation';
import { runLocalMethod } from './methodLocalRunner';

/** Detached computation: no document, History, filesystem, provider, or delivery port. */
export async function runAutomationLocalMethod(raw: AutomationLocalMethodRequest) {
  const request = parseLocalMethodRequest(raw);
  const invocation = await resolveLocalMethodInvocation(JSON.parse(request.methodJson), request.parameters);
  const binary = atob(request.source.rgbaBase64);
  const rgba = Uint8Array.from(binary, c => c.charCodeAt(0));
  if (rgba.length !== request.source.width * request.source.height * 4) throw new Error('invalid-local-method-source');
  const { rgbaBase64: _encoded, ...source } = request.source;
  const result = await runLocalMethod(invocation.method, { ...source, rgba }, invocation.parameters);
  if (result.status === 'needs-check') return result;
  const { encodeLocalMethodOutputs } = await import('./methodOutputs');
  const outputs = await encodeLocalMethodOutputs(result.candidate, invocation.method, result.receipt);
  const base64 = (bytes: Uint8Array) => {
    let binary = '';
    for (let i = 0; i < bytes.length; i += 32768) binary += String.fromCharCode(...bytes.subarray(i, i + 32768));
    return btoa(binary);
  };
  return { status: result.status, receipt: result.receipt, outputs: outputs.map(output => ({ name: output.name, sha256: output.sha256, base64: base64(output.bytes) })) };
}
