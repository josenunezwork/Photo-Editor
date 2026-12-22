// @vitest-environment node
import { describe, expect, it } from 'vitest';

import { parseNetLog } from './netLog';

const HEAD = '{"constants":{"logEventTypes":{"URL_REQUEST_START_JOB":1,"TCP_CLIENT_SOCKET_POOL_REQUESTED_SOCKETS":2,"SOCKET_ALIVE":3}},';
const event = (type: number, params: Record<string, unknown>): string => `${JSON.stringify({ params, phase: 1, source: { id: 1, type: 1 }, time: '1', type })},`;
const start = (url: string, initiator: string, request_type = 'other'): string => event(1, { url, initiator, request_type, method: 'GET' });
const parse = (...lines: string[]) => parseNetLog([HEAD, '"events": [', ...lines]);

describe('parseNetLog', () => {
  it('puts a request with no initiator down to Chrome and any other to the page', async () => {
    expect(await parse(
      start('https://www.gstatic.com/ohttp_gateway/hpke_public_keys/v1/sbc_prod', 'not an origin'),
      start('https://shared.example/f', 'http://127.0.0.1:5173'),
      start('https://sandboxed.example/o', 'null'),
      start('wss://live.example/w', 'http://127.0.0.1:5173'),
    )).toEqual([
      { url: 'https://www.gstatic.com/ohttp_gateway/hpke_public_keys/v1/sbc_prod', by: 'browser', type: 'request', initiator: null },
      { url: 'https://shared.example/f', by: 'page', type: 'request', initiator: 'http://127.0.0.1:5173' },
      { url: 'https://sandboxed.example/o', by: 'page', type: 'request', initiator: 'null' },
      { url: 'wss://live.example/w', by: 'page', type: 'request', initiator: 'http://127.0.0.1:5173' },
    ]);
  });

  it('never puts a navigation, or a request whose initiator is missing from the log, down to Chrome', async () => {
    const asks = await parse(start('https://out.example/', 'not an origin', 'main frame'), event(1, { url: 'https://odd.example/', request_type: 'other' }));
    expect(asks.map((ask) => [ask.by, ask.type])).toEqual([['page', 'navigation'], ['page', 'request']]);
  });

  it('reads a preconnect a local page caused, and not one of Chrome\'s', async () => {
    expect(await parse(
      event(2, { group_id: 'https://cdn.example <http://127.0.0.1 same_site>' }),
      event(2, { group_id: 'pm/https://cdn.example <http://127.0.0.1 null>' }),
      event(2, { group_id: 'https://www.google.com <https://google.com same_site>' }),
      event(2, { group_id: 'pm/https://www.google.com <null>' }),
    )).toEqual([1, 2].map(() => ({ url: 'https://cdn.example', by: 'page', type: 'preconnect', initiator: 'http://127.0.0.1' })));
  });

  it('skips this machine, other events and a last line cut short, and reads the closing line', async () => {
    const last = start('https://last.example/z', 'http://127.0.0.1:5173').replace(/,$/u, '],');
    const asks = await parse(start('http://127.0.0.1:5173/src/main.tsx', 'http://127.0.0.1:5173'), event(3, {}), last, '{"params":{"url":"https://cut.exa');
    expect(asks.map((ask) => ask.url)).toEqual(['https://last.example/z']);
  });

  it('refuses an empty log', async () => {
    await expect(parseNetLog([])).rejects.toThrow(/empty/);
  });
});
