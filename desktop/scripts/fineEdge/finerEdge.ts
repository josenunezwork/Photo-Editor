/**
 * The mask of a cut-out with a finer edge, drawn by two networks where this Mac has them (bringEdgeNetworks.ts) and room for them now. Everywhere else the mask comes back as it
 * was. Either way the answer says who made the edge. The rules are in desktop/python/finer_edge.py; it runs for one photo, beside the desk's lock, and gives its memory back.
 * Nothing is fetched here and nothing is sent.
 */
import { execFile, spawn } from 'node:child_process';
import { totalmem } from 'node:os';
import { join, resolve } from 'node:path';

import type { Pixels } from '@/lib/automation/askChain/types';

import { messageReader, writtenMessage, type Block, type Message } from '../pydesk/frames';
import { deskEnv } from '../pydesk/lockedPython';
import { areEdgeNetworksHere, areEdgeNetworksSound, EDGE_PRINT, edgeFolder, helperIn } from './edgeNetworks';

export interface FinerEdge {
  readonly mask: Uint8Array;
  readonly by: 'networks' | 'mask';
  /** In words, for whoever gets the cut-out. */
  readonly why: string;
  /** Only how it is at this moment: the same call may be answered better later, so this answer is not to be kept. */
  readonly isPassing: boolean;
}
interface Drawn { readonly made: Uint8Array; /** 1 where it may differ from the mask. */ readonly band: Uint8Array }
/** What is asked of the Mac; a test has its own. */
export interface EdgeHost {
  readonly isHere: () => boolean;
  readonly isSound: () => boolean;
  /** What the system can give without writing other programs' memory to the disk. */
  readonly freeBytes: () => Promise<number>;
  /** The names of other large models that are in memory now. */
  readonly loaded: () => Promise<readonly string[]>;
  readonly draw: (photo: Pixels, mask: Uint8Array, signal: AbortSignal) => Promise<Drawn>;
}

const GB = 1e9;
/** The first network alone takes 3.5 GB, and the rules around it up to 130 bytes for each pixel. So much more is left free for everybody else. */
const NETWORK = 3.5 * GB, PIXEL = 130, LEFT = 2 * GB;
/** A photo of 12 megapixels takes about ten seconds with the start; the very first one on a Mac half a minute. */
const MOST_MS = 120_000;
/** Another cut-out's networks are gone in seconds. Another model goes when it is asked to, or not at all in time. */
const WAIT_MS = { networks: 60_000, others: 5_000 } as const, LOOK_MS = 250;

const said = (command: string, args: readonly string[]): Promise<string> => new Promise((done) => { execFile(command, args, { maxBuffer: 1 << 26 }, (error, out) => { done(error ? '' : out); }); });
/** The processes that hold a large model: the finder by words, the cutters and the large fill. */
const MODELS = /\b(sam31Native|outlineNative|lamaNative|isnetNative)\.py\b|\b(strongFinderProcess)\.mjs\b|\/(graphics)-\w+/u, OWN = 'edgeNetworks';

const thisMac: EdgeHost = {
  isHere: () => areEdgeNetworksHere(),
  isSound: () => areEdgeNetworksSound(),
  freeBytes: async () => Number(await said('/usr/sbin/sysctl', ['-n', 'kern.memorystatus_level'])) / 100 * totalmem(),
  loaded: async () => (await said('/bin/ps', ['-axo', 'command='])).split('\n').flatMap((line) => (line.startsWith(helperIn(edgeFolder())) ? [OWN] : MODELS.exec(line)?.slice(1).filter(Boolean) ?? [])),
  draw: drawn,
};

