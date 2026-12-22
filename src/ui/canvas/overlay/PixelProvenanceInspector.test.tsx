// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { PixelProvenanceInspection, PixelProvenanceStage } from '@/lib/pixelOps/pixelProvenance';
import { TooltipProvider } from '@/ui/primitives';

import { PixelProvenanceInspector } from './PixelProvenanceInspector';

vi.stubGlobal('ResizeObserver', class {
  disconnect() {}
  observe() {}
  unobserve() {}
});

afterEach(cleanup);

function stage(id: string, kind: PixelProvenanceStage['kind'], deltaE: number): PixelProvenanceStage {
  return {
    id,
    kind,
    label: id,
    layerId: 'layer',
    layerName: 'Sky',
    value: { srgb8: [12, 34, 56, 255], srgb16: [3084, 8738, 14392, 65535] },
    parameters: [],
    deltaE,
    evaluation: kind === 'adjustment' ? 'isolated-point' : 'full-resolution',
    spatial: kind !== 'adjustment',
    enabled: true,
  };
}

function inspection(): PixelProvenanceInspection {
  return {
    status: 'ok',
    coordinate: { x: 9, y: 12 },
    final: { srgb8: [60, 90, 120, 255], srgb16: [15420, 23130, 30840, 65535] },
    largestContributor: { stageId: 'blend', label: 'Blend With Backdrop', layerName: 'Sky', deltaE: 9.75 },
    stageCap: { limit: 3, evaluated: 3, omitted: 4, hit: true },
    agentStep: null,
    layers: [{
      id: 'layer',
      name: 'Sky',
      type: 'raster',
      maskValue: 0.5,
      opacity: 0.75,
      blendMode: 'multiply',
      stages: [
        stage('source', 'source', 0),
        stage('quiet-one', 'adjustment', 0.2),
        stage('quiet-two', 'adjustment', 0.4),
        stage('blend', 'blend', 9.75),
      ],
    }],
  };
}

