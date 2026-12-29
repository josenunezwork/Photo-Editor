import { useEffect, useState } from 'react';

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
    void import('@/ui/projects/batch-export-review-lazy/catalogueQuickExport').then(async next => {
      await next.settleOldExportSettings();
      loaded = next;
      if (active) setModule(next);
    }, () => undefined);
    return () => { active = false; };
  }, [module, wanted]);
  return module;
}
