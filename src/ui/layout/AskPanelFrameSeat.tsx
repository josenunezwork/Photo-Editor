import { Suspense } from 'react';

import { registerEditorEntryWarmup } from '@/lib/shell/hubOpenTransition';
import { editingTools, importEditorChrome } from './editorChromeImport';
import { retryableSurface } from './LazySurfaceBoundary';

const Frame = retryableSurface(async () => ({ default: (await importEditorChrome()).AskPanelFrame }), 'Ask', 'corner', false, { group: editingTools });

registerEditorEntryWarmup(() => { void Frame.preload(); });

/** Holds Ask's column beside a photo until Ask opens there; empty only while the editor's own bars are still loading. */
export function AskPanelFrameSeat({ onClose }: { readonly onClose: () => void }) {
  return <Suspense fallback={<div aria-hidden="true" style={{ gridColumn: 4 }} />}><Frame onClose={onClose} /></Suspense>;
}
