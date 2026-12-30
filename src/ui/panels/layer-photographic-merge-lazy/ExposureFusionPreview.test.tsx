// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { registerShopReadyPort } from '@/lib/shell/shopReadyState';
import { createDocument, type Document as EditorDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import {
  buildLayerPhotographicMergeReview,
  LayerPhotographicMergeWorkspace,
} from './LayerPhotographicMergeWorkspace';

function makePattern(w: number, h: number, seed: number, gain = 1): Uint8Array {
  const data = new Uint8Array(w * h * 4);
  let s = seed >>> 0;
  const rand = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 0x100000000; };
  for (let i = 0; i < data.length; i += 4) { data[i] = 88; data[i + 1] = 88; data[i + 2] = 88; data[i + 3] = 255; }
  for (let k = 0; k < 56; k += 1) {
    const bx = Math.floor(rand() * w);
    const by = Math.floor(rand() * h);
    const bw = 6 + Math.floor(rand() * 14);
    const bh = 6 + Math.floor(rand() * 14);
    const v = Math.min(255, Math.round((45 + rand() * 150) * gain));
    for (let y = by; y < Math.min(h, by + bh); y += 1) {
      for (let x = bx; x < Math.min(w, bx + bw); x += 1) {
        const p = (y * w + x) * 4;
        data[p] = v; data[p + 1] = Math.min(255, Math.round(v * 0.96)); data[p + 2] = Math.min(255, Math.round(v * 0.9));
      }
    }
  }
  return data;
}

describe('ExposureFusionPreview inside LayerPhotographicMergeWorkspace', () => {
  let unregisterPort: (() => void) | null = null;

  afterEach(() => {
    unregisterPort?.();
    unregisterPort = null;
    cleanup();
  });

  function setupWorkspace(pixelsByLayerId: Readonly<Record<string, Uint8Array>>, contextLost = false) {
    const w = 96;
    const h = 64;
    const layers = Object.keys(pixelsByLayerId).map((id, idx) =>
      createRasterLayer({ id, name: `Shot ${idx + 1}`, width: w, height: h }));
    const doc = createDocument({ name: 'Bracket', width: w, height: h, layers, activeLayerId: layers[0]!.id });
    const ids = layers.map((l) => l.id);
    useEditorStore.getState().setDocument(doc);
    useEditorStore.getState().setLayerSelection(ids, ids[0]);

    const captureSample = vi.fn(async (target: EditorDocument) => ({
      width: w,
      height: h,
      data: pixelsByLayerId[target.activeLayerId ?? ''] ?? new Uint8Array(w * h * 4),
    }));
    const renderer = {
      isContextLost: () => contextLost,
      captureCompositeSampleAsync: captureSample,
    };
    unregisterPort = registerShopReadyPort({
      editIsActive: () => false,
      find: async () => null,
      markDirty: () => undefined,
      mend: async () => undefined,
      notify: () => undefined,
      renderer: () => renderer as never,
    });

    const review = buildLayerPhotographicMergeReview(doc, ids, new Set(ids));
    const onApply = vi.fn();
    const view = render(
      <LayerPhotographicMergeWorkspace
        bindContent={() => undefined}
        documentName={doc.name}
        message=""
        onApply={onApply}
        onClose={() => undefined}
        onPresent={() => true}
        onRefresh={() => undefined}
        phase="ready"
        review={review}
      />,
    );
    return { captureSample, onApply, view };
  }

  it('caches downsampled reads across Tone balance slider changes and forwards strength on Keep', async () => {
    const { captureSample, onApply } = setupWorkspace({
      'shot-0': makePattern(96, 64, 17, 0.55),
      'shot-1': makePattern(96, 64, 17, 1.0),
      'shot-2': makePattern(96, 64, 17, 1.55),
    });

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Compare single shot' })).toBeTruthy();
    });
    expect(captureSample).toHaveBeenCalledTimes(3);

    // Move Tone balance slider with keyboard: must NOT re-read layers or flash loading.
    const slider = screen.getByRole('slider', { name: 'Tone balance' });
    fireEvent.keyDown(slider, { key: 'ArrowRight' });
    fireEvent.keyDown(slider, { key: 'ArrowRight' });
    fireEvent.keyDown(slider, { key: 'End' });

    expect(screen.queryByText('Building preview…')).toBeNull();
    expect(captureSample).toHaveBeenCalledTimes(3);

    const keepBtn = screen.getByRole('button', { name: 'Keep' });
    expect(keepBtn.getAttribute('aria-disabled')).toBe('false');
    fireEvent.click(keepBtn);
    expect(onApply).toHaveBeenCalledWith('exposure-fusion', 1);
  });

  it('disables Keep, Tone balance slider, and Compare single shot when photos do not match', async () => {
    const { onApply } = setupWorkspace({
      'shot-0': makePattern(96, 64, 17, 1.0),
      'shot-1': makePattern(96, 64, 888, 1.0),
    });

    await waitFor(() => {
      expect(screen.getByText('These photos do not show the same scene, so nothing was merged.')).toBeTruthy();
    });
    expect(screen.queryByRole('button', { name: 'Compare single shot' })).toBeNull();
    expect(screen.queryByRole('list', { name: 'Result' })).toBeNull();
    const keepBtn = screen.getByRole('button', { name: 'Keep' });
    expect(keepBtn.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(keepBtn);
    expect(onApply).not.toHaveBeenCalled();

    const slider = screen.getByRole('slider', { name: 'Tone balance' });
    expect(slider.getAttribute('data-disabled')).not.toBeNull();
  });

  it('shows a plain unavailable message when preview capture is not available', async () => {
    setupWorkspace({
      'shot-0': makePattern(96, 64, 17, 0.55),
      'shot-1': makePattern(96, 64, 17, 1.55),
    }, true);

    await waitFor(() => {
      expect(screen.getByText('Preview is not available for these layers.')).toBeTruthy();
    });
  });
});
