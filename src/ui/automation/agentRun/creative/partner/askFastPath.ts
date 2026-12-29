import { readCreativeAssignmentCompoundStepsV1 } from '@/lib/automation/agent/creativePartner/compoundSteps';
import { readWholeFrameLook } from '@/lib/automation/agent/creativePartner/lightBackgroundProduct';
import { isStraightenRequestV1 } from '@/lib/automation/agent/creativePartner/geometryAndNoise';
import { autoCorrectionKind, namedCorrectionKind, statisticsForAskV1 } from '@/lib/automation/agent/creativePartner/autoCorrectionRequest';
import { readColourCastRequest, readMeasuredWish } from '@/lib/automation/agent/creativePartner/namedProblems';
import { isVagueBackdropAskV1, vagueBackdropWordsV1 } from '@/lib/automation/agent/creativePartner/vagueAskReading';
import { readWhyQuestionV1 } from '@/lib/automation/agent/creativePartner/whyQuestion';
import { readMarkRemovalRequest } from '@/lib/automation/agent/creativePartner/markRemovalRequest';
import type { PhotoStatistics } from '@/lib/automation/agent/creativePartner/photoStatistics';
import {
  interpretCreativeAssignmentLocallyV1,
  isCreativeAssignmentInspectionQuestionV1,
  type CreativeAssignmentConversationV1,
  type CreativeAssignmentEarlierKeepV1,
} from '@/lib/automation/agent/creativePartner/intentCompiler';
import { readBackgroundFrameCompoundV1 } from '@/lib/automation/agent/creativePartner/regions/backgroundReplacement';
import { readSubjectBackgroundRequest } from '@/lib/automation/agent/creativePartner/regions/subjectBackgroundRequest';
import { isUndressingWish } from '@/lib/automation/agent/creativePartner/regions/personRecolorWords';
import { readNamedObjectRequestV1 } from '@/lib/automation/agent/creativePartner/regions/namedObject';
import { thingToFindV1 } from '@/lib/automation/agent/creativePartner/tapWish';
import { knowsFinderByName } from '@/lib/segmentation/finderByName';
import { readSubjectCorrectionV1 } from '@/lib/automation/agent/creativePartner/regions/subjectCorrection';
import {
  describeAlreadySatisfiedReplyV1,
  describeCreativeAssignmentFallbackHintV1,
  describeCreativeAssignmentHintV1,
  describeCreativeAssignmentInspectionV1,
} from '@/lib/automation/agent/creativePartner/replyLine';
import type {
  CreativeAssignmentBriefV1,
  CreativeAssignmentGraphV1,
  CreativeAssignmentRefusalV1,
  CreativeAssignmentSourceV1,
} from '@/lib/automation/agent/creativePartner/assignmentTypes';
import type { CreativeAssignmentReplyV1 } from '@/lib/automation/agent/creativePartner/assignmentView';
import type { Document } from '@/model/Document';

const UNREAD_FAST_PATH_DIGEST = '0'.repeat(64);

export type InitialLocalSubmissionFastPathV1 =
  | {
      readonly kind: 'instant-global-preview';
      readonly graph: CreativeAssignmentGraphV1;
    }
  | {
      readonly kind: 'instant-unserved';
      readonly brief: CreativeAssignmentBriefV1;
      readonly refusal: CreativeAssignmentRefusalV1 | null;
      readonly reply: CreativeAssignmentReplyV1 | null;
    }
  | {
      readonly kind: 'subject-background';
    }
  | {
      readonly kind: 'admit-first';
    };

function singleOpaqueRasterCandidate(document: Document | null): document is Document {
  if (!document) return false;
  if (!Number.isSafeInteger(document.width) || !Number.isSafeInteger(document.height)) return false;
  if (document.width < 1 || document.height < 1) return false;
  if (document.selection !== null || document.layers.length !== 1) return false;
  const base = document.layers[0];
  if (!base || base.type !== 'raster' || base.locked || !base.visible) return false;
  if (base.opacity !== 1 || base.blendMode !== 'normal' || base.hasMask) return false;
  return true;
}

