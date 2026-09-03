import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { deriveAgentProposalPreviewDocumentV1 } from '@/lib/automation/agent/review/agentProposalPreviewDocument';
import { createAdjustmentNode } from '@/engine/ops/registry';
import { createDocument, type Document } from '@/model/Document';
import { createGroupLayer, createRasterLayer } from '@/model/Layer';
import type { AgentProposalV1 } from '@/lib/automation/agent/agentRunProtocol';
import { proposalPreviewableRequest } from '@/ui/automation/agentRun/proposal/proposalReview';

/**
 * The keyless base route, end to end from the shape the review card actually
 * builds: `proposalPreviewableRequest` maps a validated proposal onto the closed
 * previewable request, and the pure mapper derives the exact prospective
 * document from it. Nothing here executes, and nothing here touches the store.
 */

const workspaceSource = readFileSync(new URL('./AgentRunWorkspace.tsx', import.meta.url), 'utf8');

function fixture(): Document {
  const raster = createRasterLayer({ id: 'raster-layer', name: 'Photo', width: 20, height: 20 });
  const group = createGroupLayer({ id: 'group-layer', name: 'Group', width: 20, height: 20 });
  const document = createDocument({
    id: 'private-document',
    name: 'Private',
    width: 20,
    height: 20,
    layers: [raster, group],
    activeLayerId: raster.id,
  });
  document.revision = 8;
  return document;
}

function toolCall(tool: string, args: Record<string, unknown>): AgentProposalV1 {
  return { kind: 'tool-call', tool, args } as unknown as AgentProposalV1;
}

const ROUTE_MATRIX: readonly (readonly [string, (document: Document) => AgentProposalV1])[] = [
  ['manage-effect · document target · add', () => toolCall('gimpshop.manage_effect', { action: 'add', target: 'document', op: 'vibrance', params: { vibrance: 0.2 } })],
  ['manage-effect · layer target · add', () => toolCall('gimpshop.manage_effect', { action: 'add', target: 'layer', layer: 'layer-1', op: 'vibrance', params: { vibrance: 0.2 } })],
  ['manage-effect · layer target · update', () => toolCall('gimpshop.manage_effect', { action: 'update', target: 'layer', layer: 'layer-1', effectIndex: 0, op: 'vibrance', params: { vibrance: 0.45 } })],
  ['manage-effect · layer target · toggle', () => toolCall('gimpshop.manage_effect', { action: 'toggle', target: 'layer', layer: 'layer-1', effectIndex: 0, op: 'vibrance', enabled: false })],
  ['manage-effect · layer target · remove', () => toolCall('gimpshop.manage_effect', { action: 'remove', target: 'layer', layer: 'layer-1', effectIndex: 0, op: 'vibrance' })],
  ['add-adjustment · document target', () => toolCall('gimpshop.add_adjustment', { action: 'add', target: 'document', op: 'exposure', params: { exposure: 0.5 } })],
  ['add-adjustment · raster layer target', () => toolCall('gimpshop.add_adjustment', { action: 'add', target: 'layer', layer: 'layer-1', op: 'exposure', params: { exposure: 0.5 } })],
  ['add-adjustment · group layer target', () => toolCall('gimpshop.add_adjustment', { action: 'add', target: 'layer', layer: 'layer-2', op: 'exposure', params: { exposure: 0.5 } })],
  ['set-layer-properties · visibility', () => toolCall('gimpshop.set_layer_properties', { layer: 'layer-1', visible: false })],
  ['set-layer-properties · opacity', () => toolCall('gimpshop.set_layer_properties', { layer: 'layer-1', opacityBps: 4_200 })],
  ['set-layer-properties · blend mode', () => toolCall('gimpshop.set_layer_properties', { layer: 'layer-1', blendMode: 'multiply' })],
  ['set-layer-properties · combined', () => toolCall('gimpshop.set_layer_properties', { layer: 'layer-1', visible: false, opacityBps: 2_500, blendMode: 'screen' })],
];

