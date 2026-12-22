// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useEditorStore } from '@/state/editorStore';
import type { GuideVisit, GuideWorkspaceProps } from '@/ui/canvas/overlay/guideWorkflowTypes';

import { GuideWorkspace } from './GuideWorkspace';
import { GUIDE_WORKFLOW_COPY as COPY, guideRowText } from './guideWorkflowCopy';

const store = () => useEditorStore.getState();
let unsubscribe = () => {};
beforeEach(() => {
  store().setDocument(null); store().newDocument(400, 300, 'white'); store().clearHistory();
  if (store().showGuides) store().toggleGuides();
});
afterEach(() => { unsubscribe(); cleanup(); if (!store().showGuides) store().toggleGuides(); store().setDocument(null); });

function open(guideId?: string) {
  const state = store();
  const visit: GuideVisit = {
    token: 'test', guideId, canvas: new WeakRef(document.body), opener: new WeakRef(document.body),
    document: new WeakRef(state.document!), history: new WeakRef(state.history), documentId: state.document!.id,
    epoch: state.documentReplacementEpoch, width: 400, height: 300, zenMode: state.zenMode,
    experienceMode: state.experienceMode, revision: state.document!.revision, showGuides: state.showGuides,
    retired: false, presented: true, busy: false, publication: null,
  };
  const props: GuideWorkspaceProps = { visit, message: '', close: vi.fn(), retire: () => { visit.retired = true; },
    reviewCurrent: vi.fn(), present: () => true,
    available: () => !visit.retired && store().document === visit.document.deref() && store().history === visit.history.deref(),
  };
  // The launcher's store observer runs each visit publication check; Show Guides confirms visibility through it.
  unsubscribe = useEditorStore.subscribe((next, previous) => {
    if (visit.busy && visit.publication && !visit.publication(next, previous)) visit.retired = true;
  });
  const view = render(<GuideWorkspace {...props} />);
  // Show Guides renews the visit in place (renewGuideSource); the launcher then re-renders with the same props.
  const publish = () => view.rerender(<GuideWorkspace {...props} />);
  return { props, publish };
}

const rowName = (id: string, ordinal: number, position: number) => guideRowText({ id, ordinal, orientation: 'vertical', position });

describe('opened from a guide on the canvas', () => {
  it('starts on that guide with its position selected, ready to type over', () => {
    store().addGuide('vertical', 40);
    const id = store().addGuide('vertical', 120)!;
    open(id);
    const field = screen.getByRole<HTMLInputElement>('textbox', { name: COPY.positionX });
    expect(field.value).toBe('120');
    expect(document.activeElement).toBe(field);
    expect([field.selectionStart, field.selectionEnd]).toEqual([0, 3]);
    expect(store().history.undoStack).toHaveLength(2);
  });

  it('falls back to the list when that guide is gone', () => {
    store().addGuide('vertical', 40);
    open('missing');
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.getByText(COPY.choose)).toBeTruthy();
  });
});

describe('Show Guides keeps keyboard focus inside the workspace', () => {
  it('moves focus to Locate on Canvas when a guide is selected', () => {
    const id = store().addGuide('vertical', 120)!;
    store().clearHistory();
    const { publish } = open();
    expect(store().showGuides).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: rowName(id, 1, 120) }));
    const show = screen.getByRole('button', { name: COPY.show });
    show.focus();
    fireEvent.click(show);
    publish();
    expect(store().showGuides).toBe(true);
    expect(screen.queryByRole('button', { name: COPY.show })).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: COPY.locate }));
  });

  it('moves focus to the first guide row when nothing is selected', () => {
    const first = store().addGuide('vertical', 40)!;
    store().addGuide('vertical', 200);
    store().clearHistory();
    const { publish } = open();
    const show = screen.getByRole('button', { name: COPY.show });
    show.focus();
    fireEvent.click(show);
    publish();
    expect(store().showGuides).toBe(true);
    expect(document.activeElement).toBe(screen.getByRole('button', { name: rowName(first, 1, 40) }));
  });

  it('leaves focus alone when it was not lost', () => {
    const id = store().addGuide('vertical', 120)!;
    store().clearHistory();
    const { props, publish } = open();
    const row = screen.getByRole('button', { name: rowName(id, 1, 120) });
    row.focus();
    fireEvent.click(screen.getByRole('button', { name: COPY.show }));
    publish();
    expect(props.visit.showGuides).toBe(true);
    expect(document.activeElement).toBe(row);
  });
});
