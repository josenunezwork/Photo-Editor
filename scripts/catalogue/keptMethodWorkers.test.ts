import { EventEmitter } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { SALIENT_OBJECT_SIZE } from '@/lib/segmentation/salientObjectModel';
import { keepingMethodWorkers, keepMethodWorkers } from './keptMethodWorkers';
import { serveMethodWorker, type MethodWorkerParent } from './methodWorker';
import { runReleasePersonCheck, type ReleasePersonReading } from './releasePersonCheck';

const roots: string[] = [];
afterEach(async () => {
  vi.unstubAllEnvs();
  await Promise.all(roots.splice(0).map(path => rm(path, { recursive: true, force: true })));
});

it('reads a photo in a Method worker on the models of its parent, loading none itself', async () => {
  const root = await mkdtemp(join(tmpdir(), 'kept-workers-')); roots.push(root);
  vi.stubEnv('GIMPSHOP_ENGINE_SETTINGS', join(root, 'missing-engine.json'));
  vi.stubEnv('GIMPSHOP_LOCAL_OBJECT_MODEL', 'on');
  const size = 64;
  await writeFile(join(root, 'a.png'), encodeRgba8Png({ width: size, height: size, data: new Uint8Array(size * size * 4).fill(255) }));
  const events = new EventEmitter(), asked: string[] = [];
  const answer = (message: unknown) => setImmediate(() => events.emit('message', message));
  // Every pixel is a person to the person model and product to the object model; SAM 3.1 sees nobody.
  const everyone = Float32Array.from({ length: 256 * 256 * 6 }, (_, i) => i % 6 === 1 ? 20 : -20);
  const reading = new Promise<ReleasePersonReading>((resolve, reject) => {
    const parent: MethodWorkerParent = {
      connected: true,
      send(message) {
        if (message.kind === 'object') {
          asked.push(message.model);
          answer({ kind: 'object-ran', id: message.id, output: message.model === 'people' ? everyone : new Float32Array(SALIENT_OBJECT_SIZE ** 2).fill(1 / (1 + Math.exp(-1))) });
        } else if (message.kind === 'segment') {
          asked.push('sam ' + String((message.request as { text?: string }).text));
          answer({ kind: 'segmented', id: message.id, response: { masks: [] } });
        } else if (message.kind === 'reply') {
          if (message.reply.type === 'person') resolve(message.reply.reading); else reject(new Error(JSON.stringify(message.reply)));
        }
      },
      on: (event: string, listener: (...args: unknown[]) => void) => events.on(event, listener),
      once: (event: string, listener: (...args: unknown[]) => void) => events.once(event, listener),
    } as MethodWorkerParent;
    serveMethodWorker(parent, { exit: () => {} });
  });
  events.emit('message', { kind: 'request', id: 1, request: { type: 'person', input: root, method: null, source: 'a.png', sharedSegmenter: true, sharedObjectModel: true } });
  expect(await reading).toEqual({ verdict: 'set-aside', personShare: 1, samSeesPerson: false });
  expect(asked).toEqual(['people', 'sam person', 'sam animal', 'object']);
  events.emit('disconnect');
});

it('asks fresh models only about photos the kept workers could not judge, after those have ended', async () => {
  const steps: string[] = [], kept = keepMethodWorkers();
  const answers: Record<string, ReleasePersonReading> = { a: { verdict: 'clear' }, b: { verdict: 'person', personShare: 0.2, samSeesPerson: null }, d: { verdict: 'person', personShare: 0.3, samSeesPerson: true } };
  const read = async (_input: string, _method: unknown, source: string) => {
    if (!answers[source]) throw new Error('worker lost');
    return answers[source];
  };
  kept.keep({ readers: [read, read], close: async () => { steps.push('kept closed'); } });
  const readings = await runReleasePersonCheck('/nowhere', null, ['a', 'b', 'c', 'd'], 1, { kept, workers: 2,
    openSupport: async () => { steps.push('fresh'); return { support: {}, close: async () => {} }; },
    fork: () => { throw new Error('fresh worker'); } });
  expect(steps).toEqual(['kept closed', 'fresh']);
  expect([...readings]).toEqual([['a', answers.a], ['b', { verdict: 'unavailable', error: 'fresh worker' }], ['c', { verdict: 'unavailable', error: 'fresh worker' }], ['d', answers.d]]);
});

it('ends the kept workers before a second-outline model or a paid outline takes the memory', async () => {
  const steps: string[] = [];
  const { kept, stages } = keepingMethodWorkers({
    method: async options => { options.keepWorkers!.keep({ readers: [], close: async () => { steps.push('closed'); } }); return []; },
    outline: async (options: { capMicros?: number }) => { steps.push('outline ' + String(options.capMicros)); },
    secondOutlines: async () => [{ name: 'm', identity: 'i', asks: () => true, open: async () => { steps.push('model'); throw new Error('stop'); } }],
  });
  await stages.method({ method: null, input: '', out: '' });
  const [model] = await stages.secondOutlines!();
  await expect(model!.open()).rejects.toThrow('stop');
  await stages.method({ method: null, input: '', out: '' });
  await stages.outline!({});
  await stages.outline!({ capMicros: 1 });
  await kept.close();
  expect(steps).toEqual(['closed', 'model', 'outline undefined', 'closed', 'outline 1']);
});
