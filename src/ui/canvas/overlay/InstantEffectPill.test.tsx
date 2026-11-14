// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { useEditorStore } from '@/state/editorStore';
import { TooltipProvider } from '@/ui/primitives';

import { CONTEXTUAL_ACTION_BAR_PORTAL_ID } from './ContextualActionBar';
import { InstantEffectPill } from './InstantEffectPill';

const store = () => useEditorStore.getState();
const pill = () => globalThis.document.querySelector('[data-instant-effect-pill="true"]');
const labels = () => store().history.undoStack.map((command) => command.label);
const effects = () => store().document!.layers.find((layer) => layer.id === store().document!.activeLayerId)!.effects;

async function run(action: () => void) {
  await act(async () => {
    action();
    await Promise.resolve();
  });
}

let workspace: HTMLElement;

beforeEach(() => {
  store().setDocument(null);
  store().newDocument(40, 30, 'white');
  store().clearHistory();
  workspace = globalThis.document.createElement('section');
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

describe('InstantEffectPill', () => {
  it('answers a menu filter with its name, strength, Less, More and Undo, without taking focus', async () => {
    expect(pill()).toBeNull();
    await run(() => store().addEffectToActiveLayer('gaussian-blur'));
    expect(pill()?.textContent).toContain('Gaussian Blur');
    expect(pill()?.textContent).toContain('100%');
    expect(screen.getByRole('button', { name: 'More Gaussian Blur' })).toHaveProperty('disabled', true);
    expect(screen.getByRole('button', { name: 'Less Gaussian Blur' })).toHaveProperty('disabled', false);
    expect(globalThis.document.activeElement).toBe(workspace);
    // A mouse press on the pill leaves focus where it was (default prevented).
    expect(fireEvent.mouseDown(screen.getByRole('button', { name: 'Less Gaussian Blur' }))).toBe(false);
  });

  it('stays silent for an edit that is not one added effect', async () => {
    await run(() => store().addLayer());
    expect(pill()).toBeNull();
  });

  it('Less publishes one History command per press and the pill follows the effect', async () => {
    await run(() => store().addEffectToActiveLayer('gaussian-blur'));
    for (let press = 0; press < 3; press += 1) fireEvent.click(screen.getByRole('button', { name: 'Less Gaussian Blur' }));
    expect(labels()).toEqual(['Add Gaussian Blur', 'Change effect opacity', 'Change effect opacity', 'Change effect opacity']);
    expect(effects()[0]?.opacity).toBeCloseTo(0.4);
    expect(pill()?.textContent).toContain('40%');
    fireEvent.click(screen.getByRole('button', { name: 'More Gaussian Blur' }));
    expect(effects()[0]?.opacity).toBeCloseTo(0.6);
  });

  it('Undo removes the effect and every step, and the pill with it', async () => {
    await run(() => store().addEffectToActiveLayer('gaussian-blur'));
    fireEvent.click(screen.getByRole('button', { name: 'Less Gaussian Blur' }));
    fireEvent.click(screen.getByRole('button', { name: 'Undo Gaussian Blur' }));
    expect(labels()).toEqual([]);
    expect(effects()).toEqual([]);
    expect(pill()).toBeNull();
  });

  it('leaves on the next unrelated edit and does not come back when that edit is undone', async () => {
    await run(() => store().addEffectToActiveLayer('gaussian-blur'));
    await run(() => store().addLayer());
    expect(pill()).toBeNull();
    await run(() => store().undo());
    expect(pill()).toBeNull();
  });

  it('leaves on Escape', async () => {
    await run(() => store().addEffectToActiveLayer('gaussian-blur'));
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(pill()).toBeNull();
  });

  it('leaves when a press on the canvas starts a gesture, but not for a control floating over it', async () => {
    await run(() => store().addEffectToActiveLayer('gaussian-blur'));
    fireEvent.pointerDown(workspace.querySelector('button')!);
    expect(pill()).not.toBeNull();
    fireEvent.pointerDown(workspace.querySelector('canvas')!);
    expect(pill()).toBeNull();
  });

  it('yields to a proposal on the photo: none while one shows, and it retires when one appears', async () => {
    workspace.setAttribute('data-transient-document-preview-active', 'true');
    await run(() => store().addEffectToActiveLayer('gaussian-blur'));
    expect(pill()).toBeNull();
    workspace.removeAttribute('data-transient-document-preview-active');
    await run(() => store().addEffectToActiveLayer('exposure'));
    expect(pill()?.textContent).toContain('Exposure');
    await act(async () => {
      const controls = globalThis.document.createElement('div');
      controls.setAttribute('data-agent-canvas-reply-controls', 'true');
      globalThis.document.body.append(controls);
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(pill()).toBeNull();
  });

  it('opens its effect in the Inspector', async () => {
    await run(() => store().addEffectToActiveLayer('gaussian-blur'));
    await run(() => store().selectEffect(null));
    fireEvent.click(screen.getByRole('button', { name: /^Open Gaussian Blur in Inspector/ }));
    expect(store().selectedEffectId).toBe(effects()[0]?.id);
    expect(store().showPanels).toBe(true);
  });
});
