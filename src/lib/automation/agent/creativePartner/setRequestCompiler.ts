import { stripConversationalEdgesV1 } from '@/lib/command/requestNormalizer';
import { resolveBackgroundColourName } from '@/lib/selection/subjectBackgroundColours';
import type { CreativeAssignmentOperationValueV1 } from './assignmentTypes';
import { autoCorrectionKind } from './autoCorrectionRequest';
import type { MeasuredPhotoCorrection } from './measuredPhotoCorrection';
import {
  interpretCreativeAssignmentLocallyV1,
  splitCreativeAssignmentSubmissionV1,
  splitLocalCreativeAssignmentSubmissionV1,
} from './intentCompiler';
import { photoComplaintCorrectionWords } from './namedProblems';
import { plainSetWords, withoutPurpose } from './setPlainWords';
import { setGeometryAsOnePhoto } from './setPhotoGeometry';
import { SET_FRAMING_COPY } from './setFramingCopy';
import { readBackgroundReplacementRequestV1 } from './regions/backgroundReplacement';
import { repairAskSpellingV1 } from './spellingRepair';
import { wishWithVerb, withoutTellDoubtful } from './spokenSetWish';
import { dimensionText } from '@/lib/shell/copyFormat';
import type { ToneScope } from '@/lib/marketplace/toneMatch';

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
  readonly frameShape?: 'square';
  readonly frameSize?: Readonly<{ width: number; height: number }>;
  /** Legacy intent key for explicit catalogue framing; fill follows the limiting frame axis. */
  readonly frameToShorterSide?: boolean;
  readonly preserveBackground?: boolean;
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
  readonly toneScope?: ToneScope;
  readonly referenceLook: AskSetReferenceIntent | null;
  readonly directAdjustmentWords: string | null;
  readonly engineStepWords: string | null;
  /** True when deictic wording ("do this to all of them") defers to the current photo's reusable look. */
  readonly reuseCurrentLook?: boolean;
  /** True when wording ("now the others too", "make the others brighter") excludes the already-open photo. */
  readonly excludeCurrentPhoto?: boolean;
  /** Exact operations captured from the source photo, used when relative words hit a per-photo no-op guard. */
  readonly reusedOperations?: readonly CreativeAssignmentOperationValueV1[];
  /** Light and color measured for each project photo by Check Consistency, keyed by its project photo id. Never engine work. */
  readonly photoOperations?: Readonly<Record<string, MeasuredPhotoCorrection>>;
  /** A background or framing of its own for each photo that needs one, by the same id; `backgroundFill` is then null. Read through `intentForPhoto`. */
  readonly photoFills?: Readonly<Record<string, AskSetBackgroundFillIntent>>;
  /** Another wish for single photos, said after the set was drafted ("just crop these square"), by the same id. Read through `intentForPhoto`. */
  readonly photoWishes?: Readonly<Record<string, AskSetCompiledIntent>>;
}

export interface ReadAskSetRequestOptions {
  readonly hasOpenDocument?: boolean;
  readonly availableSetCount?: number;
  readonly reusableAdjustmentWords?: string | null;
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
  const nth = /^(\d{1,4})(?:st|nd|rd|th)?$/u.exec(clean);
  if (nth) {
    const n = Number(nth[1]);
    return n >= 0 && n <= 9999 ? n : null;
  }
  const hash = /^#?(\d{1,4})$/u.exec(clean);
  if (hash) {
    const n = Number(hash[1]);
    return n >= 0 && n <= 9999 ? n : null;
  }
  return null;
}

const MATCH_THIS_TO_OTHERS_RE =
  /^match\s+(?:this(?:\s+(?:photo|image|picture|shot|one))?|it)\s+to\s+(?:the\s+others|the\s+rest(?:\s+of\s+(?:the\s+(?:project|set|photos|images|catalogue|catalog)|them))?|(?:the\s+)?other\s+(?:photos|images|pictures|shots|ones))$/iu;

