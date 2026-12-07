/**
 * Shortens photo names for a row of Need a check cards so siblings stay told apart.
 *
 * Contract: a name that fits is returned unchanged; a name whose middle-shortened form is unique among its
 * siblings is shortened as `shortenName` does; only names that would collide keep the part that differs
 * (widened to the nearest separator), with an ellipsis on each side that was cut. Never longer than `max`
 * unless the differing part alone is.
 */
import { shortenName } from '@/lib/shell/copyFormat';

const SEPARATOR = /[-_ .]/u;

function commonPrefix(left: string, right: string): number {
  let index = 0;
  while (index < left.length && index < right.length && left[index] === right[index]) index += 1;
  return index;
}

function commonSuffix(left: string, right: string): number {
  let index = 0;
  while (index < left.length && index < right.length && left[left.length - 1 - index] === right[right.length - 1 - index]) index += 1;
  return index;
}

function keepDifference(name: string, others: readonly string[], max: number): string {
  let prefix = 0;
  let suffix = 0;
  for (const other of others) {
    if (other === name) continue;
    prefix = Math.max(prefix, commonPrefix(name, other));
    suffix = Math.max(suffix, commonSuffix(name, other));
  }
  suffix = Math.min(suffix, name.length - prefix);
  // Widen the differing part to whole words: `…100…`, not `…0…`.
  while (prefix > 0 && !SEPARATOR.test(name[prefix - 1]!)) prefix -= 1;
  while (suffix > 0 && !SEPARATOR.test(name[name.length - suffix]!)) suffix -= 1;
  const middle = name.slice(prefix, name.length - suffix);
  if (!middle) return shortenName(name, max);
  const room = Math.max(0, max - middle.length - 2);
  const left = Math.min(prefix, Math.ceil(room / 2) + Math.max(0, Math.floor(room / 2) - suffix));
  const right = Math.min(suffix, room - left);
  return name.slice(0, left) + (left < prefix ? '…' : '') + middle + (right < suffix ? '…' : '')
    + name.slice(name.length - right);
}

/** Each name shortened to `max`, in order, keeping colliding siblings distinguishable. */
export function shortenCardNames(names: readonly string[], max: number): readonly string[] {
  const plain = names.map(name => shortenName(name, max));
  const byShort = new Map<string, string[]>();
  names.forEach((name, index) => {
    const list = byShort.get(plain[index]!) ?? [];
    list.push(name);
    byShort.set(plain[index]!, list);
  });
  return names.map((name, index) => {
    const colliding = byShort.get(plain[index]!)!;
    return new Set(colliding).size > 1 ? keepDifference(name, colliding, max) : plain[index]!;
  });
}
