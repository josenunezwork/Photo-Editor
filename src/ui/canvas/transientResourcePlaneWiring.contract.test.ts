import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

/**
 * CR7 Cut 0's Canvas seam, read as source.
 *
 * `CanvasView` owns the WebGL2 compositor lifecycle and has no headless render
 * harness, so the properties that matter here — that the plane is keyed to
 * CR1's lease and not to a token of its own, that it never reaches the store,
 * that its release is the exact inverse of its install and runs for every CR1
 * clear reason, and that the seam stays agent-agnostic — are structural facts
 * about this file. The behavioural fences live in the neutral helper's own
 * tests (`@/lib/shell/transientResourcePlane`), which is where the mutation
 * script's arm C reads.
 */
const source = readFileSync(new URL('./CanvasView.tsx', import.meta.url), 'utf8');
const lifecycle = readFileSync(new URL('./transientResourceLifecycle.ts', import.meta.url), 'utf8');
const actionsSource = readFileSync(new URL('./CanvasActionsContext.tsx', import.meta.url), 'utf8');

/** The action body, from its declaration to the successful return. */
const action = source.slice(
  source.indexOf('const previewTransientResources = useCallback('),
  source.indexOf("return { code: 'installed', installedLayerIds:"),
);

/** The release helper's body. */
const release = source.slice(
  source.indexOf('const releaseTransientResourcePlane = useCallback('),
  source.indexOf('CR1 — ends the active speculative frame'),
);

