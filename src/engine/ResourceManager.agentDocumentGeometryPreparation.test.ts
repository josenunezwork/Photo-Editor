import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';

const resourceManagerSource = readFileSync(new URL('./ResourceManager.ts', import.meta.url), 'utf8');

afterEach(() => {
  vi.doUnmock('./agentDocumentGeometryResourceCodec');
  vi.resetModules();
});

describe('ResourceManager Agent document geometry preparation', () => {
  it('owns one fixed internal dynamic import and accepts no preparation inputs', () => {
    const preparation = resourceManagerSource.slice(
      resourceManagerSource.indexOf('async prepareAgentDocumentGeometryResources'),
      resourceManagerSource.indexOf('createLayerTexture'),
    );
    expect(resourceManagerSource).toContain("pendingAgentDocumentGeometryResourceCodecFactory = import('./agentDocumentGeometryResourceCodec')");
    expect(resourceManagerSource).not.toMatch(/import\s*\{[^}]*createAgentDocumentGeometryResourceCodec/);
    expect(preparation).toContain('prepareAgentDocumentGeometryResources(): Promise<void>');
    expect(preparation).not.toMatch(/loader|token|validator|resource[s]?\s*:/i);
  });

  it('retries the fixed internal import after a rejected attempt', async () => {
    let importAttempts = 0;
    vi.resetModules();
    vi.doMock('./agentDocumentGeometryResourceCodec', async () => {
      importAttempts += 1;
      if (importAttempts === 1) throw new Error('Injected geometry codec import failure.');
      return vi.importActual<typeof import('./agentDocumentGeometryResourceCodec')>('./agentDocumentGeometryResourceCodec');
    });

    const { ResourceManager } = await import('./ResourceManager');
    const manager = new ResourceManager(
      {} as WebGL2RenderingContext,
      {} as ConstructorParameters<typeof ResourceManager>[1],
    );

    await expect(manager.prepareAgentDocumentGeometryResources()).rejects.toThrow();
    await expect(manager.prepareAgentDocumentGeometryResources()).resolves.toBeUndefined();
    expect(importAttempts).toBe(2);
    expect(manager.captureAgentDocumentGeometryResources([], 1)).toEqual({ entries: [], byteLength: 0 });
  });
});
