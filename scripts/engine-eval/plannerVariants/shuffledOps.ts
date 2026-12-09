/**
 * plannerReplay variant `shuffledOps`: the plan turn's operations menu (`metadata.operations`, registry order today)
 * in a seeded permutation. Nothing else in the prompt moves: the metadata JSON keeps every other key and value in
 * place, and the schema is untouched. Eval only: the product prompt is unchanged.
 *
 *   npx vite-node scripts/engine-eval/plannerReplay.ts -- ... --variant scripts/engine-eval/plannerVariants/shuffledOps.ts
 *
 * The permutation depends only on the seed and the offered operation names, so every repeat of one capture sees
 * the same order, and it never equals registry order.
 */
import { createHash } from 'node:crypto';
import type { AgyCliProjectedRequest } from '../../generalImageWorker/agyCliProtocol';

export const SHUFFLE_SEED = 'q4-hintframing-2026-12-09';

/** Deterministic pseudo-random sequence from a string seed (sha256 counter mode). */
function* seededUnits(seed: string): Generator<number> {
  for (let counter = 0; ; counter += 1) {
    const digest = createHash('sha256').update(`${seed}:${counter}`).digest();
    for (let at = 0; at + 4 <= digest.length; at += 4) yield digest.readUInt32BE(at) / 2 ** 32;
  }
}

/** A seeded Fisher-Yates permutation of `items`, redrawn until it differs from the input order (for 2+ items). */
export function seededPermutation<T>(items: readonly T[], seed: string): T[] {
  const units = seededUnits(seed);
  for (;;) {
    const out = [...items];
    for (let i = out.length - 1; i > 0; i -= 1) {
      const j = Math.floor(units.next().value! * (i + 1));
      [out[i], out[j]] = [out[j]!, out[i]!];
    }
    if (items.length < 2 || out.some((item, at) => item !== items[at])) return out;
  }
}

/** Reorders `operations` in one metadata JSON text; every other byte's meaning and key order stays. */
export function shuffleOperationsMetadata(text: string, seed = SHUFFLE_SEED): string {
  const parsed = JSON.parse(text) as Record<string, unknown>;
  if (JSON.stringify(parsed) !== text) throw new Error('shuffledOps: the metadata block does not round-trip.');
  const operations = parsed.operations;
  if (!operations || typeof operations !== 'object' || Array.isArray(operations)) throw new Error('shuffledOps: no operations menu.');
  const names = Object.keys(operations);
  const order = seededPermutation(names, `${seed}:${[...names].sort().join(',')}`);
  const menu = operations as Record<string, unknown>;
  const shuffled = Object.fromEntries(order.map(name => [name, menu[name]]));
  return JSON.stringify(Object.fromEntries(Object.entries(parsed).map(([key, value]) => [key, key === 'operations' ? shuffled : value])));
}

const isPlanMetadata = (text: string) => {
  if (!text.startsWith('{')) return false;
  try {
    const parsed = JSON.parse(text) as Record<string, unknown>;
    return typeof parsed.mode === 'string' && !!parsed.operations && typeof parsed.operations === 'object';
  } catch { return false; }
};

export function projection(projected: AgyCliProjectedRequest): AgyCliProjectedRequest {
  const indexes = projected.promptBlocks.flatMap((block, at) => block.type === 'text' && isPlanMetadata(block.text) ? [at] : []);
  if (indexes.length !== 1) throw new Error('shuffledOps: the request metadata block is not in the prompt exactly once.');
  const index = indexes[0]!;
  const block = projected.promptBlocks[index]!;
  if (block.type !== 'text') throw new Error('shuffledOps: unreachable');
  const text = shuffleOperationsMetadata(block.text);
  const promptBlocks = projected.promptBlocks.map((entry, at) => at === index ? Object.freeze({ type: 'text' as const, text }) : entry);
  return Object.freeze({
    ...projected,
    ...(projected.stableMetadata === block.text ? { stableMetadata: text } : {}),
    promptBlocks: Object.freeze(promptBlocks),
  });
}
