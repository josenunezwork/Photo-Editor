import { describe, expect, it, vi } from 'vitest';
import { createSubjectBackgroundPreparation, type SubjectBackgroundSource } from '@/lib/automation/agent/creativePartner/regions/subjectBackgroundPreparation';
import type { Selection } from '@/model/Selection';
import { createSubjectSelection, subjectAlphaSelection } from './subjectSelection';
import { SUBJECT_SELECTION_COPY } from './subjectSelectionCopy';
import { finishFoundSubject } from './subjectFinish';
import { settlePersonEdge } from './personEdge';
import { modelStartError } from '@/lib/segmentation/modelStart';
import { MODEL_START_COPY } from '@/lib/segmentation/modelStartCopy';

function fixture() {
  let source: SubjectBackgroundSource | null = { identity: {}, width: 300, height: 200, revision: 0, sourceTier: 'S0', versionKey: 'photo', cacheScope: {} };
  const alpha = new Uint8Array(60_000); alpha.fill(255, 10_000, 30_000);
  const cutout = vi.fn(async () => alpha);
  const publish = vi.fn((_source: SubjectBackgroundSource, _selection: Selection, _mode: string, _label: string) => true);
  const notify = vi.fn();
  const ports = { read: () => source, capture: vi.fn(() => new Uint8Array(240_000).fill(255)), cutout, publish, notify };
  return { ports, alpha, cutout, publish, notify, change: (patch: Partial<SubjectBackgroundSource>) => { source = { ...source!, ...patch }; }, clear: () => { source = null; } };
}

