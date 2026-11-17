/** Retain successful code loads, share concurrent requests, and retry failed loads or construction. */
export function rendererFirstUse<T>(load: () => Promise<T>, initialize: (module: T) => void, isReady: () => boolean) {
  let loaded: T | undefined;
  let pending: Promise<void> | null = null;
  return {
    peek: () => loaded,
    ensure(): Promise<void> {
      if (isReady()) return Promise.resolve();
      if (!pending) {
        pending = (async () => {
          loaded ??= await load();
          if (!isReady()) initialize(loaded);
        })().finally(() => { pending = null; });
      }
      return pending;
    },
  };
}
