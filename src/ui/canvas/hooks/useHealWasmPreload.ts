import { useEffect } from 'react';

import { loadCanvasEditing, preloadHealScratchRepair, preloadHealWasm } from '@/ui/canvas/lazyCanvasEditing';

/** Starts the lazy loads of the Healing Brush, heal.wasm and the repair of a whole stroke, as soon as it is the active tool (both idempotent). */
export function useHealWasmPreload(activeTool: string): void {
  useEffect(() => {
    // The tool can be Heal before a photo is open. A failed load says so when the photo opens.
    if (activeTool === 'heal') void loadCanvasEditing().then(() => Promise.all([preloadHealWasm(), preloadHealScratchRepair()]), () => undefined);
  }, [activeTool]);
}