const DEICTIC_SET_TARGET_SOURCE =
  '(?:all of (?:them|these)|all (?:the )?(?:(?:open|selected) )?(?:photos|images|pictures|shots|products|portraits|items)|every (?:(?:open|selected) )?(?:photo|image|picture|shot|product|portrait|item|one)|each (?:photo|image|product|portrait|item|one)|(?:the )?whole (?:project|set|batch)|this (?:project|set)|selected (?:photos|images|items)|open (?:photos|tabs)|them(?: all)?|these(?: (?:photos|images|products|portraits|items))?)';

const OTHER_PHOTOS_TARGET_SOURCE =
  '(?:the\\s+others|(?:the\\s+)?other\\s+(?:photos|images|pictures|shots|products|portraits|items|ones)|the\\s+rest(?:\\s+of\\s+(?:them|the\\s+(?:set|project|photos|images)))?)';

const DEICTIC_SET_REUSE_RE = new RegExp(
  `^(?:(?:do|apply|try|use|repeat|copy)\\s+(?:this|that|it|the same(?:\\s+(?:edit|look|changes?|adjustments?|treatment))?)\\s+(?:to|on|for|across)\\s+${DEICTIC_SET_TARGET_SOURCE}|(?:the\\s+)?same\\s+(?:edit|look|changes?|treatment)\\s+(?:to|on|for|across)\\s+${DEICTIC_SET_TARGET_SOURCE}|(?:do|apply|try|use|repeat|copy)\\s+${OTHER_PHOTOS_TARGET_SOURCE})$`,
  'iu',
);

/** Explicit continuation wording checked before stripping "now" / "too", so bare nouns ("the whole set") never match. */
const CONTINUATION_SET_REUSE_RE = new RegExp(
  `^(?:(?:now|ok|okay|great|nice|good)[,\\s]+)?(?:(?:do|apply(?:\\s+(?:this|that|it))?\\s+(?:to|on|for))\\s+)?${OTHER_PHOTOS_TARGET_SOURCE}\\s+(?:too|as\\s+well|next)[.!?]?$|^now[,\\s]+${OTHER_PHOTOS_TARGET_SOURCE}(?:\\s+(?:too|as\\s+well))?[.!?]?$`,
  'iu',
);

const BARE_SET_TARGET_RE = new RegExp(`^(?:${DEICTIC_SET_TARGET_SOURCE}|${OTHER_PHOTOS_TARGET_SOURCE})$`, 'iu');

const EXCLUDE_CURRENT_PHOTO_RE = new RegExp(`\\b${OTHER_PHOTOS_TARGET_SOURCE}\\b`, 'iu');

const SET_EXPOSURE_REQUEST_RE = new RegExp(
  `^(brighten|lighten|darken|dim)\\s+${DEICTIC_SET_TARGET_SOURCE}(\\s+(?:a little|a bit|slightly|a lot|much|overall))?$`,
  'iu',
);

/** Recognizes single-photo tone-match requests aimed at matching the open photo to the rest of its set. */
export function isMatchPhotoToOthersRequest(rawText: string): boolean {
  if (typeof rawText !== 'string' || !rawText.trim() || rawText.length > 2000) return false;
  const repaired = stripConversationalEdgesV1(repairAskSpellingV1(rawText).text);
  return repaired.length > 0 && MATCH_THIS_TO_OTHERS_RE.test(repaired);
}

function hasExplicitSetTarget(text: string): boolean {
  const namedTarget = /\b(?:all of (?:these|them)|all (?:the )?(?:open )?(?:photos|images|pictures|shots|products|portraits|items)|every (?:photo|image|picture|shot|product|portrait|item|one)|each (?:photo|image|product|portrait|item|one)|(?:these|the) (?:photos|images|products|portraits|items)|(?:the )?whole (?:project|set|batch)|this (?:project|set)|selected (?:photos|images)|open photos|(?:make|put|match|bring) (?:them|these) all|(?:match|bring) all|across (?:the )?(?:set|project|photos))\b/iu;
  // Bare pronouns at the start can point to the photo set. Later they can refer to objects already named in the photo.
  const openingTarget = /^(?:(?:make|put|match|bring) (?:them|these)|(?:make|put|match|bring|brighten|lighten|darken|dim|warm|cool|sharpen|soften) (?:the others|the other (?:photos|images|pictures|shots|products|portraits|items|ones)))\b/iu;
  return namedTarget.test(text) || openingTarget.test(text);
}

