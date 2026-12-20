// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { askProjectExportRequest } from '@/lib/command/askProjectExport';
import { exportOutputDimensions } from '@/lib/export/exportOptions';
import { QUICK_EXPORT_PRESETS } from '@/lib/export/quickPresets';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { useLibraryStore } from '@/state/libraryStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import * as projectEditExport from '@/ui/projects/projectEditExport';

import { AskProjectExport, type AskProjectExportPlan } from './AskProjectExport';
import { ASK_PROJECT_COPY as COPY } from './askProjectCopy';
import * as askExportFileModule from './askProjectExportFile';

const encodeMocks = vi.hoisted(() => ({
  downloadBlob: vi.fn(),
  encodePixelsToBlob: vi.fn(),
  decodePngPixels: vi.fn(),
}));

vi.mock('@/lib/export/encode', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/export/encode')>(),
  downloadBlob: encodeMocks.downloadBlob,
  encodePixelsToBlob: encodeMocks.encodePixelsToBlob,
}));
vi.mock('@/lib/image/pngDecoder', () => ({
  canDecodePngWithoutColorConversion: () => true,
  decodePngPixels: encodeMocks.decodePngPixels,
}));

const makeRef = (id: string, title: string): LibraryDocumentRef => ({
  id,
  title,
  width: 600,
  height: 400,
  layerCount: 1,
  thumbnail: null,
  addedAt: 1,
  source: { kind: 'snapshot', tileDocumentId: `tile-${id}` },
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  encodeMocks.downloadBlob.mockReset();
  encodeMocks.encodePixelsToBlob.mockReset();
  encodeMocks.decodePngPixels.mockReset();
  useLibraryStore.setState({ projects: [] });
});

describe('AskProjectExport edge cases', () => {
  // Product defect: AskProjectExport.tsx:63 maps exported IDs by matching ref.title against entry.file.name
  // instead of tracking which ref.id actually succeeded. When two photos share the same title ("Mug.png")
  // and only the first exports (the second fails), onReply credits BOTH photo IDs as exported.
  it.fails('reports only the photo IDs that actually exported when two photos share a title and one fails', async () => {
    const p1 = makeRef('photo-1', 'Mug.png');
    const p2 = makeRef('photo-2', 'Mug.png');
    const project: LibraryProject = { id: 'proj', name: 'Shop', createdAt: 1, updatedAt: 1, documents: [p1, p2] };
    const plan: AskProjectExportPlan = {
      id: 1,
      project,
      photos: [p1, p2],
      request: askProjectExportRequest('export everything')!,
    };
    useLibraryStore.setState({ projects: [project], cullRequest: null, projectAutomationProjectId: null });

    vi.spyOn(askExportFileModule, 'askProjectExportFile').mockImplementation(async (_projectId, ref) => {
      if (ref.id === 'photo-1') return new File(['jpeg'], 'Mug.jpg', { type: 'image/jpeg' });
      throw new Error('Could not decode photo-2');
    });

    const onReply = vi.fn();
    render(<AskProjectExport plan={plan} actions={{} as CanvasActions} active onReply={onReply} />);
    fireEvent.click(screen.getByRole('button', { name: COPY.export }));

    await waitFor(() => expect(onReply).toHaveBeenCalledTimes(1));
    expect(encodeMocks.downloadBlob).toHaveBeenCalledTimes(1);
    // Only photo-1 succeeded; photo-2 failed and must NOT appear in the exported IDs list.
    expect(onReply).toHaveBeenCalledWith(COPY.exportedWithIssues(1, 1), ['photo-1']);
  });

  // Product defect: askProjectExportFile.ts:32 unconditionally passes resize: { mode: 'long-edge', value: pixels }
  // for long-edge presets (e.g. Web 2048 px) even when the source photo is smaller (600x400), causing
  // exportResizeDimensions to upscale the small photo to 2048x1365 instead of keeping native 600x400
  // (unlike quickExportScale in quickPresets.ts:137 and plannedBatchExportOutput in batchExportDimensions.ts:24).
  it.fails('does not upscale a small photo on a long-edge Ask export preset', async () => {
    const smallRef = makeRef('small-1', 'Thumbnail.png');
    const sourceFile = { type: 'image/png', arrayBuffer: async () => new ArrayBuffer(8) } as unknown as File;
    vi.spyOn(projectEditExport, 'projectEditExportFile').mockResolvedValue(sourceFile);
    encodeMocks.decodePngPixels.mockResolvedValue({ width: 600, height: 400, data: new Uint8Array(600 * 400 * 4) });
    encodeMocks.encodePixelsToBlob.mockResolvedValue(new Blob(['jpeg'], { type: 'image/jpeg' }));

    const webPreset = QUICK_EXPORT_PRESETS.find(preset => preset.id === 'web')!; // long-edge: 2048
    await askExportFileModule.askProjectExportFile('proj', smallRef, 'edited', webPreset, {} as CanvasActions);

    expect(encodeMocks.encodePixelsToBlob).toHaveBeenCalledTimes(1);
    const encodeOptions = encodeMocks.encodePixelsToBlob.mock.calls[0]![1];
    // Output dimensions for a 600x400 photo on a 2048 px long-edge cap must stay at native 600x400.
    expect(exportOutputDimensions(600, 400, encodeOptions)).toEqual({ width: 600, height: 400 });
  });
});
