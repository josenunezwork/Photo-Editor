// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { measureLookSample } from '@/lib/effect/lookFromPhotos/lookSampleMeasure';
import type { LookSampleProfile } from '@/lib/effect/lookFromPhotos/lookSampleTypes';
import type { LookPresetPreviewRequest } from '@/lib/shell/lookPresetPreview';

import { LooksMenuLauncher } from '@/ui/panels/adjust/LooksMenuLauncher';
import { LOOK_FROM_PHOTOS_COPY } from './lookFromPhotosCopy';
import type { SampleMeasureOutcome } from './lookFromPhotosWorkerHost';
import type { MeasureSampleWorkerItem } from './lookFromPhotos.worker';
import { MakeLookFromPhotosDialog } from './MakeLookFromPhotosDialog';

const measureMock = vi.fn<
  (
    items: readonly MeasureSampleWorkerItem[],
    signal: AbortSignal,
    onProgress?: (completed: number, total: number) => void,
  ) => Promise<readonly SampleMeasureOutcome[] | null>
>();

vi.mock('./lookFromPhotosWorkerHost', () => ({
  measureSampleFilesInWorker: (
    items: readonly MeasureSampleWorkerItem[],
    signal: AbortSignal,
    onProgress?: (completed: number, total: number) => void,
  ) => measureMock(items, signal, onProgress),
}));

function warmTestProfile(offset = 0): LookSampleProfile {
  const width = 48;
  const height = 48;
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    const ny = (y + 0.5) / height;
    for (let x = 0; x < width; x += 1) {
      const nx = (x + 0.5) / width;
      const base = 0.08 + 0.84 * ny;
      const r = Math.min(1, base + 0.09 + offset * 0.01);
      const g = base;
      const b = Math.max(0, base - 0.09);
      const o = (y * width + x) * 4;
      data[o] = Math.round((nx < 0.35 ? r : Math.min(1, r * 1.05)) * 255);
      data[o + 1] = Math.round(g * 255);
      data[o + 2] = Math.round(b * 255);
      data[o + 3] = 255;
    }
  }
  return measureLookSample({ width, height, data });
}

const WARM_PROFILE = warmTestProfile(0);
const WARM_PROFILE_B = warmTestProfile(1);

function makeFile(name: string): File {
  return new File([new Uint8Array([1, 2, 3])], name, { type: 'image/jpeg' });
}

const origCreateObjectURL = URL.createObjectURL;
const origRevokeObjectURL = URL.revokeObjectURL;

beforeEach(() => {
  measureMock.mockReset();
  let urlSeq = 0;
  URL.createObjectURL = vi.fn(() => `blob:test-thumb-${(urlSeq += 1).toString()}`);
  URL.revokeObjectURL = vi.fn();
  measureMock.mockImplementation(async (items, _signal, onProgress) => {
    onProgress?.(items.length, items.length);
    return items.map((item, idx) => ({
      id: item.id,
      name: item.name,
      profile: idx % 2 === 0 ? WARM_PROFILE : WARM_PROFILE_B,
      thumbBlob: new Blob(['thumb'], { type: 'image/jpeg' }),
    }));
  });
});

afterEach(() => {
  cleanup();
  URL.createObjectURL = origCreateObjectURL;
  URL.revokeObjectURL = origRevokeObjectURL;
});

