import { useEffect, useRef, useState } from 'react';

import { Copy } from 'lucide-react';

import { clipboardErrorMessage, copyTextToClipboard } from '@/lib/clipboard/clipboardText';
import { useEditorStore } from '@/state/editorStore';
import {
  buildLumaWaveform,
  buildRgbParade,
  buildVectorscope,
  scopeSampleMeta,
  type ScopeImage,
  type ScopeMode,
  type ScopeSampleMeta,
} from '@/lib/shell/scopes';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { ToggleGroup, Tooltip, TooltipIconButton, type ToggleGroupItem } from '@/ui/primitives';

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
  const actions = useCanvasActions();
  const bridge = useEditorStore((state) => state.resourceBridge);
  const revision = useEditorStore((state) => state.document?.revision ?? null);
  const hasDocument = useEditorStore((state) => state.document !== null);
  const [mode, setMode] = useState<ScopeMode>('waveform');
  const [sampleMeta, setSampleMeta] = useState<ScopeSampleMeta | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;

    if (!canvas) {
      return undefined;
    }

    const context = canvas.getContext('2d');

    if (!context || !bridge || !hasDocument) {
      setSampleMeta(null);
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
        setSampleMeta(null);
        return;
      }

      const image = buildScope(mode, sample);
      setSampleMeta(scopeSampleMeta(mode, sample.width, sample.height, image.width, image.height));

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

  const copyScopeSampleSummary = () => {
    if (!sampleMeta) {
      return;
    }

    void copyTextToClipboard(sampleMeta.summaryText)
      .then(() => actions?.showToast('Copied scope sample summary.', 'success'))
      .catch((error: unknown) => {
        actions?.showToast(clipboardErrorMessage(error, 'Could not copy scope sample summary.'), 'error');
      });
  };

  return (
    <div className="flex flex-col gap-2 p-2">
      <ToggleGroup coarse="floor" items={MODE_ITEMS} label="Scope type" onValueChange={(value) => setMode(value as ScopeMode)} value={mode} />
      <div className="overflow-hidden rounded border border-border bg-canvas">
        {hasDocument ? (
          <canvas aria-label={MODE_CAPTIONS[mode]} className="block h-auto w-full" ref={canvasRef} />
        ) : (
          <div className="flex h-32 items-center justify-center px-3 text-center text-[11px] text-muted">
            Open a document to read its waveform, parade, and vectorscope.
          </div>
        )}
      </div>
      {sampleMeta ? (
        <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-1">
          <Tooltip content={sampleMeta.tooltip} side="bottom">
            {/*
              role="group" is load-bearing, not decoration: this is a focus stop, and a roleless
              div is role=generic, where ARIA 1.2 prohibits aria-label — Chromium drops the name
              and a keyboard user Tabs onto a stop that announces only its two abbreviated spans.
            */}
            <div
              aria-label={sampleMeta.ariaLabel}
              className="focus-ring flex h-7 items-center justify-between gap-2 rounded border border-border bg-input px-2 text-[11px] text-secondary"
              role="group"
              tabIndex={0}
            >
              <span className="numeric truncate">{sampleMeta.label}</span>
              <span className="numeric shrink-0 text-muted">{sampleMeta.detailLabel}</span>
            </div>
          </Tooltip>
          <TooltipIconButton
            className="h-7 w-7"
            label="Copy scope sample summary"
            onClick={copyScopeSampleSummary}
            side="bottom"
            size="sm"
            tooltip="Copy scope sample summary"
          >
            <Copy aria-hidden="true" className="h-3.5 w-3.5" />
          </TooltipIconButton>
        </div>
      ) : null}
      {hasDocument ? <p className="text-[11px] leading-snug text-muted">{MODE_CAPTIONS[mode]}</p> : null}
    </div>
  );
}
