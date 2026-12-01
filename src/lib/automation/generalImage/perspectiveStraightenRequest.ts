import { stripConversationalEdgesV1 } from '@/lib/command/requestNormalizer';
import { dimensionText } from '@/lib/shell/copyFormat';

export const PERSPECTIVE_STRAIGHTEN_COPY = {
  draft: (width: number, height: number) => `Straightened verticals and cropped to ${dimensionText(width, height)} using the original photo.`,
  unavailable: 'I couldn’t find enough tilted vertical lines that agree. I left the photo as it was.',
  scope: 'Perspective straightening crops the whole photo. Clear the selection or ask for it on its own.',
};

const ALIGN = /^(?:straighten|align|level|make|set)\b/u;
const VERTICALS = /\b(?:verticals|vertical (?:lines|(?:(?:shelf|door|wall) )?edges)|leaning (?:walls|shelves|doors|buildings)|(?:walls|shelves|doors|buildings)\b.*\b(?:upright|plumb|vertical|stand straight))\b/u;
const FIX = /^(?:straighten|fix|correct|adjust|reduce|undo)\s+(?:(?:the|this|that|vertical|camera|wide-angle|(?:photo|image)'s)\s+)*(?:keyston(?:e|ing)|perspective)\b/u;
const ANOTHER_ACTION = /\b(?:and|then|also|but|before|after)\s+(?:please\s+)?(?:crop|extend|fill|frame|resize|upscale|remove|add|replace|paint|retouch|brighten|darken|change|recolou?r|keep|straighten|rotate|make|fix|adjust|correct)\b/u;
const EXCLUDED = /\b(?:without cropping|no cropping|no crop|do not crop|don[’']t crop|keep (?:the )?(?:frame|framing|dimensions|size)|fill (?:the )?(?:corners|edges))\b|\d+\s*(?:°|(?:degrees?|px|pixels?)\b)/u;
const PROTECTED = /\b(?:except|only|protect|preserv(?:e|ing))\b|\b(?:without|do not|don't)\s+(?:chang|touch|mov|distort|remov)\w*\b|\b(?:keep(?:ing)?|leav(?:e|ing))\b.*\bunchanged\b/u;

export function readPerspectiveStraightenRequest(text: string): 'crop' | 'unsupported-scope' | null {
  const words = stripConversationalEdgesV1(text).replace(/\s+and crop (?:cleanly )?(?:with no blank corners|to avoid blank corners)$/u, '');
  if (!(ALIGN.test(words) && VERTICALS.test(words)) && !FIX.test(words)) return null;
  return /[;,.!?]/u.test(words) || ANOTHER_ACTION.test(words) || EXCLUDED.test(words) || PROTECTED.test(words)
    ? 'unsupported-scope' : 'crop';
}
