// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GeneralImageTaskHostProps } from './GeneralImageTaskHost';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { GENERAL_IMAGE_CANVAS_RESULT_COPY as RESULT_COPY } from './generalImageCanvasResultCopy';
import { GeneralImageTaskEntry } from './GeneralImageTaskEntry';
import { GENERAL_IMAGE_COPY as COPY } from './generalImageCopy';
import { GENERAL_IMAGE_SETUP_COPY as SETUP_COPY } from './generalImageSetupCopy';
import { generalImageSessionSetup } from './generalImageSessionSetup';

const connection = vi.hoisted(() => ({ phase: 'checking', worker: null }));
vi.mock('./generalImageConnection', () => ({ generalImageConnection: {
  get: () => connection,
  subscribe: () => () => undefined,
  reconnect: vi.fn(),
  disconnect: vi.fn(),
} }));
vi.mock('./GeneralImageTaskHost', () => ({
  GeneralImageTaskHost: ({ autoStartLocalUpscale, onComplete }: GeneralImageTaskHostProps) => <div data-testid="task-host">
    <button type="button" onClick={() => onComplete?.({ outcome: 'discarded' })}>discard</button>
    <button type="button" onClick={() => {
      const history = useEditorStore.getState().history;
      const before = { undo: [...history.undoStack], redo: [...history.redoStack] };
      useEditorStore.getState().addLayer({ name: 'Engine result' });
      onComplete?.({ outcome: 'kept', before, layerId: useEditorStore.getState().activeLayerId!, ...(autoStartLocalUpscale ? { upscale: true } : {}) });
    }}>keep</button>
  </div>,
}));

const base = { initialGoal: 'Draft words', actions: null, projectId: null, projects: [] };

afterEach(() => {
  cleanup();
  useEditorStore.getState().clearHistory();
  generalImageSessionSetup.clear();
});

type ExportProps = Partial<Pick<Parameters<typeof GeneralImageTaskEntry>[0], 'onExportKept' | 'exportKeptEnabled' | 'openRequest'>>;
/** Opens the engine panel from Ask's thread and ends it with `outcome`; returns the receipt line. */
async function finish(outcome: 'keep' | 'discard', props: ExportProps) {
  useEditorStore.setState({ document: createBlankDocument(8, 8, 'Photo') });
  render(<section data-creative-partner-host="true"><div data-ask-conversation-scroll="true" /><div data-ask-engine-receipt="true" /><textarea data-ask-composer="true" aria-label="Ask" /><GeneralImageTaskEntry {...base} {...props} /></section>);
  if (!props.openRequest) fireEvent.click(screen.getByRole('button', { name: SETUP_COPY.enterAddress }));
  fireEvent.click(await screen.findByRole('button', { name: outcome }));
  await waitFor(() => expect(document.querySelector('[data-general-image-completion]')).not.toBeNull());
  return document.querySelector<HTMLElement>('[data-general-image-completion]')!;
}
const exportButton = () => screen.queryByRole('button', { name: COPY.exportKept });

describe('the engine Kept receipt offers Export', () => {
  it('puts Export… between Undo and Refine This Result and runs it once per press', async () => {
    const onExportKept = vi.fn();
    const notice = await finish('keep', { onExportKept, exportKeptEnabled: true });
    expect(notice.closest('[data-ask-engine-receipt]')).not.toBeNull();
    expect([...notice.querySelectorAll('button')].map(button => button.textContent)).toEqual([RESULT_COPY.undo, COPY.exportKept, COPY.refineKept]);
    fireEvent.click(exportButton()!);
    expect(onExportKept).toHaveBeenCalledTimes(1);
    expect(notice.textContent).not.toContain(COPY.exportKeptUnavailable);
  });

  it('is absent after a discard and after Undo', async () => {
    const onExportKept = vi.fn();
    await finish('discard', { onExportKept, exportKeptEnabled: true });
    expect(exportButton()).toBeNull();
    cleanup();
    const notice = await finish('keep', { onExportKept, exportKeptEnabled: true });
    fireEvent.click(screen.getByRole('button', { name: RESULT_COPY.undo }));
    expect(notice.textContent).toContain(COPY.keptUndone);
    expect(exportButton()).toBeNull();
    expect(onExportKept).not.toHaveBeenCalled();
  });

  it.each([
    { name: 'missing', props: { exportKeptEnabled: true } },
    { name: 'disabled', props: { onExportKept: vi.fn(), exportKeptEnabled: false } },
    { name: 'not said to be enabled', props: { onExportKept: vi.fn() } },
  ])('is absent when the export command is $name', async ({ props }) => {
    const notice = await finish('keep', props);
    expect(exportButton()).toBeNull();
    expect([...notice.querySelectorAll('button')].map(button => button.textContent)).toEqual([RESULT_COPY.undo, COPY.refineKept]);
  });

  it.each([
    { name: 'throws', run: () => { throw new Error('no export'); } },
    { name: 'rejects', run: () => Promise.reject(new Error('no export')) },
  ])('says plainly in the receipt when Export $name', async ({ run }) => {
    const notice = await finish('keep', { onExportKept: run, exportKeptEnabled: true });
    fireEvent.click(exportButton()!);
    await waitFor(() => expect(notice.textContent).toContain(COPY.exportKeptUnavailable));
    expect(notice.querySelectorAll('[data-general-image-export-failed]')).toHaveLength(1);
    fireEvent.click(exportButton()!);
    await waitFor(() => expect(notice.querySelectorAll('[data-general-image-export-failed]')).toHaveLength(1));
  });

  it('offers Export after a kept upscale, which has no Refine', async () => {
    const onExportKept = vi.fn();
    const notice = await finish('keep', { onExportKept, exportKeptEnabled: true, openRequest: { id: 1, goal: 'Upscale', localUpscale: true } });
    expect([...notice.querySelectorAll('button')].map(button => button.textContent)).toEqual([RESULT_COPY.undo, COPY.exportKept]);
  });
});
