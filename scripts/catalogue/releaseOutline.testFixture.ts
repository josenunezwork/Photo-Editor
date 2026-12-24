import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { PNG } from 'pngjs';
import { buildGeminiOutlineBody, planGeminiOutlineCanvas, renderGeminiOutlineCarrier, type GeminiOutlineBody } from '../generalImageWorker/geminiOutlineRequest';
import { hash } from './identity';
import type { MethodRunOptions, MethodRunRow } from './methodRun';
import type { PaidReply } from '../quality/paidDoor';
import type { runCatalogueRelease } from './release';
import type { SecondOutlineModel } from './secondOutline';

const SIZE = 640;
const inside = (x: number, y: number) => ((x - 320) / 165) ** 2 + ((y - 325) / 125) ** 2 <= 1;

/** A striped ellipse on a light sweep: synthetic, and another picture for every seed. */
export function drawnPhoto(seed: number): Buffer {
  const png = new PNG({ width: SIZE, height: SIZE });
  for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) {
    const o = (y * SIZE + x) * 4, stripe = Math.sin(x * 0.2 + y * 0.11 + seed) * 40, light = 190 + 16 * (y / SIZE);
    png.data.set(inside(x, y) ? [150 + stripe, 70 + stripe * 0.6, 40 + stripe * 0.3, 255] : [light, light, light, 255], o);
  }
  return PNG.sync.write(png);
}

const USAGE = { total_input_tokens: 1100, total_output_tokens: 1120, total_thought_tokens: 900 };

/** Google's stand-in: cuts the ellipse out of whichever drawn photo it was sent, and lists what it was sent. */
export function drawnProvider(usage: unknown = USAGE) {
  const sent: string[] = [], replies = new Map<string, { name: string; reply: PNG }>();
  return {
    sent,
    /** Learns the request a photo makes, so the reply matches it. */
    knows(name: string, bytes: Buffer) {
      const plan = planGeminiOutlineCanvas(SIZE, SIZE), carrier = renderGeminiOutlineCarrier({ width: SIZE, height: SIZE, rgba: new Uint8Array(PNG.sync.read(bytes).data) }, plan);
      const reply = new PNG({ width: carrier.width, height: carrier.height });
      reply.data.set(carrier.rgba);
      for (let y = 0; y < carrier.height; y++) for (let x = 0; x < carrier.width; x++) {
        reply.data[(y * carrier.width + x) * 4 + 3] = inside(x * SIZE / carrier.width, y * SIZE / carrier.height) ? 255 : 0;
      }
      replies.set(buildGeminiOutlineBody({ carrier, plan }).input[0].data, { name, reply });
    },
    async send(body: GeminiOutlineBody): Promise<PaidReply> {
      const known = replies.get(body.input[0].data);
      sent.push(known?.name ?? 'unknown');
      if (!known) return { httpStatus: 400, body: null };
      return { httpStatus: 200, body: { steps: [{ content: [{ type: 'image', mime_type: 'image/png', data: PNG.sync.write(known.reply).toString('base64') }] }], usage } };
    },
  };
}

/** A free second model for the photos in `names`, which `tried` lists as it outlines them. */
export function drawnSecondOutline(names: readonly string[]) {
  const tried: number[] = [];
  const model: SecondOutlineModel = { name: 'free', identity: 'free:1', asks: row => names.includes(row.source),
    open: async () => ({ runtime: '1', close: async () => undefined, outline: async ({ width, height }) => { tried.push(width); return { alpha: new Uint8Array(width * height).fill(255) }; } }) };
  return { tried, model };
}

type Ports = NonNullable<Parameters<typeof runCatalogueRelease>[1]>;

/**
 * A release folder of drawn photos that no free outline separates. Its Method stand-in is as strict as Method's own journal:
 * one folder refuses another list of photos. `made` lists what it rendered with a paid outline.
 */
export async function drawnRelease(photos: readonly string[], provider = drawnProvider()) {
  await mkdir('.tmp', { recursive: true });
  const root = resolve(await mkdtemp('.tmp/release-outline-')), input = join(root, 'in'), out = join(root, 'out');
  await mkdir(input);
  let seed = 0;
  const put = async (name: string) => {
    const bytes = drawnPhoto(seed++);
    await writeFile(join(input, name), bytes);
    provider.knows(name, bytes);
  };
  for (const name of photos) await put(name);
  const made: string[] = [];
  const method = async (options: MethodRunOptions): Promise<MethodRunRow[]> => {
    const binding = JSON.stringify([options.sources, options.witnessSources]);
    await mkdir(join(options.out, 'results'), { recursive: true });
    const saved = await readFile(join(options.out, 'run.json'), 'utf8').catch(() => null);
    if (saved !== null && saved !== binding) throw new Error('Resume settings mismatch. The look, settings or prepared inputs changed (--sources changed)');
    await writeFile(join(options.out, 'run.json'), binding);
    const rows: MethodRunRow[] = [];
    for (const source of options.sources!) {
      const sourceSha256 = hash(await readFile(join(options.input, source)));
      const row = { source, sourceSha256, originalUnchanged: true, execution: { subject: { route: 'smooth-backdrop' } } };
      if (!options.mattes) { rows.push({ ...row, status: 'needs-check', failures: ['not-separated'], outputs: [] }); continue; }
      const picture = Buffer.concat([await readFile(join(options.mattes, sourceSha256 + '.png')), Buffer.from(source)]);
      await writeFile(join(options.out, 'results', source), picture);
      made.push(source);
      rows.push({ ...row, ...(options.draftsOnly ? { status: 'needs-check', failures: [options.draftsOnly] } : { status: 'written', failures: [] }), outputs: [{ path: 'results/' + source, sha256: hash(picture), verified: true }] });
    }
    await writeFile(join(options.out, 'receipt.json'), JSON.stringify({ rows }));
    await writeFile(join(options.out, 'rows.ndjson'), rows.map(row => JSON.stringify(row) + '\n').join(''));
    return rows;
  };
  const ports = {
    engine: async () => 'v1',
    prepare: async options => {
      const { listings } = JSON.parse(await readFile(options.listings, 'utf8')) as { listings: { id: string; images: { path: string }[] }[] };
      return listings.map(({ id, images }) => ({ sourceImage: images[0]!.path, listingId: id, imageId: images[0]!.path, status: 'held' as const, complete: true,
        approvedForRelease: false, sourceSha256: null as unknown as string, outputs: [], exceptions: [{ reason: 'segmentation:fail', blocking: true }] }));
    },
    method,
  } satisfies Ports;
  return { root, input, out, put, made, provider, ports };
}
