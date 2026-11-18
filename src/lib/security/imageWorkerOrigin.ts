/** A build may select another loopback port; it cannot select another host or recipient. */
export function generalImageWorkerOrigin(port: unknown): string {
  if (port === undefined || port === '') return 'http://127.0.0.1:48732';
  if (typeof port !== 'string' || !/^[1-9]\d{0,4}$/.test(port) || Number(port) > 65535) throw new TypeError('Invalid local image engine port.');
  return `http://127.0.0.1:${port}`;
}

export const GENERAL_IMAGE_WORKER_ORIGIN = generalImageWorkerOrigin(import.meta.env?.VITE_GENERAL_IMAGE_WORKER_PORT);
