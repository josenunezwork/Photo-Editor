const schemaInvalidReason = 'The response could not be interpreted; the first eligible photo is selected.';

/** Compact reasoning fits the durable parent record without splitting Unicode characters. */
export function collectionSelectionReason(value: string | undefined): string {
  let reason = '';
  for (const character of value ?? schemaInvalidReason) {
    if (reason.length + character.length > 160 || Buffer.byteLength(reason + character) > 400) break;
    reason += character;
  }
  return reason || schemaInvalidReason;
}
