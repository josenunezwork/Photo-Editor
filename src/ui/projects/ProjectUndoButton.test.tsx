// @vitest-environment jsdom
import { useEffect, useRef } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ProjectUndoButton } from './ProjectUndoButton';

const onUndo = vi.fn();
const onFocusLost = vi.fn();
afterEach(() => { cleanup(); vi.clearAllMocks(); });

function Field({ autoFocus }: { autoFocus: boolean }) {
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { if (autoFocus) input.current!.focus(); }, [autoFocus]);
  return <input ref={input} />;
}
const page = (undo: boolean, { busy = false, dialog = false } = {}) => <main>
  {undo ? <section><ProjectUndoButton busy={busy} className="" onFocusLost={onFocusLost} onUndo={onUndo}>Undo</ProjectUndoButton></section> : null}
  {dialog ? <Field autoFocus /> : null}
</main>;

it('reports lost focus once when it goes with focus on it, also after it was busy', async () => {
  const view = render(page(true));
  screen.getByRole('button').focus();
  view.rerender(page(true, { busy: true }));
  expect(document.activeElement).toBe(screen.getByRole('button'));
  fireEvent.click(screen.getByRole('button'));
  expect(onUndo).not.toHaveBeenCalled();
  view.rerender(page(false));
  await Promise.resolve();
  expect(onFocusLost).toHaveBeenCalledOnce();
});

it('says nothing when focus was not on it, or went to something that opened in its place', async () => {
  const view = render(page(true));
  view.rerender(page(false));
  await Promise.resolve();
  view.rerender(page(true));
  screen.getByRole('button').focus();
  view.rerender(page(false, { dialog: true }));
  await Promise.resolve();
  expect(document.activeElement).toBe(screen.getByRole('textbox'));
  expect(onFocusLost).not.toHaveBeenCalled();
});
