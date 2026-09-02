import { describe, expect, it } from 'vitest';

import { estimateAgentCanvasCapability } from '@/lib/automation/agent/execution/agentCanvasCapability';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';

function document() {
  const layer = createRasterLayer({ id: 'layer-1', name: 'Layer', width: 64, height: 64 });
  return createDocument({ id: 'document-1', name: 'Document', width: 64, height: 64, layers: [layer], activeLayerId: layer.id });
}

describe('Canvas Agent capability bridge contract', () => {
  it('admits only a bounded closed resize request on a healthy renderer', () => {
    expect(estimateAgentCanvasCapability({
      action: { kind: 'resize-canvas', width: 128, height: 96 },
      contextLost: false,
      document: document(),
      maxTextureSize: 4096,
      precision: 'uint8',
    })).toMatchObject({ allowed: true, reason: 'allowed' });
  });

  it('fails closed for context loss and unrecognized action shapes', () => {
    const current = document();
    expect(estimateAgentCanvasCapability({
      action: { kind: 'resize-canvas', width: 128, height: 96 },
      contextLost: true,
      document: current,
      maxTextureSize: 4096,
      precision: 'uint8',
    })).toEqual({ allowed: false, estimatedBytes: null, reason: 'context-lost' });
    expect(estimateAgentCanvasCapability({
      action: { kind: 'freeform-command', width: 128, height: 96 },
      contextLost: false,
      document: current,
      maxTextureSize: 4096,
      precision: 'uint8',
    })).toEqual({ allowed: false, estimatedBytes: null, reason: 'invalid-input' });
  });
});
