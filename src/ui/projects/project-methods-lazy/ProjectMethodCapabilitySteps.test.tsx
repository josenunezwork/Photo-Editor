// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SavedCapability } from '@/lib/automation/generalImage/capability/capabilityProof';
import type { GeneralImageMethodCapabilityBinding } from '@/lib/automation/generalImage/methodRecipeTypes';
import { ASK_TICK_PATH } from '@/ui/primitives/askSpark';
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

function makeSavedCapability(samplesCount: number, distinctHeldOut: number): SavedCapability {
  return {
    schema: 'project-capability-v1',
    proof: {
      samples: Array.from({ length: samplesCount }, (_, idx) => ({ photoDigest: `${idx}`.repeat(64) })),
      distinctHeldOut,
    },
  } as unknown as SavedCapability;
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
  it('renders kind label, name, sentence, proven count, relative last change, Off badge, and accessible switch + Remove controls', async () => {
    const user = userEvent.setup();
    const onToggle = vi.fn();
    const onRemove = vi.fn();
    const now = 1_700_000_300_000;
    const fiveMinutesAgo = now - 5 * 60_000;

    const cleanMargin = makeBinding({
      capabilityId: 'clear-top-heading',
      name: 'Clear top heading text',
      sentence: 'Erase plain-background title banners above the locker without touching the product.',
      stage: 'pre-subject',
      outputKind: 'exclusion-mask',
      inputKind: 'photo-and-set-summary',
      enabled: false,
    });
    const holdCheck = makeBinding();

    render(
      <ProjectMethodCapabilitySteps
        capabilities={[cleanMargin, holdCheck]}
        capabilityProofs={{
          'clear-top-heading': makeSavedCapability(3, 4),
          'hold-sheets-and-kits': makeSavedCapability(3, 4),
        }}
        capabilityUpdatedAt={{ 'hold-sheets-and-kits': fiveMinutesAgo }}
        lookVersion={2}
        methodId="look-1"
        now={now}
        onRemoveCapability={onRemove}
        onToggleCapability={onToggle}
      />,
    );

    expect(screen.getByText(COPY.stepsHeading)).toBeTruthy();
    expect(screen.getByText(COPY.stepKindLabel['exclusion-mask'])).toBeTruthy();
    expect(screen.getByText(COPY.stepKindLabel.verdict)).toBeTruthy();
    expect(screen.getByText(COPY.stepUsesSetSummary)).toBeTruthy();
    // Editable: the switch says Off, so the title pill is dropped (the read-only case keeps it; see below).
    expect(document.querySelector('[data-project-method-step-off="true"]')).toBeNull();
    expect(screen.getByText(cleanMargin.sentence)).toBeTruthy();
    expect(screen.getByText(holdCheck.sentence)).toBeTruthy();

    // Proven counts & relative timestamp / version fallback
    expect(document.querySelector('[data-project-method-step-meta="hold-sheets-and-kits"]')?.textContent).toBe(
      `${COPY.stepProvenCounts(3, 4)} · ${COPY.stepUpdatedRelative('5 minutes ago')}`,
    );
    expect(document.querySelector('[data-project-method-step-meta="clear-top-heading"]')?.textContent).toBe(
      COPY.stepProvenCounts(3, 4),
    );

    const holdSwitch = screen.getByRole('switch', { name: COPY.stepSwitchLabel(holdCheck.name) });
    const cleanSwitch = screen.getByRole('switch', { name: COPY.stepSwitchLabel(cleanMargin.name) });
    expect(holdSwitch.getAttribute('aria-checked')).toBe('true');
    expect(cleanSwitch.getAttribute('aria-checked')).toBe('false');
    const consequence = screen.getByText(PROJECT_METHOD_TEACH_STEP_COPY.changeStepVersionEffect);
    expect(holdSwitch.getAttribute('aria-describedby')).toBe(consequence.id);

    // Keyboard activation of switch and click of Remove
    holdSwitch.focus();
    await user.keyboard(' ');
    expect(onToggle).toHaveBeenCalledWith('hold-sheets-and-kits', false);

    await user.click(cleanSwitch);
    expect(onToggle).toHaveBeenCalledWith('clear-top-heading', true);

    const removeBtn = screen.getByRole('button', { name: COPY.removeStepLabel(cleanMargin.name) });
    expect(removeBtn.getAttribute('aria-describedby')).toBe(consequence.id);
    await user.click(removeBtn);
    expect(onRemove).toHaveBeenCalledWith('clear-top-heading');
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

  it('draws a glyph per step kind, joins steps with connectors that bridge a switched-off step, and keeps the switch visual 28x16', () => {
    const a = makeBinding({ capabilityId: 'a', name: 'First', outputKind: 'exclusion-mask', stage: 'pre-check' });
    const b = makeBinding({ capabilityId: 'b', name: 'Second', outputKind: 'measurement', enabled: false });
    const c = makeBinding({ capabilityId: 'c', name: 'Third', outputKind: 'verdict' });
    const { container } = render(<ProjectMethodCapabilitySteps
      capabilities={[a, b, c]}
      onToggleCapability={vi.fn()}
    />);
    expect(container.querySelector('[data-project-method-step="a"] [data-project-method-step-glyph="exclusion-mask"]')).toBeTruthy();
    expect(container.querySelector('[data-project-method-step="c"] [data-project-method-step-glyph="verdict"]')).toBeTruthy();
    // The verdict glyph is the family's status ring and tick, so it matches Ask's met state.
    expect(container.querySelector('[data-project-method-step-glyph="verdict"] circle')?.getAttribute('r')).toBe('5.75');
    expect(container.querySelector('[data-project-method-step-glyph="verdict"] path')?.getAttribute('d')).toBe(ASK_TICK_PATH);
    expect(container.querySelector('[data-project-method-step="b"] [data-project-method-step-connector]')?.getAttribute('data-project-method-step-connector')).toBe('bridged');
    expect(container.querySelector('[data-project-method-step="b"]')?.className).toContain('border-dashed');
    // No connector above the first step; one above each later step.
    expect(container.querySelectorAll('[data-project-method-step-connector]')).toHaveLength(2);
    expect(container.querySelector('[data-project-method-step="a"] [data-project-method-step-connector]')).toBeNull();
    const track = container.querySelector('[data-project-method-step="a"] [data-project-method-switch-track]') as HTMLElement;
    expect(track.className).toContain('w-7');
    expect(track.className).toContain('h-4');
    const knob = track.querySelector('[data-project-method-switch-knob]') as HTMLElement;
    expect(knob.style.transform).toBe('translateX(12px)');
    expect(knob.style.transition).toContain('transform var(--motion-base) var(--ease-switch)');
  });

  it('keeps the switch and every glyph decorative and still under reduced motion', () => {
    const original = window.matchMedia;
    window.matchMedia = ((query: string) => ({ matches: query.includes('reduce'), media: query })) as unknown as typeof window.matchMedia;
    try {
      const { container } = render(<ProjectMethodCapabilitySteps capabilities={[makeBinding()]} onToggleCapability={vi.fn()} />);
      const knob = container.querySelector('[data-project-method-switch-knob]') as HTMLElement;
      expect(knob.style.transition).toBe('none');
      expect(container.querySelector('[data-project-method-step-glyph]')?.getAttribute('aria-hidden')).toBe('true');
      expect(screen.getByRole('switch').getAttribute('aria-checked')).toBe('true');
    } finally {
      window.matchMedia = original;
    }
  });

  it('shows Off once: the switch says it when editable, the pill only when there is no switch', () => {
    const off = makeBinding({ enabled: false });
    const editable = render(<ProjectMethodCapabilitySteps capabilities={[off]} onToggleCapability={vi.fn()} />);
    expect(editable.container.querySelector('[data-project-method-step-off]')).toBeNull();
    expect(screen.getAllByText(COPY.stepOff)).toHaveLength(1);
    cleanup();
    const readOnly = render(<ProjectMethodCapabilitySteps capabilities={[off]} readOnly />);
    expect(readOnly.container.querySelector('[data-project-method-step-off]')?.textContent).toBe(COPY.stepOffBadge);
  });
});

it('calls the reserved photos "unseen test photos" on the saved step and on the Teach a Step result line, as its heading does', () => {
  const saved = COPY.stepProvenCounts(3, 3);
  const result = PROJECT_METHOD_TEACH_STEP_COPY.provenSummary(3, 3, { calls: 1, actualMicros: 0 } as never);
  expect(saved).toBe('Checked on 3 samples and 3 unseen test photos');
  expect(result).toContain('Checked on 3 samples and 3 unseen test photos');
  expect(PROJECT_METHOD_TEACH_STEP_COPY.heldOutHeading(3)).toBe('Unseen test photos (3)');
});
