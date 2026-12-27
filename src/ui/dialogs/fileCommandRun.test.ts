import { afterEach, describe, expect, it, vi } from 'vitest';
import { stripLocalOnlyStatusForProvider } from '@/lib/automation/provider/localOnlyStatus';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import type { CanvasActions, InteractiveExportRequest } from '@/ui/canvas/CanvasActionsContext';
import { runExportCommand } from './fileCommandRun';

/** A file of 4000 bytes for each percent of quality. */
function editor() {
  const saved: InteractiveExportRequest[] = [];
  const exportCompositeWithMetadata = vi.fn(async (request: InteractiveExportRequest) => {
    const size = Math.round(request.quality! * 100) * 4000;
    if (request.takeFile) request.takeFile({ blob: { size } as Blob, fileName: request.fileName!, height: 1, width: 1 });
    else saved.push(request);
    return { status: 'download-requested' as const, fileName: request.fileName!, byteSize: size };
  });
  return { actions: { exportCompositeWithMetadata } as unknown as CanvasActions, saved };
}
const open = () => { useEditorStore.setState({ document: createBlankDocument(2000, 1000, 'Mug') }); };
afterEach(() => { useEditorStore.setState({ document: null }); });

describe('Export with values', () => {
  it('leaves the place out unless asked, and saves one file with the best quality under the limit', async () => {
    open();
    const { actions, saved } = editor();
    const receipt = await runExportCommand({ format: 'jpeg', maxKilobytes: 200, name: 'mug-shop', photoData: 'without-place', width: 1000 }, actions);
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({ fileName: 'mug-shop.jpg', maxBytes: 200_000, metadataPolicy: 'strip-location', quality: 0.5, scale: 0.5 });
    expect(receipt).toMatchObject({ height: 500, kilobytes: 200, quality: 50, sideEffect: 'external', status: 'applied', width: 1000 });
  });

  it.each([[{ name: '../mug' }, /without a folder/u], [{ width: 3000 }, /never larger/u], [{ maxKilobytes: 1 }, /No file was saved/u]])('saves nothing for %o', async (values, reason) => {
    open();
    const { actions, saved } = editor();
    expect(await runExportCommand({ format: 'jpeg', photoData: 'none', ...values }, actions)).toMatchObject({ reason: expect.stringMatching(reason) as string, status: 'no-op' });
    expect(saved).toHaveLength(0);
  });
});

it('takes the names of the open photos and of the last steps out of a status that goes to a provider', () => {
  expect(JSON.stringify(stripLocalOnlyStatusForProvider({ hasDocument: true, history: { latestSteps: ['Rename to My passport'], undoCount: 1 } }))).not.toContain('passport');
  expect(JSON.stringify(stripLocalOnlyStatusForProvider({ hasDocument: true, openPhotos: [{ inFront: true, name: 'My passport', number: 1 }] }))).not.toContain('passport');
});
