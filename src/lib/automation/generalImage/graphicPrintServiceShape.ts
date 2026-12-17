/**
 * The one image-service request shape that sends a person's approved reference together with a crop: the paid
 * "print this graphic here" call (`graphicPrintRoute.ts`). It is a crop-only `add-integrate` with exactly one approved
 * reference (the graphic) and a soft zone whose core is the on-device placement's ink. Every other crop-only request
 * with a reference stays refused, so a removal or repair can never carry one.
 */
import { isIdentityGeneralImageFrameTransform, type GeneralImageFrameTransform } from './framing';

export interface GraphicPrintServiceShape {
  readonly cropOnly?: unknown;
  readonly patchKind?: unknown;
  readonly mask?: unknown;
  readonly softZone?: unknown;
  readonly reference?: unknown;
  readonly approvedReference?: unknown;
  readonly approvedReferences?: unknown;
  readonly samePhotoReference?: unknown;
}

export function isGraphicPrintServiceShape(request: GraphicPrintServiceShape): boolean {
  return request.cropOnly === true && request.patchKind === 'add-integrate'
    && request.mask !== null && request.mask !== undefined && request.softZone !== undefined
    && request.approvedReference !== undefined && request.approvedReferences === undefined
    && request.samePhotoReference === undefined && request.reference === undefined;
}

/**
 * A graphic print may travel with the person's own area (a framed input) only when that input does not reframe the
 * photo: the soft zone is on the photo's grid, and an identity frame keeps the mask on that same grid.
 */
export function graphicPrintAllowsPermission(framed: Readonly<{ transform: GeneralImageFrameTransform; padding: unknown; expandsCanvas: boolean }>): boolean {
  return isIdentityGeneralImageFrameTransform(framed.transform) && framed.padding === null && !framed.expandsCanvas;
}

/** The paid port's refusal when the graphic is not approved for sending; nothing was sent, so nothing is said about a charge. */
export const GRAPHIC_PRINT_NOT_SENT = 'The graphic print was not sent: the graphic is not approved for sending, or this photo cannot carry the request.';
