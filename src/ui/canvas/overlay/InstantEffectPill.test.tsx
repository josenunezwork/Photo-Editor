// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useCanvasDraftHistoryStore } from '@/lib/shell/canvasDraftHistory';
import { useEditorStore } from '@/state/editorStore';
import { TooltipProvider } from '@/ui/primitives';

import { CONTEXTUAL_ACTION_BAR_PORTAL_ID } from './ContextualActionBar';
import { INSTANT_EFFECT_PILL_COPY } from './InstantEffectPill.copy';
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
  store().setActiveTool('brush');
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
  it('changes nothing while text is being edited on the photo, and stays for afterwards', async () => {
    await run(() => store().addEffectToActiveLayer('exposure'));
    const document = store().document, refuseDocumentUndo = vi.fn();
    useCanvasDraftHistoryStore.setState({ draft: { stepLabel: 'Text edit', canUndo: false, canRedo: false, step: vi.fn(), refuseDocumentUndo } });
    for (const name of ['Less Exposure', 'More Exposure', 'Undo Exposure']) fireEvent.click(screen.getByRole('button', { name }));
    expect(refuseDocumentUndo).toHaveBeenCalledTimes(3);
    expect(store().document).toBe(document);
    useCanvasDraftHistoryStore.setState({ draft: null });
    fireEvent.click(screen.getByRole('button', { name: 'Undo Exposure' }));
    expect(effects()).toHaveLength(0);
  });

  it('darkens from neutral and uses More to bring exposure back to zero', async () => {
    await run(() => store().addEffectToActiveLayer('exposure'));
    const less = screen.getByRole('button', { name: 'Less Exposure' });
    const more = screen.getByRole('button', { name: 'More Exposure' });
    expect(less).toHaveProperty('disabled', false);
    expect(more).toHaveProperty('disabled', false);
    expect(pill()?.textContent).toContain('Exposure 0 stops');

    fireEvent.click(less);
    expect(effects()[0]?.params.exposure).toBe(-0.25);
    expect(labels()).toHaveLength(2);
    fireEvent.click(more);
    expect(effects()[0]?.params.exposure).toBe(0);
    expect(labels()).toHaveLength(3);
  });

  it('More increases the filter at its default and fallback explicitly names opacity', async () => {
    await run(() => store().addEffectToActiveLayer('gaussian-blur'));
    fireEvent.click(screen.getByRole('button', { name: 'More Gaussian Blur' }));
    expect(pill()?.textContent).toContain('Radius 2 px');
    expect(effects()[0]?.params).toMatchObject({ stdDevX: 2, stdDevY: 2 });
    await run(() => store().addEffectToActiveLayer('invert-perceptual'));
    expect(pill()?.textContent).toContain('Strength 100%');
  });

  it('answers a menu filter with its name, strength, Less, More and Undo, without taking focus', async () => {
    expect(pill()).toBeNull();
    await run(() => store().addEffectToActiveLayer('gaussian-blur'));
    expect(pill()?.textContent).toContain('Gaussian Blur');
    expect(pill()?.textContent).toContain('Radius 1.5 px');
    expect(screen.getByRole('button', { name: 'More Gaussian Blur' })).toHaveProperty('disabled', false);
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
    expect(labels()).toEqual(['Add Gaussian Blur', 'Gaussian Blur: Radius', 'Gaussian Blur: Radius', 'Gaussian Blur: Radius']);
    expect(effects()[0]?.params).toMatchObject({ stdDevX: 0, stdDevY: 0 });
    expect(effects()[0]?.opacity ?? 1).toBe(1);
    expect(pill()?.textContent).toContain('Radius 0 px');
    fireEvent.click(screen.getByRole('button', { name: 'More Gaussian Blur' }));
    expect(effects()[0]?.params).toMatchObject({ stdDevX: 0.5, stdDevY: 0.5 });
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
    fireEvent.click(screen.getByRole('button', { name: /^Open Gaussian Blur in the Adjust panel/ }));
    expect(store().selectedEffectId).toBe(effects()[0]?.id);
    expect(store().showPanels).toBe(true);
  });
});

describe('navigation and announcements', () => {
  it.each(['move', 'hand', 'zoom'] as const)('keeps the pill for a %s canvas press', async (tool) => {
    await run(() => { store().setActiveTool(tool); store().addEffectToActiveLayer('exposure'); });
    fireEvent.pointerDown(workspace.querySelector('canvas')!);
    expect(pill()).not.toBeNull();
  });

  it.each(['brush', 'marquee', 'transform'] as const)('retires for an editing %s canvas press', async (tool) => {
    await run(() => { store().setActiveTool(tool); store().addEffectToActiveLayer('exposure'); });
    fireEvent.pointerDown(workspace.querySelector('canvas')!);
    expect(pill()).toBeNull();
  });

  it('announces only the arrival, without announcing strength steps or moving focus', async () => {
    const live = screen.getByRole('status');
    expect(live.textContent).toBe('');
    await run(() => store().addEffectToActiveLayer('exposure'));
    expect(live.textContent).toBe(INSTANT_EFFECT_PILL_COPY.announcement('Exposure'));
    const changes: MutationRecord[] = [];
    const observer = new MutationObserver((records) => changes.push(...records));
    observer.observe(live, { subtree: true, childList: true, characterData: true });
    await run(() => fireEvent.click(screen.getByRole('button', { name: 'More Exposure' })));
    observer.disconnect();
    expect(changes).toEqual([]);
    expect(globalThis.document.activeElement).toBe(workspace);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(live.textContent).toBe('');
  });
});
