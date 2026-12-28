import { NAMED_TAKE_BACK_COPY } from '@/lib/command/steps/namedTakeBack';
import { useEditorStore } from '@/state/editorStore';
import { ASK_CONTROL_CLASS } from './askCopy';
import type { AskMessage } from './askPresentationTypes';

/** "Going back to the stranger also takes back Clear Sky": the press that does it. It goes when the photo has changed since. */
export function AskGoBack({ goBack, onGoBack }: Readonly<{ goBack: NonNullable<AskMessage['goBack']>; onGoBack: () => void }>) {
  const isAsSaid = useEditorStore(state => state.history.undoStack.at(-1) === goBack.top.deref());
  return isAsSaid ? <button type="button" data-ask-go-back="true" className={ASK_CONTROL_CLASS} onClick={onGoBack}>{NAMED_TAKE_BACK_COPY.goBack}</button> : null;
}
