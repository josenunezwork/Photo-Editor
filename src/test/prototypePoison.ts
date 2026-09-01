export interface PrototypePoisonCall {
  readonly stack: string;
}

export interface PrototypePoisonThenRead extends PrototypePoisonCall {
  readonly receiver: unknown;
}

export interface PrototypePoison {
  productThenReads(): readonly PrototypePoisonThenRead[];
  productToJsonCalls(): readonly PrototypePoisonCall[];
  restore(): void;
}

const PRODUCT_SOURCE_FRAME = /src\/(lib|ui|engine|app|model|state|tools)\//;

function hasProductFrame(stack: string): boolean {
  return stack.split('\n').some((frame) => {
    const normalized = frame.replace(/\\/g, '/');
    return PRODUCT_SOURCE_FRAME.test(normalized)
      && !normalized.includes('/src/test/')
      && !normalized.includes('.test.');
  });
}

function restoreDescriptor(key: 'then' | 'toJSON', descriptor: PropertyDescriptor | undefined): void {
  if (descriptor) Object.defineProperty(Object.prototype, key, descriptor);
  else delete (Object.prototype as Record<string, unknown>)[key];
}

export function installPrototypePoison(): PrototypePoison {
  const previousThen = Object.getOwnPropertyDescriptor(Object.prototype, 'then');
  const previousToJson = Object.getOwnPropertyDescriptor(Object.prototype, 'toJSON');
  const thenReads: PrototypePoisonThenRead[] = [];
  const toJsonCalls: PrototypePoisonCall[] = [];
  let restored = false;

  try {
    Object.defineProperty(Object.prototype, 'toJSON', {
      configurable: true,
      value: function prototypePoisonToJson(this: unknown) {
        toJsonCalls.push({ stack: new Error().stack ?? '' });
        return this;
      },
      writable: true,
    });
    Object.defineProperty(Object.prototype, 'then', {
      configurable: true,
      get: function prototypePoisonThen(this: unknown) {
        thenReads.push({ receiver: this, stack: new Error().stack ?? '' });
        return undefined;
      },
    });
  } catch (error) {
    restoreDescriptor('toJSON', previousToJson);
    throw error;
  }

  return {
    productThenReads: () => thenReads.filter(({ stack }) => hasProductFrame(stack)),
    productToJsonCalls: () => toJsonCalls.filter(({ stack }) => hasProductFrame(stack)),
    restore() {
      if (restored) return;
      restored = true;
      restoreDescriptor('then', previousThen);
      restoreDescriptor('toJSON', previousToJson);
    },
  };
}
