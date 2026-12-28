import type { PaletteCommand } from '@/lib/command/commandPaletteCore';
import { commandKnowsAWord } from '@/lib/command/commandSentence';
import { asksForNewPicture } from '@/lib/automation/generalImage/newPictureRequest';
import { imageEngineFallbackKind } from '@/lib/command/imageEngineFallbackKind';
import { readBareWish } from './bareWish';
import { catalogId, readShares } from '@/lib/command/learned/learnedCommands';

/** Set on 200 wishes strangers wrote; 60 others, sealed before, were the proof. */
const LIMITS = {
  /** The first three jobs hold this much together, and a new picture is at most half as likely as the first. */
  together: 0.3, picture: 0.5,
  /** Less will do for a job whose own word stands in the message, as long as a new picture is no likelier. */
  named: 0.1, namedInStory: 0.03,
  /** A second or third button has this part of the first one's share. */
  near: 0.15, least: 0.03, asGood: 0.5,
  /** So likely, in a message with a story, that a button found for a scrap of it was found by its sound: Keyboard Shortcuts for "can you help me?". */
  clearly: 0.5,
};
const FORBIDS = /^(?:(?:please|no|nope),? )?(?:don['’´]?t|do not|never|not|no|without|stop|leave|keep)\b/iu;
const WRITTEN = '(?:["“”][^"“”]+["“”]|(?:an? |the )?\\d[\\d.,:/]*)';
/** "Change the 5000 to a 4509", "replace the top with “May the 4th”": the reader knows no words that only this photo holds. */
const REWRITES = new RegExp(`\\b(?:chang(?:e|ing)|replac(?:e|ing)|swap(?:ping)?|correct(?:ing)?)\\b[^.!?]*?(?:${WRITTEN} (?:to|with|into|for|by) ${WRITTEN}|\\b(?:to|with|into|by) ["“”][^"“”]+["“”])`, 'iu');

/**
 * Asked last, when nothing else answered and only the paid card or "I can't" is left: the tools of this app that come closest
 * to the wish, or none. They stand before the paid way and never in its place, so a guess costs a person nothing but a look.
 */
export function nearestFreeTools(commands: readonly PaletteCommand[], sentence: string): PaletteCommand[] {
  return readNearest(commands, sentence).map(({ command }) => command);
}

/** The same for a message that got buttons: only what somebody clearly asks for in it, and none of `offered` is. */
export function clearlyMeantInstead(commands: readonly PaletteCommand[], sentence: string, offered: readonly PaletteCommand[]): PaletteCommand[] {
  const { asks, words } = readBareWish(sentence), [heard] = offered;
  if (!asks || !heard) return [];
  const found = readNearest(commands, sentence), [first] = found;
  // Without a text layer the words are the photo's own.
  const isMisheard = words !== null && isForTheAppOnly(catalogId(heard), sentence) || !heard.enabled && catalogId(heard) === 'editor.layer.change-text';
  return first && (isMisheard || first.share >= LIMITS.clearly && !offered.includes(first.command)) ? found.map(({ command }) => command) : [];
}

/** "Can anyone bring it back to how it looked?" sounds like Undo, and "make it bigger" like Zoom In, until the story around it is read as well. */
const isForTheAppOnly = (id: string, story: string): boolean => /^editor\.(?:(?:view|window|help)\.|edit\.(?:undo|redo|step-)\b)/u.test(id) && !readShares(story).some(one => one.id === id && one.share >= LIMITS.named);

/** The story hides the wish and also explains it, so both are read and count the same. */
function weigh(sentence: string) {
  const { asks, words } = readBareWish(sentence), shares = new Map<string, number>(), read = words === null ? [sentence] : [sentence, words];
  for (const said of read) for (const { id, share } of readShares(said)) shares.set(id, (shares.get(id) ?? 0) + share / read.length);
  const of = (id: string) => shares.get(id) ?? 0;
  const jobs = [...shares].filter(([id]) => !id.startsWith('none.') && !(words !== null && isForTheAppOnly(id, sentence))).sort((a, b) => b[1] - a[1]).slice(0, 3), likeliest = jobs[0]?.[1] ?? 0, picture = of('none.picture');
  return { asks, words, picture, of: (id: string) => jobs.find(job => job[0] === id)?.[1] ?? 0,
    // What no photo editor does, or what goes on from an earlier answer, is not brought nearer by a guess. "Reduce it a little" goes on from its own story.
    isElsewhere: Math.max(of('none.cannot'), readShares(sentence).find(({ id }) => id === 'none.follow-up')?.share ?? 0) > likeliest,
    isLikely: jobs.reduce((sum, [, share]) => sum + share, 0) >= LIMITS.together && picture <= likeliest * LIMITS.picture };
}

/** "Is it possible for anyone to remove the box by the circle?" is built like a question, and is a wish this app has a tool for. */
export function asksSomebodyForAJob(sentence: string): boolean {
  const { asks, words, isElsewhere, isLikely } = weigh(sentence);
  return asks && words !== null && !isElsewhere && isLikely;
}

function readNearest(commands: readonly PaletteCommand[], sentence: string): readonly Readonly<{ command: PaletteCommand; share: number }>[] {
  const { asks, words, of, picture, isElsewhere, isLikely } = weigh(sentence);
  if (FORBIDS.test(sentence.trim()) || !(asks || asksForNewPicture(sentence) || imageEngineFallbackKind(sentence) !== null)) return [];
  const rewrites = REWRITES.test(words ?? sentence) ? commands.filter(command => catalogId(command) === 'editor.edit.change-words-in-photo') : [];
  if (rewrites.length > 0) return rewrites.map(command => ({ command, share: 1 }));
  const row = commands.map(command => ({ command, share: of(catalogId(command)) })).filter(({ share }) => share > 0).sort((a, b) => b.share - a.share).slice(0, 3), [first] = row;
  if (!first || isElsewhere) return [];
  const isNamed = (command: PaletteCommand) => commandKnowsAWord(commands, command, words ?? sentence);
  const found = isLikely && (asks || isNamed(first.command)) ? row
    : row.filter(({ command, share }) => share >= (asks && words === null ? LIMITS.namedInStory : LIMITS.named) && picture <= share && isNamed(command));
  const near = found.filter(({ share }) => share >= Math.max(LIMITS.least, found[0]!.share * LIMITS.near));
  // A guess that has to be made possible first ("Select 3 to 8 photo layers") is no help behind another, nor before one as good.
  const works = near.find(({ command, share }) => command.enabled && share >= near[0]!.share * LIMITS.asGood);
  return near.filter(one => one.command.enabled || one === near[0] && !works);
}
