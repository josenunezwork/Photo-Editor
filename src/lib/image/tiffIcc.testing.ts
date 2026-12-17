/** Test-only builders for minimal ICC profiles (imported by tiffIcc/tiffDecoder tests only). */

/** sRGB's colorants adapted to D50 (Bradford), as an sRGB ICC profile stores them. */
export const SRGB_D50_COLORANTS: readonly (readonly number[])[] = [
  [0.4360747, 0.2225045, 0.0139322], [0.3850649, 0.7168786, 0.0971045], [0.1430804, 0.0606169, 0.7141733],
];

const s15 = (value: number) => Math.round(value * 65536);

function tagBytes(type: string, body: number[], bodyBytes = 4): Uint8Array {
  const out = new Uint8Array(8 + body.length * bodyBytes);
  const view = new DataView(out.buffer);
  for (let index = 0; index < 4; index += 1) out[index] = type.charCodeAt(index);
  body.forEach((value, index) => {
    if (bodyBytes === 4) view.setInt32(8 + index * 4, value);
    else view.setUint16(8 + index * 2, value);
  });
  return out;
}

export function curvGamma(gamma: number): Uint8Array {
  const out = new Uint8Array(14);
  out.set([0x63, 0x75, 0x72, 0x76]);
  new DataView(out.buffer).setUint32(8, 1);
  new DataView(out.buffer).setUint16(12, Math.round(gamma * 256));
  return out;
}

export function curvTable(values: readonly number[]): Uint8Array {
  const out = new Uint8Array(12 + values.length * 2);
  const view = new DataView(out.buffer);
  out.set([0x63, 0x75, 0x72, 0x76]);
  view.setUint32(8, values.length);
  values.forEach((value, index) => view.setUint16(12 + index * 2, Math.round(value * 65535)));
  return out;
}

export function para(fn: number, params: readonly number[]): Uint8Array {
  const out = new Uint8Array(12 + params.length * 4);
  const view = new DataView(out.buffer);
  out.set([0x70, 0x61, 0x72, 0x61]);
  view.setUint16(8, fn);
  params.forEach((value, index) => view.setInt32(12 + index * 4, s15(value)));
  return out;
}

export const SRGB_PARA = () => para(3, [2.4, 1 / 1.055, 0.055 / 1.055, 1 / 12.92, 0.04045]);

/** A matrix/TRC profile ('RGB ' with colorants and one curve for all channels, or 'GRAY' with kTRC). */
export function buildTestIccProfile(options: {
  readonly space?: 'RGB ' | 'GRAY' | 'CMYK';
  readonly pcs?: 'XYZ ' | 'Lab ';
  readonly colorants?: readonly (readonly number[])[];
  readonly curve: Uint8Array;
}): Uint8Array {
  const space = options.space ?? 'RGB ';
  const tags: [string, Uint8Array][] = [];
  if (space === 'GRAY') tags.push(['kTRC', options.curve]);
  else {
    const colorants = options.colorants ?? SRGB_D50_COLORANTS;
    ['rXYZ', 'gXYZ', 'bXYZ'].forEach((sig, index) => tags.push([sig, tagBytes('XYZ ', [...colorants[index]!.map(s15)])]));
    for (const sig of ['rTRC', 'gTRC', 'bTRC']) tags.push([sig, options.curve]);
  }
  const tableEnd = 132 + tags.length * 12;
  let cursor = tableEnd;
  const placed = tags.map(([sig, data]) => {
    const at = cursor;
    cursor += Math.ceil(data.length / 4) * 4;
    return { sig, data, at };
  });
  const out = new Uint8Array(cursor);
  const view = new DataView(out.buffer);
  const ascii = (at: number, text: string) => { for (let index = 0; index < 4; index += 1) out[at + index] = text.charCodeAt(index); };
  view.setUint32(0, cursor);
  view.setUint32(8, 0x02100000);
  ascii(12, 'mntr');
  ascii(16, space);
  ascii(20, options.pcs ?? 'XYZ ');
  ascii(36, 'acsp');
  view.setUint32(128, tags.length);
  placed.forEach(({ sig, data, at }, index) => {
    ascii(132 + index * 12, sig);
    view.setUint32(136 + index * 12, at);
    view.setUint32(140 + index * 12, data.length);
    out.set(data, at);
  });
  return out;
}
