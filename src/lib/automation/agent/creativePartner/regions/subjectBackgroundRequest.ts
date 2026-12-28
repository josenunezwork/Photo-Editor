import { stripConversationalEdgesV1 } from '@/lib/command/requestNormalizer';
import { consolidateCreativeAssignmentClausesV1, foldCompatibleCarriedOperationsV1, pruneNeutralCarriedOperationsV1 } from '@/lib/automation/agent/creativePartner/clauseLedger';
import { CREATIVE_ASSIGNMENT_AMOUNT_FIELDS_V1 } from '@/lib/automation/agent/creativePartner/intentCompiler';
import { CREATIVE_ASSIGNMENT_OPERATION_ORDER_V1 } from '@/lib/automation/agent/creativePartner/operationOrder';
import { repairAskSpellingV1 } from '@/lib/automation/agent/creativePartner/spellingRepair';
import { creativeAssignmentParseRefusalV1, recordCreativeAssignmentRefusalV1 } from '@/lib/automation/agent/creativePartner/refusalDiagnostics';
import {
  readBackgroundReplacementRequestV1,
  readFloorShadowRequestV1,
  readProductFramingRequestV1,
} from './backgroundReplacement';
import { subjectBackgroundCapabilityAdmitsV1 } from './subjectBackgroundCapability';
import { hasRecolorColorName, readSubjectRecolor, readSubjectRecolorFollowUp, type SubjectRecolorOperation, type SubjectRecolorRequest } from './subjectRecolor';
import { isUndressingWish, parsePersonHairWish } from './personRecolorWords';
import { SUBJECT_PERSON_NOUN_SOURCE, SUBJECT_PRODUCT_NOUN_SOURCE, SUBJECT_SCENE_NOUN_SOURCE } from './subjectNouns';
import { parseCreativeAssignmentBriefV1, parseCreativeAssignmentGraphV1 } from '@/lib/automation/agent/creativePartner/assignmentValidation';
import type { CreativeAssignmentAttemptV1, CreativeAssignmentOperationValueV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';

export type SubjectBackgroundTarget = 'subject' | 'background' | 'face' | 'hair';
export interface SubjectBackgroundRequest {
  readonly target: SubjectBackgroundTarget;
  readonly operations: readonly CreativeAssignmentOperationValueV1[];
  readonly recolor?: NonNullable<ReturnType<typeof readSubjectRecolor>>;
  readonly protectMarkedLettering?: true;
}

const DARKER_BACKGROUND = /^(?:(?:only )?(?:darken|dim) (?:the )?background|make (?:the )?background (?:darker|dimmer)|(?:darker|dimmer) background)(?<amount> a little| a bit| slightly)?(?:,? (?:(?:without (?:changing|affecting|touching) )(?<protected>.+)|(?:but )?(?:keep(?:ing)?|leav(?:e|ing)) (?<intact>.+) (?:unchanged|intact|alone|as it is)))?$/u;
const FOREGROUND_PRODUCT = '(?:the |this |that )?(?:subject|product|item|locker(?:s)?|mailbox(?:es)?)';
const LETTERING = '(?:the |its |their )?(?:lettering|text|words)';
const PROTECT_LETTERING = new RegExp(
  `^(?:${LETTERING}|${FOREGROUND_PRODUCT} (?:and|or) ${LETTERING}|${LETTERING} (?:and|or) ${FOREGROUND_PRODUCT})$`,
  'u',
);
const PROTECT_FOREGROUND = new RegExp(
  `,? (?:without (?:changing|affecting|touching) ${FOREGROUND_PRODUCT}|(?:but )?(?:keep(?:ing)?|leav(?:e|ing)) ${FOREGROUND_PRODUCT} (?:unchanged|intact|alone|as it is))$`,
  'u',
);

function readBackgroundDarkening(text: string): Readonly<{ exposureMilliEv: number; protectMarkedLettering: boolean }> | null {
  // A background-only edit keeps the existing finish of hardware inside the subject matte.
  const guarded = text.replace(/\b(keep(?:ing)? (?:the )?(?:handles?|hardware)) (?:silver|chrome|metallic)$/u, '$1 unchanged');
  const match = DARKER_BACKGROUND.exec(guarded)?.groups;
  if (!match) return null;
  const preserved = match.protected ?? match.intact;
  const protectMarkedLettering = preserved !== undefined && PROTECT_LETTERING.test(preserved);
  if (preserved && !protectMarkedLettering && (!/^(?:the |this |that )?[\p{L}'’-]+(?: [\p{L}'’-]+)*$/u.test(preserved)
    || /\b(?:background|backdrop|lighting|color|colour|exposure|shadows?|highlights?|contrast|its|and|or|but|then|in|of|on)\b/u.test(preserved))) return null;
  return { exposureMilliEv: match.amount ? -120 : -350, protectMarkedLettering };
}

