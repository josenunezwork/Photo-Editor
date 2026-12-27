import { isRecord } from '@/lib/guards';

const MAX_PROVIDER_REDACTION_DEPTH = 12;

function isStatusLayerSummaryList(value: unknown): boolean {
  return Array.isArray(value) && value.length > 0 && value.every((entry) => (
    isRecord(entry)
    && typeof entry.number === 'number'
    && typeof entry.chosen === 'boolean'
    && typeof entry.name === 'string'
  ));
}

function isStatusLikeRecord(value: Record<string, unknown>): boolean {
  return 'hasDocument' in value
    || 'activeLayer' in value
    || ('document' in value && ('structure' in value || 'history' in value || 'viewport' in value || 'layers' in value));
}

/**
 * Removes local-only status fields (`layers`, `openPhotos`, `history.latestSteps`, `activeLayer.adjustments`) at any
 * depth before status JSON leaves the device to an online provider. Local
 * callers through `window.gimpshopAutomation.getStatus()` keep the full object.
 */
export function stripLocalOnlyStatusForProvider(
  value: unknown,
  depth = 0,
  ancestors = new Set<object>(),
): unknown {
  if (depth > MAX_PROVIDER_REDACTION_DEPTH || value === null || typeof value !== 'object') return value;
  if (ancestors.has(value)) return value;
  ancestors.add(value);
  try {
    if (Array.isArray(value)) {
      return value.map((entry) => stripLocalOnlyStatusForProvider(entry, depth + 1, ancestors));
    }
    if (!isRecord(value)) return value;
    const statusLike = isStatusLikeRecord(value);
    const next: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value)) {
      if (key === 'openPhotos' || key === 'latestSteps') continue;
      if (key === 'layers' && (statusLike || isStatusLayerSummaryList(entry))) continue;
      if (key === 'activeLayer' && isRecord(entry) && 'adjustments' in entry) {
        const { adjustments: _adjustments, ...restLayer } = entry;
        next[key] = stripLocalOnlyStatusForProvider(restLayer, depth + 1, ancestors);
        continue;
      }
      next[key] = stripLocalOnlyStatusForProvider(entry, depth + 1, ancestors);
    }
    return next;
  } finally {
    ancestors.delete(value);
  }
}
