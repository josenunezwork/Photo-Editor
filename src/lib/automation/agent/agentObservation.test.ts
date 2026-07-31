import { describe, expect, it } from 'vitest';

import { createDocument } from '@/model/Document';
import { createGroupLayer, createRasterLayer } from '@/model/Layer';

import { buildAgentDocumentGraphV1 } from './agentDocumentGraph';
import { fingerprintAgentObservationV1, parseAgentObservationV1 } from './agentRunProtocol';
import type { AutomationEditorStatus } from '../recipe/status';
import { agentObservationFenceStaleness, buildAgentObservationV1 } from './agentObservation';

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScL0NwAAAABJRU5ErkJggg==';

async function digest(value: string): Promise<string> {
  const bytes = new TextEncoder().encode(value);
  const result = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(result), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function status(revision = 7): AutomationEditorStatus {
  return {
    activeLayer: { blendMode: 'normal', effectCount: 2, hasMask: true, id: 'layer-secret', locked: false, name: 'Confidential Layer', opacity: 1, parentId: 'parent-secret', styleCount: 1, type: 'raster', visible: true },
    activeTool: 'brush', automationExecution: { available: true, mode: 'web-locks' }, canRunRecipes: true,
    colors: { background: '#000', foreground: '#fff' }, experienceMode: 'pro', effectComparison: { active: false, enabled: false, peek: false, split: .5 },
    document: { dpi: 72, height: 1, id: 'document-secret', name: 'Very Private Photo', revision, width: 1 }, hasDocument: true,
    guides: { count: 0, snapping: false, visible: false }, history: { redoCount: 3, undoCount: 4 }, memory: { bytes: 1, label: '1 B' }, recipes: { builtIn: 0, custom: 0, total: 0 }, saveStatus: 'Saved',
    selection: { active: true, bounds: { x: 0, y: 0, w: 1, h: 1 }, feather: 2, height: 1, width: 1 },
    structure: { effectCount: 2, groupCount: 1, hiddenLayerCount: 1, layerCount: 2, lockedLayerCount: 0, maskCount: 1, statusText: 'private', styleCount: 1, visibleLayerCount: 1 }, viewport: { panX: 0, panY: 0, zoom: 1 },
  };
}

const commands = [
  { enabled: true, group: 'Layer', id: 'layer.duplicate', requiresConfirmation: false, requiresInput: false, sideEffect: 'reversible-edit', title: 'Duplicate Layer' },
  { enabled: false, group: 'View', id: 'editor.view.fit', requiresConfirmation: false, requiresInput: false, sideEffect: 'view', title: 'Fit Image' },
];

function snapshot(overrides: Partial<{ documentId: string; documentRevision: number; width: number; height: number; byteLength: number; sha256: string; dataUrl: string }> = {}) {
  return { dataUrl: PNG, documentId: 'document-secret', documentRevision: 7, width: 1, height: 1, byteLength: 70, sha256: '0'.repeat(64), ...overrides };
}

function pngBytes(dataUrl: string): Uint8Array {
  return Uint8Array.from(atob(dataUrl.split(',')[1]), (character) => character.charCodeAt(0));
}

async function pngSnapshot(dataUrl = PNG) {
  const bytes = pngBytes(dataUrl);
  return snapshot({
    dataUrl,
    byteLength: bytes.byteLength,
    sha256: Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new Uint8Array(bytes))), (byte) => byte.toString(16).padStart(2, '0')).join(''),
  });
}

