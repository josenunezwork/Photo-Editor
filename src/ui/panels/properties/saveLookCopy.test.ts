// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TooltipProvider } from '@/ui/primitives';
import { SaveLookWorkspace } from './SaveLookWorkspace';
import { SAVE_LOOK_COPY, defaultLookName, deleteLookText, savedLookText } from './saveLookCopy';

afterEach(cleanup);

describe('Save Look copy', () => {
  it('uses plain words with no storage mention', () => {
    expect(SAVE_LOOK_COPY.refresh).toBe('Refresh');
    expect(SAVE_LOOK_COPY.deleteAction).toBe('Delete Effect Preset');
    expect(SAVE_LOOK_COPY.title).toBe('Save Effect Preset');
    expect(SAVE_LOOK_COPY.custom).toBe('Custom Effect Preset');
    expect(deleteLookText(undefined)).toBe('Delete this preset?');
    expect(savedLookText('Warm')).toBe('Saved “Warm”.');
    expect(deleteLookText('Warm')).not.toMatch(/browser|storage/i);
    expect(deleteLookText(undefined)).not.toMatch(/browser|storage/i);
  });

  it('suggests a preset name, never the word the project uses for its looks', () => {
    expect(defaultLookName('  Product  ')).toBe('Product Preset');
    expect(defaultLookName('   ')).toBe('Custom Effect Preset');
  });

  it('explains the disabled Save when the name is empty', () => {
    const onSave = vi.fn();
    const review = { visit: 1, name: '', stale: false, phase: 'review', candidate: null, result: null, message: '',
      rows: [], included: new Set<string>() } as never;
    render(createElement(TooltipProvider, null, createElement(SaveLookWorkspace, { review, onNameChange: vi.fn(), onToggle: vi.fn(),
      onSave, onRefresh: vi.fn(), onClose: vi.fn(), onShowSavedLook: vi.fn() })));
    const submit = screen.getByRole('button', { name: SAVE_LOOK_COPY.save });
    const reason = screen.getByText('Name the preset to save it.');
    expect(submit.getAttribute('aria-disabled')).toBe('true');
    expect(submit.getAttribute('aria-describedby')).toBe(reason.id);
    fireEvent.submit(document.querySelector('form')!);
    expect(onSave).not.toHaveBeenCalled();
  });
});
