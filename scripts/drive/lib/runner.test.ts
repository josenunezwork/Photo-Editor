import { describe, expect, it } from 'vitest';

import { Pointer, easedPath, type DriveClock } from './pointer';
import { NO_DRIVER_MESSAGE, emptyRunEvents, runScenario, type Box, type DrivePage, type DriverCalls, type RunEvents } from './runner';
import { validateScenario, type DriveStep } from './scenario';

function fakeClock(): DriveClock & { t: number } {
  const clock = { t: 0, now: () => clock.t, sleep: async (ms: number) => { clock.t += Math.max(1, ms); } };
  return clock;
}

interface FakeOptions { driver?: boolean; rects?: Record<string, Box | null>; roles?: Record<string, Box>; text?: string[] }

function fakePage(o: FakeOptions = {}) {
  const calls: string[] = [];
  const mouse: string[] = [];
  const rects = { 'layers-panel': { x: 1000, y: 100, width: 200, height: 300 }, ...o.rects };
  const driver: DriverCalls = {
    present: async () => (o.driver === false ? null : { version: 1, build: { mode: 'dev' } }),
    ready: async () => { calls.push('ready'); },
    seedSampleProject: async () => { calls.push('seedSampleProject'); return { projectId: 'p1' }; },
    seedProject: async (p) => { calls.push(`seedProject ${p.name} ${p.files === 'sample' ? 'sample' : p.files.map((f) => f.name).join(',')}`); return { projectId: 'p2' }; },
    seedOpenImage: async (file, as) => { calls.push(`openImage ${file.name} ${as}`); return { documentId: 'd1' }; },
    goto: async (screen, opts) => { calls.push(`goto ${screen} ${JSON.stringify(opts)}`); },
    idle: async () => { calls.push('idle'); return { elapsedMs: 420 }; },
    still: async () => { calls.push('still'); },
    unstill: async () => { calls.push('unstill'); },
    clearToasts: async () => { calls.push('clearToasts'); },
    rect: async (anchor) => (rects as Record<string, Box | null>)[anchor] ?? null,
    photoPoint: async (fx, fy) => ({ x: 100 + fx * 800, y: 100 + fy * 600 }),
    errors: async () => [],
  };
  const page: DrivePage = {
    mouse: {
      move: async (x, y) => { mouse.push(`move ${Math.round(x).toString()},${Math.round(y).toString()}`); },
      down: async () => { mouse.push('down'); },
      up: async () => { mouse.push('up'); },
    },
    driver,
    typeChar: async (char) => { calls.push(`type ${char}`); },
    press: async (key) => { calls.push(`press ${key}`); },
    roleBox: async (role, name) => o.roles?.[`${role}:${name}`] ?? null,
    revealAnchor: async (anchor) => { calls.push(`reveal ${anchor}`); },
    viewport: () => ({ width: 1440, height: 900 }),
    seedStoredRun: async (request, projectId) => { calls.push(`storedRun ${request.kind} ${request.ending} ${String(projectId)}`); return { jobId: 'j1', projectId: request.kind === 'look' ? 'p9' : projectId }; },
    answerPickers: async (folder, files) => { calls.push(`picker ${folder} ${files.length.toString()}`); },
    setFault: async (fault, on) => { calls.push(`fault ${fault} ${String(on)}`); },
    reload: async () => { calls.push('reload'); },
    probe: async () => ({ focus: null, messages: [], dialogs: [], announced: [] }),
    setView: async (view) => { calls.push(view ? `view ${view.width.toString()} ${view.scheme}` : 'view reset'); },
    waitForText: async (text, present) => present === (o.text ?? []).includes(text),
    screenshot: async (file, clip) => { calls.push(`shot ${file.split('/').pop()!} ${clip ? 'clip' : 'full'}`); },
    startScreencast: async () => { calls.push('record start'); },
    stopScreencast: async (marks) => { calls.push(`record stop ${marks.length.toString()} marks`); return { frames: 12 }; },
  };
  return { page, calls, mouse };
}

const sample = async (file: string) => ({ name: file.slice('samples/'.length), type: 'image/png' as const, bytes: 'AA==' });

async function play(steps: DriveStep[], o: FakeOptions = {}, events: RunEvents = emptyRunEvents(), settle?: () => Promise<void>) {
  const fake = fakePage(o);
  const scenario = validateScenario({ name: 'fake', description: 'fake', steps });
  const record = await runScenario(scenario, { page: fake.page, events, outDir: '/out', readSample: sample, clock: fakeClock(), ...(settle ? { settle } : {}) });
  return { record, ...fake };
}

