import { noteStepOrigin } from '@/lib/history/stepOrigins';
import { useEditorStore } from '@/state/editorStore';

/** Notes what each new step added, against the document as the step before it left it. */
export function watchStepOrigins(): () => void {
  let { history, document } = useEditorStore.getState();
  return useEditorStore.subscribe((state) => {
    if (state.document?.id !== document?.id) {
      ({ history, document } = state);
      return;
    }
    if (state.history === history) return;
    if (document && state.document) noteStepOrigin(history, state.history, document, state.document);
    ({ history, document } = state);
  });
}
