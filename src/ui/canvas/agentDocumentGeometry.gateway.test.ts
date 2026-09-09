import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const canvas = readFileSync(new URL('./CanvasView.tsx', import.meta.url), 'utf8');
const canvasExecution = readFileSync(new URL('./agent/agentDocumentGeometryExecution.ts', import.meta.url), 'utf8');
const port = readFileSync(new URL('../../lib/automation/agent/canvasPort.ts', import.meta.url), 'utf8');
const dispatcher = readFileSync(new URL('../../lib/automation/agent/local/agentLocalToolExecution.ts', import.meta.url), 'utf8');

describe('Agent document geometry Canvas gateway', () => {
  it('exposes only the closed request and inert result across the automation port', () => {
    const declaration = port.slice(port.indexOf('executeAgentDocumentGeometry:'), port.indexOf('assessAgentCanvasCapability:'));
    expect(declaration).toContain('request: AgentDocumentGeometryV1');
    expect(declaration).toContain('Promise<AgentDocumentGeometryExecutionResult>');
    expect(declaration).not.toMatch(/Snapshot|Compositor|LayerResourceBridge|layerId|pixels|mask/);
  });

  it('binds current compositor and bridge identities and requires the action in the local route', () => {
    const gateway = canvas.slice(canvas.indexOf('const executeAgentDocumentGeometry ='), canvas.indexOf('// This intentionally stays synchronous', canvas.indexOf('const executeAgentDocumentGeometry =')));
    expect(gateway).toContain('currentRuntime: () => compositorRef.current');
    expect(gateway).toContain('sourceDocumentEditIsActive()');
    expect(gateway).toContain("import('./agent/agentDocumentGeometryExecution')");
    expect(canvasExecution).toContain('currentBridge: () => useEditorStore.getState().resourceBridge');
    expect(canvasExecution).toContain('const parsed = parseAgentResizeCanvasV1(request)');
    expect(canvasExecution).toContain('const invocation = Object.freeze({');
    expect(canvasExecution).toContain('executeAgentDocumentGeometryCommand(invocation.request');
    expect(canvasExecution).toContain('await runtime.prepareAgentDocumentGeometryResources()');
    expect(canvasExecution).toContain('prepared.resourceBridge !== bridge');
    const afterInvocationCapture = canvasExecution.slice(canvasExecution.indexOf('const active ='));
    expect(afterInvocationCapture).not.toMatch(/\b(?:request|options|host)\./);
    expect(canvasExecution).toContain('runtimeHealthy:');
    expect(canvasExecution).toContain('estimateAgentDocumentGeometryCapability');
    expect(canvasExecution).toContain('stagedBytes: bytes');
    expect(dispatcher).toContain('if (geometry && !geometryAction)');
    expect(dispatcher).not.toContain('executeAgentDocumentGeometryV1(');
  });

  it('holds a committed result until the exact successor reaches every live render branch', () => {
    const gatewayStart = canvas.indexOf('const executeAgentDocumentGeometry =');
    const gateway = canvas.slice(
      gatewayStart,
      canvas.indexOf('// This intentionally stays synchronous', gatewayStart),
    );
    expect(gateway).toContain('awaitExactDocumentFrame: awaitAgentDocumentGeometryFrame');

    const waitStart = canvas.indexOf('const awaitAgentDocumentGeometryFrame =');
    const wait = canvas.slice(waitStart, canvas.indexOf('const recoveryCheckedRef', waitStart));
    expect(wait.indexOf('settleAgentDocumentFrame(false);')).toBeLessThan(
      wait.indexOf('signal?.aborted'),
    );
    expect(wait).toContain('state.document !== expectedDocument');
    expect(wait).toContain('presented?.document === expectedDocument');
    expect(wait).toContain("signal?.addEventListener('abort', pending.abort, { once: true })");

    const renderStart = canvas.indexOf('const render = () => {');
    const render = canvas.slice(renderStart, canvas.indexOf('// Marching-ants motion', renderStart));
    const frameNote = render.indexOf('notePresentedAgentDocumentFrame(latest.document, compositor);');
    expect(frameNote).toBeGreaterThan(render.indexOf('compositor.renderComparison('));
    expect(frameNote).toBeGreaterThan(render.indexOf('compositor.renderTransientComparisonCheckpoint('));
    expect(frameNote).toBeGreaterThan(render.lastIndexOf('compositor.render(renderDocument'));
    expect(render).toContain('settleAgentDocumentFrame(false);');
    const noteStart = canvas.indexOf('const notePresentedAgentDocumentFrame =');
    const note = canvas.slice(noteStart, waitStart);
    expect(note).toContain('if (pending && state.document !== pending.document)');

    const documentEffectStart = canvas.indexOf('// Exact publication updates Zustand synchronously');
    const documentEffect = canvas.slice(
      documentEffectStart,
      canvas.indexOf('// History can return to the exact object', documentEffectStart),
    );
    expect(documentEffect).toContain('const authoritativeDocument = useEditorStore.getState().document;');
    expect(documentEffect).toContain('presented.document !== authoritativeDocument');
    expect(documentEffect).toContain('pending.document !== authoritativeDocument');
    expect(documentEffect).not.toContain('pending.document !== document');

    const lifecycleStart = canvas.indexOf('const handleContextLost = (event: Event) => {');
    const lifecycle = canvas.slice(lifecycleStart, canvas.indexOf('// Keep the GPU viewport', lifecycleStart));
    expect(lifecycle.match(/settleAgentDocumentFrame\(false\);/g)?.length).toBeGreaterThanOrEqual(3);
    expect(canvasExecution).toContain('publication.successor = successor;');
    expect(canvasExecution).toContain('useEditorStore.getState().document !== publishedSuccessor');
    expect(canvasExecution).toContain("code: 'committed-renderer-unavailable', receipt: outcome.receipt");
  });
});
