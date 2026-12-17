// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { AskPanelRail } from './AskPanelRail';

afterEach(() => { cleanup(); document.body.replaceChildren(); });

describe('AskPanelRail Ask launch', () => {
  it('seats a live Ask spark ahead of the panels, and only there', () => {
    render(<AskPanelRail />);
    const button = screen.getByRole('button', { name: 'Back to Ask' });
    expect(button.getAttribute('data-ask-panel-rail-ask')).toBe('true');
    expect(button.querySelectorAll('svg[data-ask-mark-live="true"]').length).toBe(1);
    expect(document.querySelectorAll('[data-ask-panel-rail] svg[data-ask-mark-live]').length).toBe(1);
    expect(screen.getAllByRole('button')[0]).toBe(button);
    for (const name of ['Layers', 'Inspector', 'History', 'Color']) expect(screen.getByRole('button', { name })).not.toBeNull();
  });

  it('engages on hover and focus, and lets go on leave and blur', () => {
    render(<AskPanelRail />);
    const button = screen.getByRole('button', { name: 'Back to Ask' });
    const engaged = () => button.querySelector('svg')!.getAttribute('data-ask-mark-engaged');
    expect(engaged()).toBeNull();
    fireEvent.pointerEnter(button);
    expect(engaged()).toBe('true');
    fireEvent.pointerLeave(button);
    expect(engaged()).toBeNull();
    fireEvent.focus(button);
    expect(engaged()).toBe('true');
    fireEvent.blur(button);
    expect(engaged()).toBeNull();
  });

  it('puts the cursor back in the Ask box', () => {
    render(<><textarea data-ask-composer="true" aria-label="Ask box" /><AskPanelRail /></>);
    fireEvent.click(screen.getByRole('button', { name: 'Back to Ask' }));
    expect(document.activeElement).toBe(screen.getByLabelText('Ask box'));
  });
});
