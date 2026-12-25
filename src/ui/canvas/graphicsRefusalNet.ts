import { TextureRefusedError } from '@/engine/gl/textureRefusedError';
import { hasLiveRasterGesture, rollBackLiveRasterGesture, useEditorStore } from '@/state/editorStore';
import { graphicsMemoryNotice, graphicsRefusalWasTold } from '@/state/graphicsMemoryNotice';

/**
 * The last stop for a full graphics card. Whatever tool met the refusal, a stroke under the pointer goes back to the
 * photo as it was, and the person reads one sentence; an error already told is not told again. Nothing here is a fault
 * in the program, so none of it reaches the console. A lost context has a notice of its own.
 */
export function installGraphicsRefusalNet(contextIsLost: () => boolean): () => void {
  const settle = (event: Event, error: unknown) => {
    if (!(error instanceof TextureRefusedError)) return;
    event.preventDefault();
    const live = hasLiveRasterGesture();
    if (live) rollBackLiveRasterGesture();
    if (graphicsRefusalWasTold(error) || contextIsLost()) return;
    useEditorStore.setState({ historyMemoryWarning: graphicsMemoryNotice(error, live ? 'edit' : 'other') });
  };
  const onError = (event: ErrorEvent) => settle(event, event.error);
  const onRejection = (event: PromiseRejectionEvent) => settle(event, event.reason);
  window.addEventListener('error', onError);
  window.addEventListener('unhandledrejection', onRejection);
  return () => {
    window.removeEventListener('error', onError);
    window.removeEventListener('unhandledrejection', onRejection);
  };
}
