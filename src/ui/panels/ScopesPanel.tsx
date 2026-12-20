import { useEffect, useLayoutEffect, useRef, useState } from 'react';

import { MoreHorizontal } from 'lucide-react';

import { clipboardErrorMessage, copyTextToClipboard } from '@/lib/clipboard/clipboardText';
import { isTransientRenderRevision } from '@/lib/layer/layerBlendPreview';
import { useEditorStore, type LayerResourceBridge } from '@/state/editorStore';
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
import { Dropdown, IconButton, ToggleGroup, Tooltip, type ToggleGroupItem } from '@/ui/primitives';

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
  const documentId = useEditorStore((state) => state.document?.id ?? null);
  const revision = useEditorStore((state) => state.document?.revision ?? null);
  // A replacement can keep the id and revision (a reopened document), so the epoch is part of the owner.
  const documentEpoch = useEditorStore((state) => state.documentReplacementEpoch);
  const hasDocument = documentId !== null;
  const [mode, setMode] = useState<ScopeMode>('waveform');
  const [sample, setSample] = useState<{
    documentId: string;
    bridge: LayerResourceBridge;
    mode: ScopeMode;
    meta: ScopeSampleMeta;
  } | null>(null);
  const [noSample, setNoSample] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const canvasOwnerRef = useRef({ documentId, documentEpoch, bridge });
  const renderedSampleOwnerRef = useRef<{ documentId: string; bridge: LayerResourceBridge; mode: ScopeMode } | null>(null);
  const sampleMeta = sample?.documentId === documentId && sample.bridge === bridge && sample.mode === mode
    ? sample.meta
    : null;

  useLayoutEffect(() => {
    const previousOwner = canvasOwnerRef.current;
    if (previousOwner.documentId === documentId && previousOwner.documentEpoch === documentEpoch && previousOwner.bridge === bridge) return;

    canvasOwnerRef.current = { documentId, documentEpoch, bridge };
    renderedSampleOwnerRef.current = null;
    setSample(null);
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
      setSample(null);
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
        setSample(null);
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
      setSample({
        documentId,
        bridge,
        mode,
        meta: scopeSampleMeta(mode, sample.width, sample.height, image.width, image.height),
      });
    });

    return () => {
      cancelled = true;
      window.cancelAnimationFrame(frame);
    };
  }, [bridge, documentEpoch, documentId, revision, mode]);

  const copyScopeSampleSummary = () => {
    if (!sampleMeta) {
      return;
    }

    const ownerIsCurrent = () => {
      const current = useEditorStore.getState();
      return current.document?.id === documentId && current.resourceBridge === bridge;
    };
    if (!ownerIsCurrent()) return;

    void copyTextToClipboard(sampleMeta.summaryText)
      .then(() => {
        if (ownerIsCurrent()) actions?.showToast('Copied the scope summary.', 'success');
      })
      .catch((error: unknown) => {
        if (ownerIsCurrent()) {
          actions?.showToast(clipboardErrorMessage(error, 'Could not copy scope sample summary.'), 'error');
        }
      });
  };

  return (
    <div className="flex flex-col gap-2 p-2">
      <ToggleGroup coarse="floor" items={MODE_ITEMS} label="Scope type" onValueChange={(value) => setMode(value as ScopeMode)} value={mode} />
      <div className="overflow-hidden rounded bg-canvas">
        {hasDocument ? (
          <>
            <canvas
              aria-label={MODE_CAPTIONS[mode]}
              className={noSample ? 'hidden' : 'block h-auto w-full'}
              ref={canvasRef}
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
              className="focus-ring flex h-7 items-center justify-between gap-2 rounded bg-control-fill px-2 text-[12px] text-secondary"
              role="group"
              tabIndex={0}
            >
              <span className="numeric truncate">{sampleMeta.label}</span>
              <span className="numeric shrink-0 text-muted">{sampleMeta.detailLabel}</span>
            </div>
          </Tooltip>
          <Dropdown
            align="end"
            items={[{ label: 'Copy summary', onSelect: copyScopeSampleSummary }]}
            trigger={(
              <IconButton className="h-7 w-7" label="More scope actions" size="sm">
                <MoreHorizontal aria-hidden="true" className="h-3.5 w-3.5" />
              </IconButton>
            )}
            triggerTooltip="More scope actions"
          />
        </div>
      ) : null}
      {hasDocument && !noSample ? <p className="text-[11px] leading-snug text-muted">{MODE_CAPTIONS[mode]}</p> : null}
    </div>
  );
}