// Face words name the face target below; "the face" is not the whole subject.
const PERSON_SUBJECT = `(?:(?:the )?(?:${SUBJECT_PERSON_NOUN_SOURCE})|them)`;
const PRODUCT_NOUN = `(?:${SUBJECT_PRODUCT_NOUN_SOURCE})`;
const PRODUCT_SUBJECT = `(?:the )?${PRODUCT_NOUN}`;
const SCENE_SUBJECT = `(?:the )?(?:${SUBJECT_SCENE_NOUN_SOURCE})`;
const SUBJECT = `(?:${PERSON_SUBJECT}|${PRODUCT_SUBJECT}|${SCENE_SUBJECT})`;
const BARE_SUBJECT_NOUN = `(?:${SUBJECT_PERSON_NOUN_SOURCE}|${PRODUCT_NOUN}|${SUBJECT_SCENE_NOUN_SOURCE})`;
const FACE_PHRASE = '(?:(?:just|only) )?(?:the )?faces?(?: only)?';
const BACKGROUND = '(?:the )?background';
const TONE_TARGET = `(?:(?:the |this |that |my |our )?(?:(?:whole|entire) )?${BARE_SUBJECT_NOUN}|them)`;

const FACE_BRIGHTEN_RE = new RegExp(`^(?:(?:just |only )?(?:brighten|lighten) ${FACE_PHRASE}|make ${FACE_PHRASE} (?:a little |a bit |slightly )?(?:brighter|lighter)|(?:a little |a bit |slightly )?(?:brighter|lighter) (?:on )?${FACE_PHRASE})$`, 'u');
const FACE_DARKEN_RE = new RegExp(`^(?:(?:just |only )?(?:darken|dim) ${FACE_PHRASE}|make ${FACE_PHRASE} (?:a little |a bit |slightly )?(?:darker|dimmer)|(?:a little |a bit |slightly )?(?:darker|dimmer) (?:on )?${FACE_PHRASE})$`, 'u');
const FACE_WARM_RE = new RegExp(`^(?:(?:just |only )?(?:warm up|warm) ${FACE_PHRASE}|make ${FACE_PHRASE} (?:a little |a bit |slightly )?warmer|(?:a little |a bit |slightly )?warmer (?:on )?${FACE_PHRASE})$`, 'u');
const FACE_COOL_RE = new RegExp(`^(?:(?:just |only )?(?:cool down|cool) ${FACE_PHRASE}|make ${FACE_PHRASE} (?:a little |a bit |slightly )?cooler|(?:a little |a bit |slightly )?cooler (?:on )?${FACE_PHRASE})$`, 'u');
const FACE_CONTRAST_RE = new RegExp(`^(?:(?:more|increase|add) contrast (?:on|to|in) ${FACE_PHRASE}|make ${FACE_PHRASE} more contrasty)$`, 'u');
const FACE_SHADOWS_RE = new RegExp(`^(?:(?:lift|open(?: up)?|brighten) (?:the )?shadows (?:on|in) ${FACE_PHRASE})$`, 'u');
const FACE_SOFTEN_RE = new RegExp(`^(?:(?:just |only )?(?:soften|smooth) ${FACE_PHRASE})$`, 'u');
const FACE_SHARPEN_RE = new RegExp(`^(?:(?:just |only )?sharpen ${FACE_PHRASE})$`, 'u');
const BG_BRIGHTEN_RE = new RegExp(`^(?:(?:brighten|lighten) ${BACKGROUND}|make ${BACKGROUND} (?:brighter|lighter)|(?:brighter|lighter) background)$`, 'u');
const BG_WHITEN_RE = new RegExp(`^(?:(?:whiten|clean up) ${BACKGROUND}|make ${BACKGROUND} (?:whiter|cleaner)|(?:whiter|cleaner) background)$`, 'u');
const SUBJECT_TONE_RE = new RegExp(`^(?:(?<verb>brighten|lighten|darken|dim) ${TONE_TARGET}|make ${TONE_TARGET} (?:(?<before>a little|a bit|slightly) )?(?<comparative>brighter|lighter|darker|dimmer)|(?<bare>brighter|lighter|darker|dimmer) (?:the )?${BARE_SUBJECT_NOUN})(?: (?<after>a little|a bit|slightly))?$`, 'u');
const SUBJECT_WARM_RE = new RegExp(`^(?:(?:warm up|warm) ${SUBJECT}|make ${SUBJECT} warmer)$`, 'u');
const SUBJECT_CONTRAST_RE = new RegExp(`^(?:(?:more|increase|add) contrast (?:on|to|in) ${SUBJECT}|make ${SUBJECT} more contrasty)$`, 'u');
const BG_BW_RE = new RegExp(`^(?:make ${BACKGROUND} black and white|desaturate ${BACKGROUND}|colou?r pop|keep only ${SUBJECT} in colou?r)$`, 'u');
const PRODUCT_POP_RE = new RegExp(`^make ${PRODUCT_SUBJECT} (?:pop(?: more)?|stand out)$`, 'u');
const SUBJECT_POP_RE = new RegExp(`^make ${SUBJECT} (?:pop(?: more)?|stand out)$`, 'u');

