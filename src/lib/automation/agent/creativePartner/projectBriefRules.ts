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
const ASKS_FOR_WHITE = new RegExp(String.raw`^(?:please )?(?:always )?(?:(?:keep|preserve|protect) )?(?:${BACKGROUND}(?: (?:must|should|always|be|to|stay|remain))* ${PLAIN_WHITE}|(?:(?:the|a|an|all|our) )?${PLAIN_WHITE} (?:(?:product|photo|image|studio) )?backgrounds?)${EVERY_PHOTO}$`, 'u');

function asksForWhite(line: string): boolean {
  return ASKS_FOR_WHITE.test(line.toLowerCase().replace(/[.!]+$/u, '').replace(/\s+/gu, ' ').trim());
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
    if (/\bback(?:ground|drop)s?\b/iu.test(line) && !asksForWhite(line)) otherBackgroundWish = true;
  }
  return { protectLabelColours, protectWhiteBackground, asksForWhiteBackground: protectWhiteBackground && !otherBackgroundWish, noted };
}

export interface ProjectBriefPhotoAreas {
  /** The product on a backdrop measured as already light; an edit kept to it leaves that backdrop alone. */
  readonly subjectRegionId: string | null;
  /** Areas that are everything outside the product, as the device measured it or the person outlined it; never a marked area itself. */
  readonly backgroundRegionIds?: ReadonlySet<string>;
  /** What the last Keep left on the photo: a draft replaces it, so weakening or dropping it can take white away. */
  readonly kept?: CreativeAssignmentGraphV1 | null;
}

/**
 * The treatments that can only bring the background nearer white. An opaque white fill does so on any photo. A lift in
 * exposure raises every channel, and less colour beside it removes a tint; less colour alone can darken, so it does not count.
 */
function whitensBackground(operation: CreativeAssignmentOperationV1, graph: CreativeAssignmentGraphV1, areas: ProjectBriefPhotoAreas): boolean {
  const { scope } = operation, backgrounds = areas.backgroundRegionIds;
  if (scope.kind !== 'region' || !backgrounds?.has(scope.regionId)) return false;
  if (operation.kind === 'color-fill') {
    return operation.redByte === 255 && operation.greenByte === 255 && operation.blueByte === 255
      && operation.opacityPermille === 1000 && operation.transparentPermille === 0;
  }
  const lifts = (value: CreativeAssignmentOperationV1) => value.kind === 'exposure' && value.exposureMilliEv > 0
    && value.scope.kind === 'region' && value.scope.regionId === scope.regionId;
  const whitens = lifts(operation) || operation.kind === 'vibrance' && operation.vibrancePermille <= 0 && operation.saturationPermille <= 0
    && graph.operations.some(lifts);
  return whitens && (areas.kept?.operations ?? []).every(kept => kept.scope.kind !== 'region' || !backgrounds.has(kept.scope.regionId)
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
