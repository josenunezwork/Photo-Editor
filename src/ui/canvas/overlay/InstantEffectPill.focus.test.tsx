// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useEditorStore } from '@/state/editorStore';
import { TooltipProvider } from '@/ui/primitives';

import { CONTEXTUAL_ACTION_BAR_PORTAL_ID } from './ContextualActionBar';
import { INSTANT_EFFECT_PILL_COPY } from './InstantEffectPill.copy';
import { InstantEffectPill } from './InstantEffectPill';

const stepSpy = vi.hoisted(() => ({ refuseNext: 0, calls: 0 }));

vi.mock('@/lib/shell/lastAppliedEffect', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/shell/lastAppliedEffect')>();
  return {
    ...actual,
    stepAppliedEffect: (...args: Parameters<typeof actual.stepAppliedEffect>) => {
      stepSpy.calls += 1;
      if (stepSpy.refuseNext > 0) {
        stepSpy.refuseNext -= 1;
        return null;
      }
      return actual.stepAppliedEffect(...args);
    },
  };
});

const store = () => useEditorStore.getState();
const pill = () => globalThis.document.querySelector('[data-instant-effect-pill="true"]');
const statusText = () => globalThis.document.querySelector('[role="status"]')?.textContent ?? '';

async function run(action: () => void) {
  await act(async () => {
    action();
    await Promise.resolve();
  });
}

beforeEach(() => {
  stepSpy.refuseNext = 0;
  stepSpy.calls = 0;
  store().setDocument(null);
  store().newDocument(40, 30, 'white');
  store().clearHistory();
  store().setActiveTool('brush');
  const workspace = globalThis.document.createElement('section');
  workspace.id = 'canvas-workspace';
  workspace.tabIndex = -1;
  workspace.innerHTML = '<canvas></canvas><button type="button">Zoom In</button>';
  const portal = globalThis.document.createElement('div');
  portal.id = CONTEXTUAL_ACTION_BAR_PORTAL_ID;
  globalThis.document.body.append(workspace, portal);
  workspace.focus();
  render(<TooltipProvider><InstantEffectPill /></TooltipProvider>);
});

afterEach(() => {
  cleanup();
  globalThis.document.body.innerHTML = '';
  store().setDocument(null);
});

describe('InstantEffectPill keyboard limits and refusals', () => {
  it('keeps focus on More when a press reaches the limit, and a press past it adds nothing', async () => {
    await run(() => store().addEffectToActiveLayer('invert-perceptual'));
    fireEvent.click(screen.getByRole('button', { name: 'Less Invert' }));
    const more = screen.getByRole('button', { name: 'More Invert' });
    more.focus();
    expect(more.getAttribute('aria-disabled')).not.toBe('true');

    fireEvent.click(more);
    expect(pill()?.textContent).toContain('Strength 100%');
    const atLimit = screen.getByRole('button', { name: 'More Invert' });
    expect(atLimit.getAttribute('aria-disabled')).toBe('true');
    expect(globalThis.document.activeElement).toBe(atLimit);

    const undoDepth = store().history.undoStack.length;
    const callsBefore = stepSpy.calls;
    fireEvent.click(atLimit);
    expect(store().history.undoStack.length).toBe(undoDepth);
    expect(stepSpy.calls).toBe(callsBefore);
    expect(globalThis.document.activeElement).toBe(atLimit);
  });

  it('keeps the pill and says so when a step is refused while the change is still current', async () => {
    await run(() => store().addEffectToActiveLayer('gaussian-blur'));
    stepSpy.refuseNext = 1;
    await run(() => fireEvent.click(screen.getByRole('button', { name: 'More Gaussian Blur' })));
    expect(stepSpy.calls).toBe(1);
    expect(pill()).not.toBeNull();
    expect(statusText()).toBe(INSTANT_EFFECT_PILL_COPY.stepRefused('Gaussian Blur', 'more'));
    expect(statusText()).toBe('Could not make Gaussian Blur stronger.');
    expect(screen.getByRole('button', { name: 'Undo Gaussian Blur' })).toBeTruthy();

    await run(() => fireEvent.click(screen.getByRole('button', { name: 'Less Gaussian Blur' })));
    expect(pill()).not.toBeNull();
    expect(statusText()).toBe(INSTANT_EFFECT_PILL_COPY.announcement('Gaussian Blur'));
  });
});
