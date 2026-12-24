// @vitest-environment jsdom
//
// The export preview and its size must be those of the file that is saved. Everything between the
// two is real here: the menu bar, the dialog, the save path and the encoders. Only the photo's
// pixels, the browser canvas (jsdom has none) and the browser download are stand-ins.
import { Blob as NodeBlob } from 'node:buffer';

import { cleanup, render, renderHook, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { encode as encodeJpegJs } from 'jpeg-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Compositor } from '@/engine/Compositor';
import type { EncodeOptions, PixelBuffer } from '@/lib/export/exportFormats';
import { QUICK_EXPORT_PRESETS } from '@/lib/export/quickPresets';
import { formatExportBytes } from '@/lib/export/exportSizePresets';
import { encodeWebpLossless } from '@/lib/export/webpLossless';
import { EXPORT_IMAGE_COPY } from '@/lib/shell/exportImageCopy';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { useCompositeExport, type CompositeExportPorts } from '@/ui/canvas/hooks/useCompositeExport';
import { EXPORT_FLOW_COPY } from '@/ui/dialogs/exportFlowCopy';
import { EXPORT_MORE_OPTIONS_LABEL } from '@/ui/dialogs/exportMoreOptions';
import { TooltipProvider } from '@/ui/primitives';

const WIDTH = 600, HEIGHT = 200;
const seam = vi.hoisted(() => ({
  actions: null as unknown,
  encodes: [] as Array<{ options: EncodeOptions; blob: Promise<Blob> }>,
  saved: [] as Blob[],
  pixels: null as unknown as () => PixelBuffer,
}));

vi.mock('@/lib/export/exportFormats', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/export/exportFormats')>(),
  decodeBlobToImageData: async () => seam.pixels(),
  downloadBlob: (blob: Blob) => { seam.saved.push(blob); },
  encodePixelsToBlob: (pixels: PixelBuffer, options: EncodeOptions) => {
    // The encoder the export worker runs, called directly: jsdom has no workers.
    const blob = import('@/lib/export/exportEncoders').then((encoder) => encoder.encodePixelsToBlob(pixels, options));
    seam.encodes.push({ options, blob });
    return blob;
  },
}));
vi.mock('@/lib/export/encoderWorker', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/export/encoderWorker')>(),
  warmExportSampleEncoder: () => undefined,
  encodePreviewInWorker: async (pixels: PixelBuffer, options: EncodeOptions) => ({
    blob: await (await import('@/lib/export/exportFormats')).encodePixelsToBlob(pixels, options),
  }),
}));
vi.mock('@/ui/canvas/CanvasActionsContext', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/ui/canvas/CanvasActionsContext')>(),
  useCanvasActions: () => seam.actions,
}));
vi.mock('@/ui/automation/shared/EditorCommandRegistry', () => ({
  useEditorCommandRegistry: () => ({
    clearCommands: vi.fn(), getCommands: () => [],
    getSnapshot: () => ({ commands: [], state: 'unpopulated', surfaceScope: null }),
    registerCommands: vi.fn(() => ({ release: vi.fn() })),
  }),
}));
vi.mock('@/ui/layout/CommandPalette', () => ({ CommandPalette: () => null }));
vi.mock('@/ui/hosted/HostedAccessGate', () => ({ HostedAccountButton: () => null }));
vi.mock('@/ui/canvas/overlay/NextStepsStrip', () => ({
  NEXT_STEPS_STRIP_PORTAL_ID: 'test-contextual-actions', NextStepsStrip: () => null,
}));

import { MenuBar } from './MenuBar';

/** A textured photo with a clear corner, so the fill color reaches the bytes too. */
seam.pixels = () => {
  const data = new Uint8Array(WIDTH * HEIGHT * 4);
  for (let y = 0; y < HEIGHT; y += 1) for (let x = 0; x < WIDTH; x += 1) {
    data.set([(x * 7 + y * 3) % 256, (x * y) % 251, (x ^ y) % 256, x < 40 && y < 40 ? 0 : 255], (y * WIDTH + x) * 4);
  }
  return { width: WIDTH, height: HEIGHT, data };
};

class TestCanvas {
  private image: ImageData | null = null;
  constructor(readonly width: number, readonly height: number) {}
  getContext() { return { putImageData: (image: ImageData) => { this.image = image; } }; }
  async convertToBlob({ type, quality = 1 }: { type: string; quality?: number }) {
    const image = this.image!;
    const bytes = type === 'image/webp'
      ? encodeWebpLossless({ width: image.width, height: image.height, data: new Uint8Array(image.data) })
      : encodeJpegJs({ width: image.width, height: image.height, data: image.data }, Math.round(quality * 100)).data;
    return new Blob([new Uint8Array(bytes)], { type });
  }
}
class TestImageData { constructor(readonly data: Uint8ClampedArray, readonly width: number, readonly height: number) {} }

const ports = (compositor: Compositor): CompositeExportPorts => ({
  compositeSnapshotIdentityMatches: () => true, compositorRef: { current: compositor },
  consumedReviewedExportsRef: { current: new Set() }, hasInlineTextDraft: () => false, rememberRecentFile: vi.fn(),
  reviewedExportSourceFitsBound: () => true, reviewedExportsRef: { current: new Map() }, showToast: vi.fn(),
});

