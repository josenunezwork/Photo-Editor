import { stripConversationalEdgesV1 } from '@/lib/command/requestNormalizer';
import { MAX_PROJECT_DIMENSION } from '@/lib/dimensions';
import { dimensionText } from '@/lib/shell/copyFormat';
import type { Layer, LayerProgram } from './layerProgramTypes';

export type PerspectiveCompoundRequest =
  | Readonly<{ kind: 'tone'; position: 'pre' | 'post' }>
  | Readonly<{ kind: 'output-crop'; width: number; height: number }>;

export const PERSPECTIVE_STRAIGHTEN_COPY = {
  draft: (width: number, height: number) => `Straightened verticals and cropped to ${dimensionText(width, height)} using the original photo.`,
  fullViewDraft: (width: number, height: number) => `Straightened verticals and kept the full photo on a ${dimensionText(width, height)} canvas with transparent padding.`,
  fullViewChoice: 'Keeping the full photo after straightening needs room for transparent padding. Can I enlarge the canvas, or would you prefer a clean crop?',
  fullViewTooLarge: 'The straightened photo would need a canvas larger than the editor supports. I left the photo as it was.',
  fullViewScope: 'Keeping the full photo after straightening changes the whole canvas. Clear the selection or ask for it on its own.',
  unavailable: 'I couldn’t find enough tilted vertical lines that agree. I left the photo as it was.',
  outputUnavailable: 'I couldn’t make a clean perspective crop at that size. I left the photo as it was.',
  scope: 'Perspective straightening crops the whole photo. Clear the selection or ask for it on its own.',
  unsupportedCombination: 'I can combine perspective straightening with one crop size or one whole-photo tone change.',
  plannerRequired: 'This combination needs the image engine’s planner. Start with a model allowance to draft both edits.',
};

