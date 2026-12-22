// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { beforeAll, afterEach, expect, it, onTestFinished, vi } from 'vitest';
import { creativeAssignmentViewFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import { useEditorStore } from '@/state/editorStore';
import { generalImageConnection } from '@/ui/automation/agentRun/generalImage/generalImageConnection';
import { AskExperience, type AskExperienceProps } from './AskExperience';
import { ASK_COPY } from './askCopy';
import { ASK_OFFER_COPY } from './askOfferCopy';
import { ASK_PROJECT_COPY } from './host/askProjectCopy';
import { resetAskAreaState } from './area/askAreaState';
import { preloadAskOpenSurfaces } from '@/ui/automation/agentRun/creative/partner/AskExperience';
import { preloadEngineDoorBody } from '@/ui/automation/agentRun/generalImage/engineDoorSeat';

// The surfaces these tests read load behind lazy seats; fetch them first so they draw at once, as after Ask paints.
beforeAll(() => Promise.all([preloadAskOpenSurfaces(), preloadEngineDoorBody()]));

const initialMode = useEditorStore.getState().experienceMode;
afterEach(() => { cleanup(); resetAskAreaState(); useEditorStore.setState({ experienceMode: initialMode }); });

function props(overrides: Partial<AskExperienceProps> = {}): AskExperienceProps {
  const base = creativeAssignmentViewFixtureV1();
  return { view: { ...base, execution: 'idle', actions: { ...base.actions, stop: { enabled: true } } } as AskExperienceProps['view'],
    draft: { text: '', context: null }, onDraftChange: vi.fn(), onInput: vi.fn(), onKeep: vi.fn(),
    presentation: 'column', activeBody: 'conversation', onBodyChange: vi.fn(), onShowEditorPanels: vi.fn(), onRequestReview: vi.fn(),
    messages: [{ id: 'one', role: 'user', text: 'make it warmer' }, { id: 'two', role: 'user', text: 'more contrast' }],
    onUseRequestAsDraft: () => ({ code: 'staged' }), onStartFresh: vi.fn(), onApplyToOtherPhotos: vi.fn(), onOpenEngineDoor: vi.fn(),
    slots: { engineStatus: <p>npm run engine</p>, legacySwitch: <button type="button">Older Workspace</button>,
      context: <p>Context body</p>, activity: <p>Activity body</p> }, ...overrides };
}

const openMenu = () => {
  const options = document.querySelector<HTMLDetailsElement>('details[data-ask-header-options]')!;
  fireEvent.click(options.querySelector('summary')!);
  options.open = true;
  fireEvent(options, new Event('toggle'));
  return options.querySelector<HTMLElement>('[data-ask-options-popover]')!;
};

it('in Essentials and idle, More Options holds exactly Start Fresh, Apply to Other Photos… and Engine…', () => {
  useEditorStore.setState({ experienceMode: 'essentials' });
  const input = props();
  render(<AskExperience {...input} />);
  const menu = openMenu();
  const items = within(menu).queryAllByRole('button').filter(item => !item.closest('[hidden]'));
  expect(items.map(item => item.textContent)).toEqual([ASK_OFFER_COPY.startFresh, ASK_OFFER_COPY.applyToOthers, ASK_OFFER_COPY.engine]);
  for (const gone of [ASK_COPY.stop, ASK_COPY.useAsDraft, ASK_COPY.context, ASK_COPY.activity]) {
    expect(items.some(item => item.textContent?.includes(gone))).toBe(false);
  }
  expect(menu.textContent).not.toContain('npm run engine');
  expect(menu.querySelector('[role="radiogroup"], [role="radio"]')).toBeNull();
  fireEvent.click(within(menu).getByRole('button', { name: ASK_OFFER_COPY.engine }));
  expect(input.onOpenEngineDoor).toHaveBeenCalledTimes(1);
});

it('leaves Apply to Other Photos… out of More Options while nothing kept can be applied', () => {
  useEditorStore.setState({ experienceMode: 'essentials' });
  render(<AskExperience {...props({ onApplyToOtherPhotos: undefined })} />);
  const menu = openMenu();
  const items = within(menu).queryAllByRole('button').filter(item => !item.closest('[hidden]'));
  expect(items.map(item => item.textContent)).toEqual([ASK_OFFER_COPY.startFresh, ASK_OFFER_COPY.engine]);
  expect(menu.querySelector('[aria-disabled="true"]')).toBeNull();
});

it('in Pro keeps the view switcher and the older workspace, but no engine command, Put in Box rows or idle Stop', () => {
  useEditorStore.setState({ experienceMode: 'pro' });
  render(<AskExperience {...props()} />);
  const menu = openMenu();
  expect(within(menu).getByRole('radio', { name: ASK_COPY.context })).toBeTruthy();
  expect(within(menu).getByRole('button', { name: 'Older Workspace' })).toBeTruthy();
  expect(menu.textContent).not.toContain('npm run engine');
  expect(within(menu).queryAllByRole('button').some(item => item.textContent === ASK_COPY.useAsDraft || item.textContent === ASK_COPY.stop)).toBe(false);
});

it('opens the engine’s door from the header chip, not the menu', async () => {
  useEditorStore.setState({ experienceMode: 'essentials' });
  // The chip shows only to a browser that has had an engine (EXPERIENCE: no chip at all if never connected).
  const seenOff = vi.spyOn(generalImageConnection, 'get').mockReturnValue({ phase: 'absent', worker: null, seen: true });
  onTestFinished(() => { seenOff.mockRestore(); });
  const input = props();
  render(<AskExperience {...input} />);
  const chip = document.querySelector<HTMLButtonElement>('button[data-ask-engine-chip-button]');
  expect(chip).not.toBeNull();
  fireEvent.click(chip!);
  expect(input.onOpenEngineDoor).toHaveBeenCalledTimes(1);
  expect(document.querySelector<HTMLDetailsElement>('details[data-ask-header-options]')?.open).toBe(false);
  // The chip's own engine check settles before the page goes away.
  for (let i = 0; i < 4; i += 1) await act(async () => {});
  expect(screen.queryByText('npm run engine')).toBeNull();
});

it('draws no engine chip while an engine task is open: that task keeps its own paid choice, which the chip cannot know', () => {
  const seenOff = vi.spyOn(generalImageConnection, 'get').mockReturnValue({ phase: 'absent', worker: null, seen: true });
  onTestFinished(() => { seenOff.mockRestore(); });
  const input = props();
  const view = render(<AskExperience {...input} />);
  expect(document.querySelector('[data-ask-engine-chip-button]')).not.toBeNull();
  view.rerender(<AskExperience {...input} taskWorkspaceActive />);
  expect(document.querySelector('[data-ask-engine-chip-button]')).toBeNull();
});

it('without the engine’s door, Engine… opens the engine’s status as its own popover, never inside the menu', () => {
  useEditorStore.setState({ experienceMode: 'essentials' });
  render(<AskExperience {...props({ onOpenEngineDoor: undefined })} />);
  const menu = openMenu();
  expect(menu.textContent).not.toContain('npm run engine');
  fireEvent.click(within(menu).getByRole('button', { name: ASK_OFFER_COPY.engine }));
  expect(menu.textContent).not.toContain('npm run engine');
  expect(document.querySelector('[data-ask-engine-door]')!.textContent).toContain('npm run engine');
});

it('Start Fresh in More Options calls onStartFresh, shows the project note with no open photo, and focuses the composer', () => {
  useEditorStore.setState({ experienceMode: 'essentials' });
  const base = creativeAssignmentViewFixtureV1({ source: null, sourceStatus: 'unavailable', inputContext: null, brief: null });
  const onStartFresh = vi.fn();
  render(<AskExperience {...props({ view: base, onStartFresh, canAdmitProjectSet: true })} />);
  const menu = openMenu();
  const row = within(menu).getByRole('button', { name: ASK_PROJECT_COPY.startFreshRow });
  expect(row.getAttribute('title')).toBe(ASK_PROJECT_COPY.startFreshRowNote);
  fireEvent.click(row);
  expect(onStartFresh).toHaveBeenCalledTimes(1);
  expect(document.querySelector<HTMLDetailsElement>('details[data-ask-header-options]')?.open).toBe(false);
  expect(document.activeElement).toBe(document.querySelector('[data-ask-composer="true"]'));
});
