import { expect, it } from 'vitest';
import { estimateDocumentMemoryBytes } from '@/lib/document/documentStats';
import { estimateDocumentRetainedBytes } from '@/lib/document/documentTabs';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';

it('counts one source once when multiple layers reference it', () => {
  const first = createRasterLayer({ name: 'First', width: 1, height: 1 });
  const second = createRasterLayer({ name: 'Second', width: 1, height: 1 });
  first.smartObject = { version: 1, name: 'Preview', originalSourceId: 'embedded-shared' };
  second.smartObject = { version: 1, name: 'Preview', originalSourceId: 'embedded-shared' };
  const document = createDocument({ name: 'Test', width: 1, height: 1, layers: [first, second], originalEmbeddedSources: { 'embedded-shared': new Blob([new Uint8Array(3)]) } });
  const retained = estimateDocumentRetainedBytes(document);
  const memory = estimateDocumentMemoryBytes(document);
  document.originalEmbeddedSources = { 'embedded-shared': new Blob([new Uint8Array(10)]) };
  expect(estimateDocumentRetainedBytes(document) - retained).toBe(7);
  expect(estimateDocumentMemoryBytes(document) - memory).toBe(7);
});