describe('agent observation', () => {
  it('keeps local identity out of the provider summary and JSON', async () => {
    const observation = await buildAgentObservationV1(status(), commands);
    const json = JSON.stringify(observation.summary);
    expect(observation.localBinding).toMatchObject({ documentId: 'document-secret', revision: 7 });
    expect(json).not.toContain('document-secret');
    expect(json).not.toContain('Very Private Photo');
    expect(json).not.toContain('Confidential Layer');
    expect(json).not.toContain('layer-secret');
    expect(observation.summary.activeLayer).toEqual({ effectCount: 2, maskCount: 1, locked: false, styleCount: 1, type: 'raster', visible: true });
    expect(json).not.toContain('Fit Image');
    expect(json).not.toContain('editor.view.fit');
    expect(json).not.toContain('View');
  });

  it('uses an empty, catalog-independent provider fence', async () => {
    const first = await buildAgentObservationV1(status(), commands);
    const reordered = await buildAgentObservationV1(status(), [...commands].reverse());
    const changed = await buildAgentObservationV1(status(), [commands[0], { ...commands[1], title: 'Fit Canvas' }]);
    expect(first.commandCatalogGeneration).toBe(reordered.commandCatalogGeneration);
    expect(first.observationDigest).toBe(reordered.observationDigest);
    expect(changed.commandCatalogGeneration).toBe(first.commandCatalogGeneration);
    expect(changed.observationDigest).toBe(first.observationDigest);
  });

  it('does not derive the provider-visible observation digest from a local document id', async () => {
    const firstStatus = status();
    const secondStatus = { ...status(), document: { ...status().document!, id: 'different-local-document-id' } };
    const first = await buildAgentObservationV1(firstStatus, commands);
    const second = await buildAgentObservationV1(secondStatus, commands);
    expect(first.localBinding?.documentId).not.toBe(second.localBinding?.documentId);
    expect(first.observationDigest).toBe(second.observationDigest);
    expect((await fingerprintAgentObservationV1(first)).observationDigest).toBe(first.observationDigest);
  });

  it('never sends custom, secret, or allowed-group command metadata to the provider', async () => {
    const secret = 'Client/Secret Provider Instruction';
    const catalog = [
      ...commands,
      { enabled: true, group: 'Presets', id: 'editor.presets.custom', requiresConfirmation: false, requiresInput: false, sideEffect: 'read', title: 'Inspect ' + secret },
      { enabled: true, group: 'View', id: 'editor.view.fit', requiresConfirmation: false, requiresInput: false, sideEffect: 'view', title: 'Duplicate Fit' },
    ];
    const observation = await buildAgentObservationV1(status(), catalog);
    const providerJson = JSON.stringify(observation.summary);
    expect(providerJson).not.toContain(secret);
    expect(providerJson).not.toContain('Inspect');
    expect(providerJson).not.toContain('Duplicate Fit');
    expect(providerJson).not.toContain('editor.presets.custom');
    expect(providerJson).not.toContain('editor.view.fit');
    expect(providerJson).not.toContain('Presets');
    expect(providerJson).not.toContain('View');
  });

  it('binds a provider-safe document graph to the exact observation revision', async () => {
    const group = createGroupLayer({ id: 'private-group', name: 'Private Group', width: 1, height: 1 });
    const raster = createRasterLayer({ id: 'private-layer', name: 'Red Logo', width: 1, height: 1, parentId: group.id });
    const document = createDocument({ id: 'document-secret', name: 'Private', width: 1, height: 1, layers: [group, raster], activeLayerId: raster.id });
    document.revision = 7;
    const graph = await buildAgentDocumentGraphV1(document);
    const observation = await buildAgentObservationV1(status(), commands, undefined, graph);
    expect(observation.documentGraph).toMatchObject({ activeHandle: 'layer-2', document: { revision: 7 } });
    expect(parseAgentObservationV1(observation)).not.toBeNull();
    expect(JSON.stringify(observation.documentGraph)).not.toContain('private-layer');
    document.revision = 8;
    const staleGraph = await buildAgentDocumentGraphV1(document);
    await expect(buildAgentObservationV1(status(), commands, undefined, staleGraph)).rejects.toThrow('stale');
  });

  it('binds the digest to revision and validates exact PNG metadata', async () => {
    const bytes = Uint8Array.from(atob(PNG.split(',')[1]), (character) => character.charCodeAt(0));
    const good = snapshot({ byteLength: bytes.byteLength, sha256: await digest(String.fromCharCode(...bytes)) });
    // The expected SHA is over bytes, not a Unicode text representation.
    good.sha256 = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (byte) => byte.toString(16).padStart(2, '0')).join('');
    const first = await buildAgentObservationV1(status(), commands, good);
    const next = await buildAgentObservationV1(status(8), commands);
    expect(first.preview).toMatchObject({ width: 1, height: 1, byteLength: bytes.byteLength });
    expect(first.observationDigest).not.toBe(next.observationDigest);
    await expect(buildAgentObservationV1(status(), commands, snapshot({ byteLength: bytes.byteLength + 1, sha256: good.sha256 }))).rejects.toThrow('metadata');
    await expect(buildAgentObservationV1(status(), commands, snapshot({ byteLength: bytes.byteLength, sha256: good.sha256, documentRevision: 6 }))).rejects.toThrow('stale');
  });

  it('returns the one-time preview value whose bytes were hashed when a microtask swaps an equal-size PNG', async () => {
    const payload = PNG.slice('data:image/png;base64,'.length);
    const alternate = 'data:image/png;base64,' + payload.slice(0, -8) + (payload.charAt(payload.length - 8) === 'A' ? 'B' : 'A') + payload.slice(-7);
    expect(pngBytes(alternate)).toHaveLength(pngBytes(PNG).length);
    const input = await pngSnapshot();
    const alternateInput = await pngSnapshot(alternate);
    const observationPromise = buildAgentObservationV1(status(), commands, input);
    await Promise.resolve();
    input.dataUrl = alternateInput.dataUrl;
    const observation = await observationPromise;
    expect(observation.preview).toMatchObject({ dataUrl: PNG, sha256: input.sha256, byteLength: input.byteLength });
    expect(Object.isFrozen(observation.preview)).toBe(true);
  });

  it('rejects accessor, hidden, symbol, prototype, and proxy preview snapshots without reading their values twice', async () => {
    const good = await pngSnapshot();
    let accessorReads = 0;
    const accessor = { ...good } as Record<string, unknown>;
    Object.defineProperty(accessor, 'dataUrl', { enumerable: true, get: () => { accessorReads += 1; return PNG; } });
    await expect(buildAgentObservationV1(status(), commands, accessor as never)).rejects.toThrow('data properties');
    expect(accessorReads).toBe(0);

    const hidden = { ...good } as Record<string, unknown>;
    Object.defineProperty(hidden, 'extra', { enumerable: false, value: 'hidden' });
    await expect(buildAgentObservationV1(status(), commands, hidden as never)).rejects.toThrow('unsupported properties');
    await expect(buildAgentObservationV1(status(), commands, { ...good, [Symbol('extra')]: true } as never)).rejects.toThrow('unsupported properties');
    await expect(buildAgentObservationV1(status(), commands, Object.assign(Object.create({}), good) as never)).rejects.toThrow('plain data record');

    let proxyValueReads = 0;
    const proxy = new Proxy({ ...good }, { get(target, key, receiver) { proxyValueReads += 1; return Reflect.get(target, key, receiver); } });
    await expect(buildAgentObservationV1(status(), commands, proxy)).rejects.toThrow('proxy');
    expect(proxyValueReads).toBe(0);
  });

  it('reports fixed fence reasons', async () => {
    const observation = await buildAgentObservationV1(status(), commands);
    await expect(agentObservationFenceStaleness(observation, status(), commands)).resolves.toBeNull();
    await expect(agentObservationFenceStaleness(observation, status(8), commands)).resolves.toBe('document-revision-changed');
    await expect(agentObservationFenceStaleness(observation, status(), [commands[0], { ...commands[1], enabled: true }])).resolves.toBeNull();
  });

  it('ignores hostile inherited properties and does not become thenable or JSON-mutable', async () => {
    Object.defineProperty(Object.prototype, 'then', { configurable: true, value: () => { throw new Error('then called'); } });
    Object.defineProperty(Object.prototype, 'toJSON', { configurable: true, value: () => ({ poisoned: true }) });
    try {
      const hostile = Object.create({ document: { id: 'inherited', revision: 1, width: 1, height: 1 } }) as AutomationEditorStatus;
      const observation = await buildAgentObservationV1(hostile, commands);
      expect(observation.localBinding).toBeNull();
      expect(JSON.stringify(observation)).not.toContain('poisoned');
      expect('then' in observation).toBe(false);
    } finally {
      delete (Object.prototype as { then?: unknown }).then;
      delete (Object.prototype as { toJSON?: unknown }).toJSON;
    }
  });
});
