/** Canvas materialization host only: keeps completion-capability minting out of Studio's public grammar. */
import { completeReservedStudioPublicationV1, mintStudioCanvasPostconditionCapabilityV1, mintStudioHumanSelectionCapabilityV1, type StudioCanvasPostconditionCapabilityV1, type StudioHumanSelectionCapabilityV1, type StudioPublicationReceiptCapabilityV1, type StudioPublicationReservationV1 } from '@/lib/automation/studio/publicationAuthority';

export function captureCanvasStudioHumanSelectionV1(session: unknown, runtime: unknown): StudioHumanSelectionCapabilityV1 | null {
  return mintStudioHumanSelectionCapabilityV1(session, runtime);
}

/** Materializer calls this only after its synchronous tail has audited all ADR-0037 postconditions. */
export function captureCanvasStudioPublicationPostconditionV1(reservation: StudioPublicationReservationV1): StudioCanvasPostconditionCapabilityV1 | null {
  return mintStudioCanvasPostconditionCapabilityV1(reservation);
}
export async function issueCanvasStudioPublicationReceiptV1(postcondition: StudioCanvasPostconditionCapabilityV1): Promise<StudioPublicationReceiptCapabilityV1 | null> {
  return completeReservedStudioPublicationV1(postcondition);
}
