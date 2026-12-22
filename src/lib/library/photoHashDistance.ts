
export function hashDistance(a: string, b: string): number {
  if (!/^[0-9a-f]{16}$/u.test(a) || !/^[0-9a-f]{16}$/u.test(b)) return 64;
  let distance = 0;
  for (let i = 0; i < 16; i++) { let bits = parseInt(a[i], 16) ^ parseInt(b[i], 16); while (bits) { distance++; bits &= bits - 1 } }
  return distance;
}
