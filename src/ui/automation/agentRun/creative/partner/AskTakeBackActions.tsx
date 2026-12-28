import type { RefObject } from 'react';
import { NAMED_TAKE_BACK_COPY } from '@/lib/command/steps/namedTakeBack';
import { ASK_TAKE_BACK_COPY } from '@/lib/command/steps/takeBackFollowUp';
import { useEditorStore } from '@/state/editorStore';
import { ASK_QUIET_ACTION_CLASS } from './askConversationStyle';
import { ASK_CONTROL_CLASS } from './askCopy';
import { ASK_KEPT_PILL_COPY } from './askKeptPillCopy';
import type { AskMessage } from './askPresentationTypes';

interface AskBringBackProps {
  readonly onBringBack: () => void;
  readonly composerRef: RefObject<HTMLTextAreaElement | null>;
}

/** Brings the discarded draft back, unkept. */
export function AskBringBack({ onBringBack, composerRef }: AskBringBackProps) {
  return <button type="button" data-ask-bring-back="true" className={ASK_QUIET_ACTION_CLASS} onClick={event => {
    // The button leaves with the discarded turn; focus goes on to the box, never to the page.
    const owned = document.activeElement === event.currentTarget;
    onBringBack();
    if (owned) composerRef.current?.focus({ preventScroll: true });
  }}>{ASK_KEPT_PILL_COPY.bringBack}</button>;
}

/** "Going back to the stranger also takes back Clear Sky": the press that does it. It goes when the photo has changed since. */
function AskGoBack({ goBack, onGoBack }: Readonly<{ goBack: NonNullable<AskMessage['goBack']>; onGoBack: () => void }>) {
  const isAsSaid = useEditorStore(state => state.history.undoStack.at(-1) === goBack.top.deref());
  return isAsSaid ? <button type="button" data-ask-go-back="true" className={ASK_CONTROL_CLASS} onClick={onGoBack}>{NAMED_TAKE_BACK_COPY.goBack}</button> : null;
}

interface AskTakeBackActionsProps extends Omit<AskBringBackProps, 'onBringBack'> {
  readonly message: AskMessage | undefined;
  readonly onGoBack?: (() => void) | undefined;
  readonly onBringBack?: (() => void) | undefined;
}

/** What stands under Ask's answer to "undo that" or "put the stranger back". */
export function AskTakeBackActions({ message, onGoBack, onBringBack, composerRef }: AskTakeBackActionsProps) {
  if (message?.goBack && onGoBack) return <AskGoBack goBack={message.goBack} onGoBack={onGoBack} />;
  if (message?.showUndoHistory) return <button type="button" data-ask-undo-history="true" className={ASK_CONTROL_CLASS} onClick={() => useEditorStore.getState().focusPanel('history')}>{ASK_TAKE_BACK_COPY.undoHistory}</button>;
  return message?.takeBack === 'dropped-draft' && onBringBack ? <AskBringBack onBringBack={onBringBack} composerRef={composerRef} /> : null;
}
