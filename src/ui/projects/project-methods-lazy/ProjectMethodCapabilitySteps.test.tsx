// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GeneralImageMethodCapabilityBinding } from '@/lib/automation/generalImage/methodRecipeTypes';
import { ProjectMethodCapabilitySteps } from './ProjectMethodCapabilitySteps';
import { PROJECT_METHOD_TEACH_STEP_COPY } from './projectMethodTeachStepCopy';
import { PROJECT_METHODS_COPY as COPY } from './projectMethodsCopy';

afterEach(() => {
  cleanup();
});

function makeBinding(overrides: Partial<GeneralImageMethodCapabilityBinding> = {}): GeneralImageMethodCapabilityBinding {
  return {
    capabilityId: 'hold-sheets-and-kits',
    name: 'Hold number sheets and hardware kits',
    sentence: 'Hold multi-piece mounting kits and self-adhesive number sheets for manual review.',
    runtime: 'capability-js-v1',
    stdRevision: 'capability-std-v2',
    runtimeDigest: 'a'.repeat(64),
    stage: 'pre-check',
    inputKind: 'photo-rgba8',
    outputKind: 'verdict',
    limits: { maxCodeBytes: 4096, maxMemoryBytes: 8 * 1024 * 1024, maxFuel: 2_000_000, maxMilliseconds: 250 },
    source: 'function run() { return new Uint8Array([1, 0]); }',
    sourceDigest: 'b'.repeat(64),
    proofDigest: 'c'.repeat(64),
    contentDigest: 'd'.repeat(64),
    ...overrides,
  };
}


describe('ProjectMethodCapabilitySteps', () => {
  it('opens editing for the named step without toggling or removing it', async () => {
    const user = userEvent.setup();
    const onEditCapability = vi.fn();
    const onRemoveCapability = vi.fn();
    const onToggleCapability = vi.fn();
    const binding = makeBinding();
    const { container } = render(<ProjectMethodCapabilitySteps
      capabilities={[binding]}
      onEditCapability={onEditCapability}
      onRemoveCapability={onRemoveCapability}
      onToggleCapability={onToggleCapability}
    />);

    const edit = container.querySelector<HTMLButtonElement>('[data-project-method-step-edit]');
    expect(edit).toBeTruthy();
    await user.click(edit!);
    expect(onEditCapability).toHaveBeenCalledWith(binding.capabilityId, edit);
    expect(onRemoveCapability).not.toHaveBeenCalled();
    expect(onToggleCapability).not.toHaveBeenCalled();
  });

  it('hides interactive controls in readOnly mode and falls back to project sample count when capabilityProofs are absent', () => {
    const holdCheck = makeBinding();
    render(
      <ProjectMethodCapabilitySteps
        capabilities={[holdCheck]}
        lookVersion={1}
        proofSampleCount={3}
        readOnly
      />,
    );

    expect(screen.queryByRole('switch')).toBeNull();
    expect(screen.queryByText(PROJECT_METHOD_TEACH_STEP_COPY.changeStepVersionEffect)).toBeNull();
    expect(screen.queryByRole('button', { name: COPY.removeStepLabel(holdCheck.name) })).toBeNull();
    expect(document.querySelector('[data-project-method-step-meta="hold-sheets-and-kits"]')?.textContent).toBe(
      `${COPY.stepProvenInProject(3)} · ${COPY.stepAddedInVersion(1)}`,
    );
  });

  it('does not claim a version for untimestamped steps in a later Look version', () => {
    render(
      <ProjectMethodCapabilitySteps
        capabilities={[makeBinding(), makeBinding({ capabilityId: 'clear-top-heading', name: 'Clear top heading' })]}
        lookVersion={4}
        readOnly
      />,
    );

    const steps = document.querySelectorAll('[data-project-method-step]');
    expect(steps.length).toBe(2);
    for (const step of Array.from(steps)) {
      expect(step.textContent).not.toContain(COPY.stepAddedInVersion(4));
    }
  });
});

it('calls the reserved photos "unseen test photos" on the saved step and on the Teach a Step result line, as its heading does', () => {
  const saved = COPY.stepProvenCounts(3, 3);
  const result = PROJECT_METHOD_TEACH_STEP_COPY.provenSummary(3, 3, { calls: 1, actualMicros: 0 } as never);
  expect(saved).toBe('Checked on 3 samples and 3 unseen test photos');
  expect(result).toContain('Checked on 3 samples and 3 unseen test photos');
  expect(PROJECT_METHOD_TEACH_STEP_COPY.heldOutHeading(3)).toBe('Unseen test photos (3)');
});
