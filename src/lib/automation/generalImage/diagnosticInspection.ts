import type { GeneralImageInspectionRect } from './types';

/** Original-map inspection supplies its matching source crop; unrelated views need a separate request. */
export function generalImageDiagnosticInspectionShape(
  views: readonly Readonly<{ assetId: string; rect: GeneralImageInspectionRect }>[],
  sourceAssetId: string,
): boolean {
  const maps = views.filter(view => view.assetId.startsWith('diagnostic-'));
  if (maps.length === 0) return true;
  if (maps.length !== 1 || views.length > 2) return false;
  const map = maps[0]!;
  return views.every(view => view === map || view.assetId === sourceAssetId
    && view.rect.x === map.rect.x && view.rect.y === map.rect.y
    && view.rect.width === map.rect.width && view.rect.height === map.rect.height);
}
