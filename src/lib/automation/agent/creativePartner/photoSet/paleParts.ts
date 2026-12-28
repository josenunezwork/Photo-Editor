/**
 * How much light a photo can take, as told by its own light parts: white china on beige paper is nearly white already, and
 * the light that would bring that paper to a paler one would leave the china without a step in it. Such a photo gets its
 * shadows and middle raised under a shoulder, and where that would flatten the light parts as well it stays nearer to how it was.
 */
import type { CreativeAssignmentOperationValueV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import type { ConsistencyMeasurement } from '@/lib/library/projectConsistencyStore';
import { luma } from './consistencyMeasurement';
import { relitTones, type Rgb } from './productLight';

type Operations = readonly CreativeAssignmentOperationValueV1[];

/** Past this a channel shows as cut off. */
const CUT_OFF = 253;
/** A shoulder keeps at least this share of the steps between the light parts; with less, china looks like cut paper. */
const KEPT_STEPS = 0.45;
/** A paper left this much darker than the set's is seen beside it, and a smaller gain than the second is not worth a change. */
const SEEN_SHORT = 0.03, WORTH = 0.02;

const highest = (lights: Rgb, operations: Operations) => Math.max(...relitTones([lights], operations)[0]!);

/** Whether these changes would cut off light parts that are whole today. */
export function burnsOut({ lights }: ConsistencyMeasurement, operations: Operations): boolean {
  return operations.length > 0 && highest(lights, operations) > Math.max(CUT_OFF, ...lights);
}

/** Light parts as light as this in the other photos of one product are cut off there as well, and may be here. */
const AS_GOOD_AS_CUT_OFF = 250;
export const isCutOff = ({ lights }: ConsistencyMeasurement): boolean => Math.max(...lights) >= AS_GOOD_AS_CUT_OFF;

/** With room for so much of the light it lacks, a photo is a dark one; with less, it was light enough and stands on a darker paper. */
const DARK_PHOTO = 0.6;
export function isDarkPhoto(photo: ConsistencyMeasurement, operations: Operations): boolean {
  return !burnsOut(photo, operations.map(op => op.kind === 'exposure' ? { ...op, exposureMilliEv: Math.round(op.exposureMilliEv * DARK_PHOTO) } : op));
}

export interface HeldLight {
  readonly operations: Operations;
  /** The photo stays visibly darker than its set. */
  readonly short: boolean;
}

/** `operations` as far as the light parts allow: untouched where nothing would burn out. */
export function holdLight(photo: ConsistencyMeasurement, operations: Operations): HeldLight {
  if (!burnsOut(photo, operations)) return { operations, short: false };
  const light = operations.find(op => op.kind === 'exposure'), others = operations.filter(op => op !== light), own = photo.backdrop;
  if (burnsOut(photo, others)) return darkenedCast(photo, others);
  if (!light || light.exposureMilliEv <= 0) return { operations: [], short: true };
  const level = (rgb: Rgb) => luma(...rgb), paper = own && level(relitTones([own], others)[0]!), wanted = own && level(relitTones([own], operations)[0]!);
  const bendable = paper !== null && others.every(op => op.kind === 'temperature');
  for (let share = 1; share > 0.05; share -= 0.05) {
    const exposureMilliEv = Math.round(light.exposureMilliEv * share), raise = { kind: 'exposure', exposureMilliEv } as const;
    const plain = operations.map(op => op === light ? raise : op), change = !burnsOut(photo, plain) ? plain : bendable ? shouldered(others, raise, paper) : null;
    if (!change) continue;
    const reached = own && change === plain ? level(relitTones([own], plain)[0]!) : paper !== null ? raisedLevel(paper, raise) : null;
    if (reached !== null && paper !== null && reached - paper < WORTH) break;
    return { operations: change, short: wanted === null || reached === null ? share < 0.9 : wanted - reached > SEEN_SHORT };
  }
  return { operations: [], short: true };
}

/** Past this a photo made darker for its tint would stand out as the dark one. */
const MOST_DARKER = 0.93;
/** Taking a tint out alone may run a channel over: the photo is first made as much darker as that takes, if it is little. */
function darkenedCast({ lights }: ConsistencyMeasurement, operations: Operations): HeldLight {
  const cast = operations.find(op => op.kind === 'temperature');
  if (!cast || operations.length > 1) return { operations: [], short: true };
  const t = cast.temperaturePermille / 1000, n = cast.tintPermille / 1000;
  const room = CUT_OFF / Math.max(lights[0] * (1 + 0.3 * t + 0.06 * n), lights[1] * (1 - 0.12 * n), lights[2] * (1 - 0.3 * t + 0.06 * n));
  return room < MOST_DARKER ? { operations: [], short: true } : { operations: [{ kind: 'exposure', exposureMilliEv: Math.floor(Math.log2(room ** 2.2) * 1000) }, cast], short: false };
}

const raisedLevel = (value: number, raise: Extract<CreativeAssignmentOperationValueV1, { kind: 'exposure' }>) => relitTones([[value * 255, value * 255, value * 255]], [raise])[0]![0] / 255;

/**
 * The same light on the shadows, the middle and the paper, as a curve that ends in white where it did before. The curve's
 * points lie at 0.22, 0.5 and 0.78; above the last one it runs straight to white. Null where too few steps are left there.
 */
function shouldered(others: Operations, raise: Extract<CreativeAssignmentOperationValueV1, { kind: 'exposure' }>, paper: number): Operations | null {
  const at = (value: number) => raisedLevel(value, raise), shoulder = paper > 0.78 ? 1 - (1 - at(paper)) * 0.22 / Math.max(0.01, 1 - paper) : at(0.78);
  if ((1 - shoulder) / 0.22 < KEPT_STEPS) return null;
  return [...others, {
    kind: 'curves', blackPermille: 0, toePermille: Math.round((at(0.22) - 0.22) * 1000), midPermille: Math.round((at(0.5) - 0.5) * 1000),
    shoulderPermille: Math.round((shoulder - 0.78) * 1000), whitePermille: 0,
  }];
}