describe('MakeLookFromPhotosDialog lifecycle and contracts', () => {
  it('hides its canvas preview on Leave out (all), Clear, Cancel, and Escape, and restores on focus', async () => {
    const requests: LookPresetPreviewRequest[] = [];
    const previewLookPreset = vi.fn((req: LookPresetPreviewRequest) => {
      requests.push(req);
      return true;
    });
    const onClose = vi.fn();

    render(
      <MakeLookFromPhotosDialog
        canAddToLayer
        layerId="layer-1"
        onClose={onClose}
        onSavedLook={vi.fn()}
        open
        previewLookPreset={previewLookPreset}
      />,
    );

    const fileInput = document.querySelector<HTMLInputElement>('[data-look-from-photos-input="true"]')!;
    fireEvent.change(fileInput, { target: { files: [makeFile('one.jpg'), makeFile('two.jpg')] } });

    await waitFor(() => {
      expect(requests.some((r) => r.kind === 'show' && r.layerId === 'layer-1')).toBe(true);
    });

    // Leaving out every sample must immediately hide the canvas preview.
    requests.length = 0;
    const toggles = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-look-sample-toggle="true"]'));
    expect(toggles).toHaveLength(2);
    fireEvent.click(toggles[0]!);
    fireEvent.click(toggles[1]!);
    await waitFor(() => {
      expect(requests).toContainEqual({ kind: 'hide', layerId: 'layer-1', presetId: 'look-from-photos-preview' });
    });

    // Re-including one sample restores the preview; window focus after OS picker cancel re-issues show.
    requests.length = 0;
    fireEvent.click(toggles[0]!);
    await waitFor(() => {
      expect(requests.some((r) => r.kind === 'show')).toBe(true);
    });
    requests.length = 0;
    fireEvent(window, new Event('focus'));
    expect(requests.some((r) => r.kind === 'show' && r.layerId === 'layer-1')).toBe(true);

    // Clear must hide the canvas preview.
    requests.length = 0;
    fireEvent.click(screen.getByRole('button', { name: LOOK_FROM_PHOTOS_COPY.clearAll }));
    expect(requests).toContainEqual({ kind: 'hide', layerId: 'layer-1', presetId: 'look-from-photos-preview' });

    // Cancel must hide the canvas preview.
    fireEvent.change(fileInput, { target: { files: [makeFile('three.jpg')] } });
    await waitFor(() => {
      expect(requests.some((r) => r.kind === 'show')).toBe(true);
    });
    requests.length = 0;
    fireEvent.click(screen.getByRole('button', { name: LOOK_FROM_PHOTOS_COPY.cancel }));
    expect(requests).toContainEqual({ kind: 'hide', layerId: 'layer-1', presetId: 'look-from-photos-preview' });
    expect(onClose).toHaveBeenCalledTimes(1);

    // Escape must also hide the canvas preview.
    cleanup();
    requests.length = 0;
    onClose.mockReset();
    render(
      <MakeLookFromPhotosDialog
        canAddToLayer
        layerId="layer-2"
        onClose={onClose}
        onSavedLook={vi.fn()}
        open
        previewLookPreset={previewLookPreset}
      />,
    );
    const input2 = document.querySelector<HTMLInputElement>('[data-look-from-photos-input="true"]')!;
    fireEvent.change(input2, { target: { files: [makeFile('four.jpg')] } });
    await waitFor(() => {
      expect(requests.some((r) => r.kind === 'show' && r.layerId === 'layer-2')).toBe(true);
    });
    requests.length = 0;
    fireEvent.keyDown(document.body, { key: 'Escape' });
    await waitFor(() => {
      expect(requests).toContainEqual({ kind: 'hide', layerId: 'layer-2', presetId: 'look-from-photos-preview' });
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('queues a second drop behind an in-flight batch, uses worker thumbnails, and starts progress at 1 of N', async () => {
    expect(LOOK_FROM_PHOTOS_COPY.measuring(0, 3)).toBe('Measuring photo 1 of 3…');
    expect(LOOK_FROM_PHOTOS_COPY.measuring(2, 3)).toBe('Measuring photo 3 of 3…');

    const resolvers: Array<() => void> = [];
    const abortedSignals: boolean[] = [];
    measureMock.mockImplementation((items, signal) => new Promise((resolve) => {
      resolvers.push(() => {
        abortedSignals.push(signal.aborted);
        resolve(
          items.map((item, idx) => ({
            id: item.id,
            name: item.name,
            profile: idx % 2 === 0 ? WARM_PROFILE : WARM_PROFILE_B,
            thumbBlob: new Blob(['tiny-80x80'], { type: 'image/jpeg' }),
          })),
        );
      });
    }));

    render(
      <MakeLookFromPhotosDialog
        canAddToLayer
        layerId="layer-1"
        onClose={vi.fn()}
        onSavedLook={vi.fn()}
        open
        previewLookPreset={vi.fn(() => true)}
      />,
    );

    const dropHost = document.querySelector<HTMLElement>('[data-look-from-photos-dialog="true"]')!;
    const rawFileA = makeFile('first-24mp.jpg');
    const rawFileB = makeFile('second-24mp.jpg');

    fireEvent.drop(dropHost, { dataTransfer: { files: [rawFileA] } });
    await waitFor(() => expect(resolvers).toHaveLength(1));

    // Drop a second photo while the first batch is still measuring.
    fireEvent.drop(dropHost, { dataTransfer: { files: [rawFileB] } });

    // Raw File objects must NEVER be passed directly to URL.createObjectURL.
    expect(URL.createObjectURL).not.toHaveBeenCalledWith(rawFileA);
    expect(URL.createObjectURL).not.toHaveBeenCalledWith(rawFileB);

    await act(async () => { resolvers[0]!(); });
    await waitFor(() => expect(resolvers).toHaveLength(2));
    await act(async () => { resolvers[1]!(); });

    await waitFor(() => {
      expect(document.querySelectorAll('[data-look-sample-id]')).toHaveLength(2);
    });
    expect(abortedSignals).toEqual([false, false]);
    expect(URL.createObjectURL).not.toHaveBeenCalledWith(rawFileA);
    expect(URL.createObjectURL).not.toHaveBeenCalledWith(rawFileB);

    // Out-of-range Strength clamps and explains why via ClampNotice.
    const strengthInput = screen.getByRole('spinbutton', { name: 'Strength value' });
    fireEvent.focus(strengthInput);
    fireEvent.change(strengthInput, { target: { value: '200' } });
    fireEvent.keyDown(strengthInput, { key: 'Enter' });
    expect(screen.getByText(/Strength set to the 100% maximum\./)).toBeTruthy();
  });

  it('closes the dialog when the active document changes', async () => {
    const { rerender } = render(
      <LooksMenuLauncher
        active
        canAddToLayer
        canSaveCurrent={false}
        documentId="doc-a"
        layerId="layer-a"
        onOpenSaveLook={vi.fn()}
        onSavedLook={vi.fn()}
        previewLookPreset={vi.fn(() => true)}
        stopLookPresetPreview={vi.fn(() => false)}
      />,
    );

    const trigger = document.querySelector<HTMLButtonElement>('[data-looks-menu="true"]')!;
    fireEvent.keyDown(trigger, { key: 'Enter' });
    const item = await screen.findByRole('menuitem', { name: LOOK_FROM_PHOTOS_COPY.menuLabel });
    fireEvent.click(item);
    await waitFor(() => {
      expect(document.querySelector('[data-look-from-photos-dialog="true"]')).not.toBeNull();
    });

    rerender(
      <LooksMenuLauncher
        active
        canAddToLayer
        canSaveCurrent={false}
        documentId="doc-b"
        layerId="layer-b"
        onOpenSaveLook={vi.fn()}
        onSavedLook={vi.fn()}
        previewLookPreset={vi.fn(() => true)}
        stopLookPresetPreview={vi.fn(() => false)}
      />,
    );

    await waitFor(() => {
      expect(document.querySelector('[data-look-from-photos-dialog="true"]')).toBeNull();
    });
  });
});
