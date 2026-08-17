// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { CreativeStudioWorkspace, type CreativeStudioController } from './CreativeStudioWorkspace';

afterEach(cleanup);

function controller(overrides: Partial<CreativeStudioController> = {}): CreativeStudioController {
  return {
    activation: 'not-requested',
    publishAsNewEditableDesign: vi.fn(async () => true),
    requestPublicationActivation: vi.fn(),
    sourceAvailable: true,
    sourceStale: false,
    ...overrides,
  };
}

describe('CreativeStudioWorkspace', () => {
  it('keeps direction selection explicit and exposes the narrow-safe stage navigation', async () => {
    const user = userEvent.setup();
    render(<CreativeStudioWorkspace active controller={controller()} focusRequest={1} onClose={vi.fn()} returnFocusRef={{ current: null }} />);

    await user.click(screen.getByRole('button', { name: /Directions$/ }));
    expect(screen.getByRole('radiogroup', { name: 'Creative directions' })).toBeTruthy();
    const radios = screen.getAllByRole('radio');
    expect(radios).toHaveLength(3);
    expect(radios.every((radio) => !('checked' in radio ? Boolean((radio as HTMLInputElement).checked) : false))).toBe(true);
    expect(screen.getByRole('button', { name: /Brief$/ }).className).toContain('min-h-11');
    expect(screen.getByRole('button', { name: /Deliver$/ }).className).toContain('min-h-11');

    await user.click(screen.getByRole('radio', { name: /Editorial Signal/i }));
    expect((screen.getByRole('radio', { name: /Editorial Signal/i }) as HTMLInputElement).checked).toBe(true);
  });

  it('requires an explicit current activation before publication', async () => {
    const user = userEvent.setup();
    const current = controller({ activation: 'ready' });
    render(<CreativeStudioWorkspace active controller={current} focusRequest={1} onClose={vi.fn()} returnFocusRef={{ current: null }} />);

    await user.click(screen.getByRole('button', { name: /Directions$/ }));
    await user.click(screen.getByRole('radio', { name: /Editorial Signal/i }));
    await user.click(screen.getByRole('button', { name: /Deliver$/ }));
    expect((screen.getByRole('button', { name: 'Open as New Editable Design' }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText('A complete brief is attached')).toBeTruthy();
  });
});
