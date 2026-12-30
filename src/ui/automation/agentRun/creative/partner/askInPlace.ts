import { useEditorStore } from '@/state/editorStore';
import { openCleanPage } from '@/lib/shell/cleanPageState';
import type { InPlaceWish, PhotoTurn } from '@/lib/automation/agent/creativePartner/inPlaceWishes';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { isRecord } from '@/lib/guards';

export const NOTHING_TO_DROP = 'No draft is open, so there is nothing to put away. The photo is as it was.';
const COPY = {
  page: 'Clean Up a Page is open. Check the four corners, then press Keep.',
  selecting: 'Looking for it on this device…',
  selected: (what: string) => `Selected ${what}.`,
  took: (noun: string, but: boolean) => but
    ? `Selected everything but the main subject. If that is not the ${noun}, press Undo and draw around it.`
    : `Selected the main subject. If that is not the ${noun}, press Undo and draw around it.`,
  ring: (noun: string) => `Finding the ${noun} by its name needs the object finder, which is not on this device yet. Draw a ring around the ${noun} instead, and its edge is found.`,
  several: (noun: string) => `I am not sure which part is the ${noun}. Draw a ring around it, and its edge is found.`,
  failed: 'Nothing was selected. The photo is as it was.',
  turned: { left: 'Turned a quarter to the left.', right: 'Turned a quarter to the right.', half: 'Turned upside down.', horizontal: 'Mirrored, left to right.', vertical: 'Mirrored, top to bottom.' } satisfies Record<PhotoTurn, string>,
  notTurned: 'The photo was not turned. It is as it was.',
} as const;

const reasonOf = (said: unknown): string => isRecord(said) && typeof said.reason === 'string' ? said.reason : COPY.failed;
const isApplied = (said: unknown): boolean => isRecord(said) && said.status === 'applied';

/** The Lasso as Circle Region: the person draws around the thing, and its edge is looked for inside the ring. */
function takeRing(): void {
  const editor = useEditorStore.getState();
  editor.setActiveTool('lasso');
  editor.updateToolOptions({ lassoMode: 'ring-assist' });
}

/** Whether a layer over the photo goes by that name, so that the words mean the layer. The photo itself is named after its file. */
export const namesALayer = (noun: string | null): boolean => noun !== null
  && (useEditorStore.getState().document?.layers.slice(1).some(({ name }) => name.toLowerCase().split(/[^\p{L}\p{N}]+/u).includes(noun)) ?? false);

/** Carries the wish out and answers with what Ask says of it. Nothing is sent, and a selection is one step of History. */
export async function carryOutInPlace(wish: InPlaceWish, actions: CanvasActions | null, say: (line: string, /** The photo itself is another one now. */ isChanged?: boolean) => void): Promise<void> {
  if (wish.kind === 'page') { openCleanPage(); say(COPY.page); return; }
  if (wish.kind === 'turn') {
    const { flipDocument, rotateDocument } = useEditorStore.getState(), { how } = wish;
    // Without a result it was refused, and the canvas has said why.
    const done = await Promise.resolve(how === 'horizontal' || how === 'vertical' ? flipDocument(how) : rotateDocument(how === 'half' ? how : how === 'right')).catch(() => undefined);
    if (done) say(COPY.turned[how], true); else say(COPY.notTurned);
    return;
  }
  if (!actions) { say(COPY.failed); return; }
  say(COPY.selecting);
  const { but, noun, what } = wish;
  try {
    if (what === 'sky') {
      const { runLookCommand } = await import('@/ui/canvas/look-commands-lazy/lookCommands');
      const said = await runLookCommand('select-sky', { mode: 'replace', turned: but }, actions);
      say(isApplied(said) ? COPY.selected(but ? 'everything but the sky' : 'the sky') : reasonOf(said));
      return;
    }
    if (what === 'thing' && noun) {
      const { findNamedThing } = await import('./namedThing');
      const found = await findNamedThing();
      if (found === 'selected') { say(COPY.took(noun, false)); return; }
      takeRing();
      say(found === 'no-finder' ? COPY.ring(noun) : COPY.several(noun));
      return;
    }
    const said = await actions.openLocalSegmentationSelection(but ? 'background' : 'subject', 'replace', false);
    say(!isApplied(said) ? reasonOf(said) : noun ? COPY.took(noun, but) : COPY.selected(but ? 'everything but the main subject' : 'the main subject'));
  } catch { say(COPY.failed); }
}
