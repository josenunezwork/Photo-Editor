/** Checks the active worker's cache before Vite starts an offline import closure. */
export async function requireCachedPreload(urls: readonly string[]): Promise<void> {
  if (navigator.onLine !== false || urls.length === 0) return;
  const controller = navigator.serviceWorker?.controller;
  const available = controller && await new Promise<boolean>((resolve) => {
    const channel = new MessageChannel();
    const finish = (cached: boolean) => {
      clearTimeout(timeout);
      channel.port1.close();
      channel.port2.close();
      resolve(cached);
    };
    // An older worker may not understand the cache query; never hang a lazy boundary.
    const timeout = setTimeout(() => finish(false), 1500);
    channel.port1.onmessage = (event: MessageEvent<unknown>) => finish(event.data === true);
    try {
      controller.postMessage({ type: 'GIMPSHOP_PRELOAD_CACHED', urls }, [channel.port2]);
    } catch {
      finish(false);
    }
  });
  if (!available) {
    throw new TypeError('Failed to fetch dynamically imported module: unavailable offline');
  }
}