describe('one-click local subject selection', () => {
  it('reuses the same visual-version preparation as Ask across selection changes and service re-entry', async () => {
    const f = fixture();
    const ask = createSubjectBackgroundPreparation(f.ports);
    await ask.get('subject', 'local', new AbortController().signal);
    ask.dispose();
    f.change({ identity: {}, revision: 1, sourceTier: 'S2' });
    const command = createSubjectSelection(f.ports);
    await expect(command.select('subject', 'replace')).resolves.toEqual({ status: 'applied' });
    await expect(command.select('background', 'add')).resolves.toEqual({ status: 'applied' });
    expect(f.cutout).toHaveBeenCalledOnce();
    expect(f.ports.capture).toHaveBeenCalledOnce();
    const subject = f.publish.mock.calls[0]![1], background = f.publish.mock.calls[1]![1];
    expect(subject.width).toBe(300); expect(background.height).toBe(200);
    expect(subject.data.every((value, i) => Math.abs(value + background.data[i]! - 1) < 1e-6)).toBe(true);
    expect(f.publish.mock.calls[1]!.slice(2)).toEqual(['add', SUBJECT_SELECTION_COPY.background]);
    command.dispose();
  });
  it('reuses an immutable normalized plane while giving every acceptance its own selection identity', async () => {
    const f = fixture(), service = createSubjectSelection(f.ports);
    await service.select('subject', 'replace');
    f.change({ identity: {}, revision: 1 });
    await service.select('subject', 'replace');
    const first = f.publish.mock.calls[0]![1], second = f.publish.mock.calls[1]![1];
    expect(first.data).toBe(second.data); expect(first.id).not.toBe(second.id);
    f.change({ versionKey: 'different-photo', identity: {}, revision: 2 });
    await service.select('subject', 'replace');
    expect(f.publish.mock.calls[2]![1].data).not.toBe(first.data);
    expect(f.cutout).toHaveBeenCalledTimes(2); service.dispose();
  });
  it('refines an oversized photo before publishing, then reuses the full-size mask', async () => {
    const f = fixture(); f.change({ width: 2001, height: 1500, sourceTier: 'S1' });
    const refined = new Uint8Array(2001 * 1500); refined.fill(255, 10_000, 30_000);
    const refineFullFromSource = vi.fn(async () => refined);
    const service = createSubjectSelection({ ...f.ports, capturePreview: () => ({ width: 300, height: 200, data: new Uint8Array(240_000).fill(255) }), refineFullFromSource });
    await service.select('subject', 'replace');
    expect(f.publish.mock.calls[0]![1].data[10_000]).toBe(1);
    await service.select('background', 'replace');
    expect(refineFullFromSource).toHaveBeenCalledOnce(); expect(f.cutout).toHaveBeenCalledOnce();
    expect(f.ports.capture).not.toHaveBeenCalled();
    service.dispose();
  });
  it.each(['changed', 'closed', 'disposed'] as const)('never publishes a result after the source is %s', async kind => {
    const f = fixture(); let finish!: (alpha: typeof f.alpha) => void;
    f.cutout.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const service = createSubjectSelection(f.ports), pending = service.select('subject', 'replace');
    await vi.waitFor(() => expect(f.cutout).toHaveBeenCalledOnce());
    if (kind === 'changed') f.change({ identity: {}, revision: 1 });
    if (kind === 'closed') f.clear();
    if (kind === 'disposed') service.dispose();
    finish(f.alpha); await pending;
    expect(f.publish).not.toHaveBeenCalled(); service.dispose();
  });
  it('refuses pending publication after a History change even when Undo restores the same document object', async () => {
    const f = fixture(); f.change({ publicationToken: {}, publicationEpoch: 1 });
    let finish!: (alpha: typeof f.alpha) => void;
    f.cutout.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const service = createSubjectSelection(f.ports), pending = service.select('subject', 'replace');
    await vi.waitFor(() => expect(f.cutout).toHaveBeenCalledOnce());
    f.change({ publicationToken: {} });
    finish(f.alpha); await pending;
    expect(f.publish).not.toHaveBeenCalled(); service.dispose();
  });
  it('says a model that is not on this device yet needs a connection, and does not say so when the device is online', async () => {
    for (const [end, reason] of [['failed', SUBJECT_SELECTION_COPY.unavailable], ['timed-out', SUBJECT_SELECTION_COPY.unavailable], ['offline', MODEL_START_COPY.message]] as const) {
      const f = fixture();
      f.cutout.mockRejectedValueOnce(modelStartError(end, 'litert_wasm_internal.wasm: HTTP 404'));
      const service = createSubjectSelection(f.ports);
      await expect(service.select('subject', 'replace')).resolves.toMatchObject({ status: 'no-op', reason });
      service.dispose();
    }
  });
  it('says the model needs a connection once when it could not start offline, and selects on the next try once it can', async () => {
    const f = fixture();
    f.cutout.mockRejectedValueOnce(modelStartError('offline', 'Failed to fetch dynamically imported module'));
    const service = createSubjectSelection(f.ports);
    await expect(service.select('subject', 'replace')).resolves.toMatchObject({ status: 'no-op', reason: MODEL_START_COPY.message });
    expect(f.notify).toHaveBeenCalledWith(MODEL_START_COPY.message);
    expect(f.publish).not.toHaveBeenCalled();
    // Back online: the same service tries again, no reload.
    await expect(service.select('subject', 'replace')).resolves.toEqual({ status: 'applied' });
    expect(f.cutout).toHaveBeenCalledTimes(2);
    service.dispose();
  });
  it('keeps the plain message for a model that started and then failed', async () => {
    const f = fixture();
    f.cutout.mockRejectedValueOnce(new Error('subject-cutout-unavailable'));
    const service = createSubjectSelection(f.ports);
    await expect(service.select('subject', 'replace')).resolves.toMatchObject({ status: 'no-op', reason: SUBJECT_SELECTION_COPY.unavailable });
    service.dispose();
  });
  it('reports an absent subject without publishing or clearing the current selection', async () => {
    const f = fixture(); f.cutout.mockResolvedValue(new Uint8Array(60_000));
    const service = createSubjectSelection(f.ports);
    await expect(service.select('subject', 'replace')).resolves.toMatchObject({ status: 'no-op', reason: SUBJECT_SELECTION_COPY.noSubject });
    expect(f.notify).toHaveBeenCalledWith(SUBJECT_SELECTION_COPY.noSubject); expect(f.publish).not.toHaveBeenCalled();
    service.dispose();
  });
  it('reports needs a check: more than one product when busy-scene segmentation refuses ambiguity', async () => {
    const f = fixture();
    (f.cutout as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({ alpha: null, refusalReason: 'more-than-one-product' });
    const service = createSubjectSelection(f.ports);
    await expect(service.select('subject', 'replace')).resolves.toMatchObject({
      status: 'no-op',
      reason: SUBJECT_SELECTION_COPY.moreThanOneProduct,
    });
    expect(f.notify).toHaveBeenCalledWith(SUBJECT_SELECTION_COPY.moreThanOneProduct);
    expect(f.publish).not.toHaveBeenCalled();
    service.dispose();
  });
  it('converts soft edges exactly and records bounds without discarding faint coverage', () => {
    const selection = subjectAlphaSelection(3, 2, Uint8Array.of(0, 1, 0, 0, 127, 255));
    expect(selection.bounds).toEqual({ x: 1, y: 0, w: 2, h: 2 });
    expect(selection.data[1]).toBeCloseTo(1 / 255); expect(selection.data[4]).toBeCloseTo(127 / 255);
  });
});

it('prepares a photo once without a word, gives the press the same outline, and lets a press take over a look that waits for quiet', async () => {
  const quiet = () => Promise.resolve();
  const plain = fixture(), prepared = fixture(), taken = fixture(), idle = new AbortController();
  const looks = [plain, prepared, taken].map(f => createSubjectSelection(f.ports));
  await looks[1]!.lookAhead(idle.signal, quiet);
  await looks[1]!.lookAhead(idle.signal, quiet);
  expect(prepared.publish).not.toHaveBeenCalled(); expect(prepared.notify).not.toHaveBeenCalled(); expect(prepared.cutout).toHaveBeenCalledOnce();
  // Never quiet again: only the press can bring this one to its end.
  void looks[2]!.lookAhead(idle.signal, () => new Promise(() => undefined));
  await vi.waitFor(() => expect(taken.cutout).toHaveBeenCalledOnce());
  for (const service of looks) { await service.select('subject', 'replace'); await service.select('background', 'replace'); }
  const planes = [plain, prepared, taken].map(f => f.publish.mock.calls.map(([, selection]) => selection.data));
  expect(planes[1]).toEqual(planes[0]); expect(planes[2]).toEqual(planes[0]);
  for (const f of [prepared, taken]) expect(f.cutout).toHaveBeenCalledOnce();
  for (const service of looks) service.dispose();
});

it('lets Ask wait for the cut-out that is being prepared, and make its own where that is stopped', async () => {
  const f = fixture(), idle = new AbortController(), service = createSubjectSelection(f.ports), ask = createSubjectBackgroundPreparation(f.ports), { signal } = new AbortController();
  const ahead = service.lookAhead(idle.signal, () => Promise.resolve());
  expect((await ask.getWorking(signal))?.alpha).toBeDefined();
  await ahead;
  expect(f.cutout).toHaveBeenCalledOnce();
  f.change({ versionKey: 'edited' });
  f.cutout.mockImplementationOnce(() => new Promise(() => undefined));
  void service.lookAhead(idle.signal, () => Promise.resolve());
  await vi.waitFor(() => expect(f.cutout).toHaveBeenCalledTimes(2));
  const joined = ask.getWorking(signal);
  setTimeout(() => idle.abort(), 20);
  expect((await joined)?.alpha).toBeDefined();
  service.dispose(); ask.dispose();
});

it('forgets a preparation that was stopped, and looks again when asked', async () => {
  const f = fixture(), idle = new AbortController(), service = createSubjectSelection(f.ports);
  const ahead = service.lookAhead(idle.signal, () => new Promise(resolve => { idle.signal.addEventListener('abort', () => resolve()); }));
  idle.abort(); await ahead;
  await expect(service.select('subject', 'replace')).resolves.toEqual({ status: 'applied' });
  service.dispose();
});

it('cancels an unfinished click immediately and never publishes its eventual inference', async () => {
  const f = fixture(), abort = new AbortController(); let finish!: (alpha: typeof f.alpha) => void;
  f.cutout.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const service = createSubjectSelection(f.ports), pending = service.select('subject', 'replace', abort.signal);
  await vi.waitFor(() => expect(f.cutout).toHaveBeenCalledOnce());
  abort.abort();
  let settled = false;
  void pending.then(() => { settled = true; });
  await vi.waitFor(() => expect(settled).toBe(true), { timeout: 300 });
  await expect(pending).resolves.toMatchObject({ status: 'no-op' });
  finish(f.alpha); await Promise.resolve();
  expect(f.publish).not.toHaveBeenCalled();
  await expect(service.select('subject', 'replace')).resolves.toEqual({ status: 'applied' });
  expect(f.cutout).toHaveBeenCalledTimes(2); service.dispose();
});

describe('the last look at a found subject', () => {
  const scene = (width: number, height: number, colour: (x: number, y: number) => readonly number[]) => {
    const data = new Uint8Array(width * height * 4).fill(255);
    for (let i = 0; i < width * height; i += 1) data.set(colour(i % width, Math.floor(i / width)), i * 4);
    return { width, height, data };
  };
  const plane = (width: number, height: number, inside: (x: number, y: number) => boolean) => Uint8Array.from({ length: width * height }, (_, i) => inside(i % width, Math.floor(i / width)) ? 255 : 0);
  const ports = (photo: ReturnType<typeof scene>) => ({
    preview: async () => photo, full: async () => photo,
    refine: async (seed: Uint8Array, grid: { width: number; height: number }) => plane(photo.width, photo.height, (x, y) => seed[Math.floor((y + 0.5) * grid.height / photo.height) * grid.width + Math.floor((x + 0.5) * grid.width / photo.width)]! > 127),
  });

  it('keeps a two-toned vase whole in front of a wall and a table, and leaves its shade behind', async () => {
    const w = 288, h = 216, vase = (x: number, y: number) => y >= 50 && y < 180 && Math.abs(x - 144) < 40, shade = (x: number, y: number) => y >= 170 && y < 180 && x >= 184 && x < 220;
    const photo = scene(w, h, (x, y) => vase(x, y) ? (y < 110 ? [20, 80, 95] : [165, 145, 118]) : (y < 130 ? [214, 210, 202] : [150, 112, 76]).map(v => shade(x, y) ? v * 0.6 : v));
    const half = plane(w, h, (x, y) => (vase(x, y) && y < 110) || shade(x, y));
    const { alpha } = (await finishFoundSubject({ alpha: half, unsure: true, byContrast: true }, w, h, ports(photo)))!;
    const wrong = alpha.reduce((sum, v, i) => sum + Number(v > 127 !== vase(i % w, Math.floor(i / w))), 0);
    expect(wrong).toBeLessThan(80 * 130 * 0.03);
  });

  it('gives a dog back the head that contrast left out, with the patch on it that has the colour of the sand', async () => {
    const w = 320, h = 240, sand = [140, 104, 76], fur = (x: number, y: number) => (x * 5 + y * 3) % 13, head = (x: number, y: number) => Math.hypot(x - 206, y - 72) < 28;
    const body = (x: number, y: number) => Math.hypot((x - 160) / 60, (y - 124) / 38) < 1 || (y >= 130 && y < 206 && [120, 152, 186].some(at => x >= at && x < at + 15)), dog = (x: number, y: number) => body(x, y) || head(x, y);
    const photo = scene(w, h, (x, y) => dog(x, y) && !(y < 60 && x >= 197 && x < 215) ? [190 + fur(x, y), 122 + fur(x, y), 54] : dog(x, y) || y >= 90 + x / 6 ? sand : y < 60 ? [236, 214, 196] : [170, 170, 176].map(v => v + 16 * Math.sin(x / 9 + y)));
    const { alpha, unsure } = (await finishFoundSubject({ alpha: plane(w, h, body), unsure: true, byContrast: true }, w, h, ports(photo)))!;
    expect(alpha.reduce((sum, v, i) => sum + Number(v > 127 !== dog(i % w, Math.floor(i / w))), 0)).toBeLessThan(100);
    expect(unsure).toBe(false);
  });

  it('clears the triangle under a bracket and keeps a white label on its plate', async () => {
    const w = 300, h = 300, bracket = (x: number, y: number) => x >= 60 && y >= 60 && x + y <= 330, opening = (x: number, y: number) => x >= 80 && y >= 80 && x + y <= 240, label = (x: number, y: number) => x >= 215 && x < 255 && y >= 235 && y < 265;
    const plate = (x: number, y: number) => x >= 180 && x < 290 && y >= 210 && y < 290;
    const photo = scene(w, h, (x, y) => (bracket(x, y) && !opening(x, y)) || (plate(x, y) && !label(x, y)) ? [70, 74, 80] : [250, 250, 250]);
    const { alpha } = (await finishFoundSubject({ alpha: plane(w, h, (x, y) => bracket(x, y) || plate(x, y)), unsure: false }, w, h, ports(photo)))!;
    expect(alpha[100 * w + 100]).toBe(0);
    expect(alpha[250 * w + 235]).toBe(255);
    expect(alpha[70 * w + 100]).toBe(255);
  });

  it('finds a white box on a white ground by its faint outline, and says it may be wrong', async () => {
    const w = 360, h = 240, box = (x: number, y: number) => x >= 130 && x < 230 && y >= 70 && y < 180;
    const photo = scene(w, h, (x, y) => box(x, y) ? [250, 250, 249] : [244, 244, 243]);
    const result = (await finishFoundSubject(null, w, h, ports(photo)))!;
    expect(result.unsure).toBe(true);
    expect(result.alpha.reduce((sum, v, i) => sum + Number(v > 127 !== box(i % w, Math.floor(i / w))), 0)).toBeLessThan(100 * 110 * 0.05);
    // A thing the finder is sure of stays by itself, though the board it stands on has an outline too.
    const mug = plane(w, h, (x, y) => Math.hypot(x - 180, y - 125) < 26);
    const table = scene(w, h, (x, y) => mug[y * w + x] ? [30, 60, 120] : box(x, y) ? [190, 150, 110] : [235, 235, 234]);
    expect(await finishFoundSubject({ alpha: mug, unsure: false }, w, h, ports(table))).toMatchObject({ alpha: mug, unsure: false });
  });

  it('finds a black ring whole on dark teal cloth in folds, by its hue', async () => {
    const w = 360, h = 300, ring = (x: number, y: number) => { const r = Math.hypot(x - 180, y - 150); return r >= 62 && r < 96; };
    // Folds take the cloth from nearly black to a middle tone, so the ring is darker than some of it and lighter than the rest.
    const photo = scene(w, h, (x, y) => { const fold = 26 + 20 * Math.sin(x / 11 + y / 29); return ring(x, y) ? [fold * 0.4 + 14, fold * 0.4 + 14, fold * 0.4 + 14] : [fold * 0.35, fold, fold * 1.05]; });
    const piece = plane(w, h, (x, y) => ring(x, y) && y < 110);
    const { alpha } = (await finishFoundSubject({ alpha: piece, unsure: false, person: true }, w, h, ports(photo)))!;
    expect(alpha.reduce((sum, v, i) => sum + Number(v > 127 !== ring(i % w, Math.floor(i / w))), 0)).toBeLessThan(Math.PI * (96 ** 2 - 62 ** 2) * 0.05);
  });

  it('takes in the middle of a white sole on a pale ground, and leaves the ground in a handle open', async () => {
    const w = 360, h = 240, upper = (x: number, y: number) => x >= 80 && x < 280 && y >= 80 && y < 150, sole = (x: number, y: number) => x >= 80 && x < 280 && y >= 150 && y < 185;
    const loop = (x: number, y: number) => x >= 100 && x < 150 && y >= 45 && y < 80, open = (x: number, y: number) => x >= 110 && x < 140 && y >= 55 && y < 80;
    const shoe = (x: number, y: number) => upper(x, y) || sole(x, y) || (loop(x, y) && !open(x, y));
    const photo = scene(w, h, (x, y) => sole(x, y) ? [243, 242, 240] : shoe(x, y) ? [225, 95, 85] : [205, 218, 206]);
    const torn = plane(w, h, (x, y) => shoe(x, y) && !(sole(x, y) && x > 170 && x < 188 && y > 153));
    const { alpha } = (await finishFoundSubject({ alpha: torn, unsure: true, byContrast: false }, w, h, ports(photo)))!;
    expect(alpha[170 * w + 180]).toBe(255);
    expect(alpha[68 * w + 125]).toBe(0);
    expect(alpha.reduce((sum, v, i) => sum + Number(v > 127 !== shoe(i % w, Math.floor(i / w))), 0)).toBeLessThan(250);
  });

  it('gives a person the patches of plain shirt the model left out, and takes the plain wall back', async () => {
    const w = 300, h = 300, shirt = (x: number, y: number) => y >= 160 && x >= 40 && x < 260, head = (x: number, y: number) => Math.hypot(x - 150, y - 100) < 55;
    const photo = scene(w, h, (x, y) => shirt(x, y) ? [40, 70, 100] : head(x, y) ? [150 + (x * 7 + y * 13) % 60, 120, 100] : [120, 130, 142]);
    const alpha = Uint8Array.from({ length: w * h }, (_, i) => {
      const x = i % w, y = Math.floor(i / w), hole = Math.hypot(x - 100, y - 220) < 18 || (x < 90 && y > 260), wall = x > 205 && x < 240 && y > 120 && y < 160;
      return ((shirt(x, y) || head(x, y)) && !hole) || wall ? 255 : 0;
    });
    const result = (await finishFoundSubject({ alpha, unsure: true, person: true }, w, h, ports(photo)))!;
    expect(result.unsure).toBe(true);
    expect(result.alpha.reduce((sum, v, i) => sum + Number(v > 127 !== (shirt(i % w, Math.floor(i / w)) || head(i % w, Math.floor(i / w)))), 0)).toBeLessThan(500);
  });

  it('gives a person back the sleeve the model bit off, and leaves a person on a restless ground as the model drew them', async () => {
    const w = 480, h = 320, body = (x: number, y: number) => y >= 150 && x >= 130 && x < 350, head = (x: number, y: number) => Math.hypot(x - 240, y - 100) < 60, person = (x: number, y: number) => body(x, y) || head(x, y);
    const shirt = (x: number, y: number) => { const fold = (x * 5 + y * 3) % 17; return [190 + fold, 142 + fold, 70]; };
    const bitten = plane(w, h, (x, y) => person(x, y) && !(y > 200 && x > 325));
    const on = (ground: (x: number, y: number) => number[]) => scene(w, h, (x, y) => body(x, y) ? shirt(x, y) : head(x, y) ? [60, 38, 30] : ground(x, y));
    const { alpha } = (await finishFoundSubject({ alpha: bitten, unsure: true, person: true }, w, h, ports(on(() => [176, 112, 88]))))!;
    expect(alpha.reduce((sum, v, i) => sum + Number(v > 127 !== person(i % w, Math.floor(i / w))), 0)).toBeLessThan(500);
    expect(settlePersonEdge(bitten, on((x, y) => [(x * 37 + y * 91) % 200, (x * 53 + y * 17) % 200, 120]))).toBeNull();
  });
});
