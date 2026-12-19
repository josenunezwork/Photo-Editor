// @vitest-environment jsdom
import { useState } from 'react';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import { creativeAssignmentViewFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import { useEditorStore } from '@/state/editorStore';
import { preloadEngineDoorBody } from '@/ui/automation/agentRun/generalImage/engineDoorSeat';
import { EngineFailureCard } from '@/ui/automation/agentRun/generalImage/EngineProblemFixRow';
import { ENGINE_FAILURE_COPY } from '@/ui/automation/agentRun/generalImage/engineProblemFixCopy';
import { AskExperience, preloadAskOpenSurfaces, type AskExperienceProps } from './AskExperience';
import { ASK_COPY } from './askCopy';
import { ASK_OFFER_COPY } from './askOfferCopy';
import { resetAskAreaState } from './area/askAreaState';

// The surfaces these tests read load behind lazy seats; fetch them first so they draw at once, as after Ask paints.
beforeAll(() => Promise.all([preloadAskOpenSurfaces(), preloadEngineDoorBody()]));

const initialMode = useEditorStore.getState().experienceMode;
afterEach(() => { cleanup(); resetAskAreaState(); useEditorStore.setState({ experienceMode: initialMode }); });

/** The host's engine status stands in for the door's body; no `onOpenEngineDoor`, so Ask draws the door itself. */
function props(overrides: Partial<AskExperienceProps> = {}): AskExperienceProps {
  const base = creativeAssignmentViewFixtureV1();
  return { view: { ...base, execution: 'idle' } as AskExperienceProps['view'],
    draft: { text: '', context: null }, onDraftChange: vi.fn(), onInput: vi.fn(), onKeep: vi.fn(),
    presentation: 'column', activeBody: 'conversation', onBodyChange: vi.fn(), onShowEditorPanels: vi.fn(), onRequestReview: vi.fn(),
    messages: [{ id: 'one', role: 'user', text: 'make it warmer' }], onStartFresh: vi.fn(),
    slots: { engineStatus: <p data-test-engine-status="true">The image engine is off.</p>,
      workspaceSwitch: <button type="button">Engine…</button>, optionActions: <button type="button">Follow This Edit…</button> }, ...overrides };
}

const openMenu = () => {
  const options = document.querySelector<HTMLDetailsElement>('details[data-ask-header-options]')!;
  fireEvent.click(options.querySelector('summary')!);
  options.open = true;
  fireEvent(options, new Event('toggle'));
  return { options, menu: options.querySelector<HTMLElement>('[data-ask-options-popover]')! };
};

it('opens the engine door from More Options as its own popover, never expanded inside the menu', () => {
  useEditorStore.setState({ experienceMode: 'essentials' });
  render(<AskExperience {...props()} />);
  const { options, menu } = openMenu();
  const row = within(menu).getByRole('button', { name: ASK_OFFER_COPY.engine });
  expect(row.getAttribute('aria-expanded')).toBeNull();
  fireEvent.click(row);
  const door = document.querySelector<HTMLElement>('[data-ask-engine-door]');
  expect(door).not.toBeNull();
  expect(options.contains(door)).toBe(false);
  expect(door!.querySelector('[data-test-engine-status]')).not.toBeNull();
  expect(menu.querySelector('[data-test-engine-status]')).toBeNull();
  expect(options.open).toBe(false);
});

it('shows no engine entry in the thread while More Options is open and the menu has its own Engine… row', () => {
  useEditorStore.setState({ experienceMode: 'essentials' });
  render(<AskExperience {...props()} />);
  const entry = document.querySelector<HTMLElement>('[data-ask-engine-entry]')!;
  expect(entry.hidden).toBe(true);
  openMenu();
  expect(entry.hidden).toBe(true);
});

it('still shows the engine entry with More Options open when the menu has no Engine… row', () => {
  useEditorStore.setState({ experienceMode: 'essentials' });
  const input = props();
  render(<AskExperience {...input} slots={{ ...input.slots, engineStatus: undefined }} />);
  openMenu();
  expect(document.querySelector<HTMLElement>('[data-ask-engine-entry]')!.hidden).toBe(false);
});

it('offers Apply to Other Photos… once: More Options\' own row, live while a kept look exists, with no Reuse heading', () => {
  // Pro shows the reuse launchers, where the host's second row used to sit.
  useEditorStore.setState({ experienceMode: 'pro' });
  const apply = vi.fn();
  render(<AskExperience {...props({ onApplyLookFromOptions: apply })} />);
  const { menu } = openMenu();
  expect(within(menu).getByRole('group', { name: ASK_COPY.optionGroups.reuse })).toBeTruthy();
  const rows = within(menu).getAllByRole('button', { name: ASK_OFFER_COPY.applyToOthers });
  expect(rows).toHaveLength(1);
  expect(rows[0]!.getAttribute('aria-disabled')).toBeNull();
  fireEvent.click(rows[0]!);
  expect(apply).toHaveBeenCalledTimes(1);
  expect(within(menu).queryByText(ASK_COPY.optionGroups.reuse)).toBeNull();
});

it.each([
  { kind: 'signed-out' as const, actionLabel: ENGINE_FAILURE_COPY.actions.fixInEngine },
  { kind: 'offline' as const, actionLabel: ENGINE_FAILURE_COPY.actions.engine },
])('opens AskEngineDoorPopover from a $kind task failure card even while taskWorkspaceActive is true', ({ kind, actionLabel }) => {
  function Harness() {
    const [doorRequest, setDoorRequest] = useState(0);
    const input = props({
      taskWorkspaceActive: true,
      engineDoorOpenRequest: doorRequest,
      slots: {
        engineStatus: <p data-test-engine-status="true">Recovery steps in the Engine Door.</p>,
        workspaceSwitch: <EngineFailureCard failure={{ kind }} mark={<span aria-hidden="true">!</span>}
          onTryAgain={vi.fn()} onOpenEngineDoor={() => setDoorRequest(value => value + 1)} />,
      },
    });
    return <AskExperience {...input} />;
  }

  render(<Harness />);
  expect(document.querySelector('[data-ask-engine-door]')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: actionLabel }));
  const door = document.querySelector<HTMLElement>('[data-ask-engine-door]');
  expect(door).not.toBeNull();
  expect(door!.querySelector('[data-test-engine-status]')?.textContent).toBe('Recovery steps in the Engine Door.');
});

it('opens AskEngineDoorPopover from Engine… on AskEnginePausedLine without calling paused.onOpen', async () => {
  const onOpen = vi.fn();
  render(<AskExperience {...props({
    enginePaused: { id: 1, goal: 'Put it on a beach', express: false, available: false, onOpen },
  })} />);
  // The host's own Engine… switch is in the header too; this is the paused card's button.
  await screen.findByRole('region', { name: ENGINE_FAILURE_COPY.title });
  const card = document.querySelector<HTMLElement>('[data-ask-engine-paused]')!;
  const button = within(card).getByRole('button', { name: ENGINE_FAILURE_COPY.actions.engine });
  expect(document.querySelector('[data-ask-engine-door]')).toBeNull();
  fireEvent.click(button);
  const door = document.querySelector<HTMLElement>('[data-ask-engine-door]');
  expect(door).not.toBeNull();
  expect(door!.querySelector('[data-test-engine-status]')?.textContent).toBe('The image engine is off.');
  expect(onOpen).not.toHaveBeenCalled();
});