function detectScope(text: string): AskSetRequestedScope {
  if (/\b(?:all (?:of )?(?:the )?open (?:photos|images|tabs)|open (?:photos|tabs)|every open (?:photo|image|tab))\b/iu.test(text)) {
    return 'tabs';
  }
  if (/\b(?:(?:all (?:of )?(?:the )?|every )?selected (?:photos|images|pictures|shots|products|portraits|items)|(?:in|of) (?:the )?selection|the selection)\b/iu.test(text)) {
    return 'selection';
  }
  if (
    /\b(?:whole (?:project|set)|this (?:project|set)|entire (?:project|set)|every photo in (?:the|this) project|across (?:the|this) project)\b/iu.test(text)
    || /\b(?:all of them|all (?:the )?(?:photos|images|pictures|shots|products|portraits|items)|every (?:photo|image|picture|shot|product|portrait|item|one)|each (?:photo|image|product|portrait|item|one))\b/iu.test(text)
  ) {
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

  const putOnMatch = /^(?:(?:put|place|set)\b.*?\s+)?on (?:a )?([a-z][a-z -]{1,28}?)(?: background| backdrop)?$/iu.exec(clause);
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

  const bareBgMatch = /^(?:consistent |uniform )?([a-z][a-z -]{1,24}?) backgrounds?$/iu.exec(clause.trim());
  if (bareBgMatch) {
    const name = bareBgMatch[1]!.trim();
    const colour = resolveBackgroundColourName(name === 'clean' ? 'white' : name);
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
  const sameLookAs = /\b(?:give (?:every|all|each|these|them)[^,.]*? )?(?:the )?same ([a-z0-9 -]*?)?(?:look|style|tone|feel|mood|grade|treatment) as (this (?:one|photo|image)|the ([a-z0-9#]+) (?:photo|image|one)|photo #?(\d{1,4})\b|#(\d{1,4})\b)/iu.exec(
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
      target = ord === 1 ? 'first' : ord !== null ? { ordinal: ord } : 'first';
    }
    const remainder = (text.slice(0, sameLookAs.index) + ' ' + text.slice(sameLookAs.index + sameLookAs[0].length)).trim();
    return { reference: { target, extraWords }, remainder };
  }

  // e.g. "match these to the first photo", "match all of them to this photo", "match them to #2"
  const matchTo = /\bmatch (?:all of (?:these|them)|these(?: photos| images)?|them(?: all)?|all (?:open )?photos|every (?:photo|portrait|product)) to (this (?:one|photo|image)|the ([a-z0-9#]+)(?: (?:photo|image|one))?|photo #?(\d{1,4})\b|#(\d{1,4})\b)/iu.exec(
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
      target = ord === 1 ? 'first' : ord !== null ? { ordinal: ord } : 'first';
    }
    const remainder = (text.slice(0, matchTo.index) + ' ' + text.slice(matchTo.index + matchTo[0].length)).trim();
    return { reference: { target, extraWords: null }, remainder };
  }

  return null;
}

function stripSetFramingWords(clause: string): string {
  return clause
    .replace(/^(?:and|also|then|with|plus)\s+/iu, '')
    .replace(SET_EXPOSURE_REQUEST_RE, (_, verb: string, amount?: string) => `${verb} it${amount ?? ''}`)
    .replace(
      /^(?:make|keep|turn|get|set|give|bring|put|place|center|centre|match|even out|balance|equalize|equalise|normalize|normalise)\s+(?:all of (?:these|them)|(?:all )?(?:the )?(?:open |selected )?(?:photos|images|pictures|shots|products|portraits|items)|every (?:photo|image|product|portrait|item|one)|each (?:photo|image|product|portrait|item|one)|these(?: (?:photos|images|products|portraits|items))?|them(?:\s+all)?|the others|the other (?:photos|images|pictures|shots|products|portraits|items|ones)|(?:the )?whole (?:project|set)|this (?:project|set))\s+/iu,
      match => `${/^(?:put|place|set|center|centre|match|even out|balance|equalize|equalise|normalize|normalise)/iu.exec(match)?.[0] ?? 'make'} it `,
    )
    .replace(
      /\b(?:in|across|on|for)\s+(?:all of (?:these|them)|all (?:the )?(?:open |selected )?photos|(?:the )?whole (?:project|set)|this (?:project|set)|every (?:photo|product|portrait))\b/giu,
      '',
    )
    .replace(/\b(?:them all|all of them|all of these)\b/giu, 'it')
    .replace(/\s+/gu, ' ')
    .trim();
}

function parseSetToneWords(words: string): AskSetToneMatchMode | null {
  const text = words
    .replace(/^(?:make|keep|get|give|bring) it (?:look )?/iu, '')
    .replace(/^(?:match|balance|equalize|equalise|normalize|normalise|even out)(?: it)? (?:the )?/iu, '')
    .replace(/^(?:the )?/iu, '')
    .replace(/\s+(?:across|between|among) (?:the )?(?:photos|images|products|set)$/iu, '')
    .trim();
  if (/^(?:consistent|uniform|consistent in tone|uniform in tone)$/iu.test(text)) return 'full';
  const metric = '(?:brightness|exposures?|lightness|lighting|tones?|white balance)';
  const quality = '(?:the )?(?:same|consistent|uniform|even|matched|matching)';
  if (new RegExp(`^(?:${quality} ${metric}|${metric}(?: ${quality})?|${metric} (?:match|even out))$`, 'iu').test(text)) {
    return /\b(?:lighting|tones?|white balance)\b/iu.test(text) ? 'full' : 'brightness';
  }
  return null;
}

function readFramingClause(words: string): { readonly square: boolean; readonly margin: number | null } | null {
  const text = words
    .replace(/^cent(?:er|re) (?:all (?:the )?products|every product|each product|them(?: all)?|it)$/iu, 'centered')
    .replace(/^(?:make|keep|get|put|place|set)(?: it)?\s+/iu, '')
    .replace(/^(?:the )?(?:products?|subjects?|items?)(?: all)?\s+/iu, '')
    .replace(/\s+(?:products?|subjects?|items?)$/iu, '')
    .replace(/^cent(?:er|re) it$/iu, 'centered')
    .trim();
  const fill = /^(?:products? )?(?:fills?|filling|occupies?|occupying) (\d{1,2})\s*%(?: of (?:the )?(?:shorter side|frame|canvas))?$/iu.exec(text);
  if (fill) {
    const ratio = Number(fill[1]) / 100;
    return ratio >= 0.1 && ratio <= 0.95 ? { square: false, margin: (1 - ratio) / 2 } : null;
  }
  if (!/^(?:(?:all |the )?same (?:size|margins|framing)|(?:matching|consistent|uniform|equal|even) (?:size|margins|framing)|(?:neatly |evenly )?cent(?:ered|red|er|re)|square(?: frames?| photos?| images?| canvas)?)(?:\s+(?:and\s+)?(?:cent(?:ered|red|er|re)|square|(?:the )?same (?:size|margins)))*$/iu.test(text)) return null;
  return { square: /\b(?:square|same size|matching size|consistent size|uniform size)\b/iu.test(text), margin: null };
}

function localCompilerServesWords(words: string, geometry = false): boolean {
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
    // On a square probe "crop square" reads as done already.
    height: geometry ? 1130 : 1500,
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
      keepsPhotoSizes: true,
      photoStatistics: null,
      ...(geometry ? { straightenProposal: { confident: true, angleMillidegrees: 1000 } as const } : {}),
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

const CORRECTION_TARGET = `(?:${DEICTIC_SET_TARGET_SOURCE}|${OTHER_PHOTOS_TARGET_SOURCE}|(?:all )?(?:them|these|those)(?: (?:photos|images|pictures|products))?)`;
const CORRECTION_TARGET_RE = new RegExp(`\\b${CORRECTION_TARGET}(?= |$)`, 'iu');
const CORRECTION_TARGET_TAIL_RE = new RegExp(` (?:of|in|from|on|for) ${CORRECTION_TARGET}$`, 'iu');
/** The one-photo words each correction is drafted with, and the drafts' title. */
const SET_CORRECTIONS = {
  all: { words: 'enhance', label: 'light and color' },
  light: { words: 'fix the lighting', label: 'light' },
  colour: { words: 'fix the colors', label: 'color' },
} as const;

/**
 * "Clean up all photos", "fix them": a wish that names no amount. `localCompilerServesWords` probes without a photo, so
 * it calls every such wish engine work, though each photo is measured here before its draft. The words handed on are
 * the named ones, which are read on any photo, also one whose numbers could not be measured whole.
 */
function readMeasuredSetCorrection(typed: string, compiled: AskSetCompiledIntent): AskSetCompiledIntent | null {
  if (compiled.backgroundFill || compiled.toneMatch !== 'none' || compiled.referenceLook || compiled.reuseCurrentLook) return null;
  const kind = autoCorrectionKind(typed.replace(CORRECTION_TARGET_TAIL_RE, '')) ?? autoCorrectionKind(typed.replace(CORRECTION_TARGET_RE, 'it'));
  if (!kind) return null;
  const { words, label } = SET_CORRECTIONS[kind];
  return Object.freeze({ ...compiled, summaryLabel: label, directAdjustmentWords: words, engineStepWords: null });
}

/**
 * Parses a whole-set request into a structured set-draft intent, or returns `null` when the
 * wording addresses only the currently open single photo. Words that would leave work for the image engine are read
 * once more in plain set words (`plainSetWords`), which count only where this device then serves all of them.
 */
export function readAskSetRequest(
  rawText: string,
  options: ReadAskSetRequestOptions = {},
): AskSetCompiledIntent | null {
  const asked = withoutTellDoubtful(rawText);
  if (asked !== rawText) {
    const wish = readAskSetRequest(asked, options);
    return wish && Object.freeze({ ...wish, originalText: rawText });
  }
  const compiled = compileAskSetRequest(rawText, options);
  const typed = stripConversationalEdgesV1(repairAskSpellingV1(rawText).text);
  const measured = compiled && readMeasuredSetCorrection(typed, compiled);
  if (measured) return measured;
  if (!compiled?.engineStepWords) return compiled;
  const withVerb = wishWithVerb(typed, options.availableSetCount), whole = withVerb ? compileAskSetRequest(withVerb, options) : null;
  if (whole && whole.engineStepWords === null) return Object.freeze({ ...whole, originalText: compiled.originalText });
  const plain = plainSetWords(typed);
  const taken = (again: AskSetCompiledIntent) => Object.freeze({ ...again, originalText: compiled.originalText, scope: plain?.selection ? 'selection' as const : compiled.scope });
  const again = plain ? compileAskSetRequest(plain.words, options) : null;
  if (again && again.engineStepWords === null) return taken(again);
  // Crop and straighten said of many photos ("crop them all square", "straighten these"). Read only here, where this
  // device then serves the whole request: a request that leaves the engine anything keeps the exact words it had.
  const framed = compileAskSetRequest(plain?.words ?? typed, options, true);
  return framed?.directAdjustmentWords && framed.engineStepWords === null && !framed.backgroundFill && framed.toneMatch === 'none'
    ? taken(framed) : compiled;
}

const OPEN_PHOTO_COUNT_RE = /\ball (?:two|three|four|five|six|seven|eight|nine|ten|[1-9]\d?) (open (?:photos|images))\b/giu;

function extractSetBody(source: string): {
  readonly body: string;
  readonly referenceLook: AskSetReferenceIntent | null;
} {
  let body = source;
  // A ratio's colon ("make all of these 16:9") heads no list. Check the header via spelling repair so a typo like "on all phots:" still strips from literal text.
  const header = /^(?:(?:do|apply) (?:this|it) (?:to|on|for) |for )?([^:]+):(?!\d)\s*(.+)$/iu.exec(body);
  if (header) {
    const headWords = repairAskSpellingV1(header[1]!).text.replace(OPEN_PHOTO_COUNT_RE, 'all $1');
    if (hasExplicitSetTarget(headWords) && !/\b(?:consistent|uniform)\b/iu.test(headWords)) {
      body = header[2]!;
    }
  }
  // A consistency header describes the clauses that follow, rather than an engine task.
  const colonSplit = /^(?:make|keep|get|bring)\b[^:]{0,80}?\b(?:consistent|uniform)\s*:\s*(.+)$/iu.exec(body);
  if (colonSplit) body = colonSplit[1]!.trim();

  const refParsed = body ? parseReferenceLookClause(body) : null;
  if (refParsed) return { body: refParsed.remainder, referenceLook: refParsed.reference };
  const repairedRef = body ? parseReferenceLookClause(repairAskSpellingV1(body).text) : null;
  return repairedRef
    ? { body: repairedRef.remainder, referenceLook: repairedRef.reference }
    : { body, referenceLook: null };
}

function compileAskSetRequest(
  rawText: string,
  options: ReadAskSetRequestOptions = {},
  /** Reads crop and straighten words said of many photos too. */
  geometry = false,
): AskSetCompiledIntent | null {
  if (typeof rawText !== 'string' || !rawText.trim() || rawText.length > 2000) return null;
  const spelled = repairAskSpellingV1(rawText).text.trim();
  const repaired = stripConversationalEdgesV1(spelled);
  if (!repaired) return null;

  // Reuse phrases handled by single-look tab replay stay on their existing path unless no photo is open.
  if (
    options.hasOpenDocument !== false
    && /^apply (?:this|that|the same(?: edit)?) to all (?:the )?open photos$/iu.test(repaired)
  ) {
    return null;
  }

  // Single-photo tone match to the rest of the set stays on the single-photo draft path.
  if (MATCH_THIS_TO_OTHERS_RE.test(repaired)) {
    return null;
  }

  // Combining multiple photos into one collage/picture or batch-saving/converting files belongs to
  // Photo Collage / Convert Photos on this device, never to a per-photo set review grid.
  // Keep "convert all open photos to black and white / grayscale / sepia" on the set edit path.
  const fileExportTarget = /\b(?:jp(?:e)?g|png|webp|avif|heic|pdf|tiff?|zip|folder|small(?:er)?|resize|compress|email|e-?mail|mail|send|listing|rename|number(?:ed)?|longest side|long edge|pixels?|px|\d+\s*(?:kb|mb)|location|place|gps|metadata|exif)\b/iu;
  if (
    /\b(?:in(?:to)? (?:one|a single) (?:photo|picture|image|frame|page|grid|collage)|photo collage|collage|contact sheet|panorama)\b/iu.test(repaired)
    || /^(?:compress|zip|download)\b/iu.test(repaired)
    || (/^(?:save|export|convert)\b/iu.test(repaired) && fileExportTarget.test(repaired))
    || /^(?:save|export) (?:(?:all|both|every) )?(?:(?:of )?(?:the|my|these|those|our) )?(?:open )?(?:photos|pictures|images|shots|of them|these|those|them)$/iu.test(repaired)
  ) {
    return null;
  }

  if (DEICTIC_SET_REUSE_RE.test(repaired) || CONTINUATION_SET_REUSE_RE.test(spelled)) {
    const scope = detectScope(repaired);
    const subjectFilter = detectSubjectFilter(repaired);
    const excludeCurrentPhoto = options.hasOpenDocument !== false && EXCLUDE_CURRENT_PHOTO_RE.test(repaired);
    const reusableWords = options.reusableAdjustmentWords?.trim();
    if (reusableWords) {
      const compiled = readAskSetRequest(reusableWords, {
        hasOpenDocument: false,
        availableSetCount: Math.max(1, options.availableSetCount ?? 1),
      });
      if (compiled) {
        return Object.freeze({
          ...compiled,
          originalText: rawText.trim(),
          scope,
          subjectFilter,
          ...(excludeCurrentPhoto ? { excludeCurrentPhoto: true } : {}),
        });
      }
    }
    if (options.hasOpenDocument === false) return null;
    return Object.freeze({
      originalText: rawText.trim(),
      summaryLabel: 'same edit',
      scope,
      subjectFilter,
      backgroundFill: null,
      toneMatch: 'none' as const,
      referenceLook: null,
      directAdjustmentWords: null,
      engineStepWords: null,
      reuseCurrentLook: true,
      ...(excludeCurrentPhoto ? { excludeCurrentPhoto: true } : {}),
    });
  }

  // Bare scope nouns ("all of them", "the whole set", "the others") without an action or continuation word are not a request.
  if (BARE_SET_TARGET_RE.test(repaired)) return null;

  // "All" chooses the open tabs. The review shows their live count before any Keep.
  const setWords = repaired.replace(OPEN_PHOTO_COUNT_RE, 'all $1');
  const explicitSet = hasExplicitSetTarget(setWords);
  const projectOnlyContext = options.hasOpenDocument === false && (options.availableSetCount ?? 0) > 0;
  if (!explicitSet && !projectOnlyContext) return null;

  const scope = detectScope(setWords);
  const subjectFilter = detectSubjectFilter(repaired);
  const mentionsConsistent = /\b(?:consistent|uniform)\b/iu.test(repaired);

  const { body: workingRaw, referenceLook } = extractSetBody(stripConversationalEdgesV1(rawText));
  const literalParts = workingRaw ? splitCreativeAssignmentSubmissionV1(workingRaw) : [];
  const repairedLiteralParts = literalParts.map(clause =>
    splitLocalCreativeAssignmentSubmissionV1(
      stripConversationalEdgesV1(repairAskSpellingV1(clause).text).replace(OPEN_PHOTO_COUNT_RE, 'all $1'),
    ).map(piece => stripConversationalEdgesV1(piece)),
  );
  const working = workingRaw
    ? stripConversationalEdgesV1(repairAskSpellingV1(workingRaw).text).replace(OPEN_PHOTO_COUNT_RE, 'all $1')
    : '';
  const rawParts = working ? splitLocalCreativeAssignmentSubmissionV1(working) : [];

  let backgroundFill: AskSetBackgroundFillIntent | null = null;
  let toneMatch: AskSetToneMatchMode = 'none';
  let toneScope: ToneScope | undefined;
  let framingRequested = false;
  let squareFrame = false;
  let frameMargin: number | null = null;
  let frameSize: AskSetBackgroundFillIntent['frameSize'];
  const directParts: string[] = [];
  const engineParts: string[] = [];
  let literalCursor = 0;

  for (const part of rawParts) {
    let words = stripSetFramingWords(part);
    // A colour suffix may share a clause with tone matching: “consistent on white”.
    // Only consume a complete colour/background phrase; scene descriptions remain engine words.
    let strippedBackgroundSuffix = false;
    const onBackground = /\s+(on (?:a )?[a-z -]+?(?: backgrounds?| backdrops?)?)$/iu.exec(words);
    if (onBackground) {
      const bg = parseBackgroundClause(onBackground[1]!, mentionsConsistent || subjectFilter === 'product');
      if (bg) {
        backgroundFill = bg;
        strippedBackgroundSuffix = true;
        words = words.slice(0, onBackground.index).replace(/^(?:put|place|set) it$/iu, '').trim();
      }
    }
    const size = /^(?:(?:resize|scale|make)(?: it)? (?:to )?)?(\d{1,4})\s*[×x]\s*(\d{1,4})(?:\s*(?:px|pixels))?$/iu.exec(words);
    if (size) {
      const width = Number(size[1]), height = Number(size[2]);
      if (!frameSize && width > 0 && height > 0 && Math.max(width, height) <= 4096 && width * height <= 4_194_304) {
        frameSize = { width, height };
        continue;
      }
    }
    const frame = readFramingClause(words);
    if (frame) {
      framingRequested = true;
      squareFrame ||= frame.square;
      frameMargin = frame.margin ?? frameMargin;
      continue;
    }
    if (/^make (?:them all|all of them|all (?:the )?(?:photos|images|products)) match each other$/iu.test(part)) {
      toneMatch = 'full';
      toneScope = 'whole-set';
      continue;
    }
    const tone = parseSetToneWords(words);
    if (tone) {
      if (tone === 'full' || toneMatch === 'none') toneMatch = tone;
      continue;
    }
    const bg = parseBackgroundClause(words, mentionsConsistent || subjectFilter === 'product');
    if (bg) {
      backgroundFill = bg;
      continue;
    }

    const singlePhotoWords = geometry ? setGeometryAsOnePhoto(words) : words;
    if (!singlePhotoWords || /^(?:it|make it|put|give|match)$/iu.test(singlePhotoWords)) continue;
    if (localCompilerServesWords(singlePhotoWords, geometry)) {
      directParts.push(singlePhotoWords);
    } else {
      // Words handed to the image engine keep what the person typed, never everyday rewrites meant for local readers.
      const partKey = stripConversationalEdgesV1(part);
      let engineWords = singlePhotoWords;
      for (let i = literalCursor; i < literalParts.length; i++) {
        const mapped = repairedLiteralParts[i]!;
        if (mapped.length === 1 && mapped[0] === partKey) {
          literalCursor = i + 1;
          let origClause = stripSetFramingWords(literalParts[i]!);
          if (strippedBackgroundSuffix) {
            const origBg = /\s+(on (?:a )?[a-z -]+?(?: backgrounds?| backdrops?)?)$/iu.exec(origClause);
            if (origBg) origClause = origClause.slice(0, origBg.index).replace(/^(?:put|place|set) it$/iu, '').trim();
          }
          if (origClause) engineWords = origClause;
          break;
        }
      }
      engineParts.push(engineWords);
    }
  }

  if (frameSize && backgroundFill?.transparent) {
    engineParts.push(SET_FRAMING_COPY.transparentFraming);
    frameSize = undefined;
  }
  if ((framingRequested || frameSize) && !backgroundFill?.transparent) {
    backgroundFill = Object.freeze({
      ...(backgroundFill ?? {
        rgb: [255, 255, 255] as const, hex: '#ffffff', label: SET_FRAMING_COPY.existingBackground,
        transparent: false, shadow: 'keep' as const, preserveBackground: true,
      }),
      frameSubject: true,
      frameToShorterSide: true,
      margin: frameMargin ?? 0.1,
      ...(squareFrame ? { frameShape: 'square' as const } : {}),
      ...(frameSize ? { frameSize } : {}),
    });
  } else if (framingRequested) {
    engineParts.push(SET_FRAMING_COPY.transparentFraming);
  }

  // Upgrade brightness matching to full set tone-matching when combined with studio white consistency.
  if (backgroundFill?.frameSubject && toneMatch === 'brightness' && mentionsConsistent) {
    toneMatch = 'full';
  }

  // Each clause already has its own amount. A comma avoids implying new coordination after dropping set framing.
  const directAdjustmentWords = directParts.length > 0 ? directParts.join(', ') : null;
  const engineStepWords = engineParts.length > 0 ? engineParts.join(', ') : null;

  if (!backgroundFill && toneMatch === 'none' && !referenceLook && !directAdjustmentWords && !engineStepWords) {
    return null;
  }

  const summaryBits: string[] = [];
  if (frameSize) summaryBits.push(dimensionText(frameSize.width, frameSize.height));
  if (backgroundFill?.frameSubject && framingRequested) summaryBits.push(SET_FRAMING_COPY.summary(squareFrame, Math.round((1 - 2 * backgroundFill.margin) * 100)));
  if (backgroundFill && !backgroundFill.preserveBackground) {
    summaryBits.push(backgroundFill.transparent ? 'Transparent cutout' : `${backgroundFill.label} background`);
  }
  if (toneMatch === 'full') summaryBits.push('matched brightness & balance');
  else if (toneMatch === 'brightness') summaryBits.push('matched brightness');
  if (referenceLook) {
    summaryBits.push(referenceLook.extraWords ? `matched ${referenceLook.extraWords}` : 'matched to reference');
  }
  if (directAdjustmentWords) {
    // The drafts' title drops the stand-in "it": "crop it square" reads "Crop square".
    summaryBits.push(withoutPurpose(directAdjustmentWords).replace(/^make it\s+/iu, '').replace(/\s+it\b/giu, ''));
  }
  if (engineStepWords && summaryBits.length === 0) {
    summaryBits.push(engineStepWords);
  }

  const excludeCurrentPhoto = options.hasOpenDocument !== false && EXCLUDE_CURRENT_PHOTO_RE.test(repaired);
  return Object.freeze({
    originalText: rawText.trim(),
    summaryLabel: summaryBits.join(' · ') || rawText.trim(),
    scope,
    subjectFilter,
    backgroundFill,
    toneMatch,
    ...(toneScope ? { toneScope } : {}),
    referenceLook,
    directAdjustmentWords,
    engineStepWords,
    ...(excludeCurrentPhoto ? { excludeCurrentPhoto: true } : {}),
  });
}
