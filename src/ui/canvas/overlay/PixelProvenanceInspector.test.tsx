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
});
