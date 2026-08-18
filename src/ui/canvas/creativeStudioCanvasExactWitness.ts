type WitnessValue =
  | Readonly<{ readonly kind: 'primitive'; readonly value: unknown }>
  | Readonly<{ readonly kind: 'node'; readonly index: number }>;

type WitnessProperty = Readonly<{
  readonly key: PropertyKey;
  readonly configurable: boolean;
  readonly enumerable: boolean;
  readonly writable: boolean | null;
  readonly get: (() => unknown) | undefined;
  readonly set: ((value: unknown) => void) | undefined;
  readonly value: WitnessValue | null;
}>;

type WitnessNode = Readonly<{
  readonly reference: object;
  readonly identityRequired: boolean;
  readonly prototype: object | null;
  readonly mode: 'identity' | 'record' | 'bytes';
  readonly properties: readonly WitnessProperty[];
  readonly bytes: Uint8Array | null;
  readonly byteOffset: number;
  readonly byteLength: number;
  readonly byteConstructor: Function | null;
}>;

export interface ExactDataWitness {
  readonly nodes: readonly WitnessNode[];
  readonly root: WitnessValue;
}

export interface ExactDataWitnessBudget {
  remainingNodes: number;
  remainingBytes: number;
}

export const MAX_CREATIVE_STUDIO_WITNESS_NODES = 100_000;
export const MAX_CREATIVE_STUDIO_WITNESS_BYTES = 128 * 1024 * 1024;

export function createExactDataWitnessBudget(
  remainingNodes = MAX_CREATIVE_STUDIO_WITNESS_NODES,
  remainingBytes = MAX_CREATIVE_STUDIO_WITNESS_BYTES,
): ExactDataWitnessBudget {
  return { remainingNodes, remainingBytes };
}

function isPlainData(value: object): boolean {
  const prototype = Object.getPrototypeOf(value);
  return Array.isArray(value) || prototype === Object.prototype || prototype === null;
}

/** Descriptor-safe exact graph snapshot with a caller-shareable aggregate budget. */
export function captureExactDataWitness(
  value: unknown,
  flexibleReferences: ReadonlySet<object> = new Set(),
  budget: ExactDataWitnessBudget = createExactDataWitnessBudget(),
): ExactDataWitness | null {
  try {
    const nodes: WitnessNode[] = [];
    const seen = new Map<object, number>();
    const visit = (current: unknown): WitnessValue => {
      if ((typeof current !== 'object' || current === null) && typeof current !== 'function') {
        return Object.freeze({ kind: 'primitive' as const, value: current });
      }
      const object = current as object;
      const prior = seen.get(object);
      if (prior !== undefined) return Object.freeze({ kind: 'node' as const, index: prior });
      if (budget.remainingNodes < 1) throw new Error('studio-witness-node-budget');
      budget.remainingNodes -= 1;
      const index = nodes.length;
      seen.set(object, index);
      nodes.push(null as unknown as WitnessNode);
      const prototype = Object.getPrototypeOf(object);
      let mode: WitnessNode['mode'] = 'identity';
      let bytes: Uint8Array | null = null;
      let byteOffset = 0;
      let byteLength = 0;
      let byteConstructor: Function | null = null;
      const properties: WitnessProperty[] = [];
      if (ArrayBuffer.isView(object)) {
        const view = object as ArrayBufferView;
        byteOffset = view.byteOffset;
        byteLength = view.byteLength;
        byteConstructor = object.constructor;
        if (budget.remainingBytes < byteLength) throw new Error('studio-witness-byte-budget');
        budget.remainingBytes -= byteLength;
        bytes = new Uint8Array(byteLength);
        bytes.set(new Uint8Array(view.buffer, view.byteOffset, view.byteLength));
        mode = 'bytes';
      } else if (object instanceof ArrayBuffer
        || (typeof SharedArrayBuffer !== 'undefined' && object instanceof SharedArrayBuffer)) {
        const buffer = object as ArrayBufferLike;
        byteLength = buffer.byteLength;
        byteConstructor = object.constructor;
        if (budget.remainingBytes < byteLength) throw new Error('studio-witness-byte-budget');
        budget.remainingBytes -= byteLength;
        bytes = new Uint8Array(byteLength);
        bytes.set(new Uint8Array(buffer));
        mode = 'bytes';
      } else if (isPlainData(object)) {
        mode = 'record';
        for (const key of Reflect.ownKeys(object)) {
          const descriptor = Object.getOwnPropertyDescriptor(object, key);
          if (!descriptor) throw new Error('studio-witness-descriptor');
          properties.push(Object.freeze({
            key,
            configurable: descriptor.configurable ?? false,
            enumerable: descriptor.enumerable ?? false,
            writable: 'value' in descriptor ? (descriptor.writable ?? false) : null,
            get: 'get' in descriptor ? descriptor.get : undefined,
            set: 'set' in descriptor ? descriptor.set : undefined,
            value: 'value' in descriptor ? visit(descriptor.value) : null,
          }));
        }
      }
      nodes[index] = Object.freeze({
        reference: object,
        identityRequired: !flexibleReferences.has(object),
        prototype,
        mode,
        properties: Object.freeze(properties),
        bytes,
        byteOffset,
        byteLength,
        byteConstructor,
      });
      return Object.freeze({ kind: 'node' as const, index });
    };
    const root = visit(value);
    return Object.freeze({ nodes: Object.freeze(nodes), root });
  } catch {
    return null;
  }
}

