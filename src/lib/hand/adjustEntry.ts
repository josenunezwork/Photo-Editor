import { parseHandSeen, type HandSeen } from './contract';

export interface StoredHandStrokeEntry {
  readonly seen?: HandSeen;
  readonly stroke: Record<string, unknown>;
  readonly strength: number;
}

export interface HandStrokeAdjustment {
  readonly off?: boolean;
  readonly replace?: Record<string, unknown>;
  readonly seen?: HandSeen;
  readonly strength?: number;
}

/**
 * Applies `strength`, `off`, `seen`, and/or `replace` (from `--redo`) to one stored stroke entry.
 * `replace` may be a single stroke object, a partial field update, or a one-stroke plan `{ seen?, strokes: [stroke] }`.
 */
export function applyHandStrokeAdjustment(
  prev: StoredHandStrokeEntry,
  adjustment: HandStrokeAdjustment,
): { readonly entry: StoredHandStrokeEntry; readonly needsReplay: boolean } | { readonly wrong: string } {
  let nextStroke: Record<string, unknown> = { ...prev.stroke };
  let nextSeen = adjustment.seen ?? prev.seen;
  let nextStrength = prev.strength;
  let needsReplay = adjustment.seen !== undefined;

  if (adjustment.off === true) {
    nextStrength = 0;
  } else if (adjustment.off === false && adjustment.strength === undefined) {
    nextStrength = prev.strength > 0 ? prev.strength : 1;
  }
  if (adjustment.strength !== undefined) nextStrength = adjustment.strength;

  if (adjustment.replace !== undefined) {
    let rep = adjustment.replace;
    if (Array.isArray(rep.strokes)) {
      if (rep.strokes.length !== 1 || !rep.strokes[0] || typeof rep.strokes[0] !== 'object' || Array.isArray(rep.strokes[0])) {
        return { wrong: 'A redo plan must hold exactly one stroke in "strokes".' };
      }
      const outerSeen = rep.seen;
      rep = { ...(outerSeen !== undefined ? { seen: outerSeen } : {}), ...(rep.strokes[0] as Record<string, unknown>) };
    }
    if (rep.seen !== undefined) {
      const parsed = parseHandSeen(rep.seen);
      if (!parsed) return { wrong: 'redo "seen" must be {"box": [x, y, w, h], "size": [w, h]}.' };
      nextSeen = parsed;
    }
    const patchObj = (rep.stroke && typeof rep.stroke === 'object' && !Array.isArray(rep.stroke)
      ? rep.stroke
      : Object.fromEntries(Object.entries(rep).filter(([k]) => k !== 'seen'))) as Record<string, unknown>;
    nextStroke = typeof patchObj.tool === 'string' && (Array.isArray(patchObj.path) || Array.isArray(patchObj.thing))
      ? patchObj
      : { ...nextStroke, ...patchObj };
    if (adjustment.off !== true && adjustment.strength === undefined) nextStrength = 1;
    needsReplay = true;
  }

  if (prev.strength === 0 && nextStrength > 0) needsReplay = true;
  return { entry: { ...(nextSeen ? { seen: nextSeen } : {}), strength: nextStrength, stroke: nextStroke }, needsReplay };
}