/** Target words describe a proposal only; they never supply a mask or admit an operation. */
export function readSubjectBackgroundRequest(
  wording: string,
  origin: CreativeAssignmentAttemptV1['origin'],
  size?: Readonly<{ width: number; height: number }>,
  options?: Readonly<{ studioLightBackground?: boolean; nearWhiteBackground?: boolean }>,
): readonly SubjectBackgroundRequest[] | null {
  if (origin !== 'local' || typeof wording !== 'string' || wording.length > 2000) return null;
  // “The background behind it” is the background: the subject it sits behind is the subject or the marked area.
  const text = stripConversationalEdgesV1(repairAskSpellingV1(wording).text)
    .replace(/\b(background|backdrop) (?:behind|around) (?:it|this|that|them)\b/u, '$1');
  if (isUndressingWish(text)) return null;
  const recolor = readSubjectRecolor(text);
  if (recolor) return Object.freeze([{ target: recolor.person?.wish === 'hair' ? 'hair' : 'subject', operations: [], recolor }]);
  const hairWish = parsePersonHairWish(text, hasRecolorColorName);
  if (hairWish) {
    if (hairWish.kind === 'exposure') return Object.freeze([{ target: 'hair', operations: Object.freeze([Object.freeze({ kind: 'exposure' as const, exposureMilliEv: hairWish.exposureMilliEv })]) }]);
    if (hairWish.kind === 'temperature') return Object.freeze([{ target: 'hair', operations: Object.freeze([Object.freeze({ kind: 'temperature' as const, temperaturePermille: hairWish.temperaturePermille, tintPermille: 0 })]) }]);
    if (hairWish.kind === 'vibrance') return Object.freeze([{ target: 'hair', operations: Object.freeze([Object.freeze({ kind: 'vibrance' as const, vibrancePermille: hairWish.vibrancePermille, saturationPermille: hairWish.saturationPermille })]) }]);
  }
  const at = (target: SubjectBackgroundTarget, operations: readonly CreativeAssignmentOperationValueV1[], protectMarkedLettering = false): SubjectBackgroundRequest =>
    Object.freeze({ target, operations: Object.freeze(operations.map(operation => Object.freeze(operation))),
      ...(protectMarkedLettering ? { protectMarkedLettering: true as const } : {}) });
  if (/\bfaces?\b/u.test(text)) {
    const faceStepScale = /\b(?:slightly|a little|a bit)\b/u.test(text) ? 0.6 : /\b(?:a lot|much|strong)\b/u.test(text) ? 1.5 : 1;
    const trimmedFace = text.replace(/ (?:slightly|a little|a bit|a lot|much|strong)$/u, '');
    if (FACE_BRIGHTEN_RE.test(trimmedFace)) {
      return Object.freeze([at('face', [{ kind: 'exposure', exposureMilliEv: Math.round(350 * faceStepScale) }])]);
    }
    if (FACE_DARKEN_RE.test(trimmedFace)) {
      return Object.freeze([at('face', [{ kind: 'exposure', exposureMilliEv: -Math.round(300 * faceStepScale) }])]);
    }
    if (FACE_WARM_RE.test(trimmedFace)) {
      return Object.freeze([at('face', [{ kind: 'temperature', temperaturePermille: Math.round(280 * faceStepScale), tintPermille: 0 }])]);
    }
    if (FACE_COOL_RE.test(trimmedFace)) {
      return Object.freeze([at('face', [{ kind: 'temperature', temperaturePermille: -Math.round(280 * faceStepScale), tintPermille: 0 }])]);
    }
    if (FACE_CONTRAST_RE.test(trimmedFace)) {
      return Object.freeze([at('face', [
        { kind: 'brightness-contrast', brightnessPermille: 0, contrastPermille: Math.round(160 * faceStepScale) },
        { kind: 'shadows-highlights', shadowsPermille: Math.round(120 * faceStepScale), highlightsPermille: 0 },
      ])]);
    }
    if (FACE_SHADOWS_RE.test(trimmedFace)) {
      return Object.freeze([at('face', [{ kind: 'shadows-highlights', shadowsPermille: Math.round(280 * faceStepScale), highlightsPermille: 0 }])]);
    }
    if (FACE_SOFTEN_RE.test(trimmedFace)) {
      return Object.freeze([at('face', [{ kind: 'clarity', amountPermille: -Math.round(220 * faceStepScale), radiusPixels: 24 }])]);
    }
    if (FACE_SHARPEN_RE.test(trimmedFace)) {
      return Object.freeze([at('face', [{ kind: 'sharpen', stdDevMilliPixels: 750, scalePermille: Math.round(450 * faceStepScale), thresholdPermille: 10 }])]);
    }
  }
  if (/^(?:(?:blur|soften) (?:the )?background(?: a lot| strong)?|(?:blur|soften) (?:the )?background (?:slightly|a little|a bit))$/u.test(text)) {
    const hasSize = Boolean(size && Number.isFinite(size.width) && Number.isFinite(size.height));
    const base = hasSize ? Math.max(3000, Math.min(16000, Math.round(Math.min(size!.width, size!.height) / Math.max(size!.width, size!.height) * 1500 * 8))) : 8000;
    const gentle = / (?:slightly|a little|a bit)$/u.test(text);
    const amount = Math.min(
      24000,
      gentle
        ? (hasSize ? Math.max(5800, Math.round(base * 0.6)) : Math.round(base * 0.375))
        : Math.round(base * (/(?: a lot| strong)$/u.test(text) ? 2 : 1)),
    );
    return Object.freeze([at('background', [{ kind: 'gaussian-blur', stdDevMilliPixels: amount }])]);
  }
  const darkening = readBackgroundDarkening(text);
  if (darkening !== null) {
    return Object.freeze([at('background', [{ kind: 'exposure', exposureMilliEv: darkening.exposureMilliEv }], darkening.protectMarkedLettering)]);
  }
  if (BG_BRIGHTEN_RE.test(text)) {
    return Object.freeze([at('background', [{ kind: 'exposure', exposureMilliEv: 350 }])]);
  }
  // The existing subject matte keeps the foreground out of a background fill. Additional protected areas still need their own scope.
  const replacement = readBackgroundReplacementRequestV1(text.replace(PROTECT_FOREGROUND, ''));
  if (replacement) {
    if (replacement.isWhiteStudio && options?.nearWhiteBackground === true && !/\bpure white\b|^turn /u.test(text)) {
      return Object.freeze([at('background', [
        { kind: 'exposure', exposureMilliEv: 350 },
        { kind: 'vibrance', vibrancePermille: 0, saturationPermille: -600 },
      ])]);
    }
    return Object.freeze([at('background', [{
      kind: 'color-fill',
      redByte: replacement.rgb[0],
      greenByte: replacement.rgb[1],
      blueByte: replacement.rgb[2],
      opacityPermille: 1000,
      transparentPermille: replacement.kind === 'transparent' ? 1000 : 0,
    }])]);
  }
  const framing = readProductFramingRequestV1(text);
  if (framing) {
    return Object.freeze([at('subject', [framing])]);
  }
  const floorShadow = readFloorShadowRequestV1(text);
  if (floorShadow) {
    return Object.freeze([at('subject', [floorShadow])]);
  }
  if (BG_WHITEN_RE.test(text)) {
    return Object.freeze([at('background', [
      { kind: 'exposure', exposureMilliEv: 280 },
      { kind: 'vibrance', vibrancePermille: 0, saturationPermille: -400 },
    ])]);
  }
  // Darker is the same subject-only exposure as brighter; the whole-photo fallback would grey a white backdrop.
  const subjectTone = SUBJECT_TONE_RE.exec(text)?.groups;
  if (subjectTone) {
    const darker = /^(?:darken|dim|darker|dimmer)$/u.test(subjectTone.verb ?? subjectTone.comparative ?? subjectTone.bare ?? '');
    const exposureMilliEv = (darker ? -1 : 1) * (subjectTone.before || subjectTone.after ? 120 : 350);
    return Object.freeze([at('subject', [{ kind: 'exposure', exposureMilliEv }])]);
  }
  if (/^(?:(?:warm up|warm) (?:the )?skin(?: tones)?|make (?:the )?skin(?: tones)? warmer|warmer skin(?: tones)?)$/u.test(text)) {
    return Object.freeze([at('subject', [{ kind: 'temperature', temperaturePermille: 280, tintPermille: 0 }])]);
  }
  if (SUBJECT_WARM_RE.test(text)) {
    return Object.freeze([at('subject', [{ kind: 'temperature', temperaturePermille: 480, tintPermille: 0 }])]);
  }
  if (SUBJECT_CONTRAST_RE.test(text)) {
    return Object.freeze([at('subject', [
      { kind: 'brightness-contrast', brightnessPermille: 0, contrastPermille: 180 },
      { kind: 'shadows-highlights', shadowsPermille: 120, highlightsPermille: 0 },
    ])]);
  }
  if (BG_BW_RE.test(text)) {
    return Object.freeze([at('background', [{ kind: 'vibrance', vibrancePermille: 0, saturationPermille: -1000 }])]);
  }
  if (PRODUCT_POP_RE.test(text)
    || (options?.studioLightBackground === true && SUBJECT_POP_RE.test(text))) {
    return Object.freeze([at('subject', [
      { kind: 'brightness-contrast', brightnessPermille: 0, contrastPermille: 160 },
      { kind: 'vibrance', vibrancePermille: 200, saturationPermille: 0 },
      { kind: 'shadows-highlights', shadowsPermille: 240, highlightsPermille: 0 },
    ])]);
  }
  if (SUBJECT_POP_RE.test(text)) {
    return Object.freeze([
      at('subject', [{ kind: 'exposure', exposureMilliEv: 150 }, { kind: 'brightness-contrast', brightnessPermille: 0, contrastPermille: 100 },
        { kind: 'vibrance', vibrancePermille: 180, saturationPermille: 0 }]),
      at('background', [{ kind: 'exposure', exposureMilliEv: -180 }]),
    ]);
  }
  return null;
}

