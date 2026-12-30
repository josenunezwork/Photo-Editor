/** Words that go from the bar into the box of the Ask panel. Nothing is sent by it: that is the panel's own Send, with its own price. */
import { openAskEntry, openHubProjectAskEntry } from '@/lib/shell/askEntryRouting';
import { publishAskWorkspaceDraft } from '@/lib/shell/askWorkspaceDraft';
import { useProgramBoxWindow } from '@/lib/shell/programBoxWindowState';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';

import { ASK_FACE_COPY as COPY } from './askFaceCopy';

/** Words nobody sent go back to where they can be sent. Other words that stand in the box meanwhile stay: then the menu's bar opens with these. */
export function giveBackUnsaid(words: string): void {
  useProgramBoxWindow.getState().added?.back();
  if (publishAskWorkspaceDraft(words) !== 'published') useProgramBoxWindow.setState({ unsaid: words });
}

/** Opens the panel with these words, which this time are its own to answer. In words: why not. */
export function giveToEarlierAsk(words: string): string | null {
  if (publishAskWorkspaceDraft(words) !== 'published') return COPY.boxFull;
  useProgramBoxWindow.getState().added?.back();
  useProgramBoxWindow.setState({ wantsEarlier: true });
  const projectId = useEditorStore.getState().hubOpen ? useLibraryStore.getState().hubProjectId : null;
  if (projectId !== null) openHubProjectAskEntry(true, projectId); else openAskEntry(true);
  let frames = 0;
  const focus = (): void => { const box = document.querySelector<HTMLElement>('[data-ask-composer="true"]'); if (box && !box.closest('[inert], [hidden]')) box.focus({ preventScroll: true }); else if ((frames += 1) < 90) requestAnimationFrame(focus); };
  requestAnimationFrame(focus);
  return null;
}
