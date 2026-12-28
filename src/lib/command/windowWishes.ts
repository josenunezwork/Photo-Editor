import type { PaletteCommand } from '@/lib/command/commandPaletteCore';

/** "Make a collage", "turn these into a calendar", "I'd like a wall calendar". "Make the calendar brighter" and "it looks like a film" want none. */
const aNew = (thing: string): string => `\\b(?:make|create|design|build|print|need|want|(?:would|['’]d) (?:like|love)|into|as)(?: (?:me|us|it|them|this|these|my (?:photos?|pictures?)))?(?: into)? an? (?:(?!(?:of|with|on|in|like|from|for|and)\\b)[\\p{L}\\d-]+ ){0,3}${thing}`;
const SHAPE = '(?:square|tall|wide|portrait|landscape|upright|vertical|horizontal|story|stories|post|reel|banner|\\d{1,2}:\\d{1,2})(?: (?:one|version|format|size|shape|post))?';
const PHOTOS = '(?:photos|pictures|pics|images|ones|shots)';

/** The window for each wish, by its id. A row works only while the menu calls that command a window a person opens (`opensWindow`). */
const WINDOW_FOR: readonly (readonly [string, RegExp])[] = ([
  ['editor.image.same-in-another-size', `\\b(?:an? |one |both |as )(?:an? )?${SHAPE}(?:,| and| &| plus| as well as) (?:also )?(?:an? |one )?${SHAPE}\\b|\\bin (?:another|a different|other|different|several|two|three) (?:sizes?|formats?|shapes?)\\b`],
  ['editor.file.new-from-photos', `${aNew('collage')}\\b|\\b(?:make|put|place|arrange|combine|join|show|set)\\b[^.!?]*\\b${PHOTOS}\\b[^.!?]*\\b(?:next to each other|side by side|beside each other|(?:in|on|into) one (?:photo|picture|image|page|frame))\\b`],
  ['editor.file.new-calendar', `${aNew('calendar')}\\b`],
  ['editor.file.new-photo-mosaic', `${aNew('photo mosaic')}\\b|\\bmosaic (?:made )?(?:up |out )?(?:of|from|with) (?:[\\p{L}\\d]+ ){0,4}${PHOTOS}\\b`],
  ['editor.file.make-a-film', `${aNew('(?:video|film|movie|slide ?show)')}\\b(?! (?:game|camera|look|poster|still|style|strip|scene|star|grain|roll|cover))`],
  ['editor.file.new-from-design', `\\b(?:from|with|use|using|pick|choose) (?:an?|one of (?:your|the)) (?:[\\p{L}-]+ ){0,2}(?:templates?|designs)\\b`],
  ['editor.edit.give-edit', `\\b(?:same|this|these)(?: (?:edits?|look|changes?|settings|adjustments|thing))? (?:to|on|for|with) (?:all )?(?:(?:of )?(?:the|my|our) )?(?:other|others|rest of (?:the|my|our)|remaining)(?: \\p{L}+)?(?: ${PHOTOS})?\\b`],
] as const).map(([id, words]) => [id, new RegExp(words, 'iu')]);
const ONLY_ASKS_WHAT = /^(?:what(?:['’]?s| is| are)|why|who|when)\b/iu;

/**
 * The windows of this app that answer a wish and that no program may open: a collage, a calendar, a film. Ask shows them as a
 * button; the person's press opens the window, and nothing happens before it (docs/adr/2160-ask-shows-a-free-tool-before-the-paid-way-and-the-windows.md).
 */
export function windowsWishedFor(commands: readonly PaletteCommand[], sentence: string): PaletteCommand[] {
  if (ONLY_ASKS_WHAT.test(sentence.trim())) return [];
  return WINDOW_FOR.flatMap(([id, words]) => (words.test(sentence) ? commands.filter(command => command.id === id && command.opensWindow === true && command.enabled) : []));
}
