import { describe, expect, it, vi } from 'vitest';
import { unzipSync } from 'fflate';
import * as pngWriter from '@/lib/export/pngWriter';
import { parseGimpshopProject } from '@/lib/project/gimpshop';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { encodeLocalMethodOutputs } from './methodOutputs';
import type { LocalMethodCandidate, LocalMethodReceipt } from './methodLocalRunner';
import type { GeneralImageMethodDefinition } from './methodTypes';

function pixels(width: number, height: number, seed: number) {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const o = (y * width + x) * 4;
    data[o] = (x * 3 + seed) & 255; data[o + 1] = (y * 5 + (x >> 3) * seed) & 255; data[o + 2] = ((x ^ y) + seed) & 255; data[o + 3] = 255;
  }
  return data;
}
function fixture() {
  const source = { width: 2400, height: 1800, rgba: pixels(2400, 1800, 7) };
  const mask = new Uint8Array(2400 * 1800);
  for (let i = 0; i < mask.length; i++) mask[i] = (i % 2400) > 600 ? 255 : 0;
  const candidate = { source, width: 1200, height: 1200, mask, transform: { scale: 0.5, translateX: 0, translateY: 150 },
    background: null, shadow: 'none', shadowAlpha: null, effects: [],
    preview: { width: 1200, height: 1200, rgba: pixels(1200, 1200, 11) } } as unknown as LocalMethodCandidate;
  const method = { name: 'Synthetic' } as unknown as GeneralImageMethodDefinition;
  const receipt = { methodDigest: 'a'.repeat(64), failures: [], checks: [] } as unknown as LocalMethodReceipt;
  return { candidate, method, receipt };
}

// Pinned from main (before the change) on this synthetic pair; the two hidden-layer PNG entries were re-pinned by
// w-archiveencode (level-1 source, direct mask writer), with decoded pixels proven equal in methodOutputs.layerEncode.test.ts.
const MAIN_RESULT_PNG_SHA256 = '61401426bd021a75b7aa86f729c7b7350890224323b7eb963621c0b826eeb977';
const MAIN_ENTRY_SHA256: Record<string, string> = {
  'layers/result.png': '61401426bd021a75b7aa86f729c7b7350890224323b7eb963621c0b826eeb977',
  'layers/source.png': 'a8f62593f9476046e55faa803b78acabb26f63d959b0b0987d71eddfe51bbfe3',
  'masks/source.png': 'dd7caeeaee2a7d9d48cfbbc03f0c08e23bc09413b3a7f889e16e82abefe673c9',
  'manifest.json': '9f0e863c87fc3cf8c6ed9fe5a5acc2869aa41ffd3cec9f7d52ef0a258d89f5fc',
  'method.json': 'df9fdf735567d7f07f1c763c3766133372077bc8b43d6ef162e36e35ccfd6f90',
  'method-receipt.json': '433018739001b84b75835d2ab63dff24dfa575cc111f401318e0266e50aea6d2',
};

describe('encodeLocalMethodOutputs encode cost', () => {
  it('encodes the result pixels once, keeps result.png bytes and every archive entry', async () => {
    const { candidate, method, receipt } = fixture();
    const spy = vi.spyOn(pngWriter, 'encodeRgba8Png');
    const outputs = await encodeLocalMethodOutputs(candidate, method, receipt);
    const resultCalls = spy.mock.calls.filter(([p]) => p.data === candidate.preview.rgba).length;
    spy.mockRestore();
    expect(resultCalls).toBe(1);
    const png = outputs.find(o => o.name === 'result.png')!;
    expect(png.sha256).toBe(MAIN_RESULT_PNG_SHA256);
    const archive = outputs.find(o => o.name === 'result.gimpshop')!;
    const entries = unzipSync(archive.bytes);
    const digests: Record<string, string> = {};
    for (const [name, bytes] of Object.entries(entries)) digests[name] = await sha256Bytes(bytes);
    expect(digests).toEqual(MAIN_ENTRY_SHA256);
  }, 60000);

  it('stores PNG entries, deflates the rest, and opens in the editor reader', async () => {
    const { candidate, method, receipt } = fixture();
    const archive = (await encodeLocalMethodOutputs(candidate, method, receipt)).find(o => o.name === 'result.gimpshop')!.bytes;
    const methods = new Map<string, number>();
    const view = new DataView(archive.buffer, archive.byteOffset, archive.byteLength);
    for (let i = 0; i + 46 <= archive.length; i++) {
      if (view.getUint32(i, true) !== 0x02014b50) continue;
      const nameLength = view.getUint16(i + 28, true);
      methods.set(new TextDecoder().decode(archive.subarray(i + 46, i + 46 + nameLength)), view.getUint16(i + 10, true));
    }
    expect(methods.size).toBeGreaterThanOrEqual(5);
    for (const [name, method] of methods) {
      if (name.endsWith('.png')) expect(method, name).toBe(0);
      else if (name.endsWith('.json')) expect(method, name).toBe(8);
    }
    expect([...methods.keys()].some(n => n.endsWith('.png'))).toBe(true);
    const parsed = await parseGimpshopProject(new File([Uint8Array.from(archive).buffer], 'result.gimpshop'));
    expect(parsed.document.layers.length).toBe(2);
  }, 60000);
});
