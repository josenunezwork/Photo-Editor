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

describe('PixelProvenanceInspector', () => {
  it('keeps numeric swatch values accessible, announces the cap, and expands quiet stages by keyboard', async () => {
    const user = userEvent.setup();
    render(<TooltipProvider><PixelProvenanceInspector onOpenChange={vi.fn()} result={inspection()} /></TooltipProvider>);

    expect(screen.getByRole('table', { name: 'Pixel provenance for Sky' })).toBeTruthy();
    expect(screen.getByText(/RGBA8 \(60, 90, 120, 255\)/)).toBeTruthy();
    expect(screen.getByText(/RGBA16 \(15420, 23130, 30840, 65535\)/)).toBeTruthy();
    expect(screen.getByText(/Stage cap reached/)).toBeTruthy();
    expect(screen.getAllByText(/Full-resolution value/).length).toBeGreaterThan(0);

    const expand = screen.getByRole('button', { name: /2 stages, no visible change/ });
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
    expect(screen.getByRole('button', { name: /2 stages, no visible change/ })).toBeTruthy();
  });
});
