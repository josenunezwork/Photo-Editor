import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { probeAiExampleEncodedDimensions } from '@/lib/image/encodedDimensions';
import { saveProject } from '@/lib/library/libraryDb';
import * as creativeDb from '@/lib/library/creativeExampleDb';
import { appendCreativeMemoryEventV1, deleteCreativeExampleV1, loadCreativeExamplesV1, readCreativeExamplePreviewV1, revokeCreativeMemorySettlementV1 } from '@/lib/library/creativeExampleDb';
import type { CreativeMemoryEventV1 } from '@/lib/automation/agent/creative/creativeSessionTypes';
import { canonicalCreativeExamplePreviewV1, createCreativeReferenceHostV1, type CreativeReferenceHostOptionsV1 } from './creativeReferenceHost';

const closed = vi.fn();
const revoked = vi.fn();
const created = vi.fn();
const drawn = vi.fn();
function png(width = 2, height = 2) {
  const data = new Uint8Array(width * height * 4).fill(120);
  for (let i = 3; i < data.length; i += 4) data[i] = 255;
  return new Blob([new Uint8Array(encodeRgba8Png({ width, height, data }))], { type: 'image/png' });
}
function options(): CreativeReferenceHostOptionsV1 {
  return {
    getSaveContext: () => ({ projectId: 'project', assignmentId: 'assignment', sourceDigest: 'a'.repeat(64), sourceGeneration: 1, candidateId: 'candidate', treatment: { templateId: 'temperature-v1', temperaturePermille: 180 } }),
    captureCurrentPreview: async () => png(), onPropose: vi.fn(() => true),
  };
}

