import { describe, expect, it, vi } from 'vitest';

import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';

import { createAutomationActionsAdapter } from './useAutomationRuntime';

const EXPECTED_KEYS = [
  'exportComposite', 'fitToWindow', 'resizeCanvas',
  'adaptiveEqualize', 'anisotropicSmooth', 'cannyEdges', 'contentAwareFill',
  'crosshatchImage', 'dehazeImage', 'ditherImage', 'denoiseImage',
  'equalizeImage', 'extractImagePalette', 'halftoneImage', 'inkSketch',
  'lowPolyImage', 'matchColorToBelow', 'medianDenoise', 'generateNormalMap',
  'oilPaintImage', 'pixelArtImage', 'pixelSortImage', 'quantizeColors',
  'retinexImage', 'stippleImage', 'surfaceBlur', 'superpixelMosaic', 'tvDenoise',
  'openImageFile', 'showToast', 'withRevertedDocumentState',
  'withTransientImageDocument', 'withTransientLibrarySnapshotDocument',
  'snapshotComposite', 'isolateSubject', 'criticEvidence',
];

function actions(): CanvasActions {
  return {
    exportComposite: vi.fn(async () => undefined),
    fitToWindow: vi.fn(),
    resizeCanvas: vi.fn(),
  } as unknown as CanvasActions;
}

describe('createAutomationActionsAdapter', () => {
  it('installs the exact frozen allowlist as an enumerable null-prototype schema', () => {
    const adapter = createAutomationActionsAdapter(actions());

    expect(Object.getPrototypeOf(adapter)).toBeNull();
    expect(Object.isFrozen(adapter)).toBe(true);
    expect(Object.keys(adapter)).toEqual(EXPECTED_KEYS);
    for (const excluded of ['captureLibrarySnapshot', 'documentTabs', 'prepareReviewedExport', 'checkpointDiff']) {
      expect(excluded in adapter).toBe(false);
      expect(Object.keys(adapter)).not.toContain(excluded);
      expect(Reflect.get(adapter, excluded)).toBeUndefined();
    }
  });

  it('keeps optional keys enumerable while their current capability appears and disappears', async () => {
    const source = actions();
    const adapter = createAutomationActionsAdapter(source);

    expect('snapshotComposite' in adapter).toBe(true);
    expect(Object.keys(adapter)).toContain('snapshotComposite');
    expect(adapter.snapshotComposite).toBeUndefined();

    const first = vi.fn(async () => null);
    source.snapshotComposite = first;
    const wrapper = adapter.snapshotComposite;
    expect(typeof wrapper).toBe('function');
    await wrapper?.();
    expect(first).toHaveBeenCalledOnce();

    source.snapshotComposite = undefined as unknown as CanvasActions['snapshotComposite'];
    expect(adapter.snapshotComposite).toBeUndefined();
    expect(() => wrapper?.()).toThrow('Automation action snapshotComposite is unavailable.');
  });

  it('uses the current callback and source receiver when a stable wrapper is invoked', async () => {
    const source = actions() as CanvasActions & { marker: string };
    source.marker = 'first';
    const first = vi.fn(function (this: typeof source) { return Promise.resolve(this.marker); });
    const second = vi.fn(function (this: typeof source) { return Promise.resolve(this.marker + '-second'); });
    source.snapshotComposite = first as unknown as CanvasActions['snapshotComposite'];
    const adapter = createAutomationActionsAdapter(source);
    const wrapper = adapter.snapshotComposite!;

    source.marker = 'next';
    source.snapshotComposite = second as unknown as CanvasActions['snapshotComposite'];
    await expect(wrapper()).resolves.toBe('next-second');
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledOnce();
    expect(second.mock.instances[0]).toBe(source);
  });

  it('keeps live optional capabilities when the creative-series overlay spreads actions', () => {
    const source = actions();
    const snapshot = vi.fn(async () => null);
    const nativeTransient = vi.fn();
    source.snapshotComposite = snapshot;
    source.withTransientLibrarySnapshotDocument = nativeTransient;
    const adapter = createAutomationActionsAdapter(source);
    const overlay = {
      ...adapter,
      withTransientLibrarySnapshotDocument: vi.fn(),
    };

    expect(overlay.snapshotComposite).toBe(adapter.snapshotComposite);
    expect(overlay.withTransientImageDocument).toBeUndefined();
    expect(overlay.withTransientLibrarySnapshotDocument).not.toBe(nativeTransient);
  });

  it('preserves getter and method errors without substituting a fallback', async () => {
    const source = actions();
    const getterError = new Error('getter failed');
    Object.defineProperty(source, 'snapshotComposite', {
      configurable: true,
      enumerable: true,
      get() {
        expect(this).toBe(source);
        throw getterError;
      },
    });
    const adapter = createAutomationActionsAdapter(source);
    expect(() => adapter.snapshotComposite).toThrow(getterError);

    const methodError = new Error('method failed');
    Object.defineProperty(source, 'snapshotComposite', {
      configurable: true,
      enumerable: true,
      value: () => { throw methodError; },
    });
    expect(() => adapter.snapshotComposite!()).toThrow(methodError);
  });
});
