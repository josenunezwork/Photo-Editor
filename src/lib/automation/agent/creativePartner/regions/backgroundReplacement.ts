import { stripConversationalEdgesV1 } from '@/lib/command/requestNormalizer';
import { repairAskSpellingV1 } from '@/lib/automation/agent/creativePartner/spellingRepair';
import { nearestBackgroundColourLabel, resolveBackgroundColourName, type NamedBackgroundColour } from '@/lib/selection/subjectBackgroundColours';

/**
 * Ask's words for a background replacement. The colour vocabulary, the matte preparation and the
 * edge decontamination model are shared with the batch pipeline in `@/lib/selection/subjectBackgroundFill`.
 */
export type BackgroundReplacementIntentV1 = NamedBackgroundColour;

/** Recognizes solid colour, plain/clean-studio, and transparent background replacement requests. */
export function readBackgroundReplacementRequestV1(wording: string): BackgroundReplacementIntentV1 | null {
  if (typeof wording !== 'string' || wording.length > 2000) return null;
  const text = stripConversationalEdgesV1(repairAskSpellingV1(wording).text);

  if (
    /^(?:(?:remove|delete|clear|strip|erase) (?:the )?background|cut out (?:the )?(?:subject|person|product|item|background)|background removal|no background)$/u.test(
      text,
    )
  ) {
    return Object.freeze({ kind: 'transparent', rgb: Object.freeze([0, 0, 0] as const), label: 'Transparent', isWhiteStudio: false });
  }

  // Keep existing monochrome / colour-pop desaturation grammar separate from solid black/white fills.
  if (/\bblack and white\b/u.test(text)) return null;

  const patterns: readonly RegExp[] = [
    /^(?:(?:make|turn|set) )?(?:the )?background (?:into )?(?:a )?([a-z -]+?)(?: background)?$/u,
    /^(?:change|switch|swap|replace) (?:the )?background (?:to|with|for) (?:a )?([a-z -]+?)(?: background)?$/u,
    /^put (?:it|them|(?:the )?(?:subject|person|people|portrait|product|item|shoe|shoes|sneaker|sneakers|bottle|watch|bag)) on (?:a )?([a-z -]+?)(?: background)?$/u,
    /^(?:on )?(?:a )?([a-z -]+?) background$/u,
  ];
  for (const pattern of patterns) {
    const match = pattern.exec(text);
    if (!match) continue;
    const candidate = match[1]!.trim();
    const resolved = resolveBackgroundColourName(candidate);
    if (resolved) return resolved;
  }
  return null;
}

/** Label for a `color-fill` semantic operation so every reply surface names the replacement colour cleanly. */
export function describeColorFillLabelV1(
  redByte: number,
  greenByte: number,
  blueByte: number,
  transparentPermille: number,
): string {
  return nearestBackgroundColourLabel(redByte, greenByte, blueByte, transparentPermille >= 500);
}