beforeEach(async () => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  closed.mockClear(); revoked.mockClear(); created.mockClear(); drawn.mockClear();
  created.mockImplementation(() => `blob:owned-${created.mock.calls.length}`);
  vi.spyOn(URL, 'createObjectURL').mockImplementation(created);
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(revoked);
  vi.stubGlobal('createImageBitmap', vi.fn(async (blob: Blob) => {
    const size = await probeAiExampleEncodedDimensions(blob, blob.type);
    return { ...size, close: closed };
  }));
  vi.stubGlobal('document', { createElement: () => ({ width: 0, height: 0, getContext: () => ({
    drawImage: drawn, getImageData: (_x: number, _y: number, width: number, height: number) => ({ data: new Uint8ClampedArray(width * height * 4).fill(128) }),
  }) }) });
  await saveProject({ id: 'project', name: 'Project', createdAt: 1, updatedAt: 1, documents: [] });
  await saveProject({ id: 'other', name: 'Other', createdAt: 1, updatedAt: 1, documents: [] });
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('actual creative reference browser and Library adapter', () => {
  it('uses bounded headers before decode and saves a canonical 512px comparison image', async () => {
    const output = await canonicalCreativeExamplePreviewV1(png(1000, 600));
    expect(await probeAiExampleEncodedDimensions(output, output.type)).toEqual({ width: 512, height: 307 });
    expect(output.size).toBeLessThanOrEqual(1024 * 1024);
    expect(closed).toHaveBeenCalledOnce();
    const decode = vi.mocked(createImageBitmap);
    decode.mockClear();
    await expect(canonicalCreativeExamplePreviewV1(png(2000, 2000))).rejects.toThrow();
    expect(decode).not.toHaveBeenCalled();
  });

  it('selects a real local Blob without saving, owns URLs and releases bitmap resources', async () => {
    const network = vi.fn(); vi.stubGlobal('fetch', network);
    const host = createCreativeReferenceHostV1(options());
    await host.load('project');
    expect(await host.selectLocal(png())).toBe(true);
    expect(host.getSnapshot().local?.width).toBe(2);
    expect(await loadCreativeExamplesV1('project')).toMatchObject({ code: 'ready', examples: [], events: [] });
    const localUrl = host.getSnapshot().localPreviewUrl;
    host.removeLocal(); host.dispose();
    expect(revoked).toHaveBeenCalledWith(localUrl);
    expect(closed).toHaveBeenCalled();
    expect(network).not.toHaveBeenCalled();
  });

  it('saves explicitly, reloads owned example bytes and proposes only inert temperature before real deletion', async () => {
    const config = options();
    const host = createCreativeReferenceHostV1(config);
    await host.load('project');
    expect(await host.saveCurrent()).toBe(true);
    expect(await host.saveCurrent()).toBe(true);
    expect(host.getSnapshot().examples).toHaveLength(1);
    const example = host.getSnapshot().examples[0]!;
    expect(await readCreativeExamplePreviewV1('project', example.id)).toBeInstanceOf(Blob);
    expect(config.onPropose).not.toHaveBeenCalled();
    host.dispose();
    const reloadedOptions = options();
    const prior = reloadedOptions.getSaveContext()!;
    reloadedOptions.getSaveContext = () => ({ ...prior, sourceDigest: 'c'.repeat(64), sourceGeneration: 2, candidateId: 'new-photo' });
    const reloaded = createCreativeReferenceHostV1(reloadedOptions);
    await reloaded.load('project');
    expect(reloadedOptions.onPropose).not.toHaveBeenCalled();
    expect(await reloaded.use(example.id)).toBe(true);
    expect(reloadedOptions.onPropose).toHaveBeenCalledExactlyOnceWith({ templateId: 'temperature-v1', temperaturePermille: 180 });
    expect(await reloaded.delete(example.id)).toBe(true);
    expect(await readCreativeExamplePreviewV1('project', example.id)).toBeNull();
    expect(reloaded.getSnapshot().examples).toHaveLength(0);
    reloaded.dispose();
    expect(revoked.mock.calls.length).toBe(created.mock.calls.length);
  });

  it('revalidates cached examples before Use and rejects deletion without invoking the proposal callback', async () => {
    const config = options();
    const host = createCreativeReferenceHostV1(config);
    await host.load('project'); await host.saveCurrent();
    const example = host.getSnapshot().examples[0]!;
    await deleteCreativeExampleV1('project', example.id);
    expect(await host.use(example.id)).toBe(false);
    expect(config.onPropose).not.toHaveBeenCalled();
    host.dispose();
  });

  it('does not save a capture after its source or selected project changes', async () => {
    const config = options();
    let resolveCapture!: (blob: Blob) => void;
    let started!: () => void;
    const captureStarted = new Promise<void>((resolve) => { started = resolve; });
    config.captureCurrentPreview = () => { started(); return new Promise((resolve) => { resolveCapture = resolve; }); };
    const host = createCreativeReferenceHostV1(config);
    await host.load('project');
    const pending = host.saveCurrent();
    await captureStarted; await host.load('other'); resolveCapture(png());
    expect(await pending).toBe(false);
    expect(await loadCreativeExamplesV1('project')).toMatchObject({ code: 'ready', examples: [] });
    host.dispose();
  });

  it('saves preferences only explicitly and revokes through captured Assignment identity after Undo clears context', async () => {
    const config = options();
    const host = createCreativeReferenceHostV1(config);
    await host.load('project'); await host.saveCurrent();
    const example = host.getSnapshot().examples[0]!;
    const event: CreativeMemoryEventV1 = { version: 'creative-memory-event-v1', eventId: 'choice', exampleId: example.id, settlementId: 'settlement', comparedProperty: 'temperature', verdict: 'support', sourceDigest: 'c'.repeat(64), createdAt: 100 };
    expect(host.getSnapshot().projection?.supportingSources).toBe(0);
    expect(await host.savePreference(event)).toBe(true);
    expect(host.getSnapshot().projection?.supportingSources).toBe(1);
    config.getSaveContext = () => null;
    expect(await host.revoke('settlement', { projectId: 'project', assignmentId: 'assignment' })).toBe(true);
    expect(host.getSnapshot().projection?.supportingSources).toBe(0);
    expect(await host.savePreference(event)).toBe(false);
    host.dispose();
  });
  it('does not resurrect an undone choice saved late and reloads a quota pause without disabling examples', async () => {
    const config = options();
    const host = createCreativeReferenceHostV1(config);
    await host.load('project'); await host.saveCurrent();
    const exampleId = host.getSnapshot().examples[0]!.id;
    const event: CreativeMemoryEventV1 = { version: 'creative-memory-event-v1', eventId: 'late', exampleId, settlementId: 'undone', comparedProperty: 'temperature', verdict: 'support', sourceDigest: 'b'.repeat(64), createdAt: 100 };
    expect(await host.revoke(event.settlementId)).toBe(true);
    expect(await host.savePreference(event)).toBe(false);
    expect(host.getSnapshot().projection?.supportingSources).toBe(0);
    for (let i = 0; i < 100; i++) await appendCreativeMemoryEventV1('project', 'assignment', { ...event, eventId: `event-${i}`, settlementId: `settlement-${i}` });
    expect(await host.revoke('late-new-settlement')).toBe(true);
    expect(host.getSnapshot().memoryPaused).toBe(true);
    host.dispose();
    const reloaded = createCreativeReferenceHostV1(config);
    await reloaded.load('project');
    expect(reloaded.getSnapshot().memoryPaused).toBe(true);
    expect(await reloaded.savePreference({ ...event, eventId: 'new', settlementId: 'new' })).toBe(false);
    expect(await reloaded.use(exampleId)).toBe(true);
    expect(await reloaded.saveCurrent()).toBe(true);
    expect(await reloaded.delete(exampleId)).toBe(true);
    expect(reloaded.getSnapshot().memoryPaused).toBe(true);
    reloaded.dispose();
  });

  it('refreshes visible preference evidence when Use discovers a revocation from another host', async () => {
    const host = createCreativeReferenceHostV1(options());
    await host.load('project'); await host.saveCurrent();
    const exampleId = host.getSnapshot().examples[0]!.id;
    const event: CreativeMemoryEventV1 = { version: 'creative-memory-event-v1', eventId: 'choice', exampleId, settlementId: 'settled', comparedProperty: 'temperature', verdict: 'support', sourceDigest: 'b'.repeat(64), createdAt: 100 };
    await host.savePreference(event);
    expect(host.getSnapshot().projection?.supportingSources).toBe(1);
    await revokeCreativeMemorySettlementV1('project', 'assignment', event.settlementId);
    expect(await host.use(exampleId)).toBe(true);
    expect(host.getSnapshot().projection?.supportingSources).toBe(0);
    host.dispose();
  });

  it('reports refusal when the real preview callback declines an example instead of announcing a proposal', async () => {
    const config = options();
    config.onPropose = vi.fn(async () => false);
    const host = createCreativeReferenceHostV1(config);
    await host.load('project'); await host.saveCurrent();
    expect(await host.use(host.getSnapshot().examples[0]!.id)).toBe(false);
    expect(host.getSnapshot().status).toBe('failed');
    expect(config.onPropose).toHaveBeenCalledOnce();
    host.dispose();
  });

  it('binds explicit preference evidence to the live Assignment while preserving a project-owned example with no originating Assignment', async () => {
    const config = options();
    const saved = config.getSaveContext()!;
    config.getSaveContext = () => ({ ...saved, assignmentId: null });
    config.getPreferenceBinding = () => ({ projectId: 'project', assignmentId: 'live-ephemeral-assignment' });
    const host = createCreativeReferenceHostV1(config);
    await host.load('project'); await host.saveCurrent();
    const example = host.getSnapshot().examples[0]!;
    expect(example.assignmentId).toBeNull();
    expect(host.getSnapshot().inspectedExampleId).toBeNull();
    expect(await host.use(example.id)).toBe(true);
    expect(host.getSnapshot().inspectedExampleId).toBe(example.id);
    const event: CreativeMemoryEventV1 = { version: 'creative-memory-event-v1', eventId: 'kept-command', exampleId: example.id, settlementId: 'kept-command', comparedProperty: 'temperature', verdict: 'support', sourceDigest: 'c'.repeat(64), createdAt: 100 };
    const observer = vi.fn(() => false);
    config.onPreferenceRecording = observer;
    expect(await host.savePreference(event)).toBe(false);
    expect(await loadCreativeExamplesV1('project')).toMatchObject({ events: [] });
    observer.mockReturnValue(true);
    expect(await host.savePreference(event)).toBe(true);
    expect(observer).toHaveBeenCalledTimes(2);
    expect(host.getSnapshot().projection?.supportingSources).toBe(1);
    config.getPreferenceBinding = () => null;
    config.getSaveContext = () => null;
    expect(await host.revoke(event.settlementId, { projectId: 'project', assignmentId: 'live-ephemeral-assignment' })).toBe(true);
    expect(host.getSnapshot().projection?.supportingSources).toBe(0);
    expect(await host.savePreference(event)).toBe(false);
    expect(host.getSnapshot().examples[0]!.assignmentId).toBeNull();
    host.dispose();
  });

  it('retires evidence immediately and reports refused Undo withdrawal instead of retaining saved success', async () => {
    const config = options();
    config.onWithdrawalFailure = vi.fn();
    const host = createCreativeReferenceHostV1(config);
    await host.load('project'); await host.saveCurrent();
    const exampleId = host.getSnapshot().examples[0]!.id;
    const event: CreativeMemoryEventV1 = { version: 'creative-memory-event-v1', eventId: 'kept', exampleId, settlementId: 'kept', comparedProperty: 'temperature', verdict: 'support', sourceDigest: 'c'.repeat(64), createdAt: 100 };
    expect(await host.savePreference(event)).toBe(true);
    expect(host.getSnapshot().status).toBe('preferenceSaved');
    let refuse!: () => void;
    const withdrawal = vi.spyOn(creativeDb, 'revokeCreativeMemorySettlementV1').mockImplementationOnce(() => new Promise((resolve) => {
      refuse = () => resolve({ code: 'refused', reason: 'corrupt-store' });
    }));
    const pending = host.revoke('kept');
    expect(host.getSnapshot()).toMatchObject({ projection: null, busy: true, status: 'withdrawing' });
    refuse();
    expect(await pending).toBe(false);
    expect(host.getSnapshot()).toMatchObject({ projection: null, busy: false, withdrawalFailed: true, status: 'withdrawalFailed' });
    expect(config.onWithdrawalFailure).toHaveBeenCalledOnce();
    // A failed durable write does not authorize the old stored support to return.
    await host.load('project');
    expect(host.getSnapshot()).toMatchObject({ projection: null, withdrawalFailed: true });
    expect(await host.use(exampleId)).toBe(true);
    expect(host.getSnapshot().projection).toBeNull();
    withdrawal.mockRestore();
    expect(await host.revoke('kept')).toBe(true);
    expect(host.getSnapshot()).toMatchObject({ withdrawalFailed: false, status: 'revoked' });
    expect(host.getSnapshot().projection?.supportingSources).toBe(0);
    host.dispose();
  });

  it('persists captured exact withdrawal after disposal and blocks a later event without restoring the session', async () => {
    const host = createCreativeReferenceHostV1(options());
    await host.load('project'); await host.saveCurrent();
    const exampleId = host.getSnapshot().examples[0]!.id;
    host.dispose();
    expect(await host.revoke('undone-before-write', { projectId: 'project', assignmentId: 'assignment' })).toBe(true);
    expect(await appendCreativeMemoryEventV1('project', 'assignment', { version: 'creative-memory-event-v1', eventId: 'late', exampleId, settlementId: 'undone-before-write', comparedProperty: 'temperature', verdict: 'support', sourceDigest: 'b'.repeat(64), createdAt: 100 })).toMatchObject({ code: 'refused' });
    expect(await loadCreativeExamplesV1('project')).toMatchObject({ events: [] });
  });

  it('catches withdrawal storage errors after disposal and reports failure through the captured shell callback', async () => {
    const config = options();
    config.onWithdrawalFailure = vi.fn();
    const host = createCreativeReferenceHostV1(config);
    host.dispose();
    vi.spyOn(creativeDb, 'revokeCreativeMemorySettlementV1').mockRejectedValueOnce(new Error('Storage unavailable'));
    expect(await host.revoke('kept', { projectId: 'project', assignmentId: 'assignment' })).toBe(false);
    expect(config.onWithdrawalFailure).toHaveBeenCalledOnce();
  });

});
