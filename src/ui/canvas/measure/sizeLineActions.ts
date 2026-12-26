import { create } from 'zustand';
import type { ShapeLayerGrowth } from '@/lib/vector/shapeSourcePlan';
import type { Document } from '@/model/Document';
import type { Layer } from '@/model/Layer';
import type { SizeLineStyle } from '@/model/sizeLineIdentity';
import { useEditorStore } from '@/state/editorStore';
import { horizonAngle } from '@/tools/cropGeometry';
import { useCropSession } from '@/tools/cropSession';
import { straightenTenths } from '@/tools/sureStraighten';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { recolorTogether } from '@/ui/panels/color/recolorTogether';
import { findSizeLines, isSizeLineLocked, makeSizeLine, rebuildSizeLine, type Point } from './makeSizeLine';
import { loadSizeLineStyle, saveSizeLineStyle } from './sizeLineStyle';
import { formatPixelLength, formatRealLength, isPixelLengthLabel, lineLengthAndAngle, parseRealLength, type LengthUnit } from './measureUnits';

export type { SizeLineStyle };
export interface PhotoScale { readonly documentId: string; readonly unitsPerPixel: number; readonly unit: LengthUnit }
export interface ActiveMeasuredLine { readonly documentId: string; readonly start: Point; readonly end: Point; readonly edgeGuided?: boolean }

interface MeasureState {
  readonly line: ActiveMeasuredLine | null; readonly scales: Readonly<Record<string, PhotoScale>>; readonly style: SizeLineStyle;
  readonly unit: LengthUnit; readonly refusal: string | null; readonly refusalDocumentId: string | null;
  setLine: (line: ActiveMeasuredLine | null) => void; setScale: (scale: PhotoScale) => void;
  setStyle: (style: Partial<SizeLineStyle>) => SizeLineStyle; setRefusal: (refusal: string | null, documentId?: string | null) => void;
}

export const useMeasureStore = create<MeasureState>((set, get) => ({
  line: null, scales: {}, style: loadSizeLineStyle(), unit: 'cm', refusal: null, refusalDocumentId: null,
  setLine: (line) => set({ line }),
  setScale: (scale) => set({ scales: { ...get().scales, [scale.documentId]: scale }, unit: scale.unit }),
  setStyle: (partial) => { const style = { ...get().style, ...partial }; saveSizeLineStyle(style); set({ style }); return style; },
  setRefusal: (refusal, documentId = null) => set({ refusal, refusalDocumentId: refusal ? documentId : null }),
}));

const ownLine = (doc: Document | null) => { const l = useMeasureStore.getState().line; return l && doc && l.documentId === doc.id ? l : null; };

export function changeSizeLineStyle(partial: Partial<SizeLineStyle>): boolean {
  const store = useMeasureStore.getState(), state = useEditorStore.getState(), doc = state.document, next: SizeLineStyle = { ...store.style, ...partial };
  let skippedLocked = 0;
  if (doc) {
    const maxTex = state.resourceBridge?.maxTextureSize ?? Infinity, updated = new Map<string, Layer>(), growths = new Map<string, ShapeLayerGrowth>();
    for (const live of findSizeLines(doc)) {
      if (live.style.ends === next.ends && live.style.ink === next.ink) continue;
      if (isSizeLineLocked(doc, live.pair)) { skippedLocked += 1; continue; }
      const rebuilt = rebuildSizeLine(doc, live, { style: next }, maxTex);
      if (!rebuilt) continue;
      updated.set(live.pair.shape.id, rebuilt.shape); updated.set(live.pair.text.id, rebuilt.text);
      if (rebuilt.growth) growths.set(live.pair.shape.id, rebuilt.growth);
    }
    if (updated.size > 0 && !recolorTogether('Change size line style', doc, updated, growths.size > 0 ? growths : null)) {
      store.setRefusal('Not enough memory to restyle size lines.', doc.id);
      return false;
    }
  }
  store.setStyle(next);
  store.setRefusal(skippedLocked > 0 ? 'Locked size lines were not changed.' : null, doc?.id ?? null);
  return true;
}

