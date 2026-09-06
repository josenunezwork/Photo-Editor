import type { Page } from '@playwright/test';

interface DirectionFrameObservation {
  width: number; height: number; maxEdge: number;
  effects: Array<{ type: string; params: Record<string, unknown> }>;
  data: Uint8Array;
}
interface CandidateMapObservation {
  map: WeakRef<Map<unknown, unknown>>;
  referenceId: string;
  documentId: string;
  sessionId: string;
  maximumTotal: number;
  maximumAlternatives: number;
  events: number;
}
interface DirectionRecorderWindow extends Window {
  __ccDirections?: {
    frames: DirectionFrameObservation[];
    capture: boolean;
    overflow: boolean;
    maps: CandidateMapObservation[];
    restore(): void;
  };
}

/** Read-only, root-approved observations. Original results and exceptions are unchanged. */
export async function installCcDirectionObservations(page: Page) {
  await page.evaluate(async () => {
    const target = window as DirectionRecorderWindow;
    if (target.__ccDirections) throw new Error('Direction observations already installed.');
    const { Compositor } = await import('/src/engine/Compositor.ts');
    const sample = Compositor.prototype.captureCompositeSample;
    const prototype = Map.prototype as Map<unknown, unknown>;
    const set = prototype.set;
    const has = prototype.has;
    const readSize = Object.getOwnPropertyDescriptor(Map.prototype, 'size')!.get!;
    const ownData = (object: unknown, key: string): unknown => {
      if (object === null || typeof object !== 'object') return undefined;
      const base: unknown = Object.getPrototypeOf(object);
      if (base !== Object.prototype && base !== null) return undefined;
      const descriptor = Object.getOwnPropertyDescriptor(object, key);
      return descriptor && 'value' in descriptor ? descriptor.value as unknown : undefined;
    };
    const recorder = { frames: [] as DirectionFrameObservation[], capture: false, overflow: false,
      maps: [] as CandidateMapObservation[], restore() {
        Compositor.prototype.captureCompositeSample = sample;
        prototype.set = set;
        delete target.__ccDirections;
      } };
    target.__ccDirections = recorder;
    Compositor.prototype.captureCompositeSample = function (...args) {
      const result = sample.apply(this, args);
      try {
        if (recorder.capture && result.width === args[0].width && result.height === args[0].height) {
          if (result.width * result.height > 100_000 || recorder.frames.length >= 8) recorder.overflow = true;
          else recorder.frames.push({ width: result.width, height: result.height, maxEdge: args[1] ?? 256,
            effects: args[0].layers.flatMap(layer => layer.effects.map(effect => ({ type: effect.type, params: { ...effect.params } }))),
            data: result.data.slice() });
        }
      } catch { recorder.overflow = true; }
      return result;
    };
    prototype.set = function (key, value) {
      const result = set.call(this, key, value);
      try {
        const identity = ownData(value, 'identity');
        const candidateId = ownData(identity, 'candidateId');
        const referenceId = ownData(identity, 'referenceCandidateId');
        const digest = ownData(value, 'recipeDigest');
        const sessionId = ownData(identity, 'sessionId');
        const documentId = ownData(ownData(identity, 'source'), 'documentId');
        const kind = ownData(ownData(value, 'intent'), 'kind');
        if (typeof key === 'string' && key === candidateId && typeof referenceId === 'string'
          && typeof sessionId === 'string' && typeof documentId === 'string' && typeof ownData(identity, 'sequence') === 'number'
          && typeof digest === 'string' && /^[a-f0-9]{64}$/.test(digest)
          && typeof kind === 'string' && ['initial', 'whole-photo', 'correction', 'light-balance'].includes(kind)
          && ownData(ownData(value, 'ownership'), 'referenceCandidateId') === referenceId) {
          let observed = recorder.maps.find(item => item.map.deref() === this);
          if (!observed) {
            if (recorder.maps.length >= 4) { recorder.overflow = true; return result; }
            observed = { map: new WeakRef(this), referenceId, sessionId, documentId, maximumTotal: 0, maximumAlternatives: 0, events: 0 };
            recorder.maps.push(observed);
          }
          observed.events += 1;
          if (observed.events > 128) recorder.overflow = true;
          const size = readSize.call(this) as number;
          observed.maximumTotal = Math.max(observed.maximumTotal, size);
          observed.maximumAlternatives = Math.max(observed.maximumAlternatives, size - (has.call(this, referenceId) ? 1 : 0));
          observed.referenceId = referenceId; observed.sessionId = sessionId;
        }
      } catch { recorder.overflow = true; }
      return result;
    };
  });
}

