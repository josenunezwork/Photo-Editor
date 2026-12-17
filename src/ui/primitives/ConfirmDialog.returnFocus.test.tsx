// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useRef, useState } from 'react';
import { afterEach, expect, it } from 'vitest';

import { ConfirmDialog } from './ConfirmDialog';

afterEach(cleanup);

/*
 * A confirmation that deletes the row that opened it leaves the dialog with no
 * opener to return to. The host names a local fallback, and ConfirmDialog
 * passes it through to Dialog so focus lands there, not on the page.
 */
function Host() {
  const [rows, setRows] = useState(['a']);
  const [pending, setPending] = useState<string | null>(null);
  const fallback = useRef<HTMLButtonElement>(null);
  return (
    <div>
      <button ref={fallback} type="button">List trigger</button>
      {rows.map((row) => (
        <button key={row} onClick={() => setPending(row)} type="button">Delete {row}</button>
      ))}
      {pending !== null ? (
        <ConfirmDialog
          body="Delete it?"
          confirmLabel="Delete"
          onConfirm={() => { setRows((current) => current.filter((row) => row !== pending)); setPending(null); }}
          onOpenChange={(open) => { if (!open) setPending(null); }}
          open
          returnFocusFallback={() => fallback.current}
          title="Delete Row"
        />
      ) : null}
    </div>
  );
}

it('focuses the fallback when the opener was removed by the confirmation', async () => {
  render(<Host />);
  const opener = screen.getByRole('button', { name: 'Delete a' });
  act(() => opener.focus());
  fireEvent.click(opener);
  const confirm = await screen.findByRole('button', { name: 'Delete' });
  await act(async () => { fireEvent.click(confirm); });

  expect(screen.queryByRole('button', { name: 'Delete a' })).toBeNull();
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'List trigger' })));
});
