// @vitest-environment jsdom
import { Blob as NodeBlob } from 'node:buffer';
import type { ComponentProps } from 'react';
import { IDBFactory } from 'fake-indexeddb';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { pngFixture } from '@/lib/referenceImages/testFixtures';
import { sha256Blob } from '@/lib/automation/core/digest';
import { saveProject } from '@/lib/library/libraryDb';
import { loadProjectContextV1, saveProjectContextRecordV1 } from '@/lib/library/creativeContinuityDb';
import { useLibraryStore } from '@/state/libraryStore';
import type { CreativeProjectExampleV1 } from '@/lib/automation/agent/creative/creativeSessionTypes';
import { createProjectContextController, type ProjectContextController } from './projectContextController';
import { ProjectContextWorkspaceAdapter } from './ProjectContextWorkspaceAdapter';
import { SAVED_CONTEXT_WORDS_COPY as WORDS_COPY } from './savedContextWordsCopy';
import { CONTEXT_COPY as COPY } from './contextCopy';

const owners: ProjectContextController[] = [];
let example: CreativeProjectExampleV1;
beforeEach(async () => {
  vi.stubGlobal('Blob', NodeBlob);
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.stubGlobal('createImageBitmap', async () => ({ width: 2, height: 2, close: vi.fn() }));
  vi.stubGlobal('URL', class extends URL { static createObjectURL = vi.fn(() => 'blob:preview'); static revokeObjectURL = vi.fn(); });
  const project = { id: 'project', name: 'Evening Portraits', createdAt: 1, updatedAt: 1, documents: [],
    brief: { objective: 'Natural light', keep: [], avoid: [], successChecks: [], updatedAt: 1 } };
  await saveProject(project); useLibraryStore.setState({ projects: [project] });
  example = { version: 'creative-project-example-v1', id: 'example', projectId: 'project', assignmentId: 'assignment',
    sourceDigest: 'a'.repeat(64), sourceGeneration: 1, candidateId: 'candidate', treatment: { templateId: 'temperature-v1', temperaturePermille: 180 },
    previewDigest: await sha256Blob(pngFixture()), createdAt: 1 };
});
afterEach(async () => { cleanup(); for (const owner of owners.splice(0)) owner.dispose(); await Promise.resolve(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
async function setup(presentation: Partial<ComponentProps<typeof ProjectContextWorkspaceAdapter>> = {}) {
  const install = vi.fn(() => true), invalidate = vi.fn(), capture = vi.fn(async () => ({ example, preview: pngFixture(), isCurrent: () => true }));
  const owner = createProjectContextController({ projectId: 'project', assignmentId: 'assignment', installContext: install, invalidateContext: invalidate, captureDirection: capture });
  owners.push(owner); await owner.refresh();
  render(<ProjectContextWorkspaceAdapter controller={owner} consumedManifest={null} canCaptureDirection onReturnToConversation={vi.fn()} {...presentation} />);
  return { owner, install, invalidate, capture };
}

async function saveQuestion() {
  const inventory = await loadProjectContextV1('project');
  if (inventory.code !== 'ready') throw new Error('Missing inventory');
  const result = await saveProjectContextRecordV1({ projectId: 'project', assignmentId: 'assignment-original', id: 'question',
    expectedProjectRevision: inventory.projectRevision, expectedRevision: null,
    payload: { version: 'project-context-payload-v1', scope: 'project', kind: 'unresolved-choice',
      text: 'Keep the window light natural', status: 'unresolved', reference: null } });
  expect(result.code).toBe('saved');
}
function visibleLayout() {
  vi.spyOn(document, 'hasFocus').mockReturnValue(true);
  vi.spyOn(HTMLElement.prototype, 'getClientRects').mockImplementation(function (this: HTMLElement) {
    return (this.isConnected && !this.closest('[hidden]') ? [new DOMRect(0, 0, 100, 40)] : []) as unknown as DOMRectList;
  });
}

it('keeps Review saved words focusable but inert while Forget asks for confirmation', async () => {
  visibleLayout(); await saveQuestion(); await setup();
  fireEvent.click(screen.getByRole('button', { name: COPY.inspect }));
  const launch = screen.getByRole<HTMLButtonElement>('button', { name: WORDS_COPY.launch });
  expect(launch.hasAttribute('aria-disabled')).toBe(false);
  fireEvent.click(screen.getByText(COPY.forgetTitle));
  fireEvent.click(screen.getByRole('button', { name: COPY.forgetAction }));
  await screen.findByRole('button', { name: COPY.forgetConfirm });
  expect(launch.getAttribute('aria-disabled')).toBe('true');
  expect(launch.disabled).toBe(false);
  act(() => launch.focus());
  fireEvent.click(launch);
  fireEvent.click(launch);
  expect(document.activeElement).toBe(launch);
  expect(screen.queryByRole('textbox', { name: WORDS_COPY.proposed })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: COPY.forgetCancel }));
  await waitFor(() => expect(launch.hasAttribute('aria-disabled')).toBe(false));
  fireEvent.click(launch);
  expect(await screen.findByRole('textbox', { name: WORDS_COPY.proposed })).toBeTruthy();
});
