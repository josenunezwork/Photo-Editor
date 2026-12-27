/** Paste to Other Photos for a program: from one open photo to others by their numbers, without the clipboard a person filled. */
import { copyAdjustmentsOf } from '@/lib/effect/copiedAdjustments';
import type { EditorCommandParameters } from '@/lib/automation/recipe/editorCommands';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { measuredForPhoto, pasteInto, photoInTab } from './pasteAdjustments';
import { PASTE_ADJUSTMENTS_COPY as COPY, PASTE_REFUSAL_TEXT } from './pasteAdjustmentsCopy';

type Actions = Pick<CanvasActions, 'measurePhoto' | 'refreshTabPictures'> | null;
const refused = (reason: string) => ({ code: 'run-no-op', reason, status: 'no-op' } as const);

/** `to` as numbers from 1, in their order and each once; a sentence when it names no photo. */
function numbersOf(to: string, from: number, count: number): readonly number[] | string {
  const all = Array.from({ length: count }, (_, at) => at + 1).filter((number) => number !== from);
  if (to.trim().toLowerCase() === 'all') return all.length > 0 ? all : 'No other photo is open.';
  const numbers = to.split(',').map((part) => Number(part.trim()));
  if (numbers.some((number) => !Number.isInteger(number) || number < 1 || number > count)) return `Give "all" or the numbers of open photos with commas, such as "2,3". There are ${count.toString()} open.`;
  const others = [...new Set(numbers)].filter((number) => number !== from);
  return others.length > 0 ? others : 'These are the adjustments of that photo itself. Give the numbers of other photos.';
}

async function pasteByNumber({ from, to }: { readonly from: number; readonly to: string }, actions: Actions): Promise<unknown> {
  const { busy, tabs, transitioning } = useDocumentTabsStore.getState();
  if (busy || transitioning) return refused(COPY.waitForTab);
  const source = tabs[from - 1], document = source && photoInTab(source);
  if (!document) return refused(`There is no open photo ${from.toString()}: ${tabs.length.toString()} are open, and their numbers are in the status.`);
  const numbers = numbersOf(to, from, tabs.length);
  if (typeof numbers === 'string') return refused(numbers);
  const copied = copyAdjustmentsOf(document);
  // What was made for one part or place of a photo would cover the whole of the next; a person ticks that in the window.
  const items = copied?.items.filter(({ bound, measuredBy }) => bound === null || (bound === 'measured' && measuredBy)) ?? [];
  const stays = [...(copied?.items.filter((item) => !items.includes(item)).map(({ label }) => label) ?? []), ...(copied?.leftBehind ?? [])];
  if (items.length === 0) return refused(stays.length > 0 ? `These belong to one part or place of photo ${from.toString()} and stay there: ${stays.join(', ')}.` : COPY.nothingToCopy);
  const isMeasured = items.some(({ measuredBy }) => measuredBy);
  const photos: { readonly number: number; readonly name: string; readonly result: string }[] = [], changed: string[] = [];
  for (const number of numbers) {
    const tab = tabs[number - 1]!, own = isMeasured ? await measuredForPhoto(tab, items, null, actions?.measurePhoto).catch(() => null) : items;
    let result: string;
    try {
      const step = own ? pasteInto(tab, own, null) : 'unread' as const;
      result = typeof step === 'string' ? PASTE_REFUSAL_TEXT[step] : 'done';
    } catch { result = PASTE_REFUSAL_TEXT.changed; }
    if (result === 'done') changed.push(tab.id);
    photos.push({ number, name: tab.displayTitle ?? tab.title, result });
  }
  if (changed.length === 0) return refused(photos.map(({ name, result }) => `${name}: ${result}`).join('. '));
  void actions?.refreshTabPictures?.(changed);
  return { adjustments: items.map(({ label }) => label), photos, sideEffect: 'other-photos', status: 'applied', ...(stays.length > 0 ? { stayed: stays } : {}) };
}

export const runPasteByNumber = (parameters: EditorCommandParameters, actions: Actions): Promise<unknown> =>
  pasteByNumber(parameters as EditorCommandParameters & { from: number; to: string }, actions);
