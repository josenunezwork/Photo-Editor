import { useEffect } from 'react';

import { loadCanvasEditing, preloadHealWasm } from '@/ui/canvas/lazyCanvasEditing';

/** Starts the lazy heal.wasm load as soon as the Healing Brush is the active tool (idempotent, deduped promise). */
export function useHealWasmPreload(activeTool: string): void {
  useEffect(() => {
    // The tool can be Heal before a photo is open. A failed load says so when the photo opens.
    if (activeTool === 'heal') void loadCanvasEditing().then(() => preloadHealWasm(), () => undefined);
  }, [activeTool]);
}
