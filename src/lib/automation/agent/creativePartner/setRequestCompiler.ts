import { stripConversationalEdgesV1 } from '@/lib/command/requestNormalizer';
import { toneAdjustmentToShaderControls, type ImageToneAdjustment } from '@/lib/marketplace/toneMatch';
import { resolveBackgroundColourName } from '@/lib/selection/subjectBackgroundColours';
import type { CreativeAssignmentOperationValueV1 } from './assignmentTypes';
import { parseCreativeAssignmentOperationValueV1 } from './assignmentValidation';
import { CREATIVE_ASSIGNMENT_OPERATION_ORDER_V1, interpretCreativeAssignmentLocallyV1 } from './intentCompiler';
import { photoComplaintCorrectionWords } from './namedProblems';
import {
  safeNegativeExposureMilliEv,
  safePositiveExposureMilliEv,
  safeTemperaturePermille,
  safeTintPermille,
  type PhotoStatistics,
} from './photoStatistics';
import { fitReferenceLookToTarget, type ReferenceLookProfile } from './referenceLookDerivation';
import { readBackgroundReplacementRequestV1 } from './regions/backgroundReplacement';
import { repairAskSpellingV1 } from './spellingRepair';

export type AskSetRequestedScope = 'auto' | 'tabs' | 'project' | 'selection';
export type AskSetSubjectFilter = 'all' | 'product' | 'portrait';
export type AskSetToneMatchMode = 'none' | 'brightness' | 'full';

export interface AskSetBackgroundFillIntent {
  readonly rgb: readonly [number, number, number];
  readonly hex: string;
  readonly label: string;
  readonly transparent: boolean;
  readonly frameSubject: boolean;
  readonly margin: number;
  readonly shadow: 'keep' | 'rebuild' | 'none';
}

export interface AskSetReferenceIntent {
  readonly target: 'current' | 'first' | { readonly ordinal: number };
  readonly extraWords: string | null;
}

export interface AskSetCompiledIntent {
  readonly originalText: string;
  readonly summaryLabel: string;
  readonly scope: AskSetRequestedScope;
  readonly subjectFilter: AskSetSubjectFilter;
  readonly backgroundFill: AskSetBackgroundFillIntent | null;
  readonly toneMatch: AskSetToneMatchMode;
  readonly referenceLook: AskSetReferenceIntent | null;
  readonly directAdjustmentWords: string | null;
  readonly engineStepWords: string | null;
}

export interface ReadAskSetRequestOptions {
  readonly hasOpenDocument?: boolean;
  readonly availableSetCount?: number;
}

const ORDINAL_WORDS: Readonly<Record<string, number>> = {
  first: 1,
  second: 2,
  third: 3,
  fourth: 4,
  fifth: 5,
  sixth: 6,
  seventh: 7,
  eighth: 8,
  ninth: 9,
  tenth: 10,
  eleventh: 11,
  twelfth: 12,
  thirteenth: 13,
  fourteenth: 14,
  fifteenth: 15,
};

function rgbToHex(rgb: readonly [number, number, number]): string {
  return `#${rgb.map(ch => Math.max(0, Math.min(255, Math.round(ch))).toString(16).padStart(2, '0')).join('')}`;
}

function parseReferenceOrdinal(phrase: string): number | null {
  const clean = phrase.trim().toLowerCase();
  if (ORDINAL_WORDS[clean] !== undefined) return ORDINAL_WORDS[clean]!;
  const nth = /^(\d{1,2})(?:st|nd|rd|th)?$/u.exec(clean);
  if (nth) {
    const n = Number(nth[1]);
    return n >= 1 && n <= 99 ? n : null;
  }
  const hash = /^#?(\d{1,2})$/u.exec(clean);
  if (hash) {
    const n = Number(hash[1]);
    return n >= 1 && n <= 99 ? n : null;
  }
  return null;
}