const ALIGN = /^(?:straighten|align|level|make|set)\b/u;
const VERTICALS = /\b(?:verticals|vertical (?:lines|(?:(?:shelf|door|wall) )?edges)|leaning (?:walls|shelves|doors|buildings)|(?:walls|shelves|doors|buildings)\b.*\b(?:upright|plumb|vertical|stand straight))\b/u;
const FIX_OPENING = String.raw`(?:straighten|fix|correct|adjust|reduce|undo)\s+(?:(?:the|this|that|vertical|camera|wide-angle|(?:photo|image)'s)\s+)*(?:keyston(?:e|ing)|perspective)\b`;
const FIX = new RegExp(`^${FIX_OPENING}`, 'u');
const ANOTHER_ACTION = /\b(?:and|then|also|but|before|after)\s+(?:please\s+)?(?:(?:slightly|gently)\s+)?(?:crop|extend|fill|frame|resize|upscale|remove|add|replace|paint|retouch|brighten|darken|change|recolou?r|keep|straighten|rotate|make|fix|adjust|correct|raise|increase|reduce|lower|lift)\b/u;
const COORDINATED_TARGET = /\b(walls?|shelf|shelves|doors?|buildings?|windows?|edges?|lines?|left|right) and (?=(?:the )?(?:walls?|shelf|shelves|doors?|buildings?|windows?|edges?|lines?|left|right)\b)/gu;
const EXCLUDED = /\b(?:without cropping|no cropping|no crop|do not crop|don[’']t crop|keep (?:the )?(?:frame|framing|dimensions|size)|fill (?:the )?(?:corners|edges))\b|\d+\s*(?:°|(?:degrees?|px|pixels?)\b)/u;
const PROTECTED = /\b(?:except|only|protect|preserv(?:e|ing))\b|\b(?:without|do not|don't)\s+(?:chang|touch|mov|distort|remov)\w*\b|\b(?:keep(?:ing)?|leav(?:e|ing))\b.*\bunchanged\b/u;
const COMPOUND_SEPARATOR = /,\s*(?:and (?:then )?|then )?|[;.!?]\s+|\s+(?:and (?:then |also )?|then )(?=(?:please\s+)?(?:(?:slightly|gently)\s+)?(?:straighten|align|level|make|set|fix|correct|adjust|reduce|undo|crop|brighten|darken|raise|increase|lower|lift|keep|take out|trim|cut|remove)\b)/u;
const CONSTRAINT = /\b(?:but|keep|retain|leave|without|selection|selected|marked (?:area|region)|do not|don't|no)\b/u;
const CLEAN_CROP_SUFFIX = /\s+and crop (?:cleanly )?(?:with no blank corners|to avoid blank corners)$/u;
const FULL_VIEW = /\b(?:without cropping|(?:with )?no (?:cropping|crop)|(?:do not|don't) crop(?: anything)?|(?:while )?(?:keep(?:ing)?|retain(?:ing)?|preserv(?:e|ing)) (?:the )?(?:full (?:photo|image|frame|field of view)|whole (?:photo|image)|entire (?:photo|image|field of view)))\b/u;
const TRANSPARENT_ROOM = /(?:(?:with|using|allow|use|add) transparent (?:padding|corners)(?: if needed)?|(?:leave|keep) (?:the )?corners transparent|transparent (?:padding|corners) (?:is|are) (?:fine|okay|ok|allowed)|(?:you can |you may |it's (?:fine|okay|ok) to )?(?:enlarge|expand|extend) (?:the )?canvas(?: if needed)?|a larger canvas is (?:fine|okay|ok|allowed))/u;
const FIXED_FRAME = /(?:(?:keep|retain|preserve) (?:the )?(?:(?:same|original|current|existing) )?(?:frame|framing|dimensions|canvas size|size|aspect ratio)(?: unchanged)?|(?:without|do not|don't) (?:resizing|enlarging|expanding|resize|enlarge|expand) (?:the )?canvas|no (?:canvas enlargement|blank corners|transparent (?:padding|corners))(?: allowed)?)/u;
const VIEW_SUFFIX = new RegExp(`(?:[,.!?;]\\s*|\\s+)(?:(?:and|but)\\s+)?(?:(?<full>${FULL_VIEW.source})|(?<padding>${TRANSPARENT_ROOM.source})|(?<fixed>${FIXED_FRAME.source}))$`, 'u');
const FULL_VIEW_EXTRA_ACTION = /\b(?:and|then|also|but|before|after|while)\s+(?:please\s+)?(?:blur|sharpen|smooth|erase|mask|export|save|show|avoid|shift|flip|mirror|zoom|desaturate|saturate)\b/u;
// A description of the existing tilt can follow the request without adding a second edit.
const TILT_REASON = /(?:,\s*(?:because )?| because )(?:the|my|our|this|these) (?:[\p{L}'-]+ ){1,8}(?:(?:is|are|looks?|appear(?:s)?) (?:(?:slightly|visibly) )?(?:leaning|tilted|slanted|crooked|not straight)|lean(?:s)?|slant(?:s)?)(?: (?:inward|outward|to the (?:left|right)))?$/u;
const WHOLE_PHOTO_TONE = /^(?:(?:slightly |gently )?(?:brighten|darken)(?: (?:it|(?:the |this )?(?:whole |entire )?(?:photo|image)))?|(?:raise|increase|reduce|lower|lift) (?:the )?(?:overall )?(?:brightness|exposure|contrast|shadows|highlights))(?: (?:a little|slightly))?$/u;
const OUTPUT_CROP = /^crop(?: (?:it|(?:the |this )?(?:photo|image)))? to (\d{1,5})\s*[×x]\s*(\d{1,5})(?:\s*(?:px|pixels?))?(?: for the (?:catalogue|catalog|listing|website|shop|store|product page))?$/u;
const KEEP_IN_FRAME = /^keep ([\p{L}\p{N}' -]+) (?:in frame|in view|visible)$/u;
const TRIM_CROP_EDGES = /^(?:take out|trim|cut|remove) the (?:excess|extra|empty) ([\p{L}\p{N}' -]+) (?:at|on|around) the (?:edges|sides)$/u;

// A face-geometry request ("make the front face perfectly rectangular") names a product face, never the photo or its frame.
const FACE_WORD = String.raw`(?!(?:photo|image|picture|shot|canvas|crop|frame|face|panel|the|this|its|a|an)\b)[\p{L}'-]+`;
const FACE_TARGET = String.raw`(?:(?:front|side|top) face|(?:(?:front|side|top|door) )?panel|(?:front |side )?door|front(?: of (?:the |this |its )?${FACE_WORD}(?: ${FACE_WORD})?)?)`;
const FACE_SHAPE = String.raw`(?:rectangular|(?:square|face|dead|straight|head)[- ]on)`;
const FACE_GEOMETRY = new RegExp(String.raw`(?<!(?:\bnot|\bnever|n't)\s+)\b(?:make|get|turn) (?:(?:the|its|this|that|their) )?(?:${FACE_WORD} )?${FACE_TARGET} (?:(?:look|appear) )?(?:(?:perfectly|fully|completely|truly|also|too) )?${FACE_SHAPE}(?=$|[,;.!?]|\s+(?:and|too|also|as well|please|so|for|like|while|but|with)\b)`, 'u');

// A perspective fix whose purpose clause names a face shape ("correct the perspective so the front face is dead-on").
const FACE_PURPOSE = new RegExp(String.raw`(?:^|[,;.!?]\s+|\b(?:and|then|also)\s+)(?:please\s+)?${FIX_OPENING},? (?:so(?: that)?|until) (?:(?:the|its|this|that|their) )?(?:${FACE_WORD} )?${FACE_TARGET} (?:is|looks|appears) (?:(?:perfectly|fully|completely) )?${FACE_SHAPE}(?=$|[,;.!?]|\s+(?:and|too|also|as well|please|for|like|while|but|with)\b)`, 'u');
const readsFaceGeometry = (normalized: string) => FACE_GEOMETRY.test(normalized) || FACE_PURPOSE.test(normalized);

/** True when the words ask to square up a product face, which only the planner can do with perspective on its menu. */
export const readsPerspectiveFaceGeometry = (text: string): boolean => readsFaceGeometry(stripConversationalEdgesV1(text));

const explicitPerspective = (text: string) => (ALIGN.test(text) && VERTICALS.test(text)) || FIX.test(text);
const blocked = (text: string) => EXCLUDED.test(text) || PROTECTED.test(text) || CONSTRAINT.test(text) || ANOTHER_ACTION.test(text);
// After separating supported edits, an unexplained connector can hide an unsupported action inside the geometry clause.
const geometryScopeBlocked = (text: string) => blocked(text)
  || /\b(?:and|then|also|plus|as well as|followed by)\b/u.test(text.replace(COORDINATED_TARGET, '$1 '));

function isCropConstraint(clause: string): boolean {
  const target = (KEEP_IN_FRAME.exec(clause) ?? TRIM_CROP_EDGES.exec(clause))?.[1];
  return !!target && !blocked(target) && !FULL_VIEW_EXTRA_ACTION.test(target)
    && !/\b(?:then|also|plus|as well as|followed by|while|before|after|if|unless|so that)\b/u.test(target);
}

export function readPerspectiveStraightenRequest(text: string): 'crop' | 'full-view' | 'full-view-choice' | 'unsupported-scope' | PerspectiveCompoundRequest | null {
  const normalized = stripConversationalEdgesV1(text);
  // The deterministic straightener fixes verticals only, so a face-shape purpose goes to the planner.
  if (FACE_PURPOSE.test(normalized)) return 'unsupported-scope';
  const words = normalized.replace(CLEAN_CROP_SUFFIX, '');
  const edit = words.replace(TILT_REASON, reason => blocked(reason) ? reason : '');
  const clauses = edit.split(COMPOUND_SEPARATOR).map(clause => clause.replace(/^please\s+/u, ''));
  const geometryIndex = clauses.findIndex(explicitPerspective);
  // The deterministic straightener fixes verticals only, so a face-geometry request goes to the planner.
  if (geometryIndex < 0 && !explicitPerspective(words)) return FACE_GEOMETRY.test(normalized) ? 'unsupported-scope' : null;
  if (FULL_VIEW.test(normalized)) {
    let geometry = normalized;
    let full = false, padding = false, fixed = false;
    for (let suffix = VIEW_SUFFIX.exec(geometry); suffix; suffix = VIEW_SUFFIX.exec(geometry)) {
      full ||= !!suffix.groups?.full;
      padding ||= !!suffix.groups?.padding;
      fixed ||= !!suffix.groups?.fixed;
      geometry = geometry.slice(0, suffix.index).trimEnd();
    }
    geometry = geometry.replace(TILT_REASON, reason => blocked(reason) ? reason : '');
    if (!full || !explicitPerspective(geometry) || /[;,.!?]/u.test(geometry) || geometryScopeBlocked(geometry)
      || FULL_VIEW_EXTRA_ACTION.test(geometry)) return 'unsupported-scope';
    return padding && !fixed ? 'full-view' : 'full-view-choice';
  }
  if (clauses.length === 1) {
    return /[;,.!?]/u.test(edit) || blocked(words) || geometryScopeBlocked(edit) ? 'unsupported-scope' : 'crop';
  }
  if (geometryIndex < 0) return 'unsupported-scope';
  const geometry = clauses[geometryIndex]!;
  if (geometryScopeBlocked(geometry)) return 'unsupported-scope';
  if (clauses.length === 2 && WHOLE_PHOTO_TONE.test(clauses[1 - geometryIndex]!)) {
    return { kind: 'tone', position: geometryIndex === 0 ? 'post' : 'pre' };
  }
  if (geometryIndex !== 0) return 'unsupported-scope';
  const afterGeometry = clauses.slice(1);
  const cropIndex = afterGeometry.findIndex(clause => OUTPUT_CROP.test(clause));
  const crop = cropIndex < 0 ? null : OUTPUT_CROP.exec(afterGeometry[cropIndex]!);
  const width = Number(crop?.[1]), height = Number(crop?.[2]);
  if (width > 0 && height > 0 && Math.max(width, height) <= MAX_PROJECT_DIMENSION
    && afterGeometry.every((clause, index) => index === cropIndex || isCropConstraint(clause))) {
    return { kind: 'output-crop', width, height };
  }
  return 'unsupported-scope';
}

export function isPerspectiveToneLayer(layer: Layer): boolean {
  return layer.kind === 'adjust' && !layer.protect && 'part' in layer.where && layer.where.part === 'whole-photo'
    && (layer.node.type === 'exposure' || layer.node.type === 'brightness-contrast' || layer.node.type === 'shadows-highlights');
}

export function perspectiveProgramScopeAllowed(program: Pick<LayerProgram, 'queries' | 'pre' | 'reframe' | 'post'>): boolean {
  return program.reframe?.kind !== 'perspective' || (!program.queries.length
    && (!program.reframe.width || (!program.pre.length && !program.post.length))
    && program.pre.every(isPerspectiveToneLayer) && program.post.every(isPerspectiveToneLayer));
}
