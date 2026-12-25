import { sameHealPoint } from '@/lib/automation/generalImage/markedSpotHeal';
import { SPOT_HEAL_MAX_POINTS, type MarkedHealPoint } from '@/lib/automation/generalImage/markedSpotHealContract';
import type { PaletteCommand } from '@/lib/command/commandPaletteCore';
import { healEffectiveDiameter } from '@/lib/shell/healReadout';
import { useEditorStore } from '@/state/editorStore';
import { SPOT_HEAL_AUTOMATIC_MAX_RADIUS } from '@/tools/paint/spotHeal';
import { openAskMarkedSpotCanvas, type AskSpotCanvasPort } from '@/ui/canvas/agent/askMarkedSpotCanvas';
import { bindAskSpotPoint } from '@/ui/canvas/agent/askSpotPointPort';
import { ASK_COPY } from './askCopy';

export interface AskSpotDraftStatus {
  readonly marked: number;
  readonly changed: number;
  readonly refused: number;
  readonly pending: boolean;
  readonly keepable: boolean;
}

interface AskSpotHandoff {
  removeLast(): void;
  keep(): ReturnType<NonNullable<ReturnType<typeof openAskMarkedSpotCanvas>>['keep']>;
  dismiss(): void;
  release(): void;
}

export function armAskSpotHeal(command: PaletteCommand, update: (status: AskSpotDraftStatus) => void, cancelled: () => void): AskSpotHandoff | null {
  const initial = useEditorStore.getState();
  if (!command.enabled || !initial.document || initial.activeEditTarget?.kind !== 'layer') return null;
  command.run();
  if (useEditorStore.getState().activeTool !== 'heal') return null;
  useEditorStore.getState().updateToolOptions({ healAutomatic: true, brushSize: 60, brushOpacity: 100, cloneSourceArmed: false });
  const anchor = useEditorStore.getState();
  const points: MarkedHealPoint[] = [];
  let canvas: ReturnType<typeof openAskMarkedSpotCanvas> = null;
  let keeping = false;
  let generation = 0;
  let keepable = false;

  const release = (restoreTool = true) => {
    if (!unbind?.()) return;
    generation += 1;
    keepable = false;
    unsubscribe();
    canvas?.release();
    canvas = null;
    const live = useEditorStore.getState();
    if (restoreTool && live.activeTool === 'heal') live.setActiveTool(initial.activeTool === 'heal' ? 'move' : initial.activeTool);
  };
  const dismiss = () => { release(); cancelled(); };
  const render = async () => {
    const visit = ++generation;
    keepable = false;
    if (canvas && points.length) update({ marked: points.length, changed: 0, refused: 0, pending: true, keepable });
    const shown = await canvas?.show(points);
    if (visit !== generation) return;
    keepable = shown?.visible ?? false;
    update({
      marked: points.length,
      changed: shown?.components.filter(component => component.status === 'changed').length ?? 0,
      refused: shown?.components.filter(component => component.status === 'refused').length ?? 0,
      pending: false,
      keepable,
    });
  };
  const add = (point: Readonly<{ x: number; y: number }>, port: AskSpotCanvasPort | null) => {
    const live = useEditorStore.getState();
    const document = live.document;
    if (!document || points.length === SPOT_HEAL_MAX_POINTS) return;
    const x = Math.floor(point.x);
    const y = Math.floor(point.y);
    if (x < 0 || y < 0 || x >= document.width || y >= document.height) return;
    const mark = { x, y, radius: Math.max(1, Math.round(healEffectiveDiameter(live.toolOptions.brushSize, true) / 2)) };
    if (points.some(prior => sameHealPoint(prior, mark))) return;
    if (port) canvas ??= openAskMarkedSpotCanvas(port, ASK_COPY.spotCanvas, dismiss);
    points.push(mark);
    void render();
  };
  const unbind = bindAskSpotPoint(add);
  if (!unbind) return null;
  const unsubscribe = useEditorStore.subscribe(live => {
    if (keeping) return;
    if (!live.toolOptions.healAutomatic) {
      release(false);
      cancelled();
    } else if (live.document !== anchor.document || live.history !== anchor.history || live.resourceBridge !== anchor.resourceBridge
      || live.activeTool !== 'heal' || live.activeEditTarget?.kind !== 'layer' || live.quickMaskActive) dismiss();
    // The ring never shows more than a mark may cover, or every larger mark would be refused.
    else if (live.toolOptions.brushSize > SPOT_HEAL_AUTOMATIC_MAX_RADIUS * 2) {
      live.updateToolOptions({ brushSize: SPOT_HEAL_AUTOMATIC_MAX_RADIUS * 2 });
    }
  });
  update({ marked: 0, changed: 0, refused: 0, pending: false, keepable: false });
  return {
    removeLast() { points.pop(); void render(); },
    keep() {
      if (!keepable) return null;
      keeping = true;
      try {
        const kept = canvas?.keep() ?? null;
        if (kept) release();
        else void render();
        return kept;
      } finally {
        keeping = false;
      }
    },
    dismiss,
    release,
  };
}
