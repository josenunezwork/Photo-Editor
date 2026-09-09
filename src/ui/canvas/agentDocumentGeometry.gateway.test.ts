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
});
