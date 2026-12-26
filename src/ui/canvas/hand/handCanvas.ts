import { readHandPlan, type HandPlan, type HandStroke } from '@/lib/hand/contract';
import { lookAt, type HandLook } from '@/lib/hand/look';
import type { HandPatch } from '@/lib/hand/patch';
import { playHand, type HandPorts, type HandReport, type HandWork } from '@/lib/hand/play';
import type { HandRect } from '@/lib/hand/shape';
import type { HandPhoto, HandPoint } from '@/lib/hand/snapPath';
import { admitPredictedDocumentByteGrowth } from '@/lib/document/documentByteAdmission';
import { estimateDocumentRetainedBytes } from '@/lib/document/documentTabs';
import type { Compositor } from '@/engine/Compositor';
import type { TransientDocumentPreviewActionResult, TransientDocumentPreviewPresentation, TransientDocumentPreviewRequest } from '@/lib/shell/transientDocumentPreview';
import { replaceLayers, type Document } from '@/model/Document';
import { isCompositeChannelView } from '@/model/EditorValueTypes';
import { createGroupLayer, createId, createRasterLayer } from '@/model/Layer';
import { commandPublishedForWitness, useEditorStore } from '@/state/editorStore';

/**
 * A program's strokes on the open photo. They arrive as a draft over the photo: every stroke is a small layer of its own,
 * in one group. Nothing is written before the person keeps it, and then it is one step in History.
 */
export interface HandCanvasCopy {
  /** Name of the group and of the step in History. */
  readonly name: string;
  readonly strokeName: (stroke: HandStroke, index: number) => string;
  readonly presentation: TransientDocumentPreviewPresentation;
}

/** What the canvas lends: the photo's pixels, and a draft drawn over it. */
export interface HandCanvasPort {
  readonly renderer: Pick<Compositor, 'readCompositeRegionPixelsSrgb' | 'isContextLost'>;
  readonly preview: (request: TransientDocumentPreviewRequest) => TransientDocumentPreviewActionResult;
  readonly awaitDisplayed: (ownerToken: string, leaseToken: string) => Promise<boolean>;
}

export type HandAnswerOnCanvas = { readonly wrong: string } | { readonly reports: readonly HandReport[]; readonly shown: boolean };

/** What a stroke needs around it: the surroundings that a repair is made from and light is compared with. */
const AROUND_LEAST = 220;

interface Shown { readonly after: Document; readonly install: () => void; readonly dispose: () => void; readonly bytes: number }

/** The part of the photo that all strokes of a plan may read. */
function placeOf(plan: HandPlan, { width, height }: { readonly width: number; readonly height: number }): HandRect {
  const points = plan.strokes.flatMap((s) => [...s.path, ...s.like, ...(s.from ? [s.from] : [])]), widest = Math.max(...plan.strokes.map((s) => s.size + s.soft));
  const xs = points.map((p) => p.x), ys = points.map((p) => p.y), margin = Math.ceil(Math.max(AROUND_LEAST, widest * 1.5, Math.min(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) * 0.75));
  const x = Math.max(0, Math.floor(Math.min(...xs)) - margin), y = Math.max(0, Math.floor(Math.min(...ys)) - margin);
  return { x, y, w: Math.max(1, Math.min(width, Math.ceil(Math.max(...xs)) + margin) - x), h: Math.max(1, Math.min(height, Math.ceil(Math.max(...ys)) + margin) - y) };
}

const moved = <T extends HandPoint>(p: T, dx: number, dy: number): T => ({ ...p, x: p.x + dx, y: p.y + dy });

/** The same plan for a picture that begins `dx`, `dy` further left and up. */
function shifted(plan: HandPlan, dx: number, dy: number): HandPlan {
  return { ...plan, strokes: plan.strokes.map((s) => ({ ...s, path: s.path.map((p) => moved(p, dx, dy)), like: s.like.map((p) => moved(p, dx, dy)), from: s.from && moved(s.from, dx, dy) })) };
}

