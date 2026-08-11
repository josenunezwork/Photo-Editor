import { describe, expect, it, vi } from 'vitest';

import { createDocument } from '@/model/Document';

import { readPixelOnlyDocumentOutput, type PixelOutputPurpose } from './pixelOutput';

const outputs: readonly PixelOutputPurpose[] = [
  'export',
  'flatten',
  'library-flattened-snapshot',
  'bounded-composite-snapshot',
  'history-thumbnail',
  'agent-observation-preview',
  'clipboard-copy',
  'editor-composite-readback',
  'inter-document-composite-copy',
];

describe('pixel-only document output boundary', () => {
  it.each(outputs)('%s reads the compositor result unchanged for an annotated document', (purpose) => {
    const document = createDocument({
      annotations: [{ id: 'note', x: 1, y: 1, text: 'magenta overlay sentinel', createdAt: 1 }],
      height: 1,
      name: 'Annotated pixels',
      width: 2,
    });
    const pixels = { width: 2, height: 1, data: new Uint8Array([4, 5, 6, 255, 7, 8, 9, 255]) };
    const readComposite = vi.fn(() => pixels);

    const output = readPixelOnlyDocumentOutput(purpose, document, readComposite);

    expect(readComposite).toHaveBeenCalledWith(document);
    expect(output).toBe(pixels);
    expect(Array.from(output.data)).toEqual([4, 5, 6, 255, 7, 8, 9, 255]);
  });
});