function hasExplicitSetTarget(text: string): boolean {
  return /\b(?:all of (?:these|them)|all (?:the )?(?:open )?(?:photos|images|pictures|shots|products|portraits|items)|every (?:photo|image|picture|shot|product|portrait|item|one)|each (?:photo|image|product|portrait|item|one)|these (?:photos|images|products|portraits|items)|(?:the )?whole (?:project|set|batch)|this (?:project|set)|selected (?:photos|images)|open photos|make (?:them|these)(?: all)?|put (?:them|these)(?: all)?|match (?:these|them|all)|bring (?:these|them|all)|across (?:the )?(?:set|project|photos))\b/iu.test(
    text,
  );
}

function detectScope(text: string): AskSetRequestedScope {
  if (/\b(?:all (?:the )?open photos|open photos|open tabs|every open photo)\b/iu.test(text)) {
    return 'tabs';
  }
  if (/\b(?:selected (?:photos|images|items)|the selection)\b/iu.test(text)) {
    return 'selection';
  }
  if (/\b(?:whole project|this project|entire project|every photo in (?:the|this) project|across (?:the|this) project)\b/iu.test(text)) {
    return 'project';
  }
  return 'auto';
}

function detectSubjectFilter(text: string): AskSetSubjectFilter {
  const mentionsProducts = /\b(?:every product|all (?:the )?products|each product|the products|products only)\b/iu.test(text);
  const mentionsPortraits = /\b(?:every portrait|all (?:the )?portraits|each portrait|the portraits|portraits only)\b/iu.test(text);
  if (mentionsProducts && !mentionsPortraits) return 'product';
  if (mentionsPortraits && !mentionsProducts) return 'portrait';
  return 'all';
}

function parseBackgroundClause(clause: string, isConsistentOrProduct: boolean): AskSetBackgroundFillIntent | null {
  const normalized = clause
    .replace(/^(?:put|place|set) (?:every|all(?: of)?(?: the)?|each|these|them)(?: (?:open|selected))?(?: (?:photos?|images?|products?|portraits?|items?|ones?))? /iu, 'put them ')
    .replace(/\b(?:every|all(?: of)?(?: the)?|each) (?:product|portrait|photo|image|item)s?\b/giu, 'them')
    .trim();

  const direct = readBackgroundReplacementRequestV1(normalized) ?? readBackgroundReplacementRequestV1(clause);
  if (direct) {
    const transparent = direct.kind === 'transparent';
    return Object.freeze({
      rgb: direct.rgb,
      hex: rgbToHex(direct.rgb),
      label: direct.label,
      transparent,
      frameSubject: !transparent && isConsistentOrProduct && direct.isWhiteStudio,
      margin: 0.075,
      shadow: transparent ? 'none' : 'keep',
    });
  }

  const putOnMatch = /\b(?:put|place|set)\b.*?\bon (?:a )?([a-z][a-z -]{1,28}?)(?: background| backdrop)?$/iu.exec(clause);
  if (putOnMatch) {
    const colour = resolveBackgroundColourName(putOnMatch[1]!.trim());
    if (colour) {
      return Object.freeze({
        rgb: colour.rgb,
        hex: rgbToHex(colour.rgb),
        label: colour.label,
        transparent: false,
        frameSubject: isConsistentOrProduct && colour.isWhiteStudio,
        margin: 0.075,
        shadow: 'keep',
      });
    }
  }

  const bareBgMatch = /^(?:consistent |clean |uniform )?([a-z][a-z -]{1,24}?) backgrounds?$/iu.exec(clause.trim());
  if (bareBgMatch) {
    const colour = resolveBackgroundColourName(bareBgMatch[1]!.trim());
    if (colour) {
      return Object.freeze({
        rgb: colour.rgb,
        hex: rgbToHex(colour.rgb),
        label: colour.label,
        transparent: false,
        frameSubject: isConsistentOrProduct && colour.isWhiteStudio,
        margin: 0.075,
        shadow: 'keep',
      });
    }
  }

  return null;
}

