// @vitest-environment jsdom
import type { ReactElement } from 'react';
import { act, cleanup, render as baseRender } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { ContextualActionBarMount } from '@/ui/canvas/overlay/ContextualActionBarMount';
import { CONTEXTUAL_ACTION_BAR_PORTAL_ID } from '@/ui/canvas/overlay/ContextualActionBar';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { TooltipProvider } from '@/ui/primitives';
import { GeneralImageCanvasProgress, GeneralImageCanvasResult } from './GeneralImageCanvasResult';

// The app root supplies the one tooltip provider; a test mounts the component under one too.
const render = (ui: ReactElement) => baseRender(ui, { wrapper: TooltipProvider });

afterEach(() => { cleanup(); document.getElementById('canvas-workspace')?.remove(); document.getElementById(CONTEXTUAL_ACTION_BAR_PORTAL_ID)?.remove(); vi.unstubAllGlobals(); });

it('steps the Next strip aside for work and a result, restoring it after either ends', () => {
  const workspace = document.createElement('div'); workspace.id = 'canvas-workspace'; document.body.append(workspace);
  const host = document.createElement('div'); host.id = CONTEXTUAL_ACTION_BAR_PORTAL_ID; document.body.append(host);
  const doc = createBlankDocument(2, 1, 'Photo');
  act(() => useEditorStore.setState({ document: doc }));
  vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:result'), revokeObjectURL: vi.fn() }));
  const strip = render(<CanvasActionsProvider><TooltipProvider><ContextualActionBarMount visible commandCount={1} suggestions={[]} onRun={vi.fn()} onMoreActions={vi.fn()} /></TooltipProvider></CanvasActionsProvider>);
  expect(host.children.length).toBeGreaterThan(0);
  const work = render(<GeneralImageCanvasProgress documentId={doc.id} step="planning" latest={null} />);
  expect(host.children).toHaveLength(0);
  work.unmount();
  expect(host.children.length).toBeGreaterThan(0);
  const checking = render(<GeneralImageCanvasProgress documentId={doc.id} step="checking" latest={null} />);
  const result = render(<GeneralImageCanvasResult documentId={doc.id} candidateId="result" pixels={{ width: 2, height: 1, rgbaBase64: 'AAAA/wAAAP8=' }} keepLabel={null} busy={false} onKeep={vi.fn()} onTryAgain={vi.fn()} onDiscard={vi.fn()} />);
  expect(host.children).toHaveLength(0);
  checking.unmount();
  expect(host.children).toHaveLength(0);
  result.unmount();
  expect(host.children.length).toBeGreaterThan(0);
  strip.unmount();
});
