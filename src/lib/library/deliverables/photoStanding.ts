/**
 * What the project does with one photo when its photos go out. One rule, read by the band and its one-click Export,
 * the export sheet, Destinations and their checks, the project's strip and the hub's cards, so none of them can count
 * a photo another one leaves behind.
 */

/** Both maps are keyed by photo id; a photo in neither has had no look and no decision. */
export interface PhotoDecisions {
  /** Where the photo stands with its look, from the run records. */
  readonly lookStates: ReadonlyMap<string, 'none' | 'kept' | 'ready' | 'needs-check'>;
  /** The person's own answer to a result, held only while the photo is still the one they answered about. */
  readonly fixKinds: ReadonlyMap<string, 'by-hand' | 'ask' | 'original' | 'left-out'>;
}

/**
 * `result`: kept, or finished by the person by hand or with Ask. `original`: the person chose Use the Original, so the
 * photo goes out as it is now. `plain`: no look and no decision; it goes out as it is too. `undecided`: a result
 * nobody has kept or put back. `left-out`: the person chose Leave Out.
 */
export type PhotoStanding = 'result' | 'original' | 'plain' | 'undecided' | 'left-out';

export const NO_PHOTO_DECISIONS: PhotoDecisions = Object.freeze({ lookStates: new Map(), fixKinds: new Map() });

export function photoStanding(id: string, { lookStates, fixKinds }: PhotoDecisions): PhotoStanding {
  const fix = fixKinds.get(id);
  // Before `kept`: a Keep changes the photo, which ends any earlier answer, so a Leave Out still held came after it.
  if (fix === 'left-out') return 'left-out';
  const look = lookStates.get(id);
  if (look === 'kept' || fix === 'by-hand' || fix === 'ask') return 'result';
  if (fix === 'original') return 'original';
  return look === 'ready' || look === 'needs-check' ? 'undecided' : 'plain';
}

/** Whether the photo goes out without being asked for by name. */
export function goesOut(id: string, decisions: PhotoDecisions): boolean {
  const standing = photoStanding(id, decisions);
  return standing !== 'undecided' && standing !== 'left-out';
}
