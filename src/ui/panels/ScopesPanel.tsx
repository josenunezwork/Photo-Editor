import { useEffect, useLayoutEffect, useRef, useState } from 'react';

import { Activity } from 'lucide-react';

import { heldRenderRevision, isTransientRenderRevision } from '@/lib/layer/layerBlendPreview';
import { FIRST_RUN_EMPTY_COPY } from '@/lib/shell/firstRunEmptyCopy';
import { useEditorStore, type LayerResourceBridge } from '@/state/editorStore';
import {
  buildLumaWaveform,
  buildRgbParade,
  buildVectorscope,
  type ScopeImage,
  type ScopeMode,
} from '@/lib/shell/scopes';
import { ToggleGroup, type ToggleGroupItem } from '@/ui/primitives';

import { afterPhotoDrawn } from './afterPhotoDrawn';
import { DockPanelEmpty } from './DockPanelEmpty';

// Native scope resolutions. The composite is sampled at SAMPLE_MAX_EDGE and the
// scope is drawn at these sizes, then CSS-scaled to the panel width.
const WAVEFORM_WIDTH = 256;
const WAVEFORM_HEIGHT = 168;
const VECTORSCOPE_SIZE = 200;
const SAMPLE_MAX_EDGE = 256;
const SCOPE_LEVELS = ['100', '75', '50', '25', '0'];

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
  const revision = useEditorStore((state) => (state.document ? heldRenderRevision(state.document.revision) : null));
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
    // Coalesce bursts of revision bumps into one readback, taken once the photo itself is drawn.
    const cancelRead = afterPhotoDrawn(bridge, () => {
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
      cancelRead();
    };
  }, [bridge, documentEpoch, documentId, revision, mode]);

  if (!hasDocument) {
    return <DockPanelEmpty body={FIRST_RUN_EMPTY_COPY.scopesPhotoBody} icon={Activity} title={FIRST_RUN_EMPTY_COPY.propertiesPhotoTitle} />;
  }

  return (
    <div className="flex flex-col gap-2 p-2">
      <ToggleGroup
        coarse="floor"
        items={MODE_ITEMS}
        label="Scope type"
        onValueChange={(value) => {
          lastScopeMode = value as ScopeMode;
          setMode(lastScopeMode);
        }}
        value={mode}
      />
      {/* Kept mounted while there is nothing to measure, so the next good sample has a canvas to draw on. */}
      <div className={noSample ? 'hidden' : 'flex gap-1'}>
        {/* Level names in line with the graticule, on the modes whose height is a level. */}
        {mode === 'vectorscope' ? null : (
          <div aria-hidden="true" className="numeric flex w-5 shrink-0 flex-col justify-between text-right text-[11px] leading-none text-muted">
            {SCOPE_LEVELS.map((level) => <span key={level}>{level}</span>)}
          </div>
        )}
        <div className="min-w-0 flex-1 overflow-hidden rounded bg-canvas">
        <canvas aria-label={MODE_CAPTIONS[mode]} className="block h-auto w-full" ref={canvasRef} role="img" />
        </div>
      </div>
      {noSample
        ? <DockPanelEmpty body={FIRST_RUN_EMPTY_COPY.scopesNothingBody} icon={Activity} title={FIRST_RUN_EMPTY_COPY.scopesNothingTitle} />
        : <p className="text-[11px] leading-snug text-muted">{MODE_CAPTIONS[mode]}</p>}
    </div>
  );
}
