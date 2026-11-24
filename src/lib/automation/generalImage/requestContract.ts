import { isGeneralImageGlassContentsIntent } from './glassContentsIntent';
import { parseGeneralImageUpscaleRequest } from './upscale';

const FAMILIES = ['glass', 'composite', 'background', 'framing', 'badge', 'overlay', 'surface-text', 'upscale', 'recolor'] as const;

export type GeneralImagePreservationFamily = typeof FAMILIES[number];

export interface GeneralImageRequestContract {
  readonly families: readonly GeneralImagePreservationFamily[];
  readonly targetSize: Readonly<{ width: number; height: number }> | null;
  readonly replacesBackground: boolean;
  readonly protected: readonly string[];
}

type SizeFamily = 'framing' | 'upscale' | 'background';

const REMOVE = /\b(?:remove|erase|delete|strip|wipe|clear)\b/iu;
const BADGE = /\b(?:logos?|badges?|seals?|stickers?|emblems?|brand\s+marks?)\b/iu;
const OVERLAY = /\b(?:text|lettering|words?|letters?|promo(?:tional)?|watermarks?|overlays?|captions?|typography)\b/iu;
const SURFACE_TEXT = /\b(?:engravings?|(?:original|printed|painted|embossed|engraved|etched)\s+(?:text|lettering|numbers?))\b|^(?:all\s+)?(?:the\s+)?(?:text|lettering|words?|letters?|numbers?)\s+(?:from|on|off)\s+(?:the |this |that )?(?:(?:front|back|left|right|upper|lower|locker|cabinet|mailbox|product)\s+){0,3}(?:doors?|panels?|plates?|faces?|painted surfaces?)\b/iu;
const QUOTED_TEXT = /[“"][^”"]+[”"]/u;
const BACKGROUND_CHANGE = /\b(?:remove|erase|delete|strip|clear|replace|swap|change|replacing)\s+((?:(?!\b(?:from|on|in|over|across|against|off|around|outside|behind|overlapping)\b)[\w-]+\s+){0,7})(?:background|backdrop)\b/iu;
const SUBJECT_ISOLATION = /\b(?:cut\s+out|isolate)\s+(?:the |this |these |it\b)|\b(?:show|put|place|set|composite)\b[^.!?;]{0,100}\b(?:on|against)\s+(?:an?\s+|the\s+)?(?:(?:clean|pure|plain|solid|opaque|transparent|neutral)\s+)*(?:white|black|transparent|[^ .]+\s+(?:background|backdrop))\b/iu;
const FRAMING = /\b(?:crop|recrop|reframe|framing|straighten|canvas|padding|margins|(?:frame|fit|cent(?:er|re))\s+(?:the|it|this|these|all|every|in|into|on|to))\b/iu;
const UPSCALE = /\b(?:upscale|upscaling|enlarge|enlarging|super[- ]?res(?:olve|olution)?|higher[- ]resolution|high[- ]res)\b/iu;
const SIZE = /\b(\d{1,9})\s*[×x]\s*(\d{1,9})\b/iu;
const SIZE_DIRECTIVE = /\b(?:make|output|export|deliver|use|resize|render)\b/iu;
const COMPOSITE = /\b(?:sit\s+in\s+the\s+room|pasted\s+onto\s+the\s+floor|touch\s+the\s+floor|on\s+the\s+floor|floor\s+(?:contact\s+)?shadows?|contact\s+shadows?|ground(?:ed|ing)?\s+(?:in|on|to)\s+the\s+(?:room|floor|scene)|badly\s+photoshopped|look\s+like\s+one\s+real\s+photo|cut[- ]?out\s+edges?)\b/iu;
const RECOLOR_COLOR = '(?:dark\\s+|light\\s+|deep\\s+|bright\\s+|matte\\s+|glossy\\s+|satin\\s+|navy\\s+|royal\\s+|forest\\s+|hunter\\s+|slate\\s+|charcoal\\s+)?(?:(?:red|blue|green|yellow|orange|purple|violet|pink|black|white|grey|gray|tan|beige|brown|bronze|silver|gold|navy|teal|maroon|burgundy|olive|cream|ivory)\\b|#[0-9a-f]{6}\\b)';
const RECOLOR = new RegExp(
  `\\b(?:recolou?r|change\\s+(?:the\\s+)?colou?r|repaint)\\b|\\b(?:make|turn)\\s+(?:this|the)\\s+(?:(?!(?:on|against|in|background|backdrop)\\b)[\\w-]+\\s+){1,6}(?:(?:read\\s+as|into|to)\\s+)?${RECOLOR_COLOR}(?=\\s*(?:$|[,.;!?]|#[0-9a-f]{6}\\b|(?:with|without|while|instead|and|but|please)\\b))`,
  'iu',
);
const PROTECTION = /^(?:(?:keep|keeping|leave|leaving|preserve|preserving|retain|retaining|protect)\s+|(?:without|avoid)\s+(?:changing|altering|touching|affecting|inventing)\s+|(?:do not|don['’]t|never)\s+(?:change|modify|alter|touch|affect|invent)\s+)(.+)/iu;
const NEGATED = /^(?:(?:do not|don['’]t|never)\s+|no\s+(?:need\s+to\s+)?|without\s+|avoid\s+)/iu;
const CLAUSE_SEPARATOR = /[.!?;]+(?=\s|$)\s*|\n+|(?:,\s*|\s+(?:and|but|then|while)\s+|\s+)(?=(?:without|while)\s)|(?:,\s*(?:(?:and|but|then)\s+)?|\s+(?:and|but|then)\s+)(?=(?:remove|erase|delete|strip|wipe|clear|crop|recrop|reframe|frame|fit|straighten|center|centre|upscale|enlarge|resize|isolate|replace|swap|recolou?r|repaint|make|keep|keeping|leave|leaving|preserve|preserving|retain|retaining|protect|avoid|do not|don['’]t|never)\s)/iu;

function removalTarget(text: string): string | undefined {
  const match = REMOVE.exec(text);
  return match ? text.slice(match.index + match[0].length).trim() : undefined;
}

export function requestContract(goal: string, directions: readonly string[] = []): GeneralImageRequestContract {
  const families = new Set<GeneralImagePreservationFamily>();
  const protectedDetails = new Set<string>();
  let targetSize: GeneralImageRequestContract['targetSize'] = null;
  let sizeFamily: SizeFamily | null = null;
  for (const instruction of [goal, ...directions]) {
    const standaloneUpscale = parseGeneralImageUpscaleRequest(instruction);
    const clauses = instruction.split(CLAUSE_SEPARATOR);
    for (const part of clauses) {
      const clause = part.trim().replace(/^(?:(?:please|actually|while)[, ]+)+/iu, '');
      const protection = PROTECTION.exec(clause)?.[1]?.replace(/[.!?;]+$/u, '');
      if (protection) {
        protectedDetails.add(protection);
        if (/^(?:the |this |current |original |existing )*(?:background|backdrop)(?:\s+(?:as is|unchanged|intact|the same|as it is))?$/iu.test(protection)) families.delete('background');
        continue;
      }

      const negated = NEGATED.test(clause);
      const edit = clause.replace(NEGATED, '');
      const framing = FRAMING.test(edit);
      const size = SIZE.exec(edit);
      const upscale = UPSCALE.test(edit) || !framing && standaloneUpscale !== null && size !== null;
      const requestedSize = size && (framing || upscale || SIZE_DIRECTIVE.test(edit) || /^\d/u.test(edit));
      const target = removalTarget(edit);
      const surfaceText = target !== undefined && SURFACE_TEXT.test(target);
      const background = BACKGROUND_CHANGE.test(edit) || SUBJECT_ISOLATION.test(edit);
      const dimensionFamily: SizeFamily = upscale ? 'upscale' : framing ? 'framing' : background ? 'background' : sizeFamily ?? 'framing';
      const matches: readonly [GeneralImagePreservationFamily, boolean][] = [
        ['glass', isGeneralImageGlassContentsIntent(edit)],
        ['composite', COMPOSITE.test(edit)],
        ['background', background],
        ['framing', framing || Boolean(requestedSize && dimensionFamily === 'framing')],
        ['badge', target !== undefined && BADGE.test(target)],
        ['overlay', target !== undefined && !surfaceText && (OVERLAY.test(target) || QUOTED_TEXT.test(target) && !BADGE.test(target))],
        ['surface-text', surfaceText],
        ['upscale', upscale],
        ['recolor', RECOLOR.test(edit) && !background],
      ];
      for (const [family, matchesClause] of matches) {
        if (!matchesClause) continue;
        if (negated) families.delete(family);
        else families.add(family);
      }
      if (requestedSize && !negated) {
        const width = Number(size[1]), height = Number(size[2]);
        if (width > 0 && height > 0) {
          targetSize = { width, height };
          sizeFamily = dimensionFamily;
        }
      }
      if (negated && (framing || upscale || background) && dimensionFamily === sizeFamily) {
        targetSize = null;
        sizeFamily = null;
      }
    }
  }

  const replacesBackground = families.has('background');
  if (replacesBackground) families.delete('overlay');
  return { families: FAMILIES.filter(family => families.has(family)), targetSize, replacesBackground, protected: [...protectedDetails] };
}
