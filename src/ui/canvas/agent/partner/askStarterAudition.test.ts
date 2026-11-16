import { describe, expect, it, vi } from 'vitest';
import type { Compositor } from '@/engine/Compositor';
import { createBlankDocument } from '@/model/Document';
import { createHistoryState } from '@/state/history';
import type { LayerResourceBridge } from '@/state/editorStore';
import type { TransientDocumentPreviewShowRequest } from '@/lib/shell/transientDocumentPreview';
import type { CreativeAssignmentGraphV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import type { CreativePartnerCandidateAdapterDependenciesV1 } from '@/ui/canvas/agent/creativePartnerCandidateAdapter';
import { createAskStarterAudition } from './askStarterAudition';

const graph: CreativeAssignmentGraphV1 = { version: 'creative-assignment-graph-v1', sourceDigest: 'a'.repeat(64), regions: [], protection: null,
  operations: [{ instanceId: 'warm', kind: 'temperature', scope: { kind: 'whole-photo' }, temperaturePermille: 200, tintPermille: 0 }] };
const presentation = { visualLabel: 'Warmer', announceShown: '', announceCleared: '' };

function fixture() {
  let document = createBlankDocument(4000, 3000);
  const history = createHistoryState();
  let shown: TransientDocumentPreviewShowRequest | null = null;
  let lease = 0;
  const preview = vi.fn<CreativePartnerCandidateAdapterDependenciesV1['previewTransientDocument']>(request => {
    if (request.kind === 'clear') {
      if (request.leaseToken !== String(lease)) return { code: 'stale' };
      shown?.onCleared?.('owner-cleared');
      shown = null;
      return { code: 'cleared' };
    }
    shown?.onCleared?.('replaced');
    shown = request;
    return { code: 'shown', leaseToken: String(++lease) };
  });
  const controller = createAskStarterAudition({
    readEnvironment: () => ({ document, history, renderer: {} as Compositor, bridge: {} as LayerResourceBridge, documentEpoch: 0, contextGeneration: 1 }),
    previewTransientDocument: preview, previewTransientResources: vi.fn(() => ({ code: 'installed' as const, installedLayerIds: [] })), markDirty: vi.fn(),
  });
  return { controller, preview, history, document: () => document, change: () => { document = createBlankDocument(4000, 3000); } };
}

describe('Ask starter render leases', () => {
  it('replaces directly and cannot clear a newer lease with an older handle', async () => {
    const f = fixture();
    const first = f.controller.show(graph, presentation);
    const second = f.controller.show(graph, presentation);
    if (first.code !== 'auditioning' || second.code !== 'auditioning') throw new Error('Expected local auditions');
    expect(first.isShowing()).toBe(false);
    expect(second.isShowing()).toBe(true);
    expect(await first.clear()).toBe('superseded');
    expect(second.isShowing()).toBe(true);
    f.controller.clear();
    expect(second.isShowing()).toBe(false);
    expect(f.history.undoStack).toHaveLength(0);
  });

  it('uses the exact source object and viewport rendering, and expires when that source changes', () => {
    const f = fixture();
    const source = f.document();
    const handle = f.controller.show(graph, presentation);
    expect(f.preview).toHaveBeenCalledWith(expect.objectContaining({ sourceDocument: source,
      presentation: { ...presentation, previewAtViewport: true } }));
    expect(source.layers[0]!.effects).toHaveLength(0);
    if (handle.code !== 'auditioning') throw new Error('Expected local audition');
    f.change();
    expect(handle.isShowing()).toBe(false);
  });

  it('refuses region authority and yields when a human comparison owns the canvas', () => {
    const f = fixture();
    expect(f.controller.show({ ...graph, operations: [{ ...graph.operations[0]!, scope: { kind: 'region', regionId: 'subject' } }] }, presentation))
      .toEqual({ code: 'refused', reason: 'unsupported' });
    expect(f.preview).not.toHaveBeenCalled();
    f.preview.mockReturnValue({ code: 'occupied' });
    expect(f.controller.show(graph, presentation)).toEqual({ code: 'refused', reason: 'busy' });
  });
});

it('uses a private mask for a light-background hover without adding History or source effects', () => {
  const f = fixture();
  const mask = { width: 2, height: 2, alpha: new Uint8Array([0, 255, 255, 0]) };
  const handle = f.controller.show(graph, presentation, mask);
  expect(handle.code).toBe('auditioning');
  const request = f.preview.mock.calls[0]![0];
  if (request.kind !== 'show') throw new Error('Expected a preview');
  expect(request.previewDocument.layers.at(-1)!.hasMask).toBe(true);
  expect(request.previewDocument.layers.at(-1)!.effects[0]!.params.temperature).toBe(.2);
  expect(f.document().layers[0]!.effects).toHaveLength(0);
  expect(f.history.undoStack).toHaveLength(0);
});
