import { GENERAL_IMAGE_MATTING_HELPER_REVISION as revision, GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION } from './pythonToolContext';
import { GENERAL_IMAGE_PROTOCOL } from '@/lib/automation/generalImage/types';
import { candidateFixtureStatus } from '@/test/generalImageCandidateFixture';
import { EventEmitter } from 'node:events';
import { createServer } from 'node:net';
import { PassThrough } from 'node:stream';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GeneralImageDockerRunner, type GeneralImageSpawn } from './dockerRunner';
import { requestReceipts, withWorkerRequestReceipt, workerRequestId } from './requestReceipt';
import { createGeneralImageWorkerService } from './service';
import { digestGeneralImageMethodDefinition, digestGeneralImageMethodInvocation } from '@/lib/automation/generalImage/methodProtocol';
import type { GeneralImageMethodDefinition, GeneralImageMethodInvocation } from '@/lib/automation/generalImage/methodTypes';
vi.mock('node:fs/promises', () => ({ stat: vi.fn(async () => ({ isSocket: () => true })) }));
const image = 'sha256:' + 'a'.repeat(64); const container = 'b'.repeat(64);
const input = { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task', intentEpoch: 0, program: 'def edit(images, context): pass', assets: [{ id: 'source', role: 'source' as const, name: 'Photo', width: 1, height: 1, rgbaBase64: 'AAAAAA==' }] };
const config = () => ({ Image: image, Config: { User: '65534:65534', Entrypoint: ['python'], Cmd: ['/opt/gimpshop/bootstrap.py'] }, NetworkSettings: { Networks: {} }, Mounts: [], HostConfig: { NetworkMode: 'none', ReadonlyRootfs: true, PidsLimit: 32, Memory: 536870912, MemorySwap: 536870912, NanoCpus: 1000000000, Privileged: false, CapDrop: ['ALL'], CapAdd: [], Binds: [], Devices: [], SecurityOpt: ['no-new-privileges', 'seccomp=builtin'], PidMode: '', IpcMode: 'private', UTSMode: '', Tmpfs: { '/tmp': 'rw,noexec,nosuid,size=67108864' } } });
function fakeDocker(options: { holdCreate?: boolean; holdStart?: boolean; holdRemoval?: boolean; failedRemoval?: boolean; badConfig?: boolean; flood?: boolean; startOutput?: string; startCode?: number; startStderr?: string; oom?: boolean; transientCreate?: boolean; framed?: boolean; frameDelayMs?: number;
  memTotal?: number; firstFrame?: 'stalled' | 'oom' | 'flood'; refusal?: { stage: 'execute' | 'runtime'; code: 'program-error' | 'resource-limit'; exceptionClass: string };
} = {}) {
  const calls: string[][] = []; const inputs: string[] = []; let created: ReturnType<GeneralImageSpawn> | null = null;
  const frames: Array<{ header: unknown; pixels: Buffer }> = [];
  const containers = new Map<string, { entrypoint: string[]; limit: number; attached?: ReturnType<GeneralImageSpawn> }>();
  const oomIds = new Set<string>();
  let createAttempts = 0;
  const finish = (child: ReturnType<GeneralImageSpawn>, output = '', code = 0) => { child.stdout.emit('data', Buffer.from(output)); child.emit('close', code); };
  const spawn: GeneralImageSpawn = (_command, args) => {
    const child = new EventEmitter() as ReturnType<GeneralImageSpawn>;
    const stdout = new PassThrough();
    child.stdin = new PassThrough(); child.stdout = stdout; child.stderr = new PassThrough();
    child.kill = () => { stdout.end(); queueMicrotask(() => child.emit('close', null)); return true; };
    calls.push([...args]); const command = args.slice(2).join(' ');
    if (command.startsWith('start ')) child.stdin.on('data', chunk => inputs.push(String(chunk)));
    queueMicrotask(() => {
      const id = args.at(-1)!;
      const active = containers.get(id);
      if (command.startsWith('info ')) finish(child, JSON.stringify({ OSType: 'linux', MemoryLimit: true, PidsLimit: true, CpuCfsQuota: true, MemTotal: options.memTotal }));
      else if (command.startsWith('image inspect ')) finish(child, image);
      else if (command.startsWith('create ')) {
        created = child;
        createAttempts++;
        const nextId = createAttempts === 1 ? container : createAttempts.toString(16).padStart(64, '0');
        const failed = options.transientCreate && createAttempts === 1;
        if (!failed) containers.set(nextId, { entrypoint: args.slice(args.indexOf(image) + 1), limit: Number(args[args.indexOf('--memory') + 1]) });
        if (!options.holdCreate) finish(child, nextId, failed ? 1 : 0);
      }
      else if (command.startsWith('container inspect --format')) finish(child, JSON.stringify({ OOMKilled: options.oom || oomIds.has(id), ExitCode: 137 }));
      else if (command.startsWith('container inspect') && active) {
        const value = config();
        value.Config.Cmd = active.entrypoint;
        value.HostConfig.Memory = value.HostConfig.MemorySwap = active.limit;
        if (options.badConfig) value.HostConfig.NetworkMode = 'host';
        finish(child, JSON.stringify([value]));
      }
      else if (command.startsWith('start ')) {
        if (!active) { finish(child, '', 1); return; }
        active.attached = child;
        if (options.startStderr) child.stderr.emit('data', Buffer.from(options.startStderr));
        if (options.framed && active.entrypoint[0] === '-u') {
          let pending = Buffer.alloc(0);
          child.stdin.on('data', (chunk: Buffer) => {
            pending = Buffer.concat([pending, chunk]);
            const headerLength = pending.length >= 4 ? pending.readUInt32BE() : null;
            if (headerLength === null || pending.length < 4 + headerLength) return;
            const header = JSON.parse(pending.subarray(4, 4 + headerLength).toString()) as { assets: Array<{ width: number; height: number }> };
            const end = 4 + headerLength + header.assets.reduce((size, asset) => size + asset.width * asset.height * 4, 0);
            if (pending.length < end) return;
            const source = header.assets[0]!;
            const pixels = pending.subarray(4 + headerLength, 4 + headerLength + source.width * source.height * 4);
            frames.push({ header, pixels });
            pending = pending.subarray(end);
            if (frames.length === 1 && options.firstFrame) {
              if (options.firstFrame === 'oom') {
                oomIds.add(id);
                stdout.end();
                child.emit('close', 137);
              } else if (options.firstFrame === 'flood') child.stderr.emit('data', Buffer.alloc(25 * 1024 * 1024));
              return;
            }
            const answer = JSON.stringify({
              outcome: options.refusal
                ? { kind: 'refused', diagnostic: { ...options.refusal, programLine: null } }
                : { kind: 'candidate', pixels: { width: source.width, height: source.height, rgbaBase64: pixels.toString('base64') },
                  report: { summary: 'ok', measurements: {} } },
              peakMemoryBytes: 42,
            }) + '\n';
            if (options.frameDelayMs) setTimeout(() => { if (!stdout.writableEnded) stdout.write(answer); }, options.frameDelayMs);
            else stdout.write(answer);
          });
          child.stdin.on('end', () => { stdout.end(); child.emit('close', 0); });
          stdout.write('gimpshop-binary-v1\n');
        } else if (options.flood) child.stderr.emit('data', Buffer.alloc(25 * 1024 * 1024));
        else if (!options.holdStart) finish(child, options.startOutput ?? JSON.stringify({ kind: 'candidate', pixels: { width: 1, height: 1, rgbaBase64: 'AAAAAA==' }, report: { summary: 'ok', measurements: {} } }), options.startCode ?? 0);
      } else if (command.startsWith('rm ')) {
        if (!options.failedRemoval) containers.delete(id);
        if (!options.holdRemoval) finish(child, '', options.failedRemoval ? 1 : 0);
        if (active?.attached) active.attached.kill();
      }
      else if (command.startsWith('ps ')) finish(child, id.startsWith('id=') && containers.has(id.slice(3)) ? id.slice(3) : '');
      else finish(child, '', 1);
    }); return child;
  };
  return { spawn, calls, inputs, frames, containers, commands: (verb: string) => calls.filter(call => call[2] === verb),
    finishCreate: () => { if (created) finish(created, container); } };
}
function runSource(runner: GeneralImageDockerRunner, taskId = input.taskId, program = input.program) {
  const { signal } = new AbortController();
  return runner.withLayerSourceSession(taskId, signal, run => run({ ...input, taskId, program }, signal));
}
afterEach(() => vi.useRealTimers());
describe('isolated Docker lifecycle', () => {
  it('pins the image, verifies effective controls and proves removal for every result', async () => {
    const fake = fakeDocker(); const runner = new GeneralImageDockerRunner({ spawn: fake.spawn });
    await expect(runner.experiment(input, new AbortController().signal)).resolves.toMatchObject({ kind: 'candidate', report: { summary: 'ok' } });
    expect(fake.calls.find(call => call.includes('create'))).toEqual(expect.arrayContaining(['--network', 'none', '--read-only', '--cap-drop', 'ALL', '--user', '65534:65534', image]));
    expect(fake.calls.at(-1)).toEqual(expect.arrayContaining(['ps', `id=${container}`]));
    expect(JSON.parse(fake.inputs.join(''))).toMatchObject({ openFindingBoxes: [] });
    await runner.available(); expect(fake.calls.filter(call => call.includes('image'))).toHaveLength(1);
  });
  it('labels and reconciles only its own namespace, so a second runner never removes the worker\'s containers', async () => {
    const worker = fakeDocker(); await new GeneralImageDockerRunner({ spawn: worker.spawn }).experiment(input, new AbortController().signal);
    expect(worker.calls.find(call => call.includes('--filter') && call.some(part => part.startsWith('label=')))).toContain('label=gimpshop.general-image-worker=1');
    expect(worker.calls.find(call => call.includes('create'))).toEqual(expect.arrayContaining(['--label', 'gimpshop.general-image-worker=1']));
    const second = fakeDocker(); await new GeneralImageDockerRunner({ spawn: second.spawn, namespace: 'live-task' }).experiment(input, new AbortController().signal);
    expect(second.calls.find(call => call.includes('--filter') && call.some(part => part.startsWith('label=')))).toContain('label=gimpshop.general-image-worker=live-task');
    expect(second.calls.find(call => call.includes('create'))).toEqual(expect.arrayContaining(['--label', 'gimpshop.general-image-worker=live-task']));
    for (const bad of ['', 'Live', 'a=b', 'x'.repeat(33)]) expect(() => new GeneralImageDockerRunner({ namespace: bad })).toThrow('namespace');
  });
  it('discovers only explicitly qualified immutable images after initialization', async () => {
    const fake = fakeDocker();
    const runner = new GeneralImageDockerRunner({ spawn: fake.spawn, pythonToolQualification: { imageId: image, revision } });
    expect(runner.qualifiedPythonTools()).toBeNull();
    await runner.available();
    expect(runner.qualifiedPythonTools()).toEqual({ imageId: image, matteForeground: { revision } });
    const old = new GeneralImageDockerRunner({ spawn: fakeDocker().spawn }); await old.available(); expect(old.qualifiedPythonTools()).toBeNull();
    const mismatch = new GeneralImageDockerRunner({ spawn: fakeDocker().spawn, pythonToolQualification: { imageId: 'sha256:' + 'c'.repeat(64), revision } });
    await mismatch.available(); expect(mismatch.qualifiedPythonTools()).toBeNull();
  });
  it('transports verified method arguments as JSON data without changing the program', async () => {
    const fake = fakeDocker(); const runner = new GeneralImageDockerRunner({ spawn: fake.spawn });
    const definition: GeneralImageMethodDefinition = { schema: 'general-image-method-v1', name: 'Shade', purpose: 'Shade pixels', appliesWhen: 'A source is present', excludes: '', guidance: '', parameters: [{ name: 'label', type: 'text', maxLength: 50, default: '' }], referenceSlots: [], artifact: { kind: 'python', program: input.program } };
    const invocation: GeneralImageMethodInvocation = { parameters: [{ name: 'label', value: 'quote " and \\n remain data' }], referenceBindings: [] };
    const method = { definition, invocation, contentDigest: await digestGeneralImageMethodDefinition(definition), invocationDigest: await digestGeneralImageMethodInvocation(invocation) };
    await expect(runner.experiment({ ...input, method }, new AbortController().signal)).resolves.toMatchObject({ kind: 'candidate' });
    const sent = JSON.parse(fake.inputs.join('')) as { program: string; methodContext: unknown };
    expect(sent.program).toBe(input.program);
    expect(sent.methodContext).toEqual({ parameters: { label: invocation.parameters[0]!.value }, referenceBindings: {} });
  });
  it('transports openFindingBoxes and verifiedCleanBoxes as JSON data to bootstrap', async () => {
    const fake = fakeDocker(); const runner = new GeneralImageDockerRunner({ spawn: fake.spawn });
    const openFindingBoxes = [{ x: 0, y: 0, width: 1, height: 1, severity: 'major' as const, category: 'other' as const, origin: 'inherited' as const }];
    const verifiedCleanBoxes = [{ x: 0, y: 0, width: 1, height: 1 }];
    await expect(runner.experiment({ ...input, openFindingBoxes, verifiedCleanBoxes }, new AbortController().signal)).resolves.toMatchObject({ kind: 'candidate' });
    const sent = JSON.parse(fake.inputs.join('')) as { openFindingBoxes?: unknown; verifiedCleanBoxes?: unknown };
    expect(sent.openFindingBoxes).toEqual(openFindingBoxes);
    expect(sent.verifiedCleanBoxes).toEqual(verifiedCleanBoxes);
  });
  it('waits for in-flight creation on every cancellation caller and never starts it', async () => {
    const fake = fakeDocker({ holdCreate: true }); const runner = new GeneralImageDockerRunner({ spawn: fake.spawn });
    const controller = new AbortController(); const result = runner.experiment(input, controller.signal).catch(error => error as Error);
    await vi.waitFor(() => expect(fake.calls.some(call => call.includes('create'))).toBe(true));
    controller.abort(); let cancelled = false; const first = runner.cancel('task').then(() => { cancelled = true; }); const second = runner.cancel('task');
    await Promise.resolve(); expect(cancelled).toBe(false); fake.finishCreate();
    await Promise.all([first, second]); expect(await result).toMatchObject({ name: 'GeneralImageExperimentCancelledError' });
    expect(fake.calls.some(call => call.includes('start'))).toBe(false);
    expect(fake.calls.filter(call => call.includes('rm'))).toHaveLength(1);
  });
  it('refuses altered effective confinement before executing a program', async () => {
    const fake = fakeDocker({ badConfig: true }); const runner = new GeneralImageDockerRunner({ spawn: fake.spawn });
    await expect(runner.experiment(input, new AbortController().signal)).rejects.toThrow('confinement');
    expect(fake.calls.some(call => call.includes('start'))).toBe(false);
  });
  it('bounds stderr and removes its container without an unhandled rejection', async () => {
    const fake = fakeDocker({ flood: true }); const runner = new GeneralImageDockerRunner({ spawn: fake.spawn });
    await expect(runner.experiment(input, new AbortController().signal)).resolves.toMatchObject({ kind: 'refused', diagnostic: { code: 'resource-limit' } });
    expect(fake.calls.filter(call => call.includes('rm'))).toHaveLength(1);
  });
  it('accepts a structured refusal from an expected nonzero worker exit', async () => {
    const refusal = { kind: 'refused', diagnostic: { stage: 'execute', code: 'program-error', exceptionClass: 'ValueError', programLine: 2 } };
    const fake = fakeDocker({ startOutput: JSON.stringify(refusal), startCode: 1 }); const runner = new GeneralImageDockerRunner({ spawn: fake.spawn });
    await expect(runner.experiment(input, new AbortController().signal)).resolves.toEqual(refusal);
  });
  it('ships the defringe helper only to programs that call it and maps refusal lines back', async () => {
    const program = 'def edit(images, context):\n    return defringe_subject_edges(images["source"], images["source"][..., 3] > 0)';
    const refusal = { kind: 'refused', diagnostic: { stage: 'execute', code: 'program-error', exceptionClass: 'ValueError', programLine: 3 } };
    const fake = fakeDocker({ startOutput: JSON.stringify(refusal), startCode: 1 }); const runner = new GeneralImageDockerRunner({ spawn: fake.spawn });
    await expect(runner.experiment({ ...input, program }, new AbortController().signal)).resolves.toEqual({ kind: 'refused', diagnostic: { ...refusal.diagnostic, programLine: 2 } });
    const sent = JSON.parse(fake.inputs.join('')) as { program: string };
    expect(sent.program.endsWith(`\n${program}`)).toBe(true);
    expect(sent.program.split('\n')[0]).toContain('b85decode(');
    const plain = fakeDocker(); await new GeneralImageDockerRunner({ spawn: plain.spawn }).experiment(input, new AbortController().signal);
    expect((JSON.parse(plain.inputs.join('')) as { program: string }).program).toBe(input.program);
  });
  it('ships every named helper in one joint prelude line and maps refusal lines back past it', async () => {
    const program = 'def edit(images, context):\n    m = images["source"][..., 3] > 0\n    r = harmonize_subject_to_scene(images["source"], m)\n    return add_contact_shadow(r["pixels"], m)';
    const refusal = { kind: 'refused', diagnostic: { stage: 'execute', code: 'program-error', exceptionClass: 'ValueError', programLine: 4 } };
    const fake = fakeDocker({ startOutput: JSON.stringify(refusal), startCode: 1 }); const runner = new GeneralImageDockerRunner({ spawn: fake.spawn });
    await expect(runner.experiment({ ...input, program }, new AbortController().signal)).resolves.toEqual({ kind: 'refused', diagnostic: { ...refusal.diagnostic, programLine: 3 } });
    const sent = (JSON.parse(fake.inputs.join('')) as { program: string }).program.split('\n');
    expect(sent[0]).toContain(".to_bytes(2,'big')");
    expect(sent.slice(1).join('\n')).toBe(program);
  });
  it('reports a program that crashes the interpreter as a program error, not an unavailable runtime', async () => {
    for (const startCode of [139, 134]) {
      const fake = fakeDocker({ startOutput: '', startCode });
      await expect(new GeneralImageDockerRunner({ spawn: fake.spawn }).experiment(input, new AbortController().signal)).resolves.toEqual({ kind: 'refused', diagnostic: { stage: 'execute', code: 'program-error', exceptionClass: 'other', programLine: null } });
    }
  });
  it('refuses candidate and observation payloads from nonzero worker exits', async () => {
    const candidate = { kind: 'candidate', pixels: { width: 1, height: 1, rgbaBase64: 'AAAAAA==' }, report: { summary: 'candidate', measurements: {} } };
    const candidateFake = fakeDocker({ startOutput: JSON.stringify(candidate), startCode: 137 });
    await expect(new GeneralImageDockerRunner({ spawn: candidateFake.spawn }).experiment(input, new AbortController().signal)).resolves.toMatchObject({ kind: 'refused', diagnostic: { stage: 'runtime', code: 'resource-limit' } });
    const observation = { kind: 'observation', report: { summary: 'observation', measurements: {} } };
    const observationFake = fakeDocker({ startOutput: JSON.stringify(observation), startCode: 1 });
    await expect(new GeneralImageDockerRunner({ spawn: observationFake.spawn }).experiment(input, new AbortController().signal)).resolves.toMatchObject({ kind: 'refused', diagnostic: { stage: 'runtime', code: 'runtime-unavailable' } });
  });
  it('quarantines uncertain cleanup and reports cancellation failure', async () => {
    const fake = fakeDocker({ failedRemoval: true }); const runner = new GeneralImageDockerRunner({ spawn: fake.spawn, pythonToolQualification: { imageId: image, revision } });
    await expect(runner.experiment(input, new AbortController().signal)).rejects.toThrow('remained');
    await expect(runner.available()).resolves.toBe(false);
    expect(runner.qualifiedPythonTools()).toBeNull();
    await expect(runner.cancel('task')).rejects.toThrow('uncertain');
  });
  it('uses the independent absence check after the removal CLI times out', async () => {
    vi.useFakeTimers();
    const fake = fakeDocker({ holdRemoval: true });
    const runner = new GeneralImageDockerRunner({ spawn: fake.spawn });
    const signal = new AbortController().signal;
    const pending = runner.experiment(input, signal);
    await vi.advanceTimersByTimeAsync(10_001);
    await expect(pending).resolves.toMatchObject({ kind: 'candidate' });
    await expect(runner.available()).resolves.toBe(true);
    expect(fake.calls.at(-1)).toEqual(expect.arrayContaining(['ps', `id=${container}`]));
  });
  it('recovers from one rejected create after confirming its unique name is absent', async () => {
    const fake = fakeDocker({ transientCreate: true });
    const runner = new GeneralImageDockerRunner({ spawn: fake.spawn });
    const signal = new AbortController().signal;
    await expect(runner.experiment(input, signal)).resolves.toMatchObject({ diagnostic: { code: 'runtime-unavailable' } });
    expect(fake.calls.some(call => call.some(arg => arg.startsWith('name=^/gimpshop-general-image-')))).toBe(true);
    await expect(runner.experiment(input, signal)).resolves.toMatchObject({ kind: 'candidate' });
    expect(fake.calls.filter(call => call[2] === 'create')).toHaveLength(2);
  });
  it('records a daemon-confirmed OOM before removal and never publishes raw diagnostics', async () => {
    const untrustedId = 'e1111111-1111-4111-8111-111111111111';
    const receiptId = workerRequestId(untrustedId);
    const fake = fakeDocker({ startOutput: '', startCode: 137, oom: true,
      startStderr: 'fixture-secret image-bytes-fixture /private-path\ngimpshop-memory-peak 512000000\n' });
    const receipts: unknown[] = [];
    const capture = (receipt: unknown) => { receipts.push(receipt); };
    requestReceipts.subscribe(capture);
    try {
      const runner = new GeneralImageDockerRunner({ spawn: fake.spawn });
      await expect(withWorkerRequestReceipt(receiptId, () => runner.experiment(input, new AbortController().signal), () => 200)).resolves
        .toMatchObject({ diagnostic: { code: 'resource-limit', exceptionClass: 'MemoryError' } });
    } finally {
      requestReceipts.unsubscribe(capture);
    }
    const inspect = fake.calls.findIndex(call => call.includes('{{json .State}}'));
    expect(inspect).toBeGreaterThan(0);
    expect(inspect).toBeLessThan(fake.calls.findIndex(call => call[2] === 'rm'));
    expect(fake.calls.find(call => call[2] === 'create')).toContain(`GIMPSHOP_REQUEST_ID=${receiptId}`);
    expect(receipts).toEqual([expect.objectContaining({ schema: 'request-receipt-v1', requestId: receiptId, status: 200,
      stages: expect.arrayContaining([expect.objectContaining({ stage: 'docker-execute' })]),
      sandbox: [expect.objectContaining({ cause: 'oom-killed', exitCode: 137, peakMemoryBytes: 512000000, dockerProcesses: 6 })],
    })]);
    for (const privateValue of [untrustedId, 'fixture-secret', 'image-bytes-fixture', '/private-path']) {
      expect(JSON.stringify(receipts)).not.toContain(privateValue);
    }
  });
  it('streams distinct raw frames and reuses the verified container for the next request from the same task', async () => {
    const fake = fakeDocker({ framed: true });
    const runner = new GeneralImageDockerRunner({ spawn: fake.spawn });
    const signal = new AbortController().signal;
    const rgbaBase64 = '/+4A/w==';
    const alternate = { ...input, assets: [{ ...input.assets[0]!, rgbaBase64 }] };
    const outputs = await runner.withLayerSourceSession(input.taskId, signal, async run => [await run(input, signal), await run(alternate, signal)]);
    expect(outputs.map(outcome => outcome.kind === 'candidate' && outcome.pixels.rgbaBase64)).toEqual(['AAAAAA==', rgbaBase64]);
    expect(fake.frames).toHaveLength(2);
    expect(fake.frames.map(frame => [...frame.pixels])).toEqual([[0, 0, 0, 0], [255, 238, 0, 255]]);
    for (const frame of fake.frames) expect(JSON.stringify(frame.header)).not.toContain('rgbaBase64');
    expect(fake.calls.filter(call => call[2] === 'start')).toHaveLength(1);
    await runner.withLayerSourceSession(input.taskId, signal, run => run(input, signal));
    expect(fake.commands('create')).toHaveLength(1);
    expect(fake.commands('container')).toHaveLength(1);
    expect(fake.commands('start')).toHaveLength(1);
    expect(fake.commands('rm')).toHaveLength(0);
    await runner.releaseTask(input.taskId);
    expect(fake.commands('rm')).toHaveLength(1);
    expect(fake.calls.at(-1)).toContain(`id=${container}`);
  });
  it('finishes a worker-owned frame that exceeds the planner experiment limit', async () => {
    vi.useFakeTimers();
    const fake = fakeDocker({ framed: true, frameDelayMs: 31_000 });
    const runner = new GeneralImageDockerRunner({ spawn: fake.spawn });
    const { signal } = new AbortController();
    const pending = runner.withLayerSourceSession(input.taskId, signal, run => run(input, signal));
    await vi.advanceTimersByTimeAsync(32_000);
    await expect(pending).resolves.toMatchObject({ kind: 'candidate' });
    expect(fake.frames).toHaveLength(1);
    expect(fake.commands('rm')).toHaveLength(0);
    await runner.releaseTask(input.taskId);
    expect(fake.commands('rm')).toHaveLength(1);
  });
  it('isolates tasks and proves only the cancelled task is removed', async () => {
    const fake = fakeDocker({ framed: true });
    const runner = new GeneralImageDockerRunner({ spawn: fake.spawn });
    await runSource(runner, 'task-a');
    await runSource(runner, 'task-b');
    expect(fake.commands('create')).toHaveLength(2);
    expect(fake.commands('rm')).toHaveLength(0);
    await runner.cancel('task-a');
    expect(fake.commands('rm').map(call => call.at(-1))).toEqual([container]);
    expect(fake.calls.at(-1)).toContain(`id=${container}`);
    await runSource(runner, 'task-b');
    expect(fake.commands('create')).toHaveLength(2);
    await runSource(runner, 'task-a');
    expect(fake.commands('create')).toHaveLength(3);
    await runner.drain();
  });
  it('releases the warm container before acknowledging Stop and rejects the revoked source request', async () => {
    const fake = fakeDocker({ framed: true });
    const runner = new GeneralImageDockerRunner({
      spawn: fake.spawn, pythonToolQualification: { imageId: image, revision: GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION },
    });
    await runner.available();
    const release = vi.spyOn(runner, 'releaseTask');
    const cancel = vi.spyOn(runner, 'cancel');
    const port = await new Promise<number>((resolve, reject) => {
      const socket = createServer().once('error', reject).listen(0, '127.0.0.1', () => {
        const address = socket.address();
        socket.close(error => error ? reject(error) : resolve(typeof address === 'object' && address ? address.port : 0));
      });
    });
    const origin = 'http://127.0.0.1:5173', token = 'e'.repeat(64);
    const service = createGeneralImageWorkerService({ origin, token, port, runner,
      backend: { status: async () => candidateFixtureStatus, propose: vi.fn(), imageEdit: vi.fn() },
    });
    const post = (route: string, body: unknown) => fetch(`http://127.0.0.1:${port}/v1/${route}`, {
      method: 'POST', headers: { Origin: origin, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const body = { version: GENERAL_IMAGE_PROTOCOL, taskId: input.taskId, kind: 'remove-mark',
      crop: { width: 1, height: 1, rgbaBase64: '/////w==' }, alpha8Base64: '/w==', inpaintQualified: false, ventGuard: false };
    await service.listen();
    try {
      const result = await post('layer-source', body);
      expect(result.status).toBe(200);
      await expect(result.json()).resolves.toMatchObject({ kind: 'pixels' });
      expect(fake.containers.size).toBe(1);

      const stopped = await post('cancel', { taskId: input.taskId });
      expect(stopped.status).toBe(200);
      await expect(stopped.json()).resolves.toEqual({ cancelled: true });
      expect(release).toHaveBeenCalledExactlyOnceWith(input.taskId);
      expect(cancel).not.toHaveBeenCalled();
      expect(fake.containers.size).toBe(0);
      expect(fake.calls.at(-1)).toContain(`id=${container}`);

      const revoked = await post('layer-source', body);
      expect(revoked.status).toBe(409);
      await expect(revoked.json()).resolves.toEqual({ code: 'task-unavailable' });
      expect(release).toHaveBeenCalledTimes(2);
      expect(fake.frames).toHaveLength(1);
    } finally {
      await service.close();
    }
  });
  it('drains parked and active containers with a Docker absence check for every container', async () => {
    const fake = fakeDocker({ framed: true });
    const runner = new GeneralImageDockerRunner({ spawn: fake.spawn });
    await runSource(runner, 'task-a');
    await runSource(runner, 'task-b');
    const { signal } = new AbortController();
    let finish!: () => void;
    const gate = new Promise<void>(resolve => { finish = resolve; });
    const active = runner.withLayerSourceSession('task-c', signal, async run => {
      await run({ ...input, taskId: 'task-c' }, signal);
      await gate;
    });
    await vi.waitFor(() => expect(fake.frames).toHaveLength(3));
    const ids = [...fake.containers.keys()];
    expect(ids).toHaveLength(3);
    const draining = runner.drain();
    finish();
    await Promise.all([draining, active]);
    for (const id of ids) expect(fake.commands('ps').some(call => call.includes(`id=${id}`))).toBe(true);
    expect(fake.containers.size).toBe(0);
  });
  it('keeps one-shot experiments separate from the attached layer-source container', async () => {
    const fake = fakeDocker({ framed: true });
    const runner = new GeneralImageDockerRunner({ spawn: fake.spawn, maxConcurrentJobs: 1 });
    await runSource(runner);
    for (let i = 0; i < 2; i++) {
      await expect(runner.experiment(input, new AbortController().signal)).resolves.toMatchObject({ kind: 'candidate' });
    }
    await runSource(runner);
    expect(fake.commands('create')).toHaveLength(3);
    expect(fake.commands('create').slice(1).map(call => call.at(-1))).toEqual(Array(2).fill('/opt/gimpshop/bootstrap.py'));
    expect(fake.commands('rm')).toHaveLength(2);
    expect([...fake.containers.keys()]).toEqual([container]);
    await runner.drain();
  });
  it.each([1, 3])('admits new work when the idle cap is full at %i and evicts the oldest', async cap => {
    const fake = fakeDocker({ framed: true });
    const runner = new GeneralImageDockerRunner({ spawn: fake.spawn, maxConcurrentJobs: cap });
    for (let i = 0; i <= cap; i++) await runSource(runner, `task-${i}`);
    await vi.waitFor(() => expect(fake.commands('rm').map(call => call.at(-1))).toEqual([container]));
    expect(runner.idleStats()).toEqual({ current: cap, peak: cap, max: cap });
    await runner.drain();
  });
  it('keeps every container of a task that renders sources in parallel warm for its next round', async () => {
    const fake = fakeDocker({ framed: true });
    const runner = new GeneralImageDockerRunner({ spawn: fake.spawn, maxConcurrentJobs: 3 });
    for (let round = 0; round < 2; round++) {
      await expect(Promise.all(Array.from({ length: 3 }, () => runSource(runner)))).resolves.toHaveLength(3);
    }
    expect(fake.commands('create')).toHaveLength(3);
    expect(fake.commands('rm')).toHaveLength(0);
    expect(runner.idleStats()).toEqual({ current: 3, peak: 3, max: 3 });
    await runner.releaseTask(input.taskId);
    expect(fake.commands('rm')).toHaveLength(3);
    expect(fake.containers.size).toBe(0);
  });
  it('expires idle containers after 20 seconds without waiting for further work', async () => {
    vi.useFakeTimers();
    const fake = fakeDocker({ framed: true });
    const runner = new GeneralImageDockerRunner({ spawn: fake.spawn });
    await runSource(runner);
    await vi.advanceTimersByTimeAsync(19_999);
    expect(fake.commands('rm')).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(fake.commands('rm')).toHaveLength(1);
    expect(fake.calls.at(-1)).toContain(`id=${container}`);
    await runSource(runner);
    expect(fake.commands('create')).toHaveLength(2);
    await runner.drain();
  });
  it('keys attached containers by the effective memory limit', async () => {
    const fake = fakeDocker({ framed: true, memTotal: 8 * 1024 ** 3 });
    const runner = new GeneralImageDockerRunner({ spawn: fake.spawn });
    const heavy = `${input.program}\n# inpaint_local_region`;
    for (let i = 0; i < 2; i++) {
      await runSource(runner);
      await runSource(runner, input.taskId, heavy);
    }
    expect(fake.commands('create').map(call => call[call.indexOf('--memory') + 1])).toEqual(['536870912', '1073741824']);
    await runner.drain();
  });
  it.each(['stalled', 'oom', 'flood'] as const)('creates a fresh container after a %s frame', async firstFrame => {
    vi.useFakeTimers();
    const fake = fakeDocker({ framed: true, firstFrame });
    const runner = new GeneralImageDockerRunner({ spawn: fake.spawn });
    const pending = runSource(runner).catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(90_000);
    if (firstFrame === 'stalled') expect(await pending).toMatchObject({ diagnostic: { code: 'deadline' } });
    else if (firstFrame === 'oom') expect(await pending).toMatchObject({ diagnostic: { exceptionClass: 'MemoryError' } });
    else expect(await pending).toMatchObject({ name: 'GeneralImageRuntimeUnavailableError' });
    expect(fake.commands('rm')).toHaveLength(1);
    await expect(runSource(runner)).resolves.toMatchObject({ kind: 'candidate' });
    expect(fake.commands('create')).toHaveLength(2);
    expect(fake.commands('rm')).toHaveLength(1);
    await runner.drain();
  });
  it('recycles at 32 frames even when a later frame belongs to the same request', async () => {
    const fake = fakeDocker({ framed: true });
    const runner = new GeneralImageDockerRunner({ spawn: fake.spawn });
    const { signal } = new AbortController();
    for (let i = 0; i < 31; i++) await runSource(runner);
    expect(fake.commands('create')).toHaveLength(1);
    await runner.withLayerSourceSession(input.taskId, signal, async run => {
      await run(input, signal);
      expect(fake.commands('rm')).toHaveLength(1);
      await run(input, signal);
    });
    expect(fake.commands('create')).toHaveLength(2);
    expect(fake.frames).toHaveLength(33);
    await runner.drain();
  });
  it('does not restart a session cancelled while its 32nd frame container is being removed', async () => {
    vi.useFakeTimers();
    const fake = fakeDocker({ framed: true, holdRemoval: true });
    const runner = new GeneralImageDockerRunner({ spawn: fake.spawn });
    const { signal } = new AbortController();
    for (let i = 0; i < 31; i++) await runSource(runner);
    const pending = runner.withLayerSourceSession(input.taskId, signal, async run => {
      await run(input, signal);
      await run(input, signal);
    });
    const refuses = expect(pending).rejects.toMatchObject({ name: 'GeneralImageExperimentCancelledError' });
    await vi.advanceTimersByTimeAsync(0);
    expect(fake.commands('rm')).toHaveLength(1);
    const stopped = runner.cancel(input.taskId);
    await vi.advanceTimersByTimeAsync(10_000);
    await Promise.all([stopped, refuses]);
    expect(fake.commands('create')).toHaveLength(1);
    expect(fake.containers.size).toBe(0);
  });
  it('logs both requests and counts zero Docker processes for leased reuse', async () => {
    const fake = fakeDocker({ framed: true });
    const runner = new GeneralImageDockerRunner({ spawn: fake.spawn });
    const receipts: unknown[] = [];
    const capture = (receipt: unknown) => { receipts.push(receipt); };
    requestReceipts.subscribe(capture);
    try {
      for (let i = 0; i < 2; i++) await withWorkerRequestReceipt(workerRequestId(null), () => runSource(runner), () => 200);
      expect(receipts).toEqual([3, 0].map(dockerProcesses => expect.objectContaining({
        sandbox: [expect.objectContaining({ cause: 'ok', dockerProcesses, peakMemoryBytes: 42 })],
      })));
    } finally {
      requestReceipts.unsubscribe(capture);
      await runner.drain();
    }
  });
  it('quarantines when a parked container cannot be proved gone', async () => {
    const fake = fakeDocker({ framed: true, failedRemoval: true });
    const runner = new GeneralImageDockerRunner({ spawn: fake.spawn });
    await runSource(runner);
    await expect(runner.releaseTask(input.taskId)).rejects.toThrow('uncertain');
    expect(fake.commands('rm')).toHaveLength(2);
    await expect(runner.cancel(input.taskId)).rejects.toThrow('uncertain');
    await expect(runner.drain()).rejects.toThrow('reconciliation');
    await expect(runner.available()).resolves.toBe(false);
  });
  it.each([
    { stage: 'execute', code: 'program-error', exceptionClass: 'ValueError', creates: 1 },
    { stage: 'execute', code: 'resource-limit', exceptionClass: 'MemoryError', creates: 2 },
    { stage: 'runtime', code: 'program-error', exceptionClass: 'ValueError', creates: 2 },
  ] as const)('only parks a clean program-error ($stage, $exceptionClass)', async ({ creates, ...refusal }) => {
    const fake = fakeDocker({ framed: true, refusal });
    const runner = new GeneralImageDockerRunner({ spawn: fake.spawn });
    for (let i = 0; i < 2; i++) await expect(runSource(runner)).resolves.toMatchObject({ kind: 'refused', diagnostic: refusal });
    expect(fake.commands('create')).toHaveLength(creates);
    await runner.drain();
  });
  it('removes a stalled frame at the caller deadline without consuming the frame allowance', async () => {
    vi.useFakeTimers();
    const fake = fakeDocker({ framed: true, frameDelayMs: 31_000 });
    const runner = new GeneralImageDockerRunner({ spawn: fake.spawn, maxConcurrentJobs: 1 });
    const caller = new AbortController();
    const deadline = 4_000;
    const timeout = new DOMException('Caller deadline', 'TimeoutError');
    setTimeout(() => caller.abort(timeout), deadline);
    const start = Date.now();
    const pending = runner.withLayerSourceSession(input.taskId, caller.signal, run => run(input, caller.signal));
    const expired = expect(pending).rejects.toBe(timeout);
    await vi.advanceTimersByTimeAsync(deadline - 1);
    expect(fake.frames).toHaveLength(1);
    expect(fake.calls.filter(call => call[2] === 'rm')).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1);
    await expired;
    expect(Date.now() - start).toBe(deadline);
    expect(fake.calls.filter(call => call[2] === 'rm')).toHaveLength(1);
    expect(fake.calls.at(-1)).toEqual(expect.arrayContaining(['ps', `id=${container}`]));

    const { signal } = new AbortController();
    const next = runner.withLayerSourceSession(input.taskId, signal, run => run(input, signal));
    const finished = expect(next).resolves.toMatchObject({ kind: 'candidate', pixels: { rgbaBase64: 'AAAAAA==' } });
    await vi.advanceTimersByTimeAsync(32_000);
    await finished;
    expect(fake.frames).toHaveLength(2);
  });
  it('bounds a stalled create command and preserves quarantine instead of claiming Stop succeeded', async () => {
    vi.useFakeTimers(); const fake = fakeDocker({ holdCreate: true }); const runner = new GeneralImageDockerRunner({ spawn: fake.spawn });
    const result = runner.experiment(input, new AbortController().signal).catch(error => error as Error);
    await vi.advanceTimersByTimeAsync(10_001);
    expect(await result).toMatchObject({ kind: 'refused', diagnostic: { code: 'runtime-unavailable' } });
    await expect(runner.available()).resolves.toBe(false);
    expect(runner.qualifiedPythonTools()).toBeNull();
    await expect(runner.cancel('task')).rejects.toThrow('uncertain');
  });
});