describe('CanvasView transient-resource plane wiring', () => {
  it('declares the plane ref immediately after CR1 s document lease', () => {
    const documentIndex = source.indexOf('const transientDocumentPreviewRef =');
    const planeIndex = source.indexOf('const transientResourcePlaneRef =');
    expect(documentIndex).toBeGreaterThan(-1);
    expect(planeIndex).toBeGreaterThan(documentIndex);
    // Nothing else may be declared between them: the two halves of one lease.
    const between = source.slice(source.indexOf('\n', documentIndex), planeIndex);
    expect(between).not.toMatch(/\bconst \w+ = (?:useRef|useState|useCallback|useMemo)\b/u);
  });

  it('registers exactly one new agent-agnostic action beside CR1 s', () => {
    expect(source).toMatch(/previewTransientDocument,\s*\n\s*previewTransientResources,/u);
    expect(actionsSource).toContain('previewTransientResources: (');
    expect(actionsSource).toContain('TransientResourcePlaneRequestV1 | TransientResourcePlaneReleaseRequestV1,');
    // The name carries no caller vocabulary: a later lane reuses this slot.
    for (const banned of ['previewAgentMask', 'previewCircleItMask', 'installAgentResources'] as const) {
      expect(actionsSource).not.toContain(banned);
    }
  });

  it('keys the plane to CR1 s lease rather than minting a second one', () => {
    // The install path proves the caller holds the *document* lease before it
    // looks at anything else — the plane can never exist beside a frame that
    // is not on screen.
    expect(action).toContain('transientDocumentPreviewMatchesLease(preview, request.ownerToken, request.leaseToken)');
    expect(action).not.toContain("createId('canvas-transient-resource");
    // Exactly one plane; a second install without a release is stale.
    expect(action).toContain("if (transientResourcePlaneRef.current) return { code: 'stale' };");
  });

  it('validates before the bounded installer and refuses without allocating', () => {
    expect(action.indexOf('installTransientResources(')).toBeGreaterThan(action.indexOf('planTransientResources('));
    expect(action).toContain("if (!planned) return { code: 'rejected' };");
    expect(action).toContain('resourceAbsent: id => compositor.layerResourceAbsent(id)');
    expect(lifecycle.indexOf('!options.resourceAbsent(resource.layerId)')).toBeLessThan(lifecycle.indexOf('options.bridge.duplicateLayer('));
  });

  it('records allocation ownership before either allocator and uploads only after mask creation', () => {
    const record = lifecycle.indexOf('installed.push({ layerId: resource.layerId, release: ownsLayer ?');
    expect(record).toBeGreaterThan(-1);
    expect(record).toBeLessThan(lifecycle.indexOf('options.bridge.duplicateLayer('));
    expect(record).toBeLessThan(lifecycle.indexOf('options.bridge.createMask('));
    expect(lifecycle.indexOf('options.bridge.createMask(')).toBeLessThan(lifecycle.indexOf('options.bridge.uploadMask('));
    expect(lifecycle).toContain("resource.kind === 'duplicate-raster' && ownsLayer");
  });

  it('re-checks exact bridge, renderer and lease around allocation and frees partial installs', () => {
    expect(action).toContain('useEditorStore.getState().resourceBridge === bridge');
    expect(action).toContain('compositorRef.current === compositor');
    expect(action).toContain('transientDocumentPreviewRef.current === lease');
    expect(lifecycle.match(/if \(!options.isCurrent\(\)\)/gu)).toHaveLength(2);
    expect(lifecycle).toContain('releaseTransientResources(options.bridge, installed);');
    expect(action).toContain("if (!installed) return { code: 'unavailable' };");
  });

  it('releases only recorded resources in reverse order on their exact original bridge', () => {
    expect(release).toContain('releaseTransientResources(bridge, current.installed);');
    expect(lifecycle).toContain('for (let index = installed.length - 1; index >= 0; index -= 1)');
    expect(lifecycle).toContain("if (entry.release === 'mask') bridge.deleteMask(entry.layerId);");
    expect(lifecycle).toContain('else bridge.disposeLayer(entry.layerId);');
    expect(release).toContain('if (bridge === current.bridge)');
    expect(release).toContain('dirtyRef.current = true;');
    expect(release.indexOf('transientResourcePlaneRef.current = null'))
      .toBeLessThan(release.indexOf('useEditorStore.getState().resourceBridge'));
  });

  it('releases the plane from CR1 s one clear path, for every clear reason', () => {
    const clear = source.slice(
      source.indexOf('const clearTransientDocumentPreview = useCallback('),
      source.indexOf('/** Canvas-owned revocation'),
    );
    expect(clear).toContain('if (transientResourcePlaneRef.current?.leaseToken === leaseToken) releaseTransientResourcePlane();');
    // Every drift, replacement, renderer-loss, generation-change and unmount
    // path already funnels through that function, so this one line is the
    // whole revocation surface. These are CR1's, asserted here because CR7's
    // plane now depends on them.
    for (const reason of ['source-changed', 'replaced', 'renderer-unavailable'] as const) {
      expect(source).toContain(`clearActiveTransientDocumentPreview('${reason}')`);
    }
    // The renderer effect owns generation changes and unmount. Proof and lease
    // revocation precede bridge detachment and compositor disposal.
    const effectStart = source.indexOf('useEffect(() => {\n    const canvas = canvasRef.current;', source.indexOf('const onBeforeUnload ='));
    const effectEndMarker = '}, [canvasGeneration, clearActiveTransientDocumentPreview, healStrokeRef, cloneRef, documentTabsRef, liquifyRef, moveRef, pinchRef, revokeAllDisplayedTransientFrames, setInteraction, setResourceBridge, sourceDocumentEditIsActive, strokeRef, touchGesturePointerIdsRef, touchPointersRef]);';
    const effectEnd = source.indexOf(effectEndMarker, effectStart);
    expect(effectStart).toBeGreaterThan(-1);
    expect(effectEnd).toBeGreaterThan(effectStart);
    const rendererEffect = source.slice(effectStart, effectEnd);
    const teardownStart = rendererEffect.indexOf('return () => {');
    expect(teardownStart).toBeGreaterThan(-1);
    const teardown = rendererEffect.slice(teardownStart);
    let previous = -1;
    for (const marker of [
      'renderHaltedRef.current = true;',
      'revokeAllDisplayedTransientFrames();',
      "clearActiveTransientDocumentPreview('renderer-unavailable');",
      "canvas.removeEventListener('webglcontextlost', handleContextLost);",
      "canvas.removeEventListener('webglcontextrestored', handleContextRestored);",
      'setResourceBridge(null);',
      'compositorRef.current?.dispose();',
      'compositorRef.current = null;',
    ]) {
      const index = teardown.indexOf(marker, previous + 1);
      expect(index, `missing or out-of-order teardown: ${marker}`).toBeGreaterThan(previous);
      previous = index;
    }
  });

  it('never writes the store, History, a checkpoint or a receipt from the plane', () => {
    const planeCode = `${action}\n${release}\n${lifecycle}`;
    for (const banned of [
      'executeCommand',
      'setDocumentFromCommand',
      'commitDocumentChange',
      'commitCompletedDocumentResourceCommand',
      'setDocument(',
      'captureAgentMutationCheckpoint',
      'addTimeline',
      'useEditorStore.setState',
    ] as const) {
      expect(planeCode, `the plane must not call ${banned}`).not.toContain(banned);
    }
    // The only store touch in the whole plane is reading the bridge identity.
    expect([...planeCode.matchAll(/useEditorStore\.getState\(\)\.(\w+)/gu)].map((match) => match[1]))
      .toEqual(Array.from({ length: 3 }, () => 'resourceBridge'));
  });

  it('adds no agent edge to the eager Canvas', () => {
    const importSpecifiers = [
      ...source.matchAll(/\bfrom\s+['"]([^'"]+)['"]/gu),
      ...source.matchAll(/\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/gu),
    ].map((match) => match[1]!);
    expect(importSpecifiers).toContain('@/lib/shell/transientResourcePlane');
    expect(source).toContain("import type { RegionReviewControllerV1 } from '@/lib/automation/agent/creativePartner/regions/regionReviewController';");
    // Geometry names its request contract here; its implementation stays lazy.
    expect(source.split('\n').filter(line => line.startsWith('import ') && line.includes('@/lib/automation/agent/recipe/agentRecipeActions')))
      .toEqual(["import type { AgentDocumentGeometryV1 } from '@/lib/automation/agent/recipe/agentRecipeActions';"]);
    expect(source.split('@/lib/automation/agent/recipe/agentRecipeActions')).toHaveLength(2);
    expect(lifecycle).not.toMatch(/(?:from|import)\s*(?:\()?['"]@\/(?:automationRuntime|lib\/automation\/agent|ui\/automation)\//u);
    // CR1's pinned inventory of agent-library edges, unchanged by Cut 0.
    expect(
      [...new Set(importSpecifiers.filter((specifier) => specifier.startsWith('@/lib/automation/agent/')))].sort(),
    ).toEqual([
      '@/lib/automation/agent/agentCheckpointDiff',
      '@/lib/automation/agent/agentCheckpointDiffImage',
      '@/lib/automation/agent/agentColorDifference',
      '@/lib/automation/agent/agentDocumentGraph',
      '@/lib/automation/agent/agentImageInspection',
      '@/lib/automation/agent/agentObservationContractV2',
      '@/lib/automation/agent/agentRasterTransform',
      '@/lib/automation/agent/creativePartner/regions/regionReviewController',
      '@/lib/automation/agent/execution/agentCanvasCapability',
      '@/lib/automation/agent/execution/agentExactResourceCommand',
      '@/lib/automation/agent/recipe/agentRecipeActions',
      '@/lib/automation/agent/selection/agentColorRangeSelection',
    ]);
  });
});
