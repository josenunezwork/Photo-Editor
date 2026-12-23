import { stripConversationalEdgesV1 } from '@/lib/command/requestNormalizer';
import type { CreativeAssignmentGraphV1, CreativeAssignmentOperationV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { repairAskSpellingV1 } from '@/lib/automation/agent/creativePartner/spellingRepair';
import { nearestBackgroundColourLabel, resolveBackgroundColourName, type NamedBackgroundColour } from '@/lib/selection/subjectBackgroundColours';
import { SUBJECT_PRODUCT_NOUN_SOURCE } from './subjectNouns';
import { SUBJECT_PHRASE_V1 } from './subjectPhrase';

/**
 * Ask's words for a background replacement. The colour vocabulary, the matte preparation and the
 * edge decontamination model are shared with the batch pipeline in `@/lib/selection/subjectBackgroundFill`.
 */
export type BackgroundReplacementIntentV1 = NamedBackgroundColour;

export interface ProductFramingIntentV1 {
  readonly kind: 'frame-subject';
  readonly marginPermille: number;
  readonly square: 0 | 1;
}

export interface FloorShadowIntentV1 {
  readonly kind: 'floor-shadow';
  readonly strengthPermille: number;
}

type SubjectBackdropOperationV1 = Extract<CreativeAssignmentOperationV1, { kind: 'color-fill' }>
  & Readonly<{ scope: { kind: 'region'; regionId: string } }>;

/** The one fill that replaces the background whole: a solid colour (`transparentPermille` 0) or see-through (1000). */
export function findSubjectBackdropV1(graph: CreativeAssignmentGraphV1): SubjectBackdropOperationV1 | null {
  const fills = graph.operations.filter(op => op.kind === 'color-fill');
  const fill = fills.length === 1 ? fills[0] : null;
  return fill?.kind === 'color-fill' && fill.scope.kind === 'region'
    && fill.opacityPermille === 1000 && (fill.transparentPermille === 0 || fill.transparentPermille === 1000)
    ? { ...fill, scope: fill.scope } : null;
}

export function findSolidSubjectBackdropV1(graph: CreativeAssignmentGraphV1): SubjectBackdropOperationV1 | null {
  const backdrop = findSubjectBackdropV1(graph);
  return backdrop?.transparentPermille === 0 ? backdrop : null;
}

/** Whether a sized product frame in `graph` paints its background pure white (no backdrop fill, or a white one). */
export function sizedProductFrameOnWhiteV1(graph: CreativeAssignmentGraphV1): boolean {
  const fill = findSubjectBackdropV1(graph);
  return !fill || fill.transparentPermille === 0 && fill.redByte === 255 && fill.greenByte === 255 && fill.blueByte === 255;
}

const PRODUCT_NOUN = `(?:(?:(?:the|my|this|our) )?(?:subject|${SUBJECT_PRODUCT_NOUN_SOURCE})|it)`;
/** “Some space around it” is the even margin said another way. */
const ROOM = `(?:(?:some|a (?:bit|little)(?: of)?|(?:a bit |a little )?more|enough|even|equal) )?(?:breathing )?(?:space|room) (?:a?round|on all sides(?: of)?)(?: ${PRODUCT_NOUN})?`;

/** Recognizes single-photo product centring, even-margin framing, and 1:1 backdrop extension requests. */
export function readProductFramingRequestV1(wording: string): ProductFramingIntentV1 | null {
  if (typeof wording !== 'string' || wording.length > 2000) return null;
  const text = stripConversationalEdgesV1(repairAskSpellingV1(wording).text);
  if (!text || /\b(?:crop|remove|erase|delete|rotate|straighten)\b/u.test(text)) return null;

  const fillMatch = /^(?:(?:make |set |frame )?(?:the )?(?:product|subject|item|it) )?(?:fills?|filling|occupies?|occupying) (\d{1,2})\s*%(?: of (?:the )?(?:shorter side|frame|canvas|photo|image))?$/u.exec(text);
  if (fillMatch) {
    const ratio = Number(fillMatch[1]) / 100;
    if (ratio >= 0.3 && ratio <= 0.96) {
      const marginPermille = Math.max(20, Math.min(350, Math.round(((1 - ratio) / 2) * 1000)));
      return Object.freeze({ kind: 'frame-subject', marginPermille, square: 0 });
    }
    return null;
  }

  const marginMatch = /(\d{1,2})\s*%\s*margins?/u.exec(text);
  const explicitMargin = marginMatch
    ? Math.max(20, Math.min(350, Math.round(Number(marginMatch[1]) * 10)))
    : null;

  if (
    /^(?:(?:extend|pad|expand)(?: (?:it|this|that|the (?:photo|image|picture|canvas|frame|background|backdrop|product|subject)))? (?:to|into) (?:a )?(?:square|1\s*:\s*1)|fit(?: (?:it|this|that|the (?:photo|image|product|subject|item)))? (?:in|into) (?:a )?(?:square|1\s*:\s*1)(?: frame| canvas)?)$/u.test(text)
  ) {
    return Object.freeze({ kind: 'frame-subject', marginPermille: explicitMargin ?? 75, square: 1 });
  }

  const centrePattern = new RegExp(
    `^(?:(?:leave|give (?:it|${PRODUCT_NOUN})|add) ${ROOM}|(?:neatly |evenly )?cent(?:er|re) ${PRODUCT_NOUN} (?:and |with )(?:leave |leaving |add |give it )?${ROOM}|(?:neatly |evenly )?cent(?:er|re) ${PRODUCT_NOUN}(?: (?:with|on) (?:an? )?(?:even|equal|uniform|balanced|\\d{1,2}\\s*%)(?: margins?)?)?|(?:give|add) (?:an? )?(?:even|equal|uniform|balanced|\\d{1,2}\\s*%) margins?(?: around ${PRODUCT_NOUN})?|(?:even|equal|uniform) margins?(?: around ${PRODUCT_NOUN})?|cent(?:er|re) ${PRODUCT_NOUN} and (?:give|add) (?:an? )?(?:even|equal|uniform) margins?)$`,
    'u',
  );
  if (centrePattern.test(text)) {
    return Object.freeze({ kind: 'frame-subject', marginPermille: explicitMargin ?? 75, square: 0 });
  }

  return null;
}

const FLOOR_SHADOW = new RegExp(
  '^(?:(?:add|put|give(?: ' + SUBJECT_PHRASE_V1 + ')?|create|render) )?'
  + '(?:(?:a|an|some) )?(?:(soft|subtle|natural|gentle|light|strong|darker|deeper) )?'
  + '(?:(floor|ground|contact|drop|underneath) )?shadow'
  + '(?: (?:underneath|(?:under|beneath|below)(?: ' + SUBJECT_PHRASE_V1 + ')?|on the (?:floor|ground)))?$', 'u',
);

/** Recognizes on-device grounded product floor/contact shadow synthesis requests. */
export function readFloorShadowRequestV1(wording: string): FloorShadowIntentV1 | null {
  if (typeof wording !== 'string' || wording.length > 2000) return null;
  const text = stripConversationalEdgesV1(repairAskSpellingV1(wording).text);
  if (!text || /\b(?:wall|sunset|sun|directional|dramatic|scene|room|hall|matching|blend|composite|lighting|lift|brighten|lighten|open|deepen|darken|recover|remove|erase)\b/u.test(text)) {
    return null;
  }
  const match = FLOOR_SHADOW.exec(text);
  if (!match) return null;
  const hasActionOrQualifier = /^(?:add|put|give|create|render)\b/u.test(text) || Boolean(match[2]) || /\b(?:underneath|under|beneath|below|floor|ground)\b/u.test(text);
  if (!hasActionOrQualifier) return null;
  const mod = match[1] ?? '';
  const strengthPermille = /subtle|gentle|light/u.test(mod) ? 300 : /strong|darker|deeper/u.test(mod) ? 750 : 500;
  return Object.freeze({ kind: 'floor-shadow', strengthPermille });
}

const CUT_OUT = new RegExp('^cut out (?:' + SUBJECT_PHRASE_V1 + '|(?:the )?background)$', 'u');
const PUT_ON_COLOR = new RegExp('^(?:put|place) ' + SUBJECT_PHRASE_V1
  + ' on (?:a |an )?([a-z -]+?)(?: background| backdrop)?$', 'u');

/** Recognizes solid colour, plain/clean-studio, and transparent background replacement requests. */
export function readBackgroundReplacementRequestV1(wording: string): BackgroundReplacementIntentV1 | null {
  return readBackgroundColourRequest(wording)?.colour ?? null;
}

function readBackgroundColourRequest(wording: string): Readonly<{ colour: BackgroundReplacementIntentV1; words: string | null }> | null {
  if (typeof wording !== 'string' || wording.length > 2000) return null;
  const text = stripConversationalEdgesV1(repairAskSpellingV1(wording).text);

  if (
    CUT_OUT.test(text)
    || /^(?:(?:remove|delete|clear|strip|erase) (?:the )?background|background removal|no background)$/u.test(text)
  ) {
    return { colour: Object.freeze({ kind: 'transparent', rgb: Object.freeze([0, 0, 0] as const), label: 'Transparent', isWhiteStudio: false }), words: null };
  }

  // Keep existing monochrome / colour-pop desaturation grammar separate from solid black/white fills.
  if (/\bblack and white\b/u.test(text)) return null;

  const patterns: readonly RegExp[] = [
    /^(?:(?:make|turn|set) )?(?:the )?background (?:into )?(?:a )?([a-z -]+?)(?: background)?$/u,
    /^(?:change|switch|swap|replace) (?:the )?background (?:to|with|for) (?:a )?([a-z -]+?)(?: background)?$/u,
    PUT_ON_COLOR,
    /^(?:on )?(?:a )?([a-z -]+?) background$/u,
  ];
  for (const pattern of patterns) {
    const match = pattern.exec(text);
    if (!match) continue;
    const candidate = match[1]!.trim();
    const resolved = resolveBackgroundColourName(candidate);
    if (resolved) return { colour: resolved, words: candidate };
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

/**
 * The same label in the person's own words when they named the colour that is on the photo: "pale pink", not "light
 * pink". The white studio words ("plain", "studio") are not colours, so those stay "White".
 */
export function describeRequestedFillV1(
  wording: string,
  redByte: number,
  greenByte: number,
  blueByte: number,
  transparentPermille: number,
): string {
  const asked = transparentPermille < 500 ? readBackgroundColourRequest(wording) : null;
  if (asked?.words && asked.colour.kind === 'solid' && !asked.colour.isWhiteStudio
    && asked.colour.rgb[0] === redByte && asked.colour.rgb[1] === greenByte && asked.colour.rgb[2] === blueByte) {
    const words = asked.words.replace(/^an? /u, '').replace(/ colou?r$/u, '').trim();
    return words.charAt(0).toUpperCase() + words.slice(1);
  }
  return describeColorFillLabelV1(redByte, greenByte, blueByte, transparentPermille);
}
