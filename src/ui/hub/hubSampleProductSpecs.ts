/** The sample set's names, looks and shapes. Start shows them without the drawing code, which loads when the set is made. */
export const SAMPLE_PRODUCT_FOLDER_NAME = 'Sample products';

export type SampleProductKind = 'mug' | 'bottle' | 'box' | 'jar' | 'tube' | 'can';

export interface SampleProductSpec {
  readonly file: string;
  readonly kind: SampleProductKind;
  /** Product body colour. */
  readonly color: string;
  /** Label or lid colour. */
  readonly accent: string;
  readonly background: string;
  /** 1 is neutral; below darkens, above brightens the whole frame. */
  readonly exposure: number;
  /** Colour cast laid over the frame, or null. */
  readonly cast: string | null;
  /** Product centre as a fraction of the frame. */
  readonly x: number;
  readonly y: number;
  /** Product height as a fraction of the frame. */
  readonly scale: number;
}

export const SAMPLE_PRODUCT_SPECS: readonly SampleProductSpec[] = Object.freeze([
  { file: 'Ceramic mug.jpg', kind: 'mug', color: '#3f6f8f', accent: '#e9e4da', background: '#d9d4cb', exposure: 0.82, cast: 'rgba(255,170,90,0.16)', x: 0.42, y: 0.56, scale: 0.42 },
  { file: 'Water bottle.jpg', kind: 'bottle', color: '#2f8f6a', accent: '#1f2a2e', background: '#f3f4f6', exposure: 1.12, cast: null, x: 0.5, y: 0.5, scale: 0.7 },
  { file: 'Gift box.jpg', kind: 'box', color: '#c2453c', accent: '#f1c75b', background: '#c9d3dc', exposure: 0.95, cast: 'rgba(90,140,255,0.14)', x: 0.58, y: 0.6, scale: 0.4 },
  { file: 'Honey jar.jpg', kind: 'jar', color: '#d99a2b', accent: '#5b3a1e', background: '#ece3d3', exposure: 1.04, cast: 'rgba(255,200,120,0.1)', x: 0.47, y: 0.48, scale: 0.5 },
  { file: 'Hand cream.jpg', kind: 'tube', color: '#e8dfe8', accent: '#7b4f8f', background: '#b8b2a8', exposure: 0.74, cast: null, x: 0.55, y: 0.52, scale: 0.62 },
  { file: 'Sparkling can.jpg', kind: 'can', color: '#e2e5e8', accent: '#1f7fbf', background: '#fbfaf7', exposure: 1.18, cast: 'rgba(120,255,170,0.08)', x: 0.38, y: 0.5, scale: 0.5 },
]);

/** Product width over its height, shared by the drawn photo and Start's small picture of it. */
export function sampleProductAspect(kind: SampleProductKind): number {
  return kind === 'bottle' || kind === 'tube' ? 0.34 : kind === 'box' ? 1.25 : kind === 'can' ? 0.52 : 0.78;
}
