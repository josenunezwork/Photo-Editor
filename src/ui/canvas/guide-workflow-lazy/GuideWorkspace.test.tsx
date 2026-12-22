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
  it('shows compact orientation-order rows, exact editable coordinates, and ids only in data attributes', () => {
    const id = store().addGuide('vertical', 123.456789)!;
    store().addGuide('horizontal', 100);
    open();
    const row = guideRowText({ ...store().document!.guides[0]!, ordinal: 1 });
    expect(row).toBe('Vertical 1 · 123.5 px');
    expect(guideRowText({ id: 'guide-near', ordinal: 1, orientation: 'vertical', position: 123.01 })).toBe('Vertical 1 · 123.0 px');
    expect(guideRowText({ id: 'guide-whole', ordinal: 2, orientation: 'horizontal', position: 100 })).toBe('Horizontal 2 · 100 px');
    const rowButton = screen.getByRole('button', { name: row });
    expect(rowButton.getAttribute('data-guide-id')).toBe(id);
    fireEvent.click(rowButton);
    expect(screen.getByRole('textbox', { name: COPY.positionX })).toHaveProperty('value', '123.456789');
    expect(document.body.textContent).not.toContain('guide-');
    expect(document.querySelector(`[data-guide-id="${id}"]`)).toBeTruthy();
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

  it.each(['horizontal', 'vertical'] as const)('adds an editable %s guide at the center, focuses the field, and has one exact Undo', (orientation) => {
    const before = store().document;
    open();
    expect(screen.getByText('Or drag from a ruler')).toBeTruthy();
    expect(screen.getByText(COPY.empty)).toBeTruthy();
    expect(screen.queryByRole('button', { name: COPY.next })).toBeNull();
    fireEvent.click(screen.getByRole('radio', { name: orientation === 'horizontal' ? COPY.horizontal : COPY.vertical }));
    fireEvent.click(screen.getByRole('button', { name: COPY.addGuide }));
    expect(store().document!.guides).toHaveLength(1);
    expect(store().document!.guides[0]).toMatchObject({ orientation, position: orientation === 'horizontal' ? 150 : 200 });
    const field = screen.getByRole('textbox');
    expect(field).toHaveProperty('value', orientation === 'horizontal' ? '150' : '200');
    expect(document.activeElement).toBe(field);
    expect(store().history.undoStack).toHaveLength(1);
    store().undo();
    expect(store().document).toBe(before);
  });

  it('accepts percent and center inputs, and nudges with Arrow keys', () => {
    const id = store().addGuide('horizontal', 10)!;
    store().clearHistory();
    open();
    fireEvent.click(screen.getByRole('button', { name: guideRowText({ id, ordinal: 1, orientation: 'horizontal', position: 10 }) }));
    const field = screen.getByRole('textbox', { name: COPY.positionY });

    fireEvent.change(field, { target: { value: '50%' } });
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(store().document!.guides[0]!.position).toBe(150);
    expect(store().history.undoStack).toHaveLength(1);

    fireEvent.change(field, { target: { value: '25%' } });
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(store().document!.guides[0]!.position).toBe(75);

    fireEvent.change(field, { target: { value: 'center' } });
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(store().document!.guides[0]!.position).toBe(150);

    fireEvent.change(field, { target: { value: '120%' } });
    expect(field.getAttribute('aria-invalid')).toBe('true');
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(store().document!.guides[0]!.position).toBe(150);

    fireEvent.change(field, { target: { value: '14.1' } });
    fireEvent.keyDown(field, { key: 'ArrowUp' });
    expect(field).toHaveProperty('value', '15.1');
    fireEvent.keyDown(field, { key: 'ArrowUp', shiftKey: true });
    expect(field).toHaveProperty('value', '25.1');
    fireEvent.keyDown(field, { key: 'ArrowDown' });
    expect(field).toHaveProperty('value', '24.1');
    fireEvent.keyDown(field, { key: 'ArrowDown', shiftKey: true });
    expect(field).toHaveProperty('value', '14.1');
    fireEvent.keyDown(field, { key: 'ArrowDown', shiftKey: true });
    fireEvent.keyDown(field, { key: 'ArrowDown', shiftKey: true });
    expect(field).toHaveProperty('value', '0');
    expect(store().document!.guides[0]!.position).toBe(150);
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(store().document!.guides[0]!.position).toBe(0);
  });

  it('adds another guide while some are listed, and focuses its position', () => {
    store().addGuide('horizontal', 20);
    open();
    fireEvent.click(screen.getByRole('button', { name: COPY.addVertical }));
    expect(store().document!.guides.at(-1)).toMatchObject({ orientation: 'vertical', position: 200 });
    expect(store().history.undoStack).toHaveLength(2);
    expect(document.activeElement).toHaveProperty('value', '200');
  });

  it('refuses adding after the reviewed source is replaced', () => {
    open();
    store().newDocument(400, 300, 'white');
    const before = store().document;
    fireEvent.click(screen.getByRole('button', { name: COPY.addGuide }));
    expect(store().document).toBe(before);
    expect(store().document!.guides).toHaveLength(0);
  });

  it('closes from the header ×, filters with a segmented control, and pages only past one page', () => {
    store().addGuide('vertical', 10);
    store().addGuide('horizontal', 20);
    const props = open();
    expect(screen.queryByRole('button', { name: COPY.next })).toBeNull();
    expect(screen.getByText('2 guides')).toBeTruthy();
    fireEvent.click(screen.getByRole('radio', { name: COPY.vertical }));
    expect(screen.getByText('1 guide')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Horizontal 1/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Close Guides dialog' }));
    expect(props.close).toHaveBeenCalledOnce();
  });

  describe('Locate when the view is already on the guide', () => {
    const centredOnGuide = () => {
      const id = store().addGuide('vertical', 200)!;
      store().clearHistory();
      if (!store().showGuides) store().toggleGuides();
      store().setCanvasSize({ width: 800, height: 600, dpr: 1 });
      store().setViewport({ zoom: 1, panX: 200, panY: 150 });
      const props = open();
      fireEvent.click(screen.getByRole('button', { name: guideRowText({ id, ordinal: 1, orientation: 'vertical', position: 200 }) }));
      return { id, props };
    };

    it('closes on the guide instead of reporting a failure', () => {
      const { id, props } = centredOnGuide();
      const viewport = store().viewport;
      fireEvent.click(screen.getByRole('button', { name: COPY.locate }));
      expect(store().viewport).toBe(viewport);
      expect(screen.queryByText(COPY.locateFailed)).toBeNull();
      expect(props.close).toHaveBeenCalledWith({ guide: { id, orientation: 'vertical', position: 200 }, zoom: 1, panX: 200, panY: 150, canvasWidth: 800, canvasHeight: 600 });
      expect(props.visit.retired).toBe(false);
    });

    it('still fails when the move is refused', () => {
      const { props } = centredOnGuide();
      const setViewport = store().setViewport;
      useEditorStore.setState({ setViewport: () => { throw new Error('fenced'); } });
      try {
        fireEvent.click(screen.getByRole('button', { name: COPY.locate }));
      } finally { useEditorStore.setState({ setViewport }); }
      expect(screen.getByText(COPY.locateFailed)).toBeTruthy();
      expect(props.close).not.toHaveBeenCalled();
    });
  });

  describe('keyboard focus', () => {
    const press = (name: string) => {
      const button = screen.getByRole('button', { name });
      button.focus();
      fireEvent.click(button);
    };
    const chooseRow = (id: string, ordinal: number, position: number) => {
      fireEvent.click(screen.getByRole('button', { name: guideRowText({ id, ordinal, orientation: 'vertical', position }) }));
    };

    it('Delete moves focus to Cancel, and Cancel returns it to Delete', () => {
      const id = store().addGuide('vertical', 120)!;
      open();
      chooseRow(id, 1, 120);
      press(COPY.delete);
      expect(document.activeElement).toBe(screen.getByRole('button', { name: COPY.cancelDelete }));
      press(COPY.cancelDelete);
      expect(document.activeElement).toBe(screen.getByRole('button', { name: COPY.delete }));
      expect(store().document!.guides).toHaveLength(1);
    });

    it('a confirmed delete focuses the first remaining guide row', () => {
      const first = store().addGuide('vertical', 120)!;
      const second = store().addGuide('vertical', 200)!;
      open();
      chooseRow(second, 2, 200);
      press(COPY.delete);
      press(COPY.confirmDelete);
      expect(store().document!.guides).toHaveLength(1);
      expect(screen.getByText(COPY.deleted)).toBeTruthy();
      expect(document.activeElement).toBe(screen.getByRole('button', { name: guideRowText({ id: first, ordinal: 1, orientation: 'vertical', position: 120 }) }));
    });

    it('a confirmed delete of the last guide focuses Add Guide', () => {
      const id = store().addGuide('vertical', 120)!;
      open();
      chooseRow(id, 1, 120);
      press(COPY.delete);
      press(COPY.confirmDelete);
      expect(store().document!.guides).toHaveLength(0);
      expect(document.activeElement).toBe(screen.getByRole('button', { name: COPY.addGuide }));
    });

    it('Next at the last page stays focused and aria-disabled instead of dropping focus', () => {
      for (let index = 0; index < 51; index += 1) store().addGuide('vertical', index + 1);
      open();
      const previous = screen.getByRole('button', { name: COPY.previous });
      expect(previous.getAttribute('aria-disabled')).toBe('true');
      expect(previous.hasAttribute('disabled')).toBe(false);
      press(COPY.next);
      const next = screen.getByRole('button', { name: COPY.next });
      expect(next.getAttribute('aria-disabled')).toBe('true');
      expect(next.hasAttribute('disabled')).toBe(false);
      expect(document.activeElement).toBe(next);
      const pageText = document.body.textContent;
      fireEvent.click(next);
      expect(document.body.textContent).toBe(pageText);
      expect(previous.getAttribute('aria-disabled')).toBeNull();
    });
  });
});
