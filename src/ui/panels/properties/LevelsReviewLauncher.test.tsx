// @vitest-environment jsdom
import { createRef } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { LevelsReviewLauncher } from './LevelsReviewLauncher';
import { LEVELS_INLINE_COPY as COPY } from './toneWidgetsCopy';

afterEach(cleanup);
it('keeps Edit Levels Numbers focused on the inline fields and closes its action menu', () => {
  const ref = createRef<HTMLElement>();
  render(<section ref={ref}><details open><summary>Actions</summary><LevelsReviewLauncher active sectionRef={ref} /></details>
    <div data-levels-fields><input aria-label={COPY.fields.lowInput} defaultValue="51" /></div></section>);
  fireEvent.click(screen.getByRole('button', { name: COPY.edit }));
  expect(document.activeElement).toBe(screen.getByRole('textbox', { name: COPY.fields.lowInput }));
  expect(document.querySelector('details')?.open).toBe(false);
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(COPY.edit).toBe('Edit Levels Numbers');
});
