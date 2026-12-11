// The desktop app's page origin is one more exact pairing origin (docs/adr/0259-draft-adr-the-desktop-app-pairs-with-the-local-image-engine.md).
// Only the exact string `gimpshop://app` is added: no other custom scheme, host or casing.

import type { IncomingMessage, ServerResponse } from 'node:http';

import { describe, expect, it, vi } from 'vitest';

import { DESKTOP_APP_ORIGIN } from '@/lib/platform/host/desktopBridgeContract';
import { replyToRefusedDiscovery } from './discoveryRefusal';
import { allowedOrigin, createGeneralImageWorkerService } from './service';

const NEAR_MISSES = ['gimpshop://app.evil', 'gimpshop://other', 'GIMPSHOP://app', 'gimpshop://app/', 'gimpshop://app:1', 'gimpshop:', 'file://', 'null', ''];

describe('allowedOrigin', () => {
  it('accepts exactly the desktop app origin', () => {
    expect(DESKTOP_APP_ORIGIN).toBe('gimpshop://app');
    expect(allowedOrigin(DESKTOP_APP_ORIGIN)).toBe(true);
  });

  it.each(NEAR_MISSES)('refuses %j', origin => {
    expect(allowedOrigin(origin)).toBe(false);
  });

  it('keeps the existing origins as before', () => {
    expect(allowedOrigin('http://127.0.0.1:5173')).toBe(true);
    expect(allowedOrigin('https://editor.example')).toBe(true);
    expect(allowedOrigin('http://localhost:5173')).toBe(false);
    expect(allowedOrigin('http://192.168.1.2:5173')).toBe(false);
    expect(allowedOrigin('https://editor.example/path')).toBe(false);
    expect(allowedOrigin('https://user:pass@editor.example')).toBe(false);
    expect(allowedOrigin('ftp://127.0.0.1')).toBe(false);
  });

  it('lets a worker be configured for the desktop origin and still refuses a near miss', () => {
    const make = (origin: string) => () => createGeneralImageWorkerService({ origin, token: 'a'.repeat(64), backend: {} as never, runner: {} as never });
    expect(make(DESKTOP_APP_ORIGIN)).not.toThrow();
    for (const origin of NEAR_MISSES) expect(make(origin)).toThrow(TypeError);
  });
});

describe('discovery refusal for the desktop app', () => {
  const host = '127.0.0.1:48732';
  function run(origin: string, allowed: string) {
    const request = { method: 'GET', url: '/v1/discover', headers: { origin, host }, socket: { remoteAddress: '127.0.0.1' } };
    const response = { writeHead: vi.fn(), end: vi.fn() };
    const replied = replyToRefusedDiscovery(request as unknown as IncomingMessage, response as unknown as ServerResponse, allowed, host);
    return { replied, response };
  }

  it('lets the desktop page read the anonymous refusal from an engine paired elsewhere', () => {
    const { replied, response } = run(DESKTOP_APP_ORIGIN, 'http://127.0.0.1:5173');
    expect(replied).toBe(true);
    expect(response.writeHead).toHaveBeenCalledWith(403, expect.objectContaining({ 'Access-Control-Allow-Origin': DESKTOP_APP_ORIGIN, Vary: 'Origin' }));
    expect(response.end).toHaveBeenCalledWith(JSON.stringify({ code: 'origin-refused' }));
  });

  it('leaves the desktop page to the exact-origin path when the engine is paired with it', () => {
    expect(run(DESKTOP_APP_ORIGIN, DESKTOP_APP_ORIGIN).replied).toBe(false);
  });

  it.each(NEAR_MISSES.filter(origin => origin !== ''))('gives %j nothing readable', origin => {
    const { replied, response } = run(origin, DESKTOP_APP_ORIGIN);
    expect(replied).toBe(false);
    expect(response.writeHead).not.toHaveBeenCalled();
  });
});