describe('runScenario', () => {
  it('exits 2 with the brief message when the build has no driver, before any step', async () => {
    const { record, calls } = await play([{ step: 'seed', seed: 'sampleProject' }], { driver: false });
    expect(record.exitCode).toBe(2);
    expect(record.failure).toBe(NO_DRIVER_MESSAGE);
    expect(record.failure).toBe('this build has no driver: use --serve dev or a VITE_GIMPSHOP_DRIVER=true build');
    expect(calls).toEqual([]);
    expect(record.steps).toEqual([]);
  });

  it('plays seed, goto, idle, still and shots through the driver, carrying the seeded project', async () => {
    const { record, calls } = await play([
      { step: 'seed', seed: 'project', name: 'Shoot', files: ['samples/scene.png'] },
      { step: 'goto', screen: 'project' },
      { step: 'goto', screen: 'editor', openPhoto: true, workspace: 'pro' },
      { step: 'idle' },
      { step: 'still' },
      { step: 'shot', name: 'grid' },
      { step: 'shot', name: 'panel', anchor: 'layers-panel' },
      { step: 'still', off: true },
    ]);
    expect(record.exitCode).toBe(0);
    expect(calls).toEqual([
      'ready',
      'seedProject Shoot scene.png',
      'goto project {"projectId":"p2"}',
      'goto editor {"projectId":"p2","workspace":"pro"}',
      'idle', 'still', 'shot 01-grid.png full', 'shot 02-panel.png clip', 'unstill',
    ]);
    expect(record.shots).toEqual(['01-grid.png', '02-panel.png']);
    expect(record.idleWaits).toEqual([{ index: 3, waitedMs: 420 }]);
    expect(record.steps.every((step) => step.ok)).toBe(true);
  });

  it('sets up a failure, looks at it in both sizes and themes, and puts the window back', async () => {
    const { record, calls } = await play([
      { step: 'seed', seed: 'sampleProject' },
      { step: 'seed', seed: 'storedRun', kind: 'look', ending: 'canceled' },
      { step: 'folder', name: 'Studio', files: ['samples/scene.png'] },
      { step: 'fault', fault: 'offline' }, { step: 'reload' }, { step: 'fault', fault: 'offline', off: true },
      { step: 'wait', text: 'Offline' }, { step: 'views', name: 'off' }, { step: 'goto', screen: 'project' },
    ], { text: ['Offline'] });
    expect(record.exitCode).toBe(0);
    expect(calls).toEqual(['ready', 'seedSampleProject', 'storedRun look canceled p1', 'picker Studio 1', 'fault offline true', 'reload', 'fault offline false',
      'view 1440 dark', 'shot 01-off-1440-dark.png full', 'view 1440 light', 'shot 02-off-1440-light.png full',
      'view 1280 light', 'shot 03-off-1280-light.png full', 'view 1280 dark', 'shot 04-off-1280-dark.png full', 'view reset',
      'goto project {"projectId":"p9"}']);
    expect(record.probes.map((probe) => probe.name)).toEqual(['off-1440-dark', 'off-1440-light', 'off-1280-light', 'off-1280-dark']);
  });

  it('fails a wait for words that never show', async () => {
    const { record } = await play([{ step: 'wait', text: 'Gone', timeoutMs: 10 }]);
    expect(record.failure).toContain('"Gone" is still not on screen');
  });

  it('clicks with a real eased pointer at an anchor centre, a photo fraction and a role', async () => {
    const { record, mouse, calls } = await play([
      { step: 'click', anchor: 'layers-panel' },
      { step: 'click', photo: [0.5, 0.5] },
      { step: 'click', role: 'button', name: 'Commit' },
    ], { roles: { 'button:Commit': { x: 10, y: 20, width: 40, height: 20 } } });
    expect(record.exitCode).toBe(0);
    expect(calls).toContain('reveal layers-panel');
    const downs = mouse.flatMap((event, index) => (event === 'down' ? [mouse[index - 1]] : []));
    expect(downs).toEqual(['move 1100,250', 'move 500,400', 'move 30,30']);
    expect(mouse.filter((event) => event.startsWith('move')).length).toBeGreaterThan(20);
  });

  it('clicks again where the pointer already is, without moving it', async () => {
    const events: string[] = [];
    const pointer = new Pointer({ move: async () => { events.push('move'); }, down: async () => { events.push('down'); }, up: async () => { events.push('up'); } }, fakeClock());
    await pointer.press();
    expect(events).toEqual(['down', 'up']);
  });

  it('stops at a failing step, takes failed.png and exits 1', async () => {
    const { record, calls } = await play([
      { step: 'click', role: 'button', name: 'Missing' },
      { step: 'clearToasts' },
    ]);
    expect(record.exitCode).toBe(1);
    expect(record.failure).toMatch(/step 0 \(click\) failed: no visible, enabled button named "Missing"/);
    expect(calls).not.toContain('clearToasts');
    expect(record.shots).toEqual(['failed.png']);
  });

  it('times out a wait on an absent anchor', async () => {
    const { record } = await play([{ step: 'wait', anchor: 'review', timeoutMs: 1000 }]);
    expect(record.exitCode).toBe(1);
    expect(record.failure).toMatch(/anchor "review" still absent after 1000 ms/);
  });

  it('refuses a target off screen', async () => {
    const { record } = await play([{ step: 'click', anchor: 'review' }], { rects: { review: { x: 1300, y: 2000, width: 10, height: 10 } } });
    expect(record.failure).toMatch(/off screen/);
  });

  it('exits 1 on a page error even when every step passed', async () => {
    const events = emptyRunEvents();
    events.pageErrors.push('TypeError: x is undefined');
    const { record } = await play([{ step: 'clearToasts' }], {}, events);
    expect(record.exitCode).toBe(1);
    expect(record.failure).toMatch(/the page threw 1 error\(s\): TypeError/);
  });

  it('exits 1 on a blocked address, lists it without its query, and passes when the host is allowed', async () => {
    const egress = (allowHosts: string[] = []) => { const events = emptyRunEvents(allowHosts); events.egress.seen('https://models.example/a.onnx?key=secret'); events.egress.seen('https://models.example/a.onnx'); return events; };
    const refused = await play([{ step: 'clearToasts' }], {}, egress());
    expect(refused.record.exitCode).toBe(1);
    expect(refused.record.failure).toMatch(/blocked 1 address.*models\.example\/a\.onnx\).*allowHosts/);
    expect(refused.record.blockedRequests).toEqual(['models.example/a.onnx']);
    expect(JSON.stringify(refused.record)).not.toContain('secret');
    const allowed = await play([{ step: 'clearToasts' }], {}, egress(['models.example']));
    expect(allowed.record.exitCode).toBe(0);
    expect(allowed.record).toMatchObject({ allowHosts: ['models.example'], blockedRequests: [], allowedRequests: ['models.example/a.onnx'] });
  });

  it('judges blocked addresses after settling, and leaves out errors that closing the page adds', async () => {
    const events = emptyRunEvents();
    events.egress.refuse('https://www.gstatic.com:443');
    const settle = async (): Promise<void> => {
      events.egress.explain([{ url: 'https://www.gstatic.com/keys', by: 'browser', type: 'request', initiator: null }]);
      events.pageErrors.push('closed');
    };
    const { record } = await play([{ step: 'clearToasts' }], {}, events, settle);
    expect(record).toMatchObject({ exitCode: 0, blockedRequests: [], blockedDetails: [], browserOwnBlocked: ['www.gstatic.com/keys'], pageErrors: [] });
  });

  it('records frames with marks and stops a recording left running', async () => {
    const { record, calls } = await play([{ step: 'record', action: 'start' }, { step: 'mark', label: 'go' }, { step: 'type', text: 'ab', perCharMs: 5 }]);
    expect(calls).toEqual(['ready', 'record start', 'type a', 'type b', 'record stop 1 marks']);
    expect(record.frames).toBe(12);
    expect(record.marks.map((mark) => mark.label)).toEqual(['go']);
  });
});

describe('Pointer', () => {
  it('eases from start to target and ends exactly on it', () => {
    const path = easedPath({ x: 0, y: 0 }, { x: 100, y: 50 }, 160);
    expect(path).toHaveLength(10);
    expect(path.at(-1)).toEqual({ x: 100, y: 50 });
    expect(path[0]!.x).toBeLessThan(5);
    expect(path[3]!.x).toBeLessThan(50);
    expect(path[4]!.x).toBe(50);
    expect(path[5]!.x).toBeGreaterThan(50);
  });

  it('drags with the button held across every point', async () => {
    const events: string[] = [];
    const pointer = new Pointer({ move: async () => { events.push('move'); }, down: async () => { events.push('down'); }, up: async () => { events.push('up'); } }, fakeClock());
    await pointer.drag([{ x: 0, y: 0 }, { x: 10, y: 10 }, { x: 20, y: 0 }], 100);
    expect(events.indexOf('down')).toBeGreaterThan(0);
    expect(events.at(-1)).toBe('up');
    expect(events.filter((event) => event === 'down')).toHaveLength(1);
    expect([pointer.x, pointer.y]).toEqual([20, 0]);
  });
});
