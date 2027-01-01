/**
 * One design in another format, laid out anew: the ground fills the canvas, what stood in a corner stands in that corner, and the product and
 * its words lie one above the other or side by side, whichever leaves both larger. Nothing is stretched, and nothing is cropped but photos in frames.
 */
import type { Doc, Layer } from './kit';
import { colorText, fill, resize, type Box, type Picture } from './pictures';
import { inLines } from './redraw';
import { holds, isBand, isGround, marginOf, meets, placedIn, type Placed } from './room';
import { shadowOfNew, shadowUnder } from './thingShadow';

const wide = ({ left, right }: Box): number => right - left, high = ({ bottom, top }: Box): number => bottom - top, area = (box: Box): number => wide(box) * high(box);
const union = (boxes: readonly Box[]): Box => ({ left: Math.min(...boxes.map(({ left }) => left)), top: Math.min(...boxes.map(({ top }) => top)), right: Math.max(...boxes.map(({ right }) => right)), bottom: Math.max(...boxes.map(({ bottom }) => bottom)) });
/** Layers that go together: a button and its words. */
interface Unit { readonly layers: readonly Placed[]; readonly box: Box }
const unitOf = (layers: readonly Placed[]): Unit => ({ layers, box: union(layers.map(({ box }) => box)) });
export interface Relay { isFrame(picture: Picture): boolean; filling(photo: Picture, width: number, height: number, isMiddle?: boolean): Picture; /** The file was made from nothing by a program here (madeHere.ts), so no person laid it out. */ readonly isOurs?: boolean; /** Height that a layer may need more, for a second line, by its path. */ readonly more: ReadonlyMap<string, number>; /** How wide the longest words of a layer are, by its path. */ readonly widest?: ReadonlyMap<string, Widest> }
/** In one line the longest of all; in three lines each of the longest. */
export interface Widest { readonly inOne: number; readonly inThree: readonly number[] }
/** `texts`: all that a layer is to say; `wide` sets one of them and says how wide it is. */
export function widestOf(texts: readonly string[], wide: (text: string) => number): Widest {
  const long = [...new Set(texts)].filter((text) => text && !text.includes('\n')).sort((a, b) => b.length - a.length).slice(0, 8);
  return { inOne: Math.max(0, ...long.map(wide)), inThree: long.map((text) => wide(inLines(text, 3) ?? inLines(text, 2) ?? text)) };
}

/** What lies on a plate belongs to it, and what lies on that, too. */
function unitsOf(placed: readonly Placed[], product: Placed | null): Unit[] {
  const rest = placed.filter((one) => one !== product), units: Placed[][] = [];
  for (const one of [...rest].sort((a, b) => area(b.box) - area(a.box))) {
    const home = units.find((unit) => unit[0]!.layer.kind !== 'text' && holds(unit[0]!.box, one.box, 3));
    if (home) home.push(one); else units.push([one]);
  }
  return units.map(unitOf);
}

function plainColor({ data }: Picture): string | null {
  const first = [data[0]!, data[1]!, data[2]!];
  for (let at = 0; at < data.length; at += 4) if (data[at + 3]! < 250 || first.some((value, channel) => Math.abs(value - data[at + channel]!) > 3)) return null;
  return colorText(first);
}

/** The shadow that lies under a thing. */
const casts = new WeakMap<Layer, Placed>();
/** From `from` to `to`, `by` times as large. */
function carry(doc: Doc, unit: Unit, by: number, left: number, top: number): void {
  for (const { box, layer } of unit.layers.flatMap((one) => [one, casts.get(one.layer) ?? []].flat())) {
    if (layer.hasMask) {
      doc.note(`“${layer.name}” is a plain picture with its mask in it now: a mask cannot take another size.`);
      const { mode, picture } = { mode: layer.blendMode, picture: layer.draw() };
      layer.setMask(null).setPicture(picture, { turnIntoPicture: true });
      layer.opacity = 1; layer.fillOpacity = 1; layer.blendMode = mode;
    }
    const width = Math.max(1, wide(box) * by);
    if (Math.abs(by - 1) > 0.002) {
      const { effects } = layer;
      layer.resize({ width });
      if (effects) layer.setEffects({ ...effects, scale: (effects.scale ?? 1) * by });
      if (by > 1.02) layer.sharpWords();
    }
    layer.move({ centerX: left + ((box.left + box.right) / 2 - unit.box.left) * by, centerY: top + ((box.top + box.bottom) / 2 - unit.box.top) * by });
  }
}

