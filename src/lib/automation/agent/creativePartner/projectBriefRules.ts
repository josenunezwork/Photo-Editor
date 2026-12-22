import type { LibraryProjectBriefV1 } from '@/lib/library/types';
import type { CreativeAssignmentGraphV1, CreativeAssignmentOperationV1 } from './assignmentTypes';

export interface ProjectBriefRules {
  readonly protectLabelColours: boolean;
  readonly protectWhiteBackground: boolean;
  /** The brief plainly asks for a white background and says nothing else about it, so a request that whitens it serves the brief. */
  readonly asksForWhiteBackground: boolean;
  readonly noted: readonly string[];
}

/**
 * Closed vocabulary: a line with any other word ("not", "off-white", "unless") keeps the protection but never lets a
 * request through, because the words above also match lines such as "Background must never be white".
 */
const PLAIN_WHITE = String.raw`(?:(?:pure|plain|clean|solid|bright|studio) )*white`;
const BACKGROUND = String.raw`(?:(?:the|a|an|all|every|each|our|product|photo|image|studio) )*backgrounds?`;
const EVERY_PHOTO = String.raw`(?: (?:on|in|for|across) (?:(?:the|all|every|each|our|of|product) )*(?:photos?|images?|pictures?|shots?|products?))?`;
const ASKS_FOR_WHITE = new RegExp(String.raw`^(?:please )?(?:always )?(?:(?:keep|preserve|protect) )?(?:${BACKGROUND}(?: (?:must|should|always|be|to|stay|remain))* ${PLAIN_WHITE}|(?:(?:the|a|an|our) )?${PLAIN_WHITE} (?:(?:product|photo|image|studio) )?backgrounds?)${EVERY_PHOTO}$`, 'u');

function asksForWhite(line: string): boolean {
  return ASKS_FOR_WHITE.test(line.toLowerCase().replace(/[.!]+$/u, '').replace(/\s+/gu, ' ').trim());
}

/**
 * Other lines that can speak about the background without naming it ("Never use pure white", "Keep natural shadows",
 * "Never brighten a photo"), and lines about the photo as a whole ("Never touch it", "Never change colours"). A whole-photo
 * line is left out only when it names the product, which whitening the background does not touch.
 */
const NEAR_BACKGROUND = /\b(?:back[- ]?(?:grounds?|drops?|ing)|behind|outside|surround\w*|scenes?|settings?|walls?|floors?|surfaces?|sweeps?|shadows?|reflections?|(?:off)?white\w*|gr[ae]y\w*|bright\w*|lighten\w*|(?:over)?expos\w*)\b/iu;
const WHOLE_PHOTO = /\b(?:colou?r\w*|chang\w*|alter\w*|edit\w*|touch\w*|modif\w*|adjust\w*|replac\w*|fill\w*|retouch\w*|un(?:touched|edited|changed|altered)|originals?|as[- ](?:is|shot)|it|anything|everything|nothing)\b/iu;
const NAMES_PRODUCT = /\b(?:products?|items?|labels?|logos?|text|packaging|skin|faces?)\b(?! (?:photo|image|picture|shot)s?\b)/iu;

function mayLimitWhitening(line: string): boolean {
  return !asksForWhite(line) && (NEAR_BACKGROUND.test(line) || WHOLE_PHOTO.test(line) && !NAMES_PRODUCT.test(line));
}

