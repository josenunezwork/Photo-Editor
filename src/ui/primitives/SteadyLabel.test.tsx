// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';

import { SteadyLabel } from './SteadyLabel';

afterEach(cleanup);

it('shows and speaks only the current words, and lays the other ones out unseen', () => {
  const view = render(<button type="button"><SteadyLabel busy={false} rest="Save" working="Saving…" /></button>);
  const button = screen.getByRole('button', { name: 'Save' });
  expect(button.textContent).toBe('Save');
  expect(button.querySelector('[data-reserve]')?.getAttribute('data-reserve')).toBe('Saving…');

  view.rerender(<button type="button"><SteadyLabel busy rest="Save" working="Saving…" /></button>);
  expect(button.textContent).toBe('Saving…');
  expect(button.querySelector('[data-reserve]')?.getAttribute('data-reserve')).toBe('Save');
});
