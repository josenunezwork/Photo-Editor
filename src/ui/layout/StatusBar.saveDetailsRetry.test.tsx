// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

// Save Details is first-use (not install-precached), so an offline first open must offer Retry.
const load = vi.hoisted(() => ({ failuresLeft: 1 }));
const destination = vi.hoisted(() => Object.freeze({
  tabId: 'tab-1', documentId: 'doc-1', documentEpoch: 1, kind: 'download' as const, fileName: null, openedFileName: null,
}));

vi.mock('@/ui/primitives', () => ({
  Tooltip: ({ children }: { children: ReactNode }) => <>{children}</>,
  Dialog: ({ title, children }: { title: string; children: ReactNode }) => <div role="dialog" aria-label={title}>{children}</div>,
}));
vi.mock('@/ui/canvas/CanvasActionsContext', () => ({
  useCanvasActionsView: () => ({ renderPrecision: null, readProjectSaveDestination: () => destination }),
}));
vi.mock('@/ui/layout/AutosaveProtectionIndicator', () => ({ AutosaveProtectionIndicator: () => null }));
vi.mock('@/ui/dialogs/ProjectSaveDetailsDialog', () => ({
  get ProjectSaveDetailsDialog() {
    if (load.failuresLeft > 0) {
      load.failuresLeft -= 1;
      throw new TypeError('Failed to fetch dynamically imported module: /document-close-review-lazy/document-close-review.js');
    }
    return () => <div role="dialog" aria-label="Loaded save details" />;
  },
}));

import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { PROJECT_SAVE_DETAILS_COPY } from '@/ui/dialogs/projectSaveDetailsCopy';
import { LAZY_SURFACE_COPY } from './lazySurfaceCopy';
import { StatusBar } from './StatusBar';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('StatusBar Save Details first-use load', () => {
  it('offers Retry after a failed fetch and opens the details on retry', async () => {
    // The boundary catches the failed load and offers Retry; React's development build still reports the caught
    // render error through console.error, as in the sibling lazy-retry tests.
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    useEditorStore.setState({ document: createBlankDocument(20, 10, 'Poster', 72), dirty: true, experienceMode: 'essentials' });
    render(<StatusBar />);
    fireEvent.click(screen.getByRole('button', { name: new RegExp(PROJECT_SAVE_DETAILS_COPY.entry + '$') }));

    expect((await screen.findByRole('alert')).textContent).toBe(PROJECT_SAVE_DETAILS_COPY.loadFailure);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: LAZY_SURFACE_COPY.retry })); });

    expect(await screen.findByRole('dialog', { name: 'Loaded save details' })).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
