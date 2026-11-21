export const GENERAL_IMAGE_DELIVERY_GATE_STATUS_RETRY_COPY = 'The worker identity check could not be verified. Retry pairing before starting the task.';
/** Gate note emitted when a regional edit changed people together with their surrounding area. */
export const GENERAL_IMAGE_DELIVERY_GATE_REGIONAL_PEOPLE_NOTE = 'people in the edited area were changed with it';
export const GENERAL_IMAGE_DELIVERY_GATE_REGIONAL_PEOPLE_COPY = 'People in the edited area were changed with it.';
/** Gate note emitted when an approved person-class or user-selected edit region overlaps a detected person. */
export const GENERAL_IMAGE_DELIVERY_GATE_INCLUDES_PERSON_NOTE = 'edited area includes a person';
export const GENERAL_IMAGE_DELIVERY_GATE_INCLUDES_PERSON_COPY = 'The edited area includes a person.';
/** Formats a plain note from the identity check for display beside the result. */
export function generalImageDeliveryGateNoteCopy(note: string): string {
  const trimmed = note.trim();
  if (!trimmed) return '';
  if (trimmed.toLowerCase() === GENERAL_IMAGE_DELIVERY_GATE_REGIONAL_PEOPLE_NOTE) {
    return GENERAL_IMAGE_DELIVERY_GATE_REGIONAL_PEOPLE_COPY;
  }
  if (trimmed.toLowerCase() === GENERAL_IMAGE_DELIVERY_GATE_INCLUDES_PERSON_NOTE) {
    return GENERAL_IMAGE_DELIVERY_GATE_INCLUDES_PERSON_COPY;
  }
  const capitalized = trimmed[0]!.toUpperCase() + trimmed.slice(1);
  return /[.!?]$/.test(capitalized) ? capitalized : `${capitalized}.`;
}

export const GENERAL_IMAGE_OVERLAY_STRUCTURE_CHANGED = 'The edit changed details outside the lettering, such as seams, hardware, or original labels.';
