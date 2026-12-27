/** Refusal hints, view-receipt check, and keyword-phrase ranking shared by layer-choosing commands. */
import type { AutomationEditorCommand } from '@/lib/automation/recipe/editorCommands';
import { isRecord } from '@/lib/guards';

const LAYER_KIND_REFUSAL = new RegExp(
  [
    String.raw`\bselect (?:an? )?(?:unlocked(?:,\s*unclipped)? |editable )?(?:pixel|raster|text|group|non-group|vector|shape|path|photo|picture)(?: or (?:pixel|raster|text|path))? layer\b`,
    String.raw`\bselect a layer with (?:a mask|its own pixels)\b`,
    String.raw`\bselect a layer inside it\b`,
    String.raw`\bthe selected layer is not a smart object\b`,
    String.raw`\bthis layer is not a group\b`,
    String.raw`\buse (?:fit text commands|the text fit controls) for editable text\b`,
    String.raw`\buse pixel layers for (?:fill|crop) commands\b`,
  ].join('|'),
  'i',
);

const MULTI_LAYER_REFUSAL = /\bselect (?:multiple|two or more|\d+ or more) layers\b|\bselect a layer with pixels too\b/i;

/** Select Subject found several things. A person points at one; a program says which with a box. */
const SEVERAL_THINGS = /\bmore than one product was found\b/i;

/** Names `choose-layer` or `choose-layers` when a command refuses because another layer kind or count is active. */
export function withChooseLayerHint(message: string): string {
  if (message.includes('choose-layer')) return message;
  if (SEVERAL_THINGS.test(message)) return 'More than one thing was found. Run editor.select.subject again with x, y, width and height of a box around the one you want, in pixels of the photo.';
  if (LAYER_KIND_REFUSAL.test(message)) {
    return message.replace(/\.?$/, '') + '. Use editor.layer.choose-layer with a top-down layer number (1 is the top layer).';
  }
  if (MULTI_LAYER_REFUSAL.test(message)) {
    return message.replace(/\.?$/, '') + '. Use editor.layer.choose-layers with top-down from and to layer numbers (1 is the top layer).';
  }
  return message;
}

/** True when a parameterized command that leaves the document alone (a view, or a saved file) returned its explicit completion receipt. */
export function isReceiptBesideDocument(sideEffect: string, result: unknown): boolean {
  // The same edits on other open photos: the one in front may stay as it is.
  if (sideEffect === 'reversible-edit' && isRecord(result) && result.sideEffect === 'other-photos') return result.status === 'applied' && Array.isArray(result.photos);
  return (sideEffect === 'view' || sideEffect === 'external') && isRecord(result) && result.sideEffect === sideEffect && result.status === 'applied';
}

/** Boosts exact title matches and multi-word alias phrases so queries like "select layer" surface the intended command. */
export function keywordPhraseBonus(
  command: Pick<AutomationEditorCommand, 'keywords' | 'title'>,
  tokens: readonly string[],
): number {
  const phrase = tokens.join(' ');
  const exactTitle = command.title.toLowerCase() === phrase ? 4 : 0;
  const keywords = (command.keywords ?? '').toLowerCase();
  const exactKeywordPhrase = tokens.length > 1 && ` ${keywords} `.includes(` ${phrase} `) ? 3 : 0;
  return exactTitle + exactKeywordPhrase;
}
