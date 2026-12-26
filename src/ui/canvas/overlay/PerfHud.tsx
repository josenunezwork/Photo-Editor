import { useEffect, useLayoutEffect, useRef, useState } from 'react';

import { Copy, X } from 'lucide-react';

import { clipboardErrorMessage, copyTextToClipboard } from '@/lib/clipboard/clipboardText';
import { estimateDocumentMemoryBytes, formatBytes } from '@/lib/document/documentStats';
import type { BenchmarkResult, PerfStats } from '@/lib/platform/perfStats';
import { useEditorStore, type LayerResourceBridge } from '@/state/editorStore';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { Tooltip, TooltipIconButton } from '@/ui/primitives';
import { SteadyLabel } from '@/ui/primitives/SteadyLabel';
import { BUTTON_ICON_SMALL } from '@/ui/primitives/buttonStyles';

function formatMs(ms: number): string {
  if (!Number.isFinite(ms)) return '—';
  return ms >= 100 ? Math.round(ms).toString() : ms.toFixed(1);
}

function formatFps(fps: number): string {
  return Number.isFinite(fps) && fps > 0 ? Math.round(fps).toString() : '—';
}

function formatBenchmark({ avgMs, fps, height, layerCount, width }: BenchmarkResult): string {
  const layers = layerCount === 1 ? 'layer' : 'layers';
  return `${width.toString()}×${height.toString()} · ${layerCount.toString()} ${layers} · ${formatMs(avgMs)} ms/frame · ${formatFps(fps)} fps`;
}

function formatBenchmarkDetail({ iterations, totalMs }: BenchmarkResult): string {
  return `${iterations.toString()} ${iterations === 1 ? 'frame' : 'frames'} · ${formatMs(totalMs)} ms total`;
}

function formatBenchmarkSummaryText(result: BenchmarkResult): string {
  return ['Performance benchmark', formatBenchmark(result), formatBenchmarkDetail(result)].join('\n');
}

function StatRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-2">
      <span className="text-muted">{label}</span>
      <span className="numeric text-secondary">{value}</span>
    </div>
  );
}

type BenchmarkOwner = { documentId: string; bridge: LayerResourceBridge };
type PendingBenchmark = BenchmarkOwner & { timerId: number };

function isCurrentBenchmarkOwner(owner: BenchmarkOwner): boolean {
  const state = useEditorStore.getState();
  return state.showPerfHud && state.document?.id === owner.documentId && state.resourceBridge === owner.bridge;
}

/**
 * Opt-in render-performance overlay (View ▸ Show Performance HUD). Live numbers
 * are CPU-submit frame times sampled by the compositor; the Benchmark button runs
 * a gl.finish()-synchronized loop for a true sustained-throughput measurement.
 */
