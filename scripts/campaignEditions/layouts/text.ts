import type { PNG } from 'pngjs';
import type { TextRegion } from './design';
import { CAPS, LayoutHold, invariant, union, type Box } from './policy';

interface Slot extends Box { field: string; fontSize: number; color: string; padding: number }
interface Proof { x: number; y: number; ink: Box; text: string; [key: string]: unknown }
interface FieldResult { mask: PNG; proof: Proof }
interface Renderer { identity: unknown; field(text: string, slot: Slot): Promise<FieldResult>; close(): Promise<void> }
interface RenderApi {
  createRenderer(font: Buffer): Promise<Renderer>;
  composeField(output: Buffer, width: number, height: number, slot: Slot, mask: PNG, proof: Proof): unknown;
}
interface CoreApi { DataHold: new (message: string) => Error }
interface FontApi { inspectFont(font: Buffer): { coverage(text: string): unknown } }
export interface TextLayer { slot: Slot; result: FieldResult }

export async function openText(font: Buffer) {
  const renderPath = '../../dataMerge/render.mjs', corePath = '../../dataMerge/core.mjs', fontPath = '../../dataMerge/font.mjs';
  const api = await import(renderPath) as RenderApi, core = await import(corePath) as CoreApi;
  const fontApi = await import(fontPath) as FontApi, coverage = fontApi.inspectFont(font);
  const renderer = await api.createRenderer(font);
  const cache = new Map<string, FieldResult>(); let cacheBytes = 0, calls = 0;
  const content = (error: unknown): never => {
    if (error instanceof core.DataHold) throw new LayoutHold(error.message);
    throw error;
  };
  const raster = async (text: string, slot: Slot): Promise<FieldResult> => {
    // Each key binds the complete literal string, size, geometry and face of this session.
    const key = JSON.stringify([text, slot]);
    const cached = cache.get(key);
    if (cached) return cached;
    if (++calls > CAPS.textCalls) throw new LayoutHold('text: bounded fitting work exhausted');
    const result = await renderer.field(text, slot);
    while (cache.size && (cache.size >= CAPS.cacheEntries || cacheBytes + result.mask.data.length > CAPS.cacheBytes)) {
      const oldest = cache.keys().next().value!;
      cacheBytes -= cache.get(oldest)!.mask.data.length; cache.delete(oldest);
    }
    if (result.mask.data.length <= CAPS.cacheBytes) { cache.set(key, result); cacheBytes += result.mask.data.length; }
    return result;
  };
  const fit = async (text: string, region: TextRegion): Promise<TextLayer[]> => {
    try { coverage.coverage(text); } catch (error) { content(error); }
    for (const fontSize of region.sizes) {
      const lineHeight = Math.ceil(fontSize * 1.3) + 16;
      const lineCount = Math.min(region.lines, Math.floor(region.height / lineHeight));
      if (!lineCount) continue;
      const layers: TextLayer[] = []; let remaining = text;
      for (let line = 0; line < lineCount && remaining; line++) {
        const slot: Slot = { x: region.x, y: region.y + line * lineHeight, width: region.width,
          height: lineHeight, padding: 8, color: region.color, field: region.field, fontSize };
        // Only wrap at existing spaces. Retained substrings concatenate to the exact input.
        const ends = [...remaining.matchAll(/ +/gu)].map(m => m.index! + m[0].length);
        if (ends.at(-1) !== remaining.length) ends.push(remaining.length);
        let low = 0, high = ends.length - 1, chosen: { end: number; result: FieldResult } | undefined;
        while (low <= high) {
          const mid = Math.floor((low + high) / 2), end = ends[mid]!;
          try { chosen = { end, result: await raster(remaining.slice(0, end), slot) }; low = mid + 1; }
          catch (error) {
            if (error instanceof core.DataHold && /^(overflow:|Text scratch limit)/u.test(error.message)) high = mid - 1;
            else content(error);
          }
        }
        if (!chosen) break;
        layers.push({ slot, result: chosen.result }); remaining = remaining.slice(chosen.end);
      }
      if (!remaining) {
        invariant(layers.map(layer => layer.result.proof.text).join('') === text, 'literal text binding');
        return layers;
      }
    }
    throw new LayoutHold(`${region.field}: cannot fit whole literal at minimum ${region.sizes.at(-1)} px`);
  };
  return {
    get identity(): unknown { return structuredClone(renderer.identity); },
    begin: () => { calls = 0; }, fit,
    paint(output: Buffer, width: number, height: number, layers: TextLayer[]): Box {
      try { for (const { slot, result } of layers) api.composeField(output, width, height, slot, result.mask, result.proof); }
      catch (error) { content(error); }
      return union(layers.map(layer => layer.result.proof.ink));
    },
    close: async () => { cache.clear(); cacheBytes = 0; await renderer.close(); },
  };
}
