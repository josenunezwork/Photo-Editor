// @vitest-environment jsdom
import { useState } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { ExportWidthSetApply, ExportWidthSetContext } from '@/ui/dialogs/ExportWidthSetOwner';
import type { ExportQueueDraft } from '@/ui/dialogs/exportWorkspaceModel';
import { ExportWidthSetReview } from './ExportWidthSetReview';
import { EXPORT_WIDTH_SET_COPY as COPY } from './exportWidthSetCopy';

afterEach(() => {
  cleanup();
});

const visit = { active: true };

function makeContext(overrides: Partial<ExportWidthSetContext> = {}): ExportWidthSetContext {
  const queue: ExportQueueDraft = { activeId: 1, items: [{ id: 1, included: true, scale: 1, suffix: '' }], nextId: 2 };
  return {
    visit, review: null, queue, scope: 'document', width: 1000, height: 500, fileName: 'photo', format: 'png', maxScale: 8,
    unavailableReason: null, isLive: () => true, ...overrides,
  };
}

function setup(onApply: ExportWidthSetApply) {
  const expected = makeContext();
  let current: ExportWidthSetContext | null = expected;
  const onReturn = vi.fn();
  const view = render(<div>
    <button type="button">Outside</button>
    <ExportWidthSetReview context={expected} expected={expected} getCurrent={() => current} onApply={onApply} onReturn={onReturn} />
  </div>);
  const rerender = (context: ExportWidthSetContext) => {
    current = context;
    view.rerender(<div>
      <button type="button">Outside</button>
      <ExportWidthSetReview context={context} expected={expected} getCurrent={() => current} onApply={onApply} onReturn={onReturn} />
    </div>);
  };
  return { expected, rerender, setCurrent: (context: ExportWidthSetContext | null) => { current = context; } };
}

function checkWidths(text = '500, 250') {
  fireEvent.change(screen.getByRole('textbox'), { target: { value: text } });
  fireEvent.click(screen.getByRole('button', { name: COPY.review }));
  expect(screen.getByRole('status').textContent).toBe(COPY.ready);
}

function pressReplace() {
  const replace = screen.getByRole('button', { name: COPY.replace });
  replace.focus();
  expect(document.activeElement).toBe(replace);
  fireEvent.click(replace);
}

const back = () => screen.getByRole('button', { name: COPY.return });

describe('ExportWidthSetReview focus when the review retires', () => {
  it('hands focus to Back to Sizes when Replace is refused', () => {
    const onApply = vi.fn<ExportWidthSetApply>(() => null);
    setup(onApply);
    checkWidths();
    pressReplace();
    expect(onApply).toHaveBeenCalledOnce();
    expect(screen.getByRole('status').textContent).toBe(COPY.refused);
    expect(document.activeElement).toBe(back());
  });

  it('hands focus to Back to Sizes when a pending replacement is not confirmed', () => {
    const replacement: ExportQueueDraft = { activeId: 1, items: [{ id: 1, included: true, scale: 0.5, suffix: '-500w' }], nextId: 2 };
    const other: ExportQueueDraft = { activeId: 1, items: [{ id: 1, included: true, scale: 0.25, suffix: '' }], nextId: 2 };
    const expected = makeContext();
    let commit = (_context: ExportWidthSetContext) => {};
    // The parent commits a queue in the same batch as the apply, but it is not the replacement.
    const onApply = vi.fn<ExportWidthSetApply>(() => { commit({ ...expected, queue: other }); return replacement; });
    function Host() {
      const [context, setContext] = useState(expected);
      commit = setContext;
      return <ExportWidthSetReview context={context} expected={expected} getCurrent={() => context} onApply={onApply} onReturn={() => {}} />;
    }
    render(<Host />);
    checkWidths();
    pressReplace();
    expect(onApply).toHaveBeenCalledOnce();
    expect(screen.getByRole('status').textContent).toBe(COPY.unconfirmed);
    expect(document.activeElement).toBe(back());
  });

  it('hands focus to Back to Sizes when the export context changes under the caret', () => {
    const { rerender } = setup(() => null);
    const textarea = screen.getByRole('textbox');
    textarea.focus();
    fireEvent.change(textarea, { target: { value: '320' } });
    rerender(makeContext({ fileName: 'other' }));
    expect(screen.getByRole('status').textContent).toBe(COPY.stale);
    expect((textarea as HTMLTextAreaElement).disabled).toBe(true);
    expect(document.activeElement).toBe(back());
  });

  it('hands focus to Back to Sizes when Check Widths finds the context stale', () => {
    const { setCurrent } = setup(() => null);
    fireEvent.change(screen.getByRole('textbox'), { target: { value: '320' } });
    setCurrent(null);
    const review = screen.getByRole('button', { name: COPY.review });
    review.focus();
    fireEvent.click(review);
    expect(screen.getByRole('status').textContent).toBe(COPY.stale);
    expect(document.activeElement).toBe(back());
  });

  it('leaves focus alone when it moved outside before the review retired', () => {
    const outside = { current: null as HTMLElement | null };
    // Focus leaves the review during the apply gesture; the refusal must not pull it back.
    setup(() => { outside.current = screen.getByRole('button', { name: 'Outside' }); outside.current.focus(); return null; });
    checkWidths();
    pressReplace();
    expect(screen.getByRole('status').textContent).toBe(COPY.refused);
    expect(document.activeElement).toBe(outside.current);
  });

  it('leaves focus alone when it moved outside before the context went stale', () => {
    const { rerender } = setup(() => null);
    fireEvent.change(screen.getByRole('textbox'), { target: { value: '320' } });
    const outside = screen.getByRole('button', { name: 'Outside' });
    outside.focus();
    rerender(makeContext({ fileName: 'other' }));
    expect(screen.getByRole('status').textContent).toBe(COPY.stale);
    expect(document.activeElement).toBe(outside);
  });

  it('leaves the caret in the textarea while the context stays the same', () => {
    const { rerender, expected } = setup(() => null);
    const textarea = screen.getByRole('textbox');
    textarea.focus();
    fireEvent.change(textarea, { target: { value: '320' } });
    rerender(expected);
    expect(document.activeElement).toBe(textarea);
  });
});