export function PerfHud() {
  const actions = useCanvasActions();
  const show = useEditorStore((state) => state.showPerfHud);
  const bridge = useEditorStore((state) => state.resourceBridge);
  const document = useEditorStore((state) => state.document);
  const togglePerfHud = useEditorStore((state) => state.togglePerfHud);
  const [stats, setStats] = useState<PerfStats | null>(null);
  const [benchmark, setBenchmark] = useState<(BenchmarkOwner & { result: BenchmarkResult }) | null>(null);
  const [runningOwner, setRunningOwner] = useState<BenchmarkOwner | null>(null);
  const pendingBenchmarkRef = useRef<PendingBenchmark | null>(null);
  const copyGenerationRef = useRef(0);

  useLayoutEffect(() => {
    setBenchmark(null);
    setRunningOwner(null);
    return () => {
      copyGenerationRef.current += 1;
      const pending = pendingBenchmarkRef.current;
      if (pending && pending.documentId === document?.id && pending.bridge === bridge) {
        window.clearTimeout(pending.timerId);
        pendingBenchmarkRef.current = null;
      }
    };
  }, [document?.id, bridge]);

  useEffect(() => {
    if (!show || !bridge) {
      return undefined;
    }

    const update = () => setStats(bridge.getPerfStats());
    update();
    const interval = window.setInterval(update, 500);
    return () => window.clearInterval(interval);
  }, [show, bridge]);

  if (!show) {
    return null;
  }

  const layerCount = document?.layers.length ?? 0;
  const hasStats = stats !== null && stats.samples > 0;
  const pendingBenchmark = pendingBenchmarkRef.current;
  const running = runningOwner !== null
    && document !== null
    && pendingBenchmark !== null
    && runningOwner.documentId === document.id
    && runningOwner.bridge === bridge
    && pendingBenchmark.documentId === document.id
    && pendingBenchmark.bridge === bridge;
  const currentBenchmark = benchmark !== null && document !== null
    && benchmark.documentId === document.id && benchmark.bridge === bridge
    ? benchmark.result
    : null;

  const runBenchmark = () => {
    if (!bridge || !document || running) {
      return;
    }

    const owner: BenchmarkOwner = { documentId: document.id, bridge };
    if (!isCurrentBenchmarkOwner(owner)) {
      return;
    }

    if (pendingBenchmarkRef.current) {
      window.clearTimeout(pendingBenchmarkRef.current.timerId);
    }
    setRunningOwner(owner);
    // Defer so the "Running…" label paints before the synchronous benchmark loop.
    const timerId = window.setTimeout(() => {
      if (pendingBenchmarkRef.current?.timerId !== timerId) {
        return;
      }
      pendingBenchmarkRef.current = null;
      if (!isCurrentBenchmarkOwner(owner)) {
        setRunningOwner(null);
        return;
      }

      const result = bridge.runBenchmark(60);
      if (isCurrentBenchmarkOwner(owner)) {
        setBenchmark(result ? { ...owner, result } : null);
      }
      setRunningOwner(null);
    }, 16);
    pendingBenchmarkRef.current = { ...owner, timerId };
  };

  const copyBenchmarkSummary = () => {
    if (!currentBenchmark || !document || !bridge) {
      return;
    }

    const owner: BenchmarkOwner = { documentId: document.id, bridge };
    if (!isCurrentBenchmarkOwner(owner)) {
      return;
    }

    const copyGeneration = ++copyGenerationRef.current;
    const shouldReportCopy = () => copyGenerationRef.current === copyGeneration && isCurrentBenchmarkOwner(owner);
    void copyTextToClipboard(formatBenchmarkSummaryText(currentBenchmark))
      .then(() => {
        if (shouldReportCopy()) actions?.showToast('Copied performance benchmark summary.', 'success');
      })
      .catch((error: unknown) => {
        if (shouldReportCopy()) {
          actions?.showToast(clipboardErrorMessage(error, 'Could not copy performance benchmark summary.'), 'error');
        }
      });
  };

  return (
    <div className="pointer-events-auto absolute left-2 top-2 z-page w-52 select-none rounded-floating border border-border bg-panel p-3 text-[12px] shadow-xl shadow-black/30 backdrop-blur">
      <div className="mb-2 flex items-center justify-between">
        <span className="text-[12px] font-medium text-primary">Performance</span>
        <Tooltip content="Hide performance" side="bottom">
          <button
            aria-label="Hide performance HUD"
            className={BUTTON_ICON_SMALL}
            onClick={togglePerfHud}
            type="button"
          >
            <X aria-hidden="true" className="h-3.5 w-3.5" />
          </button>
        </Tooltip>
      </div>
      <div className="flex flex-col gap-1">
        <StatRow label="Frame" value={hasStats ? formatMs(stats.lastMs) + ' ms' : '—'} />
        <StatRow label="Avg · FPS" value={hasStats ? formatMs(stats.avgMs) + ' ms · ' + formatFps(stats.fps) : '—'} />
        <StatRow label="Document" value={document ? document.width.toString() + '×' + document.height.toString() : '—'} />
        <StatRow label="Layers" value={layerCount.toString()} />
        <StatRow label="Est. memory" value={formatBytes(estimateDocumentMemoryBytes(document))} />
        <StatRow
          label="Composites"
          value={stats ? stats.fullComposites.toString() + ' full · ' + stats.incrementalComposites.toString() + ' region' : '—'}
        />
      </div>
      <button
        aria-busy={running}
        aria-label="Run a 60-frame composite benchmark"
        className="btn btn-quiet focus-ring mo-press mt-2 inline-flex h-7 w-full items-center justify-center rounded border border-transparent bg-button-fill px-3 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover"
        disabled={!document || running}
        onClick={runBenchmark}
        title="Measures sustained GPU composite throughput over 60 frames (GPU-synchronized). The live readout above is CPU-submit time only. The UI briefly freezes while it runs."
        type="button"
      >
        <SteadyLabel busy={running} rest="Run benchmark (60×)" working="Running…" />
      </button>
      {currentBenchmark ? (
        <div className="mt-2 grid grid-cols-[minmax(0,1fr)_auto] gap-1">
          <div className="numeric min-w-0 leading-snug text-muted">
            <p>{formatBenchmark(currentBenchmark)}</p>
            <p className="text-[11px]">{formatBenchmarkDetail(currentBenchmark)}</p>
          </div>
          <TooltipIconButton
            className="mt-0.5 h-6 w-6"
            label="Copy performance benchmark summary"
            onClick={copyBenchmarkSummary}
            side="bottom"
            size="sm"
            tooltip="Copy performance benchmark summary"
          >
            <Copy aria-hidden="true" className="h-3.5 w-3.5" />
          </TooltipIconButton>
        </div>
      ) : null}
    </div>
  );
}