export function isBackgroundBlurOnlyRequestV1(wording: string, origin: CreativeAssignmentAttemptV1['origin']): boolean {
  const requests = readSubjectBackgroundRequest(wording, origin);
  return !!requests && requests.length > 0 && requests.every(item =>
    item.target === 'background' && item.operations.every(operation => operation.kind === 'gaussian-blur'));
}

/** Build a graph only from regions privately admitted for this source by the native host. */
export function interpretSubjectBackgroundRequestV1(
  request: import('@/lib/automation/agent/creativePartner/assignmentPorts').CreativeAssignmentStageRequestV1 & Readonly<{
    text: string;
    stepOffset?: number;
    studioLightBackground?: boolean;
    nearWhiteBackground?: boolean;
    supersededBackgroundRegionIds?: ReadonlySet<string>;
    recolorRevision?: SubjectRecolorRequest;
  }>,
  bindings: readonly Readonly<{ target: SubjectBackgroundTarget; region: import('@/lib/automation/agent/creativePartner/assignmentTypes').CreativeAssignmentRegionV1; recolorOperation?: SubjectRecolorOperation }>[],
): import('@/lib/automation/agent/creativePartner/intentCompiler').CreativeAssignmentSubmittedInterpretationV1 | import('@/lib/automation/agent/creativePartner/assignmentTypes').CreativeAssignmentRefusedV1 {
  const descriptions: readonly SubjectBackgroundRequest[] | null = request.recolorRevision && request.attempt.origin === 'local'
    ? [{ target: request.recolorRevision.person?.wish === 'hair' ? 'hair' : 'subject', operations: [], recolor: request.recolorRevision }]
    : readSubjectBackgroundRequest(request.text, request.attempt.origin, request.attempt.source, {
      studioLightBackground: request.studioLightBackground,
      nearWhiteBackground: request.nearWhiteBackground,
    });
  if (!descriptions || descriptions.length !== bindings.length) return { code: 'refused', reason: 'invalid-input' };
  const regions = [...request.graph.regions];
  const localMatchRegionIds = new Set(regions.filter(r => r.provenance === 'local-match').map(r => r.regionId));
  let operations = [...request.graph.operations];
  const wording = stripConversationalEdgesV1(request.text);
  const clausesForOtherSteps = request.brief.clauses.filter(clause => clause.support !== 'needs-target'
    || clause.scope.kind !== 'whole-photo' || stripConversationalEdgesV1(clause.wording) !== wording);
  let clauses = [...clausesForOtherSteps];
  const submittedClauseIds: string[] = [];
  const submittedSlotKeys = new Set<string>();
  let index = 0;
  for (const description of descriptions) {
    const binding = bindings.find(entry => entry.target === description.target);
    if (!binding || !subjectBackgroundCapabilityAdmitsV1(request.subjectBackgroundCapability, request.attempt.origin, binding.region)) return { code: 'refused', reason: 'stale-region' };
    if (description.recolor && !binding.recolorOperation) return { code: 'refused', reason: 'unsupported' };
    if (!regions.some(region => region.regionId === binding.region.regionId)) regions.push(binding.region);
    const regionId = binding.region.regionId;
    const isBackgroundRegion = (candidateId: string): boolean =>
      candidateId === regionId
      || (request.supersededBackgroundRegionIds?.has(candidateId) ?? false);
    const replacingBackground = description.target === 'background' && description.operations.some(op => op.kind === 'color-fill');
    if (request.stepOffset === undefined && replacingBackground) {
      operations = operations.filter(op => !(
        op.scope.kind === 'region'
        && (isBackgroundRegion(op.scope.regionId) || (localMatchRegionIds.has(op.scope.regionId) && op.kind === 'gaussian-blur'))
        && op.kind !== 'color-fill'
      ));
      clauses = clauses.filter(c => !(
        c.scope.kind === 'region'
        && (isBackgroundRegion(c.scope.regionId) || (localMatchRegionIds.has(c.scope.regionId) && c.operation?.kind === 'gaussian-blur'))
        && c.operation?.kind !== 'color-fill'
      ));
    } else if (request.stepOffset === undefined && description.target === 'background') {
      operations = operations.filter(op => !(
        op.scope.kind === 'region'
        && (isBackgroundRegion(op.scope.regionId) || localMatchRegionIds.has(op.scope.regionId))
        && op.kind === 'color-fill'
      ));
      clauses = clauses.filter(c => !(
        c.scope.kind === 'region'
        && (isBackgroundRegion(c.scope.regionId) || localMatchRegionIds.has(c.scope.regionId))
        && c.operation?.kind === 'color-fill'
      ));
    }
    const values = description.recolor && binding.recolorOperation ? [binding.recolorOperation] : description.operations;
    for (const value of values) {
      if (description.recolor) {
        const oldKind = value.kind === 'recolor' ? 'color-range' : 'recolor';
        const sameRegion = (scope: typeof clauses[number]['scope']) => scope.kind === 'region' && scope.regionId === regionId;
        const previousRecolor = (clause: typeof clauses[number]) => clause.operation?.kind === oldKind
          && sameRegion(clause.scope) && (readSubjectRecolor(clause.wording) !== null || readSubjectRecolorFollowUp(clause.wording) !== null);
        // The measured treatment can change with the destination. A second colour on the same
        // admitted finish replaces its old treatment so their shaders cannot stack.
        if (clauses.some(previousRecolor)) {
          operations = operations.filter(op => op.kind !== oldKind || !sameRegion(op.scope));
          clauses = clauses.filter(clause => !previousRecolor(clause));
        }
      }
      submittedSlotKeys.add(`region:${regionId}:${value.kind}`);
      const previous = clauses.findIndex(clause =>
        clause.operation?.kind === value.kind
        && clause.scope.kind === 'region'
        && (clause.scope.regionId === regionId || (description.target === 'background' && isBackgroundRegion(clause.scope.regionId))),
      );
      const clauseId = previous < 0 ? `intent-${request.attempt.intentRevision}-${index + (request.stepOffset ?? 0)}` : clauses[previous]!.clauseId;
      const slot = operations.findIndex(operation =>
        operation.kind === value.kind
        && operation.scope.kind === 'region'
        && (operation.scope.regionId === regionId || (description.target === 'background' && isBackgroundRegion(operation.scope.regionId))),
      );
      const operation = { ...value, scope: { kind: 'region' as const, regionId }, instanceId: slot < 0 ? `owned-${request.attempt.intentRevision}-${index + (request.stepOffset ?? 0)}` : operations[slot]!.instanceId };
      if (slot < 0) operations.push(operation); else operations[slot] = operation;
      const clause = { clauseId, wording: request.text, required: true, acceptanceMethod: 'mechanical' as const, operation: { ...value }, scope: { kind: 'region' as const, regionId }, support: 'executable' as const, assessment: 'unattempted' as const, dependsOn: [], conflictsWith: [] };
      if (previous < 0) clauses.push(clause); else clauses[previous] = clause;
      submittedClauseIds.push(clauseId);
      index++;
    }
  }
  pruneNeutralCarriedOperationsV1(operations, submittedSlotKeys, CREATIVE_ASSIGNMENT_AMOUNT_FIELDS_V1);
  if (request.attempt.origin === 'local') {
    foldCompatibleCarriedOperationsV1(operations, submittedSlotKeys, clauses, new Set(submittedClauseIds));
  }
  const referencedIds = new Set<string>([
    ...operations.flatMap(op => op.scope.kind === 'region' ? [op.scope.regionId] : []),
    ...(request.graph.protection ? [request.graph.protection.regionId] : []),
  ]);
  // A replaced or dropped on-device match is released rather than carried as an unused binding.
  const activeRegions = regions.filter(r => r.provenance !== 'local-match' || referencedIds.has(r.regionId));
  const order = CREATIVE_ASSIGNMENT_OPERATION_ORDER_V1;
  const scopeOrder = (scope: typeof operations[number]['scope']): number => {
    if (scope.kind === 'whole-photo') return -1;
    return activeRegions.findIndex(region => region.regionId === scope.regionId);
  };
  const ordered = request.stepOffset !== undefined || request.graph.operationOrder === 'request';
  if (!ordered) {
    operations.sort((a, b) => scopeOrder(a.scope) - scopeOrder(b.scope) || order.indexOf(a.kind) - order.indexOf(b.kind));
  }
  const boundedSubmitted = submittedClauseIds.slice(0, 8);
  const consolidatedClauses = consolidateCreativeAssignmentClausesV1({
    clauses,
    operations,
    submittedIds: new Set(boundedSubmitted),
  });
  const graph = parseCreativeAssignmentGraphV1({ ...request.graph, regions: activeRegions, operations, ...(ordered ? { operationOrder: 'request' } : {}) });
  const brief = parseCreativeAssignmentBriefV1({ ...request.brief, clauses: consolidatedClauses });
  if (graph && brief) return { code: 'interpreted', graph, brief, submittedClauseIds: boundedSubmitted };
  const reason = creativeAssignmentParseRefusalV1({ operations, regions: activeRegions, clauses: consolidatedClauses });
  return { code: 'refused', reason: recordCreativeAssignmentRefusalV1('subject-background-plan', reason) };
}