describe('local-planner canvas route family matrix', () => {
  it.each(ROUTE_MATRIX)('derives %s from the request the review card builds', (_name, build) => {
    const document = fixture();
    document.layers[0]!.effects = [createAdjustmentNode('vibrance')];
    const request = proposalPreviewableRequest(build(document), document);

    expect(request, 'the review card offers this family a preview request').not.toBeNull();
    const derived = deriveAgentProposalPreviewDocumentV1(document, request!);

    expect(derived.code).toBe('derived');
    if (derived.code !== 'derived') return;
    expect(derived.document).not.toBe(document);
    expect(derived.document.revision).toBe(document.revision);
    // Derivation moves no active layer and installs no selection.
    expect(derived.document.activeLayerId).toBe(document.activeLayerId);
    expect(derived.document.selection).toBe(document.selection);
  });

  it('offers no request at all for a family the review card refuses', () => {
    const document = fixture();

    for (const tool of [
      'gimpshop.transform_raster_layer',
      'gimpshop.manage_selection',
      'gimpshop.resize_canvas',
      'gimpshop.apply_recipe',
      'gimpshop.add_text_layer',
      'gimpshop.manage_layer_stack',
      'gimpshop.apply_portable_look',
      'gimpshop.transform_layer',
      'gimpshop.revert_last_agent_change',
    ]) {
      expect(proposalPreviewableRequest(toolCall(tool, { layer: 'layer-1' }), document), tool).toBeNull();
    }
  });
});

describe('local-planner canvas route wiring', () => {
  it('keys on the run source the run actually ran with, never on a default or a build flag', () => {
    expect(workspaceSource).toContain("if (runSourceLive !== 'local-planner') return null;");
    // The default source is Gemini wherever the companion is compiled in, so a
    // flag- or default-derived fork would silently change provider seats.
    expect(workspaceSource).not.toContain("__LOCAL_AI_COMPANION__ ? 'local-planner'");
  });

  it('never falls back into the disposable branch when derivation refuses', () => {
    const route = workspaceSource.slice(
      workspaceSource.indexOf('const derived = deriveAgentProposalPreviewDocumentV1('),
      workspaceSource.indexOf("setCanvasReply(describe(outcome.code === 'occupied'"),
    );
    for (const banned of ['requestPreview', 'withRevertedDocumentState', 'snapshotComposite', 'executeAgent'] as const) {
      expect(route, `a refused derivation must not reach ${banned}`).not.toContain(banned);
    }
  });

  it('clears the exact frame before the unchanged approval resolver runs', () => {
    const resolver = workspaceSource.slice(
      workspaceSource.indexOf('const resolvePendingProposalReview = useCallback('),
      workspaceSource.indexOf('const awaitProposalReview = useCallback('),
    );
    expect(resolver.indexOf('clearCanvasReplyFrame()')).toBeLessThan(resolver.indexOf('pending.resolve(decision)'));
    // The approval callback itself is untouched.
    expect(resolver).toContain('pending.resolve(decision);');
  });

  it('builds an owner token from local fields only, and never persists it', () => {
    expect(workspaceSource).toContain('`canvas-reply:${runIdRef.current ?? \'no-run\'}:${pending.actionId}:${pending.document.id}:${pending.document.revision.toString()}`');
    expect(workspaceSource).not.toContain('canvasReplyLeaseRef.current)');
    for (const banned of ['localStorage', 'sessionStorage', 'indexedDB'] as const) {
      expect(workspaceSource.slice(workspaceSource.indexOf('── CR1'), workspaceSource.indexOf('── CR1') + 12_000))
        .not.toContain(banned);
    }
  });

  it('revokes the frame on goal edit, resolution, source change, and unmount', () => {
    expect(workspaceSource).toContain('clearCanvasReplyFrame();\n    setCanvasReply(null);\n    revokePreviewConsentGrants();');
    expect(workspaceSource).toContain('useEffect(() => () => clearCanvasReplyFrame(), [clearCanvasReplyFrame]);');
    expect(workspaceSource).toContain('if (canvasReplyOffer) return;\n    clearCanvasReplyFrame();');
  });

  it('waits for effective peek before touching the canvas on a phone', () => {
    expect(workspaceSource).toContain(
      "!canvasReplyPeek.sheetPresentation || canvasReplyPeek.effectiveSheetMode === 'peek'",
    );
    // Focus lands on the peek host region, never on Approve.
    expect(workspaceSource).toContain('canvasReplyPeekHost.focus({ preventScroll: true });');
    // The effect body only — the comment above it says "never to Approve",
    // and the likeliest place a banned token appears is the note banning it.
    const focusEffect = workspaceSource.slice(
      workspaceSource.indexOf("if (canvasReplyEffectiveSheetMode !== 'peek'"),
      workspaceSource.indexOf('canvasReplyPresentation?.status]);'),
    );
    expect(focusEffect).not.toContain('Approve');
    expect(focusEffect).not.toContain('primary');
  });
});
