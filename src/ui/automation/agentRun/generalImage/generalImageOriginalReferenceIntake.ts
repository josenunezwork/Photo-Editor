import { sha256Bytes } from '@/lib/automation/core/digest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { isGeneralImageWorkerFeatureReady } from '@/lib/automation/generalImage/featureCapabilities';
import { parseGeneralImageAsset, parseGeneralImageImageServiceDescriptor } from '@/lib/automation/generalImage/protocol';
import { parseGeneralImageOriginalReferenceAdmission, parseGeneralImageOriginalReferenceCapability } from '@/lib/automation/generalImage/originalReferenceProtocol';
import { GENERAL_IMAGE_ORIGINAL_REFERENCE_SCHEMA, type GeneralImageOriginalReferenceAdmission } from '@/lib/automation/generalImage/originalReferenceTypes';
import { decodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import type { GeneralImageAsset, GeneralImageWorkerStatus } from '@/lib/automation/generalImage/types';

/** Initial image-service consent binds the exact source and paired recipient; preview consent does not grant it. */
export async function generalImageOriginalReferenceIntake(sourceValue: GeneralImageAsset, worker: GeneralImageWorkerStatus | null, imageServicesAllowed: boolean): Promise<GeneralImageOriginalReferenceAdmission | null> {
  if (!imageServicesAllowed || !isGeneralImageWorkerFeatureReady(worker, 'original-reference')) return null;
  const capability = parseGeneralImageOriginalReferenceCapability(worker?.originalReference);
  const imageService = parseGeneralImageImageServiceDescriptor(worker?.imageService);
  const source = parseGeneralImageAsset(sourceValue);
  if (!capability?.ready || !imageService || imageService.executionRevision !== capability.executionRevision || !source || source.role !== 'source'
    || source.width > capability.maxReferenceEdge || source.height > capability.maxReferenceEdge || source.width * source.height > capability.maxReferencePixels) return null;
  const bytes = decodeGeneralImagePixels(source);
  if (!bytes) return null;
  try {
    const png = encodeRgba8Png({ data: bytes, width: source.width, height: source.height });
    const withinLimit = png.byteLength <= capability.maxReferencePngBytes;
    png.fill(0);
    if (!withinLimit) return null;
    const sourceSha256 = await sha256Bytes(bytes);
    return parseGeneralImageOriginalReferenceAdmission({ version: GENERAL_IMAGE_ORIGINAL_REFERENCE_SCHEMA,
      sourceAssetId: source.id, sourceSha256, width: source.width, height: source.height,
      imageService, recipientDigest: capability.recipientDigest });
  } catch {
    return null;
  } finally { bytes.fill(0); }
}
