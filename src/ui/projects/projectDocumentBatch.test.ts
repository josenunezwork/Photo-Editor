import { describe, expect, it } from 'vitest';

import { projectDocumentFailureMessage } from './projectDocumentBatch';
import { PROJECT_DOCUMENT_SELECTION_COPY } from './projectDetailCopy';

describe('project document failure copy', () => {
  it('does not show exceptions or string errors in batch outcomes', () => {
    for (const error of [new Error('IndexedDB worker 409 /private/photo.png'), 'raw failure', null]) {
      expect(projectDocumentFailureMessage(error)).toBe(PROJECT_DOCUMENT_SELECTION_COPY.mutationFailed);
    }
  });
});