/**
 * Classifies a first local Ask submission before native photo preparation finishes:
 * - whole-photo adjustments render immediately at screen resolution while native admission runs;
 * - requests the on-device planner cannot serve reply immediately without waiting on pixel readback;
 * - subject/background requests start cutout preparation in parallel with source admission.
 */
export function inspectInitialLocalSubmissionV1(input: Readonly<{
  text: string;
  document: Document | null;
  photoStatistics: PhotoStatistics | null;
  assignmentId?: string;
  /** What an earlier visit kept on this photo, so the instant reading matches the one the session makes. */
  earlierKeep?: CreativeAssignmentEarlierKeepV1 | null;
  /**
   * True while an area is marked with Ask's Brush or Point. The session holds that area, so it alone reads the
   * request: an instant whole-photo reading here would ask “which part?” about a part already marked, exactly as
   * an editor selection is left to the session by `singleOpaqueRasterCandidate`.
   */
  markedArea?: boolean;
}>): InitialLocalSubmissionFastPathV1 {
  const words = input.text.trim();
  if (!words || input.markedArea === true || readMarkRemovalRequest(words) || !singleOpaqueRasterCandidate(input.document)) {
    return { kind: 'admit-first' };
  }
  // Only the session has the numbers that say why the photo is gray or dark.
  if (isUndressingWish(words) || readWhyQuestionV1(words)) return { kind: 'admit-first' };
  // A thing this computer can look for is looked for before anything on the photo changes.
  if (knowsFinderByName() && thingToFindV1(words) !== '') return { kind: 'admit-first' };
  const { document, photoStatistics } = input;
  if (readSubjectCorrectionV1(words)?.replacement || readBackgroundFrameCompoundV1(words)) return { kind: 'admit-first' };
  const compound = readCreativeAssignmentCompoundStepsV1(words, document);
  if (compound.unboundProtection || compound.exclusion) return { kind: 'admit-first' };
  // What is wrong with the light or color is measured on the photo, and only the session sees which side lies in shade.
  // Read without that, these words could only end in a question or a fixed step.
  if ([words, ...compound.steps].some(said => readMeasuredWish(said) === 'even'
    || photoStatistics === null && (readMeasuredWish(said) !== null || readColourCastRequest(said) !== null))) return { kind: 'admit-first' };
  // “Tidy the background”, or “whiten it” on a light backdrop, is a background edit. Until the photo is measured only the session can tell.
  if (photoStatistics ? vagueBackdropWordsV1(words, photoStatistics) !== null : isVagueBackdropAskV1(words)) {
    return { kind: photoStatistics ? 'subject-background' : 'admit-first' };
  }
  if (compound.steps.length > 1 && compound.steps.some(step => readSubjectBackgroundRequest(step, 'local', document) !== null)) {
    return { kind: 'admit-first' };
  }
  if (readSubjectBackgroundRequest(words, 'local', { width: document.width, height: document.height }) !== null || readNamedObjectRequestV1(words) !== null) {
    return { kind: 'subject-background' };
  }

  const assignmentId = input.assignmentId && /^[A-Za-z0-9][A-Za-z0-9:._-]{0,127}$/.test(input.assignmentId)
    ? input.assignmentId
    : 'ask-initial-fast-path';
  const source: CreativeAssignmentSourceV1 = {
    documentId: document.id,
    revision: document.revision,
    replacementEpoch: 0,
    historyEpoch: 0,
    resourceGeneration: 1,
    rendererGeneration: 1,
    width: document.width,
    height: document.height,
    sourceDigest: UNREAD_FAST_PATH_DIGEST,
    sourceDigestAlgorithm: 'sha256-native-source-v1',
    sourceTier: 'S0',
  };
  const emptyGraph: CreativeAssignmentGraphV1 = {
    version: 'creative-assignment-graph-v1',
    sourceDigest: UNREAD_FAST_PATH_DIGEST,
    operations: [],
    regions: [],
    protection: null,
  };
  const baseBrief: CreativeAssignmentBriefV1 = {
    version: 'creative-assignment-v1',
    assignmentId,
    originalText: words,
    intentRevision: 1,
    involvement: 'collaborate',
    context: null,
    clauses: [],
  };

  if (isCreativeAssignmentInspectionQuestionV1(words)) {
    return {
      kind: 'instant-unserved',
      brief: baseBrief,
      refusal: null,
      reply: describeCreativeAssignmentInspectionV1(null, emptyGraph),
    };
  }

  const wholeFrame = readWholeFrameLook(words);
  if (wholeFrame.includingBackground && !wholeFrame.text) {
    return { kind: 'admit-first' };
  }

  const emptyConversation: CreativeAssignmentConversationV1 = {
    lastChange: null,
    lastStep: null,
    firstStep: null,
    baselineGraph: emptyGraph,
    triedDirections: [],
    earlierKeep: input.earlierKeep ?? null,
  };

  let interpreted: ReturnType<typeof interpretCreativeAssignmentLocallyV1>;
  try {
    interpreted = interpretCreativeAssignmentLocallyV1({
      attempt: {
        sessionId: assignmentId,
        assignmentId,
        intentRevision: 1,
        workEpoch: 1,
        attemptId: `${assignmentId}:1`,
        source,
        parentBranchId: null,
        origin: 'local',
      },
      brief: baseBrief,
      graph: emptyGraph,
      currentDraft: null,
      scope: { kind: 'whole-photo' },
      text: wholeFrame.text,
      conversation: emptyConversation,
      photoStatistics: statisticsForAskV1(words, photoStatistics),
    });
  } catch {
    return { kind: 'admit-first' };
  }

  if (!interpreted || interpreted.code !== 'interpreted' || interpreted.brief.clauses.length === 0) {
    return { kind: 'admit-first' };
  }

  const clauses = interpreted.brief.clauses;
  // The lighting point belongs to the native source so the next click can draft directly.
  if (clauses.some(clause => clause.support === 'needs-target' && autoCorrectionKind(clause.wording) === 'colour')) {
    return { kind: 'admit-first' };
  }
  // Only the session measures the photo's tilt. Without it "straighten it" reads as a photo with no line to level by,
  // which is an answer about a photo nobody has looked at.
  if (clauses.some(clause => clause.support !== 'executable' && isStraightenRequestV1(clause.wording))) {
    return { kind: 'admit-first' };
  }
  if (
    photoStatistics === null
    && (autoCorrectionKind(wholeFrame.text) !== null || clauses.some(clause => namedCorrectionKind(clause.wording) !== null))
  ) {
    return { kind: 'admit-first' };
  }

  if (
    interpreted.graph.operations.length > 0
    && interpreted.graph.regions.length === 0
    && clauses.every(clause => clause.support === 'executable')
  ) {
    return { kind: 'instant-global-preview', graph: interpreted.graph };
  }

  if (interpreted.graph.operations.length === 0 && clauses.every(clause => clause.support !== 'executable')) {
    if (clauses.every(clause => clause.support === 'already-satisfied' && describeAlreadySatisfiedReplyV1(clause.wording) !== null)) {
      // “Fix this” found nothing to change. Only the session can say what it saw instead, a lean included, and offer it.
      const vague = autoCorrectionKind(words);
      if (vague !== null && vague !== 'colour') return { kind: 'admit-first' };
      const reply = describeAlreadySatisfiedReplyV1(words) ?? describeAlreadySatisfiedReplyV1(clauses[0]!.wording);
      return { kind: 'instant-unserved', brief: interpreted.brief, refusal: null, reply };
    }
    const unmet = clauses.find(clause => clause.support === 'needs-clarification' || clause.support === 'needs-target');
    const refusal: CreativeAssignmentRefusalV1 = unmet
      ? (unmet.support as 'needs-clarification' | 'needs-target')
      : 'unsupported';
    const reply = describeCreativeAssignmentHintV1({
      conversation: emptyConversation,
      requestText: words,
      unserved: clauses.map(clause => ({
        wording: clause.wording,
        support: clause.support,
        operation: clause.operation,
      })),
    }) ?? describeCreativeAssignmentFallbackHintV1(clauses);
    return {
      kind: 'instant-unserved',
      brief: interpreted.brief,
      refusal,
      reply,
    };
  }

  return { kind: 'admit-first' };
}
