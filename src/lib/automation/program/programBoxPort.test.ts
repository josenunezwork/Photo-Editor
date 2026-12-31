import { expect, it, vi } from 'vitest';

import { webPlatformHost, type PlatformHost } from '@/lib/platform/host/platformHost';

import { programBoxPort, programBoxPorts } from './programBoxPort';

const GB = 1024 ** 3, frame = new Uint8Array([1]);
function mac(memoryGb: number) {
  const start = vi.fn(() => Promise.resolve({ ok: true, value: { frame: null, failed: 'time' } })), end = vi.fn(() => Promise.resolve({ ok: true, value: null }));
  const host = { ...webPlatformHost, memory: { limits: async () => { await new Promise((done) => { setTimeout(done, 1); }); return { ok: true, value: { heapLimitBytes: GB, deviceMemoryBytes: memoryGb * GB } }; } }, programBox: { start, step: start, end } } as unknown as PlatformHost;
  return { host, start, end };
}

it('counts the boxes by the memory of the Mac, also for the first set of a window, and speaks to each by its number', async () => {
  const large = mac(96), boxes = await programBoxPorts(large.host);
  expect(boxes).toHaveLength(4);
  await boxes[0]!.start(frame); await boxes[3]!.start(frame); boxes[3]!.end(); boxes[0]!.end();
  expect(large.start.mock.calls).toEqual([[{ frame }], [{ frame, box: 3 }]]);
  expect(large.end.mock.calls).toEqual([[{ box: 3 }], [{}]]);
  expect(await programBoxPorts(mac(16).host)).toHaveLength(1);
});

it('has none on the web', async () => {
  expect(programBoxPort(null)).toBeNull();
  expect(await programBoxPorts(webPlatformHost)).toEqual([]);
});
