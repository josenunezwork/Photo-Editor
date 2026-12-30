/** Adjustment layers that work on one channel at a time: what each byte becomes, for red, green and blue. */
import type { Layer as PsdLayer } from 'ag-psd';

type Adjustment = NonNullable<PsdLayer['adjustment']>;
type Curve = (value: number) => number;
const clipped = (value: number): number => Math.min(255, Math.max(0, value));

function levels(one: { shadowInput: number; highlightInput: number; shadowOutput: number; highlightOutput: number; midtoneInput: number } | undefined): Curve {
  if (!one) return (value) => value;
  const { highlightInput, highlightOutput, midtoneInput, shadowInput, shadowOutput } = one;
  return (value) => shadowOutput + (highlightOutput - shadowOutput) * Math.min(1, Math.max(0, (value - shadowInput) / Math.max(1, highlightInput - shadowInput))) ** (1 / Math.max(0.01, midtoneInput));
}

/** The smooth line through the points, as a natural cubic spline; flat beyond its ends. */
function curve(points: readonly { input: number; output: number }[] | undefined): Curve {
  const all = [...points ?? []].sort((a, b) => a.input - b.input);
  if (all.length < 2) return (value) => value;
  const count = all.length, bend = new Float64Array(count), rest = new Float64Array(count);
  for (let n = 1; n < count - 1; n += 1) {
    const [a, b, c] = [all[n - 1]!, all[n]!, all[n + 1]!], share = (b.input - a.input) / (c.input - a.input), by = share * bend[n - 1]! + 2;
    bend[n] = (share - 1) / by;
    rest[n] = (6 * ((c.output - b.output) / (c.input - b.input) - (b.output - a.output) / (b.input - a.input)) / (c.input - a.input) - share * rest[n - 1]!) / by;
  }
  for (let n = count - 2; n >= 0; n -= 1) bend[n] = bend[n]! * bend[n + 1]! + rest[n]!;
  return (value) => {
    if (value <= all[0]!.input) return all[0]!.output;
    if (value >= all[count - 1]!.input) return all[count - 1]!.output;
    const high = all.findIndex(({ input }) => input >= value), a = all[high - 1]!, b = all[high]!, size = b.input - a.input, u = (b.input - value) / size, v = 1 - u;
    return u * a.output + v * b.output + ((u ** 3 - u) * bend[high - 1]! + (v ** 3 - v) * bend[high]!) * size * size / 6;
  };
}

/** Three tables of 256 bytes, or null for a kind that is not drawn here. */
export function adjustedBy(adjustment: Adjustment): readonly [Uint8Array, Uint8Array, Uint8Array] | null {
  const table = (...curves: readonly Curve[]): Uint8Array => Uint8Array.from({ length: 256 }, (_, value) => Math.round(clipped(curves.reduce((now, one) => clipped(one(now)), value))));
  if (adjustment.type === 'invert') { const one = table((value) => 255 - value); return [one, one, one]; }
  // The channels' own settings count first, the one for all of them last.
  if (adjustment.type === 'levels') return [table(levels(adjustment.red), levels(adjustment.rgb)), table(levels(adjustment.green), levels(adjustment.rgb)), table(levels(adjustment.blue), levels(adjustment.rgb))];
  if (adjustment.type === 'curves') return [table(curve(adjustment.red), curve(adjustment.rgb)), table(curve(adjustment.green), curve(adjustment.rgb)), table(curve(adjustment.blue), curve(adjustment.rgb))];
  return null;
}
