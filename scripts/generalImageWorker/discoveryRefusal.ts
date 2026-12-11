import type { IncomingMessage, ServerResponse } from 'node:http';

import { DESKTOP_APP_ORIGIN } from '@/lib/platform/host/desktopBridgeContract';

/** Only the anonymous refusal is readable from another page; pairing and task responses keep their exact-origin guard. */
export function replyToRefusedDiscovery(request: IncomingMessage, response: ServerResponse, allowedOrigin: string, host: string): boolean {
  const origin = request.headers.origin;
  if (request.method !== 'GET' || request.url !== '/v1/discover' || request.headers.host !== host
    || !['127.0.0.1', '::ffff:127.0.0.1', '::1'].includes(request.socket.remoteAddress ?? '')
    || !origin || origin === allowedOrigin) return false;
  // The desktop app's `gimpshop://app` has no URL origin in Node (`new URL(...).origin` is 'null'), so it is matched exactly.
  if (origin !== DESKTOP_APP_ORIGIN) {
    try {
      const page = new URL(origin);
      if (!['http:', 'https:'].includes(page.protocol) || page.origin !== origin) return false;
    } catch { return false; }
  }
  response.writeHead(403, {
    'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
    'Access-Control-Allow-Origin': origin, Vary: 'Origin',
  });
  response.end(JSON.stringify({ code: 'origin-refused' }));
  return true;
}
