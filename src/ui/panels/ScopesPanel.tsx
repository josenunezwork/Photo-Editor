import { useEffect, useLayoutEffect, useRef, useState } from 'react';

import { isTransientRenderRevision } from '@/lib/layer/layerBlendPreview';
import { useEditorStore, type LayerResourceBridge } from '@/state/editorStore';
import {
  buildLumaWaveform,
  buildRgbParade,
  buildVectorscope,
  type ScopeImage,
  type ScopeMode,
} from '@/lib/shell/scopes';
import { ToggleGroup, type ToggleGroupItem } from '@/ui/primitives';

// Native scope resolutions. The composite is sampled at SAMPLE_MAX_EDGE and the
// scope is drawn at these sizes, then CSS-scaled to the panel width.
const WAVEFORM_WIDTH = 256;
const WAVEFORM_HEIGHT = 168;
const VECTORSCOPE_SIZE = 200;
const SAMPLE_MAX_EDGE = 256;

const MODE_ITEMS: ToggleGroupItem[] = [
  { value: 'waveform', label: 'Waveform', tooltip: 'Brightness, column by column' },
  { value: 'parade', label: 'Parade', tooltip: 'Red, green and blue, each on its own' },
  { value: 'vectorscope', label: 'Vector', tooltip: 'Vectorscope: hue and saturation' },
];

const MODE_CAPTIONS: Record<ScopeMode, string> = {
  waveform: 'Brightness across the photo, left to right. The top is white.',
  parade: 'Red, green and blue side by side. One that sits higher is a color cast.',
  vectorscope: 'Angle is hue. Distance from the center is saturation.',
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

// Folding the panel unmounts it, so the chosen scope is kept here until the page reloads.
let lastScopeMode: ScopeMode = 'waveform';

export function ScopesPanel() {
  const bridge = useEditorStore((state) => state.resourceBridge);
  const documentId = useEditorStore((state) => state.document?.id ?? null);
  const revision = useEditorStore((state) => state.document?.revision ?? null);
  // A replacement can keep the id and revision (a reopened document), so the epoch is part of the owner.
  const documentEpoch = useEditorStore((state) => state.documentReplacementEpoch);
  const hasDocument = documentId !== null;
  const [mode, setMode] = useState<ScopeMode>(lastScopeMode);
  const [noSample, setNoSample] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const canvasOwnerRef = useRef({ documentId, documentEpoch, bridge });
  const renderedSampleOwnerRef = useRef<{ documentId: string; bridge: LayerResourceBridge; mode: ScopeMode } | null>(null);

  useLayoutEffect(() => {
    const previousOwner = canvasOwnerRef.current;
    if (previousOwner.documentId === documentId && previousOwner.documentEpoch === documentEpoch && previousOwner.bridge === bridge) return;

    canvasOwnerRef.current = { documentId, documentEpoch, bridge };
    renderedSampleOwnerRef.current = null;
    setNoSample(false);
    const canvas = canvasRef.current;
    canvas?.getContext('2d')?.clearRect(0, 0, canvas.width, canvas.height);
  }, [bridge, documentEpoch, documentId]);

  useEffect(() => {
    const canvas = canvasRef.current;

    if (!canvas) {
      return undefined;
    }

    const context = canvas.getContext('2d');

    if (!context || !bridge || !documentId) {
      renderedSampleOwnerRef.current = null;
      setNoSample(false);
      return undefined;
    }

    // Hold the last committed scope image across transient negative preview revisions
    // unless this document/mode has not yet captured its initial readout.
    const existing = renderedSampleOwnerRef.current;
    if (
      revision !== null
      && isTransientRenderRevision(revision)
      && existing?.documentId === documentId
      && existing.bridge === bridge
      && existing.mode === mode
    ) {
      return undefined;
    }

    let cancelled = false;
    const ownerIsCurrent = () => {
      const current = useEditorStore.getState();
      return current.document?.id === documentId && current.documentReplacementEpoch === documentEpoch
        && current.resourceBridge === bridge;
    };
    // Coalesce bursts of revision bumps into one readback per frame.
    const frame = window.requestAnimationFrame(() => {
      if (cancelled || !ownerIsCurrent()) {
        return;
      }

      const sample = bridge.captureCompositeSample(SAMPLE_MAX_EDGE);
      if (cancelled || !ownerIsCurrent()) return;

      if (!sample || sample.width === 0 || sample.height === 0) {
        renderedSampleOwnerRef.current = null;
        setNoSample(true);
        context.clearRect(0, 0, canvas.width, canvas.height);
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
      renderedSampleOwnerRef.current = { documentId, bridge, mode };
      setNoSample(false);
    });

    return () => {
      cancelled = true;
      window.cancelAnimationFrame(frame);
    };
  }, [bridge, documentEpoch, documentId, revision, mode]);

  return (
    <div className="flex flex-col gap-2 p-2">
      <ToggleGroup coarse="floor" items={MODE_ITEMS} label="Scope type" onValueChange={(value) => {
        lastScopeMode = value as ScopeMode;
        setMode(lastScopeMode);
      }} value={mode} />
      <div className="overflow-hidden rounded bg-canvas">
        {hasDocument ? (
          <>
            <canvas
              aria-label={MODE_CAPTIONS[mode]}
              className={noSample ? 'hidden' : 'block h-auto w-full'}
              ref={canvasRef}
              role="img"
            />
            {noSample ? (
              <div className="flex h-32 items-center justify-center p-6 text-center text-[12px] text-on-canvas">
                Nothing visible to measure. Show a layer to see its scope.
              </div>
            ) : null}
          </>
        ) : (
          <div className="flex h-32 items-center justify-center p-6 text-center text-[12px] text-on-canvas">
            Open a document to read its waveform, parade, and vectorscope.
          </div>
        )}
      </div>
      {hasDocument && !noSample ? <p className="text-[11px] leading-snug text-muted">{MODE_CAPTIONS[mode]}</p> : null}
    </div>
  );
}
