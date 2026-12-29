import { useEffect, useReducer, useState } from 'react';

type QuickExportModule = typeof import('@/ui/projects/batch-export-review-lazy/catalogueQuickExport');

let loaded: QuickExportModule | null = null;

/**
 * The band's one-click export code, loaded only once the band offers an export (ADR 0148 keeps export settings
 * and naming out of the Projects chunk). Null until it loads; the band shows its dialog button meanwhile.
 */
export function useCatalogueQuickExport(wanted: boolean): QuickExportModule | null {
  const [module, setModule] = useState<QuickExportModule | null>(loaded);
  useEffect(() => {
    if (!wanted || module) return;
    let active = true;
    void import('@/ui/projects/batch-export-review-lazy/catalogueQuickExport').then(next => {
      loaded = next;
      if (active) setModule(next);
    }, () => undefined);
    return () => { active = false; };
  }, [module, wanted]);
  const [, redraw] = useReducer((count: number) => count + 1, 0);
  // The band's words are read while it draws; another window or "Use These" can change what they say.
  useEffect(() => wanted && module ? module.watchProjectExportSettings(redraw) : undefined, [module, wanted]);
  return module;
}