/** `around`: words stay above and below the product. */
interface Way { readonly around: boolean; readonly words: number; readonly product: number; readonly wordsAt: Box; readonly productAt: Box; readonly isBeside: boolean }

/** A product at one side with its words beside it, in a file that was laid out so here: in each variant both keep to the same height. Layers by their place in the file. */
export interface Beside { readonly product: number; readonly words: readonly number[]; readonly middle: number; /** Where the words may stand. */ readonly column: Box }
const besides = new WeakMap<Doc, Beside>();
export const besideIn = (doc: Doc): Beside | undefined => besides.get(doc);
/** From this shape on, width to height, the words of a file that was made here stand beside the product. */
const LANDSCAPE = 1.2;
/** Of the usual size, and of the height of the column beside the product. */
const MOST_WORDS = { usual: 1.35, high: 0.6 };
/** What does not fit at this share of the usual size, in three lines, is set smaller alone: one endless word makes no other smaller. */
const LEAST_WORDS = 1;
/** A price beside a product: so large against the largest words, and never smaller than this share of the shorter side. Its figures are 0.7 of that. */
const PRICE = { ofName: 0.92, least: 0.052 };
const isPrice = ({ layer }: Placed): boolean => layer.kind === 'text' && /^\D{0,4}\d[\d.,'’\s]*\D{0,4}$/u.test((layer.text ?? '').trim());

const isPicture = ({ layer }: Placed): boolean => layer.kind === 'picture' || layer.kind === 'smart object';
export function laidAnew(doc: Doc, width: number, height: number, { filling, isFrame, isOurs, more, widest }: Relay): Doc {
  const from = { width: doc.width, height: doc.height }, every = placedIn(doc.all()), shadows = new Map(every.filter((one) => !isGround(one, from.width, from.height)).flatMap(({ layer }) => { const own = shadowUnder(layer); return own ? [[layer, own] as const] : []; })), /** Without shadows: each goes with its thing. */ placed = every.filter(({ layer }) => ![...shadows.values()].some((own) => own.layer.record === layer.record)), grounds = placed.filter((one) => isGround(one, from.width, from.height) || isBand(one, from.width, from.height)), front = placed.filter((one) => !grounds.includes(one));
  const margin = marginOf(placed, from.width, from.height) / Math.min(from.width, from.height) * Math.min(width, height), usual = Math.sqrt(width * height / (from.width * from.height)), tight = Math.min(width / from.width, height / from.height);
  for (const [layer, own] of shadows) casts.set(layer, every.find((one) => one.layer.record === own.layer.record)!);
  doc.crop({ left: 0, top: 0, right: width, bottom: height });
  for (const { box, layer } of grounds) {
    const isWhole = high(box) >= from.height * 0.95, picture = layer.picture();
    if (!picture.data.length) continue;
    const tall = isWhole ? height : Math.round(high(box) * height / from.height), color = plainColor(picture), top = isWhole ? 0 : from.height - box.bottom < box.top ? height - tall : 0;
    // A fade has no shape that could be spoiled; a photo fills the canvas in its own.
    const made = color ? fill(width, tall, color) : isWhole && layer.kind !== 'fill' && !isFade(picture) ? filling(picture, width, tall) : resize(picture, { width, height: tall, fit: 'stretch' });
    if (layer.kind !== 'picture') doc.note(`“${layer.name}” is a plain picture in the other sizes.`);
    layer.setPicture({ ...made, left: 0, top }, { turnIntoPicture: true });
  }
  const pictures = front.filter((one) => isPicture(one) && area(one.box) > from.width * from.height * 0.08).sort((a, b) => area(b.box) - area(a.box)), product = pictures[0] ?? null;
  // One product and its words can stand in another way; a row of dishes, each with its own name and price, would come apart.
  const alike = product ? front.filter((one) => one !== product && isPicture(one) && area(one.box) > area(product.box) * 0.4 && !meets(one.box, product.box)) : [];
  if (alike.length) throw new Error(`it shows several pictures side by side (${[product!, ...alike].slice(0, 4).map(({ layer }) => `“${layer.path}”`).join(', ')}), and only a design with one can be laid out anew here`);
  const units = unitsOf(front, product), ridesOn = product ? units.filter(({ box }) => holds(product.box, box, 4)) : [], loose = units.filter((unit) => !ridesOn.includes(unit));
  const edgeX = from.width * 0.1, edgeY = from.height * 0.1;
  const isAlone = (unit: Unit): boolean => loose.every((other) => { if (other === unit) return true; const x = Math.max(other.box.left - unit.box.right, unit.box.left - other.box.right), y = Math.max(other.box.top - unit.box.bottom, unit.box.top - other.box.bottom); return Math.max(x, y) > Math.max(high(unit.box) * (unit.layers.some(({ layer }) => layer.kind === 'text') ? 1.2 : 0.4), from.height * 0.04); });
  const standsBeside = isOurs === true && width / height >= LANDSCAPE && product !== null, isText = ({ layers }: Unit): boolean => layers.every(({ layer }) => layer.kind === 'text');
  /** In one column with other words, both over the product or both under it: a price below its title is no ornament of a corner. */
  const isInColumn = (unit: Unit): boolean => isText(unit) && loose.some((other) => other !== unit && isText(other) && (Math.abs(other.box.left - unit.box.left) < from.width * 0.03 || Math.abs(other.box.left + other.box.right - unit.box.left - unit.box.right) < from.width * 0.06) && (other.box.top >= product!.box.bottom - 4) === (unit.box.top >= product!.box.bottom - 4));
  const corners = loose.filter((unit) => { const { box } = unit; return !(standsBeside && isInColumn(unit)) && area(box) < from.width * from.height * 0.08 && Math.min(box.left, from.width - box.right) < edgeX && Math.min(box.top, from.height - box.bottom) < edgeY * 1.2 && isAlone(unit) && loose.length > 1; }), words = loose.filter((unit) => !corners.includes(unit));
  // Between how large the canvas is and what its narrow side allows: a logo on a banner is neither tiny nor half as tall as it.
  const small = Math.min(usual * 1.1, Math.sqrt(usual * tight)), bands: Box[] = [];
  for (const unit of corners) {
    const { box } = unit, w = wide(box) * small, h = high(box) * small, isRight = from.width - box.right < box.left, isLow = from.height - box.bottom < box.top, x = isRight ? width - margin - w : margin, y = isLow ? height - margin - h : margin;
    carry(doc, unit, small, x, y);
    bands.push({ left: x, top: y, right: x + w, bottom: y + h });
  }
  const isMiddle = ({ left, right }: Box): boolean => Math.abs((left + right) / 2 - from.width / 2) < from.width * 0.04, gap = margin * 0.7, air = margin * 1.15, room: Box = { left: margin, top: margin, right: width - margin, bottom: height - margin };
  /** Without the height that corners take in these columns. */
  const free = ({ bottom, left, right, top }: Box): Box => bands.filter((band) => band.left < right && band.right > left).reduce((now, band) => (band.top < height / 2 ? { ...now, top: Math.max(now.top, band.bottom + air) } : { ...now, bottom: Math.min(now.bottom, band.top - air) }), { left, top, right, bottom });
  const lines = words.length ? unitOf(words.flatMap(({ layers }) => layers)) : null;
  // Room for a second line, below: where no variant needs it, there is none.
  const deeper = ({ box, layers }: Unit): Unit => ({ layers, box: { ...box, bottom: box.bottom + Math.max(0, ...layers.map(({ layer }) => more.get(layer.path) ?? 0)) } }), most = usual * 1.3;
  // A title above the product and a price below it stay on both sides of it, or stand together beside it, without the hole where it was.
  const [over, under] = [words.filter(({ box }) => product && box.bottom <= product.box.top + 4), words.filter(({ box }) => product && box.top >= product.box.bottom - 4)].map((units) => units.flatMap(({ layers }) => layers)) as [Placed[], Placed[]];
  const parted = over.length && under.length && over.length + under.length === lines!.layers.length ? { over: deeper(unitOf(over)), under: deeper(unitOf(under)) } : null, up = parted ? Math.max(0, parted.under.box.top - parted.over.box.bottom - marginOf(placed, from.width, from.height) * 0.7) : 0;
  const block = parted ? { layers: [...over, ...under.map(({ box, layer }) => ({ layer, box: { ...box, top: box.top - up, bottom: box.bottom - up } }))], box: { ...lines!.box, bottom: parted.under.box.bottom - up } } : lines && deeper(lines);
  if (!product) { spread(doc, words, from, { width, height }, margin, small, free(room)); return doc; }
  // A photo with round corners keeps them, so it is made larger as a thing is, and not filled anew.
  const picture = product.layer.picture(), frame = isFrame(picture) && !picture.data.some((value, n) => n % 4 === 3 && value < 250), bleeds = frame && (product.box.left <= 1 || product.box.top <= 1), whole = { layers: [product, ...ridesOn.flatMap(({ layers }) => layers)], box: product.box };
  if (!block) { const at = bleeds ? { left: 0, top: 0, right: width, bottom: height } : free(room); setProduct(at, Math.min(wide(at) / wide(product.box), high(at) / high(product.box))); return doc; }
  const sizeIn = (box: Box): number => (frame ? Math.sqrt(area(box) / area(product.box)) : Math.min(wide(box) / wide(product.box), high(box) / high(product.box))), isAbove = product.box.top + product.box.bottom < block.box.top + block.box.bottom, isLeft = product.box.left + product.box.right < block.box.left + block.box.right - from.width * 0.1;
  const ways: Way[] = [];
  if (parted) for (const share of [0.2, 0.26, 0.32, 0.4, 0.48]) {
    const all = free(room), heights = high(parted.over.box) + high(parted.under.box), by = Math.min(most, wide(all) / wide(block.box), high(all) * share / heights), productAt = { left: bleeds ? 0 : all.left, right: bleeds ? width : all.right, top: all.top + high(parted.over.box) * by + gap, bottom: all.bottom - high(parted.under.box) * by - gap };
    if (high(productAt) > 0) ways.push({ around: true, words: by, product: sizeIn(productAt), wordsAt: all, productAt, isBeside: false });
  }
  else for (const share of [0.3, 0.36, 0.42, 0.48, 0.54]) {
    const all = free(room), by = Math.min(most, wide(all) / wide(block.box), high(all) * share / high(block.box)), tall = high(block.box) * by, wordsAt = isAbove ? { ...all, top: all.bottom - tall } : { ...all, bottom: all.top + tall };
    const at = isAbove ? { ...all, bottom: wordsAt.top - gap } : { ...all, top: wordsAt.bottom + gap }, productAt = bleeds ? { left: 0, right: width, top: isAbove ? 0 : at.top, bottom: isAbove ? at.bottom : height } : at;
    if (high(productAt) > 0) ways.push({ around: false, words: by, product: sizeIn(productAt), wordsAt, productAt, isBeside: false });
  }
  const isBeside = Math.min(product.box.bottom, block.box.bottom) - Math.max(product.box.top, block.box.top) > high(block.box) * 0.4;
  for (const share of [0.4, 0.46, 0.52, 0.58]) {
    const column = (wide(room) - gap * 2) * share, side = (isOnLeft: boolean, size: number): Box => (isOnLeft ? { ...room, right: room.left + size } : { ...room, left: room.right - size }), wordsAt = free(side(!isLeft || !isBeside, column)), edge = side(isLeft && isBeside, wide(room) - gap * 2 - column), productAt = bleeds ? { left: edge.left <= margin ? 0 : edge.left, right: edge.right >= width - margin ? width : edge.right, top: 0, bottom: height } : free(edge);
    ways.push({ around: false, words: Math.min(most, wide(wordsAt) / wide(block.box), high(wordsAt) / high(block.box)), product: sizeIn(productAt), wordsAt, productAt, isBeside: true });
  }
  // Both count, the smaller one more; a third above their usual size is enough. The way it was wins a tie.
  const value = ({ isBeside: beside, product: one, words: two }: Way): number => { const a = Math.log(Math.min(1.3, one / usual)), b = Math.log(Math.min(1.3, two / usual)); return a + b + Math.min(a, b) + (beside === isBeside ? 0.12 : 0); };
  const best = ways.reduce((one, other) => (value(other) > value(one) ? other : one));
  if (standsBeside) return standBeside(block);
  setProduct(best.productAt, best.product);
  const isCentered = isMiddle(block.box), w = wide(block.box) * best.words, h = high(block.box) * best.words, { bottom, left, right, top } = best.wordsAt;
  if (best.around && parted) {
    const x = isCentered ? left + (right - left - w) / 2 : Math.min(right - w, Math.max(left, left + (block.box.left / from.width) * (right - left) - margin));
    for (const unit of [parted.over, parted.under]) carry(doc, unit, best.words, x + (unit.box.left - block.box.left) * best.words, unit === parted.over ? top : bottom - high(unit.box) * best.words);
    return doc;
  }
  carry(doc, block, best.words, isCentered || best.isBeside && isLeft ? left + (right - left - w) / 2 : left, best.isBeside ? top + (bottom - top - h) / 2 : isAbove ? bottom - h : top);
  return doc;

  /** The product over the whole height at one side, its words in the middle of the column beside it. */
  function standBeside(all: Unit): Doc {
    const isRight = product!.box.left >= all.box.right - 4 && Math.min(product!.box.bottom, all.box.bottom) - Math.max(product!.box.top, all.box.top) > high(all.box) * 0.4, /** Whose words stood beside its product already keeps that as large as it would be without this way. */ side = Math.round(Math.min(height, width * (isBeside && best.isBeside ? Math.min(0.54, Math.max(0.48, wide(best.productAt) / width)) : 0.48))), wider = Math.round(Math.min(width, height) * 0.07);
    const edge: Box = isRight ? { left: width - side, top: 0, right: width, bottom: height } : { left: 0, top: 0, right: side, bottom: height }, isFree = !bands.some((band) => meets(band, edge)), air2 = Math.round(height * 0.12), below = free(edge), /** Corners take height alone: the ground of a photo is that of the card. */ at = frame ? isFree ? edge : { ...below, top: below.top > 0 ? below.top - Math.round(air / 2) : 0, bottom: below.bottom < height ? below.bottom + Math.round(air / 2) : height } : free({ left: edge.left + air2, top: air2, right: edge.right - air2, bottom: height - air2 });
    const column = free(isRight ? { left: wider, top: wider, right: edge.left - 2, bottom: height - wider } : { left: edge.right + 2, top: wider, right: width - wider, bottom: height - wider }), middle = (at.top + at.bottom) / 2, biggest = Math.max(1, ...all.layers.map(({ layer }) => layer.fontSize ?? 0));
    /** Alone in its row: beside other words a larger price would run into them. */
    const grows = new Map(all.layers.filter((one) => isPrice(one) && !all.layers.some((other) => other !== one && other.box.top < one.box.bottom && other.box.bottom > one.box.top)).map((one) => [one, Math.max(1, biggest * PRICE.ofName / one.layer.fontSize!)]));
    const room = wide(column) * 0.98, names = all.layers.filter((one) => !grows.has(one)), fits = names.flatMap((one) => { const known = widest?.get(one.layer.path)?.inThree ?? []; return (known.length ? known : [wide(one.box)]).map((own) => room / own); }).filter((by) => by >= usual * LEAST_WORDS);
    const by = Math.min(usual * MOST_WORDS.usual, /** The words of the file itself stay in one line. */ ...names.map((one) => room / wide(one.box)), ...(fits.length ? fits : [usual * LEAST_WORDS]), high(column) * MOST_WORDS.high / high(all.box)), isCentered = isMiddle(all.box);
    setProduct(at, Math.min(wide(at) / wide(product!.box), high(at) / high(product!.box)), true);
    let down = 0;
    const placedAt: Box[] = [], left = isCentered ? (column.left + column.right - wide(all.box) * by) / 2 : column.left;
    for (const one of [...all.layers].sort((a, b) => a.box.top - b.box.top)) {
      const own = grows.has(one) ? Math.min(room / Math.max(wide(one.box), widest?.get(one.layer.path)?.inOne ?? 0), Math.max(by * grows.get(one)!, PRICE.least * Math.min(width, height) / one.layer.fontSize!)) : by, x = left + (isCentered ? (one.box.left + one.box.right) / 2 - all.box.left : one.box.left - all.box.left) * by - (isCentered ? wide(one.box) * own / 2 : 0), y = (one.box.top - all.box.top) * by + down;
      carry(doc, unitOf([one]), own, x, y);
      placedAt.push({ left: x, top: y, right: x + wide(one.box) * own, bottom: y + high(one.box) * own });
      down += high(one.box) * (own - by);
    }
    const now = union(placedAt), lift = middle - (now.top + now.bottom) / 2;
    for (const { layer } of all.layers.flatMap((one) => [one, casts.get(one.layer) ?? []].flat())) layer.move({ byY: lift });
    const order = doc.all(), placeOf = (layer: Layer): number => order.findIndex(({ record }) => record === layer.record);
    besides.set(doc, { product: placeOf(product!.layer), words: all.layers.map(({ layer }) => placeOf(layer)), middle, column });
    return doc;
  }
  function setProduct(at: Box, by: number, isInMiddle = false): void {
    const { layer } = product!;
    if (!frame) { const one = Math.min(by, most * 1.15); carry(doc, whole, one, at.left + (wide(at) - wide(product!.box) * one) / 2, at.top + (high(at) - high(product!.box) * one) / 2); return; }
    const w = Math.round(wide(at)), h = Math.round(high(at)), left = Math.round(at.left), top = Math.round(at.top);
    layer.setPicture({ ...filling(picture, w, h, isInMiddle), left, top }, { turnIntoPicture: true });
    const own = shadows.get(layer);
    if (own) own.layer.setPicture(shadowOfNew(layer.picture(), own.way));
    // What lay in a corner of the photo lies in that corner of the new one.
    for (const unit of ridesOn) {
      const { box } = unit, w2 = wide(box) * small, h2 = high(box) * small, right = product!.box.right - box.right, bottom = product!.box.bottom - box.bottom, fromLeft = box.left - product!.box.left, fromTop = box.top - product!.box.top;
      carry(doc, unit, small, right < fromLeft ? left + w - right * small - w2 : left + fromLeft * small, bottom < fromTop ? top + h - bottom * small - h2 : top + fromTop * small);
    }
  }
}

/** Light that only grows or falls from one side to the other. */
function isFade({ data, height, width }: Picture): boolean {
  let differ = 0;
  for (let y = 0; y < height; y += 7) for (let x = 7; x < width; x += 7) for (let channel = 0; channel < 4; channel += 1) differ += Math.abs(data[(y * width + x) * 4 + channel]! - data[(y * width + x - 7) * 4 + channel]!);
  return differ < width * height / 49 * 1.2;
}

/** From this many groups on they are a table, a menu, a list of hours: their rows and columns mean something and stay together. */
const A_TABLE = 7;
/** Words on a photo that fills the canvas: each group stays at its side, as large as all of them can be without meeting. */
function spread(doc: Doc, units: readonly Unit[], from: { width: number; height: number }, to: { width: number; height: number }, margin: number, small: number, room: Box): void {
  const placeOf = ({ box }: Unit, by: number): Box => {
    const w = wide(box) * by, h = high(box) * by, middleX = (box.left + box.right) / 2 / from.width, middleY = (box.top + box.bottom) / 2 / from.height;
    const left = Math.abs(middleX - 0.5) < 0.04 ? (to.width - w) / 2 : middleX < 0.5 ? Math.max(room.left, box.left / from.width * to.width * 0.5 + margin * 0.5) : Math.min(room.right, to.width - (from.width - box.right) / from.width * to.width * 0.5 - margin * 0.5) - w;
    const top = Math.abs(middleY - 0.5) < 0.08 ? (to.height - h) / 2 : middleY < 0.5 ? Math.max(room.top, box.top * by) : Math.min(room.bottom, to.height - (from.height - box.bottom) * by) - h;
    return { left, top, right: left + w, bottom: top + h };
  };
  let by = small * 1.25, isFound = false;
  for (; units.length < A_TABLE && by > small * 0.4; by *= 0.96) {
    const all = units.map((unit) => placeOf(unit, by));
    if (all.every((box) => box.right <= room.right + 1 && box.left >= room.left - 1 && box.bottom <= room.bottom + 1 && box.top >= room.top - 1) && all.every((box, n) => all.every((other, m) => n === m || !meets({ left: box.left - margin / 3, top: box.top - margin / 3, right: box.right + margin / 3, bottom: box.bottom + margin / 3 }, other)))) { isFound = true; break; }
  }
  if (!isFound && units.length) {
    const block = unitOf(units.flatMap(({ layers }) => layers)), own = Math.min(small * 1.5, wide(room) / wide(block.box), high(room) / high(block.box)), middle = (block.box.left + block.box.right) / 2 / from.width;
    carry(doc, block, own, Math.abs(middle - 0.5) < 0.1 ? (to.width - wide(block.box) * own) / 2 : middle < 0.5 ? room.left : room.right - wide(block.box) * own, room.top + (high(room) - high(block.box) * own) / 2);
    return;
  }
  for (const unit of units) { const { left, top } = placeOf(unit, by); carry(doc, unit, by, left, top); }
}