/** Unknown wording remains visible as unverified intent; it never grants a capability. */
export function mapProjectBriefRules(brief: LibraryProjectBriefV1 | undefined): ProjectBriefRules {
  let protectLabelColours = false, protectWhiteBackground = false, otherBackgroundWish = false;
  const noted: string[] = [];
  const lines = brief ? [brief.objective, ...brief.keep, ...brief.avoid.map(line => `Avoid ${line}`), ...brief.successChecks] : [];
  for (const line of lines.map(value => value.trim()).filter(Boolean)) {
    const labels = /\b(?:label|labels|text|logo|logos)\b/iu.test(line) && /\bcolou?rs?\b/iu.test(line)
      && /\b(?:never|unchanged|preserve|protect|keep|avoid|don[’']t|do not)\b/iu.test(line);
    const white = /\bbackgrounds?\b/iu.test(line) && /\b(?:pure\s+)?white\b/iu.test(line)
      && /\b(?:keep|preserve|protect|stay|remain|must)\b/iu.test(line);
    if (labels) protectLabelColours = true;
    if (white) protectWhiteBackground = true;
    if (!labels && !white) noted.push(line);
    if (mayLimitWhitening(line)) otherBackgroundWish = true;
  }
  return { protectLabelColours, protectWhiteBackground, asksForWhiteBackground: protectWhiteBackground && !otherBackgroundWish, noted };
}

export interface ProjectBriefPhotoAreas {
  /** The product on a backdrop measured as already light; an edit kept to it leaves that backdrop alone. */
  readonly subjectRegionId: string | null;
  /** Areas that are everything outside the product, as the device measured it or the person outlined it; never a marked area itself. */
  readonly backgroundRegionIds?: ReadonlySet<string>;
  /** Those of them whose backdrop the device measured as already light and near neutral, where less colour cannot darken it. */
  readonly paleBackgroundRegionIds?: ReadonlySet<string>;
  /** What the last Keep left on the photo: a draft replaces it, so weakening or dropping it can take white away. */
  readonly kept?: CreativeAssignmentGraphV1 | null;
}

/**
 * The treatments that can only bring the background nearer white. An opaque white fill does so on any photo. A lift in
 * exposure raises every channel. Less colour pulls each channel to the colour's own luma, which turns a strong red or blue
 * backdrop dark even beside a lift, so it counts only on a pale backdrop and with a lift large enough to outweigh it.
 */
function whitensBackground(operation: CreativeAssignmentOperationV1, graph: CreativeAssignmentGraphV1, areas: ProjectBriefPhotoAreas): boolean {
  const { scope } = operation, backgrounds = areas.backgroundRegionIds;
  if (scope.kind !== 'region' || !backgrounds?.has(scope.regionId)) return false;
  if (operation.kind === 'color-fill') {
    return operation.redByte === 255 && operation.greenByte === 255 && operation.blueByte === 255
      && operation.opacityPermille === 1000 && operation.transparentPermille === 0;
  }
  const lift = graph.operations.reduce((sum, value) => value.kind === 'exposure' && value.scope.kind === 'region'
    && value.scope.regionId === scope.regionId ? sum + value.exposureMilliEv : sum, 0);
  const whitens = operation.kind === 'exposure' ? operation.exposureMilliEv > 0
    : operation.kind === 'vibrance' && operation.vibrancePermille <= 0 && operation.saturationPermille <= 0
      && !!areas.paleBackgroundRegionIds?.has(scope.regionId) && lift * 2 >= -(operation.vibrancePermille + operation.saturationPermille) && lift > 0;
  // A kept whole-photo treatment lies on the background too, so a lift that replaces it can leave the background darker.
  return whitens && (areas.kept?.operations ?? []).every(kept => kept.kind === 'crop'
    || kept.scope.kind === 'region' && !backgrounds.has(kept.scope.regionId)
    || graph.operations.some(value => JSON.stringify(value) === JSON.stringify(kept)));
}

/** Without reliable text detection, refusing pixel treatments is the only honest label-colour guarantee. */
export function projectBriefGraphBlock(rules: ProjectBriefRules, graph: CreativeAssignmentGraphV1, areas: ProjectBriefPhotoAreas = { subjectRegionId: null }): 'labels' | 'white' | null {
  const treatments = graph.operations.filter(operation => operation.kind !== 'crop');
  if (rules.protectLabelColours && treatments.length) return 'labels';
  if (rules.protectWhiteBackground && treatments.some(operation => (operation.scope.kind !== 'region' || operation.scope.regionId !== areas.subjectRegionId)
    && !(rules.asksForWhiteBackground && whitensBackground(operation, graph, areas)))) return 'white';
  return null;
}
