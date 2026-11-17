import type { IncomingMessage, ServerResponse } from 'node:http';
import { expect, it, vi } from 'vitest';
import { replyToRefusedDiscovery } from './discoveryRefusal';

const allowed = 'http://127.0.0.1:5173', origin = 'http://127.0.0.1:43500', host = '127.0.0.1:48732';
function fixture(overrides = {}) {
  const request = { method: 'GET', url: '/v1/discover', headers: { origin, host }, socket: { remoteAddress: '127.0.0.1' }, ...overrides };
  const response = { writeHead: vi.fn(), end: vi.fn() };
  return { response, run: () => replyToRefusedDiscovery(request as IncomingMessage, response as unknown as ServerResponse, allowed, host) };
}
it('exposes only a refusal to the exact requesting page, without pairing or provider information', () => {
  const f = fixture();
  expect(f.run()).toBe(true);
  expect(f.response.writeHead).toHaveBeenCalledWith(403, expect.objectContaining({ 'Access-Control-Allow-Origin': origin, Vary: 'Origin', 'Cache-Control': 'no-store' }));
  expect(f.response.end).toHaveBeenCalledWith(JSON.stringify({ code: 'origin-refused' }));
});
it.each([
  { method: 'OPTIONS' }, { method: 'POST' }, { url: '/v1/connect' }, { url: '/v1/status' }, { url: '/v1/turn' },
  { url: '/v1/discover?extra=true' }, { socket: { remoteAddress: '10.0.0.1' } },
  ...['null', '*', 'file:///tmp/editor', 'https://example.com/path', allowed].map(origin => ({ headers: { origin, host } })),
  { headers: { origin, host: 'untrusted.example' } },
])('does not relax the normal HTTP boundary for %j', overrides => {
  const f = fixture(overrides);
  expect(f.run()).toBe(false);
  expect(f.response.writeHead).not.toHaveBeenCalled();
  expect(f.response.end).not.toHaveBeenCalled();
});
