/**
 * Warmer and cooler, as another lamp would have it: along the one line from amber to blue on which the lamps of a room and the day differ. What is
 * gray takes all of it. A strong color takes less, so that a brand's red stays that red and skin does not turn orange; pure white stays white.
 */
import { linearToSrgbChannel } from '@/lib/color/color';
import { SRGB8_TO_LINEAR as LINEAR } from '@/lib/marketplace/color';

import { byteOf, changedColors } from './byColor';
import { checkedPicture, inRange, type Picture } from './pictures';

/** At 1 day light has become a lamp of about 4,500 kelvin, at -1 the shade of about 9,000: how much more or less red and blue there is beside green, as a logarithm. */
const WARM = [0.34, -0.37] as const, COOL = [-0.26, 0.29] as const;
/** So strong a color, 0 to 1, takes the least, and that is so much of it. */
const STRONG = 0.75, LEAST = 0.3;
/** From here on, in linear light, a tone is on its way to pure white, and at white nothing is left of it. */
const NEARLY = 0.8;

const shown = byteOf((light) => 255 * linearToSrgbChannel(light));

/** -1 to 1: 0.3 is a touch, 0.6 clearly; below 0 cooler. The light stays as strong as it was. */
export function warmer<T extends Picture>(photo: T, by: number): T {
  inRange(by, -1, 1, 'warmer', '0.3 is a touch, 0.6 clearly, -0.3 a touch cooler.');
  const [red, blue] = by < 0 ? COOL : WARM, much = Math.abs(by);
  return { ...photo, data: changedColors(checkedPicture(photo).data, (r8, g8, b8, into) => {
    const r = LINEAR[r8]!, g = LINEAR[g8]!, b = LINEAR[b8]!, most = Math.max(r8, g8, b8), least = Math.min(r8, g8, b8), strong = most ? Math.min(1, (most - least) / most / STRONG) : 0;
    const white = Math.max(0, (Math.min(r, g, b) - NEARLY) / (1 - NEARLY)), part = much * (1 - (1 - LEAST) * strong * strong * (3 - 2 * strong)) * (1 - white * white);
    let x = r * Math.exp(red * part), y = g, z = b * Math.exp(blue * part);
    const was = 0.2126 * r + 0.7152 * g + 0.0722 * b, now = 0.2126 * x + 0.7152 * y + 0.0722 * z, back = now > 0 ? was / now : 1;
    x *= back; y *= back; z *= back;
    // A tone that would burn out gives up some of the change, not some of its light.
    const top = Math.max(x, y, z), own = Math.max(r, g, b);
    if (top > 1 && top > own) { const keep = Math.max(0, (1 - own) / (top - own)); x = r + (x - r) * keep; y = g + (y - g) * keep; z = b + (z - b) * keep; }
    into[0] = shown(x); into[1] = shown(y); into[2] = shown(z);
  }) };
}