function parseReferenceLookClause(text: string): {
  readonly reference: AskSetReferenceIntent;
  readonly remainder: string;
} | null {
  // e.g. "give every portrait the same warm look as this one", "same look as the first photo"
  const sameLookAs = /\b(?:give (?:every|all|each|these|them)[^,.]*? )?(?:the )?same ([a-z0-9 -]*?)?(?:look|style|tone|feel|mood|grade|treatment) as (this (?:one|photo|image)|the ([a-z0-9#]+) (?:photo|image|one)|photo #?(\d{1,2})|#(\d{1,2}))/iu.exec(
    text,
  );
  if (sameLookAs) {
    const descriptor = (sameLookAs[1] ?? '').trim();
    const extraWords = descriptor ? `${descriptor} look`.replace(/\blook look$/iu, 'look') : null;
    const rawRef = sameLookAs[2]!.toLowerCase();
    let target: AskSetReferenceIntent['target'] = 'current';
    if (rawRef.startsWith('this ')) {
      target = 'current';
    } else {
      const ordPhrase = sameLookAs[3] ?? sameLookAs[4] ?? sameLookAs[5] ?? '';
      const ord = parseReferenceOrdinal(ordPhrase);
      target = ord === 1 ? 'first' : ord ? { ordinal: ord } : 'first';
    }
    const remainder = (text.slice(0, sameLookAs.index) + ' ' + text.slice(sameLookAs.index + sameLookAs[0].length)).trim();
    return { reference: { target, extraWords }, remainder };
  }

  // e.g. "match these to the first photo", "match all of them to this photo", "match them to #2"
  const matchTo = /\bmatch (?:all of (?:these|them)|these(?: photos| images)?|them(?: all)?|all (?:open )?photos|every (?:photo|portrait|product)) to (this (?:one|photo|image)|the ([a-z0-9#]+)(?: (?:photo|image|one))?|photo #?(\d{1,2})|#(\d{1,2}))/iu.exec(
    text,
  );
  if (matchTo) {
    const rawRef = matchTo[1]!.toLowerCase();
    let target: AskSetReferenceIntent['target'] = 'first';
    if (rawRef.startsWith('this ')) {
      target = 'current';
    } else {
      const ordPhrase = matchTo[2] ?? matchTo[3] ?? matchTo[4] ?? '';
      const ord = parseReferenceOrdinal(ordPhrase);
      target = ord === 1 ? 'first' : ord ? { ordinal: ord } : 'first';
    }
    const remainder = (text.slice(0, matchTo.index) + ' ' + text.slice(matchTo.index + matchTo[0].length)).trim();
    return { reference: { target, extraWords: null }, remainder };
  }

  return null;
}

function stripSetFramingWords(clause: string): string {
  return clause
    .replace(/^(?:and|also|then|with|plus)\s+/iu, '')
    .replace(
      /^(?:make|keep|turn|get|set|give|bring)\s+(?:all of (?:these|them)|(?:all )?(?:the )?(?:open |selected )?(?:photos|images|pictures|shots|products|portraits|items)|every (?:photo|image|product|portrait|item|one)|each (?:photo|image|product|portrait|item|one)|these|them(?:\s+all)?|(?:the )?whole (?:project|set)|this (?:project|set))\s+/iu,
      'make it ',
    )
    .replace(
      /\b(?:in|across|on|for)\s+(?:all of (?:these|them)|all (?:the )?(?:open |selected )?photos|(?:the )?whole (?:project|set)|this (?:project|set)|every (?:photo|product|portrait))\b/giu,
      '',
    )
    .replace(/\b(?:them all|all of them|all of these)\b/giu, 'it')
    .replace(/\s+/gu, ' ')
    .trim();
}

function localCompilerServesWords(words: string): boolean {
  const cleaned = words.trim();
  if (!cleaned) return false;
  const complaint = photoComplaintCorrectionWords(cleaned);
  const query = complaint ?? cleaned;
  const digest = '0'.repeat(64);
  const source = {
    documentId: 'ask-set-probe',
    revision: 0,
    replacementEpoch: 0,
    historyEpoch: 0,
    resourceGeneration: 1,
    rendererGeneration: 1,
    width: 1500,
    height: 1500,
    sourceDigest: digest,
    sourceDigestAlgorithm: 'sha256-native-source-v1' as const,
    sourceTier: 'S0' as const,
  };
  try {
    const interpreted = interpretCreativeAssignmentLocallyV1({
      attempt: {
        sessionId: 'ask-set-probe',
        assignmentId: 'ask-set-probe',
        intentRevision: 1,
        workEpoch: 1,
        attemptId: 'ask-set-probe:1',
        source,
        parentBranchId: null,
        origin: 'local',
      },
      brief: {
        version: 'creative-assignment-v1',
        assignmentId: 'ask-set-probe',
        originalText: query,
        intentRevision: 1,
        involvement: 'collaborate',
        context: null,
        clauses: [],
      },
      graph: { version: 'creative-assignment-graph-v1', sourceDigest: digest, operations: [], regions: [], protection: null },
      currentDraft: null,
      scope: { kind: 'whole-photo' },
      text: query,
      photoStatistics: null,
    });
    return Boolean(
      interpreted
        && interpreted.code === 'interpreted'
        && interpreted.graph.operations.length > 0
        && interpreted.brief.clauses.every(clause => clause.support === 'executable' || clause.support === 'already-satisfied'),
    );
  } catch {
    return false;
  }
}

/**
 * Parses a whole-set request into a structured set-draft intent, or returns `null` when the
 * wording addresses only the currently open single photo.
 */
export function readAskSetRequest(
  rawText: string,
  options: ReadAskSetRequestOptions = {},
): AskSetCompiledIntent | null {
  if (typeof rawText !== 'string' || !rawText.trim() || rawText.length > 2000) return null;
  const repaired = stripConversationalEdgesV1(repairAskSpellingV1(rawText).text);
  if (!repaired) return null;

  // Reuse phrases handled by single-look tab replay stay on their existing path unless no photo is open.
  if (
    options.hasOpenDocument !== false
    && /^apply (?:this|that|the same(?: edit)?) to all (?:the )?open photos$/iu.test(repaired)
  ) {
    return null;
  }

  const explicitSet = hasExplicitSetTarget(repaired);
  const projectOnlyContext = options.hasOpenDocument === false && (options.availableSetCount ?? 0) > 0;
  if (!explicitSet && !projectOnlyContext) return null;

  const scope = detectScope(repaired);
  const subjectFilter = detectSubjectFilter(repaired);
  const mentionsConsistent = /\bconsistent\b/iu.test(repaired);

  let working = repaired;
  // Strip leading "make all of these consistent:" header when followed by specific clauses.
  const colonSplit = /^(?:make|keep|get|bring)\b[^:]{0,80}?\bconsistent\s*:\s*(.+)$/iu.exec(working);
  let bareConsistentOnly = false;
  if (colonSplit) {
    working = colonSplit[1]!.trim();
  } else if (/^(?:make|keep|bring)\s+(?:all of (?:these|them)|these(?: photos)?|them(?: all)?|(?:the )?whole (?:project|set)|this project)\s+consistent$/iu.test(working)) {
    bareConsistentOnly = true;
    working = '';
  }

  const refParsed = working ? parseReferenceLookClause(working) : null;
  const referenceLook = refParsed?.reference ?? null;
  if (refParsed) working = refParsed.remainder;

  const rawParts = working
    ? working
        .split(/\s*(?:,|;|\band\b|\bwith\b)\s*/iu)
        .map(part => part.trim())
        .filter(Boolean)
    : [];

  let backgroundFill: AskSetBackgroundFillIntent | null = null;
  let toneMatch: AskSetToneMatchMode = bareConsistentOnly ? 'full' : 'none';
  const directParts: string[] = [];
  const engineParts: string[] = [];

  for (const part of rawParts) {
    if (/^(?:the )?same (?:brightness|exposure|lightness)|^(?:consistent|even|matched|matching) (?:brightness|exposure)$/iu.test(part)) {
      toneMatch = mentionsConsistent ? 'full' : 'brightness';
      continue;
    }
    if (/^(?:the )?same (?:lighting|tone|white balance|exposure and white balance)|^(?:consistent|even|matched) (?:lighting|tone|white balance)$/iu.test(part)) {
      toneMatch = 'full';
      continue;
    }

    const bg = parseBackgroundClause(part, mentionsConsistent || subjectFilter === 'product');
    if (bg) {
      backgroundFill = bg;
      continue;
    }

    const singlePhotoWords = stripSetFramingWords(part);
    if (!singlePhotoWords || /^(?:make it|put|give|match)$/iu.test(singlePhotoWords)) continue;
    if (localCompilerServesWords(singlePhotoWords)) {
      directParts.push(singlePhotoWords);
    } else {
      engineParts.push(part);
    }
  }

  // Upgrade brightness matching to full set tone-matching when combined with studio white consistency.
  if (backgroundFill?.frameSubject && toneMatch === 'brightness' && mentionsConsistent) {
    toneMatch = 'full';
  }

  const directAdjustmentWords = directParts.length > 0 ? directParts.join(' and ') : null;
  const engineStepWords = engineParts.length > 0 ? engineParts.join(', ') : null;

  if (!backgroundFill && toneMatch === 'none' && !referenceLook && !directAdjustmentWords && !engineStepWords) {
    return null;
  }

  const summaryBits: string[] = [];
  if (backgroundFill) {
    summaryBits.push(backgroundFill.transparent ? 'Transparent cutout' : `${backgroundFill.label} background`);
  }
  if (toneMatch === 'full') summaryBits.push('matched brightness & balance');
  else if (toneMatch === 'brightness') summaryBits.push('matched brightness');
  if (referenceLook) {
    summaryBits.push(referenceLook.extraWords ? `matched ${referenceLook.extraWords}` : 'matched to reference');
  }
  if (directAdjustmentWords) {
    summaryBits.push(directAdjustmentWords.replace(/^make it\s+/iu, ''));
  }
  if (engineStepWords && summaryBits.length === 0) {
    summaryBits.push(engineStepWords);
  }

  return Object.freeze({
    originalText: rawText.trim(),
    summaryLabel: summaryBits.join(' · ') || rawText.trim(),
    scope,
    subjectFilter,
    backgroundFill,
    toneMatch,
    referenceLook,
    directAdjustmentWords,
    engineStepWords,
  });
}

function mergeOperationList(
  lists: readonly (readonly CreativeAssignmentOperationValueV1[])[],
  stats: PhotoStatistics | null,
): readonly CreativeAssignmentOperationValueV1[] {
  const byKind = new Map<CreativeAssignmentOperationValueV1['kind'], CreativeAssignmentOperationValueV1>();

  for (const list of lists) {
    for (const op of list) {
      const existing = byKind.get(op.kind);
      if (!existing) {
        byKind.set(op.kind, op);
        continue;
      }
      if (op.kind === 'exposure' && existing.kind === 'exposure') {
        let sum = existing.exposureMilliEv + op.exposureMilliEv;
        if (stats) {
          sum = sum > 0
            ? safePositiveExposureMilliEv(stats.safeHighlightByte, sum)
            : safeNegativeExposureMilliEv(stats.safeShadowByte, sum);
        }
        const parsed = parseCreativeAssignmentOperationValueV1({
          kind: 'exposure',
          exposureMilliEv: Math.max(-8000, Math.min(8000, sum)),
        });
        if (parsed) byKind.set('exposure', parsed);
      } else if (op.kind === 'temperature' && existing.kind === 'temperature') {
        const rawTint = Math.max(-250, Math.min(250, existing.tintPermille + op.tintPermille));
        const rawTemp = Math.max(-1000, Math.min(1000, existing.temperaturePermille + op.temperaturePermille));
        const safeTint = stats ? safeTintPermille(stats, rawTint) : rawTint;
        const safeTemp = stats ? safeTemperaturePermille(stats, rawTemp, safeTint) : rawTemp;
        const parsed = parseCreativeAssignmentOperationValueV1({
          kind: 'temperature',
          temperaturePermille: safeTemp,
          tintPermille: safeTint,
        });
        if (parsed) byKind.set('temperature', parsed);
      } else if (op.kind === 'vibrance' && existing.kind === 'vibrance') {
        const parsed = parseCreativeAssignmentOperationValueV1({
          kind: 'vibrance',
          vibrancePermille: Math.max(-1000, Math.min(1000, existing.vibrancePermille + op.vibrancePermille)),
          saturationPermille: Math.max(-1000, Math.min(1000, existing.saturationPermille + op.saturationPermille)),
        });
        if (parsed) byKind.set('vibrance', parsed);
      } else if (op.kind === 'brightness-contrast' && existing.kind === 'brightness-contrast') {
        const parsed = parseCreativeAssignmentOperationValueV1({
          kind: 'brightness-contrast',
          brightnessPermille: Math.max(-1000, Math.min(1000, existing.brightnessPermille + op.brightnessPermille)),
          contrastPermille: Math.max(-1000, Math.min(1000, existing.contrastPermille + op.contrastPermille)),
        });
        if (parsed) byKind.set('brightness-contrast', parsed);
      } else {
        byKind.set(op.kind, op);
      }
    }
  }

  const order = CREATIVE_ASSIGNMENT_OPERATION_ORDER_V1;
  return Object.freeze(
    [...byKind.values()].sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind)),
  );
}

export function compileMeasuredDirectWordsForPhoto(
  words: string,
  size: { readonly width: number; readonly height: number },
  photoStatistics: PhotoStatistics | null,
): readonly CreativeAssignmentOperationValueV1[] {
  const complaint = photoComplaintCorrectionWords(words);
  const query = (complaint ?? words).trim();
  if (!query) return [];
  const digest = '0'.repeat(64);
  const source = {
    documentId: 'ask-set-photo',
    revision: 0,
    replacementEpoch: 0,
    historyEpoch: 0,
    resourceGeneration: 1,
    rendererGeneration: 1,
    width: Math.max(1, Math.round(size.width)),
    height: Math.max(1, Math.round(size.height)),
    sourceDigest: digest,
    sourceDigestAlgorithm: 'sha256-native-source-v1' as const,
    sourceTier: 'S0' as const,
  };
  try {
    const interpreted = interpretCreativeAssignmentLocallyV1({
      attempt: {
        sessionId: 'ask-set-photo',
        assignmentId: 'ask-set-photo',
        intentRevision: 1,
        workEpoch: 1,
        attemptId: 'ask-set-photo:1',
        source,
        parentBranchId: null,
        origin: 'local',
      },
      brief: {
        version: 'creative-assignment-v1',
        assignmentId: 'ask-set-photo',
        originalText: query,
        intentRevision: 1,
        involvement: 'collaborate',
        context: null,
        clauses: [],
      },
      graph: { version: 'creative-assignment-graph-v1', sourceDigest: digest, operations: [], regions: [], protection: null },
      currentDraft: null,
      scope: { kind: 'whole-photo' },
      text: query,
      photoStatistics,
    });
    if (!interpreted || interpreted.code !== 'interpreted') return [];
    return Object.freeze(
      interpreted.graph.operations
        .filter(op => op.scope.kind === 'whole-photo')
        .map(({ instanceId: _id, scope: _scope, ...value }) => value),
    );
  } catch {
    return [];
  }
}

export interface CompileSetPhotoOperationsInput {
  readonly intent: AskSetCompiledIntent;
  readonly size: { readonly width: number; readonly height: number };
  readonly statistics: PhotoStatistics | null;
  readonly sample?: {
    readonly width: number;
    readonly height: number;
    readonly rgba: Uint8Array | Uint8ClampedArray;
  } | null;
  readonly toneAdjustment?: ImageToneAdjustment | null;
  /** True when foreground tone LUTs are already baked into the background-fill pass. */
  readonly toneHandledInBackgroundFill?: boolean;
  readonly referenceProfile?: ReferenceLookProfile | null;
  readonly followUpOperations?: readonly CreativeAssignmentOperationValueV1[];
}

/**
 * Compiles the per-photo non-destructive operation list for one target in a set, using that
 * target's own measured statistics rather than replaying fixed scalar parameters.
 */
export function compileSetPhotoOperations(
  input: CompileSetPhotoOperationsInput,
): readonly CreativeAssignmentOperationValueV1[] {
  const lists: (readonly CreativeAssignmentOperationValueV1[])[] = [];

  if (input.referenceProfile && input.statistics) {
    lists.push(
      fitReferenceLookToTarget(input.referenceProfile, input.statistics, {
        targetSample: input.sample ?? null,
      }),
    );
  }

  if (
    input.toneAdjustment
    && !input.toneAdjustment.identity
    && !input.toneHandledInBackgroundFill
  ) {
    const controls = toneAdjustmentToShaderControls(input.toneAdjustment);
    const toneOps: CreativeAssignmentOperationValueV1[] = [];
    if (Math.abs(controls.exposureMilliEv) >= 20) {
      const safeExp = input.statistics
        ? controls.exposureMilliEv > 0
          ? safePositiveExposureMilliEv(input.statistics.safeHighlightByte, controls.exposureMilliEv)
          : safeNegativeExposureMilliEv(input.statistics.safeShadowByte, controls.exposureMilliEv)
        : controls.exposureMilliEv;
      const parsed = parseCreativeAssignmentOperationValueV1({
        kind: 'exposure',
        exposureMilliEv: safeExp,
      });
      if (parsed) toneOps.push(parsed);
    }
    if (Math.abs(controls.temperaturePermille) >= 15 || Math.abs(controls.tintPermille) >= 15) {
      const safeTint = input.statistics
        ? safeTintPermille(input.statistics, controls.tintPermille)
        : controls.tintPermille;
      const safeTemp = input.statistics
        ? safeTemperaturePermille(input.statistics, controls.temperaturePermille, safeTint)
        : controls.temperaturePermille;
      const parsed = parseCreativeAssignmentOperationValueV1({
        kind: 'temperature',
        temperaturePermille: safeTemp,
        tintPermille: safeTint,
      });
      if (parsed) toneOps.push(parsed);
    }
    if (toneOps.length > 0) lists.push(toneOps);
  }

  if (input.intent.directAdjustmentWords) {
    lists.push(
      compileMeasuredDirectWordsForPhoto(
        input.intent.directAdjustmentWords,
        input.size,
        input.statistics,
      ),
    );
  }

  if (input.followUpOperations && input.followUpOperations.length > 0) {
    lists.push(input.followUpOperations);
  }

  return mergeOperationList(lists, input.statistics);
}

/** Merges an incremental follow-up adjustment onto an existing per-tile operation list. */
export function appendSetPhotoFollowUpWords(
  currentOperations: readonly CreativeAssignmentOperationValueV1[],
  words: string,
  size: { readonly width: number; readonly height: number },
  statistics: PhotoStatistics | null,
): readonly CreativeAssignmentOperationValueV1[] {
  const delta = compileMeasuredDirectWordsForPhoto(words, size, statistics);
  if (delta.length === 0) return currentOperations;
  return mergeOperationList([currentOperations, delta], statistics);
}