export async function startCcDirectionFrameCapture(page: Page) {
  await page.evaluate(() => {
    const recorder = (window as DirectionRecorderWindow).__ccDirections;
    if (!recorder) throw new Error('Direction observations are missing.');
    recorder.frames = []; recorder.capture = true;
  });
}

/** Independent arithmetic; deliberately does not import the production direction screen. */
export async function readCcDirectionFrameEvidence(page: Page) {
  return page.evaluate(async () => {
    const recorder = (window as DirectionRecorderWindow).__ccDirections;
    if (!recorder || recorder.overflow) throw new Error('Direction observations missing or overflowed.');
    recorder.capture = false;
    const frames = recorder.frames;
    const digest = async (bytes: Uint8Array) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes.slice())))
      .map(value => value.toString(16).padStart(2, '0')).join('');
    const compare = (left: DirectionFrameObservation, right: DirectionFrameObservation) => {
      if (left.width !== right.width || left.height !== right.height) throw new Error('Direction comparison was not full-resolution aligned.');
      let opaque = 0; let changed = 0;
      for (let i = 0; i < left.data.length; i += 4) {
        if (left.data[i + 3] !== 255 || right.data[i + 3] !== 255) continue;
        opaque += 1;
        if (Math.max(Math.abs(left.data[i]! - right.data[i]!), Math.abs(left.data[i + 1]! - right.data[i + 1]!),
          Math.abs(left.data[i + 2]! - right.data[i + 2]!)) >= 2) changed += 1;
      }
      return { opaque, changed, ratio: opaque ? changed / opaque : 0, different: changed > 0 && changed * 100 >= opaque };
    };
    const selected: number[] = [];
    for (let index = 1; index < frames.length; index += 1) {
      if (compare(frames[0]!, frames[index]!).different && selected.every(other => compare(frames[other]!, frames[index]!).different)) selected.push(index);
    }
    const result = { frames: await Promise.all(frames.map(async frame => ({ width: frame.width, height: frame.height,
      maxEdge: frame.maxEdge, effects: frame.effects, hash: await digest(frame.data) }))),
      selected, referenceComparisons: frames.slice(1).map(frame => compare(frames[0]!, frame)),
      pairComparisons: selected.flatMap((left, index) => selected.slice(index + 1).map(right => ({ left, right, ...compare(frames[left]!, frames[right]!) }))) };
    recorder.frames = [];
    return result;
  });
}

export async function readCcCandidateMapEvidence(page: Page) {
  return page.evaluate(() => {
    const recorder = (window as DirectionRecorderWindow).__ccDirections;
    if (!recorder || recorder.overflow) throw new Error('Candidate-map observations missing or overflowed.');
    const size = Object.getOwnPropertyDescriptor(Map.prototype, 'size')!.get!;
    return recorder.maps.map((item, index) => {
      const map = item.map.deref();
      return { index, referenceId: item.referenceId, documentId: item.documentId, sessionId: item.sessionId, maximumTotal: item.maximumTotal,
        maximumAlternatives: item.maximumAlternatives, events: item.events, currentTotal: map ? size.call(map) as number : null,
        referenceRetained: map ? Map.prototype.has.call(map, item.referenceId) : false };
    });
  });
}

export async function restoreCcDirectionObservations(page: Page) {
  await page.evaluate(() => (window as DirectionRecorderWindow).__ccDirections?.restore());
}
