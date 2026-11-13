import { Component, Fragment, useState, type ErrorInfo, type ReactNode } from 'react';
import { ChevronRight } from 'lucide-react';

import {
  collapsePixelProvenanceStages,
  type PixelProvenanceAgentStepMarkerV1,
  type PixelProvenanceColor,
  type PixelProvenanceDisplayStage,
  type PixelProvenanceInspection,
  type PixelProvenanceResult,
  type PixelProvenanceStage,
  type PixelProvenanceUnavailable,
} from '@/lib/pixelOps/pixelProvenance';
import { countNoun } from '@/lib/shell/copyFormat';
import { Dialog } from '@/ui/primitives';

interface PixelProvenanceInspectorProps {
  readonly onOpenChange: (open: boolean) => void;
  readonly result: PixelProvenanceResult;
}

function colorHex(color: PixelProvenanceColor): string {
  const [r, g, b] = color.srgb8;
  return '#' + [r, g, b].map((channel) => channel.toString(16).padStart(2, '0')).join('').toUpperCase();
}

function rgba8Text(color: PixelProvenanceColor): string {
  return `RGBA8 (${color.srgb8.join(', ')})`;
}

function rgba16Text(color: PixelProvenanceColor): string | null {
  return color.srgb16 ? `RGBA16 (${color.srgb16.join(', ')})` : null;
}

function ColorValue({ color }: { readonly color: PixelProvenanceColor }) {
  const hex = colorHex(color);
  const deep = rgba16Text(color);
  return (
    <div className="flex min-w-0 items-center gap-2 text-[11px] tabular-nums text-secondary">
      <span
        aria-hidden="true"
        className="h-5 w-5 shrink-0 rounded border border-border"
        style={{ backgroundColor: hex }}
      />
      <span className="min-w-0 break-words">
        {hex} · {rgba8Text(color)}{deep ? ` · ${deep}` : ''}
      </span>
    </div>
  );
}

function ContributionBar({ deltaE }: { readonly deltaE: number }) {
  const width = Math.min(100, Math.max(0, deltaE / 25 * 100));
  return (
    <div className="flex min-w-[96px] items-center gap-2" title={`Perceptual contribution ΔE ${deltaE.toFixed(2)}`}>
      <span aria-hidden="true" className="h-1.5 w-12 overflow-hidden rounded bg-input">
        <span className="block h-full rounded bg-accent" style={{ width: `${width}%` }} />
      </span>
      <span className="text-[11px] tabular-nums text-secondary">ΔE {deltaE.toFixed(2)}</span>
    </div>
  );
}

function StageRow({ stage, rowId }: { readonly stage: PixelProvenanceStage; readonly rowId?: string }) {
  const spatialCopy = stage.evaluation === 'full-resolution'
    ? 'Full-resolution value (spatial or structural stage)'
    : 'Pointwise value (single-pixel readback from the canonical render)';
  return (
    <tr className="border-t border-border align-top" id={rowId}>
      <th className="py-2 pr-3 text-left text-[12px] font-medium text-primary" scope="row">
        <span>{stage.label}</span>
        {!stage.enabled ? <span className="ml-2 text-[11px] font-normal text-muted">Disabled</span> : null}
        <span className="mt-1 block text-[10px] font-normal text-muted">{spatialCopy}</span>
        {stage.parameters.length > 0 ? (
          <span className="mt-1 block break-words text-[10px] font-normal text-secondary">
            {stage.parameters.join(' · ')}
          </span>
        ) : null}
      </th>
      <td className="py-2 pr-3"><ContributionBar deltaE={stage.deltaE} /></td>
      <td className="py-2"><ColorValue color={stage.value} /></td>
    </tr>
  );
}

function CollapsedRows({ stage }: { readonly stage: Extract<PixelProvenanceDisplayStage, { readonly kind: 'collapsed' }> }) {
  const [expanded, setExpanded] = useState(false);
  const count = stage.stages.length;
  return (
    <>
      <tr className="border-t border-border">
        <td className="py-2" colSpan={3}>
          <button
            aria-controls={expanded ? stage.id : undefined}
            aria-expanded={expanded}
            className="flex items-center gap-2 rounded px-1 py-1 text-left text-[11px] text-secondary outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-accent"
            onClick={() => setExpanded((value) => !value)}
            type="button"
          >
            <ChevronRight aria-hidden="true" className={`h-3.5 w-3.5 transition-transform ${expanded ? 'rotate-90' : ''}`} />
            {count} stages, no visible change (ΔE below 1.00)
          </button>
        </td>
      </tr>
      {expanded ? stage.stages.map((item, index) => (
        <StageRow key={item.id} rowId={index === 0 ? stage.id : undefined} stage={item} />
      )) : null}
    </>
  );
}

