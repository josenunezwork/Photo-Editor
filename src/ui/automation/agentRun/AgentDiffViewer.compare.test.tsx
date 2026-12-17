// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';

import { AgentDiffViewer } from './AgentDiffViewer';

afterEach(cleanup);

const renderViewer = () => render(<AgentDiffViewer afterDataUrl="data:image/png;base64,QUZURVI=" beforeDataUrl="data:image/png;base64,QkVGT1JF" height={90} width={160} />);

describe('AgentDiffViewer house compare look', () => {
  it('wipe: the divider carries the house grip and fading Before/After pills, all decoration', async () => {
    const user = userEvent.setup();
    const { container } = renderViewer();
    await user.click(screen.getByRole('button', { name: 'Wipe' }));
    const slider = screen.getByRole('slider', { name: 'Wipe divider position' });
    expect(slider.querySelector('[data-compare-grip="plain"]')).not.toBeNull();
    const pills = container.querySelector('[data-compare-pills]');
    expect(pills?.getAttribute('aria-hidden')).toBe('true');
    expect(pills?.querySelector('[data-compare-pill="before"]')?.textContent).toBe('Before');
    expect(pills?.querySelector('[data-compare-pill="after"]')?.textContent).toBe('After');
    fireEvent.keyDown(slider, { key: 'ArrowRight' });
    expect(slider.getAttribute('aria-valuenow')).toBe('52');
  });

  it('onion skin: After opacity is the custom fill bar, still a named slider over 0..100 with the same keys', async () => {
    const user = userEvent.setup();
    const { container } = renderViewer();
    await user.click(screen.getByRole('button', { name: 'Onion-skin' }));
    const slider = screen.getByRole('slider', { name: 'After opacity' });
    expect(container.querySelector('[data-fill-bar="After opacity"]')).not.toBeNull();
    expect(slider.getAttribute('aria-valuemin')).toBe('0');
    expect(slider.getAttribute('aria-valuemax')).toBe('100');
    expect(slider.getAttribute('aria-valuenow')).toBe('50');
    fireEvent.keyDown(slider, { key: 'ArrowRight' });
    expect(slider.getAttribute('aria-valuenow')).toBe('51');
    fireEvent.keyDown(slider, { key: 'ArrowLeft', shiftKey: true });
    expect(slider.getAttribute('aria-valuenow')).toBe('41');
    expect(slider.getAttribute('aria-valuetext')).toBe('41%');
  });
});
