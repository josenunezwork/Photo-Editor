import { useEffect } from 'react';

import { preloadHealWasm } from '@/tools/paint/heal';

/** Starts the lazy heal.wasm load as soon as the Healing Brush is the active tool (idempotent, deduped promise). */
export function useHealWasmPreload(activeTool: string): void {
  useEffect(() => {
    if (activeTool === 'heal') void preloadHealWasm();
  }, [activeTool]);
}