/**
 * CR6b — the display-only agent-step marker, rendered immediately BEFORE the
 * real stage the automation step created.
 *
 * It is a caption, not a checkpoint: it has no colour, no ΔE, and no
 * contribution, because the compositor did not render it. The real stage below
 * keeps its own value and delta exactly as it would without a sidecar.
 */
function AgentStepMarkerRow({ marker }: { readonly marker: PixelProvenanceAgentStepMarkerV1 }) {
  return (
    <tr className="border-t border-border" data-pixel-provenance-agent-step={marker.stageId}>
      <td className="py-2" colSpan={3}>
        <span className="inline-flex items-center gap-2 rounded border border-accent-muted bg-accent-surface px-2 py-1 text-[11px] tabular-nums text-primary">
          <span aria-hidden="true" className="h-2 w-2 shrink-0 rounded-full bg-accent" />
          {marker.label}
          <span className="text-secondary">
            revision {marker.revisionBefore} → {marker.revisionAfter}
          </span>
        </span>
      </td>
    </tr>
  );
}

/**
 * UX13 C4: every layer is a closed disclosure whose heading says what it holds
 * (the layer and how many stages), so the dialog opens on the answer alone.
 * The tables are no longer height-capped scroll boxes of their own: the
 * dialog body is the one scroll area, and an opened layer shows every row.
 */
