import type { ShowNotification } from '@/lib/platform/notifications';
import type { Document } from '@/model/Document';

import { showMissingAreaNotice } from './hooks/missingAreaNotice';

/**
 * Installs a restored recovery document the way a normal open does: `install` is the editor's
 * `setLoadedDocument`, which fits and centres the photo (or arms the first fit until the canvas
 * is measured). The checkpoint's stored viewport is pan for a canvas box that no longer exists,
 * so it is not re-applied.
 */
export function installRecoveredDocument<TDocument extends Pick<Document, 'id' | 'layers'>, TOptions>(
  document: TDocument,
  options: TOptions,
  steps: {
    readonly install: (document: TDocument, options: TOptions) => void;
    readonly link: (documentId: string) => void;
    readonly showToast: ShowNotification;
  },
): void {
  steps.install(document, options);
  steps.link(document.id);
  showMissingAreaNotice(document, document.id, steps.showToast);
}
