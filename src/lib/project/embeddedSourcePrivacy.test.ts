import { expect, it } from 'vitest';
import { buildAgentDocumentGraphV1 } from '@/lib/automation/agent/agentDocumentGraph';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';

it('does not expose embedded source bytes or IDs in the provider document graph', async () => {
  const layer = createRasterLayer({ id: 'private-layer', name: 'Layer', width: 1, height: 1 });
  layer.smartObject = { version: 1, name: 'private-name', originalSourceId: 'embedded-private' };
  const document = createDocument({ name: 'Private', width: 1, height: 1, layers: [layer], originalEmbeddedSources: { 'embedded-private': new Blob(['private-source-payload']) } });
  const graph = await buildAgentDocumentGraphV1(document);
  expect(graph).not.toBeNull();
  expect(JSON.stringify(graph)).not.toMatch(/private-source-payload|embedded-private|private-name/);
});