function LayerTable({ inspection }: { readonly inspection: PixelProvenanceInspection }) {
  const largestStageId = inspection.largestContributor?.stageId ?? null;
  const agentStep = inspection.agentStep;
  return (
    <div className="space-y-2">
      {inspection.layers.map((layer) => {
        const rows = collapsePixelProvenanceStages(layer.stages, largestStageId);
        const mask = layer.maskValue === null ? 'Mask unavailable' : `Mask ${Math.round(layer.maskValue * 100)}%`;
        return (
          <details className="group rounded border border-border bg-panel" key={layer.id}>
            <summary className="focus-ring flex cursor-pointer list-none items-center gap-2 rounded bg-panel-raised px-3 py-2 [&::-webkit-details-marker]:hidden">
              <ChevronRight aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-secondary transition-transform group-open:rotate-90" />
              <h3 className="min-w-0 flex-1 break-words text-[12px] font-semibold text-primary" id={`pixel-provenance-layer-${layer.id}`}>
                {layer.name}
                <span className="font-normal text-secondary"> · {countNoun(layer.stages.length, 'stage')}</span>
              </h3>
            </summary>
            <section aria-labelledby={`pixel-provenance-layer-${layer.id}`} className="border-t border-border px-3">
              <p className="pt-2 text-[11px] tabular-nums text-secondary">
                {mask} · Opacity {Math.round(layer.opacity * 100)}% · {layer.blendMode}
              </p>
              <table aria-label={`Pixel provenance for ${layer.name}`} className="w-full border-collapse">
                <caption className="sr-only">Canonical GPU checkpoints for {layer.name}</caption>
                <thead className="text-left text-[10px] uppercase tracking-wide text-muted">
                  <tr><th className="py-2 pr-3">Stage</th><th className="py-2 pr-3">Contribution</th><th className="py-2">Output</th></tr>
                </thead>
                <tbody>
                  {rows.map((row) => {
                    // The marker precedes the matched stage wherever it sits —
                    // including inside a collapsed run of no-visible-change
                    // stages, where it precedes the run rather than hiding.
                    const marked = agentStep !== null && (row.kind === 'collapsed'
                      ? row.stages.some((stage) => stage.id === agentStep.stageId)
                      : row.id === agentStep.stageId);
                    return (
                      <Fragment key={row.id}>
                        {marked && agentStep ? <AgentStepMarkerRow marker={agentStep} /> : null}
                        {row.kind === 'collapsed'
                          ? <CollapsedRows stage={row} />
                          : <StageRow stage={row} />}
                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
            </section>
          </details>
        );
      })}
    </div>
  );
}

/** Where the agent step's stage sits, so the answer can name it without opening a layer. */
function agentStepPlace(inspection: PixelProvenanceInspection): string | null {
  const marker = inspection.agentStep;
  if (!marker) return null;
  for (const layer of inspection.layers) {
    const stage = layer.stages.find((item) => item.id === marker.stageId);
    if (stage) return `${marker.label} made “${stage.label}” on “${layer.name}”.`;
  }
  return null;
}

function UnavailableContent({ result }: { readonly result: Exclude<PixelProvenanceResult, PixelProvenanceInspection> }) {
  return <p className="rounded border border-border bg-input px-3 py-3 text-[12px] leading-5 text-secondary" role="status">{result.message}</p>;
}

function PixelProvenanceInspectorContent({ onOpenChange, result }: PixelProvenanceInspectorProps) {
  const inspection = result.status === 'ok' ? result : null;
  const largest = inspection?.largestContributor;
  const headline = largest
    ? `${largest.label} on “${largest.layerName}” moved this pixel most (ΔE ${largest.deltaE.toFixed(2)}).`
    : 'No evaluated stage changed this pixel perceptually.';
  const agentPlace = inspection ? agentStepPlace(inspection) : null;

  return (
    <Dialog
      description="Each value is a read-only checkpoint from the actual GPU compositor, in pipeline order."
      onOpenChange={onOpenChange}
      open
      surfaceClassName="max-h-[min(84vh,760px)] overflow-hidden"
      surfaceWidthClass="w-[min(94vw,900px)]"
      title="Pixel Provenance Inspector"
    >
      {inspection ? (
        <div className="mt-3 space-y-3">
          <div className="rounded border border-accent-muted bg-accent-surface px-3 py-2 text-[12px] leading-5 text-primary">
            <div className="font-semibold">Pixel {inspection.coordinate.x}, {inspection.coordinate.y}</div>
            <div>{headline}</div>
            {agentPlace ? <div>{agentPlace}</div> : null}
            <div className="mt-1"><ColorValue color={inspection.final} /></div>
          </div>
          {inspection.stageCap.hit ? (
            <p className="rounded border border-danger bg-danger-surface px-3 py-2 text-[12px] leading-5 text-primary" role="status">
              Stage cap reached: {inspection.stageCap.evaluated} of {inspection.stageCap.evaluated + inspection.stageCap.omitted} planned stages were evaluated. The omitted stages were not ranked.
            </p>
          ) : null}
          {inspection.layers.length > 0 ? <LayerTable inspection={inspection} /> : <p className="text-[12px] text-secondary">No visible layer contributed at this coordinate.</p>}
        </div>
      ) : <UnavailableContent result={result as PixelProvenanceUnavailable} />}
    </Dialog>
  );
}

/**
 * Rendering belongs to a first-use-only chunk. Keep a faulty inspector scoped
 * to its dialog: import rejection is handled by CanvasView, while this catches
 * a post-load render failure without ever taking down the active editor.
 */
class PixelProvenanceInspectorBoundary extends Component<PixelProvenanceInspectorProps, { readonly failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError(): { failed: true } {
    return { failed: true };
  }

  componentDidCatch(_error: Error, _info: ErrorInfo): void {
    // The exact diagnostic stays local; this optional read-only surface has no mutation to recover.
  }

  render(): ReactNode {
    if (this.state.failed) {
      return (
        <Dialog
          description="The editor is still available. This read-only inspector can be closed and retried."
          onOpenChange={this.props.onOpenChange}
          open
          title="Pixel Provenance Unavailable"
        >
          <p className="rounded border border-warn-border bg-warn-surface px-3 py-3 text-[12px] leading-5 text-primary" role="status">
            Pixel provenance could not be displayed. Your document remains open.
          </p>
        </Dialog>
      );
    }
    return <PixelProvenanceInspectorContent {...this.props} />;
  }
}

export function PixelProvenanceInspector(props: PixelProvenanceInspectorProps) {
  return <PixelProvenanceInspectorBoundary {...props} />;
}
