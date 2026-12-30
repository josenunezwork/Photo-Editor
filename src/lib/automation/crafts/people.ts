/** Whether a photo shows a real person, from the raw scores of the bundled people model. A face printed on goods is none. */
import { grown } from '@/lib/automation/cutTool/grown';
import { labelComponents } from '@/lib/pixelOps/connectedComponents';

/** Where the photo lies in the model's square; `createAspectFitPreprocess` gives it. */
export interface Fit { readonly padLeft: number; readonly padTop: number; readonly resizedWidth: number; readonly resizedHeight: number }
/** What stands on a plain ground, 0 to 255 for each pixel. */
export interface Cutout { readonly width: number; readonly height: number; readonly data: Uint8Array }
/** `print`: there is a face, but it is on a product. */
export interface People { readonly shown: boolean; readonly why: 'body' | 'face' | 'print' | 'nobody' }

const EDGE = 256, CELLS = EDGE * EDGE, CLASSES = 6;
/** Bits of the model's classes: background, hair, body skin, face skin, clothes, other. */
const HAIR = 0b000010, FACE_SKIN = 0b001000, BODY = 0b010100, ANY_PERSON = 0b111110;
/** The model's own least confidence for a person. */
const PERSON = 0.55;
/** Parts of plain products count as a person, too: up to 0.245 of the photo for a backpack. */
const BODY_ALONE = 0.35;
/** A real face is covered by the person around it (1.00 measured, with and without a white border), a printed one hardly. */
const PRINT_COVERED = 0.1;
const ON_PRODUCT = 0.9, MOSTLY = 0.5;

function shareOf(scores: Float32Array, cell: number, classes: number): number {
  let most = -Infinity, all = 0, mine = 0;
  for (let c = 0; c < CLASSES; c += 1) most = Math.max(most, scores[cell * CLASSES + c]!);
  if (!Number.isFinite(most)) throw new Error('The people model gave no usable scores.');
  for (let c = 0; c < CLASSES; c += 1) { const much = Math.exp(scores[cell * CLASSES + c]! - most); all += much; if (classes & (1 << c)) mine += much; }
  return mine / all;
}

/** Two passes of a tent, along the rows and along the columns. */
function softened(from: Float32Array, by: number): Float32Array {
  let now = from;
  for (const step of [1, EDGE, 1, EDGE]) {
    const next = new Float32Array(CELLS);
    for (let p = 0; p < CELLS; p += 1) {
      const x = step === 1 ? p % EDGE : Math.floor(p / EDGE);
      let sum = 0;
      for (let d = -by; d <= by; d += 1) sum += now[p + (Math.min(EDGE - 1, Math.max(0, x + d)) - x) * step]! * (by + 1 - Math.abs(d));
      next[p] = sum / (by + 1) ** 2;
    }
    now = next;
  }
  return now;
}

