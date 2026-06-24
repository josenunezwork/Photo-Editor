import { useEffect, useRef, useState } from 'react';

import { useEditorStore } from '@/state/editorStore';
import { buildLumaWaveform, buildRgbParade, buildVectorscope, type ScopeImage } from '@/lib/scopes';
import { ToggleGroup, type ToggleGroupItem } from '@/ui/primitives';

type ScopeMode = 'waveform' | 'parade' | 'vectorscope';

// Native scope resolutions. The composite is sampled at SAMPLE_MAX_EDGE and the
// scope is drawn at these sizes, then CSS-scaled to the panel width.
const WAVEFORM_WIDTH = 256;
const WAVEFORM_HEIGHT = 168;
const VECTORSCOPE_SIZE = 200;
const SAMPLE_MAX_EDGE = 256;

const MODE_ITEMS: ToggleGroupItem[] = [
  { value: 'waveform', label: 'Waveform', tooltip: 'Luminance per image column' },
  { value: 'parade', label: 'Parade', tooltip: 'Red / green / blue waveforms' },
  { value: 'vectorscope', label: 'Vector', tooltip: 'Hue (angle) and saturation (radius)' },
];

const MODE_CAPTIONS: Record<ScopeMode, string> = {
  waveform: 'Luma waveform — exposure and contrast across the frame.',
  parade: 'RGB parade — diagnose color casts and white balance.',
  vectorscope: 'Vectorscope — hue is angle, saturation is radius.',
};

function buildScope(mode: ScopeMode, sample: { width: number; height: number; data: Uint8Array }): ScopeImage {
  if (mode === 'vectorscope') {
    return buildVectorscope(sample, VECTORSCOPE_SIZE);
  }

  if (mode === 'parade') {
    return buildRgbParade(sample, WAVEFORM_WIDTH, WAVEFORM_HEIGHT);
  }

  return buildLumaWaveform(sample, WAVEFORM_WIDTH, WAVEFORM_HEIGHT);
}

export function ScopesPanel() {
  const bridge = useEditorStore((state) => state.resourceBridge);
  const revision = useEditorStore((state) => state.document?.revision ?? null);
  const hasDocument = useEditorStore((state) => state.document !== null);
  const [mode, setMode] = useState<ScopeMode>('waveform');
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;

    if (!canvas) {
      return undefined;
    }

    const context = canvas.getContext('2d');

    if (!context || !bridge || !hasDocument) {
      return undefined;
    }

    let cancelled = false;
    // Coalesce bursts of revision bumps (slider drags) into one readback per frame.
    const frame = window.requestAnimationFrame(() => {
      if (cancelled) {
        return;
      }

      const sample = bridge.captureCompositeSample(SAMPLE_MAX_EDGE);

      if (!sample || sample.width === 0 || sample.height === 0) {
        return;
      }

      const image = buildScope(mode, sample);

      if (canvas.width !== image.width || canvas.height !== image.height) {
        canvas.width = image.width;
        canvas.height = image.height;
      }

      const imageData = context.createImageData(image.width, image.height);
      imageData.data.set(image.data);
      context.putImageData(imageData, 0, 0);
    });

    return () => {
      cancelled = true;
      window.cancelAnimationFrame(frame);
    };
  }, [bridge, revision, mode, hasDocument]);

  return (
    <div className="flex flex-col gap-2 p-2">
      <ToggleGroup items={MODE_ITEMS} label="Scope type" onValueChange={(value) => setMode(value as ScopeMode)} value={mode} />
      <div className="overflow-hidden rounded border border-border bg-canvas">
        {hasDocument ? (
          <canvas aria-label={MODE_CAPTIONS[mode]} className="block h-auto w-full" ref={canvasRef} />
        ) : (
          <div className="flex h-32 items-center justify-center px-3 text-center text-[11px] text-muted">
            Open a document to read its waveform, parade, and vectorscope.
          </div>
        )}
      </div>
      {hasDocument ? <p className="text-[11px] leading-snug text-muted">{MODE_CAPTIONS[mode]}</p> : null}
    </div>
  );
}
