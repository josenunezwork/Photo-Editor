/**
 * Which approved reference a graphic print may send (`sources/graphicPrintSource.ts`).
 *
 * The on-device placement resolves the graphic among the person's attachments by id, then by file name, and takes a
 * lone attachment for the name "logo". The paid call may carry that same attachment and nothing else, and only when the
 * person ticked it for sending: an attachment that was placed on the device but not approved is never sent.
 */
import { GRAPHIC_PRINT_NOT_SENT } from '@/lib/automation/generalImage/graphicPrintServiceShape';
export { GRAPHIC_PRINT_NOT_SENT, graphicPrintAllowsPermission } from '@/lib/automation/generalImage/graphicPrintServiceShape';
import { isPersonSuppliedGeneralImageReference } from '@/lib/automation/generalImage/layerProgramContract';
import { SourceUnavailableError } from '@/lib/automation/generalImage/sources';
import type { GeneralImageApprovedReference, GeneralImageAsset } from '@/lib/automation/generalImage/types';


type SendableReference = GeneralImageApprovedReference & { readonly pixelSha256: string };

export function graphicPrintReferenceToSend(input: {
  readonly request: Readonly<{ refs: readonly string[]; cropOnly?: true; patchKind?: string; softZone?: unknown }>;
  readonly assets: readonly GeneralImageAsset[];
  readonly approvedReferences: readonly SendableReference[];
  /** The image service takes approved references at all. */
  readonly supported: boolean;
  /** The stage is reframed, so its grid is not the photo's. */
  readonly framed: boolean;
}): SendableReference {
  const { request, assets, approvedReferences } = input;
  const assetId = request.refs.length === 1 ? request.refs[0]! : null;
  const references = assets.filter(isPersonSuppliedGeneralImageReference);
  const placed = assetId === null ? undefined
    : references.find(asset => asset.id === assetId)
      ?? references.find(asset => asset.name === assetId)
      ?? (assetId === 'logo' || references.length === 1 ? references[0] : undefined);
  const approved = placed ? approvedReferences.find(reference => reference.disclosed === true && reference.asset.id === placed.id
    && reference.asset.width === placed.width && reference.asset.height === placed.height && reference.asset.rgbaBase64 === placed.rgbaBase64) : undefined;
  if (!approved || !input.supported || input.framed || request.cropOnly !== true || request.patchKind !== 'add-integrate' || !request.softZone) {
    throw new SourceUnavailableError('source:generative', GRAPHIC_PRINT_NOT_SENT);
  }
  return approved;
}
