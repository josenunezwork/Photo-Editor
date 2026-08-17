// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { CreativeStudioWorkspace, type CreativeStudioController } from './CreativeStudioWorkspace';
import { isAutomationWorkspaceTarget } from '@/lib/keymap';

afterEach(cleanup);

function controller(overrides: Partial<CreativeStudioController> = {}): CreativeStudioController {
  return {
    activation: 'not-requested',
    invalidatePublicationActivation: vi.fn(),
    publishAsNewEditableDesign: vi.fn(async () => true),
    requestPublicationActivation: vi.fn(async () => false),
    saveBrief: vi.fn(async () => null),
    saveReferences: vi.fn(async () => null),
    submitCritique: vi.fn(async () => null),
    submitDecision: vi.fn(async () => null),
    submitDirection: vi.fn(async () => null),
    sourceAvailable: true,
    sourceStale: false,
    ...overrides,
  };
}

describe('CreativeStudioWorkspace', () => {
  it('keeps direction selection explicit and exposes the narrow-safe stage navigation', async () => {
    const user = userEvent.setup();
    render(<CreativeStudioWorkspace active controller={controller()} focusRequest={1} onClose={vi.fn()} returnFocusRef={{ current: null }} />);

    expect((screen.getByRole('button', { name: /Directions locked/ }) as HTMLButtonElement).disabled).toBe(true);
    await user.type(screen.getByRole('textbox', { name: /^Objective/ }), 'Launch a new collection');
    await user.type(screen.getByRole('textbox', { name: /^Audience/ }), 'Collectors');
    await user.type(screen.getByRole('textbox', { name: /^Deliverable/ }), 'Social post');
    await user.type(screen.getByRole('textbox', { name: /^Hierarchy/ }), 'Headline');
    await user.type(screen.getByRole('textbox', { name: /^Required Copy/ }), 'Now open');
    await user.type(screen.getByRole('textbox', { name: /^Constraints/ }), 'Use approved logo');
    await user.type(screen.getByRole('textbox', { name: /^Acceptance Criteria/ }), 'Readable at mobile size');
    await user.click(screen.getByRole('button', { name: /References$/ }));
    await user.upload(screen.getByLabelText(/choose local files/i, { selector: 'input' }), new File(['reference'], 'reference.png', { type: 'image/png' }));
    await user.click(screen.getByRole('button', { name: /Directions$/ }));
    expect(screen.getByRole('radiogroup', { name: 'Creative directions' })).toBeTruthy();
    const radios = screen.getAllByRole('radio');
    expect(radios).toHaveLength(3);
    expect(radios.every((radio) => !('checked' in radio ? Boolean((radio as HTMLInputElement).checked) : false))).toBe(true);
    expect(radios[0]?.closest('label')?.className).toContain('has-[:focus-visible]:ring-2');
    expect(radios[0]?.closest('label')?.className).toContain('forced-colors:outline-2');
    expect(screen.getByRole('button', { name: /Brief$/ }).className).toContain('min-h-11');
    expect(screen.getByRole('button', { name: /Deliver/ }).className).toContain('min-h-11');

    await user.click(screen.getByRole('radio', { name: /Editorial Signal/i }));
    expect((screen.getByRole('radio', { name: /Editorial Signal/i }) as HTMLInputElement).checked).toBe(true);
  });

  it('does not fabricate a controller when the checked host is unavailable', () => {
    render(<CreativeStudioWorkspace active controller={null} focusRequest={1} onClose={vi.fn()} returnFocusRef={{ current: null }} />);
    expect(screen.getByRole('heading', { name: 'Creative Studio Is Unavailable' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Open as New Editable Design' })).toBeNull();
  });

  it('marks every Studio control as a non-editor shortcut boundary while retaining Escape close', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    render(<CreativeStudioWorkspace active controller={controller()} focusRequest={1} onClose={onClose} returnFocusRef={{ current: null }} />);
    for (const target of [screen.getByRole('button', { name: 'Return to editor' }), screen.getByRole('textbox', { name: /^Objective/ }), screen.getByRole('button', { name: /^Brief$/ })]) {
      expect(isAutomationWorkspaceTarget(target)).toBe(true);
    }
    await user.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('isolates body-targeted editor shortcuts while the full-stage workspace is active', () => {
    document.documentElement.dataset.nonEditorWorkspaceActive = 'true';
    expect(isAutomationWorkspaceTarget(document.body)).toBe(true);
    delete document.documentElement.dataset.nonEditorWorkspaceActive;
  });
});
