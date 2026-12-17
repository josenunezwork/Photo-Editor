// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { ProjectDuplicateDialog, DUPLICATE_FACTS_COPY as F } from './ProjectDuplicateDialog';
import { PROJECT_CARD_COPY as COPY } from './projectCardCopy';

afterEach(cleanup);

describe('Duplicate Project dialog layout', () => {
  it('shows the cover pair and a checklist, keeps the importing line as a warning row and the semantics as the description', () => {
    render(<ProjectDuplicateDialog close={() => undefined} openCopy={() => undefined}
      view={{ source: { id: 'p', name: 'Portraits' }, phase: 'created', copy: { id: 'c', name: 'Portraits copy', count: 2 } }} />);
    const dialog = screen.getByRole('alertdialog', { name: COPY.duplicateTitle, description: COPY.duplicateSemantics });
    const covers = within(dialog).getByRole('group', { name: F.covers });
    expect(covers.textContent).toContain('Portraits');
    expect(covers.textContent).toContain('Portraits copy');
    const rows = within(within(dialog).getByRole('list', { name: F.label })).getAllByRole('listitem');
    expect(rows.map(row => row.getAttribute('data-fact-tone'))).toEqual(['success', 'success', 'muted', 'muted', 'warn']);
    expect(rows[4].textContent).toBe(COPY.duplicateSourceTiming);
    expect(rows[3].textContent).toBe(F.cloud + F.cloudValue);
    // One filled primary.
    const buttons = within(dialog).getAllByRole('button');
    expect(buttons.filter(button => button.className.includes('bg-action'))).toHaveLength(1);
  });
});
