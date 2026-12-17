// The checker's logic that needs no browser: what a sequence is, how random ones are made, how a failing one is
// shortened, and what a failure on the branch means once the base has been tried.

/** `photo: step > step`. A step in small letters is typed into Ask; a step with a capital is an action. */
export interface Sequence { readonly photo: string; readonly steps: readonly string[] }
/** `rule` is what was broken; `about` is the request or edit it happened to, so two faults are not taken for one. */
export interface Failure { readonly rule: string; readonly about: string; readonly detail: string; readonly step: number }

const ACTION = /^(?:Keep(?: while opacity at \d+)?|Discard|Escape|Undo|Redo|Rotate|Flip|Crop|Mask (?:add|off|invert|feather \d+|density \d+|paint)|Reload|Reopen|Strength \d+|Opacity \d+|Stop [a-z].*|Twice [a-z].*)$/u;

export function parseSequence(text: string): Sequence {
  const at = text.indexOf(':');
  const photo = text.slice(0, at).trim();
  const steps = text.slice(at + 1).split('>').map((step) => step.trim()).filter(Boolean);
  if (at < 1 || steps.length === 0) throw new Error(`Not a sequence: "${text}". Write "plain: brighten it > Keep".`);
  for (const step of steps) if (/^[A-Z]/u.test(step) && !ACTION.test(step)) throw new Error(`Unknown action "${step}".`);
  return { photo, steps };
}
export const formatSequence = (sequence: Sequence): string => `${sequence.photo}: ${sequence.steps.join(' > ')}`;
export const signature = (failure: Failure): string => `${failure.rule} | ${failure.about}`;

/** Requests Ask does on the device. Every one of these should get a draft on any photo it has not just been done to. */
export const PLAIN_REQUESTS = ['brighten it', 'make it warmer', 'make it cooler', 'crop to square', 'crop to 4:5', 'crop tighter', 'rotate it 3 degrees', 'reduce noise', 'add a vignette', 'sharpen it', 'make it pop', 'cinematic'] as const;
/** These may honestly be refused (a level photo has nothing to straighten), so a refusal alone is not a fault. */
const OTHER_REQUESTS = ['straighten it', 'a bit more', 'a bit less', 'undo that', 'make the background white', 'remove the background', 'crop to square and brighten it', 'centre the product with an even margin', 'add a soft floor shadow', 'extend to square'] as const;
const PHOTOS = ['plain', 'plain', 'plain', 'textured', 'textured', 'tilted', 'transparent', 'large', 'masked', 'masked'] as const;

function randomFrom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), state | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The same seed and number always give the same sequence, whatever else the run does. */
export function randomSequence(seed: number, number: number): Sequence {
  const random = randomFrom(seed * 1_000_003 + number);
  random();
  const pick = <T>(list: readonly T[]): T => list[Math.floor(random() * list.length)]!;
  const request = () => (random() < 0.7 ? pick(PLAIN_REQUESTS) : pick(OTHER_REQUESTS));
  const steps: string[] = [];
  const rounds = 2 + Math.floor(random() * 3);
  for (let round = 0; round < rounds; round++) {
    const asks = random() < 0.65 ? 1 : 2;
    for (let ask = 0; ask < asks; ask++) {
      const words = request();
      // People ask for the same thing again until it is enough; some faults only show then.
      for (let again = random() < 0.15 ? 3 : 1; again > 0; again--) steps.push(words);
    }
    if (random() < 0.15) steps.push(`Strength ${pick([0, 50, 150])}`);
    const end = random();
    steps.push(end < 0.76 ? 'Keep' : end < 0.84 ? `Keep while opacity at ${pick([0, 30, 120])}` : end < 0.9 ? 'Discard' : end < 0.95 ? 'Escape' : `Stop ${request()}`);
    const after = random();
    if (after < 0.2) steps.push(pick(['Opacity 60', 'Rotate', 'Flip', 'Crop']));
    else if (after < 0.36) steps.push('Undo', ...(random() < 0.5 ? ['Redo'] : []));
    else if (after < 0.42) steps.push('Reload');
    else if (after < 0.47) steps.push('Reopen');
  }
  return { photo: pick(PHOTOS), steps };
}

/**
 * The shortest sequence found that still fails. `fails` runs it; halves are tried before single steps, and the plain
 * photo is tried last. `tries` bounds the work.
 */
export async function shrink(sequence: Sequence, fails: (candidate: Sequence) => Promise<boolean>, tries = 24): Promise<Sequence> {
  let best = sequence;
  for (let size = Math.floor(best.steps.length / 2); size >= 1; size = size === 1 ? 0 : Math.floor(size / 2)) {
    for (let at = best.steps.length - size; at >= 0 && tries > 0; at -= size) {
      const steps = [...best.steps.slice(0, at), ...best.steps.slice(at + size)];
      if (steps.length === 0) continue;
      tries -= 1;
      if (await fails({ ...best, steps })) best = { ...best, steps };
    }
  }
  if (best.photo !== 'plain' && tries > 0 && await fails({ ...best, photo: 'plain' })) best = { ...best, photo: 'plain' };
  return best;
}

/**
 * Does the base fail where the branch did? The same fault anywhere counts, and so does any fault at the same step: the
 * branch is only to blame for a step the base gets right. The walk at the end is one step for every Undo and Redo, so
 * there the rule must match as well.
 */
export function failsToo(base: readonly Failure[], failure: Failure, sequence: Sequence): boolean {
  return base.some((other) => signature(other) === signature(failure)
    || (other.step === failure.step && (failure.step <= sequence.steps.length || other.rule === failure.rule)));
}

/** A page error beside another fault of the same step is part of that fault, not one more. */
export const apart = (failures: readonly Failure[]): Failure[] =>
  failures.filter((failure) => failure.rule !== 'page error' || !failures.some((other) => other.rule !== 'page error' && other.step === failure.step));

export type Verdict = 'WORSE' | 'OLDER' | 'UNSTEADY';
/**
 * WORSE only when the branch failed every time and the base never did. Anything less certain is UNSTEADY: it is shown,
 * and does not fail the run, because one false alarm costs more trust than one late find.
 */
export function verdict(branch: readonly boolean[], base: readonly boolean[]): Verdict {
  if (base.some(Boolean)) return 'OLDER';
  return branch.length > 0 && branch.every(Boolean) ? 'WORSE' : 'UNSTEADY';
}

export interface Difference { readonly size?: string; readonly most: number; readonly mean: number; readonly masks: number }
/** Saving stores 8 bits a channel, so a reopened photo may differ by rounding; a lost look, crop or mask differs by far more. */
export const sameAfterSaving = (found: Difference): boolean => !found.size && found.most <= 4 && found.masks <= 2;
/** The draft and the kept photo may differ a little at edges; a look applied twice moves the whole photo. */
export const keptAsDrafted = (found: Difference): boolean => !found.size && found.mean <= 3;

export const geometryOf = (operations: readonly { readonly kind: string; readonly [field: string]: unknown }[]): string =>
  JSON.stringify(operations.filter((operation) => /crop|straighten|rotat|flip|extend|perspective/u.test(operation.kind)));

/** Rule 6, seen in the layers: the same look on the whole photo and again on the product above it. */
export function lookTwice(layers: readonly string[]): boolean {
  const looks = layers.map((layer) => /\[(.+)\]$/u.exec(layer)?.[1]);
  return layers.some((layer, at) => layer.startsWith('raster') && looks[at] !== undefined
    && layers.some((other, index) => index !== at && other.startsWith('adjustment+mask') && looks[index] === looks[at]));
}
