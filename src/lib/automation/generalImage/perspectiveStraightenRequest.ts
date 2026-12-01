import { stripConversationalEdgesV1 } from '@/lib/command/requestNormalizer';
import { MAX_PROJECT_DIMENSION } from '@/lib/dimensions';
import { dimensionText } from '@/lib/shell/copyFormat';
import type { Layer, LayerProgram } from './layerProgramTypes';

export type PerspectiveCompoundRequest =
  | Readonly<{ kind: 'tone'; position: 'pre' | 'post' }>
  | Readonly<{ kind: 'output-crop'; width: number; height: number }>;

export const PERSPECTIVE_STRAIGHTEN_COPY = {
  draft: (width: number, height: number) => `Straightened verticals and cropped to ${dimensionText(width, height)} using the original photo.`,
  unavailable: 'I couldn’t find enough tilted vertical lines that agree. I left the photo as it was.',
  outputUnavailable: 'I couldn’t make a clean perspective crop at that size. I left the photo as it was.',
  scope: 'Perspective straightening crops the whole photo. Clear the selection or ask for it on its own.',
  plannerRequired: 'This combination needs the image engine’s planner. Start with a model allowance to draft both edits.',
};

const ALIGN = /^(?:straighten|align|level|make|set)\b/u;
const VERTICALS = /\b(?:verticals|vertical (?:lines|(?:(?:shelf|door|wall) )?edges)|leaning (?:walls|shelves|doors|buildings)|(?:walls|shelves|doors|buildings)\b.*\b(?:upright|plumb|vertical|stand straight))\b/u;
const FIX = /^(?:straighten|fix|correct|adjust|reduce|undo)\s+(?:(?:the|this|that|vertical|camera|wide-angle|(?:photo|image)'s)\s+)*(?:keyston(?:e|ing)|perspective)\b/u;
const ANOTHER_ACTION = /\b(?:and|then|also|but|before|after)\s+(?:please\s+)?(?:(?:slightly|gently)\s+)?(?:crop|extend|fill|frame|resize|upscale|remove|add|replace|paint|retouch|brighten|darken|change|recolou?r|keep|straighten|rotate|make|fix|adjust|correct|raise|increase|reduce|lower|lift)\b/u;
const COORDINATED_TARGET = /\b(walls?|shelf|shelves|doors?|buildings?|windows?|edges?|lines?|left|right) and (?=(?:the )?(?:walls?|shelf|shelves|doors?|buildings?|windows?|edges?|lines?|left|right)\b)/gu;
const EXCLUDED = /\b(?:without cropping|no cropping|no crop|do not crop|don[’']t crop|keep (?:the )?(?:frame|framing|dimensions|size)|fill (?:the )?(?:corners|edges))\b|\d+\s*(?:°|(?:degrees?|px|pixels?)\b)/u;
const PROTECTED = /\b(?:except|only|protect|preserv(?:e|ing))\b|\b(?:without|do not|don't)\s+(?:chang|touch|mov|distort|remov)\w*\b|\b(?:keep(?:ing)?|leav(?:e|ing))\b.*\bunchanged\b/u;
const COMPOUND_SEPARATOR = /,\s*(?:and (?:then )?|then )?|[;.!?]\s+|\s+(?:and (?:then |also )?|then )(?=(?:please\s+)?(?:(?:slightly|gently)\s+)?(?:straighten|align|level|make|set|fix|correct|adjust|reduce|undo|crop|brighten|darken|raise|increase|lower|lift)\b)/u;
const CONSTRAINT = /\b(?:but|keep|retain|leave|without|selection|selected|marked (?:area|region)|do not|don't|no)\b/u;
const CLEAN_CROP_SUFFIX = /\s+and crop (?:cleanly )?(?:with no blank corners|to avoid blank corners)$/u;
// A description of the existing tilt can follow the request without adding a second edit.
const TILT_REASON = /(?:,\s*(?:because )?| because )(?:the|my|our|this|these) (?:[\p{L}'-]+ ){1,8}(?:(?:is|are|looks?|appear(?:s)?) (?:(?:slightly|visibly) )?(?:leaning|tilted|slanted|crooked|not straight)|lean(?:s)?|slant(?:s)?)(?: (?:inward|outward|to the (?:left|right)))?$/u;
const WHOLE_PHOTO_TONE = /^(?:(?:slightly |gently )?(?:brighten|darken)(?: (?:it|(?:the |this )?(?:whole |entire )?(?:photo|image)))?|(?:raise|increase|reduce|lower|lift) (?:the )?(?:overall )?(?:brightness|exposure|contrast|shadows|highlights))(?: (?:a little|slightly))?$/u;
const OUTPUT_CROP = /^crop(?: (?:it|(?:the |this )?(?:photo|image)))? to (\d{1,5})\s*[×x]\s*(\d{1,5})(?:\s*(?:px|pixels?))?$/u;

const explicitPerspective = (text: string) => (ALIGN.test(text) && VERTICALS.test(text)) || FIX.test(text);
const blocked = (text: string) => EXCLUDED.test(text) || PROTECTED.test(text) || CONSTRAINT.test(text) || ANOTHER_ACTION.test(text);
// After separating supported edits, an unexplained connector can hide an unsupported action inside the geometry clause.
const geometryScopeBlocked = (text: string) => blocked(text)
  || /\b(?:and|then|also|plus|as well as|followed by)\b/u.test(text.replace(COORDINATED_TARGET, '$1 '));

export function readPerspectiveStraightenRequest(text: string): 'crop' | 'unsupported-scope' | PerspectiveCompoundRequest | null {
  const words = stripConversationalEdgesV1(text).replace(CLEAN_CROP_SUFFIX, '');
  const edit = words.replace(TILT_REASON, reason => blocked(reason) ? reason : '');
  const clauses = edit.split(COMPOUND_SEPARATOR).map(clause => clause.replace(/^please\s+/u, ''));
  const geometryIndex = clauses.findIndex(explicitPerspective);
  if (geometryIndex < 0 && !explicitPerspective(words)) return null;
  if (clauses.length === 1) {
    return /[;,.!?]/u.test(edit) || blocked(words) || geometryScopeBlocked(edit) ? 'unsupported-scope' : 'crop';
  }
  if (clauses.length !== 2 || geometryIndex < 0) return 'unsupported-scope';
  const geometry = clauses[geometryIndex]!;
  if (geometryScopeBlocked(geometry)) return 'unsupported-scope';
  const second = clauses[1 - geometryIndex]!;
  if (WHOLE_PHOTO_TONE.test(second)) return { kind: 'tone', position: geometryIndex === 0 ? 'post' : 'pre' };
  const crop = geometryIndex === 0 ? OUTPUT_CROP.exec(second) : null;
  const width = Number(crop?.[1]), height = Number(crop?.[2]);
  if (width > 0 && height > 0 && Math.max(width, height) <= MAX_PROJECT_DIMENSION) return { kind: 'output-crop', width, height };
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