/** Width and height from the file's own header. */
async function fileSize(blob: Blob): Promise<{ width: number; height: number }> {
  const view = new DataView(await blob.arrayBuffer());
  if (blob.type === 'image/png') return { width: view.getUint32(16), height: view.getUint32(20) };
  if (blob.type === 'image/webp') {
    return { width: (view.getUint32(24, true) & 0xffffff) + 1, height: (view.getUint32(27, true) & 0xffffff) + 1 };
  }
  for (let at = 2; ; at += 2 + view.getUint16(at + 2)) {
    const marker = view.getUint8(at + 1);
    if (marker === 0xc0 || marker === 0xc2) return { width: view.getUint16(at + 7), height: view.getUint16(at + 5) };
  }
}

beforeEach(() => {
  vi.stubGlobal('Blob', NodeBlob);
  vi.stubGlobal('OffscreenCanvas', TestCanvas);
  vi.stubGlobal('ImageData', TestImageData);
  vi.stubGlobal('URL', Object.assign(class extends URL {}, { createObjectURL: () => 'blob:preview', revokeObjectURL: () => undefined }));
  Element.prototype.scrollIntoView ??= () => undefined;
  seam.encodes.length = 0;
  seam.saved.length = 0;
});
afterEach(() => { cleanup(); localStorage.clear(); vi.unstubAllGlobals(); useEditorStore.setState({ document: null }); });

const PRESET_SIZE: Record<string, { width: number; height: number }> = { shop: { width: 2000, height: 2000 } };

afterEach(() => localStorage.removeItem('gimpshop:exportMoreOptions'));

describe.each([['in the worker', true], ['without a worker', false]])('export preview, encoded %s', (_name, worker) => {
  it.each(QUICK_EXPORT_PRESETS.map((preset) => preset.id))('shows the file the %s preset saves', async (presetId) => {
    if (worker) vi.stubGlobal('Worker', class {});
    useEditorStore.setState({ document: createBlankDocument(WIDTH, HEIGHT, 'Campaign', 300), hubOpen: false, experienceMode: 'pro' });
    const compositor = { readCompositePixelsSrgb: () => seam.pixels() } as unknown as Compositor;
    const save = renderHook(() => useCompositeExport(ports(compositor)));
    seam.actions = {
      deepColorExportAvailable: () => false,
      exportCompositeWithMetadata: save.result.current.exportCompositeWithMetadata,
      readExportPreviewPixels: async () => seam.pixels(),
      snapshotComposite: async () => ({ blob: new Blob(['source'], { type: 'image/png' }), dataUrl: 'data:,', width: WIDTH, height: HEIGHT, sourceWidth: WIDTH, sourceHeight: HEIGHT }),
    };
    const user = userEvent.setup({ delay: null });
    render(<TooltipProvider><MenuBar /></TooltipProvider>);
    await user.click(screen.getByRole('menuitem', { name: 'File' }));
    await user.click(await screen.findByRole('menuitem', { name: new RegExp('^' + EXPORT_IMAGE_COPY.menu) }));
    const presets = await screen.findByRole('group', { name: EXPORT_FLOW_COPY.presets }, { timeout: 10_000 });
    // The File menu locks the page's pointer until it has finished closing.
    await waitFor(() => expect(getComputedStyle(presets).pointerEvents).not.toBe('none'), { timeout: 10_000 });
    await user.click(presets.querySelector(`[data-export-preset="${presetId}"]`)!);
    const details = presetId !== 'webp'; // WebP files carry no author.
    if (details) {
      await user.click(screen.getByRole('button', { name: EXPORT_MORE_OPTIONS_LABEL }));
      await user.click(screen.getByRole('button', { name: /Author and copyright/u }));
      await user.type(screen.getByRole('textbox', { name: 'Author' }), 'Example Author');
      await user.tab();
    }
    // The preview settles on its last encode: wait until its size is on screen as measured, not the
    // previous size kept (dimmed) while the new setting encodes.
    let preview!: { options: EncodeOptions; bytes: Blob };
    await waitFor(async () => {
      const last = seam.encodes.at(-1)!;
      preview = { options: last.options, bytes: await last.blob };
      if (details) expect(preview.options.metadata).toEqual({ author: 'Example Author' });
      expect(document.body.textContent).toContain(formatExportBytes(preview.bytes.size));
      expect(document.querySelector('[data-export-encoded-bytes]')?.getAttribute('data-export-encoded-bytes')).toBe(String(preview.bytes.size));
    }, { timeout: 10_000 });

    await user.click(screen.getByRole('button', { name: /^Export (?:PNG|JPEG|WebP),/u }));
    await waitFor(() => expect(seam.saved).toHaveLength(1), { timeout: 10_000 });
    const saved = seam.saved[0]!;
    expect(await fileSize(preview.bytes)).toEqual(await fileSize(saved));
    expect(await fileSize(saved)).toEqual(PRESET_SIZE[presetId] ?? { width: WIDTH, height: HEIGHT });
    expect(Buffer.from(await preview.bytes.arrayBuffer()).equals(Buffer.from(await saved.arrayBuffer()))).toBe(true);
    expect(preview.options).toEqual(seam.encodes.at(-1)!.options);
  }, 30_000);
});
