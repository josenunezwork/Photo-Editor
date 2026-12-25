import { getHubOpenTransitionFrame } from '@/lib/shell/hubOpenTransition';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';

/** An opening that starts now would be refused, because another tab is loading. */
export function tabsAreBusy(): boolean {
  const { busy, transitioning } = useDocumentTabsStore.getState();
  return busy || transitioning;
}

/**
 * The hub closes before the photo opened from it is painted; until then the person still sees the start screen, and a
 * drop is made on it. A frame with a document's id covers a change of tabs instead.
 */
export function startScreenShows(): boolean {
  const arriving = getHubOpenTransitionFrame();
  return useEditorStore.getState().hubOpen || (arriving !== null && arriving.documentId === undefined);
}

/** Files dropped on the start screen while a photo opens. They touch no open document: `inOpeningTurn` holds them. */
export function dropWaitsItsTurn(event: Event): boolean {
  return event.type === 'drop' && startScreenShows() && Array.from((event as DragEvent).dataTransfer?.types ?? []).includes('Files');
}

const POLL_MS = 100;

async function untilTabsAreIdle(): Promise<void> {
  while (tabsAreBusy()) await new Promise<void>((resolve) => { setTimeout(resolve, POLL_MS); });
}

let last: Promise<void> | null = null;

/**
 * Opens dropped files one drop after another, since a second opening beside a running one is refused. With nothing
 * before it, `open` starts in this same call, not a tick later.
 */
export function inOpeningTurn(open: () => Promise<void>): Promise<void> {
  const turn = last || tabsAreBusy() ? (last ?? Promise.resolve()).then(untilTabsAreIdle).then(open) : open();
  const settled: Promise<void> = turn.then(() => undefined, () => undefined).then(() => { if (last === settled) last = null; });
  last = settled;
  return turn;
}
