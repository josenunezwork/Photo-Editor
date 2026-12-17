// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ExportPresetPanel } from './ExportPresetPanel';
import { EXPORT_WORKSPACE_COPY as COPY } from './exportWorkspaceCopy';

function setup(over: { name?: string } = {}) {
  const actions = { apply: vi.fn(), delete: vi.fn(), name: vi.fn(), save: vi.fn(), replace: vi.fn(), cancel: vi.fn(), refresh: vi.fn() };
  const view = render(<ExportPresetPanel actions={actions} candidate={null} conflict={false} deepColor={false}
    dimensionsUnavailableReason={null} error={null} inventory={{ kind: 'readable', entries: [] }} name={over.name ?? 'Web'}
    picker={{ options: [], value: '', selectedName: null, empty: true }} previousSelection={false} replacement={null}
    retainedRows={[]} selectedPreset={null} sessionSelected={false} status="" />);
  return { actions, ...view };
}

describe('ExportPresetPanel layout', () => {
  afterEach(cleanup);

  it('uses the borderless surface language with no bordered or bg-input boxes and no 10px copy', () => {
    const { container } = setup();
    expect(container.querySelectorAll('.bg-input, [class*="border-border"], [class*="text-[10px]"]')).toHaveLength(0);
    expect(container.querySelector('section')?.className).toContain('rounded-floating');
    expect(screen.getByText(COPY.presetTitle).className).toContain('text-[11px]');
  });

  it('keeps Save and Enter-to-save behaviour', () => {
    const { actions } = setup();
    fireEvent.click(screen.getByRole('button', { name: COPY.save }));
    expect(actions.save).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(screen.getByLabelText(COPY.presetName), { key: 'Enter' });
    expect(actions.save).toHaveBeenCalledTimes(2);
  });

  it('disables Save without a name', () => {
    setup({ name: '' });
    expect((screen.getByRole('button', { name: /Save/ }) as HTMLButtonElement).disabled).toBe(true);
  });
});
