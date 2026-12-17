// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createBlankDocument } from '@/model/Document';
import { dialogCloseMeta } from '@/lib/shell/dialogMeta';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { createHistoryState } from '@/state/history';
import type { OpenDocumentCloseVisit } from '@/ui/canvas/hooks/useOpenDocumentCloseLauncher';
import { OpenDocumentCloseReviewHost } from '@/ui/canvas/OpenDocumentCloseReviewHost';
import { DIALOG_CANCEL_BUTTON_CLASS, DIALOG_SUBMIT_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';

import { DOCUMENT_CLOSE_REVIEW_COPY as COPY } from './documentCloseReviewCopy';
import type { CloseDocumentTab } from './documentCloseReviewModel';
import { OpenDocumentCloseReview } from './OpenDocumentCloseReview';

const SYNTHETIC_PREVIEW = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==';

function setupTabs() {
  useEditorStore.setState({
    ...useEditorStore.getInitialState(),
    document: createBlankDocument(4, 4, 'studio-bowl-sage'),
    history: createHistoryState(),
    hubOpen: false,
    dirty: true,
  });
  const session = useEditorStore.getState().captureDocumentSession();
  useDocumentTabsStore.setState({
    ...useDocumentTabsStore.getInitialState(),
    activeTabId: 'bowl',
    tabs: [
      {
        id: 'vase',
        title: 'studio-vase-blue',
        kind: 'document',
        dirty: false,
        memoryBytes: 0,
        preview: SYNTHETIC_PREVIEW,
        session: { ...session, document: createBlankDocument(4, 4, 'studio-vase-blue'), history: createHistoryState(), dirty: false },
      },
      {
        id: 'lamp',
        title: 'studio-lamp-coral',
        kind: 'document',
        dirty: false,
        memoryBytes: 0,
        session: { ...session, document: createBlankDocument(4, 4, 'studio-lamp-coral'), history: createHistoryState(), dirty: false },
      },
      {
        id: 'bowl',
        title: 'studio-bowl-sage',
        kind: 'document',
        dirty: true,
        memoryBytes: 5_300_000,
        preview: SYNTHETIC_PREVIEW,
        session,
      },
    ],
  });
}

function renderReview(method: CloseDocumentTab = vi.fn(() => Promise.resolve()), dismiss = vi.fn()) {
  const canvas = document.createElement('section');
  document.body.append(canvas);
  const editor = useEditorStore.getState();
  const visit: OpenDocumentCloseVisit = {
    token: 'ui-review',
    active: true,
    opener: null,
    canvas: new WeakRef(canvas),
    document: new WeakRef(editor.document!),
    history: new WeakRef(editor.history),
    epoch: editor.documentReplacementEpoch,
    tabId: 'bowl',
    hubOpen: false,
    method: new WeakRef(method),
  };
  const result = render(
    <OpenDocumentCloseReview
      adopt={() => true}
      currentMethod={() => method}
      dismiss={dismiss}
      editIsActive={() => false}
      nativeCloseDialogOpen={() => false}
      visit={visit}
    />,
  );
  return { ...result, visit, dismiss };
}

beforeEach(() => {
  setupTabs();
});

afterEach(() => {
  cleanup();
  document.body.replaceChildren();
});

describe('OpenDocumentCloseReview dialogParts surface', () => {
  it('renders a lifted surface with icon tile, one-line subtitle, no duplicated instruction copy, and filled primary CTA with count', () => {
    renderReview();

    const dialog = screen.getByRole('dialog', { name: COPY.title });
    expect(dialog.className).toContain('bg-elevated');
    expect(dialog.className).toContain('rounded-dialog');
    expect(dialog.className).not.toContain('bg-panel');
    expect(dialog.querySelector('[data-dialog-icon-tile="tool"]')).not.toBeNull();
    expect(dialog.textContent).toContain('3 open tabs · 1 unsaved');

    // Instruction copy is not duplicated visibly in body and footer.
    const explanationMatches = (dialog.textContent ?? '').split(COPY.explanation).length - 1;
    expect(explanationMatches).toBe(1);
    expect(screen.getByRole('status').className).toContain('sr-only');

    // Thumbnails render from detached tab preview strings.
    const previews = dialog.querySelectorAll('img');
    expect(previews.length).toBe(2);
    expect(previews[0]?.getAttribute('src')).toBe(SYNTHETIC_PREVIEW);

    // Primary button carries filled action style and updates with chosen count without duplicating the list.
    const primary = dialog.querySelector<HTMLButtonElement>('[data-close-review-primary="true"]')!;
    expect(primary.className).toBe(DIALOG_SUBMIT_BUTTON_CLASS);
    expect(primary.textContent).toBe('Review Tabs');
    expect(primary.disabled).toBe(true);

    fireEvent.click(screen.getByRole('checkbox', { name: COPY.choose(1, 'studio-vase-blue') }));
    expect(primary.textContent).toBe('Review 1 Tab');
    expect(primary.disabled).toBe(false);
    expect(screen.queryByRole('button', { name: COPY.remove(1, 'studio-vase-blue') })).toBeNull();

    const done = screen.getByRole('button', { name: COPY.done });
    expect(done.className).toBe(DIALOG_CANCEL_BUTTON_CLASS);
  });

  it('uses All/Unsaved segmented filtering and surfaces hidden chosen tabs with remove controls', () => {
    renderReview();

    fireEvent.click(screen.getByRole('checkbox', { name: COPY.choose(1, 'studio-vase-blue') }));

    // Filter to Unsaved via ToggleGroup.
    fireEvent.click(screen.getByRole('radio', { name: COPY.unsaved }));
    expect(screen.queryByRole('checkbox', { name: COPY.choose(1, 'studio-vase-blue') })).toBeNull();
    expect(screen.getByRole('checkbox', { name: COPY.choose(3, 'studio-bowl-sage') })).not.toBeNull();

    // Chosen tab hidden by filter stays visible and removable.
    const removeHidden = screen.getByRole('button', { name: COPY.remove(1, 'studio-vase-blue') });
    fireEvent.click(removeHidden);
    expect(screen.queryByRole('button', { name: COPY.remove(1, 'studio-vase-blue') })).toBeNull();
    expect(screen.getByRole('button', { name: COPY.reviewCount(0) })).toHaveProperty('disabled', true);
  });

  it('uses danger tone, white-on-red destructive primary, and non-duplicated consequence facts in review phase', () => {
    renderReview();

    fireEvent.click(screen.getByRole('checkbox', { name: COPY.choose(1, 'studio-vase-blue') }));
    fireEvent.click(screen.getByRole('button', { name: COPY.reviewCount(1) }));

    const dialog = screen.getByRole('dialog', { name: COPY.title });
    expect(dialog.querySelector('[data-dialog-icon-tile="danger"]')).not.toBeNull();

    const closeBtn = screen.getByRole('button', { name: COPY.close });
    expect(closeBtn.className).toContain('bg-danger-action');
    expect(closeBtn.className).toContain('text-white');
    expect(closeBtn.className).not.toContain('text-primary');
    expect(closeBtn.className).not.toContain('bg-panel');

    const skipBtn = screen.getByRole('button', { name: COPY.skip });
    expect(skipBtn.className).toBe(DIALOG_CANCEL_BUTTON_CLASS);

    // Consequence prose is not repeated twice; checklist rows present it cleanly.
    const consequenceMatches = (dialog.textContent ?? '').split(COPY.consequence).length - 1;
    expect(consequenceMatches).toBeLessThanOrEqual(2); // sr-only aria-describedby + sr-only status
    expect(dialog.querySelectorAll('[data-fact-tone]').length).toBeGreaterThanOrEqual(2);
  });

  it('renders stat counts in receipt phase and lets header close dismiss cleanly when idle', () => {
    const dismiss = vi.fn();
    const { visit } = renderReview(undefined, dismiss);

    // Clicking header close button while idle with zero records dismisses immediately.
    const iconClose = screen.getByRole('button', { name: dialogCloseMeta(COPY.title).ariaLabel });
    fireEvent.click(iconClose);
    expect(dismiss).toHaveBeenCalledWith(visit);

    // Re-render and skip one tab to reach receipt phase with DialogStatRow.
    cleanup();
    renderReview();
    fireEvent.click(screen.getByRole('checkbox', { name: COPY.choose(1, 'studio-vase-blue') }));
    fireEvent.click(screen.getByRole('button', { name: COPY.reviewCount(1) }));
    fireEvent.click(screen.getByRole('button', { name: COPY.skip }));

    const dialog = screen.getByRole('dialog', { name: COPY.title });
    expect(dialog.querySelector('[data-dialog-icon-tile="success"]')).not.toBeNull();
    expect(screen.getByText(COPY.statClosed)).not.toBeNull();
    expect(screen.getByText(COPY.statKept)).not.toBeNull();
    const dismissPrimary = screen.getByRole('button', { name: COPY.dismiss });
    expect(dismissPrimary.className).toBe(DIALOG_SUBMIT_BUTTON_CLASS);
  });

  it('renders OpenDocumentCloseReviewHost fallback card on bg-elevated with quiet action button', () => {
    const dismiss = vi.fn();
    render(
      <OpenDocumentCloseReviewHost
        launcher={{
          visit: null,
          Body: null,
          message: 'Opening tab review…',
          reviewOpenDocumentClose: vi.fn(),
          dismiss,
          currentMethod: vi.fn(),
          editIsActive: () => false,
          nativeCloseDialogOpen: () => false,
          adopt: () => false,
        }}
      />,
    );

    const card = screen.getByRole('region', { name: COPY.title });
    expect(card.className).toContain('bg-elevated');
    expect(card.className).toContain('rounded-dialog');
    expect(card.className).toContain('[box-shadow:var(--shadow-dialog)]');
    const btn = screen.getByRole('button', { name: 'Dismiss' });
    expect(btn.className).toContain(DIALOG_CANCEL_BUTTON_CLASS);
    act(() => {
      fireEvent.click(btn);
    });
    expect(dismiss).toHaveBeenCalledTimes(1);
  });
});
