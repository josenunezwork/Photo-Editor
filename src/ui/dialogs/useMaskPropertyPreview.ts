import { useEffect, useRef, useState } from 'react';

import type { MaskProperties } from '@/lib/layer/maskProperties';
import type { Document } from '@/model/Document';
import { createId } from '@/model/Layer';
import { useOptionalCanvasActions } from '@/ui/canvas/CanvasActionsContext';

import { usePhotoSheetPreviewHold } from './usePhotoSheetPreviewHold';

/**
 * Shows a mask's changed feather or density on the photo while its dialog is open, writing nothing. `patch` null shows
 * the photo as it is.
 * Where the photo cannot carry the change, the dialog's own picture serves.
 */
export function useMaskPropertyPreview(source: Document, layerId: string, patch: MaskProperties | null): void {
  usePhotoSheetPreviewHold();
  const show = useOptionalCanvasActions()?.previewTransientDocument;
  const [ownerToken] = useState(() => createId('mask-property-preview'));
  const lease = useRef<string | null>(null);
  const key = JSON.stringify(patch);

  useEffect(() => {
    if (!show) return;
    const change = JSON.parse(key) as MaskProperties | null;
    if (!change) {
      if (lease.current) show({ kind: 'clear', leaseToken: lease.current, ownerToken });
      lease.current = null;
      return;
    }
    const layers = source.layers.map((layer) => (layer.id === layerId ? { ...layer, maskProperties: { ...layer.maskProperties, ...change } } : layer));
    const result = show({
      affectedEffectNodeIds: [], kind: 'show', ownerToken,
      presentation: { announceCleared: '', announceShown: '', previewAtViewport: true, visualLabel: '' },
      previewDocument: { ...source, layers }, sourceDocument: source,
    });
    lease.current = result.code === 'shown' ? result.leaseToken : null;
  }, [key, layerId, ownerToken, show, source]);

  useEffect(() => () => {
    if (lease.current) show?.({ kind: 'clear', leaseToken: lease.current, ownerToken });
    lease.current = null;
  }, [ownerToken, show]);
}
