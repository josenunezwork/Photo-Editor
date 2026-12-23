/**
 * A drawn photo with soft edges: a box to remove that touches a product on one side, covers all but a strip of it,
 * stands between two, or stands on top of it (`seed % 8` of 0, 2, 4 and 5). `kept` is the product in plain view.
 */
export function touchingBoxScene(seed: number) {
  let state = (seed * 31 + 11) >>> 0;
  const random = () => {
    state = (state + 0x6D2B79F5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  for (let i = 0; i < 5; i++) random();
  // Every draw below is taken in this order, so that a seed keeps its scene.
  const within = (low: number, high: number) => low + (high - low) * random(), colour = () => [within(20, 235), within(20, 235), within(20, 235)];
  const width = 480, height = 360, count = width * height, kind = seed % 8, between = kind === 4;
  const light = within(150, 245), floor = [light + within(-8, 8), light + within(-8, 8), light + within(-8, 8)];
  const slope = random() < 0.4 ? within(-0.12, 0.12) : 0, noise = random() < 0.3 ? 0 : within(0.3, 2.2);
  const product = colour();
  if (Math.max(...product.map((value, c) => Math.abs(value - floor[c]!))) < 45) for (let c = 0; c < 3; c++) product[c] = floor[c]! - within(60, 130);
  const relation = Math.floor(random() * 3), step = within(6, 22) * (random() < 0.5 ? -1 : 1);
  const box = relation === 0 ? product : relation === 1 ? product.map(value => value + step) : colour();
  const striped = random() < 0.35, shadow = random() < 0.5 ? within(0.1, 0.35) : 0, round = random() < 0.3;
  type Rect = readonly [x: number, y: number, width: number, height: number];
  const x0 = within(130, 200), y0 = within(80, 140), w = within(70, 130), h = within(70, 130), products: Rect[] = [[x0, y0, w, h]];
  const atop = () => {
    const left = x0 + w * within(0.1, 0.4);
    within(35, 60);
    const wide = w * within(0.4, 0.6), high = within(35, 60);
    return [left, y0 - high + 1, wide, high] as const;
  };
  const gone: Rect = kind === 5 ? atop() : kind === 2 ? [x0 + within(4, 26), y0 - within(-8, 8), w + within(0, 20), h + within(0, 12)]
    : between ? [x0 + w - 1, y0 + within(-10, 10), within(40, 70), within(50, 110)]
    : [x0 + w + within(-1, 1), y0 + within(-15, 15), within(60, 110), within(60, 120)];
  if (between) products.push([gone[0] + gone[2] - 1, y0 + within(-10, 10), within(50, 80), within(60, 110)]);
  const coverage = ([left, top, wide, high]: Rect, x: number, y: number, ellipse: boolean) => {
    let hits = 0;
    for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) {
      const p = (x + (a + 0.5) / 3 - left) / wide * 2 - 1, q = (y + (b + 0.5) / 3 - top) / high * 2 - 1;
      if (ellipse ? p * p + q * q <= 1 : Math.abs(p) <= 1 && Math.abs(q) <= 1) hits++;
    }
    return hits / 9;
  };
  const mix = (under: readonly number[], top: readonly number[], share: number) => under.map((value, c) => value * (1 - share) + top[c]! * share);
  const photo = new Uint8Array(count * 4), truth = new Uint8Array(count * 4), object = new Uint8Array(count), kept = new Uint8Array(count);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = y * width + x, grain = (random() + random() + random() - 1.5) * noise;
    const ground = floor.map(value => value * (1 + slope * (x / width - 0.5) * 2));
    const onProduct = Math.max(...products.map(rect => coverage(rect, x, y, round && kind !== 5))), onBox = coverage(gone, x, y, false);
    const away = Math.hypot(Math.max(0, gone[0] - x, x - gone[0] - gone[2]), Math.max(0, gone[1] - y, y - gone[1] - gone[3]));
    const shade = shadow * Math.max(0, 1 - away / 14), paint = product.map(value => value * (striped && Math.floor((y - y0) / 9) % 2 ? 0.8 : 1));
    const without = mix(ground, paint, onProduct), seen = mix(mix(ground.map(value => value * (1 - shade)), paint, onProduct), box, onBox);
    if (onBox > 0.5) object[i] = 255;
    else if (onProduct > 0.97 && onBox < 0.02) kept[i] = 255;
    photo.set([...seen.map(value => Math.max(0, Math.min(255, Math.round(value + grain)))), 255], i * 4);
    truth.set([...without.map(value => Math.max(0, Math.min(255, Math.round(value + grain)))), 255], i * 4);
  }
  // The finder: sometimes in steps of three pixels, and up to two pixels too wide or too tight.
  let found = object;
  if (random() < 0.35) found = object.map((_, i) => object[(Math.floor(Math.floor(i / width) / 3) * 3 + 1) * width + Math.floor(i % width / 3) * 3 + 1]!);
  const rim = Math.floor(random() * 5) - 2;
  for (let k = 0; k < Math.abs(rim); k++) {
    const last = found;
    found = last.map((value, i) => i < width || i >= count - width || Boolean(value) === rim > 0
      || ![i - 1, i + 1, i - width, i + width].some(at => Boolean(last[at]) === rim > 0) ? value : rim > 0 ? 255 : 0);
  }
  return { width, height, photo, truth, object, kept, found };
}