/** Exact comparison including injective graph-alias topology. */
export function exactDataWitnessMatches(value: unknown, witness: ExactDataWitness): boolean {
  try {
    const matched = new Map<number, object>();
    const reverseMatched = new Map<object, number>();
    const match = (current: unknown, expected: WitnessValue, root = false): boolean => {
      if (expected.kind === 'primitive') return Object.is(current, expected.value);
      if ((typeof current !== 'object' || current === null) && typeof current !== 'function') return false;
      const object = current as object;
      const node = witness.nodes[expected.index];
      if (!node) return false;
      const prior = matched.get(expected.index);
      if (prior !== undefined) return prior === object;
      const reversePrior = reverseMatched.get(object);
      if (reversePrior !== undefined && reversePrior !== expected.index) return false;
      matched.set(expected.index, object);
      reverseMatched.set(object, expected.index);
      if (!root && node.identityRequired && object !== node.reference) return false;
      if (Object.getPrototypeOf(object) !== node.prototype) return false;
      if (node.mode === 'identity') return !node.identityRequired || object === node.reference;
      if (node.mode === 'bytes') {
        let currentBytes: Uint8Array;
        let currentOffset = 0;
        let currentLength = 0;
        if (ArrayBuffer.isView(object)) {
          const view = object as ArrayBufferView;
          currentOffset = view.byteOffset;
          currentLength = view.byteLength;
          if (object.constructor !== node.byteConstructor) return false;
          currentBytes = new Uint8Array(view.buffer, view.byteOffset, view.byteLength);
        } else if (object instanceof ArrayBuffer
          || (typeof SharedArrayBuffer !== 'undefined' && object instanceof SharedArrayBuffer)) {
          const buffer = object as ArrayBufferLike;
          currentLength = buffer.byteLength;
          if (object.constructor !== node.byteConstructor) return false;
          currentBytes = new Uint8Array(buffer);
        } else return false;
        if (currentOffset !== node.byteOffset || currentLength !== node.byteLength || !node.bytes) return false;
        for (let index = 0; index < currentBytes.length; index += 1) {
          if (currentBytes[index] !== node.bytes[index]) return false;
        }
        return true;
      }
      const keys = Reflect.ownKeys(object);
      if (keys.length !== node.properties.length) return false;
      for (let index = 0; index < keys.length; index += 1) {
        const property = node.properties[index];
        if (!property || !Object.is(keys[index], property.key)) return false;
        const descriptor = Object.getOwnPropertyDescriptor(object, property.key);
        if (!descriptor
          || (descriptor.configurable ?? false) !== property.configurable
          || (descriptor.enumerable ?? false) !== property.enumerable) return false;
        if ('value' in descriptor) {
          if (property.value === null || property.writable === null
            || (descriptor.writable ?? false) !== property.writable
            || !match(descriptor.value, property.value)) return false;
        } else if (property.value !== null || property.writable !== null
          || descriptor.get !== property.get || descriptor.set !== property.set) return false;
      }
      return true;
    };
    return match(value, witness.root, true);
  } catch {
    return false;
  }
}
