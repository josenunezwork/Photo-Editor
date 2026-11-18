// @vitest-environment jsdom
import { cleanup, fireEvent, render, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import type { LibraryProject } from '@/lib/library/types';
import { ProjectMethodRequest } from './ProjectMethodRequest';
import { HAND_BUILT_DEFAULTS, type HandBuiltMethodSettings } from './projectMethodHandBuilt';
import { PROJECT_METHODS_COPY as COPY } from './projectMethodsCopy';

afterEach(cleanup);

const project: LibraryProject = {
  id: 'catalogue', name: 'Catalogue', createdAt: 1, updatedAt: 1, documents: [],
  brief: { objective: '', keep: ['Keep the background white', 'Preserve label colours'], avoid: [], successChecks: [], updatedAt: 1 },
};

function Request({ brief = project.brief, onTry = vi.fn(), measuringMargin = false }: {
  brief?: LibraryProject['brief']; onTry?: () => void; measuringMargin?: boolean;
}) {
  const [settings, setSettings] = useState<HandBuiltMethodSettings>({ ...HAND_BUILT_DEFAULTS, name: '', request: '' });
  return <ProjectMethodRequest project={{ ...project, brief }} samples={[]} readSource={vi.fn()}
    lastRun={null} onBusy={vi.fn()} onRunChange={vi.fn()} onAuthored={vi.fn()}
    measuringMargin={measuringMargin}
    settings={settings} engineBusy={false} blockedReason={null} onSettingsChange={setSettings}
    onTry={onTry} onUseOnDevice={vi.fn()} localOnly />;
}

it('shows the white-background instruction only for a valid non-white choice and still lets the person try it', () => {
  const onTry = vi.fn();
  const view = render(<Request onTry={onTry} />);
  const background = within(view.getByRole('group', { name: COPY.background }));
  expect(background.queryByText(COPY.whiteBackgroundBrief)).toBeNull();
  fireEvent.click(background.getByRole('radio', { name: COPY.lightGrey }));
  expect(background.getByText(COPY.whiteBackgroundBrief)).toBeTruthy();
  fireEvent.click(view.getByRole('button', { name: COPY.tryOnSamples }));
  expect(onTry).toHaveBeenCalledTimes(1);
  fireEvent.change(background.getByRole('textbox', { name: COPY.backgroundHex }), { target: { value: '#FFFFFF' } });
  expect(background.queryByText(COPY.whiteBackgroundBrief)).toBeNull();
});

it('does not show the background note for an unrelated instruction', () => {
  const view = render(<Request brief={{ ...project.brief!, keep: ['Preserve label colours'] }} />);
  fireEvent.click(view.getByRole('radio', { name: COPY.lightGrey }));
  expect(view.queryByText(COPY.whiteBackgroundBrief)).toBeNull();
});

it('shows sample measurement progress beside Margin without blocking Try on Samples', () => {
  const onTry = vi.fn();
  const view = render(<Request measuringMargin onTry={onTry} />);
  const slider = view.getByRole('slider', { name: COPY.margin });
  const note = view.getByText(COPY.measuringChosenPhotos);
  expect(slider.getAttribute('aria-describedby')).toBe(note.id);
  const tryButton = view.getByRole('button', { name: COPY.tryOnSamples });
  expect(tryButton).toHaveProperty('disabled', false);
  fireEvent.click(tryButton);
  expect(onTry).toHaveBeenCalledOnce();
});
