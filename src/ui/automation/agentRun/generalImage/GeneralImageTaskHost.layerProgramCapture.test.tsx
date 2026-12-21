// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_MODEL_CALL_CAPACITY_SCHEMA, GENERAL_IMAGE_PROTOCOL } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_LAYER_PROGRAM_FEATURE, GENERAL_IMAGE_LAYER_PROGRAM_HEADER } from '@/lib/automation/generalImage/layerProgramContract';
import { planWholePhotoScale } from '@/lib/automation/generalImage/wholePhotoScale';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { GeneralImageTaskHost } from './GeneralImageTaskHost';

const PAIRING_URI = `http://127.0.0.1:48732/#${'b'.repeat(64)}`;
const SOURCE_PIXELS = encodeGeneralImagePixels(2, 2, new Uint8Array(16).fill(120))!;

// The status `npm run engine` reports: a LayerProgram worker (header) that also offers the Gemini image service.
const ENGINE_STATUS = {
  version: GENERAL_IMAGE_PROTOCOL,
  workerId: 'engine-layer-program',
  runtime: 'ready' as const,
  provider: 'openai',
  model: GENERAL_IMAGE_TEST_POLICY.routine.model,
  providerReady: true,
  modelRouting: GENERAL_IMAGE_TEST_POLICY,
  modelCallCapacity: { version: GENERAL_IMAGE_MODEL_CALL_CAPACITY_SCHEMA, ready: true },
  imageService: { provider: 'gemini', model: 'gemini-nano-banana-2.1', executionRevision: 'gemini-image-jpeg-full-frame-auto-v4', maxCostMicrosPerCall: 500_000 },
};

const jsonResponse = (value: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json', ...headers } });

describe('Ask capture for a LayerProgram engine', () => {
  beforeEach(() => {
    if (typeof URL.createObjectURL !== 'function') {
      vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:test-preview'), revokeObjectURL: vi.fn() }));
    }
    useEditorStore.getState().setDocument(createDocument({
      id: 'doc-native', name: 'Photo', width: 1536, height: 1024,
      layers: [createRasterLayer({ id: 'base', name: 'Background', width: 1536, height: 1024 })], activeLayerId: 'base',
    }));
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  const run = async (layerProgram: boolean) => {
    const fetcher = vi.fn<typeof fetch>(async input => {
      const url = new URL(String(input));
      if (url.pathname === '/v1/status') return jsonResponse(ENGINE_STATUS, 200, layerProgram ? { [GENERAL_IMAGE_LAYER_PROGRAM_HEADER]: GENERAL_IMAGE_LAYER_PROGRAM_FEATURE } : {});
      if (url.pathname === '/v1/delivery-gate/status') return jsonResponse({ code: 'not-found' }, 404);
      return jsonResponse({}, 404);
    });
    vi.stubGlobal('fetch', fetcher);
    const capture = vi.fn(async () => ({
      binding: { documentId: 'doc-native', revision: 1, generation: 1 },
      sourceKey: 'src-1',
      asset: { id: 'source', name: 'Photo', role: 'source' as const, ...SOURCE_PIXELS },
    }));
    const actions = { generalImage: { capture, publish: vi.fn() } } as unknown as CanvasActions;
    render(<GeneralImageTaskHost initialGoal="Remove the white charging cable" revealAddress projectId={null} projects={[]} actions={actions} onClose={vi.fn()} />);

    fireEvent.change(await screen.findByLabelText('Image Engine address', { selector: 'input' }), { target: { value: PAIRING_URI } });
    fireEvent.click(screen.getByRole('button', { name: 'Connect' }));
    await waitFor(() => expect(fetcher.mock.calls.map(([u]) => String(u))).toContain('http://127.0.0.1:48732/v1/delivery-gate/status'));
    fireEvent.click(await screen.findByRole('button', { name: /Use Current Photo/i }));
    await waitFor(() => expect(capture).toHaveBeenCalled());
    const toggle = await screen.findByRole('checkbox', { name: /image service/i });
    if (!(toggle as HTMLInputElement).checked) fireEvent.click(toggle);
    fireEvent.click(await screen.findByRole('button', { name: /Use Current Photo/i }));
    await waitFor(() => expect(capture.mock.calls.length).toBeGreaterThanOrEqual(2));
    return capture.mock.calls as unknown as [unknown, { providerTarget?: { provider?: string } }][];
  };

  it('captures native working pixels, not the image service fixed canvas, with paid images allowed', async () => {
    for (const [, options] of await run(true)) {
      expect(options.providerTarget?.provider).toBe('python');
      const plan = planWholePhotoScale(1536, 1024, { providerTarget: options.providerTarget ?? null });
      expect(plan).toMatchObject({ requestWidth: 1536, requestHeight: 1024, downscaled: false });
    }
  });

  it('still sizes a whole-photo capture for the image service when the worker runs no LayerProgram', async () => {
    const [, options] = (await run(false)).at(-1)!;
    expect(options.providerTarget?.provider).toBe('gemini');
    expect(planWholePhotoScale(1536, 1024, { providerTarget: options.providerTarget ?? null })?.downscaled).toBe(true);
  });
});