const RULES = resolve(import.meta.dirname, '../../python/finer_edge.py');
function drawn({ data, height, width }: Pixels, mask: Uint8Array, signal: AbortSignal): Promise<Drawn> {
  const colors = new Uint8Array(width * height * 3), folder = edgeFolder();
  for (let from = 0, to = 0; to < colors.length; from += 4, to += 3) { colors[to] = data[from]!; colors[to + 1] = data[from + 1]!; colors[to + 2] = data[from + 2]!; }
  return new Promise((done, fail) => {
    const child = spawn(join(deskEnv(), 'bin/python'), ['-s', '-P', '-B', RULES, helperIn(folder), folder], { env: { PATH: '/usr/bin:/bin', HOME: process.env.HOME, TMPDIR: process.env.TMPDIR, LANG: 'en_US.UTF-8', PYTHONUTF8: '1' }, stdio: ['pipe', 'pipe', 'pipe'], signal, killSignal: 'SIGKILL', timeout: MOST_MS });
    let beside = '', answer: Drawn | null = null;
    const read = messageReader((message: Message, [made, band]: readonly Block[]) => { if (message.is === 'made' && made && band) answer = { made, band }; });
    child.stdout.on('data', (piece: Buffer) => { try { read(piece); } catch (error) { beside = String(error); child.kill('SIGKILL'); } });
    child.stderr.setEncoding('utf8').on('data', (piece: string) => { beside = (beside + piece).slice(-2000); });
    child.stdin.on('error', () => undefined);
    child.once('error', fail);
    child.once('close', () => { if (answer) done(answer); else fail(new Error(beside.trim() || 'The networks ended by themselves.')); });
    for (const part of writtenMessage({ is: 'edge', width, height }, [colors, mask])) child.stdin.write(part);
    child.stdin.end();
  });
}

const WORDS = {
  lacks: 'The networks that draw hair and fur finely are not on this Mac: `npm run desk:edges` brings them.',
  harmed: 'The networks that draw hair and fur finely are damaged on this Mac: `npm run desk:edges` brings them anew.',
  busy: 'Another large model is in memory on this Mac, so the networks that draw hair and fur finely stayed out.',
  full: 'This Mac has too little free memory now for the networks that draw hair and fur finely.',
  failed: 'The networks that draw hair and fur finely gave no answer this time.',
} as const;
const asItWas = (mask: Uint8Array, why: keyof typeof WORDS): FinerEdge => ({ mask, by: 'mask', why: `The edge is the mask’s own. ${WORDS[why]}`, isPassing: why !== 'lacks' });

/** Outside of the band the mask is the one that came, whatever the networks said; and something of the thing is left. */
function isKept(mask: Uint8Array, { band, made }: Drawn): boolean {
  if (made.length !== mask.length || band.length !== mask.length) return false;
  let own = 0;
  for (let p = 0; p < mask.length; p += 1) { if (!band[p] && made[p] !== mask[p]) return false; own += Number(made[p]! >= 128); }
  return own > 0;
}

/** One photo after the other in this process. */
let last: Promise<unknown> = Promise.resolve();

/** Into the print of each call: with other networks, or with none, other answers come. */
export const edgeName = (host: Pick<EdgeHost, 'isHere'> = thisMac): string | null => (host.isHere() ? `fine edge ${EDGE_PRINT}` : null);

/**
 * `mask`: 0 to 255 for each pixel of `photo`, which says what the thing is. `makeRoom`: puts the caller's own large models to rest, for two never lie in memory side by side.
 * It rejects only where `signal` says so.
 */
export async function finerEdge(photo: Pixels, mask: Uint8Array, signal: AbortSignal, { host = thisMac, makeRoom }: { readonly host?: EdgeHost; readonly makeRoom?: () => void | Promise<void> } = {}): Promise<FinerEdge> {
  if (!host.isHere()) return asItWas(mask, 'lacks');
  if (!mask.some((value) => value >= 128)) return { mask, by: 'mask', why: '', isPassing: false };
  const mine = last.then(async (): Promise<FinerEdge> => {
    signal.throwIfAborted();
    if (!host.isSound()) return asItWas(mask, 'harmed');
    let others = await host.loaded();
    if (others.some((one) => one !== OWN)) await makeRoom?.();
    for (let waited = 0; others.length && waited < (others.every((one) => one === OWN) ? WAIT_MS.networks : WAIT_MS.others); waited += LOOK_MS) {
      await new Promise((done) => { setTimeout(done, LOOK_MS); });
      signal.throwIfAborted();
      others = await host.loaded();
    }
    if (others.length) return asItWas(mask, 'busy');
    if (await host.freeBytes() < NETWORK + PIXEL * mask.length + LEFT) return asItWas(mask, 'full');
    const answer = await host.draw(photo, mask, signal).catch(() => null);
    signal.throwIfAborted();
    return answer && isKept(mask, answer) ? { mask: answer.made, by: 'networks', why: 'Its edge was drawn by the networks for hair and fur on this Mac.', isPassing: false } : asItWas(mask, 'failed');
  });
  last = mine.catch(() => undefined);
  return mine;
}