export function applyTypedRealLength(typed: string): boolean {
  const doc = useEditorStore.getState().document, ms = useMeasureStore.getState(), own = ownLine(doc);
  const pixels = own ? lineLengthAndAngle(own.start, own.end).pixels : 0;
  if (!doc || !own || pixels < 1) return false;
  const real = parseRealLength(typed, ms.unit);
  if (!real) { ms.setRefusal('Type a length, like 60 cm or 24 1/2 in.', doc.id); return false; }
  ms.setScale({ documentId: doc.id, unitsPerPixel: real.value / pixels, unit: real.unit }); ms.setRefusal(null);
  return true;
}

export function straightenByActiveLine(startCropPreview?: CanvasActions['startCropPreview']): boolean {
  const state = useEditorStore.getState(), doc = state.document, ms = useMeasureStore.getState(), own = ownLine(doc);
  if (!doc || !own) return false;
  const angle = (straightenTenths(horizonAngle(0, own.start, own.end)) * Math.PI) / 1800;
  if (angle === 0) { ms.setRefusal('This line is already straight.', doc.id); return false; }
  ms.setRefusal(null); useCropSession.setState({ custom: false, flipped: false, constrain: true, turnTo: angle });
  state.updateToolOptions({ cropAspectRatio: 'original' }); state.setActiveTool('crop');
  if (!startCropPreview?.('canvas', undefined, true, false)) { useCropSession.setState({ turnTo: null }); state.setActiveTool('measure'); return false; }
  ms.setLine(null);
  return true;
}

export function addActiveLineAsSize(locale?: string, pendingTyped?: string): boolean {
  if (pendingTyped?.trim() && !applyTypedRealLength(pendingTyped)) return false;
  const state = useEditorStore.getState(), doc = state.document, ms = useMeasureStore.getState(), own = ownLine(doc);
  if (!doc || !own) return false;
  const { pixels } = lineLengthAndAngle(own.start, own.end), scale = ms.scales[doc.id] ?? null;
  const label = scale ? formatRealLength({ value: pixels * scale.unitsPerPixel, unit: scale.unit }, locale) : formatPixelLength(pixels, locale);
  const made = makeSizeLine(doc, own.start, own.end, label, ms.style, state.resourceBridge?.maxTextureSize ?? Infinity);
  if (!made) { ms.setRefusal('This line is too short for a size.', doc.id); return false; }
  if (!state.addShapeWithWords(made, 'Add size', made.group.id)) return false;
  ms.setLine(null); ms.setRefusal(null);
  return true;
}

export function moveSizeLine(groupId: string, nextStart: Point, nextEnd: Point, nextStandoff: number, scale: PhotoScale | null, locale?: string, label = 'Move size line'): boolean {
  const state = useEditorStore.getState(), doc = state.document;
  const live = doc ? findSizeLines(doc).find((c) => c.pair.group.id === groupId) : null;
  const pixels = Math.hypot(nextEnd.x - nextStart.x, nextEnd.y - nextStart.y);
  if (!doc || !live || isSizeLineLocked(doc, live.pair) || pixels < 2) return false;
  const nextLabel = scale ? formatRealLength({ value: pixels * scale.unitsPerPixel, unit: scale.unit }, locale)
    : isPixelLengthLabel(live.label) ? formatPixelLength(pixels, locale) : live.label;
  const rebuilt = rebuildSizeLine(doc, live, { measureStart: nextStart, measureEnd: nextEnd, standoff: nextStandoff, label: nextLabel }, state.resourceBridge?.maxTextureSize ?? Infinity);
  return rebuilt ? recolorTogether(label, doc, new Map([[live.pair.shape.id, rebuilt.shape], [live.pair.text.id, rebuilt.text]]), rebuilt.growth) : false;
}
