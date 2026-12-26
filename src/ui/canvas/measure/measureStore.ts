import { create } from 'zustand';

import {
  loadSizeLineStyle,
  onSizeLineStyleSaved,
  saveSizeLineStyle,
  type SizeLineStyle,
} from '@/model/sizeLineIdentity';

import type { LengthUnit } from './measureUnits';

export type { SizeLineStyle };

/** How many real units one pixel of one photo is, from "this edge is 60 cm". */
export interface PhotoScale {
  readonly documentId: string;
  readonly unitsPerPixel: number;
  readonly unit: LengthUnit;
}

export interface MeasurePoint {
  readonly x: number;
  readonly y: number;
}

export interface ActiveMeasuredLine {
  readonly documentId: string;
  readonly start: MeasurePoint;
  readonly end: MeasurePoint;
  /** Signed perpendicular standoff override, when the person slid the preview line by hand. */
  readonly standoff?: number;
  /** True when the drag followed a visible edge in the photo (e.g. a box edge in perspective). */
  readonly edgeGuided?: boolean;
}

interface MeasureState {
  /** The line being measured, in the photo's pixels; it stays after the drag so its ends can be moved. */
  readonly line: ActiveMeasuredLine | null;
  readonly scales: Readonly<Record<string, PhotoScale>>;
  readonly style: SizeLineStyle;
  readonly unit: LengthUnit;
  readonly refusal: string | null;
  /** Document that produced `refusal`, so switching tabs never shows one photo's refusal on another. */
  readonly refusalDocumentId: string | null;
  setLine: (line: ActiveMeasuredLine | null) => void;
  setScale: (scale: PhotoScale) => void;
  setStyle: (style: Partial<SizeLineStyle>) => SizeLineStyle;
  setRefusal: (refusal: string | null, documentId?: string | null) => void;
}

/** The Measure tool's state. Nothing here is part of the document: a measurement changes no pixel and no History. */
export const useMeasureStore = create<MeasureState>((set, get) => ({
  line: null,
  scales: {},
  style: loadSizeLineStyle(),
  unit: 'cm',
  refusal: null,
  refusalDocumentId: null,
  setLine: (line) => set({ line }),
  setScale: (scale) => set({ scales: { ...get().scales, [scale.documentId]: scale }, unit: scale.unit }),
  setStyle: (partial) => {
    const style = { ...get().style, ...partial };
    saveSizeLineStyle(style);
    set({ style });
    return style;
  },
  setRefusal: (refusal, documentId = null) => set({ refusal, refusalDocumentId: refusal ? documentId : null }),
}));

// Keep the in-memory store synced when a recorded replay persists a size-line style.
onSizeLineStyleSaved((style) => {
  const current = useMeasureStore.getState().style;
  if (current.ends !== style.ends || current.ink !== style.ink) {
    useMeasureStore.setState({ style });
  }
});
