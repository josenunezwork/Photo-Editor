// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useEditorStore } from '@/state/editorStore';
import type { GuideVisit, GuideWorkspaceProps } from '@/ui/canvas/overlay/guideWorkflowTypes';

import { GuideWorkspace } from './GuideWorkspace';
import { GUIDE_WORKFLOW_COPY as COPY, guideRowText } from './guideWorkflowCopy';

const store = () => useEditorStore.getState();
let unsubscribe = () => {};
beforeEach(() => { store().setDocument(null); store().newDocument(400, 300, 'white'); store().clearHistory(); });
afterEach(() => { unsubscribe(); cleanup(); store().setDocument(null); });

function open() {
  const state = store();
  const visit: GuideVisit = {
    token: 'test', canvas: new WeakRef(document.body), opener: new WeakRef(document.body),
    document: new WeakRef(state.document!), history: new WeakRef(state.history), documentId: state.document!.id,
    epoch: state.documentReplacementEpoch, width: 400, height: 300, zenMode: state.zenMode,
    experienceMode: state.experienceMode, revision: state.document!.revision, showGuides: state.showGuides,
    retired: false, presented: true, busy: false, publication: null,
  };
  const props: GuideWorkspaceProps = { visit, message: '', close: vi.fn(), retire: () => { visit.retired = true; },
    reviewCurrent: vi.fn(), present: () => true,
    available: () => !visit.retired && store().document === visit.document.deref() && store().history === visit.history.deref(),
  };
  unsubscribe = useEditorStore.subscribe((next, previous) => {
    if (visit.busy && visit.publication && !visit.publication(next, previous)) visit.retired = true;
  });
  render(<GuideWorkspace {...props} />);
  return props;
}

describe('guide tools', () => {
  it('shows compact rows, exact editable coordinates, and identities only in Diagnostics', () => {
    store().addGuide('vertical', 123.456789);
    open();
    const row = guideRowText({ ...store().document!.guides[0]!, ordinal: 1 });
    expect(row).toContain('123.5 px');
    expect(guideRowText({ id: 'guide-near', ordinal: 1, orientation: 'vertical', position: 123.01 })).toContain('123.0 px');
    fireEvent.click(screen.getByRole('button', { name: row }));
    expect(screen.getByRole('textbox', { name: COPY.positionX })).toHaveProperty('value', '123.456789');
    const identity = screen.getByText(COPY.identity + ': ' + store().document!.guides[0]!.id);
    expect(identity.closest('details')?.open).toBe(false);
    expect(screen.getByRole('button', { name: row }).textContent).not.toContain('guide-');
    expect(guideRowText({ id: 'guide-whole', ordinal: 2, orientation: 'horizontal', position: 100 })).toContain('100 px');
  });

  it('Enter moves exactly once, while Escape restores the last committed value', () => {
    const id = store().addGuide('vertical', 123.456789)!;
    store().clearHistory();
    open();
    fireEvent.click(screen.getByRole('button', { name: guideRowText({ id, ordinal: 1, orientation: 'vertical', position: 123.456789 }) }));
    const field = screen.getByRole('textbox', { name: COPY.positionX });
    fireEvent.change(field, { target: { value: '144.12345' } });
    expect(store().history.undoStack).toHaveLength(0);
    fireEvent.keyDown(field, { key: 'Escape' });
    expect(field).toHaveProperty('value', '123.456789');
    expect(store().history.undoStack).toHaveLength(0);
    fireEvent.change(field, { target: { value: '144.12345' } });
    fireEvent.keyDown(field, { key: 'Enter', isComposing: true });
    expect(store().history.undoStack).toHaveLength(0);
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(store().document!.guides[0]!.position).toBe(144.12345);
    expect(store().history.undoStack).toHaveLength(1);
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(store().history.undoStack).toHaveLength(1);
    fireEvent.change(field, { target: { value: '999' } });
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(store().document!.guides[0]!.position).toBe(144.12345);
    fireEvent.keyDown(field, { key: 'Escape' });
    expect(field).toHaveProperty('value', '144.12345');
    store().undo();
    expect(store().document!.guides[0]!.position).toBe(123.456789);
  });

  it.each(['horizontal', 'vertical'] as const)('adds an editable %s guide at the centre with one exact Undo', (orientation) => {
    const before = store().document;
    open();
    expect(screen.getByText(COPY.rulerHint)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: orientation === 'horizontal' ? COPY.addHorizontal : COPY.addVertical }));
    expect(store().document!.guides).toHaveLength(1);
    expect(store().document!.guides[0]).toMatchObject({ orientation, position: orientation === 'horizontal' ? 150 : 200 });
    expect(screen.getByRole('textbox')).toHaveProperty('value', orientation === 'horizontal' ? '150' : '200');
    expect(store().history.undoStack).toHaveLength(1);
    store().undo();
    expect(store().document).toBe(before);
  });

  it('refuses adding after the reviewed source is replaced', () => {
    open();
    store().newDocument(400, 300, 'white');
    const before = store().document;
    fireEvent.click(screen.getByRole('button', { name: COPY.addHorizontal }));
    expect(store().document).toBe(before);
    expect(store().document!.guides).toHaveLength(0);
  });
});
