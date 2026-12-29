import { createHash } from 'node:crypto';

import type { LookForWords } from '@/lib/segmentation/findNamedThing';
import { SAM31_VERSION, type Sam31Request, type Sam31Response } from '@/lib/segmentation/sam31Protocol';

const bytes = (base64: string): Uint8Array => new Uint8Array(Buffer.from(base64, 'base64'));

/** The image worker's text finder as `findNamedThing` asks it, for a program that has the photo's pixels and a runner. */
export function samWordFinder(runner: { segment(request: Sam31Request, signal: AbortSignal): Promise<Sam31Response> }, photo: Readonly<{ width: number; height: number; rgba: Uint8Array }>): LookForWords {
  const { width, height, rgba } = photo;
  const source = { width, height, rgbaBase64: Buffer.from(rgba.buffer, rgba.byteOffset, rgba.byteLength).toString('base64'), sha256: createHash('sha256').update(rgba).digest('hex') };
  let asked = 0;
  return async (text, signal) => {
    const reply = await runner.segment({ version: SAM31_VERSION, requestId: `named-${String(asked += 1)}`, source, mode: 'text', text }, signal);
    return {
      outlines: reply.masks.map(({ alpha8Base64, score }) => ({ alpha: bytes(alpha8Base64), score })),
      ...(reply.acceptedUnion ? { all: bytes(reply.acceptedUnion.alpha8Base64) } : {}),
    };
  };
}
