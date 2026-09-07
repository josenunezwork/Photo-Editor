// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ProjectContextPayloadV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { SaveDirectionPanel, type SaveDirectionPanelProps } from './SaveDirectionPanel';
import { SavePreferencePanel, type SavePreferencePanelProps } from './SavePreferencePanel';
import { SaveUnresolvedChoicePanel } from './SaveUnresolvedChoicePanel';
import { contextDirectionFixture } from './contextUiFixtures';
import { CONTEXT_COPY as COPY } from './contextCopy';

afterEach(cleanup);
function directionProps(): SaveDirectionPanelProps {
  return { payload: contextDirectionFixture(), previewUrl: 'blob:preview', temperatureSelected: true, availability: { enabled: true }, pending: false,
    onNameChange: vi.fn(), onTemperatureSelected: vi.fn(), onSave: vi.fn(), onCancel: vi.fn() };
}
function preferenceProps(): SavePreferencePanelProps {
  return { payload: { version: 'project-context-payload-v1', scope: 'project', kind: 'veto', origin: 'written', text: 'No orange skin', reference: null },
    comparison: null, availability: { enabled: true }, pending: false, onScopeChange: vi.fn(), onWrittenTextChange: vi.fn(),
    onUseForEdit: vi.fn(), onSaveProject: vi.fn(), onCancel: vi.fn() };
}

describe('explicit context save', () => {
  it('requires a current preview and a selected qualified property for direction save', () => {
    const input = directionProps();
    const { rerender } = render(<SaveDirectionPanel {...input} temperatureSelected={false} />);
    expect((screen.getByRole('button', { name: COPY.save }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('checkbox', { name: COPY.temperature }));
    expect(input.onTemperatureSelected).toHaveBeenCalledExactlyOnceWith(true);
    expect(input.onSave).not.toHaveBeenCalled();
    rerender(<SaveDirectionPanel {...input} previewUrl={null} />);
    expect((screen.getByRole('button', { name: COPY.save }) as HTMLButtonElement).disabled).toBe(true);
    rerender(<SaveDirectionPanel {...input} />);
    fireEvent.click(screen.getByRole('button', { name: COPY.save }));
    expect(input.onSave).toHaveBeenCalledExactlyOnceWith(input.payload);
    expect(screen.queryByText(COPY.savedResult)).toBeNull();
  });

  it('does not lose direction input after quota failure or report success before authoritative feedback', () => {
    const input = directionProps();
    const { rerender } = render(<SaveDirectionPanel {...input} pending />);
    expect((screen.getByRole('textbox', { name: COPY.directionName }) as HTMLInputElement).value).toBe(input.payload.name);
    expect((screen.getByRole('button', { name: COPY.cancel }) as HTMLButtonElement).disabled).toBe(true);
    rerender(<SaveDirectionPanel {...input} feedback={<p role="status">{COPY.quota}</p>} />);
    expect(screen.getByText(COPY.quota)).not.toBeNull();
    expect(screen.queryByText(COPY.savedResult)).toBeNull();
    expect((screen.getByRole('textbox') as HTMLInputElement).value).toBe(input.payload.name);
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'New name' } });
    expect(input.onNameChange).toHaveBeenCalledExactlyOnceWith('New name');
  });

  it('defaults to This Edit and requires explicit project selection before save', () => {
    const input = preferenceProps();
    const { rerender } = render(<SavePreferencePanel {...input} />);
    expect((screen.getByRole('radio', { name: COPY.thisEdit }) as HTMLInputElement).checked).toBe(true);
    expect(screen.getByText(COPY.writtenMeaning)).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: COPY.useForEdit }));
    expect(input.onUseForEdit).toHaveBeenCalledOnce();
    expect(input.onSaveProject).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('radio', { name: COPY.thisProject }));
    expect(input.onScopeChange).toHaveBeenCalledExactlyOnceWith('project');
    rerender(<SavePreferencePanel {...input} scope="project" />);
    fireEvent.click(screen.getByRole('button', { name: COPY.save }));
    expect(input.onSaveProject).toHaveBeenCalledExactlyOnceWith(input.payload);
  });

  it('keeps assignment use available when project persistence is unavailable', () => {
    const input = preferenceProps();
    const { rerender } = render(<SavePreferencePanel {...input} projectAvailability={{ enabled: false, reason: 'stale-context' }} />);
    expect((screen.getByRole('button', { name: COPY.useForEdit }) as HTMLButtonElement).disabled).toBe(false);
    rerender(<SavePreferencePanel {...input} scope="project" projectAvailability={{ enabled: false, reason: 'stale-context' }} />);
    expect((screen.getByRole('button', { name: COPY.save }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('shows actual compared evidence separately from a written veto and saves only on the explicit action', () => {
    const input = preferenceProps();
    const payload: ProjectContextPayloadV1 = { version: 'project-context-payload-v1', scope: 'project', kind: 'preference', origin: 'compared',
      property: 'temperature', reference: contextDirectionFixture().reference, eventId: 'event-1', settlementId: 'settlement-1', sourceDigest: 'a'.repeat(64) };
    render(<SavePreferencePanel {...input} payload={payload} comparison={<p>{COPY.reference('Inspected pair')}</p>} />);
    expect(screen.getByText(COPY.comparedMeaning)).not.toBeNull();
    expect(screen.queryByText(COPY.writtenMeaning)).toBeNull();
    expect(screen.getByText(COPY.reference('Inspected pair'))).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: COPY.cancel }));
    expect(input.onSaveProject).not.toHaveBeenCalled();
  });

  it('retains unresolved note text on refusal and never silently truncates to fit the schema', () => {
    const save = vi.fn(), change = vi.fn();
    const payload: Extract<ProjectContextPayloadV1, { kind: 'unresolved-choice' }> = { version: 'project-context-payload-v1', scope: 'project',
      kind: 'unresolved-choice', text: 'a'.repeat(241), reference: null, status: 'unresolved' };
    render(<SaveUnresolvedChoicePanel payload={payload} availability={{ enabled: true }} pending={false} onTextChange={change} onSave={save} onCancel={vi.fn()} />);
    expect((screen.getByRole('textbox') as HTMLTextAreaElement).value).toHaveLength(241);
    expect((screen.getByRole('button', { name: COPY.save }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.submit(screen.getByRole('form'));
    expect(save).not.toHaveBeenCalled();
  });
});