function words(text: string): number {
  return (text.match(/[A-Za-z0-9][\w'’.\-/×%]*/gu) ?? []).length;
}

/** The text a person sees before opening anything: closed disclosures hide everything but their summary. */
function openingText(dialog: HTMLElement): string {
  const clone = dialog.cloneNode(true) as HTMLElement;
  for (const details of clone.querySelectorAll('details:not([open])')) {
    for (const child of [...details.children]) if (child.tagName !== 'SUMMARY') child.remove();
  }
  for (const hidden of clone.querySelectorAll('.sr-only')) hidden.remove();
  return clone.textContent ?? '';
}

describe('PixelProvenanceInspector opens on the answer', () => {
  it('leads with what produced the pixel and keeps every layer a closed, named disclosure', async () => {
    const user = userEvent.setup();
    const layers = [...inspection().layers, { ...inspection().layers[0]!, id: 'ground', name: 'Ground', stages: [stage('ground-source', 'source', 0)] }];
    render(<TooltipProvider><PixelProvenanceInspector onOpenChange={vi.fn()} result={{ ...inspection(), layers }} /></TooltipProvider>);
    const dialog = screen.getByRole('dialog');

    expect(screen.getByText('Blend With Backdrop on “Sky” moved this pixel most (ΔE 9.75).')).toBeTruthy();
    const disclosures = [...dialog.querySelectorAll('details')];
    expect(disclosures).toHaveLength(2);
    expect(disclosures.every((details) => !details.open)).toBe(true);
    expect(disclosures.map((details) => details.querySelector('summary')?.textContent)).toEqual(['Sky · 4 steps', 'Ground · 1 step']);
    // The failure-shaped fact stays in first view.
    expect(openingText(dialog)).toContain('Step limit reached');
    expect(words(openingText(dialog))).toBeLessThanOrEqual(120);

    // One step away, and nothing dropped: the layer's own facts are inside.
    await user.click(screen.getByText('Ground'));
    expect(disclosures[1]!.open).toBe(true);
    expect(disclosures[1]!.textContent).toContain('Mask 50% · Opacity 75% · multiply');
    expect(screen.getByRole('table', { name: 'Pixel provenance for Ground' })).toBeTruthy();
  });

  it('uses the base height cap and the 12 px edge gap', () => {
    render(<TooltipProvider><PixelProvenanceInspector onOpenChange={vi.fn()} result={inspection()} /></TooltipProvider>);
    const dialog = screen.getByRole('dialog');
    expect(dialog.className).toContain('w-[min(900px,calc(100vw-24px))]');
    expect(dialog.className).not.toContain('84vh');
  });

  it('scrolls in one place: no layer table is a height-capped scroll box of its own', () => {
    render(<TooltipProvider><PixelProvenanceInspector onOpenChange={vi.fn()} result={inspection()} /></TooltipProvider>);
    const dialog = screen.getByRole('dialog');
    const scrollers = [...dialog.querySelectorAll<HTMLElement>('*')].filter((element) => /(?:^|\s)(?:overflow-auto|overflow-y-auto|max-h-)/u.test(element.className));

    // The shared dialog body is the only vertical scroll area.
    expect(scrollers).toHaveLength(1);
  });

  it('uses the shared focus-ring class without suppressing outlines', () => {
    const result: PixelProvenanceInspection = {
      ...inspection(),
      layers: [inspection().layers[0]!],
    };
    render(<TooltipProvider><PixelProvenanceInspector onOpenChange={vi.fn()} result={result} /></TooltipProvider>);
    const dialog = screen.getByRole('dialog');
    const toggle = [...dialog.querySelectorAll<HTMLButtonElement>('button')].find(button => button.hasAttribute('aria-expanded'));
    expect(toggle?.className ?? '').toContain('focus-ring');
    expect(toggle?.className ?? '').not.toContain('outline-none');
    expect(toggle?.className ?? '').not.toContain('focus-visible:ring-');
  });

  it('names the agent step in the answer when one made a stage', () => {
    const result: PixelProvenanceInspection = {
      ...inspection(),
      agentStep: { stageId: 'blend', label: 'Agent step 2 · checkpoint 3', actionId: 'action-7', revisionBefore: 4, revisionAfter: 5, publicationGeneration: 3 },
    };
    render(<TooltipProvider><PixelProvenanceInspector onOpenChange={vi.fn()} result={result} /></TooltipProvider>);

    expect(openingText(screen.getByRole('dialog'))).toContain('Agent step 2 · checkpoint 3 made “blend” on “Sky”.');
    // The table marker is still the one element the agent-run suites locate.
    expect(document.querySelectorAll('[data-pixel-provenance-agent-step]')).toHaveLength(1);
  });
});

describe('PixelProvenanceInspector plain words', () => {
  const engineTerms = /GPU|compositor|canonical|pointwise|readback|structural|perceptually/u;

  it('says nothing in engine terms, in sentence case', () => {
    render(<TooltipProvider><PixelProvenanceInspector onOpenChange={vi.fn()} result={inspection()} /></TooltipProvider>);
    const dialog = screen.getByRole('dialog');
    expect(dialog.textContent).toContain("Each row shows this pixel's color after one step, top to bottom in the order they apply.");
    expect(dialog.textContent).toContain('Pixel provenance');
    expect(dialog.textContent).not.toMatch(engineTerms);
  });

  it('says no step changed the pixel when nothing moved it', () => {
    render(<TooltipProvider><PixelProvenanceInspector onOpenChange={vi.fn()} result={{ ...inspection(), largestContributor: null }} /></TooltipProvider>);
    expect(screen.getByText('No step visibly changed this pixel.')).toBeTruthy();
  });

  it('shows the plain failure when the inspector body throws', () => {
    const broken = { status: 'ok', get coordinate(): never { throw new Error('boom'); } } as unknown as PixelProvenanceInspection;
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    render(<TooltipProvider><PixelProvenanceInspector onOpenChange={vi.fn()} result={broken} /></TooltipProvider>);
    spy.mockRestore();
    expect(screen.getByRole('dialog').textContent).toContain('The inspector could not load. Close it and try again; your edits are safe.');
    expect(screen.getByRole('dialog').textContent).toContain('Pixel provenance unavailable');
  });
});

describe('PixelProvenanceInspector', () => {
  it('keeps numeric swatch values accessible, announces the cap, and expands quiet stages by keyboard', async () => {
    const user = userEvent.setup();
    render(<TooltipProvider><PixelProvenanceInspector onOpenChange={vi.fn()} result={inspection()} /></TooltipProvider>);

    await user.click(screen.getByText('Sky'));
    expect(screen.getByRole('table', { name: 'Pixel provenance for Sky' })).toBeTruthy();
    expect(screen.getByText(/RGBA8 \(60, 90, 120, 255\)/)).toBeTruthy();
    expect(screen.getByText(/RGBA16 \(15420, 23130, 30840, 65535\)/)).toBeTruthy();
    expect(screen.getByText(/Step limit reached/)).toBeTruthy();
    expect(screen.getAllByText('Measured at full size').length).toBeGreaterThan(0);

    const expand = screen.getByRole('button', { name: /2 steps, no visible change/ });
    expand.focus();
    await user.keyboard('{Enter}');
    expect(expand.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByText('quiet-one')).toBeTruthy();
    expect(screen.getByText('quiet-two')).toBeTruthy();
  });

  /*
    CR6b: the marker is a caption, not a checkpoint. It has no colour, no ΔE
    and no contribution, because the compositor never rendered it, and the real
    stage it precedes keeps its own value untouched.
  */
  it('renders the agent-step marker immediately before the stage it names', () => {
    const result: PixelProvenanceInspection = {
      ...inspection(),
      agentStep: {
        stageId: 'blend',
        label: 'Agent step 2 · checkpoint 3',
        actionId: 'action-7',
        revisionBefore: 4,
        revisionAfter: 5,
        publicationGeneration: 3,
      },
    };
    render(<TooltipProvider><PixelProvenanceInspector onOpenChange={vi.fn()} result={result} /></TooltipProvider>);

    const marker = document.querySelector('[data-pixel-provenance-agent-step="blend"]');
    expect(marker).toBeTruthy();
    expect(marker?.textContent).toContain('Agent step 2 · checkpoint 3');
    expect(marker?.textContent).toContain('revision 4');
    expect(marker?.textContent).toContain('5');
    // Immediately BEFORE the real stage, and that stage is unchanged.
    const blendRow = document.getElementById('blend') ?? screen.getByText('blend').closest('tr');
    expect(marker?.nextElementSibling).toBe(blendRow);
    expect(screen.getAllByText(/ΔE 9\.75/).length).toBeGreaterThan(0);
  });

  it('renders no marker at all when no sidecar matched', () => {
    render(<TooltipProvider><PixelProvenanceInspector onOpenChange={vi.fn()} result={inspection()} /></TooltipProvider>);
    expect(document.querySelector('[data-pixel-provenance-agent-step]')).toBeNull();
    expect(screen.queryByText(/Agent step/)).toBeNull();
  });

  it('shows the marker before a COLLAPSED run rather than hiding it inside one', () => {
    const result: PixelProvenanceInspection = {
      ...inspection(),
      agentStep: {
        stageId: 'quiet-two',
        label: 'Agent step 1 · checkpoint 9',
        actionId: 'action-1',
        revisionBefore: 1,
        revisionAfter: 2,
        publicationGeneration: 9,
      },
    };
    render(<TooltipProvider><PixelProvenanceInspector onOpenChange={vi.fn()} result={result} /></TooltipProvider>);
    const marker = document.querySelector('[data-pixel-provenance-agent-step="quiet-two"]');
    expect(marker).toBeTruthy();
    expect(screen.getByRole('button', { name: /2 steps, no visible change/ })).toBeTruthy();
  });
});
