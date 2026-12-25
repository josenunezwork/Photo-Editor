import type { ExportScope } from '@/ui/canvas/CanvasActionsContext';

/** The scope an export can really use, and what to say when the remembered one is not there. */
export function availableExportScope(
  requested: ExportScope,
  hasSelection: boolean,
  activeLayerExportable: boolean,
): { notice: string | null; scope: ExportScope } {
  if (requested === 'selection' && !hasSelection) {
    return {
      notice: 'Selection export was remembered, but this document has no active selection. Using the whole image instead.',
      scope: 'document',
    };
  }

  if (requested === 'active-layer' && !activeLayerExportable) {
    return {
      notice: 'Layer export was remembered, but no exportable layer is selected. Using the whole image instead.',
      scope: 'document',
    };
  }

  return { notice: null, scope: requested };
}
