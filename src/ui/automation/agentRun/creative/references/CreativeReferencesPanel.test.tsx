// @vitest-environment jsdom
import { Blob as NodeBlob } from 'node:buffer';
import { IDBFactory } from 'fake-indexeddb';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { saveProject } from '@/lib/library/libraryDb';
import { loadCreativeExamplesV1 } from '@/lib/library/creativeExampleDb';
import { probeAiExampleEncodedDimensions } from '@/lib/image/encodedDimensions';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { createCreativeReferenceHostV1, CREATIVE_REFERENCE_HOST_COPY as copy } from './creativeReferenceHost';
import { CREATIVE_REFERENCE_COPY as referenceCopy } from './referenceCopy';
import { CreativeReferencesPanel } from './CreativeReferencesPanel';

beforeEach(async () => {
  vi.stubGlobal('Blob', NodeBlob);
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.stubGlobal('createImageBitmap', async (blob: Blob) => ({ ...await probeAiExampleEncodedDimensions(blob, blob.type), close() {} }));
  vi.stubGlobal('URL', class extends URL {
    static createObjectURL = vi.fn(() => 'blob:owned');
    static revokeObjectURL = vi.fn();
  });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => ({
    drawImage: vi.fn(), getImageData: (_x: number, _y: number, width: number, height: number) => ({ data: new Uint8ClampedArray(width * height * 4).fill(128) }),
  }) as unknown as CanvasRenderingContext2D);
  await saveProject({ id: 'project', name: 'Project', createdAt: 1, updatedAt: 1, documents: [] });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it('connects explicit Save, reviewed Use and actual Delete controls to the real Library adapter', async () => {
  const onPropose = vi.fn();
  const capture = vi.fn(async () => new Blob([new Uint8Array(encodeRgba8Png({ width: 2, height: 2, data: new Uint8Array(16).fill(255) }))], { type: 'image/png' }));
  const host = createCreativeReferenceHostV1({
    getSaveContext: () => ({ projectId: 'project', assignmentId: 'assignment', sourceDigest: 'a'.repeat(64), sourceGeneration: 1, candidateId: 'candidate', treatment: { templateId: 'temperature-v1', temperaturePermille: 180 } }),
    captureCurrentPreview: capture, onPropose,
  });
  const view = render(<CreativeReferencesPanel host={host} projectId="project" />);
  await waitFor(() => expect(screen.getByRole('button', { name: copy.save }).hasAttribute('disabled')).toBe(false));
  expect(capture).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: copy.save }));
  await screen.findByRole('button', { name: referenceCopy.useExample });
  expect(capture).toHaveBeenCalledOnce();
  expect(onPropose).not.toHaveBeenCalled();
  expect(await loadCreativeExamplesV1('project')).toMatchObject({ code: 'ready', events: [] });
  fireEvent.click(screen.getByRole('button', { name: referenceCopy.useExample }));
  await waitFor(() => expect(onPropose).toHaveBeenCalledExactlyOnceWith({ templateId: 'temperature-v1', temperaturePermille: 180 }));
  fireEvent.click(screen.getByRole('button', { name: referenceCopy.deleteExample }));
  await waitFor(() => expect(screen.queryByRole('button', { name: referenceCopy.useExample })).toBeNull());
  expect(await loadCreativeExamplesV1('project')).toMatchObject({ code: 'ready', examples: [], events: [] });
  view.unmount(); host.dispose();
});
