import { AUTOMATION_CORE_BUDGETS, digestCanonicalJson, readDenseDataArray, readExactDataRecord, sha256Bytes } from '@/lib/automation/core/index';
import { probeAiExampleEncodedDimensions } from '@/lib/image/encodedDimensions';
import { CREATIVE_PARTNER_PROVIDER_LIMITS_V1 as LIMITS, type CreativePartnerProviderCaptureV1, type CreativePartnerProviderRequestV1 } from './providerTypes';
import { parseCreativePartnerProviderRequestV1 } from './providerValidation';

export interface CreativePartnerPreparedRequestV1 { readonly request: CreativePartnerProviderRequestV1; readonly payloadDigest: string; }
interface Material { readonly prepared: CreativePartnerPreparedRequestV1; readonly captures: readonly CreativePartnerProviderCaptureV1[]; }
const material = new WeakMap<object, Material>();
/** Snapshot and verify exact encoded images. Never captures an image, reads a key or sends. */
export async function prepareCreativePartnerProviderRequestV1(input: unknown, captureInput: unknown, signal: AbortSignal): Promise<CreativePartnerPreparedRequestV1 | null> {
  try {
    const request = parseCreativePartnerProviderRequestV1(input);
    const rows = readDenseDataArray(captureInput, 2);
    if (!request || !rows || rows.length !== request.images.length || signal.aborted) return null;
    const captures: CreativePartnerProviderCaptureV1[] = [];
    for (let index = 0; index < rows.length; index++) {
      const row = readExactDataRecord(rows[index], { required: ['partId', 'dataUrl'] });
      if (!row || row.partId !== request.images[index]!.partId || typeof row.dataUrl !== 'string'
        || row.dataUrl.length > 64 + Math.ceil(LIMITS.imageBytes / 3) * 4) return null;
      captures.push(Object.freeze({ partId: row.partId as string, dataUrl: row.dataUrl }));
    }
    for (let index = 0; index < captures.length; index++) {
      const capture = captures[index]!, part = request.images[index]!;
      const match = /^data:image\/png;base64,([A-Za-z0-9+/]*={0,2})$/.exec(capture.dataUrl);
      if (!match || match[1]!.length % 4 !== 0 || signal.aborted) return null;
      const decoded = atob(match[1]!);
      if (decoded.length < 24 || decoded.length !== part.bytes) return null;
      const bytes = Uint8Array.from(decoded, character => character.charCodeAt(0));
      const dimensions = await probeAiExampleEncodedDimensions(new Blob([bytes]), 'image/png');
      if (signal.aborted || dimensions.width !== part.width || dimensions.height !== part.height || await sha256Bytes(bytes) !== part.digest) return null;
    }
    const payloadDigest = await digestCanonicalJson({ domain: 'creative-partner-provider-request-v1', request }, AUTOMATION_CORE_BUDGETS.parser);
    if (signal.aborted) return null;
    const prepared = Object.freeze({ request, payloadDigest });
    material.set(prepared, Object.freeze({ prepared, captures: Object.freeze(captures) }));
    return prepared;
  } catch { return null; }
}
/** Only the dedicated runner obtains captures; cloned descriptors never recover them. */
export function consumeCreativePartnerPreparedRequestV1(prepared: CreativePartnerPreparedRequestV1): Material | null {
  const result = material.get(prepared) ?? null;
  material.delete(prepared);
  return result;
}