interface Face { readonly cells: Uint8Array; /** Hair above it or a body below it. */ readonly isPortrait: boolean }
function faceIn(scores: Float32Array, face: Float32Array, person: Float32Array, { padLeft, padTop, resizedHeight, resizedWidth }: Fit): Face | null {
  const area = resizedWidth * resizedHeight, { components, labels } = labelComponents(Uint8Array.from(face, (much) => Number(much >= 0.42)), EDGE, EDGE, 4);
  const peaks = new Float64Array(components.length + 1), sums = new Float64Array(components.length + 1);
  labels.forEach((id, p) => { if (id) { peaks[id] = Math.max(peaks[id]!, face[p]!); sums[id]! += face[p]!; } });
  const kept = components.filter(({ id, pixels }) => pixels >= Math.max(8, Math.ceil(area * 0.0008)) && peaks[id]! >= 0.62), total = kept.reduce((sum, { pixels }) => sum + pixels, 0);
  if (!kept.length || total > area * 0.85) return null;

  // Warm food and packaging look like face skin: only hair above or a body below makes it a portrait.
  const isPortrait = kept.some(({ box: { height: h, width: w, x, y }, id, pixels }) => {
    if (pixels < area * 0.01 || sums[id]! / pixels < 0.75 || w / h < 0.4 || w / h > 1.8 || pixels / (w * h) < 0.35) return false;
    const beside = Math.ceil(w * 0.4);
    let around = 0;
    for (let v = Math.max(padTop, y - Math.ceil(h * 0.4)); v < Math.min(padTop + resizedHeight, y + h * 2); v += 1) {
      const classes = v < y + h * 0.4 ? HAIR : v >= y + h ? BODY : 0;
      if (classes) for (let u = Math.max(padLeft, x - beside); u < Math.min(padLeft + resizedWidth, x + w + beside); u += 1) if (shareOf(scores, v * EDGE + u, classes) >= 0.7) around += 1;
    }
    return around >= pixels * 0.25;
  });

  // Closed over glasses and brows, filled, and softened. PRINT_COVERED was measured on this wider shape: on the bare skin cells a print is covered far more.
  const ids = new Set(kept.map(({ id }) => id)), skin = Uint8Array.from(labels, (id) => Number(ids.has(id)));
  const wide = grown(skin, EDGE, EDGE, 1).map((is, p) => Number(is > 0 && person[p]! >= 0.5)), gaps = grown(wide.map((is) => 1 - is), EDGE, EDGE, 1);
  const closed = wide.map((is, p) => Number(is > 0 && (skin[p]! > 0 || !gaps[p]))), open = labelComponents(closed.map((is) => 1 - is), EDGE, EDGE, 4), outside = new Set(open.components.filter(({ touchesFrame }) => touchesFrame).map(({ id }) => id));
  const soft = softened(face.map((much, p) => {
    if (closed[p] || (!outside.has(open.labels[p]!) && person[p]! >= 0.45)) return skin[p] ? Math.max(0.85, much) : 1;
    return much > 0.15 ? Math.min(0.6, (much - 0.15) / 0.45) : 0;
  }), Math.max(2, Math.min(8, Math.round(Math.sqrt(total) * 0.18))));
  let peak = 0;
  for (let p = 0; p < CELLS; p += 1) if (skin[p]) peak = Math.max(peak, soft[p]!);
  return peak > 0.05 ? { cells: Uint8Array.from(soft, (much) => Number(much >= 0.5 * Math.min(1, peak * 0.96))), isPortrait } : null;
}

/** The face lies on a product, and the model takes most of that product, and of the face itself, for background. */
function isPrint(face: Uint8Array, person: Float32Array, { data, height, width }: Cutout, { padLeft, padTop, resizedHeight, resizedWidth }: Fit): boolean {
  if (data.length !== width * height) throw new Error('This cut-out does not have the size it says.');
  const product = new Uint8Array(CELLS);
  for (let y = 0; y < resizedHeight; y += 1) for (let x = 0; x < resizedWidth; x += 1) if (data[Math.floor((y + 0.5) * height / resizedHeight) * width + Math.floor((x + 0.5) * width / resizedWidth)]! >= 128) product[(y + padTop) * EDGE + x + padLeft] = 1;
  const { labels } = labelComponents(product, EDGE, EDGE, 4), under = new Set<number>();
  let all = 0, covered = 0, on = 0;
  face.forEach((is, p) => { if (!is) return; all += 1; if (person[p]! >= PERSON) covered += 1; if (product[p]) { on += 1; under.add(labels[p]!); } });
  if (!on || covered > all * PRINT_COVERED || on < all * ON_PRODUCT) return false;
  let whole = 0, living = 0;
  labels.forEach((id, p) => { if (under.has(id)) { whole += 1; if (person[p]! >= PERSON) living += 1; } });
  return living < whole * MOSTLY;
}

/** `scores`: six for each cell of the model's square, before any softmax. `product` is only asked for when a doubtful face was found; null when the ground is not plain, and then the face counts. */
export function peopleIn(scores: Float32Array, fit: Fit, product: () => Cutout | null): People {
  if (scores.length !== CELLS * CLASSES) throw new Error('The people model gave no usable scores.');
  const { padLeft, padTop, resizedHeight, resizedWidth } = fit, face = new Float32Array(CELLS), person = new Float32Array(CELLS);
  let covers = 0;
  for (let y = padTop; y < padTop + resizedHeight; y += 1) for (let x = padLeft; x < padLeft + resizedWidth; x += 1) {
    const p = y * EDGE + x;
    face[p] = shareOf(scores, p, FACE_SKIN); person[p] = shareOf(scores, p, ANY_PERSON);
    if (person[p]! >= PERSON) covers += 1;
  }
  if (covers >= resizedWidth * resizedHeight * BODY_ALONE) return { shown: true, why: 'body' };
  const found = faceIn(scores, face, person, fit);
  if (!found) return { shown: false, why: 'nobody' };
  const goods = found.isPortrait ? null : product();
  return goods && isPrint(found.cells, person, goods, fit) ? { shown: false, why: 'print' } : { shown: true, why: 'face' };
}