export function openHandCanvas(port: HandCanvasPort, copy: HandCanvasCopy, ports: HandPorts, onLost: () => void) {
  const initial = useEditorStore.getState(), { document, resourceBridge: bridge, history } = initial;
  if (!document || !bridge?.installLayerPixelsChecked) return null;
  const ownerToken = createId('hand');
  let lease: string | null = null, staged: Shown | null = null, displayed = false, plan: HandPlan | null = null, works: readonly HandWork[] = [], strengths: number[] = [];

  const current = () => {
    const live = useEditorStore.getState();
    return live.document === document && live.history === history && live.resourceBridge === bridge && !live.quickMaskActive
      && !live.automationDocumentIsolationActive && !live.automationIsolationQuarantine && !live.studioPublicationTransitionQuarantine
      && isCompositeChannelView(live.channelView) && !port.renderer.isContextLost();
  };
  const read = (rect: HandRect): HandPhoto | null => {
    try {
      const data = port.renderer.readCompositeRegionPixelsSrgb(document, rect)?.data;
      return data ? { width: rect.w, height: rect.h, data } : null;
    } catch { return null; }
  };

  /** The photo with one layer for each stroke that is not switched off. */
  function prepare(): Shown | null {
    const group = createGroupLayer({ name: copy.name, width: document!.width, height: document!.height, collapsed: true });
    const entries = works.flatMap(({ patch }, i) => (patch && strengths[i]! > 0 ? [{
      patch, layer: { ...createRasterLayer({ name: copy.strokeName(plan!.strokes[i]!, i), width: patch.rect.w, height: patch.rect.h, offset: { x: patch.rect.x, y: patch.rect.y }, parentId: group.id }), opacity: strengths[i]! },
    }] : []));
    if (!entries.length) return null;
    const after = { ...replaceLayers(document!, [...document!.layers, group, ...entries.map((entry) => entry.layer)], document!.activeLayerId), revision: document!.revision };
    const dispose = (): void => { for (const { layer } of entries) useEditorStore.getState().resourceBridge?.disposeLayer(layer.id); };
    const install = (): void => {
      const target = useEditorStore.getState().resourceBridge, done: string[] = [];
      try {
        for (const { layer, patch } of entries) {
          if (!target?.installLayerPixelsChecked?.(layer, patch.rect.w, patch.rect.h, new Uint8Array(patch.data.buffer))) throw new Error('hand-layer-refused');
          done.push(layer.id);
        }
      } catch (error) { for (const id of done) target?.disposeLayer(id); throw error; }
    };
    return { after, install, dispose, bytes: entries.reduce((sum, { patch }) => sum + patch.data.byteLength, 0) };
  }

  const clear = (): void => {
    const before = lease;
    lease = null; staged = null; displayed = false;
    if (before) port.preview({ kind: 'clear', ownerToken, leaseToken: before });
  };

  async function show(): Promise<boolean> {
    clear();
    const next = current() ? prepare() : null;
    if (!next || !admitPredictedDocumentByteGrowth({
      beforeDocument: document!, predictedAfterRetainedBytes: estimateDocumentRetainedBytes(next.after), historyBytes: history.estimatedMemoryBytes, additionalCommandHistoryBytes: next.bytes,
    }).admitted) return false;
    try { next.install(); } catch { return false; }
    const shown = port.preview({
      kind: 'show', ownerToken, sourceDocument: document!, previewDocument: next.after, affectedEffectNodeIds: [], presentation: copy.presentation,
      onCleared: () => { next.dispose(); if (staged === next) { lease = null; staged = null; displayed = false; onLost(); } },
    });
    if (shown.code !== 'shown') { next.dispose(); return false; }
    staged = next; lease = shown.leaseToken;
    const seen = await port.awaitDisplayed(ownerToken, shown.leaseToken);
    if (staged !== next) return false;
    if (!seen || !current()) { clear(); return false; }
    displayed = true;
    return true;
  }

  return {
    /** A close-up of the photo, without the draft. */
    look(box?: HandRect): HandLook | null {
      const whole = { x: 0, y: 0, w: document.width, h: document.height }, x = Math.round(Math.min(whole.w - 1, Math.max(0, box?.x ?? 0))), y = Math.round(Math.min(whole.h - 1, Math.max(0, box?.y ?? 0)));
      const rect = box ? { x, y, w: Math.max(1, Math.round(Math.min(whole.w - x, box.w))), h: Math.max(1, Math.round(Math.min(whole.h - y, box.h))) } : whole, photo = current() ? read(rect) : null;
      if (!photo) return null;
      const { seen, pixels } = lookAt(photo);
      return { seen: { ...seen, box: [rect.x, rect.y, rect.w, rect.h] }, pixels };
    },
    /** Plays a plan and shows it as a draft in place of the one before. */
    async play(input: unknown, signal?: AbortSignal): Promise<HandAnswerOnCanvas> {
      const asked = readHandPlan(input, document);
      if ('wrong' in asked) return asked;
      const place = placeOf(asked.plan, document), photo = current() ? read(place) : null;
      if (!photo) return { wrong: 'The photo changed or cannot be read now. Look at it again.' };
      const done = await playHand(photo, shifted(asked.plan, -place.x, -place.y), ports, { signal });
      if (signal?.aborted || !current()) return { wrong: 'The photo changed meanwhile. Look at it again.' };
      const back = (patch: HandPatch): HandPatch => ({ ...patch, rect: { ...patch.rect, x: patch.rect.x + place.x, y: patch.rect.y + place.y } });
      plan = asked.plan;
      works = done.works.map(({ patch, report }) => ({ patch: patch && back(patch), report: { ...report, path: report.path.map((p) => moved(p, place.x, place.y)) } }));
      strengths = works.map(() => 1);
      return { reports: works.map((work) => work.report), shown: await show() };
    },
    /** 0 leaves a stroke out, 1 shows it in full. */
    async strength(index: number, share: number): Promise<boolean> {
      if (!(index in strengths)) return false;
      strengths[index] = Math.min(1, Math.max(0, share));
      return show();
    },
    /** Writes what is shown as one step in History. */
    keep() {
      if (!staged || !displayed || !current()) return null;
      const step = staged;
      clear();
      try {
        step.install();
        const witness = current() ? useEditorStore.getState().commitCompletedDocumentResourceCommand(copy.name, document, step.after, step.install, step.dispose, undefined, step.bytes) : null;
        const command = witness && commandPublishedForWitness(witness);
        if (command) return command;
      } catch { /* What History holds now decides below. */ }
      if (useEditorStore.getState().document === document) step.dispose();
      return null;
    },
    release(): void { clear(); works = []; },
  };
}
