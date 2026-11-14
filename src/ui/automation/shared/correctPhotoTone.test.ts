import { PHOTO_TONE_COPY } from './photoToneCopy';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createBlankDocument } from '@/model/Document';
import { correctPhotoTone } from './correctPhotoTone';

const store = vi.hoisted(() => ({ current: {} as Record<string, unknown> }));
vi.mock('@/state/editorStore', () => ({ useEditorStore: { getState: () => store.current } }));
const policy = {
  allowed: { exposure: true, contrast: false, whiteBalance: false, shadowsHighlights: false, vibrance: false },
  caps: { exposure: 500, contrast: 0, whiteBalance: 0, shadowsHighlights: 0, vibrance: 0 },
  target: { exposure: .3, whiteBalance: 'keep-cast' }, holdIfUncertain: false,
};
const pixels = new Uint8Array(16 * 16 * 4);
for (let i = 0; i < pixels.length; i += 4) pixels.set([90, 90, 90, 255], i);

describe('photo tone publication', () => {
  beforeEach(() => {
    store.current = { document: createBlankDocument(16, 16), resourceBridge: { captureCompositeSample: () => ({ width: 16, height: 16, data: pixels }) }, commitDocumentChange: vi.fn(() => ({})) };
  });
  it('publishes mapped effects in one checked document command', () => {
    const before = store.current.document;
    const report = correctPhotoTone(policy);
    const commit = vi.mocked(store.current.commitDocumentChange as (...args: unknown[]) => unknown);
    expect(report.operations.length).toBeGreaterThan(0);
    expect(commit).toHaveBeenCalledOnce();
    expect(commit.mock.calls[0]?.[1]).toBe(before);
    expect(commit.mock.calls[0]?.[2]).toMatchObject({ layers: expect.arrayContaining([expect.objectContaining({ type: 'adjustment', effects: expect.arrayContaining([expect.objectContaining({ type: 'exposure' })]) })]) });
  });
  it('refuses invalid input and a changed source before publication', () => {
    expect(() => correctPhotoTone({})).toThrow(PHOTO_TONE_COPY.invalidPolicy);
    expect(store.current.commitDocumentChange).not.toHaveBeenCalled();
    store.current.resourceBridge = { captureCompositeSample: () => { store.current.document = createBlankDocument(8, 8); return { width: 16, height: 16, data: pixels }; } };
    expect(() => correctPhotoTone(policy)).toThrow(PHOTO_TONE_COPY.sampleUnavailable);
    expect(store.current.commitDocumentChange).not.toHaveBeenCalled();
  });
  it('reports refused publication', () => {
    store.current.commitDocumentChange = vi.fn(() => null);
    expect(() => correctPhotoTone(policy)).toThrow(PHOTO_TONE_COPY.publicationRefused);
  });
});
